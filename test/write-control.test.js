'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const W=require('../lib/write-control');
const P=require('../lib/protocol');
const point={id:W.READ_ID,parameterId:340028,bus:'0x35',kind:'number',telegrams:[10165],signed:true,scale:0.1,offset:0};
const cfg={enableConfirmedWrites:true,enableExperimentalWrites:true};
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

const extraPoints=W.CATALOG.filter(d=>d.command!==W.COMMAND&&!d.operating).map(d=>({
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
  assert.equal(W.profiles(allPoints,{...cfg,mixerHeatingWriteAddress:'0x80'}).active.size,5);
  assert.equal(W.profiles(allPoints,{...cfg,mixerHeatingWriteAddress:'0x85'}).active.size,10);
  assert.equal(W.profiles(allPoints.map(p=>p.parameterId===360050?{...p,writeBusAddress:'0x85'}:p),cfg).active.has('control.mixerHeatingCorrection'),true);
  assert.equal(W.profiles(allPoints.map(p=>p.parameterId===360050?{...p,writeBusAddress:'0x80'}:p),cfg).active.has('control.mixerHeatingCorrection'),false);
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
  assert.match(P.parameterRequest(2,'0x85',10111,65416),/ba="0x85" in="10111" dl="0x88" dh="0xFF"/);
  assert.throws(()=>P.parameterRequest(2,'0x80',10108,350));
  assert.throws(()=>P.parameterRequest(2,'0x85',10101,1));
  assert.throws(()=>P.parameterRequest(2,'0x85',10108,351));
  assert.equal(P.parseParameter('<tbres bn="2" st="OK"><iac ba="0x85" in="10111" st="OK"/></tbres>',2,'0x85',10111),true);
  assert.throws(()=>P.parseParameter('<tbres bn="2" st="OK"><iac ba="0x30" in="10111" st="OK"/></tbres>',2,'0x85',10111));
  assert.throws(()=>P.parseParameter('<tbres bn="32" gw="1" st="OK" emsg=""><iac se="0" ba="0x80" in="10165" dl="0xFB" dh="0xFF" st="ER"/></tbres>',32,'0x80',10165));
  assert.throws(()=>P.parseParameter('<tbres bn="32" gw="1" st="OK" emsg=""><iac se="0" ba="0x85" in="10165" dl="0xFB" dh="0xFF" st="ER"/></tbres>',32,'0x85',10165));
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
  assert.deepEqual(c.writes,[['0x85',10165,5]]);
  const fail=curveClient({fail:true});
  await assert.rejects(W.executeProfile(fail,def,0.5,()=>true,()=>{}),{uncertain:true});
  assert.equal(fail.writes.length,1);
});

const operatingPoints=W.CATALOG.filter(d=>d.operating).map(d=>({
  id:d.c.group+'.'+d.key,parameterId:d.parameterId,bus:d.c.bus,kind:'number',telegrams:[d.number],
  signed:d.wireScale!==1,scale:d.wireScale??0.1,offset:0,...(d.options?{options:d.options}:{})
}));
function operatingClient({old=1,actual=2,control=1,mode=9,circuitType=0,missing=false,fail=false}={}){
  const c={writes:[],async discover(){return [{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}]},
    async poll(bs,cb){const pts=bs.flatMap(b=>b.points);const rows=pts.flatMap(p=>{
      const v=p.id==='check.control'?control:p.id==='check.mode'?mode:p.id==='check.circuitType'?circuitType:this.writes.length?actual:old;
      return p.options?[[p.id+'.value',v],[p.id+'.text',p.options[v]]]:[[p.id,v]];
    });await cb(rows);return {goodIds:new Set(missing?[]:pts.map(p=>p.id))};},
    async writeParameter(...args){this.writes.push(args);if(fail)throw Error('timeout');}};
  return c;
}
test('new operating profiles use exact converter, PTID, bus and enum mapping',()=>{
  const all=[...allPoints,...operatingPoints];
  const p=W.profiles(all,cfg);
  assert.equal(p.active.size,32);
  assert.equal(p.status.find(x=>x.command==='control.directProgram').readId,'DHK_BM-2_0x35.Program.value');
  for(const patch of [{signed:true},{scale:0.1},{telegrams:[10101]},{service:1},{parameterId:340029},{options:{0:'Aus',1:'Ein'}}]){
    const altered=all.map(p=>p.parameterId===340030?{...p,...patch}:p);
    assert.equal(W.profiles(altered,cfg).active.has('control.directProgram'),false);
  }
  assert.equal(W.profiles(all,{}).active.size,0);
});
test('operating commands encode unsigned enums and signed tenths, publish enum states',async()=>{
  const active=W.profiles(operatingPoints,cfg).active;
  for(const [command,target,raw,number,bus] of [
    ['directProgram',2,2,10100,'0x30'],['mixerProgram',2,2,10100,'0x85'],
    ['mixerRoomInfluence',0,0,651,'0x85'],['directSavingsFactor',2.5,25,10113,'0x30'],
    ['mixerEcoAbs',-2.5,65511,279,'0x85'],['directSummerThreshold',20,200,278,'0x30'],
    ['directDayTemperature',20.5,205,10109,'0x30']]){
    const def=active.get('control.'+command),old=command.includes('Day')?20:1;
    const c=operatingClient({old,actual:target,control:command.includes('Day')?3:1});const pub=[];
    const res=await W.executeProfile(c,def,target,()=>true,rows=>pub.push(...rows));
    assert.equal(res.actual,target);assert.deepEqual(c.writes,[[bus,number,raw]]);
    assert.equal(pub[0][1],target);
    if(def.options)assert.deepEqual(pub,[[def.point.id+'.value',target],[def.point.id+'.text',def.options[target]]]);
    assert.match(P.parameterRequest(1,bus,number,raw),/<iwr /);
  }
});
test('operating writes reject unsuitable controller, stale reads and unsupported raw values',async()=>{
  const active=W.profiles(operatingPoints,cfg).active;
  for(const [cmd,target,opts] of [['directDayTemperature',21,{old:20,control:1}],['directDayTemperature',21,{old:20,control:2}],['mixerProgram',2,{mode:13}],['mixerSavingsFactor',2,{missing:true}],['mixerRoomInfluence',2,{}]]){
    const c=operatingClient(opts);await assert.rejects(W.executeProfile(c,active.get('control.'+cmd),target,()=>true,()=>{}));assert.deepEqual(c.writes,[]);
  }
  for(const [n,raw] of [[10100,4],[651,2],[279,65535],[10109,301],[10113,105],[278,405]])assert.throws(()=>P.parameterRequest(1,'0x30',n,raw));
  const c=operatingClient({fail:true});await assert.rejects(W.executeProfile(c,active.get('control.mixerProgram'),2,()=>true,()=>{}),{uncertain:true});assert.equal(c.writes.length,1);
});

test('mixer optional controller needs two correlated live per-info timeouts, never missing or bad essential values',async()=>{
  const active=W.profiles([...allPoints,...operatingPoints],cfg).active;
  function client({status='TO',bad='',second='TO',mode=9,control=undefined}={}){
    const c={writes:[],polls:0,async discover(){return [{bus:'0x35',deviceId:'0x20'},{bus:'0x51',deviceId:'0x14'}]},
      async poll(bs,cb){this.polls++;const pts=bs.flatMap(b=>b.points),goodIds=new Set(),unavailableIds=new Set();
        const rows=pts.map(p=>{let v=p.id==='check.control'?control:p.id==='check.mode'?mode:this.writes.length?0.5:0;
          if(p.id===bad)v=undefined;
          if(v!==undefined)goodIds.add(p.id);
          else if(p.id==='check.control'){
            const st=this.polls===1?status:second;
            const row={se:'A;264',ba:p.bus,in:'5266',st:st==='ER_WITH_DATA'?'ER':st,...(st==='ER_WITH_DATA'?{dl:'0x00'}:{})};
            const decoded=require('../lib/client').decodeBatch({points:[p]},[{bus:p.bus,number:5266,seq:264}],[row]);
            if(decoded.unavailableIds.includes(p.id))unavailableIds.add(p.id);
          }
          return [p.id,v];});await cb(rows);return {goodIds,unavailableIds};},
      async writeParameter(...x){this.writes.push(x);}};return c;
  }
  const d=active.get('control.mixerHeatingCorrection'),c=client();
  assert.equal((await W.executeProfile(c,d,0.5,()=>true,()=>{})).actual,0.5);
  assert.deepEqual(c.writes,[['0x85',10165,5]]);assert.equal(c.polls,3);
  const er=client({status:'ER',second:'ER'});
  assert.equal((await W.executeProfile(er,d,0.5,()=>true,()=>{})).actual,0.5);
  assert.deepEqual(er.writes,[['0x85',10165,5]]);assert.equal(er.polls,3);
  for(const opts of [{status:'ER_WITH_DATA'},{second:'missing'},{bad:'check.mode'},{bad:d.point.id},{mode:13},{control:2}]){
    const x=client(opts);await assert.rejects(W.executeProfile(x,d,0.5,()=>true,()=>{}));assert.deepEqual(x.writes,[]);
  }
  const day=client();await assert.rejects(W.executeProfile(day,active.get('control.mixerDayTemperature'),20,()=>true,()=>{}));assert.deepEqual(day.writes,[]);
  const direct=client();await assert.rejects(W.executeProfile(direct,active.get('control.directCurveBase'),25,()=>true,()=>{}));assert.deepEqual(direct.writes,[]);
});
test('decoder accepts exact mixer empty ER or correlated TO, never general ER or BU',()=>{
  const C=require('../lib/client');const p={id:'check.control',bus:'0x85',kind:'number',telegrams:[5266],scale:1,offset:0};
  const batch={points:[p]};const e={number:5266,bus:'0x85',seq:7};const row={se:'A;7',in:'5266',ba:'0x85',st:'TO'};
  assert.deepEqual(C.decodeBatch(batch,[e],[row]).unavailableIds,[p.id]);
  for(const rows of [[],[row,row],[{...row,ba:'0x35'}],[{...row,in:'5267'}],[{...row,se:'A;8'}],[{...row,st:'ER',dl:'0x00'}],[{...row,st:'ER',dh:'0x00'}],[{...row,st:'BU'}],[{...row,st:'OK'}]])assert.deepEqual(C.decodeBatch(batch,[e],rows).unavailableIds,[]);
  assert.deepEqual(C.decodeBatch(batch,[e],[row],true).unavailableIds,[]);
  const real={se:'A;264',ba:'0x85',in:'5266',st:'ER'};
  assert.deepEqual(C.decodeBatch(batch,[{...e,seq:264}],[real]).unavailableIds,[p.id]);
  assert.deepEqual(C.decodeBatch(batch,[{...e,seq:264}],[real,real]).unavailableIds,[]);
  assert.deepEqual(C.decodeBatch(batch,[{...e,seq:264}],[real],true).unavailableIds,[]);
  const direct={...p,bus:'0x35'};
  assert.deepEqual(C.decodeBatch({points:[direct]},[{...e,bus:'0x35',seq:264}],[{...real,ba:'0x35'}]).unavailableIds,[]);
  const other={...p,telegrams:[10155]};
  assert.deepEqual(C.decodeBatch({points:[other]},[{...e,number:10155,seq:264}],[{...real,in:'10155'}]).unavailableIds,[]);
});
test('mixer curves allow verified missing controller but still require all four live curve values and cap',async()=>{
  const def=W.profiles(allPoints,fullCfg).active.get('control.mixerCurveFlow');
  for(const missing of [false,true]){
    const c=curveClient({missing});const original=c.poll.bind(c);
    c.poll=async(bs,cb)=>{const r=await original(bs,rows=>cb(rows.map(([id,v])=>[id,id==='check.control'?undefined:v])));
      if(bs.flatMap(b=>b.points).some(p=>p.id==='check.control')){r.goodIds.delete('check.control');r.unavailableIds=new Set(['check.control']);}return r;};
    if(missing){await assert.rejects(W.executeProfile(c,def,36,()=>true,()=>{}));assert.deepEqual(c.writes,[]);}
    else{assert.equal((await W.executeProfile(c,def,36,()=>true,()=>{})).actual,36);assert.deepEqual(c.writes,[['0x85',10108,360]]);assert.equal(c.polls,3);}
  }
});

test('heating schedule selection permits only exact PTIDs and enum mapping',()=>{
  const active=W.profiles(operatingPoints,cfg).active;
  for(const [key,ptid,bus] of [['direct',340016,'0x30'],['mixer',360016,'0x85']]){
    const cmd='control.'+key+'ScheduleProgram',def=active.get(cmd);
    assert.equal(def.parameterId,ptid);assert.equal(def.number,10159);
    assert.equal(def.c.writeBus,bus);
    assert.deepEqual(def.options,{1:'1',2:'2',3:'3'});
    for(const patch of [{options:undefined},{options:{0:'0',1:'1',2:'2'}},{signed:true},{scale:0.1},{service:1},{telegrams:[10822]},{parameterId:ptid+1}]){
      assert.equal(W.profiles(operatingPoints.map(p=>p.parameterId===ptid?{...p,...patch}:p),cfg).active.has(cmd),false);
    }
    for(const invalid of [0,4,1.5,'2',null])assert.throws(()=>W.encodeProfile(def,invalid));
    for(const invalid of [0,4,65535])assert.throws(()=>P.parameterRequest(1,bus,10159,invalid));
    assert.match(P.parameterRequest(1,bus,10159,3),/in="10159" dl="0x03" dh="0x00"/);
  }
});
test('schedule selection writes once with live checks and confirms enum readback',async()=>{
  for(const [key,bus] of [['direct','0x30'],['mixer','0x85']]){
    const def=W.profiles(operatingPoints,cfg).active.get('control.'+key+'ScheduleProgram');
    const c=operatingClient({old:1,actual:3}),pub=[];
    assert.deepEqual(await W.executeProfile(c,def,3,()=>true,rows=>pub.push(...rows)),{old:1,actual:3,changed:true});
    assert.deepEqual(c.writes,[[bus,10159,3]]);assert.deepEqual(pub,[[def.point.id+'.value',3],[def.point.id+'.text','3']]);
    for(const opts of [{mode:13},{missing:true},{old:0}]){
      const x=operatingClient(opts);await assert.rejects(W.executeProfile(x,def,3,()=>true,()=>{}));assert.deepEqual(x.writes,[]);
    }
    const same=operatingClient({old:3});assert.equal((await W.executeProfile(same,def,3,()=>true,()=>{})).changed,false);assert.deepEqual(same.writes,[]);
    const expired=operatingClient();await assert.rejects(W.executeProfile(expired,def,3,()=>false,()=>{}));assert.deepEqual(expired.writes,[]);
    for(const opts of [{fail:true},{actual:2}]){
      const uncertain=operatingClient(opts);
      await assert.rejects(W.executeProfile(uncertain,def,3,()=>true,()=>{}),{uncertain:true});assert.equal(uncertain.writes.length,1);
    }
  }
});

test('additional cooling commands require exact enum, matching live circuit type and confirmed readback',async()=>{
  for(const [key,bus] of [['direct','0x30'],['mixer','0x85']]){
    for(const [suffix,number,target,type,wrong] of [
      ['CombinedProgram',9025,4,1,[0,2,3,undefined]],
      ['CoolingProgram',9026,2,2,[0,1,3,undefined]],
      ['CoolingScheduleProgram',10822,3,1,[0,3,undefined]],
      ['CoolingRoomInfluence',9007,1,2,[0,3,undefined]]
    ]){
      const command='control.'+key+suffix;
      const def=W.profiles(operatingPoints,cfg).active.get(command);
      const old=suffix==='CoolingRoomInfluence'?0:1;
      const valid=operatingClient({old,actual:target,circuitType:type});
      assert.equal((await W.executeProfile(valid,def,target,()=>true,()=>{})).actual,target);
      assert.deepEqual(valid.writes,[[bus,number,target]]);
      for(const circuitType of wrong){
        const c=operatingClient({old,actual:target,circuitType});
        await assert.rejects(W.executeProfile(c,def,target,()=>true,()=>{}));assert.deepEqual(c.writes,[]);
      }
      const missing=operatingClient({old,actual:target,circuitType:type});
      const poll=missing.poll.bind(missing);missing.poll=async(bs,cb)=>{const r=await poll(bs,cb);r.goodIds.delete('check.circuitType');return r;};
      await assert.rejects(W.executeProfile(missing,def,target,()=>true,()=>{}));assert.deepEqual(missing.writes,[]);
      for(const p of [{options:undefined},{signed:true},{scale:0.1},{telegrams:[9024]}]){
        assert.equal(W.profiles(operatingPoints.map(x=>x.parameterId===def.parameterId?{...x,...p}:x),cfg).active.has(command),false);
      }
      assert.match(P.parameterRequest(1,bus,number,target),/<iwr /);
      assert.throws(()=>P.parameterRequest(1,bus,number,def.max+1));
      assert.throws(()=>P.parameterRequest(1,bus,9024,1));
      assert.throws(()=>P.parameterRequest(1,bus,9005,1));
      const fail=operatingClient({old,actual:target,circuitType:type,fail:true});
      await assert.rejects(W.executeProfile(fail,def,target,()=>true,()=>{}),{uncertain:true});assert.equal(fail.writes.length,1);
    }
  }
});
test('cooling write with changing circuit type during readback is uncertain, not retried',async()=>{
  const def=W.profiles(operatingPoints,cfg).active.get('control.directCoolingScheduleProgram');
  const c=operatingClient({old:1,actual:2,circuitType:1});
  const poll=c.poll.bind(c);
  c.poll=async(bs,cb)=>poll(bs,rows=>cb(rows.map(([id,v])=>[id,id==='check.circuitType'&&c.writes.length?2:v])));
  await assert.rejects(W.executeProfile(c,def,2,()=>true,()=>{}),{uncertain:true});
  assert.equal(c.writes.length,1);
});

const waterPresence={id:'CHA_0x8.Warmwasser_vorhanden',parameterId:270062,bus:'0x8',kind:'number',telegrams:[12435],signed:false,scale:1,offset:0};
const waterSource={id:'BM-2_0x35.Direktes_Warmwasser_gesteuert_von',parameterId:220138,bus:'0x35',kind:'bit',telegrams:[10923],bit:8,on:1,options:{0:'BM-2',1:'SmartHome'}};
const waterTargets=W.CATALOG.filter(d=>d.water).map(d=>({id:d.c.group+'.'+d.command.split('.')[1],parameterId:d.parameterId,bus:d.c.bus,kind:'number',telegrams:[d.number],signed:false,scale:1,offset:0,options:d.options}));
const waterMapped=[...waterTargets,waterPresence,waterSource];
function waterClient({presence=1,source=0,old=1,actual=2,missing='',fail=false,afterPresence=presence,afterSource=source,devices=[{bus:'0x8',deviceId:'0x29'},{bus:'0x35',deviceId:'0x20'}]}={}){
  return {writes:[],async discover(){return devices;},
    async poll(bs,cb){
      const ps=bs.flatMap(b=>b.points),rows=ps.flatMap(p=>{
        const v=p.parameterId===270062?(this.writes.length?afterPresence:presence):p.parameterId===220138?(this.writes.length?afterSource:source):this.writes.length?actual:old;
        return require('../lib/mapping').states(p,v);
      });
      await cb(rows);return {goodIds:new Set(ps.filter(p=>p.id!==missing).map(p=>p.id))};
    },
    async writeParameter(...x){this.writes.push(x);if(fail)throw Error('timeout');}};
}
test('warm water profiles require exact target, CHA presence and BM control-source mappings',()=>{
  const active=W.profiles(waterMapped,cfg).active;
  assert.equal(active.size,2);
  assert.equal(W.profiles(waterMapped,{}).active.size,0);
  for(const p of [waterPresence,waterSource])assert.equal(W.profiles(waterMapped.filter(x=>x!==p),cfg).active.size,0);
  for(const [id,patch] of [[270062,{signed:true}],[270062,{bus:'0x9'}],[270062,{telegrams:[12436]}],[220138,{bit:9}],[220138,{on:0}],[220138,{options:{0:'SmartHome',1:'BM-2'}}]]){
    assert.equal(W.profiles(waterMapped.map(p=>p.parameterId===id?{...p,...patch}:p),cfg).active.size,0);
  }
  for(const [number,target] of [[10117,1],[10157,2]]){
    assert.match(P.parameterRequest(2,'0x30',number,target),/<iwr /);
    assert.throws(()=>P.parameterRequest(2,'0x85',number,target));
    assert.throws(()=>P.parameterRequest(2,'0x30',number,4));
  }
  assert.throws(()=>P.parameterRequest(2,'0x30',12435,1));
  assert.throws(()=>P.parameterRequest(2,'0x30',10923,0));
});
test('warm water functions require fresh CHA presence and BM control before and after each write',async()=>{
  for(const [command,old,target,number] of [['bmHotWaterOnce',0,1,10117],['bmCirculationSchedule',1,2,10157]]){
    const def=W.profiles(waterMapped,cfg).active.get('control.'+command);
    const c=waterClient({old,actual:target}),pub=[];
    assert.deepEqual(await W.executeProfile(c,def,target,()=>true,rows=>pub.push(...rows)),{old,actual:target,changed:true});
    assert.deepEqual(c.writes,[['0x30',number,target]]);
    assert.equal(pub[0][1],target);
    for(const opts of [{presence:0},{presence:2},{source:1},{missing:waterPresence.id},{missing:waterSource.id},{devices:[{bus:'0x35',deviceId:'0x20'}]},{devices:[{bus:'0x8',deviceId:'0x29'},{bus:'0x8',deviceId:'0x29'},{bus:'0x35',deviceId:'0x20'}]}]){
      const x=waterClient({old,actual:target,...opts});await assert.rejects(W.executeProfile(x,def,target,()=>true,()=>{}));assert.deepEqual(x.writes,[]);
    }
    const expired=waterClient({old,actual:target});await assert.rejects(W.executeProfile(expired,def,target,()=>false,()=>{}));assert.deepEqual(expired.writes,[]);
    const noop=waterClient({old:target});assert.equal((await W.executeProfile(noop,def,target,()=>true,()=>{})).changed,false);assert.deepEqual(noop.writes,[]);
    for(const opts of [{afterPresence:0},{afterSource:1},{actual:old},{fail:true}]){
      const x=waterClient({old,actual:target,...opts});await assert.rejects(W.executeProfile(x,def,target,()=>true,()=>{}),{uncertain:true});assert.equal(x.writes.length,1);
    }
  }
});
