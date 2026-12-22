// Settings → Connect a robot to Wi-Fi, without its screen: puts Torque's Wi-Fi helper (src/onbot/TorqueWifi.java) on a Control Hub over
// the USB cable and asks it to join a Wi-Fi, try it again or forget it. c is the cable's carrier (web/usb.js) throughout.
// THE PASSWORD is an argument on its way into the body of one POST and nothing else: never a URL, a shell command, storage, the console,
// an error, a step or an answer.
import wifiSource from '../src/onbot/TorqueWifi.java';
import {MARK,idle,putFile,restartApp,takeOff,whyNot} from './wifi-link.js';

const FILE='TorqueWifi.java',PAGE='/torque/wifi',STATE='/sdcard/FIRST/settings/torque/wifi.properties',ECHO='/data/local/tmp/torque-cable-test.txt';
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),utf8=new TextEncoder();
const versionIn=t=>Number(/static final int VERSION = (\d+)/.exec(t)?.[1])||0;
// The version a TorqueWifi.java on the hub is, or 0 for one that isn't Torque's.
const wifiVersion=t=>t.includes(MARK)&&/\bclass TorqueWifi\b/.test(t)?versionIn(t)||1:0;
export const HUB_WIFI_VERSION=versionIn(wifiSource);

export function checkForm(name,password){
  if(!name)return 'name-empty';
  if(utf8.encode(name).length>32)return 'name-long';
  return !password||password.length>=8&&password.length<=63||/^[0-9a-f]{64}$/i.test(password)?'':'password-length';
}

// WRITES ON ROBOT: one temporary file, removed again. Whether the cable carries both ways and the robot is free, before anything changes.
export async function cableTest(c){
  const no=(why,detail)=>({ok:false,why,detail});
  // No spaces or line ends: the hub's shell may change those on their way back.
  const sent=[...crypto.getRandomValues(new Uint8Array(32768))].map(b=>String.fromCharCode(48+b%64)).join('');
  try{
    let got;try{await c.push(ECHO,utf8.encode(sent));got=await c.shell('cat '+ECHO);}finally{await c.shell('rm -f '+ECHO).catch(()=>{});}
    if(got!==sent)return no('echo',`Torque sent ${sent.length} characters and read back ${got.length}${got.length===sent.length?', not the same ones':''}.`);
  }catch(e){return no('cable',e.message);}
  try{
    const r=await c.http('GET','/js/rcInfo.json');
    if(r.status!==200)return no('app',`The Robot Controller app answered HTTP ${r.status}.`);
    JSON.parse(r.text);
    return await idle(c)?{ok:true}:no('op-mode','An op mode is running on the robot.');
  }catch(e){const why=whyNot(e);return no(why==='no-answer'?'app':why,e.message);}
}

// Throws only when the cable itself fails: an app that doesn't answer has no helper to talk to now.
export async function readWifi(c){
  let status;
  try{const r=await c.http('GET',PAGE,undefined,{timeout:5000});if(r.status===200)status=JSON.parse(r.text);}catch(e){if(whyNot(e)==='cable')throw e;}
  if(!(status?.version>0))return {helper:'missing',status:null};
  return {helper:status.version<HUB_WIFI_VERSION?'outdated':'ok',status};
}

// Reads the helper about once a second until done(status), for this many seconds, or until `misses` reads in a row fail. Answers the last
// status it heard, and whether that one was done. The clock is only for a hub that is slow to answer each read.
async function watch(c,seconds,misses,done){
  let status=null,missed=0;
  for(let i=0,end=Date.now()+seconds*1000;i<seconds&&Date.now()<end;i++){
    if(i)await sleep(1000);
    const s=(await readWifi(c).catch(()=>null))?.status;
    if(s){status=s;missed=0;if(done(s))return {status,done:true};}else if(++missed>=misses)break;
  }
  return {status,done:false};
}
const follow=async(c,onStep,step)=>{const r=await watch(c,180,10,s=>{if(s.step!==step)onStep?.(step=s.step,s);return s.state!=='moving';});return r.done?r.status:null;};

// One POST, then the move it started, to its end: {status} or {problem}. other: the robot was moving already, and that move was followed.
async function move(c,body,onStep){
  // A robot that never says it is ready may still move; one that never answers can't. A robot already moving is never ready.
  const before=(await watch(c,60,60,s=>s.ready||s.state==='moving')).status;
  if(!before)return {problem:'no-answer'};
  // Its error is dropped unread, and it is never sent again: the status says whether it arrived.
  let r=null;try{r=await c.http('POST',PAGE,body);}catch{}
  const other=r?.status===409&&r.text.trim()==='moving';
  if(r?.status===409&&!other)return {problem:'op-mode',status:before};
  if(r&&r.status!==200&&!other)return {problem:'no-answer',status:before};
  const status=await follow(c,onStep,other?'':before.step);
  // The answer was lost and the robot has done nothing since: the request never arrived, and what the status says is old.
  if(!status||!r&&status.log?.at(-1)===before.log?.at(-1))return {problem:'no-answer',status};
  return {status,other};
}
const no=(problem,status=null)=>({ok:false,problem,status});
// Anything thrown on the way (a cable pulled out) is an answer too.
const settle=work=>work().catch(e=>no(whyNot(e)));
// On the Wi-Fi asked for. A move someone else started can end on another one, and why it stopped says nothing about this one.
const landed=({problem,status,other},name)=>problem?no(problem,status):status.state==='on'&&status.name===name?{ok:true,status}
  :no(other?'moving':status.problem||(status.state==='on'?'moving':'error'),status);

