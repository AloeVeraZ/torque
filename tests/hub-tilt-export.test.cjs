'use strict';
// A Control Hub found tilted in a team's CAD (Setup → Mechanisms, DeckCadLocate.board) keeps its exact turn, and the robot's
// code takes that turn: the autonomous export's IMU line is RevHubOrientationOnRobot(<Quaternion>), not the square facing.
// The real hub's shape is the Starter Mecanum kit's (tests/fixtures/cad-boards.json), mounted on a 30° bracket.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
globalThis.DeckSimConfig=require('../ui/sim-config.js');globalThis.DeckSensorPlace=require('../ui/sim-sensor-place.js');globalThis.DeckHubMount=require('../ui/sim-hub-mount.js');
const L=require('../ui/sim-cad-locate.js'),M=globalThis.DeckHubMount,SP=globalThis.DeckSensorPlace,C=globalThis.DeckSimConfig,P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),F=require('../ui/sim-ftc.js'),T=require('../ui/sim-chassis-teleop.js'),Pedro=require('../ui/sim-pedro.js');
const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/cad-boards.json'),'utf8')),hubPts=fixture.hub.map(v=>v/254);
const rad=d=>d*Math.PI/180,mm=(a,b)=>a.map(r=>[0,1,2].map(j=>r[0]*b[0][j]+r[1]*b[1][j]+r[2]*b[2][j])),mul=(m,v)=>m.map(r=>r[0]*v[0]+r[1]*v[1]+r[2]*v[2]);
const tiltX=d=>{const c=Math.cos(rad(d)),s=Math.sin(rad(d));return [[1,0,0],[0,c,-s],[0,s,c]];};
function mounted(pts,m,at){const out=new Float32Array(pts.length);for(let i=0;i<pts.length;i+=3){const v=L.fromSdk(mul(m,[pts[i],pts[i+1],pts[i+2]]));out[i]=v[0]+at[0];out[i+1]=v[1]+at[1];out[i+2]=v[2]+at[2];}return out;}
// What Setup → Mechanisms keeps for a hub Find or a click read (ui/simulation.js boardPatch).
function found(m){const got=L.board(mounted(hubPts,m,[1,2,4]),{kind:'controlHub'});assert.ok(got.sure,got.why);
  const f=SP.faces('controlHub',got.logo,got.usb),chip=SP.chipOffset({kind:'controlHub',a:f.a,b:f.b});
  return C.robot(SP.place(C.robot({},'ftc'),'imu',{x:got.x+chip[0],y:got.y+chip[1],z:got.z+chip[2],from:'cad',part:'Control Hub',a:f.a,b:f.b,q:got.quaternion,off:got.off},C),'ftc');}
const start={x:20,y:20,heading:0},layout={name:'Tilt',field:'empty',width:144,height:144,start,zones:[]};
const route=P.plan({start,zones:[],pins:[{x:50,y:50}],style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
const imuLine=robot=>{const out=F.files({route,layout,tuning:{},robot:{...robot,length:16,width:16},localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon})});
  return Object.values(out.files).join('\n');};
