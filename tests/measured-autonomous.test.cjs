'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const A=require('../ui/auto-calibration.js'),C=require('../ui/sim-config.js'),F=require('../ui/sim-ftc.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js');
const Pedro=require('../ui/sim-pedro.js'),H=require('../ui/pedro-hardware-calibration.js');
const ROBOT={drivetrain:'mecanum',length:17,width:17,driveRpm:500,intakeIn:0};
const start={x:40,y:40,heading:90},pins=[{x:40,y:64,path:{rotate:'constant',heading:90}},{x:64,y:64,path:{rotate:'constant',heading:90}}];
const layout={name:'Measured travel',field:'empty',width:144,height:144,start,zones:[]};
const makeProject=(loc='encoders')=>({controller:'ftc',setupId:'motion-proof',robot:C.robot(ROBOT,'ftc'),sensors:{localization:loc},calibration:{chassis:{}}});
function record(p,{source='control-hub',forward=.02123456789,strafe=.0323456789,encoderWinding={}}={}){
  const hardware=A.dependency(p,'drive'),motors=F.hardware(p.robot,p.sensors.localization).drive.motors;
  const wheels={},encoders={};
  for(const [k,{name,mount}] of Object.entries(motors)){
    wheels[k]={name,driveSign:mount};encoders[name]={role:'drive',status:'observed',sign:encoderWinding[k]||1};
  }
  p.calibration.chassis.byGeneral={source,hardware,evidence:{wheels,encoders,heading:{name:'imu',kind:'hub'}}};
  A.acceptDrive(p,Object.entries({forward,strafe}).flatMap(([axis,scale])=>[-200,200].map(ticks=>
    ({axis,source,hardware,method:'powered',kind:'marks',ticks,inches:ticks*scale}))));
  return A.driveCalibration(p);
}
const options=(project,tuning={},footprint={front:8.5,rear:8.5,half:8.5})=>{
  const route=P.plan({start,zones:[],pins,style:'sharp',clearance:2,defaultPower:.35},footprint);
  return {project,robot:project.robot,localization:project.sensors.localization,layout,route,tuning,
    routeJava:X.java(route,layout,{polygon:P.polygon})};
};

test('native OnBot and TeamCode consume real signed encoder scales and leave simulated and stale records out',()=>{
  const p=makeProject();
  p.robot.odometry={imu:{reversed:true,scale:1.0375}};
  p.robot.devices={frontLeft:{reversed:false}};
  const real=record(p,{strafe:-.0323456789,encoderWinding:{frontLeft:-1}});
  const opts=options(p),onbot=F.onBotJava(opts),team=F.files(opts),src=team.files['org/firstinspires/ftc/teamcode/drive/RobotDrive.java'];
  for(const source of [onbot.source,src]){
    assert.match(source,/DRIVE_ENCODER_SIGN = \{-1, 1, 1, 1\}/);
    assert.match(source,/get\(DcMotorEx.class, "front_left"\); motors\[0\].setDirection\(DcMotorSimple.Direction.FORWARD\)/);
    assert.match(source,/\/4\*0\.02123456789/);
    assert.match(source,/\/4\*-0\.0323456789/);
    assert.match(source,/dh=-1\.0375\*/);
  }
  const rows=F.usedCalibration(p);
  assert.ok(rows.some(r=>r.parameter==='Forward travel scale'&&r.value===real.forwardInchesPerTick&&r.target==='native'));
  assert.ok(rows.some(r=>r.parameter==='Strafe travel scale'&&r.value===real.strafeInchesPerTick&&r.target==='native'));
  const expired=structuredClone(p);expired.robot.wheelDiameterMm+=12;
  assert.doesNotMatch(F.onBotJava(options(expired)).source,/DRIVE_ENCODER_SIGN/);
  assert.equal(F.usedCalibration(expired).length,0);
  const simulated=makeProject();record(simulated,{source:'simulation'});
  assert.doesNotMatch(F.onBotJava(options(simulated)).source,/DRIVE_ENCODER_SIGN/);
  assert.equal(F.usedCalibration(simulated).length,0);
});

