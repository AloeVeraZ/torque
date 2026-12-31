// Torque Debug from the website: the desktop's own robot work (src/robot-link.cjs) on one robot's carrier (web/usb.js, the Wi-Fi
// link). Same steps, waits, limits and words as the desktop; only the sockets and files are the browser's. Torque Debug, and the
// Servo Test over the cable.
import Wire from '../ui/ftc/robot-wire.js';
import Own from '../ui/ftc/torque-own.js';
import debugJava from '../src/onbot/TorqueDebug.java';
import servoJava from '../src/onbot/TorqueServoTest.java';
import {idle,textSum,unbuilt} from './wifi-link.js';
export {unbuilt};

const delay=ms=>new Promise(r=>setTimeout(r,ms)),base=file=>String(file).split('/').pop(),lf=s=>String(s).replace(/\r\n/g,'\n');

// ---- Torque's own op modes (src/robot-link.cjs OWN, ownSource and the rest)
const MANAGED='// Torque manages this file: it puts it on the robot and runs it from Setup, Calibrate and Simulate. Please do not edit it;\n// Torque writes it again whenever its copy differs, and switches it off when it is done with it.';
const TELEOP_IMPORT='import com.qualcomm.robotcore.eventloop.opmode.TeleOp;',DISABLED_IMPORT='import com.qualcomm.robotcore.eventloop.opmode.Disabled;';
const OWN=Object.freeze({debug:Object.freeze({file:'TorqueDebug.java',cls:'TorqueDebug',job:'Debug',source:debugJava}),servo:Object.freeze({file:'TorqueServoTest.java',cls:'TorqueServoTest',job:'ServoTest',source:servoJava})});
const two=n=>String(n).padStart(2,'0');
const ownDay=(at=new Date())=>typeof at==='string'&&/^\d{4}-\d\d-\d\d$/.test(at)?at:`${at.getFullYear()}-${two(at.getMonth()+1)}-${two(at.getDate())}`;
const ownName=(kind,at=new Date())=>`Torque_${ownDay(at)}_${OWN[kind].job}`;
function ownSource(kind,{at=new Date(),off=false}={}){const {cls,source}=OWN[kind],t=lf(source),
    teleOp=`@TeleOp(name = "${cls}", group = "Torque")\n`,head=`public class ${cls} extends LinearOpMode {\n`;
  if(!t.includes(teleOp)||!t.includes(head)||!t.includes(TELEOP_IMPORT))throw Error(`${cls}.java does not have its @TeleOp line where Torque looks for it.`);
  let s=t.replace(teleOp,()=>`${off?'@Disabled\n':''}@TeleOp(name = "${ownName(kind,at)}", group = "Torque")\n`);
  if(off)s=s.replace(TELEOP_IMPORT,()=>`${DISABLED_IMPORT}\n${TELEOP_IMPORT}`);
  return `${MANAGED}\n${s}`;}
const opModeNameIn=text=>/@TeleOp\(name = "([^"]*)"/.exec(String(text))?.[1]||null;
// One of Torque's own copies (its class, and Torque's note or group); a team's file of the same name is neither.
export const ownFile=(kind,text)=>typeof text==='string'&&text.includes(`public class ${OWN[kind].cls} extends LinearOpMode`)&&(text.includes('// Torque manages this file')||/group = "Torque"|setGroup\("Torque"\)/.test(text));
export const isOff=text=>/^\s*@Disabled\b/m.test(String(text));
const sameText=(a,b)=>typeof a==='string'&&lf(a).trim()===lf(b).trim();
// A Robot Controller that has not built since it started says "not successful" with startTimestamp -1: no failed build.
const buildFailed=build=>!!(build?.completed&&build.successful===false&&build.startTimestamp!==-1);
// WRITES AND BUILDS ON ROBOT: switches one of Torque's own op modes off, its copy again with @Disabled, built, so no Driver Station
// lists it, under the day the copy had. Nothing is written when the robot has no copy of Torque's, or has it off and built already.
// idle: stops whatever of Torque's the robot runs and throws on anything else, so nothing is built under a team's op mode. still:
// whether to go on. Throws when it could not be done; src/own-switch.cjs tries again later.
export async function switchOff(c,kind,{idle:stopped=async()=>{},still=()=>true}={}){const {file}=OWN[kind],client=onBot(c);
  const build=await webReady(client),theirs=await client.read(file);
  if(!ownFile(kind,theirs)||isOff(theirs)&&!buildFailed(build))return {changed:false,built:true};
  if(build?.running)throw Error('A build is running on the robot.');
  await stopped();if(!still())throw Error('Torque needs it again.');
  // Nobody pressed for this build, so it never builds code the team has saved and not built (the cable only: Wi-Fi can't tell).
  if(c.shell){
    const pending=await unbuilt(c);
    if(pending==='clock')throw Error('Torque couldn’t verify the last OnBot Java build because the Hub’s file dates are unreliable.');
    if(pending)throw Error('OnBot Java has saved code that is not built.');
  }
  const day=/^Torque_(\d{4}-\d\d-\d\d)_/.exec(opModeNameIn(theirs)||'')?.[1],r=await send(c,{[file]:ownSource(kind,{at:day||new Date(),off:true})},{still});
  if(!r.built)throw Error(`The robot did not build: ${r.problem}`);
  return {changed:true,built:true};}

