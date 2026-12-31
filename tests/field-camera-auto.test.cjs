'use strict';
// Calibrate → Field camera → Automatic calibration (ui/field-camera-auto.js): which motor is which and which way it turns
// from what a camera sees, the IMU's sign and scale, every safety stop, the mecanum-only refusal, and whole runs against
// the simulated mecanum robot on a fake clock (swapped and reversed motors, an IMU reading short, a wall, Stop).
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../ui/field-camera-auto.js'),T=require('../ui/sim-chassis-teleop.js');
const W=A.wheelsOf([{key:'frontLeft',x:6.8,y:6.9},{key:'frontRight',x:6.8,y:-6.9},{key:'backLeft',x:-6.8,y:6.9},{key:'backRight',x:-6.8,y:-6.9}]);
const NAMES=['leftFront','rightFront','leftBack','rightBack'],GUESS={frontLeft:'leftFront',frontRight:'rightFront',backLeft:'leftBack',backRight:'rightBack'};
const KEYS=A.SLOTS.map(s=>s.key);

test('acceleration needs fresh samples and a mounting to name a horizontal direction',()=>{
  const frame=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>['i:imu:'+k,v]));
  const upright={accelTime:4,attitudeTime:4,pitch:0,roll:0,gx:.2,gy:.3,gz:1,age:0};
  const read=A.accelerationReader('imu',{a:'up',b:'backward'});
  const s=read(frame(upright),'Z');
  assert.deepEqual([s.right,s.forward,s.up,s.t],[-.2,-.3,1,4]);
  const mismatch=read(frame({...upright,roll:180,gz:-1}),'Z');
  assert.equal(mismatch.axisGravity,-1);assert.equal(mismatch.forward,null);
  assert.deepEqual(mismatch.raw,[.2,.3,-1]);
  assert.equal(read(frame({...upright,age:110}),'Z'),null);
  assert.equal(read(frame({...upright,accelTime:undefined}),'Z').forward,null,'an attitude-only hub cannot determine translation');
  assert.equal(read(frame({...upright,attitudeTime:3}),'Z').gravity,null,'a stale attitude cannot orient the acceleration');
  assert.equal(A.accelerationReader('imu',null)(frame(upright),'Z').right,null);
});

test('the simulated accelerometer measures the observed launch, also with USB facing backward',()=>{
  const mount={a:'up',b:'backward'},read=A.accelerationReader('imu',mount);
  const robot=A.createSimRobot({start:{x:72,y:72,heading:45},wheels:W,truth:truthOf(),imu:{sign:1,reads:1,mount}});
  for(const [command,channel] of [[{forward:1},'forward'],[{left:-1},'right']]){
    robot.place({x:72,y:72,heading:45});robot.step(.02);
    const rest=read(robot.values(),'Z');
    assert.ok(Math.abs(rest.right)+Math.abs(rest.forward)<1e-8&&rest.up===1);
    const powers=A.slotPowers(command);
    for(const key of KEYS)robot.send('M\t'+GUESS[key]+'\t'+powers[key]/2);
    robot.step(.02);
    const launch=read(robot.values(),'Z');
    assert.ok(launch[channel]>.1&&launch.t>rest.t,JSON.stringify(launch));
    assert.ok(Math.abs(launch[channel==='forward'?'right':'forward'])<1e-8);
  }
});

// What the camera would see for powers {name: power} on a robot whose truth is `truth`: the robot-frame change over 0.6 s.
function seen(truth,raw){const rolls={};for(const [n,p] of Object.entries(raw))rolls[truth.slots[n]]=(rolls[truth.slots[n]]||0)+p*60*truth.signs[n];
  const v=A.twistOf(W,rolls);return {dx:v.vx*.6,dy:v.vy*.6,dth:v.w*.6*180/Math.PI};}
function truthOf(reversed=[],swap=null){const slots={},signs={};KEYS.forEach(k=>{slots[GUESS[k]]=k;signs[GUESS[k]]=reversed.includes(k)?-1:1;});
  if(swap){const [a,b]=swap;slots[GUESS[a]]=b;slots[GUESS[b]]=a;}return {slots,signs};}
function singlesOf(truth){const obs=[];for(const n of NAMES)for(const p of [.25,-.25])obs.push({raw:{[n]:p},delta:seen(truth,{[n]:p})});return obs;}
const roleOfName=(fit,name)=>KEYS.find(k=>fit.roles[k]===name);

test('slotPowers is the chassis TeleOp law for mecanum',()=>{
  const motors=KEYS.map(key=>({key}));
  for(const cmd of [{forward:1},{left:1},{turn:1},{forward:.3,left:-.6,turn:.2},{forward:-1,left:1,turn:1}]){
    const want=T.wheelPowers(motors,{forward:0,left:0,turn:0,...cmd},'mecanum'),got=A.slotPowers(cmd);
    KEYS.forEach((k,i)=>assert.ok(Math.abs(got[k]-want[i])<1e-9,`${k} for ${JSON.stringify(cmd)}`));}});

test('a single wheel pushes a different way at each corner and each way round',()=>{
  const dirs=new Set();for(const s of A.SLOTS)for(const sign of [1,-1]){const v=A.twistOf(W,{[s.key]:sign});dirs.add([v.vx,v.vy,v.w].map(Math.sign).join());}
  assert.equal(dirs.size,8);
  const fl=A.twistOf(W,{frontLeft:1});assert.ok(fl.vx>0&&fl.vy<0&&fl.w<0,'the front left wheel alone goes forward, to the right, turning right');});

test('fitAssignment finds every single and double reversal',()=>{
  const sets=[[],...KEYS.map(k=>[k])];for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)sets.push([KEYS[i],KEYS[j]]);
  assert.equal(sets.length,11);
  for(const rev of sets){const truth=truthOf(rev),fit=A.fitAssignment(W,NAMES,singlesOf(truth),GUESS);
    for(const k of KEYS){assert.equal(fit.roles[k],GUESS[k],`${k} with ${rev}`);assert.equal(fit.signs[GUESS[k]],rev.includes(k)?-1:1,`${k} sign with ${rev}`);}
    assert.ok(fit.score>fit.next,'one fit is clearly best');}});

test('fitAssignment finds motors on the wrong wheels, names notwithstanding',()=>{
  for(const swap of [['frontLeft','backRight'],['frontLeft','frontRight'],['backLeft','backRight']])for(const rev of [[],['frontRight'],['backLeft','backRight']]){
    const truth=truthOf(rev,swap),fit=A.fitAssignment(W,NAMES,singlesOf(truth),GUESS);
    for(const n of NAMES){assert.equal(roleOfName(fit,n),truth.slots[n],`${n} place, swap ${swap} reversed ${rev}`);assert.equal(fit.signs[n],truth.signs[n],`${n} sign`);}}});

test('the together moves alone also settle a reversal, and a wrong one is caught',()=>{
  const truth=truthOf(['backRight']),known={roles:{...GUESS},signs:Object.fromEntries(NAMES.map(n=>[n,1]))},obs=[];
  let wrong=0;for(const m of A.MOVES.filter(x=>x.id!=='turn')){const raw=A.rawPowers(known,m.cmd,.25),d=seen(truth,raw);if(!A.moveMatches(W,m.cmd,d))wrong++;obs.push({raw,delta:d});}
  assert.ok(wrong>0,'a reversed back right shows in the together moves');
  const fit=A.fitAssignment(W,NAMES,obs,GUESS);assert.equal(fit.signs.rightBack,-1);for(const n of ['leftFront','rightFront','leftBack'])assert.equal(fit.signs[n],1);
  const right={roles:fit.roles,signs:fit.signs};for(const m of A.MOVES){const raw=A.rawPowers(right,m.cmd,.25);assert.ok(A.moveMatches(W,m.cmd,seen(truth,raw)),m.id);}});

test('powers are never above 100 %, the climb’s limit',()=>{
  assert.equal(A.clampPower(.9),.9);assert.equal(A.clampPower(-2),-1);assert.equal(A.clampPower(NaN),0);assert.equal(A.clampPower(.2),.2);
  const a={roles:GUESS,signs:Object.fromEntries(NAMES.map(n=>[n,-1]))};for(const v of Object.values(A.rawPowers(a,{forward:1,left:1,turn:1},5)))assert.ok(Math.abs(v)<=1);});

test('the IMU: its sign and scale from the camera, wrapped yaw, too small, out of range, two turns agreeing',()=>{
  let r=A.imuResult(60,57.6);assert.ok(r.ok);assert.equal(r.sign,1);assert.ok(Math.abs(r.scale-60/57.6)<1e-4);assert.equal(r.inRange,true);
  r=A.imuResult(60,-60);assert.equal(r.sign,-1);assert.ok(Math.abs(r.scale-1)<1e-9);
  r=A.imuResult(-45,45);assert.equal(r.sign,-1,'a right turn that the yaw counts as left');
  assert.equal(A.imuResult(10,10).ok,false,'too small a turn');assert.equal(A.imuResult(60,1).ok,false,'the IMU saw nothing');
  r=A.imuResult(60,50);assert.ok(r.ok);assert.equal(r.inRange,false,'20 % off is not written');
  assert.ok(Math.abs(A.unwrapped([170,178,-176,-170])-20)<1e-9,'yaw unwrapped across ±180');
  assert.equal(A.imuAgree(A.imuResult(60,58),A.imuResult(-60,-58.1)).ok,true);
  assert.equal(A.imuAgree(A.imuResult(60,58),A.imuResult(-60,-55)).ok,false,'scales 5 % apart do not agree');
  assert.equal(A.imuAgree(A.imuResult(60,58),A.imuResult(-60,58)).ok,false,'signs apart do not agree');});

test('every safety stop',()=>{
  const home={x:72,y:72,heading:0},pose={x:72,y:72,heading:0,t:10},base={stopPressed:false,away:false,linkUp:true,pose,now:10.05,home,velocity:{vx:0,vy:0},start:9.8,seconds:.6,trail:[],poweredFor:.25,stallCheck:false};
  assert.equal(A.stopReason(base),null,'nothing wrong');
  assert.equal(A.stopReason({...base,stopPressed:true}).why,'stop');
  assert.equal(A.stopReason({...base,away:true}).why,'away','page hidden or Calibrate left');
  assert.equal(A.stopReason({...base,linkUp:false}).why,'link','Torque Debug dropped');
  assert.equal(A.stopReason({...base,now:10.26}).why,'lost','tag unseen over 250 ms');assert.equal(A.stopReason({...base,now:10.24}),null,'under 250 ms is fine');
  assert.equal(A.stopReason({...base,pose:null}).why,'lost');
  assert.equal(A.stopReason({...base,pose:{...pose,x:17.9}}).why,'wall','inside 18 in of a wall');
  assert.equal(A.stopReason({...base,home:{x:20,y:72,heading:0},pose:{...pose,x:20},velocity:{vx:-10,vy:0}}).why,'wall','predicted inside 18 in');
  assert.equal(A.stopReason({...base,home:{x:20,y:72,heading:0},pose:{...pose,x:20},velocity:{vx:10,vy:0}}),null,'heading away from it');
  assert.equal(A.stopReason({...base,pose:{...pose,x:96.5}}).why,'far','more than 24 in from the start');
  assert.equal(A.stopReason({...base,now:10.05,start:8.9}).why,'time','past its time cap');
  const still=[0,.1,.2,.3,.4,.5,.6].map(t=>({t:10+t,x:72,y:72,heading:0}));
  assert.equal(A.stopReason({...base,pose:{...pose,t:10.6},now:10.62,start:10,seconds:2,trail:still,poweredFor:.62,stallCheck:true}).why,'stall','powered and not moving');
  const going=still.map(s=>({...s,x:72+(s.t-10)*8}));
  assert.equal(A.stopReason({...base,pose:{...pose,t:10.6},now:10.62,start:10,seconds:2,trail:going,poweredFor:.62,stallCheck:true}),null,'moving is no stall');});

test('a simulated camera never drives a real robot, a real one only a real robot',()=>{
  assert.deepEqual(A.linkChoice({camera:'sim',robotConnected:false}),{kind:'sim'});
  assert.ok(A.linkChoice({camera:'sim',robotConnected:true}).refuse);
  assert.deepEqual(A.linkChoice({camera:'local',robotConnected:true}),{kind:'robot'});
  assert.ok(A.linkChoice({camera:'pi',robotConnected:false}).refuse);assert.ok(A.linkChoice({camera:'',robotConnected:true}).refuse);});

test('only mecanum, and only once Field and Robot setup are done, the robot seen and clear of the walls',()=>{
  const ok={drivetrain:'mecanum',fieldReady:true,robotReady:true,pose:{x:72,y:72,heading:0,t:5},now:5.1};
  assert.deepEqual(A.startProblems(ok),[]);
  for(const d of ['tank','kiwi','xdrive']){const p=A.startProblems({...ok,drivetrain:d});assert.equal(p.length,1);assert.match(p[0],/only for mecanum robots/);assert.match(p[0],/Calibrate → Electronics and Calibrate → Mechanisms/);}
  // A swerve has its own chassis run.
  for(const d of ['swerve','kiwiSwerve','coaxSwerve','diffSwerve2']){const p=A.startProblems({...ok,drivetrain:d});assert.equal(p.length,1);assert.match(p[0],/only for mecanum robots/);assert.match(p[0],/Calibrate → Robot → Chassis tuning/);}
  assert.match(A.startProblems({...ok,fieldReady:false}).join(' '),/Field setup/);assert.match(A.startProblems({...ok,robotReady:false}).join(' '),/Robot setup/);
  assert.match(A.startProblems({...ok,pose:null}).join(' '),/cannot see/);assert.match(A.startProblems({...ok,pose:{...ok.pose,y:20}}).join(' '),/24 in/);});

// ---- whole runs on the simulated robot, with a camera that sees it 15 times a second, 80 ms late, and a fake clock
function bench({host=null,reverse=[],swap=null,friction=null,imuReads=1,imuSign=1,start={x:72,y:72,heading:30},onTick=null,away=()=>false,pause=null,ask=null,asked=[],running=()=>true,onSend=null,drop=()=>false,say=null,listen=null}={}){
  const truth=A.simTruth(GUESS,{},{reverse,swap,friction}),robot=A.createSimRobot({start,wheels:W,truth,imu:{sign:imuSign,reads:imuReads},friction:truth.friction});
  let t=0,lastSeen=null,nextFrame=0;const sent=[],history=[];
  const field={pose:()=>lastSeen};
  const clock={now:()=>t,wait:async ms=>{const end=t+ms/1000;while(t<end-1e-9){const dt=Math.min(.01,end-t);robot.step(dt);t+=dt;history.push({t,...robot.pose()});
    if(t>=nextFrame){nextFrame=t+1/15;const late=history.find(h=>h.t>=t-.08)||history[0];lastSeen={x:late.x,y:late.y,heading:late.heading,t,seen:true};}onTick?.(t,run);}}};
  const link={running:()=>running(),send:l=>{sent.push(l);const r=drop(l,run)?true:robot.send(l);onSend?.(l,run);return r;},values:()=>robot.values()};
  const run=A.createRun({host,say,link,field,clock,wheels:W,names:NAMES,guess:GUESS,imu:'imu',away,pause:pause||(async()=>'stop'),ask:async q=>{asked.push(q);return ask?ask(q):'yes';},listen});
  return {run,robot,sent,clock,asked,prime:async()=>{await clock.wait(200);}};}

test('returning the simulated robot to its starting pose clears motor power and wheel motion',()=>{
  const {robot}=bench(),home=robot.pose();
  robot.send('M\tleftFront\t0.4');robot.step(.1);
  assert.notDeepEqual(robot.pose(),home);
  robot.place(home);robot.step(.1);
  assert.deepEqual(robot.pose(),home);
  assert.ok(Math.abs(robot.values()['i:imu:yaw'])<1e-9);
});

test('a weak current reading in the camera preflight still checks the wheel and a stopped reading halts without moving',async()=>{
  const b=bench({host:{motorsOn:async()=>[{name:NAMES[0],result:'off'}]}});
  await b.prime();
  assert.equal((await b.run.go()).ok,true,'the camera measured each wheel');
  const stopped=bench({host:{motorsOn:async()=>[{name:NAMES[0],stopped:true,why:'The link dropped.'}]}});
  await stopped.prime();
  assert.match((await stopped.run.go()).text,/link dropped/);
  assert.ok(stopped.sent.every(line=>line==='X'));
});

test('a whole run finds two reversed motors and an IMU reading short, then goes home',async()=>{
  const b=bench({reverse:['frontRight','backLeft'],imuReads:.96});await b.prime();
  const out=await b.run.go();assert.ok(out.ok,out.text);if(process.env.SHOW)console.log('run took',b.clock.now().toFixed(1),'s',out.log.map(l=>l.step+':'+(l.id||l.name||'')+':'+(l.ok??'')).join(' '));
  for(const k of KEYS)assert.equal(out.assign.roles[k],GUESS[k]);
  assert.deepEqual(NAMES.map(n=>out.assign.signs[n]),[1,-1,-1,1]);
  assert.ok(Object.values(out.moves).every(Boolean));
  assert.ok(out.imu.ok);assert.equal(out.imu.sign,1);assert.ok(Math.abs(out.imu.scale-1/.96)<.01,`scale ${out.imu.scale}`);
  const p=b.robot.pose();assert.ok(Math.hypot(p.x-72,p.y-72)<2&&Math.abs(((p.heading-30+540)%360)-180)<4,`back home: ${JSON.stringify(p)}`);
  for(const l of b.sent.filter(x=>x.startsWith('M\t')))assert.ok(Math.abs(Number(l.split('\t')[2]))<=.25,l);
  const s=A.summary(out,{roles:GUESS,reversed:{}});assert.ok(s.lines.some(l=>/IMU reads turns 4(\.\d)? % short/.test(l.text)),s.lines.map(l=>l.text).join('\n'));});

test('a whole run finds two motors on each other’s wheels, one reversed, and a backwards IMU',async()=>{
  const b=bench({swap:['frontLeft','backRight'],reverse:['frontLeft'],imuSign:-1});await b.prime();
  const out=await b.run.go();assert.ok(out.ok,out.text);
  assert.equal(out.assign.roles.frontLeft,'rightBack');assert.equal(out.assign.roles.backRight,'leftFront');
  assert.equal(out.assign.signs.leftFront,-1,'leftFront, really at the back right, is the reversed one');assert.equal(out.assign.signs.rightBack,1);
  assert.equal(out.imu.sign,-1);
  const s=A.summary(out,{roles:GUESS,reversed:{}});assert.ok(s.lines.some(l=>/The motor named rightBack drives the front left wheel/.test(l.text)));});

test('Stop in the middle sends X at once and nothing more',async()=>{
  let pressed=false;const b=bench({onTick:(t,run)=>{if(!pressed&&t>3){pressed=true;run.stop();}}});await b.prime();
  const out=await b.run.go();assert.equal(out.ok,false);assert.ok(out.stopped);assert.match(out.text,/Nothing was changed/);
  const i=b.sent.lastIndexOf('X');assert.ok(i>=0);assert.ok(!b.sent.slice(i).some(l=>l.startsWith('M\t')),'no power after the stop');});

test('leaving Calibrate stops it',async()=>{
  let gone=false;const b=bench({away:()=>gone,onTick:t=>{if(t>2)gone=true;}});await b.prime();
  const out=await b.run.go();assert.equal(out.ok,false);assert.match(out.text,/hidden or Calibrate was left/);});

test('too near a wall: stopped, undone, and the run goes on',async()=>{
  // Started 25 in from the left wall facing it, with the motors right: the first burst goes towards the wall.
  const asked=[];const b=bench({start:{x:21,y:72,heading:180},pause:async text=>{asked.push(text);return 'stop';}});await b.prime();
  const out=await b.run.go();if(process.env.SHOW)console.log(out.ok,out.text,asked,b.clock.now(),b.run.state().log.length);
  assert.ok(b.run.state().log.some(l=>l.step==='stop'&&l.why==='wall'),'stopped for the wall');
  assert.ok(out.ok||asked.length,'either it finished, or it asked the team to put the robot back');
  assert.ok(b.robot.pose().x>=17,'never into the wall margin by much');});

test('a robot tag turned on the robot is caught, not written as moved motors',()=>{
  // The truth is the names' guess; the camera sees everything turned a quarter or half turn.
  for(const turn of [90,180,270]){const truth=truthOf([]),obs=singlesOf(truth).map(o=>({...o,delta:A.rotateDelta(o.delta,turn)}));
    const fit=A.fitAssignment(W,NAMES,obs,GUESS);
    assert.ok(KEYS.some(k=>fit.roles[k]!==GUESS[k])||NAMES.some(n=>fit.signs[n]!==truth.signs[n]),`turned ${turn}°, the fit is wrong`);
    if(KEYS.some(k=>fit.roles[k]!==GUESS[k]))assert.notEqual(A.turnedTag(W,NAMES,obs,GUESS,fit),null,`turned ${turn}°: Torque knows it cannot tell`);}
  // Seen straight, the names' guess is not doubted.
  const straight=singlesOf(truthOf(['backLeft']));assert.equal(A.turnedTag(W,NAMES,straight,GUESS,A.fitAssignment(W,NAMES,straight,GUESS)),null);});

test('a turned tag: the team is asked once, and No changes nothing',async()=>{
  // Every motor on the wheel opposite and reversed looks exactly like a robot turned half round.
  const b=bench({swap:[['frontLeft','backRight'],['frontRight','backLeft']],reverse:KEYS,ask:()=>'no'});await b.prime();
  const out=await b.run.go();assert.equal(out.ok,false);assert.match(out.text,/tag looks turned.*Robot setup.*Nothing was changed/s);
  assert.deepEqual(b.asked,['Did the robot just drive toward its front?']);
  assert.ok(!b.sent.slice(b.sent.lastIndexOf('X')).some(l=>l.startsWith('M\t')),'stopped');});

test('with a real robot, a camera that reads the tag too seldom is refused',()=>{
  const ok={drivetrain:'mecanum',fieldReady:true,robotReady:true,pose:{x:72,y:72,heading:0,t:5},now:5.1};
  assert.deepEqual(A.startProblems({...ok,real:true,frameGap:.1}),[]);
  assert.match(A.startProblems({...ok,real:true,frameGap:.2}).join(' '),/about 5 times a second.*at least 7/);
  assert.match(A.startProblems({...ok,real:true}).join(' '),/too seldom/,'not measured yet');
  assert.deepEqual(A.startProblems({...ok,frameGap:.5}),[],'the simulated robot does not need it');});

test('driving home that makes no progress is a stall',()=>{
  const still=[0,.3,.6,.9,1.2,1.5,1.8].map(t=>({t:10+t,x:72+t*.05,y:72,heading:0}));
  assert.equal(A.stalled(still,1.8,A.LIMITS.homeStall),true);assert.equal(A.stalled(still,1.2,A.LIMITS.homeStall),false,'not yet');
  assert.equal(A.stalled(still.map(s=>({...s,x:72+(s.t-10)*1})),1.8,A.LIMITS.homeStall),false,'creeping home at 1 in/s is fine');});

// ---- keeping what was found, through the real records (DeckSimConfig, DeckLinks, DeckChassisCal) and setters like simulation.js's
globalThis.DeckHardware=require('../ui/sim-hardware.js');globalThis.DeckLinks=require('../ui/sim-links.js');globalThis.DeckChassisTeleop=T;
const C=require('../ui/sim-config.js'),L=require('../ui/sim-links.js'),K=require('../ui/sim-chassis-cal.js'),SP=require('../ui/sim-sensor-place.js');
function setup({odometry}={}){const names={frontLeft:'leftFront',frontRight:'rightFront',backLeft:'leftBack',backRight:'rightBack'};
  const robot=C.robot({drivetrain:'mecanum',devices:Object.fromEntries(Object.entries(names).map(([k,n])=>[k,{name:n}])),...(odometry?{odometry}:{})},'ftc');
  const project={controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{chassis:{moves:{forward:true}},electronics:{dir:{leftFront:{reversed:true,enc:1,at:'x'}}}}};
  const use={C,L,K,sim:false,at:'2026-11-30T00:00:00.000Z',
    setNames:devices=>{for(const [k,n] of Object.entries(devices))if(n)project.robot.devices={...project.robot.devices,[k]:{...project.robot.devices[k],name:n}};},
    setWheel:(key,{reversed,enc})=>{project.robot.devices={...project.robot.devices,[key]:{...project.robot.devices?.[key],reversed:!!reversed}};const ch=(project.calibration.chassis??={});ch.pods={...ch.pods,[key]:{...ch.pods?.[key],drive:true,enc:enc<0?-1:1}};delete ch.moves;},
    setImuReversed:on=>{const o={...project.robot.odometry},im={...o.imu};if(on)im.reversed=true;else delete im.reversed;if(Object.keys(im).length)o.imu=im;else delete o.imu;project.robot=C.robot({...project.robot,odometry:o},project.controller);}};
  return {project,use};}
const found=(imu)=>({wheels:[{key:'frontLeft',name:'rightBack',reversed:false,enc:1},{key:'frontRight',name:'rightFront',reversed:true,enc:-1},{key:'backLeft',name:'leftBack',reversed:true,enc:1},{key:'backRight',name:'leftFront',reversed:false,enc:1}],
  moves:{forward:true,back:true,left:true,right:true},imu,imuTurn:{cam:61.2},imuName:'imu',imuKind:'hub'});

