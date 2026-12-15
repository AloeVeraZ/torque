'use strict';
// A differential swerve's code (ui/sim-chassis-teleop.js, ui/sim-ftc.js; spec contract 9): each module's two motors turn it
// together and roll its wheel against each other. Here the autonomous Torque writes is compiled and run with the real route
// follower against modules that behave like the real ones: each motor reaches its speed after a moment, the two motors'
// common motion turns the module and their difference rolls the wheel, an absolute encoder on the module reads its angle
// (or there is none, and the angle comes from the motors' counts from INIT). The robot's true path comes from where the
// wheels push it. It must drive the route, end on its last point, know where it is, turn the way it is told, stop every
// motor when told to, and stop the autonomous when a module is not turning. Then the pure parts: the motor-power formula,
// the steering power, the angle, what is refused and why, and that the TeleOp and the one-file autonomous build as OnBot Java.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync,spawnSync}=require('node:child_process');
const C=require('../ui/sim-config.js'),H=require('../ui/sim-hardware.js');Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H});
const T=require('../ui/sim-chassis-teleop.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),F=require('../ui/sim-ftc.js');
const root=path.join(__dirname,'..'),bin=n=>path.join(root,'sim-runtime/java/bin',process.platform==='win32'?n+'.exe':n),stubs=path.join(root,'tools/simulation/java'),classes=path.join(root,'sim-runtime/driver/classes');
const jdk=()=>fs.existsSync(bin('javac'))&&fs.existsSync(bin('java'))&&fs.existsSync(stubs);

// A differential swerve project as Setup makes it (2, 3 or 4 modules, with or without an absolute encoder on each), with
// what Chassis tuning records for it: the module's steering and wheel signs, its encoder's zero and sense, and Tune the
// steering's diffTune. truth: how the robot really is, so the bench and the record agree (or, to test a refusal, do not).
const TUNE={kP:.012,kS:.06,maxPower:.5,tolDeg:1.5};
function project(key,enc,{steer=k=>k%2?-1:1,roll=k=>k===1?-1:1,count=()=>1,ticksPerDeg=4,record={}}={}){
  const robot={...C.robot({drivetrain:key},'ftc'),length:16,width:16},mods=C.modulesOf(key).map(m=>m.key);
  if(enc)robot.wiring={...robot.wiring,sensors:mods.map((k,i)=>({id:'e'+i,model:'rev-through-bore-abs',for:'robot.'+k,use:'position',hub:'control',port:i,name:k+'Enc'}))};
  const zero=Object.fromEntries(mods.map((k,i)=>[k+'Enc',+(.4+i*.7).toFixed(2)]));
  const pods=Object.fromEntries(mods.map((k,i)=>[k,{diffSteer:steer(i),diffDrive:roll(i),...(enc?{sense:i===2?-1:1}:{}),drive:true,diffTune:{at:'2026-12-13T10:00:00.000Z',sim:false,ticksPerDeg,tickSign:steer(i)*count(i),...TUNE}}]));
  for(const [k,v] of Object.entries(record))pods[k]={...pods[k],...v};
  return {controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{chassis:{steer:{at:'2026-12-13T10:00:00.000Z',zero:enc?zero:{}},pods}},mechanisms:{enabled:false}};}
const input=p=>({kind:'swerve',pods:T.diffPods(p,p.calibration.chassis),imu:{name:'imu',scale:1},robot:p.robot,map:T.DEFAULT,config:'diff',date:'2026-12-13'});

const CLOCK=`package deck.sim;
public final class BenchClock { private BenchClock() {} public static void set(double seconds) { SimClock.setSeconds(seconds); } }
`;
// The bench: each module's two motors and its encoder are the simulator's stand-ins; the modules and the robot are moved here.
const BENCH=o=>`package deck.sim.hub;
import com.qualcomm.robotcore.hardware.*;
import org.firstinspires.ftc.robotcore.external.navigation.*;
import deck.pathing.DeckFollower;
import deck.pathing.DeckFollower.*;
import org.firstinspires.ftc.teamcode.PlannedRoute;
import org.firstinspires.ftc.teamcode.drive.Constants;
public final class DiffBench {
    static final class Hub extends HardwareMap { Hub() { super(); } }
    static final class Imu implements IMU { double yaw;
        public boolean initialize(Parameters p) { return true; } public void resetYaw() {}
        public YawPitchRollAngles getRobotYawPitchRollAngles() { return new YawPitchRollAngles(AngleUnit.RADIANS, yaw, 0, 0, 0); }
        public AngularVelocity getRobotAngularVelocity(AngleUnit unit) { return new AngularVelocity(); }
        public org.firstinspires.ftc.robotcore.external.navigation.Quaternion getRobotOrientationAsQuaternion() { return new org.firstinspires.ftc.robotcore.external.navigation.Quaternion((float) Math.cos(yaw / 2), 0, 0, (float) Math.sin(yaw / 2), 0); } }
    static final String[] DRIVE = {${o.pods.map(p=>JSON.stringify(p.drive)).join(', ')}}, SECOND = {${o.pods.map(p=>JSON.stringify(p.second)).join(', ')}}, ENCODER = {${o.pods.map(p=>JSON.stringify(p.encoder||'')).join(', ')}};
    static final double[] PX = {${o.pods.map(p=>p.x).join(', ')}}, PY = {${o.pods.map(p=>p.y).join(', ')}}, ZERO = {${o.pods.map(p=>p.zero??0).join(', ')}}, SPAN = {${o.pods.map(p=>p.span??3.3).join(', ')}};
    // The robot as it really is: which way the same power on both motors turns each module (+1 left), which way drive forward
    // and second backward roll its wheel, its motors' common counts for a degree of turn, and its encoder's sense.
    static final int[] STEER = {${o.truth.steer.join(', ')}}, ROLL = {${o.truth.roll.join(', ')}}, ENC = {${o.pods.map(p=>p.sense??1).join(', ')}};
    // +1 where a motor's count rises with its power, -1 where it falls (its encoder counts the other way).
    static final int[] COUNT = {${o.truth.count.join(', ')}};
    static final double[] TPD = {${o.truth.ticksPerDeg.join(', ')}};
    static final double DT = 0.013, TICKS_PER_INCH = ${o.ticksPerInch}, TOP_TICKS = 2800;
    static final int N = DRIVE.length, DEAD = ${o.dead};
    static SimMotor[] a = new SimMotor[N], b = new SimMotor[N]; static SimAnalog[] enc = new SimAnalog[N]; static Imu imu = new Imu();
    static double[] angle = new double[N], wa = new double[N], wb = new double[N];
    static double x, y, h, t, worst, yawBias;
    static DeckFollower follower;
    static void sense() { for (int i = 0; i < N; i++) if (enc[i] != null) { double v = ZERO[i] + ENC[i] * (i == DEAD ? 0 : angle[i]) / 360.0 * SPAN[i]; enc[i].volts = ((v % SPAN[i]) + SPAN[i]) % SPAN[i]; } imu.yaw = Math.atan2(Math.sin(h + yawBias), Math.cos(h + yawBias)); }
    // A motor: nothing under 4% of power, then up to its top speed, reached in about 50 ms.
    static double speedOf(double u) { double s = Math.abs(u); return s < 0.04 ? 0 : Math.signum(u) * (s - 0.04) / 0.96 * TOP_TICKS; }
    static void physics() {
        double sx = 0, sy = 0, cx = 0, cy = 0; double[] wx = new double[N], wy = new double[N];
        for (int i = 0; i < N; i++) {
            wa[i] += (speedOf(a[i].wheelCommand()) - wa[i]) * Math.min(1, DT / 0.05); wb[i] += (speedOf(b[i].wheelCommand()) - wb[i]) * Math.min(1, DT / 0.05);
            a[i].advance(COUNT[i] * wa[i] * DT, DT); b[i].advance(COUNT[i] * wb[i] * DT, DT);
            // The motors' common motion turns the module; their difference rolls its wheel.
            angle[i] += STEER[i] * (wa[i] + wb[i]) / 2 / TPD[i] * DT;
            double roll = ROLL[i] * (wa[i] - wb[i]) / 2 / TICKS_PER_INCH, r = Math.toRadians(angle[i]);
            wx[i] = roll * Math.cos(r); wy[i] = roll * Math.sin(r); sx += wx[i]; sy += wy[i]; cx += PX[i]; cy += PY[i];
        }
        // Where the wheels disagree they slip: the robot moves as the rigid body that fits them best.
        sx /= N; sy /= N; cx /= N; cy /= N; double num = 0, den = 0;
        for (int i = 0; i < N; i++) { double rx = PX[i] - cx, ry = PY[i] - cy; num += rx * (wy[i] - sy) - ry * (wx[i] - sx); den += rx * rx + ry * ry; }
        double w = num / den, tx = sx + w * cy, ty = sy - w * cx, c = Math.cos(h), s = Math.sin(h);
        x += (tx * c - ty * s) * DT; y += (tx * s + ty * c) * DT; h += w * DT; t += DT; deck.sim.BenchClock.set(t);
    }
    static void step() { sense(); follower.update(); physics(); }
    static double off(Pose p) { return Math.hypot(p.x() - x, p.y() - y); }
    public static void main(String[] args) {
        Hub map = new Hub();
        for (int i = 0; i < N; i++) { map.put(DRIVE[i], a[i] = new SimMotor(2 * i, 1)); map.put(SECOND[i], b[i] = new SimMotor(2 * i + 1, 1)); if (!ENCODER[i].isEmpty()) map.put(ENCODER[i], enc[i] = new SimAnalog(i)); angle[i] = ${o.podStart}[i]; }
        map.put("imu", imu); x = PlannedRoute.START.x(); y = PlannedRoute.START.y(); h = PlannedRoute.START.heading(); sense();
        follower = Constants.create(map); follower.setPose(PlannedRoute.START);
        // Between INIT and START the robot is carried to its spot: it is turned, and its wheels roll (each module's motors
        // turn against each other, so its common count stays). Pressing START makes where it stands the route's start.
        if (${o.carried}) { yawBias = 0.7; for (int i = 0; i < N; i++) { a[i].advance(700 * (i + 1), DT); b[i].advance(-700 * (i + 1), DT); } sense(); follower.setPose(PlannedRoute.START); }
        Path[] legs = PlannedRoute.legs(); double lost = 0;
        try {
            for (int i = 0; i < legs.length; i++) {
                Constants.motorPower(PlannedRoute.MOTOR_POWER[i]); follower.follow(legs[i]); double from = t;
                while (follower.following() && t - from < 20) { step(); Pose on = follower.closestPose(); worst = Math.max(worst, off(on)); lost = Math.max(lost, off(follower.pose())); }
                System.out.println("LEG " + i + " seconds " + (t - from) + " following " + follower.following());
                for (int k = 0; k < 80; k++) step();
                Pose end = legs[i].endPose();
                System.out.println("END " + i + " off " + off(end) + " heading " + Math.toDegrees(DeckFollower.angle(h - end.heading())));
            }
            System.out.println("TRACK worst " + worst + " lost " + lost + " seconds " + t);
            double moved = 0; double[] was = angle.clone(); for (int k = 0; k < 150; k++) { step(); for (int i = 0; i < N; i++) moved = Math.max(moved, Math.abs(angle[i] - was[i])); }
            System.out.println("HOLD modules moved " + moved);
            Pose here = follower.pose(); double goal = here.heading() + Math.PI / 2, x0 = x, y0 = y; follower.hold(new Pose(here.x(), here.y(), goal));
            for (int k = 0; k < 400; k++) step();
            System.out.println("TURN heading off " + Math.toDegrees(DeckFollower.angle(h - goal)) + " moved " + Math.hypot(x - x0, y - y0) + " believed " + Math.toDegrees(DeckFollower.angle(follower.pose().heading() - h)));
        } catch (IllegalStateException fault) { System.out.println("FAULT " + fault.getMessage()); }
        follower.stop(); double left = 0; for (int i = 0; i < N; i++) left = Math.max(left, Math.max(Math.abs(a[i].wheelCommand()), Math.abs(b[i].wheelCommand())));
        System.out.println("STOP power left " + left);
    }
}
`;
const start={x:24,y:24,heading:0},layout={name:'Differential',field:'empty',width:144,height:144,start,zones:[]};
function run(t,p,pins,{podStart,carried=false,dead=-1,truth={}}={}){
  if(!jdk()){t.skip('the simulator’s JDK is not built here');return null;}
  const o=input(p),n=o.pods.length,route=P.plan({start,zones:[],pins,style:'sharp',clearance:1},C.footprint(p.robot)),out=F.files({route,layout,tuning:{},robot:p.robot,localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon}),swerve:o});
  const rec=p.calibration.chassis.pods,keys=o.pods.map(q=>q.key),tr={steer:truth.steer||keys.map(k=>rec[k].diffSteer),roll:truth.roll||keys.map(k=>rec[k].diffDrive),ticksPerDeg:truth.ticksPerDeg||keys.map(k=>rec[k].diffTune.ticksPerDeg),count:truth.count||keys.map(()=>1)};
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-diff-auto-')),list=[];
  try{const put=(f,src)=>{const at=path.join(dir,'src',f);fs.mkdirSync(path.dirname(at),{recursive:true});fs.writeFileSync(at,src);list.push(at);};
    for(const [f,src] of Object.entries(out.files))if(!f.startsWith('deck/'))put(f,src);put('deck/sim/BenchClock.java',CLOCK);
    put('deck/sim/hub/DiffBench.java',BENCH({pods:o.pods,truth:tr,ticksPerInch:out.hardware.drive.ticksPerInch,podStart:podStart||`new double[] {${Array(n).fill(0).join(', ')}}`,carried,dead}));
    try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',stubs,'-d',path.join(dir,'out'),...list],{stdio:'pipe'});}catch(e){assert.fail('it does not compile: '+String(e.stderr||e.message).slice(0,1500));}
    const said=execFileSync(bin('java'),['-Dstdout.encoding=UTF-8','-cp',path.join(dir,'out'),'deck.sim.hub.DiffBench'],{encoding:'utf8',timeout:120000}),num=(line,word)=>{const m=new RegExp(`^${line}\\b.*?\\b${word} (-?[\\d.eE+-]+)`,'m').exec(said);assert.ok(m,`${line} ${word} in:\n${said}`);return +m[1];};
    return {said,num,legs:(said.match(/^LEG /gm)||[]).length,out};}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function drives(t,r){if(!r)return;t.diagnostic(r.said.trim().split('\n').join(' | '));
  assert.doesNotMatch(r.said,/^FAULT/m,'nothing stops it');assert.ok(r.legs>=1);assert.doesNotMatch(r.said,/following true/,'every leg finishes');
  for(const m of r.said.matchAll(/^END \d+ off ([\d.eE+-]+) heading (-?[\d.eE+-]+)/gm)){assert.ok(+m[1]<1,`ends on its point: ${m[1]} in off`);assert.ok(Math.abs(+m[2])<3,`facing the way planned: ${m[2]}° off`);}
  assert.ok(r.num('TRACK','worst')<4,'it stays near its path');assert.ok(r.num('TRACK','lost')<1.5,'its wheels and modules say where it is');
  assert.ok(r.num('HOLD','moved')<3,'the modules rest while it holds');
  assert.ok(Math.abs(r.num('TURN','off'))<3,'a quarter turn to the left ends a quarter turn to the left');assert.ok(r.num('TURN','moved')<2.5,'turning on the spot stays on the spot');assert.ok(Math.abs(r.num('TURN','believed'))<1);
  assert.equal(r.num('STOP','left'),0,'stopping takes the power off every motor');}
