'use strict';
// Send to robot: what the app does with a Control Hub over its Wi-Fi, for the simulator's exports.
//  - Reads the robot configuration as a Driver Station does (Robocol commands from FTC SDK 12.0's FtcEventLoopBase):
//    CMD_REQUEST_CONFIGURATIONS lists the saved configurations, CMD_NOTIFY_ACTIVE_CONFIGURATION names the active one, and
//    CMD_REQUEST_PARTICULAR_CONFIGURATION returns its XML.
//  - Uploads and builds code with the hub's own OnBot Java server on port 8080 (handlers from FTC SDK 12.0's OnBotJava
//    library): POST /java/file/save?f=/src/<path> with the form field data, GET /java/file/get?f=..., and
//    /java/build/start, /java/build/status ({completed, running, successful, startTimestamp, timestamp}) and
//    /java/build/log.
//  - Scans the robot's hubs as Configure Robot's Scan does (CMD_SCAN, then CMD_DISCOVER_LYNX_MODULES for each hub portal),
//    and saves a configuration with CMD_SAVE_CONFIGURATION, which the robot writes, makes active and announces with
//    CMD_NOTIFY_ACTIVE_CONFIGURATION. Only under a name the robot does not have yet: a saved configuration is never replaced.
//  - Runs the guided check TeleOp when the person asks (runCheck). It never starts the autonomous.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{createHash}=require('node:crypto');
const CalibrationHistory=require('../ui/calibration-history.js');
const Robocol=require('../ui/ftc/robocol.js'),Own=require('../ui/ftc/torque-own.js'),RobotConfig=require('../ui/ftc/robot-config.js'),{FtcSocket}=require('./ftc.cjs');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
// A robot address: an IP address or a host name, nothing else (no scheme, port or path).
function checkHost(host){const h=String(host||'').trim();if(!net.isIP(h)&&!/^[A-Za-z0-9]([A-Za-z0-9-]{0,62}\.)*[A-Za-z0-9-]{1,63}$/.test(h))throw Error('Enter the robot address, such as 192.168.43.1.');return h;}

// ---- a Driver Station session, over Robocol
// Connects as a Driver Station, runs task, then disconnects. ask(command, extra) sends a command and waits for the
// robot's next <command>_RESP; until(test) waits for the station's state to pass test; sent(command) waits until the
// robot has acknowledged a command.
async function session(host,task,{timeout=8000,socket=null}={}){
  host=checkHost(host);
  let link=socket;if(!link){try{link=await new FtcSocket(host).open();}catch(e){throw Error(/in use/.test(e.message)?'Another FTC Driver Station on this computer is using the robot connection. Close the robot in Drive (or the other app) and try again.':e.message);}}
  const ds=new Robocol.DriverStation({send:bytes=>link.send(bytes)}),off=link.onPacket(bytes=>ds.receive(bytes)),answers=new Map(),waiters=[];
  ds.on('command',c=>{answers.set(c.name,c.extra);for(const w of [...waiters])if(w.name===c.name){waiters.splice(waiters.indexOf(w),1);w.done(c.extra);}});
  const answer=(name,ms=timeout)=>answers.has(name)?Promise.resolve(answers.get(name)):new Promise((done,fail)=>{const w={name,done:v=>{clearTimeout(t);done(v);}},t=setTimeout(()=>{waiters.splice(waiters.indexOf(w),1);fail(Error(`The robot did not answer ${name}.`));},ms);waiters.push(w);});
  const ask=(name,extra='',ms=timeout)=>{answers.delete(name+'_RESP');ds.command(name,extra);return answer(name+'_RESP',ms);};
  const until=(test,ms,message)=>new Promise((done,fail)=>{if(test(ds.state))return done(ds.state);const stop=ds.on('state',s=>{if(test(s)){clearTimeout(t);stop();done(s);}}),t=setTimeout(()=>{stop();fail(Error(message));},ms);});
  const sent=(command,ms=timeout)=>new Promise((done,fail)=>{const began=Date.now(),end=error=>{clearInterval(t);stop();error?fail(error):done();};
    const stop=ds.on('command-failed',c=>{if(c===command)end(Error(`The robot did not take ${command.name}.`));});
    // A command the station gave up on (the link dropped, or there was no robot to ask) has left its list too: that is not the robot taking it.
    const t=setInterval(()=>{if(command.failed)end(Error(`The robot did not take ${command.name}.`));else if(!ds.pending.includes(command))end();else if(Date.now()-began>ms)end(Error(`The robot did not take ${command.name}.`));},20);
    if(command.failed)end(Error(`The robot did not take ${command.name}.`));});
  let live=false,over=false;
  try{
    ds.start();
    const reached=s=>['connected','rejected','incompatible'].includes(s.connection);
    const answered=until(reached,host==='usb'?Math.max(timeout,usbCrowdCheck.floor):timeout,host==='usb'?'The Robot Controller app on the Control Hub did not answer over the USB cable. Restart the robot, then try again.':`No FTC robot answered at ${host}. Join the robot's Wi-Fi and check the Robot Controller app is running.`);
    // Over the cable the relay passes one station at a time. A station left connected that nothing uses any more keeps that
    // place, and this one waits behind it hearing nothing. If the hub shows another station ahead of this one, the relay is
    // restarted, which drops every station; the caller opens a new link and tries again (USB_RELAY_RESTARTED).
    const crowded=host==='usb'?(async()=>{await delay(usbCrowdCheck.after);const fine=()=>over||reached(ds.state)||usbLive>0;if(fine()||!await usbCrowdCheck.crowded()||fine())return answered;
      await usbCrowdCheck.restart();throw Object.assign(Error('Another link was holding the USB cable. Torque restarted its USB link to the Control Hub. Try again.'),{code:'USB_RELAY_RESTARTED'});})():null;
    if(crowded)answered.catch(()=>{});
    const s=await (crowded?Promise.race([answered,crowded]):answered);
    const refused='Another Driver Station is connected to this robot. Disconnect it, then try again.';let s2=s,tookOver=false;
    // USB comes first: the robot is taken from the station on its Wi-Fi (usbTakeOver), with this one asking all the way through the restart.
    if(s.connection==='rejected'&&host==='usb'&&usbPriority.on&&Date.now()-usbPriority.at>usbPriority.every){usbPriority.at=Date.now();const fast=setInterval(()=>ds.discover(),50);
      try{await usbPriority.take();s2=await until(x=>['connected','incompatible'].includes(x.connection),usbPriority.wait,refused);tookOver=true;}finally{clearInterval(fast);}}
    if(s2.connection==='rejected')throw Error(refused);
    if(s2.connection==='incompatible')throw Error(`This robot runs an FTC SDK older than this app supports (Robocol ${s2.robot?.robocol}).`);
    // While a session of this app is connected over the cable, a second station on the hub is not a stale one to drop.
    if(host==='usb'){usbLive++;live=true;}
    return await task({ds,ask,answer,until,sent,host,tookOver});
  }finally{over=true;if(live)usbLive--;ds.stop();off();if(!socket)await link.close();}
}
// The cable is the priority way to use the robot. A Robot Controller holds one Driver Station and refuses the rest, and nothing a
// second station sends makes it let go; but it takes the first one that asks after it starts. So when a station on the robot's
// Wi-Fi (a Driver Hub left on) has it, the Robot Controller app is restarted over ADB, as Restart Robot does plus a few seconds,
// and the cable's station, already asking twenty times a second, is the first it hears (seen on a Control Hub, SDK 11.2: taken
// 18 s after the stop). An op mode that station was running stops with the app. Off unless the app turns it on (usbPriority.on):
// tests and tools never restart a real robot. every: not twice within this long, so two stations cannot fight over the robot.
const RC_PACKAGE='com.qualcomm.ftcrobotcontroller',RC_START=RC_PACKAGE+'/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper';
const usbPriority={on:false,at:0,every:60000,wait:75000,take:()=>usbTakeOver()};
async function usbTakeOver({run}={}){const {serial}=await usbForward({run}),sh=cmd=>adb(['-s',serial,'shell',cmd],{run});await sh('am force-stop '+RC_PACKAGE);await sh('am start -n '+RC_START).catch(()=>{});}
const configFile=name=>({name,resourceId:0,location:'LOCAL_STORAGE',isDirty:false});
// The saved configurations (RobotConfigFile entries) and the active one's name.
async function configurations({ask,until},timeout){
  const list=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS')),files=Array.isArray(list)?list.filter(c=>c&&typeof c.name==='string'):[];
  // On connecting the station asks for the op modes and the active configuration.
  const active=(await until(s=>s.activeConfig,timeout,'The robot did not say which configuration is active.')).activeConfig.name;
  return {files,active};
}
// The robot's hubs: each hub portal's serial number ("(embedded)" for a Control Hub's own board) and the hubs behind it.
// IMUs the scan answers UNKNOWN come from the robot's web server (RobotConfig.withImus).
async function scanHubs(ask,host){
  const serials=RobotConfig.lynxSerials(await ask('CMD_SCAN','',20000)),portals=[];
  for(const serial of serials)portals.push(await RobotConfig.discover(()=>ask('CMD_DISCOVER_LYNX_MODULES',serial,20000)));
  const live=await rcHubs(host),found=RobotConfig.withLiveHubs(portals,live).filter(p=>p.modules.length);
  return RobotConfig.unknownImus(found)?RobotConfig.withImus(found,live):found;
}
// Where the Robot Controller's web server is: through ADB's forward over the cable ('usb'), else port 8080 at the address.
const rcAt=async host=>host==='usb'?{host:'127.0.0.1',port:(await usbForward()).port}:{host:checkHost(host),port:8080};
// The Robot Controller's own details from its web server (/js/rcInfo.json), over the cable ('usb') or at an address; null when it cannot be read.
async function rcInfo(host,{timeout=4000}={}){
  try{const at=await rcAt(host);
    const r=await request(at.host,'GET','/js/rcInfo.json',undefined,{port:at.port,timeout}),info=r.status===200?JSON.parse(r.text):null;
    return info&&typeof info==='object'?info:null;}catch{return null;}
}
// Changes a Control Hub's own Wi-Fi as Program & Manage → Manage does (POST /changeNetworkSettings): its name, which is also its
// network's (2 to 32 characters, no spaces), a new password (8 to 63 characters; none keeps the one it has) and a channel by its
// name in rcInfo's availableChannels. The hub's Wi-Fi restarts with them, so over Wi-Fi the answer may never come: that counts as sent.
async function rcNetworkSettings(host,{name,password='',channel=''}={}){
  name=String(name??'').trim();if(name.length<2||name.length>32||/\s/.test(name))throw Error('The robot name must be 2 to 32 characters, with no spaces.');
  if(Buffer.byteLength(name)>32)throw Error('Shorten the robot name. A Wi-Fi name can use up to 32 bytes.');
  if(password&&!/^[\x20-\x7e]{8,63}$/.test(password))throw Error('The Wi-Fi password must be 8 to 63 letters, numbers or symbols.');
  const at=await rcAt(host),body=[['name',name],...(password?[['password',password]]:[]),...(channel?[['channelName',String(channel)]]:[])].map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&');
  let r;try{r=await request(at.host,'POST','/changeNetworkSettings',body,{port:at.port,timeout:15000});}catch(e){if(host!=='usb'&&e.requestSent&&['ECONNRESET','ETIMEDOUT'].includes(e.code))return {sent:true};
    throw Error('Torque could not send the Wi-Fi settings. Check the robot connection and try again.',{cause:e});}
  if(r.status!==200)throw Error(`The robot did not take the new Wi-Fi settings${r.text?`: ${r.text}`:'.'}`);
  return {sent:true};
}
// The hubs the Robot Controller's web server lists (revHubNamesAndVersions); none when it cannot be read.
async function rcHubs(host){const hubs=(await rcInfo(host))?.revHubNamesAndVersions;return Array.isArray(hubs)?hubs:[];}
// The robot's own Wi-Fi as its Robot Controller gives it: the network's name, the robot's name, and key, a fingerprint of the
// network's name and password together. Two links reach the same robot when their keys match; the password is not in what this returns.
function wifiOf(info){const text=v=>typeof v==='string'?v:'',name=text(info?.deviceName),ssid=text(info?.networkName)||name;
  return ssid?{ssid,name:name||ssid,key:text(info.passphrase)?createHash('sha256').update(`${ssid}\0${info.passphrase}`).digest('hex'):null}:null;}
const rcWifi=async(host,options)=>wifiOf(await rcInfo(host,options));

