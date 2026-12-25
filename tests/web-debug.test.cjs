'use strict';
require('./no-robot.cjs');
// web/debug.js answers the website's debug-* actions as src/main.cjs does for a Control Hub: one session at a time, only on Setup,
// Calibrate and Simulate, a stale page's session id refused, and the hub held while a session runs or a fresh build is watched.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
const bundle=()=>code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/debug.js')],bundle:true,write:false,format:'iife',
  globalName:'dbg',platform:'browser',target:'es2022'}).then(r=>r.outputFiles[0].text);
const debugTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);
const tick=()=>new Promise(r=>setTimeout(r,0));

// A fake robot behind web/own.js, and web/runtime.js's over/hold/page/storage, recording what the module does.
async function setup({store={},kind='usb',page='calibrate',built=true,unbuilt=false,current=true,gate=null,servoRunning,running=()=>false}={}){
  const {debugActions}=new Function(await bundle()+';return dbg;')();
  const log=[],events=[],stages=[],sessions=[],kept=[];let holds=0,guard=null;
  const c={kind,host:kind==='usb'?'usb':'192.168.43.1',serial:kind==='usb'?'HUB1':undefined,...(kind==='usb'?{shell:async()=>''}:{})};
  const own={DEBUG_FILE:'TorqueDebug.java',RETIRED_FILES:['old'],debugName:()=>'Torque_2026-12-18_Debug',debugSource:()=>'source',buildProblem:e=>'problem: '+e,
    debugCurrent:async()=>({current,opMode:'Torque_2026-12-18_Debug'}),debugIdle:async()=>{log.push('idle');return true;},unbuilt:async()=>unbuilt,usbCrashes:async()=>['before'],
    send:async(_c,files,options)=>{log.push(['send',Object.keys(files),options]);options.onProgress('building','TorqueDebug.java');options.backup('Team.java','old text');if(gate)await gate;return built?{built:true}:{built:false,errors:['x'],problem:'problem: x'};},
    debugGuard:(_c,options)=>{log.push(['guard',options.before]);return new Promise((ok,fail)=>{guard={ok,fail,options};});},
    runDebug(_c,options){let end;const s={options,lines:[],ended:new Promise((ok,fail)=>{end={ok,fail};}),send:line=>{s.lines.push(line);return true;},camera:on=>on,stop:why=>{s.stopped=why;end.ok(why);},abandon(){},end};sessions.push(s);return s;}};
  const hold=async task=>{holds++;try{return await task();}finally{holds--;}};
  const state={page};
  const m=debugActions({own,hold,servoRunning,kept:()=>running(),page:()=>state.page,emit:e=>events.push(e),progress:p=>stages.push(p),
    read:(k,f)=>k in store?JSON.parse(store[k]):f,write:(k,v)=>{store[k]=JSON.stringify(v);},keep:async(robot,name,text)=>{kept.push({robot,name,text});return name;},
    over:(host,data,task)=>{log.push(['over',host,data?.noStart===true]);return hold(()=>task(c));}});
  return {m,log,events,stages,store,sessions,kept,state,holds:()=>holds,guard:()=>guard};
}

