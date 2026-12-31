// Torque's Wi-Fi link goes on a Control Hub by itself, over the USB cable (web/usb.js), the first time Setup reads it.
import Wire from '../ui/ftc/robot-wire.js';
import linkSource from '../src/onbot/TorqueLink.java';
import {LINK_VERSION} from './wifi.js';

// WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: puts Torque's Wi-Fi link (src/onbot/TorqueLink.java) on a
// Control Hub on the cable that lacks it, so the same reads and writes work over its Wi-Fi. Once per hub per visit, in the
// background; again when it stopped because OnBot Java did not build, which the team can fix meanwhile. OnBot Java builds every file together and a build that fails takes the team's op modes off the robot, so it never
// builds while the team has saved code it hasn't built, nor while a build or an op mode runs, and a build that fails takes the file
// off again. Answers true (put on and restarted), 'undone' (did not build, taken off again), 'broken' (OnBot Java does not build
// even without it), 'theirs' (the team has a TorqueLink.java of its own, never written over or taken off) or nothing.
// Torque's two files on a hub: neither is the team's code.
const OWN_FILES=['TorqueLink.java','TorqueWifi.java'];
// linkTried: each hub's serial -> how its last try this visit ended.
const STOP_OP_MODE='$Stop$Robot$',SRC='/sdcard/FIRST/java/src',linkTried=new Map();
// Why the link stays off this hub: 'theirs' or 'undone' until Torque is reloaded, 'broken' or 'team-fails' until OnBot Java builds, else
// undefined.
export const linkRefused=serial=>{const how=linkTried.get(serial);return how===true?undefined:how;};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Torque's own TorqueLink.java has this line. The links put on before it had none are known by their whole text (src/onbot/TorqueLink.java
// at 898fda8, 0718a74, 970c9e3 and affa58e): length and FNV-1a of it -> the version each answers.
export const MARK='// Torque manages this file',OLD_LINKS={'15662:e8c7916e':1,'16496:2486d40':2,'16657:6a82ed31':2,'24261:d6b32679':3};
export const textSum=t=>{t=String(t).replace(/\r\n/g,'\n').trimEnd();let h=0x811c9dc5;for(let i=0;i<t.length;i++)h=Math.imul(h^t.charCodeAt(i),16777619);return t.length+':'+(h>>>0).toString(16);};
// The link version a TorqueLink.java on the hub is, or 0 for one that isn't Torque's (the team's own). The mark without the class is a
// save that was cut short: newer than any that answers, so it is only written over or taken off, never put back.
const linkVersion=t=>!t.includes(MARK)?OLD_LINKS[textSum(t)]||0:/\bclass TorqueLink\b/.test(t)?Number(/\\"torque\\":(\d+)/.exec(t)?.[1])||1:Infinity;
// onWrite is told once, just before the helper's file is first saved on the robot, so the page can say what is about to happen.
// still() is asked before the file is first saved, before a build and just before the restart: false stops there (a team driving).
// backup(name, text) keeps an older file of Torque's before it is written over or taken off; if it throws, nothing is written.
// onHeld(text) says why the link has not gone on when the student can do something about it, each reason once per hub per visit: a hub is
// read again and again in Setup.
const HELD={unbuilt:'because OnBot Java has saved code that is not built. Press Build in Program & Manage → OnBot Java, then open Setup and plug the cable in again.',
  'op-mode':'because an op mode is running. Stop the op mode, then open Setup and plug the cable in again.',
  'team-fails':'because the code in OnBot Java does not build. Fix it and press Build in Program & Manage → OnBot Java, then open Setup and plug the cable in again.'};
const heldSaid=new Set();
export async function putWifiLink(c,{onWrite,onBuild,still,backup,onHeld,confirmClockBuild}={}){
  // The cable only: Wi-Fi has no shell to see the team's unbuilt code or to restart the Robot Controller app (TorqueWifi.outdated).
  if(!c.shell)return;
  // While OnBot Java still doesn't build, putFile stops at its status and writes nothing.
  if(linkTried.has(c.serial)&&!['team-fails','broken'].includes(linkTried.get(c.serial)))return;linkTried.set(c.serial);
  // No answer at all is not "no link": a working one could be taken off. The next read asks again.
  let running=0,said;try{said=await c.http('GET','/torque/ping',undefined,{timeout:3000});}catch{linkTried.delete(c.serial);return;}
  try{running=Number(JSON.parse(said.text).torque)||0;}catch{}
  if(running>=LINK_VERSION)return;
  const {did,again,why,clock}=await putFile(c,{file:'TorqueLink.java',source:linkSource,versionOf:linkVersion,running,onWrite,onBuild,still,backup,confirmClockBuild});
  if(again)linkTried.delete(c.serial);else linkTried.set(c.serial,did||why);
  // An older link that answers still works, so only its update is held back. 'broken' is said by the caller, so the next try is silent.
  const key=c.serial+' '+why;if(!clock&&HELD[why]&&onHeld&&!heldSaid.has(key)){heldSaid.add(key);
    if(!did)onHeld((running?'Torque can’t update its Wi-Fi link on this robot yet, ':'Torque’s Wi-Fi link is not on this robot yet, ')+HELD[why]);}
  return did;
}
export const STOP_APP='am force-stop com.qualcomm.ftcrobotcontroller',
  START_APP='am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper';
