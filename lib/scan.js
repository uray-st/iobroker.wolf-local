'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const M=require('./mapping');
const hex=s=>typeof s==='string'&&/^0x[0-9a-f]{1,2}$/i.test(s)?parseInt(s,16):NaN;
const deviceKey=d=>{const b=hex(d.bus),i=hex(d.deviceId);if(!Number.isInteger(b)||!Number.isInteger(i))throw Error('Ungültige Gerätekennung');return b+':'+i;};
const identity=p=>JSON.stringify([p.id.split('.')[0],hex(p.bus),p.parameterId??null,p.parameterId===undefined?p.telegrams:null]);
const unique=points=>{const m=new Map();for(const p of points){const k=identity(p);if(m.has(k))throw Error('Mehrdeutige Parameter-ID: '+p.id);m.set(k,p);}return m;};
const sorted=v=>v&&typeof v==='object'?(Array.isArray(v)?v.map(sorted):Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])]))):v;
const definition=p=>JSON.stringify(sorted(Object.fromEntries(['kind','telegrams','service','signed','scale','offset','bit','on','unit','options'].map(k=>[k,p[k]??null]))));
function prepare(catalog,devices,baseline){
  if(catalog.profile!=='CHA-BM2-MM-tested-v1')throw Error('Unbekanntes Erkennungsprofil');
  const actual=devices.map(deviceKey).sort();const expected=(catalog.physical||[]).map(deviceKey).sort();
  if(actual.join('|')!==expected.join('|')||actual.length!==3||expected.join('|')!==['53:32','8:41','81:20'].sort().join('|'))
    throw Error('Gerätekombination nicht durch das getestete Profil unterstützt');
  const candidates=M.validate(catalog.points);const base=M.validate(baseline.length?baseline:candidates).filter(()=>baseline.length>0);
  const old=unique(base),fresh=unique(candidates);
  const stateIds=new Set();
  function reserve(p){
    const leaves=M.stateDefs(p).map(d=>d.id);
    for(const id of leaves)for(const existing of stateIds)
      if(id===existing||id.startsWith(existing+'.')||existing.startsWith(id+'.'))return false;
    for(const id of leaves)stateIds.add(id);
    return true;
  }
  for(const p of base)if(!reserve(p))throw Error('Bestehender State/Kanal-Konflikt: '+p.id);
  let matched=0,renamed=0,changed=0,missing=0;
  for(const [k,p] of old){
    const c=fresh.get(k);if(!c){missing++;continue;}matched++;
    if(p.id!==c.id)renamed++;
    if(definition(p)!==definition(c))changed++;
  }
  if(changed||missing)throw Error('Vorlagenabweichung: '+missing+' fehlend, '+changed+' veränderte Definitionen; keine automatische Prüfung');
  const extra=[];
  for(const [k,p] of fresh){
    if(old.has(k))continue;
    let candidate=p;
    if(!reserve(candidate)){
      // Existing state IDs win. A template with duplicate names may introduce
      // e.g. oldPoint.270050 below a state that already exists as oldPoint.
      const [group,...rest]=p.id.split('.');
      candidate={...p,id:group+'.'+rest.join('_')+'_PTID_'+(p.parameterId??p.telegrams.join('_'))};
      if(!reserve(candidate))throw Error('ID-Kollision: '+candidate.id);
    }
    extra.push(candidate);
  }
  const byId=new Map(extra.map(p=>[p.id,p]));
  const digest=crypto.createHash('sha256').update(JSON.stringify(sorted({version:1,profile:catalog.profile,base,extra,actual}))).digest('hex');
  return {base,extra,byId,digest,matched,renamed};
}
function writeAtomic(file,obj){
  const dir=path.dirname(file);const tmp=path.join(dir,'.wolf-scan-'+process.pid+'-'+crypto.randomBytes(6).toString('hex'));
  try{fs.writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);}
  finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
class Scan{
  constructor(catalog,devices,baseline,progressPath,proposalPath,activePath){
    Object.assign(this,prepare(catalog,devices,baseline));this.progressPath=progressPath;this.proposalPath=proposalPath;
    const paths=[progressPath,proposalPath,activePath].map(p=>path.resolve(p));
    if(new Set(paths).size!==3)throw Error('Scan-Dateien dürfen das aktive Mapping nicht überschreiben');
    this.results={};this.attempts={};
    try{
      const cached=JSON.parse(fs.readFileSync(progressPath,'utf8'));
      if(cached.digest!==this.digest)throw Error('Scan-Datei gehört zu anderem Mapping/Profil; bewusst umbenennen, um neu zu beginnen');
      for(const [id,status] of Object.entries(cached.results||{})){
        if(!this.byId.has(id)||!['ok','unavailable','inconclusive'].includes(status))throw Error('Ungültiger Scan-Zwischenstand');
        this.results[id]=status;
        const n=cached.attempts?.[id]??(status==='inconclusive'?1:0);
        if(!Number.isInteger(n)||n<0||n>3)throw Error('Ungültige Scan-Versuchszahl');
        this.attempts[id]=n;
      }
    }catch(e){if(e.code!=='ENOENT')throw e;}
  }
  next(max=5){
    let pending=this.extra.filter(p=>!Object.hasOwn(this.results,p.id));
    if(!pending.length)pending=this.extra.filter(p=>this.results[p.id]==='inconclusive'&&(this.attempts[p.id]||0)<3);
    if(!pending.length)return null;
    // One bus, at most max unique telegrams, no split of multiword values.
    const bus=pending[0].bus;const chosen=[];const keys=new Set();
    for(const p of pending){
      if(p.bus!==bus)continue;
      const newKeys=p.telegrams.map(t=>M.telegramKey(t,p.service)).filter(k=>!keys.has(k));
      if(keys.size+newKeys.length>max)break;
      chosen.push(p);for(const k of newKeys)keys.add(k);
      if(chosen.length>=max)break;
    }
    return M.makeBatches(chosen)[0];
  }
  record(batch,result){
    for(const p of batch.points){
      this.results[p.id]=result===null?'inconclusive':result.goodIds.has(p.id)?'ok':'unavailable';
      if(result===null)this.attempts[p.id]=(this.attempts[p.id]||0)+1;
    }
    this.save();
  }
  save(){
    writeAtomic(this.progressPath,{version:1,digest:this.digest,results:this.results,attempts:this.attempts});
    // Retain every original point unchanged, including any temporarily unavailable ones.
    const points=[...this.base,...this.extra.filter(p=>this.results[p.id]==='ok')];
    writeAtomic(this.proposalPath,{version:1,profile:'CHA-BM2-MM-tested-v1',points});
  }
  stats(){
    const values=Object.values(this.results);return {total:this.extra.length,checked:values.length,found:values.filter(x=>x==='ok').length,
      unavailable:values.filter(x=>x==='unavailable').length,inconclusive:values.filter(x=>x==='inconclusive').length,
      remaining:this.extra.filter(p=>!Object.hasOwn(this.results,p.id)||(this.results[p.id]==='inconclusive'&&(this.attempts[p.id]||0)<3)).length,matched:this.matched,renamed:this.renamed};
  }
}
module.exports={Scan,prepare,identity};
