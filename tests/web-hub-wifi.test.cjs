'use strict';
require('./no-robot.cjs');
// web/hub-wifi.js puts Torque's Wi-Fi helper on a hub over the cable and follows its moves: it must write nothing on a robot in use or
// over the team's code, ask for each move once, always say how it ended, never stop the app under a driver, and keep the Wi-Fi password in
// one request body.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  const wire={name:'wire',setup(b){b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:'module.exports={session:(c,task)=>c.session(task)}'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/hub-wifi.js')],bundle:true,write:false,format:'iife',
    globalName:'wifi',platform:'browser',target:'es2022',loader:{'.java':'text'},plugins:[wire]}).then(r=>r.outputFiles[0].text);
}
const SOURCE=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueWifi.java'),'utf8');
const VERSION=Number(/static final int VERSION = (\d+)/.exec(SOURCE)[1]);
const OLD=SOURCE.replace(/static final int VERSION = \d+/,'static final int VERSION = 0');
const NAME='Pit & Lab + 50% = é网',PASS='made up+&=% 1',said=[];
const STATE='/sdcard/FIRST/settings/torque/wifi.properties';
const gone=()=>Object.assign(Error('The Control Hub disconnected.'),{code:'disconnected'});
// A Control Hub as OnBot Java, the Robot Controller app and Torque's helper answer. moves: for each POST, the statuses the helper then
// walks through, one a read; null is a read that fails. The last one stays. note: the helper's file of what it joins; full: its storage
// takes no change. idles: what each Driver Station session in turn throws; opFrom: the first session that finds an op mode. boot: how
// many requests port 8080 ignores first, as an app that is still starting.
function hub({file=null,running=file!==null,moves=[],status={},opMode=false,station=false,unbuilt=false,teamFails=false,buildOk=[true],app=true,
  lose=null,post=null,address=true,wrong='',note=null,full=false,idles=[],opFrom=0,listening=true,boot=0,
  link=true,linkFile=null,cutBuild=0,serial='H'}={}){
  const log=[],posts=[],calls=[],files={};let builds=0,walk=[],built=file!==null,linkBuilt=false,sessions=0;
  let now={version:VERSION,state:'own',step:'own',problem:'',gaveUp:'',name:null,trying:null,address:null,hotspot:true,ready:true,peer:false,opMode:false,seen:[],log:['start'],...status};
  const h={serial,log,posts,calls,files,file:()=>file,linkFile:()=>linkFile,linked:()=>link,note:()=>note,sessions:()=>sessions,cut:false,set:s=>{now={...now,...s};},down:n=>{boot=n;}};
  const cable=()=>{if(h.cut)throw gone();};
  const down=text=>Object.assign(Error(text),{code:'rc'});
  h.http=async(method,p,body,o)=>{cable();calls.push({p,body});log.push(method+' '+p.split('?')[0]);
    if(boot>0){boot--;throw down('Nothing answered on the robot\'s port 8080.');}
    if(!app)throw down('Nothing answered on the robot\'s port 8080.');
    if(p==='/js/rcInfo.json')return {status:200,text:'{"networkName":"robot"}'};
    // Torque's Wi-Fi link (src/onbot/TorqueLink.java): most hubs have it already. It answers once it is built and the app restarted.
    if(p==='/torque/ping')return link?{status:200,text:'{"torque":6}'}:{status:500,text:'Mime type unknown'};
    if(p.includes('TorqueLink')){
      if(p.startsWith('/java/file/get'))return linkFile===null?{status:404,text:''}:{status:200,text:linkFile};
      if(p.startsWith('/java/file/save')){linkFile=decodeURIComponent(body.slice(5));linkBuilt=false;return {status:200,text:'{}'};}}
    if(p==='/java/file/delete'&&decodeURIComponent(body).includes('TorqueLink')){linkFile=null;return {status:200,text:'{}'};}
    if(p==='/torque/wifi'){
      if(!running)return {status:500,text:'Mime type unknown'};
      if(method==='POST'){posts.push(body);
        if(lose==='before')throw Error(`lost ${body}`);
        if(post?.length){const r=post.shift();if(r)return r;}
        walk=[...(moves.shift()||[])];now={...now,problem:'',state:'moving',log:[...now.log,'moved']};
        if(lose==='after')throw Error(`lost ${body}`);
        return {status:200,text:JSON.stringify(now)};}
      // As the helper's save(): with nothing to remember it takes its own note off.
      if(walk.length){const s=walk.shift();if(!s)throw Error('The robot\'s web server stopped answering.');now={...now,...s};if(s.state==='own'&&!now.name&&!now.trying&&!full)note=null;}
      return {status:200,text:JSON.stringify(now)};}
    if(p==='/java/build/status')return {status:200,text:JSON.stringify({completed:true,running:false,startTimestamp:builds?100+builds:teamFails?5:-1,
      successful:builds?buildOk[Math.min(builds-1,buildOk.length-1)]:!teamFails})};
    if(p==='/java/build/start'){builds++;const good=!!buildOk[Math.min(builds-1,buildOk.length-1)];built=file!==null&&good;linkBuilt=linkFile!==null&&good;
      // The cable goes while this build runs.
      if(builds===cutBuild)h.cut=true;return {status:200,text:String(100+builds)};}
    if(p.startsWith('/java/file/get'))return file===null?{status:404,text:''}:{status:200,text:file};
    if(p.startsWith('/java/file/save')){file=decodeURIComponent(body.slice(5));built=false;return {status:200,text:'{}'};}
    if(p==='/java/file/delete'){assert.match(decodeURIComponent(body),/^delete=\["\/src\/TorqueWifi\.java"\]$/);file=null;return {status:200,text:'{}'};}
    return {status:404,text:''};};
  h.session=async task=>{cable();sessions++;const thrown=idles.shift();if(!app)throw down('The Robot Controller app isn\'t running on the Control Hub.');
    if(thrown)throw thrown;
    if(station)throw Error('Another Driver Station is connected to this robot. Disconnect it, then try again.');
    // As a real Control Hub: it names its op mode as a station connects, and is never asked.
    const runs=opMode||opFrom>0&&sessions>=opFrom,state={opModeState:runs?'running':'stopped',activeOpMode:runs?'TeamAuto':'$Stop$Robot$',uiStateAt:Date.now(),telemetry:{lines:[]}};
    return task({ds:{state},
      until:async t=>{if(!t(state))throw Error('no answer');}});};
  h.push=async(p,bytes)=>{cable();calls.push({p,body:Buffer.from(bytes).toString()});files[p]=Buffer.from(bytes).toString();};
  const listed=()=>note===null?'':STATE+'\n';
  h.shell=async cmd=>{cable();calls.push({p:'shell',body:cmd});log.push('shell '+cmd);
    if(cmd.startsWith('cat /proc/net/udp'))return '  sl  local_address\n'+(app&&listening?'   2: 00000000000000000000000000000000:5194 0\n':'');
    if(cmd.startsWith('cat '))return wrong||files[cmd.slice(4)];
    if(cmd.startsWith('rm -f '+STATE)){if(!full)note=null;return listed();}
    if(cmd.startsWith('rm -f '))delete files[cmd.slice(6)];
    if(cmd===`ls ${STATE} 2>/dev/null`)return listed();
    if(cmd.startsWith("grep '^name='"))return /^name=.*/m.exec(note||'')?.[0]||'';
    if(cmd==='ls /sdcard/FIRST/java/src/TorqueWifi.java 2>/dev/null')return file===null?'':'/sdcard/FIRST/java/src/TorqueWifi.java\n';
    if(cmd.startsWith('grep -E '))return (note||'').split('\n').filter(l=>/^(name|trying)=/.test(l)).join('\n');
    if(cmd.startsWith('ls '))return '/sdcard/FIRST/java/build/jars/onBotJavaJar-1/OnBotJava.jar\n';
    if(cmd.includes('find ')&&cmd.includes('-name TorqueLink.java -mtime')&&!cmd.includes('! -name'))return linkFile!==null&&!linkBuilt?'/sdcard/FIRST/java/src/TorqueLink.java\n':'';
    if(cmd.includes('find ')){assert.ok(!cmd.includes('! -name')||cmd.includes('! -name TorqueLink.java ! -name TorqueWifi.java'),'neither Torque file is the team’s');
      return cmd.includes('! -name')?unbuilt?'/sdcard/FIRST/java/src/TeamAuto.java\n':'':file!==null&&!built?'/sdcard/FIRST/java/src/TorqueWifi.java\n':'';}
    // The rescue's one command rewrites the note; a later test runs that shell for real.
    if(cmd.startsWith('am force-stop')){if(!full&&/^name=/m.test(note||''))note=note.replace(/^trying=.*\n/m,'').replace(/^name=/m,'trying=');
      app=true;running=built;link||=linkBuilt;now={...now,version:Number(/VERSION = (\d+)/.exec(file)?.[1])};}
    if(cmd==='ip -4 addr')return address?'3: wlan0\n    inet 192.168.43.1/24 brd 192.168.43.255\n':'3: wlan0\n    inet 192.168.43.10/24\n';
    return '';};
  return h;
}
async function load(){const ctx={setTimeout:f=>setTimeout(f,0),TextEncoder,crypto:globalThis.crypto,
    console:Object.fromEntries(['log','info','warn','error','debug'].map(k=>[k,(...a)=>said.push(a.map(String).join(' '))]))};
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.wifi=wifi;',ctx);return ctx.wifi;}
const wifiTest=(name,fn)=>test(name,{skip:!fs.existsSync(path.join(deps,'esbuild'))?'Build simulation dependencies first.':false},async()=>fn(await load()));
const plain=x=>JSON.parse(JSON.stringify(x)),wrote=h=>h.log.some(l=>/file\/save|delete|build\/start|shell am|shell svc|shell reboot|shell rm/.test(l));
const ON=[{step:'leave',hotspot:false,ready:false},{step:'look'},{step:'look'},{step:'join'},{step:'address'},{state:'on',step:'on',name:NAME,address:'10.0.0.9',ready:true}];
const failed=problem=>[{step:'leave',hotspot:false},{step:'join'},{step:'back'},{state:'own',step:'own',problem,hotspot:problem!=='stuck'}];
const SAVED={state:'on',step:'on',name:NAME,hotspot:false},FORGOT=[{step:'back'},{state:'own',step:'own',name:null,trying:null,hotspot:true}];

wifiTest('the form',({checkForm,nearName,HUB_WIFI_VERSION})=>{
  assert.equal(HUB_WIFI_VERSION,VERSION);
  for(const [name,password,want] of [['','12345678','name-empty'],['a'.repeat(32),'12345678',''],['a'.repeat(33),'','name-long'],['é'.repeat(17),'','name-long'],['Lab','','needs-password'],
    ['Lab','1234567','password-length'],['Lab','é','password-length'],['Lab','a'.repeat(8),''],['Lab',' ~+&=%~ ',''],['Lab','a'.repeat(63),''],['Lab','a'.repeat(64),''],['Lab','F'.repeat(64),''],
    ['Lab','z'.repeat(64),'password-length'],['Lab','a'.repeat(65),'password-length'],['Lab','abcdefgé','bad-password'],['Lab','12345678\t','bad-password'],['Lab','pass🙂word','bad-password']])
    assert.equal(checkForm(name,password),want,`${name} ${password}`);
  assert.ok(SOURCE.includes('password.matches("[0-9A-Fa-f]{64}|[ -~]{8,63}")'),'the helper still has the rule checkForm follows');
  for(const [name,seen,want] of [["Sam's iPhone",['Lab','Sam’s iPhone'],'Sam’s iPhone'],['lab ',['Lab'],'Lab'],['Lab',['LAB','lab'],''],['Lab',['Lab'],''],['Lab',['Lab 2'],''],['Lab',undefined,'']])
    assert.equal(nearName(name,seen),want,`${name} among ${seen}`);
});
wifiTest('the cable test sends, reads back and cleans up, and says what is wrong',async({cableTest})=>{
  const h=hub();assert.deepEqual(plain(await cableTest(h)),{ok:true});assert.deepEqual(h.files,{});
  assert.match(h.calls[0].body,/^[!-~]{32768}$/);
  const why=async o=>{const r=await cableTest(hub(o));assert.equal(r.ok,false);assert.ok(r.detail);return r.why;};
  assert.equal(await why({wrong:'something else'}),'echo');assert.equal(await why({app:false}),'app');
  assert.equal(await why({opMode:true}),'op-mode');assert.equal(await why({station:true}),'in-use');
  const cut=hub();cut.cut=true;assert.equal((await cableTest(cut)).why,'cable');
  const late=hub(),http=late.http;late.http=async(...a)=>{late.cut=true;return http(...a);};assert.equal((await cableTest(late)).why,'cable');
  // While the helper is moving, the driving link is closed: the test passes without asking for op modes.
  const moving=hub({file:SOURCE,status:{state:'moving'},station:true});assert.deepEqual(plain(await cableTest(moving)),{ok:true});assert.equal(moving.sessions(),0);
});
wifiTest('the helper is missing, outdated or ok, and only the cable failing throws',async({readWifi})=>{
  assert.deepEqual(plain(await readWifi(hub())),{helper:'missing',status:null});
  assert.deepEqual(plain(await readWifi(hub({app:false}))),{helper:'no-answer',status:null});
  for(const text of ['<html>','{}']){const odd=hub();odd.http=async()=>({status:200,text});assert.equal((await readWifi(odd)).helper,'no-answer');}
  assert.equal((await readWifi(hub({file:SOURCE}))).helper,'ok');
  assert.equal((await readWifi(hub({file:SOURCE,status:{version:.5}}))).helper,'outdated');
  const h=hub({file:SOURCE});h.cut=true;await assert.rejects(readWifi(h),/disconnected/);
});
wifiTest('a hub without the helper gets it, then joins with one request, step by step',async({joinWifi})=>{
  const h=hub({moves:[ON]}),steps=[];
  const r=await joinWifi(h,NAME,PASS,{onStep:s=>steps.push(s)});
  assert.equal(r.ok,true);assert.equal(r.status.address,'10.0.0.9');assert.equal(h.file(),SOURCE);
  assert.deepEqual(steps,['helper','build','restart','leave','look','join','address','on']);
  assert.deepEqual(h.posts,[`do=join&name=${encodeURIComponent(NAME)}&password=${encodeURIComponent(PASS)}`]);
  // As the helper's URLDecoder reads it.
  assert.deepEqual(Object.fromEntries(new URLSearchParams(h.posts[0])),{do:'join',name:NAME,password:PASS});
});
// An older helper that works.
const EARLIER=SOURCE.replace(/static final int VERSION = \d+/,`static final int VERSION = ${VERSION-1}`);
wifiTest('a helper that is only slow to answer is never taken off or written over',async({joinWifi})=>{
  // Its page times out; the team's code does not build, so taking it off would leave the robot without it for good.
  const slow=(o,reads=Infinity)=>{const h=hub({file:EARLIER,status:{version:VERSION-1},teamFails:true,...o}),http=h.http;let n=0;h.http=async(m,p,...a)=>{if(m==='GET'&&p==='/torque/wifi'&&n++<reads)throw Error('The robot did not answer in time.');return http(m,p,...a);};return h;};
  for(const o of [{},{teamFails:false,buildOk:[false,true]}]){const h=slow(o),r=await joinWifi(h,NAME,PASS);assert.equal(r.problem,'no-answer');assert.equal(h.file(),EARLIER);assert.ok(!wrote(h),h.log.join('\n'));assert.deepEqual(h.posts,[]);}
  // Only the first read was slow: the next one hears it, and the update that does not build puts the working helper back.
  const h=slow({teamFails:false,buildOk:[false,true]},1);assert.equal((await joinWifi(h,NAME,PASS)).problem,'build');assert.equal(h.file(),EARLIER);
});
wifiTest('a hub with the helper is only asked; one taken off that still answers is put on again',async({joinWifi})=>{
  const h=hub({file:SOURCE,moves:[ON]});assert.equal((await joinWifi(h,NAME,PASS)).ok,true);assert.ok(!wrote(h));
  const g=hub({running:true,moves:[ON]});assert.equal((await joinWifi(g,NAME,PASS)).ok,true);assert.equal(g.file(),SOURCE);
  // One bad answer is read again, with nothing restarted.
  const n=hub({file:SOURCE,moves:[ON]}),http=n.http;let odd=1;n.http=async(m,p,...a)=>p==='/torque/wifi'&&odd-->0?{status:200,text:'?'}:http(m,p,...a);
  assert.equal((await joinWifi(n,NAME,PASS)).ok,true);assert.ok(!wrote(n));
  // Saved and never started: the app has no such page, so the file is checked and the app restarted.
  const off=hub({file:SOURCE,running:false,moves:[ON]});assert.equal((await joinWifi(off,NAME,PASS)).ok,true);assert.ok(off.log.some(l=>l.startsWith('shell am ')));
});
wifiTest('an older helper is kept, then replaced',async({joinWifi})=>{
  const h=hub({file:OLD,status:{version:.5},moves:[ON]}),kept=[];
  assert.equal((await joinWifi(h,NAME,PASS,{backup:(n,t)=>kept.push([n,t])})).ok,true);
  assert.deepEqual(kept,[['TorqueWifi.java',OLD]]);assert.equal(h.file(),SOURCE);
  const full=hub({file:OLD,status:{version:.5}});
  assert.equal((await joinWifi(full,NAME,PASS,{backup:()=>{throw Error('The quota has been exceeded.');}})).problem,'backup');
  assert.ok(!wrote(full));assert.equal(full.file(),OLD);
});
wifiTest('nothing is written on a robot in use, over the team’s code or for a bad form',async({joinWifi})=>{
  for(const [o,want] of [[{opMode:true},'op-mode'],[{station:true},'in-use'],[{unbuilt:true},'unbuilt'],[{teamFails:true},'team-fails'],
    [{file:'public class TorqueWifi {}',running:false},'theirs'],[{app:false},'no-answer']]){
    const h=hub(o),r=await joinWifi(h,NAME,PASS);assert.deepEqual([r.ok,r.problem],[false,want]);assert.ok(!wrote(h),want);assert.equal(h.posts.length,0);}
  const h=hub();assert.equal((await joinWifi(h,NAME,'short')).problem,'password-length');assert.equal(h.log.length,0);
  h.cut=true;assert.equal((await joinWifi(h,NAME,PASS)).problem,'cable');
});
wifiTest('a build the helper breaks is undone',async({joinWifi})=>{
  const h=hub({buildOk:[false,true]});assert.equal((await joinWifi(h,NAME,PASS)).problem,'build');
  assert.equal(h.file(),null);assert.equal(h.posts.length,0);assert.ok(!h.log.some(l=>/shell am/.test(l)));
  assert.equal((await joinWifi(hub({buildOk:[false,false]}),NAME,PASS)).problem,'team-fails');
});
wifiTest('every way the helper stops short comes back as its problem',async({joinWifi})=>{
  for(const problem of ['password','bad-password','needs-password','not-found','no-join','no-address','handshake','open','taken','sign-in','security','store','save','kept','switch','hotspot','app','stuck','forgotten','error']){
    const h=hub({file:SOURCE,moves:[failed(problem)]}),r=await joinWifi(h,NAME,PASS);assert.deepEqual([r.ok,r.problem,r.status.state],[false,problem,'own']);assert.equal(h.posts.length,1);}
});
wifiTest('a few failed reads are ridden out, and a hub that stops answering is given up on',async({joinWifi})=>{
  const some=[...ON];some.splice(2,0,...Array(9).fill(null));
  assert.equal((await joinWifi(hub({file:SOURCE,moves:[some]}),NAME,PASS)).ok,true);
  const h=hub({file:SOURCE,moves:[[ON[0],...Array(10).fill(null),...ON]]});assert.equal((await joinWifi(h,NAME,PASS)).problem,'no-answer');assert.equal(h.posts.length,1);
  const r=await joinWifi(hub({file:SOURCE,moves:[[{step:'join'}]]}),NAME,PASS);
  assert.deepEqual([r.problem,r.status,r.last.step],['no-answer',null,'join'],'moving for ever: the last word heard comes apart from status');
});
wifiTest('a lost answer is settled by the status, never by asking again',async({joinWifi})=>{
  const h=hub({file:SOURCE,moves:[ON],lose:'after'});assert.equal((await joinWifi(h,NAME,PASS)).ok,true);assert.equal(h.posts.length,1);
  const g=hub({file:SOURCE,lose:'before',status:{problem:'lost'}});assert.equal((await joinWifi(g,NAME,PASS)).problem,'no-answer','not the old problem');assert.equal(g.posts.length,1);
});
wifiTest('409: an op mode is said, and a move already running is followed but never taken for this one',async({joinWifi})=>{
  const busy=text=>({status:409,text});
  assert.equal((await joinWifi(hub({file:SOURCE,post:[busy('op-mode')]}),NAME,PASS)).problem,'op-mode');
  for(const [end,want] of [[{state:'on',step:'on',name:NAME},undefined],[{state:'on',step:'on',name:'Other'},'moving'],[{state:'own',step:'own',problem:'not-found'},'moving']]){const h=hub({file:SOURCE,status:{state:'moving',step:'join',ready:false},post:[busy('moving')]}),http=h.http;
    h.http=async(m,...a)=>{const r=await http(m,...a);if(m==='POST')h.set(end);return r;};
    const r=await joinWifi(h,NAME,PASS);assert.equal(r.problem,want);assert.equal(r.ok,!want);assert.equal(h.posts.length,1);}
});
wifiTest('trying the saved Wi-Fi again puts a newer helper on first, and needs no password',async({againWifi})=>{
  const old=SOURCE.replace(/VERSION = \d+/,'VERSION = 1'),kept=[],h=hub({file:old,status:{name:NAME,version:1},moves:[ON]});
  const r=await againWifi(h,{backup:(file,text)=>kept.push(text)});
  assert.equal(r.ok,true);assert.deepEqual(h.posts,['do=again']);assert.equal(h.file(),SOURCE);assert.deepEqual(kept,[old]);
});
wifiTest('an older helper that cannot be replaced still joins from the robot’s own Wi-Fi, and says why on the Wi-Fi',async({againWifi})=>{
  const old=SOURCE.replace(/VERSION = \d+/,'VERSION = 1'),status={name:NAME,version:1},backup=()=>{};
  for(const [why,o] of [['unbuilt',{unbuilt:true}],['team-fails',{teamFails:true}],['build',{buildOk:[false,true]}]]){
    const h=hub({file:old,status,moves:[ON],...o});assert.equal((await againWifi(h,{backup})).ok,true,why);assert.deepEqual(h.posts,['do=again'],why);assert.equal(h.file(),old,why);
    const on=hub({file:old,status:{...status,state:'on',address:'10.0.0.9'},...o});assert.equal((await againWifi(on,{backup})).problem,why);assert.deepEqual(on.posts,[],why);}
  // What the try left behind is told: a build that failed twice, and a newer copy that never built, taken off.
  const broken=hub({file:old,status,moves:[ON],buildOk:[false]});assert.equal((await againWifi(broken,{backup})).problem,'team-fails');assert.deepEqual(broken.posts,[]);
  const off=hub({file:SOURCE,running:true,status,moves:[ON],teamFails:true});assert.equal((await againWifi(off,{backup})).problem,'build');assert.deepEqual(off.posts,[]);assert.equal(off.file(),null);
  // Never under an op mode.
  const busy=hub({file:old,status,moves:[ON],opMode:true});assert.equal((await againWifi(busy,{backup})).problem,'op-mode');assert.deepEqual(busy.posts,[]);
  // Its file is gone from OnBot Java while it still answers: put there anew.
  const gone=hub({file:null,running:true,status,moves:[ON]});assert.equal((await againWifi(gone,{backup})).ok,true);assert.equal(gone.file(),SOURCE);
});
wifiTest('trying the saved Wi-Fi again asks once and installs nothing',async({againWifi})=>{
  const h=hub({file:SOURCE,status:{name:NAME},moves:[ON]});assert.equal((await againWifi(h)).ok,true);assert.deepEqual(h.posts,['do=again']);assert.ok(!wrote(h));
  assert.equal((await againWifi(hub({file:SOURCE,status:{name:NAME},moves:[failed('not-found')]}))).problem,'not-found');
  for(const [o,want] of [[{},'no-answer'],[{file:SOURCE},'not-saved']]){const g=hub(o);assert.equal((await againWifi(g)).problem,want);assert.equal(g.posts.length,0);}
});
const short=r=>[r.ok,r.left,r.build],rm=h=>h.log.findIndex(l=>l.startsWith('shell rm -f '+STATE));
wifiTest('forgetting takes the helper off and builds; the team’s unbuilt code leaves it on',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,moves:[FORGOT],note:'name=Lab\n'}),steps=[];
  assert.deepEqual(short(await forgetWifi(h,{onStep:s=>steps.push(s)})),[true,'','']);
  assert.equal(h.note(),null);assert.ok(rm(h)>h.log.indexOf('POST /torque/wifi'),'the note goes once the helper says nothing is held');
  // Storage that takes no change keeps the note, which is said.
  assert.deepEqual(short(await forgetWifi(hub({file:SOURCE,status:SAVED,moves:[FORGOT],note:'name=Lab\n',full:true}))),[true,'file','']);
  assert.deepEqual(steps,['back','own','remove']);assert.deepEqual(h.posts,['do=forget']);assert.equal(h.file(),null);assert.ok(h.log.includes('GET /java/build/start'));
  assert.ok(!h.log.some(l=>/shell (am|svc|reboot)/.test(l)));
  const g=hub({file:SOURCE,status:SAVED,moves:[FORGOT],unbuilt:true});assert.deepEqual(short(await forgetWifi(g)),[true,'','left']);assert.equal(g.file(),SOURCE);
  assert.equal((await forgetWifi(hub({file:SOURCE,status:SAVED,moves:[FORGOT],buildOk:[false]}))).build,'broken');
});
wifiTest('a network Android keeps leaves the helper and the note on; an op mode refuses; another move is waited out',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,note:'trying=Lab\n',moves:[[{state:'own',step:'own',name:null,trying:NAME,problem:'kept',hotspot:true}]]});
  const r=await forgetWifi(h);assert.deepEqual(short(r),[true,'android','']);assert.equal(r.status.trying,NAME);
  assert.equal(h.file(),SOURCE);assert.ok(rm(h)<0,'the only record of what Android holds');
  const g=hub({file:SOURCE,status:SAVED,post:[{status:409,text:'op-mode'}]});assert.equal((await forgetWifi(g)).problem,'op-mode');assert.ok(!wrote(g));
  const m=hub({file:SOURCE,status:SAVED,post:[{status:409,text:'moving'}],moves:[FORGOT]});assert.equal((await forgetWifi(m)).ok,true);assert.equal(m.posts.length,2);
});
wifiTest('an op mode that starts after the request is said as one, whatever the move was',async({joinWifi,againWifi,forgetWifi})=>{
  const used=(at={})=>[[{state:'own',step:'own',problem:'in-use',...at}]],on={state:'on',step:'on',name:NAME};
  assert.equal((await joinWifi(hub({file:SOURCE,moves:used()}),NAME,PASS)).problem,'op-mode');
  assert.equal((await joinWifi(hub({file:SOURCE,status:SAVED,moves:used(on)}),NAME,PASS)).problem,'op-mode','not ok although it is on that Wi-Fi');
  assert.equal((await againWifi(hub({file:SOURCE,status:{name:NAME},moves:used()}))).problem,'op-mode');
  for(const o of [{status:SAVED,moves:used(on)},{status:{trying:NAME},moves:used()}]){const h=hub({file:SOURCE,...o});assert.equal((await forgetWifi(h)).problem,'op-mode');assert.ok(!wrote(h));}
});
wifiTest('ok is never said while the helper reports a problem',async({joinWifi})=>{
  for(const problem of ['bad-password','save']){
    const r=await joinWifi(hub({file:SOURCE,status:SAVED,moves:[[{state:'on',step:'on',name:NAME,problem}]]}),NAME,PASS);assert.deepEqual([r.ok,r.problem],[false,problem]);}
});
wifiTest('an app that restarts on the way is said as that; a request refused during a start’s wait is not',async({joinWifi,againWifi,forgetWifi})=>{
  const back=at=>[[{step:'leave',hotspot:false},{state:'own',step:'start',problem:'',hotspot:true,...at}]];
  const r=await againWifi(hub({file:SOURCE,status:{name:NAME},moves:back()}));assert.deepEqual([r.ok,r.problem,r.status.name],[false,'restarted',NAME]);
  assert.equal((await forgetWifi(hub({file:SOURCE,status:SAVED,moves:back()}))).problem,'restarted');
  // A first Wi-Fi is not saved yet, so a helper that starts again says only that one may be left over.
  const j=await joinWifi(hub({file:SOURCE,moves:back({step:'',problem:'leftover',name:null,trying:NAME})}),NAME,PASS);assert.deepEqual([j.problem,j.status.name],['restarted',null]);
  assert.equal((await joinWifi(hub({file:SOURCE,status:{step:'start'},moves:back({problem:'save'})}),NAME,PASS)).problem,'save');
});
wifiTest('a request the helper refuses to take is said for what it is',async({joinWifi,againWifi})=>{
  const says=status=>[{status,text:'No.'}];
  assert.equal((await againWifi(hub({file:SOURCE,status:{name:NAME},post:says(400)}))).problem,'not-saved');
  for(const status of [400,403,500])assert.equal((await joinWifi(hub({file:SOURCE,post:says(status)}),NAME,PASS)).problem,'error');
});
wifiTest('a request lost behind another move never takes that move’s reason',async({joinWifi})=>{
  const h=hub({file:SOURCE,status:{state:'moving',step:'join',ready:false}}),http=h.http;
  h.http=async(m,...a)=>{if(m!=='POST')return http(m,...a);h.set({state:'own',step:'own',problem:'password',log:['start','theirs']});throw Error('lost');};
  assert.equal((await joinWifi(h,NAME,PASS)).problem,'moving');
});
wifiTest('a robot that is not ready is waited for and said once; going back does not wait',async({joinWifi,forgetWifi})=>{
  const steps=[],h=hub({file:SOURCE,status:{ready:false},moves:[ON]}),http=h.http;let reads=0;
  h.http=async(m,p,...a)=>{if(m==='GET'&&p==='/torque/wifi'&&++reads===4)h.set({ready:true});return http(m,p,...a);};
  assert.equal((await joinWifi(h,NAME,PASS,{onStep:s=>steps.push(s)})).ok,true);assert.equal(steps.filter(s=>s==='wait').length,1);assert.equal(steps[0],'wait');
  const g=hub({file:SOURCE,status:{...SAVED,ready:false},moves:[FORGOT]});steps.length=0;
  assert.equal((await forgetWifi(g,{onStep:s=>steps.push(s)})).ok,true);assert.ok(!steps.includes('wait'));
  assert.ok(g.log.indexOf('POST /torque/wifi')<=2,'one read to hear it, one before the request');
});
wifiTest('a cable that goes is said at once, and whether the robot was already on its way',async({joinWifi,againWifi,forgetWifi})=>{
  const cut=(o,when)=>{const h=hub({file:SOURCE,...o}),http=h.http;h.http=async(m,p,...a)=>{if(when(m,p,h))h.cut=true;if(h.cut)throw gone();return http(m,p,...a);};return h;};
  const after=(m,p,h)=>h.posts.length>0,at=m=>m==='POST';
  for(const [work,o] of [[h=>joinWifi(h,NAME,PASS),{moves:[ON]}],[againWifi,{status:{name:NAME},moves:[ON]}],[forgetWifi,{status:SAVED,moves:[FORGOT]}]]){
    for(const when of [after,at]){const h=cut(o,when);assert.deepEqual(plain(await work(h)),{ok:false,problem:'cable',status:null,begun:true});assert.ok(h.log.length<12,'no long wait');}}
  const early=await joinWifi(cut({},(m,p)=>p==='/torque/wifi'),NAME,PASS);assert.deepEqual(plain(early),{ok:false,problem:'cable',status:null});
  // A robot that was already moving when it was first asked.
  let reads=0;const busy=await joinWifi(cut({status:{state:'moving',ready:false},post:[{status:409,text:'moving'}]},(m,p)=>p==='/torque/wifi'&&++reads>3),NAME,PASS);
  assert.equal(busy.begun,true);
});
wifiTest('an app still starting is waited for, and a hub that holds nothing of Torque’s is left alone',async({forgetWifi})=>{
  const late=hub({file:SOURCE,status:SAVED,moves:[FORGOT],boot:30});assert.deepEqual(short(await forgetWifi(late)),[true,'','']);
  assert.ok(!late.log.some(l=>/shell (am|svc|reboot)/.test(l)),'no rescue for an app that was only starting');
  for(const o of [{},{file:'public class TorqueWifi {}',running:false}]){const h=hub(o);assert.deepEqual(short(await forgetWifi(h)),[true,'','']);assert.ok(!wrote(h));}
  // A note with no helper goes, with no restart, while the robot hosts its own Wi-Fi.
  for(const o of [{note:'#Torque\n'},{note:'#Torque\n',file:'public class TorqueWifi {}',running:false}]){
    const h=hub(o);assert.deepEqual(short(await forgetWifi(h)),[true,'','']);assert.equal(h.note(),null);assert.ok(!h.log.some(l=>/shell (am|svc|reboot)/.test(l)));}
  assert.deepEqual(short(await forgetWifi(hub({note:'#Torque\n',full:true}))),[true,'file','']);
  // One that names a Wi-Fi is the only word that the hub may hold its password: kept, and said so at every press.
  for(const note of ['trying=Lab\n','name=Lab\n']){const h=hub({note});
    for(let i=0;i<2;i++)assert.deepEqual(short(await forgetWifi(h)),[true,'unknown','']);
    assert.equal(h.note(),note);assert.ok(!wrote(h));}
});
wifiTest('a dead helper: the robot’s own Wi-Fi comes back over the cable, and the note stays as one nothing joins',async({forgetWifi})=>{
  for(const o of [{running:false},{running:false,app:false},{status:SAVED,moves:[Array(200).fill(null)]},{status:SAVED,moves:[[{step:'back'}]],listening:false,idles:[Error('no answer')]}]){
    const h=hub({file:SOURCE,note:'#Torque\nname=Lab\ntrying=Old\n',...o}),r=await forgetWifi(h);assert.deepEqual(short(r),[true,'unknown','']);assert.equal(h.file(),null);
    assert.equal(h.note(),'#Torque\ntrying=Lab\n');assert.ok(rm(h)<0);
    const one=h.log.filter(l=>l.startsWith('shell am force-stop'));assert.equal(one.length,1);
    const order=['am force-stop','s/^name=/trying=/','svc wifi disable','am start'].map(x=>one[0].indexOf(x));
    assert.ok(order.every((at,i)=>at>(i?order[i-1]:-1)),'stopped, note, Wi-Fi off, started');
    assert.ok(!h.log.includes('shell reboot'));}
  assert.deepEqual(short(await forgetWifi(hub({file:SOURCE,running:false,note:'name=Lab\n',full:true}))),[true,'file','']);
  const cut=hub({file:SOURCE});cut.cut=true;assert.equal((await forgetWifi(cut)).problem,'cable');
});
wifiTest('the rescue’s own shell turns name= into trying= and leaves any other note alone',async({forgetWifi})=>{
  const h=hub({file:SOURCE,running:false});await forgetWifi(h);
  const command=h.log.find(l=>l.startsWith('shell am force-stop')).slice(6),dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'torque-note-')),note=path.join(dir,'wifi.properties');
  const run=text=>{fs.writeFileSync(note,text);fs.writeFileSync(note+'.tmp','half');
    require('node:child_process').execFileSync('/bin/sh',['-c','am(){ :; }; svc(){ :; }; '+command.replace(STATE,note)]);
    assert.deepEqual(fs.readdirSync(dir),['wifi.properties']);return fs.readFileSync(note,'utf8');};
  try{
    assert.equal(run('#Torque: the Wi-Fi this robot joins\ntrying=Old\nname=Pit Lab\ngaveUp=\n'),'#Torque: the Wi-Fi this robot joins\ntrying=Pit Lab\ngaveUp=\n');
    assert.equal(run('trying=Old\nunfinished=1\n'),'trying=Old\nunfinished=1\n');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
wifiTest('the rescue never stops the app under a driver, also one who arrives while it works',async({forgetWifi})=>{
  const dead=o=>hub({file:SOURCE,running:false,...o}),stopped=h=>h.log.some(l=>/shell (am|svc|reboot)/.test(l));
  for(const [o,want] of [[{opMode:true},'op-mode'],[{station:true},'in-use']]){const h=dead(o);assert.equal((await forgetWifi(h)).problem,want);assert.ok(!wrote(h));}
  // The file stays (the team has unbuilt code), so the second question is the second session.
  for(const [o,want] of [[{opFrom:2},'op-mode'],[{idles:[undefined,Error('Another Driver Station is connected to this robot.')]},'in-use']]){
    const h=dead({unbuilt:true,...o});assert.equal((await forgetWifi(h)).problem,want);assert.equal(h.sessions(),2);assert.ok(!stopped(h),want);}
  const restarted=()=>Object.assign(Error('Torque restarted its USB link.'),{code:'USB_RELAY_RESTARTED'});
  assert.equal((await forgetWifi(dead({idles:[restarted()]}))).left,'unknown','asked once more');
  for(const idles of [[restarted(),restarted()],[Error('The robot did not say whether an op mode is running.')]]){
    const h=dead({idles});assert.equal((await forgetWifi(h)).problem,'no-answer');assert.ok(!wrote(h));}
});
wifiTest('a file the rescue could not take off is taken off once the robot can say no op mode runs',async({forgetWifi})=>{
  // Down at first; after the restart the web server answers before the driving link does.
  const late=()=>Error('The robot did not say whether an op mode is running.'),h=hub({file:SOURCE,running:false,app:false,idles:[undefined,undefined,late(),late()]});
  assert.deepEqual(short(await forgetWifi(h)),[true,'unknown','']);assert.equal(h.file(),null);assert.ok(h.sessions()>4);
});
wifiTest('the hub is restarted once, and only when its own Wi-Fi does not come back',async({forgetWifi})=>{
  const reboots=h=>h.log.filter(l=>l==='shell reboot').length;
  const h=hub({address:false,note:'name=Lab\n'});assert.equal((await forgetWifi(h)).problem,'rebooting');assert.equal(reboots(h),1);
  assert.equal(h.log.lastIndexOf('shell true'),h.log.indexOf('shell reboot')-1);
  const stuck=[{state:'own',step:'own',name:null,trying:null,problem:'stuck',hotspot:false}];
  const g=hub({file:SOURCE,status:SAVED,moves:[stuck]}),r=await forgetWifi(g);assert.deepEqual([r.problem,r.status.problem],['rebooting','stuck']);assert.equal(reboots(g),1);
  // A cable already gone is not called a restart; the restart's own error, as the hub goes down, is.
  for(const [which,want] of [['true','cable'],['reboot','rebooting']]){const x=hub({file:SOURCE,status:SAVED,moves:[stuck]}),shell=x.shell;
    x.shell=async cmd=>{if(cmd===which)throw gone();return shell(cmd);};assert.equal((await forgetWifi(x)).problem,want);assert.equal(reboots(x),0);}
  const late=hub({file:SOURCE,status:SAVED,moves:[[...stuck,null,{hotspot:true}]]});assert.deepEqual(short(await forgetWifi(late)),[true,'','']);assert.equal(reboots(late),0);
  const used=hub({file:SOURCE,status:SAVED,moves:[[...stuck,null,{opMode:true}]]});assert.equal((await forgetWifi(used)).problem,'op-mode');assert.equal(reboots(used),0);
  const busy={status:409,text:'moving'},on=hub({file:SOURCE,status:SAVED,post:[busy,busy]});assert.equal((await forgetWifi(on)).problem,'moving','on a Wi-Fi, not stuck');assert.ok(!wrote(on));
});
wifiTest('an app that restarts under a move is waited for, not taken for a dead helper',async({joinWifi,againWifi,forgetWifi})=>{
  // The app says nothing at all for a while after the request, far longer than the ten reads a silent helper gets.
  const quiet=(o,requests)=>{const h=hub({file:SOURCE,...o}),http=h.http;h.http=async(m,p,...a)=>{const r=await http(m,p,...a);if(m==='POST'&&p==='/torque/wifi')h.down(requests);return r;};return h;};
  const back=[[{state:'own',step:'start',problem:'',hotspot:true}]];
  assert.equal((await againWifi(quiet({status:{name:NAME},moves:back},80))).problem,'restarted');
  const h=quiet({status:SAVED,note:'name=Lab\n',moves:[[{state:'own',step:'own',name:null,trying:null,hotspot:true}]]},80);
  assert.deepEqual(short(await forgetWifi(h)),[true,'','']);assert.ok(!h.log.some(l=>/shell (am|svc|reboot)/.test(l)),'no rescue for a restart');
  // Silence that never ends is given up on, after about 90 s of it.
  const dead=quiet({moves:[[{state:'on',step:'on',name:NAME}]]},1e9);assert.equal((await joinWifi(dead,NAME,PASS)).problem,'no-answer');assert.ok(dead.calls.length<250);
});
wifiTest('a restart under Go back leaves the Wi-Fi called left over: it is asked to be forgotten again',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,moves:[[{state:'own',step:'',problem:'leftover',name:null,trying:NAME}],FORGOT]});
  assert.deepEqual(short(await forgetWifi(h)),[true,'','']);assert.deepEqual(h.posts,['do=forget','do=forget']);
});
wifiTest('no Driver Station of Torque’s calls off a start, or waits on a robot without its own Wi-Fi',async({cableTest})=>{
  for(const status of [{step:'start'},{hotspot:false,problem:'stuck'}]){const h=hub({file:SOURCE,status,station:true});assert.equal((await cableTest(h)).ok,true);assert.equal(h.sessions(),0);}
});
wifiTest('someone who connects while the helper goes on stops the request, and the helper is said to be on',async({joinWifi,againWifi})=>{
  for(const [o,want] of [[{station:true},'in-use'],[{opMode:true},'op-mode']]){
    const h=hub({file:SOURCE,...o});assert.equal((await joinWifi(h,NAME,PASS)).problem,want);assert.equal(h.posts.length,0);
    const g=hub({file:SOURCE,status:{...SAVED},...o}),r=await againWifi(g);assert.deepEqual([r.problem,r.added,g.posts.length],[want,undefined,0]);}
  // Found just before the request, after the helper was added.
  const h=hub({idles:[undefined,undefined,Error('Another Driver Station is connected to this robot.')]});
  const late=hub({opFrom:2}),r=await joinWifi(late,NAME,PASS);
  assert.deepEqual([r.problem,r.added,late.file()===SOURCE,late.posts.length],['op-mode',true,true,0],'found after the build');
  const u=await joinWifi(h,NAME,PASS);assert.deepEqual([u.problem,u.added,h.posts.length],['in-use',true,0]);
});
wifiTest('a cable that goes while the page itself is at work says which work, and the next Go back finishes it',async({forgetWifi})=>{
  const builds=h=>h.log.filter(l=>l==='GET /java/build/start').length;
  for(const [o,cutAt,phase] of [[{status:SAVED,moves:[FORGOT,FORGOT]},l=>l.includes('/java/build/start'),'remove'],[{status:SAVED,moves:[FORGOT,FORGOT]},l=>l.includes('/java/file/delete'),'remove'],
    [{running:false},l=>l.startsWith('am force-stop'),'rescue']]){
    const h=hub({file:SOURCE,note:'name=Lab\n',...o}),http=h.http,shell=h.shell;let armed=true;
    const at=l=>{if(armed&&cutAt(l)){armed=false;h.cut=true;}};
    h.http=async(m,p,...a)=>{at(p);return http(m,p,...a);};h.shell=async cmd=>{at(cmd);return shell(cmd);};
    const r=await forgetWifi(h);assert.deepEqual([r.problem,r.phase],['cable',phase]);
    h.cut=false;const before=builds(h),again=await forgetWifi(h,{rebuild:true});
    assert.deepEqual([again.ok,again.build,h.file(),builds(h)>before],[true,'',null,true],phase);}
  // Cut between the delete and the build, which v6 leaves with no file and no note: asked plainly there is nothing to do, and no
  // helper of the last build is left unsaid when the page knows better. A build that cannot run then is not a file still there.
  for(const running of [true,false]){
    const h=hub({running,moves:[FORGOT]});assert.deepEqual(short(await forgetWifi(h)),[true,'','']);assert.equal(builds(h),0);
    const g=hub({running,moves:[FORGOT]});assert.deepEqual(short(await forgetWifi(g,{rebuild:true})),[true,'','']);assert.equal(builds(g),1);
    assert.equal((await forgetWifi(hub({running,moves:[FORGOT],unbuilt:true}),{rebuild:true})).build,'rebuild');}
});
wifiTest('a build that could not run after the file was taken off is not called a file still there',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,moves:[FORGOT],opFrom:2});
  assert.deepEqual(short(await forgetWifi(h)),[true,'','rebuild']);assert.equal(h.file(),null);
});
wifiTest('what the robot said before a rescue is not handed back after it',async({forgetWifi})=>{
  const r=await forgetWifi(hub({file:SOURCE,note:'name=Lab\n',status:SAVED,moves:[Array(200).fill(null)]}));assert.deepEqual([r.ok,r.left,r.status],[true,'unknown',null]);
});
wifiTest('the password is in the body of the one POST and nowhere else',async({joinWifi})=>{
  const secrets=[PASS,encodeURIComponent(PASS),JSON.stringify(PASS).slice(1,-1)],holds=x=>secrets.some(s=>String(x).includes(s));
  for(const o of [{moves:[ON]},{file:OLD,status:{version:.5},moves:[ON]},{moves:[failed('password')]},{file:SOURCE,lose:'before'},{file:SOURCE,lose:'after',moves:[ON]},{buildOk:[false,true]},{opMode:true}]){
    said.length=0;const h=hub(o),heard=[];
    const r=await joinWifi(h,NAME,PASS,{onStep:(...a)=>heard.push(a),backup:(...a)=>heard.push(a)});
    assert.ok(!holds(JSON.stringify([r,heard,said,h.log,h.files])));
    const found=h.calls.filter(x=>holds(x.p)||holds(x.body));
    assert.equal(found.length,h.posts.length);assert.ok(h.posts.length<=1);
    for(const x of found){assert.equal(x.p,'/torque/wifi');assert.equal(x.body,h.posts[0]);}}
});
wifiTest('a save that was cut short is still Torque’s: written over or removed, never put back',async({joinWifi,forgetWifi})=>{
  const CUT=SOURCE.slice(0,4000);assert.ok(!/class TorqueWifi\b/.test(CUT));
  const h=hub({file:CUT,running:false,moves:[ON]});assert.equal((await joinWifi(h,NAME,PASS)).ok,true);assert.equal(h.file(),SOURCE);
  const g=hub({file:CUT,running:false});assert.equal((await forgetWifi(g)).ok,true);assert.equal(g.file(),null);
  // Also beside a helper that still answers after its file was taken off and saved again only in part.
  const on=hub({file:CUT,running:true,moves:[ON]});assert.equal((await joinWifi(on,NAME,PASS)).ok,true);assert.equal(on.file(),SOURCE);
  // Beside an older helper that answers, a build that fails takes the cut copy off rather than saving it back.
  const old=hub({file:CUT,status:{version:.5},buildOk:[false,true]});assert.equal((await joinWifi(old,NAME,PASS)).problem,'build');assert.equal(old.file(),null);
});
wifiTest('a Go back in an app the helper does not know keeps the helper and says which',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,note:'name=Lab\n',moves:[[{state:'own',step:'own',name:null,trying:NAME,problem:'app',hotspot:true}]]});
  assert.deepEqual(short(await forgetWifi(h)),[true,'app','']);assert.equal(h.file(),SOURCE);assert.ok(rm(h)<0);
});
const LINK=fs.readFileSync(path.join(__dirname,'../src/onbot/TorqueLink.java'),'utf8');
wifiTest('a robot without the Wi-Fi link gets it first, and the join is asked after both restarts',async({joinWifi})=>{
  const h=hub({link:false,moves:[ON]}),steps=[];
  const r=await joinWifi(h,NAME,PASS,{onStep:s=>steps.push(s)});
  assert.equal(r.ok,true);assert.equal(r.link,undefined);assert.equal(h.linkFile(),LINK);assert.equal(h.file(),SOURCE);
  assert.deepEqual(steps.slice(0,4),['link','helper','build','restart']);
  const at=find=>h.log.map((l,i)=>find(l)?i:-1).filter(i=>i>=0),restarts=at(l=>l.startsWith('shell am force-stop'));
  assert.equal(restarts.length,2);assert.equal(at(l=>l==='GET /java/build/start').length,2);
  assert.ok(at(l=>l==='POST /java/file/save')[0]<restarts[0]&&restarts[1]<at(l=>l==='POST /torque/wifi')[0]);
  const has=hub({moves:[ON]});assert.equal((await joinWifi(has,NAME,PASS)).ok,true);assert.ok(!has.calls.some(c=>/TorqueLink/.test(c.p)));assert.equal(has.log.filter(l=>l==='GET /java/build/start').length,1,'the helper’s own build only');
});
wifiTest('a link that stops half way is said, whatever the helper then does',async({joinWifi})=>{
  // An op mode starts while the link is built: it is on the robot, so "nothing was changed" would not be so.
  const used=hub({link:false,opFrom:2}),u=await joinWifi(used,NAME,PASS);
  assert.deepEqual([u.problem,u.linked,u.added,used.linkFile()===LINK,used.posts.length],['op-mode',true,undefined,true,0]);
  // The cable goes while it is built: said as that work, with the build that may be missing.
  const cut=hub({link:false,cutBuild:1,moves:[ON]}),c=await joinWifi(cut,NAME,PASS);
  assert.deepEqual([c.problem,c.phase,c.link,cut.posts.length],['cable','link','rebuild',0]);
  // Plugged in again the same press finishes it.
  cut.cut=false;assert.equal((await joinWifi(cut,NAME,PASS)).ok,true);assert.ok(cut.linked());
  // The link does not build: taken off, and the join goes on.
  const no=hub({serial:'NOBUILD',link:false,buildOk:[false,true,true],moves:[ON]}),n=await joinWifi(no,NAME,PASS);
  assert.deepEqual([n.ok,n.link,no.linkFile()],[true,undefined,null]);
  // The link's file was there and never built, and an op mode starts while it is built: said as the link, though nothing was saved.
  const there=hub({serial:'THERE',link:false,linkFile:LINK,opFrom:2}),t=await joinWifi(there,NAME,PASS);
  assert.deepEqual([t.problem,t.linked],['op-mode',true]);
  // Neither does the team's code without it: a helper already there joins, and the answer still says so.
  const broken=hub({serial:'BROKEN',link:false,file:SOURCE,buildOk:[false],moves:[ON]}),b=await joinWifi(broken,NAME,PASS);
  assert.deepEqual([b.ok,b.link],[true,'broken']);
});

wifiTest('clock recovery is scoped to one join, including both tools, and checks again after approval',async({joinWifi})=>{
  for(const mode of ['approve','cancel','edited','running']){
    const h=hub({serial:'dates-'+mode,link:false,file:mode==='cancel'?SOURCE:null,moves:[ON],opMode:mode==='running'});
    const shell=h.shell;let prompts=0;
    h.shell=cmd=>cmd.includes('! -name')?Promise.resolve(prompts&&mode==='edited'?'clock\n/sdcard/FIRST/java/src/Team.java':'old'):shell(cmd);
    const r=await joinWifi(h,NAME,PASS,{askBuild:()=>{prompts++;return mode!=='cancel';}});
    assert.equal(prompts,1,mode);
    if(mode==='approve'){assert.ok(r.ok);assert.ok(h.linked());assert.equal(h.file(),SOURCE);}
    else{
      assert.equal(h.posts.length,0,mode);
      assert.equal(h.linkFile(),null);
      assert.ok(!h.log.includes('GET /java/build/start'));
      assert.equal(r.problem,{cancel:'clock',edited:'unbuilt',running:'op-mode'}[mode]);
    }
  }
});
