'use strict';
// Limited experimental write profile, derived from zivillian/ism7mqtt
// Resources/{parameter,converter,device}.xml and ISM7/Ism7Config.cs (GPL-3.0).
// PTID 340028: SS10, IN 10165, range -4..4, step 0.5.
// Only the direct heating circuit; no arbitrary telegram or parameter writes.
const M = require('./mapping');
const COMMAND = 'control.directHeatingCorrection';
const READ_ID = 'DHK_BM-2_0x35.Sollwertkorrektur';
function profile(points, config) {
  if (config.enableWrite !== true) return null;
  if (config.autoScan === true || config.discoverDevices === false ||
      config.useMapping === false || config.directHeatingWriteAddress?.toLowerCase() !== '0x30')
    throw Error('Schreiben benötigt Geräteerkennung, bestätigte Schreibadresse 0x30 und deaktivierten Scan');
  const p = points.find(x => x.id === READ_ID && x.parameterId === 340028);
  if (!p || p.bus.toLowerCase() !== '0x35' || p.kind !== 'number' ||
      p.telegrams.length !== 1 || p.telegrams[0] !== 10165 ||
      p.signed !== true || p.scale !== 0.1 || p.offset !== 0 ||
      p.service !== undefined || p.options)
    throw Error('Sollwertkorrektur-Mapping passt nicht zum geprüften Schreibprofil');
  return p;
}
function encode(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) ||
      value < -4 || value > 4 || !Number.isInteger(value * 2))
    throw Error('Nur -4 bis +4 in Schritten von 0,5 erlaubt');
  return (Math.round(value * 10) + 65536) % 65536;
}
const checks = [
  {id:'check.control',bus:'0x35',kind:'number',telegrams:[5266],scale:1,offset:0},
  {id:'check.mode',bus:'0x35',kind:'number',telegrams:[10155],scale:1,offset:0}
];
async function read(client, points) {
  const values=new Map();
  const result=await client.poll(M.makeBatches(points), async rows=>{
    for(const [id,value] of rows) values.set(id,value);
  });
  if(points.some(p=>!result.goodIds.has(p.id) || !Number.isFinite(values.get(p.id))))
    throw Error('Sicherheitsabfrage nicht vollständig lesbar');
  return values;
}
async function execute(client, p, value, canSend, publish) {
  const raw=encode(value);
  // Check the actual bus inventory on this session, not a cached discovery.
  const devices=await client.discover();
  if(!devices.some(d=>parseInt(d.bus,16)===0x35 && parseInt(d.deviceId,16)===0x20))
    throw Error('BM-2 an Bus 0x35 nicht eindeutig erkannt');
  const before=await read(client,[p,...checks]);
  const old=before.get(p.id);
  encode(old); // Reject unexpected or out-of-range values before writing.
  // C_3175 is not evaluated here; additionally require the point and both
  // explicit ClientChooseCondition dependencies to be readable.
  if(![0,1,3].includes(before.get('check.control')) ||
     before.get('check.mode')===13)
    throw Error('Betriebsbedingungen erlauben keine direkte Sollwertkorrektur');
  if(!canSend())throw Error('Schreibauftrag abgelaufen oder Verbindung gewechselt');
  if(old===value){await publish([[p.id,old]]);return {old,actual:old,changed:false};}
  // After invoking write, any error is treated as an uncertain outcome:
  // never resend automatically (including after a disconnect).
  try {
    await client.writeCorrection(raw);
    const after=await read(client,[p]);
    const actual=after.get(p.id);
    await publish([[p.id,actual]]);
    if(Math.abs(actual-value)>1e-8)throw Error('Rücklesewert stimmt nicht überein');
    return {old,actual,changed:true};
  } catch(e) {
    throw Object.assign(Error('Schreibergebnis nicht bestätigt; Istwert prüfen, kein automatisches Wiederholen'),{uncertain:true,cause:e});
  }
}
module.exports={COMMAND,READ_ID,profile,encode,execute};
