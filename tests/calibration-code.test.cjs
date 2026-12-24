'use strict';
// Calibrate → Chassis tuning → Code: the Java is this robot's own, and the marked lines follow the commands Torque sends.
const test=require('node:test'),assert=require('node:assert/strict'),C=require('../ui/calibration-code.js');
const robotOf=(names,o={})=>({imu:'imu',motors:names.map((name,i)=>({name,port:'Control Hub port '+i})),...o});
const A=robotOf(['lf','rf','lb','rb']),B=robotOf(['m1','m2','m3','m4'],{imu:'odo',pinpoint:true});
const on=(phase,s,r=A)=>C.lines(phase,r,s).filter(l=>l.on).map(l=>l.text.trim()),text=(phase,r,s)=>C.lines(phase,r,s).map(l=>l.text).join('\n');
const run=(...es)=>es.reduce(C.feed,C.fresh());
test('every check has code with the robot’s own names, and Results has none',()=>{
  for(const p of ['checks','wheels','corners','hub','moves','xy','turn','odometry','devices','test:power']){
    assert.notEqual(text(p,A),text(p,B),p);assert.match(text(p,B),/GoBildaPinpointDriver.class, "odo"/);assert.deepEqual(on(p,null),[],p);
    if(!['checks','devices'].includes(p))for(const n of ['m1','m2','m3','m4'])assert.ok(text(p,B).includes(`"${n}"`),p+n);
  }
  assert.deepEqual(C.lines('results',A),[]);assert.deepEqual(C.lines('wheels',robotOf(['lf','','lb','rb'])),[]);
  assert.match(text('wheels',robotOf(['a"b','rf','lb','rb'])),/"a\\"b"/);
});
test('a pulse marks the motors it powers with the powers sent, then the stop, then the readings',()=>{
  let s=run({phase:'wheels'},{send:'A\t1\t150\timu:imu\tlf\t0\trf\t-0.2\tlb\t0\trb\t0'});
  assert.deepEqual(on('wheels',s),['frontRight.setPower(-0.20);','sleep(150);']);
  s=C.feed(s,{done:true});assert.equal(on('wheels',s)[0],'frontLeft.setPower(0);');
  s=C.feed(s,{done:true});assert.match(on('wheels',s)[0],/^int\[\] after/);
  assert.deepEqual(on('moves',s),[],'another check’s code is not marked');
  // The simulated robot is sent each motor by itself, over and over.
  s=run({phase:'moves'},...['lf','rf','lb','rb'].map(n=>({send:`M\t${n}\t0.300`})));assert.equal(on('moves',s).length,5);
  assert.equal(C.feed(s,{send:'M\tlf\t0.300'}),s,'the same power again changes nothing');assert.equal(C.feed(s,{send:'X'}).at,'stop');
});
test('the checks after the tuning are marked too: they send through ui/robot-hardware-tests.js',()=>{
  assert.equal(on('test:imu-still',run({phase:'test:imu-still'})).length,3);
  assert.ok(on('test:power',run({phase:'test:power'},{send:'A\t1\t200\timu:imu\tlf\t0.4\trf\t0.4\tlb\t0.4\trb\t0.4'})).includes('backRight.setPower(0.40);'));
  assert.deepEqual(on('test:relative-turn',run({phase:'test:relative-turn'},{send:'U\tangles-auto\t1\t2\t0.45\t0.2\t60\t0\t0\timu:imu\t-\t1\tlf\t-1\trf\t1\tlb\t-1\trb\t1\t45'})),['turnBy(45);','turnBy(-45);']);
});
test('turn tuning follows what the robot says it is doing, with the power it is at and the way each motor turns',()=>{
  const U='U\ttune-auto\t1\t2\t0.6\t0.2\t60\t0\t0\timu:imu\t-\t1\tlf\t-1\trf\t1:0.1:1\tlb\t-0.9\trb\t1';
  const at=say=>run({phase:'turn'},{send:U},{say});
  assert.deepEqual(on('turn',at('Turn tuning. Checking turn direction at 40%.')),['turn(0.40);','while (Math.abs(heading()) < 10) sleep(10);']);
  assert.ok(on('turn',at('Turn tuning. 85%: how fast it turns.')).includes('double power = 0.85;'));
  for(const say of ['85%: a quick check of 4 turns','85%: round 2 of 3','85%: something bumped the robot, so Torque makes these turns again'])assert.match(on('turn',at(`Turn tuning. ${say}.`))[0],/^for \(double target/);
  assert.deepEqual(on('turn',at('Checking a 45° turn each way. Turning left.')),['turnBy(45);','turnBy(-45);']);
  assert.match(on('turn',at('Turning back by the tuned numbers.'))[0],/^for/);assert.match(on('turn',at('Spinning the robot to the left to see how fast it turns.'))[0],/^double power/);
  // On the robot each motor gets its share of the power and its own bit extra to start.
  assert.match(text('turn',A,at('x')),/frontLeft\.setPower\(-p\);\n    frontRight\.setPower\(p \+ 0\.10 \* Math\.signum\(p\)\);\n    backLeft\.setPower\(-0\.90 \* p\);/);
});
test('a retry shows the power it is at, not the one that missed',()=>{
  const at=say=>on('turn',run({phase:'turn'},{say}));
  assert.ok(at('Turn tuning. 85% missed, so Torque is trying 80%. 80%: how fast it turns.').includes('double power = 0.80;'));
  assert.ok(at('Turn tuning. 80% checked again after 85% missed: how fast it turns.').includes('double power = 0.80;'));
  assert.equal(at('Turn tuning. Carrying on from 80%, the last power that landed before the connection dropped. Checking turn direction at 30%.')[0],'turn(0.30);');
  assert.ok(at('Spinning the robot to the left at 60% to see how fast it turns.').includes('double power = 0.60;'));
  assert.match(text('turn',A,run({phase:'turn'},{say:'Turn tuning. 85% missed, so Torque is trying 80%. Checking turn direction at 30%.'})),/double power = 0\.80;/);
  const s=run({phase:'turn'},{say:'Turn tuning. 80%: how fast it turns.'});assert.equal(C.feed(s,{say:'Turn tuning. 80%: how fast it turns.'}),s,'the same words change nothing');
});
test('motors mounted the other way round get a minus to go forward',()=>{
  const r=robotOf(['lf','rf','lb','rb']);r.motors[0].reversed=r.motors[2].reversed=true;
  assert.match(text('moves',r),/frontLeft\.setPower\(-0\.30\);\nfrontRight\.setPower\(0\.30\);\nbackLeft\.setPower\(-0\.30\);\nbackRight\.setPower\(0\.30\);/);
  assert.match(text('turn',r),/frontLeft\.setPower\(p\);\n    frontRight\.setPower\(p\);\n    backLeft\.setPower\(p\);\n    backRight\.setPower\(p\);/);
  assert.match(text('moves',r),/minus is forward/);
  assert.match(text('moves',r,run({phase:'moves'},{send:'M\tlf\t0.3'})),/frontLeft\.setPower\(0\.30\);/,'a power that was sent shows as sent');
});
