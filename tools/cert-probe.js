'use strict';
// Standalone TLS observation, not an ISM7 application login. Never changes the pin.
const tls=require('node:tls');
const fs=require('node:fs');
const net=require('node:net');
const {constants}=require('node:crypto');
const [host,portText,path]=process.argv.slice(2);
const port=Number(portText);
function localAddress(ip){
  if(net.isIP(ip)===4){
    const [a,b]=ip.split('.').map(Number);
    return a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===169&&b===254);
  }
  return false;
}
function main(){
  if(!localAddress(host)||!Number.isInteger(port)||port<1||port>65535||!path)
    throw Error('Nur lokale IPv4-Adressen (privates LAN) erlaubt.');
  // stdin is an anonymous pipe from the interactive setup helper.
  if(process.stdin.isTTY)throw Error('Bitte den Zertifikatsassistenten cert-setup.py verwenden.');
  const passphrase=fs.readFileSync(0,'utf8');
  if(Buffer.byteLength(passphrase)>512)throw Error('Ungültiges Passwortformat.');
  const pfx=fs.readFileSync(path);
  const s=tls.connect({host,port,servername:'ism7.server',pfx,passphrase,
    minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:'AES256-SHA256',
    secureOptions:constants.SSL_OP_LEGACY_SERVER_CONNECT|constants.SSL_OP_NO_RENEGOTIATION,
    rejectUnauthorized:false});
  let done=false;
  const timer=setTimeout(()=>finish('TLS-Timeout'),30000);
  function finish(error){
    if(done)return;done=true;clearTimeout(timer);
    if(error){console.error(error);process.exitCode=1;}
    s.destroy();
  }
  s.once('error',e=>finish('TLS fehlgeschlagen: '+(e.code||'Verbindungsfehler')));
  s.once('close',()=>{if(!done)finish('TLS-Verbindung vorzeitig geschlossen');});
  s.once('secureConnect',()=>{
    try{
      const peer=s.getPeerCertificate(),now=Date.now();
      if(tls.checkServerIdentity('ism7.server',peer)||!(Date.parse(peer.valid_from)<=now&&now<=Date.parse(peer.valid_to))||
        typeof peer.fingerprint256!=='string')return finish('Servername oder Gültigkeitszeitraum stimmt nicht.');
      console.log('TLS-Verbindung erfolgreich; keine ISM7-Anmeldung gesendet.');
      console.log('Servername: ism7.server');
      console.log('SHA-256 (beobachtet, noch nicht vertrauenswürdig): '+peer.fingerprint256);
      console.log('Gültig bis: '+peer.valid_to);
      console.log('Fingerabdruck unabhängig im eigenen LAN bestätigen und erst dann im Admin hinterlegen.');
      finish();
    }catch{finish('Serverzertifikat konnte nicht geprüft werden.');}
  });
}
try{main();}catch(e){console.error('Fehler: '+e.message);process.exitCode=1;}
