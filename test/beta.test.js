'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/setup'),W=require('../lib/write-control'),D=require('../lib/support'),Find=require('../tools/find-ism7');
const point={id:'CHA_0x8.Example',kind:'number',bus:'0x8',telegrams:[42],parameterId:270123};
test('beta uses separate per-instance defaults without moving configured legacy files',()=>{
 const first=S.paths('wolf-local.0',{}),second=S.paths('wolf-local.1',{});
 assert.equal(first.mapping,'/opt/iobroker/iobroker-data/wolf-local/mapping.json');
 for(const key of ['pfx','mapping','catalog','progress','proposal'])assert.notEqual(first[key],second[key]);
 assert.equal(S.paths('wolf-local.1',{mappingPath:first.mapping}).mapping,first.mapping);
 assert.throws(()=>S.paths('../wrong',{}));
});
test('uploaded mappings take precedence, invalid uploads fail closed, file fallback preserves IDs',()=>{
 const upload=JSON.stringify({version:1,points:[point]});
 assert.equal(S.load({mappingData:upload},'mappingData','unused',()=>assert.fail()).points[0].id,point.id);
 assert.equal(S.load({mappingData:''},'mappingData','legacy',name=>{assert.equal(name,'legacy');return upload;}).points[0].id,point.id);
 assert.throws(()=>S.load({mappingData:'bad'},'mappingData','legacy',()=>assert.fail()),/Ungültige JSON/);
 assert.throws(()=>S.parse(' '.repeat(S.MAX+1),'mapping'),/groß/);
 assert.throws(()=>S.parse(JSON.stringify({version:2,points:[point]}),'mapping'),/Version/);
 assert.throws(()=>S.parse(JSON.stringify({points:[point,{...point,id:point.id+'.child'}]}),'mapping'),/Konflikt/);
 assert.throws(()=>S.parse(upload,'catalog'),/katalog/i);
});
test('review builds only from a completed live scan and retains existing mapping IDs',()=>{
 const extra={...point,id:'CHA_0x8.Extra',parameterId:270124};
 const bad={...point,id:'CHA_0x8.Bad',parameterId:270125};
 const scan={base:[point],extra:[extra,bad],results:{[extra.id]:'ok',[bad.id]:'unavailable'},stats:()=>({remaining:0})};
 assert.deepEqual(JSON.parse(S.reviewed(scan)).points.map(p=>p.id),[point.id,extra.id]);
 assert.throws(()=>S.reviewed({...scan,stats:()=>({remaining:1})}),/nicht vollständig/);
 assert.throws(()=>S.reviewed({...scan,base:[],results:{}}),/Keine lesbaren/);
});
test('alpha opt-in never authorizes beta and the two frozen groups are separate',()=>{
 const points=W.CATALOG.map(d=>({id:d.command===W.COMMAND?W.READ_ID:d.c.group+'.'+d.command.split('.')[1],
   parameterId:d.parameterId,bus:d.c.bus,kind:'number',telegrams:[d.number],signed:d.wireScale!==1,scale:d.wireScale??0.1,offset:0,...(d.options?{options:d.options}:{})}));
 const a=W.profiles(points,{enableWriteAll:true});
 assert.equal(a.active.size,0);
 const confirmed=W.profiles(points,{enableConfirmedWrites:true});
 assert.equal(confirmed.status.filter(p=>p.verification==='reference-hardware').length,22);
 assert.equal(confirmed.status.filter(p=>p.verification==='simulation-only').length,12);
 assert.equal(confirmed.active.size,22);
 assert.ok(confirmed.status.filter(p=>p.verification==='simulation-only').every(p=>!p.enabled));
 const experimental=W.profiles(points,{enableExperimentalWrites:true});
 assert.ok(experimental.active.has('control.directCoolingProgram'));
 assert.ok(!experimental.active.has(W.COMMAND));
 assert.equal(W.profiles(points,{enableConfirmedWrites:true,autoScan:true}).active.size,0);
});
test('diagnosis uses only whitelisted counters, model codes and numeric parameter IDs',()=>{
 // Synthetic placeholder; not a token or real endpoint.
 const marker=['very','private','192.168.1.34'].join('-');
 const report=D.report({connection:true,validPoints:42,lastError:marker,connectionStatus:marker,unavailableList:marker},
  [{bus:'0x8',deviceId:'0x29',softwareVersion:'1.2',softwareRevision:marker,configuration:marker,extra:marker}],
  {host:marker,password:marker,pfxData:marker,mappingPath:marker,priorityEnabled:true},[270123,marker]);
 const serialized=JSON.stringify(report);
 assert.doesNotMatch(serialized,/very-private|192\.168|password|pfxData|mappingPath|"lastError":/);
 assert.equal(report.stats.validPoints,42);
 assert.equal(report.devices[0].firmware,'1.2');
 assert.deepEqual(report.unavailableParameters,[270123]);
});
test('private network scanner stops scheduling probes after abort',async()=>{
 const ac=new AbortController();let calls=0;
 const result=await Find.scan('192.168.1.0/24',async()=>{calls++;ac.abort();return false;},ac.signal);
 assert.equal(calls,1);assert.deepEqual(result,[]);
});
test('beta package and metadata versions match and no alpha setting is exposed',()=>{
 const pkg=require('../package.json'),io=require('../io-package.json'),admin=require('../admin/jsonConfig.json');
 assert.equal(pkg.version,'0.2.0-beta.4');assert.equal(io.common.version,pkg.version);if(require('node:fs').existsSync(require('node:path').join(__dirname,'../package-lock.json'))){const lock=require('../package-lock.json');assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);}
 assert.equal(io.native.enableConfirmedWrites,false);assert.equal(io.native.enableExperimentalWrites,false);
 assert.equal(Object.hasOwn(io.native,'enableWriteAll'),false);
 assert.equal(admin.items._parameters.items._reviewMapping.useNative,true);
 assert.equal(admin.items._connection.items._findDevices.timeout,28000);
});

