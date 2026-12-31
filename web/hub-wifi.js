// Control Hub tools → Set up Hub Wi-Fi, without its screen: puts Torque's Wi-Fi helper (src/onbot/TorqueWifi.java) on a Control Hub over
// the USB cable and asks it to join a Wi-Fi, try it again or forget it. c is the cable's carrier (web/usb.js) throughout.
// THE PASSWORD is an argument on its way into the body of one POST and nothing else: never a URL, a shell command, storage, the console,
// an error, a step or an answer.
import wifiSource from '../src/onbot/TorqueWifi.java';
import {MARK,STOP_APP,START_APP,idle,putFile,putWifiLink,takeOff,whyNot} from './wifi-link.js';

const FILE='TorqueWifi.java',PAGE='/torque/wifi',STATE='/sdcard/FIRST/settings/torque/wifi.properties',ECHO='/data/local/tmp/torque-cable-test.txt',HUB_FILE='/sdcard/FIRST/java/src/'+FILE;
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),utf8=new TextEncoder();
const versionIn=t=>Number(/static final int VERSION = (\d+)/.exec(t)?.[1])||0;
// The version a TorqueWifi.java on the hub is, or 0 for one that isn't Torque's. The mark without the class is a save that was cut
// short: newer than any that answers, so it is only written over or removed, never put back.
const wifiVersion=t=>!t.includes(MARK)?0:/\bclass TorqueWifi\b/.test(t)?versionIn(t)||1:Infinity;
export const HUB_WIFI_VERSION=versionIn(wifiSource);

export function checkForm(name,password){
  if(!name)return 'name-empty';
  if(utf8.encode(name).length>32)return 'name-long';
  if(!password)return 'needs-password';
  // The helper's own rule (src/onbot/TorqueWifi.java), so nothing is put on a robot only to be refused there.
  if(/^(?:[0-9A-Fa-f]{64}|[ -~]{8,63})$/.test(password))return '';
  return password.length<8||password.length>63?'password-length':'bad-password';
}
// The one Wi-Fi the robot saw that is name but for its quote marks (an iPhone's hotspot has a curly one), its capitals or the spaces around it.
export function nearName(name,seen){
  const plain=n=>n.replace(/[‘’]/g,"'").replace(/[“”]/g,'"').trim().toLowerCase(),like=(seen||[]).filter(n=>plain(n)===plain(name));
  return like.length===1&&like[0]!==name?like[0]:'';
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
    // No Driver Station of Torque's while the robot is on its way, waits after its start (one would call its own try off) or is without
    // its own Wi-Fi: the driving link may be closed then, and the helper starts no move under an op mode.
    const s=(await readWifi(c)).status;
    if(s?.state==='moving'||starting(s)||s?.state==='own'&&!s.hotspot)return {ok:true};
    return await idle(c)?{ok:true}:no('op-mode','An op mode is running on the robot.');
  }catch(e){const why=whyNot(e);return no(why==='no-answer'?'app':why,e.message);}
}

// Throws only when the cable itself fails. 'missing': the app has no such page. 'no-answer': it can't be told what is there.
export async function readWifi(c){
  let status;
  try{const r=await c.http('GET',PAGE,undefined,{timeout:5000});if(r.status!==200)return {helper:'missing',status:null};status=JSON.parse(r.text);}
  catch(e){if(whyNot(e)==='cable')throw e;}
  if(!(status?.version>0))return {helper:'no-answer',status:null};
  return {helper:status.version<HUB_WIFI_VERSION?'outdated':'ok',status};
}

// Waiting after an app start: its own try of the saved Wi-Fi is still to come.
export const starting=s=>s?.state==='own'&&s.step==='start'&&!s.problem;
// Whether there may be something to undo: a TorqueWifi.java in the hub's OnBot Java, or Torque's note about a Wi-Fi. By the shell, so
// it can be told while the app is down.
export const leftOnHub=async c=>!!(await c.shell(`ls ${HUB_FILE} ${STATE} 2>/dev/null`)).trim();
const noted=async c=>!!(await c.shell(`ls ${STATE} 2>/dev/null`)).trim();
// Removes the note: '' once it is gone, 'file' when the hub would not.
const unnote=async c=>(await c.shell(`rm -f ${STATE} ${STATE}.tmp; ls ${STATE} ${STATE}.tmp 2>/dev/null`)).trim()?'file':'';
const hosting=async c=>/\binet 192\.168\.43\.1\//.test(await c.shell('ip -4 addr'));
// Whether the Robot Controller app's web server answers. Throws only when the cable fails.
const appUp=async c=>{try{return (await c.http('GET','/js/rcInfo.json',undefined,{timeout:5000})).status===200;}catch(e){if(whyNot(e)==='cable')throw e;return false;}};

