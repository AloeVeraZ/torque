// The Control Hub over this browser's USB cable (WebUSB through Tango), as the carrier ui/ftc/robot-wire.js drives.
// devices() never opens a hub. open() runs from Connect USB, and from Setup's own reads once a hub this site may use is plugged in. One tab holds the hub at a time (the torque-usb Web Lock).
import {Adb,AdbDaemonTransport} from '@yume-chan/adb';
import {AdbDaemonWebUsbDevice,AdbDaemonWebUsbDeviceManager} from '@yume-chan/adb-daemon-webusb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import Wire from '../ui/ftc/robot-wire.js';
import relayDex from '../src/usb-relay/classes.dex';

const RELAY_REMOTE='/data/local/tmp/deck-usb-relay.dex',RELAY_PORT=20885; // as src/robot-link.cjs
const fail=(code,message)=>Object.assign(Error(message),{code});
const BUSY='Another program has the Control Hub\'s USB connection. Quit desktop Torque, REV Hardware Client and Android Studio, run adb kill-server in a terminal, then press Connect USB again.';
const OTHER_TAB='Another Torque tab has the Control Hub. Close that tab, then press Connect USB again.';
const STUCK='The Control Hub didn\'t answer over USB, even after Torque reset its USB connection. Unplug the USB-C cable from the Control Hub, plug it back in, then press Connect USB.';
const NO_RESET='The Control Hub didn\'t answer over USB. Unplug the USB-C cable from the Control Hub, plug it back in, then press Connect USB.';
const OPEN_FAILED='Torque couldn\'t open the Control Hub over USB. Unplug the USB-C cable from the Control Hub, plug it back in, then press Connect USB.';
const GONE='The Control Hub disconnected. Plug it back in with USB-C, then press Connect USB.';
// A site policy that blocks USB makes navigator.usb throw: then this browser has no USB here, and the rest of the website still loads.
let manager;try{manager=AdbDaemonWebUsbDeviceManager.BROWSER;}catch{}
// REV Control Hub v1.0 is a Rockchip ADB device. Other Android devices are left alone.
const isControlHub=d=>/\bControl Hub\b/i.test(d?.productName||'')&&((d.vendorId===0x2207&&d.productId===0x0011)||/\bREV Robotics\b/i.test(d.manufacturerName||''));
const within=(promise,ms,message)=>{let t;return Promise.race([promise,new Promise((_,no)=>{t=setTimeout(()=>no(Error(message)),Math.max(0,ms));})]).finally(()=>clearTimeout(t));};
const join=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
// Stations on the hub's relay port 20885 (:5195), connected (01) or queued in the handshake (03), as relayStations in src/robot-link.cjs.
const relayStations=table=>String(table).split(/\r?\n/).filter(l=>/^\s*\d+:\s+[0-9A-F]+:5195\s+[0-9A-F]+:[0-9A-F]{4}\s+0[13]\s/i.test(l)).length;
let hub=null,opening=null,dropped=Promise.resolve(),leaving=false,leftAt=0;

async function devices(){return manager?(await manager.getDevices()).filter(d=>isControlHub(d.raw)).map(d=>({serial:d.serial,name:d.raw.productName})):[];}
// The browser's device picker; it needs a press. Returns the serial, or null when nothing was picked.
async function choose(){if(!manager)throw fail('unsupported','This browser can\'t use USB devices. Open Torque in Google Chrome or Microsoft Edge.');return (await manager.requestDevice({filters:[{vendorId:0x2207,productId:0x0011}]}))?.serial??null;}
// Two presses at once share one open; opening another hub first lets go of this one.
// While Torque is letting go to reload itself, an open still shares the hub but never cancels the let-go.
function open(serial){if(hub?.serial===serial){hub.closing=leaving;return Promise.resolve(hub.carrier);}if(opening?.serial===serial){opening.closing=leaving;return opening.ready;}
  // A new open would be cut off mid-hello by the reload: refuse it until the page has reloaded (or the reload didn't happen).
  if(leaving)return Promise.reject(fail('leaving','Torque is reloading the page.'));
  // A let-go asked for while it opens is a flag, so a later open of the same hub cancels it.
  const o={serial};o.ready=connect(serial).then(c=>{if(o.closing)close();return c;}).finally(()=>{if(opening===o)opening=null;});opening=o;return o.ready;}

