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

// Additional explicit profiles; no discovery-based automatic permission.
// Heating curve removal conditions C_3094/C_3099 are not evaluated. All four
// parameters must be readable and explicitly enabled by the operator.
const CURVE=[
  {key:'CurveBase',name:'Sockeltemperatur Heizkurve',delta:12,number:10107,min:10,max:60,step:1},
  {key:'CurveStart',name:'Startpunkt Heizkurve',delta:13,number:10110,min:0,max:40,step:1},
  {key:'CurveOutdoor',name:'Normaußentemperatur Heizkurve',delta:14,number:10111,min:-25,max:0,step:1},
  {key:'CurveFlow',name:'Vorlauftemperatur Heizkurve',delta:15,number:10108,min:25,max:90,step:1}
];
const CIRCUITS=[
  {key:'direct',label:'Direkter Heizkreis',group:'DHK_BM-2_0x35',bus:'0x35',writeBus:'0x30',base:340000,correction:340028,flag:'enableDirectCurve',cap:'directCurveMaxFlow'},
  {key:'mixer',label:'Mischerkreis 1',group:'MK_BM-2_0x85',bus:'0x85',writeBus:'0x80',base:360000,correction:360050,flag:'enableMixerCurve',cap:'mixerCurveMaxFlow'}
];
const CATALOG=CIRCUITS.flatMap(c=>[
  {command:'control.'+c.key+'HeatingCorrection',name:c.label+': Temperaturanpassung (Sollwertkorrektur)',c,parameterId:c.correction,number:10165,min:-4,max:4,step:0.5},
  ...CURVE.map(v=>({...v,command:'control.'+c.key+v.key,name:c.label+': '+v.name,c,parameterId:c.base+v.delta,unit:'°C',curve:true}))
]);
function exactPoint(points,def){
  const match=points.filter(p=>p.parameterId===def.parameterId&&
    p.id.startsWith(def.c.group+'.')&&p.bus.toLowerCase()===def.c.bus&&
    p.kind==='number'&&p.telegrams.length===1&&p.telegrams[0]===def.number&&
    p.signed===true&&p.scale===0.1&&p.offset===0&&p.service===undefined&&!p.options);
  if(match.length!==1)throw Error('Kein eindeutiges Mapping für PTID '+def.parameterId);
  return match[0];
}
function profiles(points,config){
  const active=new Map(),status=[];
  let primary,baseError='';
  try{primary=profile(points,config);}catch(e){baseError=e.message;}
  for(const def of CATALOG){
    let reason='',point,curvePoints,cap;
    if(config.enableWrite!==true)reason='Schreibfunktion deaktiviert';
    else if(!primary)reason=baseError||'Direktes Grundprofil fehlt';
    else if(def.c.key==='mixer'&&(config.enableMixerWrite!==true||config.mixerHeatingWriteAddress?.toLowerCase()!=='0x80'))reason='Mischerkreis-Freigabe/Schreibadresse fehlt';
    else if(def.curve&&config[def.c.flag]!==true)reason='Heizkurvenfreigabe fehlt';
    else if(def.curve&&(!Number.isInteger(config[def.c.cap])||config[def.c.cap]<25||config[def.c.cap]>90))reason='Bestätigte maximale Heizkurven-Vorlauftemperatur fehlt';
    else try{
      point=exactPoint(points,def);
      if(def.curve){
        cap=config[def.c.cap];
        curvePoints=CATALOG.filter(x=>x.c===def.c&&x.curve).map(x=>({...x,point:exactPoint(points,x)}));
      }
      active.set(def.command,{...def,point,curvePoints,cap});
    }catch(e){reason=e.message;}
    const max=def.curve&&cap&&['CurveBase','CurveFlow'].includes(def.key)?Math.min(def.max,cap):def.max;
    status.push({command:def.command,parameterId:def.parameterId,readId:point?.id??null,enabled:!reason,reason,min:def.min,max,step:def.step,unit:def.unit||'',requiresLiveRead:true});
  }
  return {active,status,baseError};
}
function encodeProfile(def,value){
  if(typeof value!=='number'||!Number.isFinite(value)||value<def.min||value>def.max||
     !Number.isInteger(value/def.step))throw Error('Ungültiger Wert für '+def.name);
  return (Math.round(value*10)+65536)%65536;
}
function validateCurve(curve,values,cap){
  for(const v of curve)encodeProfile(v,values.get(v.point.id));
  const get=key=>values.get(curve.find(v=>v.key===key).point.id);
  if(get('CurveBase')>get('CurveFlow')||get('CurveOutdoor')>=get('CurveStart')||
      get('CurveFlow')>cap||get('CurveBase')>cap)
    throw Error('Heizkurve außerhalb der bestätigten Anlagenbegrenzung oder unplausibel');
}
async function executeProfile(client,def,value,canSend,publish){
  if(def.command===COMMAND)return execute(client,def.point,value,canSend,publish);
  const raw=encodeProfile(def,value);
  const devices=await client.discover();
  const detected=(bus,id)=>devices.some(d=>parseInt(d.bus,16)===bus&&parseInt(d.deviceId,16)===id);
  if(!detected(0x35,0x20)||(def.c.key==='mixer'&&!detected(0x51,0x14)))
    throw Error('BM-2/Mischermodul nicht eindeutig erkannt');
  const conditionPoints=checks.map(p=>({...p,bus:def.c.bus}));
  const readPoints=def.curve?def.curvePoints.map(v=>v.point):[def.point];
  const before=await read(client,[...readPoints,...conditionPoints]);
  const old=before.get(def.point.id);
  encodeProfile(def,old);
  if(![0,1,3].includes(before.get('check.control'))||before.get('check.mode')===13)
    throw Error('Reglertyp/Betriebsbedingungen erlauben keinen Schreibzugriff');
  if(def.curve){
    validateCurve(def.curvePoints,before,def.cap);
    if(Math.abs(value-old)>1)throw Error('Heizkurve nur um maximal 1 °C pro Auftrag ändern');
    const proposed=new Map(before);proposed.set(def.point.id,value);
    validateCurve(def.curvePoints,proposed,def.cap);
  }
  if(!canSend())throw Error('Schreibauftrag abgelaufen oder Verbindung gewechselt');
  if(old===value){await publish([[def.point.id,old]]);return {old,actual:old,changed:false};}
  try{
    await client.writeParameter(def.c.writeBus,def.number,raw);
    const after=await read(client,readPoints);
    await publish(readPoints.map(p=>[p.id,after.get(p.id)]));
    if(def.curve){
      validateCurve(def.curvePoints,after,def.cap);
      if(readPoints.some(p=>p.id!==def.point.id&&Math.abs(after.get(p.id)-before.get(p.id))>1e-8))
        throw Error('Weitere Heizkurvenparameter verändert');
    }
    const actual=after.get(def.point.id);
    if(Math.abs(actual-value)>1e-8)throw Error('Rücklesewert stimmt nicht überein');
    return {old,actual,changed:true};
  }catch(e){throw Object.assign(Error('Schreibergebnis nicht bestätigt; Istwert prüfen, kein automatisches Wiederholen'),{uncertain:true,cause:e});}
}
Object.assign(module.exports,{CATALOG,profiles,encodeProfile,executeProfile});
