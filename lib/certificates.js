'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { constants, randomBytes, X509Certificate } = require('node:crypto');
const { isIPv4 } = require('node:net');
const tls = require('node:tls');

const maxPfxBytes = 4 * 1024 * 1024;
const maxAdminBytes = 128 * 1024;
const defaultPfxPath = '/opt/iobroker/iobroker-data/wolf-local/client.pfx';
const helper = path.join(__dirname, '../tools/cert-setup.py');
const ismTlsOptions = {
  minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'AES256-SHA256',
  secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT | constants.SSL_OP_NO_RENEGOTIATION
};

function serverFingerprint(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  const fingerprint = input.replace(/:/g, '');
  if (/^[a-f\d]{64}$/i.test(fingerprint)) return fingerprint.toUpperCase();
  if (input.length <= 32768 && /^-----BEGIN CERTIFICATE-----\s+[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----$/.test(input)) {
    try {
      return new X509Certificate(input).fingerprint256.replace(/:/g, '');
    } catch {
      throw Error('Serverzertifikat im PEM-Format ist ungültig.');
    }
  }
  throw Error('Bestätigter SHA-256 Server-Fingerabdruck oder ein vertrauenswürdig erhaltenes Serverzertifikat (PEM) erforderlich.');
}

function convertLegacyPfx(pfx, originalPassword, temporaryPassword) {
  return new Promise((resolve, reject) => {
    const child = execFile('python3', [helper, 'prepare'], {
      encoding: 'buffer', timeout: 35000, maxBuffer: maxPfxBytes
    }, (error, output) => {
      if (!error) return resolve(output);
      if (error.code === 'ENOENT') return reject(Error('Für ältere PKCS#12-Dateien wird Python 3 mit OpenSSL 3 benötigt.'));
      reject(Error('Ältere PKCS#12-Datei konnte nicht geladen werden. PFX-Passwort und OpenSSL 3 prüfen.'));
    });
    // Both passwords and the PFX are sent over an anonymous pipe.
    child.stdin.on('error', () => {}); // The callback reports premature helper exit.
    child.stdin.end(JSON.stringify({
      pfx: pfx.toString('base64'), originalPassword, temporaryPassword
    }));
  });
}

async function readPfx(config) {
  const upload = config.pfxData;
  if (upload !== undefined && upload !== '') {
    const invalid = 'Ungültige Clientdatei. Bitte im Admin erneut eine PKCS#12-Datei bis 128 KiB auswählen.';
    if (typeof upload !== 'string' || upload.length > 4 * Math.ceil(maxAdminBytes / 3)) throw Error(invalid);
    const bytes = Buffer.from(upload, 'base64');
    if (bytes[0] !== 0x30 || bytes.length > maxAdminBytes || bytes.toString('base64') !== upload) throw Error(invalid);
    return bytes;
  }
  const source = config.pfxPath || defaultPfxPath;
  try {
    const stat = await fs.stat(source);
    if (!stat.isFile() || stat.size > maxPfxBytes) throw Error();
    return await fs.readFile(source);
  } catch {
    throw Error('Clientdatei fehlt oder ist nicht lesbar. Im Admin unter Verbindung eine .pfx- oder .p12-Datei wählen oder den Dateipfad prüfen.');
  }
}

async function loadClientContext(config) {
  const pfx = await readPfx(config);
  const passphrase = config.pfxPassphrase ?? '';
  if (!pfx.length || pfx.length > maxPfxBytes) throw Error('Ungültige Größe der PKCS#12-Datei.');
  try {
    return tls.createSecureContext({ ...ismTlsOptions, pfx, passphrase });
  } catch (error) {
    const unsupportedPfx = error.code === 'ERR_OSSL_EVP_UNSUPPORTED' || error.message === 'unsupported' ||
      (error.code === 'ERR_CRYPTO_UNSUPPORTED_OPERATION' && error.message === 'Unsupported PKCS12 PFX data');
    if (!unsupportedPfx) {
      throw Error('Clientzertifikat konnte nicht geöffnet werden. PKCS#12-Datei und Passwort prüfen.');
    }
  }

  const temporaryPassword = randomBytes(24).toString('base64url');
  const converted = await convertLegacyPfx(pfx, passphrase, temporaryPassword);
  return tls.createSecureContext({ ...ismTlsOptions, pfx: converted, passphrase: temporaryPassword });
}

function localAddress(ip) {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 169 && b === 254);
}

// Inspect the saved LAN endpoint once. No ISM7 login or change to the trusted pin.
async function observeServer(config, signal) {
  const { host, port } = config;
  if (!localAddress(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw Error('Bitte die lokale IPv4-Adresse des ISM7i und einen gültigen Port speichern.');
  }
  const secureContext = await loadClientContext(config);
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host, port, secureContext, servername: 'ism7.server', rejectUnauthorized: false, signal
    });
    const timer = setTimeout(() => socket.destroy(Error('TLS-Zeitüberschreitung')), 30000);
    socket.once('error', reject);
    socket.once('close', () => {
      clearTimeout(timer);
      reject(Error('TLS-Verbindung vorzeitig geschlossen'));
    });
    socket.once('secureConnect', () => {
      try {
        const peer = socket.getPeerCertificate();
        const now = Date.now();
        if (tls.checkServerIdentity('ism7.server', peer) ||
            !(Date.parse(peer.valid_from) <= now && now <= Date.parse(peer.valid_to))) {
          throw Error('Servername oder Gültigkeitszeitraum stimmt nicht.');
        }
        resolve({ fingerprint: serverFingerprint(peer.fingerprint256), expires: peer.valid_to });
      } catch (error) {
        reject(error);
      } finally {
        socket.destroy();
      }
    });
  });
}

module.exports = { loadClientContext, serverFingerprint, observeServer };
