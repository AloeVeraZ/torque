const test=require('node:test'),assert=require('node:assert/strict');
const F=require('../ui/calibration-file.js');
const robot=()=>({controller:'ftc',robot:{drivetrain:'mecanum'},layouts:[{name:'keep this'}]});
const turn={top:.8,least:.1,slowFrom:65,brake:.002,done:2};
test('a shared calibration transfers numeric settings without transferring hardware, passes or code',()=>{
  const p=robot(),src=robot();
  src.calibration={chassis:{byGeneral:{source:'control-hub',turnProfile:{...turn,at:'2026-12-31'}}},
    tuningProgress:{'control-hub':{rows:{checks:{run:{still:{rate:.1},state:'done'}}}}}};
  const report=F.create(src);
  assert.equal(report.tests.checks.still.rate,.1);
  report.settings.turn.java='ignored';report.settings.forward=50;
  F.apply(p,JSON.stringify(report));
  assert.deepEqual(F.active(p),{turn,forward:50});
  assert.deepEqual(p.layouts,robot().layouts);assert.deepEqual(p.robot,robot().robot);
  assert.equal(p.calibration.tuningProgress,undefined);
  p.calibration.chassis.turnTune={standard:{at:'later',top:.4}};
  assert.equal(F.active(p),null);
});
test('incompatible, empty, malformed and unsafe files cannot replace settings',()=>{
  const p=robot(),file={...F.create(p),settings:{turn}};
  F.apply(p,JSON.stringify(file));
  for(const bad of [{drivetrain:'tank'},{version:2},{settings:{}},{settings:{turn:{...turn,top:2}}},{settings:{wheels:{}}},{settings:{forward:'1'}}])
    assert.throws(()=>F.apply(p,JSON.stringify({...file,...bad})));
  assert.throws(()=>F.apply(p,'{'));
  assert.deepEqual(F.active(p),{turn});
});