debugTest('current, start, manifest and frames with the session id, a line sent, then stop ends it',async()=>{
  const t=await setup(),{m}=t;
  assert.ok(m.handles('debug-start')&&!m.handles('read'));
  assert.deepEqual(await m.run('debug-current',{host:'usb'}),{current:true,opMode:'Torque_2026-12-18_Debug'});
  assert.equal(await m.run('debug-start',{session:'s1',opMode:'Torque_2026-12-18_Debug'}),true);
  assert.ok(m.active());
  const s=t.sessions[0];assert.equal(s.options.opMode,'Torque_2026-12-18_Debug');
  s.options.onManifest({devices:[]});s.options.onFrame({v:1});
  assert.deepEqual(t.events,[{manifest:{devices:[]},session:'s1'},{frame:{v:1},session:'s1'}]);
  assert.equal(await m.run('debug-send',{line:'P\tm\t0.5',session:'s1'}),true);assert.deepEqual(s.lines,['P\tm\t0.5']);
  assert.equal(await m.run('debug-stop',{session:'s1'}),true);await tick();
  assert.equal(s.stopped,'stopped');assert.deepEqual(t.events.at(-1),{ended:'stopped',session:'s1'});
  assert.ok(!m.active());assert.equal(await m.run('debug-send',{line:'x',session:'s1'}),false);
});
debugTest('a second start while one runs is refused, and one nobody claimed gives way',async()=>{
  const {m,sessions}=await setup();
  await m.run('debug-start',{session:'a'});
  await assert.rejects(m.run('debug-start',{session:'b'}),/^Error: Torque Debug is busy with a test in Calibrate\. Wait for the test to finish, or press the spacebar to cancel it, then try again\.$/);
  await m.run('debug-release',{session:'a'});
  assert.equal(await m.run('debug-start',{session:'b'}),true);assert.equal(sessions[0].stopped,'stopped');assert.equal(sessions.length,2);
});
debugTest('start is refused on Drive',async()=>{
  const {m,sessions}=await setup({page:'drive'});
  await assert.rejects(m.run('debug-start',{session:'a'}),/The session changed before Torque Debug could start\./);
  assert.equal(sessions.length,0);assert.ok(!m.active());
});
debugTest('a stale session id gets false from send, stop, claim and release',async()=>{
  const {m,sessions}=await setup();await m.run('debug-start',{session:'new'});
  for(const a of ['debug-send','debug-stop','debug-claim','debug-release'])assert.equal(await m.run(a,{session:'old',line:'x'}),false,a);
  assert.equal(sessions[0].stopped,undefined);assert.deepEqual(sessions[0].lines,[]);
});
debugTest('Drive stops the session; Setup to Calibrate makes it give way',async()=>{
  const t=await setup(),{m}=t;await m.run('debug-start',{session:'a'});await m.run('debug-claim',{session:'a'});
  await m.pageChanged('setup','calibrate');assert.ok(m.active());
  // Given way: another robot action now stops it rather than being refused.
  await m.giveWay('read-all');assert.equal(t.sessions[0].stopped,'stopped');assert.ok(!m.active());
  await m.run('debug-start',{session:'b'});await m.run('debug-claim',{session:'b'});
  await assert.rejects(m.giveWay('read-all'),/Torque Debug is busy/);
  await m.pageChanged('drive','setup');assert.equal(t.sessions[1].stopped,'stopped');assert.ok(!m.active());
});
debugTest('a lost link ends the session at once',async()=>{
  const t=await setup(),{m}=t;await m.run('debug-start',{session:'a'});
  m.end('lost');assert.equal(t.sessions[0].stopped,'lost');assert.ok(!m.active());
  await tick();assert.deepEqual(t.events,[{ended:'lost',session:'a'}],'told once');
});
debugTest('the hub is held until the session ends',async()=>{
  const t=await setup(),{m}=t;await m.run('debug-start',{session:'a'});await tick();
  assert.equal(t.holds(),1);t.sessions[0].end.fail(Error('The robot stopped answering.'));await tick();await tick();
  assert.equal(t.holds(),0);assert.deepEqual(t.events.at(-1),{error:'The robot stopped answering.',session:'a'});
});
debugTest('install over Wi-Fi: no fix option, progress reported, a backup kept, no crash watch',async()=>{
  const t=await setup({kind:'wifi'}),{m}=t;
  const r=await m.run('debug-install',{host:'192.168.43.1'});
  assert.deepEqual(r,{built:true,opMode:'Torque_2026-12-18_Debug'});
  const sent=t.log.find(l=>l[0]==='send');assert.deepEqual(sent[1],['TorqueDebug.java']);assert.ok(!('fix' in sent[2]));assert.deepEqual(sent[2].retired,['old']);
  assert.deepEqual(t.stages,[{stage:'building',file:'TorqueDebug.java'}]);
  assert.deepEqual(t.kept,[{robot:'192.168.43.1',name:'Team.java',text:'old text'}],'kept in this browser by robot and name');
  assert.ok(!t.log.some(l=>l[0]==='guard'));
});
debugTest('a failed build says why',async()=>{
  const {m}=await setup({kind:'wifi',built:false});
  assert.equal((await m.run('debug-install',{host:'192.168.43.1'})).problem,'problem: x');
});
debugTest('install over USB is watched for a crash, and a remembered crash blocks an automatic install but not a pressed one',async()=>{
  const t=await setup(),{m}=t;
  await m.run('debug-install',{host:'usb',serial:'HUB1'});await tick();
  assert.deepEqual(t.log.find(l=>l[0]==='guard'),['guard',['before']]);assert.equal(t.holds(),1,'held while watched');
  t.guard().fail(Object.assign(Error('crashed'),{crashed:true}));await tick();await tick();
  assert.deepEqual(t.events.at(-1),{error:'crashed',target:null});assert.ok(JSON.parse(t.store['debug-crashes']).HUB1);assert.equal(t.holds(),0);
  await assert.rejects(m.run('debug-install',{host:'usb',auto:true,noStart:true}),/^Error: Last time, the Robot Controller app on this robot crashed when it loaded Torque Debug/);
  await m.run('debug-install',{host:'usb'});
  assert.equal(JSON.parse(t.store['debug-crashes']).HUB1,undefined,'a press forgets it');
});
debugTest('an automatic install stops once the page is not one Torque Debug runs on',async()=>{
  const t=await setup({page:'export'});
  await assert.rejects(t.m.run('debug-install',{host:'usb',auto:true}),/^Error: Torque left this page before the robot started\.$/);
  assert.ok(!t.log.some(l=>l[0]==='send'));
});
debugTest('an install counts as active, and a read waits for it',async()=>{
  let finish;const t=await setup({gate:new Promise(r=>{finish=r;})}),{m}=t;
  const install=m.run('debug-install',{host:'usb'});await tick();
  assert.ok(m.active(),'busy while it installs, so the Wi-Fi link does not go on beside it');
  let read=false;const waits=m.giveWay('read-usb').then(()=>{read=true;});await tick();assert.equal(read,false);
  finish();await install;await waits;assert.ok(read);assert.ok(!m.active());
});
debugTest('a hub leaving ends only a session over the cable',async()=>{
  const wifi=await setup({kind:'wifi'});await wifi.m.run('debug-start',{session:'a',host:'192.168.43.1'});
  wifi.m.end('lost',{usbOnly:true});assert.ok(wifi.m.active());assert.equal(wifi.sessions[0].stopped,undefined);
  const usb=await setup();await usb.m.run('debug-start',{session:'b'});
  usb.m.end('lost',{usbOnly:true});assert.ok(!usb.m.active());assert.equal(usb.sessions[0].stopped,'lost');
});

