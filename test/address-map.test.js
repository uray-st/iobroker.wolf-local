'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../lib/address-map');
const W=require('../lib/write-control');
const reference=[{bus:'0x08',deviceId:'0x29'},{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}];
const p={id:'MK_BM-2_0x85.Sollwertkorrektur',bus:'0x85',parameterId:360050,kind:'number',telegrams:[10165],signed:true,scale:0.1,offset:0};
const direct={...p,id:W.READ_ID,bus:'0x35',parameterId:340028};
test('live physical inventory resolves the reference export, including logical mixer',()=>{
  const rows=A.inventory(reference,[p,direct]);
  assert.deepEqual(Object.fromEntries(rows.map(r=>[r.templateId,[r.readBus,r.writeBus]])),{
    190000:['0x0','0x0'],270000:['0x8','0x3'],220000:['0x35','0x30'],340000:['0x35','0x30'],40000:['0x51','0x51'],360000:['0x85','0x85']
  });
  assert.equal(A.requireCircuit('mixer',reference,[p]).writeBus,'0x85');
  assert.equal(A.requireCircuit('direct',reference,[direct]).writeBus,'0x30');
  assert.equal(rows.find(r=>r.key==='cha').controlSupported,false);
});
test('unknown, missing, duplicate and occupied addresses are never guessed',()=>{
  for(const devices of [
    reference.filter(d=>d.bus!=='0x51'),[...reference,reference[2]],
    [...reference,{bus:'0x85',deviceId:'0x14'}],reference.map(d=>d.bus==='0x51'?{bus:'0x52',deviceId:'0x14'}:d)
  ])assert.throws(()=>A.requireCircuit('mixer',devices,[p]),/nicht eindeutig/);
  assert.throws(()=>A.requireCircuit('direct',[...reference,{bus:'0x30',deviceId:'0x20'}],[direct]));
  const rows=A.inventory([{bus:'0x52',deviceId:'0x14'}],[]);
  assert.equal(rows.find(r=>r.key==='unknown').writeBus,null);
  assert.throws(()=>A.requireCircuit('mixer',reference,[]));
});
test('explicit conflicting mapping blocks the whole group, no address fallback',()=>{
  assert.equal(A.requireCircuit('mixer',reference,[{...p,writeBusAddress:'0x85'}]).writeBus,'0x85');
  assert.throws(()=>A.requireCircuit('mixer',reference,[p,{...p,id:'MK_BM-2_0x85.other',writeBusAddress:'0x80'}]),/Widersprüchliche/);
  assert.throws(()=>A.requireCircuit('mixer',reference,[{...p,bus:'0x86'}]),/Widersprüchliche/);
});
test('fresh live inventory mismatch aborts before any read or write telegram',async()=>{
  const def=W.profiles([p],{enableConfirmedWrites:true,enableExperimentalWrites:true}).active.get('control.mixerHeatingCorrection');
  const calls=[];
  const client={async discover(){calls.push('discover');return reference.filter(d=>d.bus!=='0x51');},
    async poll(){calls.push('poll');throw Error('must not poll')},
    async writeParameter(){calls.push('write');throw Error('must not write')}};
  await assert.rejects(W.executeProfile(client,def,0.5,()=>true,()=>{}),/Busadresszuordnung/);
  assert.deepEqual(calls,['discover']);
});
