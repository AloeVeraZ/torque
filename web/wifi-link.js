// Torque's Wi-Fi link goes on a Control Hub by itself, over the USB cable (web/usb.js), the first time Setup reads it.
import Wire from '../ui/ftc/robot-wire.js';
import linkSource from '../src/onbot/TorqueLink.java';

// WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: puts Torque's Wi-Fi link (src/onbot/TorqueLink.java) on a
// Control Hub on the cable that lacks it, so the same reads and writes work over its Wi-Fi. Once per hub per visit, in the
// background. OnBot Java builds every file together and a build that fails takes the team's op modes off the robot, so it never
// builds while the team has saved code it hasn't built, nor while a build or an op mode runs, and a build that fails takes the file
// off again. Answers true (put on and restarted), 'undone' (did not build, taken off again), 'broken' (OnBot Java does not build
// even without it) or nothing.
// The link's version that /torque/ping answers (src/onbot/TorqueLink.java): an older one is replaced.
const LINK_VERSION=3,STOP_OP_MODE='$Stop$Robot$',SRC='/sdcard/FIRST/java/src',linkTried=new Set();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// onWrite is told once, just before the helper's file is first saved on the robot, so the page can say what is about to happen.
// still() is asked before the file is first saved, before a build and just before the restart: false stops there (a team driving).
export async function putWifiLink(c,{onWrite,still=()=>true}={}){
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
    const onHub=on?.status===200&&/\bclass TorqueLink\b/.test(on.text);
    // startTimestamp -1 is no build since the app started, not a failed one (buildFailed in src/robot-link.cjs).
    if(before.successful===false&&before.startTimestamp!==-1){
      // OnBot Java fails to build already: taking our file off can only help, and the team's own code is theirs to fix. Not a link
      // that answers (it built, so it isn't what fails), and never under a build or an op mode.
      if(!onHub||version>=1)return;
      if(before.running||!still()||!await idle())return void linkTried.delete(c.serial);
      wrote=true;const r=await undo();if(r==='rebuild')linkTried.delete(c.serial);return r;
    }
    // Busy now, or the team's saved code isn't built yet: a later read tries again.
    if(!before.completed||before.running||await unbuilt()||!await idle())return void linkTried.delete(c.serial);
    // A link answers but its file couldn't be read back: never write over what can't be put back. A later read tries again.
    if(version>=1&&!onHub)return void linkTried.delete(c.serial);
    const same=onHub&&on.text===linkSource;
    if(same&&await ours())built=true;
    else{
      // A link answers and its older source is gone (this copy was saved over it, never built): leave it rather than risk it.
      if(same&&version>=1)return;
      if(!still())return void linkTried.delete(c.serial);
      // Only a link that answered is put back if this goes wrong: a copy that never built is taken off.
      wrote=true;prior=onHub&&version>=1&&!same?on.text:null;
      if(!same){onWrite?.();await save(linkSource);}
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
