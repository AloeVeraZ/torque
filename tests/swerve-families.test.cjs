'use strict';
// Swerve and differential swerve as families (ui/sim-config.js FAMILIES, familyOf, keyOf): a swerve has 2, 3 or 4
// modules steered by servos or motors, a differential swerve 2, 3 or 4 modules of two motors each. Each combination is
// one drivetrain key; the keys that existed stay as they were (tests/lunala-kiwi-swerve.test.cjs for the team's own).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const C=require('../ui/sim-config.js'),H=require('../ui/sim-hardware.js'),T=require('../ui/sim-chassis-teleop.js'),K=require('../ui/sim-chassis-cal.js'),F=require('../ui/sim-ftc.js'),{swerveModules}=require('../src/sim-engine.cjs');
const near=(a,b,m,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${m}: ${a} is not ${b}`);

test('every family and option is one drivetrain key, and the keys that were there keep their combinations',()=>{
  assert.deepEqual(C.FAMILIES.map(f=>f.id),['mecanum','swerve','diffSwerve']);
  assert.deepEqual(C.FAMILIES.find(f=>f.id==='swerve').options,{modules:[2,3,4],steering:['servo']});assert.deepEqual(C.FAMILIES.find(f=>f.id==='diffSwerve').options,{modules:[2,3,4]});
  assert.deepEqual(Object.keys(C.drives).filter(C.driveOffered).sort(),['coaxSwerve','coaxSwerve2','diffSwerve','diffSwerve2','diffSwerve3','kiwiSwerve','mecanum']);
  // Motor-steered swerves still load, but are not offered.
  for(const k of ['swerve','swerve3','swerve2'])assert.equal(C.driveOffered(k),false,k);
  // Every offered drive is reached by exactly one combination.
  const reached=new Set(C.FAMILIES.flatMap(f=>f.id==='swerve'?[2,3,4].flatMap(n=>f.options.steering.map(s=>C.keyOf('swerve',{modules:n,steering:s}))):f.id==='diffSwerve'?[2,3,4].map(n=>C.keyOf('diffSwerve',{modules:n})):[f.id]));
  assert.deepEqual([...reached].sort(),Object.keys(C.drives).filter(C.driveOffered).sort());
  const want={swerve:[4,'motor'],coaxSwerve:[4,'servo'],kiwiSwerve:[3,'servo'],swerve3:[3,'motor'],swerve2:[2,'motor'],coaxSwerve2:[2,'servo']};
  for(const [key,[modules,steering]] of Object.entries(want)){assert.deepEqual(C.familyOf(key),{family:'swerve',modules,steering},key);assert.equal(C.keyOf('swerve',{modules,steering}),key);}
  for(const [key,modules] of Object.entries({diffSwerve2:2,diffSwerve3:3,diffSwerve:4})){assert.deepEqual(C.familyOf(key),{family:'diffSwerve',modules,steering:null},key);assert.equal(C.keyOf('diffSwerve',{modules}),key);}
  assert.equal(C.keyOf('tank',{motors:2}),'tank2');assert.equal(C.keyOf('tank',{motors:4}),'tank');assert.equal(C.familyOf('tank2').motors,2);
  for(const k of ['mecanum','xdrive','kiwi'])assert.equal(C.keyOf(k),k);
  assert.equal(C.keyOf('swerve'),'coaxSwerve','a swerve with nothing picked is 4 modules steered by servos');assert.equal(C.keyOf('nonsense'),'mecanum');assert.equal(C.familyOf('nonsense').family,'mecanum');
  assert.equal(C.robot({},'ftc').drivetrain,'mecanum');
  for(const key of ['tank','tank2','xdrive','kiwi','unknown'])assert.equal(C.driveOffered(key),false,key);
  for(const k of Object.keys(C.drives))assert.equal(C.robot({drivetrain:k},'ftc').drivetrain,k,k+' is kept as it is saved');});

test('a swerve is never drawn as goBILDA’s Strafer (a mecanum kit): with no CAD it is the simple footprint',()=>{
  for(const k of Object.keys(C.drives).filter(k=>['swerve','diffSwerve'].includes(C.familyOf(k).family))){
    assert.equal(C.robot({drivetrain:k},'ftc').appearance,'plain',k);assert.equal(C.robot({drivetrain:k,appearance:'strafer'},'ftc').appearance,'plain',k+' saved as the Strafer');
    assert.equal(C.robot({drivetrain:k,appearance:'custom'},'ftc').appearance,'custom',k+' keeps its own CAD');}
  assert.equal(C.robot({drivetrain:'mecanum'},'ftc').appearance,'strafer');assert.equal(C.robot({drivetrain:'mecanum',appearance:'plain'},'ftc').appearance,'plain');});

test('a saved butterfly drivetrain, which is no longer offered, loads as mecanum',()=>{
  assert.equal(C.drives.butterfly,undefined);assert.ok(!C.FAMILIES.some(f=>f.id==='butterfly'));
  assert.equal(C.robot({drivetrain:'butterfly'},'ftc').drivetrain,'mecanum');assert.equal(C.robot({drivetrain:'hdrive'},'ftc').drivetrain,'xdrive');});

test('drivePhotoKey names one photo per drivetrain and module count',()=>{
  const want={mecanum:'mech:drive:mecanum',xdrive:'mech:drive:xdrive',kiwi:'mech:drive:kiwi',tank:'mech:drive:tank-4',tank2:'mech:drive:tank-2',
    swerve:'mech:drive:swerve-4',coaxSwerve:'mech:drive:swerve-4',swerve3:'mech:drive:swerve-3',kiwiSwerve:'mech:drive:swerve-3',swerve2:'mech:drive:swerve-2',coaxSwerve2:'mech:drive:swerve-2',
    diffSwerve:'mech:drive:diffSwerve-4',diffSwerve3:'mech:drive:diffSwerve-3',diffSwerve2:'mech:drive:diffSwerve-2',nonsense:'mech:drive:mecanum'};
  for(const [k,v] of Object.entries(want))assert.equal(C.drivePhotoKey(k),v,k);
  for(const k of Object.keys(C.drives))assert.match(C.drivePhotoKey(k),/^mech:drive:/,k);});

test('each new key has its wheels, module names seen from behind, and the point it turns about',()=>{
  assert.deepEqual(C.WHEELS_OF.swerve3,['front','backLeft','backRight']);assert.deepEqual(C.WHEELS_OF.diffSwerve3,['front','backLeft','backRight']);
  assert.deepEqual(C.WHEELS_OF.swerve2,['left','right']);assert.deepEqual(C.WHEELS_OF.coaxSwerve2,['left','right']);
  assert.deepEqual(C.modulesOf('swerve3').map(m=>[m.name,m.steer]),[['Front','steerFront'],['Back left','steerBackLeft'],['Back right','steerBackRight']]);
  assert.deepEqual(C.modulesOf('coaxSwerve2').map(m=>[m.name,m.steer]),[['Left','steerLeft'],['Right','steerRight']]);
  assert.deepEqual(C.modulesOf('diffSwerve3').map(m=>[m.name,m.second]),[['Front','frontB'],['Back left','backLeftB'],['Back right','backRightB']]);
  assert.deepEqual(C.modulesOf('coaxSwerve').map(m=>m.name),['Front left','Front right','Back left','Back right']);
  const tri={front:{x:9,y:0},backLeft:{x:-3,y:7},backRight:{x:-3,y:-5}},two={left:{x:-2,y:7},right:{x:-4,y:-7}};
  for(const d of ['swerve3','diffSwerve3']){const c=C.turnCentre({drivetrain:d,wheelPos:tri});near(c.x,1,d);near(c.y,2/3,d,1e-3);assert.equal(c.words,'the centre of the three modules');}
  for(const d of ['swerve2','coaxSwerve2']){const c=C.turnCentre({drivetrain:d,wheelPos:two});near(c.x,-3,d);near(c.y,0,d);assert.equal(c.words,'the middle between the two modules');}
  assert.equal(C.turnCentre({drivetrain:'swerve3',wheelPos:{front:{x:9,y:0}}}).wheels,false,'until every module is placed, the chassis centre');
  // Placed modules are where they were placed; until then, 2 in in from the frame's edges.
  assert.deepEqual(C.moduleLayout({drivetrain:'coaxSwerve2',length:18,width:16}),[{key:'left',x:0,y:6},{key:'right',x:0,y:-6}]);
  assert.deepEqual(C.moduleLayout({drivetrain:'swerve3',length:18,width:16,wheelPos:{front:{x:8,y:1}}})[0],{key:'front',x:8,y:1});
  // Their positions are kept: wheelPos takes every module's drive key.
  assert.deepEqual(C.robot({drivetrain:'coaxSwerve2',wheelPos:two},'ftc').wheelPos,two);});

test('Setup has a drive motor and a steering for each swerve module, and two motors for each differential module',()=>{
  const rows=d=>H.rows({robot:C.robot({drivetrain:d},'ftc'),sensors:{localization:'encoders'}}).filter(r=>r.role==='drive'||r.role==='steer').map(r=>[r.key.slice(6),r.role,r.device,r.label]);
  assert.deepEqual(rows('swerve3'),[['front','drive','motor','Front drive motor'],['steerFront','steer','motor','Front steering'],['backLeft','drive','motor','Back left drive motor'],['steerBackLeft','steer','motor','Back left steering'],['backRight','drive','motor','Back right drive motor'],['steerBackRight','steer','motor','Back right steering']]);
  assert.deepEqual(rows('coaxSwerve2'),[['left','drive','motor','Left drive motor'],['steerLeft','steer','crservo','Left steering'],['right','drive','motor','Right drive motor'],['steerRight','steer','crservo','Right steering']]);
  assert.deepEqual(rows('swerve2').map(r=>r[2]),['motor','motor','motor','motor'],'a motor-steered swerve starts with steering motors');
  assert.deepEqual(rows('diffSwerve3').map(r=>[r[0],r[3]]),[['front','Front drive, motor 1'],['frontB','Front drive, motor 2'],['backLeft','Back left drive, motor 1'],['backLeftB','Back left drive, motor 2'],['backRight','Back right drive, motor 1'],['backRightB','Back right drive, motor 2']]);
  assert.deepEqual(rows('kiwiSwerve').map(r=>r[2]),['motor','crservo','motor','crservo','motor','crservo'],'a Kiwi swerve keeps its continuous servos');
  // A model the team picks decides what the steering is, whatever the family says.
  const picked=C.robot({drivetrain:'swerve3',wiring:{devices:{'robot.steerFront':{model:'axon-max-cr'}}}},'ftc');
  assert.equal(H.rows({robot:picked,sensors:{localization:'encoders'}}).find(r=>r.key==='robot.steerFront').device,'crservo');
  // The names Setup keeps for the new devices.
  assert.deepEqual(C.robot({drivetrain:'coaxSwerve2',devices:{steerLeft:{name:'lS'},frontB:{name:'fB',reversed:true}}},'ftc').devices,{steerLeft:{name:'lS'},frontB:{name:'fB',reversed:true}});
  // Calibrate's chassis: its drive motors by module, and the steps a swerve has.
  assert.deepEqual(K.driveKeys('swerve2'),['left','right']);assert.deepEqual(K.driveKeys('diffSwerve3'),['front','frontB','backLeft','backLeftB','backRight','backRightB']);
  const ch=K.chassisOf({robot:C.robot({drivetrain:'swerve3'},'ftc'),sensors:{localization:'encoders'}},C);assert.equal(ch.swerve,true);
  assert.deepEqual(K.podsOf(ch,[{key:'robot.steerFront',servo:'sf',name:'ef'},{key:'robot.steerBackLeft',servo:'sl',name:'el'},{key:'robot.steerBackRight',servo:'sr',name:'er'}]).map(q=>[q.label,q.steer.servo]),[['Front','sf'],['Back left','sl'],['Back right','sr']]);
  assert.deepEqual(K.togetherMoves(ch).map(m=>m.deg),[0,0,90,-90]);});

test('the simulator points 2 and 3 modules where the robot moves them, the shortest way',()=>{
  const two=C.moduleLayout({drivetrain:'coaxSwerve2',length:20,width:20}),tri=C.moduleLayout({drivetrain:'kiwiSwerve',length:20,width:20});
  // Forward: every module straight ahead at the robot's speed.
  for(const m of swerveModules(tri,30,0,0)){near(m.angle,0,m.key);near(m.speed,30,m.key);}
  // Sideways to the left: a quarter turn left.
  for(const m of swerveModules(two,0,20,0)){near(m.angle,Math.PI/2,m.key);near(m.speed,20,m.key);}
  // Turning on the spot, counterclockwise: two modules across the middle roll forward and back pointing straight (the
  // right one forward, the left one backward); three point across their spoke.
  const spin2=swerveModules(two,0,0,1);near(spin2[0].angle,0,'left');near(spin2[0].speed,-8,'left');near(spin2[1].angle,0,'right');near(spin2[1].speed,8,'right');
  const spin3=swerveModules(tri,0,0,1),[f,bl,br]=spin3;near(f.angle,Math.PI/2,'front points left');near(f.speed,8,'front');
  for(const m of spin3){const r=Math.hypot(m.x,m.y);near(Math.abs(m.speed),r,m.key);near(Math.cos(m.angle)*m.x+Math.sin(m.angle)*m.y,0,m.key+' points across its spoke');}
  near(Math.abs(bl.speed),Math.abs(br.speed),'the back two alike');
  // Driving backward from straight: modules stay pointing forward and roll backward; stopped, they keep their angle.
  for(const m of swerveModules(tri,-10,0,0,[0,0,0])){near(m.angle,0,m.key);near(m.speed,-10,m.key);}
  assert.deepEqual(swerveModules(two,0,0,0,[.5,-.25]).map(m=>[m.angle,m.speed]),[[.5,0],[-.25,0]]);});

test('the simulator runs every new key and reports one angle per module',{skip:!fs.existsSync(path.join(__dirname,'../sim-runtime/torque-physics.cjs'))&&'run node tools/simulation/build.cjs first'},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs');
  for(const [d,n] of [['swerve2',2],['coaxSwerve2',2],['swerve3',3],['diffSwerve3',3],['kiwiSwerve',3],['coaxSwerve',4]]){const e=new SimEngine({workDir:fs.mkdtempSync(path.join(os.tmpdir(),'deck-swerve-')),now:()=>0});
    try{const info=await e.load({field:'empty',start:{x:40,y:40,heading:0},robot:{drivetrain:d,length:18,width:18},sensors:{localization:'ideal'},zones:[]});assert.equal(info.robot.drivetrain,d);
      e.manual({x:-1,y:0,turn:0});e.step(70);const f=e.frame();assert.equal(f.modules.length,n,d);if(n<4)for(const a of f.modules)near(a,Math.PI/2,d+' slides to the left',.05);
      assert.ok(Math.hypot(f.truth.x-40,f.truth.y-40)>1,d+' moves');}finally{e.dispose();}}});

// Three modules a motor steers each: the TeleOp drives the steering through DcMotor, on brake, with the same loop.
const pod=(drive,x,y,more={})=>({label:drive,drive,reversed:false,servo:drive+'S',encoder:drive+'E',x,y,zero:1.2,encoderSign:1,servoSign:1,gain:8,leadP:.1,leadN:.1,creepP:.12,creepN:.12,creepSpeedP:40,creepSpeedN:40,slope:1500,top:400,pushP:80,pushN:80,zone:8,ease:1,still:12,lag:.14,volts:3.3,motor:true,...more});
const motor3={kind:'swerve',tolerance:.9,robot:{hubLogo:'up',hubUsb:'forward'},imu:{name:'imu',scale:1},config:'swerve3',date:'2026-11-27',pods:[pod('front',8,0),pod('backLeft',-8,8),pod('backRight',-8,-8,{reversed:true})]};
test('a 3-module swerve a motor steers gets its TeleOp: steering motors on brake, driven by the same loop',t=>{
  const s=T.teleopOf(motor3).source;
  for(const part of [/static final String\[\] DRIVE = \{"front", "backLeft", "backRight"\}, STEER = \{"frontS", "backLeftS", "backRightS"\}, ENCODER = \{"frontE", "backLeftE", "backRightE"\};/,/DcMotor\[\] steer = new DcMotor\[n\];/,/steer\[i\] = hardwareMap\.get\(DcMotor\.class, STEER\[i\]\);/,
    /steer\[i\]\.setZeroPowerBehavior\(DcMotor\.ZeroPowerBehavior\.BRAKE\);/,/steer\[i\]\.setMode\(DcMotor\.RunMode\.RUN_WITHOUT_ENCODER\);/,/static final double\[\] POD_X = \{8\.0, -8\.0, -8\.0\}, POD_Y = \{0\.0, 8\.0, -8\.0\};/,/Calibrate tunes continuous servos only/,/static final class Steer \{/,/steer\[i\]\.setPower\(/])assert.match(s,part);
  assert.doesNotMatch(s,/CRServo/,'no continuous servo anywhere');assert.equal(s.split('{').length,s.split('}').length,'braces balance');
  // A servo-steered swerve is written as it was.
  const servo=T.teleopOf({...motor3,pods:motor3.pods.map(({motor,...p})=>p)}).source;assert.match(servo,/CRServo\[\] steer = new CRServo\[n\];/);assert.doesNotMatch(servo,/Calibrate tunes continuous servos only/);
  // The steering arithmetic is the one a servo swerve has: pods turned the same way for the same stick.
  const out=T.swerveDrive(motor3.pods,[0,0,0],[0,0,0],{forward:0,left:1,turn:0});assert.deepEqual(out.map(x=>[x.target,x.flipped]),[[90,false],[90,false],[90,false]]);
  // Its autonomous too.
  const robot={...C.robot({drivetrain:'swerve3'},'ftc'),length:18,width:18},h=F.hardware(robot,'encoders',motor3);assert.equal(h.drive.steered.steerType,'DcMotor');
  const P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),start={x:24,y:24,heading:0},layout={name:'M',field:'empty',width:144,height:144,start,zones:[]},route=P.plan({start,zones:[],pins:[{x:60,y:24}],style:'sharp',clearance:1},{front:9,rear:9,half:9});
  const auto=F.onBotJava({route,layout,tuning:{},robot,localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon}),swerve:motor3,autoName:'M'}).source;
  assert.match(auto,/private final DcMotor\[\] steer = new DcMotor\[3\];/);assert.match(auto,/steer\[i\] = map\.get\(DcMotor\.class, STEER\[i\]\); steer\[i\]\.setMode/);assert.match(auto,/for\(DcMotor s:steer\)s\.setPower\(0\);/);
  const root=path.join(__dirname,'..'),javac=path.join(root,'sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac'),stubs=path.join(root,'tools/simulation/java');
  if(!fs.existsSync(javac)||!fs.existsSync(stubs))return t.diagnostic('the simulator’s JDK is not built here: not compiled');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-motor-swerve-')),file=path.join(dir,'TorqueChassis.java');fs.writeFileSync(file,s);
  try{execFileSync(javac,['-nowarn','-proc:none','-sourcepath',stubs,'-d',path.join(dir,'out'),file],{stdio:'pipe'});}catch(e){assert.fail('it does not compile:\n'+String(e.stderr||e.message).slice(0,1500));}finally{fs.rmSync(dir,{recursive:true,force:true});}});

test('a differential swerve of any count gets no TeleOp yet, and says why',()=>{
  for(const kind of ['diffSwerve2','diffSwerve3','diffSwerve'])assert.match(T.teleopOf({kind,motors:[]}).error,/differential swerve’s TeleOp and autonomous from what Calibrate → Robot → Chassis tuning measures/);});

test('Calibrate drives a steering motor as a motor: it stops it with M, skips the servo tuner and needs only the turns',()=>{
  // Calibrate's page as the app runs it, in this test's own process.
  const L=require('../ui/sim-links.js');Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H,DeckChassisTeleop:T,DeckLinks:L,DeckSimFtc:F});
  vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});const KC=globalThis.DeckChassisCal;
  const abs=(id,key,port)=>({id,model:'analog-absolute',for:'robot.'+key,use:'position',hub:'control',port,name:key+'E'});
  const robot=C.robot({drivetrain:'swerve3',wiring:{devices:{},sensors:[abs('a','steerFront',0),abs('b','steerBackLeft',1),abs('c','steerBackRight',2)]}},'ftc');
  const project={controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{chassis:{steer:{zero:{steerFrontE:1,steerBackLeftE:1,steerBackRightE:1}},pods:{front:{drive:true,left:true,right:true},backLeft:{drive:true,left:true,right:true},backRight:{drive:true,left:true,right:true}}}},mechanisms:{enabled:false}};
  const rows=H.rows(project),steerEncoders=()=>rows.filter(r=>r.role==='steer').map(r=>{const e=rows.find(x=>x.role==='sensor'&&x.for===r.key);return {key:r.key,label:r.label,servo:r.name,name:e.name,volts:3.3};});
  const sent=[],cal=KC.create({box:null,debug:{running:()=>true,send:l=>sent.push(l),values:()=>({})},project:()=>project,save(){},C,devices:()=>({actuators:[],sensors:[]}),steerEncoders});
  const input=cal.teleopInput();assert.equal(input.kind,'swerve');assert.deepEqual(input.pods.map(p=>[p.label,p.servo,!!p.motor]),[['Front','steer_front',true],['Back left','steer_back_left',true],['Back right','steer_back_right',true]]);
  assert.ok(!T.teleopOf(input).error,'turned both ways and zeroed: its TeleOp is written');assert.match(T.teleopOf(input).source,/DcMotor\.class, STEER/);
  assert.equal(cal.needsImu(),false,'IMU tuning is not for a swerve');
  const src=fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8');assert.match(src,/const still=st=>send\(`\$\{st\.motor\?'M':'C'\}\\t\$\{st\.servo\}\\t0`\);/);
  assert.match(src,/\(q\.steer\.motor\|\|tuned\(x\)\)&&!!x\.left&&!!x\.right/,'a motor-steered pod is ready once it turned both ways');});

test('Export leaves out a steering tune measured on the simulated robot: that pod gets what a pod not tuned yet gets',()=>{
  const L=require('../ui/sim-links.js');Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H,DeckChassisTeleop:T,DeckLinks:L,DeckSimFtc:F});
  if(!globalThis.DeckChassisCal?.create)vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});const KC=globalThis.DeckChassisCal;
  const abs=(id,key,port)=>({id,model:'analog-absolute',for:'robot.'+key,use:'position',hub:'control',port,name:key+'E'});
  const robot=C.robot({drivetrain:'swerve3',wiring:{devices:{},sensors:[abs('a','steerFront',0),abs('b','steerBackLeft',1),abs('c','steerBackRight',2)]}},'ftc');
  const tune={v:6,kP:77,leadP:.083,leadN:.071,cP:.115,cN:.085,vP:.3,vN:.4,slope:19,vmax:4.4,rP:1.1,rN:.65,zone:.0733,ease:.0092,still:.11,lag:.14,g:1};
  const frontOf=pid=>{const project={controller:'ftc',robot,sensors:{localization:'encoders'},mechanisms:{enabled:false},
      calibration:{chassis:{steer:{zero:{steerFrontE:1,steerBackLeftE:1,steerBackRightE:1}},pods:{front:{drive:true,left:true,right:true,...(pid?{pid}:{})},backLeft:{drive:true,left:true,right:true},backRight:{drive:true,left:true,right:true}}}}};
    const rows=H.rows(project),steerEncoders=()=>rows.filter(r=>r.role==='steer').map(r=>{const e=rows.find(x=>x.role==='sensor'&&x.for===r.key);return {key:r.key,label:r.label,servo:r.name,name:e.name,volts:3.3};});
    return KC.create({box:null,debug:{running:()=>true,send(){},values:()=>({})},project:()=>project,save(){},C,devices:()=>({actuators:[],sensors:[]}),steerEncoders}).teleopInput().pods.find(p=>p.label==='Front');};
  assert.equal(frontOf(tune).gain,77,'a tune measured on the robot goes to its TeleOp');
  const untuned=frontOf(null),fromSim=frontOf({...tune,sim:true});
  assert.notEqual(fromSim.gain,77,'one measured on the simulated robot does not');
  for(const k of ['gain','leadP','leadN','creepP','creepN','top','pushP','pushN'])assert.equal(fromSim[k],untuned[k],k+': the numbers a pod not tuned yet gets');
});