// ---- Torque Debug
export const DEBUG_PORT=20886,DEBUG_FILE='TorqueDebug.java';
const OLD_DEBUG_FILE='org/firstinspires/ftc/teamcode/DeckDebug.java',isDebugOpMode=m=>Own.kind(m?.name)==='debug';
// Tool files earlier versions of Torque wrote, removed only while every mark is still in them.
const WROTE='// Written by Torque (Calibrate)';
export const RETIRED_FILES=Object.freeze([
  {file:OLD_DEBUG_FILE,marks:['@TeleOp(name = "Deck Debug", group = "Deck")','public class DeckDebug extends LinearOpMode']},
  {file:'org/firstinspires/ftc/teamcode/TorqueTurnTest.java',marks:[WROTE,'@Autonomous(name = "Torque IMU turn test", group = "Torque")','public class TorqueTurnTest extends LinearOpMode']},
  {file:'TorqueTurnTune.java',marks:[WROTE,'@Autonomous(name = "Torque IMU tuning", group = "Torque")','public class TorqueTurnTune extends LinearOpMode']},
  {file:'TorqueImuTune.java',marks:[WROTE,'@TeleOp(name = "Torque IMU tuning", group = "Torque")','public class TorqueImuTune extends LinearOpMode']},
  {file:'TorqueImuTuneHard.java',marks:[WROTE,'@TeleOp(name = "Torque IMU tuning (aggressive)", group = "Torque")','public class TorqueImuTuneHard extends LinearOpMode']},
  {file:'TorqueTurnResult.java',marks:['// Written on the robot by Torque IMU tuning.','public final class TorqueTurnResult {']}].map(Object.freeze));
const retiredSeen=new Set();
const retiredOwn=(entry,text)=>typeof text==='string'&&entry.marks.every(m=>lf(text).includes(m));
export const debugName=(at=new Date())=>ownName('debug',at);
export const debugSource=({at=new Date(),off=false}={})=>ownSource('debug',{at,off});

// ---- OnBot Java through the carrier's web server (the robot's port 8080)
const formEncode=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
const sourcePath=file=>{if(!/^[A-Za-z_][\w]*(\/[A-Za-z_][\w]*)*\.java$/.test(file))throw Error(`${file} is not a Java source path.`);return '/src/'+file;};
// A question lost on the way is asked again, up to 5 times in a row: the robot builds on without it.
const asked=async(fn,poll)=>{for(let missed=0;;){try{return await fn();}catch(e){if(e.code==='disconnected'||++missed>5)throw e;}await delay(poll);}};
function onBot(c){const call=(method,route,body)=>c.http(method,route,body,{timeout:15000});
  const me={host:c.host,
    async available(){const r=await call('GET','/java/build/status');if(r.status!==200)throw Error(`The robot at ${c.host} has no OnBot Java (HTTP ${r.status}). Use a Control Hub, or a Robot Controller phone with its programming mode on.`);return JSON.parse(r.text);},
    async read(file){const r=await call('GET','/java/file/get?f='+sourcePath(file));if(r.status===404)return null;if(r.status!==200)throw Error(`The robot did not return ${base(file)} (HTTP ${r.status}: ${r.text.slice(0,120)}).`);return r.text;},
    async save(file,text){const r=await call('POST','/java/file/save?f='+sourcePath(file),'data='+formEncode(text));if(r.status!==200)throw Error(`The robot refused to save ${base(file)} (HTTP ${r.status}${r.text?`: ${r.text.slice(0,120)}`:''}).`);},
    async remove(file){const r=await call('POST','/java/file/delete','delete='+formEncode(JSON.stringify([decodeURIComponent(sourcePath(file))])));if(r.status!==200)throw Error(`The robot did not delete ${base(file)} (HTTP ${r.status}).`);},
    async status(){const r=await call('GET','/java/build/status');if(r.status!==200)throw Error(`The robot's build status could not be read (HTTP ${r.status}).`);return JSON.parse(r.text);},
    // WRITES ON ROBOT: builds everything in OnBot Java and waits for it. notStarted, on its error: the robot is idle and has built nothing since.
    async build({timeout=240000,poll=500,onProgress=()=>{}}={}){
      const began=Date.now(),before=(await asked(me.status,poll)).startTimestamp;let launched=null;
      // A start refused or not answered may have begun a build all the same: the start time in the status tells, a moment later (-1: none since the app started).
      for(let attempt=0;attempt<2;attempt++){const r=await call('GET','/java/build/start').catch(e=>{if(e.code==='disconnected')throw e;});if(r?.status===200){launched=parseInt(r.text,10);break;}await delay(poll);await me.waitIdle(timeout,poll);}
      onProgress('building');
      for(;;){if(Date.now()-began>timeout)throw Error('The robot did not finish building within 4 minutes.');
        const s=await asked(me.status,poll),ours=Number.isFinite(launched)?s.startTimestamp>=launched:![before,-1].includes(s.startTimestamp);
        if(launched===null&&!ours&&!s.running)throw Object.assign(Error('The robot did not start building. Try again.'),{notStarted:true});
        if(ours&&s.completed&&!s.running){const log=await asked(async()=>{const r=await call('GET','/java/build/log');if(r.status!==200)throw Error(`HTTP ${r.status}`);return r.text;},poll).catch(()=>'');return {built:!!s.successful,seconds:+((Date.now()-began)/1000).toFixed(1),log,errors:buildErrors(log)};}
        await delay(poll);}},
    async waitIdle(timeout,poll){const began=Date.now();while(Date.now()-began<timeout){const s=await asked(me.status,poll);if(!s.running)return;await delay(poll);}throw Error('A build on the robot did not finish.');}};
  return me;}
