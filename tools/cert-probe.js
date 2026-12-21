'use strict';
// Standalone TLS observation, not an ISM7 application login. Never changes the pin.
const fs = require('node:fs');
const { observeServer } = require('../lib/certificates');

async function main() {
  const [host, portText, pfxPath] = process.argv.slice(2);
  if (!pfxPath || process.stdin.isTTY) throw Error('Bitte den Zertifikatsassistenten cert-setup.py verwenden.');
  const pfxPassphrase = fs.readFileSync(0, 'utf8');
  if (Buffer.byteLength(pfxPassphrase) > 512) throw Error('Ungültiges Passwortformat.');
  const {fingerprint, expires} = await observeServer({host, port: Number(portText), pfxPath, pfxPassphrase});
  console.log('TLS-Verbindung erfolgreich. Keine ISM7-Anmeldung gesendet.');
  console.log('Servername: ism7.server');
  console.log('SHA-256 (beobachtet, noch nicht vertrauenswürdig): ' + fingerprint.match(/../g).join(':'));
  console.log('Gültig bis: ' + expires);
  console.log('Fingerabdruck unabhängig im eigenen LAN bestätigen und erst dann im Admin hinterlegen.');
}

main().catch(error => {
  console.error('Fehler: ' + error.message);
  process.exitCode = 1;
});