test('keepFound writes where Electronics, Mechanisms and Setup keep them, and Undo puts every bit back',()=>{
  const {project,use}=setup(),before=JSON.parse(JSON.stringify(project)),snap=A.recordsOf(project,false);
  A.keepFound(project,found({ok:true,sign:-1,scale:1.0312,inRange:true}),use);
  const el=project.calibration.electronics,ch=project.calibration.chassis;
  assert.deepEqual(Object.fromEntries(Object.entries(el.chassis.slots).map(([k,v])=>[k,v.motor])),{frontLeft:'rightBack',frontRight:'rightFront',backLeft:'leftBack',backRight:'leftFront'});
  assert.equal(project.robot.devices.frontLeft.name,'rightBack','Setup’s names follow');assert.equal(project.robot.devices.backRight.name,'leftFront');
  assert.deepEqual(el.dir.rightFront,{reversed:true,enc:-1,at:use.at,by:'field camera'});assert.equal(el.dir.leftFront.reversed,false,'the old answer replaced');
  for(const k of KEYS)assert.equal(project.robot.devices[k].reversed,['frontRight','backLeft'].includes(k),`Setup’s reversed for ${k}`);
  assert.equal(ch.pods.frontRight.drive,true);assert.equal(ch.pods.frontRight.enc,-1);
  assert.deepEqual(ch.moves,{forward:true,back:true,left:true,right:true});assert.equal(ch.byCamera.at,use.at);
  const left=L.leftOf(project.calibration,'imu');assert.equal(left.sign,-1);assert.equal(left.axis,'Z');assert.equal(left.by,'field camera');
  assert.equal(project.robot.odometry.imu.scale,1.0312,'the scale Setup keeps');assert.equal(project.robot.odometry.imu.reversed,true,'Setup’s copy of the way round');
  const c=K.chassisOf(project,C);assert.equal(c.imuSign,-1,'Mechanisms reads it the same way');
  assert.deepEqual(c.motors.map(m=>[m.key,m.name,m.reversed]),[['frontLeft','rightBack',false],['frontRight','rightFront',true],['backLeft','leftBack',true],['backRight','leftFront',false]]);
  A.recordsBack(project,snap,C);
  assert.deepEqual(project.calibration,before.calibration);assert.deepEqual(project.robot,before.robot,'odometry.imu was not there before and is not now');});

test('General chassis tuning puts the hub’s facing the turns found in Setup, its CAD tilt gone, and Undo puts it back',()=>{
  const {project,use}=setup();project.robot=C.robot(SP.place(project.robot,'imu',{a:'up',b:'forward',q:{w:.966,x:.259,y:0,z:0},off:30},C),project.controller);
  assert.ok(SP.exactMount(project.robot,C),'the CAD has it tilted');
  const before=JSON.parse(JSON.stringify(project.robot)),snap=A.recordsOf(project,false);
  A.keepFound(project,{...found({ok:true,sign:1}),general:true,by:'General chassis tuning',imuAxis:'X',hub:{agree:false,facing:{hubLogo:'left',hubUsb:'forward'},text:''}},use);
  assert.deepEqual(C.hubMounting(project.robot),{hubLogo:'left',hubUsb:'forward'});assert.equal(SP.exactMount(project.robot,C),null,'the tilt the CAD had is gone');
  assert.deepEqual(L.setupUp(C.hubMounting(project.robot)),{axis:'X',sign:1},'Setup now has the hub’s X axis up, as the turns said');
  const left=L.leftOf(project.calibration,'imu',C.hubMounting(project.robot));assert.equal(left.stale,undefined);assert.equal(L.headingSign(left,C.hubMounting(project.robot)),1,'and the heading counts left as positive');
  A.recordsBack(project,snap,C);assert.deepEqual(project.robot,before,'Undo');});

test('an empty chassis record, made by drawing the page, is none for Undo',()=>{
  const records=chassis=>A.recordsOf({calibration:{chassis}},false);
  assert.deepEqual(records({}),records(undefined));assert.deepEqual(records({pods:{}}).chassis,{pods:{}});});

test('an IMU scale out of range is not written; the simulated robot never touches Setup',()=>{
  let {project,use}=setup();A.keepFound(project,found({ok:true,sign:1,scale:1.2,inRange:false}),use);
  assert.equal(project.robot.odometry?.imu?.scale,undefined);assert.equal(L.leftOf(project.calibration,'imu').sign,1);
  ({project,use}=setup());const robot=JSON.stringify(project.robot);let called=0;
  A.keepFound(project,found({ok:true,sign:1,scale:1.03,inRange:true}),{...use,sim:true,setNames:()=>called++,setWheel:()=>called++,setImuReversed:()=>called++});
  assert.equal(JSON.stringify(project.robot),robot,'Setup’s robot unchanged');assert.equal(called,0);
  assert.equal(project.calibration.chassis.pods.backLeft.drive,true);assert.equal(project.calibration.electronics.dir.leftBack.by,'field camera');});

// ---- a stiff chassis: the back left wheel turns only at 75 %, the others at 30 %
const STIFF={frontLeft:.3,frontRight:.3,backLeft:.75,backRight:.3};
const sentPowers=sent=>sent.filter(l=>l.startsWith('M\t')).map(l=>Math.abs(Number(l.split('\t')[2])));

test('a stiff chassis: each motor climbs until the camera sees it move, the stiff wheel is reported and driven harder, and the robot still gets home',async()=>{
  const b=bench({friction:STIFF,reverse:['frontRight'],swap:['frontLeft','backRight']});await b.prime();
  const out=await b.run.go();assert.ok(out.ok,out.text);
  assert.equal(out.assign.roles.frontLeft,'rightBack');assert.equal(out.assign.roles.backRight,'leftFront');assert.equal(out.assign.signs.rightFront,-1);
  assert.ok(Math.max(...sentPowers(b.sent))<=A.LIMITS.maxPower+1e-9,'never above the climb’s 100 %');
  const m=out.motors;assert.equal(m.leftBack.stiff,true);assert.ok(m.leftBack.breakaway>=.75&&m.leftBack.breakaway<=.85,`back left ${m.leftBack.breakaway}`);
  for(const n of ['leftFront','rightFront','rightBack']){assert.equal(m[n].stiff,false,n);assert.ok(m[n].breakaway>=.3&&m[n].breakaway<=.5,`${n} ${m[n].breakaway}`);}
  for(const n of NAMES){assert.equal(m[n].movedBy,'camera');assert.ok(m[n].ampsAtRef>0&&m[n].ampsAtBreakaway>0);}
  assert.equal(out.notes.length,1);assert.match(out.notes[0],/^The back left wheel needs 8\d% to turn/);
  assert.ok(Object.values(out.moves).every(Boolean),'every together move went the right way');
  const p=b.robot.pose();assert.ok(Math.hypot(p.x-72,p.y-72)<3,`back home: ${JSON.stringify(p)}`);
  const s=A.summary(out,{roles:GUESS,reversed:{}});assert.ok(s.lines.some(l=>/The back left wheel needs/.test(l.text)));assert.ok(s.lines.some(l=>/least power that moved each motor/i.test(l.text)));});

test('a stiff chassis: Stop, a hidden page and a dropped link at high power stop it with X and nothing after; a motor that never moves ends it with the data',async()=>{
  const high=l=>l.startsWith('M\t')&&Math.abs(Number(l.split('\t')[2]))>=.5;
  const ends=b=>{const x=b.sent.lastIndexOf('X');assert.ok(x>=0);assert.ok(!b.sent.slice(x).some(l=>l.startsWith('M\t')));assert.ok(b.sent.some(high),'it reached high power');};
  {const b=bench({friction:STIFF,onSend:(l,run)=>{if(high(l))run.stop();}});await b.prime();const out=await b.run.go();assert.match(out.text,/^Stopped\. Nothing was changed\./);ends(b);}
  {let gone=false;const b=bench({friction:STIFF,away:()=>gone,onSend:l=>{if(high(l))gone=true;}});await b.prime();const out=await b.run.go();assert.match(out.text,/hidden or Calibrate was left/);ends(b);}
  {let up=true;const b=bench({friction:STIFF,running:()=>up,onSend:l=>{if(high(l))up=false;}});await b.prime();const out=await b.run.go();assert.match(out.text,/the link to Torque Debug dropped/);ends(b);}
  {const b=bench({friction:{...STIFF,backRight:1}});await b.prime();const out=await b.run.go();assert.equal(out.ok,false);assert.match(out.text,/The camera saw no robot movement from the motor named rightBack, even at 100 %/);
    assert.ok(Number.isNaN(out.motors.rightBack.breakaway));assert.equal(out.motors.leftBack.stiff,true);assert.ok(Math.max(...sentPowers(b.sent))<=1);}});

test('a stiff chassis near a wall: a climbing burst is stopped by the wall check',async()=>{
  const asked=[];const b=bench({friction:STIFF,start:{x:19.2,y:72,heading:180},pause:async t=>{asked.push(t);return 'stop';}});await b.prime();
  await b.run.go();assert.ok(b.run.state().log.some(l=>l.step==='stop'&&l.why==='wall'),'stopped for the wall');assert.ok(b.robot.pose().x>=17,`x ${b.robot.pose().x}`);assert.ok(Math.max(...sentPowers(b.sent))<=1);});

test('the climb’s motor data is kept as measured beside Electronics’ answers, and Undo takes it away again',()=>{
  const {project,use}=setup(),snap=A.recordsOf(project,false),before=JSON.parse(JSON.stringify(project.calibration));
  A.keepFound(project,{...found({ok:true,sign:1,scale:1,inRange:true}),motors:{leftBack:{label:'Back left',breakaway:.8,stiff:true}}},use);
  assert.deepEqual(project.calibration.electronics.breakaway,{leftBack:{label:'Back left',breakaway:.8,stiff:true,at:use.at,by:'field camera'}});
  A.recordsBack(project,snap,C);assert.deepEqual(project.calibration,before);});

test('swapping motor names keeps the stored wheel and its encoder together',()=>{
  const evidence={wheels:{frontLeft:{name:'back',driveSign:-1},backLeft:{name:'front',driveSign:1}},
    encoders:{back:{sign:-1},front:{sign:1}}};
  const project={calibration:{chassis:{byGeneral:{evidence}}}};
  A.renameFound(project,{renames:{front:'back',back:'front'},rows:[
    {key:'frontLeft',name:'back',to:'front',direction:'REVERSE'},
    {key:'backLeft',name:'front',to:'back',direction:'FORWARD'}]});
  for(const [key,name] of [['frontLeft','front'],['backLeft','back']]){
    assert.equal(evidence.wheels[key].name,name);
    assert.equal(evidence.encoders[name].sign,evidence.wheels[key].driveSign);
  }
});

test('General tuning shows the current hardware plan, saved evidence and exclusive tuner handback',()=>{
  const handlers={},box={innerHTML:'',addEventListener:(event,fn)=>handlers[event]=fn};
  const plan={steps:[{id:'general',title:'General chassis tuning',detail:''},
    {id:'fused',title:'Pinpoint',detail:'Measure its two pod axes.'}],faults:['A configured sensor is missing.']};
  let tuner=false,opened=null;
  const saved={byGeneral:{at:'2026-03-04T12:00:00Z',source:'control-hub',evidence:{
    wheels:{frontLeft:{name:'leftFront'}},encoders:{leftFront:{role:'drive',status:'observed'}},
    heading:{axis:'Z',tuned:true},translation:{forward:'confirmed',right:'confirmed',endpoint:null}}},
    driveReference:{forwardInchesPerTick:.01,strafeInchesPerTick:.015},foresight:{current:{completed:5}},
    endpoints:[{source:'control-hub',routeId:'alpha',leg:1,errorIn:2.7,errorDeg:1.3,scoring:'unknown'},
      {source:'simulation',routeId:'simOnly',leg:2,scoring:'simulated'}]};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,
    chassis:mode=>({imu:'imu',imuKind:mode==='imu'?'hub':'pinpoint',encoderNames:[]}),tuningPlan:()=>plan,savedChassis:()=>saved,
    openProcedure:id=>opened=id,tunerActive:()=>tuner,resumeTorque:()=>{tuner=false;}});
  const pane=A.create({box,mode:'imu'});
  const click=(selector,dataset)=>handlers.click({target:{closest:s=>s===selector?{dataset}:null}});
  try{
    pane.shown(true);
    assert.match(box.innerHTML,/<div data-fca-phases><h3 data-fca-part="drive">Checks for this run<\/h3><div class="button-row"><button type="button" class="primary" data-fca="start">Run All<\/button><\/div><ol class="cal-phase-list">/);
    assert.doesNotMatch(box.innerHTML,/clear on every side/);
    assert.match(box.innerHTML,/data-fca-procedure="fused"/);assert.doesNotMatch(box.innerHTML,/data-fca-procedure="general"/);
    assert.match(box.innerHTML,/configured sensor is missing/);assert.match(box.innerHTML,/Front left: leftFront. Drive encoder counted/);
    assert.match(box.innerHTML,/You confirmed forward and right/);
    click('[data-fca-procedure]',{fcaProcedure:'fused'});assert.equal(opened,'fused');
    plan.steps.pop();opened=null;click('[data-fca-procedure]',{fcaProcedure:'fused'});assert.equal(opened,null,'a step that lost its hardware cannot open');
    plan.steps.push({id:'foresight',title:'Pedro Foresight'});
    tuner=true;pane.refresh();assert.match(box.innerHTML,/Tuner stopped · resume Torque/);assert.doesNotMatch(box.innerHTML,/data-fca="start"/);
    click('[data-fca-procedure]',{fcaProcedure:'foresight'});assert.equal(opened,'foresight');
    assert.match(box.innerHTML,/0\.01000 in\/tick/);assert.match(box.innerHTML,/5 tuning steps saved/);
    assert.match(box.innerHTML,/2\.7 in and 1\.3° from the goal\. Scoring: unknown/);assert.doesNotMatch(box.innerHTML,/simOnly/);
    click('[data-fca]',{fca:'resume'});assert.match(box.innerHTML,/data-fca="start"/);
  }finally{pane.shown(false);A.host(null);}
});

test('chassis opens its eight checks and the main button always runs the full core sequence',async t=>{
  const handlers={},box={innerHTML:'',querySelector:()=>null,addEventListener:(event,fn)=>{handlers[event]=fn;}};
  const imu=require('../ui/imu-drive-cal.js'),previous=globalThis.DeckImuDriveCal,calls=[];
  const manifest={motors:NAMES,i2c:[{n:'imu'}],chassisPulse:true};
  let blocked='',saved=null;
  globalThis.DeckImuDriveCal={...imu,createRun(options){
    calls.push(options.checks);
    return {stop(){},go:async()=>({ok:true,general:true,partial:true,checks:options.checks,checkResults:{}})};
  }};
  A.host({robotConnected:()=>true,chassis:()=>({names:NAMES,guess:GUESS,imu:'imu'}),
    checkReadiness:()=>({motion:blocked}),loadProgress:()=>saved,
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:line=>assert.equal(line,'X')},
    runHardwareTest:()=>assert.fail('the core run must not enter individual hardware tests')});
  const pane=A.create({box,mode:'imu'}),phases=()=>[...box.innerHTML.matchAll(/<li data-phase="([^"]+)"/g)].map(m=>m[1]);
  t.after(()=>{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=previous;});
  pane.shown(true);
  const all=['checks','wheels','corners','hub','moves','xy','turn','results'];
  assert.deepEqual(phases(),all);
  assert.equal((box.innerHTML.match(/data-fca="start"/g)||[]).length,1);
  assert.ok(box.innerHTML.indexOf('Run All')<box.innerHTML.indexOf('cal-phase-list'),'Run All sits above its list');
  assert.equal((box.innerHTML.match(/data-fca-rerun=/g)||[]).length,7);
  saved={options:{checks:['imu-still']},rows:{checks:{state:'done'}}};pane.reloadProgress();
  assert.deepEqual(phases(),all);assert.match(box.innerHTML,/data-phase="checks" data-state="done"/);
  const click=(selector,dataset)=>handlers.click({target:{closest:s=>s===selector?{dataset}:null}});
  click('[data-fca-rerun]',{fcaRerun:'checks'});await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls,[['imu-still']]);
  blocked='Wait for fresh Torque Debug readings.';pane.refresh();
  assert.match(box.innerHTML,/data-fca="start" disabled/);
  assert.equal((box.innerHTML.match(/<div class="notice warn cal-wait"[^>]*><p>Wait for fresh Torque Debug readings\.<\/p><\/div>/g)||[]).length,1,'why the moving reruns are off: once, in the full-size block');
  click('[data-fca]',{fca:'start'});for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,1,'Run All cannot start a partial run when motion is blocked');
  blocked='';pane.refresh();click('[data-fca]',{fca:'start'});await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls[1],imu.CHECKS.map(c=>c.id),'a single-phase rerun does not narrow the next full run');
});

test('while only moving is held, the IMU-still check still runs and its real result is reported',async t=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  const imu=require('../ui/imu-drive-cal.js'),previous=globalThis.DeckImuDriveCal,ran=[];
  const manifest={motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true};
  globalThis.DeckImuDriveCal={...imu,createRun:o=>({stop(){},go:async()=>({ok:true,general:true,partial:true,checks:o.checks,checkResults:{'imu-still':'completed'}})})};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({names:NAMES,guess:GUESS,imu:'imu'}),
    checkReadiness:()=>({motion:'Wait for fresh Torque Debug readings.'}),startUse:()=>()=>{},
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:line=>assert.equal(line,'X')},
    runHardwareTest:async id=>{ran.push(id);return {outcome:'completed',lines:['Still.']};}});
  const pane=A.create({box,mode:'imu'});
  t.after(()=>{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=previous;});
  pane.shown(true);
  const r=await pane.start({checks:['imu-still'],tests:['imu-still'],single:true});
  assert.deepEqual(ran,['imu-still'],'the check that does not move runs');
  assert.deepEqual(r.tests.map(x=>[x.id,x.outcome]),[['imu-still','completed']]);assert.notEqual(r.stopped,true);
});

test('the list and Run All follow the sensors in the configuration',async t=>{
  const handlers={},box={innerHTML:'',querySelector:()=>null,addEventListener:(event,fn)=>{handlers[event]=fn;}};
  const imu=require('../ui/imu-drive-cal.js'),previous=globalThis.DeckImuDriveCal,calls=[];
  const manifest={motors:NAMES,i2c:[{n:'imu'}],chassisPulse:true};
  let ch={names:NAMES,guess:GUESS,imu:'imu',driveEncoders:false};
  globalThis.DeckImuDriveCal={...imu,createRun(options){
    calls.push(options);
    return {stop(){},go:async()=>({ok:true,general:true,checks:options.checks,checkResults:{}})};
  }};
  A.host({robotConnected:()=>true,chassis:()=>ch,checkReadiness:()=>({}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:()=>true}});
  const pane=A.create({box,mode:'imu'}),phases=()=>[...box.innerHTML.matchAll(/<li data-phase="([^"]+)"/g)].map(m=>m[1]);
  t.after(()=>{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=previous;});
  pane.shown(true);
  // Drive motors without encoders: no wheel finder and no encoder speed, and Run All leaves them out.
  assert.deepEqual(phases(),['checks','wheels','hub','moves','turn','results']);
  handlers.click({target:{closest:x=>x==='[data-fca]'?{dataset:{fca:'start'}}:null}});
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(calls[0]?.checks,['imu-still','motor-encoder','directions','sample-moves','turn']);
  assert.equal(calls[0].driveEncoders,false);
  // Encoders and the hub IMU: every check.
  ch={names:NAMES,guess:GUESS,imu:'imu'};pane.refresh();
  assert.deepEqual(phases(),['checks','wheels','corners','hub','moves','xy','turn','results']);
  // No IMU in the configuration: none of the chassis checks is listed.
  ch={names:NAMES,guess:GUESS,imu:''};pane.refresh();
  assert.deepEqual(phases(),['results']);
  // A MotionModule before its live readings come: its rows stay; the start checks refuse without the IMU.
  ch={names:NAMES,guess:GUESS,imu:'',imuKind:'module'};pane.refresh();
  assert.ok(phases().includes('turn'));
});

test('with an odometry sensor, Chassis tuning lists it as a part of its own with its own Run, and Run All leaves it out',async t=>{
  const handlers={},box={innerHTML:'',querySelector:()=>null,addEventListener:(event,fn)=>{handlers[event]=fn;}};
  const imu=require('../ui/imu-drive-cal.js'),previous=globalThis.DeckImuDriveCal,odometry=globalThis.DeckChassisOdometry;
  globalThis.DeckChassisOdometry={isStepId:require('../ui/chassis-odometry.js').isStepId};
  const manifest={motors:NAMES,i2c:[{n:'imu'}],chassisPulse:true};
  const runs=[],read=[];
  globalThis.DeckImuDriveCal={...imu,createRun(options){runs.push(options.checks);return {stop(){},go:async()=>({ok:true,general:true,partial:true,checks:options.checks,checkResults:{}})};}};
  let hand=false,localizer=[{id:'odo-heading',deviceTitle:'goBILDA Pinpoint'},{id:'odo-travel',deviceTitle:'goBILDA Pinpoint'}];
  A.host({robotConnected:()=>true,chassis:()=>({names:NAMES,guess:GUESS,imu:'imu',driveEncoders:!hand}),checkReadiness:()=>({}),
    diagnostics:()=>({devices:[{id:'device-webcam:cam'}],localizer,blocked:{},tests:['imu-still','power','odometry-line']}),
    runOdometry:async({ids})=>{read.push(...ids);return {ok:true,checks:[]};},commitOdometry:()=>true,
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:()=>true}});
  const pane=A.create({box,mode:'imu'}),phases=()=>[...box.innerHTML.matchAll(/<li data-phase="([^"]+)"/g)].map(m=>m[1]);
  const press=async fca=>{const n=runs.length;handlers.click({target:{closest:x=>x==='[data-fca]'?{dataset:{fca}}:null}});
    for(let i=0;i<500&&(runs.length===n||pane.state().running);i++)await new Promise(r=>setTimeout(r,2));};
  t.after(()=>{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=previous;globalThis.DeckChassisOdometry=odometry;});
  pane.shown(true);
  const html=box.innerHTML,drive=html.indexOf('data-fca-part="drive"'),odo=html.indexOf('data-fca-part="odometry"');
  assert.ok(drive>=0&&odo>drive,'the drive motors and IMU first, then odometry');
  assert.deepEqual(phases(),['checks','wheels','corners','hub','moves','xy','turn','test:imu-still','test:power','results','devices','odometry','test:odometry-line']);
  assert.ok(html.indexOf('data-fca="start"')<odo&&html.indexOf('data-fca="odometry"')>odo,'each part has its own button under its heading');
  assert.match(html.slice(odo),/Odometry and other sensors<\/h3>/);assert.match(html.slice(odo),/what goBILDA Pinpoint reads/);
  // Nothing moves until a button is pressed.
  assert.equal(pane.state().running,false);assert.deepEqual(runs,[]);
  // Run All: the drive motor and IMU checks only; no sensor is read.
  await press('start');
  assert.deepEqual(runs,[imu.CHECKS.map(c=>c.id)]);assert.deepEqual(read,[]);
  assert.match(box.innerHTML,/data-phase="odometry" data-state="todo"/,'Run All leaves the odometry rows as they were');
  // Run odometry checks: the moves the odometry row needs, then the other sensors' readings.
  await press('odometry');
  assert.deepEqual(runs[1],['imu-still','motor-encoder','wheel-map','directions','sample-moves']);assert.deepEqual(read,['device-webcam:cam']);
  hand=true;pane.refresh();
  assert.match(box.innerHTML,/Move the robot by hand/);
  assert.ok(!phases().includes('test:odometry-line'));
  await press('odometry');
  assert.equal(runs.length,2,'no powered check when a tracking pod uses a drive encoder port');
  assert.deepEqual(read.slice(-2),['odo-heading','odo-travel']);
  hand=false;
  // Heading only (a Pinpoint used as the IMU): the straight-line check uses the drive encoders, so it stays in part one.
  localizer=[{id:'odo-heading',deviceTitle:'goBILDA Pinpoint'}];pane.refresh();
  assert.deepEqual(phases().slice(-4),['test:odometry-line','results','devices','odometry']);
  // No odometry sensor in the configuration: one list, no odometry part, the other sensors' readings in it.
  localizer=[];pane.refresh();
  assert.equal(box.innerHTML.includes('data-fca="odometry"'),false);assert.equal(box.innerHTML.includes('data-fca-part="odometry"'),false);
  assert.ok(phases().includes('devices'));assert.equal(phases().at(-1),'results');
});

