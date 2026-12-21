'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const W=require('../lib/write-control');
const P=require('../lib/protocol');
const point={id:W.READ_ID,parameterId:340028,bus:'0x35',kind:'number',telegrams:[10165],signed:true,scale:0.1,offset:0};
const cfg={enableWrite:true,directHeatingWriteAddress:'0x30'};
function mock({old=0,control=1,mode=9,actual=0.5,badRead=false,failWrite=false}={}){
  const c={writes:[],polls:0,async discover(){return [{bus:'0x35',deviceId:'0x20'}];},
    async poll(bs,cb){
      this.polls++;const pts=bs.flatMap(b=>b.points);
      const values=pts.map(p=>[p.id,p.id==='check.control'?control:p.id==='check.mode'?mode:this.polls===1?old:actual]);
      await cb(values);
      return {goodIds:new Set(badRead?[]:pts.map(p=>p.id))};
    },
    async writeCorrection(v){this.writes.push(v);if(failWrite)throw Error('timeout');}};
  return c;
}
test('write profile is opt-in and refuses unrelated/altered mappings',()=>{
  assert.equal(W.profile([point],{}),null);
  assert.equal(W.profile([point],cfg),point);
  assert.throws(()=>W.profile([point],{...cfg,directHeatingWriteAddress:'0x35'}));
  assert.throws(()=>W.profile([point],{...cfg,autoScan:true}));
  assert.throws(()=>W.profile([{...point,telegrams:[10100]}],cfg));
});
test('integer encoding and XML for positive and negative half steps',()=>{
  assert.equal(W.encode(-0.5),65531);
  assert.equal(W.encode(4),40);
  for(const v of [-4.5,4.5,0.1,NaN,'0.5',Infinity,null])assert.throws(()=>W.encode(v));
  assert.match(P.correctionRequest(17,W.encode(-0.5)),/<iwr se="" ba="0x30" in="10165" dl="0xFB" dh="0xFF"/);
  assert.throws(()=>P.correctionRequest(17,41));
});
test('write response must match bundle, address, number and OK status',()=>{
  const body='<tbres bn="17" st="OK" emsg=""><iac se="" ba="0x30" st="OK" in="10165" dl="0x05" dh="0x00"/></tbres>';
  assert.equal(P.parseCorrection(body,17),true);
  assert.equal(P.parseCorrection(body,18),null);
  assert.throws(()=>P.parseCorrection(body.replace('0x30','0x35'),17));
  assert.throws(()=>P.parseCorrection(body.replace('in="10165"','in="10100"'),17));
  assert.throws(()=>P.parseCorrection(body.replace('<iac','<irs'),17));
});
test('successful write emits only actual readback',async()=>{
  const c=mock(),published=[];
  const r=await W.execute(c,point,0.5,()=>true,rows=>published.push(...rows));
  assert.deepEqual(r,{old:0,actual:0.5,changed:true});
  assert.deepEqual(c.writes,[5]);assert.deepEqual(published,[[point.id,0.5]]);
});
test('no write if expired, unsuitable control, unavailable read, or no change',async()=>{
  for(const [opts,valid] of [[{},false],[{control:2},true],[{mode:13},true],[{badRead:true},true]]){
    const c=mock(opts);await assert.rejects(W.execute(c,point,0.5,()=>valid,()=>{}));
    assert.deepEqual(c.writes,[]);
  }
  const c=mock({old:0.5});assert.equal((await W.execute(c,point,0.5,()=>true,()=>{})).changed,false);
  assert.deepEqual(c.writes,[]);
});
test('never retries a write on timeout or mismatched readback',async()=>{
  for(const opts of [{failWrite:true},{actual:0}]){
    const c=mock(opts);
    await assert.rejects(W.execute(c,point,0.5,()=>true,()=>{}),{uncertain:true});
    assert.deepEqual(c.writes,[5]);
  }
});
