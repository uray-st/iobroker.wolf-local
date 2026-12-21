'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../lib/mapping');
const {Priority,Freshness,intervals}=require('../lib/priority');
const p=(id,t,bus='0x8',extra={})=>({id,bus,kind:t.length===2?'uint32':'number',telegrams:t,...extra});
test('priority defaults, exact override and rejection of typos',()=>{
 const points=M.validate([p('CHA_0x8.Leistungsaufnahme_(WP___EHZ)',[1]),p('CHA_0x8.Ruecklauftemperatur',[2]),p('CHA_0x8.other',[3])]);
 assert.deepEqual([...intervals(points,{}) .values()],[15000,60000,300000]);
 assert.equal(intervals(points,{priorityOverrides:'{"CHA_0x8.other":45}'}).get('CHA_0x8.other'),45000);
 assert.throws(()=>intervals(points,{priorityOverrides:'{"missing":30}'}),/unbekannte/);
 assert.throws(()=>intervals(points,{priorityOverrides:'{"CHA_0x8.other":0}'}),/Intervall/);
 assert.throws(()=>intervals(points,{fastInterval:100,normalInterval:60}),/aufsteigend/);
});
test('one bus, deduplicated telegrams, no split of multiword states, maximum 20',()=>{
 const points=M.validate([p('A.fast',[1]),p('A.alias',[1]),p('A.energy',[1,2]),p('Other.x',[1],'0x35'),...Array.from({length:25},(_,i)=>p('A.n'+i,[i+3]))]);
 const targets=intervals(points,{priorityOverrides:'{"A.fast":15,"A.energy":15}'});
 const s=new Priority(points,targets,100,20);
 let b=s.next(100);assert.equal(b.points[0].id,'A.fast');assert.ok(b.points.some(x=>x.id==='A.alias'));assert.equal(b.entries.length,2);
 assert.ok(b.points.some(x=>x.id==='A.energy'));s.complete(b,200);
 b=s.next(200);assert.equal(b.bus,'0x35');s.complete(b,201);
 b=s.next(201);assert.equal(b.entries.length,20);s.complete(b,202);
 b=s.next(202);assert.equal(b.entries.length,5);s.complete(b,203);
 assert.equal(s.next(203),null);assert.equal(s.wait(203),14997);
});
test('old overdue points precede frequently repeated fast ones; failed bundle deferred',()=>{
 const points=M.validate([p('A.fast',[1]),p('A.slow',[2],'0x35')]);
 const s=new Priority(points,intervals(points,{priorityOverrides:'{"A.fast":15}'}),0);
 const b=s.next(0);assert.equal(b.points[0].id,'A.fast');s.defer(b,1);
 assert.equal(s.next(15002).points[0].id,'A.slow');s.complete(s.next(15002),15003);
 assert.equal(s.next(15003).points[0].id,'A.fast');
});
test('freshness uses successful numeric member not enum text; preserves last valid timestamp on unavailable read',()=>{
 const points=M.validate([p('A.mode',[1],'0x8',{options:{'0':'Off'},name:'Mode'}),p('A.temp',[2])]);
 const f=new Freshness(points,new Map(points.map(p=>[p.id,15000])));
 f.received('A.mode.text',100);assert.equal(f.snapshot(100).unknown,2);
 f.received('A.mode.value',200);f.received('A.temp',210);assert.equal(f.snapshot(210).fresh,2);
 f.result(points,new Set(['A.temp']));const s=f.snapshot(31000);
 assert.equal(s.stale,2);assert.equal(s.valid,1);assert.deepEqual(s.unavailable,['A.mode']);assert.equal(s.details[0].lastValid,200);
});

test('default cap is 12, shares duplicate reads and keeps two-word reads together', () => {
 const singles = Array.from({length: 11}, (_, i) => p('A.n' + i, [i + 1]));
 const points = M.validate([...singles, p('A.counter', [40, 41]), p('A.shared', [1])]);
 const targets = intervals(points, {});
 const scheduler = new Priority(points, targets, 0);
 const first = scheduler.next(0);
 assert.equal(scheduler.maxBatchSize, 12);
 assert.equal(first.entries.length, 11);
 assert.ok(first.points.some(point => point.id === 'A.shared'));
 assert.ok(!first.points.some(point => point.id === 'A.counter'));
 scheduler.complete(first, 1);
 assert.deepEqual(scheduler.next(1).entries.map(entry => entry.number), [40, 41]);
 assert.throws(() => new Priority(points, targets, 0, 2), /3 bis 20/);
 assert.throws(() => new Priority(points, targets, 0, 21), /3 bis 20/);
});