// Every hub on the robot right now, from the robot itself: no configuration read, nothing started, nothing changed.
// Configure Robot's Scan, exactly: what answers on the wire now. A hub the robot has open but that does not answer is not
// counted; its web server only corrects a product number the scan failed to read.
// live: the web server's list when already read. onProgress({portals, others}): after each answer, to show it at once.
const scanDevices=(host,{timeout=8000,socket=null,live=null,onProgress}={})=>session(host,async link=>{const [scan,open]=await Promise.all([link.ask('CMD_SCAN','',20000),live||rcHubs(host)]),portals=[],others=RobotConfig.otherUsb(scan);
  const result=list=>{const found=RobotConfig.withLiveHubs(list,open,{add:false}).filter(p=>p.modules.length);return {portals:RobotConfig.unknownImus(found)?RobotConfig.withImus(found,open):found,others};};
  for(const serial of RobotConfig.lynxSerials(scan)){const i=portals.length;portals.push(await RobotConfig.discover(()=>link.ask('CMD_DISCOVER_LYNX_MODULES',serial,20000),{expect:open.filter(h=>h?.parentSerial===serial).map(h=>h.moduleAddress),onAnswer:p=>{const so=[...portals];so[i]=p;onProgress?.(result(so));}}));}
  return result(portals);},{timeout:Math.max(timeout,8000),socket});
const scanRobot=(host,{timeout=8000,socket=null}={})=>session(host,link=>scanHubs(link.ask,host),{timeout:Math.max(timeout,8000),socket});
// ---- the robot configuration
// The active configuration's devices and hubs. scan: also scan the robot's hubs (portals), to add devices or to make
// a configuration for a robot that has none.
async function readRobot(host,{timeout=8000,socket=null,scan=false}={}){
  return session(host,async link=>{
    const {ask,ds}=link,{files,active:activeName}=await configurations(link,timeout),active=files.find(c=>c.name===activeName)||null,names=files.map(c=>c.name);
    const portals=scan?await scanHubs(ask,host):undefined,extra=portals?{portals}:{};
    if(!active)return {robot:ds.state.robot,configurations:names,active:null,devices:[],hubs:[],opModes:ds.state.opModes,...extra};
    const xml=await ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(active)),parsed=RobotConfig.parse(xml);
    return {robot:ds.state.robot,configurations:names,active:{name:active.name,dirty:!!active.isDirty},xml,...parsed,opModes:ds.state.opModes,...extra};
  },{timeout,socket});
}
// Saves xml as a new configuration and makes it active (the robot announces it), reads it back, then restarts the robot
// so its hardware map is built from it. A name the robot already has is refused.
async function writeConfiguration(host,{name,xml,replace=false}={},{timeout=8000,socket=null,restart=true}={}){
  if(!RobotConfig.validName(name))throw Error('A configuration name has letters, digits, spaces, - and _ only (up to 40).');
  // A Robocol command carries at most 64 KB.
  if(typeof xml!=='string'||Buffer.byteLength(xml)>60000)throw Error('That is not a robot configuration the robot can take.');
  const devices=RobotConfig.parse(xml).devices;if(xml.includes(';'))throw Error('The robot cannot take a configuration with a ; in it.');
  return session(host,async link=>{
    const {ds,ask,until,sent}=link,{files}=await configurations(link,timeout);
    if(!replace&&files.some(c=>c.name.toLowerCase()===name.toLowerCase()))throw Error(`The robot already has a configuration named “${name}”. Torque never replaces one.`);
    await sent(ds.command('CMD_SAVE_CONFIGURATION',`${JSON.stringify(configFile(name))};${xml}`));
    await until(s=>s.activeConfig?.name===name,15000,`The robot did not save “${name}”. Check the Robot Controller app, then try again.`);
    const saved=RobotConfig.parse(await ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(configFile(name)))).devices;
    if(saved.length!==devices.length||devices.some(d=>!saved.some(s=>s.name===d.name&&s.tag===d.tag&&s.port===d.port&&s.bus===d.bus)))throw Error(`The robot saved “${name}” differently from what was sent. Check it in Configure Robot.`);
    if(restart)await sent(ds.restartRobot());
    return {name,devices:saved.length,restarted:restart};
  },{timeout,socket});
}

// Every configuration the robot keeps, read as Configure Robot lists them: {configurations, active, files: {name: xml}}. deviceName: the robot's name, from its web server, when it says.
async function readConfigurations(host,{timeout=8000,socket=null}={}){
  return session(host,async link=>{const {ask}=link,{files,active}=await configurations(link,timeout),out={};
    for(const f of files.slice(0,24)){try{const xml=await ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(configFile(f.name)));if(/<Robot\b/.test(xml))out[f.name]=xml;}catch{}}
    const deviceName=host==='usb'?null:await rcDeviceName(host);return {source:'wifi',host,configurations:Object.keys(out),active:{name:active},files:out,...(deviceName?{deviceName}:{})};},{timeout,socket});}
const rcDeviceName=async host=>{const name=(await rcInfo(host))?.deviceName;return typeof name==='string'&&name?name:null;};
// A configuration's wiring notes are a comment in its file, and the robot sends configurations without comments, so over Wi-Fi they cannot be read and a write would take them out of the file.
// What the cable reads is kept on this computer (store: {get(robot, name), set(robot, name, notes)}), and what Wi-Fi reads gets it back. Notes this computer has never seen cannot come back.
function notesThrough(read,store){const robot=read?.deviceName;if(!robot||!read.files)return read;
  for(const [name,xml] of Object.entries(read.files)){const own=RobotConfig.notesOf(xml);if(Object.keys(own).length){store.set(robot,name,own);continue;}
    if(read.source!=='wifi')continue;const kept=store.get(robot,name);if(kept&&Object.keys(kept).length)read.files[name]=RobotConfig.withNotes(xml,kept);}
  return read;}
// Makes a saved configuration the active one, as the Driver Station's Configure Robot does, then restarts the robot so
// its hardware map is built from it.
async function activateConfiguration(host,name,{timeout=8000,socket=null,restart=true}={}){
  return session(host,async link=>{const {ds,until,sent}=link,{files}=await configurations(link,timeout);if(!files.some(c=>c.name===name))throw Error(`The robot has no configuration named “${name}”.`);
    await sent(ds.command('CMD_ACTIVATE_CONFIGURATION',JSON.stringify(configFile(name))));await until(s=>s.activeConfig?.name===name,15000,`The robot did not make “${name}” active.`);
    if(restart)await sent(ds.restartRobot());return {name,restarted:restart};},{timeout,socket});}

// Deletes a saved configuration, as the Driver Station's Configure Robot does.
async function deleteConfiguration(host,name,{timeout=8000,socket=null}={}){
  return session(host,async link=>{const {ds,ask,sent}=link,{files}=await configurations(link,timeout);if(!files.some(c=>c.name===name))throw Error(`The robot has no configuration named “${name}”.`);
    await sent(ds.command('CMD_DELETE_CONFIGURATION',JSON.stringify(configFile(name))));const left=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS'));if(Array.isArray(left)&&left.some(c=>c?.name===name))throw Error(`The robot did not delete “${name}”.`);return {name};},{timeout,socket});}
// That data really goes both ways with this robot, whichever hub and FTC SDK it has. Each step: {name, ok, detail}.
async function connectionCheck(host,{timeout=8000,socket=null}={}){
  return session(host,async({ds,ask,tookOver})=>{const robot=ds.state.robot||{},began=Date.now(),list=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS')),ms=Date.now()-began,live=await rcHubs(host);
    return [...(tookOver?[{name:'USB comes first',ok:true,detail:'A Driver Station on the robot’s Wi-Fi had the robot. Torque restarted the Robot Controller app and took it for the cable; that station now waits its turn.'}]:[]),{name:'Robot Controller app',ok:true,detail:`FTC SDK ${robot.sdk||'unknown'}, Robocol ${robot.robocol??'unknown'}${ds.state.adaptedVersion?' (matched to this robot)':''}`},
      {name:'Data to and from the robot',ok:true,detail:`${Array.isArray(list)?list.length:0} configuration${Array.isArray(list)&&list.length===1?'':'s'} read in ${ms} ms`},
      {name:'Robot web server',ok:live.length>0,detail:live.length?`${live.length} hub${live.length===1?'':'s'} open`:'Did not answer. Hubs, sending code and logs may not work until the robot restarts.'}];},{timeout,socket});}

// ---- the guided check, run from Deck
// Runs the check TeleOp as a Driver Station does (INIT, then START once it has initialized) and stays connected while
// it runs: onUpdate gets its telemetry, press() presses a gamepad 1 button for the person answering in Deck, and stop()
// stops the op mode (as a Driver Station's stop button does) and disconnects. The check also ends when the op mode stops
// on the robot, when the connection drops, and after `limit`. ended resolves with why: stopped, ended, time or lost.
const BUTTONS=new Set(['a','b','x','y','dpad_up','dpad_down','dpad_left','dpad_right']);
function runCheck(host,opMode,{onUpdate=()=>{},limit=20*60e3,timeout=8000,socket=null}={}){
  if(typeof opMode!=='string'||!opMode||opMode.length>200)throw Error('Which op mode is the check?');
  let finish=()=>{},ds=null,release=null,running=false,stopping=false;const done=new Promise(r=>{finish=why=>{stopping=true;r(why);};});
  const ended=session(host,async({ds:station,until})=>{
    ds=station;
    // The robot lists its op modes on connecting.
    await until(s=>s.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});
    if(!ds.state.opModes.some(m=>m.name===opMode))throw Error(`The robot has no op mode “${opMode}”. Send to robot first, so it is built.`);
    if(ds.state.opModeState!=='stopped')throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);
    ds.initOpMode(opMode);await until(s=>s.activeOpMode===opMode&&s.opModeState==='init',10000,'The robot did not INIT the check.');
    // Stopped while it initialized: it never starts.
    if(stopping){ds.stopOpMode();await until(s=>s.opModeState==='stopped',3000,'').catch(()=>{});return 'stopped';}
    ds.startOpMode(opMode);await until(s=>s.opModeState==='running',10000,'The robot did not START the check.');running=true;
    const report=()=>onUpdate({state:ds.state.opModeState,lines:ds.state.telemetry.lines});report();
    const offState=ds.on('state',s=>{report();if(s.connection!=='connected')finish('lost');else if(s.opModeState==='stopped')finish('ended');});
    const timer=setTimeout(()=>finish('time'),limit);
    const why=await done;clearTimeout(timer);offState();clearTimeout(release);running=false;
    if(ds.connected()&&ds.state.opModeState!=='stopped'){ds.setGamepad(1,null);ds.stopOpMode();await until(s=>s.opModeState==='stopped',3000,'').catch(()=>{});}
    return why;
  },{timeout,socket});
  ended.catch(()=>{}).finally(()=>{running=false;});
  let held=false;
  return {ended,
    // A short press (200 ms), as a person taps a button. Only while the check runs.
    press(button){if(!running||!BUTTONS.has(button))return false;clearTimeout(release);ds.setGamepad(1,{id:1,timestamp:Date.now(),[button]:true});release=setTimeout(()=>ds.setGamepad(1,{id:1,timestamp:Date.now()}),200);return true;},
    // This computer's controller 1 (a Steam Deck's own controls, as a standard-mapping gamepad): its face buttons and
    // D-pad are gamepad 1's on the robot for as long as they are held.
    pad(p){if(!running)return;const down=PAD.filter(([i])=>p?.buttons?.[i]?.pressed).map(([,name])=>name);
      if(down.length){clearTimeout(release);held=true;ds.setGamepad(1,{id:1,timestamp:Date.now(),...Object.fromEntries(down.map(name=>[name,true]))});}
      else if(held){held=false;ds.setGamepad(1,{id:1,timestamp:Date.now()});}},
    stop(why='stopped'){finish(why);}};
}
const PAD=[[0,'a'],[1,'b'],[2,'x'],[3,'y'],[12,'dpad_up'],[13,'dpad_down'],[14,'dpad_left'],[15,'dpad_right']];

// ---- Torque's own op modes: on while a page uses them, off once the work is done -------------------------------------
// Torque Debug and the Servo Test are Torque's tools, run only from Setup, Calibrate and Simulate. Each is an ordinary @TeleOp in
// group "Torque", named for the day it went on and its job: Torque_2026-12-01_Debug, Torque_2026-12-01_ServoTest. When a page
// needs one and the robot's copy is missing, switched off, older or from another day, Torque puts on today's and builds it. When
// the work is done, has failed or stopped, or every page that uses it is left, Torque sends the same file again with @Disabled
// (switchOff), and it leaves every Driver Station's list until it is wanted again. src/own-switch.cjs decides when.
// Why not hidden: on Robot Controller 12.0's OnBot Java, a class with no @TeleOp that registers itself as a system op mode
// (@OpModeRegistrar) is never registered, and a class with @Disabled is not registered under any name, so an op mode there is
// either in the list or cannot be started (seen on a real Control Hub, 2026-11-30).
// The files stay at the top of OnBot Java's source folder with no package: Sinister crashes the Robot Controller on an
// OnBot Java class in a package (tests/sim-debug-check.test.cjs).
const MANAGED='// Torque manages this file: it puts it on the robot and runs it from Setup, Calibrate and Simulate. Please do not edit it;\n// Torque writes it again whenever its copy differs, and switches it off when it is done with it.';
const TELEOP_IMPORT='import com.qualcomm.robotcore.eventloop.opmode.TeleOp;',DISABLED_IMPORT='import com.qualcomm.robotcore.eventloop.opmode.Disabled;';
// Each one's file on the robot, its class (the source in src/onbot has @TeleOp(name = "<class>", group = "Torque")), and its job in the name.
const OWN=Object.freeze({debug:Object.freeze({file:'TorqueDebug.java',cls:'TorqueDebug',job:'Debug'}),servo:Object.freeze({file:'TorqueServoTest.java',cls:'TorqueServoTest',job:'ServoTest'})});
const two=n=>String(n).padStart(2,'0');
// The day, on this computer's clock: 2026-12-01. A day already written that way stays as it is.
const ownDay=(at=new Date())=>typeof at==='string'&&/^\d{4}-\d\d-\d\d$/.test(at)?at:`${at.getFullYear()}-${two(at.getMonth()+1)}-${two(at.getDate())}`;
// Its name for that day: Torque_2026-12-01_Debug.
const ownName=(kind,at=new Date())=>`Torque_${ownDay(at)}_${OWN[kind].job}`;
// The file as it goes on the robot: the source with today's name, and with @Disabled (and its import) when off. One public
// top-level class, its imports as they are, nothing else changed.
function ownSource(kind,{at=new Date(),off=false}={}){const {cls}=OWN[kind],t=fs.readFileSync(path.join(__dirname,'onbot',`${cls}.java`),'utf8').replace(/\r\n/g,'\n'),
    teleOp=`@TeleOp(name = "${cls}", group = "Torque")\n`,head=`public class ${cls} extends LinearOpMode {\n`;
  if(!t.includes(teleOp)||!t.includes(head)||!t.includes(TELEOP_IMPORT))throw Error(`${cls}.java does not have its @TeleOp line where Torque looks for it.`);
  let s=t.replace(teleOp,()=>`${off?'@Disabled\n':''}@TeleOp(name = "${ownName(kind,at)}", group = "Torque")\n`);
  if(off)s=s.replace(TELEOP_IMPORT,()=>`${DISABLED_IMPORT}\n${TELEOP_IMPORT}`);
  return `${MANAGED}\n${s}`;}
// The name a source file gives its op mode.
const opModeNameIn=text=>/@TeleOp\(name = "([^"]*)"/.exec(String(text))?.[1]||null;
// Whether a file is one of Torque's own copies of kind, of any version, on or off (or an old hidden one): its class, and Torque's
// note or group. A team's own file of the same name is neither, and is never switched off.
const ownFile=(kind,text)=>typeof text==='string'&&text.includes(`public class ${OWN[kind].cls} extends LinearOpMode`)&&(text.includes('// Torque manages this file')||/group = "Torque"|setGroup\("Torque"\)/.test(text));
const isOff=text=>/^\s*@Disabled\b/m.test(String(text));
const sameText=(a,b)=>typeof a==='string'&&a.replace(/\r\n/g,'\n').trim()===String(b).replace(/\r\n/g,'\n').trim();
// A last build that failed. A Robot Controller app that has not built since it started says "not successful" with
// startTimestamp -1: that is no failed build, and it still has the op modes of its last one.
const buildFailed=build=>!!(build?.completed&&build.successful===false&&build.startTimestamp!==-1);
// Switches one of Torque's own op modes off: the robot's copy again with @Disabled, built, so no Driver Station lists it. It
// keeps the day the copy had. Nothing is written when the robot has no copy of Torque's, or has it off and built already.
// idle: stops whatever of Torque's the robot is running, and throws when it runs anything else or another Driver Station has
// it, so nothing is built under a team's op mode (src/main.cjs passes debugIdle). still: whether to go on, asked between steps.
// Answers {changed, built}: changed false when nothing needed doing. Throws when it could not be done; it is tried again later.
async function switchOff(host,kind,{client,idle=async()=>{},still=()=>true}={}){const {file}=OWN[kind];if(!client)client=await onBotClient(host);
  const build=await webReady(client),theirs=await client.read(file);
  if(!ownFile(kind,theirs)||isOff(theirs)&&!buildFailed(build))return {changed:false,built:true};
  if(build?.running)throw Error('A build is running on the robot.');
  await idle();if(!still())throw Error('Torque needs it again.');
  const day=/^Torque_(\d{4}-\d\d-\d\d)_/.exec(opModeNameIn(theirs)||'')?.[1],r=await send(host,{[file]:ownSource(kind,{at:day||new Date(),off:true})},{client,fix:false,still});
  if(!r.built)throw Error(`The robot did not build: ${buildProblem(r.errors)}`);
  return {changed:true,built:true};}