export const restartApp=c=>c.shell(STOP_APP+'; '+START_APP);
// What an error on the way means: the cable went, another Driver Station has the robot, or the robot did not answer.
export const whyNot=e=>e?.code==='disconnected'?'cable':/^Another Driver Station is connected/.test(e?.message)?'in-use':'no-answer';
// Whether no op mode runs; it throws when the robot does not say. It can't be asked (web/link.js): it names its op mode as a station
// connects, and while none runs it sends this line four times a second (the SDK's own stop op mode, seen on a Control Hub, SDK 12).
export const STILL='Status : Robot is stopped';
export const idle=c=>Wire.session(c,async({ds,until})=>{const still=s=>s.telemetry.lines.includes(STILL);
  if(!await until(s=>s.uiStateAt||still(s),4000,'').then(()=>true,()=>false)){
    // A robot that is running and says neither has an op mode of its own on. One whose event loop has ended runs none.
    if(ds.state.robotState==='RUNNING')return false;
    if(['STOPPED','EMERGENCY_STOP'].includes(ds.state.robotState))return true;
    throw Error('The robot did not say whether an op mode is running.');}
  await sleep(500); // its RUN notice can follow the INIT one
  return ds.state.uiStateAt?ds.state.opModeState==='stopped'&&ds.state.activeOpMode===STOP_OP_MODE:still(ds.state);});
