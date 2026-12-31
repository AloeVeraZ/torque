'use strict';
// Calibrate → Mechanisms' chassis (ui/sim-chassis-cal.js): the drivetrain from Simulate, what the robot lacks, and where it
// is on the field from each kind of position sensing, relative to the zero the student sets.
const test=require('node:test'),assert=require('node:assert/strict');
const K=require('../ui/sim-chassis-cal.js'),C=require('../ui/sim-config.js'),L=require('../ui/sim-links.js');
const near=(a,b,tol=.05,what='')=>assert.ok(Math.abs(a-b)<=tol,`${what} ${a} ≈ ${b}`);
const robot=(more={})=>({robot:{drivetrain:'mecanum',wheelDiameterMm:104,devices:{frontLeft:{name:'leftFront',reversed:false},backLeft:{name:'leftBack',reversed:false},frontRight:{name:'rightFront',reversed:true},backRight:{name:'rightBack',reversed:true}},...more.robot},sensors:{localization:'encoders',...more.sensors}});

test('the chassis is what Simulate says, named as the configuration names it',()=>{
  const ch=K.chassisOf(robot(),C);assert.equal(ch.name,'Mecanum · 4 DC motors');assert.deepEqual(ch.motors.map(m=>m.name),['leftFront','rightFront','leftBack','rightBack']);assert.equal(K.measures(ch),'position');
  assert.deepEqual(K.chassisOf({robot:{drivetrain:'tank2'},sensors:{localization:'gyro'}},C).motors.map(m=>m.key),['left','right']);
  assert.equal(K.measures(K.chassisOf({robot:{drivetrain:'tank2'},sensors:{localization:'gyro'}},C)),'heading');});

test('what the robot lacks: a drivetrain scanned from the hub with no Pinpoint',()=>{
  const devs=L.devices([{name:'leftFront',kind:'motor'},{name:'leftBack',kind:'motor'},{name:'rightFront',kind:'motor'},{name:'rightBack',kind:'motor'},{name:'imu',kind:'imu'}],null);
  assert.deepEqual(K.missing(K.chassisOf(robot(),C),devs),[]);
  assert.deepEqual(K.missing(K.chassisOf(robot({sensors:{localization:'fused'}}),C),devs),['pinpoint']);});

test('a Pinpoint: where it is from the zero, in the zero’s own frame',()=>{
  const ch=K.chassisOf(robot({sensors:{localization:'fused'}}),C),t=K.tracker(ch),v=(x,y,h)=>({'i:pinpoint:x':x*25.4,'i:pinpoint:y':y*25.4,'i:pinpoint:h':h});
  assert.equal(t.zero(v(10,20,90)),true);
  // Facing +y of the Pinpoint's frame at the zero: moving +y there is forward from the zero.
  const p=t.update(v(10,32,90));near(p.x,12,.01,'x');near(p.y,0,.01,'y');near(p.h,0,.01,'h');
  near(t.update(v(10,20,-170)).h,100,.01,'heading wraps');});

test('a pod on a reversed drive motor: an old calibration is for the count that motor turned, a new one for the encoder’s own',()=>{
  const F=require('../ui/sim-ftc.js'),at=(odometry,motor)=>{const p=robot({sensors:{localization:'odometry'}});p.robot=C.robot({...p.robot,devices:{...p.robot.devices,frontLeft:{name:'fl',reversed:motor},par:{name:'fl'},perp:{name:'perp'}},odometry},'ftc');
    const ch=K.chassisOf(p,C),t=K.tracker(ch);t.zero({'m:fl:pos':0,'m:perp:pos':0,'i:imu:yaw':0});return [Math.round(t.update({'m:fl:pos':10*ch.podTicksPerIn,'m:perp:pos':0,'i:imu:yaw':0}).x),F.podCountSign(p,'par')];};
  const old={pods:{par:{reversed:true}}},own={pods:{par:{reversed:true}},podCounts:'encoder'};
  assert.deepEqual(at(old,true),[10,-1]);assert.deepEqual(at({pods:{par:{y:3}}},true),[-10,-1]);assert.deepEqual(at(own,true),[-10,1]);assert.deepEqual(at(old,false),[-10,1]);assert.deepEqual(at(undefined,true),[10,1]);
  // Every drivetrain agrees with what Calibrate's checks and the exports take the count as.
  for(const d of Object.keys(C.drives))for(const key of ['frontLeft','left']){const p={setupId:'x',controller:'ftc',sensors:{localization:'odometry'},robot:C.robot({drivetrain:d,devices:{par:{name:'m'},[key]:{name:'m',reversed:true}},odometry:old},'ftc')};
    assert.equal(!!K.chassisOf(p,C).pods[0].turned,F.podCountSign(p,'par')===-1,d+' '+key);}});

test('two pods and the IMU: travel, and a spin in place that moves nothing',()=>{
  const ch=K.chassisOf(robot({sensors:{localization:'odometry'},robot:{devices:{par:{name:'par'},perp:{name:'perp'}}}}),C),t=K.tracker(ch),tpi=ch.podTicksPerIn;
  const v=(f,s,h)=>({'m:par:pos':f*tpi,'m:perp:pos':s*tpi,'i:imu:yaw':h});
  t.zero(v(0,0,0));let p=t.update(v(24,0,0));near(p.x,24,.01);near(p.y,0,.01);
  // Spinning 90° left in place: the forward pod (4 in left) rolls −4·π/2, the strafe pod (3 in behind) −3·π/2; position stays.
  for(let k=1;k<=90;k++)p=t.update(v(24-4*(k*Math.PI/180),-3*(k*Math.PI/180),k));near(p.x,24,.05,'x');near(p.y,0,.05,'y');near(p.h,90,.01);
  // Now facing left, forward travel is +y.
  p=t.update(v(24-4*Math.PI/2+12,-3*Math.PI/2,90));near(p.y,12,.05,'y');});

test('mecanum drive encoders: forward and strafe, with the right side reversed',()=>{
  const ch=K.chassisOf(robot(),C),t=K.tracker(ch),k=ch.driveTicksPerIn;
  const v=(fl,fr,bl,br)=>({'m:leftFront:pos':fl*k,'m:rightFront:pos':-fr*k,'m:leftBack:pos':bl*k,'m:rightBack:pos':-br*k,'i:imu:yaw':0});
  t.zero(v(0,0,0,0));let p=t.update(v(10,10,10,10));near(p.x,10,.01);near(p.y,0,.01);
  p=t.update(v(10-5,10+5,10+5,10-5));near(p.x,10,.01);near(p.y,5,.01,'strafed left');
  assert.equal(K.tracker(ch).update(v(1,1,1,1)),null,'nothing before a zero');});

test('tank: no strafe; a robot with only an IMU gives its heading',()=>{
  const ch=K.chassisOf({robot:{drivetrain:'tank2',devices:{left:{name:'l',reversed:false},right:{name:'r'}}},sensors:{localization:'encoders'}},C),t=K.tracker(ch),k=ch.driveTicksPerIn;
  t.zero({'m:l:pos':0,'m:r:pos':0,'i:imu:yaw':0});near(t.update({'m:l:pos':6*k,'m:r:pos':6*k,'i:imu:yaw':0}).x,6,.01);
  const g=K.tracker(K.chassisOf({robot:{drivetrain:'tank2'},sensors:{localization:'gyro'}},C));g.zero({'i:imu:yaw':5});const p=g.update({'i:imu:yaw':35});near(p.h,30,.01);assert.ok(Number.isNaN(p.x));});

// Setup no longer offers a Pinpoint without its pods. A robot saved with one (pinpointImu) opens with the flag dropped:
// it turns by the Control Hub's IMU and keeps its drive encoders, as any robot without odometry does.
test('a robot saved with a Pinpoint alone turns by the Control Hub’s IMU',()=>{
  assert.equal(C.robot({pinpointImu:true}).pinpointImu,undefined);assert.equal(C.pinpointAlone(C.robot({pinpointImu:true}),'encoders','ftc'),false);
  const ch=K.chassisOf(robot({robot:{pinpointImu:true}}),C);assert.equal(ch.pinpointImu,undefined);assert.equal(K.hubHeading(ch),true);assert.equal(K.pinHeading(ch),false);
  assert.equal(K.pinHeading(K.chassisOf(robot({sensors:{localization:'fused'}}),C)),true);});

test('a measured spot within an inch passes',()=>{assert.ok(K.spotError({x:24,y:0},{x:24.5,y:.5})<=K.PASS_IN);assert.ok(K.spotError({x:24,y:0},{x:26,y:0})>K.PASS_IN);});

