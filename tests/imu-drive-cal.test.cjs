'use strict';
// IMU drivetrain calibration (ui/imu-drive-cal.js), after the team's brief: the 16 sign patterns, choosing the clockwise one,
// deriving forward, the 8-pulse fit, validation, and the run against simulated robots whose motors are wired every possible
// way round, read through an IMU with drift and noise. Nothing here talks to a robot.
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('../ui/imu-drive-cal.js'),A=require('../ui/field-camera-auto.js'),L=require('../ui/sim-links.js');
const SLOT_KEYS=['frontLeft','frontRight','backLeft','backRight'],NAMES=['lf','rf','lb','rb'];

// A seeded random number generator and Gaussian noise, so every run is the same.
function rng(seed){let s=seed>>>0||1;const u=()=>((s=(s*1664525+1013904223)>>>0)/4294967296);return {u,g:()=>Math.sqrt(-2*Math.log(u()+1e-12))*Math.cos(2*Math.PI*u())};}
// A clock that steps the simulated robot as time passes.
function clockOf(step){let t=0;return {now:()=>t,wait:async ms=>{const end=t+ms/1000;while(t<end-1e-9){const dt=Math.min(.01,end-t);step(dt);t+=dt;}}};}
// The IMU as Torque Debug sends it: the true yaw (counter-clockwise +) times sign, plus drift and noise.
function imuOf({sign=1,drift=.3,noise=.05,seed=7}={}){const r=rng(seed);let t=0;return {step:dt=>{t+=dt;},read:yaw=>sign*yaw+drift*t+noise*r.g()};}

// A mecanum robot (field-camera-auto's simulated robot, real kinematics) with hidden motor signs: hidden[i] = 1 when positive
// power rolls wheel i forward.
// friction: {name: power} below which that motor does not turn (a stiff chassis). Its IMU is the yaw alone (its own sign, drift
// and noise), so the robot's own turn rates are left out.
function mecanum(hidden,imuOpts,friction={}){const wheels=A.wheelsOf(),slots=Object.fromEntries(NAMES.map((n,i)=>[n,SLOT_KEYS[i]])),signs=Object.fromEntries(NAMES.map((n,i)=>[n,hidden[i]]));
  const robot=A.createSimRobot({start:{x:72,y:72,heading:90},wheels,truth:{slots,signs},imu:{sign:1,reads:1},size:1000,half:1,friction}),imu=imuOf(imuOpts);
  const clock=clockOf(dt=>{robot.step(dt);imu.step(dt);});
  return {robot,clock,link:{send:l=>robot.send(l),running:()=>true,values:()=>{const {'i:imu:wx':_x,'i:imu:wy':_y,'i:imu:wz':_z,...v}=robot.values();return {...v,'i:imu:yaw':imu.read(v['i:imu:yaw'])};}},pose:()=>robot.pose()};}
// A tank robot: each side's two wheels push it forward and turn it; a turn scrubs, so it turns less than it drives. Yaw only,
// plus where it is, so a person can say whether it drove toward its front.
function tank(hidden,{gain=1,lag=.1,weights=[1,1,1,1],friction=[0,0,0,0],...imuOpts}={}){const power={},at={},roll=[0,0,0,0],p={x:0,y:0,h:0},imu=imuOf(imuOpts);let t=0,yaw=0;
  const send=line=>{const [c,n,v]=String(line).split('\t');if(c==='X'){for(const k of NAMES)power[k]=0;}else if(c==='M'){power[n]=Number(v)||0;at[n]=t;}};
  const step=dt=>{t+=dt;imu.step(dt);NAMES.forEach((n,i)=>{if(t-(at[n]??-1)>.3)power[n]=0;const p=power[n]||0,want=Math.sign(p)*Math.max(0,Math.abs(p)-friction[i])*hidden[i]*weights[i]*60;roll[i]+=(want-roll[i])*Math.min(1,dt/lag);});
    const left=(roll[0]+roll[2])/2,right=(roll[1]+roll[3])/2,v=(left+right)/2,w=gain*(right-left)/16*.6*180/Math.PI;// deg/s
    yaw+=w*dt;p.h+=w*dt;p.x+=v*Math.cos(p.h*Math.PI/180)*dt;p.y+=v*Math.sin(p.h*Math.PI/180)*dt;};
  const clock=clockOf(step);
  return {clock,link:{send,running:()=>true,values:()=>({'i:imu:yaw':imu.read(yaw)})},pose:()=>({x:p.x,y:p.y,heading:p.h})};}
