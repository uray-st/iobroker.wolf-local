'use strict';
// Reference CHA power inputs (kW) and independently usable daily hardware counters (kWh).
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const IDS=Object.freeze({
  wPower:'CHA_0x8.Aktuelle_Sekundaerleistung',
  sPower:'CHA_0x8.Leistungsaufnahme_(WP___EHZ)',
  wCounter:'CHA_0x8.Erzeugte_Waermemenge_aktueller_Tag',
  sCounter:'CHA_0x8.Verbrauch_aktueller_Tag'
});
const MAX_GAP=180000,MAX_DAYS=400;
const round=(v,n=3)=>v===null?null:Math.round(v*10**n)/10**n;
const dateShift=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const weekStart=d=>dateShift(d,-((new Date(d+'T00:00:00Z').getUTCDay()+6)%7));
const seasonStart=d=>(Number(d.slice(0,4))-(d.slice(5,10)<'07-01'?1:0))+'-07-01';
const keyValid=k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&Number.isFinite(Date.parse(k+'T00:00:00Z'))&&dateShift(k,0)===k;
function bindings(points){
  const out=Object.create(null);
  for(const [key,id] of Object.entries(IDS)){
    const p=points.find(p=>p.id===id);
    if(!p||!['number','uint32'].includes(p.kind)||p.options)continue;
    const power=key.endsWith('Power'),unit=String(p.unit||'').trim().toLowerCase();
    // Exact known reference IDs without unit use the units of the existing
    // user COP script / daily energy register. Explicit unknown units are rejected.
    const factor=unit===''||unit===(power?'kw':'kwh')?1:unit===(power?'w':'wh')?0.001:null;
    if(factor!==null)out[id]={key,factor};
  }
  return out;
}
const hwNew=()=>({value:null,base:0,blocked:false,reset:false});
const dayNew=()=>({w:0,s:0,ms:0,hw:{w:hwNew(),s:hwNew()}});
// Energy ratios require the same observation period for both quantities.
 // A single positive daily hardware register cannot be divided by energy
 // integrated only since adapter start. Keep both raw integrations in the
 // archive and choose hardware only when BOTH daily anchors are trustworthy.
