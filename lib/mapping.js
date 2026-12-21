'use strict';
const KINDS=new Set(['number','uint32','bit','time','date','mixer']);
const busId=v=>{if(typeof v!=='string'||!/^0x[0-9a-f]{1,2}$/i.test(v))throw Error('Ungültige Busadresse');return '0x'+parseInt(v,16).toString(16).toUpperCase();};
function validate(list){
  if(!Array.isArray(list)||list.length<1||list.length>2000)throw Error('Ungültige Mapping-Länge');const ids=new Set();
  return list.map(p=>{if(!p||typeof p.id!=='string'||p.id.length>200||!p.id.split('.').every(s=>s.length>0&&!/[\[\]*,;'"`<>\\?\s]/.test(s))||p.id==='info'||p.id.startsWith('info.')||p.id==='control'||p.id.startsWith('control.')||ids.has(p.id))throw Error('Ungültige/doppelte Datenpunkt-ID');ids.add(p.id);
    if(!KINDS.has(p.kind)||!Array.isArray(p.telegrams)||p.telegrams.length!==(['uint32','mixer'].includes(p.kind)?2:1)||p.telegrams.some(t=>!Number.isInteger(t)||t<0||t>65535))throw Error('Ungültige Telegrammdefinition');
    if(p.service!==undefined&&(!Number.isInteger(p.service)||p.service<0||p.service>65535))throw Error('Ungültige Service-Nummer');
    if(p.kind==='number'&&(!Number.isFinite(p.scale??1)||!Number.isFinite(p.offset??0)))throw Error('Ungültige Skalierung');if(p.kind==='bit'&&(!Number.isInteger(p.bit)||p.bit<0||p.bit>15||![0,1].includes(p.on)))throw Error('Ungültige Bitdefinition');
    if(p.options&&(!['number','uint32','bit','mixer'].includes(p.kind)||typeof p.options!=='object'||Array.isArray(p.options)||Object.values(p.options).some(x=>typeof x!=='string')))throw Error('Ungültige Werteliste');
    busId(p.bus);return {...p,scale:p.scale??1,offset:p.offset??0};});
}
const telegramKey=(number,service)=>`${number}:${service??''}`;
function makeBatches(points){
  const out=[];for(const bus of new Set(points.map(p=>p.bus))){let batch={bus,points:[],entries:[]},keys=new Set();
    for(const p of points.filter(p=>p.bus===bus)){
      const entries=p.telegrams.map(number=>({bus,number,service:p.service}));const n=entries.filter(e=>!keys.has(telegramKey(e.number,e.service))).length;
      if(keys.size+n>20){out.push(batch);batch={bus,points:[],entries:[]};keys=new Set();}
      batch.points.push(p);for(const e of entries){const key=telegramKey(e.number,e.service);if(!keys.has(key)){keys.add(key);batch.entries.push(e);}}
    }if(batch.points.length)out.push(batch);
  }return out;
}
function word(row,entry){if(!row||row.st!=='OK'||Number(row.in)!==entry.number||busId(row.ba)!==busId(entry.bus))return undefined;if(row.snr!==undefined&&entry.service!==undefined&&Number(row.snr)!==entry.service)return undefined;
  const byte=v=>typeof v==='string'&&/^0x[0-9a-f]{1,2}$/i.test(v)?parseInt(v,16):undefined;const low=byte(row.dl),high=byte(row.dh);return low===undefined||high===undefined?undefined:low+256*high;
}
const pad=n=>String(n).padStart(2,'0');
function decode(p,words){const w=p.telegrams.map(t=>words.get(telegramKey(t,p.service)));if(w.some(v=>v===undefined))return undefined;let a=w[0];
  switch(p.kind){
    case 'number': if(p.signed&&a>=32768)a-=65536;return a*p.scale+p.offset;
    case 'uint32': return a+w[1]*65536;
    case 'bit': return ((a>>p.bit)&1)===p.on?1:0;
    case 'mixer':return a!==0?2:w[1]!==0?1:0;
    case 'time':{const minutes=(a>>8)*60+(a&255);const d=Math.floor(minutes/1440);return (d?`${d}.`:'')+`${pad(Math.floor(minutes/60)%24)}:${pad(minutes%60)}:00`;}
    case 'date':{const d=(a&31)+1,m=((a>>5)&15)+1,y=2000+(a>>9);if(m>12||d>new Date(Date.UTC(y,m,0)).getUTCDate())return undefined;return `${y}-${pad(m)}-${pad(d)}`;}
  }
}
function states(p,v){if(p.options){const key=String(v);return [[p.id+'.value',v],[p.id+'.text',v===undefined?undefined:(Object.hasOwn(p.options,key)?p.options[key]:undefined)]];}return [[p.id,v]];}
function stateDefs(p){const string=['time','date'].includes(p.kind);if(p.options)return [{id:p.id+'.value',type:'number',name:p.name,unit:p.unit},{id:p.id+'.text',type:'string',name:p.name+' (Text)'}];return [{id:p.id,type:string?'string':'number',name:p.name||p.id,unit:p.unit}];}
module.exports={validate,makeBatches,word,decode,states,stateDefs,telegramKey};
