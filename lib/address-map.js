'use strict';
// Independently derived rules from the reference installation's exported
// DeviceTemplateId/ReadBusAddress/WriteBusAddress pairs. The systemconfig
// message reports physical devices, not logical write addresses.
// Unknown topologies are not extrapolated. No write probing.
const hex=v=>typeof v==='string'&&/^0x[0-9a-f]{1,2}$/i.test(v)?parseInt(v,16):null;
const fmt=v=>'0x'+v.toString(16).toUpperCase();
const RULES=Object.freeze([
  {key:'ism',templateId:190000,group:'ISM_0x00',read:0x00,write:0x00,physical:[],gateway:true},
  {key:'cha',templateId:270000,group:'CHA_0x8',read:0x08,write:0x03,physical:[[0x08,0x29]]},
  {key:'bm',templateId:220000,group:'BM-2_0x35',read:0x35,write:0x30,physical:[[0x35,0x20]],control:true,controlPhysical:[[0x08,0x29]]},
  {key:'direct',templateId:340000,group:'DHK_BM-2_0x35',read:0x35,write:0x30,physical:[[0x35,0x20]],control:true},
  {key:'mm',templateId:40000,group:'MM_0x51',read:0x51,write:0x51,physical:[[0x51,0x14]]},
  {key:'mixer',templateId:360000,group:'MK_BM-2_0x85',read:0x85,write:0x85,physical:[[0x35,0x20],[0x51,0x14]],virtual:true,control:true}
]);
function ruleFor(key){return RULES.find(r=>r.key===key);}
function route(rule,devices,points){
  const readBus=fmt(rule.read),expectedWrite=fmt(rule.write);
  const mapped=points.filter(p=>typeof p.id==='string'&&p.id.startsWith(rule.group+'.'));
  const checkAddress=(bus,id)=>{
    const at=devices.filter(d=>hex(d.bus)===bus);
    return at.length===1&&hex(at[0].deviceId)===id;
  };
  let reason='';
  if(rule.gateway&&(!devices.length||devices.some(d=>hex(d.bus)===0&&hex(d.deviceId)!==0x88)))reason='Gateway-Zuordnung nicht eindeutig';
  else if(!rule.physical.every(([bus,id])=>checkAddress(bus,id)))reason='Benötigte physische Busgeräte nicht eindeutig erkannt';
  else if(rule.virtual&&devices.some(d=>hex(d.bus)===rule.read))reason='Logische Busadresse durch physisches Gerät belegt';
  else if(rule.write!==rule.read&&devices.some(d=>hex(d.bus)===rule.write))reason='Schreibadresse durch physisches Gerät belegt';
  else if(mapped.some(p=>hex(p.bus)!==rule.read||
    (p.writeBusAddress!==undefined&&p.writeBusAddress!==null&&p.writeBusAddress!==''&&hex(p.writeBusAddress)!==rule.write)))
    reason='Widersprüchliche Adressangabe im Mapping';
  const controlReason=rule.controlPhysical&&!rule.controlPhysical.every(([bus,id])=>checkAddress(bus,id))?'Zusätzliches physisches Gerät für Steuerung nicht eindeutig erkannt':'';
  return {key:rule.key,templateId:rule.templateId,group:rule.group,readBus,
    writeBus:reason?null:expectedWrite,source:'reference-topology-rule',physical:rule.physical.map(([b,id])=>({bus:fmt(b),deviceId:fmt(id)})),
    status:reason?'blocked':'resolved',reason,mappedPoints:mapped.length,
    controlSupported:!!rule.control,controlReason,controlReady:!!rule.control&&!reason&&!controlReason&&mapped.length>0};
}
function inventory(devices,points=[]){
  const rows=RULES.filter(r=>(r.gateway&&devices.length>0)||r.physical.some(([b])=>devices.some(d=>hex(d.bus)===b))||
    points.some(p=>typeof p.id==='string'&&p.id.startsWith(r.group+'.'))).map(r=>route(r,devices,points));
  // Report other discovered devices but do not assign guessed write addresses.
  const unknown=devices.filter(d=>!RULES.some(r=>(r.gateway&&hex(d.bus)===0&&hex(d.deviceId)===0x88)||r.physical.some(([b,id])=>hex(d.bus)===b&&hex(d.deviceId)===id)));
  for(const d of unknown)rows.push({key:'unknown',templateId:null,group:null,readBus:d.bus,writeBus:null,
    source:'live-inventory',physical:[{bus:d.bus,deviceId:d.deviceId}],status:'blocked',
    reason:'Keine bestätigte Adressregel für dieses Gerät',mappedPoints:0,controlSupported:false,controlReady:false});
  return rows;
}
function requireCircuit(key,devices,points){
  const rule=ruleFor(key);
  if(!rule?.control)throw Error('Kein freigegebenes Adressprofil');
  const result=route(rule,devices,points);
  if(!result.controlReady)throw Error('Busadresszuordnung nicht eindeutig: '+(result.reason||result.controlReason||'Keine passende Parameterzuordnung'));
  return result;
}
module.exports={ruleFor,inventory,requireCircuit,fmt};