test('one guided hub turn runs the signed relative check when the tuned profile is available',async t=>{
  const previous={links:global.DeckLinks,tests:global.DeckRobotHardwareTests};
  t.after(()=>{global.DeckLinks=previous.links;global.DeckRobotHardwareTests=previous.tests;});
  global.DeckLinks=require('../ui/sim-links.js');
  global.DeckRobotHardwareTests=require('../ui/robot-hardware-tests.js');
  let sub,tick=0,commands=[],connected=true;
  const rounds=[{power:.75,rate:90,coast:4,slowFrom:35,brake:.004,worst:1,seconds:1,ok:true}];
  const turns=[{target:45,peak:46,final:45,settled:true,seconds:1},{target:-45,peak:-46,final:-45,settled:true,seconds:1}];
  const link={running:()=>connected,async send(line){
    commands.push(line);
    if(!line.startsWith('U\t'))return true;
    const [,job,id]=line.split('\t');
    const result=job==='tune-auto'?{mode:'standard',least:.1,tolerance:2,rounds}:{tolerance:2,turns};
    sub?.({tt:{id:+id,fin:1,result:JSON.stringify(result)}});return true;
  }};
  const env={link,listen:fn=>{sub=fn;return ()=>{sub=null;};},clock:{now:()=>tick,wait:async ms=>{tick+=ms/1000;}},away:()=>false,say:()=>{},verifyRelative:true};
  const run=A.tuneOnHub(env,{names:NAMES,powers:[-1,1,-1,1],axis:'Z',sign:1,comp:{kS:{leftFront:0,rightBack:.08},balance:{leftFront:.9}}},{imuKind:'hub',imu:'imu',up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'}});
  const result=await run.done;
  assert.deepEqual(commands.map(x=>x.split('\t').slice(0,2).join(' ')),['U tune-auto','X','U angles-auto','X']);
  for(const c of commands.filter(x=>x.startsWith('U')))assert.deepEqual(c.split('\t').slice(12,20),['leftFront','-1:0:0.9','rightFront','1:0:1','leftBack','-1:0:1','rightBack','1:0.08:1'],'each wheel’s own extra goes with every turn');
  assert.ok(result.best);assert.deepEqual(result.relative.turns.map(x=>x.peak),[46,-46]);
  assert.equal(sub,null);
});

// A hub whose automatic turn tuning runs `script(job, seconds since it started)` -> a tt frame ({state} | {fin, result} | null
// for no frame at all), read on the fake clock's ticks. The 45° check answers at once.
// progress: {base, resume, file(key, ids) -> the hub's file as Torque Debug sends it}: what a real robot's run gives turn tuning.
function hubTuning(t,script,{relink=null,up=()=>true,check=null,progress=null,step=null,comp,startPower=.75}={}){
  const previous={links:global.DeckLinks,tests:global.DeckRobotHardwareTests};
  t.after(()=>{global.DeckLinks=previous.links;global.DeckRobotHardwareTests=previous.tests;});
  global.DeckLinks=require('../ui/sim-links.js');global.DeckRobotHardwareTests=require('../ui/robot-hardware-tests.js');
  let sub,tick=0,job=null;const commands=[],ids=[];
  const rounds=[{power:.75,rate:90,coast:4,slowFrom:35,brake:.004,worst:1,seconds:1,ok:true}];
  const turns=[{target:45,peak:46,final:45,settled:true,seconds:1},{target:-45,peak:-46,final:-45,settled:true,seconds:1}];
  const done=JSON.stringify({mode:'standard',least:.1,tolerance:2,rounds});
  const link={running:()=>up(tick),async send(line){commands.push(line);if(!line.startsWith('U\t'))return true;
    const [,kind,id]=line.split('\t');
    if(kind==='tune-auto'||kind==='keep-auto'){const f=line.split('\t');ids.push(+id);job={id:+id,from:tick,n:ids.length,keep:kind==='keep-auto',most:f.length%2?+f.at(-1):1};}
    else sub?.({tt:{id:+id,fin:1,result:JSON.stringify({tolerance:2,turns:check?check(+id):turns})}});return true;}};
  const emit=()=>{if(!job)return;const f=script(job,tick-job.from,done);if(!f)return;sub?.({tt:{id:job.id,...f}});if(f.fin)job=null;};
  const env={link,listen:fn=>{sub=fn;return ()=>{sub=null;};},clock:{now:()=>tick,wait:async ms=>{tick+=ms/1000;emit();}},away:()=>false,said:[],verifyRelative:true,relink,step};
  env.say=s=>env.said.push(s);
  const kept=[],keyOf=()=>commands.find(c=>c.startsWith('N\t'))?.split('\t')[1]??progress.resume?.key;
  if(progress)env.progress={base:progress.base??['robot','hw'],resume:progress.resume??null,saved:()=>progress.file?.(keyOf(),ids),keep:j=>kept.push(structuredClone(j))};
  const run=A.tuneOnHub(env,{names:NAMES,powers:[-1,1,-1,1],axis:'Z',sign:1,comp,startPower},{imuKind:'hub',imu:'imu',up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'}});
  return {run,commands,ids,env,time:()=>tick,kept,keyOf};
}
const lostRound={power:.8,rate:90,coast:4,slowFrom:39,brake:.003,worst:1,seconds:1,turns:4,ok:true};
const headingTimeout={v:2,mode:'standard',least:.09,tolerance:2,readMs:15,repeats:3,rounds:[lostRound],kept:.8,headingLost:true,failedPower:.85,issue:'The Control Hub IMU stopped sending fresh readings.'};
test('an interrupted climb saves all the gains of the last completed round without sending another turn',async t=>{
  const h=hubTuning(t,()=>({fin:1,result:JSON.stringify(headingTimeout)}));
  const turn=await h.run.done;
  assert.equal(turn.failedPower,.85);assert.equal(turn.best.power,.8);assert.match(turn.issue,/85%.*kept 80%/);
  assert.equal(h.commands.filter(line=>line.startsWith('U\t')).length,1);assert.equal(h.commands.at(-1),'X');
  const {project,use}=setup();
  A.keepFound(project,{...found(),general:true,turn},use);
  const ch=project.calibration.chassis,saved=ch.byGeneral.turnProfile;
  assert.deepEqual(ch.turnTune.standard,saved);
  const {top,least,done,slowFrom,brake,lag,measured}=K.turnOf(ch);
  assert.deepEqual({top,least,done,slowFrom,brake,lag,measured},{top:.8,least:.09,done:2,slowFrom:39,brake:.003,lag:.02,measured:true});
});
test('never promote an unfinished, failed or malformed power and never retry a heading timeout',async t=>{
  for(const patch of [{kept:null},{kept:undefined},{failedPower:.8},{rounds:[{...lostRound,ok:false}]},{rounds:[{...lostRound,turns:3}]},{rounds:[{...lostRound,brake:null}]},{least:null}]){
    const h=hubTuning(t,()=>({fin:1,result:JSON.stringify({...headingTimeout,...patch})}));
    const turn=await h.run.done;
    assert.equal(turn.best,null);assert.match(turn.issue,/50% default/);assert.equal(h.ids.length,1);
  }
});
test('older Debug heading timeout keeps only the confirmed power without inventing gains',async t=>{
  const h=hubTuning(t,()=>({at:.8,kept:.75,fin:1,state:"problem: The heading sensor stopped answering for over a second. Check the IMU's cable."}));
  const turn=await h.run.done;assert.equal(turn.failedPower,.8);assert.equal(turn.headingLost,true);assert.equal(turn.best,null);
  assert.doesNotMatch(turn.issue,/cable/);
  const {project,use}=setup(),ch=project.calibration.chassis;ch.turnTune={standard:{at:'old',top:.9}};
  A.keepFound(project,{...found(),general:true,turn},use);
  assert.equal(K.turnOf(ch).top,.75);assert.equal(K.turnOf(ch).measured,false);
});
test('heading timeout in Try higher keeps the earlier complete profile and never retries it',async t=>{
  const h=hubTuning(t,()=>({fin:1,result:JSON.stringify({...headingTimeout,kept:null,rounds:[],failedPower:.8})}),{step:{power:.8,was:was75}});
  const turn=await h.run.done;assert.equal(turn.best.power,.75);assert.equal(turn.least,was75.least);assert.equal(turn.failedPower,.8);
  assert.deepEqual(tunings(h.commands),['keep-auto 0.8']);
});
// What each tuning was given: its N line's last landed power, and its job and start power.
const tunings=commands=>commands.filter(c=>/^U\t(tune|keep)-auto\t/.test(c)).map(c=>{const f=c.split('\t');return `${f[1]} ${f.length%2?f.at(-1):'1'}`;});
const froms=commands=>commands.filter(c=>c.startsWith('N\t')).map(c=>c.split('\t')[2]);
const hubFile=(key,tt,v=1)=>JSON.stringify({v,key,from:null,tt});
const landedAt=power=>JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:power,issue:'',rounds:[{power,rate:300,coast:20,slowFrom:80,brake:.0015,worst:1,over:1,seconds:1,ok:true}]});
// A job that is cut at 5 s (the session ends), with the frames given until then; the next one finishes.
function cutOnce(frame){let downAt=null;const relink=fakeRelink([true]);
  return {relink,up:()=>downAt===null||relink.waits>0,script:(job,s,done)=>job.n===1?(s>=5&&downAt===null&&(downAt=s),frame):s>=3?{fin:1,result:done}:{state:'round 1'}};}

test('turn tuning picks a cut job up from the hub’s own file, not only from the last frame it heard',async t=>{
  const cut=cutOnce({state:'80%: round 1',at:.8,kept:.75});let h=null;
  h=hubTuning(t,cut.script,{relink:cut.relink,up:cut.up,progress:{file:(key,ids)=>cut.relink.waits?hubFile(key,{id:ids[0],at:.9,kept:.85}):undefined}});
  const result=await h.run.done;
  assert.ok(result.best,JSON.stringify(result));assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.85']);assert.deepEqual(froms(h.commands),['','0.85']);
  assert.match(h.commands[0],/^N\t[0-9A-Za-z-]{1,64}\t$/);assert.match(h.commands[1],/^U\ttune-auto\t/,'the N line names the progress of the U after it');
  assert.equal(h.commands.some(c=>c.startsWith('N\t')&&/angles-auto/.test(h.commands[h.commands.indexOf(c)+1])),false,'the 45° check writes no progress');
  assert.deepEqual(h.kept[0],{v:1,key:h.keyOf(),from:null,tt:{id:h.ids[0]}},'saved once before the first turn');
  assert.deepEqual(h.kept[1].tt,{id:h.ids[0],state:'80%: round 1',at:.8,kept:.75},'and as the powers change, without a result');
});

// A job's result when none of its powers landed.
const missedAt=(...powers)=>JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:null,problem:'Pick a lower turn power, or allow a few more degrees.',issue:powers.length>1?'':`Turn tuning missed at ${powers[0]*100}% twice, so no power was kept.`,rounds:powers.flatMap(power=>[{power,worst:15.7,ok:false},{power,worst:37.6,ok:false}])});
// Every power from `lands` down lands; one above it misses.
const landsFrom=lands=>job=>({fin:1,result:job.most<=lands+.001?landedAt(job.most):missedAt(job.most)});

test('a drop at 80% starts again from 75%, which had landed; when it then misses, lower powers are tried one at a time and the first that lands is kept',async t=>{
  const cut=cutOnce({state:'80%: round 3',at:.8,kept:.75}),rest=landsFrom(.6);
  const h=hubTuning(t,(job,s,done)=>job.n===1?cut.script(job,s,done):rest(job),{relink:cut.relink,up:cut.up,progress:{}}),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.75','keep-auto 0.7','keep-auto 0.65','keep-auto 0.6']);
  assert.deepEqual(froms(h.commands),['','0.75','','',''],'no lower power is named as one that landed');
  assert.equal(new Set(h.ids).size,5,'each under its own id');
  assert.equal(result.best?.power,.6);assert.deepEqual(result.rounds.map(r=>r.power),[.75,.75,.7,.7,.65,.65,.6]);
  assert.equal(result.issue,'Turn tuning missed at 75% twice, so Torque tried lower powers and kept 60%. 75% had landed before the connection dropped.');
  assert.equal(require('../ui/chassis-tune.js').missWords({id:'turn',run:{turn:result}}),'failed at 75%: stopped 37.6° off, kept 60%');
  assert.deepEqual(result.relative.turns.map(x=>x.peak),[46,-46],'the 45° check runs with it');
});

test('a power that landed below the one checked again is found again, not lost with the connection',async t=>{
  // 75, 80 and 85% land, 90% drops, and then 85% misses twice: 80% is checked, never kept on its old word.
  const cut=cutOnce({state:'90%: round 1',at:.9,kept:.85}),rest=landsFrom(.8);
  const h=hubTuning(t,(job,s,done)=>job.n===1?cut.script(job,s,done):rest(job),{relink:cut.relink,up:cut.up}),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.85','keep-auto 0.8']);assert.equal(result.best?.power,.8);
});

test('with no drop, a tuning that lands nothing tries lower powers too, and says so when none of them lands',async t=>{
  let h=hubTuning(t,job=>job.n===1?{fin:1,result:missedAt(.75,.8,.85)}:landsFrom(.65)(job)),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.65']);
  assert.equal(result.issue,'Turn tuning missed at 75%, so Torque tried lower powers and kept 65%.');
  h=hubTuning(t,landsFrom(0));result=await h.run.done;
  assert.deepEqual(tunings(h.commands).at(-1),'keep-auto 0.5');assert.equal(h.ids.length,6);assert.equal(result.best,null);
  assert.equal(result.issue,'Turn tuning missed at 75% twice. No lower power landed either, down to 50%, so no power was kept.');
});

test('a motor that trips the robot’s current limit at one power: the last one that landed is checked again and kept, and the motor is named',async t=>{
  const cut=(at,kept,name='rb')=>({fin:1,at,kept,state:`problem: The drive motor “${name}” drew too much current, so Torque stopped the turn. Check that the wheels turn freely and nothing is caught in them, then run it again.`});
  const CT=require('../ui/chassis-tune.js'),why='Turn tuning missed at 100% because the drive motor “rb” drew too much current';
  let h=hubTuning(t,job=>job.n===1?cut(1,.95):landsFrom(1)(job),{progress:{}}),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.95'],'100% is not tried again');assert.equal(result.best?.power,.95);
  assert.ok(h.commands.indexOf('X')<h.commands.findIndex(c=>/^U\tkeep-auto/.test(c)),'the stop is cleared first');
  assert.equal(result.issue,why+', so Torque checked 95% again and kept it.');
  const row={id:'turn',run:{turn:result}};assert.deepEqual(CT.higher(row),{kept:.95,next:1});assert.equal(CT.missWords(row),'failed at 100%: rb drew too much current, kept 95%');
  // The page closed during that check: Continue makes it again and still says why.
  const saved=require('../ui/calibration-history.js').readings('turn',{turnProgress:{...h.kept.at(-1),tt:{id:h.ids[1],at:.95,kept:null}}}).turnProgress;
  h=hubTuning(t,landsFrom(1),{progress:{resume:saved}});result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['keep-auto 0.95']);assert.equal(result.issue,why+', so Torque checked 95% again and kept it.');
  // 95% misses twice then: lower powers, as after any miss.
  h=hubTuning(t,job=>job.n===1?cut(1,.95):landsFrom(.9)(job));result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.95','keep-auto 0.9']);
  assert.equal(result.issue,why+', and 95% did not land when Torque checked it again, so Torque tried lower powers and kept 90%.');
  // The connection drops twice during that check, live or with the page closed in between: the motor stays named.
  const twice=why+', and the connection to the robot dropped twice at 95%, so Torque tried lower powers and kept 90%. 95% had landed before the connection dropped.';
  h=hubTuning(t,job=>job.n===1?cut(1,.95):job.n<=3?{fin:1,state:'ended',at:.95,kept:null}:landsFrom(.9)(job),{progress:{}});result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.95','keep-auto 0.95','keep-auto 0.9']);assert.equal(result.issue,twice);
  h=hubTuning(t,landsFrom(.9),{progress:{resume:{...saved,drops:{'0.95':1}}}});result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['keep-auto 0.9']);assert.equal(result.issue,twice);
  // Stopped while 85% was checked again: the power under it is checked.
  h=hubTuning(t,job=>job.n===1?cut(.85,.85):landsFrom(1)(job));result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.8']);assert.equal(result.issue,'Turn tuning missed at 85% because the drive motor “rb” drew too much current, so Torque checked 80% again and kept it.');
  assert.ok(h.env.said.some(s=>s.endsWith('so Torque is checking 80% again and keeps it if it lands.')));
  // A second stop, or nothing landed under it, is a miss like any other: the lower powers are tried, and the run is never given up.
  for(const [script,tried,kept,issue] of [
    [job=>job.n===1?cut(1,.95):job.n===2?cut(.95,null):landsFrom(.85)(job),['keep-auto 0.95','keep-auto 0.9','keep-auto 0.85'],.85,why+', and “rb” drew too much current again when Torque checked 95%, so Torque tried lower powers and kept 85%.'],
    [job=>job.n===1?cut(.75,null):landsFrom(.65)(job),['keep-auto 0.7','keep-auto 0.65'],.65,'Turn tuning missed at 75% because the drive motor “rb” drew too much current, so Torque tried lower powers and kept 65%.'],
    // Stopped at a lower power too: the next one down.
    [job=>job.n===1?cut(.75,.75):job.most>.61?cut(job.most,null):landsFrom(.6)(job),['keep-auto 0.7','keep-auto 0.65','keep-auto 0.6'],.6,'Turn tuning missed at 75% because the drive motor “rb” drew too much current, so Torque tried lower powers and kept 60%.']]){
    h=hubTuning(t,script);result=await h.run.done;assert.deepEqual(tunings(h.commands),['tune-auto 0.75',...tried]);
    assert.equal(result.interrupted,undefined);assert.equal(result.best?.power,kept);assert.equal(result.issue,issue);}
  // Stopped at every power down to 50%: none is kept, and the checks after this one still run (not interrupted).
  h=hubTuning(t,job=>cut(job.most,null));result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.65','keep-auto 0.6','keep-auto 0.55','keep-auto 0.5']);
  assert.equal(result.interrupted,undefined);assert.equal(result.best,null);
  assert.equal(result.issue,'Turn tuning missed at 75% because the drive motor “rb” drew too much current, so Torque tried 50%. The drive motor “rb” drew too much current there too, so no power was kept.');
  assert.equal(CT.missWords({id:'turn',run:{turn:result}}),'failed at 75%: rb drew too much current, kept nothing');
  // Stop during it is still a stop.
  h=hubTuning(t,job=>{if(job.n===2)h.run.stop();return cut(job.most,null);});result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7']);assert.equal(result.interrupted,true);
  // Try 100% by itself: the power kept before it stands.
  const was={best:{power:.95,slowFrom:80,brake:.0015,worst:1,ok:true},rounds:[]};
  h=hubTuning(t,()=>cut(1,null),{step:{power:1,was}});result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['keep-auto 1']);assert.equal(result.best.power,.95);assert.equal(result.issue,why+', so Torque kept 95%.');
});

test('a result left on the robot by a tuning without the wheels’ extra power is not taken for one with it',async t=>{
  const comp={kS:{[NAMES[0]]:.2},balance:{}};
  for(const [was,now,want] of [[undefined,comp,['tune-auto 0.75']],[comp,comp,[]],[comp,{kS:{[NAMES[0]]:.18},balance:{}},[]]]){
    const first=hubTuning(t,landsFrom(1),{progress:{},comp:was});await first.run.done;const key=first.kept[0].key;
    const h=hubTuning(t,landsFrom(1),{comp:now,progress:{resume:{v:1,key,from:.9,tt:{id:7}},file:k=>hubFile(k,{id:7,result:landedAt(.95)})}});await h.run.done;
    assert.deepEqual(tunings(h.commands),want);}
});

test('turns that went the wrong way, or a heading that never changed, are not tried at lower powers',async t=>{
  for(const [problem,rounds] of [['At every power, a turn went the wrong way, so Torque kept none of them.',[{power:.75,worst:90,ok:false}]],['The wheels turned but the heading did not move at all, so Torque stopped before trying more power.',[]]]){
    const h=hubTuning(t,()=>({fin:1,result:JSON.stringify({mode:'standard',least:0,tolerance:2,kept:null,problem,issue:'',rounds})})),result=await h.run.done;
    assert.equal(h.ids.length,1);assert.equal(result.problem,problem);}
});

test('a wrong-way turn or a heading that never changed at a lower power is what the row says, not that no lower power landed',async t=>{
  for(const [problem,rounds] of [['At every power, a turn went the wrong way, so Torque kept none of them.',[{power:.7,worst:90,ok:false}]],['The wheels turned but the heading did not move at all, so Torque stopped before trying more power.',[]]]){
    const h=hubTuning(t,job=>({fin:1,result:job.n===1?missedAt(.75):JSON.stringify({mode:'standard',least:0,tolerance:2,kept:null,problem,issue:'',rounds})})),result=await h.run.done;
    assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7']);
    assert.equal(result.issue,'Turn tuning missed at 75% twice, so Torque tried 70%. '+problem);assert.equal(result.best,null);}
});

test('a lower power that drops twice counts as missed, so the next one down is tried, and 50% is the last',async t=>{
  // 70% cuts the connection every time (a battery that sags, say) and 65% lands.
  let gone=0;const relink=fakeRelink([true,true,true]),cuts=at=>(job,s)=>{if(job.n===1)return {fin:1,result:missedAt(.75)};if(job.most>at-.001){if(s>=5)gone=relink.waits+1;return {state:'round 1',at:job.most,kept:null};}return landsFrom(at)(job);};
  const h=hubTuning(t,cuts(.7),{relink,up:()=>gone<=relink.waits,progress:{}}),live=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.7','keep-auto 0.65']);assert.equal(live.best?.power,.65);
  // The same with the page closed each time: Continue goes on down, never round in a circle.
  const row=(at,drops)=>({v:1,key:h.kept[0].key,from:null,tt:{id:7},down:{at,why:'Turn tuning missed at 75% twice',drops}});
  let again=hubTuning(t,landsFrom(.65),{progress:{resume:row(.7,1)}}),result=await again.run.done;
  assert.deepEqual(tunings(again.commands),['keep-auto 0.65']);assert.equal(result.best?.power,.65);
  again=hubTuning(t,landsFrom(.65),{progress:{resume:row(.5,1)}});result=await again.run.done;
  assert.deepEqual(tunings(again.commands),[],'nothing turns below 50%');assert.equal(result.best,null);
  assert.equal(result.issue,'Turn tuning missed at 75% twice, so Torque tried 50%. The connection to the robot dropped twice there, so no power was kept.');
});

test('a drop while a lower power is tried tries that one again, also after the page was closed, and never climbs',async t=>{
  // Live: the link goes while 70% is tried and comes back.
  let n=0;const relink=fakeRelink([true]);
  const h=hubTuning(t,(job,s)=>{if(job.n===2){if(s>=5)n=1;return {state:'70%: round 1',at:.7,kept:null};}return landsFrom(.65)(job);},{relink,up:()=>n<=relink.waits,progress:{}}),live=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.7','keep-auto 0.65']);assert.equal(live.best?.power,.65);
  // Closed: the row, as Torque saves it, carries on there. The hub's file may still hold the miss before it.
  for(const frames of [true,false]){let down=false;
    const first=hubTuning(t,(job,s)=>job.n===1?{fin:1,result:missedAt(.75)}:(s>=5&&(down=true),frames?{state:'70%: round 1',at:.7,kept:null}:null),{relink:fakeRelink(['gone']),up:()=>!down,progress:{}});
    assert.equal((await first.run.done).interrupted,true);
    const row=require('../ui/calibration-history.js').readings('turn',{turnProgress:first.kept.at(-1)}).turnProgress;
    for(const [file,want] of [[undefined,['keep-auto 0.7','keep-auto 0.65']],[k=>hubFile(k,{id:first.ids[0],at:.75,kept:null,result:missedAt(.75)}),['keep-auto 0.7','keep-auto 0.65']],
      [k=>hubFile(k,{id:first.ids[1],at:.7,kept:null,result:missedAt(.7)}),['keep-auto 0.65']]]){
      const again=hubTuning(t,landsFrom(.65),{progress:{resume:row,...(file?{file}:{})}}),result=await again.run.done;
      assert.deepEqual(tunings(again.commands),want,'frames '+frames);assert.equal(result.best?.power,.65);
      assert.equal(result.issue,'Turn tuning missed at 75% twice, so Torque tried lower powers and kept 65%.');
      assert.equal(require('../ui/chassis-tune.js').missWords({id:'turn',run:{turn:result}}),'failed at 75%: stopped 37.6° off, kept 65%','what missed before the page closed is still told');}}
});