// ---- Servo Test (Setup → Servo Test): its own op mode, not Torque Debug ----------------------------------------
// src/onbot/TorqueServoTest.java drives one Control Hub servo port with the hub's own pulse generator, from a plan Torque writes
// over USB (SERVO_PLAN), and says where it is in ordinary telemetry. It opens no port and streams nothing.
const SERVO_TEST_FILE=OWN.servo.file,SERVO_PLAN='/sdcard/FIRST/torque-servo-test.txt';
const servoTestName=(at=new Date())=>ownName('servo',at),servoTestSource=({at=new Date(),off=false}={})=>ownSource('servo',{at,off});
// Whether the robot has today's copy on and built: the file must match and the last build must not have failed.
async function servoTestCurrent(host,{client,at=new Date()}={}){if(!client)client=await onBotClient(host);const build=await webReady(client),theirs=await client.read(SERVO_TEST_FILE);
  return sameText(theirs,servoTestSource({at}))&&!buildFailed(build);}
// The plan, as the op mode reads it: "port N", "enable 0|1", then either "us ms" a step, or live: "live 1", "seq N" and "us N"
// (the pulse now, 0 for none), which the op mode reads again every 50 ms. Only numbers, checked here, go into it.
function servoPlanText({port=0,hub=0,enable=true,steps,live=false,us=0,seq=0}={}){
  if(!Number.isInteger(port)||port<0||port>5)throw Error('The servo port must be 0 to 5.');
  if(!Number.isInteger(hub)||hub<0||hub>254)throw Error('Which hub?');const head=[`hub ${hub}`,`port ${port}`];
  if(live){const pulse=Math.round(Number(us)),count=Math.round(Number(seq));if(!(pulse>=0&&pulse<=2500))throw Error('A pulse must be 0 to 2500 µs.');if(!(count>=0))throw Error('Bad count.');
    return [...head,`enable ${enable?1:0}`,'live 1',`seq ${count}`,`us ${pulse}`].join('\n')+'\n';}
  if(!Array.isArray(steps)||!steps.length||steps.length>12)throw Error('A servo test is 1 to 12 steps.');
  const lines=steps.map(x=>{const us=Math.round(Number(x?.us)),ms=Math.round(Number(x?.ms));if(!(us>=500&&us<=2500))throw Error('A pulse must be 500 to 2500 µs.');if(!(ms>=20&&ms<=10000))throw Error('A step must last 0.02 to 10 s.');return `${us} ${ms}`;});
  return [...head,`enable ${enable?1:0}`,...lines].join('\n')+'\n';
}
// Writes the plan onto the robot over USB: to a file beside it, then renamed over it, so the op mode (which reads it every 50 ms
// in live mode) never sees it half written. A plain write empties the file first, which read as "no pulse" and switched the port
// off for a moment at each keep-alive (seen on a real hub, 2026-11-13).
async function servoPlan(plan,{run}={}){const text=servoPlanText(plan),{serial}=await usbForward({run});
  await adb(['-s',serial,'shell',`printf '${text.replace(/\n/g,'\\n')}' > ${SERVO_PLAN}.tmp && mv -f ${SERVO_PLAN}.tmp ${SERVO_PLAN}`],{run});return text;}
// Runs the Servo Test op mode as a Driver Station does (INIT, then START) and follows its telemetry: onUpdate gets
// {state, step, of, pulse, hub} as it plays. It ends by itself after the last step (ended), or on stop() (stopped).
// steps: how many the plan has. Just after a build the robot can still run the copy it had loaded, which does not find the plan:
// INIT must report it ready with that many steps, or it is stopped and asked again (up to 4 times, 2.5 s apart).
function runServoTest(host,{onUpdate=()=>{},limit=3*60e3,timeout=8000,socket=null,steps=0,live=false,retryMs=2500,opMode=servoTestName()}={}){const OP=opMode;
  let finish=()=>{},stopping=false;const done=new Promise(r=>{finish=why=>{stopping=true;r(why);};});
  const ended=session(host,async({ds,until})=>{
    await until(st=>st.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});
    if(!ds.state.opModes.some(m=>m.name===OP))throw Error('The robot has no Servo Test op mode yet.');
    if(ds.state.opModeState!=='stopped'){if(ds.state.activeOpMode!==OP)throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);ds.stopOpMode();await until(st=>st.opModeState==='stopped',5000,'The robot did not stop the last Servo Test.');}
    const read=()=>{const v={};for(const line of ds.state.telemetry.lines||[]){const m=/^torque\.(\w+) : (.*)$/.exec(line);if(m)v[m[1]]=m[2];}const [step,of]=String(v.step||'').split('/').map(Number),[us,on]=String(v.hub||'').split(' ');
      return {state:v.state||'',step:step||0,of:of||0,pulse:Number(v.pulse)||0,hub:v.hub?{us:Number(us)||null,on:on==='on'?true:on==='off'?false:null}:null,volts:Number.isFinite(Number(v.volts))?Number(v.volts):null,plan:v.plan||''};};
    let ready=null;
    for(let attempt=1;;attempt++){
      // INIT, or running already: either counts.
      ds.initOpMode(OP);await until(st=>st.activeOpMode===OP&&(st.opModeState==='init'||st.opModeState==='running'),10000,'The robot did not INIT the Servo Test.');
      if(stopping){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});return 'stopped';}
      await until(()=>read().state,3000,'').catch(()=>{});ready=read();
      const planned=Number((/(\d+) steps/.exec(ready.plan)||[])[1]);
      if(ready.state==='ready'&&(live?/live/.test(ready.plan):!steps||planned===steps))break;
      ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});
      if(attempt>=4)throw Error(ready.state&&ready.state!=='ready'?ready.state:'The Servo Test on the robot did not take the plan.');
      await new Promise(r=>setTimeout(r,retryMs));if(stopping)return 'stopped';
    }
    // Stopped while it was getting ready (the page was left, Stop was pressed): it is not started.
    if(stopping){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});return 'stopped';}
    if(ds.state.opModeState!=='running')ds.startOpMode(OP);await until(st=>st.opModeState==='running'||st.opModeState==='stopped',10000,'The robot did not START the Servo Test.');
    const report=()=>onUpdate(read());report();
    const off=ds.on('state',st=>{report();if(st.connection!=='connected')finish('lost');else if(st.opModeState==='stopped')finish('ended');}),timer=setTimeout(()=>finish('time'),limit);
    if(ds.state.opModeState==='stopped')finish('ended');
    const why=await done;clearTimeout(timer);off();onUpdate(read());
    if(ds.connected()&&ds.state.opModeState!=='stopped'){ds.stopOpMode();await until(st=>st.opModeState==='stopped',3000,'').catch(()=>{});}
    return why;
  },{timeout,socket});
  ended.catch(()=>{});
  return {ended,stop(why='stopped'){finish(why);}};
}