debugTest('a relay restart before Torque Debug says anything is tried once more; after its manifest it ends the session',async()=>{
  const t=await setup(),{m}=t;await m.run('debug-start',{session:'a'});
  t.sessions[0].end.fail(Object.assign(Error('restarted'),{code:'USB_RELAY_RESTARTED'}));await tick();await tick();
  assert.equal(t.sessions.length,2,'one more try');assert.ok(m.active());assert.deepEqual(t.events,[],'the page hears nothing of it');
  t.sessions[1].options.onManifest({devices:[]});t.sessions[1].end.fail(Object.assign(Error('restarted'),{code:'USB_RELAY_RESTARTED'}));await tick();await tick();
  assert.equal(t.sessions.length,2);assert.deepEqual(t.events.at(-1),{error:'restarted',session:'a'});assert.ok(!m.active());
});
debugTest('two installs asked for together build one after the other',async()=>{
  let finish;const t=await setup({gate:new Promise(r=>{finish=r;})}),{m}=t;
  const a=m.run('debug-install',{host:'usb'}),b=m.run('debug-install',{host:'usb'});await tick();await tick();
  assert.equal(t.log.filter(l=>l[0]==='send').length,1,'the second waits');
  finish();await a;await b;assert.equal(t.log.filter(l=>l[0]==='send').length,2);assert.ok(!m.active());
});
debugTest('a hidden tab ends the session, since its heartbeat would come late',async()=>{
  const listeners={};globalThis.document={hidden:false,addEventListener:(type,fn)=>{listeners[type]=fn;}};
  try{
    const t=await setup(),{m}=t;await m.run('debug-start',{session:'a'});
    listeners.visibilitychange();assert.equal(t.sessions[0].stopped,undefined,'shown: carries on');
    globalThis.document.hidden=true;listeners.visibilitychange();assert.equal(t.sessions[0].stopped,'stopped');
  }finally{delete globalThis.document;}
});
debugTest('a tab hidden while Torque Debug is still connecting does not start it',async()=>{
  const listeners={};globalThis.document={hidden:false,addEventListener:(type,fn)=>{listeners[type]=fn;}};
  try{
    const t=await setup(),{m}=t;const starting=m.run('debug-start',{session:'a'});
    globalThis.document.hidden=true;listeners.visibilitychange();
    await assert.rejects(starting,/Torque left this page before the robot started\./);assert.equal(t.sessions.length,0);assert.ok(!m.active());
  }finally{delete globalThis.document;}
});
debugTest('a calibration that is running keeps its session in a hidden tab and on every page, and nothing takes the robot from it',async()=>{
  const listeners={};globalThis.document={hidden:true,addEventListener:(type,fn)=>{listeners[type]=fn;}};
  try{
    let running=true;const t=await setup({running:()=>running}),{m}=t;await m.run('debug-start',{session:'a'});
    listeners.visibilitychange();for(const next of ['setup','settings','drive'])await m.pageChanged(next,'calibrate');
    await assert.rejects(m.giveWay('activate'),/press the spacebar to cancel it/);assert.equal(t.sessions[0].stopped,undefined);
    running=false;await m.pageChanged('drive','drive');assert.ok(t.sessions[0].stopped,'over: Drive ends it');
  }finally{delete globalThis.document;}
});
debugTest('while the Servo Test runs, an install and a start are refused with the desktop’s words and nothing reaches the robot',async()=>{
  let running=true;const t=await setup({servoRunning:()=>running}),{m}=t,words=e=>e.message==='The Servo Test is using the robot. Torque Debug starts again once it stops.';
  await assert.rejects(m.run('debug-install',{host:'usb'}),words);await assert.rejects(m.run('debug-start',{session:'a'}),words);
  assert.deepEqual(t.log,[]);assert.equal(t.sessions.length,0);assert.ok(!m.active());
  running=false;assert.equal(await m.run('debug-start',{session:'a'}),true);assert.equal(t.sessions.length,1);
});
debugTest('with nobody pressing, the team’s saved and unbuilt code is not built, and a build that failed is not tried again',async()=>{
  for(const [unbuilt,why] of [[true,/^Error: OnBot Java has saved code that is not built, .*Press Try again/],['clock',/^Error: Torque can’t tell .*Press Try again/]]){
    const {m,log}=await setup({unbuilt});await assert.rejects(m.run('debug-install',{auto:true,noStart:true}),why);assert.ok(!log.some(l=>l[0]==='send'));
    assert.equal((await m.run('debug-install',{auto:true})).built,true,'a press goes ahead');}
  const {m,log,store}=await setup({built:false}),sends=()=>log.filter(l=>l[0]==='send').length;
  assert.equal((await m.run('debug-install',{auto:true,noStart:true})).problem,'problem: x');
  await assert.rejects(m.run('debug-install',{auto:true,noStart:true}),/problem: x Press Try again/);assert.equal(sends(),1);
  const again=await setup({store});await assert.rejects(again.m.run('debug-install',{auto:true,noStart:true}),/problem: x Press Try again/,'nor after a reload');assert.ok(!again.log.some(l=>l[0]==='send'));
  await m.run('debug-install',{auto:true});assert.equal(sends(),2);
});
debugTest('over Wi-Fi nobody’s press never builds, a press does, and a copy that is on the robot already starts by itself',async()=>{
  const host='192.168.43.1',t=await setup({kind:'wifi',current:false}),{m,log}=t,sends=()=>log.filter(l=>l[0]==='send').length;
  await assert.rejects(m.run('debug-install',{host,auto:true,noStart:true}),/^Error: Over Wi-Fi, Torque can’t tell .* press Try again\.$/);assert.equal(sends(),0);assert.ok(!log.includes('idle'),'nothing on the robot is stopped for it');
  assert.equal((await m.run('debug-install',{host,auto:true})).built,true);assert.equal(sends(),1);
  assert.equal(await m.run('debug-start',{host,session:'s',auto:true,noStart:true}),true);assert.equal(t.sessions.length,1);
  // On the robot and only not listed yet: no words that make the page wait for a press.
  const late=await setup({kind:'wifi'});await assert.rejects(late.m.run('debug-install',{host,auto:true,noStart:true}),e=>/does not list Torque Debug yet/.test(e.message)&&!/press Try again/i.test(e.message));
  assert.ok(!late.log.some(l=>l[0]==='send'));
});
// The page's side (ui/simulation.js debugAutoTick), with a pretend Torque Debug.
test('a wait for Try again ends once Torque Debug runs, whoever started it, and the Wi-Fi one ends with that connection',async()=>{
  const page=fs.readFileSync(path.join(__dirname,'../ui/simulation.js'),'utf8'),wifi=/WIFI_UNSURE='([^']+)'/.exec(fs.readFileSync(path.join(__dirname,'../web/debug.js'),'utf8'))[1];
  const cut=(from,to)=>{const a=page.indexOf(from),b=page.indexOf(to,a);assert.ok(a>=0&&b>a,from);return page.slice(a,b);};
  const make=()=>{const w={conn:{id:'wifi:a',host:'a'},running:false,runs:0,answer:{error:wifi}};
    const live={running:()=>w.running,state:()=>({}),run:async()=>{w.runs++;if(w.answer.started)w.running=true;return w.answer;}};
    Object.assign(w,new Function('liveDebug','w','document',`let setupShown=false,calibrating=true,active=false,linksCal=null,liveCamera=null;const debugPage=()=>'calibrate',debugAway=()=>false,debugWanted=()=>!!w.conn,debugBusy=()=>false;
      ${cut("const calHost=",'// Field camera needs')}${cut('const DEBUG_WAITS=',"// Torque Debug's one banner")}${cut('function debugEnded(','function calGate(')}
      return {tick:debugAutoTick,ended:debugEnded,auto:debugAuto,text:()=>calAutoText};`.replaceAll('setupConn','w.conn'))(live,w,{}));return w;};
  const w=make();await w.tick();assert.equal(w.runs,1);assert.match(w.auto.hold,/^Over Wi-Fi/);await w.tick();assert.equal(w.runs,1,'it waits');
  // The same robot gone and back: still waiting. Run test starts it: a drop after that is tried again by itself.
  w.conn=null;await w.tick();w.conn={id:'wifi:a',host:'a'};await w.tick();assert.ok(w.auto.hold);assert.equal(w.runs,1);
  w.running=true;await w.tick();assert.equal(w.auto.hold,'');assert.equal(w.text(),'');
  w.running=false;w.answer={started:true};w.ended({ended:'lost'});w.auto.retryAt=0;await w.tick();assert.equal(w.running,true);assert.equal(w.runs,2);
  // Someone else's op mode took over: that wait stays, on another connection too.
  w.running=false;w.ended({ended:'ended'});w.conn={id:'usb:S',host:'usb'};await w.tick();assert.equal(w.auto.hold,'ended');assert.equal(w.runs,2);
  // The cable goes in while the Wi-Fi one waits.
  const c=make();await c.tick();c.answer={started:true};c.conn={id:'usb:S',host:'usb'};await c.tick();assert.equal(c.running,true);assert.equal(c.text(),'');
});