test('the CAD’s drive wheels go to the wheel or module they point at, odometry pods left out',()=>{
  const H=require('../ui/sim-hardware.js'),sl=t=>H.DRIVE_SLOTS[t].filter(([k])=>!/^steer/.test(k)).map(([key])=>({key})),j=(id,x,y,extra={})=>({id,origin:[x,y,2],drive:{signal:'wheel'},...extra});
  assert.deepEqual(K.wheelSlots(sl('mecanum'),[j('a',7,7.5),j('b',7,-7.5),j('c',-7,7.5),j('d',-7,-7.5)]),{frontLeft:{x:7,y:7.5,wheels:['a']},frontRight:{x:7,y:-7.5,wheels:['b']},backLeft:{x:-7,y:7.5,wheels:['c']},backRight:{x:-7,y:-7.5,wheels:['d']}});
  const kiwi=K.wheelSlots(sl('kiwiSwerve'),[j('a',6,0),j('b',-3,5.2),j('c',-3,-5.2),j('p',0,2,{kind:'odometry-pod'}),j('q',1,-1,{name:'Odometry wheel'})]);
  assert.deepEqual(Object.keys(kiwi),['front','backLeft','backRight']);assert.equal(kiwi.front.x,6);assert.deepEqual(kiwi.backRight,{x:-3,y:-5.2,wheels:['c']});
  assert.deepEqual(K.wheelSlots(sl('tank2'),[j('a',5,7),j('b',0,7),j('c',-5,7),j('d',5,-7),j('e',0,-7),j('f',-5,-7)]),{left:{x:0,y:7,wheels:['a','b','c']},right:{x:0,y:-7,wheels:['d','e','f']}},'six wheels: each side’s middle');
  assert.deepEqual(K.wheelSlots(sl('mecanum'),[]),{});
  // Origins are in the CAD's frame (here y up, z back): toRobot turns them into robot inches before they are given out.
  const toRobot=([x,,z])=>[-z,x,0],cad=K.wheelSlots(sl('kiwi'),[j('a',0,0,{origin:[0,-2.57,-6.2]}),j('b',0,0,{origin:[5.85,-2.57,3.95]}),j('c',0,0,{origin:[-5.85,-2.57,3.95]})],{toRobot});
  assert.deepEqual(cad,{front:{x:6.2,y:0,wheels:['a']},backLeft:{x:-3.95,y:5.85,wheels:['b']},backRight:{x:-3.95,y:-5.85,wheels:['c']}},'a kiwi from its CAD frame');
  assert.deepEqual(C.robot({wheelPos:{front:{x:6,y:0,from:'cad',bottom:-.4,r:1.02},backLeft:{x:1,y:1,bottom:99}}}).wheelPos,{front:{x:6,y:0,from:'cad',bottom:-.4,r:1.02},backLeft:{x:1,y:1}},'a clicked wheel keeps its height and size');
  assert.deepEqual(C.robot({wheelPos:{front:{x:6,y:0,from:'cad'},steerFront:{x:1,y:1},backLeft:{x:99,y:0}}}).wheelPos,{front:{x:6,y:0,from:'cad'}},'kept in Simulate, sane values only');});

test('a push of a measured distance gives the ticks in an inch, and names a motor that counts backwards or not at all',()=>{
  // A mecanum with no Pinpoint: its drive encoders are what it has, so this is its distance calibration.
  const ch=K.chassisOf(robot(),C),k=ch.nominalTicksPerIn*1.04,at=(fl,fr,bl,br)=>({'m:leftFront:pos':fl,'m:rightFront:pos':-fr,'m:leftBack:pos':bl,'m:rightBack:pos':-br});
  assert.equal(K.rolls(ch),true);assert.equal(K.rolls(K.chassisOf(robot({sensors:{localization:'fused'}}),C)),false,'a Pinpoint robot measures distance with its pods');assert.equal(K.rolls(K.chassisOf(robot({sensors:{localization:'gyro'}}),C)),false,'heading only: no distance to calibrate');
  const r=K.rollOf(ch,at(100,100,100,100),at(100+48*k,100+48*k,100+48*k,100+48*k));
  near(r.ticksPerIn,k,.01,'ticks an inch');near(r.errorPct,4,.05,'4% more than the wheel size says');assert.equal(r.ok,true);
  const bad=K.rollOf(ch,at(0,0,0,0),at(48*k,-48*k,48*k,2));assert.equal(bad.ok,false);assert.deepEqual(bad.rows.map(x=>[x.backwards,x.weak]),[[false,false],[true,false],[false,false],[false,true]]);
  near(bad.ticksPerIn,k,.01,'the motor that hardly counted is left out');
  assert.match(K.rollOf(ch,at(0,0,0,0),at(3,3,3,3)).problem,/hardly counted/);assert.match(K.rollOf(ch,{},{}).problem,/No encoder reading/);
  // The measured figure is then what the chassis counts distance with.
  near(K.chassisOf({...robot(),calibration:{chassis:{roll:{ticksPerIn:50}}}},C).driveTicksPerIn,50,1e-9);});

