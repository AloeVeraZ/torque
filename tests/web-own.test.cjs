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
// telemetry(n): the lines the op mode shows after its nth INIT (the Servo Test's torque.* lines).
function station({opModes=[],running=null,list=true,telemetry=null}={}){let inits=0;
  const handlers={state:new Set(),frame:new Set()},sentCmds=[];
  const state={connection:'connected',opModes:list?opModes.map(name=>({name})):[],activeOpMode:running||'$Stop$Robot$',opModeState:running?'running':'stopped',pendingAction:null,telemetry:{lines:[]}};
  const emit=()=>{for(const h of [...handlers.state])h(state);};
  const set=patch=>setTimeout(()=>{Object.assign(state,patch);emit();},5);
  const ds={state,sentCmds,on(ev,h){handlers[ev].add(h);return ()=>handlers[ev].delete(h);},connected:()=>state.connection==='connected',requestFrame(){},
    initOpMode(m){sentCmds.push('INIT '+m);inits++;set({activeOpMode:m,opModeState:'init',...(telemetry?{telemetry:{lines:telemetry(inits)}}:{})});},startOpMode(m){sentCmds.push('START '+m);set({opModeState:'running'});},
    stopOpMode(){sentCmds.push('STOP');set({opModeState:'stopped',activeOpMode:'$Stop$Robot$'});return 'STOP';},set,emit};
  const until=(t,ms,message)=>new Promise((ok,fail)=>{if(t(state))return ok(state);const off=ds.on('state',s=>{if(t(s)){clearTimeout(timer);off();ok(s);}}),timer=setTimeout(()=>{off();fail(Error(message));},ms);});
  return {ds,until,sent:async()=>{}};}

