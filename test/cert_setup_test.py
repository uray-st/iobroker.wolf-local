#!/usr/bin/env python3
"""Uses only freshly generated synthetic certificate and key."""
import importlib.util
import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('setup_helper',ROOT/'tools/cert-setup.py')
helper=importlib.util.module_from_spec(spec);spec.loader.exec_module(helper)

class CertTest(unittest.TestCase):
    def test_import_legacy_pfx_and_verify_node_context(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);key=root/'test.key';cert=root/'test.crt';pfx=root/'test-old.pfx'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
                            '-subj','/CN=synthetic-client','-keyout',str(key),'-out',str(cert)],
                           check=True,capture_output=True)
            subprocess.run(['openssl','pkcs12','-export','-legacy','-inkey',str(key),'-in',str(cert),
                            '-out',str(pfx),'-passout','pass:'],check=True,capture_output=True)
            original=pfx.read_bytes()
            new='synthetic-test-password'
            payload=helper.convert(pfx,'',new)
            target=root/'test-new.pfx';helper.save_new(target,payload)
            assert stat.S_IMODE(target.stat().st_mode)==0o600
            assert pfx.read_bytes()==original
            self.assertRaises(ValueError,helper.save_new,target,b'oops')
            self.assertRaises(ValueError,helper.convert,pfx,'wrong',new)
            # Verify Node.js can load output without enabling any legacy provider.
            subprocess.run(['node','-e',
                            'require("tls").createSecureContext({pfx:require("fs").readFileSync(process.argv[1]),passphrase:require("fs").readFileSync(0,"utf8")})',
                            str(target)],input=new.encode(),check=True,capture_output=True)
            before=helper.openssl(['pkcs12','-legacy','-in',str(pfx),'-clcerts','-nokeys'],'')
            after=helper.openssl(['pkcs12','-in',str(target),'-clcerts','-nokeys'],new)
            def fingerprint(data):
                return subprocess.run(['openssl','x509','-noout','-fingerprint','-sha256'],input=data,check=True,capture_output=True).stdout
            self.assertEqual(fingerprint(before),fingerprint(after))
            subprocess.run(['node', '-e', '''
                const assert = require('node:assert/strict');
                const fs = require('node:fs');
                const { X509Certificate } = require('node:crypto');
                const { loadClientContext, serverFingerprint } = require('./lib/certificates');
                const [legacy, modern, certFile] = process.argv.slice(1);
                const password = fs.readFileSync(0, 'utf8');
                const pem = fs.readFileSync(certFile, 'utf8');
                const pin = new X509Certificate(pem).fingerprint256;
                assert.equal(serverFingerprint(pem), serverFingerprint(pin.toLowerCase()));
                assert.throws(() => serverFingerprint(pem + pem), /Serverzertifikat/);
                assert.throws(() => serverFingerprint(''), /Fingerabdruck/);
                (async () => {
                    await loadClientContext({ pfxPath: modern, pfxPassphrase: password });
                    await loadClientContext({ pfxPath: legacy });
                    await loadClientContext({ pfxData: fs.readFileSync(legacy).toString('base64') });
                    await loadClientContext({ pfxData: fs.readFileSync(modern).toString('base64'),
                        pfxPassphrase: password, pfxPath: '/missing.pfx' });
                    for (const pfxData of ['invalid','A'.repeat(180000),false]) {
                        await assert.rejects(loadClientContext({ pfxData, pfxPath: modern,
                            pfxPassphrase: password }), /Ungültige Clientdatei/);
                    }
                    await assert.rejects(loadClientContext({ pfxPath: legacy, pfxPassphrase: 'wrong' }), /Passwort/);
                })().catch(error => { console.error(error); process.exitCode = 1; });
            ''', str(pfx), str(target), str(cert)], input=new.encode(), cwd=ROOT, check=True)
            self.assertEqual(pfx.read_bytes(),original)
            self.assertEqual({p.name for p in root.iterdir()}, {'test.key','test.crt','test-old.pfx','test-new.pfx'})
    def test_no_overwrite_symlink(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);target=root/'link';original=root/'original';original.write_bytes(b'old')
            target.symlink_to(original);self.assertRaises(ValueError,helper.save_new,target,b'new')
            self.assertEqual(original.read_bytes(),b'old')
    def test_probe_restricts_public_address(self):
        r=subprocess.run(['node',str(ROOT/'tools/cert-probe.js'),'8.8.8.8','9092','/does/not/exist'],input=b'test',capture_output=True)
        self.assertNotEqual(r.returncode,0);self.assertIn(b'IPv4',r.stderr)

if __name__=='__main__':unittest.main()