test('a first power that drops twice with nothing landed counts as missed: lower ones are tried, also after the page was closed',async t=>{
  let gone=0;const relink=fakeRelink([true,true,true]),script=(job,s)=>{if(job.most>.74){if(s>=5)gone=relink.waits+1;return {state:'75%: round 1',at:.75,kept:null};}return landsFrom(.65)(job);};
  const h=hubTuning(t,script,{relink,up:()=>gone<=relink.waits,progress:{}}),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.75','keep-auto 0.7','keep-auto 0.65']);
  assert.equal(result.issue,'The connection to the robot dropped twice at 75%, so Torque tried lower powers and kept 65%.');
  // Closed at the first drop: Continue tries 75% once more, never again and again.
  gone=0;const later=fakeRelink([true,true]),cut=(job,s)=>{if(job.most>.74){if(s>=5)gone=later.waits+1;return {state:'75%: round 1',at:.75,kept:null};}return landsFrom(.65)(job);};
  const again=hubTuning(t,cut,{relink:later,up:()=>gone<=later.waits,progress:{resume:{v:1,key:h.kept[0].key,from:null,tt:{id:7,at:.75,kept:null}}}});
  assert.equal((await again.run.done).best?.power,.65);assert.deepEqual(tunings(again.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.65']);
});

test('drops are counted across Continue: a power that cuts the connection each time is left after two, whatever it began at',async t=>{
  const read=j=>require('../ui/calibration-history.js').readings('turn',{turnProgress:j}).turnProgress;
  // The robot never comes back, so each run ends at its first drop and Continue is pressed.
  const chain=async(cutsAt,resume,times)=>{const all=[];let row=resume;
    for(let i=0;i<times;i++){let down=false;const h=hubTuning(t,(job,s)=>{if(job.most>=cutsAt-.001){if(s>=5)down=true;return {state:'round 1',at:job.most,kept:null};}return landsFrom(cutsAt)(job);},{relink:fakeRelink(['gone']),up:()=>!down,progress:{...(row?{resume:row}:{})}});
      const result=await h.run.done;all.push(...tunings(h.commands).map(x=>+x.split(' ')[1]));if(result.best)return {all,result};row=read(h.kept.at(-1));}
    return {all};};
  const first=await chain(.75,null,4);assert.deepEqual(first.all,[.75,.75,.7]);assert.equal(first.result.best.power,.7);
  // Carried on from 90%, which had landed: never back up from 75%.
  const key=hubTuning(t,()=>null,{progress:{}});await Promise.resolve();const base=key.kept[0].key;key.run.stop?.();
  const high=await chain(.9,{v:1,key:base,from:.9,tt:{id:7}},4);assert.deepEqual(high.all,[.9,.9,.85]);
  assert.equal(high.result.issue,'The connection to the robot dropped twice at 90%, so Torque tried lower powers and kept 85%. 90% had landed before the connection dropped.');
  // The same with the robot coming back by itself.
  let gone=0;const relink=fakeRelink([true,true,true]);
  const live=hubTuning(t,(job,s)=>{if(job.most>.89){if(s>=5)gone=relink.waits+1;return {state:'round 1',at:job.most,kept:null};}return landsFrom(.85)(job);},{relink,up:()=>gone<=relink.waits,progress:{resume:{v:1,key:base,from:.9,tt:{id:7}}}});
  assert.equal((await live.run.done).best.power,.85);assert.deepEqual(tunings(live.commands),['tune-auto 0.9','tune-auto 0.9','keep-auto 0.85']);
});

test('a power that landed and then drops twice as it is checked again gives way to the one below, live and across Continue',async t=>{
  const read=j=>require('../ui/calibration-history.js').readings('turn',{turnProgress:j}).turnProgress;
  const probe=hubTuning(t,()=>null,{progress:{}});await Promise.resolve();const key=probe.kept[0].key;probe.run.stop?.();
  const chain=async(row,at)=>{const all=[];for(let i=0;i<5;i++){let down=false;
    const h=hubTuning(t,(job,s)=>{if(job.most>=.849){if(s>=5)down=true;return {state:'round 1',at:.85,...at};}return landsFrom(.8)(job);},{relink:fakeRelink(['gone']),up:()=>!down,progress:{resume:row}});
    const result=await h.run.done;all.push(...tunings(h.commands));if(result.best)return {all,result};row=read(h.kept.at(-1));}return {all};};
  // 90% dropped twice, so 85% alone is checked, and drops.
  const kept=await chain({v:1,key,from:.85,keep:.9,tt:{id:7}},{kept:null});
  assert.deepEqual(kept.all,['keep-auto 0.85','keep-auto 0.85','keep-auto 0.8']);assert.equal(kept.result.best.power,.8);
  // 90% missed, and the drop came as the hub checked 85% again.
  const again=await chain({v:1,key,from:null,tt:{id:7,at:.85,kept:.85}},{kept:.85});
  assert.deepEqual(again.all,['tune-auto 0.85','keep-auto 0.8']);assert.equal(again.result.best.power,.8);
  // The same with the robot coming back by itself, and nothing heard from the check alone before it is cut.
  for(const [row,frame,want] of [[{v:1,key,from:.85,keep:.9,tt:{id:7}},null,['keep-auto 0.85','keep-auto 0.85','keep-auto 0.8']],[{v:1,key,from:.85,tt:{id:7}},{state:'round 1',at:.85,kept:.85},['tune-auto 0.85','tune-auto 0.85','keep-auto 0.8']]]){
    let gone=0;const relink=fakeRelink([true,true,true]);
    const live=hubTuning(t,(job,s)=>{if(job.most>=.849){if(s>=5)gone=relink.waits+1;return frame;}return landsFrom(.8)(job);},{relink,up:()=>gone<=relink.waits,progress:{resume:row}});
    assert.equal((await live.run.done).best?.power,.8);assert.deepEqual(tunings(live.commands),want);}
});

test('lower powers start below the one the job began at, whichever of its powers gave rounds',async t=>{
  // 75 and 80% came late, so only 85% has rounds.
  let h=hubTuning(t,job=>job.n===1?{fin:1,result:missedAt(.85)}:landsFrom(.7)(job));await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7']);
  // A miss at 90% saved on the hub while the page was closed goes on at 85%, not 70%.
  const late=JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:null,problem:'Pick a lower turn power, or allow a few more degrees.',issue:'',rounds:[]});
  const probe=hubTuning(t,()=>null,{progress:{}});await Promise.resolve();const key=probe.kept[0].key;probe.run.stop?.();
  h=hubTuning(t,landsFrom(.85),{progress:{resume:{v:1,key,from:.9,tt:{id:7}},file:k=>JSON.stringify({v:1,key:k,from:.9,tt:{id:7,result:late}})}});
  assert.equal((await h.run.done).best?.power,.85);assert.deepEqual(tunings(h.commands),['keep-auto 0.85']);
});

test('a lower power whose readings came late is a miss there, not a dead heading: the next one down is tried',async t=>{
  const late=JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:null,problem:'Pick a lower turn power, or allow a few more degrees.',issue:'Turn tuning missed at 70% twice.',rounds:[]});
  let h=hubTuning(t,job=>job.n===1?{fin:1,result:missedAt(.75)}:job.n===2?{fin:1,result:late}:landsFrom(.65)(job)),result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.65']);assert.equal(result.best?.power,.65);
  h=hubTuning(t,()=>({fin:1,result:late}));result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75','keep-auto 0.7','keep-auto 0.65','keep-auto 0.6','keep-auto 0.55','keep-auto 0.5'],'it ends at 50%');
  assert.match(result.issue,/No lower power landed either, down to 50%, so no power was kept\.$/);
});

test('a result waiting in the hub’s file is used as it is: no tuning turn, and the 45° check still runs',async t=>{
  const cut=cutOnce({state:'90%: round 3',at:.9,kept:.85});
  const h=hubTuning(t,cut.script,{relink:cut.relink,up:cut.up,progress:{file:(key,ids)=>cut.relink.waits?hubFile(key,{id:ids[0],state:'done',at:.9,kept:.9,result:landedAt(.9)}):undefined}});
  const result=await h.run.done;
  assert.equal(result.best?.power,.9,JSON.stringify(result));assert.deepEqual(tunings(h.commands),['tune-auto 0.75']);
  assert.deepEqual(result.relative.turns.map(x=>x.peak),[46,-46]);
  assert.ok(h.env.said.includes('Turn tuning had finished on the robot before the connection dropped, so Torque used that result.'));
});

test('a run carried on after the page reloaded starts from the last landed power, and the power it was cut at counts as a drop',async t=>{
  // The key of this setup, from a tuning's own N line.
  const first=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{progress:{}});await first.run.done;
  const key=first.keyOf(),resume={v:1,key,from:.85,tt:{id:3,at:1,kept:.95}};
  let cut=null;
  const script=(job,s)=>job.keep?(s>=2?{fin:1,result:landedAt(.95)}:{state:'95%',at:.95,kept:null}):s<5?{state:'100%: round 1',at:1,kept:.95}:{fin:1,state:'ended',at:1,kept:.95};
  const h=hubTuning(t,script,{progress:{resume}});
  const result=await h.run.done;
  assert.equal(result.best?.power,.95,JSON.stringify(result));assert.deepEqual(tunings(h.commands),['tune-auto 0.95','keep-auto 0.95']);assert.deepEqual(froms(h.commands),['0.95','0.95']);
  assert.equal(h.commands[0],`N\t${key}\t0.95`,'the same run’s key');
  assert.ok(h.env.said.some(x=>x.startsWith('Turn tuning. Carrying on from 95%, the last power that landed before the connection dropped. 100%: round 1.')),h.env.said.join('\n'));
  // The hub's file, when it is there, is newer than the row.
  const onHub=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{progress:{resume,file:k=>hubFile(k,{id:3,at:1,kept:1})}});
  await onHub.run.done;assert.deepEqual(tunings(onHub.commands),['tune-auto 1']);
  // Another key, another version or a damaged file is not this run's: the row's progress stands.
  for(const file of [()=>hubFile(key+'x',{id:3,at:1,kept:1}),()=>hubFile(key,{id:3,at:1,kept:1},2),()=>'{"v":1,"key":'+JSON.stringify(key),()=>undefined]){
    const other=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{progress:{resume,file}});
    await other.run.done;assert.deepEqual(tunings(other.commands),['tune-auto 0.95']);}
  // Another setup's progress, or a row written by another version, starts over.
  for(const progress of [{resume,base:['robot','other wiring']},{resume:{...resume,v:2}},{resume:{...resume,key:'zz-1'},file:()=>hubFile('zz-1',{id:3,at:1,kept:1})}]){
    const fresh=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{progress});
    await fresh.run.done;assert.deepEqual(tunings(fresh.commands),['tune-auto 0.75']);assert.notEqual(fresh.keyOf(),resume.key);}
});

test('a drop while the last landed power is being checked again starts from that power, not from 75%',async t=>{
  // The first job lands 95% and is cut at 100%; the second is cut while it checks 95% again, before anything lands in it.
  let downAt=null,n=0;const relink=fakeRelink([true,true]);
  const h=hubTuning(t,(job,s,done)=>{if(job.n<3&&s>=5&&n<job.n){n=job.n;downAt=job.from+s;}
      return job.n===1?{state:'100%',at:1,kept:.95}:job.n===2?{state:'95%',at:.95,kept:null}:s>=3?{fin:1,result:done}:{state:'round 1'};},
    {relink,up:()=>n<=relink.waits,progress:{}});
  const result=await h.run.done;
  assert.ok(result.best,JSON.stringify(result));assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.95','tune-auto 0.95']);
});

test('a drop while the one power to keep is being checked checks it alone again, never the climb',async t=>{
  let n=0;const relink=fakeRelink([true,true,true]);
  const h=hubTuning(t,(job,s)=>{if(job.n<4&&s>=5&&n<job.n)n=job.n;
      return job.n<3?{state:'100%',at:1,kept:.95}:job.n===3?{state:'95%',at:.95,kept:null}:s>=2?{fin:1,result:landedAt(.95)}:{state:'95%',at:.95,kept:null};},
    {relink,up:()=>n<=relink.waits,progress:{}});
  const result=await h.run.done;
  assert.equal(result.best?.power,.95,JSON.stringify(result));assert.deepEqual(tunings(h.commands),['tune-auto 0.75','tune-auto 0.95','keep-auto 0.95','keep-auto 0.95']);
});

// ---- Run All cut by a lost connection, on the whole pane
// A real robot's host and Torque Debug link, with everything the run saves kept here.
function droppingHost(more={}){
  const state={connected:true,target:'robot',rows:null,records:{},writes:[],sent:[],listeners:new Set(),end:null,manifest:{motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true,chassisPulseCurrent:true}};
  const dialog=()=>({dataset:{},innerHTML:'',open:false,setAttribute(){},remove(){},querySelector:()=>null,
    showModal(){this.open=true;state.asked=this.innerHTML;this.returnValue='run';queueMicrotask(()=>{this.open=false;this.onclose();});},close(v){this.open=false;this.returnValue=v;this.onclose?.();}});
  let click=null;
  const box={innerHTML:'',querySelector:()=>null,addEventListener:(type,fn)=>{if(type==='click')click=state.click=fn;},ownerDocument:{createElement:dialog,body:{append(){}},addEventListener(){}}};
  state.press=name=>click({target:{closest:s=>s==='[data-fca]'?{dataset:{fca:name}}:null}});
  state.debug={running:()=>state.connected,latest:()=>({manifest:state.manifest}),values:()=>({}),listen:fn=>{state.listeners.add(fn);return ()=>state.listeners.delete(fn);},
    send:line=>{state.sent.push(line);return true;},onEnd:fn=>{state.end=fn;return ()=>{state.end=null;};}};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({imu:'imu',names:NAMES,guess:GUESS,reversed:{},hardware:'hw'}),
    project:()=>({tuningId:'t1'}),hardware:()=>'hw',debug:state.debug,reusableChecks:()=>state.records,reusableCheckTarget:()=>state.target,
    saveReusableCheck:(id,r)=>{if(r)state.records[id]=structuredClone(r);else delete state.records[id];},clearReusableCheck:id=>{delete state.records[id];},
    records:{snapshot:()=>({}),write:r=>state.writes.push(r),restore(){}},
    loadProgress:()=>state.rows&&require('../ui/calibration-history.js').sanitizeProgress({'control-hub':structuredClone(state.rows)})?.['control-hub'],
    saveProgress:async record=>{state.rows=structuredClone(record);return true;},...more});
  return {state,box};
}
const done=async pane=>{for(let i=0;i<2000&&pane.state().running;i++)await new Promise(r=>setTimeout(r,10));assert.equal(pane.state().running,false);};

// The real General chassis tuning, run on the simulated robot's own clock and link behind the pane's real-robot path.
function onSimRobot(state,made,at,more=()=>({})){
  const real=require('../ui/imu-drive-cal.js'),CT=require('../ui/chassis-tune.js');
  return {...real,createRun:o=>{made.push(o);
    const robot=A.createSimRobot({start:{x:500,y:500,heading:90},wheels:A.wheelsOf(),truth:A.simTruth(GUESS,{},{}),imu:{sign:1,reads:.97,drift:.2,noise:.05},size:1000,half:1,friction:{}});
    let t=0;const clock={now:()=>t,wait:async ms=>{const end=t+ms/1000;while(t<end-1e-9){const dt=Math.min(.01,end-t);robot.step(dt);t+=dt;}}};
    const watch=CT.axisWatch('imu');
    return real.createRun({...o,sim:true,boundedPulse:false,tuneTurn:null,acceleration:null,listen:null,beforeObservation:null,clock,
      link:{send:l=>state.connected&&robot.send(l),running:()=>state.connected,values:()=>robot.values()},watch:(v,s)=>watch.feed(v,s),axisSums:watch.sums,
      inPerTick:.0237,phase:id=>{o.phase(id);at?.(id);},...more(o)});}};
}

test('Run All cut in Drive encoder speed: the notice comes first, Continue Run All makes only what is left, and the settings are applied once',async()=>{
  const imu=globalThis.DeckImuDriveCal,made=[],{state,box}=droppingHost();let cut=true;
  globalThis.DeckImuDriveCal=onSimRobot(state,made,id=>{if(id==='xy'&&cut){cut=false;state.connected=false;state.end({ended:'lost'});}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);const first=await pane.start({all:true,checks:['imu-still','motor-encoder','wheel-map','directions','sample-moves','turn','encoder-speed']});
    assert.equal(first.ok,false,first.text);assert.equal(state.writes.length,0);
    assert.equal(state.rows.rows.xy.dropped,'all');
    for(const id of ['checks','wheels','corners','hub','moves']){assert.equal(state.rows.rows[id].state,'done',id+' '+state.rows.rows[id].issue);assert.equal('dropped' in state.rows.rows[id],false);}
    state.connected=true;pane.refresh();
    const notice=box.innerHTML.indexOf('data-fca-dropped');
    assert.ok(notice>=0&&notice<box.innerHTML.indexOf('data-fca-phases'),'first under the title');
    assert.match(box.innerHTML,/<div class="notice warn" role="alert" data-fca-said data-fca-dropped><p>Run All stopped at Drive encoder speed and balance because the connection to the robot dropped\. Press Continue Run All to carry on from there\. The robot will move again, starting with a motor check\.<\/p>/);
    assert.match(box.innerHTML,/data-fca="carry">Continue Run All</);assert.match(box.innerHTML,/data-fca="start">Start Run All over</);
    assert.equal(box.innerHTML.match(/data-fca="start"/g).length,1,'no second Run All button');
    const was=structuredClone(state.rows.rows);
    state.press('carry');
    // The dialog first, then the run.
    for(let i=0;i<500&&made.length<2;i++)await new Promise(r=>setTimeout(r,10));
    await done(pane);
    const out=pane.state().result;
    assert.ok(out.ok,out.text);assert.deepEqual(made[1].checks,['motor-encoder','encoder-speed','turn']);
    assert.deepEqual(made[1].carry.results,{'imu-still':'completed','wheel-map':'completed',directions:'completed','sample-moves':'completed'});
    assert.ok(made[1].carry.still&&made[1].carry.straight&&made[1].carry.wheelMap);
    assert.equal(out.partial,false);assert.equal(state.writes.length,1,'the settings are written once');
    assert.match(state.asked,/1\.5 ft/);assert.match(state.asked,/turn tuning’s progress/,'turn tuning is still to come');
    assert.equal(state.rows.rows.results.state,'done',state.rows.rows.results.issue);
    for(const id of ['checks','corners','hub','moves'])assert.deepEqual(state.rows.rows[id],was[id],id+' keeps what it saved');
    assert.equal(Object.values(state.rows.rows).some(r=>r.dropped),false);assert.equal(box.innerHTML.includes('data-fca-dropped'),false);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

test('a person’s Stop leaves no Continue Run All and clears the robot’s file; a saved turn result clears it too',async()=>{
  let pane=null;const imu=globalThis.DeckImuDriveCal,made=[],{state,box}=droppingHost({checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['imu-still']}),
    runHardwareTest:async()=>{pane.stop();return {outcome:'aborted',lines:['Stopped.']};}});
  globalThis.DeckImuDriveCal=onSimRobot(state,made);
  pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);const r=await pane.start({all:true,checks:['imu-still','motor-encoder','directions','sample-moves','turn','encoder-speed'],tests:['imu-still']});
    assert.equal(r.stopped,true,r.text);assert.match(state.asked,/turn tuning’s progress in a file on the robot and removes it once the result is saved/);
    assert.equal(state.sent.filter(l=>l==='N\t').length,2,'once the turn row was saved, and at the Stop');
    assert.equal(box.innerHTML.includes('data-fca-dropped'),false);assert.equal(Object.values(state.rows.rows).some(x=>x.dropped),false);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

test('a Setup change after Turn tuning finished never passes its result off as made with the new setup',async()=>{
  let setup='hw';
  const imu=globalThis.DeckImuDriveCal,{state,box}=droppingHost({hardware:()=>setup}),turn={best:{power:.9}};
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('turn');
    await o.onCheckComplete('turn',{status:'completed',turn});setup='edited';
    return {ok:true,general:true,partial:true,checks:o.checks,checkResults:{turn:'completed'},text:'',turn};}})};
  const pane=A.create({box,mode:'imu'});
  try{pane.shown(true);await pane.start({all:true,checks:['imu-still','motor-encoder','directions','turn']});
    assert.equal(state.rows.rows.turn.run.turn.hardware,'hw');
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

test('a turn result that could not be saved keeps the robot’s file',async()=>{
  const imu=globalThis.DeckImuDriveCal,{state,box}=droppingHost({saveProgress:async record=>!record.rows.turn?.run?.turn});
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('turn');
    const saved=await o.onCheckComplete('turn',{status:'completed',turn:{best:{power:.9}}});
    return {ok:false,general:true,partial:true,checks:o.checks,checkResults:{},text:String(saved)};}})};
  const pane=A.create({box,mode:'imu'});
  try{pane.shown(true);const r=await pane.start({all:true,checks:['imu-still','motor-encoder','directions','turn']});
    assert.equal(r.text,'false');assert.equal(state.sent.includes('N\t'),false);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

// A turn tuning run by itself, with directions reused (so the run checks it is still on the same robot), cut mid-turn.
async function cutTurn(back,{refusals=[],held=[],more={},cut={ended:'lost'},onCut}={}){
  const previous={links:globalThis.DeckLinks},imu=globalThis.DeckImuDriveCal,real=require('../ui/imu-drive-cal.js');globalThis.DeckLinks=require('../ui/sim-links.js');
  let refusal=null;const {state,box}=droppingHost({debugRefusal:()=>refusal,debugHold:t=>held.push(t),...more});let job=null,n=0;
  state.records={directions:{axis:'Z',headingSign:1,imuFlipped:false,names:NAMES,signs:[1,-1,1,-1]}};
  globalThis.DeckImuDriveCal={...real,validReusableCheck:id=>id==='directions',createRun:o=>({stop(){},go:async()=>{o.phase('turn');
    const r=await o.tuneTurn({names:NAMES,powers:[-1,1,-1,1],axis:'Z',sign:1}).done;
    if(!r.interrupted)await o.onCheckComplete('turn',{status:'completed',turn:r});
    return {ok:!r.interrupted,general:true,partial:true,checks:o.checks,checkResults:{turn:r.interrupted?'stopped':'completed'},text:r.problem,turn:r};}})};
  const send=state.debug.send;
  state.debug.send=line=>{send(line);if(/^U\ttune-auto\t/.test(line))job={id:+line.split('\t')[2],n:++n,ticks:0};return true;};
  const hub=setInterval(()=>{
    if(!job||!state.connected)return;job.ticks++;
    if(job.n===1&&job.ticks===3){state.connected=false;state.target=null;state.end(cut);onCut?.();
      setTimeout(()=>{const key=state.sent.find(l=>l.startsWith('N\t')).split('\t')[1];
        state.manifest={...state.manifest,saved:hubFile(key,{id:job.id,at:.9,kept:.85})};state.connected=true;state.target=back;},400+400*refusals.length);
      // What each start of Torque Debug ran into while the robot was away: a new object each time, as the page's host gives it.
      refusals.forEach((text,i)=>setTimeout(()=>{refusal={text};state.end?.({error:text});},200+300*i));return;}
    const fin=job.n===2&&job.ticks>3,tt={id:job.id,state:fin?'done':'80%: round 1',at:.8,kept:.75,...(fin?{fin:1,result:landedAt(.9)}:{})};
    for(const f of state.listeners)f({tt},{});
  },40);
  const pane=A.create({box,mode:'imu'});
  try{pane.shown(true);
    const running=pane.start({checks:['turn'],reused:{directions:true},withMissing:true,single:true});
    if(back!=='robot'&&!refusals.length)setTimeout(()=>pane.stop(),1500);
    return {r:await running,state};
  }finally{clearInterval(hub);pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;globalThis.DeckLinks=previous.links;}
}
test('turn tuning with saved directions rides out a drop while the robot’s target is unknown, and starts from the hub’s file',async()=>{
  const {r,state}=await cutTurn('robot');
  assert.ok(r.ok,r.text);assert.deepEqual(tunings(state.sent),['tune-auto 0.5','tune-auto 0.85']);
  assert.equal(state.rows.rows.turn.state,'done');assert.equal('turnProgress' in state.rows.rows.turn.run,false,'a finished tuning has nothing to carry on');
  assert.equal(state.rows.rows.turn.run.turn.hardware,'hw','the row says which setup it was made with');
  assert.equal(state.sent.includes('N\t'),true);assert.equal('dropped' in state.rows.rows.turn,false);
});
test('a request that failed over Wi-Fi is a drop like any other, so turn tuning carries on by itself',async()=>{
  for(const error of ['Failed to fetch','The Wi-Fi link to the robot at 192.168.43.1 closed. Check that this computer is still on the robot’s Wi-Fi, then try again.']){
    const {r,state}=await cutTurn('robot',{cut:{error}});
    assert.ok(r.ok,r.text);assert.deepEqual(tunings(state.sent),['tune-auto 0.5','tune-auto 0.85']);}
});
test('turn tuning carries on when Torque Debug restarted on the robot, whose clock then starts at 0 again; a check before it stops',async()=>{
  // The real run hears the hub's frames all along, with their time t. at: the row the restart comes in.
  const restarted=async at=>{
    const links=globalThis.DeckLinks,imu=globalThis.DeckImuDriveCal,{state,box}=droppingHost();globalThis.DeckLinks=require('../ui/sim-links.js');
    let job=null,n=0,t=60000;const send=state.debug.send,hear=f=>{for(const fn of [...state.listeners])fn(f,{});};
    state.debug.send=line=>{send(line);if(/^U\ttune-auto\t/.test(line))job={id:+line.split('\t')[2],n:++n,ticks:0};return true;};
    // With the page's own readings and turn tuning.
    globalThis.DeckImuDriveCal=onSimRobot(state,[],id=>{if(id===at&&at!=='turn'){hear({t});t=0;hear({t});}},o=>({listen:o.listen,tuneTurn:o.tuneTurn}));
    const hub=setInterval(()=>{if(!state.connected)return;t+=40;const f={t};
      if(job){job.ticks++;
        if(job.n===1&&job.ticks===3){state.connected=false;state.end({ended:'lost'});setTimeout(()=>{state.manifest={...state.manifest};t=0;state.connected=true;},400);return;}
        const fin=job.n===2&&job.ticks>3;f.tt={id:job.id,state:fin?'done':'80%: round 1',at:.8,kept:.75,...(fin?{fin:1,result:landedAt(.9)}:{})};}
      hear(f);},40);
    const pane=A.create({box,mode:'imu'});
    try{pane.shown(true);return {r:await pane.start({all:true,checks:['imu-still','motor-encoder','wheel-map','directions','sample-moves','turn']}),state};
    }finally{clearInterval(hub);pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;globalThis.DeckLinks=links;}};
  const {r,state}=await restarted('turn');
  assert.ok(r.ok,r.text);assert.equal(tunings(state.sent).length,2,'sent again once the robot is back');assert.equal(state.rows.rows.turn.state,'done');
  const early=await restarted('moves');
  assert.equal(early.r.ok,false);assert.match(early.r.text,/Torque Debug restarted on the robot\. Run the check again\./);assert.deepEqual(tunings(early.state.sent),[]);
});
test('a robot that comes back as another target is not turned again',async()=>{
  const {r,state}=await cutTurn('another');
  assert.equal(r.ok,false);assert.deepEqual(tunings(state.sent),['tune-auto 0.5']);
});
// ---- the close round
const OP_REFUSED='Torque Debug did not start: “Red Auto” is running on the robot. Stop it first. Press Try again once that is sorted.';
const DS_REFUSED='Another Driver Station is connected to this robot. Disconnect it, then try again.';
test('an op mode or another Driver Station found while turn tuning waits for the robot ends the run for good',async()=>{
  for(const [refusals,words] of [[[OP_REFUSED],'Someone started an op mode on the robot while Torque was waiting for it, so the run stopped. Press Run again when the robot is free.'],
      [[DS_REFUSED,DS_REFUSED],'Another Driver Station connected to the robot while Torque was waiting for it, so the run stopped. Disconnect it, then press Run again.']]){
    const held=[],{r,state}=await cutTurn('robot',{refusals,held});
    assert.equal(r.ok,false);assert.equal(r.text,words);assert.deepEqual(held,[words],'Torque Debug does not start by itself again');
    assert.deepEqual(tunings(state.sent),['tune-auto 0.5']);assert.ok(state.rows.rows.turn.run.turnProgress,'the progress stays saved');
    assert.equal(Object.values(state.rows.rows).some(x=>x.dropped),false);
  }
});
test('a computer that slept while the robot was away does not start it turning again when it wakes: someone presses Continue',async t=>{
  // The page's clock (performance.now) stands still in a sleep on a Mac, so only the date shows it. The robot is back at once.
  const now=Date.now;t.after(()=>{Date.now=now;});
  const {r,state}=await cutTurn('robot',{onCut:()=>{Date.now=()=>now()+3600e3;}});Date.now=now;
  assert.equal(r.ok,false);assert.match(r.text,/^The computer went to sleep or Torque was paused, so Torque stopped the run\./);
  assert.deepEqual(tunings(state.sent),['tune-auto 0.5'],'no turn after the sleep');
  assert.ok(state.rows.rows.turn.run.turnProgress,'the progress stays for Continue');assert.ok(state.rows.rows.turn.dropped);
  // A page held up for a few seconds (a busy computer) is ridden out like any drop.
  const held=await cutTurn('robot',{onCut:()=>{Date.now=()=>now()+8e3;}});Date.now=now;
  assert.equal(tunings(held.state.sent).length,2,'carried on by itself');assert.doesNotMatch(held.r.text||'',/went to sleep/);
});
test('a build running on the robot is no one else’s op mode: the tuning waits and carries on',async()=>{
  const held=[],{r,state}=await cutTurn('robot',{refusals:['A build is running on the robot.'],held});
  assert.ok(r.ok,r.text);assert.deepEqual(held,[]);assert.deepEqual(tunings(state.sent),['tune-auto 0.5','tune-auto 0.85']);
});
test('one other-station answer just after a drop can be Torque’s own dead link, so the tuning carries on',async()=>{
  const held=[],{r,state}=await cutTurn('robot',{refusals:[DS_REFUSED],held});
  assert.ok(r.ok,r.text);assert.deepEqual(held,[]);assert.deepEqual(tunings(state.sent),['tune-auto 0.5','tune-auto 0.85']);
});

test('a keep-auto cut and carried on is keep-auto at the same power, never the climb',async t=>{
  // 100% drops twice, so 95% alone is checked; that is cut and the robot does not come back. Before its first frame, too.
  for(const frames of [true,false]){
    let n=0;const relink=fakeRelink([true,true,'gone']);
    const h=hubTuning(t,(job,s)=>{if(job.n<4&&s>=5&&n<job.n)n=job.n;return job.n<3?{state:'100%',at:1,kept:.95}:frames?{state:'95%',at:.95,kept:null}:null;},{relink,up:()=>n<=relink.waits,progress:{}});
    await h.run.done;const row=h.kept.at(-1);
    const sanitized=require('../ui/calibration-history.js').readings('turn',{turnProgress:row}).turnProgress;
    const again=hubTuning(t,(job,s,done)=>job.keep?{fin:1,result:landedAt(.95)}:{fin:1,result:done},{progress:{resume:sanitized,file:k=>hubFile(k,{id:row.tt.id,at:.95,kept:null})}});
    const result=await again.run.done;
    assert.deepEqual(tunings(again.commands),['keep-auto 0.95'],'frames '+frames);assert.match(result.issue,/dropped twice at 100%, so Torque checked 95% again and kept it/);
  }
});
test('a tuning carried on and cut before its first try still starts from the power that had landed',async t=>{
  const first=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{progress:{}});await first.run.done;
  const resume={v:1,key:first.keyOf(),from:.85,tt:{id:3,at:1,kept:.95}};
  let down=false;const relink=fakeRelink([true]);
  const h=hubTuning(t,(job,s,done)=>{if(job.n===1){if(s>=5)down=true;return {state:'Checking turn direction at 30%',at:null,kept:null};}return {fin:1,result:done};},{relink,up:()=>!down||relink.waits>0,progress:{resume}});
  await h.run.done;assert.deepEqual(tunings(h.commands),['tune-auto 0.95','tune-auto 0.95']);
  assert.ok(h.env.said.includes('Turn tuning. The connection to the robot paused, so Torque is starting again from 95%, the last power that landed.'),h.env.said.join('\n'));
});

