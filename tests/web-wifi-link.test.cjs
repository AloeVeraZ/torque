'use strict';
require('./no-robot.cjs');
// web/wifi-link.js puts Torque's Wi-Fi link on a hub by itself over the cable: it must leave a hub alone while an op mode runs, while
// the team's code fails to build, or once the link answers, and a build it breaks must take the file off again.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  const wire={name:'wire',setup(b){b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:'module.exports={session:(c,task)=>c.session(task)}'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/wifi-link.js')],bundle:true,write:false,format:'iife',
    globalName:'link',platform:'browser',target:'es2022',loader:{'.java':'text'},plugins:[wire]}).then(r=>r.outputFiles[0].text);
}
const SOURCE=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueLink.java'),'utf8');
// Links Torque put on hubs before its file had a mark, byte for byte from git: v1 (898fda8), v2 (970c9e3) and v3 (affa58e). Kept as
// fixtures, since a checkout of one commit (CI) has no history to read them from.
const old=v=>fs.readFileSync(path.join(__dirname,`fixtures/torque-link-v${v}.java`),'utf8');
const V1=old(1),V2=old(2),V3=old(3);
const TEAM='package org.firstinspires.ftc.teamcode;\npublic class TorqueLink extends LinearOpMode { /* the team’s own */ }\n';
// A hub's web server and shell as OnBot Java and the Robot Controller app answer them.
function hub(serial,{helper=false,version=6,teamFails=false,running=[false],buildOk=[true],onHub=false,unbuilt=false,startFails=0,startRefused=0,linkBuilt=false}={}){
  const log=[];let builds=0,idle=0,file=onHub?SOURCE:null,built=linkBuilt;
  const status=()=>({completed:true,running:false,successful:teamFails?false:true,startTimestamp:builds?100+builds:teamFails?5:-1});
  const http=async(method,p,body)=>{log.push(method+' '+p.split('?')[0]);
    if(p==='/torque/ping')return helper?{status:200,text:`{"torque":${version}}`}:{status:500,text:'Mime type unknown'};
    if(p==='/java/build/status'){const s=status();if(builds)s.successful=buildOk[Math.min(builds-1,buildOk.length-1)];return {status:200,text:JSON.stringify(s)};}
    if(p==='/java/build/start'){if(startFails-->0)throw Error('The Control Hub disconnected.');if(startRefused-->0)return {status:500,text:'busy'};builds++;built=!!buildOk[Math.min(builds-1,buildOk.length-1)];return {status:200,text:String(100+builds)};}
    if(p.startsWith('/java/file/get'))return file===null?{status:404,text:''}:{status:200,text:file};
    if(p.startsWith('/java/file/save')){file=decodeURIComponent(body.slice(5));built=false;return {status:200,text:'{}'};}
    if(p==='/java/file/delete'){file=null;return {status:200,text:'{"success":"true"}'};}
    return {status:404,text:''};};
  const session=async task=>{const r=running[Math.min(idle++,running.length-1)];if(r==='down')throw Error('The robot did not answer.');
    // As a real Control Hub: it names its op mode as a station connects, and is never asked.
    const state={opModeState:r?'running':'stopped',activeOpMode:r?'TeamAuto':'$Stop$Robot$',uiStateAt:Date.now(),telemetry:{lines:[]}};
    return task({ds:{state},until:async test=>{if(!test(state))throw Error('no answer');}});};
  const shell=async cmd=>{log.push('shell '+cmd.split(' ')[0]+' '+cmd.split(' ')[1]);
    if(cmd.startsWith('ls ')&&cmd.includes('OnBotJava.jar'))return '/sdcard/FIRST/java/build/jars/onBotJavaJar-1/OnBotJava.jar\n';
    // Torque's own file saved since the last build that worked
    if(cmd.includes('find ')&&!cmd.includes('! -name'))return file!==null&&!built?'/sdcard/FIRST/java/src/TorqueLink.java\n':'';
    if(cmd.includes('find '))return unbuilt?'/sdcard/FIRST/java/src/TeamAuto.java\n':'';return '';};
  return {serial,http,session,shell,log,file:()=>file};
}
// Each load is a fresh module, so "once per hub per visit" starts over; the 1 s build poll runs at once.
async function load(){const vm=require('node:vm'),ctx={console:{warn(){}},setTimeout:f=>setTimeout(f,0)};
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.link=link;',ctx);return ctx.link;}
const linkTest=(name,fn)=>test(name,{skip:!fs.existsSync(path.join(deps,'esbuild'))?'Build simulation dependencies first.':false},fn);
const put=(h,text)=>h.http('POST','/java/file/save?f=/src/TorqueLink.java','data='+encodeURIComponent(text));

linkTest('a hub without the link gets it, built, then the Robot Controller app restarts',async()=>{
  const {putWifiLink}=await load(),h=hub('A');
  assert.equal(await putWifiLink(h),true);
  assert.equal(h.file(),SOURCE,'the whole TorqueLink.java, byte for byte');
  assert.ok(h.log.includes('POST /java/file/save')&&h.log.includes('GET /java/build/start'));
  assert.equal(h.log.at(-1),'shell am force-stop','restarted last, after the build');
  assert.equal(await putWifiLink(h),undefined,'once per hub per visit');
});
linkTest('a hub whose link answers is left alone',async()=>{
  const {putWifiLink}=await load(),h=hub('B',{helper:true});
  await putWifiLink(h);assert.deepEqual([...h.log],['GET /torque/ping']);
});
linkTest('an older link is replaced by this version over the cable, its file kept first',async()=>{
  // The version 3 file on the hub: this one as it was before writes stopped taking Torque Debug's lines.
  const {putWifiLink}=await load(),h=hub('B3',{helper:true,version:3}),v3=SOURCE.replace('{\\"torque\\":6}','{\\"torque\\":3}'),kept=[];
  assert.notEqual(v3,SOURCE);await put(h,v3);
  assert.equal(await putWifiLink(h,{backup:(n,t)=>kept.push([n,t])}),true);assert.equal(h.file(),SOURCE);
  assert.deepEqual(kept,[['TorqueLink.java',v3]]);assert.equal(h.log.at(-1),'shell am force-stop');
});
linkTest('over Wi-Fi a version 3 link is left as it is: nothing is saved, built or restarted',async()=>{
  // A Wi-Fi carrier has no shell: it can't see the team's unbuilt code or restart the Robot Controller app (TorqueWifi.outdated says to plug in).
  const {putWifiLink}=await load(),h=hub('W3',{helper:true,version:3}),{shell,...wifi}=h;
  assert.equal(await putWifiLink({...wifi,kind:'wifi'}),undefined);assert.deepEqual([...h.log],[]);assert.equal(h.file(),null);
});
linkTest('the team’s code failing to build: nothing is added',async()=>{
  const {putWifiLink}=await load(),h=hub('C',{teamFails:true});
  await putWifiLink(h);assert.ok(!h.log.some(l=>/save|build\/start|shell/.test(l)));
});
linkTest('the team saved code it hasn’t built: nothing is added (it may not build), and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('H',{unbuilt:true});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/save|build\/start|shell am/.test(l)));
  await putWifiLink(h);assert.equal(h.log.filter(l=>l==='GET /torque/ping').length,2);
});
linkTest('why a hub refused the link is kept for the visit, and only while no later read tries again',async()=>{
  const {putWifiLink,linkRefused}=await load(),how=async h=>{await putWifiLink(h);await putWifiLink(h);return linkRefused(h.serial);};
  const theirs=hub('R1');await put(theirs,TEAM);
  assert.equal(await how(theirs),'theirs');assert.equal(await how(hub('R2',{buildOk:[false,true]})),'undone');
  assert.equal(await how(hub('R3',{teamFails:true})),'team-fails');assert.equal(await how(hub('R4',{unbuilt:true})),undefined);
  assert.equal(await how(hub('R5')),undefined);assert.equal(linkRefused('never read'),undefined);
});
linkTest('once the team’s code builds again the link goes on without a reload, and nothing is written before that',async()=>{
  const {putWifiLink,linkRefused}=await load(),writes=h=>h.log.filter(l=>/save|delete|build\/start|shell am/.test(l)).length;
  // The student's own Build press works: the hub's build answers are its last ones from then on.
  const fixed=h=>h.http('GET','/java/build/start');
  const fails=hub('F1',{teamFails:true});await putWifiLink(fails);await putWifiLink(fails);assert.equal(writes(fails),0);
  await fixed(fails);assert.equal(await putWifiLink(fails),true);assert.equal(linkRefused('F1'),undefined);assert.equal(fails.file(),SOURCE);
  // The link's own build and the one that undoes it failed; the caller has said so, so the next read says nothing more.
  const broken=hub('F2',{buildOk:[false,false,true]}),said=[],onHeld=t=>said.push(t);
  assert.equal(await putWifiLink(broken,{onHeld}),'broken');const n=writes(broken);
  await putWifiLink(broken,{onHeld});assert.deepEqual([writes(broken),said,linkRefused('F2')],[n,[],'team-fails']);
  await fixed(broken);assert.equal(await putWifiLink(broken),true);
  // A link that did not build where the team's code does is not tried again.
  const undone=hub('F3',{buildOk:[false,true]});assert.equal(await putWifiLink(undone),'undone');const m=undone.log.length;
  await putWifiLink(undone);assert.equal(undone.log.length,m);
});
linkTest('why the link has not gone on is said once per hub, and never for a hub that takes it',async()=>{
  for(const [opts,why] of [[{unbuilt:true},/not built\. Press Build/],[{running:[true]},/an op mode is running\. Stop the op mode/],[{teamFails:true},/does not build\. Fix it/]]){
    const {putWifiLink}=await load(),h=hub('HELD',opts),said=[],onHeld=t=>said.push(t);
    assert.equal(await putWifiLink(h,{onHeld}),undefined);await putWifiLink(h,{onHeld});
    assert.equal(said.length,1);assert.match(said[0],why);}
  const {putWifiLink}=await load(),said=[];assert.equal(await putWifiLink(hub('OK'),{onHeld:t=>said.push(t)}),true);assert.deepEqual(said,[]);
});
linkTest('only a true reason is said: not for a hub whose clock is not set, nor for a student who went to Drive during the build',async()=>{
  {const {putWifiLink}=await load(),h=hub('CLOCK'),said=[],shell=h.shell;let set=false;h.shell=async c=>!set&&c.includes('date +%Y')?'clock\nclock\n':shell(c);
    assert.equal(await putWifiLink(h,{onHeld:t=>said.push(t)}),undefined);assert.ok(!h.log.some(l=>/save|build\/start|shell am/.test(l)));
    set=true;assert.equal(await putWifiLink(h),true);assert.deepEqual(said,[]);}
  {const {putWifiLink}=await load(),h=hub('DRIVE'),said=[],http=h.http;let drive=false;h.http=async(m,p,b)=>{const r=await http(m,p,b);if(p==='/java/build/start')drive=true;return r;};
    const opts={still:()=>!drive,onHeld:t=>said.push(t)};assert.equal(await putWifiLink(h,opts),undefined);assert.ok(!h.log.includes('shell am force-stop'));
    drive=false;assert.equal(await putWifiLink(h,opts),true);assert.equal(h.log.filter(l=>l==='GET /java/build/start').length,1,'only the restart was left');assert.deepEqual(said,[]);}
});
linkTest('an older link that still answers: what is held back is its update',async()=>{
  for(const opts of [{unbuilt:true,linkBuilt:true},{running:[true]},{teamFails:true}]){
    const {putWifiLink}=await load(),h=hub('OLD',{helper:true,version:3,...opts}),said=[];await put(h,V3);
    await putWifiLink(h,{onHeld:t=>said.push(t)});assert.equal(said.length,1);assert.match(said[0],/^Torque can’t update its Wi-Fi link on this robot yet, because /);}
});
linkTest('OnBot Java already failing with Torque’s file on: it is taken off and built again',async()=>{
  const {putWifiLink}=await load(),h=hub('I',{teamFails:true,onHub:true});
  assert.equal(await putWifiLink(h),'undone');assert.equal(h.file(),null);assert.ok(!h.log.some(l=>/save|shell am/.test(l)));
});
linkTest('the cable dropping after the save: the file is taken off again',async()=>{
  const {putWifiLink}=await load(),h=hub('J',{startFails:1});
  assert.equal(await putWifiLink(h),'undone');assert.equal(h.file(),null);assert.ok(!h.log.some(l=>/shell am/.test(l)));
});
linkTest('an op mode running: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('D',{running:[true,false,false]});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/save|build\/start|shell am/.test(l)));
  assert.equal(await putWifiLink(h),true,'tried again once the op mode stopped');
});
linkTest('an op mode started during the build: no restart now, a later read restarts',async()=>{
  const {putWifiLink}=await load(),h=hub('E',{running:[false,true,false,false]});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/^shell am/.test(l)),'never restarted under a running op mode');
  assert.equal(await putWifiLink(h),true);assert.equal(h.log.filter(l=>/file\/save/.test(l)).length,1,'the file already there is not saved again');
});
linkTest('a build that fails takes the file off and builds again, so the team’s op modes come back',async()=>{
  const {putWifiLink}=await load(),h=hub('F',{buildOk:[false,true]});
  assert.equal(await putWifiLink(h),'undone');
  assert.equal(h.file(),null);assert.equal(h.log.filter(l=>/build\/start/.test(l)).length,2);assert.ok(!h.log.some(l=>/^shell am/.test(l)));
});
linkTest('the Robot Controller app not answering yet: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('G',{running:['down',false,false]});
  assert.notEqual(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/save|build\/start|shell am/.test(l)));
  assert.equal(await putWifiLink(h),true);
});
linkTest('an older link answering is replaced by this one',async()=>{
  const {putWifiLink}=await load(),h=hub('K',{helper:true,version:1,linkBuilt:true});await put(h,V1);const kept=[];
  assert.equal(await putWifiLink(h,{backup:(name,text)=>kept.push([name,text])}),true);assert.equal(h.file(),SOURCE);
  assert.deepEqual(kept,[['TorqueLink.java',V1]],'the older link is kept first');
});
linkTest('OnBot Java already failing: Torque’s file stays while an op mode runs, and a link that answers is never taken off',async()=>{
  let {putWifiLink}=await load(),h=hub('L',{teamFails:true,onHub:true,running:[true]});
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),SOURCE);assert.ok(!h.log.some(l=>/delete|build\/start/.test(l)));
  ({putWifiLink}=await load());h=hub('M',{teamFails:true,helper:true,version:2});await put(h,V2);
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),V2);assert.ok(!h.log.some(l=>/delete|build\/start/.test(l)));
});
linkTest('a build the robot won’t start is never taken for a finished one: no restart',async()=>{
  const {putWifiLink}=await load(),h=hub('N',{startRefused:2});
  assert.equal(await putWifiLink(h),undefined);assert.ok(!h.log.some(l=>/shell am/.test(l)));
});
linkTest('a failed update puts the older link back instead of taking it off',async()=>{
  const {putWifiLink}=await load(),h=hub('O',{helper:true,version:1,buildOk:[false,true]});await put(h,V1);
  assert.equal(await putWifiLink(h),'undone');assert.equal(h.file(),V1);
  assert.ok(!h.log.includes('POST /java/file/delete'));
});
linkTest('the undo’s build not running: the team is told to build',async()=>{
  const {putWifiLink}=await load(),h=hub('P',{buildOk:[false],startRefused:0});
  let n=0;const http=h.http;h.http=async(m,p,b,o)=>{if(p==='/java/build/start'&&++n>1)return {status:500,text:'busy'};return http(m,p,b,o);};
  assert.equal(await putWifiLink(h),'rebuild');assert.equal(h.file(),null);
});
linkTest('a copy that never built is taken off, not put back, when its build fails',async()=>{
  const {putWifiLink}=await load(),h=hub('Q',{onHub:true,buildOk:[false,true]});
  assert.equal(await putWifiLink(h),'undone');assert.equal(h.file(),null);
});
linkTest('a link that does not answer in time is not taken for none: nothing is taken off or written, and the next read asks again',async()=>{
  for(const [serial,opts,text] of [['PA',{helper:true,teamFails:true},SOURCE],['PB',{helper:true,version:3,linkBuilt:true,buildOk:[false,true]},V3]]){
    const {putWifiLink}=await load(),h=hub(serial,opts);await put(h,text);h.log.length=0;let slow=true;const http=h.http;
    h.http=async(m,p,b,o)=>{if(slow&&p==='/torque/ping')throw Error('The robot’s web server stopped answering.');return http(m,p,b,o);};
    assert.equal(await putWifiLink(h),undefined,serial);assert.equal(h.file(),text);assert.ok(!h.log.some(l=>/save|delete|build\/start|shell am/.test(l)));
    slow=false;await putWifiLink(h);assert.ok(h.log.includes('GET /torque/ping'));assert.equal(h.file(),text);}
});
linkTest('a build status lost on the way does not take off a link that built; one never read again leaves the file and says to build',async()=>{
  for(const [serial,lost,did] of [['BA',1,true],['BB',1e9,'rebuild']]){const {putWifiLink}=await load(),h=hub(serial),http=h.http;let n=lost;
    h.http=async(m,p,b,o)=>{if(p==='/java/build/status'&&h.log.includes('GET /java/build/start')&&n-->0)throw Error('The robot’s web server stopped answering.');return http(m,p,b,o);};
    assert.equal(await putWifiLink(h),did,serial);assert.equal(h.file(),SOURCE);assert.ok(!h.log.includes('POST /java/file/delete'));}
});
linkTest('the cable dropping before any build: no Build message, and a later read undoes it',async()=>{
  const {putWifiLink}=await load(),h=hub('R');let drop=true;const http=h.http;
  h.http=async(m,p,b,o)=>{if(drop&&(p==='/java/build/start'||p==='/java/file/delete'))throw Error('The Control Hub disconnected.');return http(m,p,b,o);};
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),SOURCE,'saved, never built');
  drop=false;assert.equal(await putWifiLink(h),true,'the next read builds it and finishes');
});
linkTest('a link answers but its file can’t be read back: nothing is written',async()=>{
  const {putWifiLink}=await load(),h=hub('S',{helper:true,version:1,onHub:true});const http=h.http;
  h.http=async(m,p,b,o)=>p.startsWith('/java/file/get')?{status:500,text:''}:http(m,p,b,o);
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),SOURCE);assert.ok(!h.log.some(l=>/save|delete|build\/start/.test(l)));
});
linkTest('an op mode started during a build that fails: the file goes back, but nothing builds under it',async()=>{
  const {putWifiLink}=await load(),h=hub('T',{running:[false,true,true],buildOk:[false,true]});
  assert.equal(await putWifiLink(h),'rebuild');assert.equal(h.file(),null);assert.equal(h.log.filter(l=>/build\/start/.test(l)).length,1);
});
linkTest('a build still running after 3 minutes: the team is told to build',async()=>{
  const {putWifiLink}=await load(),h=hub('U');const http=h.http;
  h.http=async(m,p,b,o)=>p==='/java/build/status'&&h.log.includes('GET /java/build/start')?{status:200,text:'{"completed":false,"running":true,"successful":false,"startTimestamp":101}'}:http(m,p,b,o);
  assert.equal(await putWifiLink(h),'rebuild');assert.ok(!h.log.some(l=>/shell am/.test(l)));
});
linkTest('this link already built but the app not restarted: only the restart is left',async()=>{
  const {putWifiLink}=await load(),h=hub('V',{onHub:true,linkBuilt:true});
  assert.equal(await putWifiLink(h),true);assert.ok(!h.log.some(l=>/save|build\/start/.test(l)));assert.equal(h.log.at(-1),'shell am force-stop');
});
linkTest('an older link answers and this copy was saved over it, never built: built now, so the team’s next build can’t fail on it',async()=>{
  let {putWifiLink}=await load(),h=hub('W',{helper:true,version:2,onHub:true});
  assert.equal(await putWifiLink(h),true);assert.equal(h.file(),SOURCE);assert.ok(!h.log.includes('POST /java/file/save'));assert.equal(h.log.at(-1),'shell am force-stop');
  ({putWifiLink}=await load());const g=hub('W2',{helper:true,version:2,onHub:true,buildOk:[false,true]});
  assert.equal(await putWifiLink(g),'undone','its build failing takes it off and builds again');assert.equal(g.file(),null);
});
linkTest('an update whose build failed while the older link still answers is taken off on a later visit, and OnBot Java builds again',async()=>{
  // v3 saved over v2, its build failed, and the tab closed before the undo: the Robot Controller still runs v2.
  for(const [serial,text] of [['X1',SOURCE],['X2',V3]]){const {putWifiLink}=await load(),h=hub(serial,{teamFails:true,helper:true,version:2});await put(h,text);
    assert.equal(await putWifiLink(h),'undone',serial);assert.equal(h.file(),null);assert.ok(h.log.includes('POST /java/file/delete')&&h.log.includes('GET /java/build/start'));
    assert.ok(!h.log.some(l=>/shell am/.test(l)));}
});
linkTest('a TorqueLink.java of the team’s own is never written over or taken off, and the student is told',async()=>{
  for(const [serial,opts] of [['TA',{}],['TB',{teamFails:true}],['TC',{helper:true,version:2}]]){
    for(const text of [TEAM,'// notes\n',V2+'\n// edited\n']){const {putWifiLink}=await load(),h=hub(serial,opts);await put(h,text);h.log.length=0;
      assert.equal(await putWifiLink(h),'theirs',serial);assert.equal(h.file(),text);assert.ok(!h.log.some(l=>/save|delete|build\/start|shell/.test(l)),serial);
      assert.equal(await putWifiLink(h),undefined,'said once a visit');}}
});
linkTest('a TorqueLink.java that can’t be read: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('RB');await put(h,TEAM);h.log.length=0;const http=h.http;let fail=true;
  h.http=async(m,p,b,o)=>fail&&p.startsWith('/java/file/get')?{status:500,text:''}:http(m,p,b,o);
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),TEAM);assert.ok(!h.log.some(l=>/file\/save|delete|build\/start/.test(l)));
  fail=false;assert.equal(await putWifiLink(h),'theirs','tried again');
});
linkTest('an older link that can’t be kept is not written over',async()=>{
  const {putWifiLink}=await load(),h=hub('KB',{helper:true,version:1,linkBuilt:true});await put(h,V1);h.log.length=0;
  assert.equal(await putWifiLink(h,{backup:async()=>{throw Error('full');}}),undefined);assert.equal(h.file(),V1);assert.ok(!h.log.some(l=>/save|delete|build\/start/.test(l)));
});
linkTest('a build that ran but can’t be followed lets a later read undo it',async()=>{
  const {putWifiLink}=await load(),h=hub('Y');const http=h.http;let stuck=true;
  h.http=async(m,p,b,o)=>stuck&&p==='/java/build/status'&&h.log.includes('GET /java/build/start')?{status:200,text:'{"completed":false,"running":true,"successful":false,"startTimestamp":101}'}:http(m,p,b,o);
  assert.equal(await putWifiLink(h),'rebuild');stuck=false;
  assert.equal(await putWifiLink(h),true,'the next read sees it built and restarts');
});
linkTest('no build ran after the save: the older link’s source goes back',async()=>{
  const {putWifiLink}=await load(),h=hub('Z',{helper:true,version:1,startRefused:9,linkBuilt:true});await put(h,V1);
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),V1);
});
linkTest('no build ran after the save of a new link: the copy is taken off again',async()=>{
  const {putWifiLink}=await load(),h=hub('AA',{startRefused:9});
  assert.equal(await putWifiLink(h),undefined);assert.equal(h.file(),null);
});
linkTest('still() false before the save: nothing is written, and a later read tries again',async()=>{
  const {putWifiLink}=await load(),h=hub('S1');
  assert.equal(await putWifiLink(h,{still:()=>false}),undefined);assert.equal(h.file(),null);
  assert.ok(!h.log.some(l=>/save|delete|build\/start|shell am/.test(l)));
  assert.equal(await putWifiLink(h),true,'tried again');
});
linkTest('still() false once the file is saved: no build, the file is taken off again',async()=>{
  const {putWifiLink}=await load(),h=hub('S2');let asks=0;
  assert.equal(await putWifiLink(h,{still:()=>++asks<2}),undefined);assert.equal(h.file(),null);
  assert.ok(h.log.includes('POST /java/file/save')&&!h.log.some(l=>/build\/start|shell am/.test(l)));
  assert.equal(await putWifiLink(h),true,'tried again');
});
linkTest('still() false just before the restart: no restart, and a later read only restarts',async()=>{
  const {putWifiLink}=await load(),h=hub('S3');let asks=0;
  assert.equal(await putWifiLink(h,{still:()=>++asks<3}),undefined);assert.equal(h.file(),SOURCE,'built and left on');
  assert.ok(!h.log.some(l=>/shell am/.test(l)),'never restarted');
  const builds=h.log.filter(l=>l==='GET /java/build/start').length;
  assert.equal(await putWifiLink(h),true);assert.equal(h.log.filter(l=>l==='GET /java/build/start').length,builds,'no second build');
  assert.equal(h.log.at(-1),'shell am force-stop');
});

