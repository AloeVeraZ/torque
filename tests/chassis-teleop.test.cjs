'use strict';
// The chassis TeleOp Calibrate writes (ui/sim-chassis-teleop.js): one OnBot Java file from what was checked on the robot,
// with the controller mapping the team picked. Where the simulator's JDK and FTC stand-ins are built, each kind is compiled.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const T=require('../ui/sim-chassis-teleop.js');
const pod=(drive,x,y,more={})=>({label:drive,drive,reversed:false,servo:drive+'S',encoder:drive+'E',x,y,zero:1.2,encoderSign:1,servoSign:-1,gain:40,leadP:.083,leadN:.071,creepP:.115,creepN:.085,creepSpeedP:30,creepSpeedN:45,slope:2000,top:480,pushP:110,pushN:65,zone:8,ease:1,still:12,lag:.14,volts:3.3,...more});
const kiwi={kind:'swerve',tolerance:.9,robot:{hubLogo:'up',hubUsb:'forward'},imu:{name:'imu',scale:1.00123},config:'swerve',date:'2026-11-10',pods:[pod('frontPod',8.5,0,{zero:3.214}),pod('leftPod',-8.5,8.5,{reversed:true}),pod('rightPod',-8.5,-8.5,{encoderSign:-1})]};
const mecanum={kind:'mecanum',robot:{},imu:{name:'imu',scale:1},motors:[{key:'frontLeft',name:'leftFront'},{key:'frontRight',name:'rightFront',reversed:true},{key:'backLeft',name:'leftBack'},{key:'backRight',name:'rightBack',reversed:true}]};
const tank={kind:'tank',robot:{},motors:[{key:'left',name:'left'},{key:'right',name:'right',reversed:true}]};

