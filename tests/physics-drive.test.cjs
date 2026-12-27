'use strict';
// How the simulator's own physics drives a robot (tools/simulation/physics/drive.js), against what was measured on a real
// mecanum robot: braking from speed v takes l*v + q*v*v, and floating motors slow it by a steady amount.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const bundle=path.join(__dirname,'../sim-runtime/torque-physics.cjs'),options={skip:fs.existsSync(bundle)?false:'run node tools/simulation/physics.cjs first'};
const D=options.skip?null:require(bundle),{SimEngine}=require('../src/sim-engine.cjs');
const REAL={forward:{l:.1323,q:.0015},left:{l:.0502,q:.0023},turn:{l:.0855,q:.0038}},COAST={forward:83.6,left:68.8};
const SPEC={length:17,width:17,heightIn:12,massLb:23.5,driveRpm:312,deckWheelMm:104,deckDriveMotors:4,drivetrain:'mecanum'};
const near=(value,wanted,by,what)=>assert.ok(Math.abs(value-wanted)<=by,`${what}: ${value}, wanted ${wanted} within ${by}`);
const open=(spec={})=>D.createWorld({game:'open',spec:{...SPEC,...spec}});
const drive=(w,input,seconds)=>{for(let i=0;i<Math.round(seconds*60);i++)D.step(w,input);return w.robots[0];};
const along=(r,axis)=>axis==='turn'?r.angVel:axis==='left'?r.vel.y:r.vel.x,place=(r,axis)=>axis==='turn'?r.heading:axis==='left'?r.pos.y:r.pos.x;