const ROUTE=[{x:90,y:24},{x:90,y:80},{x:40,y:96}];

test('four differential modules with encoders, started pointing anywhere, drive the route and know where they are',t=>{
  drives(t,run(t,project('diffSwerve',true),ROUTE,{podStart:'new double[] {180, -90, 47, 130}'}));});
test('three differential modules without encoders, pointed straight at INIT, count their angle from their motors',t=>{
  drives(t,run(t,project('diffSwerve3',false,{ticksPerDeg:3.2}),ROUTE));});
test('two differential modules (casters front and back) with encoders',t=>{
  drives(t,run(t,project('diffSwerve2',true),[{x:90,y:24},{x:90,y:60}],{podStart:'new double[] {100, -20}'}));});
test('carried between INIT and START (turned, its wheels rolled), it still drives from where it stands, encoders or not',t=>{
  for(const enc of [false,true])drives(t,run(t,project('diffSwerve',enc),[{x:90,y:24}],{carried:true}));});
test('motors whose counts run against their power (encoders wired the other way) still give the right angle and distance, from the signs Chassis tuning measured',t=>{
  const count=k=>k===1?1:-1;drives(t,run(t,project('diffSwerve3',false,{count}),ROUTE,{truth:{count:[0,1,2].map(count)}}));});