// ---- live debug (Calibrate → Electronics), run from Deck
// Torque Debug (src/onbot/TorqueDebug.java, put on the robot with send()) uses every device in the active configuration, so it
// fits any robot. Its name says the day it went on: Torque_2026-12-01_Debug. runDebug runs
// it as a Driver Station does, then connects to the op mode's own port (20886: through ADB on the USB cable, or at the
// robot's address on its Wi-Fi) and keeps a heartbeat going every 100 ms, which the op mode's watchdog needs to keep any
// output on. onManifest gets its device list once, onFrame each line of readings. send(line) passes one command (see
// DeckDebug.apply); stop() stops the outputs and the op mode. ended resolves with why: stopped, ended, time or lost.
const DEBUG_PORT=20886,DEBUG_FILE='TorqueDebug.java',OLD_DEBUG_FILE='org/firstinspires/ftc/teamcode/DeckDebug.java',isDebugOpMode=m=>Own.kind(m?.name)==='debug';
// Tool files earlier versions of Torque wrote on robots, each by its exact path. They go when Torque Debug is put on, and only
// while the file is still Torque's own: every mark has to be in it (its op mode's exact name and group, its class), so a team's
// own file of the same name stays. From git: DeckDebug (4678801 to 156709a), the IMU turn test (c18cef9 to 9ce8604), IMU
// tuning as an autonomous with the result file it wrote (48666a9), then as two TeleOps (f74f6fe to 9c22311).
const WROTE='// Written by Torque (Calibrate)';
const RETIRED_FILES=Object.freeze([
  {file:OLD_DEBUG_FILE,marks:['@TeleOp(name = "Deck Debug", group = "Deck")','public class DeckDebug extends LinearOpMode']},
  {file:'org/firstinspires/ftc/teamcode/TorqueTurnTest.java',marks:[WROTE,'@Autonomous(name = "Torque IMU turn test", group = "Torque")','public class TorqueTurnTest extends LinearOpMode']},
  {file:'TorqueTurnTune.java',marks:[WROTE,'@Autonomous(name = "Torque IMU tuning", group = "Torque")','public class TorqueTurnTune extends LinearOpMode']},
  {file:'TorqueImuTune.java',marks:[WROTE,'@TeleOp(name = "Torque IMU tuning", group = "Torque")','public class TorqueImuTune extends LinearOpMode']},
  {file:'TorqueImuTuneHard.java',marks:[WROTE,'@TeleOp(name = "Torque IMU tuning (aggressive)", group = "Torque")','public class TorqueImuTuneHard extends LinearOpMode']},
  {file:'TorqueTurnResult.java',marks:['// Written on the robot by Torque IMU tuning.','public final class TorqueTurnResult {']}].map(Object.freeze));
// Whether a file's text (null: the robot has none) is still the one Torque wrote there.
const retiredSeen=new Set();
const retiredOwn=(entry,text)=>typeof text==='string'&&entry.marks.every(m=>text.replace(/\r\n/g,'\n').includes(m));
const debugName=(at=new Date())=>ownName('debug',at),debugSource=({at=new Date(),off=false}={})=>ownSource('debug',{at,off});
// Compare the installed program using the date it was named. Return that actual name for the Driver Station to start.
// The file being there is not enough: OnBot Java builds every file together, so a team file that did not compile leaves this one unbuilt and its op mode off the robot's list. A last build that failed counts as not having it, and putting it on again builds (and fixes what it can).
// A robot that still has one of Torque's old tool files (RETIRED_FILES) is not current either: putting Torque Debug on again clears them.
async function debugCurrent(host,{client}={}){if(!client)client=await onBotClient(host);const build=await webReady(client),theirs=await client.read(DEBUG_FILE);
  const name=opModeNameIn(theirs),day=/^Torque_(\d{4}-\d\d-\d\d)_Debug$/.exec(name||'')?.[1];
  let current=!!day&&sameText(theirs,debugSource({at:day}))&&!buildFailed(build);
  // Looked for once a robot each time Torque runs (retiredSeen): after the install that clears them, or fails to, it is not asked again.
  if(current&&!retiredSeen.has(client.host)){retiredSeen.add(client.host);for(const entry of RETIRED_FILES)if(retiredOwn(entry,await client.read(entry.file).catch(()=>null))){current=false;break;}}
  return {current,opMode:current?name:null};}
// Whether the robot is free for what nobody pressed for, seen as a Driver Station sees it. session itself refuses when another Driver Station has the robot. A Torque Debug (or another of Torque's own tools) left running is nobody's work and holds the camera, so it goes.
const debugIdle=(host,{timeout=8000,socket=null,settle=400}={})=>session(host,async({ds,until})=>{await until(s=>s.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});
  // The robot says what is running on its next loop after the connection, which can be just after the list.
  await delay(settle);if(ds.state.opModeState==='stopped')return true;if(!Own.kind(ds.state.activeOpMode))throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);
  ds.stopOpMode();await until(s=>s.opModeState==='stopped',5000,`The robot did not stop the ${isDebugOpMode({name:ds.state.activeOpMode})?'Torque Debug':'Torque op mode'} it was running.`);return true;},{timeout,socket});
// Until the op mode has said something. ADB takes a connection on this computer whether or not the hub's port is open yet and then hangs up, so being connected proves nothing: its first line, sent as soon as it accepts, does.
// A connection that is taken and says nothing is given up with the rest of the time. stopped: a promise; once it resolves this gives up at once, with null.
function connectRetry({host,port},ms,stopped){
  return new Promise((ok,fail)=>{let s=null,again=null,over=false,why='it said nothing';
    const drop=()=>{if(!s)return;s.off('error',retry);s.off('close',closed);s.off('data',heard);s.on('error',()=>{});s.destroy();s=null;},end=act=>{if(over)return;over=true;clearTimeout(limit);clearTimeout(again);act();},
      retry=e=>{why=e?.code||e?.message||'it hung up';drop();if(!over)again=setTimeout(attempt,250);},closed=()=>retry(),
      heard=first=>{const sock=s;sock.off('error',retry);sock.off('close',closed);sock.off('data',heard);s=null;end(()=>ok({sock,first}));},
      attempt=()=>{if(over)return;s=net.connect({host,port});s.once('error',retry);s.once('close',closed);s.once('data',heard);},
      limit=setTimeout(()=>{drop();end(()=>fail(Error(`Torque Debug did not open its port on the robot (${why}).`)));},ms);
    stopped?.then(()=>{drop();end(()=>ok(null));});attempt();});}
// opMode: the one to run, by its exact name; any Torque Debug without it.
function runDebug(host,{expectedSerial,onManifest=()=>{},onFrame=()=>{},onCamera=()=>{},limit=60*60e3,timeout=8000,socket=null,connect=null,opMode=null,startWait=20000}={}){
  let finish=()=>{},stopping=false,sock=null,station=null,wantCamera=false,abandoned=false,confirmStop=false;const done=new Promise(r=>{finish=why=>{stopping=true;r(why);};});
  const ended=session(host,async({ds,until,sent})=>{
    // A stop ends any wait for the robot at once, so whatever comes after the stop finds this session over and is not reached by a stop of its.
    const step=(test,ms,message)=>Promise.race([until(test,ms,message),done]);let began=false;
    await step(s=>s.opModes.length,timeout,'The robot did not list its op modes.').catch(()=>{});if(stopping){if(confirmStop)throw Error('Torque Debug stopped before the robot could confirm its state.');return done;}
    const mode=(opMode?ds.state.opModes.find(m=>m.name===opMode):ds.state.opModes.find(isDebugOpMode))?.name;if(!mode)throw Error('The robot has no Torque Debug op mode yet. Put Torque Debug on the robot first.');
    if(ds.state.opModeState!=='stopped'&&ds.state.activeOpMode!==mode){if(!isDebugOpMode({name:ds.state.activeOpMode}))throw Error(`“${ds.state.activeOpMode}” is running on the robot. Stop it first.`);
      // Another build of Torque Debug, left running: it holds the camera, so it goes.
      ds.stopOpMode();await step(s=>s.opModeState==='stopped',5000,'The robot did not stop the Torque Debug it was running.');}
    if(!stopping&&ds.state.opModeState==='stopped'){began=true;ds.initOpMode(mode);await step(s=>s.activeOpMode===mode&&(s.opModeState==='init'||s.opModeState==='running'),10000,'The robot did not INIT Torque Debug.');}
    if(!stopping&&ds.state.opModeState!=='running'){began=true;ds.startOpMode(mode);await step(s=>s.opModeState==='running',10000,'The robot did not START Torque Debug.');}
    // The picture, as the Driver Station's Camera Stream asks for it: one frame, then the next once it has come. A stream that
    // is not up yet answers nothing, so the asking goes on.
    let ping=null,timer=null,offState=()=>{},asked=0,offFrame=ds.on('frame',bytes=>{onCamera(bytes);asked=0;if(wantCamera){asked=Date.now();ds.requestFrame();}});station=ds;const asking=setInterval(()=>{if(wantCamera&&Date.now()-asked>1000){asked=Date.now();ds.requestFrame();}},250);
    try{
      const target=stopping?null:connect||(host==='usb'?{host:'127.0.0.1',port:(await usbForward({expectedSerial})).debug}:{host:checkHost(host),port:DEBUG_PORT}),opened=target&&!stopping?await connectRetry(target,startWait,done):null;
      if(opened){sock=opened.sock;sock.setNoDelay(true);
        let buffer='',first=true;
        const take=chunk=>{buffer+=chunk.toString('utf8');for(let i;(i=buffer.indexOf('\n'))>=0;){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);if(!line)continue;let value;try{value=JSON.parse(line);}catch{continue;}
          if(first){first=false;onManifest(value);}else onFrame(value);}if(buffer.length>1e6)buffer='';};
        sock.on('data',take);take(opened.first);
        sock.on('close',()=>finish('lost'));sock.on('error',()=>{});
        ping=setInterval(()=>{if(!sock.destroyed)sock.write('P\n');},100);
        offState=ds.on('state',s=>{if(s.connection!=='connected')finish('lost');else if(s.opModeState==='stopped')finish('ended');});
        timer=setTimeout(()=>finish('time'),limit);}
      return await done;
    }finally{
      clearInterval(ping);clearTimeout(timer);clearInterval(asking);offFrame();station=null;wantCamera=false;offState();
      if(sock&&!sock.destroyed){try{sock.write('X\n');}catch{}sock.end();setTimeout(()=>sock.destroy(),300);}
      // Asked to INIT and stopped before it said so: it still gets its stop. Given up on: nothing more goes to the robot, which may belong to someone else by now.
      if(!abandoned&&ds.connected()&&(began||ds.state.opModeState!=='stopped')&&(!confirmStop||ds.state.activeOpMode===mode)){
        // A delayed STOP notification from the previous session can already have
        // set the display to stopped. Keep the link open for this STOP's own ACK.
        const stop=ds.stopOpMode();
        await Promise.all([sent(stop,3000),until(s=>s.opModeState==='stopped'&&!s.pendingAction,3000,'The robot did not confirm STOP.')])
          .catch(e=>{if(confirmStop)throw e;});}
      if(confirmStop&&(abandoned||!ds.connected()||ds.state.opModeState!=='stopped'))throw Error('The robot did not confirm STOP.');
    }
  },{timeout,socket});
  ended.catch(()=>{});
  return {ended,
    send(line){if(!sock||sock.destroyed||typeof line!=='string'||!line||line.length>400||/[\r\n]/.test(line))return false;sock.write(line+'\n');return true;},
    camera(on){wantCamera=!!on;return !!station;},
    stop(why='stopped',confirm=false){confirmStop ||= confirm;finish(why);},
    // Someone waited for the stop and has moved on: whatever is still under way here sends the robot nothing more.
    abandon(){abandoned=true;finish('stopped');}};
}

