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

test('a standalone verified finish uses the measured approach even without a standard turn entry',()=>{
  const C=require('../ui/sim-config.js'),A=require('../ui/auto-calibration.js'),F=require('../ui/sim-ftc.js'),K=require('../ui/sim-chassis-cal.js');
  const p={controller:'ftc',setupId:'own',robot:C.robot({drivetrain:'mecanum'},'ftc'),sensors:{localization:'encoders'}};
  const base=K.turnOf({});
  p.calibration={chassis:{headingFinish:{hardware:A.dependency(p,'drive'),settings:{...base,top:.95,slowFrom:76},base:76,slowFrom:57}}};
  const result=F.nativeTurn(p,base);
  assert.equal(result.slowFrom,57);assert.equal(result.top,.45);
  Object.assign(p.calibration.chassis.headingFinish,{slowFrom:20,top:1,approach:.6});
  const ramp=F.nativeTurn(p,base);
  assert.equal(ramp.top,1);assert.equal(ramp.approach,.6);assert.equal(ramp.slowFrom,20);
  p.robot.driveRpm+=10;assert.deepEqual(F.nativeTurn(p,base),base);
});

test('IMU brake settings travel together and inconsistent offsets fail import',()=>{
  const p=robot(),rate={...turn,approach:.25,slowFrom:20,minRolling:.18,leftLead:.35,rightLead:-.25,
    leftLong:.75,rightLong:1.25,decel:760,coastTime:.068,shortTop:.38,rampTime:.205};
  const file={...F.create(p),settings:{turn:rate}};
  F.apply(p,JSON.stringify(file));
  assert.deepEqual(F.active(p).turn,rate);
  for(const bad of [{leftLead:4},{leftLong:3},{coastTime:0},{decel:3000},{rampTime:.5},{shortTop:1},{minRolling:.32}]){
    assert.throws(()=>F.apply(p,JSON.stringify({...file,settings:{turn:{...rate,...bad}}})));
    assert.deepEqual(F.active(p).turn,rate);
  }
});