test('a module whose encoder stops answering is not driven blind: the autonomous stops and names it',t=>{
  const r=run(t,project('diffSwerve',true),[{x:90,y:24},{x:90,y:80}],{podStart:'new double[] {0, 0, 0, 90}',dead:3});if(!r)return;t.diagnostic(r.said.trim().split('\n').join(' | '));
  assert.match(r.said,/^FAULT Back right module is not turning: check its encoder and motor cables/m);assert.equal(r.num('STOP','left'),0,'and every motor is off');});

// ---- the pure parts ----------------------------------------------------------------------------------------------------
test('the motor powers are contract 9’s: drive diffSteer*s + diffDrive*d, second diffSteer*s − diffDrive*d, scaled down together',()=>{
  const pod=(s,d)=>({diffSteer:s,diffDrive:d});
  assert.deepEqual(T.diffPowers(pod(1,1),.2,.5),[.2+.5,.2-.5]);
  assert.deepEqual(T.diffPowers(pod(-1,1),.2,.5),[-.2+.5,-.2-.5]);assert.deepEqual(T.diffPowers(pod(1,-1),.2,.5),[.2-.5,.2+.5]);
  // Over full power: both scaled by the same factor, so the steering and the drive keep their proportions.
  const [a,b]=T.diffPowers(pod(1,1),.5,.9);assert.ok(Math.abs(a-1)<1e-12);assert.ok(Math.abs(b-(-.4/1.4))<1e-12);
  for(let i=0;i<500;i++){const s=(Math.random()*2-1),d=(Math.random()*4-2),q=pod(Math.random()<.5?-1:1,Math.random()<.5?-1:1),[x,y]=T.diffPowers(q,s,d);assert.ok(Math.abs(x)<=1+1e-12&&Math.abs(y)<=1+1e-12);
    const k=Math.max(1,Math.abs(q.diffSteer*s+q.diffDrive*d),Math.abs(q.diffSteer*s-q.diffDrive*d));assert.ok(Math.abs((x+y)/2*k-q.diffSteer*s)<1e-9,'the common part is the steering');assert.ok(Math.abs((x-y)/2*k-q.diffDrive*d)<1e-9,'the difference is the drive');}});

