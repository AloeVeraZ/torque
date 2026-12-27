'use strict';
require('./no-robot.cjs');
// web/servo.js answers the website's servo-test-* actions as src/main.cjs does: over the cable only, from Setup only, one test at a
// time, built only when the robot's copy is not today's, a keep-alive every second that never overlaps, the hub held until the test
// ends, and the Servo Test switched off once nothing needs it, never while a test runs or Setup shows. Driven with a fake robot.
const {test,mock}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  const wire={name:'wire',setup(b){b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:'module.exports={rcHubs:async c=>c.hubs}'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/servo.js')],bundle:true,write:false,format:'iife',
    globalName:'srv',platform:'browser',target:'es2022',plugins:[wire]}).then(r=>r.outputFiles[0].text);
}
const servoTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);
// Settles promises without timers, so it works under mock.timers too.
const flush=async(n=20)=>{for(let i=0;i<n;i++)await new Promise(r=>setImmediate(r));};
const START={host:'usb',hub:0,port:1,enable:true,live:true,us:1500};

// A fake robot behind web/own.js, and web/runtime.js's over/hold/page and the rest, recording what the module does.
async function setup({page='setup',current=true,built=true,slowPlans=false,slowOff}={}){
  const {servoActions}=new Function(await bundle()+';return srv;')();
  const log=[],events=[],plans=[],tests=[],kept=[],state={page,busy:false,working:false,open:true};let holds=0,released=0,writing=0,most=0;
  const c={kind:'usb',host:'usb',serial:'HUB1',hubs:[{moduleAddress:173,name:'Control Hub',parentSerial:'(embedded)',firmwareVersion:'1.8.2'},{moduleAddress:2,name:'Expansion Hub 2',parentSerial:'DQ1',firmwareVersion:'1.8.2'}]};
  const own={SERVO_TEST_FILE:'TorqueServoTest.java',servoTestName:()=>'Torque_2026-12-19_ServoTest',servoTestSource:()=>'servo source',buildProblem:e=>'problem: '+e,
    servoPlanText:p=>{if(p.port>5)throw Error('The servo port must be 0 to 5.');},
    servoTestCurrent:async()=>{log.push('current');return current;},
    send:async(_c,files,o)=>{log.push(['send',Object.keys(files)]);await o.backup('TorqueServoTest.java','old');return built?{built:true}:{built:false,errors:['x'],problem:'problem: x'};},
    servoPlan:(_c,plan)=>{writing++;most=Math.max(most,writing);let done;const p=new Promise(r=>{done=()=>{writing--;r();};});plans.push({...plan,done});if(!slowPlans)done();return p;},
    runServoTest(_c,options){let end;const t={options,ended:new Promise((ok,fail)=>{end={ok,fail};}),stop:why=>{t.stopped=why??'stopped';end.ok(t.stopped);},end};tests.push(t);return t;},
    debugIdle:async()=>{log.push('debugIdle');return true;},
    switchOff:async(_c,kind,o)=>{log.push(['switchOff',kind]);await o.idle();await slowOff;return {changed:true};}};
  const hold=async task=>{holds++;try{return await task();}finally{holds--;}};
  const m=servoActions({own,hold,page:()=>state.page,emit:e=>events.push(e),
    over:(host,data,task)=>{log.push(['over',host,data?.noStart===true,data?.pressed]);return hold(()=>task(c));},
    giveWay:async a=>{log.push(['giveWay',a]);},settle:async()=>{log.push('settle');},busy:()=>state.busy,working:()=>state.working,
    open:()=>state.open?c:null,keep:async(robot,name,text)=>{kept.push({robot,name,text});return name;},released:()=>{released++;}});
  return {m,c,log,events,plans,tests,kept,state,holds:()=>holds,released:()=>released,most:()=>most};
}
const ended=events=>events.filter(e=>'ended' in e||'error' in e);

