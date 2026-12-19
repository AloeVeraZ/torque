'use strict';
require('./no-robot.cjs');
// web/own.js is the desktop's Torque Debug work (src/robot-link.cjs) on the website's carrier: put on and built through OnBot Java,
// run as a Driver Station does, read from its port 20886 with a heartbeat, and stopped. Driven here with a fake hub.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  const wire={name:'wire',setup(b){b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:'module.exports={session:(c,task)=>c.session(task)}'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/own.js')],bundle:true,write:false,format:'iife',
    globalName:'own',platform:'browser',target:'es2022',loader:{'.java':'text'},plugins:[wire]}).then(r=>r.outputFiles[0].text);
}
// A fresh module each time (its once-a-robot memory starts over), on this process's own timers.
async function load(){const vm=require('node:vm'),ctx={console,setTimeout,clearTimeout,setInterval,clearInterval,TextEncoder,TextDecoder,encodeURIComponent,decodeURIComponent};
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.own=own;',ctx);return ctx.own;}
const ownTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const MANIFEST='{"deck":"debug","version":1,"devices":[{"name":"leftFront","type":"motor"}],"pad":"'+'x'.repeat(500)+'"}';
const reading=i=>JSON.stringify({t:i,motors:{leftFront:{pos:i*10}},note:'é'.repeat(4)});

// A Driver Station as robot-wire.js hands one to a task: its state, and the robot answering INIT, START and STOP.
function station({opModes=[],running=null,list=true}={}){
  const handlers={state:new Set(),frame:new Set()},sentCmds=[];
  const state={connection:'connected',opModes:list?opModes.map(name=>({name})):[],activeOpMode:running||'$Stop$Robot$',opModeState:running?'running':'stopped',pendingAction:null};
  const emit=()=>{for(const h of [...handlers.state])h(state);};
  const set=patch=>setTimeout(()=>{Object.assign(state,patch);emit();},5);
  const ds={state,sentCmds,on(ev,h){handlers[ev].add(h);return ()=>handlers[ev].delete(h);},connected:()=>state.connection==='connected',requestFrame(){},
    initOpMode(m){sentCmds.push('INIT '+m);set({activeOpMode:m,opModeState:'init'});},startOpMode(m){sentCmds.push('START '+m);set({opModeState:'running'});},
    stopOpMode(){sentCmds.push('STOP');set({opModeState:'stopped',activeOpMode:'$Stop$Robot$'});return 'STOP';},set,emit};
  const until=(t,ms,message)=>new Promise((ok,fail)=>{if(t(state))return ok(state);const off=ds.on('state',s=>{if(t(s)){clearTimeout(timer);off();ok(s);}}),timer=setTimeout(()=>{off();fail(Error(message));},ms);});
  return {ds,until,sent:async()=>{}};}

// A hub: OnBot Java's web server, Torque Debug's port, and a Driver Station session.
function hub({files={},build={completed:true,running:false,successful:false,startTimestamp:-1},buildOk=true,buildLog='',refusals=0,tcpError=null,ds=station(),shell}={}){
  const log=[],written=[],links=[];let builds=0,status={...build};
  const http=async(method,p,body)=>{log.push(method+' '+p.split('?')[0]);const f=decodeURIComponent((p.split('?f=')[1]||'')).replace(/^\/src\//,'');
    if(p==='/java/build/status')return {status:200,text:JSON.stringify(status)};
    if(p==='/java/build/start'){builds++;status={completed:true,running:false,successful:buildOk,startTimestamp:1000+builds};return {status:200,text:String(1000+builds)};}
    if(p==='/java/build/log')return {status:200,text:buildLog};
    if(p.startsWith('/java/file/get'))return f in files?{status:200,text:files[f]}:{status:404,text:'File Not Found!'};
    if(p.startsWith('/java/file/save')){files[f]=decodeURIComponent(body.slice(5));return {status:200,text:''};}
    if(p==='/java/file/delete'){for(const x of JSON.parse(decodeURIComponent(body.slice(7))))delete files[x.replace(/^\/src\//,'')];return {status:200,text:''};}
    return {status:404,text:''};};
  // Torque Debug's port: refused a few times, then the manifest and readings in awkward chunks.
  const tcp=async port=>{assert.equal(port,20886);if(tcpError)throw Object.assign(Error(tcpError),{code:tcpError});
    if(refusals-->0)throw refusals%2?Error("The robot's port 20886 didn't take the connection."):Object.assign(Error('refused'),{code:'refused'}); // the cable can also refuse with no code
    const data=new Set(),close=new Set(),l={writes:[],closed:false,
      write:async b=>{l.writes.push(new TextDecoder().decode(b));return true;},onData(fn){data.add(fn);return ()=>data.delete(fn);},onClose(fn){close.add(fn);},
      close(){if(l.closed)return;l.closed=true;for(const fn of close)fn();},
      emit(bytes){for(const fn of [...data])fn(bytes);}};links.push(l);
    // The whole stream cut every 37 bytes, through UTF-8 characters too.
    const all=new TextEncoder().encode(MANIFEST+'\n'+[1,2,3].map(reading).join('\n')+'\n');
    setTimeout(async()=>{for(let i=0;i<all.length&&!l.closed;i+=37){l.emit(all.slice(i,i+37));await sleep(1);}},5);
    return l;};
  return {kind:'usb',host:'usb',id:'usb:TEST',serial:'TEST',http,tcp,shell,session:task=>task(ds),log,files,written,links,ds:ds.ds};}
const DEBUG_JAVA='TorqueDebug.java';

ownTest('debugCurrent: the same text under an earlier day’s name is current and named as on the robot',async()=>{
  const own=await load(),h=hub({files:{[DEBUG_JAVA]:own.debugSource({at:'2026-12-14'}).replace(/\n/g,'\r\n')}});
  assert.deepEqual({...await own.debugCurrent(h)},{current:true,opMode:'Torque_2026-12-14_Debug'});
  assert.match(own.debugName(new Date(2026,11,18)),/^Torque_2026-12-18_Debug$/);
});
ownTest('debugCurrent: different text, a failed build or an old tool file is not current',async()=>{
  const own=await load(),good=own.debugSource({at:'2026-12-14'});
  assert.equal((await own.debugCurrent(hub({files:{[DEBUG_JAVA]:good+'\n// changed'}}))).current,false);
  assert.equal((await own.debugCurrent(hub({files:{[DEBUG_JAVA]:good},build:{completed:true,running:false,successful:false,startTimestamp:5}}))).current,false);
  assert.equal((await own.debugCurrent(hub({files:{}}))).current,false);
  const old=own.RETIRED_FILES[0];
  assert.equal((await own.debugCurrent(hub({files:{[DEBUG_JAVA]:good,[old.file]:old.marks.join('\n')}}))).current,false);
});
ownTest('send: refuses a team’s own TorqueDebug.java with the desktop’s words',async()=>{
  const own=await load(),h=hub({files:{[DEBUG_JAVA]:'public class TorqueDebug extends LinearOpMode {}'}});
  await assert.rejects(own.send(h,{[DEBUG_JAVA]:own.debugSource()}),/Torque Debug shares a filename with an unrecognized team file\. Rename that file in OnBot Java before installing the helper\./);
  assert.ok(!h.log.includes('POST /java/file/save'));
});
ownTest('send: writes, builds, keeps a backup of a differing Torque copy, clears old tool files',async()=>{
  const own=await load(),older=own.debugSource({at:'2026-12-01'}),old=own.RETIRED_FILES[2];
  const h=hub({files:{[DEBUG_JAVA]:older,[old.file]:old.marks.join('\n')},buildOk:true}),kept=[],steps=[];
  const r=await own.send(h,{[DEBUG_JAVA]:own.debugSource()},{retired:own.RETIRED_FILES,backup:(name,text)=>{kept.push([name,text]);return 'copy-'+name;},onProgress:s=>steps.push(s)});
  assert.equal(r.built,true);assert.deepEqual([...r.written],[DEBUG_JAVA]);assert.deepEqual([...r.cleared],[old.file]);
  assert.deepEqual(kept.map(k=>k[0]),['TorqueTurnTune.java',DEBUG_JAVA]);assert.equal(kept[1][1],older);
  assert.deepEqual([...r.backups],['copy-TorqueTurnTune.java','copy-'+DEBUG_JAVA]);
  assert.equal(h.files[DEBUG_JAVA],own.debugSource());assert.ok(!(old.file in h.files));
  assert.deepEqual(steps,['uploading','building']);
});
ownTest('send: a failed build says whose file broke it, in the desktop’s words',async()=>{
  const own=await load(),h=hub({buildOk:false,buildLog:'TeamAuto.java(12:5): ERROR: cannot find symbol\n    symbol: variable leftFront\n'});
  const r=await own.send(h,{[DEBUG_JAVA]:own.debugSource()});
  assert.equal(r.built,false);assert.equal(r.errors[0].file,'TeamAuto.java');
  assert.equal(own.buildProblem(r.errors),'Your file TeamAuto.java has an error on line 12: cannot find symbol: variable leftFront. OnBot Java builds every file together, so nothing new can go on the robot until that file is fixed. Torque did not change it.');
  assert.equal(own.buildProblem([]),'The robot could not build. Open its OnBot Java page to see why.');
});
ownTest('send: stops before writing once the page is left',async()=>{
  const own=await load(),h=hub();
  await assert.rejects(own.send(h,{[DEBUG_JAVA]:own.debugSource()},{still:()=>false}),/Torque left this page before the robot started\./);
  assert.ok(!h.log.includes('POST /java/file/save'));
});
ownTest('runDebug: waits out refusals, hands on the manifest and readings, beats every 100 ms, stops with X then STOP',async()=>{
  const own=await load(),name='Torque_2026-12-14_Debug',h=hub({refusals:3,ds:station({opModes:['TeamAuto',name]})}),manifests=[],frames=[];
  const d=own.runDebug(h,{onManifest:m=>manifests.push(m),onFrame:f=>frames.push(f)});
  for(let i=0;i<200&&frames.length<3;i++)await sleep(10);
  assert.equal(manifests.length,1);assert.equal(manifests[0].deck,'debug');assert.deepEqual(frames.map(f=>f.t),[1,2,3]);assert.equal(frames[0].note,'éééé');
  assert.deepEqual(h.ds.sentCmds,['INIT '+name,'START '+name]);
  const link=h.links.at(-1);await sleep(350);const beats=link.writes.filter(w=>w==='P\n').length;assert.ok(beats>=2&&beats<=5,`${beats} heartbeats in 350 ms`);
  assert.equal(d.send('x'.repeat(401)),false);assert.equal(d.send('a\nb'),false);assert.equal(d.send(''),false);
  assert.equal(d.send('motor leftFront 0.2'),true);assert.equal(link.writes.at(-1),'motor leftFront 0.2\n');
  d.stop();assert.equal(await d.ended,'stopped');
  assert.equal(link.writes.at(-1),'X\n');assert.equal(h.ds.sentCmds.at(-1),'STOP');
  await sleep(350);assert.equal(link.closed,true);
});
ownTest('runDebug: the link closing ends it as lost',async()=>{
  const own=await load(),h=hub({ds:station({opModes:['Torque_2026-12-14_Debug']})}),frames=[];
  const d=own.runDebug(h,{onFrame:f=>frames.push(f)});for(let i=0;i<200&&!frames.length;i++)await sleep(10);
  h.links.at(-1).close();assert.equal(await d.ended,'lost');assert.equal(h.ds.sentCmds.at(-1),'STOP');
});
ownTest('runDebug: a team op mode running is refused, and a robot without Torque Debug too',async()=>{
  const own=await load();
  await assert.rejects(own.runDebug(hub({ds:station({opModes:['TeamAuto','Torque_2026-12-14_Debug'],running:'TeamAuto'})})).ended,/“TeamAuto” is running on the robot\. Stop it first\./);
  await assert.rejects(own.runDebug(hub({ds:station({opModes:['TeamAuto']})})).ended,/has no Torque Debug op mode yet/);
});
ownTest('runDebug: old-link and disconnected stop at once with that error',async()=>{
  const own=await load();
  for(const code of ['old-link','disconnected']){const h=hub({tcpError:code,ds:station({opModes:['Torque_2026-12-14_Debug']})}),began=Date.now();
    await assert.rejects(own.runDebug(h,{startWait:5000}).ended,e=>e.code===code);assert.ok(Date.now()-began<1000);}
});
ownTest('runDebug: a port that never opens gives up with the desktop’s words',async()=>{
  const own=await load(),h=hub({refusals:1e9,ds:station({opModes:['Torque_2026-12-14_Debug']})});
  await assert.rejects(own.runDebug(h,{startWait:600}).ended,/^Error: Torque Debug did not open its port on the robot \((refused|The robot's port 20886 didn't take the connection\.)\)\.$/);
});
ownTest('debugIdle: free is true, a Torque op mode is stopped, a team’s is refused',async()=>{
  const own=await load();
  assert.equal(await own.debugIdle(hub({ds:station({opModes:['A']})}),{settle:5}),true);
  const h=hub({ds:station({opModes:['A'],running:'Torque_2026-12-14_Debug'})});
  assert.equal(await own.debugIdle(h,{settle:5}),true);assert.deepEqual(h.ds.sentCmds,['STOP']);
  await assert.rejects(own.debugIdle(hub({ds:station({opModes:['A'],running:'TeamAuto'})}),{settle:5}),/“TeamAuto” is running on the robot\. Stop it first\./);
});
ownTest('debugGuard: a new crash takes Torque Debug off and restarts the app; no shell does nothing',async()=>{
  const own=await load(),cmds=[];let up=false,crashed=false;
  const shell=async cmd=>{cmds.push(cmd);if(cmd.startsWith('cat /proc/net/udp'))return up?'  1: 0A00A8C0:5194 00000000:0000 07\n':'';
    if(cmd.startsWith('logcat'))return crashed?'>>> com.qualcomm.ftcrobotcontroller <<<\n':'';if(cmd.startsWith('am start'))up=true;return '';};
  const h=hub({shell}),before=await own.usbCrashes(h);crashed=true;
  await assert.rejects(own.debugGuard(h,{before,watch:50,pause:5}),e=>e.crashed&&/crashed when it loaded Torque Debug/.test(e.message));
  assert.ok(cmds.some(c=>c.startsWith('rm -f /sdcard/FIRST/java/src/TorqueDebug.java')));assert.ok(cmds.some(c=>c.startsWith('am start')));
  assert.equal(await own.debugGuard(hub(),{watch:50,pause:5}),undefined);
});
ownTest('runDebug: a link that hands over its first line as the listener is added leaves no listener of the wait behind',async()=>{
  const own=await load(),h=hub({ds:station({opModes:['Torque_2026-12-14_Debug']})}),manifests=[];
  const data=new Set(),closes=new Set(),first=new TextEncoder().encode(MANIFEST+'\n');let flushed=false;
  // As web/wifi.js does with data that came before anyone listened: given at once, inside onData.
  const l={writes:[],write:async b=>{l.writes.push(new TextDecoder().decode(b));return true;},
    onData(fn){data.add(fn);if(!flushed){flushed=true;fn(first);}return()=>data.delete(fn);},onClose(fn){closes.add(fn);return()=>closes.delete(fn);},close(){}};
  h.tcp=async()=>l;
  const d=own.runDebug(h,{onManifest:m=>manifests.push(m)});
  for(let i=0;i<200&&!manifests.length;i++)await sleep(10);
  assert.equal(manifests.length,1);assert.equal(data.size,1,'only Torque Debug’s own reader listens');assert.equal(closes.size,1,'and only its own close watch');
  d.stop();await d.ended;
});