// ---- OnBot Java, over HTTP on port 8080
// The OnBot Java editor's own form encoding (encodeURIComponent, plus ! ' ( ) *).
const formEncode=s=>encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
function request(host,method,route,body,{timeout=15000,port=8080}={}){
  return new Promise((resolve,reject)=>{
    const data=body===undefined?null:Buffer.from(body,'utf8');
    // One request a connection: the robot's server (and an ADB forward to it) hangs up on a kept-alive one. It also hangs
    // up on a request without a User-Agent for some pages (/js/rcInfo.json).
    const req=http.request({host,port,method,path:route,headers:{Connection:'close','User-Agent':'Deck Driver Station',...(data?{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','Content-Length':data.length}:{})}},res=>{
      // A reply cut off part way (the Wi-Fi dropped, the cable came out) is no reply: with nothing here it never ended, and
      // everything waiting on it (a send, a read, the next thing asked of the robot) waited with it. One that ends short of the
      // length it gave is refused too: a cut-off copy of the team's file must not be kept as its backup and then written over.
      const chunks=[],cut=()=>reject(Object.assign(Error(`The robot stopped answering part way through (http://${host}:${port}). Check the connection, then try again.`),{code:'ECONNRESET'}));
      res.on('data',c=>chunks.push(c));res.on('error',cut);res.on('aborted',cut);res.on('close',()=>{if(!res.complete)cut();});
      res.on('end',()=>{const all=Buffer.concat(chunks),length=res.headers['content-length'];if(!res.complete||length!==undefined&&method!=='HEAD'&&Number(length)!==all.length)return cut();resolve({status:res.statusCode,text:all.toString('utf8')});});});
    req.setTimeout(timeout,()=>req.destroy(Object.assign(Error('timed out'),{code:'ETIMEDOUT'})));
    req.on('error',e=>reject(Object.assign(Error(`Could not reach the robot's OnBot Java at http://${host}:${port} (${e.code||e.message}). Join the robot's Wi-Fi, and check the Robot Controller app is running.`),{code:e.code,requestSent:req.writableFinished&&!!req.socket&&!req.socket.connecting})));
    if(data)req.write(data);req.end();
  });
}
// An export path under TeamCode's java folder, as OnBot Java keeps it under /src.
const sourcePath=file=>{if(!/^[A-Za-z_][\w]*(\/[A-Za-z_][\w]*)*\.java$/.test(file))throw Error(`${file} is not a Java source path.`);return '/src/'+file;};
class OnBotJava{
  constructor(host,options={}){this.host=checkHost(host);this.options=options;}
  call(method,route,body,options){return request(this.host,method,route,body,{...this.options,...options});}
  // Whether the robot runs OnBot Java at all (its build status answers).
  async available(){const r=await this.call('GET','/java/build/status');if(r.status!==200)throw Error(`The robot at ${this.host} has no OnBot Java (HTTP ${r.status}). Use a Control Hub, or a Robot Controller phone with its programming mode on.`);return JSON.parse(r.text);}
  // The robot's copy of a file, or null when it has none (OnBot Java answers 404 "File Not Found!").
  async read(file){const r=await this.call('GET','/java/file/get?f='+sourcePath(file));if(r.status===404)return null;if(r.status!==200)throw Error(`The robot did not return ${path.basename(file)} (HTTP ${r.status}: ${r.text.slice(0,120)}).`);return r.text;}
  async save(file,text){const r=await this.call('POST','/java/file/save?f='+sourcePath(file),'data='+formEncode(text));if(r.status!==200)throw Error(`The robot refused to save ${path.basename(file)} (HTTP ${r.status}${r.text?`: ${r.text.slice(0,120)}`:''}).`);}
  // Deletes a file, as the OnBot Java editor does.
  async remove(file){const r=await this.call('POST','/java/file/delete','delete='+formEncode(JSON.stringify([decodeURIComponent(sourcePath(file))])));if(r.status!==200)throw Error(`The robot did not delete ${path.basename(file)} (HTTP ${r.status}).`);}
  async status(){const r=await this.call('GET','/java/build/status');if(r.status!==200)throw Error(`The robot's build status could not be read (HTTP ${r.status}).`);return JSON.parse(r.text);}
  // Builds everything in OnBot Java and waits for it. Resolves with whether it built, how long it took and its log.
  async build({timeout=240000,poll=500,onProgress=()=>{}}={}){
    const began=Date.now();let launched=NaN;
    // A successful start answers with the new build's start time (a JSON number).
    for(let attempt=0;attempt<2;attempt++){const r=await this.call('GET','/java/build/start');if(r.status===200){launched=Number(r.text.trim());break;}
      // Another build is running: wait for it, then start ours.
      await this.waitIdle(timeout,poll);}
    onProgress('building');
    for(;;){
      if(Date.now()-began>timeout)throw Error('The robot did not finish building within 4 minutes.');
      const s=await this.status();
      if(s.completed&&!s.running&&(!Number.isFinite(launched)||s.startTimestamp>=launched)){const log=(await this.call('GET','/java/build/log')).text||'';return {built:!!s.successful,seconds:+((Date.now()-began)/1000).toFixed(1),log,errors:buildErrors(log)};}
      await delay(poll);
    }
  }
  async waitIdle(timeout,poll){const began=Date.now();while(Date.now()-began<timeout){const s=await this.status();if(!s.running)return;await delay(poll);}throw Error('A build on the robot did not finish.');}
}
// Compiler errors from a build log: file, line and message for each.
function buildErrors(log){
  // javac writes "File.java:49: error: ..."; OnBot Java writes "File.java(49:9): ERROR: ...". Under "cannot find symbol" both indent a "symbol:" line, and that line is what says what is missing.
  const out=[];for(const m of String(log).matchAll(/([\w./\\-]+\.java)(?::(\d+)(?::\d+)?:|\((\d+):\d+\):)\s*error:\s*([^\r\n]*)((?:\r?\n[ \t]+[^\r\n]*)*)/gi)){const symbol=/^\s*symbol:\s*(.+?)\s*$/m.exec(m[5]||'')?.[1];out.push({file:path.basename(m[1]),line:Number(m[2]??m[3]),message:`${m[4].trim()}${symbol?`: ${symbol}`:''}`});}
  return out.slice(0,20);
}
// One line for a build that failed. OnBot Java builds every file in src/ together, so a team's own broken file stops Torque's too: this says whose it is, and which.
function buildProblem(errors){const list=errors||[],theirs=list.find(e=>e.file!==DEBUG_FILE),own=list[0];
  if(theirs)return `Your file ${theirs.file} has an error on line ${theirs.line}: ${theirs.message}. OnBot Java builds every file together, so nothing new can go on the robot until that file is fixed. Torque did not change it.`;
  if(own)return `Torque’s own program did not build on this robot (${own.file} line ${own.line}: ${own.message}). This is not your code. Check for a Torque update.`;
  return 'The robot could not build. Open its OnBot Java page to see why.';}
// ---- a team file that stops the build, fixed ------------------------------------------------------------------------------
// OnBot Java builds every file together, so one broken file of the team's keeps Torque Debug (and everything else) off the robot.
// What can be fixed without guessing what the team meant is fixed: Java allows a public class only in a file of its own name, so
// "class Marcus is public, should be declared in a file named Marcus.java" has one right answer. Each such class moves to a file
// named after it, with the file's package and imports; what is left stays, and a file left with nothing is removed. The file as
// it was is kept on this computer first, and a file the robot already has is never written over. Anything else is left alone.
// The source with comments, strings and characters blanked (newlines kept), so braces and words in them do not count.
function javaMask(text){let out='',i=0;const n=text.length,blank=(a,b)=>text.slice(a,b).replace(/[^\n]/g,' ');
  while(i<n){const c=text[i],d=text[i+1];
    if(c==='/'&&d==='/'){const e=text.indexOf('\n',i),end=e<0?n:e;out+=blank(i,end);i=end;}
    else if(c==='/'&&d==='*'){const e=text.indexOf('*/',i+2),end=e<0?n:e+2;out+=blank(i,end);i=end;}
    else if(c==='"'||c==="'"){let j=i+1;while(j<n&&text[j]!==c&&text[j]!=='\n'){if(text[j]==='\\')j++;j++;}j=Math.min(n,j+1);out+=blank(i,j);i=j;}
    else{out+=c;i++;}}
  return out;}
// A file's top-level types ({name, public, start, end}) and where its package and imports end. Null when its braces do not pair up.
function javaTypes(text){const mask=javaMask(text),depths=new Int32Array(mask.length+1);let depth=0;for(let i=0;i<mask.length;i++){depths[i]=depth;if(mask[i]==='{')depth++;else if(mask[i]==='}')depth--;if(depth<0)return null;}if(depth!==0)return null;
  const types=[];for(const m of mask.matchAll(/\b((?:(?:public|final|abstract|strictfp|static)\s+)*)(?:class|interface|enum)\s+([A-Za-z_]\w*)/g)){if(depths[m.index]!==0)continue;const from=mask.indexOf('{',m.index);if(from<0)return null;
    let d=0,end=-1;for(let i=from;i<mask.length;i++){if(mask[i]==='{')d++;else if(mask[i]==='}'&&--d===0){end=i+1;break;}}if(end<0)return null;types.push({name:m[2],public:/\bpublic\b/.test(m[1]),start:m.index,end});}
  let header=0;const first=types[0]?.start??mask.length;for(const m of mask.matchAll(/\b(?:package|import)\b[^;{}]*;/g))if(m.index<first&&depths[m.index]===0)header=m.index+m[0].length;
  return {types,header};}
// {save: {file: text}, remove: [file], moved: [class names]}, or null when the file needs nothing or cannot be read for sure.
function splitPublicTypes(file,text){const info=javaTypes(String(text));if(!info||!info.types.length)return null;const {types,header}=info,dir=file.includes('/')?file.slice(0,file.lastIndexOf('/')+1):'',base=path.basename(file,'.java');
  const moving=types.filter(t=>t.public&&t.name!==base);if(!moving.length||new Set(moving.map(t=>t.name)).size!==moving.length)return null;
  const head=text.slice(0,header),save={};let rest=head;
  types.forEach((t,i)=>{const part=text.slice(i?types[i-1].end:header,i===types.length-1?text.length:t.end);if(moving.includes(t))save[`${dir}${t.name}.java`]=head+part.replace(/\s*$/,'\n');else rest+=part;});
  const stays=types.length>moving.length;if(stays)save[file]=rest.replace(/\s*$/,'\n');
  return {save,remove:stays?[]:[file],moved:moving.map(t=>t.name)};}
// Fixes what a failed build's log names, on the robot. own: files that are Torque's, never touched here. Answers what it did: [{file, moved, removed, backup}].
async function fixBuild(client,log,{backupDir,own=[]}={}){const fixed=[],seen=new Set();
  for(const m of String(log).matchAll(/([\w./\\-]+\.java)(?::\d+(?::\d+)?:|\(\d+:\d+\):)\s*error:\s*class \w+ is public, should be declared in a file named \w+\.java/gi)){
    let rel=m[1].replace(/\\/g,'/');if(rel.includes('/src/'))rel=rel.slice(rel.lastIndexOf('/src/')+5);rel=rel.replace(/^\.?\/+/,'');if(seen.has(rel)||own.includes(rel))continue;seen.add(rel);
    try{const text=await client.read(rel);if(text===null)continue;const plan=splitPublicTypes(rel,text);if(!plan)continue;
      let taken=false;for(const file of Object.keys(plan.save))if(file!==rel&&await client.read(file)!==null){taken=true;break;}if(taken)continue;
      let backup=null;if(backupDir){const dir=path.join(backupDir,String(client.host).replace(/[^\w.-]/g,'_'));fs.mkdirSync(dir,{recursive:true});backup=path.join(dir,`${new Date().toISOString().replace(/[:.]/g,'-')}-${path.basename(rel)}`);fs.writeFileSync(backup,text);}
      for(const [file,body] of Object.entries(plan.save))await client.save(file,body);for(const file of plan.remove)await client.remove(file);
      fixed.push({file:path.basename(rel),moved:plan.moved,removed:plan.remove.length>0,backup});}catch{}}
  return fixed;}
// What was fixed, in a sentence a file.
const fixNote=fixed=>(fixed||[]).map(x=>{const names=x.moved.map(n=>`${n}.java`),list=names.length>1?`${names.slice(0,-1).join(', ')} and ${names.at(-1)}`:names[0],many=x.moved.length>1;
  return `Torque fixed ${x.file} so the robot could build: Java wants each public class in a file with its own name, so ${many?'its classes '+x.moved.join(', ').replace(/, ([^,]*)$/,' and $1')+' are':'its class '+x.moved[0]+' is'} now in ${list}${x.removed?`, and ${x.file} is gone`:''}. The code itself is unchanged${x.backup?', and the file as it was is kept in Torque’s robot backups on this computer':''}.`;}).join(' ');
// Uploads the export's files and builds them. A file the robot already has with other contents is kept on this computer
// first (backupDir); files listed in keep are written only when the robot does not have them yet. remove: files of Deck's own
// that this replaces, deleted first.
const onBotClient=async(host,expectedSerial)=>host==='usb'?new OnBotJava('127.0.0.1',{port:(await usbForward({expectedSerial})).port}):new OnBotJava(host);
// Just after a new configuration the robot restarts, and its web server may refuse a connection for a moment.
async function webReady(client){for(let attempt=0;;attempt++){try{return await client.available();}catch(e){if(!['ECONNREFUSED','ECONNRESET'].includes(e.code)||attempt>=8)throw e;await delay(1000);}}}
// The robot whose own network this computer is on, by the address it was given there: '192.168.43.1' (a Control Hub), '192.168.49.1' (a Robot
// Controller phone on Wi-Fi Direct), or '' when it is on neither. interfaces: os.networkInterfaces().
function robotNetOf(interfaces){for(const list of Object.values(interfaces||{}))for(const a of list||[]){if(!a||a.internal||(a.family!=='IPv4'&&a.family!==4))continue;const m=/^192\.168\.(43|49)\.\d+$/.exec(a.address||'');if(m)return `192.168.${m[1]}.1`;}return '';}
// One of the robot's OnBot Java files as it is now (null when it has none): what an op mode of Torque's wrote beside the team's code.
async function readFile(host,file,{client}={}){if(!client)client=await onBotClient(host);await webReady(client);return client.read(file);}
// still: () => whether it is still wanted, asked between steps (Torque Debug's install stops when its page is left). A build
// already under way on the robot finishes there; nothing comes after it.
// A copy of a file kept in backupDir, unless the newest kept copy of that name is the same.
function keepCopy(dir,name,text,backups){fs.mkdirSync(dir,{recursive:true});
  const last=fs.readdirSync(dir).filter(f=>f.endsWith('-'+name)).sort().at(-1);if(last&&fs.readFileSync(path.join(dir,last),'utf8')===text)return;
  const copy=path.join(dir,`${new Date().toISOString().replace(/[:.]/g,'-')}-${name}`);fs.writeFileSync(copy,text);backups.push(copy);}
async function send(host,files,{expectedSerial,keep=[],remove=[],retired=[],backupDir,onProgress=()=>{},client,fix=true,still=()=>true}={}){
  const going=()=>{if(!still())throw Error('Torque left this page before the robot started.');};
  if(!client)client=await onBotClient(host,expectedSerial);
  const entries=Object.entries(files||{});if(!entries.length)throw Error('Nothing to send.');
  const backups=[],written=[],kept=[],cleared=[],uncleared=[];
  await webReady(client);
  for(const file of remove)if(await client.read(file)!==null)await client.remove(file);
  // retired: Torque's old tool files (RETIRED_FILES), deleted only while they still carry all their marks. A copy is kept first.
  // One that cannot be read or deleted is left, and said in uncleared; the install goes on all the same.
  for(const entry of retired){going();try{const theirs=await client.read(entry.file);if(!retiredOwn(entry,theirs))continue;
      if(backupDir)keepCopy(path.join(backupDir,client.host.replace(/[^\w.-]/g,'_')),path.basename(entry.file),theirs,backups);
      await client.remove(entry.file);cleared.push(entry.file);}catch{uncleared.push(entry.file);}}
  for(const [file,text] of entries){going();
    if(typeof text!=='string'||text.length>4*1024*1024)throw Error(`${file} is not a source file.`);
    onProgress('uploading',path.basename(file));
    const theirs=await client.read(file);
    if(file===DEBUG_FILE&&theirs!==null&&!ownFile('debug',theirs))throw Error('Torque Debug shares a filename with an unrecognized team file. Rename that file in OnBot Java before installing the helper.');
    if(theirs!==null&&keep.includes(file)){kept.push(path.basename(file));continue;}
    if(theirs!==null&&theirs.replace(/\r\n/g,'\n')!==text.replace(/\r\n/g,'\n')&&backupDir){
      const stamp=new Date().toISOString().replace(/[:.]/g,'-'),dir=path.join(backupDir,client.host.replace(/[^\w.-]/g,'_'));fs.mkdirSync(dir,{recursive:true});
      // The copy kept is the team's only one once the robot's is written over: it is read a second time, and both must agree
      // (a reply cut short by a dropped connection does not always show as one).
      if(await client.read(file)!==theirs)throw Error(`The robot gave two different copies of ${path.basename(file)}, so the connection is not steady. Nothing was written over it: try again.`);
      const copy=path.join(dir,`${stamp}-${path.basename(file)}`);fs.writeFileSync(copy,theirs);backups.push(copy);}
    going();await client.save(file,text);written.push(path.basename(file));
  }
  going();let result=await client.build({onProgress});const fixed=[];
  // A file of the team's that stops the build for a reason with one right answer is fixed, and it builds again (fixBuild).
  for(let round=0;round<3&&fix&&!result.built&&still();round++){const did=await fixBuild(client,result.log,{backupDir,own:entries.map(([file])=>file)}).catch(()=>[]);if(!did.length)break;fixed.push(...did);onProgress('fixing',did.map(x=>x.file).join(', '));result=await client.build({onProgress});}
  return {...result,written,kept,backups,fixed,...(cleared.length?{cleared}:{}),...(uncleared.length?{uncleared}:{})};
}
// What says the robot is not answering over Wi-Fi at all (as against a refusal it gives).
const NOT_ANSWERING=/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET|did not answer|not answering|did not list its op modes|timed out/i;
// ---- a Control Hub on this computer's USB cable (ADB) -------------------------------------------------------------
// The Robot Controller keeps each configuration as /sdcard/FIRST/<name>.xml. Over USB Deck lists and reads them with ADB
// (the copy the REV Hardware Client installs, Android's platform-tools, or one on PATH). The Robot Controller's own web
// server (port 8080), forwarded over the same cable, says which one is active (/js/rcInfo.json activeConfigName) and
// lists the hardware Blocks offers from it (/hardware: allHardwareIdentifiers, "<name>As<Type>").
const {execFile,spawn}=require('node:child_process'),os=require('node:os');
// Where adb is on each system, the REV Hardware Client's own copy first (it is what teams have installed): on Windows in
// Program Files, on a Mac inside the app bundle (REV Hardware Client 2.app/Contents/bin/adb). Then Android's platform-tools
// and Homebrew, then PATH. An app opened from the Dock or Finder does not get the shell's PATH on a Mac, so bare 'adb'
// alone would not find a Homebrew one there.
// Paths in that system's own form (a Linux list made on Windows still uses /).
function adbCandidates({platform=process.platform,env=process.env,home=os.homedir()}={}){const exe=platform==='win32'?'adb.exe':'adb',join=(platform==='win32'?path.win32:path.posix).join;
  const sdk=[env.ANDROID_HOME,env.ANDROID_SDK_ROOT].filter(Boolean).map(d=>join(d,'platform-tools',exe));
  if(platform==='win32')return [env.ADB,join(env['ProgramFiles(x86)']||'C:\\Program Files (x86)','REV Robotics','REV Hardware Client','android-tools',exe),
    env.LOCALAPPDATA?join(env.LOCALAPPDATA,'Android','Sdk','platform-tools',exe):null,...sdk].filter(Boolean);
  if(platform==='darwin'){const apps=['/Applications',join(home,'Applications')],names=['REV Hardware Client 2.app','REV Hardware Client.app'];
    return [env.ADB,...apps.flatMap(a=>names.map(n=>join(a,n,'Contents','bin',exe))),join(home,'Library','Android','sdk','platform-tools',exe),...sdk,'/opt/homebrew/bin/adb','/usr/local/bin/adb'].filter(Boolean);}
  return [env.ADB,join(home,'Android','Sdk','platform-tools',exe),...sdk,'/usr/bin/adb','/usr/local/bin/adb'].filter(Boolean);}
// Under test (DECK_HEADLESS=1) only the ADB the test gave is run, and with none a name that runs nothing: never the REV
// Hardware Client's own copy, which would reach a real Control Hub on this computer's cable (tests/no-robot.cjs).
function adbPath(){const fsx=require('node:fs');if(process.env.DECK_HEADLESS==='1')return process.env.ADB||'torque-test-has-no-adb';return adbCandidates().find(f=>fsx.existsSync(f))||'adb';}
const adb=(args,{timeout=10000,run=execFile}={})=>new Promise((resolve,reject)=>run(adbPath(),args,{timeout,maxBuffer:8*1024*1024,windowsHide:true,encoding:'utf8'},(e,out,err)=>e?reject(Object.assign(Error(e.code==='ENOENT'?'Torque could not find its USB tool. Install the REV Hardware Client, which includes it.':(String(err||e.message).trim()||e.message)),{code:e.code})):resolve(String(out))));
// GET a path of the robot's web server forwarded to this computer's port (it hangs up on a kept-alive request).
const getLocal=(port,p,timeout=5000)=>new Promise((resolve,reject)=>{const req=http.get({host:'127.0.0.1',port,path:p,timeout,headers:{'User-Agent':'Deck Driver Station','Accept':'*/*','Connection':'close'}},res=>{let body='';res.setEncoding('utf8');res.on('data',c=>body+=c);res.on('end',()=>res.statusCode===200?resolve(body):reject(Error(`HTTP ${res.statusCode}`)));});req.on('timeout',()=>req.destroy(Error('timed out')));req.on('error',reject);});
// Blocks' hardware names: "frontleftAsDcMotor" is the device "frontleft" as a DcMotor (hub modules left out).
function blocksHardware(js){const m=/allHardwareIdentifiers\s*=\s*\[([^\]]*)\]/.exec(String(js||''));if(!m)return [];
  return [...m[1].matchAll(/'((?:\\.|[^'\\])*)'/g)].map(x=>x[1].replace(/\\(.)/g,'$1')).map(id=>{const i=id.lastIndexOf('As');return i>0?{identifier:id,name:id.slice(0,i),type:id.slice(i+2)}:null;}).filter(x=>x&&!/^(REVModule|ServoController|VoltageSensor|MotorController|LynxModule)$/.test(x.type));}
const usbList=async(run,timeout)=>{const all=(await adb(['devices','-l'],{run,...(timeout?{timeout}:{})})).split(/\r?\n/).slice(1).map(l=>l.trim()).filter(Boolean);return all.filter(l=>!/\bmodel:Driver_Hub\b/.test(l)).map(l=>l.split(/\s+/)).filter(x=>x[0]);};
// These are measurements only. The installed op mode never watches this folder or executes its contents.
const TUNING_DIR='/sdcard/FIRST/settings/torque/tuning',TUNING_LIMIT=4*1024*1024;
const tuningTransfers=new Map();
function tuningRecord(value){
  if(!value||typeof value.config!=='string'||!value.config.trim()||value.config.length>512)
    throw Error('The tuning record needs a verified active robot configuration.');
  if(value.runs!=null&&(!Array.isArray(value.runs)||value.runs.some(r=>r?.source!=='control-hub')))
    throw Error('Only measured Control Hub runs can be saved on the robot.');
  const runs=CalibrationHistory.sanitize(value.runs);
  const progress=CalibrationHistory.sanitizeProgress({'control-hub':value.progress})?.['control-hub']||null;
  if(value.progress&&!progress||!progress&&!runs.length)throw Error('The tuning record contains no valid measured checks.');
  return {config:value.config,progress,runs};
}
async function usbTuning(action,data,{run,readConfig=readUsb}={}){
  const {host,serial,setupId,config}=data||{};
  if(host!=='usb'||typeof serial!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(serial)||/^(?:adb-|emulator-)/i.test(serial))
    throw Error('Connect the Control Hub over USB to sync its tuning checks.');
  if(typeof setupId!=='string'||!setupId.trim()||setupId.length>256)throw Error('The robot setup needs an ID to sync its tuning checks.');
  if(typeof config!=='string'||!config.trim()||config.length>512)throw Error('Verify the active robot configuration before syncing tuning checks.');
  if(action!=='tuning-read'&&action!=='tuning-write')throw Error('Unknown tuning action.');
  const file=TUNING_DIR+'/'+createHash('sha256').update(JSON.stringify([setupId,config])).digest('hex')+'.json',key=serial+':'+file;
  let text,record;
  if(action==='tuning-write'){
    if(Buffer.byteLength(JSON.stringify(data.record)||'')>TUNING_LIMIT)throw Error('The tuning record is too large.');
    record=tuningRecord(data.record);
    if(record.config!==config)throw Error('The tuning record belongs to a different robot configuration.');
    text=JSON.stringify({version:1,serial,setupId,record});
    if(Buffer.byteLength(text)>TUNING_LIMIT)throw Error('The tuning record is too large.');
  }
  // A slower earlier write must not replace a later completed phase.
  const job=(tuningTransfers.get(key)||Promise.resolve()).catch(()=>{}).then(async()=>{
    const list=await usbList(run),target=list.find(([id])=>id===serial);
    if(target?.[1]!=='device'||!target.some(word=>/^model:Control_Hub(?:_|$)/i.test(word)))
      throw Error('The expected Control Hub is not connected and authorized over USB.');
    const active=await readConfig({run,expectedSerial:serial,onlyConfig:config.slice(0,config.lastIndexOf('-'))}),name=active.active?.name,xml=active.files?.[name];
    if(active.serial!==serial||active.active?.guessed||!xml||name+'-'+require('../ui/sim-tune.js').hash(xml)!==config)
      throw Error('The active configuration changed. Refresh the Control Hub configuration before syncing.');
    const sh=cmd=>adb(['-s',serial,'shell',cmd],{run});
    if(action==='tuning-read'){
      const body=await sh(`if [ -f ${file} ]; then head -c ${TUNING_LIMIT+1} ${file}; else echo missing; fi`);
      if(body.trim()==='missing')return {record:null};
      if(Buffer.byteLength(body)>TUNING_LIMIT)throw Error('The tuning file on the Control Hub is too large.');
      const saved=JSON.parse(body);
      if(saved?.version!==1||saved.serial!==serial||saved.setupId!==setupId||saved.record?.config!==config)throw Error('The tuning file belongs to a different robot setup.');
      return {record:tuningRecord(saved.record)};
    }
    const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'torque-tuning-')),local=path.join(dir,'checkpoint.json');
    const staged=file+'.'+path.basename(dir)+'.tmp';
    try{
      await fs.promises.writeFile(local,text,{mode:0o600});await sh('mkdir -p '+TUNING_DIR);
      await adb(['-s',serial,'push',local,staged],{run});await sh('mv -f '+staged+' '+file);
    }catch(error){await sh('rm -f '+staged).catch(()=>{});throw error;}
    finally{await fs.promises.rm(dir,{recursive:true,force:true});}
    return {record};
  });
  tuningTransfers.set(key,job);
  try{return await job;}finally{if(tuningTransfers.get(key)===job)tuningTransfers.delete(key);}
}
// Self Inspect for a Driver Hub plugged into this computer: the Driver Station's own InspectionState, read over ADB (read only).
// Keys as the FTC app's InspectionState JSON (see ui/ftc/inspection.js). The DS app's build month is not readable over ADB,
// so it comes from its version: 12.0 was built 2026-09, 11.2 in 2026-07, 11.1 in 2025-12 (FIRST's release jars).
const DS_PACKAGE='com.qualcomm.ftcdriverstation',DS_BUILT={'12.0':'2026-09','11.2':'2026-07','11.1':'2025-12','11.0':'2025-09','10.3':'2025-06','10.2':'2025-02','10.1':'2024-09'};
async function inspectDriverHub({run}={}){
  const all=(await adb(['devices','-l'],{run})).split(/\r?\n/).slice(1).map(l=>l.trim()).filter(Boolean),hub=all.find(l=>/\bmodel:Driver_Hub\b/.test(l)&&/\bdevice\b/.test(l));
  if(!hub)return {found:false};const serial=hub.split(/\s+/)[0],sh=cmd=>adb(['-s',serial,'shell',cmd],{run}).then(s=>s.trim(),()=>'');
  const [mfr,mdl,os,sdk,dhOs,dhOsNum,am,bt,loc,p2p,wifi,battery,pkg,rc]=await Promise.all(['getprop ro.product.manufacturer','getprop ro.product.model','getprop ro.build.version.release','getprop ro.build.version.sdk','getprop ro.driverhub.os.version','getprop ro.driverhub.os.versionnum','settings get global airplane_mode_on','settings get global bluetooth_on','settings get secure location_mode','settings get global wifi_p2p_device_name','dumpsys wifi','dumpsys battery','dumpsys package '+DS_PACKAGE,'pm list packages com.qualcomm.ftcrobotcontroller'].map(sh));
  const level=+(/level:\s*(\d+)/.exec(battery)||[])[1],scale=+(/scale:\s*(\d+)/.exec(battery)||[])[1]||100,ver=(/versionName=(\d+)\.(\d+)(?:\.(\d+))?/.exec(pkg)||[]),ssid=(/mWifiInfo SSID: "?([^",]*)"?,[^\n]*Supplicant state: COMPLETED/.exec(wifi)||[])[1]||'';
  return {found:true,serial,report:{mfr,mdl,os,sdk:+sdk||0,dhOs,dhOsNum:+dhOsNum||0,am:am==='1',bt:bt==='1',loc:loc!==''&&loc!=='0',wfEn:/Wi-Fi is enabled/.test(wifi),wfConn:!!ssid,connectedToName:ssid,
    bat:Number.isFinite(level)?level/scale:undefined,name:p2p&&p2p!=='null'?p2p:'',dsIn:!!ver[1],rcIn:/package:com\.qualcomm\.ftcrobotcontroller\b/.test(rc),
    aVmj:ver[1]?+ver[1]:undefined,aVmn:ver[2]?+ver[2]:undefined,aVpt:ver[3]?+ver[3]:0,bldTs:ver[1]?DS_BUILT[`${ver[1]}.${ver[2]}`]||'':''}};
}
async function readUsb({run,expectedSerial,onlyConfig}={}){
  const listed=await usbList(run);
  if(!listed.length)throw Error('No Control Hub on USB. Plug its USB-C port into this computer with a data cable (some cables only charge).');
  const ready=listed.find(x=>x[1]==='device'&&(!expectedSerial||x[0]===expectedSerial));if(!ready)throw Error(listed[0][1]==='unauthorized'?'The Control Hub is on USB but has not allowed this computer yet: look for the prompt in the REV Hardware Client.':`The Control Hub on USB is ${listed[0][1]}.`);
  const serial=ready[0],sh=cmd=>adb(['-s',serial,'shell',cmd],{run});
  // Names with their times, newest first: ls -l --full-time is not on every Android, so plain ls -l and a sort by name too.
  // The hub answers on USB before Android has finished starting, so its storage can fail to list: that is not an error, only a wait.
  // Fully started with no folder is a hub that has no configurations yet.
  let listing='';try{listing=await sh('ls -1t /sdcard/FIRST/ 2>/dev/null');}catch(e){const up=await sh('getprop sys.boot_completed').then(v=>v.trim()==='1',()=>false);if(!up)throw Object.assign(Error('The Control Hub is still starting up. This takes about a minute after the battery goes on.'),{code:'HUB_STARTING'});await new Promise(r=>setTimeout(r,1000));listing=await sh('ls -1t /sdcard/FIRST/ 2>/dev/null').catch(()=>'');}
  const files=listing.split(/\r?\n/).map(s=>s.trim()).filter(s=>/\.xml$/i.test(s)&&!/^\./.test(s)&&
    (onlyConfig===undefined||s.replace(/\.xml$/i,'')===onlyConfig));
  if(!files.length)return {source:'usb',serial,configurations:[],active:null,devices:[],hubs:[],files:{}};
  const out={};for(const f of files.slice(0,20)){try{const xml=await sh(`cat '/sdcard/FIRST/${f.replace(/'/g,'')}'`);if(/<Robot\b/.test(xml))out[f.replace(/\.xml$/i,'')]=xml;}catch{}}
  const names=Object.keys(out);if(!names.length)return {source:'usb',serial,configurations:[],active:null,devices:[],hubs:[],files:{}};
  // The active configuration and Blocks' list, from the robot's web server over the cable; the newest file otherwise.
  let active=null,blocks=[],deviceName=null,port;
  try{
    port=Number((await adb(['-s',serial,'forward','tcp:0','tcp:8080'],{run})).trim());
    if(!Number.isInteger(port)||port<1||port>65535)throw Error('USB forwarding did not return a port.');
    const info=JSON.parse(await getLocal(port,'/js/rcInfo.json'));if(typeof info.activeConfigName==='string')active=info.activeConfigName;if(typeof info.deviceName==='string'&&info.deviceName)deviceName=info.deviceName;
    if(onlyConfig===undefined)try{blocks=blocksHardware(await getLocal(port,'/hardware',10000));}catch{}
  }catch{}finally{if(Number.isInteger(port)&&port>0&&port<=65535)await adb(['-s',serial,'forward','--remove',`tcp:${port}`],{run}).catch(()=>{});}
  const name=active&&out[active]?active:names[0],parsed=RobotConfig.parse(out[name]);
  return {source:'usb',serial,configurations:names,active:{name,...(active&&out[active]?{}:{guessed:true})},xml:out[name],...parsed,blocks,files:out,...(deviceName?{deviceName}:{})};}