test('Pinpoint native and Pedro exports consume the same measured settings in their required units',()=>{
  const p=makeProject('fused'),java=`public static PinpointConfig localizerConfig = new PinpointConfig(c -> {
    c.name.set("pinpoint"); c.ticksPerUnit.set(OptionalDouble.of(508.0));
    c.xPodOffset.set(-25.4); c.yPodOffset.set(50.8);
    c.xPodDirection.set(GoBildaPinpointDriver.EncoderDirection.REVERSED);
    c.yPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
    c.globalDistanceUnit.set(DistanceUnit.INCH); c.offsetUnits.set(DistanceUnit.MM);
  });`;
  H.accept(p,{java,confirmedRobotRun:true,dependency:H.dependency(p,'localizer')});
  const native=F.onBotJava(options(p)).source,hardware=F.autonomousHardware(p);
  assert.match(native,/pinpoint.setOffsets\(-1\.0,2\.0,DistanceUnit.INCH\)/);
  assert.match(native,/pinpoint.setEncoderResolution\(20, DistanceUnit.MM\)/);
  assert.match(native,/pinpoint.setEncoderDirections\(GoBildaPinpointDriver.EncoderDirection.REVERSED,GoBildaPinpointDriver.EncoderDirection.FORWARD\)/);
  const tuning={maxForward:70,maxStrafe:60,forwardDeceleration:80,strafeDeceleration:75,linearBrakeForward:.08,linearBrakeStrafe:.06,
    quadraticBrakeForward:.001,quadraticBrakeStrafe:.002,headingBrakeLinear:.06,headingBrakeQuadratic:.004,headingP:3.4,translationalP:.3,translationalSmall:.1};
  const out=Pedro.files({...options(p,tuning),hardware,measuredHardware:H.measured(p)});
  const starter=out.files['org/firstinspires/ftc/teamcode/pedro/DeckStarterConstants.java'];
  assert.match(starter,/c.offsetUnits.set\(DistanceUnit.MM\)/);
  assert.match(starter,/c.xPodOffset.set\(-25\.4\)/);
  assert.match(starter,/c.ticksPerUnit.set\(java.util.OptionalDouble.of\(508\.0\)\)/);
  assert.ok(!Object.keys(out.files).some(file=>file.endsWith('/pedro/Constants.java')));
});

