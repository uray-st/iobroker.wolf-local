'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../lib/protocol');
const M=require('../lib/mapping');
const Client=require('../lib/client');
const point=(id,telegrams,kind='number',extra={})=>({id,bus:'0x8',kind,telegrams,scale:1,offset:0,...extra});
const message=(bn,rows,st='OK')=>`<tbres bn="${bn}" st="${st}">${rows}</tbres>`;
const row=(seq,n,lo,hi='0x00',bus='0x8',extra='')=>`<irs se="A;${seq}" in="${n}" ba="${bus}" dl="${lo}" dh="${hi}" st="OK" ${extra}/>`;
const response=body=>({type:P.TYPES.READ_RESPONSE,body:Buffer.from(body)});
test('push request uses source-verified is attribute, pull format unchanged',()=>{
  const entry={number:12389,bus:'0x8',seq:17,service:1};
  assert.match(P.readRequest(8,[entry],15),/ty="push".*is="15".*snr="1"/);
  assert.doesNotMatch(P.readRequest(8,[entry]),/ is=/);
  assert.throws(()=>P.readRequest(8,[entry],0));
});
test('system discovery request uses login sid and parses only valid bus devices',()=>{
  const login=P.loginResponse('<direct-logon-response state="ok" sid="abc-123" />');
  assert.equal(login.sid,'abc-123');
  assert.equal(P.TYPES.SYSTEM,2);assert.equal(P.TYPES.SYSTEM_RESPONSE,3);
  assert.match(P.systemRequest(login.sid),/<read-systemconfig-request sid="abc-123"/);
  assert.throws(()=>P.systemRequest('<bad>'));
  const xml='<read-systemconfig-response sid="abc-123"><busconfig type="ebus"><busDevices><busDevice ba="0x08" sv="0x01" sr="0x02" cfg="0x00" did="0x1234"/><busDevice ba="bad"/></busDevices></busconfig></read-systemconfig-response>';
  assert.deepEqual(P.parseSystem(xml,login.sid),[{bus:'0x8',deviceId:'0x1234',softwareVersion:'0x01',softwareRevision:'0x02',configuration:'0x00'}]);
  assert.equal(P.parseSystem(xml,'other'),null);
});
test('push partial update never resets missing or half a multiword point',()=>{
  const batch=M.makeBatches([point('p', [1]),point('energy',[2,3],'uint32')])[0];
  const entries=batch.entries.map((e,i)=>({...e,seq:i+1}));
  const r=P.parseRead(message(9,row(1,1,'0x02')+row(2,2,'0x10')),9);
  assert.deepEqual(Client.decodeBatch(batch,entries,r,true).values,[['p',2]]);
  assert.deepEqual(Client.decodeBatch(batch,entries,r,false).values,[['p',2],['energy',undefined]]);
  const full=P.parseRead(message(9,row(2,2,'0x10')+row(3,3,'0x01')),9);
  assert.deepEqual(Client.decodeBatch(batch,entries,full,true).values,[['energy',65552]]);
});
test('push fallback matches unique bus/info only; prevents multiple service ambiguity',()=>{
  const p=point('p',[1]);const batch=M.makeBatches([p])[0];const entries=[{...batch.entries[0],seq:10}];
  const matching=P.parseRead(message(9,row(99,1,'0x04')),9);
  assert.deepEqual(Client.decodeBatch(batch,entries,matching,true).values,[['p',4]]);
  const wrong=P.parseRead(message(9,row(99,1,'0x04','0x00','0x35')),9);
  assert.deepEqual(Client.decodeBatch(batch,entries,wrong,true).values,[]);
  const multi=M.makeBatches([point('a',[1],'number',{service:0}),point('b',[1],'number',{service:1})])[0];
  assert.deepEqual(Client.decodeBatch(multi,multi.entries.map((e,i)=>({...e,seq:i+10})),matching,true).values,[]);
});
test('persistent push is dispatched independently of pending pull, and suppressed during snapshot',()=>{
  const seen=[];const c=new Client({},null,v=>seen.push(v));
  const batch=M.makeBatches([point('p',[1])])[0];
  c.subscriptions.set('10',{batch,entries:[{...batch.entries[0],seq:5}]});
  let answer;
  c.pending={type:P.TYPES.READ_RESPONSE,timer:null,match:b=>P.parseRead(b.toString(),11),resolve:v=>answer=v};
  c.receive(response(message(10,row(5,1,'0x02'))));
  assert.deepEqual(seen,[[['p',2]]]);assert.ok(c.pending);assert.equal(answer,undefined);
  c.polling=true;c.receive(response(message(10,row(5,1,'0x03'))));assert.equal(seen.length,1);
  c.receive(response(message(11,row(6,1,'0x04'))));assert.equal(c.pending,null);assert.equal(answer[0].dl,'0x04');
});
test('subscriptions are serialized and assigned persistent bundle IDs',async()=>{
  const c=new Client({});c.ensureKeepAlive=async()=>{};
  const requests=[];
  c.request=async(type,body,responseType,match)=>{
    requests.push(body);const bn=P.readEnvelope(body.replace(/tbreq/g,'tbres').replace('ty="push"','st="OK"')).bundle;
    assert.ok(c.subscriptions.has(bn));return match(Buffer.from(message(bn,'')));
  };
  assert.equal(await c.subscribe([point('x',[1]),{...point('y',[1]),bus:'0x35'}],15),2);
  assert.equal(requests.length,2);
  assert.match(requests[0],/is="15"/);
  assert.equal(c.subscriptions.size,2);
  c.close();assert.equal(c.subscriptions.size,0);
});
test('subscription refusal propagates, so supervisor can revert to poll',async()=>{
  const c=new Client({});c.ensureKeepAlive=async()=>{};
  c.request=async(type,body,responseType,match)=>match(Buffer.from(message('1','','ERROR')));
  await assert.rejects(c.subscribe([point('x',[1])],15),/abgelehnt/);
});