// Every hidden state: 16 of them.
const ALL=Array.from({length:16},(_,b)=>[0,1,2,3].map(i=>b>>i&1?-1:1));
// The person: answers whether the robot drove toward its front since the last "Drive forward." it was told.
function person(sim){let from=null;return {say:t=>{if(/^Drive forward/.test(t))from=sim.pose();},ask:async()=>{const p=sim.pose(),h=from.heading*Math.PI/180,dx=Math.cos(h)*(p.x-from.x)+Math.sin(h)*(p.y-from.y);return dx>0?'yes':'no';}};}
async function runOn(sim,kind,more={}){const who=person(sim);const r=I.createRun({link:sim.link,clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu',{axis:'Z',sign:1}),kind,askFront:true,say:who.say,ask:who.ask,...more});return r.go();}
const signsOf=r=>NAMES.map(n=>r.signs[n]);

test('the checks that fit the configuration: a hub IMU with encoders, no IMU, motors without encoders, unknown facts',()=>{
  const all=I.CHECKS.map(c=>c.id);
  assert.deepEqual(I.applicableChecks({imu:'imu',driveEncoders:true}),all,'encoders and the hub IMU: every check');
  assert.deepEqual(I.applicableChecks({imu:'pinpoint'}),all,'a Pinpoint heading with unknown encoders keeps them');
  assert.deepEqual(I.applicableChecks({imu:''}),[],'no heading sensor: nothing the run can start');
  assert.deepEqual(I.applicableChecks({imu:'imu',driveEncoders:false}),all.filter(id=>!['wheel-map','encoder-speed'].includes(id)),'no drive encoders');
  assert.deepEqual(I.applicableChecks(),all);
  for(const enc of [true,false])assert.equal(I.normalizeChecks(I.applicableChecks({imu:'imu',driveEncoders:enc})).problem,'','what fits keeps every need');
});

test('the brief’s patterns: 8 pairs, each with its inverse, 16 in all, all different',()=>{
  assert.equal(I.PAIRS.length,8);assert.equal(new Set(I.PATTERNS.map(I.keyOf)).size,16);
  for(const [a,b] of I.PAIRS)assert.deepEqual(b,a.map(x=>-x));
  assert.deepEqual(I.PAIRS[1][0],[1,1,1,-1],'pair 2 is + + + −');assert.deepEqual(I.PAIRS[4][0],[1,-1,1,1],'pair 5 is + − + +');});

test('derive follows the brief: F = (R_FL, −R_FR, R_BL, −R_BR), reverse −F, left turn −R, and the mecanum slide from the layout',()=>{
  // The brief's own example: clockwise + + − +, so forward + − − −.
  const d=I.derive([1,1,-1,1],'mecanum');assert.deepEqual(d.forward,[1,-1,-1,-1]);assert.deepEqual(d.reverse,[-1,1,1,1]);assert.deepEqual(d.ccw,[-1,-1,1,-1]);
  assert.deepEqual(d.right,[1,1,1,-1],'slide right is F × (+, −, −, +)');assert.deepEqual(d.left,[-1,-1,-1,1]);
  assert.equal(I.derive([1,-1,1,-1],'tank').right,undefined,'a tank has no slide');});

test('the fit recovers each motor’s share of the turn from the 16 patterns and from the 8 singles',()=>{
  const k=[-3,2.5,-4,1.5],b=.2,row=p=>({pattern:p,dYaw:b+p.reduce((t,x,i)=>t+x*k[i],0)});
  for(const set of [I.PATTERNS,I.SINGLES.flat()]){const f=I.fitK(set.map(row));f.k.forEach((x,i)=>assert.ok(Math.abs(x-k[i])<1e-9,`k${i}`));assert.ok(Math.abs(f.b-b)<1e-9);}
  const sel=I.select(I.SINGLES.flat().map(row),{rate:0,sd:.05},'fast');assert.ok(sel.ok,sel.text);assert.deepEqual(sel.R,[1,-1,1,-1],'each motor the way that turns it clockwise');});

test('weak, one-sided and ambiguous measurements are turned down with a sentence',()=>{
  const still={rate:0,sd:.05},rows=f=>I.PATTERNS.map(p=>({pattern:p,dYaw:f(p)}));
  const ideal=k=>p=>p.reduce((t,x,i)=>t+x*k[i],0);
  assert.ok(I.select(rows(ideal([-3,3,-3,3])),still).ok,'a clean drivetrain passes');
  let s=I.select(rows(ideal([-.2,.2,-.2,.2])),still);assert.equal(s.ok,false);assert.match(s.text,/No pattern turned the robot more than/);
  // Noisy IMU: the same small turns are too small to count.
  s=I.select(rows(ideal([-1,1,-1,1])),{rate:0,sd:1});assert.equal(s.ok,false);assert.match(s.text,/Torque needs 6\.0°/);
  // A wheel off the floor: two patterns turn it as much as each other.
  s=I.select(rows(ideal([0,3,-3,3])),still);assert.equal(s.ok,false);assert.match(s.text,/Two patterns turned the robot clockwise almost as much/);
  // The inverse does not turn it back (a wheel that only pushes one way).
  s=I.select(rows(p=>{const v=ideal([-3,3,-3,3])(p);return v>0?v*.2:v;}),still);assert.equal(s.ok,false);assert.match(s.text,/its inverse turned it/);
  // The fast way with a wheel that does not move the robot alone.
  s=I.select(I.SINGLES.flat().map(p=>({pattern:p,dYaw:ideal([-3,0,-3,3])(p)})),still,'fast');assert.equal(s.ok,false);assert.match(s.text,/front right motor hardly turned the robot/);});

test('validation: repeated turns, straight moves that hardly turn it, a confidence',()=>{
  const still={rate:0,sd:.05},sel={margin:2,pair:1};
  let v=I.validate({cw:[-12,-11.5],ccw:[11.8,12.1],straight:[{label:'Drive forward',dYaw:.4},{label:'Drive backward',dYaw:-.3}]},still,sel);
  assert.ok(v.ok);assert.equal(v.level,'high');assert.match(v.reasons.join(' '),/Drive forward and Drive backward hardly turned it/);
  v=I.validate({cw:[-12,-12],ccw:[12,12],straight:[{label:'Drive forward',dYaw:7}]},still,sel);assert.equal(v.ok,false);assert.match(v.problems[0],/Drive forward turned the robot 7\.0° counter-clockwise/);
  v=I.validate({cw:[-12,2],ccw:[12,12],straight:[]},still,sel);assert.equal(v.ok,false);});

test('a straight move that a dragging wheel turns, after the turns placed every motor, is noted and tuned around, not a fault',()=>{
  const still={rate:0,sd:.05},sel={margin:2,pair:1},turns={cw:[-26,-26],ccw:[27,27]};
  // The owner's robot on 2026-12-20: Drive forward turned it 10.8° clockwise against 26.5° test turns (a tight back right wheel).
  let v=I.validate({...turns,straight:[{id:'forward',label:'Drive forward',dYaw:-10.8},{id:'reverse',label:'Drive backward',dYaw:9}]},still,sel);
  assert.ok(v.ok,v.problems.join(' '));
  assert.match(v.reasons.join(' '),/Drive forward turned the robot 10\.8° clockwise, so a wheel drags or slips\. Drive wheel balance evens it out\./);
  assert.doesNotMatch(v.reasons.join(' '),/hardly turned it/);
  // As much as a test turn is a motor on another wheel.
  v=I.validate({...turns,straight:[{id:'forward',label:'Drive forward',dYaw:-24}]},still,sel);
  assert.equal(v.ok,false);assert.match(v.problems[0],/Drive forward turned the robot 24\.0° clockwise\. A motor may be on another wheel/);
  // A slide nothing measured stays a fault; one the accelerometer saw go its own way is a drag.
  v=I.validate({...turns,straight:[{id:'left',label:'Slide left',dYaw:-10}]},still,sel);assert.equal(v.ok,false);
  v=I.validate({...turns,straight:[{id:'left',label:'Slide left',dYaw:-10,measuredDirection:'left'}]},still,sel);assert.ok(v.ok,v.problems.join(' '));
});

test('the IMU read about another axis: a hub on its side adds up its turn rate',()=>{
  const read=I.yawReader('hub','imu',{axis:'X',sign:-1});read({'i:imu:wx':0},0);read({'i:imu:wx':-10},1);assert.ok(Math.abs(read({'i:imu:wx':-10},2)-20)<1e-9);
  const z=I.yawReader('hub','imu',{axis:'Z',sign:1});z({'i:imu:yaw':170},0);assert.equal(z({'i:imu:yaw':-170},1),20,'the yaw is unwrapped');});

test('every one of the 16 ways a mecanum’s motors can be wired is found, through a drifting, noisy IMU',async()=>{
  for(const [i,hidden] of ALL.entries()){const sim=mecanum(hidden,{seed:i+1}),r=await runOn(sim,'mecanum');
    assert.ok(r.ok,`state ${i} ${hidden}: ${r.text}`);assert.deepEqual(signsOf(r),hidden,`state ${i}`);assert.equal(r.imuFlipped,false);assert.equal(r.front,true);assert.ok(r.confidence>=.5);
    // Back where it started, near enough: each pattern was followed by its inverse.
    assert.ok(Math.abs(A.relative({x:72,y:72,heading:90},sim.pose()).dth)<=I.LIMITS.trimDeg+2,`heading back at the start (${sim.pose().heading})`);}});

test('every one of the 16 ways a tank’s four motors can be wired is found',async()=>{
  for(const [i,hidden] of ALL.entries()){const sim=tank(hidden,{seed:100+i,weights:[1,.9,1.1,1]}),r=await runOn(sim,'tank');
    assert.ok(r.ok,`state ${i} ${hidden}: ${r.text}`);assert.deepEqual(signsOf(r),hidden,`state ${i}`);}});

test('an IMU upside down from what Setup says: forward comes out backward, the person says No, and every motor flips',async()=>{
  const hidden=[1,-1,1,-1],sim=mecanum(hidden,{sign:-1}),r=await runOn(sim,'mecanum');
  assert.ok(r.ok,r.text);assert.equal(r.imuFlipped,true);assert.deepEqual(signsOf(r),hidden);});

test('the fast way: 8 single-motor pulses, then the same checks',async()=>{
  const hidden=[-1,1,1,-1],sim=tank(hidden,{seed:5}),r=await runOn(sim,'tank',{method:'fast'});assert.ok(r.ok,r.text);assert.deepEqual(signsOf(r),hidden);
  assert.equal(r.rows.length,8);});

test('a weak drivetrain and a motor that does nothing are turned down, and the robot is left stopped',async()=>{
  let sim=tank([1,1,1,1],{gain:.02}),r=await runOn(sim,'tank');assert.equal(r.ok,false);assert.match(r.text,/did not turn even at 100%.*Check their power cables.*Nothing was changed\./);
  sim=tank([1,1,1,1],{weights:[0,1,1,1]});r=await runOn(sim,'tank');assert.equal(r.ok,false);assert.match(r.text,/^The front left motor did not turn even at 100%\. Check its power cable.*Nothing was changed\./);
  assert.ok(Number.isNaN(r.motors.lf.breakaway)&&r.motors.rf.breakaway===.2,'the motor data comes back with a failed run');
  assert.equal(r.log.filter(x=>x.pattern===r.log[0].pattern&&x.power===1).length,2,'a motor that did not turn at 100 % gets 100 % once more before it is called dead');});

test('stops: Stop pressed, the link dropped, a robot spinning far faster than a pulse should',async()=>{
  // Stop in the middle: the last line sent is X, and nothing is kept.
  let sim=mecanum([1,1,1,1]),sent=[];const link={...sim.link,send:l=>{sent.push(l);sim.link.send(l);}};
  let run=I.createRun({link,clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu'),kind:'mecanum',say:t=>{if(/pulse 3 /.test(t))run.stop();}});
  let r=await run.go();assert.equal(r.ok,false);assert.equal(r.stopped,true);assert.match(r.text,/^Stopped\. Nothing was changed\./);assert.equal(sent.at(-1),'X');
  assert.ok(sent.filter(l=>l.startsWith('M')).every(l=>Math.abs(Number(l.split('\t')[2]))<=I.LIMITS.maxPower),'never above the cap');
  sim=mecanum([1,1,1,1]);let up=true;run=I.createRun({link:{...sim.link,running:()=>up},clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu'),kind:'mecanum',say:t=>{if(/pulse 2 /.test(t))up=false;}});
  r=await run.go();assert.match(r.text,/the link to Torque Debug dropped/);
  sim=tank([1,1,1,1],{gain:8});r=await runOn(sim,'tank');assert.equal(r.ok,false);assert.match(r.text,/turned faster than 200° a second/);});

test('the motor current check runs first: a quiet 5 % current check does not skip the motor response measurement',async()=>{
  const sim=mecanum([1,1,1,1]),sent=[];const link={...sim.link,send:l=>{sent.push(l);}};
  const r=await I.createRun({link,clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu'),kind:'mecanum',host:{motorsOn:async()=>({ok:false,off:['rb']})}}).go();
  assert.equal(r.ok,false);assert.match(r.text,/did not turn even at 100%/);assert.equal(Math.max(...powersSent(sent)),1);
  assert.deepEqual(await I.motorsOn(['a'],{},{}),{ok:true,skipped:true},'with no check given (the simulated robot) it is skipped');
  // ui/motor-check.js's answer: one row a motor.
  const labels={rb:'Back right',lf:'Front left'},check=rows=>I.motorsOn(['lf','rb'],labels,{motorsOn:async()=>rows});
  assert.match((await check([{name:'lf',result:'on'},{name:'rb',result:'off'}])).text,/^The back right motor draws no current: check its cable and port\.$/);
  for(const rows of [[{name:'lf',result:'on'},{name:'rb',result:'unknown'}],[{name:'lf',result:'on'}]]){
    const inconclusive=await check(rows);assert.equal(inconclusive.ok,false);assert.deepEqual(inconclusive.unknown,['rb']);
  }
  assert.deepEqual(await check([{name:'lf',result:'unknown',stopped:true}]),{ok:false,text:'Stopped.'});
  assert.match((await check([{name:'lf',result:'unknown',stopped:true,why:'Live readings stopped. Reconnect Torque Debug before retrying.'}])).text,/Stopped: lf.*Live readings stopped.*Reconnect/);
  assert.deepEqual(await check(null),{ok:true},'nothing to check');});

test('the automatic left turn: the robot turns itself left and the IMU’s way round is measured as the turn by hand measures it',async()=>{
  for(const sign of [1,-1]){const sim=mecanum([1,1,1,1],{sign,drift:0});const listeners=new Set();let last=0;
    const powers=Object.fromEntries(NAMES.map((n,i)=>[n,[-1,1,-1,1][i]]));// a left turn: left wheels back, right forward
    const c=sim.clock,frames={now:c.now,wait:async ms=>{await c.wait(ms);if(c.now()-last>=.05){last=c.now();for(const fn of listeners)fn({t:c.now()*1000},sim.link.values());}}};
    const r=await I.leftTurnRun({link:sim.link,clock:frames,listen:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},powers,measure:s=>L.leftTurn('hub','imu',s)});
    assert.ok(r.ok,r.text);assert.equal(r.rec.ok,true);assert.equal(r.rec.axis,'Z');assert.equal(r.rec.sign,sign,`the IMU counts a left turn ${sign>0?'up':'down'}`);
    assert.ok(r.rec.turned>=40&&r.rec.turned<90,`turned ${r.rec.turned}`);}});
test('the automatic left turn ends with the reason when the hub cut a motor, in the turn or as it coasts, and measures nothing',async()=>{
  for(const after of [.6,'coast']){const sim=mecanum([1,1,1,1],{drift:0}),sent=[],listeners=new Set();let stopAt=null;
    const frames={now:sim.clock.now,wait:async ms=>{await sim.clock.wait(ms);for(const fn of listeners)fn({t:sim.clock.now()*1000},sim.link.values());}};
    const link={...sim.link,send:l=>{sent.push(l);if(l==='X')stopAt=sim.clock.now();sim.link.send(l);}},cut=()=>(after==='coast'?stopAt!==null:sim.clock.now()>after)?'“lf” drew too much current':'';
    const r=await I.leftTurnRun({link,clock:frames,listen:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},powers:Object.fromEntries(NAMES.map((n,i)=>[n,[-1,1,-1,1][i]])),cut,measure:s=>L.leftTurn('hub','imu',s)});
    assert.equal(r.ok,false);assert.match(r.text,/“lf” drew too much current/);assert.equal(r.rec,undefined);assert.ok(!sent.slice(sent.indexOf('X')).some(l=>l.startsWith('M\t')),'nothing drives after X');}});
test('the automatic left turn stops when the readings stop, though the link still says it runs',async()=>{
  const sim=mecanum([1,1,1,1],{drift:0}),sent=[],listeners=new Set();
  const frames={now:sim.clock.now,wait:async ms=>{await sim.clock.wait(ms);if(sim.clock.now()<.5)for(const fn of listeners)fn({t:sim.clock.now()*1000},sim.link.values());}};
  const link={...sim.link,send:l=>{sent.push([sim.clock.now(),l]);sim.link.send(l);}};
  const r=await I.leftTurnRun({link,clock:frames,listen:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},powers:Object.fromEntries(NAMES.map((n,i)=>[n,[-1,1,-1,1][i]])),measure:s=>L.leftTurn('hub','imu',s)});
  assert.equal(r.ok,false);assert.match(r.text,/live readings from Torque Debug stopped/);
  const drove=sent.filter(([,l])=>l.startsWith('M\t'));assert.ok(drove.length&&drove.at(-1)[0]<.9,'last power at '+drove.at(-1)?.[0]);assert.equal(sent.at(-1)[1],'X');});
test('the automatic left turn stopped, or its page left, while the motors are checked or while it coasts is a stopped turn: nothing may follow it',async()=>{
  for(const at of ['check','coast'])for(const how of ['stop','away']){const sim=mecanum([1,1,1,1],{drift:0}),sent=[],listeners=new Set();let ctl=null,gone=false,pulses=0;
    const leave=()=>{if(how==='stop')ctl.stop();else gone=true;};
    const frames={now:sim.clock.now,wait:async ms=>{await sim.clock.wait(ms);if(at==='coast'&&ms===700)leave();for(const fn of listeners)fn({t:sim.clock.now()*1000},sim.link.values());}};
    const link={...sim.link,send:l=>{sent.push(l);sim.link.send(l);}},motorsOn=async(names,still)=>{for(const n of names){if(!still())return names.map(name=>({name,stopped:true,why:'The check stopped before this motor.'}));pulses++;if(at==='check')leave();}return names.map(name=>({name,result:'on'}));};
    const r=await I.leftTurnRun({link,clock:frames,listen:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);},powers:Object.fromEntries(NAMES.map((n,i)=>[n,[-1,1,-1,1][i]])),host:{motorsOn},control:c=>{ctl=c;},away:()=>gone,measure:s=>L.leftTurn('hub','imu',s)});
    assert.equal(r.ok,false,`${at}, ${how}`);assert.match(r.text,how==='stop'?/^Stopped\.$/:/^Stopped: Torque was hidden or Calibrate was left/);
    assert.equal(pulses,at==='check'?1:4,'no other motor is pulsed');assert.equal(sent.some(l=>l.startsWith('M\t')),at==='coast');}});

// ---- a stiff chassis: each motor has its own breakaway power, the back left far above the rest
const STIFF={lf:.3,rf:.3,lb:.75,rb:.3};
const powersSent=sent=>sent.filter(l=>l.startsWith('M\t')).map(l=>Math.abs(Number(l.split('\t')[2])));
function stiffRun(hidden,more={},{friction=STIFF,wrap=null}={}){const sim=mecanum(hidden,{seed:3},friction),sent=[],who=person(sim);let link={...sim.link,send:l=>{sent.push(l);sim.link.send(l);}};if(wrap)link=wrap(link,sent);
  const run=I.createRun({link,clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu',{axis:'Z',sign:1}),kind:'mecanum',askFront:true,say:who.say,ask:who.ask,...more});return {sim,sent,run};}

test('a stiff chassis: every wiring is still found, the stiff wheel is reported, and nothing goes above the climb’s 100 %',async()=>{
  for(const [i,hidden] of ALL.entries()){const {sent,run}=stiffRun(hidden),r=await run.go();
    assert.ok(r.ok,`state ${i}: ${r.text}`);assert.deepEqual(signsOf(r),hidden,`state ${i}`);
    assert.ok(Math.max(...powersSent(sent))<=I.LIMITS.maxPower+1e-9,'never above the climb limit');
    // The motor data: the least power that moved each, its current there and at the reference power, and how it compares.
    assert.ok(r.motors.lb.breakaway>=.75&&r.motors.lb.breakaway<=.85,`back left ${r.motors.lb.breakaway}`);
    for(const n of ['lf','rf','rb']){assert.equal(r.motors[n].breakaway,.4);assert.equal(r.motors[n].stiff,false);}
    assert.equal(r.motors.lb.stiff,true);assert.ok(r.motors.lb.vsOthers.breakaway>=1.8);
    for(const n of NAMES){const m=r.motors[n];assert.equal(m.refPower,.2);assert.ok(m.ampsAtRef>0&&m.ampsAtBreakaway>0,`${n} currents`);}
    assert.equal(r.notes.length,1);assert.match(r.notes[0],/^The back left wheel needs 8\d% to turn while the others turn at 40%\. Check it for rubbing, a tight bevel gear or a bent shaft\./);
    // The 16 patterns ran at one power for each motor: the stiff one driven harder.
    assert.equal(r.rows.length,16);assert.ok(I.samePower(r.rows));assert.deepEqual(r.drive,{lf:.5,rf:.5,lb:.85,rb:.5});
    assert.ok(r.log.filter(x=>'moved' in x).every(x=>NAMES.length&&x.power<=.85),'the climb never past its limit');}});

test('the motor data on a sound chassis: every motor moves at the first step and none is stiff; a motor that never moves ends the run with its data',async()=>{
  const sim=mecanum([1,1,1,1],{seed:4}),r=await runOn(sim,'mecanum');assert.ok(r.ok,r.text);
  for(const n of NAMES){assert.equal(r.motors[n].breakaway,.2);assert.equal(r.motors[n].stiff,false);}assert.deepEqual(r.notes,[]);assert.deepEqual(r.drive,{lf:.25,rf:.25,lb:.25,rb:.25});
  const {sent,run}=stiffRun([1,1,1,1],{},{friction:{...STIFF,rb:1}}),x=await run.go();assert.equal(x.ok,false);
  assert.match(x.text,/^The back right motor did not turn even at 100%\. Check its power cable, and that nothing jams the wheel\. Nothing was changed\.$/);
  assert.ok(Number.isNaN(x.motors.rb.breakaway));assert.equal(x.motors.lb.stiff,true);assert.ok(Math.max(...powersSent(sent))===1);assert.equal(sent.at(-1),'X');});

test('an IMU reading with no orientation in it keeps the last heading for a moment, then there is no heading',()=>{
  const read=I.yawReader('hub','imu'),v=(yaw,time)=>({'i:imu:yaw':yaw,'i:imu:pitch':0,'i:imu:roll':0,...(time===undefined?{}:{'i:imu:attitudeTime':time})});
  assert.equal(read(v(30,1),0),0);assert.equal(read(v(-180),.02),0,'not a spin of 150°');assert.ok(Math.abs(read(v(31,1.04),.04)-1)<1e-9);
  assert.ok(Math.abs(read(v(-180),.06)-1)<1e-9);assert.equal(read(v(-180),.06+I.LIMITS.capS+.01),null,'a dead IMU still stops the run');
  assert.equal(I.yawReader('hub','imu')(v(180,1),0),0,'a real heading of 180° has its time');
  // What a real Control Hub sent as its turn tuning ended (2026-12-22): 99.995°, 0° with no time for 140 ms, then 101.061°. The
  // run starts to read in the middle of it, so there is no heading until the first real one, and nothing ever jumps.
  const real=I.yawReader('hub','imu');assert.deepEqual([0,.04,.08,.12].map(t=>real(v(0),t)),[null,null,null,null]);
  assert.deepEqual([real(v(101.061,4199.6),.14),real(v(0),.16),real(v(101.061,4199.64),.18)].map(y=>Math.round(y*1000)),[0,0,0]);});

test('motorHealth and drivePowers: stiff is two steps above the others, the stiff motor driven a step past its least power, never above the limit',()=>{
  const h=I.motorHealth([{name:'a',label:'Front left',breakaway:.3,amps:.5,ampsRef:.4,by:'yaw'},{name:'b',label:'Front right',breakaway:.3,amps:.5,ampsRef:.4},{name:'c',label:'Back left',breakaway:.7,amps:2,ampsRef:.9},{name:'d',label:'Back right',breakaway:.4,amps:.6,ampsRef:.4}]);
  assert.deepEqual(Object.values(h.motors).map(m=>m.stiff),[false,false,true,false]);assert.equal(h.motors.c.vsOthers.breakaway,2.33);assert.equal(h.motors.c.vsOthers.ampsAtRef,2.25);
  assert.deepEqual(h.notes,['The back left wheel needs 70% to turn while the others turn at 30 to 40%. Check it for rubbing, a tight bevel gear or a bent shaft. Torque drives it harder to make up for it.']);
  // A wheel that drags (measured on a real robot, 2026-12-22): one step more power and 1.4 times the current. Either alone is not enough.
  const four=(b,a)=>I.motorHealth(['Front left','Front right','Back left','Back right'].map((label,i)=>({name:label,label,breakaway:i===3?b:.2,amps:1,ampsRef:i===3?a:1.01})));
  assert.match(four(.3,1.458).notes.join(),/^The back right wheel drags: it needs 1\.5 times the power of the others to start turning, and its motor draws 1\.4 times their current\..*Torque still tunes the robot/);
  assert.deepEqual([four(.3,1.1).notes,four(.2,1.458).notes],[[],[]]);
  assert.deepEqual(I.drivePowers([.2,.3,.8,.85]),[.25,.4,.85,.9]);assert.deepEqual(I.climbLevels(),[.2,.3,.4,.5,.6,.7,.75,.8,.85,.9,.95,1]);});

test('the pattern choice compares like with like: rows at different powers are refused, and a weak motor narrows the lead it needs',()=>{
  const still={rate:0,sd:.05},rows=(k,power)=>I.PATTERNS.map((p,i)=>({pattern:p,dYaw:p.reduce((t,x,j)=>t+x*k[j],0),power:power(i)}));
  // The back left pushes at 40 % of the others: the clockwise pattern leads the next by only (3+1.2)/(3−1.2)... still right.
  const k=[-4,4,-1.6,4],s=I.select(rows(k,()=>[.5,.5,.85,.5]),still);assert.ok(s.ok,s.text);assert.deepEqual(s.R,[1,-1,1,-1]);
  const mixed=I.select(rows(k,i=>i<8?[.5,.5,.85,.5]:[.25,.25,.25,.25]),still);assert.equal(mixed.ok,false);assert.match(mixed.text,/different powers/);
  // Four equal motors still need the full lead: a pattern only 1.3 times the next is refused.
  const close=I.PATTERNS.map(p=>({pattern:p,dYaw:I.keyOf(p)==='+-+-'?-6.5:I.keyOf(p)==='+-++'?-5:p.reduce((t,x)=>t+x*0,0)}));assert.equal(I.select(close,still).ok,false);});

test('every stop still fires at high power: Stop, a hidden page, the link dropped, the run’s time, spinning, turned too far',async()=>{
  // Each stop fires once a power of 50 % or more has been sent; the last line is X and nothing after it is a power.
  const atHigh=(fire)=>(link,sent)=>({...link,send:l=>{link.send(l);if(l.startsWith('M\t')&&Math.abs(Number(l.split('\t')[2]))>=.5)fire();}});
  const ends=(sent)=>{assert.equal(sent.at(-1),'X');assert.ok(Math.max(...powersSent(sent))<=.85);assert.ok(powersSent(sent).some(p=>p>=.5),'it reached high power');};
  {let run;const s=stiffRun([1,-1,1,-1],{},{wrap:atHigh(()=>run.stop())});run=s.run;const r=await run.go();assert.match(r.text,/^Stopped\. Nothing was changed\./);ends(s.sent);
    const i=s.sent.findIndex(l=>l.startsWith('M\t')&&Math.abs(Number(l.split('\t')[2]))>=.5),x=s.sent.indexOf('X',i);assert.ok(!s.sent.slice(x+1).some(l=>l.startsWith('M\t')),'no power after the stop’s X');}
  {let gone=false;const s=stiffRun([1,1,1,1],{away:()=>gone},{wrap:atHigh(()=>{gone=true;})}),r=await s.run.go();assert.match(r.text,/hidden or Calibrate was left/);ends(s.sent);}
  {let up=true;const s=stiffRun([1,1,1,1],{},{wrap:(l,sent)=>({...atHigh(()=>{up=false;})(l,sent),running:()=>up})}),r=await s.run.go();assert.match(r.text,/the link to Torque Debug dropped/);ends(s.sent);}
  {const was=I.LIMITS.runS;try{const s=stiffRun([1,1,1,1],{},{wrap:atHigh(()=>{I.LIMITS.runS=0;})}),r=await s.run.go();assert.match(r.text,/the run took too long/);ends(s.sent);}finally{I.LIMITS.runS=was;}}
  // A stiff tank that breaks free and spins: stopped by the turn-rate cap.
  {const sim=tank([1,1,1,1],{gain:20,friction:[.55,.55,.55,.55]}),sent=[];const r=await I.createRun({link:{...sim.link,send:l=>{sent.push(l);sim.link.send(l);}},clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu'),kind:'tank'}).go();
    assert.match(r.text,/turned faster than 200° a second/);ends(sent);}
  // The IMU creeping away once high power is on: stopped by the turned-too-far limit.
  {let creep=null;const s=stiffRun([1,1,1,1],{yaw:(()=>{const read=I.yawReader('hub','imu');return (v,t)=>{const y=read(v,t);return y===null?null:y+(creep===null?0:90*(t-creep));};})()},
      {wrap:(link,sent)=>({...link,send:l=>{link.send(l);if(creep===null&&l.startsWith('M\t')&&Math.abs(Number(l.split('\t')[2]))>=.5)creep=s.sim.clock.now();}})});
    const r=await s.run.go();assert.match(r.text,/turned too far from where it started/);ends(s.sent);}});

test('wheels that turn while the IMU’s heading stands still: the run blames the IMU, not the battery or the floor',async()=>{
  const sim=mecanum([1,1,1,1],{seed:5,drift:0,noise:.02}),r0=I.createRun;const frozen={...sim.link,values:()=>({...sim.link.values(),'i:imu:yaw':0.01*Math.sin(sim.clock.now()*7)})};
  const r=await r0({link:frozen,clock:sim.clock,names:NAMES,yaw:I.yawReader('hub','imu',{axis:'Z',sign:1}),kind:'mecanum'}).go();
  assert.equal(r.ok,false);assert.match(r.text,/^The wheels turned in the test pulses, but the IMU’s heading did not change\./);
  assert.ok(r.rows.every(x=>x.travel.filter(t=>t>=I.LIMITS.encTicks).length>=2),'every pulse turned at least two wheels');});
