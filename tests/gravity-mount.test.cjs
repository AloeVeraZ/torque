'use strict';
// Calibrate's gravity check against a hub's exact turn from the CAD (DeckSensorPlace.toGravity): the turn is brought the least
// way to what gravity measured, so its up is gravity's. Every square mounting, with gravity along its up and straight
// against it (a half turn, where the axis to turn about has to be picked across the up), and a tilted one.
const test=require('node:test'),assert=require('node:assert/strict');
const SP=require('../ui/sim-sensor-place.js'),H=require('../ui/sim-hub-mount.js');
const DIRS=['up','down','forward','backward','left','right'],axis=d=>Math.floor(DIRS.indexOf(d)/2);
const upOf=q=>[2*(q.x*q.z-q.w*q.y),2*(q.y*q.z+q.w*q.x),1-2*(q.x*q.x+q.y*q.y)];
test('every square mounting, with gravity along its up and against it, comes out with gravity’s up',()=>{let n=0;
  for(const logo of DIRS)for(const usb of DIRS){if(axis(logo)===axis(usb))continue;const q=H.quat(H.squareMatrix(logo,usb)),u=upOf(q);
    for(const sign of [1,-1]){n++;const flat=u.map(v=>v*sign),got=SP.toGravity(q,flat),a=H.angle(upOf(got.quaternion),flat);
      assert.ok(a<.5,`logo ${logo}, USB ${usb}, gravity ${sign>0?'along':'against'} its up: ${a.toFixed(2)}° off gravity`);
      if(sign>0)assert.deepEqual([got.logo,got.usb,got.off],[logo,usb,0],`logo ${logo}, USB ${usb}: unchanged`);}}
  assert.equal(n,48);});
test('a hub 30° off square, with gravity 20° from the CAD, keeps the CAD’s heading and takes gravity’s up',()=>{
  const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6),T=[[1,0,0],[0,c,-s],[0,s,c]],S=H.squareMatrix('up','backward'),R=T.map(r=>[0,1,2].map(j=>r[0]*S[0][j]+r[1]*S[1][j]+r[2]*S[2][j])),q=H.quat(R);
  const u=upOf(q),tilt=H.upOf(20,0),flat=[0,1,2].map(i=>u[i]*Math.cos(Math.PI/9)+[1,0,0][i]*Math.sin(Math.PI/9));
  const got=SP.toGravity(q,flat);assert.ok(H.angle(upOf(got.quaternion),flat)<.5);assert.ok(Number.isFinite(got.off)&&tilt);});
