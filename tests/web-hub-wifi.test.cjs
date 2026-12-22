'use strict';
require('./no-robot.cjs');
// web/hub-wifi.js puts Torque's Wi-Fi helper on a hub over the cable and follows its moves: it must write nothing on a robot in use or
// over the team's code, ask for each move once, always say how it ended, and keep the Wi-Fi password in one request body.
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
const OLD=SOURCE.replace(/static final int VERSION = \d+/,'static final int VERSION = 0');
const NAME='Pit & Lab + 50% = é网',PASS='made up+&=%é 1',said=[];
const gone=()=>Object.assign(Error('The Control Hub disconnected.'),{code:'disconnected'});
// A Control Hub as OnBot Java, the Robot Controller app and Torque's helper answer. moves: for each POST, the statuses the helper then
// walks through, one a read; null is a read that fails. The last one stays.
function hub({file=null,running=file!==null,moves=[],status={},opMode=false,station=false,unbuilt=false,teamFails=false,buildOk=[true],app=true,
  lose=null,post=null,address=true,wrong=''}={}){
  const log=[],posts=[],calls=[],files={};let builds=0,walk=[],built=file!==null;
  let now={version:1,state:'own',step:'own',problem:'',gaveUp:'',name:null,trying:null,address:null,hotspot:true,ready:true,peer:false,opMode:false,seen:[],log:['start'],...status};
  const h={serial:'H',log,posts,calls,files,file:()=>file,cut:false,set:s=>{now={...now,...s};}};
  const cable=()=>{if(h.cut)throw gone();};
  h.http=async(method,p,body,o)=>{cable();calls.push({p,body});log.push(method+' '+p.split('?')[0]);
    if(!app)throw Object.assign(Error('Nothing answered on the robot\'s port 8080.'),{code:'rc'});
    if(p==='/js/rcInfo.json')return {status:200,text:'{"networkName":"robot"}'};
    if(p==='/torque/wifi'){
      if(!running)return {status:500,text:'Mime type unknown'};
      if(method==='POST'){posts.push(body);
        if(lose==='before')throw Error(`lost ${body}`);
        if(post?.length){const r=post.shift();if(r)return r;}
        walk=[...(moves.shift()||[])];now={...now,problem:'',state:'moving',log:[...now.log,'moved']};
        if(lose==='after')throw Error(`lost ${body}`);
        return {status:200,text:JSON.stringify(now)};}
      if(walk.length){const s=walk.shift();if(!s)throw Error('The robot\'s web server stopped answering.');now={...now,...s};}
      return {status:200,text:JSON.stringify(now)};}
    if(p==='/java/build/status')return {status:200,text:JSON.stringify({completed:true,running:false,startTimestamp:builds?100+builds:teamFails?5:-1,
      successful:builds?buildOk[Math.min(builds-1,buildOk.length-1)]:!teamFails})};
    if(p==='/java/build/start'){builds++;built=file!==null&&!!buildOk[Math.min(builds-1,buildOk.length-1)];return {status:200,text:String(100+builds)};}
    if(p.startsWith('/java/file/get'))return file===null?{status:404,text:''}:{status:200,text:file};
    if(p.startsWith('/java/file/save')){file=decodeURIComponent(body.slice(5));built=false;return {status:200,text:'{}'};}
    if(p==='/java/file/delete'){assert.match(decodeURIComponent(body),/^delete=\["\/src\/TorqueWifi\.java"\]$/);file=null;return {status:200,text:'{}'};}
    return {status:404,text:''};};
  h.session=async task=>{cable();if(!app)throw Error('The Robot Controller app isn\'t running on the Control Hub.');
    if(station)throw Error('Another Driver Station is connected to this robot. Disconnect it, then try again.');
    const state={opModeState:'stopped',activeOpMode:'$Stop$Robot$',uiStateAt:0};
    return task({ds:{state,command(){Object.assign(state,{opModeState:opMode?'running':'stopped',activeOpMode:opMode?'TeamAuto':'$Stop$Robot$',uiStateAt:Date.now()});}},
      until:async t=>{if(!t(state))throw Error('no answer');}});};
  h.push=async(p,bytes)=>{cable();calls.push({p,body:Buffer.from(bytes).toString()});files[p]=Buffer.from(bytes).toString();};
  h.shell=async cmd=>{cable();calls.push({p:'shell',body:cmd});log.push('shell '+cmd);
    if(cmd.startsWith('cat '))return wrong||files[cmd.slice(4)];
    if(cmd.startsWith('rm -f '))delete files[cmd.slice(6)];
    if(cmd.startsWith('ls '))return '/sdcard/FIRST/java/build/jars/onBotJavaJar-1/OnBotJava.jar\n';
    if(cmd.includes('find ')){assert.ok(!cmd.includes('! -name')||cmd.includes('! -name TorqueLink.java ! -name TorqueWifi.java'),'neither Torque file is the team’s');
      return cmd.includes('! -name')?unbuilt?'/sdcard/FIRST/java/src/TeamAuto.java\n':'':file!==null&&!built?'/sdcard/FIRST/java/src/TorqueWifi.java\n':'';}
    if(cmd.startsWith('am force-stop')){app=true;running=built;now={...now,version:Number(/VERSION = (\d+)/.exec(file)?.[1])};}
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

wifiTest('the form',({checkForm,HUB_WIFI_VERSION})=>{
  assert.equal(HUB_WIFI_VERSION,Number(/static final int VERSION = (\d+)/.exec(SOURCE)[1]));
  for(const [name,password,want] of [['','12345678','name-empty'],['a'.repeat(32),'12345678',''],['a'.repeat(33),'','name-long'],['é'.repeat(17),'','name-long'],['Lab','',''],
    ['Lab','1234567','password-length'],['Lab','a'.repeat(63),''],['Lab','a'.repeat(64),''],['Lab','z'.repeat(64),'password-length'],['Lab','a'.repeat(65),'password-length']])
    assert.equal(checkForm(name,password),want,`${name} ${password}`);
});
wifiTest('the cable test sends, reads back and cleans up, and says what is wrong',async({cableTest})=>{
  const h=hub();assert.deepEqual(plain(await cableTest(h)),{ok:true});assert.deepEqual(h.files,{});
  assert.match(h.calls[0].body,/^[!-~]{32768}$/);
  const why=async o=>{const r=await cableTest(hub(o));assert.equal(r.ok,false);assert.ok(r.detail);return r.why;};
  assert.equal(await why({wrong:'something else'}),'echo');assert.equal(await why({app:false}),'app');
  assert.equal(await why({opMode:true}),'op-mode');assert.equal(await why({station:true}),'in-use');
  const cut=hub();cut.cut=true;assert.equal((await cableTest(cut)).why,'cable');
  const late=hub(),http=late.http;late.http=async(...a)=>{late.cut=true;return http(...a);};assert.equal((await cableTest(late)).why,'cable');
});
wifiTest('the helper is missing, outdated or ok, and only the cable failing throws',async({readWifi})=>{
  assert.deepEqual(plain(await readWifi(hub())),{helper:'missing',status:null});
  assert.deepEqual(plain(await readWifi(hub({app:false}))),{helper:'missing',status:null});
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
wifiTest('a hub with the helper is only asked; one taken off that still answers is put on again',async({joinWifi})=>{
  const h=hub({file:SOURCE,moves:[ON]});assert.equal((await joinWifi(h,NAME,PASS)).ok,true);assert.ok(!wrote(h));
  const g=hub({running:true,moves:[ON]});assert.equal((await joinWifi(g,NAME,PASS)).ok,true);assert.equal(g.file(),SOURCE);
});
wifiTest('an older helper is kept, then replaced',async({joinWifi})=>{
  const h=hub({file:OLD,status:{version:.5},moves:[ON]}),kept=[];
  assert.equal((await joinWifi(h,NAME,PASS,{backup:(n,t)=>kept.push([n,t])})).ok,true);
  assert.deepEqual(kept,[['TorqueWifi.java',OLD]]);assert.equal(h.file(),SOURCE);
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
  for(const problem of ['password','bad-password','needs-password','not-found','no-join','no-address','sign-in','security','store','save','kept','switch','hotspot','app','stuck','error']){
    const h=hub({file:SOURCE,moves:[failed(problem)]}),r=await joinWifi(h,NAME,PASS);assert.deepEqual([r.ok,r.problem,r.status.state],[false,problem,'own']);assert.equal(h.posts.length,1);}
});
wifiTest('a few failed reads are ridden out, and a hub that stops answering is given up on',async({joinWifi})=>{
  const some=[...ON];some.splice(2,0,...Array(9).fill(null));
  assert.equal((await joinWifi(hub({file:SOURCE,moves:[some]}),NAME,PASS)).ok,true);
  const h=hub({file:SOURCE,moves:[[ON[0],...Array(10).fill(null),...ON]]});assert.equal((await joinWifi(h,NAME,PASS)).problem,'no-answer');assert.equal(h.posts.length,1);
  assert.equal((await joinWifi(hub({file:SOURCE,moves:[[{step:'join'}]]}),NAME,PASS)).problem,'no-answer','moving for ever');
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
wifiTest('trying the saved Wi-Fi again asks once and installs nothing',async({againWifi})=>{
  const h=hub({file:SOURCE,status:{name:NAME},moves:[ON]});assert.equal((await againWifi(h)).ok,true);assert.deepEqual(h.posts,['do=again']);assert.ok(!wrote(h));
  assert.equal((await againWifi(hub({file:SOURCE,status:{name:NAME},moves:[failed('not-found')]}))).problem,'not-found');
  for(const [o,want] of [[{},'no-answer'],[{file:SOURCE},'not-saved']]){const g=hub(o);assert.equal((await againWifi(g)).problem,want);assert.equal(g.posts.length,0);}
});
wifiTest('forgetting takes the helper off and builds; the team’s unbuilt code leaves it on',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,moves:[FORGOT]}),steps=[];
  assert.deepEqual(plain(await forgetWifi(h,{onStep:s=>steps.push(s)})),{ok:true,left:'',build:''});
  assert.deepEqual(steps,['back','own','remove']);assert.deepEqual(h.posts,['do=forget']);assert.equal(h.file(),null);assert.ok(h.log.includes('GET /java/build/start'));
  assert.ok(!h.log.some(l=>/shell (am|svc|reboot)/.test(l)));
  const g=hub({file:SOURCE,status:SAVED,moves:[FORGOT],unbuilt:true});assert.deepEqual(plain(await forgetWifi(g)),{ok:true,left:'',build:'left'});assert.equal(g.file(),SOURCE);
  assert.equal((await forgetWifi(hub({file:SOURCE,status:SAVED,moves:[FORGOT],buildOk:[false]}))).build,'broken');
});
wifiTest('a network Android keeps leaves the helper on; an op mode refuses; another move is waited out',async({forgetWifi})=>{
  const h=hub({file:SOURCE,status:SAVED,moves:[[{state:'own',step:'own',name:null,trying:NAME,problem:'kept',hotspot:true}]]});
  assert.deepEqual(plain(await forgetWifi(h)),{ok:true,left:'android',build:''});assert.equal(h.file(),SOURCE);
  const g=hub({file:SOURCE,status:SAVED,post:[{status:409,text:'op-mode'}]});assert.equal((await forgetWifi(g)).problem,'op-mode');assert.ok(!wrote(g));
  const m=hub({file:SOURCE,status:SAVED,post:[{status:409,text:'moving'}],moves:[FORGOT]});assert.equal((await forgetWifi(m)).ok,true);assert.equal(m.posts.length,2);
});
wifiTest('a dead helper: the robot’s own Wi-Fi comes back over the cable, never under a driver',async({forgetWifi})=>{
  for(const o of [{file:SOURCE,running:false},{file:SOURCE,running:false,app:false},{file:SOURCE,status:SAVED,moves:[Array(200).fill(null)]},{file:SOURCE,status:SAVED,moves:[[{step:'back'}]]}]){
    const h=hub(o);assert.deepEqual(plain(await forgetWifi(h)),{ok:true,left:'android',build:''});assert.equal(h.file(),null);
    const at=s=>h.log.findIndex(l=>l.includes(s));assert.ok(at('svc wifi disable; rm -f /sdcard/FIRST/settings/torque/wifi.properties')>=0&&at('svc wifi')<at('shell am force-stop'));
    assert.ok(!h.log.includes('shell reboot'));}
  for(const [o,want] of [[{opMode:true},'op-mode'],[{station:true},'in-use']]){const h=hub(o);assert.equal((await forgetWifi(h)).problem,want);assert.ok(!wrote(h));}
  const cut=hub({file:SOURCE});cut.cut=true;assert.equal((await forgetWifi(cut)).problem,'cable');
});
wifiTest('the hub is restarted once, and only when its own Wi-Fi does not come back',async({forgetWifi})=>{
  const reboots=h=>h.log.filter(l=>l==='shell reboot').length;
  const h=hub({address:false});assert.equal((await forgetWifi(h)).problem,'rebooting');assert.equal(reboots(h),1);
  const stuck=[{state:'own',step:'own',name:null,trying:null,problem:'stuck',hotspot:false}];
  const g=hub({file:SOURCE,status:SAVED,moves:[stuck]});assert.equal((await forgetWifi(g)).problem,'rebooting');assert.equal(reboots(g),1);
  const late=hub({file:SOURCE,status:SAVED,moves:[[...stuck,null,{hotspot:true}]]});assert.deepEqual(plain(await forgetWifi(late)),{ok:true,left:'',build:''});assert.equal(reboots(late),0);
  const used=hub({file:SOURCE,status:SAVED,moves:[[...stuck,null,{opMode:true}]]});assert.equal((await forgetWifi(used)).problem,'op-mode');assert.equal(reboots(used),0);
  const busy={status:409,text:'moving'},on=hub({file:SOURCE,status:SAVED,post:[busy,busy]});assert.equal((await forgetWifi(on)).problem,'moving','on a Wi-Fi, not stuck');assert.ok(!wrote(on));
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