servoTest('a start goes through the gate, stages as the desktop, runs live and holds the hub until it ends',async()=>{
  const t=await setup(),{m}=t;
  assert.ok(m.handles('servo-test-start')&&m.handles('servo-test-hubs')&&!m.handles('debug-start'));
  assert.equal(await m.run('servo-test-start',START),true);assert.ok(m.active());
  assert.deepEqual(t.log.slice(0,4),[['giveWay','servo-test-start'],'settle',['over','usb',false,undefined],'current']);
  assert.deepEqual(t.events.map(e=>e.stage),['connecting','plan','starting']);
  assert.deepEqual(t.plans.map(p=>[p.seq,p.us,p.port,p.live]),[[0,1500,1,true],[1,1500,1,true]]);
  const s=t.tests[0];assert.equal(s.options.live,true);assert.equal(s.options.steps,0);assert.equal(s.options.opMode,'Torque_2026-12-19_ServoTest');
  s.options.onUpdate({state:'running'});assert.deepEqual(t.events.at(-1),{update:{state:'running'}});
  assert.equal(t.holds(),1,'the hub stays held while it runs');
  assert.equal(await m.run('servo-test-stop'),true);await flush();
  assert.equal(s.stopped,'stopped');assert.deepEqual(ended(t.events),[{ended:'stopped'}]);assert.equal(t.holds(),0);assert.ok(!m.active());
  assert.equal(await m.run('servo-test-set',{us:1200}),false,'nothing live any more');
});
servoTest('a start is refused off Setup, over Wi-Fi, while one runs and while the robot is busy, before anything reaches the robot',async()=>{
  const t=await setup({page:'drive'}),{m}=t;
  await assert.rejects(m.run('servo-test-start',START),e=>e.message==='Open Setup → Servo Test first.');
  t.state.page='setup';
  await assert.rejects(m.run('servo-test-start',{...START,host:'192.168.43.1'}),e=>e.message==='The Servo Test runs over the USB cable only.');
  t.state.busy=true;await assert.rejects(m.run('servo-test-start',START),e=>e.message==='The robot is busy. Wait for the current operation to finish.');
  assert.deepEqual(t.log,[]);assert.equal(t.plans.length,0);
  t.state.busy=false;await m.run('servo-test-start',START);
  await assert.rejects(m.run('servo-test-start',START),e=>e.message==='A Servo Test is already running.');assert.equal(t.tests.length,1);
  await m.stop();
});
servoTest('a bad plan is refused before anything is written',async()=>{
  const t=await setup();
  await assert.rejects(t.m.run('servo-test-start',{...START,port:7}),/The servo port must be 0 to 5\./);
  assert.deepEqual(t.log,[]);assert.equal(t.plans.length,0);assert.ok(!t.m.active());
});
servoTest('it builds only when the robot’s copy is not today’s, keeping the copy it replaces',async()=>{
  const now=await setup();await now.m.run('servo-test-start',START);
  assert.ok(!now.log.some(x=>x[0]==='send'));assert.ok(!now.events.some(e=>e.stage==='building'));await now.m.stop();
  const old=await setup({current:false});await old.m.run('servo-test-start',START);
  assert.deepEqual(old.log.find(x=>x[0]==='send'),['send',['TorqueServoTest.java']]);assert.deepEqual(old.kept,[{robot:'HUB1',name:'TorqueServoTest.java',text:'old'}]);
  assert.deepEqual(old.events.map(e=>e.stage).filter(Boolean),['connecting','building','plan','starting']);await old.m.stop();
});
servoTest('a failed build reports the build problem, starts nothing and lets the switch-off wait for its turn',async()=>{
  const t=await setup({current:false,built:false});
  await assert.rejects(t.m.run('servo-test-start',START),e=>e.message==='problem: x');
  assert.equal(t.tests.length,0);assert.equal(t.plans.length,0);assert.ok(!t.m.active());assert.ok(t.m.pending(),'released: it goes off after the grace period');assert.equal(t.holds(),0);
});
servoTest('Setup left before the op mode starts: nothing runs, and the page hears why',async()=>{
  const t=await setup();t.state.page='setup';
  const go=t.m.run('servo-test-start',START);t.state.page='drive';
  await assert.rejects(go,e=>e.message==='Torque left this page before the test started.');assert.equal(t.tests.length,0);assert.equal(t.plans.length,1);assert.ok(!t.m.active());
});
servoTest('a Stop while the test starts cancels it before the op mode runs, and the page hears the port is off',async()=>{
  const t=await setup({slowPlans:true}),{m}=t;
  const go=m.run('servo-test-start',START);await flush();assert.equal(t.plans.length,1);
  assert.equal(await m.run('servo-test-stop'),true);t.plans[0].done();
  await assert.rejects(go,e=>e.message==='The servo port is off.');
  assert.equal(t.tests.length,0);assert.ok(!m.active());assert.ok(m.pending(),'released: it goes off after the grace period');assert.equal(t.holds(),0);
});
servoTest('STOP cancels queued pulses and keep-alives while the hub has not confirmed STOP',async()=>{
  await bundle();mock.timers.enable({apis:['setInterval','setTimeout']});
  try{
    const t=await setup({slowPlans:true}),{m}=t;
    const go=m.run('servo-test-start',START);await flush();t.plans[0].done();await go;
    const test=t.tests[0];test.stop=()=>{};
    assert.ok(await m.run('servo-test-set',{us:1400}));
    await m.run('servo-test-stop');
    assert.equal(await m.run('servo-test-set',{us:1300}),false);
    t.plans[1].done();await flush();mock.timers.tick(4000);await flush();
    assert.equal(t.plans.length,2,'neither the queued pulse nor a heartbeat has reached the hub');
    assert.ok(m.active(),'the hub stays held until the test ends');
    test.end.ok('stopped');await flush();assert.ok(!m.active());
  }finally{mock.timers.reset();}
});
servoTest('the keep-alive raises seq every second, writes never overlap and only the newest pulse goes',async()=>{
  await bundle();mock.timers.enable({apis:['setInterval','setTimeout']});
  try{
    const t=await setup({slowPlans:true}),{m}=t;
    const go=m.run('servo-test-start',START);await flush();t.plans[0].done();assert.equal(await go,true);
    // seq 1 goes out at once; the slider moves three times while it is on its way.
    assert.deepEqual(t.plans.map(p=>p.seq),[0,1]);
    assert.equal(await m.run('servo-test-set',{us:1200}),true);await m.run('servo-test-set',{us:1300});await m.run('servo-test-set',{us:1400});
    await assert.rejects(m.run('servo-test-set',{us:2501}),/A pulse must be 0 to 2500 µs\./);
    assert.equal(t.plans.length,2,'nothing else while one is going out');
    t.plans[1].done();await flush();assert.deepEqual(t.plans.slice(2).map(p=>[p.seq,p.us]),[[2,1400]]);
    t.plans[2].done();await flush();
    mock.timers.tick(1000);await flush();t.plans.at(-1).done();await flush();
    mock.timers.tick(1000);await flush();t.plans.at(-1).done();await flush();
    assert.deepEqual(t.plans.map(p=>p.seq),[0,1,2,3,4]);assert.equal(t.plans.at(-1).us,1400);assert.equal(t.most(),1);
    await m.stop();mock.timers.tick(3000);await flush();assert.equal(t.plans.length,5,'the keep-alive stops with the test');
  }finally{mock.timers.reset();}
});
servoTest('stop, the hub leaving, Setup left and a hidden tab each end the test and tell the page once',async()=>{
  const listeners={};globalThis.document={hidden:false,addEventListener:(type,fn)=>{listeners[type]=fn;}};
  try{
    for(const [why,end] of [['stopped',m=>m.stop()],['lost',m=>m.unplugged()],['stopped',m=>m.pageChanged('drive','setup')],['stopped',()=>{globalThis.document.hidden=true;listeners.visibilitychange();}]]){
      globalThis.document.hidden=false;const t=await setup();await t.m.run('servo-test-start',START);
      await end(t.m);await flush();
      assert.equal(t.tests[0].stopped,why);assert.deepEqual(ended(t.events),[{ended:why}]);assert.equal(t.holds(),0);assert.ok(!t.m.active());}
  }finally{delete globalThis.document;}
});
servoTest('the hubs come from the robot without starting its app or opening the device picker, as the desktop maps them',async()=>{
  const t=await setup();
  assert.deepEqual(await t.m.run('servo-test-hubs',{host:'usb',pressed:true}),[{address:173,name:'Control Hub',parent:true,firmware:'1.8.2'},{address:2,name:'Expansion Hub 2',parent:false,firmware:'1.8.2'}]);
  assert.deepEqual(t.log,[['giveWay','servo-test-hubs'],['over','usb',true,false]]);
  await assert.rejects(t.m.run('servo-test-hubs',{host:'192.168.43.1'}),/runs over the USB cable only/);
});
servoTest('the switch-off waits for the grace period, never runs while a test runs or Setup shows, and with no hub open touches nothing',async()=>{
  await bundle();mock.timers.enable({apis:['setInterval','setTimeout']});
  try{
    const t=await setup(),{m}=t,offs=()=>t.log.filter(x=>x[0]==='switchOff'||x==='debugIdle');
    // Setup shows: a connection switches nothing off.
    m.connected();mock.timers.tick(31000);await flush();assert.deepEqual(offs(),[]);assert.ok(!m.pending());
    // A test ends, and another starts within the grace period: nothing goes off.
    await m.run('servo-test-start',START);const first=m.stop();await flush();await first;assert.ok(m.pending());
    await m.run('servo-test-start',START);assert.ok(!m.pending());t.state.page='drive';mock.timers.tick(31000);await flush();assert.deepEqual(offs(),[],'not while a test runs');
    // Setup left and the test over: off after the grace period, through debugIdle on the hub that is open.
    await m.pageChanged('drive','setup');await flush();mock.timers.tick(29000);await flush();assert.deepEqual(offs(),[]);
    mock.timers.tick(1500);await flush();assert.deepEqual(offs(),[['switchOff','servo'],'debugIdle']);assert.equal(t.released(),1);assert.ok(!m.pending());
    // No hub open: the attempt fails at once and is let go of, with nothing asked of a robot.
    const none=await setup({page:'drive'});none.state.open=false;none.m.connected();assert.ok(none.m.pending());
    mock.timers.tick(31000);await flush();assert.deepEqual(none.log,[]);assert.equal(none.released(),1);
    // Busy: it waits and tries again.
    const busy=await setup({page:'drive'});busy.state.working=true;busy.m.connected();mock.timers.tick(31000);await flush();assert.deepEqual(busy.log,[]);assert.ok(busy.m.pending());
    busy.state.working=false;mock.timers.tick(5000);await flush();assert.deepEqual(busy.log.filter(x=>x[0]==='switchOff'),[['switchOff','servo']]);
  }finally{mock.timers.reset();}
});
// The page reads the hubs every 5 s, which web/runtime.js counts as robot work: a start waits for it instead of being refused.
async function duringHubRead(){
  const t=await setup();let done;const read=new Promise(r=>{done=()=>{t.state.working=false;r([]);};});
  t.c.hubs=read;t.state.working=true;
  const hubs=t.m.run('servo-test-hubs',{host:'usb'});await flush();
  const go=t.m.run('servo-test-start',START);go.catch(()=>{});await flush();
  return {t,go,done:async()=>{done();await hubs;}};
}
servoTest('a start pressed while the hubs are being read starts when the read ends',async()=>{
  const {t,go,done}=await duringHubRead();assert.equal(t.tests.length,0);
  await done();assert.equal(await go,true);assert.equal(t.tests.length,1);await t.m.stop();
});
servoTest('a Stop, or leaving Setup, while a start waits for the hub read sends nothing to the servo',async()=>{
  for(const [leave,message] of [[t=>t.m.run('servo-test-stop'),'The servo port is off.'],[t=>{t.state.page='drive';return t.m.pageChanged('drive','setup');},'Torque left this page before the test started.']]){
    const {t,go,done}=await duringHubRead();await leave(t);
    await assert.rejects(go,e=>e.message===message);assert.equal(t.plans.length,0);assert.equal(t.tests.length,0);assert.ok(!t.m.active());await done();
  }
});
// As web/runtime.js: the hub read is counted as robot work from the press, and waits for a switch-off before it reaches this module.
servoTest('a start pressed while the hub read waits on a switch-off starts after both, and a Stop meanwhile sends nothing',async()=>{
  await bundle();
  for(const stop of [false,true]){
    mock.timers.enable({apis:['setInterval','setTimeout']});
    try{
      let offDone;const t=await setup({page:'drive',slowOff:new Promise(r=>{offDone=r;})}),{m}=t;
      m.connected();mock.timers.tick(31000);await flush();assert.ok(t.log.some(x=>x[0]==='switchOff'),'a switch-off is running');
      t.state.page='setup';t.state.working=true;
      const hubs=m.idle().then(()=>m.run('servo-test-hubs',{host:'usb'})).finally(()=>{t.state.working=false;});
      const go=m.run('servo-test-start',START);go.catch(()=>{});await flush();assert.equal(t.tests.length,0);
      if(stop)await m.run('servo-test-stop');else{offDone();await hubs;}
      mock.timers.tick(200);await flush();
      if(stop){await assert.rejects(go,e=>e.message==='The servo port is off.');assert.equal(t.plans.length,0);assert.equal(t.tests.length,0);offDone();await hubs;}
      else{assert.equal(await go,true);assert.equal(t.tests.length,1);await m.stop();}
    }finally{mock.timers.reset();}
  }
});