// Just after a new configuration the robot restarts and its web server may refuse for a moment. 'rc' is the cable's word for refused,
// 'lost' Wi-Fi's (web/wifi.js http: nothing answered).
async function webReady(client){for(let attempt=0;;attempt++){try{return await client.available();}catch(e){if(!['ECONNREFUSED','ECONNRESET','rc','lost'].includes(e.code)||attempt>=8)throw e;await delay(1000);}}}

export function buildErrors(log){
  const out=[];for(const m of String(log).matchAll(/([\w./\\-]+\.java)(?::(\d+)(?::\d+)?:|\((\d+):\d+\):)\s*error:\s*([^\r\n]*)((?:\r?\n[ \t]+[^\r\n]*)*)/gi)){const symbol=/^\s*symbol:\s*(.+?)\s*$/m.exec(m[5]||'')?.[1];out.push({file:base(m[1].replace(/\\/g,'/')),line:Number(m[2]??m[3]),message:`${m[4].trim()}${symbol?`: ${symbol}`:''}`});}
  return out.slice(0,20);}
// written: the names of the files Torque has just put there itself. Those and its own tools are never called the team's.
const TORQUE_FILES=/^Torque(Debug|ServoTest|Link|Wifi|Calibration)\.java$/;
const teamError=(errors,written)=>errors.find(e=>!TORQUE_FILES.test(e.file)&&!written.includes(e.file));
export function buildProblem(errors,written=[]){const list=errors||[],theirs=teamError(list,written),own=list[0];
  if(theirs)return `Your file ${theirs.file} has an error on line ${theirs.line}: ${theirs.message}. OnBot Java builds every file together, so nothing new can go on the robot until that file is fixed, and your op modes may be missing from the Driver Station until then. Torque did not change it.`;
  // It can be there twice: Autonomous sends it beside the route, and TeleOp's Calibration code sends it by itself.
  if(own?.file==='TorqueCalibration.java')return `TorqueCalibration.java, which Torque wrote on this robot, has an error on line ${own.line}: ${own.message}. OnBot Java builds every file together, so nothing new can go on the robot until it is replaced. Open Export → TeleOp → Calibration code and press Put it on the robot (OnBot Java). If this still shows, press Send to robot in Export → Autonomous too.`;
  if(own)return `Torque’s own program did not build on this robot (${own.file} line ${own.line}: ${own.message}). This is not your code. Check for a Torque update.`;
  return 'The robot could not build. Open its OnBot Java page to see why.';}

// Whether the robot has Torque Debug as Torque would put it on, under the day it went on, built, and no old tool file left.
export async function debugCurrent(c){const client=onBot(c),build=await webReady(client),theirs=await client.read(DEBUG_FILE);
  const name=opModeNameIn(theirs),day=/^Torque_(\d{4}-\d\d-\d\d)_Debug$/.exec(name||'')?.[1];
  let current=!!day&&sameText(theirs,debugSource({at:day}))&&!buildFailed(build);
  if(current&&!retiredSeen.has(c.id)){retiredSeen.add(c.id);for(const entry of RETIRED_FILES)if(retiredOwn(entry,await client.read(entry.file).catch(()=>null))){current=false;break;}}
  return {current,opMode:current?name:null};}

