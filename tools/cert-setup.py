#!/usr/bin/env python3
"""Local-only certificate import and fingerprint inspection. No download or app login."""
import argparse
import base64
import getpass
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

def secret(prompt):
    if not sys.stdin.isatty():
        raise ValueError('Passworteingabe erfordert ein interaktives Terminal.')
    value = getpass.getpass(prompt)
    password_bytes(value)
    return value

def password_bytes(value):
    encoded = value.encode('utf-8')
    if len(encoded) > 512 or any(c in value for c in '\n\r\x00'):
        raise ValueError('Ungültiges Passwortformat.')
    return encoded

def openssl(args, password, data=None, option='-passin', extra_fds=()):
    # Separate anonymous pipe; no password in argv, the environment or a file.
    fd, write_fd = os.pipe()
    try:
        try:
            os.write(write_fd, password_bytes(password) + b'\n')
        finally:
            os.close(write_fd)
        r = subprocess.run(
            ['openssl', *args, option, f'fd:{fd}'],
            input=data, stdin=subprocess.DEVNULL if data is None else None,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, pass_fds=(fd,*extra_fds), timeout=90
        )
        if r.returncode:
            raise ValueError('OpenSSL konnte die Zertifikatsdatei nicht verarbeiten. Passwort, Format und OpenSSL-Version prüfen.')
        return r.stdout
    finally:
        os.close(fd)

def convert(source, old, new, payload=None):
    # Decrypted PEM exists only in process memory, never in a temporary plaintext file.
    pem = openssl(['pkcs12','-legacy','-in',str(source),'-nodes'],old,payload)
    if pem.count(b'-----BEGIN PRIVATE KEY-----') + pem.count(b'-----BEGIN RSA PRIVATE KEY-----') != 1:
        raise ValueError('Genau ein privater Schlüssel erforderlich.')
    if b'-----BEGIN CERTIFICATE-----' not in pem:
        raise ValueError('Kein Client-Zertifikat gefunden.')
    if not hasattr(os,'memfd_create'):
        raise ValueError('Der Import benötigt Linux (memfd).')
    # OpenSSL may reopen the key and certificate separately. Use an anonymous,
    # seekable memory file rather than placing an unencrypted PEM on disk.
    fd=os.memfd_create('wolf-cert',os.MFD_CLOEXEC)
    try:
        with os.fdopen(os.dup(fd),'wb') as f:f.write(pem)
        os.lseek(fd,0,os.SEEK_SET)
        anonymous=f'/proc/self/fd/{fd}'
        pfx = openssl(['pkcs12','-export','-in',anonymous,'-inkey',anonymous,'-keypbe','AES-256-CBC',
                       '-certpbe','AES-256-CBC','-macalg','sha256','-iter','200000'],
                      new,option='-passout',extra_fds=(fd,))
    finally:
        os.close(fd)
    if not pfx:
        raise ValueError('Konvertierte Datei ist leer.')
    # Check that a modern OpenSSL context can decode the encrypted result.
    openssl(['pkcs12','-in','/dev/stdin','-noout'],new,pfx)
    return pfx

def save_new(destination, payload):
    if destination.exists() or destination.is_symlink():
        raise ValueError('Zieldatei existiert bereits; wird nicht überschrieben.')
    if not destination.parent.is_dir():
        raise ValueError('Zielordner fehlt. Bitte zuerst einen privaten Ordner anlegen.')
    # Atomic no-overwrite operation. mkstemp uses mode 0600.
    fd, tmp = tempfile.mkstemp(prefix='.wolf-cert-', dir=destination.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.link(tmp,destination)
    finally:
        os.unlink(tmp)

def main():
    parser=argparse.ArgumentParser(description='Wolf ISM7i Local: lokaler Zertifikatsassistent')
    sub=parser.add_subparsers(dest='command',required=True)
    imp=sub.add_parser('import',help='Eigene vorhandene PKCS#12-Datei modern verschlüsselt kopieren')
    imp.add_argument('source',type=Path);imp.add_argument('destination',type=Path)
    pr=sub.add_parser('probe',help='TLS-Verbindung ohne ISM7i-Anmeldung prüfen')
    pr.add_argument('host');pr.add_argument('pfx',type=Path);pr.add_argument('--port',type=int,default=9092)
    sub.add_parser('prepare', help='Interner Adapteraufruf über anonyme Pipes')
    a=parser.parse_args()
    if a.command=='prepare':
        limit = 6 * 1024 * 1024
        data = sys.stdin.buffer.read(limit + 1)
        if len(data) > limit:
            raise ValueError('PKCS#12-Eingabe zu groß.')
        packet = json.loads(data)
        if not isinstance(packet, dict) or not all(isinstance(packet.get(key), str) for key in
                                                   ('pfx', 'originalPassword', 'temporaryPassword')):
            raise ValueError('Ungültige PKCS#12-Eingabe.')
        payload = base64.b64decode(packet['pfx'], validate=True)
        if not 0 < len(payload) <= 4 * 1024 * 1024 or len(packet['temporaryPassword']) < 12:
            raise ValueError('Ungültige PKCS#12-Eingabe.')
        sys.stdout.buffer.write(convert('/dev/stdin', packet['originalPassword'], packet['temporaryPassword'], payload))
    elif a.command=='import':
        if not a.source.is_file() or a.source.stat().st_size>4*1024*1024:
            raise ValueError('Quellzertifikat fehlt oder ist zu groß.')
        if a.destination.exists() or a.destination.is_symlink():
            raise ValueError('Die Zieldatei existiert bereits; wird nicht überschrieben.')
        old=secret('Bisheriges PFX-Passwort (ggf. leer): ')
        new=secret('Neues PFX-Passwort (mind. 12 Zeichen): ')
        if len(new)<12 or secret('Neues PFX-Passwort wiederholen: ')!=new:
            raise ValueError('Passwort zu kurz oder nicht identisch.')
        save_new(a.destination,convert(a.source,old,new))
        print(f'Geschützt gespeichert: {a.destination} (0600)')
        print('Neues PFX-Passwort sicher aufbewahren. Original bleibt unverändert.')
    else:
        if not a.pfx.is_file() or not 1<=a.port<=65535:
            raise ValueError('PFX-Datei oder Port ungültig.')
        pw=secret('PFX-Passwort: ')
        script=Path(__file__).with_name('cert-probe.js')
        r=subprocess.run(['node',str(script),a.host,str(a.port),str(a.pfx)],input=password_bytes(pw),timeout=45)
        if r.returncode:raise ValueError('TLS-Prüfung fehlgeschlagen.')
if __name__=='__main__':
    try:main()
    except (ValueError,OSError,subprocess.TimeoutExpired) as e:
        print(f'Fehler: {e}',file=sys.stderr);sys.exit(1)
    except KeyboardInterrupt:
        print('Abgebrochen.',file=sys.stderr);sys.exit(130)
