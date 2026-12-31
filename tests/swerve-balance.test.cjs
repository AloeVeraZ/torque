'use strict';
// The same module shares must drive the live TeleOp preview, both Java programs
// and route timing. Simulated or outdated records must not reach the motors.
require('./no-robot.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const C=require('../ui/sim-config.js'),T=require('../ui/sim-chassis-teleop.js'),W=require('../ui/sim-wiring.js'),H=require('../ui/sim-hardware.js');
const A=require('../ui/auto-calibration.js'),F=require('../ui/sim-ftc.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js');
Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H,DeckChassisTeleop:T,DeckLinks:require('../ui/sim-links.js'),DeckWiring:W,DeckSimFtc:F,DeckTune:require('../ui/sim-tune.js')});
vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});
const K=globalThis.DeckChassisCal;
function project(n,mode){
  const drivetrain=C.keyOf(mode==='diff'?'diffSwerve':'swerve',{modules:n});
  const robot=C.robot({drivetrain},'ftc'),rec={pods:{},steer:{zero:{},straight:{}}};
  const p={setupId:'one',controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{chassis:rec}};
  robot.wiring=W.setSwerveFeedback(p,{on:mode!=='position'});
  const balance={};
  for(const [i,m] of W.swerveFeedback(p).modules.entries()){
    if(m.encoder)rec.steer.zero[m.encoder.name]=.33+i*.3;
    if(m.steer)rec.steer.straight[m.steer.name]=.5;
    rec.pods[m.key]={drive:true,enc:1,sense:1,servoSense:1,...(m.second?{diffSteer:1,diffDrive:i%2?-1:1,diffTune:{tickSign:1,ticksPerDeg:4,kP:.012,kS:.06,maxPower:.5,tolDeg:1.5}}:{})};
    balance[m.key]=i===n-1?1:.4;
  }
  rec.swerveBalance={sim:false,at:'2026-12-30T00:00:00Z',drivetrain,hardware:T.swerveHardware(p),balance};
  return p;
}
const input=p=>K.create({box:null,project:()=>p,C,devices:()=>({actuators:[],sensors:[]}),
  steerEncoders:()=>W.swerveFeedback(p).modules.filter(m=>m.steer&&m.encoder).map(m=>({key:m.steer.key,servo:m.steer.name,name:m.encoder.name,volts:m.encoder.voltage}))}).teleopInput();
