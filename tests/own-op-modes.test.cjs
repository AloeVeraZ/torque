'use strict';
const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs');
// Torque's own op modes (Torque Debug, the Servo Test) are ordinary TeleOps named Torque_<day>_<Job>, on while a page needs
// them and switched off with @Disabled once nothing does (src/robot-link.cjs ownSource, switchOff; src/own-switch.cjs).
// The virtual-robot test needs a second loopback address (127.0.0.N), as the other virtual-robot tests do.
const {test}=require('node:test'),assert=require('node:assert/strict'),net=require('node:net');
const L=require('../src/robot-link.cjs'),{OwnSwitch}=require('../src/own-switch.cjs'),{opModesIn,onBotCompile}=require('../tools/ftc-sim.cjs'),Own=require('../ui/ftc/torque-own.js');
const DAY=new Date(2026,11,1,18,30);

test('each is named for the day it goes on and its job',()=>{
  assert.equal(L.ownName('debug',DAY),'Torque_2026-12-01_Debug');assert.equal(L.ownName('servo',DAY),'Torque_2026-12-01_ServoTest');
  assert.equal(L.ownName('debug',new Date(2027,0,2,0,5)),'Torque_2027-01-02_Debug','month and day have two digits');
  assert.equal(L.ownName('debug','2026-11-30'),'Torque_2026-11-30_Debug','a day already written stays');
  assert.equal(L.debugName(DAY),'Torque_2026-12-01_Debug');assert.equal(L.servoTestName(DAY),'Torque_2026-12-01_ServoTest');
  for(const kind of ['debug','servo'])assert.equal(Own.kind(L.ownName(kind,DAY)),kind,'Drive leaves it out of its list');
});

test('on and off, each is one public top-level class with its imports, as OnBot Java builds it',t=>{
  for(const kind of ['debug','servo']){const {cls}=L.OWN[kind];
    for(const off of [false,true]){const s=L.ownSource(kind,{at:DAY,off}),code=s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g,'');
      assert.deepEqual([...code.matchAll(/^public\s+(?:final\s+|abstract\s+)*(?:class|interface|enum)\s+(\w+)/gm)].map(m=>m[1]),[cls],`${kind} ${off?'off':'on'}: one public class`);
      assert.doesNotMatch(code,/^package /m);assert.match(s,/^import com\.qualcomm\.robotcore\.eventloop\.opmode\.TeleOp;$/m);
      assert.equal(/^import com\.qualcomm\.robotcore\.eventloop\.opmode\.Disabled;$/m.test(s),off,'the Disabled import only when off');
      assert.ok(code.indexOf('import ')<code.indexOf('@TeleOp'),'imports before the class');
      assert.equal(L.isOff(s),off);assert.equal(L.opModeNameIn(s),L.ownName(kind,DAY));assert.ok(L.ownFile(kind,s));
      assert.doesNotMatch(s,/OpModeRegistrar|OpModeMeta|\$Torque\$/,'nothing of the hidden copy');
      // As the robot lists them after a build: on, a TeleOp in group Torque; off, nothing.
      assert.deepEqual(opModesIn({a:s}),off?[]:[{flavor:'TELEOP',group:'Torque',name:L.ownName(kind,DAY),source:'ONBOTJAVA'}]);}}
  const compile=onBotCompile();if(!compile){t.skip('the simulator’s Java is not built');return;}
  for(const off of [false,true])assert.deepEqual(compile({'/src/TorqueDebug.java':L.debugSource({at:DAY,off}),'/src/TorqueServoTest.java':L.servoTestSource({at:DAY,off})}),[],off?'off':'on');
});

test('a team file of the same name is not Torque\'s own',()=>{
  assert.ok(!L.ownFile('debug','@TeleOp(name = "Mine", group = "Team")\npublic class TorqueDebug extends LinearOpMode {}'));
  assert.ok(!L.ownFile('debug',null));
  assert.ok(L.ownFile('debug','@TeleOp(name = "TorqueDebug-18.11-10-30-26", group = "Torque")\npublic class TorqueDebug extends LinearOpMode {}'),'an older visible copy');
  assert.ok(L.ownFile('debug','// Torque manages this file\npublic class TorqueDebug extends LinearOpMode {\n manager.register(new OpModeMeta.Builder().setName("$Torque$Debug$").setGroup("Torque").build(), TorqueDebug.class);'),'an old hidden copy');
});