// Reads the helper about once a second until done(status), for this many seconds, or until `misses` reads in a row fail while the app
// answers. An app that says nothing at all is restarting, not a dead helper: that silence counts for nothing, up to about 90 s. Answers
// the last status it heard, and whether that one was done. The clock is only for a hub that is slow to answer each read.
async function watch(c,seconds,misses,done){
  let status=null,missed=0,quiet=0,since=0;
  for(let i=0,end=Date.now()+seconds*1000;i<seconds&&Date.now()<end;){
    // A cable that has gone is thrown on: it never comes back to this carrier.
    const asked=Date.now(),s=(await readWifi(c)).status;
    if(s){status=s;missed=quiet=since=0;if(done(s))return {status,done:true};i++;}
    else if(await appUp(c)){quiet=since=0;if(++missed>=misses)break;i++;}
    else{since||=asked;if(++quiet>90||Date.now()-since>90000)break;}
    await sleep(1000);
    if(since)end+=Date.now()-asked;
  }
  return {status,done:false};
}
export const follow=(c,onStep,step)=>watch(c,180,10,s=>{if(s.step!==step)onStep?.(step=s.step,s);return s.state!=='moving';});

// One POST, then the move it started, to its end: {status} or {problem}, with the status, or with last (the last word heard) when the
// move never ended. other: another move was under way, and that one was followed. at.begun: the robot's Wi-Fi may be on the move.
async function move(c,body,onStep,at){
  // A robot that never says it is ready may still move; one that never answers can't. Going back does not wait for a healthy robot.
  let told=false;
  const before=(await watch(c,60,60,s=>{if(s.state==='moving')at.begun=true;
    const go=body==='do=forget'||s.ready||s.state==='moving';if(!go&&!told){told=true;onStep?.('wait');}return go;})).status;
  if(!before)return {problem:'no-answer'};
  // Someone may have connected while the helper was put on: asked once more just before the request, though not for going back, under
  // another move or with no Wi-Fi to ask over.
  if(body!=='do=forget'&&before.state!=='moving'&&(before.state==='on'||before.hotspot)){
    const why=await driven(c);if(why==='op-mode'||why==='in-use')return {problem:why,status:before};}
  // Its error is dropped unread, and it is never sent again: the status says whether it arrived.
  at.begun=true;
  let r=null;try{r=await c.http('POST',PAGE,body);}catch{}
  const other=r?r.status===409&&r.text.trim()==='moving':before.state==='moving';
  if(r?.status===409&&!other)return {problem:'op-mode',status:before};
  if(r&&r.status!==200&&!other)return {problem:r.status===400&&body==='do=again'?'not-saved':'error',status:before};
  const {status,done}=await follow(c,onStep,other?'':before.step);
  if(!done)return {problem:'no-answer',last:status};
  // The answer was lost and the robot has done nothing since: the request never arrived, and what the status says is old.
  if(!r&&status.log?.at(-1)===before.log?.at(-1))return {problem:'no-answer',status};
  // After a request the helper took, only an op mode makes it say this.
  if(!other&&status.problem==='in-use')return {problem:'op-mode',status};
  // Waiting as after an app start: the app restarted on the way, and the robot tries its saved Wi-Fi by itself.
  if(status.state==='own'&&status.step==='start'&&!status.problem)return {problem:'restarted',status};
  return {status,other};
}
const no=(problem,status=null)=>({ok:false,problem,status});
// Anything thrown on the way (a cable pulled out) is an answer too. A failure also says what had happened by then: begun, the robot's
// Wi-Fi was on the move; added, the helper had just gone on; linked, the link had; phase, a cable went while the page itself was at work
// on the robot. link, also on a join that went well: 'rebuild' or 'broken', the link's build may have left the team's op modes off.
const settle=work=>{const at={begun:false},told=r=>({...r,...!r.ok&&at.added&&{added:true},...!r.ok&&at.linked&&{linked:true},...at.link&&{link:at.link}});
  return work(at).then(told,e=>{const r=no(whyNot(e));
    return told(r.problem==='cable'?{...r,...at.begun&&{begun:true},...at.phase&&{phase:at.phase}}:r);});};