test('the steering power: off inside the dead band, then KS and KP times the error, never over maxPower; the angle from the encoder or the counts',()=>{
  const pod={tune:{kP:.01,kS:.05,maxPower:.4,tolDeg:2}};
  assert.equal(T.diffSteerPower(pod,1.9),0);assert.equal(T.diffSteerPower(pod,-2),0);assert.ok(Math.abs(T.diffSteerPower(pod,10)-.15)<1e-12);assert.ok(Math.abs(T.diffSteerPower(pod,-10)+.15)<1e-12);
  assert.equal(T.diffSteerPower(pod,90),.4);assert.equal(T.diffSteerPower(pod,-170),-.4);assert.equal(T.diffSteerPower(pod,NaN),0,'no reading, no power');
  const e={encoder:'e',zero:1,span:3.3,sense:1};assert.ok(Math.abs(T.diffAngle(e,1+3.3/4)-90)<1e-9);assert.ok(Math.abs(T.diffAngle({...e,sense:-1},1+3.3/4)+90)<1e-9);assert.ok(Math.abs(T.diffAngle(e,.1)-(-0.9/3.3*360))<1e-9);
  assert.ok(Math.abs(T.diffAngle(e,1+3.3*.75)-(-90))<1e-9,'across the encoder’s wrap');
  const c={encoder:null,tune:{ticksPerDeg:4,tickSign:-1}};assert.equal(T.diffAngle(c,0,1000-360,1000),90);assert.equal(T.diffAngle(c,0,1000+720,1000),-180);});

