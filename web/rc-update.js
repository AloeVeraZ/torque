// The Robot Controller app on a Control Hub, updated over the website's USB cable, as src/rc-update.cjs does it on the desktop with
// ADB. GitHub lets a page read which release is newest, but not the APK itself (its file server sends no Access-Control-Allow-Origin,
// checked 2026-12-21), so the browser downloads the file as any other and the student chooses it. Its SHA-256 is checked before
// anything goes to the robot.
import {PACKAGE,ASSET,LATEST,installed,versionOf,newer,pick,fallback,installProblem,mustReplace,putApp,KNOWN} from '../src/rc-release.cjs';
import {idle,restartApp} from './wifi-link.js';

const REMOTE='/data/local/tmp/torque-robot-controller.apk',INSTALL_MS=240000;
const RUNNING='An op mode is running on the robot. Press STOP in Drive, then press Update Robot Controller again.';
const COPY_CUT='The USB connection to the Control Hub ended before the whole file was copied, so its Robot Controller app was not changed. Plug the Control Hub back in with USB-C, then press Update Robot Controller again.';
const INSTALL_CUT='The USB connection to the Control Hub ended while the app was being installed, so the update may not have finished. Plug the Control Hub back in with USB-C, then press Update Robot Controller again.';
const SILENT='The Control Hub did not say within 4 minutes whether the app was installed. Restart the robot, then press Update Robot Controller again.';
const BEFORE_INSTALL='The USB connection to the Control Hub ended after the file was copied and before the app was installed, so its Robot Controller app was not changed. Plug the Control Hub back in with USB-C, then press Update Robot Controller again.';
const REMOVE_CUT='The USB connection to the Control Hub ended while the old app was being removed, so the hub may have no Robot Controller app now. Plug the Control Hub back in with USB-C, then press Update Robot Controller again.';
const REMOVE_SILENT='The Control Hub did not say within 4 minutes whether the old app was removed, so it may have no Robot Controller app now. Restart the robot, then press Update Robot Controller again.';
const NO_SPACE=installProblem('INSUFFICIENT_STORAGE');

