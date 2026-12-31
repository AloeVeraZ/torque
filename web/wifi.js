// The Wi-Fi carrier: the same interface as web/usb.js, carried by plain fetch to Torque's helper on the robot
// (src/onbot/TorqueLink.java, routes on the RC's own port 8080). Only simple requests (GET/POST, safelisted or no
// Content-Type) so no CORS preflight is needed; targetAddressSpace asks Chrome's Local Network Access for the hub.
import Wire from '../ui/ftc/robot-wire.js';
import {addressSpace} from './address-space.js';
const local=host=>({targetAddressSpace:addressSpace(host),cache:'no-store'});
// A robot address: an IP address or a host name, nothing that could change the URL.
const checkHost=host=>{const h=String(host||'').trim();if(!/^[A-Za-z0-9]([A-Za-z0-9-]{0,62}\.)*[A-Za-z0-9-]{1,63}$/.test(h))throw Error('Enter the robot address, such as 192.168.43.1.');return h;};
const base=host=>`http://${checkHost(host)}:8080`;
// Over the helper each Robocol packet is a 2-byte big-endian length, then the packet (as DeckUsbRelay.java).
const frame=Wire.frame,unframe=bytes=>Wire.unframe(bytes)[0];
const POST_MAX=60000,KEEP_MAX=8192;
// Parts of at most 4096 bytes (the helper's MAX_DEBUG_BODY), each ending on a whole line: a heartbeat sent beside a write can then
// only land between lines, never inside one (Torque Debug drops a broken line). A single line over 4096 bytes is cut where it must.
const pieces=all=>{const got=[];for(let i=0;i<all.length;){let j=Math.min(all.length,i+4096);if(j<all.length){const nl=all.lastIndexOf(10,j-1);if(nl>=i)j=nl+1;}got.push(all.slice(i,j));i=j;}return got;};
// A Robocol command (type 4) that is a START or an INIT, not the STOP, which INITs the stop op mode. Two bytes of length stand before the op mode's name.
const begins=bytes=>bytes[0]===4&&/CMD_(INIT|RUN)_OP_MODE(?!..\$Stop\$Robot\$$)/s.test(new TextDecoder().decode(bytes));
const hasX=bytes=>/(^|\n)X\n/.test(new TextDecoder().decode(bytes));
const join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;};
// Where this browser has no USB, plugging in only helps in a browser that has it.
// Setup is what puts the link on (read-usb in web/runtime.js); Drive never does.
const HUB_IN='the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on.';
const plugIn=()=>(globalThis.TorqueUsb?.supported===false?'Open Torque in Chrome, Edge or Opera on a computer. There, plug ':'Plug ')+HUB_IN;
const missing=()=>`Torque's Wi-Fi link isn't on this robot yet. ${plugIn()}`;
// The hub's own two addresses are on its own Wi-Fi; any other is one a router gave it, which can change.
const unreachable=host=>`Torque could not reach the robot at ${host}. Check that the robot is switched on`+(['192.168.43.1','192.168.49.1'].includes(host)
  ?', join the robot\'s Wi-Fi, and allow Torque to find devices on this network if your browser asks, then try again.'
  :' and that this computer is on the same Wi-Fi, and allow Torque to find devices on this network if your browser asks. If it still does not answer, the robot may have a new address: plug it in with USB-C and open Setup → Connect → Set up Hub Wi-Fi to see it.');
// An https page reaches an http robot only where Chrome's Local Network Access exists (Chrome, Edge, Opera, Chrome on Android); elsewhere it
// is blocked as mixed content and looks like nothing answered. '' when this page can, else why not. Per protocol, which a page never changes.
const able={};
// Chrome has named the permission both ways; it rejects only when it knows neither.
const permission=async()=>{let last;for(const name of ['local-network-access','local-network'])try{return await globalThis.navigator.permissions.query({name});}catch(e){last=e;}throw last;};
const apple=()=>{const n=globalThis.navigator;return /iPhone|iPad|iPod/.test(n?.userAgent||'')||n?.platform==='MacIntel'&&n?.maxTouchPoints>1;};
const cannot=()=>{const protocol=globalThis.location?.protocol;
  return able[protocol]??=protocol!=='https:'?Promise.resolve(''):Promise.resolve().then(permission)
    .then(()=>'',()=>apple()?'iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.'
      :'This browser can’t reach a robot over Wi-Fi from a website. Open Torque in the latest Chrome, Edge or Opera on a computer, or in Chrome on Android.');};