test('what a differential swerve still needs is said in the order Chassis tuning runs, with the place and the step',()=>{
  const need=(p,re)=>{const o=input(p);assert.match(T.teleopOf(o).error,re);assert.throws(()=>F.hardware(p.robot,'encoders',o),e=>re.test(e.message));};
  const AT='Calibrate → Robot → Chassis tuning';
  need({...project('diffSwerve',true),calibration:{chassis:{}}},new RegExp(`^Point the wheels straight first in ${AT}\\. Not done yet: Front left, Front right, Back left, Back right\\.$`));
  need(project('diffSwerve',true,{record:{backLeft:{sense:undefined}}}),new RegExp(`^In ${AT}, run Steering directions first\\. Not done yet: Back left\\.$`));
  need(project('diffSwerve',false,{record:{frontLeft:{diffSteer:undefined}}}),/run Steering directions first\. Not done yet: Front left\./);
  need(project('diffSwerve3',false,{record:{front:{diffTune:undefined}}}),new RegExp(`^In ${AT}, run Tune the steering first\\. Not done yet: Front\\.$`));
  need(project('diffSwerve3',false,{record:{backLeft:{diffTune:{...TUNE,tickSign:1}}}}),/run Tune the steering first\. Not done yet: Back left\./);
  need(project('diffSwerve3',false,{record:{backLeft:{diffTune:{...TUNE,ticksPerDeg:4,tickSign:1,maxPower:1.5}}}}),/run Tune the steering first\. Not done yet: Back left\./);
  need(project('diffSwerve2',true,{record:{left:{diffTune:{...TUNE,tickSign:1,sim:true}}}}),/Tune the steering ran on the simulated robot for Left, so its numbers are not the real robot’s\. Connect the robot and run Tune the steering again in Calibrate → Robot → Chassis tuning\./);
  need(project('diffSwerve2',false,{record:{right:{diffDrive:undefined}}}),new RegExp(`^In ${AT}, run Wheel directions first\\. Not done yet: Right\\.$`));
  // A module with an encoder needs no count for a degree (its encoder says where it points), but which way its count runs.
  assert.equal(T.teleopOf(input(project('diffSwerve',true,{record:{frontLeft:{diffTune:{...TUNE,tickSign:1}}}}))).error,undefined);
  need(project('diffSwerve',true,{record:{frontLeft:{diffTune:{...TUNE}}}}),/run Tune the steering first\. Not done yet: Front left\./);
  // Nothing from Setup's wiring: the old refusal, which names Chassis tuning.
  assert.match(T.teleopOf({kind:'diffSwerve3',motors:[]}).error,/Run Chassis tuning first/);});

