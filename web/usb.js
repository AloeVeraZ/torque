// The Control Hub over this browser's USB cable (WebUSB through Tango), as the carrier ui/ftc/robot-wire.js drives.
// devices() never opens a hub. open() runs from Connect USB, and from Setup's own reads once a hub this site may use is plugged in. One tab holds the hub at a time (the torque-usb Web Lock).
import {Adb,AdbDaemonTransport} from '@yume-chan/adb';
import {AdbDaemonWebUsbDeviceManager} from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import Wire from '../ui/ftc/robot-wire.js';
import relayDex from '../src/usb-relay/classes.dex';
import {iosRobot} from './capabilities.js';

const RELAY_REMOTE='/data/local/tmp/deck-usb-relay.dex',RELAY_PORT=20885; // as src/robot-link.cjs
const fail=(code,message)=>Object.assign(Error(message),{code});
const BUSY='Another program has the Control Hub\'s USB connection. Quit desktop Torque, REV Hardware Client and Android Studio, run adb kill-server in a terminal, then try again.';
// Windows refuses the claim the same way when the hub's ADB interface has no WinUSB driver (Google's USB Driver is one), so there it says both.
const BUSY_WINDOWS='Windows won’t let Chrome use the Control Hub. Quit desktop Torque, REV Hardware Client and Android Studio, and run adb kill-server in a terminal. If the terminal does not know adb, restart this computer instead. If that doesn’t help, the Control Hub may need Google’s USB driver: install it from Android Studio’s SDK Manager (Google USB Driver), then unplug the hub, plug it back in, and try again.';
const windows=()=>/Windows/.test(globalThis.navigator?.userAgentData?.platform||globalThis.navigator?.userAgent||'');
const OTHER_TAB='Another Torque tab has the Control Hub. Close that tab, then try again.';
const STUCK='The Control Hub didn\'t answer over USB. Unplug the USB-C cable from the Control Hub, plug it back in, then try again. If it still doesn\'t answer, turn the robot off and on again.';
const OPEN_FAILED='Torque couldn\'t open the Control Hub over USB. Unplug the USB-C cable from the Control Hub, plug it back in, then try again.';
const GONE='The Control Hub disconnected. Plug it back in with USB-C, then try again.';
const LOST='The Control Hub\'s USB link dropped. Torque connects again by itself. If it doesn\'t, unplug the USB-C cable from the Control Hub and plug it back in.';
// A site policy that blocks USB makes navigator.usb throw: then this browser has no USB here, and the rest of the website still loads.
let manager;try{manager=AdbDaemonWebUsbDeviceManager.BROWSER;}catch{}
// REV Control Hub v1.0 is a Rockchip ADB device. Other Android devices are left alone.
const isControlHub=d=>/\bControl Hub\b/i.test(d?.productName||'')&&((d.vendorId===0x2207&&d.productId===0x0011)||/\bREV Robotics\b/i.test(d.manufacturerName||''));
const within=(promise,ms,message)=>{let t;return Promise.race([promise,new Promise((_,no)=>{t=setTimeout(()=>no(Error(message)),Math.max(0,ms));})]).finally(()=>clearTimeout(t));};
const join=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
// Stations on the hub's relay port 20885 (:5195), connected (01) or queued in the handshake (03), as relayStations in src/robot-link.cjs.
const relayStations=table=>String(table).split(/\r?\n/).filter(l=>/^\s*\d+:\s+[0-9A-F]+:5195\s+[0-9A-F]+:[0-9A-F]{4}\s+0[13]\s/i.test(l)).length;
let hub=null,opening=null,dropped=Promise.resolve(),leaving=false,leftAt=0,hushUntil=0;
// Live hub events: plugged, unplugged, opened, dropped. A listener that throws never breaks the USB link.
const watchers=new Set(),emit=why=>{for(const fn of watchers)try{fn({why});}catch{}};
const onChange=fn=>{watchers.add(fn);return()=>watchers.delete(fn);};
const hushed=()=>Date.now()<hushUntil;
// Run as the page goes away (pagehide), before the hush: a STOP sent here, in this turn, still goes out. Not on beforeunload, whose
// Leave site prompt can end with Stay.
const leavers=new Set(),onLeave=fn=>{leavers.add(fn);return()=>leavers.delete(fn);},left=()=>{for(const fn of leavers)try{fn();}catch{}};