// Whether a Control Hub is on the USB cable and has allowed this computer, without touching it: Send to robot's USB choice.
async function usbStatus({run}={}){
  const listed=await usbList(run,5000),ready=listed.find(x=>x[1]==='device');
  return ready?{found:true,serial:ready[0]}:{found:false,message:listed.length?(listed[0][1]==='unauthorized'?'Allow this computer in the REV Hardware Client.':`The Control Hub on USB is ${listed[0][1]}.`):'Not plugged in.'};}
// Tries to bring a lost Control Hub back without a replug. A hub ADB lists as offline gets its link reset; with nothing listed at
// all, ADB's own server may be stuck (after the computer sleeps, say), so it is restarted, unless it is serving a Driver Hub.
let usbRecovered=0;
async function usbRecover({run,now=Date.now()}={}){if(now-usbRecovered<30000)return {did:null};usbRecovered=now;
  const listed=await usbList(run,5000);if(listed.some(x=>x[1]==='device'))return {did:null};
  if(listed.some(x=>x[1]==='offline')){await adb(['reconnect','offline'],{run,timeout:5000}).catch(()=>{});return {did:'reconnect'};}
  if(listed.length||/\bmodel:Driver_Hub\b/.test(await adb(['devices','-l'],{run,timeout:5000})))return {did:null};
  stopUsbRelay();usbPorts=null;await adb(['kill-server'],{run,timeout:5000}).catch(()=>{});await adb(['start-server'],{run,timeout:10000}).catch(()=>{});return {did:'restart'};}