// A robot's OnBot Java as send() and switchOff() use it. A team file holding BROKEN does not build.
function onBot(files={},{status={completed:true,successful:true,startTimestamp:1,running:false}}={}){const now={...files},log=[];
  const client={host:'192.168.43.1',read:async f=>Object.hasOwn(now,f)?now[f]:null,remove:async f=>{log.push(['remove',f]);delete now[f];},save:async(f,t)=>{log.push(['save',f]);now[f]=t;},
    available:async()=>status,build:async()=>{log.push(['build']);const bad=Object.keys(now).filter(f=>/BROKEN/.test(now[f]));return {built:!bad.length,log:'',errors:bad.map(f=>({file:f,line:3,message:"';' expected"}))};}};
  return {now,log,client};}

test('switching off sends the same file with @Disabled, keeps its day, and builds',async()=>{
  const r=onBot({[L.DEBUG_FILE]:L.debugSource({at:'2026-11-29'}),'TeamAuto.java':'class TeamAuto {}'});let idled=0;
  assert.deepEqual(await L.switchOff('h','debug',{client:r.client,idle:async()=>{idled++;}}),{changed:true,built:true});
  assert.equal(r.now[L.DEBUG_FILE],L.debugSource({at:'2026-11-29',off:true}));assert.equal(idled,1,'the robot is made idle first');
  assert.deepEqual(r.log,[['save',L.DEBUG_FILE],['build']],'nothing else is written or removed');assert.equal(r.now['TeamAuto.java'],'class TeamAuto {}');
  // Already off: nothing is written or built.
  r.log.length=0;assert.deepEqual(await L.switchOff('h','debug',{client:r.client}),{changed:false,built:true});assert.deepEqual(r.log,[]);
  // The Servo Test the same way.
  const s=onBot({[L.SERVO_TEST_FILE]:L.servoTestSource({at:DAY})});await L.switchOff('h','servo',{client:s.client});assert.equal(s.now[L.SERVO_TEST_FILE],L.servoTestSource({at:DAY,off:true}));
});

test('installing Torque Debug preserves a team file with the same filename',async()=>{
  const theirs='public class TorqueDebug extends LinearOpMode {}';
  const robot=onBot({[L.DEBUG_FILE]:theirs});
  await assert.rejects(L.send('h',{[L.DEBUG_FILE]:L.debugSource()},{client:robot.client,fix:false}),/unrecognized team file/);
  assert.equal(robot.now[L.DEBUG_FILE],theirs);assert.deepEqual(robot.log,[]);
});

