'use strict';
// Saved robots with an intake, a shooter and a turret load, simulate and export exactly as they did before Setup →
// Mechanisms began to work values out from the CAD: what the simulator is given, a few seconds of it intaking and
// shooting, the robot configuration, the hardware lists and the exported Pedro code (fixtures/saved-mechanisms.cjs).
// The Torque physics baseline accounts for automatic turret lead and the path around the new field obstacles.
// And a mechanism added with no question answered has a valid value for everything the simulator and exports read.
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('./fixtures/saved-mechanisms.cjs'),Mech=require('../ui/sim-mechanisms.js');
const before=require(S.file);
for(const name of Object.keys(S.SETUPS))test(`a saved robot (${name}) simulates and exports as before`,async()=>{
  const now=JSON.parse(JSON.stringify(await S.outputs(S.SETUPS[name])));
  for(const k of Object.keys(before[name]))assert.deepEqual(now[k],before[name][k],`${name}: ${k}`);
});
test('an intake, a shooter and a turret added with no question answered have every value the simulator and exports need',async()=>{
  // As + Add mechanism adds them (simulation.js addGame): only the kind.
  for(const raw of [{enabled:true,intakes:[{kind:'ramp',sides:['front']}],shooters:[{type:'turret',pieces:'pollen',mount:'center'}]},{enabled:true,intakes:[{kind:'sweeper',sides:['back']},{kind:'kicker',sides:['front']}],shooters:[{type:'fixed'},{type:'turret',pieces:'nectar',mount:'back'}]}]){
    const m=Mech.sanitize(raw),out=JSON.parse(JSON.stringify(await S.outputs(raw))),text=JSON.stringify(out);
    assert.doesNotMatch(text,/null,"pedro"|NaN|Infinity|undefined/);
    for(const i of m.intakes){for(const k of ['reach','height','power'])assert.ok(Number.isFinite(i[k]),`intake ${k}`);assert.ok(i.sides.length);if(i.kind!=='sweeper'&&i.kind!=='siderollers')assert.ok(Number.isFinite(i.down)&&Number.isFinite(i.up));}
    for(const s of m.shooters){assert.ok(Mech.MOUNTS[s.mount]&&s.facing in Mech.FACING&&Mech.PIECES[s.pieces]);}
    assert.ok(Number.isFinite(m.turret.speed)&&m.turret.max>m.turret.min);assert.equal(typeof out.pedro,'object','the Pedro code exports');
    assert.ok(out.loaded.mechanisms.enabled&&out.loaded.target,'the simulator takes them');}
});