test('what was checked is written as constants for the team’s code: a mecanum, and a Kiwi swerve with its pods',()=>{
  const links=[{causes:[{name:'rightFront'}],effect:{key:'m:rightFront:pos',dir:-1},result:{state:'pass'}}];
  const mec=K.codeOf({ch:K.chassisOf(robot(),C),rec:{roll:{ticksPerIn:45.5,inches:48},pods:{frontLeft:{drive:true,enc:1}}},links,config:'aloetest',date:'2026-11-10'});
  assert.match(mec,/public final class TorqueCalibration \{/);assert.match(mec,/DRIVE_TICKS_PER_INCH = 45\.5; \/\/ measured by pushing 48 in/);
  assert.match(mec,/LEFT_FRONT_REVERSED = false;\n/);assert.match(mec,/LEFT_FRONT_ENCODER_SIGN = 1;\n/);assert.match(mec,/RIGHT_FRONT_REVERSED = true; \/\/ not checked yet/);assert.match(mec,/RIGHT_FRONT_ENCODER_SIGN = -1;/,'Electronics’ link, until it is checked here');
  assert.match(mec,/LEFT_BACK_ENCODER_SIGN = 1; \/\/ not checked yet/);assert.match(mec,/IMU_HEADING_SCALE = 1\.0; \/\/ not corrected/);assert.doesNotMatch(mec,/STEER/,'no steering on a mecanum');
  const kiwi={robot:{drivetrain:'kiwiSwerve',devices:{front:{name:'frontPod'},backLeft:{name:'leftPod'},backRight:{name:'rightPod',reversed:true}},odometry:{imu:{scale:1.00123}}},sensors:{localization:'encoders'}},ch=K.chassisOf(kiwi,C);
  assert.deepEqual(ch.motors.map(m=>m.name),['frontPod','leftPod','rightPod']);assert.equal(C.robot(kiwi.robot,'ftc').devices.backRight.reversed,true,'a reversed pod motor is kept with the setup');
  // A swerve on drive encoders and the IMU measures its heading only: no distance to calibrate, none in the code.
  assert.equal(K.measures(ch),'heading');assert.equal(K.rolls(ch),false);
  const steer=[{key:'robot.steerFront',name:'frontPodE',servo:'frontPodS',volts:3.3},{key:'robot.steerBackLeft',name:'leftPodE',servo:'leftPodS',volts:3.3}];
  assert.deepEqual(K.podsOf(ch,steer).map(q=>[q.key,q.label,q.steer?.name||null]),[['front','Front','frontPodE'],['backLeft','Back left','leftPodE'],['backRight','Back right',null]]);
  const sw=K.codeOf({ch,rec:{steer:{zero:{frontPodE:1.652}},pods:{front:{left:true,right:true,drive:true,sense:-1,enc:-1}}},links:[{causes:[{name:'frontPodS'}],effect:{key:'a:frontPodE',dir:-1},result:{state:'pass'}}],steer});
  assert.match(sw,/IMU_HEADING_SCALE = 1\.00123; \/\/ measured/);assert.match(sw,/FRONT_POD_E_ZERO_VOLTS = 1\.6520;\n/);assert.match(sw,/FRONT_POD_E_ENCODER_SIGN = -1;\n/);
  assert.match(sw,/FRONT_POD_S_SERVO_SIGN = 1;\n/,'the servo lowers the reading, and a lower reading is left');assert.match(sw,/FRONT_POD_ENCODER_SIGN = -1;\n/);assert.match(sw,/RIGHT_POD_REVERSED = true; \/\/ not checked yet/);
  assert.match(sw,/LEFT_POD_E_ZERO_VOLTS = 0\.0; \/\/ not set/);assert.match(sw,/LEFT_POD_E_ENCODER_SIGN = 1; \/\/ not checked yet/);assert.doesNotMatch(sw,/DRIVE_TICKS_PER_INCH/);
  assert.equal(sw.split('{').length,sw.split('}').length);for(const l of sw.split('\n').filter(x=>/public static final/.test(x)&&!/class Steer/.test(x)))assert.match(l,/^    public static final (double|int|boolean) [A-Z0-9_]+ = (-?[0-9.]+|true|false);/);});

test('a pod’s quarter turns: the reading to hold, the angle a reading is, and the loop Torque Debug runs',()=>{
  // Zero at 1.0 V of 3.3: a quarter turn left is a quarter of the span up, and the other way with the sense turned round.
  near(K.steerTarget(1,90,3.3),1.825,1e-9);near(K.steerTarget(1,-90,3.3),.175,1e-9);near(K.steerTarget(1,90,3.3,-1),.175,1e-9);
  near(K.steerTarget(.5,-90,3.3),.5-.825+3.3,1e-9,'past the end of the encoder, it comes round');
  near(K.steerAngle(1.825,1,3.3),90,1e-9);near(K.steerAngle(.175,1,3.3,-1),90,1e-9);near(K.steerAngle(2.975,.5,3.3),-90,1e-9,'the short way round');
  const q=K.steerLoop({servo:'frontPodS',name:'frontPodE'},1.825,-1,3.3).split('\t');
  assert.deepEqual(q.slice(0,5),['Q','frontPodS','ana:frontPodE','pos','1.8250']);assert.ok(+q[5]<0&&+q[7]<0&&+q[9]<0,'a servo that lowers the reading is driven the other way');assert.equal(q[5],'-0.3000','gentle until the pod is tuned');assert.equal(q.length,14,'an untuned pod runs the plain loop: no nudge fields');
  near(+q[11],.6*1.5/360*3.3,1e-4,'the loop rests well inside the degree and a half allowed, not on its edge');near(+K.steerLoop({servo:'s',name:'e'},1,1,3.3,undefined,3).split('\t')[11],.6*3/360*3.3,1e-4,'or inside what the team allows');assert.equal(q[12],'3.3','the short way round one turn');assert.equal(K.TOL_DEG,1.5);});

test('a pod’s steering is tuned from how its own servo answers',()=>{
  // A servo that turns the reading at 5 V/s at full power, 80 ms after it is told, run at 30%: 1.5 V/s from 0.08 s on.
  const run=(kv,L,u,sign=1)=>Array.from({length:12},(_,i)=>{const t=(i+1)*.04;return [t,sign*Math.max(0,t-L)*kv*u];});
  const p=K.plantOf(run(5,.08,.3),.3);near(p.Kv,5,.01,'speed at full power');near(p.L,.08,.005,'the wait');assert.equal(p.g,1);
  assert.equal(K.plantOf(run(5,.08,.3,-1),.3).g,-1,'which way it moves the reading comes from the run itself');assert.equal(K.plantOf(run(0,.08,.3),.3),null,'it never moved');assert.equal(K.plantOf([[0,0]],.3),null);
  // A quick servo with a long wait gets less proportional than a slow one; at most full power from 30° out to start (the search may go further).
  const quick=K.gainsOf({Kv:8,L:.12,breakaway:.07}),slow=K.gainsOf({Kv:1,L:.03,breakaway:.1});
  near(quick.kP,.5/(8*.12),.002);assert.ok(quick.kP<slow.kP);near(slow.kP,1/(30/360*3.3),.002,'full power from 30° out, no more to start with');near(quick.kS,.056,.001,'without a measured keep-going power, 0.8 of the start-up power');assert.ok(quick.kI>0,'an integral to close the last degrees');
  // Static above kinetic friction: the kick is what keeps it turning; the integral supplies the rest it takes to start.
  const sticky=K.gainsOf({Kv:4,L:.04,breakaway:.2,keep:.14});near(sticky.kS,.14,.001);assert.ok(sticky.kI>K.gainsOf({Kv:4,L:.04,breakaway:.15,keep:.14}).kI,'more stiction, more integral');assert.ok(quick.kD>0);
  // A test turn that swings past and hunts is not steady; one that arrives and stays is.
  const hunting=Array.from({length:60},(_,i)=>[i*.04,45*Math.cos(i*.5)*Math.exp(-i*.01)]),good=Array.from({length:60},(_,i)=>[i*.04,45*Math.exp(-i*.25)]);
  const h=K.stepStats(hunting),ok=K.stepStats(good);assert.ok(h.crossings>3&&h.overshoot>20&&!K.steady(h));assert.equal(ok.crossings,0);assert.equal(ok.overshoot,0);assert.ok(ok.settle>0&&ok.settle<1.2);assert.ok(K.steady(ok));
  assert.equal(K.steady(K.stepStats(Array.from({length:40},(_,i)=>[i*.04,10]))),false,'stopped short is not there');
  // Arrived and held still, but the Control Hub's analog reading wanders ±0.4° (0.8° peak to peak): with that noise measured,
  // it is steady; the same trace read as if the encoder were silent looks like hunting.
  const still=[...Array.from({length:15},(_,i)=>[i*.04,45*Math.exp(-i*.4)]),...Array.from({length:60},(_,i)=>[.6+i*.04,i%2?.4:-.4])];
  assert.ok(K.oscillates(K.stepStats(still,1.5)),'without the noise it reads as hunting');assert.ok(K.steady(K.stepStats(still,1.5,.8),1.8),'with it, a pod holding still passes');
  const real=[...still.slice(0,15),...Array.from({length:60},(_,i)=>[.6+i*.04,i%6<3?1.4:-1.4])];assert.ok(K.oscillates(K.stepStats(real,1.5,.8)),'a real swing well past the noise still fails');
  // The loop Torque Debug runs takes those gains, turned round for a servo that lowers the reading.
  const q=K.steerLoop({servo:'leftPodS',name:'leftPodE'},1.568,-1,3.3,{kP:.25,kD:.01,kS:.04}).split('\t');assert.deepEqual([q[5],q[7],q[9]],['-0.2500','-0.01000','-0.040']);
  // A pod tuned on the robot runs the steering law instead ("S", then what was measured): K turned round for that servo,
  // the stop time and creep each way, the speeds, the zone, what a push from rest gives, and how far out it eases.
  const tuned={kP:40,leadP:.083,leadN:.071,cP:.115,cN:.085,vP:.3,vN:.4,slope:19,vmax:4.4,rP:1.1,rN:.65,zone:.0733,ease:.0092,still:.11,lag:.14};
  const sq=K.steerLoop({servo:'leftPodS',name:'leftPodE'},1.568,-1,3.3,tuned).split('\t');assert.equal(sq[5],'-40.000');assert.deepEqual(sq.slice(6,11),['0','0','0','0','0']);
  assert.deepEqual(sq.slice(14),['S','0.0830','0.0710','0.115','0.085','0.3000','0.4000','19.000','4.400','0.0733','1.1000','0.6500','0.1100','0.140','0.0092']);
  // And they go to the team's code in degrees.
  const kiwi={robot:{drivetrain:'kiwiSwerve',devices:{front:{name:'frontPod'},backLeft:{name:'leftPod'},backRight:{name:'rightPod'}}},sensors:{localization:'encoders'}};
  const rec=pid=>({steer:{zero:{leftPodE:.743}},pods:{backLeft:{left:true,right:true,sense:1,pid}}}),steer=[{key:'robot.steerBackLeft',name:'leftPodE',servo:'leftPodS',volts:3.6}],ch=K.chassisOf(kiwi,C);
  const code=K.codeOf({ch,rec:rec({v:6,...tuned,g:-1}),steer});
  assert.match(code,/LEFT_POD_S_SERVO_SIGN = -1;\n/,'the tuned direction, not Electronics’ link');assert.match(code,/LEFT_POD_S_GAIN = 40; /);assert.match(code,/LEFT_POD_S_LEAD_P_SECONDS = 0\.083; \/\/ a command takes this long to show/);assert.match(code,/LEFT_POD_S_LEAD_N_SECONDS = 0\.071;/);
  assert.match(code,/LEFT_POD_S_CREEP_P = 0\.115; \/\/ the least power that keeps it turning/);assert.match(code,/LEFT_POD_S_CREEP_P_DEGREES_A_SECOND = 30;/);assert.match(code,/LEFT_POD_S_TOP_DEGREES_A_SECOND = 440;/);
  assert.match(code,/LEFT_POD_S_PUSH_P_DEGREES_A_SECOND = 110; \/\/ what a push from rest gives/);assert.match(code,/LEFT_POD_S_ZONE_DEGREES = 7\.33; /);assert.match(code,/LEFT_POD_S_EASE_DEGREES = 0\.92; /);assert.match(code,/LEFT_POD_S_STILL_DEGREES_A_SECOND = 11; /);
  // Gains from an older Torque's tuner are not the law's numbers: they are left out, and Calibrate asks for a new tune.
  assert.doesNotMatch(K.codeOf({ch,rec:rec({v:4,kP:.36,kD:.009,kS:.04,pulse:.08,zone:.05,still:.1,lag:7,g:-1}),steer}),/LEFT_POD_S_GAIN|LEFT_POD_S_KP/);
  // A tune measured on the simulated robot (pid.sim) is not this pod's either: its gains are left out of the team's code.
  assert.doesNotMatch(K.codeOf({ch,rec:rec({v:6,...tuned,g:-1,sim:true}),steer}),/LEFT_POD_S_GAIN|LEFT_POD_S_LEAD_P_SECONDS|LEFT_POD_S_CREEP_P/);
  // With the loop itself, to copy into teleop and autonomous: the same Steer class the TeleOp runs.
  assert.match(code,/STEER_TOLERANCE_DEGREES = 1\.5;/);assert.match(code,/public static final class Steer \{/);assert.match(code,/double step\(double error, double angle, double dt\) \{/);assert.match(code,/servo\.setPower\(steer\.step\(error, angle, secondsSinceTheLastStep\)\);/);
  assert.equal(code.split('{').length,code.split('}').length,'braces balance');});

test('the tune looks for the quickest quarter turn that stays accurate, and the team sets how far off is allowed',()=>{
  const good=settle=>({settle,overshoot:.5,crossings:1}),hot={settle:null,overshoot:9,crossings:6},short={settle:null,overshoot:0,crossings:0},base={kP:.2,kD:.006,kS:.05,g:-1};
  // Steady: a third more each time, until one is not; then it stops, and the quickest steady one is kept.
  const up=K.nextTry([{pid:base,stats:good(.6)}]);near(up.kP,.27,1e-9);near(up.kD,.0081,1e-9);assert.equal(up.kS,.05);assert.equal(up.g,-1);
  const tries=[{pid:base,stats:good(.6)},{pid:up,stats:good(.42)},{pid:{...up,kP:.365},stats:hot}];assert.equal(K.nextTry(tries),null);assert.equal(K.bestTry(tries).pid.kP,.27,'the quickest that stayed accurate');
  // Too much from the start: down until one is steady, then no climbing back.
  near(K.nextTry([{pid:base,stats:hot}]).kP,.12,1e-9);assert.equal(K.nextTry([{pid:base,stats:hot},{pid:{...base,kP:.12},stats:good(.8)}]),null);assert.equal(K.bestTry([{pid:base,stats:hot}]),null);
  // Stopped short without swinging: more push against friction, not less gain.
  assert.deepEqual(K.nextTry([{pid:base,stats:short}]),{...base,kS:.07});
  assert.equal(K.nextTry(Array.from({length:9},()=>({pid:base,stats:good(.5)}))),null,'nine turns at most');assert.equal(K.nextTry([{pid:{...base,kP:15},stats:good(.3)}]),null,'no point past the highest gain');assert.ok(K.nextTry([{pid:{...base,kP:4},stats:good(.3)}]),'still steady at 4: it keeps going, for a snappier pod');
  // What is allowed: a degree and a half each way unless the team picks otherwise, and only from the list.
  assert.deepEqual(K.tolOf({}),{plus:1.5,minus:1.5});assert.deepEqual(K.tolOf({tol:{plus:3,minus:.5}}),{plus:3,minus:.5});assert.deepEqual(K.tolOf({tol:{plus:40,minus:'x'}}),{plus:1.5,minus:1.5});
  const kiwi={robot:{drivetrain:'kiwiSwerve',devices:{front:{name:'frontPod'}}},sensors:{localization:'encoders'}};
  assert.match(K.codeOf({ch:K.chassisOf(kiwi,C),rec:{tol:{plus:3,minus:1}},steer:[{key:'robot.steerFront',name:'frontPodE',servo:'frontPodS',volts:3.3}]}),/STEER_TOLERANCE_DEGREES = 1;/,'the code holds the tighter side');});


test('the long tune tries each gain up and down and keeps what made the turn better',()=>{
  // The best turn is at kP 0.5, kI 0, kD 0.02; the cost grows with the distance from it.
  const cost=([p,i,d])=>Math.abs(p-.5)+Math.abs(i)*2+Math.abs(d-.02)*10;let s=K.searchStart([.2,0,.005],[.05,.1,.003]);const first=cost(s.p);
  for(let n=0;n<120;n++)s=K.searchStep(s,cost(s.p));
  assert.ok(s.best<first/8,`it got much better: ${first} to ${s.best}`);near(s.bestP[0],.5,.06,'kP');near(s.bestP[1],0,.02,'kI stayed out');near(s.bestP[2],.02,.006,'kD');assert.ok(s.bestP.every(v=>v>=0),'no gain goes below zero');
  // A turn that never settled costs more than any that did; a quicker steady turn costs less than a slower one.
  const fast={settle:.3,overshoot:1,crossings:1},slow={settle:.6,overshoot:0,crossings:0},never={settle:null,overshoot:2,crossings:5};
  assert.ok(K.costOf(fast)<K.costOf(slow)&&K.costOf(slow)<K.costOf(never)&&K.costOf(never)<K.costOf(null));
  // The loop Torque Debug runs carries the integral gain too, turned round with the others.
  assert.equal(K.steerLoop({servo:'s',name:'e'},1,-1,3.3,{kP:.3,kI:.2,kD:.01,kS:.04}).split('\t')[6],'-0.200');});

test('a turn that hunts after it arrives is caught as oscillating, even inside the tolerance',()=>{
  // Arrives in 0.4 s, then: still; or wobbling ±0.5° four times a second; or swinging out of the tolerance and back.
  const arrive=i=>45*Math.exp(-i*.35),run=after=>Array.from({length:70},(_,i)=>[i*.04,i<20?arrive(i):after(i-20)]);
  const still=K.stepStats(run(()=>.1)),buzz=K.stepStats(run(k=>.5*Math.sin(k*1.0))),wild=K.stepStats(run(k=>4*Math.sin(k*.6)));
  assert.equal(still.hunt,0);assert.ok(still.held>1.8&&still.swing<.3);assert.equal(K.oscillates(still),false);assert.ok(K.steady(still,1.8),'held still for the whole watch');
  assert.ok(buzz.hunt>=3&&buzz.swing>.6,JSON.stringify(buzz));assert.equal(buzz.settle!==null,true,'it never left the tolerance');assert.equal(K.oscillates(buzz),true);assert.equal(K.steady(buzz),false);
  assert.equal(K.steady(wild,1.8),false,'in and out of the tolerance is not holding');assert.ok(wild.held<1.8);
  // And it costs: hunting gains lose to calm ones however quick they got there.
  assert.ok(K.costOf(buzz)>K.costOf(still)+3);assert.ok(K.costOf({settle:.3,overshoot:0,crossings:0,hunt:1,swing:.3})>K.costOf({settle:.3,overshoot:0,crossings:0,hunt:0,swing:0}));
  // Watched for too short a time to say: not steady for a longer hold.
  assert.equal(K.steady({settle:.4,held:.3,overshoot:0,crossings:0,hunt:0,swing:0},1.8),false);assert.equal(K.steady({settle:.4,held:.3,overshoot:0,crossings:0,hunt:0,swing:0}),true);});


test('a drive motor with no direction set turns as the exports turn it: a mecanum or tank robot\u2019s left side reversed, a swerve\u2019s forward',()=>{
  const ch=d=>K.chassisOf({robot:{drivetrain:d,wheelDiameterMm:104,devices:{}},sensors:{localization:'encoders'}},C);
  assert.deepEqual(ch('mecanum').motors.map(m=>[m.key,m.reversed]),[['frontLeft',true],['frontRight',false],['backLeft',true],['backRight',false]]);
  assert.ok(ch('tank').motors.filter(m=>/left/i.test(m.key)).every(m=>m.reversed)&&ch('tank').motors.filter(m=>!/left/i.test(m.key)).every(m=>!m.reversed));
  assert.ok(ch('kiwiSwerve').motors.every(m=>m.reversed===false),'a swerve keeps forward: its pods are checked one by one');
  // Said in Setup or by Calibrate, a direction is kept as said.
  assert.equal(K.chassisOf({robot:{drivetrain:'mecanum',devices:{frontLeft:{reversed:false}}},sensors:{localization:'encoders'}},C).motors[0].reversed,false);
});

test('the chassis as one: four moves, and what each wheel should be seen to do, for every drivetrain',()=>{
  const of=(drivetrain)=>K.togetherMoves(K.chassisOf({robot:{drivetrain},sensors:{}},C)),pw=m=>Object.fromEntries(m.wheels.map(w=>[w.key,w.power]));
  const mec=of('mecanum');assert.deepEqual(mec.map(m=>m.label),['Drive forward','Drive backward','Slide left','Slide right']);
  assert.deepEqual(pw(mec[0]),{frontLeft:1,frontRight:1,backLeft:1,backRight:1});assert.deepEqual(pw(mec[2]),{frontLeft:-1,frontRight:1,backLeft:1,backRight:-1});assert.deepEqual(mec[3].wheels.map(w=>w.does),['rolls forward','rolls backward','rolls backward','rolls forward']);
  const tank=of('tank');assert.deepEqual(tank.map(m=>m.label),['Drive forward','Drive backward','Turn left','Turn right'],'it cannot slide, so it turns');assert.deepEqual(pw(tank[2]),{frontLeft:-1,frontRight:1,backLeft:-1,backRight:1});
  const kiwi=of('kiwi');assert.equal(kiwi[0].wheels.find(w=>w.key==='front').does,'stays still','a kiwi’s front wheel does not roll driving forward');assert.equal(kiwi[2].wheels.find(w=>w.key==='front').power,1);
  const sw=of('kiwiSwerve');assert.deepEqual(sw.map(m=>m.deg),[0,0,90,-90],'a swerve points its wheels the way it goes');assert.ok(sw[1].wheels.every(w=>w.power===-1));assert.ok(sw[2].wheels.every(w=>w.power===1&&/points to the robot’s left/.test(w.does)));});

test('the heading the code turns by: a quarter turn to the left by hand says which way round the IMU counts',()=>{
  assert.deepEqual(K.quarterTurn(88.4),{ok:true,measured:88.4,backwards:false,offDeg:-1.6});assert.equal(K.quarterTurn(-91.2).backwards,true);assert.match(K.quarterTurn(20).problem,/not a quarter turn/);assert.match(K.quarterTurn(170).problem,/not a quarter turn/);assert.match(K.quarterTurn(NaN).problem,/nothing/);
  // Kept with the robot, and what the autonomous, the TeleOp and the calibration class multiply the yaw by.
  const rev=C.robot({drivetrain:'mecanum',odometry:{imu:{reversed:true,scale:1.02}}},'ftc'),ch=K.chassisOf({robot:rev,sensors:{localization:'encoders'}},C);
  assert.deepEqual(rev.odometry.imu,{scale:1.02,reversed:true});assert.equal(K.imuFactor(ch),-1.02);assert.equal(K.hubHeading(ch),true);assert.equal(K.hubHeading(K.chassisOf({robot:rev,sensors:{localization:'fused'}},C)),false,'a Pinpoint turns with its own IMU');
  assert.equal(C.robot({drivetrain:'mecanum',odometry:{imu:{reversed:false}}},'ftc').odometry,undefined,'nothing kept when it counts the right way');
  const F=require('../ui/sim-ftc.js');assert.equal(F.hardware(rev,'encoders').imuScale,-1.02);assert.equal(F.hardware(C.robot({drivetrain:'mecanum'},'ftc'),'encoders').imuScale,1);
  const tr=K.tracker(ch);tr.zero({'i:imu:yaw':10,'m:frontLeft:pos':0,'m:frontRight:pos':0,'m:backLeft:pos':0,'m:backRight:pos':0});
  near(tr.update({'i:imu:yaw':-80,'m:frontLeft:pos':0,'m:frontRight:pos':0,'m:backLeft:pos':0,'m:backRight:pos':0}).h,91.8,.1,'a reading that falls is a turn to the left');});

test('which way is left comes from Electronics’ left turn, read against Setup’s hub facing; a robot tuned before it keeps working',()=>{
  const at=(robot,cal,loc='encoders')=>K.chassisOf({robot:C.robot({drivetrain:'mecanum',...robot},'ftc'),sensors:{localization:loc},calibration:cal},C);
  const left=(sign,axis='Z',mount)=>({electronics:{left:[{name:'imu',kind:'hub',axis,sign,where:'Control Hub',at:'2026-11-24',...(mount?{mount}:{})}]}});
  // Logo up in Setup: the left turn alone says the way round, whatever Setup's robot.odometry still says.
  assert.equal(K.imuFactor(at({},left(1))),1);assert.equal(K.imuFactor(at({odometry:{imu:{reversed:true}}},left(1))),1,'the record wins over the old flag');
  assert.equal(K.imuFactor(at({},left(-1))),-1);assert.equal(K.liveFactor(at({},left(-1))),-1);
  // Logo down in Setup and the turn about Z counting up: the code reads the hub told it is upside down, so it counts the other way; the live yaw (the hub as it lies) does not.
  const down=at({hubLogo:'down',hubUsb:'forward'},left(1));assert.equal(K.imuFactor(down),-1);assert.equal(K.liveFactor(down),1);
  // Setup has another axis up: the record says so (imuFacing), and nothing is flipped.
  const side=at({},left(1,'Y'));assert.equal(side.imuFacing,true);assert.equal(K.imuFactor(side),1);
  assert.equal(K.imuFactor(at({odometry:{imu:{reversed:true}}},left(1,'Y'))),-1,'then it goes by Setup’s reversed, never a bare 1');
  assert.equal(K.headLeft(at({},left(1))).sign,1);assert.equal(K.headLeft(at({},{})),null,'not turned left yet');
  // Before the left turn: a robot whose tuning found the hub reversed, or that was tuned at all, reads the same as before.
  const never=at({odometry:{imu:{reversed:true}}},{});assert.equal(K.imuFactor(never),-1,'Setup’s reversed still counts');assert.equal(K.headLeft(never),null,'but never tuned, it is not a tuning’s answer');
  const old=at({odometry:{imu:{reversed:true}}},{chassis:{turnTune:{standard:{top:.8,at:'2026-11-20'}}}});assert.equal(K.imuFactor(old),-1);assert.deepEqual([K.headLeft(old).from,K.headLeft(old).axis,K.headLeft(old).sign],['tuning','Z',-1]);
  const tuned=at({},{chassis:{turnTune:{standard:{top:.8,at:'2026-11-20'}}}});assert.equal(K.headLeft(tuned).sign,1);assert.equal(K.imuFactor(tuned),1);
  // A Pinpoint alone: its own left turn, or a tuning's old backwards.
  const pinDevs={devices:{pinpoint:{name:'pinpoint'}}};
  const pin=(cal)=>K.chassisOf({robot:C.robot({drivetrain:'mecanum',...pinDevs},'ftc'),sensors:{localization:'gyro'},controller:'ftc',calibration:cal},{...C,pinpointAlone:()=>true});
  assert.equal(pin({electronics:{left:[{name:'pinpoint',kind:'pinpoint',axis:'heading',sign:-1,alone:true}]}}).pinpointSign,-1);
  assert.equal(pin({chassis:{turnTune:{backwards:true,standard:{top:.8,at:'x'}}}}).pinpointSign,-1,'an old tuning’s backwards');assert.equal(pin({}).pinpointSign,1);assert.equal(pin({chassis:{turnTune:{backwards:true}}}).pinLeft,undefined,'a backwards with no tuning is no record');
  // The fused Pinpoint (with pods) turns by its own heading too.
  assert.equal(at(pinDevs,{electronics:{left:[{name:'pinpoint',kind:'pinpoint',axis:'heading',sign:-1}]}},'fused').pinSign,-1);});

test('a left turn made with another hub facing in Setup is out of date: the heading goes by Setup’s reversed, and Run test asks again',()=>{
  const at=(robot,cal)=>K.chassisOf({robot:C.robot({drivetrain:'mecanum',...robot},'ftc'),sensors:{localization:'encoders'},calibration:cal},C);
  const cal={electronics:{left:[{name:'imu',kind:'hub',axis:'Z',sign:1,where:'Control Hub',mount:{logo:'up',usb:'forward'}}]}};
  // Turned left with the logo Top; the hub is then turned over on the robot and Setup told (logo Bottom).
  const now=at({hubLogo:'down',hubUsb:'forward',odometry:{imu:{reversed:true}}},cal);assert.equal(now.imuStale,true);assert.equal(now.imuSign,undefined);assert.equal(now.imuLive,undefined);
  assert.equal(K.imuFactor(now),-1,'Setup’s copy, untouched');assert.equal(K.headLeft(now),null,'Run test asks for the turn again');
  assert.equal(K.leftSync({robot:C.robot({drivetrain:'mecanum',hubLogo:'down',hubUsb:'forward'},'ftc'),sensors:{localization:'encoders'},calibration:structuredClone(cal)},C).reversed,undefined,'and nothing is written from it');
  assert.equal(at({},cal).imuStale,undefined,'the facing it was made with');});

test('leftSync: an old tuning written into the one record, Setup’s reversed written from it, and a second pass changes nothing',()=>{
  const project={robot:C.robot({drivetrain:'mecanum'},'ftc'),sensors:{localization:'encoders'},calibration:{chassis:{turnTune:{backwards:true,standard:{top:.8,at:'2026-11-20'}}},electronics:{left:[{name:'imu',kind:'hub',axis:'Z',sign:-1,mount:{logo:'up',usb:'forward'}}]}}};
  const setReversed=on=>{project.robot=C.robot({...project.robot,odometry:on?{imu:{reversed:true}}:{}},'ftc');};
  const first=K.leftSync(project,C);assert.equal(first.changed,true,'turnTune.backwards goes');assert.equal(first.reversed,true,'Setup’s copy has to say reversed');assert.equal('backwards' in project.calibration.chassis.turnTune,false);
  setReversed(first.reversed);assert.deepEqual(K.leftSync(project,C),{changed:false,reversed:undefined},'settled after one pass');
  // A robot tuned before the left turn: its tuning's answer becomes the record, with Setup's facing as it is now.
  const old={robot:C.robot({drivetrain:'mecanum',odometry:{imu:{reversed:true}}},'ftc'),sensors:{localization:'encoders'},calibration:{chassis:{turnTune:{standard:{top:.8,at:'2026-11-20'}}},hub:{readout:[{name:'imu',kind:'imu',hub:'expansion2'}]}}};
  assert.deepEqual(K.leftSync(old,C),{changed:true,reversed:undefined});const rec=L.leftOf(old.calibration,'imu');assert.deepEqual([rec.axis,rec.sign,rec.from,rec.where,rec.mount],['Z',-1,'tuning','Expansion Hub 2',{logo:'up',usb:'forward'}]);
  assert.deepEqual(K.leftSync(old,C),{changed:false,reversed:undefined});});

test('the swap is offered only where swapping the left and right drive motors can change the turn',()=>{
  const of=type=>K.chassisOf({robot:C.robot({drivetrain:type},'ftc'),sensors:{localization:'encoders'}},C);
  for(const t of ['mecanum','tank','tank2','xdrive'])assert.equal(K.canSwap(of(t)),true,t);
  assert.equal(K.canSwap(of('kiwi')),false,'a kiwi’s front wheel has no other side');});

test('turning on the spot: gentle until the robot is tuned, then the standard or the aggressive tuning, as the team picks',()=>{
  assert.deepEqual(K.turnOf({}),{top:.5,least:.07,slowFrom:60,brake:.002,done:1.5,lag:.02,readMs:NaN,measured:false,which:''});assert.deepEqual(K.turnOf(null),K.turnOf({}));assert.equal(K.imuDone({}),false);
  const std={top:.6,least:.08,slowFrom:70,brake:.0017,done:2,at:'2026-11-20'},hard={top:.9,least:.08,slowFrom:45,brake:.0016,done:2,at:'2026-11-20'};
  assert.deepEqual(K.turnOf({turnTune:{standard:std}}),{top:.6,least:.08,slowFrom:70,brake:.0017,done:2,lag:.02,readMs:NaN,measured:true,which:'standard'});assert.equal(K.turnOf({turnTune:{standard:{...std,lag:.031,readMs:26}}}).lag,.031,'a slow IMU read is allowed for');assert.equal(K.imuDone({turnTune:{standard:std}}),true);
  assert.equal(K.turnOf({turnTune:{standard:std,aggressive:hard}}).top,.6,'the standard one until the team picks the aggressive one');assert.equal(K.turnOf({turnTune:{standard:std,aggressive:hard,use:'aggressive'}}).which,'aggressive');
  assert.equal(K.turnOf({turnTune:{standard:std,aggressive:{none:true,done:2,at:'x'},use:'aggressive'}}).top,.6,'an aggressive tuning where nothing landed is never used');
  assert.equal(K.imuDone({turnTune:{standard:{none:true,done:2,at:'x'}}}),false,'a standard tuning where nothing landed is not done');assert.equal(K.imuDone({turnTune:{top:.4,at:'x'}}),true,'a tuning from before counts as the standard one');
  assert.equal(K.turnOf({turnTune:{standard:{...std,top:9,least:-1}}}).top,1,'held to sane limits');
  const T=require('../ui/sim-chassis-teleop.js'),mec={kind:'mecanum',motors:[{key:'frontLeft',name:'a'}],imu:{name:'imu'}};
  const by=turn=>T.turnLineOf({job:'test',motors:[{name:'a',power:1}],turn}).line.split('\t').slice(4,9).join(' ');assert.equal(by(undefined),'0.5 0.07 60 0.002 0.02','the default turn limit');assert.equal(by(K.turnOf({turnTune:{standard:std}})).split(' ').slice(0,3).join(' '),'0.6 0.08 70','the turn test turns by what tuning measured');
  const src=require('../ui/sim-follower-source.js');assert.match(src,/public double turnTop=\.25, turnLeast=\.07,/);assert.match(src,/if\(mode==Mode\.HOLDING\)\{double ahead=angle\(desiredHeading-\(p\.heading\+v\.heading\*config\.turnLag\)\)/,'the turn goes by where it will be once the late heading catches up');assert.match(src,/public double turnLag=\.02;/);
  const fsrc=require('node:fs').readFileSync(require('node:path').join(__dirname,'../ui/sim-ftc.js'),'utf8');assert.match(fsrc,/config\.turnTop=\$\{n\(tn\.top\)\}; config\.turnLeast=\$\{n\(tn\.least\)\}; config\.turnSlow=Math\.toRadians\(\$\{n\(tn\.slowFrom\)\}\)/);});

test('the highest turn power IMU tuning kept is what the autonomous turns at, on the robot and in Simulate (the same OnBot Java export)',()=>{
  const K=require('../ui/sim-chassis-cal.js'),F=require('../ui/sim-ftc.js'),Mech=require('../ui/sim-mechanisms.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js');
  const rec={turnTune:{v2:true,standard:{top:.85,least:.08,slowFrom:70,brake:.0017,done:2,at:'x'}}},tn=K.turnOf(rec);assert.equal(tn.top,.85);assert.equal(K.imuDone(rec),true,'a tuning that landed is done: there is no Check it');
  assert.equal(K.imuDone({turnTune:{...rec.turnTune,leftChanged:{at:'y'}}}),false,'which way is left changed since: Run test again');
  const start={x:9.83,y:27,heading:0},route=P.plan({start,zones:[],pins:[{x:40,y:30}],clearance:2},{front:8.5,rear:8.5,half:8.5}),layout={name:'Turn power',start,zones:[]};
  const out=F.onBotJava({route,layout,tuning:{},robot:{drivetrain:'mecanum',length:17,width:17,heightIn:12,driveRpm:312,intakeIn:0},localization:'gyro',mechanisms:Mech.sanitize({enabled:false}),target:{x:59,y:58},setupName:'Turn power',turn:tn,routeJava:X.java(route,layout,{polygon:P.polygon})});
  const java=Object.values(out.files).join('\n');assert.match(java,/config\.turnTop=0\.85;/,'the robot’s autonomous, which Simulate’s Run plays as it is');});

test('why a check cannot move the robot is said once per step, in the full-size block above its buttons, and not once it can',()=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:require('../ui/sim-hardware.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js'),DeckTune:require('../ui/sim-tune.js'),DeckLinks:L,DeckSimFtc:require('../ui/sim-ftc.js'),document:globalThis.document||{activeElement:null,getElementById:()=>null}});
  if(!globalThis.DeckChassisCal?.create)vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});
  const project={...robot(),calibration:{chassis:{pods:{frontLeft:{drive:true},frontRight:{drive:true},backLeft:{drive:true},backRight:{drive:true}}}},mechanisms:{enabled:false}};
  const devs=L.devices([{name:'leftFront',kind:'motor'},{name:'leftBack',kind:'motor'},{name:'rightFront',kind:'motor'},{name:'rightBack',kind:'motor'},{name:'imu',kind:'imu'}],null);
  const draw=running=>{const box={dataset:{},innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
    globalThis.DeckChassisCal.create({box,debug:{running:()=>running,send(){},values:()=>({}),state:()=>({})},project:()=>project,save(){},C,devices:()=>devs}).refresh();return box.innerHTML;};
  const off=draw(false),blocks=off.match(/<li class="notice warn cal-wait"><p>[^<]*/g)||[];
  assert.equal(blocks.filter(b=>b.endsWith('Connect the robot and wait for its live readings first.')).length,1,'once for the four moves of All wheels together');
  // A step is a box in Mechanisms: the block is the list item above it, never inside it.
  const above='<li class="notice warn cal-wait"><p>Connect the robot and wait for its live readings first.</p></li><li class="cal-chassis-step"';assert.ok(off.includes(above),'above its step, as an item of the list');assert.doesNotMatch(off,/<div class="notice warn cal-wait">/,'none is left inside a step');
  assert.match(off.slice(off.indexOf(above)+above.length).split('<li class="cal-chassis-step"')[0],/data-move-check[\s\S]*data-chassis="move-go"[^>]* disabled title="Connect the robot/,'the step under it is All wheels together, whose first button keeps its title');
  assert.doesNotMatch(draw(true),/live readings first/,'live: nothing blocks the moves');});

test('leaving the page ends a tune that turns the robot and says so to whoever waits for it, and a Run test still waiting for Torque Debug never starts',async t=>{
  // The page's own code (create), as the test above loaded it.
  const at='2026-12-01',base=robot(),dir=Object.fromEntries(Object.values(base.robot.devices).map(d=>[d.name,{reversed:d.reversed,enc:1,at}])),moves=Object.fromEntries(K.togetherMoves(K.chassisOf(base,C)).map(m=>[m.id,true])),wheels=Object.fromEntries(Object.keys(base.robot.devices).map(k=>[k,{drive:true,enc:1}]));
  const project={...base,calibration:{electronics:{dir},chassis:{moves,pods:wheels}},mechanisms:{enabled:false}},sent=[];let click=null,running=false;
  const devs=L.devices([...['leftFront','leftBack','rightFront','rightBack'].map(name=>({name,kind:'motor'})),{name:'imu',kind:'imu'}],null);
  const box={dataset:{},innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(type,fn)=>{if(type==='click')click=fn;}};
  const page=globalThis.DeckChassisCal.create({box,debug:{running:()=>running,start(){},send(l){sent.push(l);},values:()=>({}),state:()=>({starting:true})},project:()=>project,save(){},C,devices:()=>devs});
  t.after(()=>page.stopAll());L.keepLeft(project.calibration,{name:'imu',kind:'hub',axis:'Z',sign:1,turned:90,at:'2026-12-01'});
  click({target:{closest:()=>({dataset:{chassis:'tune-tune'}})}});assert.equal(page.busy(),true,'waiting for Torque Debug counts: it turns the robot by itself');
  page.stopAll();assert.equal(page.busy(),false);running=true;await new Promise(r=>setTimeout(r,450));assert.deepEqual(sent,['X'],'it never started');assert.match(box.innerHTML,/Run test was stopped before the robot moved\. Press Run test to start it\./);
  const job=page.tune();assert.match(sent.at(-1),/^U\ttune\t/);assert.equal(page.busy(),true);
  page.stopAll();assert.equal(sent.at(-1),'X');assert.equal(page.busy(),false);assert.equal((await job.done).problem,'Stopped.');});

test('a pod’s tune cut short by leaving the page says so when the student comes back',async()=>{
  const project={...structuredClone(require('./fixtures/lunala-kiwi-swerve.json')),calibration:{chassis:{steer:{zero:{frontPodE:1}}}},mechanisms:{enabled:false}},sent=[];
  const box={dataset:{},innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}},steer=[{key:'robot.steerFront',name:'frontPodE',servo:'frontPodS',volts:3.3}];
  const devs=L.devices([...['frontPod','leftPod','rightPod'].map(name=>({name,kind:'motor'})),{name:'frontPodS',kind:'crservo'},{name:'frontPodE',kind:'analog'},{name:'imu',kind:'imu'}],null);
  const page=globalThis.DeckChassisCal.create({box,debug:{running:()=>true,start(){},send(l){sent.push(l);},values:()=>({}),state:()=>({}),listen:()=>()=>{}},project:()=>project,save(){},C,devices:()=>devs,steerEncoders:()=>steer});
  const css=globalThis.CSS;globalThis.CSS={escape:String};try{const done=page.swerveTune(['front']);assert.equal(page.busy(),true);page.stopAll();assert.equal((await done).front.ok,false);}finally{globalThis.CSS=css;}
  assert.equal(sent.at(-1),'X');assert.match(box.innerHTML,/role="status">Front: Tuning was stopped before it finished\. Tune it again\.</);});