const lineOf=all=>all.split('\n').find(l=>/imu\.initialize\(/.test(l));

test('a hub on a 30° bracket found in the CAD is exported with its exact turn, not the square facing',()=>{
  const robot=found(mm(tiltX(30),M.squareMatrix('up','backward'))),exact=SP.exactMount(robot,C);
  assert.ok(exact&&Math.abs(exact.off-30)<1.5,`kept 30° off square: ${JSON.stringify(exact)}`);
  const all=imuLine(robot),line=lineOf(all);assert.match(all,/import org\.firstinspires\.ftc\.robotcore\.external\.navigation\.Quaternion;/,'and imports Quaternion');assert.match(line,/new RevHubOrientationOnRobot\(new Quaternion\(/,line);assert.doesNotMatch(line,/LogoFacingDirection/);
  const q=exact.quaternion;assert.ok(line.includes(`${+q.w.toFixed(6)}f`),line);
  assert.match(SP.tiltSaid(SP.of(robot,C).imu),/^Torque found the Control Hub tilted 30° from square in the CAD, and the robot’s code uses that exact angle\./);
  // Torque Debug's turn line takes the same turn.
  const t=T.turnLineOf({job:'tune',id:1,heading:{kind:'hub',name:'imu'},mount:{quaternion:exact.quaternion},motors:[{name:'fl',power:1}]});assert.match(t.line,/\tQ:/);
});

test('a facing picked by hand keeps the CAD’s tilt, its sides named the new way; a square hub stays square',()=>{
  const square=found(M.squareMatrix('up','backward'));assert.equal(SP.exactMount(square,C),null);assert.match(lineOf(imuLine(square)),/LogoFacingDirection\.UP,\s*RevHubOrientationOnRobot\.UsbFacingDirection\.BACKWARD/);
  const turned=C.robot(SP.place(found(mm(tiltX(30),M.squareMatrix('up','backward'))),'imu',{a:'left'},C),'ftc'),e=SP.exactMount(turned,C);
  assert.ok(e&&e.logo==='left'&&Math.abs(e.off-30)<1.5,`still 30° off square, now from logo left: ${JSON.stringify(e)}`);
  // The new nearest square facing is the one picked: the turn is 30° from logo left, USB backward.
  const sq=M.quat(M.squareMatrix('left','backward')),q=e.quaternion,between=2*Math.acos(Math.min(1,Math.abs(q.w*sq.w+q.x*sq.x+q.y*sq.y+q.z*sq.z)))*180/Math.PI;assert.ok(Math.abs(between-30)<1.5,`${between}`);
  assert.match(lineOf(imuLine(turned)),/new Quaternion\(/);
});

test('every export that sets the IMU up takes the exact turn: the check op mode, Pedro’s constants and Road Runner’s',()=>{
  const robot=found(mm(tiltX(30),M.squareMatrix('up','backward'))),exact=SP.exactMount(robot,C),w=`${+exact.quaternion.w.toFixed(6)}f`;
  const files=F.files({route,layout,tuning:{},robot:{...robot,length:16,width:16},localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon})}).files,name=k=>Object.keys(files).find(f=>f.endsWith(k));
  // The hardware check op mode.
  {const src=files[name('Check.java')];assert.ok(src,'a check op mode');const line=src.split('\n').find(l=>/imu\.initialize\(/.test(l));assert.match(line,/new RevHubOrientationOnRobot\(new Quaternion\(/,line);assert.ok(line.includes(w));assert.match(src,/import org\.firstinspires\.ftc\.robotcore\.external\.navigation\.Quaternion;/);}
  // Road Runner's MecanumDrive takes only square facings: the exact turn is IMU_ORIENTATION, with what to change, and the facings are said to be the nearest square ones.
  {const rr=files[name('RoadRunnerParams.java')];assert.match(rr,/public static final RevHubOrientationOnRobot IMU_ORIENTATION = new RevHubOrientationOnRobot\(new Quaternion\(/);assert.ok(rr.includes(w));
    assert.match(rr,/only the nearest square facing: use IMU_ORIENTATION below/);assert.match(rr,/import org\.firstinspires\.ftc\.robotcore\.external\.navigation\.Quaternion;/);assert.match(rr,/import com\.qualcomm\.hardware\.rev\.RevHubOrientationOnRobot;/);}
  {const rr=SP.roadRunner(F.hardware({...found(M.squareMatrix('up','backward')),length:16,width:16},'encoders'));assert.doesNotMatch(rr,/IMU_ORIENTATION|Quaternion/,'a square hub has no exact turn to give');}
  // Pedro's constants: RevHubIMU takes any orientation.
  {const tuning={maxForward:86.6,maxStrafe:69.3,forwardDeceleration:83.8,strafeDeceleration:68.9,linearBrakeForward:.0941,linearBrakeStrafe:.0403,quadraticBrakeForward:.00176,quadraticBrakeStrafe:.00237,headingBrakeLinear:.0601,headingBrakeQuadratic:.00486,headingP:3.95,translationalP:.304,translationalSmall:.101};
    const src=Pedro.starterConstants({hardware:F.hardware({...robot,length:16,width:16},'odometry'),tuning}),line=src.split('\n').find(l=>/new RevHubIMU\(/.test(l));
    assert.match(line,/new RevHubIMU\(new RevHubOrientationOnRobot\(new Quaternion\(/,line);assert.ok(line.includes(w));assert.match(src,/import org\.firstinspires\.ftc\.robotcore\.external\.navigation\.Quaternion;/);}
});
