#!/usr/bin/env node
'use strict';
// Offline review only: never changes the active mapping, scan or adapter settings.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {Scan}=require('../lib/scan');
const M=require('../lib/mapping');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
function review(dir,active=path.join(dir,'mapping.json')){
  const catalog=read(path.join(dir,'catalog.json'));
  const original=read(active),base=M.validate(original.points);
  if(original.version!==1)throw Error('Unbekannte Mapping-Version');
  const progress=path.join(dir,'scan-progress.json'),proposal=path.join(dir,'mapping-proposed.json');
  if(!fs.existsSync(progress)||!fs.existsSync(proposal))throw Error('Scan-Dateien fehlen');
  // Loading Scan validates the saved digest against the exact catalog, baseline
  // and tested physical profile. It does not write anything by itself.
  const scan=new Scan(catalog,catalog.physical,base,progress,proposal,active);
  const stats=scan.stats();
  if(stats.remaining!==0)throw Error('Scan noch nicht abgeschlossen: '+stats.remaining+' Kandidaten offen');
  const extra=scan.extra.filter(p=>scan.results[p.id]==='ok');
  const candidate=read(proposal);
  if(candidate.version!==1||candidate.profile!==catalog.profile)throw Error('Unbekannte Vorschlagsversion/Profil');
  try{assert.deepEqual(M.validate(candidate.points),[...scan.base,...extra]);}
  catch{throw Error('Vorschlag stimmt nicht mit geprüftem Scan überein; keine Übernahme');}
  // Preserve every original point byte-for-byte in meaning, including optional
  // metadata not needed for reads. The validated additions remain separate.
  return {stats,extra,mapping:{...original,points:[...original.points,...extra]}};
}
function writeReviewed(file,mapping,protectedPaths=[]){
  const target=path.resolve(file);
  if(protectedPaths.some(p=>path.resolve(p)===target))throw Error('Eine bestehende Quelldatei darf nicht überschrieben werden');
  // Atomic publish without replacing an existing file or symlink. A process
  // interruption may leave an inactive temporary file, never a partial target.
  const data=JSON.stringify(mapping,null,2)+'\n';
  const tmp=path.join(path.dirname(target),'.wolf-review-'+crypto.randomBytes(8).toString('hex'));
  let fd;
  try{
    fd=fs.openSync(tmp,'wx',0o640);fs.writeFileSync(fd,data);fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;fs.linkSync(tmp,target);
  }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
function main(){
  const args=process.argv.slice(2);
  if(![0,1,2].includes(args.length)||args.length===2&&args[1]!=='--write')throw Error('Aufruf: import-proposal.js [Datenordner] [--write]');
  const dir=args[0]||'/opt/iobroker/iobroker-data/wolf-local';
  if(dir.startsWith('--'))throw Error('Datenordner vor --write angeben');
  const active=path.join(dir,'mapping.json'),target=path.join(dir,'mapping-reviewed.json');
  const {stats,extra,mapping}=review(dir,active);
  console.log('Scan vollständig geprüft: '+stats.checked+'/'+stats.total+', '+stats.found+' lesbar, '+stats.unavailable+' nicht verfügbar, '+stats.inconclusive+' nicht abschließend geprüft.');
  for(const p of extra)console.log(p.id+'  '+(p.unit||''));
  console.log('Bestehende und neue Parameter: '+mapping.points.length);
  if(args[1]==='--write'){
    writeReviewed(target,mapping,[active,path.join(dir,'catalog.json'),path.join(dir,'scan-progress.json'),path.join(dir,'mapping-proposed.json')]);
    console.log('Separate, geprüfte Mapping-Datei geschrieben: '+target);
  }else console.log('Nur Vorschau; keine Dateien geändert.');
  console.log('Die aktive Zuordnung wird erst durch manuelle Auswahl der geprüften Datei in Admin geändert; autoScan vorher deaktivieren.');
}
if(require.main===module)try{main();}catch(e){console.error(e.message);process.exitCode=1;}
module.exports={review,writeReviewed};