test('switching off leaves alone what is not Torque\'s, and what has nothing on the robot',async()=>{
  const theirs='@TeleOp(name = "Mine", group = "Team")\npublic class TorqueDebug extends LinearOpMode {}';
  for(const files of [{},{[L.DEBUG_FILE]:theirs}]){const r=onBot(files);assert.deepEqual(await L.switchOff('h','debug',{client:r.client,idle:()=>assert.fail('not reached')}),{changed:false,built:true});assert.deepEqual(r.log,[]);}
  // An older copy (a time in its name, or the old hidden one) is Torque's and goes off as today's file.
  const old=onBot({[L.DEBUG_FILE]:'// Torque manages this file\n@TeleOp(name = "TorqueDebug-18.11-10-30-26", group = "Torque")\npublic class TorqueDebug extends LinearOpMode {}'});
  await L.switchOff('h','debug',{client:old.client});assert.ok(L.isOff(old.now[L.DEBUG_FILE]));assert.match(old.now[L.DEBUG_FILE],/@TeleOp\(name = "Torque_\d{4}-\d\d-\d\d_Debug"/);
});

test('switching off writes nothing when the robot is busy, and says when it could not build',async()=>{
  const on={[L.DEBUG_FILE]:L.debugSource({at:DAY})};
  // A team op mode runs, or another Driver Station has the robot: idle throws, and nothing is written.
  const r=onBot(on);await assert.rejects(L.switchOff('h','debug',{client:r.client,idle:async()=>{throw Error('“Red auto” is running on the robot. Stop it first.');}}),/Red auto/);assert.deepEqual(r.log,[]);
  // A build already running (someone pressed Build in OnBot Java).
  const b=onBot(on,{status:{completed:false,running:true,successful:false,startTimestamp:5}});await assert.rejects(L.switchOff('h','debug',{client:b.client}),/build is running/);assert.deepEqual(b.log,[]);
  // Needed again before anything was written.
  const n=onBot(on);await assert.rejects(L.switchOff('h','debug',{client:n.client,still:()=>false}),/needs it again/);assert.deepEqual(n.log,[]);
  // A team file that does not build: the file is off, but the robot still lists the last build's copy, so it is tried again.
  const t=onBot({...on,'TeamAuto.java':'BROKEN'});await assert.rejects(L.switchOff('h','debug',{client:t.client}),/did not build: Your file TeamAuto\.java/);assert.ok(L.isOff(t.now[L.DEBUG_FILE]));
  const failed=onBot({[L.DEBUG_FILE]:L.debugSource({at:DAY,off:true})},{status:{completed:true,running:false,successful:false,startTimestamp:9}});
  assert.equal((await L.switchOff('h','debug',{client:failed.client})).changed,true,'off in the file, but its last build failed: built again');
});

test('a current, enabled Torque Debug keeps its installed date; Servo Test follows the current day',async()=>{
  const at=DAY;L.retiredSeen.clear();
  for(const [text,want] of [[L.debugSource({at}),true],[L.debugSource({at,off:true}),false],[L.debugSource({at:'2026-11-30'}),true],[null,false]]){
    const r=onBot(text===null?{}:{[L.DEBUG_FILE]:text});L.retiredSeen.add(r.client.host);assert.equal((await L.debugCurrent('h',{client:r.client,at})).current,want);}
  assert.equal(await L.servoTestCurrent('h',{client:onBot({[L.SERVO_TEST_FILE]:L.servoTestSource({at})}).client,at}),true);
  assert.equal(await L.servoTestCurrent('h',{client:onBot({[L.SERVO_TEST_FILE]:L.servoTestSource({at,off:true})}).client,at}),false);
  assert.equal(await L.servoTestCurrent('h',{client:onBot({[L.SERVO_TEST_FILE]:L.servoTestSource({at:'2026-11-30'})}).client,at}),false);
  L.retiredSeen.clear();
});

// ---- when (src/own-switch.cjs), on a clock the test moves by hand --------------------------------------------------------
function clock(){let now=0,id=0;const timers=new Map();
  return {setTimer:(fn,ms)=>{const t=++id;timers.set(t,{fn,at:now+ms});return t;},clearTimer:t=>timers.delete(t),
    async tick(ms){const end=now+ms;for(;;){const next=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;timers.delete(next[0]);now=next[1].at;next[1].fn();await new Promise(r=>setImmediate(r));}now=end;await new Promise(r=>setImmediate(r));},
    count:()=>timers.size};}
function harness(opts={}){const c=clock(),offs=[],state={needed:{debug:false,servo:false},busy:false,fail:0};
  const s=new OwnSwitch({grace:30000,retry:5000,later:60000,tries:3,setTimer:c.setTimer,clearTimer:c.clearTimer,needed:k=>state.needed[k],busy:()=>state.busy,
    off:async(host,kind,{still})=>{offs.push(`${kind} ${host}`);if(state.fail>0){state.fail--;throw Error('no');}if(!still())throw Error('needed');return {changed:true};},...opts});
  return {s,c,offs,state};}

test('with no timers passed in, it never calls the browser’s own as its methods, which Chrome refuses',async t=>{
  const real={setTimeout,clearTimeout},offs=[];t.after(()=>Object.assign(globalThis,real));
  for(const name of Object.keys(real))globalThis[name]=function(...args){if(this instanceof OwnSwitch)throw TypeError('Illegal invocation');return real[name](...args);};
  const s=new OwnSwitch({grace:1,off:async(host,kind)=>{offs.push(`${kind} ${host}`);}});
  s.connected('usb');assert.equal(s.pending('servo'),true);s.use('servo','usb');assert.equal(s.pending('servo'),false);
  await new Promise(r=>real.setTimeout(r,30));assert.deepEqual(offs,['debug usb']);
});

test('it goes off after the grace period, and not when used again within it',async()=>{
  const {s,c,offs}=harness();
  s.use('debug','usb');s.release('debug');await c.tick(29000);assert.deepEqual(offs,[],'not yet');
  s.use('debug','usb');await c.tick(60000);assert.deepEqual(offs,[],'back within 30 s: nothing builds either way');
  s.release('debug');await c.tick(30000);assert.deepEqual(offs,['debug usb']);
  await c.tick(120000);assert.deepEqual(offs,['debug usb'],'once');
});

test('never while a page needs it, and only once nothing does',async()=>{
  const {s,c,offs,state}=harness();
  state.needed.debug=true;s.use('debug','192.168.43.1');s.release('debug');await c.tick(60000);assert.deepEqual(offs,[],'a run ended, but the page still shows');
  state.needed.debug=false;s.release('debug');await c.tick(30000);assert.deepEqual(offs,['debug 192.168.43.1'],'the page was left');
  // Needed again while it is being switched off: still() says so, and that is no failure to try again.
  state.needed.servo=false;const h=harness({off:async()=>{h.state.needed.servo=true;throw Error('Torque needs it again.');}});h.s.release('servo','usb');await h.c.tick(30000);
  h.state.needed.servo=false;await h.c.tick(600000);assert.equal(h.c.count(),0,'nothing waits until it is released again');
});

test('it waits for any other send or build, and runs one at a time',async()=>{
  const {s,c,offs,state}=harness();
  state.busy=true;s.release('debug','usb');s.release('servo','usb');await c.tick(30000);assert.deepEqual(offs,[]);
  await c.tick(20000);assert.deepEqual(offs,[],'still busy: it keeps waiting');
  state.busy=false;await c.tick(5000);assert.deepEqual(offs.sort(),['debug usb','servo usb']);
  // One at a time: a second that comes due while the first runs waits for it.
  let release;const order=[];const h=harness({off:async(host,kind)=>{order.push(`start ${kind}`);if(kind==='debug')await new Promise(r=>{release=r;});order.push(`end ${kind}`);return {};}});
  h.s.release('debug','usb');await h.c.tick(30000);h.s.release('servo','usb');await h.c.tick(30000);assert.deepEqual(order,['start debug']);
  const idle=h.s.idle();release();await idle;await h.c.tick(5000);assert.deepEqual(order,['start debug','end debug','start servo','end servo']);
});

test('unplugged, it waits for the robot; plugged in again, what was left on goes off',async()=>{
  const {s,c,offs,state}=harness();
  s.use('debug','usb');s.release('debug');s.unplugged('usb');await c.tick(120000);assert.deepEqual(offs,[],'nothing to reach');
  s.connected('usb');await c.tick(30000);assert.deepEqual(offs.sort(),['debug usb','servo usb'],'each is looked at (switchOff writes nothing for one that is already off)');
  // Plugged in on a page that needs it: only what it does not need goes off.
  offs.length=0;state.needed.debug=true;s.connected('usb');await c.tick(30000);assert.deepEqual(offs,['servo usb']);
});

test('one left on by an earlier visit goes off when the page that needs it is left, and a robot in use is not mixed up with one just reached',async()=>{
  const {s,c,offs,state}=harness();
  state.needed.debug=state.needed.servo=true;s.use('debug','192.168.43.1');s.connected('usb');await c.tick(60000);assert.deepEqual(offs,[],'the page still shows');
  state.needed.debug=state.needed.servo=false;s.release('servo');s.release('debug');await c.tick(30000);await c.tick(5000);assert.deepEqual(offs,['servo usb','debug 192.168.43.1']);
});

test('a switch-off that fails is tried again a few times, then on the next connection',async()=>{
  const {s,c,offs,state}=harness();
  state.fail=5;s.release('debug','usb');await c.tick(30000);assert.equal(offs.length,1);
  await c.tick(60000);await c.tick(60000);assert.equal(offs.length,3,'three tries');
  await c.tick(600000);assert.equal(offs.length,3,'then it waits');
  s.connected('usb');await c.tick(30000);assert.equal(offs.filter(o=>o==='debug usb').length,4,'the next connection tries again');
});

// On a virtual robot: today's copy is listed and runs as any TeleOp does; switched off, the robot lists none of Torque's.
test('on a robot, today\'s Torque Debug runs as a listed TeleOp, and once off it is not listed',async t=>{
  const address='127.0.0.58',port=20888;let robot;try{robot=await startUdpRobot({address});}catch(e){t.skip('loopback unavailable: '+e.message);return;}t.after(()=>robot.close());
  const base=robot.sim.opModes;robot.sim.opModes=[...base,...opModesIn({a:L.debugSource({at:DAY})})];
  const server=net.createServer(s=>{s.on('error',()=>{});if(robot.sim.opState!=='running'){s.destroy();return;}s.resume();s.write('{"cameras":[]}\n{"t":1}\n');});await new Promise(r=>server.listen(port,robot.tcpAddress,r));t.after(()=>new Promise(r=>server.close(r)));
  let frame=null;const d=L.runDebug(address,{opMode:L.debugName(DAY),onFrame:f=>{frame=f;},connect:{host:robot.tcpAddress,port}});
  for(const end=Date.now()+15000;Date.now()<end&&!frame;)await new Promise(r=>setTimeout(r,50));
  try{assert.deepEqual(frame,{t:1});assert.equal(robot.sim.opMode,'Torque_2026-12-01_Debug');assert.deepEqual(Own.listed(robot.sim.opModes).filter(m=>/^Torque_/.test(m.name)),[],'Drive still leaves it out');}
  finally{d.stop();await d.ended.catch(()=>{});}
  assert.deepEqual(opModesIn({a:L.debugSource({at:DAY,off:true}),b:L.servoTestSource({at:DAY,off:true})}),[]);
});
