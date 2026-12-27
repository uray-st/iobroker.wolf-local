'use strict';
const pkg=require('../package.json');
const numeric=['configuredPoints','validPoints','unavailablePoints','freshPoints','stalePoints','unknownPoints','connectionAttempts','disconnects','reconnections','consecutiveFailures','pollDurationMs','pollIntervalActualMs','pushUpdates','pushFailures','scanCandidates','scanChecked','scanFound','scanUnavailable','scanInconclusive','scanRemaining','priorityBatchLimit'];
const enums={
  connectionStatus:['initializing','connecting','connected','polling','retry_wait','blocked'],
  mode:['initializing','inventory-only','reading'],
  pollMode:['full','priority','inventory-only'],
  addressStatus:['pending','resolved','partial','empty','disabled','disconnected','unavailable'],
  writeStatus:['disabled','blocked','ready','queued','checking','confirmed','unchanged','uncertain','rejected']
};
function errorKind(message){
  if(typeof message!=='string'||!message)return 'none';
  if(/fingerabdruck|zertifikat|certificate|tls|pfx/i.test(message))return 'tls-or-certificate';
  if(/passwort|login|anmeldung|pending/i.test(message))return 'authentication';
  if(/timeout|zeitüberschreitung/i.test(message))return 'timeout';
  if(/econn|enet|ehost|verbindung|socket/i.test(message))return 'connection';
  return 'other';
}
function report(values,devices,config,unavailable=[]){
  const stats={};
  for(const k of numeric)if(Number.isFinite(values[k]))stats[k]=values[k];
  for(const [k,allowed] of Object.entries(enums))if(allowed.includes(values[k]))stats[k]=values[k];
  if(typeof values.connection==='boolean')stats.connection=values.connection;
  if(typeof values.pushActive==='boolean')stats.pushActive=values.pushActive;
  // Only protocol numeric model codes and firmware versions, no raw config,
  // device identifiers, custom point names, passwords, paths, or raw error text.
  const hex=v=>typeof v==='string'&&/^0x[0-9a-f]{1,2}$/i.test(v)?v:null;
  const ver=v=>typeof v==='string'&&/^\d{1,5}(?:[.]\d{1,5}){0,3}$/.test(v)?v:null;
  // Identify unavailable parameters by numeric PTID only, never custom IDs.
  const unavailableParameters=[...new Set(unavailable.filter(n=>Number.isSafeInteger(n)&&n>=0&&n<=9999999))].slice(0,2000);
  return {schema:1,adapter:pkg.version,node:process.version,platform:process.platform,
    settings:{priority:config.priorityEnabled===true,push:config.enablePush!==false,scan:config.autoScan===true},
    stats:{...stats,lastErrorCategory:errorKind(values.lastError)},devices:(devices||[]).slice(0,256).map(d=>({bus:hex(d.bus),model:hex(d.deviceId),firmware:ver(d.softwareVersion),revision:ver(d.softwareRevision)})),
    unavailableParameters};
}
module.exports={report};
