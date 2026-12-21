'use strict';
const MAX=1024*1024;
const TYPES={LOGIN:8,LOGIN_RESPONSE:9,SYSTEM:2,SYSTEM_RESPONSE:3,READ:4,READ_RESPONSE:5,KEEPALIVE:15};
function frame(type,payload) {
  const body=Buffer.isBuffer(payload)?payload:Buffer.from(payload,'utf8');
  if(body.length>MAX) throw Error('Frame too large');
  const header=Buffer.alloc(6);
  header.writeUInt32BE(body.length); header.writeUInt16BE(type,4);
  return Buffer.concat([header,body]);
}
class Decoder {
  constructor(){this.buffer=Buffer.alloc(0);}
  feed(chunk){
    this.buffer=Buffer.concat([this.buffer,chunk]); const messages=[];
    while(this.buffer.length>=6){
      const n=this.buffer.readUInt32BE(); if(n>MAX)throw Error('Invalid frame length');
      if(this.buffer.length<n+6)break;
      messages.push({type:this.buffer.readUInt16BE(4),body:this.buffer.subarray(6,6+n)});
      this.buffer=this.buffer.subarray(n+6);
    } return messages;
  }
}
const escapeXml=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const xml=s=>'<?xml version="1.0" encoding="utf-8"?>'+s;
function login(password){return xml('<direct-logon-request><password>'+escapeXml(password)+'</password></direct-logon-request>');}
function attrs(s){const out=Object.create(null);for(const m of s.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))out[m[1]]=m[2]??m[3];return out;}
function loginResponse(s){const m=s.match(/<direct-logon-response\b([^>]*)>/);return m?attrs(m[1]):undefined;}
function loginState(s){return loginResponse(s)?.state;}
function normalizeBus(v){if(typeof v!=='string'||!/^0x[0-9a-f]{1,2}$/i.test(v))throw Error('Ungültige Busadresse');return '0x'+parseInt(v,16).toString(16).toUpperCase();}
function points(input){
  const values=JSON.parse(input);if(!Array.isArray(values)||values.length<1||values.length>20)throw Error('1–20 Lesepunkte erforderlich');
  const ids=new Set();return values.map(p=>{
    if(!p||typeof p.id!=='string'||!/^([\w-]+\.)*[\w-]+$/.test(p.id)||p.id.startsWith('info.')||p.id==='info'||ids.has(p.id))throw Error('Ungültige/doppelte Datenpunkt-ID');ids.add(p.id);
    if(!Number.isInteger(p.number)||p.number<0||p.number>65535)throw Error('Ungültige Info-Nummer');
    const scale=p.scale??1,offset=p.offset??0;if(!Number.isFinite(scale)||!Number.isFinite(offset))throw Error('Ungültige Skalierung');
    return {id:p.id,bus:normalizeBus(p.bus),number:p.number,scale,offset,signed:p.signed===true,unit:typeof p.unit==='string'?p.unit:undefined};
  });
}
function readRequest(bundle,entries,interval){
  if(interval!==undefined&&(!Number.isInteger(interval)||interval<10||interval>300))throw Error('Ungültiges Push-Intervall');
  return xml(`<tbreq bn="${bundle}" gw="1" ae="false" ty="${interval===undefined?'pull':'push'}">`+entries.map(e=>`<ird in="${e.number}" se="A;${e.seq}" ba="${e.bus}"${interval===undefined?'':` is="${interval}"`}${e.service===undefined?'':` snr="${e.service}"`} />`).join('')+'</tbreq>');
}
function readEnvelope(s){
  const root=s.match(/<tbres\b([^>]*)>/);if(!root)return null;
  const a=attrs(root[1]);
  return {bundle:a.bn,status:a.st,rows:[...s.matchAll(/<irs\b([^>]*)\/?\s*>/g)].map(m=>attrs(m[1]))};
}
function parseRead(s,bundle){
  const env=readEnvelope(s);if(!env)throw Error('Invalid telegram response');
  if(env.bundle!==String(bundle))return null;if(env.status!=='OK')throw Error('ISM7 rejected read bundle');
  return env.rows;
}
// Restricted single-telegram write; wire format from ism7mqtt.
// Allow only documented SS10 and US user-level parameters on the two known circuits.
const WRITE_RANGES={10165:[-40,40,5],10107:[100,600,10],10110:[0,400,10],10111:[-250,0,10],10108:[250,900,10],10113:[0,100,5],278:[0,400,5],279:[-100,400,5],651:[0,1,1],10100:[0,3,1],10109:[50,300,5],10159:[1,3,1],9025:[0,6,1],9026:[0,2,1],10822:[1,3,1],9007:[0,1,1],10117:[0,1,1],10157:[1,3,1]};
function parameterRequest(bundle,bus,number,raw){
  if(!Number.isSafeInteger(bundle)||bundle<1||!['0x30','0x85'].includes(bus)||
      !Number.isInteger(number)||!Object.hasOwn(WRITE_RANGES,number)||
      ([10117,10157].includes(number)&&bus!=='0x30')||
      !Number.isInteger(raw)||raw<0||raw>65535)throw Error('Ungültiger Schreibauftrag');
  const signed=raw>=32768?raw-65536:raw;
  const [min,max,step]=WRITE_RANGES[number];
  if(signed<min||signed>max||signed%step!==0)throw Error('Schreibwert außerhalb des freigegebenen Bereichs');
  const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(2,'0');
  return xml(`<tbreq bn="${bundle}" gw="1" ae="true" ty="write"><iwr se="" ba="${bus}" in="${number}" dl="${hex(raw&255)}" dh="${hex(raw>>8)}" /></tbreq>`);
}
function parseParameter(s,bundle,bus,number){
  const root=s.match(/<tbres\b([^>]*)>/);
  if(!root)return null;
  const a=attrs(root[1]);
  if(a.bn!==String(bundle))return null;
  const rows=[...s.matchAll(/<iac\b([^>]*)\/?>/g)].map(m=>attrs(m[1]));
  if(a.st!=='OK'||a.emsg||rows.length!==1)throw Error('ISM7 Schreibantwort nicht bestätigt');
  const r=rows[0];
  if(r.st!=='OK'||normalizeBus(r.ba)!==bus||r.in!==String(number))
    throw Error('ISM7 Schreibtelegramm nicht bestätigt');
  return true;
}
function correctionRequest(bundle,raw){return parameterRequest(bundle,'0x30',10165,raw);}
function parseCorrection(s,bundle){return parseParameter(s,bundle,'0x30',10165);}
function systemRequest(sid){
  if(typeof sid!=='string'||!sid||sid.length>128||!/^[-a-zA-Z0-9_.{}]+$/.test(sid))throw Error('Keine gültige Session-ID für Geräteerkennung');
  return xml(`<read-systemconfig-request sid="${escapeXml(sid)}" />`);
}
function parseSystem(s,sid){
  const root=s.match(/<read-systemconfig-response\b([^>]*)>/);if(!root)return null;
  const a=attrs(root[1]);if(a.sid&&a.sid!==sid)return null;
  if(!/<busconfig\b/.test(s)||!/<busDevices\b/.test(s))throw Error('Unbekanntes Systemkonfigurationsformat');
  const devices=[];
  for(const m of s.matchAll(/<busDevice\b([^>]*)>/g)){
    const d=attrs(m[1]);let bus;try{bus=normalizeBus(d.ba);}catch{continue;}
    const clean=v=>typeof v==='string'?v.slice(0,512):'';
    devices.push({bus,deviceId:clean(d.did),softwareVersion:clean(d.sv),softwareRevision:clean(d.sr),configuration:clean(d.cfg)});
    if(devices.length>256)throw Error('Zu viele Busgeräte');
  }
  return devices;
}
function value(row,p){if(row.st!=='OK'||Number(row.in)!==p.number||normalizeBus(row.ba)!==p.bus)return undefined;
  const byte=v=>{if(typeof v!=='string'||!/^0x[0-9a-f]{1,2}$/i.test(v))throw Error('Invalid data byte');return parseInt(v,16);};
  let raw=byte(row.dl)+256*byte(row.dh);if(p.signed&&raw>=32768)raw-=65536;return raw*p.scale+p.offset;
}
module.exports={TYPES,frame,Decoder,login,loginState,loginResponse,points,readRequest,readEnvelope,parseRead,systemRequest,parseSystem,value,correctionRequest,parseCorrection,parameterRequest,parseParameter};