// fetch throws the same TypeError when Chrome's Local Network Access blocks the page as when nothing answers; the permission tells them apart.
// blocked: why this browser refuses or can't reach a robot, '' when it can.
const blocked=async()=>{
  const why=await cannot();if(why)return why;
  try{if((await permission())?.state==='denied')return 'Your browser is blocking Torque from devices on this network. Allow it in the site settings (the icon left of the address), then try again.';}catch{}
  return '';
};
const lost=async host=>await blocked()||unreachable(host);

// {robot, helper, version}: helper answers /torque/ping with torque>=1, version is that number; robot
// alone means the RC's own server answered (an opaque no-cors reply still resolves) but the helper isn't there; neither means nothing answered.
async function ping(host,ms=700){
  const url=base(host),none={robot:false,helper:false,version:0};
  const ask=async()=>{const r=await fetch(url+'/torque/ping',{...local(host),signal:AbortSignal.timeout(ms)});if(!r.ok)return null;const version=Number((await r.json().catch(()=>null))?.torque)||0;return {robot:true,helper:version>=1,version};};
  let late=false;
  try{const said=await ask();if(said)return said;}catch(e){late=e?.name==='TimeoutError';}
  try{await fetch(url+'/js/rcInfo.json',{...local(host),mode:'no-cors',signal:AbortSignal.timeout(ms)});}catch{return none;}
  // Too late (Allow pressed a moment after Chrome asked, or slow Wi-Fi) is not "no link": asked once more now that the robot answers.
  if(late)try{const said=await ask();if(said)return said;}catch(e){if(e?.name==='TimeoutError')return none;}
  return {robot:true,helper:false,version:0};
}
const oldLink=()=>`Torque's Wi-Fi link on this robot is older than this website. ${plugIn()}`;
// The link's version that /torque/ping answers (src/onbot/TorqueLink.java): web/wifi-link.js replaces an older one over the cable.
export const LINK_VERSION=6;
// A link older than LINK_VERSION still drives, but older links open a connection per request. Over Wi-Fi it can't be updated: the
// Robot Controller app reads the link only when it starts, and Wi-Fi has no way to restart it (nor to see the team's unbuilt code).
const outdated=()=>`Torque's Wi-Fi link on this robot is older than this website, and it can lose the robot during a long tuning. To update it, plug ${HUB_IN}`;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Until busy() is false (a STOP on its way), 1 s at most, so closing a link never aborts its own STOP.
const drained=async busy=>{for(const end=Date.now()+1000;busy()&&Date.now()<end;)await sleep(20);};
// The page going away: what each open link still has to send is posted at once, with keepalive, beside any post still out, and so is
// anything sent after. shortcut: such a post can overtake one still out; fine for Torque Debug's whole lines, but a START still out can land
// after its STOP, and with the page gone only the robot's own stop, 2 s after it last heard this station, ends it.
let leaving=false;const rushes=new Set();
globalThis.addEventListener?.('pagehide',()=>{leaving=true;for(const fn of rushes)fn();});
globalThis.addEventListener?.('pageshow',()=>{leaving=false;});
// One tab drives a robot over Wi-Fi at a time (a Web Lock a host, as web/usb.js holds the cable): a duplicated tab copies this tab's
// station name, so it would join as the same Driver Station. Held while any of this tab's links to the host is open.
const OTHER_TAB='Another Torque tab is connected to this robot. Close that tab, then try again.';
const claims=new Map();
function claim(host){let h=claims.get(host);
  if(!h||h.gone){const before=h?.done;h={n:0,gone:false};const me=h;claims.set(host,h);
    // A lock let go a moment ago is still held until its request settles: wait for it, or this tab would refuse itself.
    h.got=Promise.resolve(before).catch(()=>{}).then(()=>!globalThis.navigator?.locks||new Promise(ok=>{
      me.done=navigator.locks.request('torque-wifi:'+host,{ifAvailable:true},lock=>{ok(!!lock);return lock&&new Promise(r=>{me.release=r;});});}));}
  const me=h;me.n++;let once=false;const free=()=>{if(once)return;once=true;if(--me.n)return;me.gone=true;me.release?.();};
  return me.got.then(ok=>{if(!ok){free();throw Object.assign(Error(OTHER_TAB),{code:'tab'});}return free;});}