const CK=['imu-still','motor-encoder','wheel-map','directions','sample-moves','turn','encoder-speed'];
// A Run All on the simulated robot, cut at the named row. body gets the pane, and a way to press Continue and wait it out.
async function cutAll(at,body,{end={ended:'lost'},down=true,start={all:true,checks:CK},more={},made:host}={}){
  const imu=globalThis.DeckImuDriveCal,made=[],{state,box}=droppingHost({robotConnected:()=>state?.connected!==false,...more});let cut=at;host?.(state);
  globalThis.DeckImuDriveCal=onSimRobot(state,made,id=>{if(id===cut){cut=null;if(down===true)state.connected=false;state.end(end);
    // The link is heard to be gone a moment after Torque Debug is heard to end.
    if(down==='after')setTimeout(()=>{state.connected=false;},300);}});
  let pane=A.create({box,mode:'imu'});
  const h={state,box,made,pane:()=>pane,reload(){pane.shown(false);state.connected=true;pane=A.create({box,mode:'imu'});pane.shown(true);},
    async carry(){state.connected=true;pane.refresh();const n=made.length;state.press('carry');for(let i=0;i<500&&made.length===n;i++)await new Promise(r=>setTimeout(r,10));await done(pane);}};
  try{pane.shown(true);await pane.start(start);await body(h);}finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
}
const single=check=>({checks:[check],reused:{'motor-encoder':true,directions:true},withMissing:true,focus:check,single:true});
const marks=state=>Object.entries(state.rows.rows).filter(([,r])=>r.dropped).map(([k,r])=>k+':'+r.dropped);

test('a single run never touches a Run All’s mark: Continue stays, Results is not done, and what was run alone is measured again',async()=>{
  await cutAll('xy',async h=>{
    for(const check of ['imu-still','encoder-speed']){
      h.state.connected=true;h.pane().refresh();await h.pane().start(single(check));await done(h.pane());
      assert.ok(h.box.innerHTML.includes('data-fca-dropped'),check);assert.equal(h.state.rows.rows.xy.dropped,'all');
      assert.notEqual(h.state.rows.rows.results.state,'done');assert.doesNotMatch(h.box.innerHTML,/<li data-phase="results" data-state="done"/);
    }
    assert.equal(h.state.writes.length,0);
    h.reload();assert.ok(h.box.innerHTML.includes('data-fca-dropped'),'after a reload too');
    await h.carry();const last=h.made.at(-1);
    assert.ok(last.checks.includes('imu-still')&&last.checks.includes('encoder-speed'),String(last.checks));
    assert.equal('imu-still' in last.carry.results,false,'what was run alone is not carried');
    assert.equal(h.state.writes.length,1);assert.deepEqual(marks(h.state),[]);
  });
});
test('the row a Run All was cut at says to press Continue Run All',async()=>{
  await cutAll('xy',async h=>{h.state.connected=true;h.pane().refresh();
    assert.match(h.box.innerHTML,/<li data-phase="xy" data-state="failed" title="[^"]*Press Continue Run All\."/);
    assert.match(h.box.innerHTML,/The robot will move again, starting with a motor check\./);
  });
});
test('a drop that arrives as Torque Debug ended, with the link gone too, keeps Continue Run All, in either order',async()=>{
  for(const down of [true,'after'])await cutAll('xy',async h=>{
    assert.equal(h.state.rows.rows.xy.dropped,'all',String(down));h.pane().refresh();assert.ok(h.box.innerHTML.includes('data-fca-dropped'));
    assert.match(h.box.innerHTML,/Connect the robot again, then press Continue Run All\./);
  },{end:{ended:'ended'},down});
  await cutAll('xy',async h=>{assert.deepEqual(marks(h.state),[],'an op mode ended on a connected robot is no drop');},{end:{ended:'ended'},down:false});
  // Over Wi-Fi a robot that has gone is first heard as a failed request, while Setup still counts it as connected.
  await cutAll('xy',async h=>{assert.equal(h.state.rows.rows.xy.dropped,'all');assert.match(h.pane().state().result.text,/^The connection to the robot dropped\./);},{end:{error:'Failed to fetch'},down:false});
});
test('a check that gives up when the readings stop, before the link is heard to be gone, is a drop; with readings still coming it fails at once',async()=>{
  const imu=globalThis.DeckImuDriveCal;
  try{for(const [name,dropped] of [['lost',true],['silent',true],['back',false],['sending',false],['stop',false]]){
    const {state,box}=droppingHost({robotConnected:()=>state?.connected!==false}),send=()=>{for(const fn of [...state.listeners])fn({});};let feed=0,ended=0,sent=0;
    globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('wheels');send();feed=setInterval(send,20);await new Promise(r=>setTimeout(r,60));
      if(name!=='sending'){clearInterval(feed);await new Promise(r=>setTimeout(r,400));}
      ended=Date.now();setTimeout(()=>{sent=state.sent.length;},50);
      if(name==='lost')setTimeout(()=>{state.connected=false;},300);if(name==='back')setTimeout(send,300);if(name==='stop')setTimeout(()=>pane.stop(),300);if(name==='silent')setTimeout(()=>pane.shown(false),100);
      return {ok:false,general:true,partial:true,checks:o.checks,checkResults:{'motor-encoder':'failed'},text:'Stopped: front_left.'};}})};
    const pane=A.create({box,mode:'imu'});
    try{pane.shown(true);await pane.start({all:true,checks:CK});const took=Date.now()-ended;clearInterval(feed);
      assert.deepEqual(marks(state),dropped?['wheels:all']:[],name);assert.equal(state.rows.rows.wheels.state,'failed',name);
      // silent: another page is opened meanwhile, which changes nothing.
      await new Promise(r=>setTimeout(r,10));pane.shown(true);pane.refresh();assert.equal(box.innerHTML.includes('data-fca-dropped'),dropped,name);
      assert.ok(name==='sending'?took<250:took<(name==='silent'?2300:1000),`${name} took ${took} ms`);
      if(name!=='sending'&&name!=='stop')assert.equal(state.sent.length,sent,name+': nothing is sent while it waits');
    }finally{clearInterval(feed);pane.shown(false);A.host(null);}
  }}finally{globalThis.DeckImuDriveCal=imu;}
});
test('after a reload a single check that dropped still says so',async()=>{
  await cutAll('hub',async h=>{h.reload();
    assert.match(h.box.innerHTML,/<p class="notice warn" role="alert" data-fca-said>Drive directions and IMU orientation stopped because the connection to the robot dropped\. Press Run again beside it to run it again\.<\/p>/);
  },{start:single('directions')});
});
test('a saved pulse with late telemetry names the missing readings when resumed',async()=>{
  await cutAll('xy',async h=>{
    h.state.rows.rows.xy.issue='Test pulse 5 of 6. Stopped: live readings from Torque Debug stopped.';
    h.reload();
    assert.match(h.box.innerHTML,/Run All stopped at Drive encoder speed and balance because live readings from Torque Debug did not arrive in time/);
  });
});
test('a page closed in the middle of a check says it was interrupted',async()=>{
  await cutAll('xy',async h=>{
    const row=h.state.rows.rows.xy;row.issue='This check was interrupted before Torque saved a result. Reconnect and run it again.';h.reload();
    assert.match(h.box.innerHTML,/Run All stopped at Drive encoder speed and balance because it was interrupted\./);
  });
});

test('a check run alone that fails while a Run All waits says its own words, at the top and at its row',async()=>{
  await cutAll('xy',async h=>{h.state.connected=true;h.pane().refresh();
    globalThis.DeckImuDriveCal={...globalThis.DeckImuDriveCal,createRun:o=>({stop(){},go:async()=>{o.phase('xy');return {ok:false,general:true,partial:true,checks:o.checks,checkResults:{'encoder-speed':'failed'},text:'A wheel did not turn.'};}})};
    await h.pane().start(single('encoder-speed'));await done(h.pane());
    assert.match(h.box.innerHTML,/<p class="notice bad" role="alert" data-fca-said>A wheel did not turn\.<\/p>/);
    assert.match(h.box.innerHTML,/<li data-phase="xy" data-state="failed" title="A wheel did not turn\. Press Continue Run All\."/);
  });
});
test('a single check whose page was closed says it was interrupted',async()=>{
  await cutAll('hub',async h=>{h.state.rows.rows.hub.issue='This check was interrupted before Torque saved a result. Reconnect and run it again.';h.reload();
    assert.match(h.box.innerHTML,/stopped because it was interrupted\. Press Run again beside it/);
  },{start:single('directions')});
});
test('a turn tuning that kept no power leaves nothing to carry on: the next press starts at the lowest power',async()=>{
  const previous=globalThis.DeckLinks,imu=globalThis.DeckImuDriveCal;globalThis.DeckLinks=require('../ui/sim-links.js');
  const {state,box}=droppingHost();state.records={directions:{axis:'Z',headingSign:1,imuFlipped:false,names:NAMES,signs:[1,-1,1,-1]}};
  state.rows={at:new Date().toISOString(),options:{},rows:{turn:{state:'failed',run:{turnProgress:{v:1,key:'old-1',from:.95,tt:{id:1,at:.95,kept:null}}}}}};
  const send=state.debug.send;let job=null;state.debug.send=line=>{send(line);if(/^U\ttune-auto\t/.test(line))job=+line.split('\t')[2];return true;};
  const none=JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:null,issue:'none',rounds:[{power:.75,ok:false,worst:9,over:9,seconds:1,rate:1,coast:1,slowFrom:80,brake:.001}]});
  const hub=setInterval(()=>{if(job!==null)for(const f of state.listeners)f({tt:{id:job,fin:1,result:none}},{});},20);
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),validReusableCheck:id=>id==='directions',createRun:o=>({stop(){},go:async()=>{o.phase('turn');
    const r=await o.tuneTurn({names:NAMES,powers:[-1,1,-1,1],axis:'Z',sign:1}).done;await o.onCheckComplete('turn',{status:'incomplete',turn:r});
    return {ok:true,general:true,partial:true,checks:o.checks,checkResults:{turn:'incomplete'},turn:r};}})};
  const pane=A.create({box,mode:'imu'});
  try{pane.shown(true);await pane.start(single('turn'));await done(pane);
    assert.equal('turnProgress' in state.rows.rows.turn.run,false,JSON.stringify(state.rows.rows.turn));
    state.sent.length=0;job=null;await pane.start(single('turn'));await done(pane);
    assert.equal(tunings(state.sent)[0],'tune-auto 0.5');
  }finally{clearInterval(hub);pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;globalThis.DeckLinks=previous;}
});
test('after a check run alone, a Run All cut in the floor checks still continues without writing the settings again',async()=>{
  const imu=globalThis.DeckImuDriveCal,made=[];let drop=true,state;
  const h=droppingHost({robotConnected:()=>state?.connected!==false,checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['imu-still','power']}),
    runHardwareTest:async id=>{if(id==='power'&&drop){drop=false;state.connected=false;state.end({ended:'lost'});return {outcome:'aborted',lines:['Lost.']};}return {outcome:'completed',lines:['ok']};}});state=h.state;
  state.records={directions:{axis:'Z',headingSign:1,imuFlipped:false,names:NAMES,signs:[1,-1,1,-1]}};
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),validReusableCheck:id=>id==='directions',createRun:o=>{made.push(o);return {stop(){},go:async()=>{const res={};
    for(const c of o.checks){res[c]='completed';await o.onCheckComplete(c,{status:'completed'});}
    return {ok:true,general:true,partial:true,checks:o.checks,checkResults:res};}};}};
  const pane=A.create({box:h.box,mode:'imu'});
  try{pane.shown(true);await pane.start({all:true,checks:CK,tests:['imu-still','power']});
    state.connected=true;pane.refresh();await pane.start(single('encoder-speed'));await done(pane);
    const n=made.length;state.press('carry');for(let i=0;i<500&&made.length===n;i++)await new Promise(r=>setTimeout(r,10));await done(pane);
    const last=made.at(-1);assert.equal('carry' in last,false);assert.ok(!last.checks.includes('directions')&&last.checks.includes('motor-encoder'),String(last.checks));assert.ok(last.checks.includes('encoder-speed')&&!last.checks.includes('turn')&&!last.checks.includes('wheel-map'),String(last.checks));
    assert.equal(state.writes.length,0);assert.deepEqual(marks(state),[]);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

// Run All with the floor tests, its chassis checks a stub that reports what is given.
async function heldAfterContinue({turn,miss,cutAt}){
  const imu=globalThis.DeckImuDriveCal,made=[],calls=[];let drop=true,state;
  const h=droppingHost({robotConnected:()=>state?.connected!==false,checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['imu-still','power','turn-response']}),
    runHardwareTest:async id=>{calls.push(id);if(id===cutAt&&drop){drop=false;state.connected=false;state.end({ended:'lost'});return {outcome:'aborted',lines:['Lost.']};}
      return id===miss?{outcome:'missed',problem:'A motor did not answer.',lines:['x'],blocksDrive:true}:{outcome:'completed',lines:['ok']};}});state=h.state;
  state.records={directions:{axis:'Z',headingSign:1,imuFlipped:false,names:NAMES,signs:[1,-1,1,-1]}};
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),validReusableCheck:id=>id==='directions',createRun:o=>{made.push(o);return {stop(){},go:async()=>{const res={};
    for(const c of o.checks){o.phase({'imu-still':'checks','motor-encoder':'wheels','wheel-map':'corners',directions:'hub','sample-moves':'moves',turn:'turn','encoder-speed':'xy'}[c]);res[c]=c==='turn'&&turn?'incomplete':'completed';await o.onCheckComplete(c,{status:res[c],...(c==='turn'&&turn?{turn}:{})});}
    if(!o.checks.includes('turn'))res.turn=o.carry?.results?.turn||'skipped';
    return {ok:true,general:true,partial:true,checks:o.checks,checkResults:res,...(o.checks.includes('turn')&&turn?{turn}:{})};}};}};
  const pane=A.create({box:h.box,mode:'imu'});
  try{pane.shown(true);await pane.start({all:true,checks:CK,tests:['imu-still','power','turn-response']});
    calls.length=0;state.connected=true;pane.refresh();const n=made.length;state.press('carry');for(let i=0;i<500&&made.length===n;i++)await new Promise(r=>setTimeout(r,10));await done(pane);
    return {calls,rows:state.rows.rows};
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
}
test('Continue Run All holds the moving tests the cut run held',async()=>{
  const unsettled={best:{power:.9,slowFrom:35,brake:.004},relative:{turns:[{settled:false},{settled:false}]}};
  const turn=await heldAfterContinue({turn:unsettled,cutAt:'imu-still'});
  assert.deepEqual(turn.calls,['imu-still']);assert.equal(turn.rows['test:power'].state,'blocked');
  const miss=await heldAfterContinue({miss:'power',cutAt:'turn-response'});
  assert.deepEqual(miss.calls,[],String(miss.calls));assert.equal(miss.rows['test:turn-response'].state,'blocked');
});
test('a blocked Run All cannot overwrite earlier checkpoints or start a partial run',async()=>{
  const h=droppingHost({checkReadiness:()=>({motion:'Set up four live mecanum drive motors in Setup → Configure.',hub:''})});
  const pane=A.create({box:h.box,mode:'imu'});
  try{
    pane.shown(true);
    const before=structuredClone(h.state.rows);
    const result=await pane.start({all:true,checks:['imu-still']});
    assert.equal(result.ok,false);assert.match(result.text,/four live mecanum/);
    assert.deepEqual(h.state.rows,before);
  }finally{pane.shown(false);A.host(null);}
});

// Previously saved partial runs can still be read.
const heldAll={all:true,held:true,checks:['imu-still']};
const settled=()=>{const s={kept:null,at:{setup:1}};s.more={savedChassis:()=>s.kept,records:{snapshot:()=>structuredClone(s.at),write:()=>{s.kept={byGeneral:{source:'control-hub'}};},restore:()=>{s.kept=null;s.restored=true;}}};return s;};
const rowStates=h=>Object.fromEntries(Object.entries(h.state.rows.rows).map(([id,r])=>[id,r.state]));
test('Run All while moving is held keeps every earlier result, and never passes Results by itself',async()=>{
  const s=settled();
  await cutAll('never',async h=>{
    const was=rowStates(h);assert.equal(was.results,'done',h.state.rows.rows.results.issue);assert.equal(was.turn,'done');
    await h.pane().start(heldAll);assert.deepEqual(rowStates(h),was);
    assert.match(h.box.innerHTML,/<li data-phase="turn" data-state="done"/);h.reload();assert.match(h.box.innerHTML,/<li data-phase="results" data-state="done"/);
  },{more:s.more});
  await cutAll('never',async h=>{
    assert.deepEqual(rowStates(h),{checks:'done',results:'todo'},'a robot never tuned');
    h.reload();assert.match(h.box.innerHTML,/<li data-phase="results" data-state="todo"/);assert.doesNotMatch(h.box.innerHTML,/interrupted/);
  },{start:heldAll,more:settled().more});
});
test('checks run one at a time leave Results not done until the settings are saved, and nothing says interrupted after a reload',async()=>{
  await cutAll('never',async h=>{
    assert.equal(h.state.rows.rows.results.state,'todo');h.reload();assert.doesNotMatch(h.box.innerHTML,/interrupted/);
    for(const c of CK.slice(1)){await h.pane().start(single(c));await done(h.pane());}
    const said=/<li data-phase="results" data-state="todo"[^>]*>.*?<small>The checks passed, but the settings are not saved yet\. Press Run All to save them\.<\/small>/;
    assert.match(h.box.innerHTML,said);h.reload();assert.match(h.box.innerHTML,said);
  },{start:single('imu-still'),more:settled().more});
  await cutAll('never',async h=>{await h.pane().start(single('encoder-speed'));await done(h.pane());assert.equal(h.state.rows.rows.results.state,'done','one check again after a whole Run All');},{more:settled().more});
});
test('Results passes only on the last whole tuning’s settings, not on those of an earlier one',async()=>{
  const s=settled(),old={byGeneral:{source:'control-hub',at:'old'}};s.kept=old;
  const state=h=>h.state.rows.rows.results.state,run=async(h,check)=>{await h.pane().start(single(check));await done(h.pane());};
  // Cut by a person's Stop in turn tuning, then the rest one at a time.
  let host;const imu=globalThis.DeckImuDriveCal,{state:st,box}=droppingHost(s.more);let cut=true;
  globalThis.DeckImuDriveCal=onSimRobot(st,[],id=>{if(id==='turn'&&cut){cut=false;st.press('stop');}});
  let pane=A.create({box,mode:'imu'});host={state:st,pane:()=>pane};
  const unsaved=/<li data-phase="results" data-state="todo"[^>]*>.*?<small>The checks passed, but the settings are not saved yet\./;
  try{
    pane.shown(true);await pane.start({all:true,checks:CK});await done(pane);
    pane.shown(false);pane=A.create({box,mode:'imu'});pane.shown(true);
    for(const c of ['turn','encoder-speed'])await run(host,c);
    assert.equal(s.kept,old);assert.match(box.innerHTML,unsaved);
    pane.shown(false);pane=A.create({box,mode:'imu'});pane.shown(true);assert.match(box.innerHTML,unsaved,'after a reload too');
    await pane.start({all:true,checks:CK});await done(pane);assert.equal(state(host),'done');
    await run(host,'imu-still');assert.equal(state(host),'done','one check again after its settings were saved');
    // Undo puts the earlier tuning's settings back.
    await pane.start({all:true,checks:CK});await done(pane);s.more.records.restore=()=>{s.kept=old;};st.press('undo');assert.equal(s.kept,old);
    await run(host,'imu-still');assert.match(box.innerHTML,unsaved);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});
test('a held Run All whose own check fails takes Results back, and a pass brings it back',async()=>{
  await cutAll('never',async h=>{
    const real=globalThis.DeckImuDriveCal,results=()=>h.state.rows.rows.results.state;
    for(const again of [heldAll,single('imu-still')]){
      globalThis.DeckImuDriveCal={...real,createRun:o=>({stop(){},go:async()=>{o.phase('checks');await o.onCheckComplete('imu-still',{status:'failed',text:'The IMU drifts.'});
        return {ok:false,general:true,partial:true,checks:o.checks,checkResults:{'imu-still':'failed'},text:'The IMU drifts.'};}})};
      await h.pane().start(heldAll);await done(h.pane());assert.equal(h.state.rows.rows.checks.state,'failed');assert.equal(results(),'incomplete');
      for(const reload of [false,true]){if(reload)h.reload();assert.match(h.box.innerHTML,/<li data-phase="results" data-state="incomplete" title="Review IMU at rest\."/);}
      globalThis.DeckImuDriveCal=real;await h.pane().start(again);await done(h.pane());assert.equal(results(),'done');
    }
  },{more:settled().more});
});
test('Undo still works after The front is the other end, and still refuses over a Setup edit',async()=>{
  for(const edit of [false,true]){const s=settled(),write=s.more.records.write;s.more.records.write=()=>{write();s.at.turned=(s.at.turned||0)+1;};
    await cutAll('never',async h=>{if(edit)s.at.setup=2;h.state.press('wheel-other-end');assert.equal(s.at.turned,2,'saved over the first');
      h.state.press('undo');assert.equal(s.restored,edit?undefined:true);},{more:s.more});}
});
test('The front is the other end turns the saved checks round too, so a reload and the report show the new front',async()=>{
  const facing={hubLogo:'up',hubUsb:'forward'},project={tuningId:'t1',robot:facing},CT=require('../ui/chassis-tune.js');
  const more={project:()=>project,wheelPlan:m=>({rows:m.wheels.map(w=>({key:w.key,name:w.name})),renames:{}}),
    // As the real write does: Setup's hub facing becomes the result's.
    records:{snapshot:()=>({}),write:r=>{if(r.otherEnd!==undefined&&r.hub?.facing)project.robot={...r.hub.facing};},restore(){}}};
  await cutAll('never',async h=>{
    const run=id=>h.state.rows.rows[id].run,look=()=>structuredClone(Object.fromEntries(['wheels','corners','hub','moves','xy','results','turn'].map(id=>[id,run(id)])));
    const was=look(),labels=r=>r.moves.straight.map(s=>s.label),stamp=h.state.rows.rows.moves.updatedAt;assert.ok(labels(was).length>=2);
    await new Promise(r=>setTimeout(r,5));h.state.press('wheel-other-end');const now=look();
    assert.deepEqual(now.hub.roles,CT.otherEnd({...was.hub,names:was.corners.names}).roles);assert.notDeepEqual(now.hub.roles,was.hub.roles);assert.deepEqual([now.wheels.roles,now.corners.roles],[now.hub.roles,now.hub.roles]);
    assert.deepEqual(labels(now),CT.otherEnd({...was.hub,names:was.corners.names,straight:was.moves.straight}).straight.map(s=>s.label));assert.notDeepEqual(labels(now),labels(was));
    assert.deepEqual(now.corners.appliedWheelPlan.rows.map(r=>r.name),now.corners.wheelMap.wheels.map(w=>w.name));assert.equal(now.corners.wheelMap.wheels.find(w=>w.key==='frontLeft').name,now.hub.roles.frontLeft);
    assert.equal(now.hub.summary.wheels.find(w=>w.key==='frontLeft').name,now.hub.roles.frontLeft);
    if(now.hub.hub?.facing)assert.deepEqual(now.hub.hub.facing,{hubLogo:'up',hubUsb:'backward'});
    assert.deepEqual(now.turn,was.turn,'a turn is the same turn');assert.ok(h.state.rows.rows.moves.updatedAt>stamp,'newer than the copy on the hub');
    h.state.press('wheel-other-end');const back=look();delete back.corners.wheelMap.otherEnd;for(const id of ['wheels','corners','moves','xy','results'])assert.deepEqual(back[id],was[id],id);assert.deepEqual(back.hub.roles,was.hub.roles);assert.deepEqual(back.hub.signs,was.hub.signs);
  },{more});
});
test('Undo takes Results back, and is refused once Setup changed after the tuning',async()=>{
  const s=settled();
  await cutAll('never',async h=>{h.state.press('undo');assert.equal(s.restored,true);
    assert.equal(h.state.rows.rows.results.state,'todo');assert.equal(h.state.rows.rows.turn.state,'done');
    assert.match(h.box.innerHTML,/The changes were undone\./);assert.match(h.box.innerHTML,/<small>The tuning was undone, so its settings are not saved\. Press Run All to save them\.<\/small>/);
  },{more:s.more});
  // Cut in the floor checks, after the settings were written: Continue Run All would never write them again.
  const f=settled();let h=null;
  await cutAll('never',async x=>{h=x;h.state.connected=true;h.pane().refresh();
    assert.equal(h.state.writes.length,0);assert.ok(f.kept);assert.ok(h.box.innerHTML.includes('data-fca-dropped'));
    h.state.press('undo');
    for(const again of [false,true]){if(again)h.reload();assert.equal(h.box.innerHTML.includes('data-fca-dropped'),false);
      assert.match(h.box.innerHTML,/<li data-phase="results" data-state="todo"[^>]*>.*?<small>The tuning was undone/);}
  },{start:{all:true,checks:CK,tests:['power']},more:{...f.more,checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['power']}),
    runHardwareTest:async()=>{f.cut();return {outcome:'aborted',lines:['Lost.']};}},made:s=>{f.cut=()=>{s.connected=false;s.end({ended:'lost'});};}});
  const e=settled();
  await cutAll('never',async h=>{e.at.setup=2;h.state.press('undo');assert.equal(e.restored,undefined);assert.equal(h.state.rows.rows.results.state,'done');
    assert.match(h.box.innerHTML,/Setup or calibration changed after this tuning, so Torque cannot undo it without losing those changes\./);assert.doesNotMatch(h.box.innerHTML,/data-fca="undo"/);
  },{more:e.more});
});
test('a tab that cannot save says Torque’s own reason: before the run when it knows, else at the check',async()=>{
  const why='Another Torque tab changed the robots saved in this browser. Reload this tab to see them.';let n=0,freed=0;const synced=[];
  await cutAll('never',async h=>{assert.equal(h.pane().state().result,null,'no run');assert.deepEqual(h.state.sent,[]);assert.equal(freed,1);assert.ok(h.box.innerHTML.includes(why));
    assert.deepEqual(synced,[],'the copy on the hub keeps its rows');},
    {more:{startUse:()=>()=>{freed++;},saveProgress:async(_record,_target,ids=[])=>{synced.push(...ids);return false;},saveProblem:()=>why}});
  await cutAll('never',async h=>{const text=h.pane().state().result.text;assert.ok(text.includes(why),text);assert.doesNotMatch(text,/disk space/);},
    {more:{saveProgress:async()=>false,saveProblem:()=>n++?why:''}});
});