// Whether the robot is free: a Torque op mode left running is stopped, anything else refused.
export const debugIdle=(c,{timeout=8000,settle=400}={})=>Wire.session(c,async({ds,until})=>{await until(s=>s.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});
  await delay(settle);if(ds.state.opModeState==='stopped')return true;if(!Own.kind(ds.state.activeOpMode))throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);
  ds.stopOpMode();await until(s=>s.opModeState==='stopped',5000,`The robot did not stop the ${isDebugOpMode({name:ds.state.activeOpMode})?'Torque Debug':'Torque op mode'} it was running.`);return true;},{timeout});

// WRITES ON ROBOT: uploads files to OnBot Java and builds everything. A team's differing copy goes to backup(name, text) first
// (the desktop's backupDir); files in keep are written only when the robot has none; remove goes first; retired: old tool files.
// sent: {read(), write(all)} keeps the sums of what Torque sent, {file: [sums]}. With it, a file on the robot that is none of those (the
// team changed it) is written over only when replace[file] is its sum: else nothing at all is written, and changed says which, with
// each one's text and sum. A send that stops before the build puts back what it wrote; one that does not build does too when the
// new files may be to blame (undo). written, in the answer and on an error, is what is new on the robot now; problem says it in words.
// partly, on an error: it stopped before the build, so what is in written may be there only in part, or not at all.
export async function send(c,files,{keep=[],remove=[],retired=[],onProgress=()=>{},still=()=>true,backup=null,sent=null,replace={}}={}){
  const going=()=>{if(!still())throw Error('Torque left this page before the robot started.');};
  const client=onBot(c),entries=Object.entries(files||{});if(!entries.length)throw Error('Nothing to send.');
  const backups=[],put=[],kept=[],cleared=[],uncleared=[],names=()=>put.map(p=>base(p.file));
  const was=await webReady(client);
  const sums=file=>{const list=sent.read()?.[file];return Array.isArray(list)?list:[];};
  // The start of what is sent is Torque's own save, cut off (as putBack takes it): nothing in it is lost.
  const mayReplace=(file,theirs,text)=>!sent||theirs===null||keep.includes(file)||lf(text).startsWith(lf(theirs).trimEnd())||[textSum(text),...sums(file),replace?.[file]].includes(textSum(theirs));
  if(sent){const changed=[];
    for(const [file,text] of entries){const theirs=await client.read(file);if(!mayReplace(file,theirs,text))changed.push({file,text:theirs,sum:textSum(theirs)});}
    if(changed.length)return {built:false,written:[],kept,backups,changed};}
  for(const file of remove)if(await client.read(file)!==null)await client.remove(file);
  for(const entry of retired){going();try{const theirs=await client.read(entry.file);if(!retiredOwn(entry,theirs))continue;
      if(backup)backups.push((await backup(base(entry.file),theirs))??base(entry.file));
      await client.remove(entry.file);cleared.push(entry.file);}catch{uncleared.push(entry.file);}}
  let building=false;try{
  for(const [file,text] of entries){going();
    if(typeof text!=='string'||text.length>4*1024*1024)throw Error(`${file} is not a source file.`);
    onProgress('uploading',base(file));
    const theirs=await client.read(file),own=Object.keys(OWN).find(k=>OWN[k].file===file);
    if(own&&theirs!==null&&!ownFile(own,theirs))throw Error(`${own==='debug'?'Torque Debug':'The Servo Test'} shares a filename with an unrecognized team file. Rename that file in OnBot Java before installing the helper.`);
    if(theirs!==null&&keep.includes(file)){kept.push(base(file));continue;}
    if(!mayReplace(file,theirs,text))throw Error(`${base(file)} on the robot changed just now, so Torque did not write over it. Send again.`);
    if(theirs!==null&&lf(theirs)!==lf(text)&&backup){
      // The copy kept is the team's only one once the robot's is written over, so a second read must agree.
      if(await client.read(file)!==theirs)throw Error(`The robot gave two different copies of ${base(file)}, so the connection is not steady. Nothing was written over it: try again.`);
      backups.push((await backup(base(file),theirs))??base(file));}
    // Both before the save: one whose answer never came may still have reached the robot.
    going();put.push({file,text,prior:theirs});
    if(sent)try{sent.write({...sent.read(),[file]:[...sums(file).filter(s=>s!==textSum(text)),textSum(text)].slice(-20)});}catch{}
    await client.save(file,text);}
  going();building=true;const result=await client.build({onProgress});
  if(!result.built)result.problem=await undo(result.errors);
  return {...result,written:names(),kept,backups,fixed:[],...(cleared.length?{cleared}:{}),...(uncleared.length?{uncleared}:{})};
  }catch(e){building&&=!e.notStarted;if(!building)await putBack().catch(()=>{});throw Object.assign(e,{written:names(),partly:!building});}
  // Puts back what this send wrote over and takes off what it added, last first, each only while it still is (all or the start of) what
  // was sent. A file that already had this text stays.
  async function putBack(){for(const p of [...put].reverse()){const {prior}=p,on=await client.read(p.file);
      if(on!==null&&!sameText(on,prior)){if(!lf(p.text).startsWith(lf(on).trimEnd()))continue;if(prior===null)await client.remove(p.file);}
      if(prior!==null&&!sameText(on,prior))await client.save(p.file,prior);
      put.splice(put.indexOf(p),1);}}
  // After a build that failed: what was there goes back and is built again, never under an op mode. Also when the error is in a file
  // this send did not write, which may use something the new files no longer have, unless the build failed before this send too.
  // Says why it failed and what the robot is left with.
  async function undo(errors){const why=buildProblem(errors,names()),theirs=teamError(errors,names()),fresh=put.filter(p=>!sameText(p.prior,p.text)).map(p=>base(p.file));
    if(!errors.length||errors.some(e=>!names().includes(e.file))&&(buildFailed(was)||!fresh.length))return why;
    let built=null;try{await putBack();if(!put.length&&await idle(c))built=(await client.build({onProgress})).built;}catch{}
    if(theirs&&built===false)return `${why} Torque put the rest of the robot’s code back as it was.`;
    const said=theirs?`Your file ${theirs.file} does not build together with the new ${fresh.join(' and ')} (line ${theirs.line}: ${theirs.message}). Change that line in OnBot Java, then send again.`:why;
    if(put.length)return `${said} Torque could not put the robot’s code back (${names().join(', ')}), so your op modes may be missing from the Driver Station. Check the connection, then try again.`;
    if(built)return `${said} Torque put the robot’s code back as it was and built it again.`;
    return said+(built===false?' Torque put the robot’s code back as it was, but it does not build either, so your op modes may be missing from the Driver Station. Press Build in Program & Manage → OnBot Java to see why.'
      :' Torque put the robot’s code back as it was but could not build it again, so your op modes may be missing from the Driver Station. Press Build in Program & Manage → OnBot Java.');}}