function hardwarePair(d){
  return !!(d?.hw?.w&&d?.hw?.s&&d.hw.w.value!==null&&d.hw.s.value!==null&&!d.hw.w.blocked&&!d.hw.s.blocked);
}
function energy(d,k){if(!d)return 0;const h=d.hw[k];return hardwarePair(d)?h.value+d[k]-h.base:d[k];}
function hasEnergy(d){return !!d&&(d.ms>0||hardwarePair(d));}
function source(d,k){
  if(!d)return 'keine Daten';
  const h=d.hw[k];if(!hardwarePair(d))return d.ms>0?'berechnet':'keine Daten';
  return Math.abs(d[k]-h.base)>0.000001?'HW + berechnet':'HW';
}
function ratio(w,s){return s>=0.05?round(w/s,2):null;}
function blank(tz,now){return {version:1,timezone:tz,started:now,last:0,older:{w:0,s:0,ms:0,seenW:false,seenS:false,partial:false},days:{}};}
function validate(data,tz){
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  const sum=d=>d&&finite(d.w)&&finite(d.s)&&d.s>=0&&finite(d.ms)&&d.ms>=0;
  if(!data||data.version!==1||data.timezone!==tz||!finite(data.started)||!finite(data.last)||!sum(data.older)||['seenW','seenS','partial'].some(k=>typeof data.older[k]!=='boolean')||!data.days||typeof data.days!=='object'||Array.isArray(data.days)||Object.keys(data.days).length>MAX_DAYS+10)throw Error('Energiearchiv ungültig oder Zeitzone geändert');
  for(const [date,d] of Object.entries(data.days)){
    if(!keyValid(date)||!sum(d))throw Error('Ungültiger Energie-Tagesdatensatz');
    for(const k of ['w','s']){
      const h=d.hw?.[k];
      if(!h||!(h.value===null||finite(h.value)&&h.value>=0)||!finite(h.base)||typeof h.blocked!=='boolean'||typeof h.reset!=='boolean'||!finite(energy(d,k)))throw Error('Ungültiger Hardware-Zählerstand');
      if(k==='s'&&energy(d,k)<-1e-8)throw Error('Ungültiger elektrischer Energiezähler');
    }
  }
  return data;
}
class Energy {
  constructor({timezone=Intl.DateTimeFormat().resolvedOptions().timeZone,now=Date.now(),data,points=[]}={}){
    this.format=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
    this.timezone=timezone;this.data=data?validate(data,timezone):blank(timezone,now);
    this.bind=bindings(points);this.samples={};this.prev=null;this.dirty=false;
  }
  day(ts){return this.format.format(new Date(ts));}
  row(d){return this.data.days[d]??(this.data.days[d]=dayNew());}
  resetSamples(){this.samples={};this.prev=null;}
  pair(now){
    const w=this.samples.wPower,s=this.samples.sPower;
    if(!w||!s||now-w.ts>MAX_GAP||now-s.ts>MAX_GAP||now<w.ts||now<s.ts)return null;
    return {w:w.value,s:s.value,expires:Math.min(w.ts,s.ts)+MAX_GAP};
  }
  add(from,to,pair){
    let lo=from;
    while(lo<to){
      const day=this.day(lo);let end=to;
      if(this.day(to-1)!==day){
        let a=lo,b=to;while(b-a>1){const mid=Math.floor((a+b)/2);if(this.day(mid)===day)a=mid;else b=mid;}end=b;
      }
      const d=this.row(day),ms=end-lo;d.w+=pair.w*ms/3600000;d.s+=pair.s*ms/3600000;d.ms+=ms;lo=end;
    }
    this.dirty=true;
  }
  hardware(key,val,now){
    if(!Number.isFinite(val)||val<0||val>1000000)return;
    const date=this.day(now),prior=this.data.days[dateShift(date,-1)]?.hw?.[key],d=this.row(date),h=d.hw[key];
    if(h.blocked)return;
    // Do not mistake yesterday's non-reset register for today's consumption.
    if(!h.reset&&prior?.value>0&&val>=prior.value)return;
    if(val===0){
      if(h.value!==null&&h.value>0){h.blocked=true;this.dirty=true;}
      else if(!h.reset){h.reset=true;this.dirty=true;}
      return;
    }
    if(!h.reset){h.reset=true;this.dirty=true;}
    if(h.value!==null&&val<h.value){h.blocked=true;this.dirty=true;return;}
    // Only re-anchor when the hardware counter advances. Between increments
    // (or while the counter is missing), append only the estimated tail.
    if(h.value===null||val>h.value){h.value=val;h.base=d[key];this.dirty=true;}
  }
  observe(values,now=Date.now()){
    const updates=values.filter(([id])=>this.bind[id]);
    if(!updates.length)return false;
    if(now<this.data.last){this.resetSamples();return false;}
    for(const [id,value] of updates){
      const {key,factor}=this.bind[id];if(!key.endsWith('Power'))continue;
      const val=typeof value==='number'?value*factor:NaN;
      const valid=Number.isFinite(val)&&(key==='wPower'?val>=-30&&val<=35:val>=0&&val<=20);
      if(valid)this.samples[key]={value:val,ts:now};
      else delete this.samples[key];
    }
    const pair=this.pair(now);
    // Integrate only bounded intervals bracketed by valid readings.
    // No energy for disconnected, missing or too-old samples, including restart.
    if(pair&&this.prev&&now>this.prev.ts&&now-this.prev.ts<=MAX_GAP&&now<=this.prev.expires)this.add(this.prev.ts,now,this.prev);
    this.prev=pair?{...pair,ts:now}:null;
    for(const [id,value] of updates){
      const {key,factor}=this.bind[id];if(key.endsWith('Counter')&&typeof value==='number')this.hardware(key[0],value*factor,now);
    }
    this.data.last=now;this.prune(now);return true;
  }
  prune(now){
    const cutoff=dateShift(this.day(now),-MAX_DAYS+1);
    for(const [date,d] of Object.entries(this.data.days))if(date<cutoff){
      this.data.older.w+=energy(d,'w');this.data.older.s+=energy(d,'s');this.data.older.ms+=d.ms;
      const w=hasEnergy(d),s=w;
      this.data.older.seenW||=w;this.data.older.seenS||=s;this.data.older.partial||=w!==s;delete this.data.days[date];this.dirty=true;
    }
  }
  snapshot(now=Date.now()){
    const today=this.day(now);this.prune(now);
    const startWeek=weekStart(today),startMonth=today.slice(0,7)+'-01',startSeason=seasonStart(today);
    const sums=(from,to,older=false)=>{
      let w=older?this.data.older.w:0,s=older?this.data.older.s:0,ms=older?this.data.older.ms:0;
      let seenW=older&&this.data.older.seenW,seenS=older&&this.data.older.seenS,partial=older&&this.data.older.partial;
      for(const [date,d] of Object.entries(this.data.days))if(date>=from&&date<=to){
        w+=energy(d,'w');s+=energy(d,'s');ms+=d.ms;
        const hasW=hasEnergy(d),hasS=hasW;
        seenW||=hasW;seenS||=hasS;partial||=hasW!==hasS;
      }return {w:seenW?round(w):null,s:seenS?round(s):null,az:seenW&&seenS&&!partial?ratio(w,s):null,ms};
    };
    const pair=this.pair(now),d=this.data.days[today];
    const out={COP:pair&&pair.s>=0.3&&pair.w>0?round(pair.w/pair.s,2):null,
      Leistung_Thermisch_kW:pair?pair.w:null,Leistung_Elektrisch_kW:pair?pair.s:null,
      Messwerte_Gueltig:!!pair,Quelle_Strom:source(d,'s'),Quelle_Waerme:source(d,'w'),
      Zeitzone:this.timezone,Kalendertag:today,Wochenbeginn:startWeek,Monatsbeginn:startMonth,Heizsaison_Start:startSeason,
      Erfassungsbeginn:this.data.started,Erfasste_Stunden_Heute:round((d?.ms||0)/3600000,2),
      Status:hardwarePair(d)?'HW-Zählerpaar aktiv':pair?(d&&(d.hw.w.value!==null||d.hw.s.value!==null)?'berechnet: HW-Zählerpaar nicht vollständig/ungültig':'berechnung-aktiv'):'Leistungsdaten fehlen oder warten'};
    const periods={Heute:sums(today,today),Gestern:sums(dateShift(today,-1),dateShift(today,-1)),Vorgestern:sums(dateShift(today,-2),dateShift(today,-2)),Woche:sums(startWeek,today),'7_Tage':sums(dateShift(today,-7),dateShift(today,-1)),Monat:sums(startMonth,today),Heizsaison:sums(startSeason,today),Gesamt:sums('',today,true)};
    for(const [name,v] of Object.entries(periods)){
      out['Strom_'+name+'_kWh']=v.s;out['Waerme_'+name+'_kWh']=v.w;
      out[(name==='Heizsaison'||name==='Gesamt'?'JAZ_':'AZ_')+name]=v.az;
    }
    return out;
  }
}
function read(file,tz){
  try{const st=fs.statSync(file);if(st.size>1024*1024)throw Error('Energiearchiv zu groß');return validate(JSON.parse(fs.readFileSync(file,'utf8')),tz);}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function persist(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o750});
  const tmp=file+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';let fd;
  try{
    fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(data)+'\n');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(tmp,file);
    // Make the directory entry durable too on the Linux ioBroker host.
    const dir=fs.openSync(path.dirname(file),'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
  }finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