// A page on Lunala, a Kiwi swerve whose three pods have encoders (or on another project), with the lines it sends and its buttons.
function calPage(project,opts={}){
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:require('../ui/sim-hardware.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js'),DeckTune:require('../ui/sim-tune.js'),DeckLinks:L,DeckSimFtc:require('../ui/sim-ftc.js'),document:globalThis.document||{activeElement:null,getElementById:()=>null},requestAnimationFrame:globalThis.requestAnimationFrame||(fn=>setTimeout(fn,0)),CSS:globalThis.CSS||{escape:String}});
  if(!globalThis.DeckChassisCal?.create)vm.runInThisContext(fs.readFileSync(path.join(__dirname,'../ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});
  const x={project,sent:[],values:{},ears:new Set(),running:true,ended:null,saves:0},handlers={};
  x.box={dataset:{},innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(type,fn)=>{handlers[type]=fn;}};
  const pods=['front','left','right'],devs=L.devices([...pods.flatMap(k=>[{name:k+'Pod',kind:'motor'},{name:k+'PodS',kind:'crservo'},{name:k+'PodE',kind:'analog'}]),...['leftFront','leftBack','rightFront','rightBack'].map(name=>({name,kind:'motor'})),{name:'imu',kind:'imu'}],null);
  const steer=[['Front','front'],['BackLeft','left'],['BackRight','right']].map(([k,n])=>({key:'robot.steer'+k,name:n+'PodE',servo:n+'PodS',volts:3.3}));
  x.page=globalThis.DeckChassisCal.create({box:x.box,debug:{running:()=>x.running,start(){},send(l){x.sent.push(l);x.heard?.(l);},values:()=>x.values,state:()=>({ended:x.ended,starting:!x.running}),listen:fn=>{x.ears.add(fn);return ()=>x.ears.delete(fn);}},project:()=>x.project,save(){x.saves++;},C,devices:()=>devs,steerEncoders:()=>x.project.robot.drivetrain==='kiwiSwerve'?steer:[],...opts});
  x.frame=(f={})=>{for(const fn of [...x.ears])fn(f,x.values);};x.click=(chassis,data={})=>handlers.click({target:{closest:()=>({dataset:{chassis,...data}})}});
  x.take=()=>x.sent.splice(0);x.moves=()=>x.take().filter(l=>/^[MC]\t/.test(l)&&!/\t-?0(\.0+)?$/.test(l)||/^[QBU]\t/.test(l));
  x.off=(a,data='')=>new RegExp(`data-chassis="${a}"[^>]*${data}[^>]* disabled`).test(x.box.innerHTML);
  x.page.refresh();return x;}
const kiwiAt=v=>({'a:frontPodE':v,'a:leftPodE':v,'a:rightPodE':v}),ALLMOVES={forward:true,back:true,left:true,right:true};
const PID={v:6,kP:40,leadP:.083,leadN:.071,cP:.115,cN:.085,vP:.3,vN:.4,slope:19,vmax:4.4,rP:1.1,rN:.65,zone:.0733,ease:.0092,still:.11,lag:.14,g:1,settle:.31};
const kiwi=(more={})=>({...structuredClone(require('./fixtures/lunala-kiwi-swerve.json')),setupId:'A',sensors:{localization:'encoders'},mechanisms:{enabled:false},calibration:{chassis:{steer:{zero:{frontPodE:1,leftPodE:1,rightPodE:1}},moves:{...ALLMOVES},pods:Object.fromEntries(['front','backLeft','backRight'].map(k=>[k,{drive:true,enc:1,left:true,right:true,pid:{...PID}}])),...more}}});
const mecanum=(more={})=>{const base=robot(),keys=Object.keys(base.robot.devices);return {...base,setupId:'A',mechanisms:{enabled:false},calibration:{electronics:{dir:Object.fromEntries(Object.values(base.robot.devices).map(d=>[d.name,{reversed:d.reversed,enc:1,at:'2026-12-01'}]))},chassis:{moves:{...ALLMOVES},pods:Object.fromEntries(keys.map(k=>[k,{drive:true,enc:1}])),...more}}};};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),asks=async(x,n=1)=>{for(let i=0;i<600&&(x.box.innerHTML.match(/Did (every wheel do that|the wheel roll forward)\?/g)?.length||0)<n;i++)await pause(20);},PRESSED={at:'2026-12-01'};

test('a pod that cannot be tuned says what to check, and readings that pause in a test turn never leave its tune hanging',async t=>{
  const x=calPage(kiwi());t.after(()=>{x.page.stopAll();clearInterval(feed);});x.values=kiwiAt(1);let turns=0,dead=true,quiet=0;const say=[];
  // The robot's bursts: a dead encoder never moves; a good one answers every power.
  x.heard=l=>{const p=l.split('\t');if(p[0]==='B'){const u=+p[3],s=Math.sign(u);say.push({a:p[1],n:+p[7],done:true,...(dead?{t:0,v:0,c:0}:{t:s*.05,v:s*(.3+3*Math.abs(u)),c:s*.02})});}if(p[0]==='Q'&&++turns===2)quiet=performance.now()+2300;};
  const feed=setInterval(()=>{if(performance.now()>quiet)x.frame({bu:say.splice(0)});},15);
  const bad=(await x.page.swerveTune(['front'])).front;assert.equal(bad.ok,false);assert.match(bad.text,/^frontPodS did not move frontPodE at half power\. Check their cables/);assert.equal(x.sent.at(-1),'C\tfrontPodS\t0');
  dead=false;turns=0;const good=x.page.swerveTune(['front']);while(turns<2&&x.page.busy())await pause(20);
  assert.equal(turns,2,'it came to its quarter turns');await pause(2500);assert.match(x.box.innerHTML,/Waiting for the robot’s readings to come back…/);assert.equal(x.sent.at(-1),'C\tfrontPodS\t0','the servo is stopped meanwhile');
  x.page.stopAll();await good;});

test('no check starts while another one moves the robot: a tuning, the left turn, a move of the chassis, or Calibrate’s own runs',async t=>{
  const T=/Another check is moving the robot/,x=calPage(mecanum());t.after(()=>x.page.stopAll());L.keepLeft(x.project.calibration,{name:'imu',kind:'hub',axis:'Z',sign:1,turned:90,at:PRESSED.at});
  x.click('tune-tune');assert.match(x.moves().join(),/^U\ttune/);assert.ok(x.off('move-go'),'the tuning turns the robot');x.click('move-go',{move:'forward'});x.click('left-again');await pause(200);assert.deepEqual(x.moves(),[]);assert.match(x.box.innerHTML,T);x.page.stopAll();x.take();
  x.click('move-go',{move:'forward'});x.click('left-again');await pause(200);assert.ok(x.moves().every(l=>/^M\t/.test(l)));assert.equal(x.page.busy(),true);x.page.stopAll();
  // A swerve: a pod is not turned while the whole chassis drives, and straight is not read while a wheel is held to the side.
  const s=calPage(kiwi());t.after(()=>s.page.stopAll());s.values=kiwiAt(1.825);s.page.refresh();
  s.click('move-go',{move:'left'});s.take();assert.ok(s.off('go'));s.click('go',{pod:'front',kind:'left'});assert.deepEqual(s.moves(),[]);s.page.stopAll();s.page.refresh();
  assert.ok(!s.off('steer'));s.click('go',{pod:'front',kind:'left'});assert.ok(s.off('steer'));s.click('steer');assert.equal(s.project.calibration.chassis.steer.zero.frontPodE,1,'straight ahead stays where it was');
  // Another pod by itself is fine.
  s.take();s.click('go',{pod:'backLeft',kind:'left'});assert.equal(s.moves().length,1);
  let held='Another check is using the robot. Wait for it to finish.';for(const project of [kiwi(),mecanum()]){const b=calPage(project,{blocked:()=>held});for(const [a,d] of [['go',{pod:'front',kind:'left'}],['go',{pod:'front',kind:'deep'}],['move-go',{move:'forward'}],['steer',{}],['tune-tune',{}],['left-again',{}]])b.click(a,d);b.page.turnTest.run();await pause(150);assert.deepEqual(b.moves(),[]);assert.ok(b.off('move-go'));assert.ok(b.box.innerHTML.includes(held));b.page.stopAll();}});

test('a swerve module whose encoder has no straight position holds its steps, and nothing is driven without steering it',async t=>{
  const project=kiwi();delete project.calibration.chassis.steer.zero.rightPodE;const x=calPage(project);t.after(()=>x.page.stopAll());x.values=kiwiAt(1);x.page.refresh();
  assert.match(x.box.innerHTML,/data-chassis-step="1" data-state="todo"/);assert.doesNotMatch(x.box.innerHTML,/data-chassis="(go|move-go)"/);
  x.click('move-go',{move:'left'});x.click('go',{pod:'backRight',kind:'drive'});await pause(150);assert.deepEqual(x.moves(),[]);assert.equal(x.page.busy(),false);
  x.click('steer');assert.match(x.box.innerHTML,/data-chassis-step="1" data-state="pass"/);});

test('another robot picked: a question, a run or a Run test still waiting belongs to the one before, and nothing of it is kept on this one',async t=>{
  const a=kiwi({moves:{}}),b={...kiwi({moves:{}}),setupId:'B'},x=calPage(a);t.after(()=>x.page.stopAll());x.values=kiwiAt(1);
  x.click('move-go',{move:'forward'});await asks(x);assert.match(x.box.innerHTML,/Did every wheel do that\?/);
  x.project=b;assert.equal(x.page.busy(),false,'nothing is on for this robot, before its page is drawn too');x.page.refresh();assert.doesNotMatch(x.box.innerHTML,/Did every wheel do that\?/);x.click('move-yes',{move:'forward'});assert.deepEqual(b.calibration.chassis.moves,{});
  x.take();x.project=a;x.page.refresh();assert.deepEqual(x.take(),[],'with nothing on, picking a robot sends nothing');
  // Run test pressed before the live readings are up.
  const m=calPage(mecanum());t.after(()=>m.page.stopAll());L.keepLeft(m.project.calibration,{name:'imu',kind:'hub',axis:'Z',sign:1,turned:90,at:PRESSED.at});m.running=false;m.click('tune-tune');assert.equal(m.page.busy(),true);
  m.project={...structuredClone(m.project),setupId:'B'};m.running=true;await pause(450);assert.deepEqual(m.sent,[]);assert.equal(m.page.busy(),false);});

test('a pod’s servo is let go once its check is over, never in the middle of the next one or on another robot',async t=>{
  const x=calPage(kiwi());t.after(()=>x.page.stopAll());x.values=kiwiAt(1);const off=()=>x.take().filter(l=>/^C\t/.test(l)),turn=async pod=>{x.values=kiwiAt(1);x.click('go',{pod,kind:'left'});const q=x.sent.at(-1).split('\t');x.values={...x.values,['a:'+q[2].slice(4)]:+q[4]};for(let i=0;i<12;i++)x.frame();await pause(10);assert.match(x.box.innerHTML,/Its encoder says a quarter turn/);};
  await turn('front');x.click('yes',{pod:'front'});assert.match(x.sent.at(-1),/^Q\tfrontPodS\tana:frontPodE\tpos\t1\.0000/);assert.equal(x.page.busy(),true,'Space still stops it on its way back');x.take();
  await pause(1700);assert.deepEqual(off(),['C\tfrontPodS\t0']);assert.equal(x.page.busy(),false);
  // The next check of the same pod, begun and over again meanwhile: the first release is gone, and the second has its whole time.
  await turn('front');x.click('yes',{pod:'front'});await pause(900);await turn('front');x.take();await pause(900);assert.deepEqual(off(),[],'a check under way is never cut');x.click('yes',{pod:'front'});await pause(1000);assert.deepEqual(off(),[]);await pause(700);assert.deepEqual(off(),['C\tfrontPodS\t0']);
  // The whole chassis: let go while its question is still open.
  x.click('move-go',{move:'forward'});await asks(x);assert.deepEqual(off(),[]);await pause(1500);assert.deepEqual(off().sort(),['C\tfrontPodS\t0','C\tleftPodS\t0','C\trightPodS\t0']);x.click('move-yes',{move:'forward'});
  // Spin it holds the wheel straight too.
  x.click('go',{pod:'front',kind:'drive'});await asks(x);x.take();x.click('yes',{pod:'front'});assert.deepEqual(off(),['C\tfrontPodS\t0']);
  // STOP, another robot, and a connection that ended: no release after.
  await turn('front');x.click('yes',{pod:'front'});x.page.stopAll();assert.equal(x.sent.at(-1),'X');x.take();await pause(1700);assert.deepEqual(x.take(),[]);
  await turn('front');x.click('yes',{pod:'front'});x.ended={why:'stopped',at:performance.now()+1};x.take();await pause(1700);assert.deepEqual(x.take(),[]);x.ended=null;
  await turn('front');x.click('yes',{pod:'front'});x.take();x.project={...kiwi(),setupId:'B'};await pause(1700);assert.deepEqual(off(),[]);
  // Calibrate's own swerve run has the pods by then.
  let on='';const y=calPage(kiwi(),{blocked:()=>on});y.values=kiwiAt(1);y.click('move-go',{move:'forward'});await asks(y);on='Another check is using the robot. Wait for it to finish.';y.take();await pause(1500);assert.deepEqual(y.take(),[]);y.page.stopAll();});

test('a drive motor whose encoder did not count has no direction to keep, and the advice for a wheel that went wrong names the check that finds it',async t=>{
  const x=calPage(kiwi());t.after(()=>x.page.stopAll());x.values={...kiwiAt(1),'m:frontPod:pos':0,'m:leftPod:pos':0};
  x.click('go',{pod:'front',kind:'drive'});x.click('go',{pod:'backLeft',kind:'drive'});x.values={...x.values,'m:leftPod:pos':-400};await asks(x,2);
  assert.equal(x.box.innerHTML.match(/Its encoder counted/g)?.length,1);assert.match(x.box.innerHTML,/Its encoder counted down\./);x.click('yes',{pod:'front'});x.click('yes',{pod:'backLeft'});
  const java=x.page.code();assert.match(java,/FRONT_POD_ENCODER_SIGN = 1; \/\/ not checked yet/);assert.match(java,/FRONT_POD_REVERSED = (true|false);\n/);assert.match(java,/LEFT_POD_ENCODER_SIGN = -1;\n/);
  assert.equal(require('../ui/sim-tune.js').sanitize(x.project.calibration).chassis.pods.front.enc,0,'kept when it is saved');
  x.click('move-go',{move:'left'});await asks(x);x.click('move-no',{move:'left'});assert.match(x.box.innerHTML,/role="status">One wheel did something else[^<]*Turn left/);});

test('the swerve TeleOp has each module where Setup puts it, from the point the robot turns about',()=>{
  const x=calPage(kiwi()),r=x.project.robot,c=C.turnCentre(r),at=C.moduleLayout(r),pods=x.page.teleopInput().pods;
  for(const m of at){const q=pods.find(p=>p.label===K.podsOf(K.chassisOf(x.project,C),[]).find(y=>y.key===m.key).label);near(q.x,m.x-c.x,.001,m.key+' x');near(q.y,m.y-c.y,.001,m.key+' y');}});

test('Try again after a quarter turn that missed turns the pod again, and is off while the robot cannot answer',async t=>{
  const x=calPage(kiwi());t.after(()=>x.page.stopAll());x.values=kiwiAt(1);const real=performance.now.bind(performance);let late=0;t.mock.method(performance,'now',()=>real()+late);
  x.click('go',{pod:'front',kind:'left'});const line=x.take().find(l=>/^Q\t/.test(l));late=7000;x.frame();await pause(20);
  assert.match(x.box.innerHTML,/It stopped 90\.0° short of a quarter turn/);assert.ok(!x.off('go','data-kind="left"[^>]*>Try again')&&!/ disabled[^>]*>Try again/.test(x.box.innerHTML));
  x.click('go',{pod:'front',kind:'left'});assert.deepEqual(x.take(),[line],'the same turn, sent again');assert.match(x.box.innerHTML,/Moving…/);
  x.click('go',{pod:'front',kind:'left'});assert.deepEqual(x.take(),[],'not twice while it turns');
  late=14000;x.frame();await pause(20);x.running=false;x.page.refresh();assert.match(x.box.innerHTML,/ disabled[^>]*>Try again/);x.running=true;x.page.refresh();
  x.click('go',{pod:'front',kind:'left'});x.take();
  x.values={...kiwiAt(1),'a:frontPodE':+line.split('\t')[4]};for(let i=0;i<12;i++)x.frame();await pause(20);assert.match(x.box.innerHTML,/Its encoder says a quarter turn/);
  x.click('go',{pod:'front',kind:'left'});assert.deepEqual(x.take(),[],'a question still open is answered first');});
