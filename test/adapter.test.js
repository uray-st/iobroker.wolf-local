'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const EventEmitter=require('node:events');
const M=require('../lib/mapping');
const P=require('../lib/protocol');
function setup({refusePush=false,failDiscovery=false,noMapping=false,overrides={}}={}){
  const config={host:'192.0.2.10',port:9092,password:'test',fingerprint:'A'.repeat(64),interval:60,pushInterval:15,useMapping:true,...overrides};
  const points=[{id:'CHA_0x8.power',bus:'0x8',kind:'number',telegrams:[1],unit:'kW'},{id:'CHA_0x8.missing',bus:'0x8',kind:'number',telegrams:[2]}];
  const clients=[];
  class Adapter extends EventEmitter{
    constructor(){super();this.config=config;this.states=new Map();this.objects=new Map();this.log={info(){},warn(){},error(m){throw Error(m);}};}
    async setStateAsync(id,v){this.states.set(id,v);}
    async extendObjectAsync(id,obj){this.objects.set(id,obj);}
    async setObjectNotExistsAsync(id,obj){this.objects.set(id,obj);}
  }
  class Client{
    constructor(c,onClose,onPush){this.onClose=onClose;this.onPush=onPush;this.subscriptions=new Map();this.closed=false;this.socket={};clients.push(this);}
    async connect(){}
    async ensureKeepAlive(){}
    async poll(batches,publish){this.polled=true;this.lastBatch=batches;
      const pts=batches.flatMap(b=>b.points);const goodIds=new Set(pts.filter(p=>p.id.endsWith('.power')).map(p=>p.id)),badIds=pts.filter(p=>!goodIds.has(p.id)).map(p=>p.id);
      await publish(pts.map(p=>[p.id,goodIds.has(p.id)?2:undefined]));return {good:goodIds.size,bad:badIds.length,goodIds,badIds};}
    async discover(){if(failDiscovery){this.closed=true;throw Error('timeout');}return [{bus:'0x8',deviceId:'0x1'}];}
    async subscribe(points,interval){this.subscribed=points;this.interval=interval;if(refusePush)throw Error('refused');this.subscriptions.set('1',{});return 1;}
    close(){this.closed=true;this.subscriptions.clear();this.onClose();}
  }
  const module={exports:{}};
  const r=id=>({ 'node:fs':{readFileSync:()=>{if(noMapping)throw Object.assign(Error('Missing mapping'),{code:'ENOENT'});return JSON.stringify({points});}},'@iobroker/adapter-core':{Adapter},'./lib/client':Client,'./lib/protocol':P,'./lib/mapping':M,'./lib/scan':require('../lib/scan'),'./lib/priority':require('../lib/priority') }[id]);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'),{module,require:r,Date,JSON,Number,Map,Set,Array,Promise,Error,setTimeout,clearTimeout});
  const a=module.exports();a.scheduleFreshness=()=>{};a.schedule=(ms)=>{a.scheduled=ms;};return {a,clients};
}
test('adapter preserves mapping IDs; detects devices and subscribes only valid points',async()=>{
  const {a,clients}=setup();await a.ready();
  assert.equal(a.states.get('info.connection'),true);
  assert.equal(a.states.get('info.deviceCount'),1);
  assert.equal(JSON.parse(a.states.get('info.devices'))[0].mappedPoints,2);
  assert.equal(a.states.get('info.validPoints'),1);
  assert.equal(a.states.get('info.pushActive'),true);
  assert.equal(clients[0].subscribed.length,1);assert.equal(clients[0].subscribed[0].id,'CHA_0x8.power');
  clients[0].onPush([['CHA_0x8.power',3]]);await a.flushPush();
  assert.equal(a.states.get('CHA_0x8.power'),3);assert.equal(a.states.get('info.pushUpdates'),1);
});
test('failed subscription reconnects in pull-only mode without losing mapping',async()=>{
  const {a,clients}=setup({refusePush:true});await a.ready();
  assert.equal(a.pushDisabled,true);assert.equal(clients[0].closed,true);
  assert.equal(a.states.get('info.pushActive'),false);assert.match(a.states.get('info.pushStatus'),/fallback/);
  await a.cycle();assert.equal(a.states.get('info.connection'),true);
  assert.equal(clients.length,2);assert.equal(clients[1].subscribed,undefined);
});
test('discovery timeout is not repeated; old mapping still polls on reconnect',async()=>{
  const {a,clients}=setup({failDiscovery:true});await a.ready();
  assert.match(a.states.get('info.discoveryStatus'),/fallback/);
  assert.equal(a.states.get('info.connection'),false);
  await a.cycle();assert.equal(a.states.get('info.connection'),true);
  assert.equal(clients.length,2);assert.equal(a.states.get('info.configuredPoints'),2);
});

