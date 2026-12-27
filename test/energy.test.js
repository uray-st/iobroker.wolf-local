'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const E=require('../lib/energy'),{Energy,IDS}=E;
const tz='Europe/Vienna',ts=s=>Date.parse(s),start=ts('2026-06-30T12:00:00+02:00');
const points=Object.entries(IDS).map(([k,id])=>({id,kind:'number',unit:k.endsWith('Power')?'kW':'kWh'}));
const sample=(w,s,hwW,hwS)=>[[IDS.wPower,w],[IDS.sPower,s],...(hwW===undefined?[]:[[IDS.wCounter,hwW]]),...(hwS===undefined?[]:[[IDS.sCounter,hwS]])];
const make=(now=start,data)=>new Energy({timezone:tz,now,points,data});
test('no hardware meter (zero/null) integrates net thermal and electrical power, instantaneous COP',()=>{
 const e=make();e.observe(sample(6,2,0,0),start);
 e.observe(sample(6,2,null,null),start+60000);
 const a=e.snapshot(start+60000);
 assert.equal(a.COP,3);assert.equal(a.Strom_Heute_kWh,0.033);assert.equal(a.Waerme_Heute_kWh,0.1);
 assert.equal(a.AZ_Heute,null); // small denominator; do not fake a zero ratio
 e.observe(sample(6,2,0,0),start+120000);const b=e.snapshot(start+120000);
 assert.equal(b.AZ_Heute,3);assert.equal(b.AZ_Woche,3);assert.equal(b.AZ_Monat,3);assert.equal(b.JAZ_Heizsaison,3);assert.equal(b.JAZ_Gesamt,3);
 assert.equal(b.Quelle_Strom,'berechnet');assert.equal(b.Quelle_Waerme,'berechnet');
});
test('each individual power update recomputes COP without integrating the same time twice',()=>{
 const e=make();e.observe(sample(8,2),start);
 e.observe([[IDS.wPower,4]],start+60000);assert.equal(e.snapshot(start+60000).COP,2);
 e.observe([[IDS.sPower,1]],start+60000);assert.equal(e.snapshot(start+60000).COP,4);
 e.observe(sample(4,1),start+120000);
 const d=e.data.days['2026-06-30'];assert.ok(Math.abs(d.w-(8+4)/60)<1e-10);assert.ok(Math.abs(d.s-(2+1)/60)<1e-10);
});
test('HW counters take precedence only as a pair, estimated tail is appended without double counting',()=>{
 const e=make();e.observe(sample(6,2,0,0),start);
 e.observe(sample(6,2,5,2),start+60000);
 let a=e.snapshot(start+60000);assert.equal(a.Strom_Heute_kWh,2);assert.equal(a.Waerme_Heute_kWh,5);assert.equal(a.AZ_Heute,2.5);
 assert.equal(a.Quelle_Strom,'HW');
 e.observe(sample(6,2,5,2),start+120000);a=e.snapshot(start+120000);
 assert.equal(a.Strom_Heute_kWh,2.033);assert.equal(a.Waerme_Heute_kWh,5.1);assert.equal(a.Quelle_Strom,'HW + berechnet');
 e.observe(sample(6,2,5.2,2.1),start+180000);a=e.snapshot(start+180000);
 assert.equal(a.Strom_Heute_kWh,2.1);assert.equal(a.Waerme_Heute_kWh,5.2);
 e.observe(sample(6,2,0,0),start+240000);a=e.snapshot(start+240000);
 assert.equal(a.Strom_Heute_kWh,0.133);assert.equal(a.Waerme_Heute_kWh,0.4);assert.equal(a.AZ_Heute,3);
 e.observe(sample(6,2,1,1),start+300000);a=e.snapshot(start+300000);
 assert.equal(a.Strom_Heute_kWh,0.167);assert.equal(a.Waerme_Heute_kWh,0.5);
});
test('a HW-only update anchors after the preceding integration, preventing pre-anchor double counting',()=>{
 const e=make();e.observe(sample(6,2),start);
 e.observe([[IDS.sCounter,5],[IDS.wCounter,15]],start+60000);e.observe(sample(6,2),start+120000);
 assert.equal(e.snapshot(start+120000).Strom_Heute_kWh,5.033);
});
test('one hardware source alone is not fabricated as a zero for the other energy or an AZ',()=>{
 const e=make();e.observe([[IDS.wCounter,12],[IDS.sCounter,0]],start);
 const a=e.snapshot(start);assert.equal(a.Waerme_Heute_kWh,null);assert.equal(a.Strom_Heute_kWh,null);assert.equal(a.JAZ_Gesamt,null);
});
test('July 1 boundary splits by local calendar, season resets but total and prior day survive',()=>{
 const before=ts('2026-06-30T23:59:00+02:00'),after=before+120000,e=make(before);
 e.observe(sample(6,3),before);e.observe(sample(6,3),after);
 const a=e.snapshot(after);
 assert.equal(a.Heizsaison_Start,'2026-07-01');assert.equal(a.Monatsbeginn,'2026-07-01');
 assert.equal(a.Strom_Heute_kWh,0.05);assert.equal(a.Strom_Gestern_kWh,0.05);
 assert.equal(a.Strom_Heizsaison_kWh,0.05);assert.equal(a.Strom_Monat_kWh,0.05);assert.equal(a.Strom_Woche_kWh,0.1);assert.equal(a.Strom_7_Tage_kWh,0.05);
 assert.equal(a.Strom_Gesamt_kWh,0.1);assert.equal(a.JAZ_Heizsaison,2);assert.equal(a.JAZ_Gesamt,2);
});
test('midnight hardware register must reset before using its prior positive value in the new day',()=>{
 const before=ts('2026-06-30T23:59:00+02:00'),e=make(before);
 e.observe(sample(6,2,12,4),before);
 e.observe(sample(6,2,12,4),before+60000);assert.equal(e.snapshot(before+60000).Strom_Heute_kWh,null);
 e.observe(sample(6,2,0,0),before+120000);
 e.observe(sample(6,2,0.1,0.05),before+180000);
 const a=e.snapshot(before+180000);
 assert.equal(a.Strom_Heute_kWh,0.05);assert.equal(a.Strom_Gesamt_kWh,4.083); // previous HW + estimated last minute, new HW
});
test('DST elapsed time is real duration, and ISO week Monday rollover is independent of month',()=>{
 const a=ts('2026-10-25T02:59:30+02:00'),e=make(a);
 e.observe(sample(6,2),a);e.observe(sample(6,2),a+60000);
 assert.equal(e.snapshot(a+60000).Strom_Heute_kWh,0.033);
 assert.equal(E.weekStart('2026-12-27'),'2026-12-21');assert.equal(E.weekStart('2026-12-28'),'2026-12-28');
});
test('invalid, stale, disconnected and restart intervals do not extrapolate power',()=>{
 const e=make();e.observe(sample(6,2),start);e.observe(sample(6,2),start+60000);
 const old=e.snapshot(start+60000).Strom_Gesamt_kWh;
 e.resetSamples();e.observe(sample(6,2),start+120000);assert.equal(e.snapshot(start+120000).Strom_Gesamt_kWh,old);
 e.observe(sample(6,2),start+1000000);assert.equal(e.snapshot(start+1000000).Strom_Gesamt_kWh,old);
 e.observe([[IDS.sPower,null]],start+1060000);assert.equal(e.snapshot(start+1060000).COP,null);
 const restored=make(start+2000000,JSON.parse(JSON.stringify(e.data)));
 assert.equal(restored.snapshot(start+2000000).COP,null);restored.observe(sample(6,2),start+2000000);
 assert.equal(restored.snapshot(start+2000000).Strom_Gesamt_kWh,old);
 restored.observe(sample(6,2),start+2060000);assert.equal(restored.snapshot(start+2060000).Strom_Gesamt_kWh,0.067);
});
test('negative thermal power during defrost is included in net energy, no COP when defrosting',()=>{
 const e=make();e.observe(sample(6,2),start);e.observe(sample(-3,2),start+60000);
 assert.equal(e.snapshot(start+60000).COP,null);
 e.observe(sample(6,2),start+120000);assert.equal(e.snapshot(start+120000).Waerme_Heute_kWh,0.05);
 assert.equal(e.snapshot(start+120000).AZ_Heute,0.75);
});
test('archive file roundtrip and atomic replacement, malformed file rejected instead of silently reset',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wolf-energy-')),file=path.join(dir,'energy-accounting.json');
 try{
  assert.equal(E.read(file,tz),null);const e=make();e.observe(sample(6,2),start);e.observe(sample(6,2),start+60000);
  E.persist(file,e.data);assert.deepEqual(E.read(file,tz),e.data);
  e.observe(sample(6,2),start+120000);E.persist(file,e.data);assert.deepEqual(E.read(file,tz),e.data);
  assert.deepEqual(fs.readdirSync(dir),['energy-accounting.json']);assert.throws(()=>E.read(file,'UTC'),/Zeitzone/);
  fs.writeFileSync(file,'{broken');assert.throws(()=>E.read(file,tz));
  assert.equal(fs.readFileSync(file,'utf8'),'{broken');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('archive prunes old daily buckets into life total without annual rollover loss',()=>{
 const old=ts('2025-01-01T10:00:00+01:00'),e=make(old);e.observe(sample(6,3,6,3),old);
 const a=e.snapshot(ts('2026-07-02T10:00:00+02:00'));
 assert.equal(a.Strom_Gesamt_kWh,3);assert.equal(a.JAZ_Gesamt,2);assert.equal(a.JAZ_Heizsaison,null);assert.equal(Object.keys(e.data.days).length,0);
});
test('unit conversion supports explicit W/Wh; wrong mapping unit fails closed',()=>{
 const e=new Energy({timezone:tz,now:start,points:[{id:IDS.wPower,kind:'number',unit:'W'},{id:IDS.sPower,kind:'number',unit:'kW'}]});
 e.observe(sample(6000,2),start);assert.equal(e.snapshot(start).COP,3);
 assert.equal(E.bindings([{id:IDS.wPower,kind:'number',unit:'°C'}])[IDS.wPower],undefined);
});

test('regression: daily HW heat from midnight with zero electric counter never inflates AZ after mid-day installation',()=>{
 const e=make();
 e.observe(sample(6,1.5,120,0),start);
 for(let i=1;i<=95;i++)e.observe(sample(6,1.5,120+i/10,0),start+i*60000);
 const a=e.snapshot(start+95*60000);
 assert.equal(a.Erfasste_Stunden_Heute,1.58);
 assert.equal(a.Waerme_Heute_kWh,9.5);assert.equal(a.Strom_Heute_kWh,2.375);
 for(const key of ['AZ_Heute','AZ_Woche','AZ_Monat','JAZ_Heizsaison','JAZ_Gesamt'])assert.equal(a[key],4);
 assert.equal(a.Quelle_Waerme,'berechnet');assert.equal(a.Quelle_Strom,'berechnet');
 // beta.3 stored the underlying power integrations even when its displayed
 // results used an isolated HW anchor; re-evaluation needs no archive reset.
 const restored=make(start+96*60000,JSON.parse(JSON.stringify(e.data)));
 assert.equal(restored.snapshot(start+96*60000).AZ_Heute,4);
});
test('electric-only hardware also falls back to paired integration, while two valid counters activate hardware',()=>{
 const e=make();e.observe(sample(6,2,0,20),start);e.observe(sample(6,2,0,20),start+120000);
 assert.equal(e.snapshot(start+120000).AZ_Heute,3);
 e.observe(sample(6,2,60,21),start+180000);
 const a=e.snapshot(start+180000);assert.equal(a.Waerme_Heute_kWh,60);assert.equal(a.Strom_Heute_kWh,21);
 assert.equal(a.AZ_Heute,2.86);
});
