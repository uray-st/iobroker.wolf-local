'use strict';
// Limited experimental write profile, derived from zivillian/ism7mqtt
// Resources/{parameter,converter,device}.xml and ISM7/Ism7Config.cs (GPL-3.0).
// PTID 340028: SS10, IN 10165, range -4..4, step 0.5.
// Fixed user-facing profiles only; no arbitrary telegram or parameter writes.
const M = require('./mapping');
const A = require('./address-map');
const COMMAND = 'control.directHeatingCorrection';
const READ_ID = 'DHK_BM-2_0x35.Sollwertkorrektur';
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
async function read(client, points, allowNullControl=false) {
  const values=new Map();
  const result=await client.poll(M.makeBatches(points), async rows=>{
    for(const [id,value] of rows) values.set(id,value);
    for(const p of points)if(p.options&&values.has(p.id+'.value'))values.set(p.id,values.get(p.id+'.value'));
  });
  for(const p of points){
    if(result.goodIds.has(p.id)&&Number.isFinite(values.get(p.id)))continue;
    if(allowNullControl&&p.id==='check.control'&&!result.goodIds.has(p.id)&&
       result.unavailableIds?.has(p.id)&&values.get(p.id)===undefined){
      values.set(p.id,null);continue;
    }
    throw Error('Sicherheitsabfrage nicht vollständig lesbar: '+p.id);
  }
  return values;
}
async function execute(client, p, value, canSend, publish, addressPoints=[p], onInventory=()=>{}) {
  const raw=encode(value);
  // Check the actual bus inventory on this session, not a cached discovery.
  const devices=await client.discover();
  await onInventory(devices);
  const route=A.requireCircuit('direct',devices,addressPoints);
  if(route.writeBus!=='0x30')throw Error('Unerwartete direkte Schreibadresse');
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
module.exports={COMMAND,READ_ID,encode,execute};

// Fixed allowlist from the XML and ism7mqtt read/write address convention.
// A single explicit global opt-in covers matching profiles. All parameters must
// still pass fresh read and inventory checks; removal conditions are not evaluated.
const CURVE=[
  {key:'CurveBase',name:'Sockeltemperatur Heizkurve',delta:12,number:10107,min:10,max:60,step:1},
  {key:'CurveStart',name:'Startpunkt Heizkurve',delta:13,number:10110,min:0,max:40,step:1},
  {key:'CurveOutdoor',name:'Normaußentemperatur Heizkurve',delta:14,number:10111,min:-25,max:0,step:1},
  {key:'CurveFlow',name:'Vorlauftemperatur Heizkurve',delta:15,number:10108,min:25,max:90,step:1}
];
// Commands retain their existing IDs; buses come from the reference rule registry.
const CIRCUITS=[
  {key:'direct',label:'Direkter Heizkreis',base:340000,correction:340028,legacyAddress:'directHeatingWriteAddress',cap:'directCurveMaxFlow'},
  {key:'mixer',label:'Mischerkreis 1',base:360000,correction:360050,legacyAddress:'mixerHeatingWriteAddress',cap:'mixerCurveMaxFlow'}
].map(c=>{const r=A.ruleFor(c.key);return {...c,group:r.group,bus:A.fmt(r.read),writeBus:A.fmt(r.write)};});
const OPERATING=[
  {key:'SavingsFactor',name:'Sparfaktor',delta:6,number:10113,min:0,max:10,step:0.5},
  {key:'SummerThreshold',name:'Winter/Sommer Umschaltung',delta:7,number:278,min:0,max:40,step:0.5,unit:'°C'},
  {key:'EcoAbs',name:'ECO/ABS',delta:8,number:279,min:-10,max:40,step:0.5,unit:'°C'},
  {key:'RoomInfluence',name:'Raumeinfluss',delta:10,number:651,min:0,max:1,step:1,wireScale:1,options:{0:'Aus',1:'Ein'}},
  {key:'Program',name:'Programmwahl',directId:340030,mixerId:360065,number:10100,min:0,max:3,step:1,wireScale:1,options:{0:'Standby',1:'Auto',2:'Permanent',3:'Sparen'}},
  // Heating timetable selector only (not the timetable contents). PTID 340016/360016, IN 10159, US.
  {key:'ScheduleProgram',name:'Zeitprogramm Heizen (Auswahl)',delta:16,number:10159,min:1,max:3,step:1,wireScale:1,options:{1:'1',2:'2',3:'3'},requireOptions:true},
  // The actual circuit type (read-only IN 9024), not the configured type IN 9005,
  // must be confirmed immediately before these variant-specific commands.
  {key:'CombinedProgram',name:'Programmwahl Heizen/Kühlen',directId:340047,mixerId:360134,number:9025,min:0,max:6,step:1,wireScale:1,options:{0:'Standby',1:'Auto',2:'Auto Heizen',3:'Auto Kühlen',4:'Permanent',5:'Permanent Kühlen',6:'Sparen'},requireOptions:true,circuitTypes:[1]},
  {key:'CoolingProgram',name:'Programmwahl Kühlen',directId:340048,mixerId:360135,number:9026,min:0,max:2,step:1,wireScale:1,options:{0:'Standby',1:'Auto',2:'Permanent Kühlen'},requireOptions:true,circuitTypes:[2]},
  {key:'CoolingScheduleProgram',name:'Zeitprogramm Kühlen (Auswahl)',directId:340059,mixerId:360151,number:10822,min:1,max:3,step:1,wireScale:1,options:{1:'1',2:'2',3:'3'},requireOptions:true,circuitTypes:[1,2]},
  {key:'CoolingRoomInfluence',name:'Raumeinfluss Kühlen',directId:340050,mixerId:360136,number:9007,min:0,max:1,step:1,wireScale:1,options:{0:'Aus',1:'Ein'},requireOptions:true,circuitTypes:[1,2]},
  {key:'DayTemperature',name:'Tagtemperatur (Reglertyp 3)',directId:340040,mixerId:360084,number:10109,min:5,max:30,step:0.5,unit:'°C',controlTypes:[3]}
];
const BM=A.ruleFor('bm');
const WATER_CIRCUIT={key:BM.key,label:'BM-2',base:BM.templateId,group:BM.group,bus:A.fmt(BM.read),writeBus:A.fmt(BM.write)};
const WATER=[
  {command:'control.bmHotWaterOnce',name:'BM-2: 1x Warmwasser',c:WATER_CIRCUIT,parameterId:220042,number:10117,min:0,max:1,step:1,wireScale:1,options:{0:'Aus',1:'Ein'},requireOptions:true,water:true,operating:true},
  {command:'control.bmCirculationSchedule',name:'BM-2: Zeitprogramm Zirkulation',c:WATER_CIRCUIT,parameterId:220019,number:10157,min:1,max:3,step:1,wireScale:1,options:{1:'1',2:'2',3:'3'},requireOptions:true,water:true,operating:true}
];
const CATALOG=CIRCUITS.flatMap(c=>[
  {command:'control.'+c.key+'HeatingCorrection',name:c.label+': Temperaturanpassung (Sollwertkorrektur)',c,parameterId:c.correction,number:10165,min:-4,max:4,step:0.5},
  ...CURVE.map(v=>({...v,command:'control.'+c.key+v.key,name:c.label+': '+v.name,c,parameterId:c.base+v.delta,unit:'°C',curve:true})),
  ...OPERATING.map(v=>({...v,command:'control.'+c.key+v.key,name:c.label+': '+v.name,c,parameterId:v[c.key+'Id']??c.base+v.delta,operating:true}))
]).concat(WATER);
function exactPoint(points,def){
  const match=points.filter(p=>p.parameterId===def.parameterId&&
    p.id.startsWith(def.c.group+'.')&&(def.command!==COMMAND||p.id===READ_ID)&&p.bus.toLowerCase()===def.c.bus&&
    p.kind==='number'&&p.telegrams.length===1&&p.telegrams[0]===def.number&&
    p.signed===(def.wireScale!==1)&&p.scale===(def.wireScale??0.1)&&p.offset===0&&p.service===undefined&&
    (def.options?((!p.options&&!def.requireOptions)||!!p.options&&Object.keys(p.options).length===Object.keys(def.options).length&&Object.entries(def.options).every(([k,v])=>p.options[k]===v)):!p.options)&&
    (!p.writeBusAddress||String(p.writeBusAddress).toLowerCase()===def.c.writeBus));
  if(match.length!==1)throw Error('Kein eindeutiges Mapping für PTID '+def.parameterId);
  return match[0];
}
// The presence flag is a read-only CHA point, not inferred from tank temperatures.
// Require exact definitions for the presence and BM-2 direct DHW control-source
// flags as well as the actual command target. No guess if either mapping is absent.
function waterChecks(points){
  const one=(id,group,bus,predicate)=>{
    const matches=points.filter(p=>p.parameterId===id&&p.id.startsWith(group+'.')&&
      p.bus.toLowerCase()===bus&&p.telegrams.length===1&&p.service===undefined&&predicate(p));
    if(matches.length!==1)throw Error('Keine eindeutige Warmwasser-Sicherheitszuordnung für PTID '+id);
    return matches[0];
  };
  const presence=one(270062,'CHA_0x8','0x8',p=>p.kind==='number'&&p.signed===false&&p.scale===1&&p.offset===0&&p.telegrams[0]===12435&&!p.options);
  const source=one(220138,'BM-2_0x35','0x35',p=>p.kind==='bit'&&p.telegrams[0]===10923&&p.bit===8&&p.on===1&&
    p.options?.[0]==='BM-2'&&p.options?.[1]==='SmartHome'&&Object.keys(p.options).length===2);
  return [presence,source];
}
// Freeze both lists by exact command, so a future catalog addition never inherits consent.
const CONFIRMED=new Set(['direct','mixer'].flatMap(c=>[
  'HeatingCorrection','CurveBase','CurveStart','CurveOutdoor','CurveFlow',
  'SavingsFactor','SummerThreshold','EcoAbs','RoomInfluence','Program','ScheduleProgram'
].map(k=>'control.'+c+k)));
const EXPERIMENTAL=new Set(['direct','mixer'].flatMap(c=>[
  'CombinedProgram','CoolingProgram','CoolingScheduleProgram','CoolingRoomInfluence','DayTemperature'
].map(k=>'control.'+c+k)).concat(['control.bmHotWaterOnce','control.bmCirculationSchedule']));
function profiles(points,config){
  const active=new Map(),status=[];
  const globallyEnabled=config.enableConfirmedWrites===true||config.enableExperimentalWrites===true;
  const baseError=globallyEnabled&&(config.autoScan===true||config.discoverDevices===false||config.useMapping===false)
    ?'Schreiben benötigt Geräteerkennung, Zuordnung und deaktivierten Scan':'';
  for(const def of CATALOG){
    let reason='',point,curvePoints,cap,waterPoints;
    const legacy=config[def.c.legacyAddress];
    const verified=CONFIRMED.has(def.command), experimental=EXPERIMENTAL.has(def.command);
    if(!verified&&!experimental)reason='Nicht für diese Beta freigegeben';
    else if(verified?config.enableConfirmedWrites!==true:config.enableExperimentalWrites!==true)
      reason=verified?'Bestätigte Schreibprofile nicht freigegeben':'Unbestätigte experimentelle Schreibprofile nicht freigegeben';
    else if(baseError)reason=baseError;
    else if(legacy&&String(legacy).toLowerCase()!==def.c.writeBus)reason='Abweichende bisherige Schreibadresse; kein eindeutiges Profil';
    else try{
      point=exactPoint(points,def);
      if(def.water)waterPoints=waterChecks(points);
      if(def.curve){
        // A previously confirmed/optional lower or upper limit is not a second
        // permission. Without it, use the currently read design flow as cap,
        // never infer that a plant can safely handle the XML maximum.
        const requested=config[def.c.cap];
        if(requested!==undefined&&requested!==0&&(!Number.isInteger(requested)||requested<25||requested>90))
          throw Error('Ungültige optionale Heizkurven-Obergrenze');
        cap=requested||null;
        curvePoints=CATALOG.filter(x=>x.c===def.c&&x.curve).map(x=>({...x,point:exactPoint(points,x)}));
      }
      active.set(def.command,{...def,point,curvePoints,cap,waterPoints,addressPoints:points.filter(p=>p.id.startsWith(def.c.group+'.')||(def.water&&p.id.startsWith('CHA_0x8.')))});
    }catch(e){reason=e.message;}
    const max=def.curve&&cap&&['CurveBase','CurveFlow'].includes(def.key)?Math.min(def.max,cap):def.max;
    status.push({command:def.command,verification:verified?'reference-hardware':experimental?'simulation-only':'not-approved',parameterId:def.parameterId,readId:point?(point.id+(point.options?'.value':'')):null,
      readBus:def.c.bus,writeBus:def.c.writeBus,enabled:!reason,reason,min:def.min,max,step:def.step,
      unit:def.unit||'',requiresLiveRead:true,...(def.water?{requiresHotWater:true,requiresBmControl:true}:{}),...(def.circuitTypes?{requiredCircuitTypes:def.circuitTypes}:{}),...(def.options?{options:def.options}:{}), ...(def.curve?{flowLimit:cap??'current-read-flow'}:{})});
  }
  return {active,status,baseError:baseError||(globallyEnabled&&!active.size?'Keine eindeutigen Schreibprofile in der Zuordnung': '')};
}
function encodeProfile(def,value){
  if(typeof value!=='number'||!Number.isFinite(value)||value<def.min||value>def.max||
     !Number.isInteger(value/def.step))throw Error('Ungültiger Wert für '+def.name);
  return (Math.round(value/(def.wireScale??0.1))+65536)%65536;
}
function validateCurve(curve,values,cap){
  for(const v of curve)encodeProfile(v,values.get(v.point.id));
  const get=key=>values.get(curve.find(v=>v.key===key).point.id);
  if(get('CurveBase')>get('CurveFlow')||get('CurveOutdoor')>=get('CurveStart')||
      get('CurveFlow')>cap||get('CurveBase')>cap)
    throw Error('Heizkurve außerhalb der bestätigten bzw. aktuell gelesenen Obergrenze oder unplausibel');
}
async function executeWater(client,def,value,raw,devices,canSend,publish){
  const mapped=def.addressPoints??[def.point];
  // Verify the exact physical CHA route as well, including conflicting mappings.
  const cha=A.inventory(devices,mapped).find(r=>r.key==='cha');
  if(cha?.status!=='resolved')throw Error('CHA-Warmwasserzuordnung nicht eindeutig');
  const [presence,source]=def.waterPoints;
  const points=[def.point,presence,source];
  const validate=values=>{
    if(values.get(presence.id)!==1)throw Error('Warmwasser nicht live als vorhanden bestätigt');
    if(values.get(source.id)!==0)throw Error('Direktes Warmwasser nicht durch BM-2 gesteuert');
  };
  const before=await read(client,points);
  validate(before);
  const old=before.get(def.point.id);
  encodeProfile(def,old);
  if(!canSend())throw Error('Schreibauftrag abgelaufen oder Verbindung gewechselt');
  if(old===value){await publish(M.states(def.point,old));return {old,actual:old,changed:false};}
  try{
    await client.writeParameter(def.c.writeBus,def.number,raw);
    const after=await read(client,points);
    validate(after);
    const actual=after.get(def.point.id);
    await publish(M.states(def.point,actual));
    if(actual!==value)throw Error('Rücklesewert stimmt nicht überein');
    return {old,actual,changed:true};
  }catch(e){throw Object.assign(Error('Schreibergebnis nicht bestätigt; Istwert prüfen, kein automatisches Wiederholen'),{uncertain:true,cause:e});}
}
async function executeProfile(client,def,value,canSend,publish,onInventory=()=>{}){
  if(def.command===COMMAND)return execute(client,def.point,value,canSend,publish,def.addressPoints,onInventory);
  const raw=encodeProfile(def,value);
  const devices=await client.discover();
  await onInventory(devices);
  const route=A.requireCircuit(def.c.key,devices,def.addressPoints??[def.point]);
  if(route.readBus!==def.c.bus||route.writeBus!==def.c.writeBus)throw Error('Schreibprofil stimmt nicht mit Live-Adresszuordnung überein');
  if(def.water)return executeWater(client,def,value,raw,devices,canSend,publish);
  const conditionPoints=checks.map(p=>({...p,bus:route.readBus}));
  if(def.circuitTypes)conditionPoints.push({id:'check.circuitType',bus:route.readBus,kind:'number',telegrams:[9024],signed:false,scale:1,offset:0});
  const readPoints=def.curve?def.curvePoints.map(v=>v.point):[def.point];
  // XML 360050 explicitly permits a null regulator type. For other
  // mixer profiles without a required concrete type, apply the same narrow
  // availability exception; day-temperature writes still require type 3.
  const allowNullControl=def.c.key==='mixer'&&!def.controlTypes;
  let before=await read(client,[...readPoints,...conditionPoints],allowNullControl);
  if(before.get('check.control')===null){
    // Require a second complete live response, with an explicit correlated
    // per-info unavailability (TO or the verified mixer ER) or a valid value.
    // No cached values, no transport errors.
    before=await read(client,[...readPoints,...conditionPoints],allowNullControl);
  }
  const old=before.get(def.point.id);
  encodeProfile(def,old);
  if((!(allowNullControl&&before.get('check.control')===null)&&!(def.controlTypes??(def.operating?[0,1,2,3,4]:[0,1,3])).includes(before.get('check.control')))||before.get('check.mode')===13)
    throw Error('Reglertyp/Betriebsbedingungen erlauben keinen Schreibzugriff');
  if(def.circuitTypes&&!def.circuitTypes.includes(before.get('check.circuitType')))throw Error('Aktuelle Kreisart erlaubt keinen Schreibzugriff');
  const cap=def.curve?(def.cap??before.get(def.curvePoints.find(v=>v.key==='CurveFlow').point.id)):null;
  if(def.curve){
    validateCurve(def.curvePoints,before,cap);
    if(Math.abs(value-old)>1)throw Error('Heizkurve nur um maximal 1 °C pro Auftrag ändern');
    const proposed=new Map(before);proposed.set(def.point.id,value);
    validateCurve(def.curvePoints,proposed,cap);
  }
  if(!canSend())throw Error('Schreibauftrag abgelaufen oder Verbindung gewechselt');
  if(old===value){await publish(M.states(def.point,old));return {old,actual:old,changed:false};}
  try{
    await client.writeParameter(route.writeBus,def.number,raw);
    const after=await read(client,def.circuitTypes?[...readPoints,conditionPoints.find(p=>p.id==='check.circuitType')]:readPoints);
    if(def.circuitTypes&&after.get('check.circuitType')!==before.get('check.circuitType'))throw Error('Kreisart während Schreibauftrag geändert');
    await publish(readPoints.flatMap(p=>M.states(p,after.get(p.id))));
    if(def.curve){
      validateCurve(def.curvePoints,after,cap);
      if(readPoints.some(p=>p.id!==def.point.id&&Math.abs(after.get(p.id)-before.get(p.id))>1e-8))
        throw Error('Weitere Heizkurvenparameter verändert');
    }
    const actual=after.get(def.point.id);
    if(Math.abs(actual-value)>1e-8)throw Error('Rücklesewert stimmt nicht überein');
    return {old,actual,changed:true};
  }catch(e){throw Object.assign(Error('Schreibergebnis nicht bestätigt; Istwert prüfen, kein automatisches Wiederholen'),{uncertain:true,cause:e});}
}
Object.assign(module.exports,{CATALOG,profiles,encodeProfile,executeProfile});
