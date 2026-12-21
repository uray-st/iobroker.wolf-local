'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const W=require('../lib/write-control');
const P=require('../lib/protocol');
const point={id:W.READ_ID,parameterId:340028,bus:'0x35',kind:'number',telegrams:[10165],signed:true,scale:0.1,offset:0};
const cfg={enableWriteAll:true};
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
test('central write profile is deliberate and refuses unrelated/altered mappings',()=>{
  assert.equal(W.profiles([point],{}).active.size,0);
  assert.equal(W.profiles([point],{enableWrite:true}).active.size,0);
  assert.equal(W.profiles([point],cfg).active.get(W.COMMAND).point,point);
  assert.equal(W.profiles([point],{...cfg,directHeatingWriteAddress:'0x35'}).active.size,0);
  assert.equal(W.profiles([point],{...cfg,autoScan:true}).active.size,0);
  assert.equal(W.profiles([{...point,telegrams:[10100]}],cfg).active.size,0);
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

const extraPoints=W.CATALOG.filter(d=>d.command!==W.COMMAND).map(d=>({
  id:d.c.group+'.'+d.command.split('.')[1],parameterId:d.parameterId,bus:d.c.bus,
  kind:'number',telegrams:[d.number],signed:true,scale:0.1,offset:0
}));
const allPoints=[point,...extraPoints];
const fullCfg={...cfg,directCurveMaxFlow:40,mixerCurveMaxFlow:40};
function curveClient({missing=false,oldFlow=35,fail=false,control=1}={}){
  const c={writes:[],polls:0,async discover(){return [{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}];},
    async poll(bs,cb){
      this.polls++;const pts=bs.flatMap(b=>b.points);
      const values=pts.map(p=>[p.id,p.id==='check.control'?control:p.id==='check.mode'?9:p.telegrams[0]===10107?25:
        p.telegrams[0]===10110?15:p.telegrams[0]===10111?-12:p.telegrams[0]===10108?
          (this.writes.length?this.writes[0][2]/10:oldFlow):this.writes.length?0.5:0]);
      const goodIds=new Set(pts.filter(p=>!missing||p.telegrams[0]!==10107).map(p=>p.id));
      await cb(values);return {goodIds};
    },
    async writeParameter(...args){this.writes.push(args);if(fail)throw Error('timeout');}};
  return c;
}
test('one switch enables all known profiles; no per-circuit opt-ins; mismatches block only their profile',()=>{
  let p=W.profiles(allPoints,cfg);assert.equal(p.active.size,10);
  assert.equal(p.active.get('control.directCurveFlow').cap,null);
  assert.equal(W.profiles(allPoints,{...cfg,mixerHeatingWriteAddress:'0x81'}).active.size,5);
  assert.equal(W.profiles(allPoints.filter(p=>p.parameterId!==340012),cfg).active.has('control.directCurveFlow'),false);
  assert.equal(W.profiles(allPoints.filter(p=>p.bus==='0x85'),cfg).active.size,5);
  assert.equal(W.profiles(allPoints.map(p=>p.parameterId===360050?{...p,writeBusAddress:'0x81'}:p),cfg).active.has('control.mixerHeatingCorrection'),false);
});
test('automatic flow ceiling is live existing curve, with no arbitrary raised limit',async()=>{
  const def=W.profiles(allPoints,cfg).active.get('control.directCurveFlow');
  const c=curveClient();await assert.rejects(W.executeProfile(c,def,36,()=>true,()=>{}));
  assert.deepEqual(c.writes,[]);
  const lower=curveClient();assert.equal((await W.executeProfile(lower,def,34,()=>true,()=>{})).actual,34);
});
test('new wire requests restrict addresses, telegram types and signed range',()=>{
  assert.match(P.parameterRequest(2,'0x80',10111,65416),/ba="0x80" in="10111" dl="0x88" dh="0xFF"/);
  assert.throws(()=>P.parameterRequest(2,'0x85',10108,350));
  assert.throws(()=>P.parameterRequest(2,'0x80',10100,1));
  assert.throws(()=>P.parameterRequest(2,'0x80',10108,351));
  assert.equal(P.parseParameter('<tbres bn="2" st="OK"><iac ba="0x80" in="10111" st="OK"/></tbres>',2,'0x80',10111),true);
  assert.throws(()=>P.parseParameter('<tbres bn="2" st="OK"><iac ba="0x30" in="10111" st="OK"/></tbres>',2,'0x80',10111));
});
test('curve write confirms all four readbacks, cap and maximum one-degree change',async()=>{
  const def=W.profiles(allPoints,fullCfg).active.get('control.directCurveFlow');
  const c=curveClient(),published=[];
  assert.deepEqual(await W.executeProfile(c,def,36,()=>true,rows=>published.push(...rows)),{old:35,actual:36,changed:true});
  assert.deepEqual(c.writes,[['0x30',10108,360]]);assert.equal(published.length,4);
  for(const [opts,target] of [[{},37],[{oldFlow:40},41],[{missing:true},36],[{control:2},36]]){
    const c=curveClient(opts);await assert.rejects(W.executeProfile(c,def,target,()=>true,()=>{}));
    assert.deepEqual(c.writes,[]);
  }
});
test('mixer correction matches its own bus and is never resent on timeout',async()=>{
  const def=W.profiles(allPoints,fullCfg).active.get('control.mixerHeatingCorrection');
  const c=curveClient();
  await W.executeProfile(c,def,0.5,()=>true,()=>{});
  assert.deepEqual(c.writes,[['0x80',10165,5]]);
  const fail=curveClient({fail:true});
  await assert.rejects(W.executeProfile(fail,def,0.5,()=>true,()=>{}),{uncertain:true});
  assert.equal(fail.writes.length,1);
});