// Until the op mode has said something: its first line, sent as soon as it accepts, proves the port is its. Refused is retried
// every 250 ms; a hub gone or a helper too old ends it at once with that error. stopped: once it resolves, gives up with null.
function connectRetry(c,ms,stopped){
  return new Promise((ok,fail)=>{let link=null,offs=[],again=null,over=false,why='it said nothing';
    const drop=()=>{for(const off of offs)off?.();offs=[];if(link){const l=link;link=null;l.close();}},
      end=act=>{if(over)return;over=true;clearTimeout(limit);clearTimeout(again);act();},
      retry=e=>{why=e?.code||e?.message||'it hung up';drop();if(!over)again=setTimeout(attempt,250);},
      attempt=async()=>{if(over)return;let l;try{l=await c.tcp(DEBUG_PORT);}catch(e){if(e?.code==='disconnected'||e?.code==='old-link'){drop();return end(()=>fail(e));}return retry(e);}
        if(over){l.close();return;}link=l;let heard=false;
        // The carrier may hand over early data as onData is added, before its off is kept: once heard, what was added goes after.
        const mine=offs=[],unhook=()=>{for(const off of mine.splice(0))off?.();};
        mine.push(l.onData(first=>{if(heard||link!==l)return;heard=true;unhook();link=null;end(()=>ok({link:l,first}));}));
        if(!heard)mine.push(l.onClose(()=>{if(!heard&&link===l)retry();}));
        if(heard)unhook();},
      limit=setTimeout(()=>{drop();end(()=>fail(Error(`Torque Debug did not open its port on the robot (${why}).`)));},ms);
    stopped?.then(()=>{drop();end(()=>ok(null));});attempt();});}

