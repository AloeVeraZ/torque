'use strict';
// The point the robot turns about (DeckSimConfig.turnCentre), which every odometry and IMU offset is measured from.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../ui/sim-config.js'),F=require('../ui/sim-ftc.js'),SP=require('../ui/sim-sensor-place.js'),MECH=require('../ui/sim-mechanisms.js');
const near=(a,b,msg)=>assert.ok(Math.abs(a-b)<1e-6,`${msg||''} ${a} ≠ ${b}`);
const robot=(drivetrain,wheelPos,more={})=>C.robot({drivetrain,wheelPos,...more});

test('each drivetrain turns about the centre of its wheels or modules',()=>{
  // Mecanum and X-drive: where the wheel rectangle's diagonals cross, wherever the CAD put the chassis.
  const four={frontLeft:{x:8,y:7},frontRight:{x:8,y:-5},backLeft:{x:-4,y:7},backRight:{x:-4,y:-5}};
  for(const d of ['mecanum','xdrive','swerve','coaxSwerve','diffSwerve','tank']){const c=C.turnCentre(robot(d,four));near(c.x,2,d);near(c.y,1,d);assert.equal(c.wheels,true);}
  assert.equal(C.turnCentre(robot('mecanum',four)).words,'the centre of the wheels');
  assert.equal(C.turnCentre(robot('swerve',four)).words,'the centre of the modules');
  assert.match(C.turnCentre(robot('tank',four)).words,/middle of the robot/);
  // A kiwi swerve: its three modules' centroid. An even triangle's centroid is its circumcentre, where every module is as far.
  const r=6,tri={front:{x:r+1.5,y:.5},backLeft:{x:-r/2+1.5,y:r*Math.sqrt(3)/2+.5},backRight:{x:-r/2+1.5,y:-r*Math.sqrt(3)/2+.5}};
  for(const d of ['kiwi','kiwiSwerve']){const c=C.turnCentre(robot(d,tri));near(c.x,1.5,d);near(c.y,.5,d);
    for(const p of Object.values(tri))near(Math.hypot(p.x-c.x,p.y-c.y),r,'circumcentre');}
  assert.equal(C.turnCentre(robot('kiwiSwerve',tri)).words,'the centre of the three modules');
  // Two wheels, or two differential modules: the middle between them.
  const two={left:{x:-3,y:7},right:{x:-3,y:-7}};
  for(const d of ['tank2','diffSwerve2']){const c=C.turnCentre(robot(d,two));near(c.x,-3,d);near(c.y,0,d);}
});

test('until every wheel is placed, offsets are measured from the chassis centre',()=>{
  const c=C.turnCentre(robot('mecanum',{frontLeft:{x:8,y:7},frontRight:{x:8,y:-5}}));
  assert.deepEqual({x:c.x,y:c.y,wheels:c.wheels},{x:0,y:0,wheels:false});assert.equal(c.words,'the chassis centre');
  assert.deepEqual(C.turnCentre(C.robot({})),{x:0,y:0,wheels:false,words:'the chassis centre'});
  // A kiwi's wheels are front, back left and back right: four placed corner wheels are not its wheels.
  assert.equal(C.turnCentre(robot('kiwi',{frontLeft:{x:1,y:1},frontRight:{x:1,y:-1},backLeft:{x:-1,y:1},backRight:{x:-1,y:-1}})).wheels,false);
});

