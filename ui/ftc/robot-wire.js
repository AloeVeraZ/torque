'use strict';
// What Torque does with a Control Hub that needs no Node: the Driver Station session and the configuration commands over Robocol,
// the Robot Controller's web server, and the bytes HTTP and the USB relay put on a stream. Shared by the desktop (src/robot-link.cjs)
// and the website. Every call takes a carrier, the link to one robot:
//   {kind: 'usb'|'wifi', host: 'usb' or its address (for messages), http(method, path, body, {timeout}) -> {status, text},
//    robocol() -> {send(bytes), onPacket(fn) -> off, close()}, hooks?: {floor, after, crowded(), restartRelay(), priority}}
// hooks are USB only: crowded/restartRelay drop a station left on the relay; priority is the desktop's takeover (on the web only for a press, web/takeover.js).
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory(require('./robocol.js'),require('./robot-config.js'));else root.RobotWire=factory(root.Robocol,root.DeckRobotConfig);})(typeof globalThis==='object'?globalThis:this,function(Robocol,RobotConfig){
const utf8=new TextEncoder(),delay=ms=>new Promise(r=>setTimeout(r,ms));

// ---- a Driver Station session, over Robocol
// Connects as a Driver Station, runs task, then disconnects. ask(command, extra) sends a command and waits for the
// robot's next <command>_RESP; until(test) waits for the station's state to pass test; sent(command) waits until the
// robot has acknowledged a command. A configuration command is sent again for as long as its caller waits (retryMs), and
// message, when given, is what the student reads if the robot never takes it. socket: a link someone else opened (Drive's), used and never closed here.
let usbLive=0;
async function session(carrier,task,{timeout=8000,socket=null}={}){
  const host=carrier.host,usb=carrier.kind==='usb',hooks=usb?carrier.hooks:null;
  const link=socket||await carrier.robocol();
  const ds=new Robocol.DriverStation({send:bytes=>link.send(bytes)}),off=link.onPacket(bytes=>ds.receive(bytes)),answers=new Map(),waiters=[];
  ds.on('command',c=>{answers.set(c.name,c.extra);for(const w of [...waiters])if(w.name===c.name){waiters.splice(waiters.indexOf(w),1);w.done(c.extra);}});
  // An answer that never comes says which step it was in plain words; command keeps the protocol's name for logs and tests.
  const answer=(name,ms=timeout,extra='')=>answers.has(name)?Promise.resolve(answers.get(name)):new Promise((done,fail)=>{const w={name,done:v=>{clearTimeout(t);done(v);}},t=setTimeout(()=>{waiters.splice(waiters.indexOf(w),1);fail(Object.assign(Error(QUIET(`did not answer ${stepOf(name.replace(/_RESP$/,''),extra)}`)),{command:name}));},ms);waiters.push(w);});
  const ask=(name,extra='',ms=timeout)=>{answers.delete(name+'_RESP');ds.command(name,extra,/CONFIGURATION/.test(name)?{retryMs:ms}:undefined);return answer(name+'_RESP',ms,extra);};
  const until=(test,ms,message)=>new Promise((done,fail)=>{if(test(ds.state))return done(ds.state);const stop=ds.on('state',s=>{if(test(s)){clearTimeout(t);stop();done(s);}}),t=setTimeout(()=>{stop();fail(Error(message));},ms);});
  const sent=(command,ms=timeout,message=`The robot did not take ${command.name}.`)=>new Promise((done,fail)=>{const began=Date.now(),end=error=>{clearInterval(t);stop();error?fail(error):done();};
    const stop=ds.on('command-failed',c=>{if(c===command)end(Error(message));});
    // A command the station gave up on (the link dropped, or there was no robot to ask) has left its list too: that is not the robot taking it.
    const t=setInterval(()=>{if(command.failed)end(Error(message));else if(!ds.pending.includes(command))end();else if(Date.now()-began>ms)end(Error(message));},20);
    if(command.failed)end(Error(message));});
  let live=false,over=false,restarting=false;
  // The link closing (the cable pulled, the relay restarted, the Wi-Fi helper giving the robot to another station) ends the session
  // at once with why, not when its wait runs out. why: the link's own words when it has them (the helper's 409 answer).
  // Once the task says the robot is restarting (restart()), a link that closes is that restart (the Wi-Fi helper runs in the
  // Robot Controller app), and the task finishes by itself.
  let closeOff=null;const closed=new Promise((_,fail)=>{const offClose=link.onClose?.(why=>{if(!over&&!restarting)fail(Error(typeof why==='string'&&why?why:usb?'The Control Hub disconnected from the USB cable. Check the cable, then try again.':`The Wi-Fi link to the robot at ${host} closed. Check that this computer is still on the robot’s Wi-Fi, then try again.`));});
    closeOff=typeof offClose==='function'?offClose:null;}),gone=p=>{p.catch(()=>{});return Promise.race([p,closed]);};closed.catch(()=>{});
  try{
    ds.start();
    const reached=s=>['connected','rejected','incompatible'].includes(s.connection);
    const answered=until(reached,usb?Math.max(timeout,hooks?.floor??30000):timeout,usb?'The Robot Controller app on the Control Hub did not answer over the USB cable. Restart the robot, then try again.':`No FTC robot answered at ${host}. Join the robot's Wi-Fi and check the Robot Controller app is running.`);
    // Over the cable the relay passes one station at a time. A station left connected that nothing uses any more keeps that
    // place, and this one waits behind it hearing nothing. If the hub shows another station ahead of this one, the relay is
    // restarted, which drops every station; the caller opens a new link and tries again (USB_RELAY_RESTARTED).
    const crowded=hooks?.crowded?(async()=>{await delay(hooks.after??4000);const fine=()=>over||reached(ds.state)||usbLive>0;if(fine()||!await hooks.crowded()||fine())return answered;
      await hooks.restartRelay();throw Object.assign(Error('Another link was holding the USB cable. Torque restarted its USB link to the Control Hub. Try again.'),{code:'USB_RELAY_RESTARTED'});})():null;
    if(crowded)answered.catch(()=>{});
    const s=await gone(crowded?Promise.race([answered,crowded]):answered);
    const refused='Another Driver Station is connected to this robot. Disconnect it, then try again.',priority=hooks?.priority;let s2=s,tookOver=false;
    // USB comes first (by itself on the desktop only): the robot is taken from the station on its Wi-Fi, with this one asking all the way through the restart.
    if(s.connection==='rejected'&&priority?.on&&Date.now()-priority.at>priority.every){priority.at=Date.now();const fast=setInterval(()=>ds.discover(),50);
      try{await priority.take();s2=await gone(until(x=>['connected','incompatible'].includes(x.connection),priority.wait,refused));tookOver=true;}finally{clearInterval(fast);}}
    if(s2.connection==='rejected')throw Error(refused);
    if(s2.connection==='incompatible')throw Error(`This robot runs an FTC SDK older than this app supports (Robocol ${s2.robot?.robocol}).`);
    // While a session of this app is connected over the cable, a second station on the hub is not a stale one to drop.
    if(usb){usbLive++;live=true;}
    // restart(): asks the robot to restart, with the old ten tries only (a restart sent again after the robot came back could restart it
    // twice). True when the robot took it; false when it did not say, which is only a warning.
    const restart=()=>{restarting=true;return sent(ds.restartRobot()).then(()=>true,()=>false);};
    return await gone(task({ds,ask,answer,until,sent,host,tookOver,restart}));
  }finally{over=true;closeOff?.();if(live)usbLive--;ds.stop();off();if(!socket)await link.close();}
}
const configFile=name=>({name,resourceId:0,location:'LOCAL_STORAGE',isDirty:false});
// The robot's own entry for a name: a configuration built into its app is asked for by that, not as a saved file.
const entryOf=(files,name)=>files.find(f=>f.name===name)||configFile(name);
const QUIET=what=>`The robot ${what}. Check that the robot is on and connected, then try again.`;
// What Torque was doing when it asked the robot command, for a message a student reads.
function stepOf(command,extra){let name='';try{name=JSON.parse(extra)?.name||'';}catch{}
  return {CMD_REQUEST_CONFIGURATIONS:'while Torque read its list of configurations',CMD_REQUEST_PARTICULAR_CONFIGURATION:`while Torque read the configuration${name?` “${name}”`:''}`,
    CMD_SCAN:'while it scanned for hubs',CMD_DISCOVER_LYNX_MODULES:'while it listed the hubs on one of its USB ports'}[command]||'in time';}
// The saved configurations (RobotConfigFile entries) and the active one's name.
async function configurations({ask,until},timeout){
  const list=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS').catch(()=>{throw Error(QUIET('did not send its list of configurations'));})),files=Array.isArray(list)?list.filter(c=>c&&typeof c.name==='string'):[];
  // On connecting the station asks for the op modes and the active configuration.
  const active=(await until(s=>s.activeConfig,timeout,'The robot did not say which configuration is active.')).activeConfig.name;
  return {files,active};
}
// The Robot Controller's own details from its web server (/js/rcInfo.json); null when it cannot be read.
async function rcInfo(carrier,{timeout=4000}={}){
  try{const r=await carrier.http('GET','/js/rcInfo.json',undefined,{timeout}),info=r.status===200?JSON.parse(r.text):null;
    return info&&typeof info==='object'?info:null;}catch{return null;}
}
// The hubs the Robot Controller's web server lists (revHubNamesAndVersions); none when it cannot be read.
async function rcHubs(carrier){const hubs=(await rcInfo(carrier))?.revHubNamesAndVersions;return Array.isArray(hubs)?hubs:[];}
const rcDeviceName=async carrier=>{const name=(await rcInfo(carrier))?.deviceName;return typeof name==='string'&&name?name:null;};
// Every hub on the robot right now, from the robot itself: no configuration read, nothing started, nothing changed.
// Configure Robot's Scan, exactly: what answers on the wire now. A hub the robot has open but that does not answer is not
// counted; its web server only corrects a product number the scan failed to read.
// live: the web server's list when already read. onProgress({portals, others}): after each answer, to show it at once.
const scanDevices=(carrier,{timeout=8000,socket=null,live=null,onProgress}={})=>session(carrier,async link=>{const [scan,open]=await Promise.all([link.ask('CMD_SCAN','',20000),live||rcHubs(carrier)]),portals=[],others=RobotConfig.otherUsb(scan);
  const result=list=>{const found=RobotConfig.withLiveHubs(list,open,{add:false}).filter(p=>p.modules.length);return {portals:RobotConfig.unknownImus(found)?RobotConfig.withImus(found,open):found,others};};
  for(const serial of RobotConfig.lynxSerials(scan)){const i=portals.length;portals.push(await RobotConfig.discover(()=>link.ask('CMD_DISCOVER_LYNX_MODULES',serial,20000),{expect:open.filter(h=>h?.parentSerial===serial).map(h=>h.moduleAddress),onAnswer:p=>{const so=[...portals];so[i]=p;onProgress?.(result(so));}}));}
  return result(portals);},{timeout:Math.max(timeout,8000),socket});
// Saves xml as a new configuration and makes it active (the robot announces it), reads it back, then restarts the robot
// so its hardware map is built from it. A name the robot already has is refused.
// WRITES ON ROBOT, and the restart stops any op mode running.
// replace: a name the robot already has is written over. That name may be one a Driver Hub allows and Torque does not (“Robot v1.2”).
// A save the robot read back right but did not restart after answers restarted:false: it is saved, and used after the next restart.
// base: the file the changes started from, or null for a new one the robot should not have yet. When the robot's file of that name is another
// one (changed on a Driver Hub, or a different robot), nothing is written. One that is already as sent is a save whose answer was lost.
// A list: also the files sent from the same changes before, whose answers were lost, so the robot may have any of them.
// active: the active configuration the student agreed to replace as the active one. Another one than that, or than name, is never replaced unasked.
async function writeConfiguration(carrier,{name,xml,replace=false,base,active}={},{timeout=8000,socket=null,restart=true}={}){
  const badName='A configuration name has letters, digits, spaces, - and _ only (up to 40).';
  if(typeof name!=='string'||!name||name.includes(';')||!replace&&!RobotConfig.validName(name))throw Error(badName);
  // A Robocol command carries at most 64 KB.
  if(typeof xml!=='string'||utf8.encode(xml).length+utf8.encode(name).length>60000)throw Error('That is not a robot configuration the robot can take.');
  const devices=RobotConfig.parse(xml).devices;xml=RobotConfig.sendable(xml);
  const same=list=>list.length===devices.length&&devices.every(d=>list.some(s=>s.name===d.name&&s.tag===d.tag&&s.port===d.port&&s.bus===d.bus));
  return session(carrier,async link=>{
    const {ds,ask,until,sent}=link,{files,active:now}=await configurations(link,timeout),had=files.some(c=>c.name===name);
    if(!RobotConfig.validName(name)&&!files.some(c=>c.name===name))throw Error(badName);
    if(!replace&&files.some(c=>c.name.toLowerCase()===name.toLowerCase()))throw Error(`The robot already has a configuration named “${name}”. Torque never replaces one.`);
    // The robot may have saved it and only its answer was lost, so this does not say the save failed.
    const quiet=`The robot did not answer while saving “${name}”. Your changes are still here. Check that the robot is on and connected, then try again.`;
    // Replacing one the robot has: its file as it was, so a save whose answer was lost is told from one that never arrived.
    const read=(ms,file=configFile(name))=>ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(file),ms),before=had?await read(base===undefined?Math.min(timeout,3000):timeout,entryOf(files,name)).catch(()=>null):null;
    if(base!==undefined){const from=[].concat(base),fresh=from.includes(null);if(had&&before===null)throw Error(quiet);
      if(had?![xml,...from].some(x=>x!==null&&RobotConfig.sameSetup(before,x)):!fresh)throw Error(`“${name}” on the robot is not the one Torque read. It was changed, or this is a different robot. Nothing was written.`);
      if(now!==name&&now!==active&&files.some(c=>c.name===now))throw Error(`“${now}” is the robot’s active configuration now, so nothing was written. Press Check again in Setup → Hubs.`);}
    const lost=await sent(ds.command('CMD_SAVE_CONFIGURATION',`${JSON.stringify(configFile(name))};${xml}`,{retryMs:timeout}),timeout,quiet).then(()=>null,e=>e);
    // No answer to the save: the robot may still have it. It counts as saved only when the robot now sends it back as sent, changed from
    // before. Over one it already had, with no copy from before to compare, the old file could pass for it, so that stays unsaved.
    if(lost){const back=had&&before===null?null:await read().catch(()=>null);if(!back||back===before||!same(RobotConfig.parse(back).devices))throw lost;}
    await until(s=>s.activeConfig?.name===name,15000,`The robot took “${name}” but did not make it active. Your changes are still here. Check that the Robot Controller app is running, then try again.`);
    // Saving over the active configuration can read back the old file for a moment: asked again, as Configure Robot's Save does (ui/ftc/pages.js).
    let saved=[];for(let i=0;i<5;i++){if(i)await delay(300);saved=RobotConfig.parse(await ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(configFile(name))).catch(()=>{throw Error(`The robot did not answer when Torque read “${name}” back after saving. Open it in Setup → Configure to check it was saved.`);})).devices;if(same(saved))break;}
    if(!same(saved))throw Error(`The robot saved “${name}” differently from what was sent. Open it in Setup → Configure to check it, then save again.`);
    const restarted=restart?await link.restart():false;
    return {name,devices:saved.length,restarted};
  },{timeout,socket});
}
// Every configuration the robot keeps, read as Configure Robot lists them: {configurations, active, files: {name: xml}}. deviceName: the robot's name, from its web server, when it says.
// The first 24, and the active one wherever it is listed. That one is asked for twice, and stays in configurations with no file when it cannot be read.
async function readConfigurations(carrier,{timeout=8000,socket=null}={}){
  return session(carrier,async link=>{const {ask}=link,{files,active}=await configurations(link,timeout),out={},listed=files.some(f=>f.name===active);
    const read=async name=>{try{const xml=await ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify(entryOf(files,name)));if(/<Robot\b/.test(xml))out[name]=xml;}catch{}};
    for(const name of new Set([...files.slice(0,24).map(f=>f.name),...(listed?[active]:[])]))await read(name);
    if(listed&&!out[active])await read(active);
    const deviceName=carrier.kind==='usb'?null:await rcDeviceName(carrier);return {source:'wifi',host:carrier.host,configurations:[...Object.keys(out),...(listed&&!out[active]?[active]:[])],active:{name:active},files:out,...(deviceName?{deviceName}:{})};},{timeout,socket});}
