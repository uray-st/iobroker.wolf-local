'use strict';
const fs=require('node:fs'),path=require('node:path');
const M=require('./mapping');
const LEGACY='/opt/iobroker/iobroker-data/wolf-local';
const MAX=2*1024*1024;
function paths(namespace,config){
  const n=/^wolf-local\.(\d+)$/.exec(namespace);
  if(!n)throw Error('Ungültige Instanznummer');
  const dir=n[1]==='0'?LEGACY:LEGACY+'.'+n[1];
  return {dir,pfx:config.pfxPath||path.join(dir,'client.pfx'),mapping:config.mappingPath||path.join(dir,'mapping.json'),
    catalog:config.catalogPath||path.join(dir,'catalog.json'),progress:path.join(dir,'scan-progress.json'),proposal:path.join(dir,'mapping-proposed.json'),energy:path.join(dir,'energy-accounting.json')};
}
function parse(text,kind){
  if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>MAX)throw Error('JSON-Datei zu groß oder ungültig (max. 2 MiB)');
  let object;
  try{object=JSON.parse(text);}catch{throw Error('Ungültige JSON-Datei');}
  if(!object||typeof object!=='object'||Array.isArray(object)||(object.version!==undefined&&object.version!==1))throw Error('Unbekannte JSON-Version');
  if(kind==='catalog'&&(object.profile!=='CHA-BM2-MM-tested-v1'||!Array.isArray(object.physical)))throw Error('Nicht unterstützter Parameterkatalog');
  const points=M.validate(object.points);
  const ids=new Set();
  if(kind !== 'catalog')for(const p of points)for(const d of M.stateDefs(p)){
    for(const id of ids)if(id===d.id||id.startsWith(d.id+'.')||d.id.startsWith(id+'.'))throw Error('State/Kanal-Konflikt im Mapping');
    ids.add(d.id);
  }
  return {...object,points};
}
function load(config,key,file,read=fs.readFileSync){
  const upload=config[key];
  return parse(upload===undefined||upload===''?read(file,'utf8'):upload,key==='catalogData'?'catalog':'mapping');
}
function reviewed(scan){
  if(!scan||scan.stats().remaining!==0)throw Error('Parameterprüfung noch nicht vollständig abgeschlossen');
  const points=[...scan.base,...scan.extra.filter(p=>scan.results[p.id]==='ok')];
  if(!points.length)throw Error('Keine lesbaren Parameter gefunden');
  const data=JSON.stringify({version:1,profile:'CHA-BM2-MM-tested-v1',points});
  parse(data,'mapping');
  return data;
}
module.exports={paths,parse,load,reviewed,MAX};
