'use strict';
// A coaxial swerve with no encoder on its modules' output shafts: each module's steering is a servo in position mode
// (Setup's steering row is a servo, not a continuous servo). What Calibrate hands the exports (teleopInput) carries each
// pod's position servo with Calibrate's straight and servoSense, and the servo's travel from its model; the TeleOp and the
// autonomous are written from it, or say what is missing and where.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ui=f=>require(path.join(__dirname,'../ui',f));
const C=ui('sim-config.js'),H=ui('sim-hardware.js'),T=ui('sim-chassis-teleop.js'),L=ui('sim-links.js'),F=ui('sim-ftc.js');
Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H,DeckChassisTeleop:T,DeckLinks:L,DeckSimFtc:F});
vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});const KC=globalThis.DeckChassisCal;

// Lunala's layout with Axon MAX servos in servo mode and no encoders.
function project(model='axon-max',calibration){
  const names={front:'frontPod',backLeft:'leftPod',backRight:'rightPod',steerFront:'frontPodS',steerBackLeft:'leftPodS',steerBackRight:'rightPodS',imu:'imu'};
  const wiring={devices:{'robot.front':{hub:'control',port:0},'robot.backRight':{hub:'control',port:1},'robot.backLeft':{hub:'control',port:2},'robot.steerFront':{model,hub:'control',port:0},'robot.steerBackRight':{model,hub:'control',port:1},'robot.steerBackLeft':{model,hub:'control',port:2}},sensors:[]};
  const raw={drivetrain:'kiwiSwerve',length:16,width:16,driveRpm:435,wheelDiameterMm:72,devices:{...Object.fromEntries(Object.entries(names).map(([k,name])=>[k,{name}])),backRight:{name:'rightPod',reversed:true}},
    wheelPos:{front:{x:6.5,y:0.2,from:'cad'},backLeft:{x:-3.4,y:5.8,from:'cad'},backRight:{x:-3.3,y:-5.7,from:'cad'}},odometry:{imu:{scale:1}},wiring};
  return {controller:'ftc',robot:C.robot(raw,'ftc'),sensors:{localization:'encoders'},calibration:calibration??{chassis:{steer:{at:'2026-12-12T10:00:00.000Z',zero:{},straight:{frontPodS:.48,leftPodS:.55,rightPodS:.5}},pods:{front:{servoSense:1},backLeft:{servoSense:-1},backRight:{servoSense:1}}}},mechanisms:{enabled:false}};}
const inputOf=p=>KC.create({box:null,debug:null,project:()=>p,save(){},C,devices:()=>({actuators:[],sensors:[]}),steerEncoders:()=>[],config:()=>'Servo swerve'}).teleopInput();

test('Calibrate hands the exports each pod’s position servo, its straight and sense, and its travel with the hub’s pulses',()=>{
  const o=inputOf(project());assert.equal(o.kind,'swerve');
  assert.deepEqual(o.pods.map(q=>[q.label,q.drive,q.steer,q.servo,q.straight,q.servoSense,q.range,!!q.reversed]),[['Front','frontPod','servo','frontPodS',.48,1,315,false],['Back left','leftPod','servo','leftPodS',.55,-1,315,false],['Back right','rightPod','servo','rightPodS',.5,1,315,true]].map(([l,...r])=>[o.pods.find(q=>q.drive===r[0]).label,...r]));
  assert.ok(o.pods.every(q=>q.speed>0&&q.speed<521.7),'about the maker’s speed, at the hub’s 5 V');
  const t=T.teleopOf(o);assert.ok(!t.error,t.error);assert.match(t.source,/Servo\[\] steer = new Servo\[n\];/);
  assert.equal(F.hardware(o.robot||project().robot,'encoders',o).drive.steered.positional,true);});

test('what is missing is said, with where to do it',()=>{
  assert.match(T.teleopOf(inputOf(project('axon-max',{chassis:{}}))).error,/Point the wheels straight first in Calibrate → Robot → Chassis tuning\. Not done yet: /);
  assert.match(T.teleopOf(inputOf(project('axon-max',{chassis:{steer:{straight:{frontPodS:.5,leftPodS:.5,rightPodS:.5}}}}))).error,/Check the steering directions first in Calibrate → Robot → Chassis tuning/);
  assert.match(T.teleopOf(inputOf(project('servo-180'))).error,/turn 162° from position 0 to 1, and a module needs at least 180°/);
  assert.throws(()=>F.hardware(project().robot,'encoders',inputOf(project('axon-max',{chassis:{}}))),/Point the wheels straight first/);});

test('the Setup rows give the travel and speed of a position servo, and nothing for a continuous one',()=>{
  const rows=H.rows(project());assert.deepEqual(T.positionSteer(rows,H).map(x=>[x.key,x.servo,x.range]),[['robot.steerFront','frontPodS',315],['robot.steerBackLeft','leftPodS',315],['robot.steerBackRight','rightPodS',315]]);
  assert.deepEqual(T.positionSteer(H.rows(project('axon-max-cr')),H),[]);});