const start={x:24,y:24,heading:0},layout={name:'Swerve',field:'empty',width:144,height:144,start,zones:[]};
const route=P.plan({start,zones:[],pins:[{x:60,y:24}],style:'sharp',clearance:1},{front:8,rear:8,half:8}),routeJava=X.java(route,layout,{polygon:P.polygon});
for(const mode of ['continuous','position','diff'])for(const n of [2,3,4]){
  test(mode+' with '+n+' modules keeps matched rolling powers across TeleOp and autonomous',()=>{
    const p=project(n,mode),o=input(p),shares=[...Array(n-1).fill(.4),1];
    assert.deepEqual(o.pods.map(q=>q.balance),shares);
    const powers=cmd=>T.swerveDrive(o.pods,Array(n).fill(0),Array(n).fill(0),{forward:1,left:0,turn:0,...cmd});
    assert.deepEqual(powers().map(v=>v.power),shares);
    assert.deepEqual(powers({forward:-1}).map(v=>v.power),shares.map(v=>-v));
    assert.ok(powers({lock:true}).every(v=>v.power===0));
    if(mode==='diff'){
      const a=powers({forward:.25,left:.1});
      for(const [i,v] of a.entries()){
        const q=o.pods[i],steer=T.diffSteerPower(q,v.error);
        assert.ok(Math.abs((v.motors[0]+v.motors[1])/2-steer*q.diffSteer)<1e-8);
        assert.ok(Math.abs((v.motors[0]-v.motors[1])/2-v.power*q.diffDrive)<1e-8);
      }
    }
    const tele=T.teleopOf(o),auto=F.onBotJava({project:p,route,layout,tuning:{},robot:p.robot,localization:'encoders',routeJava,swerve:o});
    assert.ok(!tele.error,tele.error);
    for(const java of [tele.source,auto.source]){
      assert.ok(java.includes('DRIVE_BALANCE = {'+shares.map(v=>v.toFixed(1)).join(', ')+'}'));
      assert.match(java,/speed\[i\]\s*\/\s*top\s*\*\s*DRIVE_BALANCE\[i\]/);
    }
    const code=K.codeOf({ch:K.chassisOf(p,C),rec:p.calibration.chassis});
    assert.equal(code.match(/_ROLL_BALANCE =/g)?.length,n);
    assert.deepEqual(A.simulationDrive(p),{swerveShare:.4});
  });
}
test('balance stays bound to the original robot, complete module set, wiring, signs and steering references',()=>{
  for(const mutate of [
    p=>p.setupId='another',p=>p.robot.drivetrain='diffSwerve',p=>p.robot.wheelPos.front={x:8,y:-1},
    p=>p.robot.devices={front:{reversed:true}},p=>p.robot.wiring.devices['robot.front']={hub:'control',port:2},
    (p,c)=>c.pods.front.diffDrive=-1,(p,c)=>c.pods.front.diffTune.ticksPerDeg+=1,
    (p,c)=>c.steer.zero[Object.keys(c.steer.zero)[0]]+=.1,
    (p,c)=>c.swerveBalance.sim=true,(p,c)=>c.swerveBalance.balance.front=.39,(p,c)=>c.swerveBalance.balance.front=1.01,
    (p,c)=>delete c.swerveBalance.balance.backLeft]){
    const p=structuredClone(project(3,'diff'));assert.ok(T.swerveBalance(p));
    mutate(p,p.calibration.chassis);
    assert.equal(T.swerveBalance(p),null,String(mutate));
    assert.equal(A.simulationDrive(p),null);
    assert.ok(input(p).pods.every(q=>q.balance===undefined));
  }
});
test('matched wheel speed changes route characterization and timing, leaving steering speed and power limits alone',{skip:!fs.existsSync(path.join(__dirname,'../sim-runtime/torque-physics.cjs'))},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),e=new SimEngine({now:()=>0});
  try{
    const p=project(3,'continuous'),options={field:'empty',start,robot:p.robot,sensors:p.sensors,tuning:{maxPathSpeed:.6}};
    const plain=await e.load(options),tuned=await e.load({...options,driveResponse:A.simulationDrive(p)});
    for(const k of ['maxSpeed','maxStrafe','maxTurnDeg'])assert.ok(Math.abs(tuned.drive[k]/plain.drive[k]-.4)<1e-6,k);
    assert.ok(tuned.timing.forwardSpeed<plain.timing.forwardSpeed);
    assert.ok(tuned.tuning.maxForward<plain.tuning.maxForward*.5);
    assert.equal(tuned.tuning.maxPathSpeed,.6);
    assert.deepEqual((await e.load(options)).tuning.maxForward,plain.tuning.maxForward);
  }finally{e.dispose();}
});