test('Calibrate hands the exports a differential swerve: both motors, the encoder and its record, each module from the turning point',()=>{
  const p=project('diffSwerve3',true),o=input(p);
  assert.deepEqual(o.pods.map(q=>[q.key,q.label,q.drive,q.second,q.encoder,q.zero,q.sense,q.diffSteer,q.diffDrive,q.tune.kP]),[['front','Front','front','front_b','frontEnc',.4,1,1,1,.012],['backLeft','Back left','back_left','back_left_b','backLeftEnc',1.1,1,-1,-1,.012],['backRight','Back right','back_right','back_right_b','backRightEnc',1.8,-1,1,1,.012]]);
  assert.deepEqual(o.pods.map(q=>[q.x,q.y]),C.moduleLayout(p.robot).map(m=>[m.x,m.y]));
  // Placed modules: measured from their middle, the point the robot turns about.
  const placed={...p,robot:{...p.robot,wheelPos:{front:{x:7,y:0},backLeft:{x:-5,y:6},backRight:{x:-5,y:-6}}}},c=C.turnCentre(placed.robot);
  assert.deepEqual(T.diffPods(placed,placed.calibration.chassis).map(q=>[q.x,q.y]),[[7-c.x,0],[-5-c.x,6],[-5-c.x,-6]].map(([x,y])=>[+x.toFixed(3),y]));
  assert.equal(T.diffPods({robot:C.robot({drivetrain:'kiwiSwerve'},'ftc')},{}),null,'a coaxial swerve is not a differential one');
  // The autonomous's motors: every drive motor, then every second motor, all forward as Chassis tuning ran them.
  const h=F.hardware(p.robot,'encoders',o);assert.equal(h.drive.kind,'swerve');assert.equal(h.drive.steered.differential,true);
  assert.deepEqual(Object.entries(h.drive.motors).map(([k,m])=>[k,m.name,m.mount]),[['pod0','front',1],['pod1','back_left',1],['pod2','back_right',1],['podB0','front_b',1],['podB1','back_left_b',1],['podB2','back_right_b',1]]);});