async function devices(){return manager?(await manager.getDevices()).filter(d=>isControlHub(d.raw)).map(d=>({serial:d.serial,name:d.raw.productName})):[];}
// The browser's device picker; it needs a press. Returns the serial, or null when nothing was picked.
async function choose(){if(!manager)throw fail('unsupported',iosRobot()||'This browser can\'t use USB devices. Open Torque in Google Chrome or Microsoft Edge.');return (await manager.requestDevice({filters:[{vendorId:0x2207,productId:0x0011}]}))?.serial??null;}
// Two presses at once share one open; opening another hub first lets go of this one.
// While Torque is letting go to reload itself, an open still shares the hub but never cancels the let-go.
// Only a deliberate action requests a handoff. Background detection never
// competes for ownership. Web Locks remains the authority across all tabs.
let canYield=()=>false,quietUntil=0,handoff;
try{if(manager&&typeof BroadcastChannel==='function'){
  handoff=new BroadcastChannel('torque-usb-handoff');
  handoff.onmessage=({data})=>{
    if(!hub||data!==hub.serial||hub.work||opening||leaving)return;
    // The runtime may first close an idle station. Its socket must finish
    // closing before a subsequent request can release the device.
    if(!canYield()||!hub||hub.busy)return;
    quietUntil=Date.now()+4000;
    drop(hub,true);
  };
}}catch{}
function open(serial,pressed=false){if(hub?.serial===serial){hub.closing=leaving;return Promise.resolve(hub.carrier);}
  // A click during a background open upgrades that same attempt to a user request.
  if(opening?.serial===serial){opening.closing=leaving;opening.pressed||=pressed;return opening.ready;}
  // A new open would be cut off mid-hello by the reload: refuse it until the page has reloaded (or the reload didn't happen).
  if(leaving)return Promise.reject(fail('leaving','Torque is reloading the page.'));
  // A let-go asked for while it opens is a flag, so a later open of the same hub cancels it.
  if(!pressed&&Date.now()<quietUntil)return Promise.reject(fail('tab',OTHER_TAB));
  const o={serial,pressed};o.ready=connect(o,opening?.ready).then(c=>{if(o.closing)close();return c;}).finally(()=>{if(opening===o)opening=null;});opening=o;return o.ready;}

