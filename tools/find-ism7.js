#!/usr/bin/env node
'use strict';
// Explicit local discovery: a TCP port check is NOT authentication as an ISM7.
const net=require('node:net');
const os=require('node:os');
function targets(cidr){
  const m=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0\/24$/.exec(cidr||'');
  if(!m)throw Error('Ein privates IPv4-/24-Netz angeben, z.B. 10.23.42.0/24');
  const [a,b,c]=m.slice(1).map(Number);
  if([a,b,c].some(n=>n>255)||!(a===10||a===192&&b===168||a===172&&b>=16&&b<=31))throw Error('Nur private IPv4-Netze sind erlaubt');
  return Array.from({length:254},(_,i)=>[a,b,c,i+1].join('.'));
}
function subnetOf(ip){
  const value=typeof ip==='string'?ip.replace(/^::ffff:/i,''):'';
  if(!net.isIPv4(value))return null;
  const subnet=value.split('.').slice(0,3).join('.')+'.0/24';
  try{targets(subnet);return subnet;}catch{return null;}
}
function localSubnets(interfaces=os.networkInterfaces()){
  return [...new Set(Object.values(interfaces).flat().filter(i=>i&&!i.internal&&
    (i.family==='IPv4'||i.family===4)&&i.netmask==='255.255.255.0')
    .map(i=>subnetOf(i.address)).filter(Boolean))].sort();
}
function pickSubnet(requested,host,interfaces){
  if(typeof requested!=='string')throw Error('Ungültiger Suchbereich');
  if(requested.trim()){return subnetOf(targets(requested.trim())[0]);}
  const choices=localSubnets(interfaces);
  const preferred=subnetOf(host)||(/\.0\/24$/.test(host||'')?host:null);
  if(choices.includes(preferred))return preferred;
  if(choices.length===1)return choices[0];
  throw Error(choices.length?'Mehrere lokale /24-Netze erkannt: '+choices.join(', ')+'. Suchbereich auswählen und eingeben.':'Kein eindeutiges privates IPv4-/24-Netz erkannt. Suchbereich manuell eingeben.');
}
function probe(host,port=9092,timeout=500){
  return new Promise(resolve=>{
    const socket=net.createConnection({host,port});let done=false;
    const finish=ok=>{if(done)return;done=true;socket.destroy();resolve(ok);};
    socket.setTimeout(timeout,()=>finish(false));socket.once('error',()=>finish(false));socket.once('connect',()=>finish(true));socket.once('close',()=>finish(false));
  });
}
async function scan(cidr,check=probe,signal){
  const ips=targets(cidr),found=[];let index=0;
  // Only 4 concurrent connection attempts; no credentials or protocol messages.
  await Promise.all(Array.from({length:4},async()=>{
    while(index<ips.length&&!signal?.aborted){const ip=ips[index++];if(await check(ip))found.push(ip);}
  }));
  return found.sort((a,b)=>Number(a.split('.').at(-1))-Number(b.split('.').at(-1)));
}
async function main(){
  if(process.argv.length!==3)throw Error('Aufruf: find-ism7.js 10.23.42.0/24 (nur eigenes Netz; ISM7-Clients vorher stoppen)');
  console.log('Prüfe TCP 9092 auf möglichen ISM7-Geräten, keine Anmeldung...');
  const found=await scan(process.argv[2]);
  for(const ip of found)console.log(ip+':9092 (Kandidat, Identität nicht bestätigt)');
  console.log(found.length+' Kandidaten. Zertifikat und Identität separat bestätigen; IP wird nicht automatisch geändert.');
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={targets,scan,probe,subnetOf,localSubnets,pickSubnet};