// What Torque does with one Java file of its own (OWN_FILES) in a hub's OnBot Java, for putFile and takeOff below.
function fileTools(c,file,still=()=>true){
  let started=false,removed=false;
  const get=async path=>{const r=await c.http('GET',path,undefined,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);return r.text;};
  const post=async(path,body)=>{const r=await c.http('POST',path,body,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);};
  const form=text=>encodeURIComponent(text).replace(/[!'()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16)); // as formEncode in src/robot-link.cjs
  const status=async()=>JSON.parse(await get('/java/build/status'));
  const remove=async()=>{await post('/java/file/delete','delete='+form(JSON.stringify(['/src/'+file])));removed=true;};
  const read=()=>c.http('GET','/java/file/get?f=/src/'+file,undefined,{timeout:20000});
  // As build in src/robot-link.cjs: true or false once built, null while still building after 3 minutes or when its
  // status can't be read 6 times in a row (never taken off under it).
  const build=async()=>{let began=NaN,missed=0;
    for(let i=0;i<2;i++){const r=await c.http('GET','/java/build/start',undefined,{timeout:20000});
      if(r.status===200){started=true;began=Number(r.text.trim());break;}
      for(let w=0;w<180&&(await status()).running;w++)await sleep(1000); // another build first
      if(!still()||!await idle(c).catch(()=>false))return null;} // and someone may have started an op mode meanwhile
    // Not started, or no start time to tell its status from the last one: leave it as if still building.
    if(!Number.isFinite(began))return null;
    for(let i=0;i<180;i++){await sleep(1000);const s=await status().catch(()=>null);if(!s){if(++missed>5)return null;continue;}missed=0;if(s.completed&&!s.running&&(!Number.isFinite(began)||s.startTimestamp>=began))return !!s.successful;}
    return null;};
  // Puts back the file that was there (an older one that worked) or takes Torque's off, and builds the team's code again:
  // 'undone', 'broken' if that fails too, 'rebuild' if it didn't run after one that did (the team's op modes may be off), else nothing.
  const save=text=>post('/java/file/save?f=/src/'+file,'data='+form(text));
  const undo=async(prior,gone)=>{if(!gone)await (prior?save(prior):remove());
    // Never a build under an op mode someone started meanwhile: the file is back already, so pressing Build later is safe.
    if(!still()||!await idle(c).catch(()=>false))return started?'rebuild':undefined;
    const b=await build();return b===true?'undone':b===false?'broken':started?'rebuild':undefined;};
  // Code saved after the last build that worked (the newest OnBotJava.jar) is not built yet, and may not build. A Control Hub's clock
  // starts at 1970 until a Driver Station sets it, so a clock before 2020 or behind the jar, or a file over 2000 days old, can't be told.
  // Except once the Robot Controller app has built with the clock set: the clock only moves on while the app runs, so a file that old
  // was saved before that build and is in it.
  // null without a jar, 'clock' when the clock can't be trusted, else whether there is such a file.
  const newer=async names=>{const jar=(await c.shell('ls -1td /sdcard/FIRST/java/build/jars/*/OnBotJava.jar 2>/dev/null | head -n 1')).trim().replace(/'/g,'');
    if(!jar){
      // A fresh Hub can already have team sources before its first successful build.
      // Missing build output never proves a helper is installed.
      if(!names.startsWith('! -name'))return null;
      const saved=await c.shell(`find ${SRC} -name '*.java' ${names} 2>/dev/null | head -n 1`);
      return saved.trim()?true:null;
    }
    const out=(await c.shell(`j='${jar}'; [ "$(date +%Y)" -lt 2020 ] && echo clock; [ "$(date +%s)" -lt "$(stat -c %Y "$j")" ] && echo clock; `+
      `[ -n "$(find ${SRC} -name '*.java' ${names} -mtime +2000 2>/dev/null | head -n 1)" ] && echo old; `+
      `find ${SRC} -name '*.java' ${names} -newer "$j" 2>/dev/null | head -n 1`)).trim();
    if(out==='old'){const s=await status();return s.completed&&!s.running&&s.successful&&s.startTimestamp>Date.now()-2000*864e5&&s.startTimestamp<=Date.now()+300000?false:'clock';}
    // A real newer path takes precedence over any uncertainty about the clock.
    return out.split('\n').some(line=>line.startsWith('/'))?true:out.startsWith('clock')?'clock':!!out;};
  // Torque Debug and the Servo Test (web/own.js) aren't the team's code either: a copy left saved and not built would hold everything back.
  const unbuilt=()=>newer([...OWN_FILES,'TorqueDebug.java','TorqueServoTest.java'].map(f=>'! -name '+f).join(' '));
  // Torque's file is in the last build that worked: only the restart is left.
  const ours=async()=>await newer('-name '+file)===false;
  return {status,read,remove,build,undo,save,unbuilt,ours,started:()=>started,removed:()=>removed};
}
// Whether the team has saved code it hasn't built, over the cable: true, 'clock' when the hub's clock can't tell, else false or null.
export const unbuilt=c=>fileTools(c,'').unbuilt();
// What undo answered, as putFile answers it.
const undone=did=>({did,why:{undone:'build',broken:'team-fails',rebuild:'rebuild'}[did]||'busy',again:did==='rebuild'});
// WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: puts one Java file of Torque's on the hub, as told at the top.
// versionOf(text) is the version a file on the hub is, 0 for one that isn't Torque's; running is the version that answers now, 0 for none.
// Answers {did, why, again}: did is what putWifiLink answers; why it stopped when did isn't true ('op-mode', 'busy' with a build or by
// still, 'unbuilt', 'team-fails', 'theirs', 'build' undone, 'rebuild', 'backup', or whyNot's); again when a later try may go through;
// clock when 'unbuilt' only means that the hub's clock can't tell.
export async function putFile(c,{file,source,versionOf,running,onWrite,onBuild,onRestart,still=()=>true,backup,confirmClockBuild,clockApproved=false}){
  const t=fileTools(c,file,still);let wrote=false,built,prior=null;
  try{
    const before=await t.status(),on=await t.read().catch(()=>null);
    // What is there can't be told: never write over it. A later read tries again.
    if(on?.status!==200&&on?.status!==404)return {why:'no-answer',again:true};
    const there=on.status===200?on.text:null,mine=there===null?0:versionOf(there),onHub=mine>0;
    // A copy that can't be kept stops everything before the robot is written, and says so rather than blaming the robot.
    const keep=async()=>{if(onHub&&there!==source)try{await backup?.(file,there);}catch(e){throw Object.assign(Error(e?.message||'The copy could not be kept.'),{why:'backup'});}};
    // The team's own file of that name: never written over or taken off. Said once a visit.
    if(there!==null&&!onHub)return {did:'theirs',why:'theirs'};
    // startTimestamp -1 is no build since the app started, not a failed one (buildFailed in src/robot-link.cjs).
    if(before.successful===false&&before.startTimestamp!==-1){
      // OnBot Java fails to build already: taking our file off can only help, and the team's own code is theirs to fix. Not the link
      // that answers (it built, so it isn't what fails), but a newer copy saved over it whose build failed or never finished is taken
      // off. Never under a build or an op mode.
      if(!onHub||mine<=running)return {why:'team-fails'};
      if(before.running||!still())return {why:'busy',again:true};
      if(!await idle(c))return {why:'op-mode',again:true};
      await keep();wrote=true;return undone(await t.undo());
    }
    // Busy now, or the team's saved code isn't built yet: a later read tries again.
    if(!before.completed||before.running)return {why:'busy',again:true};
    const left=await t.unbuilt();
    // A manual USB join may authorize a build when timestamps alone are inconclusive.
    // Repeat the file, build and idle checks after the user has had time to decide.
    if(left==='clock'&&!clockApproved&&confirmClockBuild?.()===true){
      return putFile(c,{file,source,versionOf,running,onWrite,onBuild,onRestart,still,backup,clockApproved:true});
    }
    if(left&&!(left==='clock'&&clockApproved))return {why:'unbuilt',again:true,clock:left==='clock'};
    if(!await idle(c))return {why:'op-mode',again:true};
    // A link answers but its file couldn't be read back: never write over what can't be put back. A later read tries again.
    if(running>=1&&!onHub)return {why:'no-answer',again:true};
    const same=there===source;
    if(same&&await t.ours())built=true;
    else{
      if(!still())return {why:'busy',again:true};
      // Only the link that answers is put back if this goes wrong: a copy that never built (this one saved over an older link and never
      // built, say) is taken off, so the team's next build can't fail on it.
      prior=onHub&&!same&&mine<=running?there:null;
      if(!same)await keep();
      wrote=true;if(!same){onWrite?.();await t.save(source);}
      // Built even when the file was already there: a copy saved but never built is why the link did not answer.
      onBuild?.();built=still()?await t.build():null;
    }
    // Still building after 3 minutes, or no start time to follow it by: if it fails the op modes are off, so say to build.
    if(built===null){if(t.started())return undone('rebuild');
      // No build ran: put back what was there, so no copy that a build never read is left for a later read to trust.
      if(prior)await t.save(prior);else if(!same)await t.remove();return {why:'busy',again:true};}
    if(!built)return undone(await t.undo(prior));
    // Someone may have started an op mode during the build: restart later instead.
    if(!await idle(c))return {why:'op-mode',again:true,built:true};
    if(!still())return {why:'busy',again:true,built:true};
    onRestart?.();await restartApp(c);
    return {did:true};
  }catch(e){
    console.warn(`Torque could not put ${file==='TorqueLink.java'?'its Wi-Fi link':file} on the robot:`,e.message);
    const why=e.why||whyNot(e);
    // Nothing written yet (the Robot Controller app still starting, say), or built and only the restart is left: a later try goes
    // again. Written and not built: put the team's code back as it was, if the hub is still there.
    if(!wrote||built===true)return {why,again:true,built:built===true};
    // Once a build ran the team's op modes may be off, so say to build; before that they're untouched and a later try undoes it.
    try{const r=await t.undo(prior);if(r)return undone(r);}catch{if(t.started())return undone('rebuild');}
    return {why,again:true};
  }
}
// WRITES AND BUILDS ON ROBOT: takes one Java file of Torque's off the hub and builds the team's code without it. Never throws. Answers ''
// (off, or none of Torque's there), 'left' (still there: an op mode runs, or the team has code it hasn't built), 'broken' or 'rebuild'
// (the build didn't run, also when the file is gone already). rebuild: a removal was cut short, so build although the file is gone.
export async function takeOff(c,{file,versionOf,rebuild}){
  const t=fileTools(c,file);let gone=false;
  try{
    const on=await t.read();gone=!!rebuild&&on.status===404;
    if(!gone&&(on.status===404||on.status===200&&!versionOf(on.text)))return '';
    if(!gone&&on.status!==200)return 'left';
    // With the file gone nothing is 'left', only a build that did not run. build() waits out one still going.
    const before=await t.status(),failing=before.successful===false&&before.startTimestamp!==-1,short=gone?'rebuild':'left';
    if(before.running&&!gone||!failing&&await t.unbuilt()||!await idle(c))return short;
    const r=await t.undo(null,gone);return r==='undone'?'':r||(t.removed()?'rebuild':short);
  }catch{return gone||t.started()||t.removed()?'rebuild':'left';}
}