test('fresh install without mapping can discover without sending parameter pulls',async()=>{
  const {a,clients}=setup({noMapping:true});await a.ready();
  assert.equal(a.states.get('info.mode'),'inventory-only');
  assert.equal(a.states.get('info.deviceCount'),1);
  assert.equal(a.states.get('info.configuredPoints'),0);
  assert.equal(a.states.get('info.lastPoll'),0);
  assert.equal(clients[0].polled,undefined);
  assert.equal(clients[0].subscribed,undefined);
});

test('transient failures use backoff, recovery resets it and preserves valid readings',async()=>{
 const {a}=setup();await a.ready();
 await a.failure(Error('timeout'));assert.equal(a.scheduled,10000);assert.equal(a.states.get('info.disconnects'),1);
 await a.failure(Error('timeout'));assert.equal(a.scheduled,20000);assert.equal(a.states.get('info.consecutiveFailures'),2);
 await a.failure(Error('ISM7-Anmeldung ausstehend (pending)'));assert.equal(a.scheduled,60000);
 await a.cycle();assert.equal(a.states.get('info.reconnections'),1);assert.equal(a.states.get('info.consecutiveFailures'),0);
 assert.equal(a.states.get('info.connection'),true);assert.equal(a.states.get('CHA_0x8.power'),2);
 await a.publish([['CHA_0x8.power',undefined]]);assert.equal(a.states.get('CHA_0x8.power'),2);
 await a.failure(Error('timeout'));assert.equal(a.scheduled,10000);
});
test('failed scan is not permanently paused; normal polling can resume it',async()=>{
 const {a}=setup();await a.ready();a.scanEnabled=true;a.detectedDevices=[{}];
 let checks=0;let recorded=0;const b={bus:'0x8',points:[{}]};
 a.scan={next:()=>b,record:()=>recorded++,stats:()=>({total:1,checked:0,found:0,remaining:1})};
 a.client.poll=async()=>{checks++;throw Error('timeout');};
 await assert.rejects(a.runScan(),/timeout/);assert.notEqual(a.scanPaused,true);assert.equal(recorded,1);
 a.client.poll=async()=>{checks++;return {goodIds:new Set()};};
 await a.runScan();assert.equal(checks,2);assert.equal(recorded,2);
});

test('priority mode reads one bundle, retains IDs and disables push; coverage sets lastPoll',async()=>{
 const {a,clients}=setup({overrides:{priorityEnabled:true,priorityOverrides:'{"CHA_0x8.power":15}'}});
 await a.ready();assert.equal(a.states.get('info.pollMode'),'priority');assert.equal(a.states.get('info.connection'),true);
 assert.equal(clients[0].lastBatch.length,1);assert.equal(clients[0].lastBatch[0].points[0].id,'CHA_0x8.power');
 assert.equal(a.states.get('info.lastPoll'),0);assert.equal(a.states.get('info.unknownPoints'),1);
 await a.cycle();assert.ok(a.states.get('info.lastPoll')>0);assert.equal(a.states.get('info.validPoints'),1);
 assert.equal(a.states.get('info.unavailablePoints'),1);assert.equal(a.states.get('info.pushActive'),false);
 assert.equal(JSON.parse(a.states.get('info.pointFreshness')).find(p=>p.id==='CHA_0x8.power').targetMs,15000);
});
test('push recovery is opt-in, waits ten minutes and stops after third failure',async()=>{
 const {a,clients}=setup({refusePush:true,overrides:{pushAutoRetry:true}});
 await a.ready();assert.equal(a.pushFailureCount,1);assert.ok(a.pushRetryAt>Date.now()+590000);
 await a.cycle();assert.equal(clients[1].subscribed,undefined);
 a.pushRetryAt=Date.now()-1;await a.cycle();assert.equal(a.pushFailureCount,2);
 a.pushRetryAt=Date.now()-1;await a.cycle();assert.equal(a.pushFailureCount,3);assert.equal(a.pushRetryAt,0);
 await a.cycle();assert.equal(a.pushFailureCount,3);assert.equal(a.states.get('info.connection'),true);
});

test('startup log and network errors keep the configured endpoint private', async () => {
  const {a} = setup({overrides: {host: 'ism7.example.invalid'}});
  const messages = [];
  a.log.info = message => messages.push(message);
  a.log.warn = message => messages.push(message);
  await a.ready();
  const error = Object.assign(
    Error('connect ECONNREFUSED 192.0.2.10:9092 (ism7.example.invalid:9092)'),
    {address: '192.0.2.10', port: 9092}
  );
  await a.failure(error);
  assert.match(messages.join('\n'), /Verbindungsversuch 1 zum ISM7i/);
  assert.doesNotMatch(messages.join('\n'), /192\.0\.2\.10|ism7\.example\.invalid|9092/);
  assert.equal(a.states.get('info.lastError'), 'connect ECONNREFUSED [ISM7i] ([ISM7i])');
  assert.equal(
    a.safeError(Object.assign(Error('connect ECONNREFUSED [2001:db8::1]:9092'), {address: '2001:db8::1'})),
    'connect ECONNREFUSED [ISM7i]'
  );
});
