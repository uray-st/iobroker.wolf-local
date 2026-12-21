'use strict'; const test=require('node:test');const assert=require('node:assert/strict');const P=require('../lib/protocol');
test('login escapes secrets and matches state',()=>{assert.match(P.login('x&<'),/x&amp;&lt;/);assert.equal(P.loginState('<?xml version="1.0"?><direct-logon-response state="ok"/>'),'ok');});
test('fragmented and concatenated six-byte frames',()=>{const a=P.frame(9,'abc'),b=P.frame(5,'def');const d=new P.Decoder();assert.deepEqual(d.feed(a.subarray(0,4)),[]);const m=d.feed(Buffer.concat([a.subarray(4),b]));assert.deepEqual(m.map(x=>[x.type,x.body.toString()]),[[9,'abc'],[5,'def']]);});
test('read request and actual user response',()=>{const q=P.points('[{"id":"raw.BM-2_0x35.Info_10179","bus":"0x35","number":10179}]')[0];assert.match(P.readRequest(1,[{...q,seq:2}]),/ty="pull".*in="10179".*se="A;2".*ba="0x35"/);const s='<?xml version="1.0" encoding="utf-8"?><tbres bn="1" gw="" st="OK" ts="2026-12-18T17:06:36" emsg=""><irs se="A;2" ba="0x35" in="10179" dl="0x4B" dh="0x0" st="OK"/></tbres>';assert.equal(P.value(P.parseRead(s,1)[0],q),75);assert.equal(P.parseRead(s,2),null);});
test('optional signed scaling and invalid point settings',()=>{const p=P.points('[{"id":"t","bus":"0x35","number":10179,"signed":true,"scale":0.1}]')[0];assert.equal(P.value({st:'OK',in:'10179',ba:'0x35',dl:'0xF6',dh:'0xFF'},p),-1);assert.throws(()=>P.points('[{"id":"info.connection","bus":"0x35","number":10179}]'));});

test('pending login is retryable; other refusals remain permanent',()=>{
 const {checkLogin}=require('../lib/client');
 assert.doesNotThrow(()=>checkLogin({state:'ok'}));
 assert.throws(()=>checkLogin({state:'pending'}),e=>!e.permanent&&/pending/.test(e.message));
 assert.throws(()=>checkLogin({state:'failed'}),e=>e.permanent===true);
});