// The newest release, asked at most once in ten minutes: GitHub answers 60 questions an hour from one network. Without its answer it is
// the release Torque knows, and note says why.
let kept=null;
// The app last chosen whose checksum passed, for the hub it was chosen for, until it is installed: a try that failed does not ask again.
let chosen=null;
async function latest(fetch){
  if(kept&&Date.now()-kept.at<600000)return kept.rel;
  try{const r=await fetch(LATEST,{headers:{Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Object.assign(Error(),{limit:r.status===403||r.status===429});
    const rel=pick(await r.json());kept={rel,at:Date.now()};return rel;
  }catch(e){const rel=fallback(),than=`Torque could not check for a Robot Controller newer than ${versionOf(rel.tag)}.`;
    return {...rel,note:e?.limit?`GitHub answers only so many questions an hour from one network, and this network has used them up, so ${than} To look for a newer one, try again in an hour.`:
      `GitHub did not answer, so ${than} To look for a newer one, check the internet connection and try again.`};}
}
const sha256=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');

// WRITES, REMOVES AND INSTALLS ON ROBOT, and closes and starts the Robot Controller app. c: the hub on the cable. file: the APK the
// student chose. replace: they agreed to remove an app that cannot be updated in place, on the hub named serial. up(c): whether the app
// runs. start(c): waits for it to run. Resolves {upToDate} | {needsReplace, message} | {needsFile, message, problem} |
// {installed, versionName}; nothing on the robot has changed when it asks for either, unless Android refused the app only at the end.
export async function update(c,{file,replace=false,serial,up,start,progress=()=>{},fetch=globalThis.fetch}){
  if(serial&&serial!==c.serial)throw Error('A different Control Hub is plugged in now. Nothing was changed on it: press Update Robot Controller again for this one.');
  // An app that is not running (or not there) runs no op mode; one that does not say is left alone.
  // So old an app that Torque can't be its Driver Station can't say either, and updating it is the way out of that.
  const quiet=()=>idle(c).catch(e=>{if(/^This robot runs an FTC SDK older/.test(e.message))return true;throw e;});
  const stopped=async()=>{if(await up(c)&&!await quiet())throw Error(RUNNING);};
  await stopped();
  const now=installed(await c.shell(`dumpsys package ${PACKAGE}`));
  // The hub answers on USB before Android has finished starting, when it can't list its apps yet.
  if(!now&&(await c.shell('getprop sys.boot_completed')).trim()!=='1')throw Error('The Control Hub is still starting up. Wait a minute, then press Update Robot Controller again.');
  progress('Checking for the latest version…');const rel=await latest(fetch),to=versionOf(rel.tag);
  if(now&&!now.debug&&!newer(to,now.versionName)){
    // What a try the cable cut short left behind: the copy, and an app that was closed for the install.
    chosen=null;await c.shell(`rm -f ${REMOTE}`);
    if(!await up(c)){progress('Starting the Robot Controller…');await restartApp(c);await start(c);}
    return {upToDate:true,versionName:now.versionName,...(rel.note?{note:`${rel.note} The Control Hub has ${now.versionName}.`}:{})};}
  const asked=mustReplace(now,rel.tag);if(asked&&!replace)return {...asked,serial:c.serial};
  const wants=problem=>({needsFile:true,serial:c.serial,to,url:rel.url,...(problem?{problem}:{}),...(rel.note?{note:rel.note}:{}),
    message:`${now?`The Control Hub has Robot Controller ${now.versionName}.`:'The Control Hub has no Robot Controller app.'} Download the new one${rel.size?` (${Math.round(rel.size/1e6)} MB)`:''}, then choose the downloaded file. Torque checks it${KNOWN[rel.tag]?' against FIRST’s release':` against the checksum GitHub lists for ${to}, because Torque has none of its own for this version`}. Then it ${replace&&now?'removes the old app, installs the new one':'installs it'} over the USB cable and restarts the app. Configurations, OnBot Java and Blocks programs stay on the hub.`});
  let bytes=!file&&chosen?.serial===c.serial&&chosen.sha256===rel.sha256?chosen.bytes:null;
  if(!bytes){
    if(!file)return wants();
    progress('Checking the file…');
    // Read once: the same bytes are checked and then sent. The app is 54 MB; nothing near 200 MB is it.
    if(file.size<2e8)try{bytes=new Uint8Array(await file.arrayBuffer());}catch{return wants('Torque could not read that file. Choose it again.');}
    if(!bytes||await sha256(bytes)!==rel.sha256)return wants(`That file is not FIRST’s ${ASSET} for version ${to}, or its download did not finish, so nothing was sent to the robot. Download it again, then choose the new file.`);
  }
  chosen={serial:c.serial,sha256:rel.sha256,bytes};
  // cut: the hub has gone or stopped answering, so nothing more is asked of it. What is left there goes at the next try.
  let cut=null,closed=false,timer;const lost=(e,text)=>e?.code!=='disconnected'?e:cut=Error(text);
  const pm=(cmd,pulled=INSTALL_CUT,silent=SILENT)=>cut?Promise.reject(cut):Promise.race([c.shell(cmd),new Promise((_,no)=>{timer=setTimeout(()=>no(cut=Error(silent)),INSTALL_MS);})])
    .catch(e=>{throw lost(e,pulled);}).finally(()=>clearTimeout(timer));
  try{
    try{await c.shell(`rm -f ${REMOTE}`);
      let said=-1;await c.push(REMOTE,bytes,sent=>{const pct=Math.floor(sent*100/bytes.length);if(pct!==said)progress(`Copying to the Control Hub ${said=pct}%`);});
    }catch(e){throw /no space/i.test(e?.message)?Error(NO_SPACE):lost(e,COPY_CUT);}
    // The copy takes a while, and someone may have started an op mode meanwhile. The app is closed for the install, so none can start under it.
    try{await stopped();
      // The old app may be removed before the new one is tried, so the copy on the hub has to be whole first.
      if(Number((await c.shell(`stat -c %s ${REMOTE}`)).trim())!==bytes.length)throw Error('The copy of the app on the Control Hub did not arrive whole, so its Robot Controller app was not changed. Press Update Robot Controller again.');
    }catch(e){throw lost(e,BEFORE_INSTALL);}
    closed=true;await pm(`am force-stop ${PACKAGE}`);
    // A removal the cable cut or the hub never answered is the last thing sent: install() is refused with the same words.
    const refused=await putApp({now,tag:rel.tag,replace,progress,uninstall:()=>pm(`pm uninstall ${PACKAGE}`,REMOVE_CUT,REMOVE_SILENT),install:()=>pm(`pm install -r -g ${REMOTE}`)});
    if(refused)return {...refused,serial:c.serial};
  }finally{
    if(!cut)await c.shell(`rm -f ${REMOTE}`).catch(()=>{});
    // Installed or not, the app that is on the hub runs again.
    if(closed&&!cut)await restartApp(c).catch(()=>{});
  }
  progress('Starting the Robot Controller…');
  chosen=null;
  try{await start(c);}catch(e){throw Error(e?.code==='disconnected'?`Robot Controller ${to} is installed, but the USB connection ended before it started. Plug the Control Hub back in with USB-C, then press Update Robot Controller again.`:`Robot Controller ${to} is installed, but it has not started. Restart the robot.`);}
  const after=await c.shell(`dumpsys package ${PACKAGE}`).then(installed,()=>null);
  // A robot saved on a Wi-Fi (Control Hub tools → Set up Wi-Fi over USB-C) may stay on its own after the app restarts with Drive open.
  const wifi=await c.shell("grep '^name=' /sdcard/FIRST/settings/torque/wifi.properties 2>/dev/null").then(t=>!!t.trim(),()=>false);
  return {installed:true,versionName:after?.versionName||to,...(wifi&&{wifi})};
}