// Runs Torque Debug as a Driver Station does (INIT, START), then reads its port (20886) and keeps a heartbeat every 100 ms (50 ms during chassis pulses and automatic turns), which
// its watchdog needs to keep any output on. Commands sent through it can MOVE THE ROBOT. ended resolves with stopped, ended, time or lost.
export function runDebug(c,{onManifest=()=>{},onFrame=()=>{},onCamera=()=>{},limit=60*60e3,timeout=8000,opMode=null,startWait=20000}={}){
  const bytes=s=>new TextEncoder().encode(s);
  let finish=()=>{},stopping=false,link=null,closed=true,ping=null,station=null,wantCamera=false,abandoned=false,confirmStop=false,began=false,dsNow=null;const done=new Promise(r=>{finish=why=>{stopping=true;r(why);};});
  const write=s=>{if(link&&!closed)link.write(bytes(s)).catch(()=>{});};
  // A turn can run for minutes without another command. Give its 300 ms
  // watchdog additional chances to hear the page, without replaying movement.
  const heartbeat=ms=>{clearInterval(ping);ping=setInterval(()=>write('P\n'),ms);};
  // STOP now, in this turn of the event loop, not from the finally a microtask later: the page may be going (web/usb.js hushes the cable
  // right after its pagehide listeners). Only Torque Debug this session ran, or one left running, is stopped, never a team's op mode.
  const halt=()=>{if(abandoned)return;write('X\n');const ds=dsNow;
    if(ds?.connected()&&(began||ds.state.opModeState!=='stopped'&&isDebugOpMode({name:ds.state.activeOpMode})))ds.stopOpMode();};
  const ended=Wire.session(c,async({ds,until,sent})=>{dsNow=ds;
    const step=(test,ms,message)=>Promise.race([until(test,ms,message),done]);
    // A list timeout is not evidence of a missing build. Only a received list can trigger reinstall.
    await step(s=>s.opModes.length,timeout,'The robot did not list its op modes. Try connecting again.');if(stopping){if(confirmStop)throw Error('Torque Debug stopped before the robot could confirm its state.');return done;}
    const mode=(opMode?ds.state.opModes.find(m=>m.name===opMode):ds.state.opModes.find(isDebugOpMode))?.name;if(!mode)throw Error('The robot has no Torque Debug op mode yet. Put Torque Debug on the robot first.');
    if(ds.state.opModeState!=='stopped'&&ds.state.activeOpMode!==mode){if(!isDebugOpMode({name:ds.state.activeOpMode}))throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);
      ds.stopOpMode();await step(s=>s.opModeState==='stopped',5000,'The robot did not stop the Torque Debug it was running.');}
    // MOVE THE ROBOT: INIT and START run Torque Debug.
    if(!stopping&&ds.state.opModeState==='stopped'){began=true;ds.initOpMode(mode);await step(s=>s.activeOpMode===mode&&(s.opModeState==='init'||s.opModeState==='running'),10000,'The robot did not INIT Torque Debug.');}
    if(!stopping&&ds.state.opModeState!=='running'){began=true;ds.startOpMode(mode);await step(s=>s.opModeState==='running',10000,'The robot did not START Torque Debug.');}
    // The camera as the Driver Station's Camera Stream asks: one frame, then the next once it has come.
    let timer=null,offState=()=>{},asked=0,offFrame=ds.on('frame',b=>{onCamera(b);asked=0;if(wantCamera){asked=Date.now();ds.requestFrame();}});station=ds;const asking=setInterval(()=>{if(wantCamera&&Date.now()-asked>1000){asked=Date.now();ds.requestFrame();}},250);
    try{
      const opened=stopping?null:await connectRetry(c,startWait,done);
      if(opened){link=opened.link;closed=false;
        const decoder=new TextDecoder();let buffer='',first=true;
        const take=chunk=>{buffer+=decoder.decode(chunk,{stream:true});for(let i;(i=buffer.indexOf('\n'))>=0;){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);if(!line)continue;let value;try{value=JSON.parse(line);}catch{continue;}
          if(first){first=false;onManifest(value);}else onFrame(value);}if(buffer.length>1e6)buffer='';};
        link.onData(take);take(opened.first);
        link.onClose(()=>{closed=true;finish('lost');});
        heartbeat(100);
        offState=ds.on('state',s=>{if(s.connection!=='connected')finish('lost');else if(s.opModeState==='stopped')finish('ended');});
        timer=setTimeout(()=>finish('time'),limit);}
      return await done;
    }finally{
      clearInterval(ping);clearTimeout(timer);clearInterval(asking);offFrame();station=null;wantCamera=false;offState();
      if(link&&!closed){const l=link;write('X\n');closed=true;setTimeout(()=>l.close(),300);}
      // Given up on: nothing more goes to the robot, which may belong to someone else by now.
      if(!abandoned&&ds.connected()&&(began||ds.state.opModeState!=='stopped')&&(!confirmStop||ds.state.activeOpMode===mode)){
        const stop=ds.stopOpMode();
        await Promise.all([sent(stop,3000),until(s=>s.opModeState==='stopped'&&!s.pendingAction,3000,'The robot did not confirm STOP.')])
          .catch(e=>{if(confirmStop)throw e;});}
      if(confirmStop&&(abandoned||!ds.connected()||ds.state.opModeState!=='stopped'))throw Error('The robot did not confirm STOP.');
    }
  },{timeout});
  ended.catch(()=>{});
  return {ended,
    // can MOVE THE ROBOT: one command line to Torque Debug (see DeckDebug.apply).
    send(line){if(!link||closed||typeof line!=='string'||!line||line.length>400||/[\r\n]/.test(line))return false;write(line+'\n');
      if(/^(?:A|U\t(?:tune|keep|angles)-auto)\t/.test(line))heartbeat(50);
      else if(line==='X')heartbeat(100);
      return true;},
    camera(on){wantCamera=!!on;return !!station;},
    stop(why='stopped',confirm=false){confirmStop ||= confirm;finish(why);},
    halt,
    abandon(){abandoned=true;finish('stopped');}};}