test('the exports measure every pod and sensor from the turning point; what is kept does not move',()=>{
  const wheels={frontLeft:{x:9,y:8},frontRight:{x:9,y:-8},backLeft:{x:-5,y:8},backRight:{x:-5,y:-8}};// turns about (2, 0)
  const odometry={pinpoint:{xOffset:-3,yOffset:4,xForward:1},pods:{par:{x:0,y:4},perp:{x:-3,y:1}},otos:{x:5,y:-1}},r=robot('mecanum',wheels,{odometry,sensorPlace:{imu:{x:2,y:0,z:3}}});
  const kept=JSON.stringify(r);const o=C.centredOdometry(r);
  near(o.pinpoint.xOffset,-3,'the X pod is as far left of it');near(o.pinpoint.yOffset,2,'the Y pod is 2 in less forward of it');near(o.pinpoint.xForward,-1);
  near(o.pods.perp.x,-5);near(o.pods.par.y,4);near(o.otos.x,3);near(o.otos.y,-1);
  assert.equal(JSON.stringify(r),kept,'the robot frame is untouched');
  const back=C.centredOdometry(r,{back:true,odo:o});near(back.pinpoint.yOffset,4);near(back.pods.perp.x,-3);near(back.otos.x,5);
  const h=F.hardware(r,'fused');near(h.pinpointMount.yOffset,2,'setOffsets');near(h.pinpointMount.xOffset,-3);assert.equal(h.centre.words,'the centre of the wheels');
  assert.match(h.imuPlace.said,/0\.00 in forward, 0\.00 in left, 3\.00 in up of the centre of the wheels/);
  const rr=SP.roadRunner(F.hardware(r,'odometry'));assert.match(rr,/perpXTicks: "perp" sits -5\.0 in forward/);
  // The guided check measures from the turning point too: what it reads goes back into the robot frame.
  const done=F.applyCheck({'pinpoint.yOffset':'2.5'},{robot:r,mechanisms:{},localization:'fused'});
  near(C.odometryOf(C.robot(done.robot)).pinpoint.yOffset,4.5,'kept: 2.5 in forward of the centre is 4.5 in forward of the chassis centre');
  assert.match(done.changes.join(' '),/2 in → 2\.5 in forward of centre/);
  // A wheel moved moves the turning point, never a part.
  const moved=robot('mecanum',{...wheels,frontLeft:{x:13,y:8},frontRight:{x:13,y:-8}},{odometry});
  near(C.odometryOf(moved).pinpoint.yOffset,4);near(C.centredOdometry(moved).pinpoint.yOffset,0);
});

test('the Starter Mecanum turns about its chassis centre: its hub 4.25 in forward and 4.75 in left of the wheels, the rest where its CAD, turned round, has them',()=>{
  const kit=MECH.PRESETS.startermecanum.robot,r=C.robot(kit),c=C.turnCentre(r);
  assert.deepEqual({x:c.x,y:c.y,wheels:c.wheels},{x:0,y:0,wheels:true});
  const p=SP.of(r),hub=SP.middle(p.imu);near(hub.x,4.25);near(hub.y,4.75);assert.deepEqual([p.imu.a,p.imu.b],['up','backward']);near(p.pinpoint.x,-6.614);near(p.pinpoint.y,.157);
  const h=F.hardware(r,'fused');near(h.pinpointMount.xOffset,3.622,'the X pod');near(h.pinpointMount.yOffset,-1.791,'the Y pod');
  const o=C.centredOdometry(r);near(o.pods.par.x,-1.949);near(o.pods.par.y,3.622);near(o.pods.perp.x,-1.791);near(o.pods.perp.y,-3.465);
});

test('saved robots load unchanged: nothing is moved to measure from the turning point',()=>{
  // A setup saved before: its numbers are kept as they were (the robot frame), and its parts are drawn where they were.
  const saved={drivetrain:'kiwiSwerve',wheelPos:{front:{x:9,y:0},backLeft:{x:-3,y:7},backRight:{x:-3,y:-7}},odometry:{pinpoint:{xOffset:2,yOffset:-1}},sensorPlace:{pinpoint:{x:1,y:2,z:3}}};
  const r=C.robot(saved);assert.deepEqual(r.odometry.pinpoint,{xOffset:2,yOffset:-1});assert.deepEqual({x:r.sensorPlace.pinpoint.x,y:r.sensorPlace.pinpoint.y},{x:1,y:2});
  assert.deepEqual(C.robot(r),r,'loading it again changes nothing');
  // Shown and exported from the three modules' centre, (1, 0).
  const c=C.turnCentre(r);near(c.x,1);near(c.y,0);near(C.centredOdometry(r).pinpoint.yOffset,-2);assert.equal(SP.where(SP.of(r).pinpoint,c),'0.00 in forward, 2.00 in left, 3.00 in up');
});

test('every odometry setting says which way it runs',()=>{
  for(const [k,a] of [['pinpoint.xOffset','y'],['pinpoint.yOffset','x'],['pinpoint.xForward','x'],['pinpoint.yLeft','y'],['otos.x','x'],['otos.y','y'],['pods.par.y','y'],['pods.perp.x','x'],['-pods.par_right.y','y'],['otos.heading',null],['pinpoint.xReversed',null]])assert.equal(C.odometryAxis(k),a,k);
});
