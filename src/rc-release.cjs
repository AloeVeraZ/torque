'use strict';
// What the desktop (src/rc-update.cjs) and the website (web/rc-update.js) share about updating the Robot Controller app: FIRST's
// releases and their checksums, what a hub's `dumpsys package` says, and putting the app on once its file is ready.
const PACKAGE='com.qualcomm.ftcrobotcontroller',ASSET='FtcRobotController-release.apk';
const LATEST='https://api.github.com/repos/FIRST-Tech-Challenge/FtcRobotController/releases/latest';
// Releases checked by hand: a GitHub answer naming one of these must match it, so a tampered answer cannot swap the file.
const KNOWN={'v12.0':{sha256:'0f5a94fad17e7e114a7839328f41e92bda7e7a419a6b732df53446a48b5cd972',versionCode:63,versionName:'12.0'}};
const FALLBACK='v12.0';

// What is installed: from `dumpsys package`, or null when the app is not there.
function installed(dump){const t=String(dump||'');if(!/versionCode=\d+/.test(t))return null;
  const flags=/pkgFlags=\[([^\]]*)\]/.exec(t)?.[1]||'';
  return {versionCode:Number(/versionCode=(\d+)/.exec(t)[1]),versionName:/versionName=(\S+)/.exec(t)?.[1]||'',debug:/\b(DEBUGGABLE|TEST_ONLY)\b/.test(flags)};}
const versionOf=tag=>String(tag||'').replace(/^v/i,'');
// 12.0 > 11.2.1 > 11.0: compared number by number.
function newer(a,b){const x=versionOf(a).split('.').map(Number),y=versionOf(b).split('.').map(Number);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d>0;}return false;}
// GitHub's answer about a release: where its APK is and its SHA-256. It throws when there is none to trust.
function pick(rel){const asset=(rel.assets||[]).find(a=>a.name===ASSET);if(!asset)throw Error('no APK');
  const sha256=/^sha256:([0-9a-f]{64})$/i.exec(asset.digest||'')?.[1]?.toLowerCase()||KNOWN[rel.tag_name]?.sha256;
  if(KNOWN[rel.tag_name]&&sha256!==KNOWN[rel.tag_name].sha256)throw Error('digest');if(!sha256)throw Error('no digest');
  return {tag:rel.tag_name,url:asset.browser_download_url,size:asset.size,sha256};}
// The release known when this was written, for when GitHub does not answer.
const fallback=()=>({tag:FALLBACK,url:`https://github.com/FIRST-Tech-Challenge/FtcRobotController/releases/download/${FALLBACK}/${ASSET}`,sha256:KNOWN[FALLBACK].sha256});
// install: adb install's words into a sentence a team can act on.
function installProblem(text){const t=String(text);
  if(/INSUFFICIENT_STORAGE/.test(t))return 'The Control Hub is out of storage. Delete old files from it, then try again.';
  if(/UPDATE_INCOMPATIBLE|VERSION_DOWNGRADE/.test(t))return 'replace';
  if(/Package Manager|Can't find service/.test(t))return 'The Control Hub is still starting. Wait a minute, then try again.';
  if(/INVALID_APK|PARSE_FAILED|NO_CERTIFICATES/.test(t))return 'The Control Hub could not read the Robot Controller app. Try again.';
  if(/OLDER_SDK/.test(t))return 'This Control Hub’s system is too old for this Robot Controller app. Update the Control Hub OS, then try again.';
  return `The Control Hub did not take the Robot Controller app: ${t.trim().split(/\r?\n/).pop()||'no reason given'}.`;}
// An app that Android cannot update in place, and the question that puts to the team; null when it can.
function mustReplace(now,tag){if(!now||!(now.debug||KNOWN[tag]&&now.versionCode>KNOWN[tag].versionCode))return null;const target=versionOf(tag);
  return {needsReplace:true,from:now.versionName,to:target,message:`This hub runs a Robot Controller ${now.versionName} built in Android Studio, so Android cannot update it in place. Updating to ${target} removes that app first, and with it any team code built in Android Studio. Configurations, OnBot Java and Blocks programs stay on the hub.`};}
// REMOVES AND INSTALLS ON ROBOT. install() and uninstall() answer with adb's or pm's words. The old app is removed only with replace, the
// team's agreement; without it, an app Android will not update in place comes back as the question. Answers null once installed.
async function putApp({now,tag,replace,install,uninstall,progress}){
  const target=versionOf(tag),ok=t=>/\bSuccess\b/.test(String(t));
  // Once the old app is off the hub, a failure says so: the hub has no Robot Controller until Update is pressed again.
  let removed=false;const gone=text=>removed?`${text} The old app was already removed, so the hub has no Robot Controller app now.${/try again|Controller again/.test(text)?'':' Press Update Robot Controller again with the Control Hub plugged in.'}`:text;
  const remove=async()=>{progress('Removing the old app…');removed=await uninstall().then(ok,()=>false)||removed;};
  const put=()=>install().catch(e=>{throw Error(gone(e.message));});
  if(replace&&mustReplace(now,tag))await remove();
  progress(`Installing Robot Controller ${target}…`);
  let said=await put();
  if(!ok(said)){const why=installProblem(said);if(why!=='replace')throw Error(gone(why));
    if(!replace)return {needsReplace:true,from:now?.versionName||'',to:target,message:`Android will not update this hub's Robot Controller in place. Updating to ${target} removes the old app first, and with it any team code built in Android Studio. Configurations, OnBot Java and Blocks programs stay on the hub.`};
    await remove();said=await put();
    if(!ok(said))throw Error(gone(installProblem(said)==='replace'?'The Control Hub would not take the Robot Controller app. Restart the robot, then try again.':installProblem(said)));}
  return null;
}
module.exports={PACKAGE,ASSET,LATEST,KNOWN,installed,versionOf,newer,pick,fallback,installProblem,mustReplace,putApp};