test('the TeleOp: both motors forward and on brake, the module angle from the encoder or the counts at INIT, the motor powers as Chassis tuning runs them',()=>{
  const s=T.teleopOf(input(project('diffSwerve3',false))).source;
  assert.match(s,/static final String\[\] DRIVE = \{"front", "back_left", "back_right"\}, SECOND = \{"front_b", "back_left_b", "back_right_b"\}, ENCODER = \{"", "", ""\};/);
  assert.match(s,/static final int\[\] DIFF_STEER = \{1, -1, 1\}, DIFF_DRIVE = \{1, -1, 1\};/);assert.match(s,/static final boolean\[\] HAS_ENCODER = \{false, false, false\};/);
  assert.match(s,/static final double\[\] KP = \{0\.012, 0\.012, 0\.012\}, KS = \{0\.06, 0\.06, 0\.06\}, MAX_STEER = \{0\.5, 0\.5, 0\.5\}, TOLERANCE_DEGREES = \{1\.5, 1\.5, 1\.5\};/);
  assert.match(s,/motor\.setDirection\(DcMotorSimple\.Direction\.FORWARD\);\n\s*motor\.setMode\(DcMotor\.RunMode\.RUN_WITHOUT_ENCODER\);\n\s*motor\.setZeroPowerBehavior\(DcMotor\.ZeroPowerBehavior\.BRAKE\);/);
  assert.match(s,/double a = DIFF_STEER\[i\] \* s \+ DIFF_DRIVE\[i\] \* d, b = DIFF_STEER\[i\] \* s - DIFF_DRIVE\[i\] \* d;/);
  assert.match(s,/for \(int i = 0; i < n; i\+\+\) atInit\[i\] = \(drive\[i\]\.getCurrentPosition\(\) \+ second\[i\]\.getCurrentPosition\(\)\) \/ 2\.0;\n\s*telemetry\.addLine\("Every wheel must point straight ahead now\. If one does not, press STOP, point it straight, then INIT again\."\);/);
  assert.ok(s.indexOf('atInit[i] = ')<s.indexOf('waitForStart();'),'the count is read at INIT');assert.doesNotMatch(s,/AnalogInput/);assert.equal(s.split('{').length,s.split('}').length,'braces balance');
  const e=T.teleopOf(input(project('diffSwerve',true))).source;assert.match(e,/encoder\[i\] = hardwareMap\.get\(AnalogInput\.class, ENCODER\[i\]\);/);assert.doesNotMatch(e,/point it straight, then INIT again/,'with encoders it needs no straight start');
  assert.match(e,/static final double\[\] ZERO_VOLTS = \{0\.4, 1\.1, 1\.8, 2\.5\}, VOLTS_PER_TURN = \{3\.3, 3\.3, 3\.3, 3\.3\};/);assert.match(e,/ENCODER_SIGN = \{1, 1, -1, 1\}/);
  // The autonomous: the same parts, the INIT line on the Driver Station when a module has no encoder, wheel travel from (drive − second) / 2.
  const route=P.plan({start,zones:[],pins:[{x:60,y:24}],style:'sharp',clearance:1},{front:8,rear:8,half:8}),routeJava=X.java(route,layout,{polygon:P.polygon});
  const bare=project('diffSwerve3',false),auto=F.onBotJava({route,layout,tuning:{},robot:bare.robot,localization:'encoders',routeJava,swerve:input(bare)}).source;
  assert.match(auto,/telemetry\.addLine\("Every wheel must point straight ahead now\. If one does not, press STOP, point it straight, then INIT again\."\);/);
  assert.match(auto,/double d=ROLL_COUNT_SIGN\[i\]\*\(\(a-before\[i\]\)-\(b-before\[3\+i\]\)\)\/2\.0\*/);assert.match(auto,/static final int\[\] ROLL_COUNT_SIGN = \{1, -1, 1\};/);assert.match(auto,/nominal counts an inch, not measured/);
  assert.match(auto,/throw new IllegalStateException\(MODULE\[i\]\+" module is not turning: check its encoder and motor cables"\);/);assert.match(auto,/public void stop\(\)\{for\(DcMotorEx m:motors\)m\.setPower\(0\);/);
  const withEnc=project('diffSwerve3',true);assert.doesNotMatch(F.onBotJava({route,layout,tuning:{},robot:withEnc.robot,localization:'encoders',routeJava,swerve:input(withEnc)}).source,/point it straight, then INIT again/);
  // Coaxial swerves keep their code: no differential parts in it.
  assert.doesNotMatch(T.teleopOf({kind:'swerve',pods:[{label:'f',drive:'f',servo:'s',encoder:'e',x:8,y:0,zero:1,encoderSign:1,servoSign:1,gain:40,leadP:.08,leadN:.08,creepP:.1,creepN:.1,creepSpeedP:30,creepSpeedN:30,slope:2000,top:480,pushP:100,pushN:100,zone:8,ease:1,still:12,lag:.14,volts:3.3}],imu:{name:'imu',scale:1},map:T.DEFAULT}).source,/DIFF_STEER|motorPowers/);});

test('the TeleOp tab’s picture runs the same steps: each module’s steering share and both motors’ powers',()=>{
  const o=input(project('diffSwerve',false)),pods=o.pods,angles=pods.map(()=>0),targets=pods.map(()=>0);
  const r=T.swerveDrive(pods,angles,targets,{forward:0,left:1,turn:0});
  for(const [i,x] of r.entries()){assert.equal(x.target,90);assert.ok(Math.abs(x.error-90)<1e-9);assert.equal(x.flipped,false);assert.ok(Math.abs(x.power)<1e-9,'a module a quarter turn off does not push yet');
    const s=T.diffSteerPower(pods[i],90);assert.deepEqual(x.motors,T.diffPowers(pods[i],s,x.power));assert.ok(x.motors.every(v=>Math.abs(v)<=1));}
  // Straight ahead and on its way: the wheel's share is the drive, the motors run against each other.
  const f=T.swerveDrive(pods,pods.map(()=>0),pods.map(()=>0),{forward:1,left:0,turn:0});assert.ok(f.every(x=>x.power>.99&&Math.abs(x.motors[0]+x.motors[1])<1e-9));
  // Not tuned yet: drawn the coaxial way, no motor powers.
  assert.equal(T.swerveDrive([{...pods[0],tune:null}],[0],[0],{forward:0,left:1,turn:0})[0].motors,undefined);});

test('for 2, 3 and 4 differential modules, with and without encoders, the TeleOp, the one-file autonomous and its check build as OnBot Java (Java 8)',t=>{
  if(!fs.existsSync(bin('javac'))||!fs.existsSync(classes))return t.skip('the simulator’s JDK is not built here');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-diff-onbot-'));let k=0;
  try{for(const key of ['diffSwerve2','diffSwerve3','diffSwerve'])for(const enc of [true,false]){const p=project(key,enc),o=input(p),d=path.join(dir,String(k++));fs.mkdirSync(d);
      const route=P.plan({start,zones:[],pins:[{x:60,y:24},{x:60,y:50}],style:'sharp',clearance:1},C.footprint(p.robot)),auto=F.onBotJava({route,layout,tuning:{},robot:p.robot,localization:'encoders',routeJava:X.java(route,layout,{polygon:P.polygon}),swerve:o,autoName:'Diff'}),tele=T.teleopOf({...o,map:{lock:'x',spin:'bumpers'}});
      for(const [name,source] of [[auto.name,auto.source],[path.basename(auto.check.file||'PlannedRouteCheck.java'),auto.check.source],[tele.file,tele.source]]){const file=path.join(d,name);fs.writeFileSync(file,source);
        const r=spawnSync(bin('javac'),['--release','8','-nowarn','-encoding','UTF-8','-classpath',[classes,d].join(path.delimiter),'-d',d,file],{encoding:'utf8'});assert.equal(r.status,0,`${key} ${enc?'with':'without'} encoders, ${name}:\n${r.stderr}`);}}}
  finally{fs.rmSync(dir,{recursive:true,force:true});}});

test('Export → TeleOp draws each differential module with its wheel and, beside it, its two motors',()=>{
  const R=require('../ui/sim-teleop-tab.js'),o=input(project('diffSwerve',false)),svg=R.chassisArt(o);
  assert.equal(svg.split('data-rt-pod=').length-1,4);assert.match(svg,/aria-label="The chassis from above: each module, which way its wheel rolls, and the power on its two motors"/);
  assert.deepEqual([...svg.matchAll(/data-rt-arrow="(m[^"]*)"/g)].map(m=>m[1]),['m0.0','m0.1','m1.0','m1.1','m2.0','m2.1','m3.0','m3.1']);
  assert.deepEqual([...svg.matchAll(/data-rt-arrow="(\d+)"/g)].map(m=>m[1]),['0','1','2','3'],'one wheel arrow a module, turning with it');
  // The motors stay on the chassis: outside the group that turns with the module.
  assert.match(svg,/<g data-rt-pod="0">.*?<\/g><\/g><g transform="translate\(-16 0\) scale\(\.55\)">/);
  // A coaxial swerve's picture is as it was: no motor arrows.
  assert.doesNotMatch(R.chassisArt({kind:'swerve',pods:[{x:8,y:0},{x:-8,y:8},{x:-8,y:-8}]}),/data-rt-arrow="m/);});
