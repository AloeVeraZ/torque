'use strict';
// Two chassis items on one part (DeckWiring.clashes): each wheel or module, pod and board is a part of its own, so two items
// placed on the same spot are a clash, however it happened: a wheel clicked for another wheel's item, typed numbers, an old
// setup. A clash is red, so Calibrate's Mechanisms card and what waits on Setup's red values see it.
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.DeckSimConfig=require('../ui/sim-config.js');globalThis.DeckSensorPlace=require('../ui/sim-sensor-place.js');
const C=globalThis.DeckSimConfig,SP=globalThis.DeckSensorPlace,W=require('../ui/sim-wiring.js');
const wheels={frontLeft:{x:6.6,y:8.15},frontRight:{x:6.6,y:-8.15},backLeft:{x:-6.6,y:8.15},backRight:{x:-6.6,y:-8.15}};
const project=(robot,localization='encoders')=>({controller:'ftc',sensors:{localization},mechanisms:{},robot:C.robot({length:17,width:17,...robot},'ftc')});

test('four wheels in four places are no clash; two on one wheel are, and say so plainly',()=>{
  assert.deepEqual(W.clashes(project({wheelPos:wheels})),[]);
  const p=project({wheelPos:{...wheels,frontLeft:{x:6.6,y:-8.15}}}),c=W.clashes(p);
  assert.equal(c.length,1);assert.deepEqual([c[0].kind,c[0].a.item,c[0].b.item],['wheel','frontLeft','frontRight']);
  assert.equal(W.clashSaid(c[0]),'Front left wheel and Front right wheel are both on the same wheel. Each needs its own, so click this wheel on the model, or type where it is.');
  // Within half an inch is the same wheel; an inch apart is not.
  assert.equal(W.clashes(project({wheelPos:{...wheels,frontLeft:{x:6.6,y:-7.8}}})).length,1);assert.equal(W.clashes(project({wheelPos:{...wheels,frontLeft:{x:6.6,y:-7.1}}})).length,0);
});

test('a clash is one of the robot’s red problems, on both items',()=>{
  const st=W.state(project({wheelPos:{...wheels,frontLeft:{x:6.6,y:-8.15}}})),red=st.problems.filter(x=>x.clash);
  assert.equal(red.length,1);assert.equal(red[0].level,'red');assert.deepEqual(red[0].keys,['chassis:frontLeft','chassis:frontRight']);assert.ok(!red[0].port,'a Mechanisms problem, not a port’s');
});

test('two pods on one place clash, the Pinpoint’s and motor ports’ alike; boards on one place clash',()=>{
  // The Pinpoint's X pod (forward 0, left 4) and Y pod typed onto the same spot.
  assert.deepEqual(W.clashes(project({odometry:{pinpoint:{xForward:0,xOffset:4,yOffset:0,yLeft:4}}},'fused')).map(c=>[c.kind,c.a.title,c.b.title]),[['pod','Parallel wheel','Perpendicular wheel']]);
  assert.deepEqual(W.clashes(project({odometry:{pinpoint:{xForward:0,xOffset:4,yOffset:-3,yLeft:0}}},'fused')),[]);
  assert.equal(W.clashes(project({odometry:{pods:{par_left:{x:0,y:6},par_right:{x:0,y:6.1}}}},'odometry3')).length,1,'two parallel wheels on one pod');
  // The Pinpoint placed where the Control Hub is.
  let r=C.robot({length:17,width:17},'ftc');r=SP.place(r,'imu',{x:2,y:2,z:3,from:'typed'},C);const hub=SP.middle(SP.of(r,C).imu);r=SP.place(r,'pinpoint',{x:hub.x,y:hub.y,z:3,from:'typed'},C);
  const c=W.clashes({controller:'ftc',sensors:{localization:'fused'},mechanisms:{},robot:C.robot(r,'ftc')}).filter(x=>x.kind==='board');
  assert.deepEqual(c.map(x=>[x.a.item,x.b.item]),[['controller','pinpoint']]);assert.match(W.clashSaid(c[0]),/^Control Hub and goBILDA Pinpoint are both in the same place\./);
});

test('the part a click would take, when it is already another item’s',()=>{
  const p=project({wheelPos:wheels});
  assert.equal(W.placedAt(p,'wheel',6.6,-8.0,'frontLeft')?.item,'frontRight','the front right wheel, clicked for the front left one');
  assert.equal(W.placedAt(p,'wheel',6.6,8.0,'frontLeft'),null,'its own wheel is free');assert.equal(W.placedAt(p,'wheel',0,0,'frontLeft'),null);
});
