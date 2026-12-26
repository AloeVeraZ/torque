'use strict';
// Servo Test: its own op mode (src/onbot/TorqueServoTest.java), separate from Torque Debug, and the plan Torque writes for it.
const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../src/robot-link.cjs'),{onBotCompile}=require('../tools/ftc-sim.cjs');

test('the Servo Test op mode compiles on SDK 12.0, has no package and shares nothing with Torque Debug',t=>{
  const day=new Date(2026,11,1),src=L.servoTestSource({at:day}),off=L.servoTestSource({at:day,off:true});
  assert.doesNotMatch(src,/^\s*package\s/m,'no package: Sinister crashes on OnBot classes in one');
  assert.match(src,/^@TeleOp\(name = "Torque_2026-12-01_ServoTest", group = "Torque"\)$/m,'a TeleOp named for the day');assert.doesNotMatch(src,/^\s*@Disabled/m);
  assert.match(off,/^@Disabled\n@TeleOp\(name = "Torque_2026-12-01_ServoTest", group = "Torque"\)$/m,'off: the same with @Disabled');
  assert.doesNotMatch(src,/TorqueDebug|ServerSocket|Socket\b/,'no network port, nothing of Torque Debug');
  assert.doesNotMatch(L.debugSource(),/LynxGetServo|"H"/,'Torque Debug has no servo-test command');
  const compile=onBotCompile();if(!compile){t.skip('the simulator’s Java is not built');return;}
  assert.deepEqual(compile({'/src/TorqueServoTest.java':src}),[]);assert.deepEqual(compile({'/src/TorqueServoTest.java':off}),[],'switched off too');
  assert.deepEqual(compile({'/src/TorqueServoTest.java':src,'/src/TorqueDebug.java':L.debugSource()}),[],'both build together');
  assert.deepEqual(compile({'/src/TorqueServoTest.java':off,'/src/TorqueDebug.java':L.debugSource({off:true})}),[],'both build together switched off');
});
test('the plan is numbers only, checked before it goes to the robot',()=>{
  assert.equal(L.servoPlanText({port:0,enable:true,steps:[{us:1500,ms:1500},{us:500,ms:2000},{us:2500,ms:2000}]}),'hub 0\nport 0\nenable 1\n1500 1500\n500 2000\n2500 2000\n');
  assert.equal(L.servoPlanText({port:3,enable:false,steps:[{us:1700,ms:500}]}),'hub 0\nport 3\nenable 0\n1700 500\n','write-only: the port stays off');
  assert.throws(()=>L.servoPlanText({steps:[{us:3000,ms:100}]}),/500 to 2500 µs/);assert.throws(()=>L.servoPlanText({steps:[{us:1500,ms:20000}]}),/0\.02 to 10 s/);
  assert.throws(()=>L.servoPlanText({port:6,steps:[{us:1500,ms:100}]}),/port must be 0 to 5/);assert.throws(()=>L.servoPlanText({steps:[]}),/1 to 12 steps/);
  assert.throws(()=>L.servoPlanText({steps:[{us:'1500; rm -rf /',ms:100}]}),/500 to 2500/,'nothing but numbers reaches the shell');
  assert.throws(()=>L.servoPlanText({hub:'2; reboot',live:true,us:1500,seq:1}),/Which hub/);
});
test('the plan is written to the robot over USB, where the op mode reads it',async()=>{
  const calls=[],run=(file,args,opts,cb)=>{calls.push(args);const out=args[0]==='devices'?'List of devices attached\nABC123\tdevice product:ch_v1_box model:Control_Hub_v1_0\n':'';cb(null,out,'');};
  const text=await L.servoPlan({port:0,steps:[{us:1500,ms:100}]},{run}).catch(e=>e);
  const shell=calls.find(a=>a.includes('shell')&&a.some(x=>/servo-test\.txt/.test(x)));
  if(text instanceof Error){assert.ok(shell,`it reached the shell before: ${text.message}`);return;}
  assert.ok(shell,'an adb shell writes it');
  assert.ok(shell.at(-1).endsWith(`> ${L.SERVO_PLAN}.tmp && mv -f ${L.SERVO_PLAN}.tmp ${L.SERVO_PLAN}`),'written beside it, then renamed over it: never seen half written');
  assert.ok(shell.at(-1).includes(String.raw`printf 'hub 0\nport 0\nenable 1\n1500 100\n'`));
});
test('live: the hub, the pulse now and a count the op mode watches, 0 to 2500 µs',()=>{
  assert.equal(L.servoPlanText({port:0,live:true,us:1500,seq:4}),'hub 0\nport 0\nenable 1\nlive 1\nseq 4\nus 1500\n');
  assert.equal(L.servoPlanText({live:true,us:0,seq:1}),'hub 0\nport 0\nenable 1\nlive 1\nseq 1\nus 0\n','0 is no pulse');
  assert.equal(L.servoPlanText({hub:2,port:1,live:true,us:1500,seq:1}),'hub 2\nport 1\nenable 1\nlive 1\nseq 1\nus 1500\n','an Expansion Hub by its address');
  assert.throws(()=>L.servoPlanText({live:true,us:2600,seq:1}),/0 to 2500 µs/);
  const src=L.servoTestSource();
  assert.match(src,/TORQUE_GONE_MS = 3000/,'the op mode turns the port off when Torque goes quiet');
  assert.match(src,/next\.live && !next\.seq\.isEmpty\(\) && next\.hasUs/,'a plan caught half written is skipped');
  assert.match(src,/h\.getModuleAddress\(\) == plan\.hub/,'it finds an Expansion Hub by its address');
});