// On the Wi-Fi asked for, with nothing wrong. A move someone else started can end on another one, and why it stopped says nothing about
// this one. 'leftover' is only said after an app start.
const landed=({problem,status,other,last},name)=>problem?{...no(problem,status),last}:status.state==='on'&&status.name===name&&!status.problem?{ok:true,status}
  :no(other?'moving':status.problem==='leftover'?'restarted':status.problem||(status.state==='on'?'moving':'error'),status);

// WRITES AND BUILDS ON ROBOT and restarts the Robot Controller app: Torque's Wi-Fi helper, as new as this page. Nothing once it
// answers, else why not. running: the version that answers now, 0 for none.
async function putHelper(c,at,status,running,{onStep,backup,confirmClockBuild}){
  onStep?.('helper');
  const put=await putFile(c,{file:FILE,source:wifiSource,versionOf:wifiVersion,running,backup,confirmClockBuild,
    onBuild:()=>onStep?.('build'),onRestart:()=>onStep?.('restart')});
  at.added=put.did===true||!!put.built;at.broken=put.did==='broken';
  // That build had the whole of the team's code, and it worked.
  if(at.added)delete at.link;
  if(put.did!==true)return no(put.clock?'clock':put.why,status);
  const up=await watch(c,90,90,s=>s.version>=HUB_WIFI_VERSION);
  if(!up.done)return {...no('no-answer'),last:up.status};
}

// A helper taken off the hub still answers until the app restarts: without its file, or with one cut short, it would be gone at the next
// start.
async function fileGone(c){
  const f=await c.http('GET','/java/file/get?f=/src/'+FILE,undefined,{timeout:20000});
  return f.status===404||f.status===200&&wifiVersion(f.text)===Infinity;
}

// WRITES AND BUILDS ON ROBOT, restarts the Robot Controller app and changes the robot's Wi-Fi.
export const joinWifi=(c,name,password,{onStep,backup,askBuild}={})=>settle(async at=>{
  // One decision for the link and helper on this cable, never carried to another press.
  let decision;
  const confirmClockBuild=()=>decision??=(askBuild?.()===true);
  const bad=checkForm(name,password);if(bad)return no(bad);
  let {helper,status}=await readWifi(c);
  // No word is not "no helper": with one on the hub it is asked a few more times, and one that stays quiet is left as it is, since a
  // working one could be taken off, or an update that fails could not be undone.
  for(let i=0;!status&&i<5&&!await fileGone(c);i++){await sleep(1000);({helper,status}=await readWifi(c));}
  if(helper==='no-answer'&&!await fileGone(c))return no('no-answer');
  // Torque's Wi-Fi link first (web/wifi-link.js), so Drive reaches the address this ends with: put on afterwards it restarts the app,
  // which can leave the robot on its own Wi-Fi. Not under a move. A link that could not go on is no stop: the helper says what is wrong.
  if(status?.state!=='moving'){
    // A file already there but never built is built without being written.
    const work=()=>{if(at.phase)return;at.linked=true;at.phase='link';onStep?.('link');};
    const link=await putWifiLink(c,{backup,confirmClockBuild,onWrite:work,onBuild:work});
    if(decision===false)return no("clock",status);
    if(link==='rebuild'||link==='broken')at.link=link;
    if(link===true||at.link)at.linked=true;
    // It never says the cable went, so that is asked.
    if(at.linked){await c.shell('true');delete at.phase;}
    // The app has restarted: its web server answers first, and the driving link the helper's put asks about a moment later.
    if(link===true)for(let i=0,end=Date.now()+90000;i<90&&Date.now()<end;i++){
      if(await appUp(c)&&await idle(c).then(()=>true,e=>{const why=whyNot(e);if(why==='cable')throw e;return why==='in-use';}))break;
      await sleep(1000);}
  }
  const gone=!status||await fileGone(c);
  if(gone||helper==='outdated'){const bad=await putHelper(c,at,status,gone?0:status.version,{onStep,backup,confirmClockBuild});if(bad)return bad;}
  return landed(await move(c,`do=join&name=${encodeURIComponent(name)}&password=${encodeURIComponent(password)}`,onStep,at),name);
});