// Makes a saved configuration the active one, as the Driver Station's Configure Robot does, then restarts the robot so
// its hardware map is built from it. WRITES ON ROBOT, and the restart stops any op mode running.
async function activateConfiguration(carrier,name,{timeout=8000,socket=null,restart=true}={}){
  return session(carrier,async link=>{const {ds,until,sent}=link,{files}=await configurations(link,timeout);if(!files.some(c=>c.name===name))throw Error(`The robot has no configuration named “${name}”.`);
    await sent(ds.command('CMD_ACTIVATE_CONFIGURATION',JSON.stringify(entryOf(files,name)),{retryMs:timeout}),timeout,QUIET(`did not answer while making “${name}” active`));await until(s=>s.activeConfig?.name===name,15000,QUIET(`did not make “${name}” active`));
    const restarted=restart?await link.restart():false;return {name,restarted};},{timeout,socket});}
// Deletes a saved configuration, as the Driver Station's Configure Robot does. WRITES ON ROBOT.
async function deleteConfiguration(carrier,name,{timeout=8000,socket=null}={}){
  return session(carrier,async link=>{const {ds,ask,sent}=link,{files}=await configurations(link,timeout);if(!files.some(c=>c.name===name))throw Error(`The robot has no configuration named “${name}”.`);
    await sent(ds.command('CMD_DELETE_CONFIGURATION',JSON.stringify(configFile(name)),{retryMs:timeout}),timeout,QUIET(`did not answer while deleting “${name}”`));const left=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS').catch(()=>{throw Error(QUIET(`did not say whether it deleted “${name}”`));}));if(Array.isArray(left)&&left.some(c=>c?.name===name))throw Error(QUIET(`did not delete “${name}”`));return {name};},{timeout,socket});}
// That data really goes both ways with this robot, whichever hub and FTC SDK it has. Each step: {name, ok, detail}.
async function connectionCheck(carrier,{timeout=8000,socket=null}={}){
  return session(carrier,async({ds,ask,tookOver})=>{const robot=ds.state.robot||{},began=Date.now(),list=JSON.parse(await ask('CMD_REQUEST_CONFIGURATIONS')),ms=Date.now()-began,live=await rcHubs(carrier);
    return [...(tookOver?[{name:'USB comes first',ok:true,detail:'A Driver Station on the robot’s Wi-Fi had the robot. Torque restarted the Robot Controller app and took it for the cable; that station now waits its turn.'}]:[]),{name:'Robot Controller app',ok:true,detail:`FTC SDK ${robot.sdk||'unknown'}, Robocol ${robot.robocol??'unknown'}${ds.state.adaptedVersion?' (matched to this robot)':''}`},
      {name:'Data to and from the robot',ok:true,detail:`${Array.isArray(list)?list.length:0} configuration${Array.isArray(list)&&list.length===1?'':'s'} read in ${ms} ms`},
      {name:'Robot web server',ok:live.length>0,detail:live.length?`${live.length} hub${live.length===1?'':'s'} open`:'Did not answer. Hubs, sending code and logs may not work until the robot restarts.'}];},{timeout,socket});}
// Blocks' hardware names: "frontleftAsDcMotor" is the device "frontleft" as a DcMotor (hub modules left out).
function blocksHardware(js){const m=/allHardwareIdentifiers\s*=\s*\[([^\]]*)\]/.exec(String(js||''));if(!m)return [];
  return [...m[1].matchAll(/'((?:\\.|[^'\\])*)'/g)].map(x=>x[1].replace(/\\(.)/g,'$1')).map(id=>{const i=id.lastIndexOf('As');return i>0?{identifier:id,name:id.slice(0,i),type:id.slice(i+2)}:null;}).filter(x=>x&&!/^(REVModule|ServoController|VoltageSensor|MotorController|LynxModule)$/.test(x.type));}

// ---- HTTP over a byte stream (an ADB socket to the hub's port 8080), one request a connection
// The same request the desktop sends: the robot's server hangs up on a kept-alive one, and on some pages without a User-Agent.
function httpRequest(method,path,body){const data=body===undefined||body===null?null:utf8.encode(String(body));
  const head=utf8.encode(`${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1:8080\r\nConnection: close\r\nUser-Agent: Deck Driver Station\r\n${data?`Content-Type: application/x-www-form-urlencoded; charset=UTF-8\r\nContent-Length: ${data.length}\r\n`:''}\r\n`);
  if(!data)return head;const out=new Uint8Array(head.length+data.length);out.set(head);out.set(data,head.length);return out;}
// A whole reply, read to the end of the stream: {status, headers, text}. A reply cut off part way is no reply (a cut-off copy of a
// team's file must never be kept as its backup), so a missing header end, a short body or an unfinished chunked one throws.
const cut=()=>Object.assign(Error('The robot stopped answering part way through. Check the connection, then try again.'),{code:'ECONNRESET'});
function httpParse(bytes){let end=-1;for(let i=0;i+3<bytes.length;i++)if(bytes[i]===13&&bytes[i+1]===10&&bytes[i+2]===13&&bytes[i+3]===10){end=i;break;}
  if(end<0)throw cut();
  const lines=new TextDecoder('latin1').decode(bytes.subarray(0,end)).split('\r\n'),status=Number(/^HTTP\/\d(?:\.\d)? (\d{3})/.exec(lines[0])?.[1]);if(!status)throw cut();
  const headers={};for(const l of lines.slice(1)){const i=l.indexOf(':');if(i>0)headers[l.slice(0,i).trim().toLowerCase()]=l.slice(i+1).trim();}
  let body=bytes.subarray(end+4);
  if(/\bchunked\b/i.test(headers['transfer-encoding']||'')){const parts=[];let at=0,size=0;
    for(;;){const nl=body.indexOf(10,at);if(nl<0)throw cut();size=parseInt(new TextDecoder().decode(body.subarray(at,nl)),16);if(!(size>=0))throw cut();at=nl+1;
      if(!size)break;if(at+size>body.length)throw cut();parts.push(body.subarray(at,at+size));at+=size+2;}
    body=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){body.set(p,o);o+=p.length;}}
  else if(headers['content-length']!==undefined){const length=Number(headers['content-length']);if(!(length>=0)||body.length<length)throw cut();body=body.subarray(0,length);}
  return {status,headers,text:new TextDecoder().decode(body)};}

// ---- Robocol over the USB relay's TCP link: each packet is a 2-byte big-endian length, then the packet (DeckUsbRelay.java)
function frame(packet){if(packet.length>65535)throw RangeError('A Robocol packet is at most 65535 bytes.');const out=new Uint8Array(packet.length+2);out[0]=packet.length>>8;out[1]=packet.length&255;out.set(packet,2);return out;}
// [whole packets, the bytes left over for the next read].
function unframe(bytes){const packets=[];let i=0;
  while(i+2<=bytes.length){const n=bytes[i]<<8|bytes[i+1];if(i+2+n>bytes.length)break;packets.push(bytes.subarray(i+2,i+2+n));i+=2+n;}
  return [packets,bytes.subarray(i)];}

return {session,configurations,rcInfo,rcHubs,scanDevices,writeConfiguration,readConfigurations,activateConfiguration,deleteConfiguration,connectionCheck,blocksHardware,httpRequest,httpParse,frame,unframe};
});