// WRITES AND BUILDS ON ROBOT, restarts the Robot Controller app and changes the robot's Wi-Fi.
export const joinWifi=(c,name,password,{onStep,backup}={})=>settle(async()=>{
  const bad=checkForm(name,password);if(bad)return no(bad);
  const {helper,status}=await readWifi(c);
  // A helper taken off the hub still answers until the app restarts: without its file it would be gone at the next start.
  const gone=helper==='missing'||(await c.http('GET','/java/file/get?f=/src/'+FILE,undefined,{timeout:20000})).status===404;
  if(gone||helper==='outdated'){
    onStep?.('helper');
    const put=await putFile(c,{file:FILE,source:wifiSource,versionOf:wifiVersion,running:gone?0:status.version,backup,
      onBuild:()=>onStep?.('build'),onRestart:()=>onStep?.('restart')});
    if(put.did!==true)return no(put.why,status);
    if(!(await watch(c,90,90,s=>s.version>=HUB_WIFI_VERSION)).done)return no('no-answer');
  }
  return landed(await move(c,`do=join&name=${encodeURIComponent(name)}&password=${encodeURIComponent(password||'')}`,onStep),name);
});

// CHANGES THE ROBOT'S WI-FI: tries the Wi-Fi it has saved once more.
export const againWifi=(c,{onStep}={})=>settle(async()=>{
  const {status}=await readWifi(c);
  if(!status?.name)return no(status?'not-saved':'no-answer',status);
  return landed(await move(c,'do=again',onStep),status.name);
});

// CHANGES THE ROBOT'S WI-FI, WRITES AND BUILDS ON ROBOT: back to the robot's own Wi-Fi, with Torque's helper off the hub.
export const forgetWifi=(c,{onStep}={})=>settle(async()=>{
  const off=()=>{onStep?.('remove');return takeOff(c,{file:FILE,versionOf:wifiVersion});};
  // An app that has just started answers before its helper does.
  let heard=false;for(let i=0;i<10&&!heard;i++){if(i)await sleep(1000);heard=!!(await readWifi(c)).status;}
  if(!heard)return rescue(c,off,onStep);
  let went=await move(c,'do=forget',onStep);
  // That was another move, now over: ask again.
  if(went.other)went=await move(c,'do=forget',onStep);
  if(went.problem==='op-mode')return no('op-mode',went.status);
  // One that never finished, or stopped answering on the way, is dead. One that did not take the request is left as it is.
  if(went.problem)return went.status?no(went.problem,went.status):rescue(c,off,onStep);
  let {status}=went;
  // Still on a Wi-Fi, or another move again: this one never took place.
  if(went.other||status.state!=='own')return no('moving',status);
  if(!status.hotspot){
    // The helper keeps asking for the robot's own Wi-Fi; if that doesn't bring it back, a restart of the hub does.
    await sleep(20000);status=(await watch(c,10,10,()=>true)).status;
    if(!status)return rescue(c,off,onStep);
    if(status.opMode)return no('op-mode',status);
    if(!status.hotspot)return reboot(c);
  }
  if(status.name)return no(status.problem||'moving',status);
  // Android still has the network: the helper stays, so forgetting can be tried again.
  if(status.trying)return {ok:true,left:'android',build:''};
  return {ok:true,left:'',build:await off()};
});

// The helper doesn't answer at all: the robot's own Wi-Fi back over the cable alone. RESTARTS THE ROBOT CONTROLLER APP, and the hub if
// that is not enough. Android keeps the network, which only the helper can take out, but no longer turns its Wi-Fi on.
async function rescue(c,off,onStep){
  // Never under someone driving. An app too broken to say has no one driving it.
  try{if(!await idle(c))return no('op-mode');}catch(e){const why=whyNot(e);if(why!=='no-answer')return no(why);}
  await c.shell(`svc wifi disable; rm -f ${STATE} ${STATE}.tmp`);
  let build=await off();
  onStep?.('restart');await restartApp(c);
  for(let i=0;i<40;i++){await sleep(1000);
    if(/\binet 192\.168\.43\.1\//.test(await c.shell('ip -4 addr'))){
      // An app that was down could not take the file off before: once more when it is up.
      if(build==='left'){for(let w=0;w<40&&(await c.http('GET','/js/rcInfo.json',undefined,{timeout:5000}).catch(()=>null))?.status!==200;w++)await sleep(1000);
        build=await off();}
      return {ok:true,left:'android',build};}}
  return reboot(c);
}
// The cable drops as the hub goes down, so its answer is not waited for.
async function reboot(c){await Promise.race([c.shell('reboot').catch(()=>{}),sleep(3000)]);return no('rebooting');}