// The first checks of a USB connection: the ADB tool, and a Control Hub that has allowed this computer.
async function usbCheck({run}={}){const steps=[];let version;try{version=await adb(['version'],{run,timeout:5000});}catch(e){return [{name:'USB tool (ADB)',ok:false,detail:'Not found. Install the REV Hardware Client, which includes it.'}];}
  steps.push({name:'USB tool (ADB)',ok:true,detail:/version ([\d.]+)/.exec(version)?.[1]||'found'});const status=await usbStatus({run});
  steps.push(status.found?{name:'Control Hub on USB-C',ok:true,detail:String(status.serial)}:{name:'Control Hub on USB-C',ok:false,detail:status.message==='Not plugged in.'?'Not found. Use a data cable (some only charge) with the robot on.':status.message});return steps;}
// The robot's web server (8080: OnBot Java, Blocks, Program & Manage), its WebSocket (8081, the port after it), the
// USB relay (20885, usbLink below: the Driver Station over the cable) and Deck Debug's port (20886) on four ports of this computer, kept while the hub stays plugged in: Send to robot uploads and
// builds over it, and the robot's own dashboard opens on it, with this computer on any Wi-Fi.
let usbPorts=null;
async function usbForward({run,expectedSerial}={}){
  const listed=await usbList(run),ready=listed.find(x=>x[1]==='device');
  if(!ready)throw Error(listed.length?(listed[0][1]==='unauthorized'?'The Control Hub is on USB but has not allowed this computer yet: look for the prompt in the REV Hardware Client.':`The Control Hub on USB is ${listed[0][1]}.`):'No Control Hub on USB. Plug its USB-C port into this computer with a data cable (some cables only charge).');
  const serial=ready[0];
  if(expectedSerial&&serial!==expectedSerial)throw Error('The Control Hub on USB changed. Check the connected robot and send again.');
  // ADB lists forwards for all devices. Keep the checked object across the await:
  // a second connection may have changed the cache in the meantime.
  const cached=usbPorts,remote=[8080,8081,20885,DEBUG_PORT];
  if(cached?.serial===serial){
    const text=await adb(['-s',serial,'forward','--list'],{run}).catch(()=>'');
    const listed=text.trim().split(/\r?\n/).map(row=>row.trim().split(/\s+/));
    if(remote.every((to,i)=>listed.some(([hub,from,end])=>hub===serial&&from==='tcp:'+(cached.port+i)&&end==='tcp:'+to)))return cached;
  }
  // OnBot's WebSocket must be adjacent to HTTP. Reserve a disjoint group and
  // never replace another client's forwards, including a previous robot's.
  for(let attempt=0;attempt<4;attempt++){
    const port=18000+4*Math.floor(Math.random()*600),owned=[];
    try{
      for(const [i,to] of remote.entries()){
        const local='tcp:'+(port+i);
        await adb(['-s',serial,'forward','--no-rebind',local,'tcp:'+to],{run});
        owned.push(local);
      }
      usbPorts={serial,port,link:port+2,debug:port+3};
      return usbPorts;
    }catch(error){
      await Promise.all(owned.map(local=>adb(['-s',serial,'forward','--remove',local],{run}).catch(()=>{})));
      if(attempt===3||!/rebind|already|in use|cannot bind/i.test(error.message))throw error;
    }
  }
}
// The Driver Station over the cable works on any Control Hub with nothing installed on it. ADB forwards TCP but not UDP,
// so a small relay (src/usb-relay/DeckUsbRelay.java) runs on the hub as ADB's own unprivileged shell user, from a temporary
// file that is deleted once it has started. It ends when the cable is pulled or Deck closes (its standard input closes).
// The Robot Controller app, team code, configurations and firmware are not touched (R706). A hub that already answers on
// the port, as an older Deck's OnBot Java link does, needs no relay.
const RELAY_DEX=path.join(__dirname,'usb-relay','classes.dex'),RELAY_REMOTE='/data/local/tmp/deck-usb-relay.dex';
let usbRelayChild=null,usbRelaySerial=null,usbRelayOpening=null;
// How many stations are connected to the relay on the hub now (its port 20885 is :5195 in /proc/net/tcp): connected (01), or
// still in the handshake (03) because the relay's one-place queue is full. More than one means one is waiting behind another.
const relayStations=table=>String(table).split(/\r?\n/).filter(l=>/^\s*\d+:\s+[0-9A-F]+:5195\s+[0-9A-F]+:[0-9A-F]{4}\s+0[13]\s/i.test(l)).length;
async function usbRelayCrowded({run}={}){try{const {serial}=await usbForward({run});return relayStations(await adb(['-s',serial,'shell','cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'],{run,timeout:5000}))>1;}catch{return false;}}
// Ends the relay on the hub, whoever started it, and every station on it. The next usbLink starts a new one.
async function usbRestartRelay({run}={}){stopUsbRelay();try{const {serial}=await usbForward({run});
  await adb(['-s',serial,'shell','for p in /proc/[0-9]*; do [ ${p#/proc/} != $$ ] && grep -q DeckUsbRelay $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; true'],{run,timeout:5000});}catch{}
  for(let i=0;i<20;i++){try{const {serial}=await usbForward({run});if(!/:5195 [0-9A-F:]+ 0A /i.test(await adb(['-s',serial,'shell','cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'],{run})))return;}catch{return;}await delay(100);}}
