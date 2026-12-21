'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { observeServer } = require('../lib/certificates');

test('only a configured local address can be used to inspect the ISM7 certificate', async () => {
  for (const host of ['example.invalid', '192.0.2.1', '::1', '127.0.0.1']) {
    await assert.rejects(observeServer({host, port:9092}), /IPv4/);
  }
});

test('TLS inspection presents the selected client certificate without sending an application password', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-local-fixture-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const run = args => execFileSync('openssl', args, {cwd:dir, stdio:'pipe'});
  const read = name => fs.readFileSync(path.join(dir, name));
  for (const name of ['client','ism7.server']) {
    run(['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+name,
      '-keyout',name+'.key','-out',name+'.crt']);
  }
  const pfx = run(['pkcs12','-export','-in','client.crt','-inkey','client.key','-passout','pass:']);
  const server = tls.createServer({
    key: read('ism7.server.key'), cert: read('ism7.server.crt'), ca: read('client.crt'),
    requestCert: true, rejectUnauthorized: true
  });
  let bytes = 0;
  let clientPin;
  const closed = new Promise((resolve,reject) => {
    server.once('tlsClientError',reject);
    server.on('secureConnection', socket => {
      clientPin = socket.getPeerCertificate().fingerprint256;
      socket.on('data', data => { bytes += data.length; });
      socket.once('close',resolve);
    });
  });
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  t.after(() => server.close());
  const connect = tls.connect;
  t.mock.method(tls,'connect',options => connect({...options,host:'127.0.0.1'}));
  const answer = await observeServer({
    host:'192.168.1.1', port:server.address().port, pfxData:pfx.toString('base64'), password:'never-used'
  });
  await closed;
  assert.equal(clientPin,new X509Certificate(read('client.crt')).fingerprint256);
  assert.equal(answer.fingerprint,new X509Certificate(read('ism7.server.crt')).fingerprint256.replace(/:/g,''));
  assert.equal(bytes,0);
});
