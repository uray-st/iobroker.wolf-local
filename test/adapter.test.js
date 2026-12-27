'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const EventEmitter=require('node:events');
const M=require('../lib/mapping');
const P=require('../lib/protocol');
function setup({refusePush=false,failDiscovery=false,noMapping=false,connectFailure,observeServer,writeTest=false,find,namespace='wolf-local.0',energyLib,energyPoints=[],overrides={}}={}){
  const config={host:'192.0.2.10',port:9092,password:'test',fingerprint:'A'.repeat(64),interval:60,pushInterval:15,useMapping:true,...overrides};
  const points=[{id:'CHA_0x8.power',bus:'0x8',kind:'number',telegrams:[1],unit:'kW'},{id:'CHA_0x8.missing',bus:'0x8',kind:'number',telegrams:[2]}];
  points.push(...energyPoints);
  const W=require('../lib/write-control');
  if(writeTest)points.push(...W.CATALOG.filter(d=>!d.operating).map(d=>({id:d.command===W.COMMAND?W.READ_ID:d.c.group+'.'+d.command.split('.')[1],parameterId:d.parameterId,bus:d.c.bus,kind:'number',telegrams:[d.number],signed:true,scale:0.1})));
  const clients=[];
  class Adapter extends EventEmitter{
    constructor(){super();this.config=config;this.namespace=namespace;this.stateSubscriptions=[];this.states=new Map();this.objects=new Map();this.log={info(){},warn(){},error(m){throw Error(m);}};}
    async setStateAsync(id,v){this.states.set(id,v);}
    async subscribeStatesAsync(id){this.stateSubscriptions.push(id);}
    async extendObjectAsync(id,obj){this.objects.set(id,obj);}
    async setObjectNotExistsAsync(id,obj){this.objects.set(id,obj);}
    sendTo(from,command,response,callback){callback({from,command,response});}
  }
  class Client{
    constructor(c,onClose,onPush){this.onClose=onClose;this.onPush=onPush;this.subscriptions=new Map();this.closed=false;this.socket={};clients.push(this);}
    async connect(){
      if(connectFailure==='tls')throw Error('connect ECONNREFUSED 192.0.2.10:9092');
      this.tlsVerified=true;
      if(connectFailure==='login')throw Error('ISM7-Anmeldung ausstehend (pending)');
      this.sid='1';
    }
    async ensureKeepAlive(){}
    async poll(batches,publish){this.polled=true;this.lastBatch=batches;
      const pts=batches.flatMap(b=>b.points);
      if(writeTest){const values=pts.map(p=>[p.id,p.id==='check.control'?1:p.id==='check.mode'?9:p.telegrams[0]===10165?(this.correction||0):p.telegrams[0]===10107?25:p.telegrams[0]===10110?15:p.telegrams[0]===10111?-12:p.telegrams[0]===10108?(this.flow||35):2]);const goodIds=new Set(pts.map(p=>p.id));await publish(values);return {good:pts.length,bad:0,goodIds,badIds:[]};}
      const goodIds=new Set(pts.filter(p=>p.id.endsWith('.power')).map(p=>p.id)),badIds=pts.filter(p=>!goodIds.has(p.id)).map(p=>p.id);
      await publish(pts.map(p=>[p.id,goodIds.has(p.id)?2:undefined]));return {good:goodIds.size,bad:badIds.length,goodIds,badIds};}
    async writeCorrection(v){this.correction=v/10;this.commands=(this.commands||0)+1;}
    async writeParameter(bus,number,raw){this.flow=raw/10;this.commands=(this.commands||0)+1;}
    async discover(){if(writeTest)return [{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}];if(failDiscovery){this.closed=true;throw Error('timeout');}return [{bus:'0x8',deviceId:'0x1'}];}
    async subscribe(points,interval){this.subscribed=points;this.interval=interval;if(refusePush)throw Error('refused');this.subscriptions.set('1',{});return 1;}
    close(){this.closed=true;this.subscriptions.clear();this.onClose();}
  }
  const module={exports:{}};
  const certificates={...require('../lib/certificates'),observeServer};
  const r=id=>({ 'node:fs':{readFileSync:()=>{if(noMapping)throw Object.assign(Error('Missing mapping'),{code:'ENOENT'});return JSON.stringify({points});}},'@iobroker/adapter-core':{Adapter},'./lib/client':Client,'./lib/certificates':certificates,'./lib/protocol':P,'./lib/mapping':M,'./lib/write-control':require('../lib/write-control'),'./lib/address-map':require('../lib/address-map'),'./lib/scan':require('../lib/scan'),'./lib/priority':require('../lib/priority'),'./lib/setup':require('../lib/setup'),'./lib/support':require('../lib/support'),'./lib/energy':energyLib||{...require('../lib/energy'),read:()=>null,persist:()=>{}},'./tools/find-ism7':find||require('../tools/find-ism7'),'node:path':require('node:path') }[id]);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'),{module,require:r,Date,JSON,Number,Map,Set,Array,Promise,Error,AbortController,setTimeout,clearTimeout});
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

function requestConnectionTest(adapter){
  let answer;
  const command=require('../admin/jsonConfig.json').items._connection.items._testConnection.command;
  adapter.emit('message',{
    command,from:'system.adapter.admin.0',message:{host:'ignored.invalid'},callback:reply=>{answer=reply;}
  });
  assert.equal(answer.command,command);
  assert.equal(answer.from,'system.adapter.admin.0');
  return answer.response;
}

test('Admin tabs expose every saved setting once and keep the connection check on the first tab',()=>{
  const config=require('../admin/jsonConfig.json');
  const {native}=require('../io-package.json');
  assert.equal(config.type,'tabs');
  assert.deepEqual(Object.keys(config.items),['_connection','_parameters','_advanced','_control','_expert','_support']);
  const tabs=Object.values(config.items);
  assert.ok(tabs.every(tab=>tab.type==='panel'));
  const fields=tabs.flatMap(tab=>Object.keys(tab.items));
  assert.deepEqual(fields.filter(id=>!id.startsWith('_')).sort(),Object.keys(native).sort());
  const fieldsOnFirstTab=tabs[0].items;
  assert.deepEqual(Object.keys(fieldsOnFirstTab),['_setupIntro','discoverySubnet','_findDevices','host','password','pfxData','pfxPassphrase','_firstConnection','_readFingerprint','fingerprint','_testConnection','discoveryRevision']);
  assert.equal(fieldsOnFirstTab._readFingerprint.useNative,true);
  assert.equal(require('../admin/'+fieldsOnFirstTab.pfxData.webComponent).editsValue,true);
  for (const list of ['encryptedNative','protectedNative']) {
    assert.ok(require('../io-package.json')[list].includes('pfxData'));
  }
});

function requestPin(adapter) {
  return new Promise(resolve => adapter.emit('message',{
    command:'readFingerprint',from:'system.adapter.admin.0',message:{host:'ignored.invalid'},
    callback:reply=>resolve(reply.response)
  }));
}

test('first setup shows a proposed pin once, without starting an ISM7 login or modifying config',async()=>{
  let finish;
  const {a,clients}=setup({
    overrides:{fingerprint:'',password:'',pfxData:'private-file'},
    observeServer: config=>{
      assert.equal(config.host,'192.0.2.10');
      return new Promise(resolve=>{finish=resolve;});
    }
  });
  await a.ready();
  assert.match(requestConnectionTest(a).error,/Fingerabdruck/);
  const pending=requestPin(a);
  assert.match((await requestPin(a)).error,/bereits/);
  finish({fingerprint:'1F'.repeat(32)});
  const answer=await pending;
  assert.equal(answer.native.fingerprint,Array(32).fill('1F').join(':'));
  assert.deepEqual(Object.keys(answer.native),['fingerprint']);
  assert.doesNotMatch(JSON.stringify(answer),/private-file/);
  assert.equal(a.config.fingerprint,'');
  assert.equal(clients.length,0);
});

test('Admin cannot replace an established pin or open a second connection',async()=>{
  const {a,clients}=setup({observeServer:()=>assert.fail('duplicate connection')});
  await a.ready();
  assert.match((await requestPin(a)).error,/leerem/);
  assert.equal(clients.length,1);
});

test('Admin connection check reports a healthy session without sending another request',async()=>{
  assert.equal(require('../io-package.json').common.messagebox,true);
  const {a,clients}=setup({overrides:{priorityEnabled:true}});
  await a.ready();
  a.client.poll=()=>assert.fail('Admin check started a new pull');
  a.client.discover=()=>assert.fail('Admin check started a new discovery');
  a.openClient=()=>assert.fail('Admin check started a new connection');
  const statesBefore=[...a.states];
  const {result}=requestConnectionTest(a);
  assert.match(result,/TLS: Serverzertifikat bestätigt/);
  assert.match(result,/ISM7-Anmeldung: erfolgreich/);
  assert.match(result,/Geräteerkennung: 1 beim letzten Versuch erkannt/);
  assert.match(result,/Testlesung: CHA_0x8\.power = 2 kW \(vor \d+ s\)/);
  assert.doesNotMatch(result,/192\.0\.2\.10|ignored.invalid/);
  assert.deepEqual([...a.states],statesBefore);
  assert.equal(clients.length,1);
});

test('Admin connection check distinguishes TLS, login and disconnected reads',async()=>{
  for(const [phase,expected] of [
    ['tls',/TLS: Verbindung nicht bestätigt\nISM7-Anmeldung: noch nicht geprüft/],
    ['login',/TLS: Serverzertifikat bestätigt\nISM7-Anmeldung: nicht bestätigt/]
  ]){
    const {a}=setup({connectFailure:phase});
    await a.ready();
    const {error}=requestConnectionTest(a);
    assert.match(error,expected);
    assert.match(error,/Testlesung: keine aktive Lesesitzung/);
    assert.doesNotMatch(error,/192\.0\.2\.10|9092/);
  }
  const {a}=setup();
  await a.ready();
  await a.failure(Error('ISM7 Antwort-Timeout'));
  const {error}=requestConnectionTest(a);
  assert.match(error,/Testlesung: keine aktive Lesesitzung\nFehler: ISM7 Antwort-Timeout/);
  await a.cycle();
  assert.match(requestConnectionTest(a).result,/Testlesung: CHA_0x8\.power/);
});

test('Admin connection check explains inventory-only and disabled discovery',async()=>{
  const inventory=setup({noMapping:true}).a;
  await inventory.ready();
  assert.match(requestConnectionTest(inventory).result,/Testlesung: keine Parameterzuordnung geladen/);
  const disabled=setup({overrides:{discoverDevices:false}}).a;
  await disabled.ready();
  assert.match(requestConnectionTest(disabled).result,/Geräteerkennung: deaktiviert/);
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

test('new Adapter command routing preserves direct command and queues one curve write at a time',async()=>{
  const {a,clients}=setup({writeTest:true,overrides:{enableConfirmedWrites:true,enableExperimentalWrites:true,directCurveMaxFlow:40}});
  await a.ready();
  assert.equal(a.states.get('info.writeStatus'),'ready');
  assert.equal(a.objects.get('control.directCurveFlow').common.write,true);
  assert.equal(a.objects.get('control.directCurveFlow').common.max,40);
  assert.equal(a.objects.get('control.mixerCurveFlow').common.write,true);
  assert.equal(a.objects.get('DHK_BM-2_0x35.Sollwertkorrektur').common.write,false);
  assert.equal(clients[0].subscribed,undefined);
  await a.acceptWrite('wolf-local.0.control.directHeatingCorrection',{ack:false,val:0.5,ts:Date.now()});
  await a.acceptWrite('wolf-local.0.control.directCurveFlow',{ack:false,val:36,ts:Date.now()});
  await a.drainWrite();
  assert.equal(clients[0].commands,1);
  assert.equal(a.states.get('DHK_BM-2_0x35.Sollwertkorrektur'),0.5);
  assert.equal(a.states.get('control.directHeatingCorrection'),null);
  await a.acceptWrite('wolf-local.0.control.directCurveFlow',{ack:false,val:36,ts:Date.now()});
  await a.drainWrite();
  assert.equal(clients[0].commands,2);
  assert.equal(a.states.get('info.writeStatus'),'confirmed');
  assert.equal(a.states.get('info.lastWriteCommand'),'control.directCurveFlow');
  assert.equal(a.states.get('control.directCurveFlow'),null);
});

test('automatic addresses gate commands and are invalidated on reconnect',async()=>{
  const {a,clients}=setup({writeTest:true,overrides:{enableConfirmedWrites:true,enableExperimentalWrites:true}});
  await a.ready();
  const status=()=>JSON.parse(a.states.get('info.writeProfiles')).find(p=>p.command==='control.mixerHeatingCorrection');
  assert.equal(status().addressReady,true);
  assert.equal(status().writeBus,'0x85');
  assert.equal(a.states.get('info.addressStatus'),'partial'); // fixture omits CHA
  assert.match(requestConnectionTest(a).result,/Bus MK_BM-2_0x85: 0x85 → 0x85/);
  await a.resetConnection();
  assert.equal(status().enabled,false);
  assert.equal(a.objects.get('control.mixerHeatingCorrection').common.write,false);
  assert.equal(a.states.get('info.addressStatus'),'disconnected');
  await a.cycle();
  assert.equal(status().enabled,true);
  assert.equal(a.objects.get('control.mixerHeatingCorrection').common.write,true);
  assert.equal(clients.length,2);
  // A changed inventory since discovery must be revalidated at execution.
  clients[1].discover=async()=>[{bus:'0x35',deviceId:'0x20'}];
  await a.acceptWrite('wolf-local.0.control.mixerHeatingCorrection',{ack:false,val:0.5,ts:Date.now()});
  await a.drainWrite();
  assert.equal(a.states.get('info.writeStatus'),'rejected');
  assert.match(a.states.get('info.lastWriteError'),/Busadresszuordnung/);
  assert.equal(clients[1].commands,undefined);
  assert.equal(status().enabled,false);
});

test('expert access is never granted by saved configuration or a normal ISM7 login',async()=>{
  const {a,clients}=setup({writeTest:true,overrides:{enableConfirmedWrites:true,enableExperimentalWrites:true,expertPassword:'unused-test-value',expertAccess:true}});
  await a.ready();
  assert.equal(a.states.get('info.expertAccess'),false);
  assert.match(a.states.get('info.expertAccessStatus'),/^unsupported/);
  assert.equal(a.objects.get('info.expertAccess').common.write,false);
  assert.match(requestConnectionTest(a).result,/Fachmann-Anmeldung: gesperrt/);
  await a.acceptWrite('wolf-local.0.control.expertRoomInfluenceFactor',{ack:false,val:2,ts:Date.now()});
  await a.drainWrite();
  assert.equal(clients[0].commands,undefined);
  assert.equal(a.objects.get('control.directCurveFlow').common.write,true);
  await a.resetConnection();
  assert.equal(a.states.get('info.expertAccess'),false);
});

function adminMessage(a,command,message={}){
  return new Promise(resolve=>a.emit('message',{command,from:'system.adapter.admin.0',message,callback:reply=>resolve(reply.response)}));
}
test('Admin discovery uses validated unsaved subnet, preserves host/pin, refreshes options, and is rate limited',async()=>{
  let finish;
  const find={...require('../tools/find-ism7'),scan:(subnet,check,signal)=>{
    assert.equal(subnet,'192.168.1.0/24');assert.equal(signal.aborted,false);
    return new Promise(resolve=>{finish=resolve;});
  }};
  const {a,clients}=setup({find,overrides:{fingerprint:'',discoverySubnet:'192.168.2.0/24'}});
  await a.ready();
  assert.match((await adminMessage(a,'findDevices',{subnet:'8.8.8.0/24'})).error,/private/);
  const first=adminMessage(a,'findDevices',{subnet:'192.168.1.0/24'});
  assert.match((await adminMessage(a,'findDevices')).error,/läuft/);
  finish(['192.168.1.44']);
  const reply=await first;assert.match(reply.result,/192\.168\.1\.44/);
  assert.deepEqual(Object.keys(reply.native),['discoveryRevision']);
  const options=await adminMessage(a,'discoveryOptions');
  assert.ok(options.some(r=>r.value==='192.168.1.44'));
  assert.equal(clients.length,0);assert.equal(a.config.host,'192.0.2.10');assert.equal(a.config.fingerprint,'');
  assert.match((await adminMessage(a,'findDevices')).error,/Wartezeit/);
});
test('Admin discovery keeps the active TLS session and skips configured and actual endpoints',async()=>{
 const probes=[];
 const find={...require('../tools/find-ism7'),probe:async ip=>{probes.push(ip);return true;},scan:async(subnet,check)=>{
   const found=[];
   for(const ip of ['192.168.1.10','192.168.1.11','192.168.1.44'])if(await check(ip))found.push(ip);
   return found;
 }};
 const {a,clients}=setup({find,overrides:{host:'192.168.1.10',discoverySubnet:'192.168.1.0/24'}});
 await a.ready();clients[0].socket.remoteAddress='::ffff:192.168.1.11';
 const reply=await adminMessage(a,'findDevices');
 assert.match(reply.result,/192\.168\.1\.11 \(aktuell verbunden\)/);
 assert.match(reply.result,/192\.168\.1\.44 \(TCP-Kandidat\)/);
 assert.deepEqual(probes,['192.168.1.44']);assert.equal(clients.length,1);assert.equal(clients[0].closed,false);
 assert.equal(a.config.fingerprint,'A'.repeat(64));assert.equal(a.config.host,'192.168.1.10');
 const rows=await adminMessage(a,'discoveryOptions');assert.equal(rows.length,3);
});
test('Admin can repair an invalid saved CIDR host without erasing its pin',async()=>{
 const find={...require('../tools/find-ism7'),pickSubnet:()=> '192.168.68.0/24',scan:async()=>['192.168.68.27']};
 const {a,clients}=setup({find,overrides:{host:'192.168.68.0/24'}});
 await assert.rejects(a.ready(),/einzelne ISM7-IP-Adresse/); // mock error logger throws
 const r=await adminMessage(a,'findDevices',{subnet:''});assert.match(r.result,/192\.168\.68\.27/);
 assert.equal(a.config.fingerprint,'A'.repeat(64));assert.equal(clients.length,0);
});
test('network scan defers reconnect and refuses to start during TLS setup',async()=>{
 const {a,clients}=setup();await a.ready();
 a.openingClient=true;assert.match((await adminMessage(a,'findDevices')).error,/Verbindungsaufbau/);a.openingClient=false;
 await a.resetConnection();a.networkScan=new AbortController();
 await a.cycle();assert.equal(clients.length,1);assert.equal(a.scheduled,1000);
 a.networkScan=null;await a.cycle();assert.equal(clients.length,2);
});
test('Admin scan review stages mapping, does not change live mapping or native config',async()=>{
 const {a}=setup();await a.ready();
 a.scanEnabled=true;a.scan={base:a.points,extra:[{id:'CHA_0x8.extra',bus:'0x8',kind:'number',telegrams:[3]}],results:{'CHA_0x8.extra':'ok'},stats:()=>({remaining:0})};
 const reply=await adminMessage(a,'reviewMapping');
 assert.equal(reply.native.autoScan,false);assert.equal(JSON.parse(reply.native.mappingData).points.length,3);
 assert.equal(a.points.length,2);assert.equal(a.config.mappingData,undefined);
 a.scanPaused=true;assert.match((await adminMessage(a,'reviewMapping')).error,/Keine aktive/);
});
test('Admin diagnosis is stored as copyable JSON, never contains credentials',async()=>{
 const {a}=setup({overrides:{password:'secret-beta-pass',pfxData:'secret-beta-pfx'}});
 await a.ready();
 const reply=await adminMessage(a,'supportReport');
 assert.match(reply.result,/info.supportReport/);
 const report=JSON.parse(a.states.get('info.supportReport'));
 assert.equal(report.stats.validPoints,1);
 assert.doesNotMatch(JSON.stringify(report),/secret-beta|192\.0\.2\.10|CHA_0x8\.power/);
});
test('first-start uploaded mapping works without any local file or unknown data IDs',async()=>{
 const upload=JSON.stringify({version:1,points:[{id:'CHA_0x8.power',kind:'number',bus:'0x8',telegrams:[1]}]});
 const {a}=setup({noMapping:true,namespace:'wolf-local.2',overrides:{mappingData:upload}});
 await a.ready();assert.equal(a.files.dir,'/opt/iobroker/iobroker-data/wolf-local.2');
 assert.equal(a.states.get('info.validPoints'),1);
 assert.equal(a.states.get('CHA_0x8.power'),2);
});

test('calculated folder uses live publish events, saves archive and reloads energy across restart',async()=>{
 const E=require('../lib/energy'),ids=E.IDS;
 const entry=(id,unit)=>({id,bus:'0x8',kind:'number',telegrams:[42],unit});
 const energyPoints=[entry(ids.wPower,'kW'),entry(ids.sPower,'kW'),entry(ids.wCounter,'kWh'),entry(ids.sCounter,'kWh')];
 let clock=Date.parse("2026-06-30T12:00:00Z"),saved;
 const energyLib={...E,Energy:class extends E.Energy{
   observe(values){return super.observe(values,clock);}
   snapshot(){return super.snapshot(clock);}
 },read:()=>saved?JSON.parse(saved):null,persist:(file,data)=>{
   assert.match(file,/wolf-local\/energy-accounting\.json$/);saved=JSON.stringify(data);
 }};
 const {a}=setup({energyPoints,energyLib});await a.ready();
 assert.equal(a.objects.get('calculated').common.name,'Berechnete Werte');
 assert.equal(a.objects.get('calculated.COP').common.write,false);
 await a.publish([[ids.wPower,6],[ids.sPower,2],[ids.wCounter,0],[ids.sCounter,null]]);
 assert.equal(a.states.get('calculated.COP'),3);
 clock+=120000;await a.publish([[ids.wPower,6],[ids.sPower,2],[ids.wCounter,0],[ids.sCounter,0]]);
 assert.equal(a.states.get('calculated.AZ_Heute'),3);assert.equal(a.states.get('calculated.JAZ_Gesamt'),3);
 a.saveEnergy(true);assert.ok(saved);
 const other=setup({energyPoints,energyLib}).a;await other.ready();
 assert.equal(other.states.get('calculated.JAZ_Gesamt'),3);assert.equal(other.states.get('calculated.COP'),null);
});