// Before the ADB hello, both ends of the cable are brought in step (worked out on a Control Hub with Chrome on a Mac, 2026-12-22).
// USB numbers its packets 0 and 1 in turn. macOS starts over at every open, while the hub counts on and does not start over for
// clearHalt either, so at every other open or so the first packet each way was dropped as a repeat, and the hub seemed dead.
// To the hub: an empty packet goes first. Dropped or not, both ends agree after it, and the hub's ADB ignores an empty packet.
// From the hub: a hello is said again until its whole answer comes. Each has a mark of its own (the size it asks for, which the answer
// repeats), so what the hub still had to say to an earlier page is read away and never taken for the answer. It is read all the
// while: a hub waiting to be heard takes nothing in.
// It runs before device.connect(), which begins to read by itself; no read of this is left waiting then.
const adbOf=raw=>raw.configuration.interfaces.find(i=>i.alternate.interfaceClass===255&&i.alternate.interfaceSubclass===66);
async function inStep(raw,ms){
  const at=way=>adbOf(raw).alternate.endpoints.find(e=>e.direction===way).endpointNumber;
  const CNXN=0x4e584e43,body=new TextEncoder().encode('host::\0'),end=Date.now()+ms,write=bytes=>raw.transferOut(at('out'),bytes);
  let mark=4095,mine=false;
  const answer=(async()=>{for(;;){const {data}=await raw.transferIn(at('in'),16384);if(mine&&data.byteLength)return;
    mine||=data.byteLength===24&&data.getUint32(0,true)===CNXN&&data.getUint32(8,true)===mark;}})();answer.catch(()=>{});
  await write(new Uint8Array(0));
  while(!mine){if(Date.now()>end)throw Error(STUCK);
    const head=new DataView(new ArrayBuffer(24));[CNXN,0x01000000,++mark,body.length,body.reduce((a,b)=>a+b,0),~CNXN>>>0].forEach((v,i)=>head.setUint32(i*4,v,true));
    await write(head.buffer);await write(body);await Promise.race([answer,new Promise(ok=>setTimeout(ok,200))]);}
  await answer;
}
async function connect(request,before){
  const {serial}=request;
  // Another hub still opening holds the lock: it opens or fails first, then is let go of like any other.
  if(before)await before.catch(()=>{});
  // A drop still closing the USB device would close it under this new connection: wait for it.
  if(hub)drop(hub);await dropped;
  const find=async()=>manager&&(await manager.getDevices()).find(d=>d.serial===serial&&isControlHub(d.raw));
  let device=await find();
  if(!device)throw fail('missing','Torque can\'t see that Control Hub. Plug it in with USB-C, then try again.');
  let release,auth;
  const claim=()=>new Promise((ok,no)=>navigator.locks.request('torque-usb',{ifAvailable:true},lock=>{
    ok(!!lock);return lock&&new Promise(r=>{release=r;});
  }).catch(no));
  if(!await claim()){
    if(!request.pressed||!handoff)throw fail('tab',OTHER_TAB);
    // Give an idle owner time to close ADB and its interface. An active
    // owner can decline throughout. Never force the lock or retry a write.
    for(let i=0;i<25;i++){
      if(i%5===0)handoff.postMessage(serial);
      await new Promise(r=>setTimeout(r,100));
      if(leaving)throw fail('leaving','Torque is reloading the page.');
      if(await claim())break;
    }
    if(!release)throw fail('tab','Another Torque tab is using this Control Hub. Wait for its work to finish or stop its session, then try again.');
  }
  const h={serial,device,release,relay:null,starting:null,busy:0,work:0,closing:false,cuts:new Set()};
  const credentialStore=new AdbWebCredentialStore('Torque');
  // Chrome or ADB can still be releasing the interface when the picker closes.
  // Hold our tab lock, close each failed handle and retry only the USB claim,
  // before sending any packets. Passive reads never wait for another program.
  let retries=0,until=0;
  const hello=async ms=>{const {raw}=device;
    for(;;){
      try{await raw.open();if(!raw.configuration)await raw.selectConfiguration(raw.configurations[0].configurationValue);await raw.claimInterface(adbOf(raw).interfaceNumber);break;}
      catch(e){
        if(e?.name==='NotFoundError')throw fail('disconnected',GONE);
        // On Windows a refused claim can also be a SecurityError.
        if(!['SecurityError','NetworkError'].includes(e?.name))throw e;
        const busy=fail('busy',windows()?BUSY_WINDOWS:BUSY);
        until||=Date.now()+2500;
        if(!request.pressed||request.closing||retries++>=10||Date.now()>=until)throw busy;
        try{await within(raw.close(),1000,'');}catch{throw busy;}
        await new Promise(r=>setTimeout(r,250));
        if(leaving||hushed())throw fail('leaving','Torque is reloading the page.');
        if(request.closing)throw busy;
        if((await find())?.raw!==raw)throw fail('disconnected',GONE);
      }
    }
    await within(inStep(raw,ms),ms,STUCK);const connection=await device.connect();
    auth=AdbDaemonTransport.authenticate({serial,connection,credentialStore});return within(auth,ms,STUCK);};
  try{let transport;
    try{transport=await hello(4000);}
    catch(e){if(e.message!==STUCK)throw e;
      // A session cut off mid-write (a closed tab, a page letting go, a dropped cable) leaves the hub waiting on the rest of a packet,
      // and it swallows every hello after that until a USB reset (proven on a Control Hub, 2026-12-18). Reset it and say hello again.
      auth?.then(t=>t.close(),()=>{});auth=null;
      // Chrome can't reset a USB device on Windows (usb_device_handle_win.cc), so there reset() rejects and only a replug clears the hub.
      let reset=true;try{await within(device.raw.reset(),5000,'');}catch{reset=false;}try{await within(device.raw.close(),1000,'');}catch{}
      // The reset may bring the hub back as a new device: find it again.
      for(let i=0;i<20&&!(device=await find());i++)await new Promise(r=>setTimeout(r,250));
      if(!device)throw fail('disconnected',GONE);
      h.device=device;transport=await hello(reset?15000:4000);}
    h.adb=new Adb(transport);}
  catch(e){auth?.then(t=>t.close(),()=>{});try{await within(device?.raw.close(),1000,'');}catch{}release();throw typeof e?.code==='string'?e:e?.message===STUCK?fail('unanswered',STUCK):fail('usb',OPEN_FAILED);}
  // The ADB link ending without a USB disconnect (or while this was still opening) drops the hub too, so the next press starts clean.
  const ended=()=>{h.gone=true;if(hub===h)drop(h);};h.adb.disconnected.then(ended,ended);
  const adb=()=>{if(hub!==h)throw fail('disconnected',GONE);return h.adb;};
  // A failed call on the hub: a WebUSB error, or any error once the hub has gone, means the link dropped. Chrome's own words never
  // reach a student. The ADB link ending shows a moment after the failed call returns, so a plain error waits for it.
  // DOMException has a numeric .code of its own: only Torque's word codes pass through.
  const lost=async e=>{if(typeof e?.code==='string')throw e;const usb=!!globalThis.DOMException&&e instanceof DOMException;
    if(!usb&&hub===h&&!h.gone)await new Promise(r=>setTimeout(r,50));
    if(usb||hub!==h||h.gone){drop(h);const there=await manager.getDevices().then(l=>l.some(d=>d.raw===h.device.raw),()=>true);
      throw fail('disconnected',there?LOST:GONE);}throw e;};
  // Tango never answers a socket asked for as the link ends: what waits on one fails when drop() lets go of the hub.
  const live=p=>{let cut;return Promise.race([p,new Promise((_,no)=>{cut=()=>no(Error());h.cuts.add(cut);})]).finally(()=>h.cuts.delete(cut));};
  // Work running on the hub: close() waits for it to end, so a write or a Driver Station session is never cut off.
  // h.work counts only calls that send data now (not idle open links), for the Leave site prompt.
  const using=async fn=>{h.busy++;h.work++;try{return await live(fn());}catch(e){await lost(e);}finally{h.work--;idle();}};
  const idle=()=>{if(!--h.busy&&h.closing)drop(h);};
  // A cable pulled while a command runs ends its stream as if it had finished: what came back is then not its answer.
  const shell=cmd=>using(async()=>{const said=await adb().subprocess.noneProtocol.spawnWaitText(cmd);if(hub!==h||h.gone)throw Error();return said;});
  // WRITES ON ROBOT: puts bytes in a file on the hub, a sync packet (64 KB) at a time and never copied whole. onSent hears how many have gone.
  const push=(path,bytes,onSent)=>using(async()=>{const sync=await adb().sync();let at=0;
    try{await sync.write({filename:path,permission:0o644,file:new ReadableStream({pull(c){if(at>=bytes.length)return c.close();
      const from=at;at=Math.min(at+65536,bytes.length);c.enqueue(bytes.subarray(from,at));onSent?.(at);}},{highWaterMark:0})});}finally{await sync.dispose();}});
  // The Robot Controller's web server. One socket per request: it and the ADB forward hang up on kept-alive connections.
  const http=(method,path,body,{timeout=10000}={})=>using(async()=>{
    const socket=await adb().createSocket('tcp:8080').catch(()=>{throw fail('rc','Nothing answered on the robot\'s port 8080. Check the Robot Controller app is running.');});
    try{const w=socket.writable.getWriter();await w.write(Wire.httpRequest(method,path,body));w.releaseLock();
      const reader=socket.readable.getReader();let bytes=new Uint8Array(0);
      for(const end=Date.now()+timeout;;){const {done,value}=await within(reader.read(),end-Date.now(),'The robot\'s web server stopped answering.');if(done)break;bytes=join(bytes,value);}
      return Wire.httpParse(bytes);}
    finally{try{await socket.close();}catch{}}});
  // WRITES ON ROBOT: copies the relay to a temporary file, runs it, and deletes the file once it says ready. A relay already
  // listening on the hub is used as it is. Callers share one start: a second relay could not bind the port.
  const relay=()=>h.starting??=live(startRelay()).catch(e=>{h.starting=null;throw e;});
  // None at all: an update cut between removing the app and installing the new one. A hub still starting can't list its apps.
  const noApp=async()=>!(await shell('pm path com.qualcomm.ftcrobotcontroller')).trim()&&(await shell('getprop sys.boot_completed')).trim()==='1';
  async function startRelay(){
    // The Robot Controller app listens for Driver Stations on UDP 20884 (:5194) at the hub's own address.
    if(!/^\s*\d+:\s+(?![0-9A-F]*0100007F:)[0-9A-F]+:5194 /im.test(await shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null')))
      throw fail('rc',await noApp()?'This Control Hub has no Robot Controller app. Open Drive, open the Driver Station’s menu and press Update Robot Controller.':'The Robot Controller app isn\'t running on the Control Hub. Restart the robot, wait for it to start, then try again.');
    if(/:5195 [0-9A-F:]+ 0A /i.test(await shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null')))return;
    await push(RELAY_REMOTE,relayDex);
    try{const p=await adb().subprocess.noneProtocol.spawn(`CLASSPATH=${RELAY_REMOTE} app_process /system/bin DeckUsbRelay`);
      const reader=p.output.getReader(),decoder=new TextDecoder();let said='';
      try{for(const end=Date.now()+15000;!/ready/.test(said);){const {done,value}=await within(reader.read(),end-Date.now(),'The Control Hub didn\'t start Torque\'s USB relay within 15 seconds.');
        if(done)throw Error(`The Control Hub couldn't run Torque's USB relay. ${said.trim()}`.trim());said+=decoder.decode(value,{stream:true});}}
      catch(e){try{await p.kill();}catch{}throw e;}
      h.relay=p;p.exited.then(()=>{if(h.relay===p){h.relay=null;h.starting=null;}},()=>{});
      (async()=>{try{while(!(await reader.read()).done);}catch{}})(); // keep reading so its output never holds up the cable
    }finally{await adb().rm(RELAY_REMOTE,{force:true}).catch(()=>{});}}
  // A Driver Station link through the relay; its packets can MOVE THE ROBOT. Each packet is framed with a 2-byte length (DeckUsbRelay.java).
  async function robocol(){let socket;try{await relay();
    // A socket that comes after the timeout is closed, or it would hold the relay's one station place.
    const pending=adb().createSocket(`tcp:${RELAY_PORT}`);
    socket=await within(pending,5000,'Torque\'s USB relay didn\'t take the connection.').catch(e=>{pending.then(s=>s.close(),()=>{});h.starting=null;throw e;});}
    catch(e){await lost(e);}
    // The hub counts as in use while this link is open.
    h.busy++;let open=true;const closed=new Set(),done=()=>{if(!open)return;open=false;idle();for(const fn of closed)try{fn();}catch{}};
    const writer=socket.writable.getWriter(),listeners=new Set();let rest=new Uint8Array(0);
    (async()=>{const reader=socket.readable.getReader();try{for(;;){const {done,value}=await reader.read();if(done)break;let packets;[packets,rest]=Wire.unframe(join(rest,value));
      for(const p of packets)for(const fn of listeners)fn(p);}}catch{}done();})();
    return {send:bytes=>{if(!hushed())writer.write(Wire.frame(bytes)).catch(()=>{});},onPacket(fn){listeners.add(fn);return()=>listeners.delete(fn);},
      onClose(fn){if(open)closed.add(fn);else fn();},close:async()=>{try{await socket.close();}catch{}done();}};}
  // A link to one TCP port on the hub, such as Torque Debug's 20886; what is written there can MOVE THE ROBOT.
  async function tcp(port){let socket;try{const pending=adb().createSocket(`tcp:${port}`);
    // A socket that comes after the timeout is closed, so it never holds the port.
    socket=await within(pending,5000,`The robot's port ${port} didn't take the connection.`).catch(e=>{pending.then(s=>s.close(),()=>{});throw e;});}
    // Tango's words when the hub has nothing listening on that port (it answers within milliseconds).
    catch(e){if(e?.message==='Socket open failed'&&hub===h&&!h.gone)throw fail('refused',`Nothing is listening on the robot's port ${port}.`);await lost(e);}
    h.busy++;let open=true;const heard=new Set(),closed=new Set(),done=()=>{if(!open)return;open=false;idle();for(const fn of closed)try{fn();}catch{}};
    const writer=socket.writable.getWriter();
    (async()=>{const reader=socket.readable.getReader();try{for(;;){const {done:end,value}=await reader.read();if(end)break;for(const fn of heard)fn(value);}}catch{}done();})();
    return {write:bytes=>hushed()?Promise.resolve(false):writer.write(bytes).then(()=>true,()=>false),onData(fn){heard.add(fn);return()=>heard.delete(fn);},
      onClose(fn){if(open)closed.add(fn);else fn();},close:async()=>{try{await socket.close();}catch{}done();}};}
  const hooks={crowded:async()=>{try{return relayStations(await shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'))>1;}catch{return false;}},
    // Ends the relay on the hub, whoever started it, and every station on it (stops a process on the robot). The next robocol() starts a new one.
    async restartRelay(){try{await h.relay?.kill();}catch{}h.relay=null;h.starting=null;
      try{await shell('for p in /proc/[0-9]*; do [ ${p#/proc/} != $$ ] && grep -q DeckUsbRelay $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; true');
        for(let i=0;i<20&&/:5195 [0-9A-F:]+ 0A /i.test(await shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'));i++)await new Promise(r=>setTimeout(r,100));}catch{}}};
  h.carrier={kind:'usb',host:'usb',id:'usb:'+serial,serial,http,robocol,tcp,shell,push,hooks,close:()=>hub===h?drop(h):undefined};
  // The cable was pulled while this was opening.
  if(!(await manager.getDevices()).some(d=>d.raw===device.raw)||h.gone){await drop(h);throw fail('disconnected',GONE);}
  hub=h;emit('opened');return h.carrier;
}
// Ends the relay (closing its shell closes its stdin, which stops it) and lets go of the hub and the tab's lock. The lock goes
// first on disconnect. For a handoff the interface closes first so the next tab can claim it.
function drop(h,handover=false){if(hub===h){hub=null;emit('dropped');}return h.dropping??=(dropped=(async()=>{for(const cut of h.cuts)cut();if(!handover)h.release();
  for(const end of [()=>h.relay?.kill(),()=>h.adb?.close(),()=>h.device.raw.close()])try{await within(Promise.resolve().then(end),1000,'');}catch{}
  if(handover)h.release();})());}
// Setup, Calibrate and Export are all closed: let go of the hub so desktop Torque, REV Hardware Client and adb can use it.
// Work still running on it (a configuration write, a Driver Station session) finishes first; the hub closes when it ends.
function close(){const h=hub;
  // Still opening: let go once it has opened.
  if(!h&&opening){opening.closing=true;return true;}
  if(!h)return false;if(h.busy)h.closing=true;else drop(h);return true;}
// The cable was pulled: everything kept for that hub goes with it, so plugging it back in starts clean.
if(manager){navigator.usb.addEventListener('disconnect',e=>{if(hub&&e.device===hub.device.raw)drop(hub);if(isControlHub(e.device))emit('unplugged');});
  navigator.usb.addEventListener('connect',e=>{if(isControlHub(e.device))emit('plugged');});}

// Lets go of the hub before Torque reloads itself: work on it finishes (at most ms), then ADB closes in order, so no packet is cut in half.
async function release(ms=15000){
  leaving=true;const end=Date.now()+ms;
  // If the reload doesn't happen (it failed, or was cancelled), the page keeps its hub as before.
  clearTimeout(leftAt);leftAt=setTimeout(()=>{leaving=false;},ms+5000);
  if(opening){opening.closing=true;await within(opening.ready,ms,'').catch(()=>{});}
  const h=hub;if(h){h.closing=true;if(!h.busy)drop(h);
    while(!h.dropping&&Date.now()<end)await new Promise(r=>setTimeout(r,50));}
  await within(dropped,2500,'').catch(()=>{});}
// Leaving mid-write cuts an ADB packet in half, and the hub ignores every later hello until a USB reset or a replug: ask first.
// Only ask: Stay keeps everything running.
globalThis.addEventListener?.('beforeunload',e=>{if(hub?.work&&!leaving){e.preventDefault();e.returnValue=true;}});
// A page that may be dying starts no new packet on the open links; if the person stays, sending resumes when the 1.5 s are up.
globalThis.addEventListener?.('pagehide',()=>{left();hushUntil=Date.now()+1500;});
export const TorqueUsb={supported:!!manager,devices,choose,open,close,release,onYield:fn=>{canYield=fn;},onChange,onLeave,current:()=>hub?.carrier??null};
globalThis.TorqueUsb=TorqueUsb;