// ---- the crash guard over the cable (usbController, crashLines, usbCrashes, usbDebugGuard)
const RC_START='com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper';
const controllerListening=table=>/^\s*\d+:\s+(?![0-9A-F]*0100007F:)[0-9A-F]+:5194 /im.test(String(table));
const udp=c=>c.shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null');
// Starts the Robot Controller app when it is not listening, and waits for it.
async function controller(c,{wait=70000,pause=500,noStart=false}={}){const on=async()=>controllerListening(await udp(c));if(await on())return false;
  if(!noStart)await c.shell('am start -n '+RC_START).catch(()=>{});
  for(const end=Date.now()+wait;Date.now()<end;){await delay(pause);if(await on())return true;}
  if(noStart)throw Error('The Robot Controller app on this Control Hub is not answering. Press Scan to start it, or restart the robot.');
  throw Error('The Robot Controller app on this Control Hub is not running and did not start. Restart the robot, then try again.');}
const crashLines=log=>String(log).split(/\r?\n/).filter(l=>/(?:Process: |>>> )com\.qualcomm\.ftcrobotcontroller\b/.test(l));
// The Robot Controller app's crashes in Android's crash log, or null when it cannot be read (or over Wi-Fi). Read before the build: debugGuard's before.
export async function usbCrashes(c){if(!c.shell)return null;try{return crashLines(await c.shell('logcat -b crash -d 2>/dev/null'));}catch{return null;}}
export const debugCrashes=usbCrashes;
// WRITES ON ROBOT, over the cable only: after Torque Debug is built, a new crash of the Robot Controller app within the watch
// means it would crash again at each start, so Torque Debug's source and the build are taken off and the app started again.
export async function debugGuard(c,{watch=40000,pause=2000,before,still=()=>true}={}){if(!c.shell)return;const old=before===undefined?await usbCrashes(c):before;
  for(const end=Date.now()+watch;Date.now()<end&&still();await delay(pause)){if(controllerListening(await udp(c)))continue;
    await delay(Math.min(5000,watch));if(controllerListening(await udp(c)))continue;
    const now=await usbCrashes(c);if(!old||!now||!now.some(l=>!old.includes(l))||!still())continue;
    await c.shell(`rm -f /sdcard/FIRST/java/src/${DEBUG_FILE}; rm -rf /sdcard/FIRST/java/build/jars/* /sdcard/FIRST/java/build/classes/*`);await controller(c);
    throw Object.assign(Error('The Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque took that program off and restarted the app. Your OnBot Java files are all still there, but their last build had to be cleared too, so your OnBot Java op modes will not show until you open OnBot Java and press Build Everything.'),{crashed:true,serial:c.serial});}}

// ---- Servo Test (Setup → Servo Test), over the cable: its own op mode (src/onbot/TorqueServoTest.java), not Torque Debug
export const SERVO_TEST_FILE=OWN.servo.file;
const SERVO_PLAN='/sdcard/FIRST/torque-servo-test.txt';
export const servoTestName=(at=new Date())=>ownName('servo',at),servoTestSource=({at=new Date(),off=false}={})=>ownSource('servo',{at,off});
// Whether the robot has today's copy on and built: the file must match and the last build must not have failed.
export async function servoTestCurrent(c,{at=new Date()}={}){const client=onBot(c),build=await webReady(client),theirs=await client.read(SERVO_TEST_FILE);
  return sameText(theirs,servoTestSource({at}))&&!buildFailed(build);}
// The plan, as the op mode reads it: "port N", "enable 0|1", then either "us ms" a step, or live: "live 1", "seq N" and "us N"
// (the pulse now, 0 for none), which the op mode reads again every 50 ms. Only numbers, checked here, go into it.
export function servoPlanText({port=0,hub=0,enable=true,steps,live=false,us=0,seq=0}={}){
  if(!Number.isInteger(port)||port<0||port>5)throw Error('The servo port must be 0 to 5.');
  if(!Number.isInteger(hub)||hub<0||hub>254)throw Error('Which hub?');const head=[`hub ${hub}`,`port ${port}`];
  if(live){const pulse=Math.round(Number(us)),count=Math.round(Number(seq));if(!(pulse>=0&&pulse<=2500))throw Error('A pulse must be 0 to 2500 µs.');if(!(count>=0))throw Error('Bad count.');
    return [...head,`enable ${enable?1:0}`,'live 1',`seq ${count}`,`us ${pulse}`].join('\n')+'\n';}
  if(!Array.isArray(steps)||!steps.length||steps.length>12)throw Error('A servo test is 1 to 12 steps.');
  const lines=steps.map(x=>{const us=Math.round(Number(x?.us)),ms=Math.round(Number(x?.ms));if(!(us>=500&&us<=2500))throw Error('A pulse must be 500 to 2500 µs.');if(!(ms>=20&&ms<=10000))throw Error('A step must last 0.02 to 10 s.');return `${us} ${ms}`;});
  return [...head,`enable ${enable?1:0}`,...lines].join('\n')+'\n';
}
// WRITES ON ROBOT, and its pulse MOVES THE SERVO: the plan, to a file beside it, then renamed over it, so the op mode (which reads it
// every 50 ms in live mode) never sees it half written. The cable's shell gives no exit code, so the last command says it worked.
export async function servoPlan(c,plan){const text=servoPlanText(plan);
  const said=await c.shell(`printf '${text.replace(/\n/g,'\\n')}' > ${SERVO_PLAN}.tmp && mv -f ${SERVO_PLAN}.tmp ${SERVO_PLAN} && echo torque-ok`);
  if(!/torque-ok/.test(said))throw Error('Torque could not write the servo plan to the Control Hub.');return text;}
