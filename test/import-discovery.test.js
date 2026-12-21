'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Scan}=require('../lib/scan');
const {review,writeReviewed}=require('../tools/import-proposal');
const {targets,scan}=require('../tools/find-ism7');
const physical=[{bus:'0x8',deviceId:'0x29'},{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}];
const point=(id,parameterId,num)=>({id,parameterId,bus:'0x8',kind:'number',telegrams:[num]});
test('review refuses incomplete and altered scan; writes separate mapping without rewriting original',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wolf-review-'));
 try{
  const catalog={profile:'CHA-BM2-MM-tested-v1',physical,points:[point('CHA_0x8.old',1,1),point('CHA_0x8.extra',2,2),point('CHA_0x8.unavailable',3,3)]};
  const active=path.join(dir,'mapping.json'),progress=path.join(dir,'scan-progress.json'),proposal=path.join(dir,'mapping-proposed.json'),target=path.join(dir,'mapping-reviewed.json');
  const baseline={version:1,meta:'unchanged',points:[{...catalog.points[0],name:'legacy'}]};
  fs.writeFileSync(active,JSON.stringify(baseline));fs.writeFileSync(path.join(dir,'catalog.json'),JSON.stringify(catalog));
  const s=new Scan(catalog,physical,baseline.points,progress,proposal,active);s.save();
  assert.throws(()=>review(dir),/nicht abgeschlossen/);
  s.record(s.next(),{goodIds:new Set(['CHA_0x8.extra'])});
  const result=review(dir);assert.equal(result.extra.length,1);assert.deepEqual(result.mapping.points[0],baseline.points[0]);assert.equal(result.mapping.meta,'unchanged');
  writeReviewed(target,result.mapping,[active,proposal,progress]);assert.equal(JSON.parse(fs.readFileSync(target)).points.length,2);
  assert.throws(()=>writeReviewed(target,result.mapping),/EEXIST/);assert.throws(()=>writeReviewed(active,result.mapping,[active]),/überschrieben/);
  assert.deepEqual(JSON.parse(fs.readFileSync(active)),baseline);
  const tampered=JSON.parse(fs.readFileSync(proposal));tampered.points[1].scale=0.1;fs.writeFileSync(proposal,JSON.stringify(tampered));
  assert.throws(()=>review(dir),/stimmt nicht/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('discovery only accepts explicit RFC1918 /24, no wider or public network',async()=>{
 assert.equal(targets('192.168.1.0/24').length,254);
 for(const invalid of ['8.8.8.0/24','192.168.1.0/22','192.168.300.0/24','172.32.0.0/24','192.168.1.1/24'])assert.throws(()=>targets(invalid));
 let active=0,peak=0,calls=0;
 const found=await scan('192.168.1.0/24',async ip=>{calls++;active++;peak=Math.max(peak,active);await Promise.resolve();active--;return ip.endsWith('.103')||ip.endsWith('.100');});
 assert.equal(calls,254);assert.ok(peak<=4);assert.deepEqual(found,['192.168.1.100','192.168.1.103']);
});