let usbLive=0;
// Tests replace these.
const usbCrowdCheck={floor:30000,after:4000,crowded:()=>usbRelayCrowded(),restart:()=>usbRestartRelay()};
function stopUsbRelay(){const child=usbRelayChild;usbRelayChild=null;usbRelaySerial=null;usbRelayOpening=null;if(!child)return;try{child.stdin.end();}catch{}try{child.kill();}catch{}}
// The cable was pulled: the ports and relay kept for that hub went with it, so plugging it back in starts clean.
function usbForget(serial){const mine=s=>!!s&&String(s).toLowerCase()===String(serial).toLowerCase();if(mine(usbPorts?.serial)||mine(usbRelaySerial)){stopUsbRelay();usbPorts=null;}}
// Two callers at once (a scan and Start live debug) share one start: a second relay could not bind the port, and would say the relay failed.
function usbRelay(serial,options){if(usbRelayOpening?.serial===serial)return usbRelayOpening.ready;
  const ready=usbRelayStart(serial,options).finally(()=>{if(usbRelayOpening?.ready===ready)usbRelayOpening=null;});usbRelayOpening={serial,ready};return ready;}
async function usbRelayStart(serial,{run,start=spawn}={}){
  if(usbRelayChild&&usbRelaySerial===serial&&usbRelayChild.exitCode===null)return;if(usbRelayChild)stopUsbRelay();
  const sh=cmd=>adb(['-s',serial,'shell',cmd],{run});
  if(/:5195 [0-9A-F:]+ 0A /i.test(await sh('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null')))return;
  // Inside the packaged app the file is in an archive only Deck can read, so ADB pushes a copy.
  const local=path.join(os.tmpdir(),`deck-usb-relay-${process.pid}.dex`);fs.writeFileSync(local,fs.readFileSync(RELAY_DEX));
  try{await adb(['-s',serial,'push',local,RELAY_REMOTE],{run,timeout:20000});}finally{fs.rmSync(local,{force:true});}
  const child=start(adbPath(),['-s',serial,'shell',`CLASSPATH=${RELAY_REMOTE} app_process /system/bin DeckUsbRelay`],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  try{await new Promise((ok,fail)=>{let said='';const limit=setTimeout(()=>fail(Error('The Control Hub did not start the USB relay.')),15000),done=f=>v=>{clearTimeout(limit);f(v);};
      child.stdout.on('data',d=>{if(/ready/.test(String(d)))done(ok)();});child.stderr?.on('data',d=>{said+=d;});child.once('error',done(fail));child.once('exit',()=>done(fail)(Error(`The Control Hub could not run the USB relay.${said?' '+said.trim():''}`)));});}
  catch(e){try{child.kill();}catch{}throw e;}finally{adb(['-s',serial,'shell',`rm -f ${RELAY_REMOTE}`],{run}).catch(()=>{});}
  child.stdin.on('error',()=>{});child.once('exit',()=>{if(usbRelayChild===child){usbRelayChild=null;usbRelaySerial=null;}});usbRelayChild=child;usbRelaySerial=serial;}
// The Robot Controller app listens for Driver Stations on UDP 20884 (:5194 in /proc/net/udp), on the hub's own address; the
// relay's socket is the one on loopback. If the app has stopped or crashed it is started, as a hub does when it powers on,
// and the wait covers the 40 s or so it takes (and a restart after saving a configuration). noStart: nobody pressed anything, so nothing is started, which matters most for
// a build that crashes the app each time it starts; it only waits, and wait: 0 answers at once.
const controllerListening=table=>/^\s*\d+:\s+(?![0-9A-F]*0100007F:)[0-9A-F]+:5194 /im.test(String(table));
const usbControllerUp=async(serial,{run}={})=>controllerListening(await adb(['-s',serial,'shell','cat /proc/net/udp /proc/net/udp6 2>/dev/null'],{run}));
async function usbController(serial,{run,wait=70000,pause=500,noStart=false}={}){const sh=cmd=>adb(['-s',serial,'shell',cmd],{run}),on=()=>usbControllerUp(serial,{run});if(await on())return false;
  if(!noStart)await sh('am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper').catch(()=>{});
  for(const end=Date.now()+wait;Date.now()<end;){await delay(pause);if(await on())return true;}
  if(noStart)throw Error('The Robot Controller app on this Control Hub is not answering. Press Scan to start it, or restart the robot.');
  throw Error('The Robot Controller app on this Control Hub is not running and did not start. Restart the robot, then try again.');}
// The Robot Controller app's crashes in Android's crash log (only read): each line holds its time and process, so a new crash is a line not seen before. Null when it cannot be read.
const crashLines=log=>String(log).split(/\r?\n/).filter(l=>/(?:Process: |>>> )com\.qualcomm\.ftcrobotcontroller\b/.test(l));
async function usbCrashes({run,serial}={}){const hub=serial||(await usbForward({run})).serial;try{return crashLines(await adb(['-s',hub,'shell','logcat -b crash -d 2>/dev/null'],{run}));}catch{return null;}}
// After Torque Debug is built: if the Robot Controller crashes within the time a crash on new OnBot Java code takes (under 30 s
// seen, from Sinister in the team's build), it would crash again each time it starts. So that build and Torque Debug's source
// are taken off, the app is started again, and this says so. The team's own sources stay, but the build was theirs too.
// The app not listening proves nothing: a save, a Driver Hub or a press restarts it too, and a team's build is not to go for that. Only a crash that the log did not hold at the start counts. before: the log from before the build, so a crash during it counts.
async function usbDebugGuard({run,watch=40000,pause=2000,before,serial:installedOn,still=()=>true}={}){const serial=installedOn||(await usbForward({run})).serial,sh=cmd=>adb(['-s',serial,'shell',cmd],{run}),old=before===undefined?await usbCrashes({run,serial}):before;
  for(const end=Date.now()+watch;Date.now()<end&&still();await delay(pause)){if(controllerListening(await sh('cat /proc/net/udp /proc/net/udp6 2>/dev/null')))continue;
    await delay(Math.min(5000,watch));if(controllerListening(await sh('cat /proc/net/udp /proc/net/udp6 2>/dev/null')))continue;
    const now=await usbCrashes({run,serial});if(!old||!now||!now.some(l=>!old.includes(l))||!still())continue;
    await sh(`rm -f /sdcard/FIRST/java/src/${DEBUG_FILE}; rm -rf /sdcard/FIRST/java/build/jars/* /sdcard/FIRST/java/build/classes/*`);await usbController(serial,{run});
    throw Object.assign(Error('The Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque took that program off and restarted the app. Your OnBot Java files are all still there, but their last build had to be cleared too, so your OnBot Java op modes will not show until you open OnBot Java and press Build Everything.'),{crashed:true,serial});}}
// Who is on the hub's own Wi-Fi and talking to it now, from its neighbour table: [{address, mac}]. When the robot says another
// Driver Station has it, that station is one of these (the cable's own link is the hub talking to itself, and is not listed).
async function usbWifiClients({run}={}){try{const {serial}=await usbForward({run});
  return (await adb(['-s',serial,'shell','ip neigh show dev wlan0'],{run,timeout:5000})).split(/\r?\n/).map(l=>/^(\d+\.\d+\.\d+\.\d+)\s+lladdr\s+(\S+)\s+(REACHABLE|DELAY|PROBE)\b/.exec(l.trim())).filter(Boolean).map(m=>({address:m[1],mac:m[2]}));}catch{return [];}}
// Sets up the ports, the Robot Controller and the relay: what the Driver Station link needs.
async function usbLink(options){const ports=await usbForward(options);await Promise.all([usbController(ports.serial,options),usbRelay(ports.serial,options)]);return ports;}
// The hub's own name (FTC-zWL4, 9999-C-RC), as the Driver Station's Network shows it; the Robot Controller's web server says.
// Updates the Robot Controller app on the hub plugged in (src/rc-update.cjs), then waits for it to answer again.
// expect: the hub the team was asked about (a "remove and update" is agreed for one hub, and done to that one only).
async function usbUpdateController({run,expect,...options}={}){const {serial}=await usbForward({run});
  if(expect&&expect!==serial)throw Error('A different Control Hub is plugged in now. Nothing was changed on it: press Update again for this one.');
  return require('./rc-update.cjs').update({serial,adb:(args,o)=>adb(args,{run,...o}),controller:s=>usbController(s,{run,wait:90000}),...options});}
module.exports={usbTuning,OWN,ownDay,ownName,ownSource,ownFile,isOff,switchOff,NOT_ANSWERING,RETIRED_FILES,retiredOwn,retiredSeen,opModeNameIn,servoTestName,relayStations,usbRelayCrowded,usbRestartRelay,usbCrowdCheck,readFile,robotNetOf,adbCandidates,SERVO_TEST_FILE,SERVO_PLAN,servoTestSource,servoTestCurrent,servoPlanText,servoPlan,runServoTest,inspectDriverHub,javaTypes,splitPublicTypes,fixBuild,fixNote,usbPriority,usbTakeOver,usbWifiClients,usbUpdateController,adb,runDebug,debugCurrent,debugIdle,connectRetry,DEBUG_FILE,OLD_DEBUG_FILE,debugName,isDebugOpMode,controllerListening,usbController,usbControllerUp,usbDebugGuard,usbCrashes,crashLines,notesThrough,notesOf:RobotConfig.notesOf,debugSource,rcHubs,rcInfo,rcNetworkSettings,rcWifi,wifiOf,openHubs:RobotConfig.openHubs,usbForward,usbLink,usbRelay,stopUsbRelay,usbForget,usbStatus,usbRecover,usbCheck,connectionCheck,deleteConfiguration,scanRobot,scanDevices,readConfigurations,activateConfiguration,readUsb,adbPath,blocksHardware,readRobot,writeConfiguration,runCheck,session,OnBotJava,send,buildErrors,buildProblem,formEncode,checkHost};
