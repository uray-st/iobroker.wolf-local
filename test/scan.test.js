'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {Scan,prepare}=require('../lib/scan');
const physical=[{bus:'0x8',deviceId:'0x29'},{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}];
const point=(id,parameterId,telegrams=[1],extra={})=>({id,parameterId,bus:'0x8',kind:'number',telegrams,...extra});
const base=[point('CHA_0x8.power',270049)];
const fresh=[point('CHA_0x8.power.270049',270049),point('CHA_0x8.new',270050,[2]),point('CHA_0x8.energy',270051,[3,4],{kind:'uint32'}),point('CHA_0x8.new2',270052,[5])];
const catalog={profile:'CHA-BM2-MM-tested-v1',physical,points:fresh};
test('identity reconciliation preserves the original state id and only queues genuinely new points',()=>{
 const s=prepare(catalog,physical,base);assert.equal(s.matched,1);assert.equal(s.renamed,1);assert.equal(s.extra.length,3);assert.equal(s.base[0].id,base[0].id);
 assert.throws(()=>prepare({...catalog,points:[...fresh.slice(1)]},physical,base),/Vorlagenabweichung/);
 assert.throws(()=>prepare({...catalog,points:[{...fresh[0],scale:0.1},...fresh.slice(1)]},physical,base),/Vorlagenabweichung/);
 assert.throws(()=>prepare(catalog,physical.slice(1),base),/Gerätekombination/);
});
test('bounded scan persists result and proposal, preserves baseline, skips checked candidates on restart',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wolf-scan-'));
 try{
  const progress=path.join(dir,'progress.json'),proposal=path.join(dir,'proposed.json'),active=path.join(dir,'mapping.json');
  fs.writeFileSync(active,JSON.stringify(base));
  const s=new Scan(catalog,physical,base,progress,proposal,active);
  const b=s.next(3);assert.equal(b.points.length,2);assert.equal(b.entries.length,3);
  s.record(b,{goodIds:new Set(['CHA_0x8.new'])});
  assert.equal(s.stats().found,1);assert.equal(s.stats().unavailable,1);
  const s2=new Scan(catalog,physical,base,progress,proposal,active);
  assert.equal(s2.next(3).points[0].id,'CHA_0x8.new2');
  s2.record(s2.next(3),null);assert.equal(s2.stats().inconclusive,1);
  assert.equal(s2.stats().remaining,1);
  const s3=new Scan(catalog,physical,base,progress,proposal,active);
  s3.record(s3.next(),null);assert.equal(s3.stats().remaining,1);
  s3.record(s3.next(),null);assert.equal(s3.next(),null);assert.equal(s3.stats().remaining,0);
  assert.deepEqual(JSON.parse(fs.readFileSync(proposal)).points.map(p=>p.id),[base[0].id,'CHA_0x8.new']);
  assert.deepEqual(JSON.parse(fs.readFileSync(active)),base);
  assert.throws(()=>new Scan(catalog,physical,base,progress,active,active),/überschreiben/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('inventory-only mode can generate candidates without a baseline',()=>{
 const s=prepare(catalog,physical,[]);assert.equal(s.extra.length,4);assert.equal(s.base.length,0);
});
test('new duplicate-name suffix cannot become a channel below an existing state',()=>{
 const candidate=point('CHA_0x8.power.270050',270050,[2]);
 const s=prepare({...catalog,points:[fresh[0],candidate]},physical,base);
 assert.equal(s.base[0].id,'CHA_0x8.power');
 assert.equal(s.extra[0].id,'CHA_0x8.power_270050_PTID_270050');
});

test('inconclusive from old version is retried and can become readable',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wolf-scan-'));
 try{
  const args=[catalog,physical,base,...['progress','proposal','active'].map(x=>path.join(dir,x))];
  const s=new Scan(...args);const b=s.next(5);s.record(b,null);
  const old=JSON.parse(fs.readFileSync(args[3]));delete old.attempts;fs.writeFileSync(args[3],JSON.stringify(old));
  const resumed=new Scan(...args);assert.equal(resumed.stats().remaining,3);
  const retry=resumed.next();resumed.record(retry,{goodIds:new Set(retry.points.map(p=>p.id))});
  assert.equal(resumed.stats().found,3);assert.equal(resumed.stats().remaining,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
