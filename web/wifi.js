// The Wi-Fi carrier: the same interface as web/usb.js, carried by plain fetch to Torque's helper on the robot
// (src/onbot/TorqueLink.java, routes on the RC's own port 8080). Only simple requests (GET/POST, safelisted or no
// Content-Type) so no CORS preflight is needed; targetAddressSpace asks Chrome's Local Network Access for the hub.
import Wire from '../ui/ftc/robot-wire.js';
const local={targetAddressSpace:'local',cache:'no-store'};
// A robot address: an IP address or a host name, nothing that could change the URL.
const checkHost=host=>{const h=String(host||'').trim();if(!/^[A-Za-z0-9]([A-Za-z0-9-]{0,62}\.)*[A-Za-z0-9-]{1,63}$/.test(h))throw Error('Enter the robot address, such as 192.168.43.1.');return h;};
const base=host=>`http://${checkHost(host)}:8080`;
// Over the helper each Robocol packet is a 2-byte big-endian length, then the packet (as DeckUsbRelay.java).
const frame=Wire.frame,unframe=bytes=>Wire.unframe(bytes)[0];
const join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;};
const missing=()=>"Torque's Wi-Fi link isn't on this robot yet. Plug the Control Hub in with USB-C and press Drive → Connect USB to use it over the cable.";
const unreachable=host=>`Torque could not reach the robot at ${host}. Join the robot's Wi-Fi, and allow Torque to find devices on this network if Chrome asks, then try again.`;
// fetch throws the same TypeError when Chrome's Local Network Access blocks the page as when nothing answers; the permission tells them apart.
const lost=async host=>{
  try{if((await globalThis.navigator?.permissions?.query({name:'local-network-access'}))?.state==='denied')return 'Chrome is blocking Torque from devices on this network. Allow it in the site settings (the icon left of the address), then try again.';}catch{}
  return unreachable(host);
};

// {robot, helper}: helper answers /torque/ping with torque>=1 (TorqueLinkProbe answers torque:0); robot alone means the RC's own server answered (an opaque no-cors reply
// still resolves) but the helper isn't there; neither means nothing answered.
async function ping(host,ms=700){
  const url=base(host);
  try{const r=await fetch(url+'/torque/ping',{...local,signal:AbortSignal.timeout(ms)});if(r.ok)return {robot:true,helper:(await r.json().catch(()=>null))?.torque>=1};}catch{}
  try{await fetch(url+'/js/rcInfo.json',{...local,mode:'no-cors',signal:AbortSignal.timeout(ms)});return {robot:true,helper:false};}catch{return {robot:false,helper:false};}
}

// One station name per robot for this tab: the helper refuses a new name for 3 s after the last poll, and each action opens its own
// session, as the desktop's Driver Station always uses the same port. shortcut: two sessions at once would share the helper's queue.
const stations=new Map();
function open(host){
  host=checkHost(host);const url=base(host);
  // Passes any RC request through the helper, so a POST here can write on the robot (the helper allow-lists the paths).
  async function http(method,path,body,{timeout=8000}={}){
    const init={...local,method,signal:AbortSignal.timeout(timeout)};
    if(body!=null){init.body=body;init.headers={'Content-Type':'application/x-www-form-urlencoded'};}
    let r;try{r=await fetch(`${url}/torque/rc?path=${encodeURIComponent(path)}`,init);}
    catch(e){throw Error(e.name==='TimeoutError'?`The robot at ${host} did not answer in time.`:await lost(host));}
    return {status:r.status,text:await r.text()};
  }
  // Long-poll Robocol: each POST carries framed packets out and its reply framed packets in. It carries driving, so it can move the robot.
  async function robocol(){
    if(!stations.has(host))stations.set(host,crypto.randomUUID());
    const at=`${url}/torque/robocol?s=${stations.get(host)}`,listeners=new Set(),stop=new AbortController();
    let out=[],closed=false,sending=false;
    const post=async()=>{
      const body=join(out.map(frame));out=[];
      const r=await fetch(at,{...local,method:'POST',body,signal:AbortSignal.any([stop.signal,AbortSignal.timeout(3000)])});
      if(r.status===409)throw Error((await r.text().catch(()=>'')).trim()||'Another Driver Station is using Torque\'s Wi-Fi link on this robot. Disconnect it, then try again.'); // the helper says why: the USB cable has the robot, or another station does
      if(!r.ok)throw Error(r.status===404?missing(host):unreachable(host));
      for(const p of unframe(new Uint8Array(await r.arrayBuffer())))for(const fn of [...listeners])fn(p);
    };
    // Packets waiting while a send is out go together in the next one, so at most a poll and a send are open at once.
    const flush=async()=>{if(sending||closed)return;sending=true;try{while(out.length&&!closed)await post();}catch{}finally{sending=false;}};
    try{await post();}catch(e){throw e.name==='TypeError'?Error(await lost(host)):e.name==='TimeoutError'?Error(`The robot at ${host} did not answer in time.`):e;}
    (async()=>{let fails=0;while(!closed){try{await post();fails=0;}catch{if(closed||++fails>=3)break;await new Promise(r=>setTimeout(r,100));}}closed=true;})();
    return {
      send(bytes){if(closed)return;out.push(bytes);flush();},
      onPacket(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
      async close(){closed=true;stop.abort();listeners.clear();}
    };
  }
  return {kind:'wifi',host,id:'wifi:'+host,http,robocol};
}

export const TorqueWifi={ping,open,missing};
