'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const H=require('../ui/pedro-hardware-calibration.js'),P=require('../ui/sim-pedro.js'),F=require('../ui/sim-ftc.js'),T=require('../ui/sim-tune.js');
const runtime=path.join(__dirname,'../sim-runtime'),jars=require('../tools/simulation/fetch-pedro.cjs').cached();
const javac=path.join(runtime,'java/bin',process.platform==='win32'?'javac.exe':'javac'),classes=path.join(runtime,'driver/classes');
const skip=!jars||![javac,classes].every(f=>fs.existsSync(f))?'build virtual hub and cache Pedro 3.0.2':false;

const robot={drivetrain:'mecanum',length:17,width:17,driveRpm:312};
const tuning={maxForward:86,maxStrafe:69,forwardDeceleration:83,strafeDeceleration:68,linearBrakeForward:.09,linearBrakeStrafe:.04,
  quadraticBrakeForward:.0017,quadraticBrakeStrafe:.0023,headingBrakeLinear:.06,headingBrakeQuadratic:.0048,headingP:3.95,translationalP:.3,translationalSmall:.1};
const project=localization=>({controller:'ftc',setupId:'test',robot:structuredClone(robot),sensors:{localization},calibration:{chassis:{}}});
const java=(type,fields)=>'public static '+type+' '+(type==='MecanumConfig'?'drivetrainConfig':'localizerConfig')+' = new '+type+'(c -> {\n'+
  Object.entries(fields).map(([key,value])=>'    c.'+key+'.set('+value+');').join('\n')+'\n});';
const accept=(p,type,fields,extra={})=>H.accept(p,{java:java(type,fields),confirmedRobotRun:true,
  dependency:H.dependency(p,type==='MecanumConfig'?'drivetrain':'localizer'),...extra});
const drive={
  frontLeftName:'"front_left"',frontRightName:'"front_right"',backLeftName:'"back_left"',backRightName:'"back_right"',
  frontLeftDirection:'DcMotorSimple.Direction.FORWARD',frontRightDirection:'DcMotorSimple.Direction.REVERSE',
  backLeftDirection:'DcMotorSimple.Direction.FORWARD',backRightDirection:'DcMotorSimple.Direction.REVERSE'};
const pin={name:'"pinpoint"',ticksPerUnit:'OptionalDouble.of(523.123456789)',xPodOffset:'-3.25',yPodOffset:'2.75',
  xPodDirection:'GoBildaPinpointDriver.EncoderDirection.REVERSED',yPodDirection:'GoBildaPinpointDriver.EncoderDirection.FORWARD',globalDistanceUnit:'DistanceUnit.INCH',offsetUnits:'DistanceUnit.INCH'};
const otos={name:'"sensor_otos"',linearScalar:'1.0123456789',angularScalar:'0.983456789',
  offset:'new Pose(-3.24356789, 1.777777777)',linearUnit:'DistanceUnit.INCH'};
const imu={imuName:'"imu"',imu:'new RevHubIMU(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP,\n RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))'};
const scales={forwardTicksToInches:'1.23456E-3',strafeTicksToInches:'2.45678E-3'};
const two={xPodName:'"front_left"',yPodName:'"front_right"',...imu,...scales,
  xPodOffset:'-3.444444444',yPodOffset:'2.122222222',xPodDirection:'Encoder.REVERSE',yPodDirection:'Encoder.FORWARD'};
const three={leftEncoderName:'"front_left"',rightEncoderName:'"front_right"',strafeEncoderName:'"back_left"',...scales,
  leftPodY:'4.125',rightPodY:'-3.875',strafePodX:'-2.345',turnTicksToRadians:'4.67891E-4',
  leftEncoderDirection:'Encoder.REVERSE',rightEncoderDirection:'Encoder.FORWARD',strafeEncoderDirection:'Encoder.REVERSE'};

test('AutoTune Java uses an allowlist and physical confirmations before keeping hardware results',()=>{
  const p=project('fused');
  assert.throws(()=>accept(p,'MecanumConfig',drive,{simulated:true}),/physical robot/);
  assert.throws(()=>accept(p,'MecanumConfig',{...drive,frontLeftName:'"front_right"'}),/full Java tab/);
  assert.throws(()=>accept(p,'MecanumConfig',{...drive,frontLeftName:'"unrelated"'}),/hardware names/);
  assert.throws(()=>accept(p,'MecanumConfig',{...drive,frontLeftName:'System.getenv("motor")'}),/full Java tab/);
  assert.throws(()=>H.parse(java('PinpointConfig',pin).replace('});','c.xPodOffset.set(5.0); });')),/full Java tab/);
  assert.throws(()=>H.parse(java('PinpointConfig',pin)+'\nSystem.exit(0);'),/full Java tab/);
  assert.throws(()=>H.parse(java('PinpointConfig',{...pin,offsetUnits:'DistanceUnit.FEET'})),/full Java tab/);
  assert.throws(()=>H.parse(java('PinpointConfig',{...pin,ticksPerUnit:'OptionalDouble.of(1e900)'})),/full Java tab/);
  assert.throws(()=>H.parse(java('OTOSConfig',{...otos,angularScalar:'1.128'})),/full Java tab/);
  assert.throws(()=>H.parse(java('OctoQuadConfig',{})),/OctoQuadFTC.*Quickstart v3.0.2/);
  assert.throws(()=>accept(project('gyro'),'PinpointConfig',pin),/hardware names/);
  assert.deepEqual(H.measured(p),{drivetrain:null,localizer:null});
});

