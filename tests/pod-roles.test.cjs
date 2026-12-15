'use strict';
// Odometry pods have fixed roles: the Pinpoint's parallel wheel is its X pod and its perpendicular wheel its Y pod, always.
// A setup saved while Mechanisms still let pod 1 be the Y pod (sensorPlace.pinpoint.pod1 'y') opens with every pod where it
// was: the X and Y pods' places were kept by their roles all along, so only that choice goes, and nothing the exports or
// Calibrate read changes.
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.DeckSimConfig=require('../ui/sim-config.js');globalThis.DeckSensorPlace=require('../ui/sim-sensor-place.js');globalThis.DeckHubMount=require('../ui/sim-hub-mount.js');
const C=globalThis.DeckSimConfig,SP=globalThis.DeckSensorPlace,F=require('../ui/sim-ftc.js'),W=require('../ui/sim-wiring.js');
test('a setup saved with pod 1 as the Y pod loads with each pod in the same place, as the parallel and perpendicular wheel',()=>{
  const saved={length:16,width:16,odometry:{pinpoint:{xOffset:-6,xForward:7,yOffset:-7,yLeft:0,xReversed:true}},sensorPlace:{pinpoint:{x:1,y:2,z:3,from:'typed',pod1:'y'},pods:{x:{z:1.5,rolls:'forward'},y:{z:1.25,rolls:'sideways'}}}};
  const r=C.robot(JSON.parse(JSON.stringify(saved)),'ftc');
  assert.equal(r.sensorPlace.pinpoint.pod1,undefined,'the old choice is gone');
  assert.deepEqual(r.odometry.pinpoint,saved.odometry.pinpoint,'every odometry number is as it was saved');
  assert.deepEqual(SP.podZ(r),{x:1.5,y:1.25},'and each pod’s height stays with it');
  assert.deepEqual(SP.podRolls(r),{x:'forward',y:'sideways'});
  // The exports read the same Pinpoint offsets as before the change.
  const was=F.hardware({...C.robot({},'ftc'),length:16,width:16,odometry:saved.odometry},'fused').pinpointMount,now=F.hardware(r,'fused').pinpointMount;
  for(const k of ['xOffset','yOffset','xReversed','yReversed'])assert.equal(now[k],was[k],k);
  // Mechanisms draws the parallel wheel at the X pod's place and the perpendicular wheel at the Y pod's.
  const pods=W.podsOf({project:{robot:r,sensors:{localization:'fused'}}});
  assert.deepEqual(pods.map(p=>[p.title,p.x,p.y]),[['Parallel wheel',7,-6],['Perpendicular wheel',-7,0]]);
});
test('three pods on motor ports are a left and a right parallel wheel and a perpendicular wheel',()=>{
  const pods=W.podsOf({project:{robot:C.robot({},'ftc'),sensors:{localization:'odometry3'}}});assert.deepEqual(pods.map(p=>[p.key,p.role,p.title]),[['pod:par_left','x','Left parallel wheel'],['pod:par_right','x','Right parallel wheel'],['pod:perp','y','Perpendicular wheel']]);
  assert.deepEqual(W.podsOf({project:{robot:C.robot({},'ftc'),sensors:{localization:'odometry'}}}).map(p=>p.title),['Parallel wheel','Perpendicular wheel']);});
// Which pod is which comes from its wheel's axle, read in the robot's frame (DeckCadLocate.pod on the points the preview gives,
// which Setup → Robot has turned: its front, its top). So the same CAD with its front set another way gives the other roles.
test('a pod wheel’s role follows the front set in Setup → Robot, and its place is the wheel’s centre',()=>{
  const L=require('../ui/sim-cad-locate.js');
  // A 35 mm pod wheel, 13 mm wide, its axle along the CAD's y, standing on the floor at CAD (2, 3).
  const r=35/25.4/2,w=13/25.4,cad=[];for(let a=0;a<64;a++)for(const s of [-w/2,-w/4,0,w/4,w/2]){const t=a/64*2*Math.PI;cad.push([2+r*Math.cos(t),3+s,r+r*Math.sin(t)]);}
  for(let a=0;a<16;a++)for(let q=0;q<4;q++){const t=a/16*2*Math.PI,rr=r*q/4;cad.push([2+rr*Math.cos(t),3-w/2,r+rr*Math.sin(t)],[2+rr*Math.cos(t),3+w/2,r+rr*Math.sin(t)]);}
  const flat=f=>Float32Array.from(cad.flatMap(f));
  // Front along the CAD's x: the robot frame is the CAD's. Front along the CAD's y: robot x is CAD y, robot y is −CAD x.
  const asX=L.pod(flat(p=>p)),asY=L.pod(flat(p=>[p[1],-p[0],p[2]]));
  assert.equal(asX.measures,'forward','axle across the robot: the parallel wheel');assert.equal(asY.measures,'sideways','the same pod with the front turned: the perpendicular wheel');
  assert.ok(Math.hypot(asX.x-2,asX.y-3)<.05,`its place is the wheel’s centre: ${asX.x}, ${asX.y}`);assert.ok(Math.hypot(asY.x-3,asY.y+2)<.05,`and turned with the front: ${asY.x}, ${asY.y}`);
});
test('the Starter Mecanum’s pod places are its pod wheels’ centres',()=>{const K=require('../ui/sim-mechanisms.js').KIT;
  assert.ok(Math.hypot(K.podX.x+1.949,K.podX.y-3.622)<.01&&Math.hypot(K.podY.x+1.791,K.podY.y+3.464)<.01,JSON.stringify([K.podX,K.podY]));});
