'use strict';
const M=require('./mapping');

// Only names already present in the user's tested CHA/BM2/MM mapping.
// Unknown points are deliberately not assigned to a fast group by guessing names.
const FAST=new Set([
  'CHA_0x8.Leistungsaufnahme_(WP___EHZ)','CHA_0x8.Aktuelle_Sekundaerleistung',
  'CHA_0x8.E-Heizung','CHA_0x8.E-Heizung_Phase_1','CHA_0x8.E-Heizung_Phase_2_und_3'
]);
const NORMAL=new Set([
  'CHA_0x8.Kesselsolltemperatur','CHA_0x8.Aussentemperatur','CHA_0x8.Kesseltemperatur',
  'CHA_0x8.Ruecklauftemperatur','CHA_0x8.Sammlertemperatur',
  'DHK_BM-2_0x35.Gemittelte_Aussentemperatur','DHK_BM-2_0x35.Vorlauftemperatur',
  'MK_BM-2_0x85.Gemittelte_Aussentemperatur','MK_BM-2_0x85.Vorlauftemperatur',
  'MM_0x51.Analogeingang_Vorlauffuehler_VF','CHA_0x8.Verbrauch_aktueller_Tag',
  'CHA_0x8.Erzeugte_Waermemenge_aktueller_Tag','CHA_0x8.Erzeugte_Waermemenge_aktueller_Monat',
  'CHA_0x8.Erzeugte_Waermemenge_Vortag'
]);
const seconds=(value,fallback,min=15,max=3600)=>{
  const n=Number(value??fallback);
  if(!Number.isInteger(n)||n<min||n>max)throw Error('Intervall muss eine ganze Zahl zwischen '+min+' und '+max+' Sekunden sein');
  return n;
};
function intervals(points,config){
  const fast=seconds(config.fastInterval,15),normal=seconds(config.normalInterval,60),slow=seconds(config.slowInterval,300);
  if(fast>normal||normal>slow)throw Error('Prioritätsintervalle müssen aufsteigend sein');
  const map=new Map(points.map(p=>[p.id,1000*(FAST.has(p.id)?fast:NORMAL.has(p.id)?normal:slow)]));
  let overrides;
  try{overrides=JSON.parse(config.priorityOverrides||'{}');}catch{throw Error('Prioritätsausnahmen: ungültiges JSON');}
  if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))throw Error('Prioritätsausnahmen: JSON-Objekt erwartet');
  for(const [id,n] of Object.entries(overrides)){
    if(!map.has(id))throw Error('Prioritätsausnahme: unbekannte Datenpunkt-ID '+id);
    if(typeof n!=='number')throw Error('Prioritätsausnahmen: Sekunden als Zahl angeben');
    map.set(id,1000*seconds(n,60));
  }
  return map;
}

class Priority {
  constructor(points,targets,now=Date.now(),maxBatchSize=12){
    this.maxBatchSize = Number(maxBatchSize);
    if (!Number.isInteger(this.maxBatchSize) || this.maxBatchSize < 3 || this.maxBatchSize > 20) {
      throw Error('Prioritätsbündel: 3 bis 20 Telegramme sind zulässig');
    }
    this.points=points;this.targets=targets;
    this.due=new Map(points.map(p=>[p.id,now]));
  }
  next(now=Date.now()){
    const sorted=this.points.filter(p=>this.due.get(p.id)<=now)
      .sort((a,b)=>this.due.get(a.id)-this.due.get(b.id)||this.targets.get(a.id)-this.targets.get(b.id));
    if(!sorted.length)return null;
    const first=sorted[0],period=this.targets.get(first.id),bus=first.bus,chosen=[],keys=new Set();
    const add=(p)=>{chosen.push(p);for(const t of p.telegrams)keys.add(M.telegramKey(t,p.service));};
    for(const p of sorted){
      if(p.bus!==bus||this.targets.get(p.id)!==period)continue;
      const more=new Set(p.telegrams.map(t=>M.telegramKey(t,p.service)).filter(k=>!keys.has(k)));
      if(keys.size+more.size<=this.maxBatchSize)add(p);
    }
    // Shared telegrams are not read twice just because a second state has a
    // different target interval. Include only fully covered points.
    for(const p of this.points){
      if(p.bus===bus&&!chosen.includes(p)&&p.telegrams.every(t=>keys.has(M.telegramKey(t,p.service))))add(p);
    }
    const entries=new Map();
    for(const p of chosen)for(const number of p.telegrams){const key=M.telegramKey(number,p.service);if(!entries.has(key))entries.set(key,{bus,number,service:p.service});}
    return {bus,points:chosen,entries:[...entries.values()]};
  }
  complete(batch,now=Date.now()){
    for(const p of batch.points)this.due.set(p.id,now+this.targets.get(p.id));
  }
  defer(batch,now=Date.now()){
    for(const p of batch.points)this.due.set(p.id,now+Math.max(15000,this.targets.get(p.id)));
  }
  wait(now=Date.now()){
    return Math.max(0,Math.min(...this.due.values())-now);
  }
}
class Freshness {
  constructor(points,targets){
    this.points=points;this.targets=targets;this.lastValid=new Map();this.outcome=new Map();this.byState=new Map();
    for(const p of points)this.byState.set(p.options?p.id+'.value':p.id,p.id);
  }
  received(id,now=Date.now()){
    const point=this.byState.get(id);
    if(point!==undefined){this.lastValid.set(point,now);this.outcome.set(point,'ok');}
  }
  result(points,goodIds){for(const p of points)this.outcome.set(p.id,goodIds.has(p.id)?'ok':'unavailable');}
  snapshot(now=Date.now()){
    let fresh=0,stale=0,unknown=0,valid=0;const unavailable=[],details=[];
    for(const p of this.points){
      const last=this.lastValid.get(p.id),age=last===undefined?null:Math.max(0,now-last),target=this.targets.get(p.id);
      const state=age===null?'unknown':age>2*target?'stale':'fresh';
      if(state==='fresh')fresh++;else if(state==='stale')stale++;else unknown++;
      const outcome=this.outcome.get(p.id)||'unknown';
      if(outcome==='ok')valid++;else if(outcome==='unavailable')unavailable.push(p.id);
      details.push({id:p.id,lastValid:last??null,ageMs:age,targetMs:target,state,outcome});
    }
    return {fresh,stale,unknown,valid,unavailable,details};
  }
}
module.exports={Priority,Freshness,intervals};