const kinds=commands=>commands.map(x=>x.split('\t').slice(0,2).join(' '));

test('hub turn tuning keeps going past three minutes while it reports progress, and through a 1 s Wi-Fi gap',async t=>{
  // A robot that lands every power from 75 % to 100 %: 6 powers, 12 turns each, a new state every 10 s, done at 250 s.
  const h=hubTuning(t,(job,s,done)=>s>=250?{fin:1,result:done}:s>=100&&s<101?null:{state:`round ${Math.floor(s/10)}`});
  const result=await h.run.done;
  assert.equal(result.interrupted,undefined,JSON.stringify(result));assert.ok(result.best);
  assert.deepEqual(kinds(h.commands),['U tune-auto','X','U angles-auto','X']);assert.ok(h.time()>250);
});

test('hub turn tuning stuck on one step for 45 s ends as too long, long before the 10 minutes',async t=>{
  const h=hubTuning(t,(job,s)=>({state:s<20?`round ${Math.floor(s/10)}`:'round 2'}));
  const result=await h.run.done;
  assert.equal(result.problem,'Stopped: turn tuning took too long.');assert.ok(h.time()>60&&h.time()<70,String(h.time()));
});

// The page's relink (field-camera-auto start): wait() -> true when Torque Debug is back on the same robot, 'gone' after 2½ minutes, false with no drop.
function fakeRelink(answers){const r={arms:[],waits:0,arm(on){r.arms.push(on);},async wait(){return answers[r.waits++]??false;}};return r;}

test('losing the session during 45° verification retains the finished tune only on the same Hub, without repeating motion',async t=>{
  for(const back of [true,false,'gone','stop']){
    const relink=fakeRelink([back]);let down=false;
    const h=hubTuning(t,(job,s,done)=>({fin:1,result:done}),{relink,
      up:()=>!down||back===true&&relink.waits>0,
      check:()=>{down=true;if(back==='stop')h.run.stop();return [];}});
    const r=await h.run.done;
    assert.deepEqual(relink.arms,[true,false]);
    assert.equal(relink.waits,back==='stop'?0:1);
    assert.equal(kinds(h.commands).filter(x=>x==='U angles-auto').length,1);
    assert.equal(kinds(h.commands).filter(x=>x==='U tune-auto').length,1);
    if(back===true){
      assert.equal(r.best.power,.75);assert.ok(r.verifyLost&&r.linkPaused&&r.headingLost);
      assert.match(r.issue,/45° check stopped.*kept 75%/);
      assert.equal(r.relative,undefined);
    }else assert.ok(r.interrupted);
  }
});

test('hub turn tuning picks Torque Debug up again after two drops in a row, then finishes',async t=>{
  // Each of the first two jobs loses its session 5 s in; the page brings a new one up on the same robot each time.
  let down=0;const relink=fakeRelink([true,true]);
  const h=hubTuning(t,(job,s,done)=>job.n<=2?(s>=5&&down<job.n&&(down=job.n),{state:'round 1'}):s>=3?{fin:1,result:done}:{state:'round 1'},
    {relink,up:()=>down<=relink.waits});
  const result=await h.run.done;
  assert.ok(result.best,JSON.stringify(result));assert.equal(relink.waits,2);
  assert.equal(kinds(h.commands).filter(k=>k==='U tune-auto').length,3);
});

test('hub turn tuning picks Torque Debug up again once after the connection drops, then finishes',async t=>{
  // The session ends at 5 s into the first job (the link stops running); the page brings a new one up on the same robot.
  let downAt=null;const relink=fakeRelink([true]);
  const h=hubTuning(t,(job,s,done)=>job.n===1?(s>=5&&downAt===null&&(downAt=job.from+s),{state:'round 1'}):s>=3?{fin:1,result:done}:{state:'round 1'},
    {relink,up:tick=>downAt===null||relink.waits>0});
  const result=await h.run.done;
  assert.ok(result.best,JSON.stringify(result));assert.equal(relink.waits,1);assert.deepEqual(relink.arms,[true,false]);
  assert.deepEqual(kinds(h.commands),['U tune-auto','X','U tune-auto','X','U angles-auto','X']);assert.equal(h.ids[1],h.ids[0]+2);
});

test('a connection that drops at 100 % counts as a miss there: tuning starts again from 95 %, and a second drop at 100 % keeps 95 %, says so, and moves on',async t=>{
  // Every climb lands 75 % to 95 % and loses the hub at 100 % (it lets go, as when the page goes quiet); checking 95 % alone lands.
  const at95=JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:.95,issue:'',rounds:[{power:.95,rate:300,coast:20,slowFrom:80,brake:.0015,worst:1,over:1,seconds:1,ok:true}]});
  const h=hubTuning(t,(job,s)=>job.keep?(s>=2?{fin:1,result:at95}:{state:'95%: round 1 of 3',at:.95,kept:null}):
    s<5?{state:'95%: round 1 of 3',at:.95,kept:.9}:s<6?{state:'100%: round 1 of 3',at:1,kept:.95}:{fin:1,state:'ended',at:1,kept:.95});
  const result=await h.run.done;
  assert.equal(result.interrupted,undefined,JSON.stringify(result));assert.equal(result.best?.power,.95,'95 % is kept');
  assert.match(result.issue,/^The connection to the robot dropped twice at 100%, so Torque checked 95% again and kept it\.$/);
  const u=h.commands.filter(c=>c.startsWith('U\t')&&!/angles-auto/.test(c)).map(c=>{const f=c.split('\t');return `${f[1]} ${f.length%2?f.at(-1):'1'}`;});
  assert.deepEqual(u,['tune-auto 0.75','tune-auto 0.95','keep-auto 0.95'],'from the start, then from 95 % (twice at 100 %), then 95 % alone');
  assert.ok(h.env.said.some(x=>/paused at 100%, so Torque is starting again from 95%, the last power that landed/.test(x)));
});

test('hub turn tuning whose connection drops and does not come back stops with Setup → Connect, and tunes no more',async t=>{
  let downAt=null;
  const h=hubTuning(t,(job,s)=>(s>=5&&downAt===null&&(downAt=s),{state:'Power 100 %, round 2'}),{relink:fakeRelink(['gone']),up:()=>downAt===null});
  const result=await h.run.done;
  assert.equal(result.interrupted,true);assert.match(result.problem,/^The connection to the robot dropped during turn tuning \(Power 100 %, round 2\) and did not come back within two and a half minutes\. Check that Setup → Connect shows the robot connected/);
  assert.deepEqual(kinds(h.commands),['U tune-auto','X']);
});

test('an explicit Hub stop never retries a turn, even with a lower power on record',async t=>{
  const h=hubTuning(t,()=>({fin:1,state:'stopped',at:.85,kept:.8}));
  const result=await h.run.done;
  assert.equal(result.interrupted,true);
  assert.match(result.problem,/the Hub stopped the turn/);
  assert.deepEqual(kinds(h.commands),['U tune-auto','X']);
});

test('hub turn tuning stopped by a person is not tuned again, whatever the link does',async t=>{
  const relink=fakeRelink([true]);let h=null;
  h=hubTuning(t,(job,s)=>{if(s>=5)h.run.stop();return {state:'round 1'};},{relink});
  const result=await h.run.done;
  assert.equal(result.problem,'Stopped: the turn was cancelled or the connection changed.');assert.ok(h.time()<6,String(h.time()));assert.equal(relink.waits,0);assert.equal(kinds(h.commands).filter(k=>k==='U tune-auto').length,1);
});

test('hub turn tuning the hub let go of by itself (a Wi-Fi stall) runs once more under a new id, and no more',async t=>{
  const h=hubTuning(t,(job,s,done)=>s<5?{state:'round 1'}:job.n===1?{fin:1,state:'ended'}:{fin:1,result:done});
  const result=await h.run.done;
  assert.ok(result.best,JSON.stringify(result));assert.deepEqual(kinds(h.commands),['U tune-auto','X','U tune-auto','X','U angles-auto','X']);
  assert.equal(h.ids[1],h.ids[0]+2);assert.ok(h.env.said.some(s=>/connection to the robot paused, so Torque is tuning again/.test(s)));
  // A hub that lets go every time is tuned again 3 times, then the run stops.
  const again=hubTuning(t,(job,s)=>s<5?{state:'round 1'}:{fin:1,state:'ended'});
  const lost=await again.run.done;
  assert.equal(lost.headingLost,true);assert.equal(lost.linkPaused,true);assert.equal(lost.best,null);
  assert.match(lost.issue,/Control messages paused.*default/);
  assert.doesNotMatch(lost.issue,/IMU/);
  assert.deepEqual(kinds(again.commands),Array(4).fill(['U tune-auto','X']).flat());
  assert.deepEqual(again.ids.map(x=>x-again.ids[0]),[0,2,4,6],'a new id each time');
});

test('odometry-only uses one held lease, can be stopped at a prompt, and never writes a baseline',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  let lease=false,commit=0,baseWrites=0,waitForAnswer=false;
  const adapter={running:()=>true,latest:()=>({manifest:{}}),values:()=>({}),listen:()=>()=>{},send(){assert.fail('a manual odometry check must not command the motors');}};
  const manifest={};adapter.latest=()=>({manifest});
  A.host({robotConnected:()=>true,simulationSelected:()=>false,chassis:()=>({names:[],guess:{}}),debug:adapter,
    startUse:()=>{assert.equal(lease,false);lease=true;return ()=>{lease=false;};},
    records:{snapshot:()=>({existing:true}),write:()=>{baseWrites++;}},
    runOdometry:async ({ids,base,current,ask,pulse})=>{
      assert.equal(lease,true);assert.equal(base,null);assert.equal(current(),true);assert.equal(pulse,undefined);
      assert.deepEqual(ids,['odo-heading']);
      if(waitForAnswer){const answer=await ask({phase:'start',text:'Place against a mark.'});assert.equal(answer,null);return {ok:false,text:'Cancelled.'};}
      return {ok:true,text:'Odometry checked.',checks:[{axis:'heading',observed:90,reference:90,unit:'degrees',agrees:true}]};
    },
    commitOdometry:(result,apply)=>{assert.equal(lease,true);assert.equal(apply,false);assert.equal(result.checks[0].observed,90);commit++;return true;}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    const okay=await pane.start({checks:[],odometry:['odo-heading']});
    assert.equal(okay.ok,true);assert.equal(okay.partial,true);assert.match(box.innerHTML,/90 degrees from the marks/);
    assert.equal(commit,1);assert.equal(baseWrites,0);assert.equal(lease,false);
    waitForAnswer=true;
    const running=pane.start({checks:[],odometry:['odo-heading']});
    await Promise.resolve();assert.equal(pane.state().paused,true);pane.stop();
    const stopped=await running;
    assert.equal(stopped.ok,false);assert.equal(stopped.stopped,true);assert.equal(commit,1);assert.equal(baseWrites,0);assert.equal(lease,false);
  }finally{pane.shown(false);A.host(null);}
});

test('passive device readings precede floor marks and are committed together',async()=>{
  const old=globalThis.DeckChassisOdometry,device='device-imu:control',calls=[],manifest={};
  globalThis.DeckChassisOdometry=require('../ui/chassis-odometry.js');
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  A.host({robotConnected:()=>true,chassis:()=>({names:[],guess:{}}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{}},
    runOdometry:async({ids})=>{calls.push(ids);return {ok:true,checks:ids.map(id=>({id,kind:id===device?'imu':undefined}))};},
    commitOdometry:r=>{assert.deepEqual(r.checks.map(c=>c.id),[device,'odo-heading']);return true;}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);const r=await pane.start({checks:[],odometry:['odo-heading',device]});
    assert.ok(r.ok,r.text);assert.deepEqual(calls,[[device],['odo-heading']]);
  }finally{pane.shown(false);A.host(null);globalThis.DeckChassisOdometry=old;}
});

test('a warning drawn as a run ends goes once the readings are fresh again, though nothing else changed since before the run',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}},wait=ms=>new Promise(r=>setTimeout(r,ms)),imu=globalThis.DeckImuDriveCal;
  let stale='';
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({go:async()=>{await wait(700);stale='The IMU is not giving fresh readings.';return {ok:true,general:true,partial:true,checks:o.checks,checkResults:{}};},stop(){}})};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({imu:'imu',names:NAMES,guess:GUESS}),checkReadiness:()=>({hub:stale,motion:stale}),
    debug:{running:()=>true,latest:()=>({manifest:{motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true}}),values:()=>({}),listen:()=>()=>{},send(){}},startUse:()=>()=>{},records:{snapshot:()=>({}),write(){}}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);await wait(600);assert.doesNotMatch(box.innerHTML,/not giving fresh/);
    await pane.start({checks:['imu-still']});assert.match(box.innerHTML,/not giving fresh/);
    stale='';await wait(600);assert.doesNotMatch(box.innerHTML,/not giving fresh/);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});
test('the individual hardware tests run after the run’s checks, in order, under its lease; each one’s ending marks its own row',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  let lease=false;const calls=[],outcomes={power:'completed','relative-turn':'missed','odometry-line':'skipped'};
  const imu=globalThis.DeckImuDriveCal;
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>{
    assert.deepEqual(o.checks,['motor-encoder'],'powered tests recheck the motors on this run');
    return {go:async()=>({ok:true,general:true,partial:true,checks:o.checks,checkResults:{'motor-encoder':'completed'}}),stop(){}};
  }};
  const manifest={motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true,chassisPulseCurrent:true},adapter={running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send(line){assert.equal(line,'X');}};
  const host={robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({imu:'imu',names:NAMES,guess:GUESS}),debug:adapter,
    startUse:()=>{assert.equal(lease,false);lease=true;return ()=>{lease=false;};},records:{snapshot:()=>({}),write:()=>assert.fail('tests alone change no settings')},
    runHardwareTest:async(id,o)=>{assert.equal(lease,true);assert.equal(o.stopped(),false);calls.push(id);
      return outcomes[id]==='skipped'?{outcome:'skipped',problem:'No localizer.',lines:['No localizer.']}:{outcome:outcomes[id],lines:[`${id} reading.`]};}};
  A.host(host);const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    const r=await pane.start({checks:[],tests:['power','relative-turn','odometry-line']});
    // A missed result without blocksDrive is advice: the next check still runs. Only blocksDrive (a drive fault, a cut-short or unsettled move) holds them.
    assert.equal(r.ok,false);assert.deepEqual(calls,['power','relative-turn','odometry-line']);assert.equal(lease,false);
    assert.deepEqual(r.tests.map(t=>t.outcome),['completed','missed','skipped']);
    assert.match(r.text,/Relative turns/);
    const rows=[...box.innerHTML.matchAll(/data-phase="([^"]+)" data-state="([^"]+)"/g)].map(m=>[m[1],m[2]]);
    assert.deepEqual(rows.filter(([id])=>id.startsWith('test:')),[['test:power','done'],['test:relative-turn','incomplete'],['test:odometry-line','skipped']]);
    calls.length=0;
    A.host({...host,runHardwareTest:async id=>{calls.push(id);return {outcome:'completed',lines:['Checked.']};}});
    const ordered=await pane.start({checks:[],tests:['imu-orientation','relative-turn','power']});
    assert.deepEqual(ordered.tests.map(t=>t.id),['power','relative-turn']);
    assert.deepEqual(calls,['power','relative-turn']);
    // Stop during a test ends it and the rest are not run.
    calls.length=0;
    A.host({...host,runHardwareTest:async(id,o)=>{calls.push(id);pane.stop();assert.equal(o.stopped(),true);return {outcome:'aborted',lines:['Test stopped.']};}});
    const stopped=await pane.start({checks:[],tests:['power','turn-response']});
    assert.deepEqual(calls,['power']);assert.deepEqual(stopped.tests.map(t=>t.outcome),['aborted']);assert.equal(lease,false);
    const after=[...box.innerHTML.matchAll(/data-phase="(test:[^"]+)" data-state="([^"]+)"/g)].map(m=>[m[1],m[2]]);
    assert.equal(stopped.ok,false);assert.equal(stopped.stopped,true);
    assert.deepEqual(after,[['test:power','stopped'],['test:turn-response','todo']]);
    let robot='first';
    A.host({...host,targetKey:()=>robot,runHardwareTest:async()=>{
      robot='second';pane.refresh();return {outcome:'aborted',lines:['The first robot disconnected.']};
    }});
    const changed=await pane.start({checks:[],tests:['power']});
    assert.equal(changed.ok,false);assert.equal(changed.stopped,false,'a robot change is not a Stop');assert.equal(pane.state().result,null,'old readings never appear on a different robot');
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});

test('powered odometry is offered only for axes with comparable measured travel in both directions',()=>{
  const wheels=Object.fromEntries(A.SLOTS.map(({key},i)=>[key,{name:NAMES[i],driveSign:1}]));
  const mark=(axis,inches)=>({axis,inches,kind:'marks',pulse:{seconds:.5,power:.25}});
  const reference={source:'measured',trials:[mark('forward',10),mark('forward',-8),mark('strafe',15),mark('strafe',-4)]};
  assert.deepEqual(A.odometryPulsePlan(reference,wheels,wheels),{forward:{seconds:.5,power:.25}});
  assert.deepEqual(A.odometryPulsePlan({...reference,source:'simulation'},wheels,wheels),{});
  for(const changes of [{pulse:undefined},{kind:'field-camera'},{pulse:{seconds:.5,power:.5}}]){
    const trials=[{...reference.trials[0],...changes},...reference.trials.slice(1)];
    assert.deepEqual(A.odometryPulsePlan({...reference,trials},wheels,wheels),{});
  }
  const reversed={...wheels,frontLeft:{...wheels.frontLeft,driveSign:-1}};
  assert.deepEqual(A.odometryPulsePlan(reference,reversed,wheels),{});
});

test('a saved direction never bypasses the active robot’s identity or bounded pulse requirements',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  const directions={names:NAMES,signs:[1,1,1,1],axis:'Z',imuFlipped:false,headingSign:1,
    turns:{cw:[-8,-8],ccw:[8,8]},selection:{margin:3,pair:1}};
  const motor={axis:'Z',motors:Object.fromEntries(NAMES.map(n=>[n,{breakaway:.2,movedBy:'encoder'}])),
    encoders:Object.fromEntries(NAMES.map(n=>[n,{role:'drive',status:'observed',sign:1}]))};
  const records={'motor-encoder':motor,directions};
  let trusted={},manifest={motors:NAMES,i2c:[{n:'imu'}]};
  const options={checks:['turn'],reused:records};
  const debug={running:()=>true,latest:()=>({manifest}),send:()=>assert.fail('a refused check must not move the robot')};
  A.host({drivetrain:()=> 'mecanum',robotConnected:()=>true,simulationSelected:()=>false,
    chassis:()=>({names:NAMES,guess:GUESS,imu:'imu',imuKind:'hub'}),reusableChecks:()=>trusted,
    debug,startUse:()=>assert.fail('a refused check must not acquire the robot')});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    assert.match((await pane.start(options)).text,/required/i,'a previous robot’s selections do not authorize movement');
    trusted=records;
    assert.match((await pane.start(options)).text,/current Torque Debug/,'later checks still require hub-bounded motor pulses');
    manifest={chassisPulse:true,motors:NAMES.slice(0,3),i2c:[{n:'imu'}]};
    assert.match((await pane.start(options)).text,/motor and heading sensor names/);
  }finally{pane.shown(false);A.host(null);}
});

test('odometry on a different robot with the same setup keeps manual readings available',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}},manifest={chassisPulse:true,motors:NAMES,i2c:[{n:'imu'}]};
  const wheels=Object.fromEntries(A.SLOTS.map((s,i)=>[s.key,{name:NAMES[i],driveSign:1}]));
  const debug={running:()=>true,latest:()=>({manifest}),listen:()=>()=>{},values:()=>({}),
    send:()=>assert.fail('old wheel readings cannot authorize a pulse on the new robot')};
  let checked=false;
  A.host({robotConnected:()=>true,simulationSelected:()=>false,reusableChecks:()=>({}),hardware:()=> 'same-setup',
    chassis:()=>({names:NAMES,guess:GUESS,imu:'imu',imuKind:'hub',hardware:'same-setup'}),
    savedChassis:()=>({byGeneral:{source:'control-hub',hardware:'same-setup',evidence:{wheels}}}),
    debug,runOdometry:async ({pulse,poweredReference})=>{
      assert.equal(pulse,undefined);assert.deepEqual(poweredReference,{});checked=true;return {ok:true,checks:[]};
    },commitOdometry:()=>true});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);const result=await pane.start({checks:[],odometry:['odo-heading']});
    assert.ok(result.ok,result.text);assert.ok(checked);
  }finally{pane.shown(false);A.host(null);}
});