const physicsOptions={skip:!fs.existsSync(path.join(__dirname,'../sim-runtime/torque-physics.cjs'))};
test('two, three and four modules steer in physics and report their actual angles, even when stopped',physicsOptions,async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),e=new SimEngine({now:()=>0});
  try{
    for(const mode of ['diff','continuous'])for(const n of [2,3,4]){
      const {robot}=project(n,mode);
      await e.load({field:'empty',start,robot});
      const D=e.physicsHost,r=e.world.robots[0],layout=r.spec.moduleLayout,p=D.driveParams(r.spec);
      assert.equal(layout.length,n);assert.deepEqual(e.frame().modules,Array(n).fill(0));
      D.step(e.world,{left:1});
      assert.ok(r.moduleAngles.every(a=>a>.1&&a<.3),'modules take time to steer');
      assert.deepEqual(e.frame().modules,r.moduleAngles);
      const w=D.createWorld({game:'open',spec:r.spec}),body=w.robots[0];
      for(let i=0;i<180;i++)D.step(w,{turn:1});
      assert.ok(Math.hypot(body.vel.x,body.vel.y)<1e-5,'no translation during a settled spin');
      assert.ok(Math.abs(body.angVel-p.maxTurn)<1e-5,'a pure turn reaches its predicted rate');
      for(const [i,{x,y}] of layout.entries()){
        const a=body.moduleAngles[i];assert.ok(Math.abs(x*Math.cos(a)+y*Math.sin(a))<1e-5,'wheel tangent to its turning circle');
      }
      const held=body.moduleAngles.slice();
      for(let i=0;i<120;i++)D.step(w,{});
      assert.deepEqual(body.moduleAngles,held);assert.equal(body.angVel,0);
    }
  }finally{e.dispose();}
});
test('custom pod locations use the Setup turn centre and invalidate cached turn speeds',physicsOptions,async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),e=new SimEngine({now:()=>0});
  try{
    const {robot}=project(3,'continuous');
    const load=scale=>e.load({field:'empty',start,robot:{...robot,wheelPos:{
      front:{x:2+6*scale,y:1},backLeft:{x:2-3*scale,y:1+4*scale},backRight:{x:2-3*scale,y:1-4*scale}
    }}});
    const a=await load(1);
    assert.deepEqual(e.world.robots[0].spec.moduleLayout.map(p=>[p.x,p.y]),[[6,0],[-3,4],[-3,-4]]);
    const b=await load(1.5);
    assert.ok(Math.abs(a.tuning.maxTurn/b.tuning.maxTurn-1.5)<1e-4);
    assert.equal(a.tuning.maxForward,b.tuning.maxForward);
    const D=e.physicsHost,spec=e.world.robots[0].spec;
    for(const [moduleLayout,n] of [[undefined,4],[[{x:0,y:0},{x:0,y:0}],2],[[{x:NaN,y:1},{x:1,y:3},{x:1,y:3}],3]]){
      const w=D.createWorld({game:'open',spec:{...spec,moduleLayout}});
      for(let i=0;i<120;i++)D.step(w,{forward:.2,turn:.5});
      const body=w.robots[0];
      assert.ok([body.vel.x,body.vel.y,body.angVel,...body.moduleAngles].every(Number.isFinite));
      assert.equal(body.moduleAngles.length,n);
    }
  }finally{e.dispose();}
});

test('Simulate uses saved steering time and verified speed at each tested power without applying balance twice',physicsOptions,async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),e=new SimEngine({now:()=>0});
  try{
    const p=project(3,'continuous'),ch=p.calibration.chassis,b=ch.swerveBalance;
    ch.pods.front.pid={v:6,settle:.5};
    ch.pods.backLeft.pid={v:6,settle:.2,sim:true};
    ch.pods.backRight.pid={v:6,settle:.1,quick:true};
    const row={power:.30,rate:3,at:b.at,source:'drive encoders and the IMU (estimate)'};
    ch.swerveMotion={hardware:b.hardware,balanceAt:b.at,forward:row,left:{...row,rate:2},turn:{...row,rate:14,source:'imu'}};
    const response=A.simulationDrive(p);
    assert.deepEqual(response.swerveSteering,[180,null,null]);
    const info=await e.load({field:'empty',start,robot:p.robot,driveResponse:response});
    assert.deepEqual(info.driveResponse,response);
    const D=e.physicsHost,spec=e.world.robots[0].spec;
    D.step(e.world,{left:1});
    assert.ok(Math.abs(e.world.robots[0].moduleAngles[0]-Math.PI*D.SIM_DT)<.0001);
    for(const [axis,want] of [['forward',3],['left',2],['turn',14]]){
      const w=D.createWorld({game:'open',spec}),r=w.robots[0];
      for(let i=0;i<180;i++)D.step(w,{[axis]:.30});
      const rate=axis==='turn'?Math.abs(r.angVel)*180/Math.PI:Math.hypot(r.vel.x,r.vel.y);
      assert.ok(Math.abs(rate-want)<.01,axis+' '+rate);
      D.dispose(w);
    }
    ch.swerveMotion.balanceAt='old';
    assert.equal(A.simulationDrive(p).swerveRates,undefined);
    ch.swerveBalance.sim=true;
    assert.equal(A.simulationDrive(p),null);
  }finally{e.dispose();}
});

test('steering-only verification can inform Simulate before the drive checks, only on the matching setup',()=>{
  const p=project(3,'continuous'),ch=p.calibration.chassis;
  delete ch.swerveBalance;
  ch.pods.front.pid={v:6,settle:.3};
  ch.swerveRun={sim:false,rows:{verify:{state:'done',hardware:T.swerveHardware(p)}}};
  assert.deepEqual(A.simulationDrive(p),{swerveShare:1,swerveSteering:[300,null,null]});
  p.setupId='elsewhere';
  assert.equal(A.simulationDrive(p),null);
});