// MOVES THE SERVO: runs the Servo Test op mode as a Driver Station does (INIT, then START) and follows its telemetry: onUpdate gets
// {state, step, of, pulse, hub} as it plays. It ends by itself after the last step (ended), or on stop() (stopped).
// steps: how many the plan has. Just after a build the robot can still run the copy it had loaded, which does not find the plan:
// INIT must report it ready with that many steps, or it is stopped and asked again (up to 4 times, 2.5 s apart).
export function runServoTest(c,{onUpdate=()=>{},limit=3*60e3,timeout=8000,steps=0,live=false,retryMs=2500,opMode=servoTestName()}={}){const OP=opMode;
  let finish=()=>{},stopping=false,inited=null;const done=new Promise(r=>{finish=why=>{stopping=true;r(why);};});
  const ended=Wire.session(c,async({ds,until})=>{
    await until(st=>st.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});
    if(!ds.state.opModes.some(m=>m.name===OP))throw Error('The robot has no Servo Test op mode yet.');
    if(ds.state.opModeState!=='stopped'){if(ds.state.activeOpMode!==OP)throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);ds.stopOpMode();await until(st=>st.opModeState==='stopped',5000,'The robot did not stop the last Servo Test.');}
    const read=()=>{const v={};for(const line of ds.state.telemetry.lines||[]){const m=/^torque\.(\w+) : (.*)$/.exec(line);if(m)v[m[1]]=m[2];}const [step,of]=String(v.step||'').split('/').map(Number),[us,on]=String(v.hub||'').split(' ');
      return {state:v.state||'',step:step||0,of:of||0,pulse:Number(v.pulse)||0,hub:v.hub?{us:Number(us)||null,on:on==='on'?true:on==='off'?false:null}:null,volts:Number.isFinite(Number(v.volts))?Number(v.volts):null,plan:v.plan||''};};
    let ready=null;
    for(let attempt=1;;attempt++){
      // INIT, or running already: either counts.
      inited=ds;ds.initOpMode(OP);await until(st=>st.activeOpMode===OP&&(st.opModeState==='init'||st.opModeState==='running'),10000,'The robot did not INIT the Servo Test.');
      if(stopping){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});return 'stopped';}
      await until(()=>read().state,3000,'').catch(()=>{});ready=read();
      const planned=Number((/(\d+) steps/.exec(ready.plan)||[])[1]);
      if(ready.state==='ready'&&(live?/live/.test(ready.plan):!steps||planned===steps))break;
      ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});
      if(attempt>=4)throw Error(ready.state&&ready.state!=='ready'?ready.state:'The Servo Test on the robot did not take the plan.');
      await delay(retryMs);if(stopping)return 'stopped';
    }
    // Stopped while it was getting ready (the page was left, Stop was pressed): it is not started.
    if(stopping){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});return 'stopped';}
    if(ds.state.opModeState!=='running')ds.startOpMode(OP);await until(st=>st.opModeState==='running'||st.opModeState==='stopped',10000,'The robot did not START the Servo Test.');
    const report=()=>onUpdate(read());report();
    // A link that drops shows as the station's connection leaving 'connected': the test ends as lost.
    const off=ds.on('state',st=>{report();if(st.connection!=='connected')finish('lost');else if(st.opModeState==='stopped')finish('ended');}),timer=setTimeout(()=>finish('time'),limit);
    if(ds.state.opModeState==='stopped')finish('ended');
    const why=await done;clearTimeout(timer);off();onUpdate(read());
    if(ds.connected()&&ds.state.opModeState!=='stopped'){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});}
    return why;
  },{timeout});
  ended.catch(()=>{});
  // halt: STOP now, not a microtask later (see runDebug), once this test has sent INIT.
  return {ended,stop(why='stopped'){finish(why);},halt(){if(inited?.connected())inited.stopOpMode();}};
}