test('a drivetrain fault keeps its reason while independent checks run, and a telemetry stop ends the queue as a failure',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}};
  const real=globalThis.DeckImuDriveCal,imu=require('../ui/imu-drive-cal.js');
  const manifest={chassisPulse:true,motors:NAMES,i2c:[{n:'imu'}]},calls=[];
  const guess=Object.fromEntries(A.SLOTS.map((s,i)=>[s.key,NAMES[i]]));
  let hardStop=false;
  globalThis.DeckImuDriveCal={...imu,createRun(o){return {stop(){},async go(){
    o.phase('wheels');
    return {ok:false,stopped:hardStop,recoverable:!hardStop,text:hardStop?'Live readings stopped.':'Front left did not move at 100%.',
      checkResults:{'motor-encoder':hardStop?'stopped':'failed'}};
  }};}};
  A.host({robotConnected:()=>true,chassis:()=>({names:NAMES,guess,imu:'imu'}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{}},
    runOdometry:async({pulse})=>{assert.equal(pulse,undefined);calls.push('manual marks');return {ok:true,checks:[]};},
    commitOdometry:()=>assert.fail('an incomplete chassis run must not change calibration'),
    runHardwareTest:async id=>{calls.push(id);return {outcome:'completed',lines:['Heading measured.']};}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    const options={checks:['motor-encoder','directions'],odometry:['odo-heading'],tests:['imu-still','power']};
    const r=await pane.start(options);assert.equal(r.ok,false);assert.match(r.phaseIssues.wheels,/100%/);
    assert.deepEqual(calls,['imu-still']);assert.equal(r.tests.find(t=>t.id==='power').outcome,'blocked');
    assert.equal(r.phaseStates.wheels,'failed');assert.match(box.innerHTML,/blocked/);
    calls.length=0;hardStop=true;
    // Lost readings end the queue as a failure with its reason: only a person's Stop is canceled.
    const stopped=await pane.start(options);assert.equal(stopped.stopped,false);assert.match(stopped.text,/Live readings stopped/);assert.deepEqual(calls,[]);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=real;}
});

test('a device-specific failure allows remaining sensor readings, without hiding the failed device',async()=>{
  const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}},calls=[],manifest={};
  const old=globalThis.DeckChassisOdometry;
  globalThis.DeckChassisOdometry=require('../ui/chassis-odometry.js');
  A.host({robotConnected:()=>true,chassis:()=>({names:[],guess:{}}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{}},
    runOdometry:async({ids:[id]})=>{calls.push(id);return id==='device-webcam:front'?
      {ok:false,recoverable:true,text:'Front camera did not stream. Check its USB cable.'}:
      {ok:true,checks:[{id,kind:'imu',detail:'Heading measured.'}]};},
    commitOdometry:r=>{assert.deepEqual(r.checks.map(c=>c.id),['device-imu:backup']);return true;}});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    const r=await pane.start({checks:[],odometry:['device-webcam:front','device-imu:backup']});
    assert.deepEqual(calls,['device-webcam:front','device-imu:backup']);
    assert.equal(r.ok,false);assert.equal(r.phaseStates.devices,'failed');assert.match(r.phaseIssues.devices,/USB cable/);
  }finally{pane.shown(false);A.host(null);globalThis.DeckChassisOdometry=old;}
});

test('the pane is drawn again on its first tick after it shows, even when the readiness matches the last visit',()=>{
  let html='',draws=0,motion='Wait for live Torque Debug readings.',tick=null;
  const box={get innerHTML(){return html;},set innerHTML(v){html=v;draws++;},querySelector:()=>null,addEventListener(){}};
  const realSet=globalThis.setInterval;globalThis.setInterval=fn=>{tick=fn;return 0;};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,chassis:()=>({names:NAMES,guess:GUESS,imu:'imu'}),checkReadiness:()=>({motion})});
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);tick();motion='';tick();pane.shown(false);
    motion='Wait for live Torque Debug readings.';pane.shown(true);
    motion='';draws=0;tick();assert.ok(draws>0,'readings that came up before the first tick are drawn');
  }finally{pane.shown(false);A.host(null);globalThis.setInterval=realSet;}
});

// A pause the run waits at is counted and stopped, so a prompt that should not appear fails the test instead of hanging it.
function watchPauses(pane){const seen={count:0},id=setInterval(()=>{if(pane.state().paused){seen.count++;pane.stop();}},5);seen.end=()=>clearInterval(id);return seen;}
function floorHost(prompts,calls,overrides={}){
  const dialog=()=>({dataset:{},innerHTML:'',open:false,setAttribute(){},remove(){},
    showModal(){this.open=true;prompts.push(this.innerHTML);this.returnValue='run';queueMicrotask(()=>{this.open=false;this.onclose();});},
    close(v){this.open=false;this.returnValue=v;this.onclose?.();}});
  const box={innerHTML:'',querySelector:()=>null,addEventListener:(type,fn)=>{if(type==='click')box.click=fn;},ownerDocument:{createElement:dialog,body:{append(){}},addEventListener(){}}};
  const manifest={motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true,chassisPulseCurrent:true};
  A.host({robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({imu:'imu',names:NAMES,guess:GUESS}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:()=>true},
    diagnostics:()=>({blocked:{},min:12,max:48}),records:{snapshot:()=>({}),write(){}},
    runHardwareTest:async id=>{calls.push(id);return {outcome:'completed',lines:['Checked.']};},...overrides});
  return box;
}
for(const [name,options] of [['Run All',{all:true,checks:[],tests:['power','turn-response']}],
  ['a single test Run',{checks:['imu-still','motor-encoder','directions'],tests:['power'],single:true}]]){
  test(`${name} on a real robot asks about the floor once, before anything moves`,async()=>{
    const imu=globalThis.DeckImuDriveCal,prompts=[],calls=[];
    globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},
      go:async()=>({ok:true,general:true,partial:true,checks:o.checks,checkResults:Object.fromEntries(o.checks.map(c=>[c,'completed']))})})};
    const box=floorHost(prompts,calls),pane=A.create({box,mode:'imu'}),pauses=watchPauses(pane);
    try{
      pane.shown(true);const r=await pane.start(options);
      assert.equal(pauses.count,0,'no second floor prompt after the first');assert.equal(prompts.length,1);
      assert.match(prompts[0],/1.5 ft clear on every side/);assert.match(prompts[0],/stay beside Stop/);
      assert.deepEqual(calls,options.tests);assert.ok(!r.stopped,r.text);
    }finally{pauses.end();pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
  });
}

for(const agrees of [true,false]){
  test(`measured odometry settings are ${agrees?'applied when every check agrees':'kept when a check disagrees'}, without a question`,async()=>{
    const box={innerHTML:'',querySelector:()=>null,addEventListener:()=>{}},applied=[],manifest={};
    A.host({robotConnected:()=>true,simulationSelected:()=>false,chassis:()=>({names:[],guess:{}}),
      debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{}},records:{snapshot:()=>({}),write(){}},
      runOdometry:async()=>({ok:true,source:'control-hub',text:'Odometry checked.',candidate:{text:'Set the pod scale to 1.02.'},
        checks:[{id:'odo-heading',axis:'heading',observed:agrees?90:70,reference:90,unit:'degrees',agrees}]}),
      commitOdometry:(r,apply)=>{applied.push(apply);return true;}});
    const pane=A.create({box,mode:'imu'}),pauses=watchPauses(pane);
    try{
      pane.shown(true);const r=await pane.start({checks:[],odometry:['odo-heading']});
      assert.equal(pauses.count,0,'Torque does not ask whether to apply');assert.ok(r.ok,r.text);
      assert.deepEqual(applied,[agrees]);
      const line=r.summary.lines.find(l=>/odometry settings because/.test(l.text));
      assert.equal(line?.text,agrees?'Torque applied the measured odometry settings because every check agreed.':
        'Torque kept the current odometry settings because not every check agreed. The readings were saved.');
      assert.equal(line.changed,agrees);
    }finally{pauses.end();pane.shown(false);A.host(null);}
  });
}

// ---- the retry rule (DeckChassisTeleop.powerWalk) in the camera run, the 45° check and Run All
// Drops the power of burst n when lose(n) says so, for the lines that match: a burst ends with X.
function losing(match,lose){let on=false,n=0;const seen=()=>n;return {seen,drop:(l,run)=>{if(l==='X'){on=false;return false;}if(!l.startsWith('M\t')||!match(l,run))return false;if(!on){on=true;n++;}return lose(n);}};}
test('the camera run: a motor at 100 % that does not move is tried again, and once more when only that landed',async()=>{
  const last=NAMES.at(-1),top=(l,run)=>{const f=l.split('\t');return f[1]===last&&Number(f[2])===1&&!run.state().log.some(x=>x.step==='move'||x.step==='together');};
  for(const [lose,ok] of [[n=>n===1,true],[n=>n<=2,false]]){const x=losing(top,lose),said=[],b=bench({friction:{backRight:.89},drop:x.drop,say:t=>said.push(t)});await b.prime();
    const out=await b.run.go(),tries=b.run.state().log.filter(e=>e.step==='single'&&e.name===last&&e.power===1).length;
    assert.equal(tries,ok?3:2,out.text);if(ok)assert.equal(out.motors[last].breakaway,1);else{assert.equal(out.ok,false);assert.match(out.text,/even at 100 %/);}}
});
test('the camera run: a motor the hub cut as a burst ended ends the run, and that burst’s motion is no sample',async()=>{
  let cut=false;const b=bench({onSend:l=>{if(l==='X'&&b.sent.at(-2)?.startsWith('M\t'))cut=true;}}),values=b.robot.values;
  b.robot.values=()=>({...values(),...(cut?{[`m:${NAMES[0]}:cut`]:1}:{})});await b.prime();const out=await b.run.go();
  assert.equal(out.ok,false);assert.match(out.text,/the current limit cut power to/);assert.deepEqual(b.run.state().log.map(x=>x.step),['stop']);
});
test('the camera run: a cut heard in one frame after the burst’s X, which clears it on the hub, still ends the run',async()=>{
  const heard=new Set();let late=false;const b=bench({listen:fn=>{heard.add(fn);return ()=>heard.delete(fn);},onSend:l=>{if(l==='X'&&b.sent.at(-2)?.startsWith('M\t'))late=true;},
    onTick:()=>{if(late){late=false;for(const fn of heard)fn({},{[`m:${NAMES[0]}:cut`]:1});}}});await b.prime();const out=await b.run.go();
  assert.equal(out.ok,false);assert.match(out.text,/the current limit cut power to/);assert.deepEqual(b.run.state().log.map(x=>x.step),['stop']);assert.equal(heard.size,0,'it stops listening');
});
test('the camera run: an IMU turn that reads wrong is made again once, never a third time; one a stall ended is not driven again',async()=>{
  const turns=said=>said.filter(t=>/^Turning left to check the IMU/.test(t)).length,right=said=>said.some(t=>/^Turning right to check the IMU\.$/.test(t));
  for(const lose of [k=>k===1,()=>true]){const said=[],b=bench({say:t=>said.push(t)}),values=b.robot.values;
    // The IMU stands still while the robot turns: the camera sees the turn, the reading does not.
    b.robot.values=()=>{const v=values(),k=turns(said);return /^Turning left to check the IMU/.test(said.at(-1)||'')&&lose(k)?{...v,'i:imu:yaw':0}:v;};
    await b.prime();const out=await b.run.go();assert.equal(turns(said),2,said.join('\n'));assert.ok(right(said),'the other turn still runs');
    if(lose(2)===false)assert.ok(out.ok&&out.imu.ok,out.text);else{assert.ok(!out.imu?.ok);assert.match(out.imuProblem,/^The left turn that checks the IMU missed at \d+% twice\. /);}}
  const said=[],x=losing(()=>/^Turning left to check the IMU/.test(said.at(-1)||''),()=>true),b=bench({drop:x.drop,say:t=>said.push(t)});await b.prime();const out=await b.run.go();
  assert.equal(turns(said),1,said.join('\n'));assert.ok(right(said));assert.ok(!out.imu?.ok);
});
test('the camera run: moves that go wrong once are made again, twice end with the move and the power',async()=>{
  for(const bad of [1,9]){const said=[];let round=0,on=false;
    const b=bench({say:t=>said.push(t),drop:(l)=>{if(l==='X'){on=false;return false;}if(!l.startsWith('M\t'))return false;const go=/^Drive forward/.test(said.at(-1)||'');if(go&&!on){on=true;round++;}return go&&round<=bad;}});
    await b.prime();const out=await b.run.go();
    if(bad===1){assert.ok(out.ok,out.text+said.join('\n'));assert.ok(said.some(t=>/went the wrong way\. Making the moves again\./.test(t)),said.join('\n'));}
    else{assert.equal(out.ok,false);assert.match(out.text,/still went the wrong way at 25% after 2 tries/);}}
});
test('the 45° check that does not settle is run once more under a new id, and not a third time',async t=>{
  for(const settles of [2,9]){const ids=[],h=hubTuning(t,(job,s,done)=>s>=1?{fin:1,result:done}:{state:'round 1'},{check:id=>{ids.push(id);const ok=ids.length>=settles;return [45,-45].map(x=>({target:x,peak:x,final:ok?x:x/2,settled:ok,seconds:1}));}});
    const r=await h.run.done;assert.ok(r.best);assert.equal(ids.length,2);assert.equal(new Set([...h.ids,...ids]).size,3);assert.equal(r.relative.turns.every(x=>x.settled),settles===2);
    assert.equal(r.relative.problem,settles===2?undefined:'The 45° check of Turn tuning missed at 45% twice. The turns did not settle.');}
  // One turn only means the robot was not at rest: no second job turns it further.
  const ids=[],h=hubTuning(t,(job,s,done)=>s>=1?{fin:1,result:done}:{state:'round 1'},{check:id=>{ids.push(id);return [{target:45,peak:45,final:20,settled:false,seconds:1}];}});
  const r=await h.run.done;assert.equal(ids.length,1);assert.equal(r.relative.problem,'The 45° check of Turn tuning made one turn that did not come to rest, so Torque did not turn the robot back.');
});
async function runAll(result,look=[],overrides={}){const imu=globalThis.DeckImuDriveCal,prompts=[],calls=[],writes=[];
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('xy');return {general:true,partial:true,checks:o.checks,...result};}})};
  const box=floorHost(prompts,calls,overrides),pane=A.create({box,mode:'imu'}),pauses=watchPauses(pane);
  try{pane.shown(true);const r=await pane.start({all:true,checks:['imu-still','motor-encoder','directions','sample-moves','turn','encoder-speed'],tests:['imu-still','power']});const html=box.innerHTML;
    // What each row named in look shows once it is pressed.
    const detail=look.map(id=>{box.click({target:{closest:s=>s==='[data-fca-detail]'?{dataset:{fcaDetail:id}}:null}});return box.innerHTML;});return {r,calls,html,detail};}
  finally{pauses.end();pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}}