test('braking takes the distance measured on the real robot, from any speed',options,()=>{
  for(const [axis,{l,q}] of Object.entries(REAL))for(const power of [1,.5,.2]){
    const w=open(),r=drive(w,{[axis]:power},3),v=along(r,axis),from=place(r,axis);drive(w,{},3);let d=place(r,axis)-from;if(axis==='turn')d=(d+2*Math.PI)%(2*Math.PI);
    near(d,l*v+q*v*v,.01+.005*d,`${axis} at ${power}`);assert.equal(along(r,axis),0);}
});
test('coasting slows the robot steadily, as measured on the real robot',options,()=>{
  for(const [axis,a] of Object.entries(COAST)){const w=open(),r=drive(w,{[axis]:1},3),v=along(r,axis),from=place(r,axis);drive(w,{float:true},.25);
    near((v-along(r,axis))/.25,a,.1,axis);drive(w,{float:true},3);near(v*v/2/(place(r,axis)-from),a,.2,axis+' by distance');assert.equal(along(r,axis),0);}
});
test('the simulator hands the real robot\'s braking to the exported code',options,async()=>{
  const e=new SimEngine({now:()=>0});try{const {tuning:t}=await e.load({field:'empty',robot:{length:17,width:17,massLb:23.5}});
    near(t.linearBrakeForward,.1323,.001,'forward l');near(t.quadraticBrakeForward,.0015,.0001,'forward q');near(t.linearBrakeStrafe,.0502,.001,'sideways l');near(t.quadraticBrakeStrafe,.0023,.0001,'sideways q');
    near(t.headingBrakeLinear,.0855,.001,'turning l');near(t.headingBrakeQuadratic,.0038,.0002,'turning q');near(t.forwardDeceleration,83.6,.1,'coast');near(t.strafeDeceleration,68.8,.1,'coast sideways');}finally{e.dispose();}
});
test('a standing robot does not move below 4% power and does at 5%',options,()=>{
  for(const axis of ['forward','left','turn']){assert.equal(place(drive(open(),{[axis]:.039},1),axis),0);assert.ok(place(drive(open(),{[axis]:.05},1),axis)>.05,axis);}
  // The motors' own power counts, not what a measured response leaves of the speed.
  const slow=open({driveScale:{forward:.5,left:.5}});assert.ok(drive(slow,{forward:.05},1).pos.x>.5);
});
test('little power still slows a moving robot gently, where none stops it',options,()=>{
  const go=power=>{const w=open(),r=drive(w,{forward:1},2),from=r.pos.x;drive(w,{forward:power},.2);return r.vel.x;};assert.ok(go(.03)>go(0)+.5,`${go(.03)} after 3%, ${go(0)} after none`);
});
test('floating a slow turn carries the robot farther than braking in either direction',options,()=>{
  for(const drivetrain of ['mecanum','xdrive','swerve'])for(const degrees of [-200,-90,30,180]){
    const stop=float=>{
      const w=open({drivetrain});w.robots[0].angVel=degrees*Math.PI/180;
      const r=drive(w,{float},3);assert.equal(r.angVel,0);return Math.sign(degrees)*r.heading;
    };
    const coast=stop(true),brake=stop(false);
    assert.ok(coast>brake&&brake>0,`${drivetrain} at ${degrees} degrees/s: float ${coast}, brake ${brake}`);
  }
});
test('a tank stops turning sooner than a mecanum robot, because its wheels scrub',options,()=>{
  const turned=drivetrain=>{const w=open({drivetrain}),r=drive(w,{turn:.5},2),v=r.angVel,from=r.heading;drive(w,{},2);const d=(r.heading-from+4*Math.PI)%(2*Math.PI);return d/(v*v);};assert.ok(turned('tank')<turned('mecanum')*.9,`${turned('tank')} and ${turned('mecanum')}`);
});
test('top speeds follow the wheels, and driveParams says what the robot then does',options,()=>{
  for(const drivetrain of ['mecanum','xdrive','swerve','tank']){const p=D.driveParams({...SPEC,drivetrain});
    near(drive(open({drivetrain}),{forward:1},4).vel.x,p.maxSpeed,.05,drivetrain+' forward');near(drive(open({drivetrain}),{left:1},4).vel.y,p.maxSpeed*p.strafeMult,.05,drivetrain+' sideways');near(drive(open({drivetrain}),{turn:1},4).angVel,p.maxTurn,.01,drivetrain+' turning');}
  near(D.driveParams({...SPEC,driveRpm:500}).maxSpeed,91.84,.5,'the saved setups\' 500 rpm robot');
  near(D.driveParams({...SPEC,drivetrain:'xdrive'}).maxSpeed/D.driveParams(SPEC).maxSpeed,Math.SQRT2,1e-9,'an X-drive goes √2 faster than its wheels');
  // Three wheels at 120 degrees: straight ahead two of them drive, 30 degrees off their way; sideways the back one does.
  const kiwi=D.driveParams({...SPEC,drivetrain:'xdrive',deckDriveMotors:3});near(kiwi.maxSpeed/D.driveParams(SPEC).maxSpeed,2/Math.sqrt(3),1e-9,'a kiwi');near(kiwi.strafeMult,Math.sqrt(3)/2,1e-9,'a kiwi sideways');
  near(drive(open({drivetrain:'xdrive',deckDriveMotors:3}),{forward:1},4).vel.x,kiwi.maxSpeed,.05,'a kiwi drives it');
});
test('speeding up is limited by grip, then by the motors',options,()=>{
  const v=drive(open(),{forward:1},1/60).vel.x;near(v*60,D.driveParams(SPEC).accel,.01,'light: tile grip');near(v*60/386.09,.8,.001,'0.8 g');
  const heavy={massLb:100,driveRpm:435},p=D.driveParams({...SPEC,...heavy});assert.ok(p.accel<100);near(drive(open(heavy),{forward:1},1/60).vel.x*60,p.accel,8,'heavy: the motors');
});
test('power is shared when the sticks ask for more than all of it',options,()=>{
  const p=D.driveParams(SPEC),r=drive(open(),{forward:1,left:1},4);near(r.vel.x,p.maxSpeed/2,.05,'forward');near(r.vel.y,p.maxSpeed*p.strafeMult/2,.05,'sideways');
  const s=drive(open({drivetrain:'swerve'}),{forward:1,left:1},4);near(Math.hypot(s.vel.x,s.vel.y),D.driveParams({...SPEC,drivetrain:'swerve'}).maxSpeed,.05,'a swerve goes as fast any way');
});
test('swerve modules turn before they pull, and a robot slides left without turning',options,()=>{
  const w=open({drivetrain:'swerve'}),r=w.robots[0];D.step(w,{left:1});assert.ok(r.moduleAngles.every(a=>a>.1&&a<.3),'on their way: '+r.moduleAngles);drive(w,{left:1},1.2);
  for(const a of r.moduleAngles)near(a,Math.PI/2,.001,'module');near(r.heading,0,1e-9,'heading');assert.ok(r.pos.y>20);near(r.vel.x,0,.05,'no drift left');
});
test('a tank ignores sideways power and does not slide out of a turn',options,()=>{
  const w=open({drivetrain:'tank'}),r=drive(w,{left:1},1);assert.deepEqual([r.pos.x,r.pos.y],[0,0]);drive(w,{forward:.8,turn:.2},2);
  const slip=-r.vel.x*Math.sin(r.heading)+r.vel.y*Math.cos(r.heading);near(slip,0,1.5,'sideways speed');
});
test('no command leaves speeds exactly zero for every drivetrain',options,()=>{
  for(const drivetrain of ['mecanum','xdrive','swerve','tank'])for(const float of [false,true]){const w=open({drivetrain});drive(w,{forward:.6,left:.3,turn:.4},1);const r=drive(w,{float},5);assert.deepEqual([r.vel.x,r.vel.y,r.angVel].map(Math.abs),[0,0,0],drivetrain);}
});
const RUN=`const D=require(${JSON.stringify(bundle)});D.init().then(()=>{const w=D.createWorld({game:'empty',spec:${JSON.stringify(SPEC)},bounds:{halfX:72,halfY:72}});
  w.balls=[0,1,2,3].map(i=>({id:i,r:1.4,color:'yellow',pos:{x:30+3*i,y:i-1},z:0,vel:{x:0,y:0},vz:0,state:{kind:'ground'}}));w.deckPolygons=[[50,20,60,20,60,50,50,50]];
  for(let i=0;i<400;i++)D.step(w,{forward:Math.sin(i/50),left:.4*Math.cos(i/30),turn:.2});const r=w.robots[0];out(JSON.stringify([w.time,w.tick,r.pos,r.vel,r.heading,r.angVel,w.balls]));})`;
test('the same run gives exactly the same result, also in a new process',options,async()=>{
  const here=()=>new Promise(out=>new Function('require','out',RUN)(require,out)),first=await here();assert.equal(await here(),first);
  assert.equal(execFileSync(process.execPath,['-e','const out=s=>process.stdout.write(s);'+RUN],{encoding:'utf8',stdio:['ignore','pipe','ignore']}),first);
  assert.equal(JSON.parse(first)[0],400/60);
});