linkTest('a save of the link that was cut short is written over, and never saved back',async()=>{
  const CUT=SOURCE.slice(0,600);assert.ok(CUT.includes('// Torque manages this file')&&!/class TorqueLink\b/.test(CUT));
  const {putWifiLink}=await load(),h=hub('CUT');await put(h,CUT);assert.equal(await putWifiLink(h),true);assert.equal(h.file(),SOURCE);
  const g=hub('CUT2',{helper:true,version:3,buildOk:[false,true]});await put(g,CUT);
  assert.equal(await putWifiLink(g),'undone');assert.equal(g.file(),null);
});

// What a real Control Hub says to a station (SDK 12): its op mode once, as it connects; while none runs, this line; and it can't be asked.
linkTest('idle: named stopped or the stop op mode’s line is idle; a named op mode, or a running robot that says neither, is not',async()=>{
  const {idle}=await load(),at=state=>({opModeState:'stopped',activeOpMode:'$Stop$Robot$',uiStateAt:0,telemetry:{lines:[]},robotState:'RUNNING',...state}),
    ask=state=>idle({session:task=>task({ds:{state},until:async test=>{if(!test(state))throw Error('late');}})});
  const still={telemetry:{lines:['Status : Robot is stopped']}},run={opModeState:'running',activeOpMode:'TeamAuto',uiStateAt:1};
  assert.equal(await ask(at(still)),true);assert.equal(await ask(at({uiStateAt:1})),true);
  assert.equal(await ask(at(run)),false);assert.equal(await ask(at({...still,...run})),false,'the name wins over a line a team op mode also prints');
  assert.equal(await ask(at({})),false);assert.equal(await ask(at({robotState:'STOPPED'})),true);
  await assert.rejects(ask(at({robotState:'UNKNOWN'})),/did not say whether an op mode is running/);
});

linkTest('first build, epoch dates after reboot, and reliable build evidence',async()=>{
  const {unbuilt}=await load();
  for(const [jar,out,startTimestamp,want] of [
    ['', '', -1,null],['','TeamAuto.java',-1,true],
    ['jar','old',-1,'clock'],['jar','old',Date.now(),false],
    ['jar','old',Date.now()+86400000,'clock'],['jar','old\nTeamAuto.java',Date.now(),true],
    ['jar','clock\nold',Date.now(),'clock']
  ]){
    const c={shell:async cmd=>cmd.startsWith('ls ')?jar:out,
      http:async()=>({status:200,text:JSON.stringify({startTimestamp,completed:true,running:false,successful:true})})};
    assert.equal(await unbuilt(c),want);
  }
});