async function connect(serial){
  // A drop still closing the USB device would close it under this new connection: wait for it.
  if(hub)drop(hub);await dropped;
  const find=async()=>manager&&(await manager.getDevices()).find(d=>d.serial===serial&&isControlHub(d.raw));
  let device=await find();
  if(!device)throw fail('missing','Torque can\'t see that Control Hub. Plug it in with USB-C, then press Connect USB.');
  let release,auth;
  if(!await new Promise(ok=>navigator.locks.request('torque-usb',{ifAvailable:true},lock=>{ok(!!lock);return lock&&new Promise(r=>{release=r;});})))throw fail('tab',OTHER_TAB);
  const h={serial,device,release,relay:null,starting:null,busy:0,closing:false};
  const credentialStore=new AdbWebCredentialStore('Torque');
  // Claims the hub and says hello. A Control Hub lets anyone in (ro.adb.secure=0) and answers within a second when its link is clear.
  const hello=async ms=>{let connection;try{connection=await device.connect();}catch(e){throw e instanceof AdbDaemonWebUsbDevice.DeviceBusyError?fail('busy',BUSY):e?.name==='NotFoundError'?fail('disconnected',GONE):e;}
    auth=AdbDaemonTransport.authenticate({serial,connection,credentialStore});return within(auth,ms,STUCK);};
  try{let transport;
    try{transport=await hello(4000);}
    catch(e){if(e.message!==STUCK)throw e;
      // A session cut off mid-write (a closed tab, a page letting go, a dropped cable) leaves the hub waiting on the rest of a packet,
      // and it swallows every hello after that until a USB reset (proven on a Control Hub, 2026-12-18). Reset it and say hello again.
      auth.then(t=>t.close(),()=>{});auth=null;
      // Chrome can't reset a USB device on Windows (usb_device_handle_win.cc), so there reset() rejects and only a replug clears the hub.
      let reset=true;try{await within(device.raw.reset(),5000,'');}catch{reset=false;}try{await within(device.raw.close(),1000,'');}catch{}
      // The reset may bring the hub back as a new device: find it again.
      for(let i=0;i<20&&!(device=await find());i++)await new Promise(r=>setTimeout(r,250));
      if(!device)throw fail('disconnected',GONE);
      h.device=device;transport=await hello(reset?15000:4000).catch(e=>{throw e.message===STUCK&&!reset?fail('unanswered',NO_RESET):e;});}
    h.adb=new Adb(transport);}
  catch(e){release();auth?.then(t=>t.close(),()=>{});try{await within(device?.raw.close(),1000,'');}catch{}throw e.code?e:e.message===STUCK?fail('unanswered',STUCK):fail('usb',OPEN_FAILED);}
  // The ADB link ending without a USB disconnect (or while this was still opening) drops the hub too, so the next press starts clean.
  h.adb.disconnected.then(()=>{h.gone=true;if(hub===h)drop(h);},()=>{});
  const adb=()=>{if(hub!==h)throw fail('disconnected',GONE);return h.adb;};
  // Work running on the hub: close() waits for it to end, so a write or a Driver Station session is never cut off.
  const using=async fn=>{h.busy++;try{return await fn();}finally{idle();}};
  const idle=()=>{if(!--h.busy&&h.closing)drop(h);};
  const shell=cmd=>using(()=>adb().subprocess.noneProtocol.spawnWaitText(cmd));
  // WRITES ON ROBOT: puts bytes in a file on the hub.
  const push=(path,bytes)=>using(async()=>{const sync=await adb().sync();
    try{await sync.write({filename:path,permission:0o644,file:new ReadableStream({start(c){c.enqueue(bytes);c.close();}})});}finally{await sync.dispose();}});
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
  const relay=()=>h.starting??=startRelay().catch(e=>{h.starting=null;throw e;});
  async function startRelay(){
    // The Robot Controller app listens for Driver Stations on UDP 20884 (:5194) at the hub's own address.
    if(!/^\s*\d+:\s+(?![0-9A-F]*0100007F:)[0-9A-F]+:5194 /im.test(await shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null')))
      throw fail('rc','The Robot Controller app isn\'t running on the Control Hub. Restart the robot, wait for it to start, then try again.');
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
  async function robocol(){await relay();
    // A socket that comes after the timeout is closed, or it would hold the relay's one station place.
    const pending=adb().createSocket(`tcp:${RELAY_PORT}`);
    const socket=await within(pending,5000,'Torque\'s USB relay didn\'t take the connection.').catch(e=>{pending.then(s=>s.close(),()=>{});h.starting=null;throw e;});
    // The hub counts as in use while this link is open.
    h.busy++;let open=true;const done=()=>{if(open){open=false;idle();}};
    const writer=socket.writable.getWriter(),listeners=new Set();let rest=new Uint8Array(0);
    (async()=>{const reader=socket.readable.getReader();try{for(;;){const {done,value}=await reader.read();if(done)break;let packets;[packets,rest]=Wire.unframe(join(rest,value));
      for(const p of packets)for(const fn of listeners)fn(p);}}catch{}done();})();
    return {send:bytes=>{writer.write(Wire.frame(bytes)).catch(()=>{});},onPacket(fn){listeners.add(fn);return()=>listeners.delete(fn);},close:async()=>{try{await socket.close();}catch{}done();}};}
  const hooks={crowded:async()=>{try{return relayStations(await shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'))>1;}catch{return false;}},
    // Ends the relay on the hub, whoever started it, and every station on it (stops a process on the robot). The next robocol() starts a new one.
    async restartRelay(){try{await h.relay?.kill();}catch{}h.relay=null;h.starting=null;
      try{await shell('for p in /proc/[0-9]*; do [ ${p#/proc/} != $$ ] && grep -q DeckUsbRelay $p/cmdline 2>/dev/null && kill ${p#/proc/}; done; true');
        for(let i=0;i<20&&/:5195 [0-9A-F:]+ 0A /i.test(await shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'));i++)await new Promise(r=>setTimeout(r,100));}catch{}}};
  h.carrier={kind:'usb',host:'usb',id:'usb:'+serial,serial,http,robocol,shell,push,hooks,close:()=>hub===h?drop(h):undefined};
  // The cable was pulled while this was opening.
  if(!(await manager.getDevices()).some(d=>d.raw===device.raw)||h.gone){await drop(h);throw fail('disconnected',GONE);}
  return (hub=h).carrier;
}
// Ends the relay (closing its shell closes its stdin, which stops it) and lets go of the hub and the tab's lock. The lock goes
// first and each close gets a second, so a hub that is already gone can't keep the lock.
function drop(h){if(hub===h)hub=null;return h.dropping??=(dropped=(async()=>{h.release();
  for(const end of [()=>h.relay?.kill(),()=>h.adb?.close(),()=>h.device.raw.close()])try{await within(Promise.resolve().then(end),1000,'');}catch{}})());}
// Setup, Calibrate and Export are all closed: let go of the hub so desktop Torque, REV Hardware Client and adb can use it.
// Work still running on it (a configuration write, a Driver Station session) finishes first; the hub closes when it ends.
function close(){const h=hub;
  // Still opening: let go once it has opened.
  if(!h&&opening){opening.closing=true;return true;}
  if(!h)return false;if(h.busy)h.closing=true;else drop(h);return true;}
// The cable was pulled: everything kept for that hub goes with it, so plugging it back in starts clean.
if(manager)navigator.usb.addEventListener('disconnect',e=>{if(hub&&e.device===hub.device.raw)drop(hub);});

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
globalThis.addEventListener?.('beforeunload',e=>{if(hub?.busy&&!leaving){e.preventDefault();e.returnValue=true;}});
export const TorqueUsb={supported:!!manager,devices,choose,open,close,release,current:()=>hub?.carrier??null};
globalThis.TorqueUsb=TorqueUsb;