test('a swerve’s TeleOp carries each pod as calibrated, with no package so every Robot Controller loads it',()=>{
  const t=T.teleopOf(kiwi);assert.equal(t.file,'TorqueChassis.java');assert.equal(t.opMode,'Torque Chassis');const s=t.source;
  assert.doesNotMatch(s,/^package /m,'a packaged OnBot class crash-loops some Robot Controller builds');assert.match(s,/@TeleOp\(name = "Torque Chassis", group = "Torque"\)\npublic class TorqueChassis extends LinearOpMode \{/);
  assert.match(s,/DRIVE = \{"frontPod", "leftPod", "rightPod"\}, STEER = \{"frontPodS", "leftPodS", "rightPodS"\}, ENCODER = \{"frontPodE", "leftPodE", "rightPodE"\};/);
  assert.match(s,/DRIVE_REVERSED = \{false, true, false\};/);assert.match(s,/POD_X = \{8\.5, -8\.5, -8\.5\}, POD_Y = \{0\.0, 8\.5, -8\.5\};/);assert.match(s,/ZERO_VOLTS = \{3\.214, 1\.2, 1\.2\};/);
  assert.match(s,/ENCODER_SIGN = \{1, 1, -1\}, SERVO_SIGN = \{-1, -1, -1\};/);assert.match(s,/GAIN = \{40\.0, 40\.0, 40\.0\}, LEAD_P_SECONDS = \{0\.083, 0\.083, 0\.083\}, LEAD_N_SECONDS = \{0\.071, 0\.071, 0\.071\};/);
  assert.match(s,/CREEP_P = \{0\.115, 0\.115, 0\.115\}, CREEP_N = \{0\.085, 0\.085, 0\.085\}, CREEP_P_DEGREES_A_SECOND = \{30\.0, 30\.0, 30\.0\}, CREEP_N_DEGREES_A_SECOND = \{45\.0, 45\.0, 45\.0\};/);
  assert.match(s,/DEGREES_A_SECOND_PER_POWER = \{2000\.0, 2000\.0, 2000\.0\}, TOP_DEGREES_A_SECOND = \{480\.0, 480\.0, 480\.0\};/);assert.match(s,/PUSH_P_DEGREES_A_SECOND = \{110\.0, 110\.0, 110\.0\}, PUSH_N_DEGREES_A_SECOND = \{65\.0, 65\.0, 65\.0\}, ZONE_DEGREES = \{8\.0, 8\.0, 8\.0\}, EASE_DEGREES = \{1\.0, 1\.0, 1\.0\};/);
  // Each pod's own loop as it was tuned, given the servo's sign, stepped every loop with the time that really passed, on one bulk read a loop.
  assert.match(s,/static final class Steer \{/);assert.match(s,/loop\[i\] = new Steer\(SERVO_SIGN\[i\], GAIN\[i\], LEAD_P_SECONDS\[i\], LEAD_N_SECONDS\[i\], CREEP_P\[i\], CREEP_N\[i\], CREEP_P_DEGREES_A_SECOND\[i\], CREEP_N_DEGREES_A_SECOND\[i\], DEGREES_A_SECOND_PER_POWER\[i\], TOP_DEGREES_A_SECOND\[i\], PUSH_P_DEGREES_A_SECOND\[i\], PUSH_N_DEGREES_A_SECOND\[i\], ZONE_DEGREES\[i\], EASE_DEGREES\[i\], STILL_DEGREES_A_SECOND\[i\], PUSH_WAIT_SECONDS\[i\], TOLERANCE_DEGREES\);/);
  assert.match(s,/double power = steerPower\[i\] = loop\[i\]\.step\(error, angle, dt\);/);assert.match(s,/hub\.setBulkCachingMode\(LynxModule\.BulkCachingMode\.MANUAL\);/);assert.match(s,/for \(LynxModule hub : hubs\) hub\.clearBulkCache\(\);/);
  assert.match(s,/TOLERANCE_DEGREES = 0\.9, IMU_SCALE = 1\.00123;/);assert.match(s,/LogoFacingDirection\.UP, RevHubOrientationOnRobot\.UsbFacingDirection\.FORWARD/);
  // The short way round: past a quarter turn the wheel runs backwards instead (at a quarter turn, the way that leaves the pod forward or left).
  assert.match(s,/boolean flip = Math\.abs\(error\) > 95;/);assert.match(s,/if \(flip\) \{ error -= Math\.signum\(error\) \* 180; wheel = -wheel; \}/);
  assert.equal(s.split('{').length,s.split('}').length,'braces balance');
  assert.match(T.teleopOf({...kiwi,pods:[pod('frontPod',8,0,{zero:undefined})]}).error,/Point the wheels straight first in Calibrate → Robot → Chassis tuning.*frontPod/);
  assert.match(T.teleopOf({kind:'kiwi',motors:[{key:'front',name:'f'}]}).error,/needs 3 drive motors, but Setup has 1/);
  assert.match(T.teleopOf({kind:'diffSwerve',motors:[]}).error,/writes a differential swerve’s TeleOp and autonomous from what Calibrate → Robot → Chassis tuning measures on the robot\. Run Chassis tuning first\./);});

// Pods a position servo steers (no encoder on the module's output shaft): sent to positions, kept inside the servo's travel.
const spod=(drive,x,y,more={})=>({label:drive,drive,reversed:false,steer:'servo',servo:drive+'S',x,y,straight:.5,servoSense:1,range:315,speed:430,...more});
const servoKiwi={kind:'swerve',robot:{hubLogo:'up',hubUsb:'forward'},imu:{name:'imu',scale:1},config:'swerve',date:'2026-12-12',pods:[spod('frontPod',8.5,0,{straight:.48}),spod('leftPod',-8.5,8.5,{servoSense:-1,reversed:true}),spod('rightPod',-8.5,-8.5,{straight:.52})]};
test('a swerve whose pods position servos steer: its TeleOp sends each servo to a position from Calibrate’s straight and sense',()=>{
  const t=T.teleopOf(servoKiwi);assert.ok(!t.error,t.error);const s=t.source;
  assert.match(s,/import com\.qualcomm\.robotcore\.hardware\.Servo;/);assert.doesNotMatch(s,/AnalogInput|CRServo|class Steer/);
  assert.match(s,/DRIVE = \{"frontPod", "leftPod", "rightPod"\}, STEER = \{"frontPodS", "leftPodS", "rightPodS"\};/);
  assert.match(s,/STRAIGHT = \{0\.48, 0\.5, 0\.52\};/);assert.match(s,/SERVO_SENSE = \{1, -1, 1\};/);assert.match(s,/DEGREES_PER_POSITION = \{315\.0, 315\.0, 315\.0\}, SERVO_DEGREES_A_SECOND = \{430\.0, 430\.0, 430\.0\};/);
  assert.match(s,/Not measured: from the servo's maker/,'what was not measured says so');
  assert.match(s,/steer\[i\] = hardwareMap\.get\(Servo\.class, STEER\[i\]\);/);assert.match(s,/steer\[i\]\.setPosition\(positionOf\(i, sent\[i\]\)\);/);
  assert.match(s,/return Math\.max\(0, Math\.min\(1, STRAIGHT\[i\] \+ SERVO_SENSE\[i\] \* angle \/ DEGREES_PER_POSITION\[i\]\)\);/);
  assert.equal(s.split('{').length,s.split('}').length,'braces balance');
  // What is missing is said, with where to do it.
  assert.match(T.teleopOf({...servoKiwi,pods:[spod('frontPod',8,0,{straight:undefined})]}).error,/Point the wheels straight first in Calibrate → Robot → Chassis tuning\. Not done yet: frontPod\./);
  assert.match(T.teleopOf({...servoKiwi,pods:[spod('frontPod',8,0,{servoSense:undefined})]}).error,/Check the steering directions first in Calibrate → Robot → Chassis tuning\. Not done yet: frontPod\./);
  assert.match(T.teleopOf({...servoKiwi,pods:[spod('frontPod',8,0,{range:undefined})]}).error,/Pick each one’s model in Setup → Configure/);
  assert.match(T.teleopOf({...servoKiwi,pods:[spod('frontPod',8,0,{range:171})]}).error,/turn 171° from position 0 to 1, and a module needs at least 180°/);
  assert.match(T.teleopOf({...servoKiwi,pods:[spod('frontPod',8,0),pod('leftPod',-8,8)]}).error,/Every module has to steer the same way.*frontPod/);
  assert.match(T.teleopOf({kind:'kiwiSwerve',motors:[]}).error,/no steering it can drive/);});

test('a position servo takes the short way, reverses its wheel past a quarter turn, and never leaves its travel',()=>{
  const p=spod('p',0,0),at=(pod,want,was)=>T.servoAim(pod,want,was);
  // Straight ahead and the short way: no reversal.
  assert.deepEqual(at(p,0,0),{angle:0,position:.5,wheel:1});const l=at(p,30,0);assert.ok(Math.abs(l.angle-30)<1e-9&&l.wheel===1&&Math.abs(l.position-(.5+30/315))<1e-9);
  // Backwards: the pod stays and the wheel reverses.
  const b=at(p,180,0);assert.equal(b.angle,0);assert.equal(b.wheel,-1);
  // A larger position turns it right on a pod with sense -1.
  assert.ok(Math.abs(at({...p,servoSense:-1},30,0).position-(.5-30/315))<1e-9);
  // Near the end of its travel (straight at 0.05 of a 315° servo: it can turn 15.75° right), 60° right is 120° left with the wheel reversed.
  const e=at({...p,straight:.05},-60,0);assert.ok(Math.abs(e.angle-120)<1e-9);assert.equal(e.wheel,-1);assert.ok(e.position>=0&&e.position<=1);
  // Every way round, from anywhere it was sent, it stays in its travel, points along the wanted line, and turns at most a quarter turn unless the travel stops it.
  for(const straight of [.05,.3,.5,.7,.95])for(let was=-15;was<=290;was+=37)for(let want=-180;want<180;want+=7){const q={...p,straight},from=Math.max(-straight*315,Math.min((1-straight)*315,was-straight*315+15));
    const r=at(q,want,from),d=((r.angle-want)%180+180)%180;assert.ok(r.position>=-1e-9&&r.position<=1+1e-9,'inside the travel');assert.ok(d<1e-6||180-d<1e-6,'along the wanted line');
    const forward=Math.abs(Math.cos((r.angle-want)*Math.PI/180)-1)<1e-6;assert.equal(r.wheel>0,forward,'the wheel reverses exactly when the pod points the other way');}});
// The TeleOp tab's picture runs the same steps: a position servo's pod near the end of its travel goes round the long way, wheel reversed.
test('the TeleOp tab’s picture of a position servo’s pod keeps it inside its travel',()=>{
  const [r]=T.swerveDrive([spod('p',8,0,{straight:.05})],[0],[0],{forward:0,left:-1,turn:0});assert.equal(r.error,90);assert.equal(r.flipped,true);
  const [q]=T.swerveDrive([spod('p',8,0,{straight:.05})],[90],[0],{forward:0,left:-1,turn:0});assert.equal(q.error,0);assert.ok(q.power<-.99,'pointing left, the wheel rolls backwards to go right');});

test('the controller is mapped the way the team picked',()=>{
  const d=T.teleopOf(mecanum).source;assert.match(d,/double forward = -gamepad1\.left_stick_y, left = -gamepad1\.left_stick_x, turn = -gamepad1\.right_stick_x;/);
  assert.match(d,/if \(gamepad1\.right_bumper\) \{ forward \*= 0\.4; left \*= 0\.4; turn \*= 0\.4; \}/);assert.match(d,/if \(gamepad1\.start\) heading = 0;/);assert.match(d,/Field centric/);
  const m=T.teleopOf({...mecanum,map:{drive:'right',turn:'triggers',slow:'none',reset:'y',field:'no'}}).source;
  assert.match(m,/forward = -gamepad1\.right_stick_y, left = -gamepad1\.right_stick_x, turn = gamepad1\.left_trigger - gamepad1\.right_trigger;/);assert.doesNotMatch(m,/0\.4/);assert.match(m,/if \(gamepad1\.y\) heading = 0;/);assert.doesNotMatch(m,/Field centric/);
  // Driving and turning cannot both be the same stick's left and right; a choice not on the list is the default.
  assert.deepEqual(T.mapOf({drive:'right',turn:'right',slow:'x'}),{drive:'right',turn:'left',spin:'none',lock:'none',slow:'right_bumper',reset:'start',field:'yes'});
  // Mecanum: forward, left and a turn to the left, wheel by wheel. Tank: a side each, never field centric.
  assert.match(d,/double\[\] power = \{forward - left - turn, forward \+ left \+ turn, forward \+ left - turn, forward - left \+ turn\};/);assert.match(d,/DRIVE_REVERSED = \{false, true, false, true\};/);
  const k=T.teleopOf(tank).source;assert.match(k,/double\[\] power = \{forward - turn, forward \+ turn\};/);assert.doesNotMatch(k,/Field centric/);});

test('each kind compiles against the FTC SDK stand-ins',t=>{
  const root=path.join(__dirname,'..'),javac=path.join(root,'sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac'),stubs=path.join(root,'tools/simulation/java');
  if(!fs.existsSync(javac)||!fs.existsSync(stubs))return t.skip('the simulator’s JDK is not built here');
  const HM=require('../ui/sim-hub-mount.js'),tilted={code:'',...HM.javaOf({logo:'up',usb:'forward',off:30,quaternion:{w:.965926,x:.258819,y:0,z:0}})};
  assert.ok(T.teleopOf({...kiwi,imu:{name:'imu',scale:1,mount:tilted}}).source.includes('imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(new Quaternion(0.965926f, 0.258819f, 0f, 0f, 0))));'),'a hub that is not square is given as its exact angle');
  for(const [name,o] of [['swerve',kiwi],['swerve on a tilted hub',{...kiwi,imu:{name:'imu',scale:1,mount:tilted}}],['mecanum on a tilted hub',{...mecanum,imu:{name:'imu',scale:1,mount:tilted}}],['mecanum',mecanum],['swerve on position servos',servoKiwi],['swerve on position servos with a lock',{...servoKiwi,map:{lock:'x',spin:'bumpers'}}],['mecanum mapped',{...mecanum,map:{drive:'right',turn:'triggers',slow:'left_bumper',reset:'dpad_up',field:'no'}}],['tank',tank]]){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-chassis-')),file=path.join(dir,'TorqueChassis.java');fs.writeFileSync(file,T.teleopOf(o).source);
    try{execFileSync(javac,['-nowarn','-proc:none','-sourcepath',stubs,'-d',path.join(dir,'out'),file],{stdio:'pipe'});}catch(e){assert.fail(`${name} does not compile:\n${String(e.stderr||e.message).slice(0,1500)}`);}
    finally{fs.rmSync(dir,{recursive:true,force:true});}}});

// What the follower on the robot does too: its turn feedback is held under a power that falls with what is left to turn.
test('the follower’s turn feedback is held under a power that falls with what is left to turn',()=>{
  assert.match(require('../ui/sim-follower-source.js'),/double turnCap=Math\.max\(\.08,Math\.min\(1,\.05\+\.4\*Math\.sqrt\(Math\.abs\(headingError\)\)\)\);turn=clamp\(turn,-turnCap,turnCap\);/);});

// The IMU turn test in Calibrate → Mechanisms is the U line's test job: Torque Debug turns the robot, nothing is sent to it.
test('the IMU turn test runs in Torque Debug: the U line’s test job, by the numbers the code turns by, to the angles TorqueDebug turns to',()=>{
  const motors=[{name:'fl',power:-1},{name:'fr',power:1}],t=T.turnLineOf({job:'test',id:3,tolerance:1.5,turn:{top:.6,least:.08,slowFrom:70,brake:.0017,lag:.012},heading:{kind:'hub',name:'imu'},mount:{logo:'up',usb:'forward'},scale:-1.02,motors});
  assert.equal(t.job,'test');assert.equal(t.line.split('\t').slice(0,12).join(' '),'U test 3 1.5 0.6 0.08 70 0.0017 0.012 imu:imu L:UP:FORWARD -1.02');
  const java=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueDebug.java'),'utf8'),angles=/static final double\[\] TEST_ANGLES = \{([^}]*)\};/.exec(java)[1].split(',').map(Number);
  assert.deepEqual(angles,T.TURN_TEST.angles,'the angles the IMU turn test names are the ones the robot turns to');
  assert.equal(T.turnTestOf,undefined,'no turn test op mode is written');});

test('IMU tuning: one line to Torque Debug, which runs it on the robot, and the result it sends back',()=>{
  const motors=[{name:'fl',power:-1},{name:'fr',power:1},{name:'bl',power:-1},{name:'br',power:1}];
  const std=T.turnLineOf({job:'tune',id:7,tolerance:2,heading:{kind:'hub',name:'imu'},mount:{logo:'up',usb:'forward'},scale:-1,motors});
  assert.equal(std.line,['U','tune','7','2','0.25','0.07','60','0.002','0.02','imu:imu','L:UP:FORWARD','-1','fl','-1','fr','1','bl','-1','br','1'].join('\t'));
  const chk=T.turnLineOf({job:'check',id:8,tolerance:1.5,turn:{top:.6,least:.08,slowFrom:70,brake:.0017,lag:.012},heading:{kind:'pinpoint',name:'GBPP'},mount:{quaternion:{w:.7071068,x:0,y:.7071068,z:0}},motors});
  assert.equal(chk.line.split('\t').slice(0,12).join(' '),'U check 8 1.5 0.6 0.08 70 0.0017 0.012 pin:GBPP Q:0.707107:0:0.707107:0 1');
  assert.equal(T.turnLineOf({motors,tolerance:99}).tolerance,10);assert.equal(T.turnLineOf({motors,job:'nonsense'}).job,'tune');assert.match(T.turnLineOf({motors:[]}).error,/do not steer/);
  // What it sends back: the most power that was good (a tuning goes up from its Turn power until a power misses).
  const round=(power,seconds,ok,worst=1)=>({power,rate:200,coast:12,slowFrom:80,brake:.0017,worst,over:2,seconds,ok}),res=(mode,rounds)=>JSON.stringify({v:2,mode,backwards:false,least:.07,tolerance:2,repeats:3,problem:'',rounds});
  assert.equal(T.turnResultOf(res('standard',[round(.5,2.2,true),round(.55,1.9,true),round(.6,1.95,true),round(.65,1.8,false)])).best.power,.6);
  assert.equal(T.turnResultOf(res('standard',[round(.5,2,true,1.5),round(.55,2.01,true,.9)])).best.power,.55,'the most power that landed');
  assert.equal(T.turnResultOf(res('aggressive',[round(.75,1.5,true),round(.8,1.4,true),round(.85,1.45,false),round(.9,1.3,true)])).best.power,.9);
  assert.equal(T.turnResultOf(res('aggressive',[round(.75,1.5,false)])).best,null);assert.equal(T.turnResultOf('not json'),null);assert.equal(T.turnResultOf(null),null);});

// Names come from the team's own robot configuration and mechanism list: whatever they typed, the file must still build.
test('names with a line break, a backslash-u or two mechanisms that read alike still give a TeleOp that compiles',t=>{
  const mechanisms=[{label:'Claw',kind:'servo',device:'claw',mode:'flip',a:'a',posA:.2,posB:.8},{label:'Claw on',kind:'motor',device:'claw\\up "2"',mode:'toggle',a:'b',power:1},{label:'lift\\up\nand down',kind:'motor',device:'lift',mode:'hold',a:'x',b:'y',power:.5}];
  const o={...mecanum,config:'comp\\ubot\n"final" */',mechanisms},s=T.teleopOf(o).source;
  assert.doesNotMatch(s,/(?<!\\)\\u(?![0-9a-fA-F]{4})/,'no backslash-u the compiler would read as a broken character');
  assert.match(s,/boolean clawOn = false, clawWas = false;/);assert.match(s,/boolean clawOnBOn = false, clawOnBWas = false;/,'the second is renamed: its own name was the first one’s variable');
  assert.ok(s.includes('hardwareMap.get(DcMotor.class, "claw\\\\up \\"2\\"")'),'the device name reaches the robot as it was typed');
  const root=path.join(__dirname,'..'),javac=path.join(root,'sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac'),stubs=path.join(root,'tools/simulation/java');
  if(!fs.existsSync(javac)||!fs.existsSync(stubs))return t.skip('the simulator’s JDK is not built here');
  for(const [name,x] of [['TeleOp',T.teleopOf(o)]]){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-chassis-')),file=path.join(dir,path.basename(x.file));fs.writeFileSync(file,x.source);
    try{execFileSync(javac,['-nowarn','-proc:none','-sourcepath',stubs,'-d',path.join(dir,'out'),file],{stdio:'pipe'});}catch(e){assert.fail(`${name} does not compile:\n${String(e.stderr||e.message).slice(0,1500)}`);}
    finally{fs.rmSync(dir,{recursive:true,force:true});}}});

// The generated lines that turn the IMU's yaw into the heading, run as they stand with an IMU and a controller:
// each call is one loop and gives the heading the sticks are turned by.
function headingOf(source){
  const pi=Math.PI,AngleUnit={RADIANS:0,normalizeRadians:x=>{while(x>=pi)x-=2*pi;while(x<-pi)x+=2*pi;return x;}},js=s=>s.replace(/\bdouble /g,'let ');
  const before=source.split('imu.resetYaw();\n')[1].split('while (opModeIsActive())')[0].split('\n').filter(l=>/heading|lastYaw/.test(l)).join('\n');
  const loop=source.split('while (opModeIsActive())')[1].split('\n').filter(l=>/yaw|heading = /i.test(l)).join('\n');
  const scale=+/IMU_SCALE = ([\d.]+);/.exec(source)[1];
  return new Function('AngleUnit','IMU_SCALE','imu','gamepad1',`${js(before)}
    return ()=>{${js(loop)}return heading;};`).bind(null,AngleUnit,scale);}

test('the heading a stick is turned by keeps the IMU’s correction for any number of turns, and is the IMU’s own when there is none',()=>{
  const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x)),differential={...kiwi,pods:kiwi.pods.map(p=>({...p,second:p.drive+'B',span:3.3,sense:1,diffSteer:1,diffDrive:1,tune:{ticksPerDeg:10,tickSign:1,kP:.01,kS:.05,maxPower:.5,tolDeg:2}}))};
  for(const [name,o] of [['mecanum',mecanum],['tank',tank],['swerve',kiwi],['swerve on position servos',servoKiwi],['differential swerve',differential]])for(const scale of [1,1.03,.97])for(const way of [1,-1]){
    const made=T.teleopOf({...o,imu:{name:'imu',scale}});assert.ok(made.source,made.error);
    let turned=0,zero=0,from=0;const gamepad1={start:false},step=headingOf(made.source)({getRobotYawPitchRollAngles:()=>({getYaw:()=>wrap(turned-from)}),resetYaw(){from=turned;}},gamepad1);
    for(let i=0;i<400;i++){turned+=way*.05;gamepad1.start=i===250;if(gamepad1.start)zero=turned;const h=step();assert.ok(Math.abs(wrap(h-(turned-zero)*scale))<1e-9,`${name}, scale ${scale}: ${h} after ${turned}`);}}
});

test('a swerve told to drive straight back does not start its steering over as the angle passes between 180 and -180',()=>{
  const s=T.teleopOf(kiwi).source;assert.match(s,/if \(Math\.abs\(Steer\.wrap\(target\[i\] - steered\[i\]\)\) > 1\) \{ loop\[i\]\.retarget\(\); steered\[i\] = target\[i\]; \}/);
  assert.match(fs.readFileSync(path.join(__dirname,'../ui/sim-ftc.js'),'utf8'),/if\(Math\.abs\(Steer\.wrap\(target\[i\]-steered\[i\]\)\)>1\)\{loop\[i\]\.retarget\(\);steered\[i\]=target\[i\];\}/,'the autonomous too');
});

test('a mechanism can have any name: none is one the TeleOp uses itself, and its positions’ names cannot break the build',t=>{
  const comp={kS:{leftFront:.05},balance:{leftFront:.9}},diff=enc=>({...kiwi,pods:kiwi.pods.map(p=>({...p,encoder:enc?p.encoder:null,second:p.drive+'B',span:3.3,sense:1,diffSteer:1,diffDrive:1,tune:{ticksPerDeg:10,tickSign:1,kP:.01,kS:.05,maxPower:.5,tolDeg:2}}))});
  const kinds={mecanum:{...mecanum,comp},pinpoint:{...mecanum,comp,pinpoint:{name:'pinpoint',scale:1}},tank,swerve:kiwi,servos:servoKiwi,differential:diff(true),bare:diff(false)},made=[];
  for(const [kind,o] of Object.entries(kinds)){const base={...o,map:{spin:'bumpers',...(kind==='mecanum'||kind==='pinpoint'||kind==='tank'?{}:{lock:'x'})}},plain=T.teleopOf(base).source;assert.ok(plain,T.teleopOf(base).error);
    // Every variable of runOpMode, but those of a block that ends before the mechanisms are declared.
    const body=plain.split('runOpMode() {')[1],[init,loop]=body.split('waitForStart();'),names=[...init.split('\n').filter(l=>/^ {8}\S/.test(l)&&!/^ {8}for /.test(l)),...loop.split('\n')].flatMap(l=>[...l.replace(/"[^"]*"|\/\/.*/g,'').matchAll(/\b(?:double|int|long|boolean|[A-Z]\w*(?:<\w+>)?)(?:\[\])? (\w+(?: = [^;]*)?(?:, \w+ = [^;,]*(?:\([^;]*?\))?)*)(?= ?[;:=])/g)].flatMap(m=>[...m[1].matchAll(/(?:^|, )([a-z]\w*)(?= =|$)/g)].map(x=>x[1])));
    assert.ok(names.includes('last')||names.includes('power'),kind);
    for(const id of new Set(names)){const label=id.replace(/([A-Z])/g,' $1'),init=T.mechCode([{label,device:'d',kind:'motor',mode:'hold',a:'a'}]).init.join('\n');assert.match(init,/DcMotor mech1 = /,`${kind}: a mechanism named “${label}”`);}
    made.push([kind,T.teleopOf({...base,mechanisms:['Most','Stuck','Second','Sent','Pod','Step','Go','Away','At init','Still for'].map((label,i)=>({label,device:'d'+i,kind:'motor',mode:'updown',a:'a',b:'b',states:['\\upper','low\nest']}))})]);}
  for(const [kind,x] of made)assert.doesNotMatch(x.source,/\\u/,kind);
  const root=path.join(__dirname,'..'),javac=path.join(root,'sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac'),stubs=path.join(root,'tools/simulation/java');
  if(!fs.existsSync(javac)||!fs.existsSync(stubs))return t.skip('the simulator’s JDK is not built here');
  for(const [kind,x] of made){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-chassis-')),file=path.join(dir,x.file);fs.writeFileSync(file,x.source);
    try{execFileSync(javac,['-nowarn','-proc:none','-sourcepath',stubs,'-d',path.join(dir,'out'),file],{stdio:'pipe'});}catch(e){assert.fail(`${kind} does not compile:\n${String(e.stderr||e.message).slice(0,1500)}`);}
    finally{fs.rmSync(dir,{recursive:true,force:true});}}
});