// One station name per robot for this tab, kept over a reload: the helper refuses a new name for 3 s after the last poll, and each
// action opens its own session, as the desktop's Driver Station always uses the same port. A duplicated tab copies sessionStorage,
// so the name too: claim() keeps it from joining. shortcut: two sessions at once in one tab share the helper's queue.
const stations=new Map();
const station=host=>{if(!stations.has(host)){const key='torque-wifi-station:'+host;let id=crypto.randomUUID();
  try{const kept=sessionStorage.getItem(key);if(kept)id=kept;else sessionStorage.setItem(key,id);}catch{}stations.set(host,id);}return stations.get(host);};
// Each tcp() link is a new, higher number (c=), so the helper never hands one link's bytes to the next. From the clock each time, so a
// reloaded tab, or a copy of this one (the same station too), goes above the other's numbers, which the helper refuses.
let conns=Date.now();
function open(host){
  host=checkHost(host);const url=base(host);
  // Passes any RC request through the helper, so a POST here can write on the robot (the helper allow-lists the paths).
  async function http(method,path,body,{timeout=8000}={}){
    const init={...local(host),method,signal:AbortSignal.timeout(timeout)};
    if(body!=null){init.body=body;init.headers={'Content-Type':'application/x-www-form-urlencoded'};}
    // The body too: Wi-Fi can go halfway through an answer.
    try{const r=await fetch(`${url}/torque/rc?path=${encodeURIComponent(path)}`,init);return {status:r.status,text:await r.text()};}
    catch(e){throw Object.assign(Error(await lost(host)),e.name==='TimeoutError'?{code:'timeout'}:e.name==='TypeError'?{code:'lost'}:{});}
  }
  // Long-poll Robocol: each POST carries framed packets out and its reply framed packets in. It carries driving, so it can move the robot.
  let debugLinks=0;
  async function robocol(){
    const at=`${url}/torque/robocol?s=${station(host)}`,listeners=new Set(),ends=new Set(),stop=new AbortController();
    const free=await claim(host);
    let out=[],closed=false,sending=false,carrying=0;
    // why: the helper's last word when the link ended by itself (its 409: the cable or another station has the robot).
    const end=why=>{closed=true;stop.abort();listeners.clear();for(const fn of [...ends])fn(why);ends.clear();rushes.delete(rush);free();};
    // How many packets wait. A START or INIT that waited behind a stalled request is left out: the station sends one it still wants again
    // every 200 ms, so an old copy is one it may have given up, and would start the robot with nobody pressing anything.
    const waiting=()=>(out=out.filter(p=>performance.now()-p.at<500||!begins(p.bytes))).length;
    // One POST carries at most POST_MAX bytes of frames (the helper refuses a longer body, TorqueLink MAX_PACKETS); the rest
    // waits for the next. A large command, as a configuration being saved, that the robot is slow to answer is sent again every
    // 200 ms (ui/ftc/robocol.js), and its copies joined into one body were refused together.
    const take=()=>{let n=0,i=0;const all=waiting();while(i<all&&(!i||n+out[i].bytes.length+2<=POST_MAX))n+=out[i++].bytes.length+2;return join(out.splice(0,i).map(p=>frame(p.bytes)));};
    const rush=()=>{while(!closed&&waiting()){const body=take();fetch(at,{...local(host),method:'POST',body,keepalive:body.length<=KEEP_MAX}).catch(()=>{});}};
    const post=async(initial=false)=>{
      const body=take();
      // The helper holds polls for 200 ms. If both requests hang for 3 s the RC drops the
      // station after 2 s. Free a slot early for fresh traffic, only on empty polls and
      // heartbeat-only batches. Never replay a timed-out packet or shorten a command.
      let timeout=3000;
      if(!initial){
        let i=0;
        while(i<body.length&&body[i+2]===1)i+=2+(body[i]<<8|body[i+1]);
        if(i===body.length)timeout=600;
      }
      // keepalive: a Driver Station STOP written as the tab closes still leaves. Only for a small body: Chrome refuses
      // keepalive bodies over 64 KB in flight together, and a large one would take a STOP's place.
      let r;if(body.length)carrying++;
      try{r=await fetch(at,{...local(host),method:'POST',body,keepalive:body.length<=KEEP_MAX,signal:AbortSignal.any([stop.signal,AbortSignal.timeout(timeout)])});}finally{if(body.length)carrying--;}
      if(r.status===409)throw Object.assign(Error((await r.text().catch(()=>'')).trim()||'Another Driver Station is using Torque\'s Wi-Fi link on this robot.'),{code:'held'}); // the helper says why: the USB cable has the robot, or another station does
      if(!r.ok)throw r.status===404?Error(missing()):Object.assign(Error(unreachable(host)),{code:'lost'});
      for(const p of unframe(new Uint8Array(await r.arrayBuffer())))for(const fn of [...listeners])fn(p);
    };
    // Packets waiting while a send is out go together in the next one, so at most a poll and a send are open at once.
    const flush=async()=>{if(sending||closed)return;sending=true;try{while(waiting()&&!closed)await post();}catch{}finally{sending=false;}};
    // The browser's own words for a robot that did not answer; it says nothing a student can use.
    const silent=e=>['TypeError','TimeoutError'].includes(e?.name);
    // code 'lost': simply no answer, which web/station.js tells from a reason worth showing.
    try{await post(true);}catch(e){free();if(!silent(e))throw e;const why=await blocked();throw why?Error(why):Object.assign(Error(unreachable(host)),{code:'lost'});}
    rushes.add(rush);
    // Every reply closes a TCP connection on Link v5. During Debug the station
    // already drains incoming packets with each heartbeat. Pace only the extra
    // empty reads. Sends (including STOP) still flush immediately.
    (async()=>{let fails=0,why;while(!closed){try{
      const began=performance.now();
      await post();fails=0;
      if(debugLinks&&!closed)await sleep(Math.max(0,120-(performance.now()-began)));
    }catch(e){why=silent(e)?undefined:e?.message;if(closed||++fails>=3)break;await sleep(100);}}if(!closed)end(why);})();
    return {
      send(bytes){if(closed)return;out.push({bytes,at:performance.now()});if(leaving)rush();else flush();},
      onPacket(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
      onClose(fn){if(closed)fn();else ends.add(fn);},
      // The STOP goes now, not behind a long-poll; a START still out can land after it, which ui/ftc/robocol.js (stopLate) stops again while the link is open.
      async close(){rush();await drained(()=>!closed&&carrying);end();}
    };
  }
  // Torque Debug's port through the helper's /torque/debug, the same shape as web/usb.js tcp. THIS CAN MOVE THE ROBOT: Torque Debug runs
  // motors and servos on what is written. The helper never writes by itself, so when this stops, the op mode's watchdog stops every output.
  async function tcp(port){
    if(port!==20886)throw Error('Over Wi-Fi Torque can only reach Torque Debug, on port 20886.');
    const free=await claim(host);
    const at=`${url}/torque/debug?s=${station(host)}&c=${conns=Math.max(conns+1,Date.now())}`,heard=new Set(),ends=new Set(),stop=new AbortController();
    let out=[],early=[],closed=false,sending=false,fails=0,writing=null;
    const end=()=>{if(closed)return;closed=true;debugLinks--;stop.abort();heard.clear();for(const fn of [...ends])fn();ends.clear();rushes.delete(rush);free();};
    // As the page goes: what is waiting leaves at once. A write still out may reach the helper after it, so a STOP among it is sent
    // once more when that write has answered: X always lands last, and should the page be gone first, the hub's 300 ms watchdog ends it.
    const rush=()=>{if(closed||!out.length)return;const all=join(out);out=[];const send=body=>fetch(at,{...local(host),method:'POST',body,keepalive:true}).catch(()=>{});
      for(const piece of pieces(all))send(piece);
      if(writing&&/(^|\n)X\n/.test(new TextDecoder().decode(all)))writing.catch(()=>{}).then(()=>send(new TextEncoder().encode('X\n')));};
    // Bytes before anyone listens (the manifest can ride the first answer) wait for the first listener.
    const hand=bytes=>{if(!bytes.length)return;if(!heard.size)early.push(bytes);else for(const fn of [...heard])fn(bytes);};
    let streaming=false,resync=false,partial=null;
    const post=async(body=new Uint8Array(),timeout=3000)=>{
      // Three hung P requests can occupy every heartbeat slot for 3 s.
      // Expire only standalone heartbeats before the 300 ms Hub watchdog.
      // Never time out an actuator command early or replay an old beat.
      const beat=body.length===2&&body[0]===80&&body[1]===10;
      if(beat)timeout=140;
      // A write is keepalive: one still out when the page goes is not cut off before the X that follows it.
      const r=await fetch(at,{...local(host),method:'POST',body,...(beat?{priority:'high'}:body.length?{keepalive:true}:{}),signal:AbortSignal.any([stop.signal,AbortSignal.timeout(timeout)])});
      if(r.status===410){end();throw Error('Torque Debug ended.');}
      if(!r.ok)throw Object.assign(Error((await r.text().catch(()=>'')).trim()),{status:r.status});
      let bytes=new Uint8Array(await r.arrayBuffer());
      if(bytes.length){
        if(resync){
          const nl=bytes.indexOf(10);
          if(nl<0)return;
          bytes=bytes.subarray(nl+1);resync=false;
        }
        // Keep unfinished lines here once the manifest has arrived, so
        // a lost poll can discard a fragment before it reaches the parser.
        if(!streaming&&!bytes.includes(10))return hand(bytes);
        streaming=true;
        if(partial)bytes=join([partial,bytes]);
        const boundary=bytes.lastIndexOf(10)+1;
        partial=boundary===bytes.length?null:bytes.slice(boundary);
        if(partial?.length>1e6){partial=null;resync=true;}
        hand(bytes.subarray(0,boundary));
      }
    };
    let began=Date.now();
    debugLinks++;
    try{await post();}
    catch(e){if(!closed){debugLinks--;free();}
      // An older helper lacks the route and the RC's own answer has no CORS header, so fetch throws as if nothing answered.
      if(e.name==='TypeError'){const p=await ping(host);if(p.helper&&p.version<3)throw Object.assign(Error(oldLink()),{code:'old-link'});throw Error(await lost(host));}
      if(e.name==='TimeoutError')throw Error(await lost(host));
      if(e.status===503)throw Object.assign(Error(e.message||'Torque Debug is not running on this robot.'),{code:'refused'});
      if(e.status===409)throw Error(e.message||"Another Torque is reading this robot's Torque Debug. Close it there, then try again.");
      if(e.status===404||(e.status&&(await ping(host)).version<3))throw Object.assign(Error(oldLink()),{code:'old-link'});
      throw e.status?Error(unreachable(host)):e;
    }
    rushes.add(rush);
    // A helper of version 4 or later answers a write with nothing (only the poll reads), so a heartbeat may go beside a write still out.
    let fast=false,beats=0;ping(host).then(p=>{fast=p.version>=4;});
    // A version 3 helper writes a poll's body to Torque Debug and answers at once with what is waiting, so while a write is out the poll
    // carries the heartbeat: the hub hears one about every 40 ms however slow that write is. Never while a STOP is out or waiting, so a
    // stalled STOP lets the hub go quiet and its watchdog stop the robot.
    const BEATS=/^(P\n)+$/,BEAT=Uint8Array.from([80,10]),beside=()=>!fast&&sending&&!stopping&&!out.some(hasX)?BEAT:undefined;
    // The helper holds a read for up to 200 ms. A single stalled 3 s
    // read used to outlast calibration's 2 s deadline for a timed pulse.
    // Once streaming, retry reads only. Never replay an actuator command.
    // A lost chunk can split a JSON line. Discard both fragments instead
    // of letting two partial sensor reports splice into a valid reading.
    (async()=>{while(!closed){
      // Modern links buffer timestamped samples independently of the poll.
      // Leave v3 at its original cadence since reads also carry its heartbeat.
      await sleep(Math.max(0,(fast&&streaming?80:40)-(Date.now()-began)));if(closed)break;began=Date.now();
      try{await post(beside(),streaming?500:3000);fails=0;}
      catch{
        if(closed||++fails>=4)break;
        if(streaming){partial=null;resync=true;}
        await sleep(150<<(fails-1));
      }
    }end();})();
    // Writes don't wait for the poll: one out at a time, and bytes written meanwhile go together in the next, in order, in parts the
    // helper takes (MAX_DEBUG_BODY). A write that fails ends the link, as over USB: a lost stop is never left unsent while beats go on.
    // Heartbeats alone carry no command, so one that is lost counts as a poll that failed, and the next one goes. While the robot tunes
    // its turns by itself nothing else is written, and one lost request ended the whole tuning's link.
    // stopping: a STOP (X) is out or still to go, so no heartbeat goes beside it: should it stall, the hub hears nothing and its watchdog stops the robot.
    let stopping=false;
    const flush=async()=>{if(sending)return;sending=true;
      try{while(out.length&&!closed){const all=join(out);out=[];let left=all.length;for(const piece of pieces(all)){if(closed)break;stopping=hasX(all.subarray(all.length-left));left-=piece.length;
        try{writing=post(piece);await writing;fails=0;}
        catch(e){
          // Expiring our own short heartbeat deadline frees a socket. It isn't
          // another failed sensor poll. Polls still detect a lost connection.
          const beat=BEATS.test(new TextDecoder().decode(piece));
          if(closed||!beat||(!(piece.length===2&&e.name==='TimeoutError')&&++fails>=4))end();
        }}}}finally{sending=false;writing=null;stopping=false;}};
    return {
      async write(bytes){if(closed)return false;
        // A heartbeat alone (P) waits behind nothing: behind a slow write the hub would hear nothing for 300 ms and stop the robot.
        // It carries no command, so going ahead of queued lines changes nothing they do; at most two are out at once.
        if(fast&&sending&&!leaving&&!stopping&&!out.some(hasX)&&bytes.length===2&&bytes[0]===80&&bytes[1]===10){if(beats<2){beats++;post(bytes).catch(()=>{}).finally(()=>beats--);}return true;}
        out.push(bytes);if(leaving)rush();else flush();return true;},
      onData(fn){heard.add(fn);const was=early;early=[];for(const b of was)fn(b);return ()=>heard.delete(fn);},
      onClose(fn){if(closed)fn();else ends.add(fn);},
      // In order: X goes after a write still out (a motor power sent after the STOP would move the robot), and at once past 1 s.
      async close(){await drained(()=>!closed&&(out.length||sending));rush();end();}
    };
  }
  return {kind:'wifi',host,id:'wifi:'+host,http,robocol,tcp};
}

export const TorqueWifi={ping,open,missing,outdated,linkVersion:LINK_VERSION,cannot,permission,blocked,lost,otherTab:OTHER_TAB};