const passed={'imu-still':'completed','motor-encoder':'completed',directions:'completed','sample-moves':'completed',turn:'completed','encoder-speed':'completed'};
test('Run All keeps the sample moves’ reason at their own row, runs the tests that do not drive, and holds the floor tests',async()=>{
  const issue='Forward, reverse, and sideways motion missed at 25% twice.';
  const {r,calls}=await runAll({ok:false,recoverable:true,text:issue,checkIssues:{'sample-moves':issue},checkResults:{...passed,'sample-moves':'failed'}});
  assert.equal(r.ok,false);assert.equal(r.phaseIssues.moves,issue);assert.equal(r.phaseStates.moves,'failed');assert.equal(r.phaseIssues.xy,undefined);assert.equal(r.phaseIssues.turn,undefined);
  assert.deepEqual(calls,['imu-still']);assert.equal(r.tests.find(x=>x.id==='power').outcome,'blocked');
  assert.equal(r.phaseStates.hub,'incomplete','directions are not saved, so their row is not done');assert.match(r.phaseIssues.hub,/^Not saved, because the sample moves/);
  assert.equal(r.tests.find(x=>x.id==='power').problem,'The sample moves did not go the way they were told, so Torque does not drive this check. Fix those first, then run it again.');
});
test('a check that kept a lower power passed there and could be higher; the run’s notice names only the ones that kept nothing',async()=>{
  const turn='Turn tuning missed at 100% twice, so Torque kept 95%.',speed='Drive forward missed at 45% twice, so Torque kept 30%.',results={...passed,turn:'incomplete','encoder-speed':'incomplete'};
  const some=await runAll({ok:true,checkResults:passed,turn:{best:{power:.95,slowFrom:80,brake:.0015,worst:1,ok:true},issue:turn,relative:{turns:[{settled:true},{settled:true}]}},motion:{issue:speed,forward:[{power:.3}],strafe:[{power:.3}]}},['turn','xy']);
  assert.equal(some.r.ok,true,some.r.text);assert.deepEqual(some.r.calls??some.calls,['imu-still','power'],'and the run goes on');
  // Words under the rows: where it missed and what was kept, and Results never says failed.
  const word=(html,id)=>new RegExp(`data-phase="${id}".*?<small>([^<]*)</small>`).exec(html)?.[1];
  assert.equal(word(some.html,'turn'),'missed at 100%, kept 95%');assert.equal(word(some.html,'xy'),'missed at 45%, kept 30%');
  // A check's own notice says what happened once, and what to look at once, at the end.
  for(const [shown,text,next] of [[some.detail[0],turn,'100%'],[some.detail[1],speed,'45%']]){assert.match(shown,new RegExp(`data-fca-higher="[a-z]+"[^>]*>Try ${next}<`));
    const view=shown.slice(shown.indexOf('data-fca-detail-view'));assert.ok(view.includes(text),view);assert.equal(view.split(text.split('.')[0]).length-1,1,'said once: '+text);}
  const none=await runAll({ok:true,checkResults:results,turn:{best:null,issue:'Turn tuning missed at 50% twice, and no power was kept.'},motion:{issue:speed,forward:[],strafe:[]}});
  assert.equal(none.r.ok,false);assert.equal(word(none.html,'results'),'no rating yet, because a check stopped early');
  assert.equal(none.r.text,speed+' Turn tuning missed at 50% twice, and no power was kept.','a floor check held back did not stop short, so it is not listed');
  assert.equal(word(none.html,'turn'),'failed at 50%: the turns did not settle, kept nothing');
  assert.doesNotMatch(some.html+none.html,/<small>failed<\/small>/);
  const rated=await runAll({ok:true,partial:false,roles:GUESS,signs:{},log:[],slides:0,confidence:1,level:'high',reasons:[],problems:[],checkResults:results,health:{score:44,grade:'poor',reasons:['The back right wheel needs 40 % to start turning, 2.0 times what the others need. Something there rubs.']},turn:{best:null,issue:'Turn tuning missed at 50% twice, and no power was kept.'},motion:{issue:speed,forward:[],strafe:[]}});
  assert.equal(word(rated.html,'results'),'44 out of 100, poor. The back right wheel needs 40% to start turning, 2.0 times what the others need');
});
test('a confirmed speed loss marks only the balance row and Run All still finishes',async()=>{
  const issue='Back right (rb) fell behind at higher power. Torque limited all four wheels to 40%.';
  const motion={weak:{name:'rb',fraction:.4,limited:true},issue,forward:[],strafe:[]};
  const {r,calls,html}=await runAll({ok:true,checkResults:{...passed,'encoder-speed':'incomplete'},turn:{best:lostRound},motion});
  assert.equal(r.ok,true,r.text);assert.deepEqual(calls,['imu-still','power']);
  assert.match(html,/data-phase="xy" data-state="incomplete" data-turn-warning/);
  assert.match(html,/fell behind at higher power, readings kept/);
  assert.match(html,/data-phase="results" data-state="done"/);
  assert.equal((html.match(/data-turn-warning/g)||[]).length,1);
  assert.doesNotMatch(html,/data-fca-said|data-state="failed"|data-state="blocked"/);
});
test('a heading timeout marks just Turn tuning yellow, keeps Results and continues only with fresh readings',async()=>{
  for(const headingRecovered of [true,false]){
    const turn={...headingTimeout,headingRecovered,best:headingRecovered?lostRound:null};
    const {r,calls,html}=await runAll({ok:true,checkResults:{...passed,turn:'incomplete'},turn});
    assert.equal(r.ok,true,r.text);assert.deepEqual(calls,headingRecovered?['imu-still','power']:[]);
    assert.match(html,/data-phase="turn" data-state="incomplete" data-turn-warning/);
    assert.match(html,headingRecovered?/stopped at 85%, kept 80%/:/stopped at 85%, using default 50%/);
    assert.match(html,/data-phase="results" data-state="done"/);
    assert.doesNotMatch(html,/data-fca-said|data-state="failed"|data-state="blocked"/);
    if(!headingRecovered)assert.ok(r.tests.every(t=>t.outcome==='skipped'));
  }
});
test('Run All goes on to the floor tests after a turn tuning that stopped short but kept a power; one that kept none, or whose turns did not settle, holds them',async()=>{
  const best={power:.95,slowFrom:80,brake:.0015,worst:1,ok:true},go=turn=>runAll({ok:true,checkResults:{...passed,turn:'incomplete'},turn});
  const issue='Turn tuning missed at 100% twice, so Torque kept 95%.',settled={turns:[{settled:true},{settled:true}]};
  assert.deepEqual((await go({best,issue,relative:settled})).calls,['imu-still','power']);
  assert.deepEqual((await go({best,issue})).calls,['imu-still'],'no 45° readings, so nothing shows the turns settle');
  assert.deepEqual((await go({best:null,issue:'none'})).calls,['imu-still']);
  assert.deepEqual((await go({best,relative:{turns:[{settled:true},{settled:false}]}})).calls,['imu-still']);
});
// One power more than the one turn tuning kept.
const was75={best:{power:.75,slowFrom:70,brake:.002,worst:1.2,ok:true},least:.1,tolerance:2,repeats:3,rounds:[{power:.75,worst:1.2,ok:true}],issue:'Turn tuning missed at 80% twice, so Torque kept 75%.',relative:{turns:[{settled:true},{settled:true}]}};
test('trying one power more turns only at that power: it is kept when it lands, and nothing is lost when it misses, drops twice or its 45° turns do not settle',async t=>{
  const go=(script,o={})=>hubTuning(t,script,{...o,step:{power:.8,was:was75}});
  const up=go(landsFrom(1)),landed=await up.run.done;
  assert.deepEqual(tunings(up.commands),['keep-auto 0.8']);assert.equal(up.commands.some(c=>c.startsWith('N\t')),false,'it leaves the robot’s progress file alone');
  assert.equal(landed.best.power,.8);assert.equal(landed.issue,'');assert.deepEqual(landed.rounds.map(r=>r.power),[.75,.8]);assert.equal(landed.relative.turns.length,2);
  const miss=go(landsFrom(.75)),missed=await miss.run.done;
  assert.deepEqual(tunings(miss.commands),['keep-auto 0.8'],'no lower power is turned');assert.equal(miss.commands.some(c=>/angles-auto/.test(c)),false);
  assert.deepEqual(missed.best,was75.best);assert.equal(missed.issue,'Turn tuning missed at 80% twice, so Torque kept 75%.');assert.deepEqual(missed.rounds.map(r=>r.power),[.75,.8,.8]);assert.deepEqual(missed.relative,was75.relative);
  const drops=go(()=>({fin:1,state:'ended'})),dropped=await drops.run.done;
  assert.deepEqual(tunings(drops.commands),['keep-auto 0.8','keep-auto 0.8']);assert.deepEqual(dropped.best,was75.best);assert.equal(dropped.issue,'The connection to the robot dropped twice at 80%, so Torque kept 75%.');
  const loose=await go(landsFrom(1),{check:()=>[{target:45,peak:60,final:58,settled:false,seconds:1},{target:-45,peak:-60,final:-58,settled:false,seconds:1}]}).run.done;
  assert.deepEqual(loose.best,was75.best);assert.equal(loose.issue,'80% landed, but the 45° turns after it did not settle, so Torque kept 75%.');
  const wrong=await go(()=>({fin:1,result:JSON.stringify({mode:'standard',least:.1,tolerance:2,kept:null,problem:'A turn went the wrong way.',issue:'',rounds:[]})})).run.done;
  assert.deepEqual(wrong.best,was75.best);assert.equal(wrong.issue,'A turn went the wrong way, so Torque kept 75%.');
});
test('a higher turn power takes the place of the one Run All saved, for the same setup only',()=>{
  const make=()=>({calibration:{chassis:{turnTune:{standard:{top:.75,at:'a'},checked:true},byGeneral:{source:'control-hub',hardware:'hw',turnProfile:{top:.75,at:'a'}}}}});
  const turn={...was75,best:{...was75.best,power:.8}},p=make();
  assert.equal(A.keepTurn(p,turn,'hw'),true);assert.equal(p.calibration.chassis.turnTune.standard.top,.8);assert.equal(p.calibration.chassis.byGeneral.turnProfile.top,.8);assert.equal(p.calibration.chassis.turnTune.checked,undefined);
  const own=make();own.calibration.chassis.turnTune.standard={top:.6,at:'b'};assert.equal(A.keepTurn(own,turn,'hw'),true);assert.equal(own.calibration.chassis.turnTune.standard.top,.6,'one tuned another way stays');assert.equal(own.calibration.chassis.byGeneral.turnProfile.top,.8);
  // The code turns with what every wheel got on top, so that is saved with the turn; not with one tuned another way.
  const comp={kS:{rb:.07},balance:{rb:.9}},old={kS:{rb:.2},balance:{rb:1},at:'a',by:'General chassis tuning'};
  for(const mine of [true,false]){const q=make(),ch=q.calibration.chassis;ch.comp={...old};if(!mine)ch.turnTune.standard.at='b';A.keepTurn(q,{...turn,comp},'hw');
    assert.deepEqual(ch.comp,mine?{...old,...comp,at:ch.byGeneral.turnProfile.at}:old);}
  for(const change of [x=>{x.hardware='other';},x=>{x.source='simulation';},x=>{delete x.turnProfile;}]){const q=make();change(q.calibration.chassis.byGeneral);const before=structuredClone(q);assert.equal(A.keepTurn(q,turn,'hw'),false);assert.deepEqual(q,before);}
});
test('a higher try that gets no answer leaves Turn tuning passed as it was; one that lands is kept and saved',async()=>{
  const imu=globalThis.DeckImuDriveCal;
  try{for(const [name,turn,saves] of [['cut',null,0],['landed',{...was75,best:{...was75.best,power:.8},issue:''},1],['missed',was75,0]]){
    const saved=[],{state,box}=droppingHost({keepTurn:x=>saved.push(x)});
    const row={state:'done',updatedAt:'2026-12-22T00:00:00.000Z',run:{turn:{...was75,hardware:'hw'}}};state.rows={options:{},at:row.updatedAt,rows:{turn:row}};
    globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('turn');
      if(!turn)return {ok:false,text:'Stopped: the link dropped.',checks:o.checks};
      await o.onCheckComplete('turn',{status:'completed',turn});return {ok:true,general:true,partial:true,checks:o.checks,checkResults:{turn:'completed'},turn,lines:[]};}})};
    const pane=A.create({box,mode:'imu'});
    try{pane.shown(true);const r=await pane.start({checks:['turn'],reused:{'motor-encoder':true,directions:true},withMissing:true,focus:'turn',single:true,step:.8});await done(pane);
      assert.equal(saved.length,saves,name+' '+r.text);assert.equal(state.rows.rows.turn.state,'done',name);assert.equal(state.rows.rows.turn.run.turn.best.power,name==='landed'?.8:.75,name);
      assert.match(box.innerHTML,new RegExp(`data-phase="turn" data-state="done".*?<small>${name==='landed'?'passed at 80%, could be higher':'missed at 80%, kept 75%'}<`),name);
    }finally{pane.shown(false);A.host(null);}
  }}finally{globalThis.DeckImuDriveCal=imu;}
});
test('Drive power response that kept a lower power is passed there, does not end Run All as failed, and offers the next power',async()=>{
  const imu=globalThis.DeckImuDriveCal,prompts=[],calls=[],issue='Only part of the expected motion was confirmed. (at 40% power, measured twice)';
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>({ok:true,general:true,partial:true,checks:o.checks,checkResults:passed})})};
  const box=floorHost(prompts,calls);let more={outcome:'completed',problem:issue,lines:['20% forward.',issue],readings:{higher:{kept:.3,next:.4}}};
  const manifest={motors:NAMES,i2c:[{n:'imu',k:'imu'}],chassisPulse:true,chassisPulseCurrent:true};
  const h={robotConnected:()=>true,simulationSelected:()=>false,drivetrain:()=>'mecanum',chassis:()=>({imu:'imu',names:NAMES,guess:GUESS}),
    debug:{running:()=>true,latest:()=>({manifest}),values:()=>({}),listen:()=>()=>{},send:()=>true},
    diagnostics:()=>({blocked:{},min:12,max:48}),records:{snapshot:()=>({}),write(){}},runHardwareTest:async()=>more};
  A.host(h);const pane=A.create({box,mode:'imu'}),pauses=watchPauses(pane);
  try{pane.shown(true);
    const press=()=>{box.click({target:{closest:s=>s==='[data-fca-detail]'?{dataset:{fcaDetail:'test:power'}}:null}});return box.innerHTML;};
    const r=await pane.start({all:true,checks:['imu-still','motor-encoder','directions'],tests:['power']});assert.equal(r.ok,true,r.text);
    assert.match(box.innerHTML,/data-phase="test:power" data-state="done" data-turn-warning.*?<small>missed at 40%, kept 30%</);
    const view=press();assert.match(view,/data-fca-higher="test:power"[^>]*>Try 40%</);assert.equal(view.slice(view.indexOf('data-fca-detail-view')).split(issue).length-1,1,'said once');
    more={outcome:'missed',problem:issue,lines:[issue],readings:{}};
    const bad=await pane.start({all:true,checks:['imu-still','motor-encoder','directions'],tests:['power']});assert.equal(bad.ok,false,'nothing kept is still a miss');
    assert.match(box.innerHTML,/data-phase="test:power" data-state="incomplete"/);
  }finally{pauses.end();pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;}
});
test('Try 80% from its button to the robot: it asks for clear space, sends the hub that one power, and saves it only when it lands',async t=>{
  const was={imu:globalThis.DeckImuDriveCal,links:globalThis.DeckLinks,tests:globalThis.DeckRobotHardwareTests,document:globalThis.document};
  globalThis.DeckLinks=require('../ui/sim-links.js');globalThis.DeckRobotHardwareTests=require('../ui/robot-hardware-tests.js');
  t.after(()=>{globalThis.DeckImuDriveCal=was.imu;globalThis.DeckLinks=was.links;globalThis.DeckRobotHardwareTests=was.tests;if(was.document===undefined)delete globalThis.document;else globalThis.document=was.document;});
  const turns=JSON.stringify({tolerance:2,turns:[{target:45,peak:46,final:45,settled:true,seconds:1},{target:-45,peak:-46,final:-45,settled:true,seconds:1}]});
  for(const [name,answer] of [['lands',()=>landedAt(.8)],['misses',()=>missedAt(.8)],['cut',null]]){
    const saved=[],made=[],clicks=[],{state,box}=droppingHost({keepTurn:x=>saved.push(x)});box.contains=()=>false;
    globalThis.document={visibilityState:'visible',addEventListener:(type,fn)=>{if(type==='click')clicks.push(fn);},removeEventListener(){}};
    state.rows={options:{},at:'2026-12-22T00:00:00.000Z',rows:{turn:{state:'done',updatedAt:'2026-12-22T00:00:00.000Z',run:{turn:{...was75,hardware:'hw'}}}}};
    // The hub's own answers to the turn commands; everything else is the simulated robot under the real run.
    const send=state.debug.send;state.debug.send=line=>{const [u,kind,id]=line.split('\t');
      if(u==='U')setTimeout(()=>{if(kind!=='angles-auto'&&!answer){state.connected=false;state.end?.({ended:'lost'});return;}
        for(const fn of [...state.listeners])fn({t:1,on:[1],tt:{id:+id,fin:1,result:kind==='angles-auto'?turns:answer()}},{});},5);
      return send(line);};
    globalThis.DeckImuDriveCal=onSimRobot(state,made,null,o=>({tuneTurn:o.tuneTurn}));
    const pane=A.create({box,mode:'imu'});
    try{pane.shown(true);assert.match(box.innerHTML,/missed at 80%, kept 75%/);
      for(const fn of clicks)fn({target:{closest:s=>s==='[data-fca-higher]'?{dataset:{fcaHigher:'turn'}}:null}});
      for(let i=0;i<200&&!pane.state().running;i++)await new Promise(r=>setTimeout(r,10));
      if(!answer)for(let i=0;i<300&&state.connected;i++)await new Promise(r=>setTimeout(r,10));
      if(!answer)pane.stop();
      await done(pane);
      assert.match(state.asked,/Space|space|clear/,name+': it asked first');assert.ok(made[0].checks.includes('turn'),String(made[0].checks));
      assert.deepEqual(tunings(state.sent),['keep-auto 0.8'],name);
      assert.equal(state.rows.rows.turn.dropped,undefined,name+': a cut try leaves the row as it was');assert.doesNotMatch(state.asked,/progress in a file/,'a try keeps no file on the robot');
      assert.equal(state.rows.rows.turn.state,'done',name+' '+state.rows.rows.turn.issue);assert.equal(state.rows.rows.turn.run.turn.best.power,name==='lands'?.8:.75,name);
      assert.equal(saved.length,name==='lands'?1:0,name);
    }finally{pane.shown(false);A.host(null);}
  }
});
test('one check by itself never rates the robot: the rating Run All saved stays on the page and in the report, and the page says what the check found',async()=>{
  const was={imu:globalThis.DeckImuDriveCal,map:globalThis.DeckWheelMap},rating=(score,grade)=>({score,grade,reasons:[],still:''}),printed=[],asides=[];
  const turn=power=>({...was75,best:{...was75.best,power}});let next=null,accepted=null;
  globalThis.DeckWheelMap={...was.map,printHtml:h=>printed.push(h)};
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},go:async()=>{o.phase('turn');await o.onCheckComplete('turn',{status:'completed',turn:next});
    return {ok:true,general:true,partial:true,checks:o.checks,checkResults:{turn:'completed'},turn:next,health:rating(100,'good'),lines:[]};}})};
  const {state,box}=droppingHost({runAside:h=>asides.push(h),savedChassis:()=>accepted});let pane=A.create({box,mode:'imu'});
  const open=id=>{box.contains=()=>false;return click=>click({target:{closest:s=>s==='[data-fca-detail]'?{dataset:{fcaDetail:id}}:null}});};
  const single={checks:['turn'],reused:{'motor-encoder':true,directions:true},withMissing:true,focus:'turn',single:true};
  try{pane.shown(true);
    // Nothing saved yet: the found list shows, and no rating.
    next=turn(.85);await pane.start(single);await done(pane);
    assert.match(asides.at(-1),/data-fca-results/);assert.doesNotMatch(box.innerHTML+asides.at(-1),/out of 100/);assert.equal(state.rows.rows.results?.run?.health,undefined);
    // Run All saved 75% and a rating of 70; the check by itself lands 85%.
    accepted={byGeneral:{at:'2026-12-22T00:00:00.000Z',source:'control-hub',hardware:'hw',turnProfile:{top:.75}},health:rating(70,'fair')};
    await pane.start(single);await done(pane);
    for(const when of ['now','after a reload']){
      if(when!=='now'){pane.shown(false);pane=A.create({box,mode:'imu'});pane.shown(true);}
      assert.match(box.innerHTML,/data-phase="results".*?<small>70 out of 100, fair</,when);
      assert.match(asides.at(-1),when==='now'?/data-fca-results/:/70<\/b> out of 100/,when);
      open('turn')(state.click);
      assert.match(asides.at(-1),/passed at up to 85% power[\s\S]*>Try 90%</,when+': the next power is offered');assert.doesNotMatch(asides.at(-1),/Setup changed/,when);
      assert.match(asides.at(-1),/do not use 85% yet\. Press Run All to save it\./,when);
      open('turn')(state.click);
    }
    state.press('report');assert.match(printed.at(-1),/rated 70 out of 100/);
    accepted.byGeneral.turnProfile.top=.85;pane.refresh();open('turn')(state.click);assert.doesNotMatch(asides.at(-1),/do not use/);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=was.imu;globalThis.DeckWheelMap=was.map;}
});
test('Continue Run All after a drop in the floor checks keeps the rating saved with the settings',async()=>{
  const f=settled(),rating={score:70,grade:'fair',reasons:[],still:''};let cut=true;
  await cutAll('never',async h=>{
    assert.ok(h.box.innerHTML.includes('data-fca-dropped'));f.kept.health=rating;h.state.connected=true;h.pane().refresh();
    // The rest of the run sees no sample moves and no turns, so it would rate the robot too high.
    const imu=globalThis.DeckImuDriveCal;globalThis.DeckImuDriveCal={...imu,createRun:o=>{const run=imu.createRun(o);return {...run,go:async()=>({...await run.go(),health:{...rating,score:100,grade:'good'}})};}};
    delete h.state.rows.rows.results.run?.health;h.reload();
    h.state.press('carry');for(let i=0;i<500&&!h.pane().state().running;i++)await new Promise(r=>setTimeout(r,10));await done(h.pane());
    for(const again of [false,true]){if(again)h.reload();assert.match(h.box.innerHTML,/data-phase="results" data-state="done".*?<small>70 out of 100, fair</);}
    // One that makes every check again has seen the whole robot: its own rating counts.
    await h.pane().start({all:true,continued:true,checks:CK});await done(h.pane());
    assert.match(h.box.innerHTML,/data-phase="results" data-state="done".*?<small>100 out of 100, good</);
  },{start:{all:true,checks:CK,tests:['power']},more:{...f.more,checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['power']}),
    runHardwareTest:async()=>{if(!cut)return {outcome:'completed',lines:[]};cut=false;f.cut();return {outcome:'aborted',lines:['Lost.']};}},made:s=>{f.cut=()=>{s.connected=false;s.end({ended:'lost'});};}});
});
test('Continue Run All makes turn tuning again when its result was not saved',async()=>{
  const imu=globalThis.DeckImuDriveCal;
  try{for(const unsaved of [false,true]){
    let cut=true;const made=[],{state,box}=droppingHost({checkReadiness:()=>({}),diagnostics:()=>({blocked:{},devices:[],localizer:[],tests:['imu-still']}),
      runHardwareTest:async()=>{if(!cut)return {outcome:'completed',lines:[]};cut=false;state.connected=false;state.end({ended:'lost'});return {outcome:'aborted',lines:['Lost.']};}});
    globalThis.DeckImuDriveCal=onSimRobot(state,made);
    let pane=A.create({box,mode:'imu'});
    try{
      pane.shown(true);await pane.start({all:true,checks:CK,tests:['imu-still']});
      if(unsaved)state.rows.rows.turn.run.turn.unsaved=true;
      // A page loaded anew reads the saved rows.
      pane.shown(false);state.connected=true;pane=A.create({box,mode:'imu'});pane.shown(true);state.press('carry');
      for(let i=0;i<500&&!pane.state().running&&state.rows.rows['test:imu-still'].dropped;i++)await new Promise(r=>setTimeout(r,10));
      await done(pane);assert.equal(!!made[1]?.checks.includes('turn'),unsaved,String(made[1]?.checks));
    }finally{pane.shown(false);A.host(null);}
  }}finally{globalThis.DeckImuDriveCal=imu;}
});

// Whole runs of the page on the simulated robot, on a computer whose timers come late (tests/fixtures/slow-page.cjs).
const slowPage=require('./fixtures/slow-page.cjs');
function simPane({mode,late}){
  const page=slowPage({late}),box={innerHTML:'',querySelector:()=>null,addEventListener(){}},written=[],C=require('../ui/sim-config.js'),project={controller:'ftc',setupId:'test',robot:C.robot({},'ftc'),sensors:{localization:'optical'},calibration:{chassis:{}}};
  const globals={DeckImuDriveCal:require('../ui/imu-drive-cal.js'),DeckChassisTune:require('../ui/chassis-tune.js'),DeckChassisTeleop:T,DeckChassisCal:require('../ui/sim-chassis-cal.js'),
    DeckCalibrationHistory:require('../ui/calibration-history.js'),DeckRobotHardwareTests:require('../ui/robot-hardware-tests.js'),DeckSensorPlace:require('../ui/sim-sensor-place.js'),DeckHubMount:require('../ui/sim-hub-mount.js'),
    DeckSimConfig:C,DeckWiring:require('../ui/sim-wiring.js'),DeckLinks:require('../ui/sim-links.js'),DeckTune:require('../ui/sim-tune.js'),DeckAutoCalibration:require('../ui/auto-calibration.js'),DeckPedroHardwareCalibration:require('../ui/pedro-hardware-calibration.js')};
  page.load('chassis-odometry.js',globals);page.load('field-camera-auto.js',globals);const F=globals.DeckFieldAuto;let target='sim';
  F.host({robotConnected:()=>false,simulationSelected:()=>true,targetKey:()=>target,camera:()=>'sim',drivetrain:()=>'mecanum',chassis:()=>({names:NAMES,guess:GUESS,reversed:{},imu:'imu',imuReady:true}),checkReadiness:()=>({}),
    project:()=>project,runOdometry:o=>globals.DeckChassisOdometry.runSelected(o.ids,{...o,project,source:'simulation'}),commitOdometry:()=>true,
    startUse:()=>()=>{},records:{snapshot:()=>({}),restore(){},write:r=>{written.push(r);return {};}}});
  // The simulated camera draws the robot 15 times a second when the page has time for it, by the page's clock.
  let seen=null;const camera=()=>{const p=F.simPose();if(p)seen={...p,t:page.now()/1000,seen:true};};
  const pane=F.create({box,mode,field:{fieldSize:144,fieldReady:()=>true,robotReady:()=>true,pose:()=>seen}});
  return {page,pane,written,camera,swap:()=>{target='other';},async go(options={}){pane.shown(true);camera();let out=null,shot=-1e9;pane.start(options).then(r=>{out=r;});
    const ms=await page.until(()=>{if(page.now()-shot>=66*late){shot=page.now();camera();}return out;});return {ms,out};}};
}
const kept=x=>JSON.parse(JSON.stringify(x));
test('a simulated chassis tuning on a slow computer measures the same as on a fast one, only later',{timeout:60000},async()=>{
  for(const mode of ['imu','camera']){const runs=[];for(const late of [1,5]){const r=simPane({mode,late}),{ms,out}=await r.go();assert.equal(out.ok,true,`${mode}, ${late} times late: ${out.text}`);runs.push({ms,written:kept(r.written)});r.pane.shown(false);}
    if(process.env.SHOW)console.log(mode,...runs.map(x=>x.ms/1000));
    assert.equal(runs[0].written.length,1);assert.deepEqual(runs[1].written,runs[0].written,mode);}
});
test('the marked odometry moves of a simulated run on a slow computer are not taken for lost readings',{timeout:60000},async()=>{
  for(const late of [1,5,30]){const r=simPane({mode:'imu',late}),{out}=await r.go({checks:[],odometry:['odo-heading','odo-travel']});assert.equal(out.ok,true,`${late} times late: ${out.text}`);
    assert.deepEqual(kept(out.odometry.checks.map(c=>[c.axis,c.agrees])),[['stationary',true],['heading',true],['forward',true],['forward',true],['strafe',true],['strafe',true]]);r.pane.shown(false);}
});
test('Stop, leaving the page and another robot each end a simulated tuning, whatever wait it is in',{timeout:60000},async()=>{
  const ends={stop:r=>r.pane.stop(),left:r=>r.pane.shown(false),swapped:r=>r.swap()};
  for(const mode of ['imu','camera'])for(const [name,end] of Object.entries(ends))for(const at of [500,9000,21000,40000]){const r=simPane({mode,late:5});let out=null;r.pane.shown(true);r.camera();r.pane.start().then(x=>{out=x;});
    await r.page.until(()=>{r.camera();return r.page.now()>=at;});assert.equal(out,null,`${mode} ${name} still running at ${at}`);const t=r.page.now();end(r);if(name==='left'&&mode==='imu')r.pane.stop();
    await r.page.until(()=>{r.camera();return out;},t+15000);assert.equal(out.ok,false,name);assert.equal(r.pane.state().running,false);assert.equal(r.written.length,0);r.pane.shown(false);}
});

test('line clearance names the feedback source and power cap, and a higher miss marks only its own row',async t=>{
  const imu=globalThis.DeckImuDriveCal,prompts=[],calls=[];
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),createRun:o=>({stop(){},
    go:async()=>({ok:true,general:true,partial:true,checks:o.checks,checkResults:passed})})};
  const line='odometry-line',readings={control:{power:.25},pairs:[{limit:.25},{limit:.3}],fallback:true,bestPass:1};
  let driveLine=false,lineCap=.35;
  const box=floorHost(prompts,calls,{
    diagnostics:()=>({blocked:{},lineCap,driveLine,tests:[line],min:1,max:7}),
    runHardwareTest:async id=>{calls.push(id);return {outcome:'completed',lines:['Checked.'],readings};}
  }),pane=A.create({box,mode:'imu'}),pauses=watchPauses(pane);
  t.after(()=>{pauses.end();pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=imu;});
  pane.shown(true);
  const go=()=>pane.start({all:true,checks:['imu-still','motor-encoder','directions'],tests:[line]});
  const result=await go();assert.equal(result.ok,true,result.text);
  assert.match(prompts[0],/25%.*35%.*configured position sensor/);
  assert.match(box.innerHTML,/data-phase="test:odometry-line" data-state="done" data-turn-warning.*?<small>missed at 30%, kept 25%</);
  assert.equal((box.innerHTML.match(/data-turn-warning/g)||[]).length,1);
  driveLine=true;lineCap=.25;
  await go();assert.match(prompts[1],/up to 25% power.*drive encoders and IMU/);
  assert.doesNotMatch(prompts[1],/35%/);assert.deepEqual(calls,[line,line]);
});

test('a watchdog stop at 85% uses the last confirmed 80% even without the final gains',async t=>{
  const h=hubTuning(t,(_,s)=>s<.2?{at:.85,kept:.8}:{at:.85,fin:1,state:'ended'});
  const turn=await h.run.done;
  assert.ok(turn.linkPaused);assert.equal(turn.failedPower,.85);assert.equal(turn.keptPower,.8);
  assert.equal(turn.best,null);assert.match(turn.issue,/kept 80%/);
  const T=require('../ui/chassis-tune.js');
  assert.equal(T.missWords({id:'turn',run:{turn}}),'stopped at 85%, kept 80%');
  assert.ok(T.turnPowers(turn).some(r=>r.power===.8&&r.fallback));
  const {project,use}=setup();A.keepFound(project,{...found(),general:true,turn},use);
  const result=K.turnOf(project.calibration.chassis);
  assert.equal(result.top,.8);assert.equal(result.brake,K.TURN_DEFAULT.brake);assert.equal(result.measured,false);
});

test('a 90% attempt followed by a watchdog cut rechecking 85% keeps the earlier 80%',async t=>{
  const h=hubTuning(t,(_,s)=>s<.2?{at:.9,kept:.85,rows:['75% good: 0.2° off','80% good: 0.3° off','85% good: 0.5° off']}:{at:.85,fin:1,state:'ended'});
  assert.equal((await h.run.done).keptPower,.8);
});
test('a failed recheck revokes the earlier quick pass',async t=>{
  const h=hubTuning(t,()=>({at:.85,kept:.8,rows:['75% good: 0.3° off','80% good: 0.2° off','80% checked again after 85% missed no: a heading reading came late'],fin:1,state:'ended'}));
  assert.equal((await h.run.done).keptPower,.75);
});

test('an untuned automatic turn starts the Hub ladder at 50%',async t=>{
  const h=hubTuning(t,()=>({at:.5,fin:1,state:'ended'}),{startPower:null});
  await h.run.done;
  assert.equal(h.commands.find(c=>c.startsWith('U\t')).split('\t').at(-1),'0.5');
});
test('a temporary gap before a later check waits for live heading availability',async()=>{
  let reads=0;
  const turn={...headingTimeout,headingRecovered:true,best:lostRound};
  const {calls}=await runAll({ok:true,checkResults:{...passed,turn:'incomplete'},turn},[],{
    checkReadiness:()=>++reads===2?{motion:'Heading pending',waitingForHeading:true}:{}
  });
  assert.deepEqual(calls,['imu-still','power']);
  assert.ok(reads>=3);
});

test('two distinct watchdog interruptions verify the next lower confirmed power without another climb',async t=>{
  const h=hubTuning(t,job=>job.n===1?{fin:1,state:'ended',at:.75,kept:.7}:
    job.n===2?{fin:1,state:'ended',at:.7,kept:null,rows:['65% good: 0.2° off']}:{fin:1,result:landedAt(.65)},{startPower:.5});
  const result=await h.run.done;
  assert.equal(result.best.power,.65);
  assert.deepEqual(tunings(h.commands),['tune-auto 0.5','tune-auto 0.7','keep-auto 0.65']);
  assert.match(result.issue,/paused at 70%/);
});
test('a stale IMU reason expires with the reading that caused it',async()=>{
  let reads=0,stale=true;
  const {calls}=await runAll({ok:true,checkResults:passed},[],{
    checkReadiness:()=>{stale=++reads===2;return stale?{motion:'Heading pending',waitingForHeading:true}:{};},
    diagnostics:()=>({blocked:stale?{power:'Heading pending'}:{},min:12,max:48})
  });
  assert.deepEqual(calls,['imu-still','power']);
});

test('a delayed final report after a telemetry stop is read without replaying the climb',async t=>{
  const h=hubTuning(t,(_,s,done)=>s<.2?{at:.8,kept:.75}:s<3?null:{fin:1,result:done});
  const result=await h.run.done;
  assert.equal(result.best.power,.75);
  assert.deepEqual(tunings(h.commands),['tune-auto 0.75']);
  assert.equal(h.commands[1],'X');
});
test('a delayed explicit stop never resumes motion',async t=>{
  const h=hubTuning(t,(_,s)=>s<3?null:{fin:1,state:'stopped',at:.8,kept:.75});
  assert.ok((await h.run.done).interrupted);
  assert.equal(h.commands.filter(x=>x.startsWith('U\t')).length,1);
});

test('a reported quick pass gets full verification after the first interruption',async t=>{
  const h=hubTuning(t,job=>job.n===1?{fin:1,state:'ended',at:.85,kept:.8,rows:['80% good: 0.2° off']}:
    {fin:1,result:landedAt(job.most)},{startPower:.5});
  const result=await h.run.done;
  assert.deepEqual(tunings(h.commands),['tune-auto 0.5','keep-auto 0.8']);
  assert.equal(result.best.power,.8);
  assert.ok(result.relative.turns.every(t=>t.settled));
});

test('a new heading check alone reuses verified wheel checks and does not restart Run All',async()=>{
  const old=globalThis.DeckImuDriveCal,calls=[];
  globalThis.DeckImuDriveCal={...require('../ui/imu-drive-cal.js'),validReusableCheck:(id,row)=>!!row?.valid,
    createRun:()=>assert.fail('must not repeat the base motor tests')};
  const {state,box}=droppingHost({verifiedGeneral:()=>({source:'control-hub'}),
    diagnostics:()=>({tests:['heading-finish'],blocked:{}}),
    runHardwareTest:async id=>{calls.push(id);return {outcome:'completed',lines:['settled']};}});
  state.records={'motor-encoder':{valid:true},directions:{valid:true,names:NAMES,signs:[1,1,1,1]}};
  const pane=A.create({box,mode:'imu'});
  try{
    pane.shown(true);
    const result=await pane.start({single:true,checks:['imu-still','motor-encoder'],tests:['heading-finish']});
    assert.deepEqual(calls,['heading-finish'],result.text);
    assert.match(state.asked,/36 turns.*100%/);
  }finally{pane.shown(false);A.host(null);globalThis.DeckImuDriveCal=old;}
});