test('hardware results retain precision through profile save, invalidate independently, and undo',()=>{
  const p=project('fused');
  const first=accept(p,'PinpointConfig',pin);
  accept(p,'MecanumConfig',drive);
  const next=accept(p,'PinpointConfig',{...pin,xPodOffset:'-5.123456789'});
  assert.equal(H.measured(p).localizer.fields.xPodOffset,-5.123456789);
  p.calibration=T.sanitize(JSON.parse(JSON.stringify(p.calibration)));
  assert.deepEqual(H.measured(p).localizer,next);
  assert.ok(H.undo(p,'localizer'));
  assert.deepEqual(H.measured(p).localizer,first);
  p.robot.devices={pinpoint:{name:'spare_pinpoint'}};
  assert.equal(H.measured(p).localizer,null);
  assert.ok(H.measured(p).drivetrain);
  assert.throws(()=>accept(p,'PinpointConfig',pin,{dependency:first.dependency}),/setup changed/);
  const raw=project('odometry');
  assert.throws(()=>accept(raw,'TwoWheelConfig',{...two,xPodName:'"par"'}),/encoder ports/);
  accept(raw,'TwoWheelConfig',two);
  assert.equal(H.measured(raw).localizer.fields.xPodName,'front_left');
  raw.robot.devices={frontLeft:{name:'different_motor'}};
  assert.equal(H.measured(raw).localizer,null);
});

test('stock hardware results reach the route export with the same signs, names, and units',()=>{
  const fixtures=[
    ['fused','PinpointConfig',pin,/c\.ticksPerUnit\.set\(java\.util\.OptionalDouble\.of\(523\.123456789\)\)/],
    ['optical','OTOSConfig',otos,/new Pose\(-3\.24356789, 1\.777777777\)/],
    ['odometry','TwoWheelConfig',two,/c\.xPodName\.set\("front_left"\)/],
    ['odometry3','ThreeWheelConfig',three,/new ThreeWheelLocalizer\(h, localizer\(\)\)/],
    ['odometry3','ThreeWheelIMUConfig',{...three,...imu},/new ThreeWheelIMULocalizer\(h, localizer\(\)\)/],
  ];
  for(const [loc,type,fields,expect] of fixtures){
    const p=project(loc);
    accept(p,'MecanumConfig',drive);
    accept(p,type,fields);
    const src=P.starterConstants({hardware:F.hardware(p.robot,loc),tuning,measuredHardware:H.measured(p)});
    assert.match(src,expect);
    assert.match(src,/c\.frontLeftDirection\.set\(DcMotorSimple\.Direction\.FORWARD\)/);
    assert.match(src,/Localizer settings came from the completed Pedro hardware procedure/);
  }
  const stock={...pin,podType:'GoBildaPinpointDriver.GoBildaOdometryPods.goBILDA_SWINGARM_POD'};
  delete stock.ticksPerUnit;
  assert.equal(H.parse(java('PinpointConfig',stock)).fields.podType,'goBILDA_SWINGARM_POD');
  assert.throws(()=>H.parse(java('PinpointConfig',{...stock,ticksPerUnit:pin.ticksPerUnit})),/full Java tab/);
});

test('generated hardware configurations compile against the installed Pedro Pathing 3.0.2 API',{skip},()=>{
  const fixtures=[['fused','Pinpoint',pin],['optical','OTOS',otos],['odometry','TwoWheel',two],
    ['odometry3','ThreeWheel',three],['odometry3','ThreeWheelIMU',{...three,...imu}]];
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-pedro-hardware-'));
  try{
    const files=fixtures.map(([loc,type,fields])=>{
      const p=project(loc),className=type+'Accepted',file=path.join(dir,className+'.java');
      accept(p,type+'Config',fields);
      fs.writeFileSync(file,P.starterConstants({hardware:F.hardware(p.robot,loc),className,tuning,measuredHardware:H.measured(p)}));
      return file;
    });
    execFileSync(javac,['--release','8','-cp',[classes,...jars].join(path.delimiter),'-d',dir,...files],{stdio:'pipe'});
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