// Started by hand from a Driver Station (it is listed like any TeleOp), with whatever plan the last test left on the robot.
test('a plan left on the robot is never played: a live one waits for Torque’s count to move, a list of steps is taken off as it starts',()=>{
  const src=L.servoTestSource();
  assert.match(src,/long heard = nowMs\(\) - TORQUE_GONE_MS - 1;/,'live: gone until the count first changes');
  // The hub's clock can be set while a test runs, so no wait may go by it: set back, a servo would stay powered with Torque gone.
  assert.doesNotMatch(src,/currentTimeMillis/);assert.match(src,/static long nowMs\(\) \{ return System\.nanoTime\(\) \/ 1_000_000; \}/);
  assert.match(src,/if \(!plan\.live\) new File\(PLAN\)\.delete\(\);/,'steps: played once');
  assert.ok(src.indexOf('new File(PLAN).delete()')>src.indexOf('waitForStart();'),'only at START: an INIT asked again still finds the plan');
  // STOP interrupts the op mode's thread: the port is still turned off.
  assert.match(src,/boolean interrupted = Thread\.interrupted\(\);[\s\S]*LynxSetServoEnableCommand\(hub, port, false\)\.send\(\); break;[\s\S]*catch \(InterruptedException e\)[\s\S]*Thread\.currentThread\(\)\.interrupt\(\);/);
});
test('the page says why the Servo Test cannot start when this browser cannot use USB',()=>{
  const els={},el=id=>els[id]||=({id,dataset:{},style:{setProperty(){}},classList:{},value:'1500',innerHTML:'',textContent:'',setAttribute(){},addEventListener(){}});
  const root={querySelector:s=>el(s.slice(1)),querySelectorAll:()=>[],addEventListener(){},innerHTML:''};
  global.window=global;global.document={addEventListener(){}};delete require.cache[require.resolve('../ui/servo-test.js')];require('../ui/servo-test.js');
  const sent=[],cant='The Servo Test goes over the USB cable, and this browser can’t use USB.',hub={onUsb:true,cant};
  window.DeckServoTest.install(root,{robotLink:async(...a)=>{sent.push(a);return [];}},{hub:()=>hub});
  assert.match(els['servo-test-banner'].innerHTML,/this browser can’t use USB/,'the banner leads with the sentence');assert.equal(els['servo-test-banner'].dataset.tone,'warn');assert.equal(els['servo-test-go'].hidden,true,'no button');
  assert.deepEqual(sent,[],'nothing went to the robot');
  hub.cant=null;hub.onUsb=false;window.DeckServoTest.shown(true);window.DeckServoTest.shown(false);assert.match(els['servo-test-banner'].innerHTML,/Plug in a Control Hub/,'the plug-in line returns when the browser can');
});
test('the website’s Servo Test offers Connect USB with no hub in; the desktop does not',()=>{
  const els={},el=id=>els[id]||=({id,dataset:{},style:{setProperty(){}},classList:{},value:'1500',innerHTML:'',textContent:'',setAttribute(){},addEventListener(){}});
  let click,box={querySelector:s=>el(s.slice(1)),querySelectorAll:()=>[],addEventListener(t,f){if(t==='click')click=f;},innerHTML:''};
  global.window=global;global.document={addEventListener(){}};delete require.cache[require.resolve('../ui/servo-test.js')];require('../ui/servo-test.js');
  let n=0;const sent=[],hub={onUsb:false,connect:()=>n++};
  window.DeckServoTest.install(box,{robotLink:async(...a)=>{sent.push(a);return [];}},{hub:()=>hub});
  assert.equal(els['servo-test-go'].hidden,false);assert.equal(els['servo-test-go'].textContent,'Connect USB');assert.equal(els['servo-test-go'].className,'primary');assert.match(els['servo-test-banner'].innerHTML,/then press Connect USB/);
  click({target:{closest:()=>({dataset:{st:'connect'}})}});assert.equal(n,1);assert.deepEqual(sent,[]);
  hub.connect=null;window.DeckServoTest.shown(true);window.DeckServoTest.shown(false);assert.equal(els['servo-test-go'].hidden,true);assert.doesNotMatch(els['servo-test-banner'].innerHTML,/Connect USB/);
});
test('a list of hubs that could not be read never moves the pick to another hub, so a preset moves no other servo',async t=>{
  const els={},el=id=>els[id]||=({id,dataset:{},style:{setProperty(){}},classList:{},value:'1500',innerHTML:'',textContent:'',setAttribute(){},addEventListener(){}});
  let click,answer=()=>[{address:173,parent:true},{address:2,parent:false}];const box={querySelector:s=>el(s.slice(1)),querySelectorAll:()=>[],addEventListener(k,f){if(k==='click')click=f;},innerHTML:''},sent=[];
  global.window=global;global.document={addEventListener(){}};delete require.cache[require.resolve('../ui/servo-test.js')];require('../ui/servo-test.js');
  window.DeckServoTest.install(box,{robotLink:async(...a)=>{sent.push(a);return a[0]==='servo-test-hubs'?answer():{};}},{hub:()=>({onUsb:true})});
  t.after(()=>window.DeckServoTest.shown(false));
  const read=async()=>{window.DeckServoTest.shown(false);window.DeckServoTest.shown(true);await new Promise(r=>setTimeout(r,20));},press=d=>click({target:{closest:()=>({dataset:d})}});
  await read();press({st:'hub',v:'2'});
  for(const bad of [()=>{throw Error('starting');},()=>[]]){answer=bad;await read();}
  press({st:'preset',us:'1500'});await new Promise(r=>setTimeout(r,20));
  assert.equal(sent.find(a=>a[0]==='servo-test-start')?.[1].hub,2,JSON.stringify(sent));});