test('native TwoWheel uses the actual encoder ports and removes the SDK motor direction from their counts',()=>{
  const p=makeProject('odometry'),java=`public static TwoWheelConfig localizerConfig = new TwoWheelConfig(c -> {
    c.xPodName.set("front_left"); c.yPodName.set("front_right"); c.imuName.set("imu");
    c.xPodOffset.set(-4.375); c.yPodOffset.set(-3.25);
    c.forwardTicksToInches.set(0.00123456789); c.strafeTicksToInches.set(0.00234567891);
    c.xPodDirection.set(Encoder.REVERSE); c.yPodDirection.set(Encoder.FORWARD);
    c.imu.set(new RevHubIMU(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));
  });`;
  H.accept(p,{java,confirmedRobotRun:true,dependency:H.dependency(p,'localizer')});
  const {source,check}=F.onBotJava(options(p));
  const math=source.split('\n').filter(line=>/POD_SIGN|pods\[0\]=|forward=\(|left=pod/.test(line)).join('\n');
  assert.match(math,/POD_SIGN = \{-1, 1\}/);
  assert.match(math,/pods\[0\]=map.get\(DcMotorEx.class,"front_left"\)/);
  assert.match(math,/POD_SIGN\[i\]\*\(pods\[i\].getDirection\(\)==DcMotorSimple.Direction.REVERSE\?-1:1\)/);
  assert.match(math,/0\.00123456789\+\(4\.375\)\*dh/);
  assert.match(math,/0\.00234567891-\(-3\.25\)\*dh/);
  assert.match(check.source,/double\[\] POD_TICKS_PER_INCH/);
  assert.match(check.source,/getCurrentPosition\(\) \* \(pods\[i\].getDirection\(\) == DcMotorSimple.Direction.REVERSE/);
});

for(const type of ['ThreeWheelConfig','ThreeWheelIMUConfig'])test('native '+type+' uses the measured pod directions, scales and places',()=>{
  const p=makeProject('odometry3');p.robot=C.robot({...ROBOT,wiring:{hubs:{expansion:true},devices:Object.fromEntries(['par_left','par_right','perp'].map((k,port)=>['robot.'+k,{hub:'expansion',port}]))}},'ftc');
  const java=`public static ${type} localizerConfig = new ${type}(c -> {
    c.leftEncoderName.set("par_left"); c.rightEncoderName.set("par_right"); c.strafeEncoderName.set("perp");
    c.leftPodY.set(5.1); c.rightPodY.set(-4.9); c.strafePodX.set(2.5);
    c.forwardTicksToInches.set(0.00123456789); c.strafeTicksToInches.set(0.00234567891); c.turnTicksToRadians.set(0.001);
    c.leftEncoderDirection.set(Encoder.REVERSE); c.rightEncoderDirection.set(Encoder.FORWARD); c.strafeEncoderDirection.set(Encoder.REVERSE);${type==='ThreeWheelIMUConfig'?`
    c.imuName.set("imu"); c.imu.set(new RevHubIMU(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,RevHubOrientationOnRobot.UsbFacingDirection.FORWARD)));`:''}
  });`;
  H.accept(p,{java,confirmedRobotRun:true,dependency:H.dependency(p,'localizer')});
  const {source,check}=F.onBotJava(options(p)),math=source.split('\n').filter(line=>/POD_SIGN|forward=\(|left=pod/.test(line)).join('\n');
  assert.match(math,/POD_SIGN = \{-1, 1, -1\}/);
  assert.match(math,/POD_SIGN\[i\]\*\(pods\[i\].getDirection\(\)==DcMotorSimple.Direction.REVERSE\?-1:1\)/);
  for(const v of ['0.00123456789','5.1','-4.9','0.00234567891','2.5'])assert.ok(math.includes(v),v);
  assert.match(check.source,/POD_REVERSED = \{true, false, true\}/);
  assert.ok(F.usedCalibration(p).some(r=>r.parameter==='Left pod scale'&&r.value===.00123456789));
});

// Two pods on the front drive motors' encoder inputs (a Control Hub alone has no motor port to spare); the front left motor is reversed.
const podProject=(odometry,own)=>{const p=makeProject('odometry');p.robot=C.robot({...ROBOT,odometry,...(own?{wiring:{hubs:{expansion:true},devices:{'robot.par':{hub:'expansion',port:0},'robot.perp':{hub:'expansion',port:1}}}}:
  {devices:{par:{name:'front_left'},perp:{name:'front_right'}},wiring:{devices:{'robot.par':{hub:'control',port:0},'robot.perp':{hub:'control',port:1}}}})},'ftc');return p;};
const RAW=/POD_SIGN\[i\]\*\(pods\[i\]\.getDirection\(\)/,CHECK_RAW=/getCurrentPosition\(\) \* \(pods\[i\]\.getDirection\(\)/;
test('the check and the autonomous read a pod on a drive motor the same way, and a calibration saved before keeps its code',()=>{
  const read=p=>{const out=F.onBotJava(options(p)),raw=RAW.test(out.source);assert.equal(CHECK_RAW.test(out.check.source),raw,'the check reads as the autonomous does');return {raw,sign:/POD_SIGN = \{([^}]*)\}/.exec(out.source)[1]};};
  const old={pods:{par:{reversed:true,y:5}}};
  assert.deepEqual(read(podProject()),{raw:true,sign:'1, 1'},'no calibration: the encoder as it counts, whatever way the motor runs');
  assert.deepEqual(read(podProject(old)),{raw:false,sign:'-1, 1'},'an old calibration');
  assert.deepEqual(read(podProject(old,true)),{raw:false,sign:'-1, 1'},'pods on ports of their own');assert.deepEqual(read(podProject(undefined,true)),{raw:false,sign:'1, 1'});
  // A check run now, on each: what it found is saved in the way it was read.
  const save=p=>{const a=F.applyCheck({'pods.par.reversed':'true','pods.par.y':'5'},{robot:p.robot,localization:'odometry'});p.robot=C.robot(a.robot,'ftc');return p;};
  const fresh=save(podProject());assert.deepEqual(read(fresh),{raw:true,sign:'-1, 1'},'a new calibration');assert.equal(fresh.robot.odometry.podCounts,'encoder');
  const again=save(podProject({pods:{par:{y:3}}}));assert.deepEqual(read(again),{raw:false,sign:'-1, 1'});assert.equal(again.robot.odometry.podCounts,undefined);
  // Setup's own boxes write every value: back at the defaults an old robot still reads as it did.
  const odo=C.odometryOf(again.robot);Object.assign(odo.pods.par,{y:4,reversed:false});again.robot=C.robot({...again.robot,odometry:odo},'ftc');
  assert.deepEqual(read(again),{raw:false,sign:'1, 1'});assert.deepEqual(again.robot.odometry,{podCounts:'motor'});
  // The mark is no change to the robot's hardware, so what was measured on it still counts.
  const p=podProject(old),before=A.dependency(p,'localizer');p.robot.odometry.podCounts='encoder';assert.equal(A.dependency(p,'localizer'),before);
});

test('native OTOS uses the measured scalars and transforms the signed offset for a matching mount',()=>{
  const java=`public static OTOSConfig localizerConfig = new OTOSConfig(c -> {
    c.name.set("sensor_otos"); c.linearScalar.set(1.0123456789); c.angularScalar.set(0.983456789);
    c.offset.set(new Pose(-3.125, 2.875)); c.linearUnit.set(DistanceUnit.INCH);
  });`;
  for(const [heading,offset] of [[180,/-2\.875,-3\.125/],[-90,/0\.0,0\.0/]]){
    const p=makeProject('optical');p.robot.odometry={otos:{heading}};
    H.accept(p,{java,confirmedRobotRun:true,dependency:H.dependency(p,'localizer')});
    const lines=F.onBotJava(options(p)).source.split('\n').filter(line=>line.includes('otos.set'));
    assert.match(lines.find(line=>line.includes('otos.setOffset')),offset);
    assert.match(lines.find(line=>line.includes('otos.setLinearScalar')),/1\.0123456789.*0\.983456789/);
    assert.equal(F.usedCalibration(p).some(row=>row.parameter==='OTOS forward offset'),heading===180);
  }
});

const runtime=path.join(__dirname,'../sim-runtime'),skip=!fs.existsSync(path.join(runtime,'driver/classes/deck/sim/RunBridge.class'))?'build the simulator first':false;
test('generated native autonomous compiles and unequal scales change physical travel on the virtual Control Hub',{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-measured-autonomous-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{
    for(const [format,strafeFactor] of [['files',1],['onBotJava',2]]){
      const p=makeProject(),info=await e.load({field:'empty',start,robot:p.robot,sensors:{localization:'encoders',noise:0,gyroDrift:0,scaleError:0}});
      const tick=1/F.hardware(p.robot,'encoders').drive.ticksPerInch;
      record(p,{forward:tick,strafe:tick*strafeFactor});
      const out=F[format](options(p,info.tuning,info.footprint));
      const launched=await e.run({kind:'opmode',files:out.files,opMode:out.opMode});
      assert.equal(launched.ok,true,JSON.stringify(launched));
      for(let i=0;i<1200&&e.mode==='program';i++){await e.programTick();if(e.telemetry?.Phase==='Done')break;}
      assert.equal(e.telemetry?.Phase,'Done',JSON.stringify(e.telemetry));
      const t=e.truth();
      assert.ok(Math.abs(t.y-64)<2,JSON.stringify({format,t,telemetry:e.telemetry}));
      const expectedX=40+24/strafeFactor;
      assert.ok(Math.abs(t.x-expectedX)<2,JSON.stringify({expectedX,t}));
      assert.ok(Math.abs(t.heading-Math.PI/2)<.07,JSON.stringify(t));
    }
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});

test('an uncalibrated pod on a reversed drive motor takes the robot to its pin on the virtual Control Hub',{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-pods-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{const p=podProject(),info=await e.load({field:'empty',start,robot:p.robot,sensors:{localization:'odometry',noise:0,gyroDrift:0,scaleError:0}}),route=P.plan({start,zones:[],pins:pins.slice(0,1),style:'sharp',clearance:2,defaultPower:.35},info.footprint);
    const out=F.onBotJava({...options(p,info.tuning,info.footprint),route,routeJava:X.java(route,layout,{polygon:P.polygon})});
    assert.equal((await e.run({kind:'opmode',files:out.files,opMode:out.opMode})).ok,true);
    for(let i=0;i<1500&&e.mode==='program';i++){await e.programTick();if(/^(Done|Stopped)/.test(e.telemetry?.Phase))break;}
    assert.equal(e.telemetry?.Phase,'Done');assert.ok(Math.hypot(e.truth().x-40,e.truth().y-64)<1,JSON.stringify(e.truth()));
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
test('native export drops only a guided turn whose motor or heading binding changed',()=>{
  const p=makeProject('encoders'),at='2026-12-02T00:00:00Z',c=p.calibration.chassis;
  const standard={at,top:.37,least:.1,slowFrom:40,brake:.004,done:2,by:'General chassis tuning'};
  c.turnTune={standard};c.byGeneral={source:'control-hub',hardware:A.dependency(p,'drive'),turnProfile:standard,evidence:{heading:{kind:'hub'}}};
  assert.equal(F.nativeTurn(p).top,.37);
  p.robot.wheelDiameterMm+=1;assert.equal(F.nativeTurn(p).measured,false);
  const manual={top:.4,measured:true};c.turnTune={standard:{...standard,by:'IMU tuning'}};
  assert.equal(F.nativeTurn(p,manual),manual);
});

test('matched speed and per-wheel compensation reach native exports, but never from a different run',()=>{
  const p=makeProject(),ref=record(p,{forward:.02,strafe:.016}),c=p.calibration.chassis,r=c.byGeneral;
  const at=r.at='2026-12-12T10:00:00Z',names=Object.values(ref.motors).map(m=>m.name);
  c.motion={at,source:'wheel-encoder-estimate',forward:[{power:.2,ticks:400},{power:.4,ticks:800}],strafe:[{power:.2,ticks:300},{power:.4,ticks:600}]};
  c.comp={at,kS:Object.fromEntries(names.map((x,i)=>[x,i*.01])),balance:Object.fromEntries(names.map((x,i)=>[x,1-i*.1]))};
  for(const source of [F.onBotJava(options(p)).source,Object.values(F.files(options(p)).files).join('\n')]){
    assert.match(source,/config.maxForward=40.0; config.maxStrafe=24.0;/);
    assert.match(source,/DRIVE_KS = \{0.0, 0.01, 0.02, 0.03\}/);
    assert.match(source,/DRIVE_BALANCE = \{1.0, 0.9, 0.8, 0.7\}/);
  }
  r.at='2026-12-12T12:00:00Z';
  assert.doesNotMatch(F.onBotJava(options(p)).source,/DRIVE_KS|config.maxForward=40.0/);
});

for(const localization of ['odometry','fused'])test('the exported autonomous corrects displacement and heading before a pin action with '+localization,{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-push-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{
    const project=makeProject(localization),info=await e.load({field:'empty',start,robot:project.robot,sensors:{localization,noise:0,gyroDrift:0,scaleError:0}});
    const route=P.plan({start,zones:[],pins:[{x:40,y:85,turn:0,wait:.3,action:'Score'},pins[1]],style:'sharp',clearance:2,defaultPower:.5},info.footprint);
    const out=F.onBotJava({...options(project,info.tuning),route,routeJava:X.java(route,layout,{polygon:P.polygon})});
    assert.equal((await e.run({kind:'opmode',files:out.files,opMode:out.opMode})).ok,true);
    let pushes=0,acted=false;
    for(let i=0;i<1200&&e.mode==='program';i++){
      await e.programTick();
      const phase=e.telemetry?.Phase;
      if((pushes===0&&e.truth().y>50)||(pushes===1&&phase==='Pause')){
        const body=e.world.robots[0];body.pos.x+=3;body.heading+=.17;pushes++;
      }
      if(e.telemetry?.Action==='Score'&&!acted){
        const t=e.truth();assert.ok(Math.hypot(t.x-40,t.y-85)<1&&Math.abs(t.heading)<.06,JSON.stringify(t));acted=true;
      }
      if(phase==='Done'||phase?.startsWith('Stopped'))break;
    }
    assert.equal(e.telemetry?.Phase,'Done',JSON.stringify(e.telemetry));assert.equal(pushes,2);assert.ok(acted);
    const t=e.truth();assert.ok(Math.hypot(t.x-64,t.y-64)<1.5,JSON.stringify(t));
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});

test('a Pinpoint fault stops the generated autonomous before its pin action and stays stopped',{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-fault-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{
    const project=makeProject('fused'),info=await e.load({field:'empty',start,robot:project.robot,sensors:{localization:'fused'}});
    const route=P.plan({start,zones:[],pins:[{x:40,y:85,wait:.4,action:'Score'}],defaultPower:.5},info.footprint);
    const out=F.onBotJava({...options(project,info.tuning),route,routeJava:X.java(route,layout,{polygon:P.polygon})});
    const name=Object.keys(out.files).find(x=>x.endsWith('Auto.java'));
    out.files[name]=out.files[name].replace('if(pinpoint.getDeviceStatus()!=','if(p.y()>84.5 || pinpoint.getDeviceStatus()!=');
    assert.equal((await e.run({kind:'opmode',files:out.files,opMode:out.opMode})).ok,true);
    for(let i=0;i<400;i++){
      await e.programTick();
      assert.notEqual(e.telemetry?.Action,'Score');
    }
    assert.match(e.telemetry?.Phase||'',/^Stopped: Pinpoint/);
    assert.equal(Math.hypot(e.command.forward,e.command.strafe,e.command.turn),0);
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});

test('an autonomous route builds with no calibration or an interrupted calibration',()=>{
  for(const ch of [undefined,{}, {turnTune:{standard:{at:'now',none:true}},byGeneral:{source:'control-hub',hardware:'old'}}]){
    const p=makeProject();p.calibration=ch?{chassis:ch}:{};
    const result=F.onBotJava({...options(p),turn:require('../ui/sim-chassis-cal.js').turnOf(ch)});
    assert.match(result.source,/config\.turnTop=0\.5;/);
    assert.doesNotMatch(result.source,/config\.turnTop=NaN/);
  }
});

test('the verified IMU brake profile is carried into compiled OnBot Java and dropped on a setup change',{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-pivot-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{
    const p=makeProject(),info=await e.load({field:'empty',start,robot:p.robot,sensors:p.sensors});
    const base=require('../ui/sim-chassis-cal.js').turnOf({});
    p.calibration.chassis.headingFinish={hardware:A.dependency(p,'drive'),settings:{...base,top:.95,slowFrom:76},base:76,
      slowFrom:20,top:.4,approach:.25,minRolling:.18,leftLead:.35,rightLead:-.25,leftLong:.75,rightLong:1.25,decel:760,coastTime:.068,shortTop:.38,rampTime:.205};
    const out=F.onBotJava(options(p,info.tuning,info.footprint)),java=Object.values(out.files).join('\n');
    assert.match(java,/config.pivotDecel=760/);
    assert.match(java,/config.rampTime=0.205/);assert.match(java,/config.shortTop=0.38/);
    assert.match(java,/config.coastTime=0.068/);
    assert.match(java,/config.leftLong=0.75/);
    assert.match(java,/config.turnTop=0.4/);
    assert.match(java,/follower.velocity\(\).heading\(\)/);
    const started=await e.run({kind:'opmode',files:out.files,opMode:out.opMode});
    assert.equal(started.ok,true,JSON.stringify(started).slice(0,600));
    p.robot.driveRpm+=10;
    assert.equal(F.nativeTurn(p,base).decel,undefined);
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