// A hub: OnBot Java's web server, Torque Debug's port, and a Driver Station session.
function hub({files={},build={completed:true,running:false,successful:false,startTimestamp:-1},buildOk=true,buildLog='',refusals=0,tcpError=null,ds=station(),shell,onSave=()=>{}}={}){
  const log=[],written=[],links=[];let builds=0,status={...build};
  const http=async(method,p,body)=>{log.push(method+' '+p.split('?')[0]);const f=decodeURIComponent((p.split('?f=')[1]||'')).replace(/^\/src\//,'');
    if(p==='/java/build/status')return {status:200,text:JSON.stringify(status)};
    if(p==='/java/build/start'){builds++;status={completed:true,running:false,successful:typeof buildOk==='function'?buildOk(files):buildOk,startTimestamp:1000+builds};return {status:200,text:String(1000+builds)};}
    if(p==='/java/build/log')return {status:200,text:typeof buildLog==='function'?buildLog(files):buildLog};
    if(p.startsWith('/java/file/get'))return f in files?{status:200,text:files[f]}:{status:404,text:'File Not Found!'};
    if(p.startsWith('/java/file/save')){onSave(f);files[f]=decodeURIComponent(body.slice(5));return {status:200,text:''};}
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
  assert.equal(own.buildProblem(r.errors),'Your file TeamAuto.java has an error on line 12: cannot find symbol: variable leftFront. OnBot Java builds every file together, so nothing new can go on the robot until that file is fixed, and your op modes may be missing from the Driver Station until then. Torque did not change it.');
  assert.match(own.buildProblem([{file:'TorqueCalibration.java',line:3,message:'<identifier> expected'}]),/^TorqueCalibration\.java, which Torque wrote on this robot, .*Put it on the robot/);
  assert.equal(own.buildProblem([]),'The robot could not build. Open its OnBot Java page to see why.');
});
// What a send remembers of its own files, and a Java builder that refuses any file with 'bad' in it.
const memory=(all={})=>({all:()=>all,read:()=>all,write:x=>{all=JSON.parse(JSON.stringify(x));}}),still=()=>{const s=station();s.ds.state.uiStateAt=1;return s;};
const javac={buildOk:files=>!Object.values(files).some(t=>/bad/.test(t)),buildLog:files=>Object.entries(files).filter(([,t])=>/bad/.test(t)).map(([f])=>`${f}(1:1): ERROR: bad\n`).join('')};
ownTest('send: a file the team changed on the robot is never written over unasked, and nothing else of that send goes either',async()=>{
  const own=await load(),sent=memory(),h=hub({files:{'A.java':'a0'}}),files={'New.java':'n1','A.java':'a1'};
  let r=await own.send(h,files,{sent});const {sum}=r.changed[0];assert.equal(r.changed.map(f=>f.file+':'+f.text).join(),'A.java:a0');assert.deepEqual([r.built,r.written.length],[false,0]);
  assert.deepEqual(h.files,{'A.java':'a0'});assert.ok(!h.log.some(l=>/save|delete|build\/start/.test(l)));
  r=await own.send(h,files,{sent,replace:{'A.java':sum}});assert.equal(r.built,true);assert.equal(h.files['A.java'],'a1');
  // Torque's own earlier text is replaced without a question; the student's change to it is not, whatever was allowed before.
  assert.equal((await own.send(h,{...files,'A.java':'a2'},{sent})).built,true);
  h.files['A.java']='a2 and the team’s work';const again=await own.send(h,{...files,'A.java':'a3','New.java':'n2'},{sent,replace:{'A.java':sum}});
  assert.equal(again.changed.length,1);assert.equal(h.files['A.java'],'a2 and the team’s work');assert.equal(h.files['New.java'],'n1');
  // Torque's own save, cut off by the cable: sending the same text again asks nothing.
  const cut=hub({files:{'A.java':'class A { in'}});assert.equal((await own.send(cut,{'A.java':'class A { int a; }'},{sent:memory()})).built,true);assert.equal(cut.files['A.java'],'class A { int a; }');
});
ownTest('send: Torque’s own file that does not build goes, and what was there comes back and is built again',async()=>{
  const own=await load(),h=hub({files:{'A.java':'fine','Team.java':'team'},ds:still(),...javac}),r=await own.send(h,{'A.java':'bad','B.java':'new'});
  assert.equal(r.built,false);assert.deepEqual([...r.written],[]);assert.deepEqual(h.files,{'A.java':'fine','Team.java':'team'});
  assert.equal(h.log.filter(l=>l==='GET /java/build/start').length,2);assert.match(r.problem,/^Torque’s own program did not build .* Torque put the robot’s code back as it was and built it again\.$/);
  // The team's file uses something the new file no longer has: the earlier one comes back, and it is not called the team's mistake.
  const uses={buildOk:f=>f['A.java']==='has X',buildLog:'Team.java(3:1): ERROR: no X\n'},x=hub({files:{'Team.java':'X','A.java':'has X'},ds:still(),...uses}),rx=await own.send(x,{'A.java':'new'});
  assert.deepEqual([...rx.written],[]);assert.equal(x.files['A.java'],'has X');assert.match(rx.problem,/^Your file Team\.java does not build together with the new A\.java \(line 3: no X\)\. .* as it was and built it again\.$/);
  // The team's own mistake shows when what was there does not build either.
  const o=hub({files:{'Team.java':'bad'},ds:still(),...javac}),ro=await own.send(o,{'A.java':'new'});
  assert.deepEqual([...ro.written],[]);assert.deepEqual(o.files,{'Team.java':'bad'});assert.match(ro.problem,/^Your file Team\.java has an error .* Torque put the rest of the robot’s code back as it was\.$/);
  // One the build failed on before this send: what was sent stays and the answer says so. So does a build that gives no reason.
  const t=hub({files:{'Team.java':'bad'},ds:still(),build:{completed:true,running:false,successful:false,startTimestamp:5},...javac}),rt=await own.send(t,{'A.java':'new'});
  assert.deepEqual([...rt.written],['A.java']);assert.equal(t.files['A.java'],'new');assert.match(rt.problem,/^Your file Team\.java has an error/);assert.equal(t.log.filter(l=>l==='GET /java/build/start').length,1);
  // A file that already had this text is never taken off, even when the new one beside it makes it fail.
  const both=hub({files:{'A.java':'a'},ds:still(),buildOk:f=>!f['B.java'],buildLog:'A.java(1:1): ERROR: broken\n'}),rb=await own.send(both,{'A.java':'a','B.java':'b'});
  assert.deepEqual(both.files,{'A.java':'a'});assert.match(rb.problem,/built it again\.$/);
  const none=hub({buildOk:false,ds:still()});assert.deepEqual([...(await own.send(none,{'A.java':'new'})).written],['A.java']);assert.equal(none.files['A.java'],'new');
});
ownTest('send: never builds again under an op mode, and says what the robot is left with',async()=>{
  const own=await load(),ds=station({running:'TeamAuto'});ds.ds.state.uiStateAt=1;const h=hub({files:{'A.java':'fine'},ds,...javac}),r=await own.send(h,{'A.java':'bad'});
  assert.equal(h.files['A.java'],'fine');assert.equal(h.log.filter(l=>l==='GET /java/build/start').length,1);assert.match(r.problem,/could not build it again, so your op modes may be missing/);
});
ownTest('send: one that stops partway puts back what it wrote, and an error says what is left',async()=>{
  const own=await load();let gone=false;const h=hub({files:{'A.java':'a0'},onSave:f=>{if(gone||f==='B.java'){throw Error('cable');}}});
  await assert.rejects(own.send(h,{'A.java':'a1','B.java':'b1'}),e=>e.message==='cable'&&e.written.length===0);assert.deepEqual(h.files,{'A.java':'a0'});
  const out=hub({files:{'A.java':'a0'},onSave:f=>{if(gone||f==='B.java'){gone=true;throw Error('cable');}}});
  await assert.rejects(own.send(out,{'A.java':'a1','B.java':'b1'}),e=>e.written.join()==='A.java'&&e.partly);assert.equal(out.files['A.java'],'a1');
});
// The robot's answer to one route, changed: fn gets the hub's own answer to ask for.
const answers=(h,route,fn)=>{const http=h.http;h.http=(m,p,b)=>p===route?fn(()=>http(m,p,b)):http(m,p,b);return h;},lost=code=>{throw Object.assign(Error('lost'),{code});};
const BUILT={completed:true,running:false,successful:true,startTimestamp:900};
ownTest('send: a build the robot did not start is never taken for its last one, and what was written goes back',async()=>{
  const own=await load();
  for(const no of [()=>({status:500,text:'The Robot Controller did not answer Torque\'s link. Try again.'}),()=>lost('timeout')]){
    const h=answers(hub({files:{'A.java':'a0'},build:BUILT}),'/java/build/start',async()=>no());
    await assert.rejects(own.send(h,{'A.java':'a1','B.java':'b1'}),e=>e.message==='The robot did not start building. Try again.'&&!e.written.length);assert.deepEqual(h.files,{'A.java':'a0'});
    // The robot did start and only its answer was lost: that build is the one that counts.
    for(const [text,built] of [['a1',true],['bad',false]]){const s=answers(hub({files:{'A.java':'a0'},build:BUILT,ds:still(),...javac}),'/java/build/start',async ask=>{await ask();return no();});
      assert.equal((await own.send(s,{'A.java':text})).built,built);assert.equal(s.files['A.java'],built?'a1':'a0');}}
  // The Robot Controller app started again under it: it says -1, no build at all, not a new one. A build that shows a moment late counts.
  let gone=false;const again=hub({files:{'A.java':'a0'},build:BUILT});answers(again,'/java/build/start',async()=>{gone=true;return lost('lost');});
  answers(again,'/java/build/status',async ask=>gone?{status:200,text:'{"completed":true,"running":false,"successful":false,"startTimestamp":-1}'}:ask());
  await assert.rejects(own.send(again,{'A.java':'a1'}),e=>/did not start building/.test(e.message)&&!e.written.length);assert.equal(again.files['A.java'],'a0');
  let first=true;const late=answers(hub({files:{'A.java':'a0'},build:BUILT}),'/java/build/start',async ask=>{if(first){first=false;setTimeout(ask,700);}return {status:500,text:''};});
  assert.equal((await own.send(late,{'A.java':'a1'})).built,true);assert.equal(late.files['A.java'],'a1');
  // Started, with no start time in the answer: the last build's result is not this one's.
  const h=hub({files:{},build:BUILT,...javac}),run=answers(h,'/java/build/start',async ask=>{setTimeout(ask,700);return {status:200,text:''};});
  assert.equal((await own.send(run,{'A.java':'bad'})).built,false);
});
ownTest('send: a request lost while the robot builds is asked again, so a build that fails is still undone',async()=>{
  const own=await load();
  for(const route of ['/java/build/status','/java/build/log'])for(const no of [()=>lost('lost'),()=>lost(),()=>({status:500,text:'no answer'})]){
    let n=1;const h=hub({files:{'A.java':'fine'},ds:still(),...javac});answers(h,route,async ask=>h.log.includes('GET /java/build/start')&&n-->0?no():ask());
    const r=await own.send(h,{'A.java':'bad'});assert.equal(r.built,false);assert.equal(h.files['A.java'],'fine',route);assert.match(r.problem,/built it again\.$/);}
});
ownTest('send: a build that can no longer be followed changes nothing more on the robot; one that worked needs no log',async()=>{
  const own=await load(),h=hub({files:{'A.java':'a0'}});answers(h,'/java/build/status',async ask=>h.log.includes('GET /java/build/start')?lost('lost'):ask());
  await assert.rejects(own.send(h,{'A.java':'a1'}),e=>e.code==='lost'&&e.written.join()==='A.java'&&!e.partly);
  assert.equal(h.files['A.java'],'a1');assert.equal(h.log.filter(l=>/save|delete/.test(l)).length,1);
  const good=answers(hub(),'/java/build/log',async()=>lost('lost'));assert.equal((await own.send(good,{'A.java':'a1'})).built,true);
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
  for(const command of ['U\ttune-auto\t42','A\t43\t400']){
    const since=link.writes.length;
    assert.ok(d.send(command));
    await sleep(370);
    const extra=link.writes.slice(since);
    assert.deepEqual(extra.filter(line=>line!=='P\n'),[command+'\n']);
    assert.ok(extra.length>=6&&extra.length<=10,'automatic turns and pulses get more frequent heartbeats');
    assert.ok(d.send('X'));
  }
  const stopped=link.writes.length;
  await sleep(350);
  assert.ok(link.writes.length-stopped<=4);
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
ownTest('runDebug: a missing list does not ask Calibrate to reinstall Torque Debug',async()=>{
  const own=await load(),h=hub({ds:station({list:false})});
  await assert.rejects(own.runDebug(h,{timeout:30}).ended,/did not list its op modes/);
  assert.deepEqual(h.ds.sentCmds,[]);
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

// ---- the Servo Test (src/robot-link.cjs's Servo Test section, on the carrier)
const SERVO_JAVA='TorqueServoTest.java',SERVO='Torque_2026-12-18_ServoTest';
ownTest('servoPlanText: the desktop’s limits and words, and the plan as the op mode reads it',async()=>{
  const own=await load(),bad=(plan,message)=>assert.throws(()=>own.servoPlanText(plan),e=>e.message===message);
  bad({port:6,live:true},'The servo port must be 0 to 5.');bad({port:1.5,live:true},'The servo port must be 0 to 5.');bad({hub:255,live:true},'Which hub?');
  bad({live:true,us:2501},'A pulse must be 0 to 2500 µs.');bad({live:true,us:-1},'A pulse must be 0 to 2500 µs.');bad({live:true,seq:-1},'Bad count.');
  bad({steps:[]},'A servo test is 1 to 12 steps.');bad({steps:Array(13).fill({us:1500,ms:100})},'A servo test is 1 to 12 steps.');
  bad({steps:[{us:499,ms:100}]},'A pulse must be 500 to 2500 µs.');bad({steps:[{us:1500,ms:19}]},'A step must last 0.02 to 10 s.');bad({steps:[{us:1500,ms:10001}]},'A step must last 0.02 to 10 s.');
  assert.equal(own.servoPlanText({port:1,hub:2,live:true,us:1500.4,seq:3}),'hub 2\nport 1\nenable 1\nlive 1\nseq 3\nus 1500\n');
  assert.equal(own.servoPlanText({port:0,enable:false,steps:[{us:1000,ms:500},{us:2000,ms:20}]}),'hub 0\nport 0\nenable 0\n1000 500\n2000 20\n');
});
ownTest('servoPlan: one shell command writes beside the plan and moves it over, and an answer without torque-ok fails',async()=>{
  const own=await load(),cmds=[];let answer='torque-ok\n';const c={shell:async cmd=>{cmds.push(cmd);return answer;}};
  assert.equal(await own.servoPlan(c,{port:1,live:true,us:1500,seq:3}),'hub 0\nport 1\nenable 1\nlive 1\nseq 3\nus 1500\n');
  assert.deepEqual(cmds,["printf 'hub 0\\nport 1\\nenable 1\\nlive 1\\nseq 3\\nus 1500\\n' > /sdcard/FIRST/torque-servo-test.txt.tmp && mv -f /sdcard/FIRST/torque-servo-test.txt.tmp /sdcard/FIRST/torque-servo-test.txt && echo torque-ok"]);
  answer='mv: /sdcard/FIRST/torque-servo-test.txt: Read-only file system\n';
  await assert.rejects(own.servoPlan(c,{live:true}),e=>e.message==='Torque could not write the servo plan to the Control Hub.');
  await assert.rejects(own.servoPlan(c,{port:9,live:true}),/The servo port must be 0 to 5\./);assert.equal(cmds.length,2,'a bad plan sends nothing');
});
ownTest('servoTestSource names today’s op mode, is @Disabled when off, and servoTestCurrent wants that copy built',async()=>{
  const own=await load(),on=own.servoTestSource({at:'2026-12-18'}),off=own.servoTestSource({at:'2026-12-18',off:true});
  assert.equal(own.servoTestName(new Date(2026,11,18)),SERVO);assert.equal(own.SERVO_TEST_FILE,SERVO_JAVA);
  assert.ok(on.includes(`@TeleOp(name = "${SERVO}", group = "Torque")`)&&!/@Disabled/.test(on));
  assert.ok(off.includes(`@Disabled\n@TeleOp(name = "${SERVO}", group = "Torque")`)&&off.includes('import com.qualcomm.robotcore.eventloop.opmode.Disabled;'));
  assert.ok(on.startsWith('// Torque manages this file'));
  assert.equal(await own.servoTestCurrent(hub({files:{[SERVO_JAVA]:on.replace(/\n/g,'\r\n')}}),{at:'2026-12-18'}),true);
  assert.equal(await own.servoTestCurrent(hub({files:{[SERVO_JAVA]:on}}),{at:'2026-12-19'}),false);
  assert.equal(await own.servoTestCurrent(hub({files:{[SERVO_JAVA]:on},build:{completed:true,running:false,successful:false,startTimestamp:5}}),{at:'2026-12-18'}),false);
  assert.equal(await own.servoTestCurrent(hub({files:{}}),{at:'2026-12-18'}),false);
  assert.equal(await own.servoTestCurrent(hub({files:{[SERVO_JAVA]:on.replaceAll('nowMs()','System.currentTimeMillis()')}}),{at:'2026-12-18'}),false,'an older version put on today is replaced');
});
ownTest('switchOff: Torque’s copy goes back @Disabled under its own day after idle, and one already off or a team’s file is left',async()=>{
  const own=await load(),h=hub({files:{[SERVO_JAVA]:own.servoTestSource({at:'2026-12-14'})}});let idles=0;
  assert.deepEqual({...await own.switchOff(h,'servo',{idle:async()=>{idles++;}})},{changed:true,built:true});
  assert.equal(idles,1);assert.equal(h.files[SERVO_JAVA],own.servoTestSource({at:'2026-12-14',off:true}));
  assert.deepEqual({...await own.switchOff(h,'servo',{idle:async()=>{idles++;}})},{changed:false,built:true});assert.equal(idles,1);
  const team=hub({files:{[SERVO_JAVA]:'public class TorqueServoTest extends LinearOpMode {}'}});
  assert.equal((await own.switchOff(team,'servo')).changed,false);assert.ok(!team.log.includes('POST /java/file/save'));
  const wanted=hub({files:{[SERVO_JAVA]:own.servoTestSource({at:'2026-12-14'})}});
  await assert.rejects(own.switchOff(wanted,'servo',{still:()=>false}),/Torque needs it again\./);assert.ok(!wanted.log.includes('POST /java/file/save'));
  // Nobody pressed, so the team's code that is saved and not built is not built for them.
  const unbuilt=hub({files:{...wanted.files},shell:async c=>c.startsWith('ls ')?'/data/OnBot.jar':c.includes('find ')?'/sdcard/FIRST/java/src/TeamAuto.java\n':''});
  await assert.rejects(own.switchOff(unbuilt,'servo'),/saved code that is not built/);assert.ok(!unbuilt.log.includes('POST /java/file/save'));
  // A file saved before the hub's clock was set keeps its 1970 date: it is built once a build with the clock set has worked.
  const old=build=>hub({files:{...wanted.files},build:{completed:true,running:false,...build},shell:async c=>c.startsWith('ls ')?'/data/OnBot.jar':c.includes('find ')?'old\n':''});
  for(const build of [{successful:false,startTimestamp:-1},{successful:true,startTimestamp:60e3}]){const h=old(build);assert.equal(await own.unbuilt(h),'clock');await assert.rejects(own.switchOff(h,'servo'),/file dates are unreliable/);}
  const built=old({successful:true,startTimestamp:Date.now()});assert.equal(await own.unbuilt(built),false);assert.equal((await own.switchOff(built,'servo')).changed,true);
});
const READY=plan=>['torque.state : ready','torque.plan : '+plan,'torque.step : 0/0','torque.hub : 1500 on','torque.volts : 12.5'];
ownTest('runServoTest: ready, INIT then START, its telemetry handed on, and stop sends STOP',async()=>{
  const own=await load(),h=hub({ds:station({opModes:['TeamAuto',SERVO],telemetry:()=>READY('live')})}),updates=[];
  const t=own.runServoTest(h,{live:true,opMode:SERVO,onUpdate:u=>updates.push(u)});
  for(let i=0;i<200&&!updates.length;i++)await sleep(5);
  assert.deepEqual(h.ds.sentCmds,['INIT '+SERVO,'START '+SERVO]);
  assert.equal(updates[0].state,'ready');assert.deepEqual({...updates[0].hub},{us:1500,on:true});assert.equal(updates[0].volts,12.5);
  t.stop();assert.equal(await t.ended,'stopped');assert.equal(h.ds.sentCmds.at(-1),'STOP');
});
ownTest('runServoTest: a wrong plan is stopped and asked again, up to 4 times',async()=>{
  const own=await load(),h=hub({ds:station({opModes:[SERVO],telemetry:n=>READY(n<3?'2 steps':'3 steps')})});
  const t=own.runServoTest(h,{steps:3,opMode:SERVO,retryMs:5});for(let i=0;i<400&&!h.ds.sentCmds.includes('START '+SERVO);i++)await sleep(5);
  assert.deepEqual(h.ds.sentCmds,['INIT '+SERVO,'STOP','INIT '+SERVO,'STOP','INIT '+SERVO,'START '+SERVO]);t.stop();await t.ended;
  const never=hub({ds:station({opModes:[SERVO],telemetry:()=>READY('2 steps')})});
  await assert.rejects(own.runServoTest(never,{steps:3,opMode:SERVO,retryMs:5}).ended,e=>e.message==='The Servo Test on the robot did not take the plan.');
  assert.equal(never.ds.sentCmds.filter(x=>x.startsWith('INIT')).length,4);assert.ok(!never.ds.sentCmds.some(x=>x.startsWith('START')));
});
ownTest('runServoTest: stopped while it gets ready, it never starts; a team op mode or none on the robot is refused',async()=>{
  const own=await load(),h=hub({ds:station({opModes:[SERVO],telemetry:()=>READY('live')})});
  const t=own.runServoTest(h,{live:true,opMode:SERVO});t.stop();
  assert.equal(await t.ended,'stopped');assert.deepEqual(h.ds.sentCmds,['INIT '+SERVO,'STOP']);
  await assert.rejects(own.runServoTest(hub({ds:station({opModes:[SERVO,'TeamAuto'],running:'TeamAuto'})}),{opMode:SERVO}).ended,/“TeamAuto” is running on the robot\. Stop it first\./);
  await assert.rejects(own.runServoTest(hub({ds:station({opModes:['TeamAuto']})}),{opMode:SERVO}).ended,/The robot has no Servo Test op mode yet\./);
});
ownTest('runDebug and runServoTest: halt hands X and STOP to the link in the same turn, before the cable is hushed as the page goes',async()=>{
  const own=await load(),name='Torque_2026-12-14_Debug',h=hub({ds:station({opModes:[name]})}),frames=[];
  const d=own.runDebug(h,{onFrame:f=>frames.push(f)});for(let i=0;i<200&&frames.length<3;i++)await sleep(10);
  const link=h.links.at(-1),n=link.writes.length,cmds=h.ds.sentCmds.length;
  d.halt();// nothing awaited: web/usb.js hushes right after its pagehide listeners return
  assert.deepEqual(link.writes.slice(n),['X\n']);assert.deepEqual(h.ds.sentCmds.slice(cmds),['STOP']);
  d.stop();await d.ended;
  // A team's op mode running while Torque Debug still waits for the list is never stopped.
  const team=hub({ds:station({opModes:[name,'TeamAuto'],running:'TeamAuto',list:false})}),t=own.runDebug(team,{timeout:200});await sleep(20);
  t.halt();assert.deepEqual(team.ds.sentCmds,[]);t.stop();await t.ended.catch(()=>{});
  const s=hub({ds:station({opModes:[SERVO],telemetry:()=>READY('live')})}),updates=[];
  const servo=own.runServoTest(s,{live:true,opMode:SERVO,onUpdate:u=>updates.push(u)});for(let i=0;i<200&&!updates.length;i++)await sleep(5);
  servo.halt();assert.equal(s.ds.sentCmds.at(-1),'STOP','the Servo Test too');servo.stop();await servo.ended;
});
ownTest('debugCurrent over Wi-Fi waits out a robot web server that does not answer for a moment (lost)',async()=>{
  const own=await load(),h=hub({files:{}}),http=h.http;let misses=1;
  h.http=async(...a)=>{if(misses-->0)throw Object.assign(Error('Torque lost the robot.'),{code:'lost'});return http(...a);};
  assert.equal((await own.debugCurrent(h)).current,false);assert.ok(misses<0,'asked again after the miss');
});