test('automatic search subnet is restricted to actual private /24 interfaces',()=>{
 const interfaces={lo:[{family:'IPv4',address:'127.0.0.1',netmask:'255.255.255.0',internal:true}],eth0:[{family:'IPv4',address:'192.168.68.12',netmask:'255.255.255.0',internal:false}],wlan0:[{family:4,address:'192.168.68.13',netmask:'255.255.255.0',internal:false}],vpn:[{family:'IPv4',address:'10.3.4.5',netmask:'255.255.0.0',internal:false}]};
 assert.deepEqual(Find.localSubnets(interfaces),['192.168.68.0/24']);
 assert.equal(Find.pickSubnet('','',interfaces),'192.168.68.0/24');
 const multi={...interfaces,other:[{family:4,address:'10.1.2.3',netmask:'255.255.255.0',internal:false}]};
 assert.equal(Find.pickSubnet('','192.168.68.41',multi),'192.168.68.0/24');
 assert.equal(Find.pickSubnet('','192.168.68.0/24',multi),'192.168.68.0/24');
 assert.throws(()=>Find.pickSubnet('','',multi),/Mehrere/);
 assert.throws(()=>Find.pickSubnet('','',{}),/Kein eindeutiges/);
 assert.equal(Find.pickSubnet('192.168.068.0/24','',{}),'192.168.68.0/24');
 assert.throws(()=>Find.pickSubnet('8.8.8.0/24','',interfaces),/private/);
});
test('Admin always exposes network scan and an editable candidate selector',()=>{
 const ui=require('../admin/jsonConfig.json').items._connection.items;
 assert.equal(ui.discoverySubnet.hidden,undefined);
 assert.equal(ui._findDevices.hidden,undefined);assert.equal(ui._findDevices.useNative,true);
 assert.equal(ui.host.type,'autocompleteSendTo');assert.equal(ui.host.freeSolo,true);
 assert.deepEqual(ui.host.alsoDependsOn,['discoveryRevision']);
 assert.match(ui._findDevices.jsonData,/data.discoverySubnet/);
});