// CHANGES THE ROBOT'S WI-FI: tries the Wi-Fi it has saved once more. WRITES AND BUILDS ON ROBOT when its helper is an older one: the
// robot keeps its Wi-Fi and the password through that.
export const againWifi=(c,{onStep,backup}={})=>settle(async at=>{
  const {helper,status}=await readWifi(c);
  if(!status?.name)return no(status?'not-saved':'no-answer',status);
  if(helper==='outdated'){
    const bad=await putHelper(c,at,status,await fileGone(c)?0:status.version,{onStep,backup});
    // From its own Wi-Fi the older helper still answers and can join, so the team's code or a full browser is no reason not to. Unless
    // the try left something to tell: op modes that may be off, or no helper at the next start.
    if(bad&&(status.state!=='own'||at.added||at.broken||!['clock','unbuilt','team-fails','theirs','build','backup'].includes(bad.problem)||await fileGone(c)))return bad;
  }
  return landed(await move(c,'do=again',onStep,at),status.name);
});

// CHANGES THE ROBOT'S WI-FI, WRITES AND BUILDS ON ROBOT: back to the robot's own Wi-Fi, with Torque's helper off the hub. ok carries
// build (what takeOff answered about the helper's file) and left, what may still be there: '' nothing, 'android' the hub holds the Wi-Fi
// in status.trying, 'app' the same, with a helper that does not know this app, 'unknown' it may hold one (the helper did not answer),
// 'file' Torque's note about it could not be changed.
// rebuild: the cable cut an earlier removal short, so the team's code is built even though the helper's file is gone.
export const forgetWifi=(c,{onStep,rebuild}={})=>settle(async at=>{
  // takeOff never throws, so a cable that went on the way is found here and said.
  const off=async()=>{at.phase||='remove';onStep?.('remove');const build=await takeOff(c,{file:FILE,versionOf:wifiVersion,rebuild});await c.shell('true');return build;};
  // An app that has just started says nothing on its port 8080 for a while (waited for up to about 90 s), and then answers before its
  // helper does (ten reads from then).
  let heard=false,up=false;
  for(let i=0,tries=0,end=Date.now()+90000;!heard&&tries<10;i++){
    if(i)await sleep(1000);
    heard=!!(await readWifi(c)).status;
    if(heard)break;
    up||=await appUp(c);
    if(up)tries++;else if(i>=90||Date.now()>end)break;
  }
  if(!heard){
    // A hub that holds nothing of Torque's needs nothing done, and no restart of its app.
    if(up){const f=await c.http('GET','/java/file/get?f=/src/'+FILE,undefined,{timeout:20000});
      // With no helper of Torque's at most its note is left, and nothing is restarted while the robot hosts its own Wi-Fi. A note that
      // names a Wi-Fi stays: Android may still hold its password, and nothing has asked it to forget. One that names none goes.
      if(f.status===404||f.status===200&&!wifiVersion(f.text)){const note=await noted(c);
        if(!note||await hosting(c)){const build=rebuild&&f.status===404?await off():'';
          const named=note&&(await c.shell(`grep -E '^(name|trying)=' ${STATE} 2>/dev/null`)).trim();
          return {ok:true,left:named?'unknown':note?await unnote(c):'',build,status:null};}}}
    return rescue(c,off,onStep,at);
  }
  let went=await move(c,'do=forget',onStep,at);
  // That was another move, now over: ask again. So is an app that restarted under this one: forgetting is written down first, so the
  // helper starts again calling the Wi-Fi left over, though nobody has asked Android to give it up.
  if(went.other||went.status?.problem==='leftover')went=await move(c,'do=forget',onStep,at);
  if(went.problem==='op-mode')return no('op-mode',went.status);
  // One that never finished, or stopped answering on the way, is dead. One that did not take the request is left as it is.
  if(went.problem)return went.status?no(went.problem,went.status):rescue(c,off,onStep,at,went.last);
  let {status}=went;
  // Still on a Wi-Fi, or another move again: this one never took place.
  if(went.other||status.state!=='own')return no(went.other?'moving':status.problem||'moving',status);
  if(!status.hotspot){
    // The helper keeps asking for the robot's own Wi-Fi; if that doesn't bring it back, a restart of the hub does.
    const last=status;await sleep(20000);status=(await watch(c,10,10,()=>true)).status;
    if(!status)return rescue(c,off,onStep,at,last);
    if(status.opMode)return no('op-mode',status);
    if(!status.hotspot)return reboot(c,status);
  }
  if(status.name||status.problem==='error')return no(status.problem||'moving',status);
  // Android still has the network: the helper stays, so forgetting can be tried again, and so does the note that names it.
  if(status.trying)return {ok:true,left:status.problem==='app'?'app':'android',build:'',status};
  // Nothing is held any more, so Torque's note goes, if the helper could not take it itself. After the helper's file: a cable pulled
  // on the way leaves whatever note there is.
  const build=await off();
  return {ok:true,left:await unnote(c),build,status};
});