const PERIODS=['Heute','Gestern','Vorgestern','Woche','7_Tage','Monat','Heizsaison','Gesamt'];
const FIELDS=[
 ['COP','COP aktuell','number',''],['Leistung_Thermisch_kW','Thermische Leistung','number','kW'],['Leistung_Elektrisch_kW','Elektrische Leistung','number','kW'],
 ...PERIODS.flatMap(n=>[['Strom_'+n+'_kWh','Strom '+n,'number','kWh'],['Waerme_'+n+'_kWh','Wärme '+n,'number','kWh'],[(n==='Heizsaison'||n==='Gesamt'?'JAZ_':'AZ_')+n,'Arbeitszahl '+n,'number','']]),
 ['Messwerte_Gueltig','Leistungen gültig','boolean',''],['Quelle_Strom','Quelle Strom heute','string',''],['Quelle_Waerme','Quelle Wärme heute','string',''],
 ['Zeitzone','Lokale Kalender-Zeitzone','string',''],['Kalendertag','Kalendertag','string',''],['Wochenbeginn','Wochenbeginn Montag','string',''],['Monatsbeginn','Monatsbeginn','string',''],['Heizsaison_Start','Heizsaison ab 1. Juli','string',''],
 ['Erfassungsbeginn','Beginn Aufzeichnung','number',''],['Erfasste_Stunden_Heute','Erfasste Leistungsstunden heute','number','h'],['Status','Berechnungsstatus','string',''],['Speicherstatus','Status Energiespeicher','string','']
];
module.exports={Energy,read,persist,bindings,FIELDS,IDS,weekStart,seasonStart,MAX_GAP};
