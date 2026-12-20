// Torque's Wi-Fi link goes on a Control Hub by itself, over the USB cable (web/usb.js), the first time Setup reads it.
import Wire from '../ui/ftc/robot-wire.js';
import linkSource from '../src/onbot/TorqueLink.java';
import {LINK_VERSION} from './wifi.js';

// WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: puts Torque's Wi-Fi link (src/onbot/TorqueLink.java) on a
// Control Hub on the cable that lacks it, so the same reads and writes work over its Wi-Fi. Once per hub per visit, in the
// background. OnBot Java builds every file together and a build that fails takes the team's op modes off the robot, so it never
// builds while the team has saved code it hasn't built, nor while a build or an op mode runs, and a build that fails takes the file
// off again. Answers true (put on and restarted), 'undone' (did not build, taken off again), 'broken' (OnBot Java does not build
// even without it), 'theirs' (the team has a TorqueLink.java of its own, never written over or taken off) or nothing.
const STOP_OP_MODE='$Stop$Robot$',SRC='/sdcard/FIRST/java/src',linkTried=new Set();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Torque's own TorqueLink.java has this line. The links put on before it had none are known by their whole text (src/onbot/TorqueLink.java
// at 898fda8, 0718a74, 970c9e3 and affa58e): length and FNV-1a of it -> the version each answers.
const MARK='// Torque manages this file',OLD_LINKS={'15662:e8c7916e':1,'16496:2486d40':2,'16657:6a82ed31':2,'24261:d6b32679':3};
const textSum=t=>{t=String(t).replace(/\r\n/g,'\n').trimEnd();let h=0x811c9dc5;for(let i=0;i<t.length;i++)h=Math.imul(h^t.charCodeAt(i),16777619);return t.length+':'+(h>>>0).toString(16);};
// The link version a TorqueLink.java on the hub is, or 0 for one that isn't Torque's (the team's own).
const linkVersion=t=>t.includes(MARK)&&/\bclass TorqueLink\b/.test(t)?Number(/\\"torque\\":(\d+)/.exec(t)?.[1])||1:OLD_LINKS[textSum(t)]||0;
// onWrite is told once, just before the helper's file is first saved on the robot, so the page can say what is about to happen.
// still() is asked before the file is first saved, before a build and just before the restart: false stops there (a team driving).
// backup(name, text) keeps an older file of Torque's before it is written over or taken off; if it throws, nothing is written.
export async function putWifiLink(c,{onWrite,still=()=>true,backup}={}){
  // The cable only: Wi-Fi has no shell to see the team's unbuilt code or to restart the Robot Controller app (TorqueWifi.outdated).
  if(!c.shell)return;
  if(linkTried.has(c.serial))return;linkTried.add(c.serial);
  const get=async path=>{const r=await c.http('GET',path,undefined,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);return r.text;};
  const post=async(path,body)=>{const r=await c.http('POST',path,body,{timeout:20000});if(r.status!==200)throw Error(`${path}: HTTP ${r.status}`);};
  const form=text=>encodeURIComponent(text).replace(/[!'()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16)); // as formEncode in src/robot-link.cjs
  const status=async()=>JSON.parse(await get('/java/build/status'));
  const remove=()=>post('/java/file/delete','delete='+form(JSON.stringify(['/src/TorqueLink.java'])));
  // As build in src/robot-link.cjs: true or false once built, null while still building after 3 minutes (never taken off under it).
  const build=async()=>{let began=NaN;
    for(let i=0;i<2;i++){const r=await c.http('GET','/java/build/start',undefined,{timeout:20000});
      if(r.status===200){started=true;began=Number(r.text.trim());break;}
      for(let w=0;w<180&&(await status()).running;w++)await sleep(1000); // another build first
      if(!still()||!await idle().catch(()=>false))return null;} // and someone may have started an op mode meanwhile
    // Not started, or no start time to tell its status from the last one: leave it as if still building.
    if(!Number.isFinite(began))return null;
    for(let i=0;i<180;i++){await sleep(1000);const s=await status();if(s.completed&&!s.running&&(!Number.isFinite(began)||s.startTimestamp>=began))return !!s.successful;}
    return null;};
  // Puts back the file that was there (an older link that worked) or takes Torque's off, and builds the team's code again:
  // 'undone', 'broken' if that fails too, 'rebuild' if it didn't run after one that did (the team's op modes may be off), else nothing.
  const save=text=>post('/java/file/save?f=/src/TorqueLink.java','data='+form(text));
  const undo=async(prior)=>{await (prior?save(prior):remove());
    // Never a build under an op mode someone started meanwhile: the file is back already, so pressing Build later is safe.
    if(!still()||!await idle().catch(()=>false))return started?'rebuild':undefined;
    const b=await build();return b===true?'undone':b===false?'broken':started?'rebuild':undefined;};
  // A Driver Station that has just connected hears nothing about op modes until it asks (seen on a Control Hub, SDK 12).
  const idle=()=>Wire.session(c,async({ds,until})=>{const asked=Date.now();ds.command('CMD_REQUEST_UI_STATE','');
    await until(s=>s.uiStateAt>=asked,4000,'The robot did not say whether an op mode is running.');
    await sleep(500); // its RUN notice can follow the INIT one
    return ds.state.opModeState==='stopped'&&ds.state.activeOpMode===STOP_OP_MODE;});
  // Code saved after the last build that worked (the newest OnBotJava.jar) is not built yet, and may not build. A Control Hub's clock
  // starts at 1970 until a Driver Station sets it, so a clock before 2020 or behind the jar, or a file over 2000 days old, can't be told.
  const newer=async names=>{const jar=(await c.shell('ls -1td /sdcard/FIRST/java/build/jars/*/OnBotJava.jar 2>/dev/null | head -n 1')).trim().replace(/'/g,'');
    if(!jar)return null;
    return !!(await c.shell(`j='${jar}'; [ "$(date +%Y)" -lt 2020 ] && echo clock; [ "$(date +%s)" -lt "$(stat -c %Y "$j")" ] && echo clock; `+
      `find ${SRC} -name '*.java' ${names} \\( -newer "$j" -o -mtime +2000 \\) 2>/dev/null | head -n 1`)).trim();};
  const unbuilt=async()=>!!await newer('! -name TorqueLink.java');
  // Torque's file is in the last build that worked: only the restart is left.
  const ours=async()=>await newer('-name TorqueLink.java')===false;
  let wrote=false,built,prior=null,started=false;
  try{
    let version=0;try{version=Number(JSON.parse((await c.http('GET','/torque/ping',undefined,{timeout:3000})).text).torque)||0;}catch{}
    if(version>=LINK_VERSION)return;
    const before=await status(),on=await c.http('GET','/java/file/get?f=/src/TorqueLink.java',undefined,{timeout:20000}).catch(()=>null);
    // What is there can't be told: never write over it. A later read tries again.
    if(on?.status!==200&&on?.status!==404)return void linkTried.delete(c.serial);
    const there=on.status===200?on.text:null,mine=there===null?0:linkVersion(there),onHub=mine>0;
    const keep=async()=>{if(onHub&&there!==linkSource)await backup?.('TorqueLink.java',there);};
    // The team's own TorqueLink.java: never written over or taken off. Said once a visit.
    if(there!==null&&!onHub)return 'theirs';
    // startTimestamp -1 is no build since the app started, not a failed one (buildFailed in src/robot-link.cjs).
    if(before.successful===false&&before.startTimestamp!==-1){
      // OnBot Java fails to build already: taking our file off can only help, and the team's own code is theirs to fix. Not the link
      // that answers (it built, so it isn't what fails), but a newer copy saved over it whose build failed or never finished is taken
      // off. Never under a build or an op mode.
      if(!onHub||mine<=version)return;
      if(before.running||!still()||!await idle())return void linkTried.delete(c.serial);
      await keep();wrote=true;const r=await undo();if(r==='rebuild')linkTried.delete(c.serial);return r;
    }
    // Busy now, or the team's saved code isn't built yet: a later read tries again.
    if(!before.completed||before.running||await unbuilt()||!await idle())return void linkTried.delete(c.serial);
    // A link answers but its file couldn't be read back: never write over what can't be put back. A later read tries again.
    if(version>=1&&!onHub)return void linkTried.delete(c.serial);
    const same=there===linkSource;
    if(same&&await ours())built=true;
    else{
      if(!still())return void linkTried.delete(c.serial);
      // Only the link that answers is put back if this goes wrong: a copy that never built (this one saved over an older link and never
      // built, say) is taken off, so the team's next build can't fail on it.
      prior=onHub&&!same&&mine<=version?there:null;
      if(!same)await keep();
      wrote=true;if(!same){onWrite?.();await save(linkSource);}
      // Built even when the file was already there: a copy saved but never built is why the link did not answer.
      built=still()?await build():null;
    }
    // Still building after 3 minutes, or no start time to follow it by: if it fails the op modes are off, so say to build.
    if(built===null){linkTried.delete(c.serial);if(started)return 'rebuild';
      // No build ran: put back what was there, so no copy that a build never read is left for a later read to trust.
      if(prior)await save(prior);else if(!same)await remove();return;}
    if(!built){const r=await undo(prior);if(r==='rebuild')linkTried.delete(c.serial);return r;}
    // Someone may have started an op mode during the build: restart later instead.
    if(!await idle()||!still())return void linkTried.delete(c.serial);
    await c.shell('am force-stop com.qualcomm.ftcrobotcontroller; am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper');
    return true;
  }catch(e){
    console.warn('Torque could not put its Wi-Fi link on the robot:',e.message);
    // Nothing written yet (the Robot Controller app still starting, say), or built and only the restart is left: a later read tries
    // again. Written and not built: put the team's code back as it was, if the hub is still there.
    if(!wrote||built===true)linkTried.delete(c.serial);
    // Once a build ran the team's op modes may be off, so say to build; before that they're untouched and a later read undoes it.
    else try{const r=await undo(prior);if(r&&r!=='rebuild')return r;if(r)return linkTried.delete(c.serial),r;}catch{if(started)return linkTried.delete(c.serial),'rebuild';}
    linkTried.delete(c.serial);
  }
}