// Why the app must not be stopped, or '' when nobody can be driving: no op mode runs, or the app is not listening at all. Throws when
// the cable has gone.
async function driven(c){
  for(let again=true;;again=false)try{return await idle(c)?'':'op-mode';}catch(e){
    const why=whyNot(e);if(why==='cable')throw e;if(why==='in-use')return why;
    // No driving link (UDP 20884, :5194 in either table) means no Driver Station. A table that reads empty proves nothing.
    const udp=e.code==='rc'?'':await c.shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null');
    if(e.code==='rc'||udp.trim()&&!/:5194 /.test(udp))return '';
    if(e.code!=='USB_RELAY_RESTARTED'||!again)return 'no-answer';
  }
}
// The helper doesn't answer at all: the robot's own Wi-Fi back over the cable alone. RESTARTS THE ROBOT CONTROLLER APP and
// rewrites Torque's note, and restarts the hub if that is not enough. Android's Wi-Fi goes off first where the hub allows it (one with
// Android 7.1.2 refused, 2026-12-24). Android keeps its networks: only the helper can take one out.
async function rescue(c,off,onStep,at,status=null){
  at.phase='rescue';
  let why=await driven(c);if(why)return no(why,status);
  let build=await off();
  // Asked again: taking the file off can take minutes, and someone may have connected meanwhile.
  why=await driven(c);if(why)return no(why,status);
  onStep?.('restart');at.begun=true;
  // One command, so nothing writes the note between the app's stop and its start. The note is kept, as it is the only record of what
  // Android holds, with its name= turned into trying=, which no helper joins.
  await c.shell(`${STOP_APP}; f=${STATE}; grep -q '^name=' "$f" 2>/dev/null && sed -e '/^trying=/d' -e 's/^name=/trying=/' "$f" > "$f.new" && mv -f "$f.new" "$f"; `+
    `rm -f "$f.tmp" "$f.new"; svc wifi disable; ${START_APP}`);
  // Storage that would not take the new note leaves the old one, which is said.
  const left=(await c.shell(`grep '^name=' ${STATE} 2>/dev/null`)).trim()?'file':'unknown';
  for(let i=0;i<40;i++){await sleep(1000);
    if(await hosting(c)){
      // An app that was down could not take the file off before: once more, when it can say whether an op mode runs.
      if(build==='left'){for(let w=0;w<40&&!await idle(c).then(()=>true,e=>{if(whyNot(e)==='cable')throw e;return false;});w++)await sleep(1000);
        build=await off();}
      // What the robot said before is no longer so.
      return {ok:true,left,build,status:null};}}
  return reboot(c,status);
}
// The cable drops as the hub goes down, so that answer is not waited for. A cable already gone is told first.
async function reboot(c,status){await c.shell('true');await Promise.race([c.shell('reboot').catch(()=>{}),sleep(3000)]);return no('rebooting',status);}
