// The renderer uses the same interface as Electron. All persistent data stays on this device.
import {RobotAddresses,normalizeUrl,cleanSsid} from '../src/robot-addresses.cjs';
import * as geometry from '../src/sim-geometry.cjs';
import {createResume} from './resume.js';
import {appearanceItem} from './appearance.js';
import {askSetupName,nameKey,nameProblem} from './robot-names.js';
import {setupNetwork} from './network.js';
import {controllers} from './controllers.js';
import {setupBrowserUI,inspectUSB,offline,programmerButton,usbPending} from './screen.js';
import {TorqueUsb} from './usb.js';
import {TorqueWifi} from './wifi.js';
import Wire from '../ui/ftc/robot-wire.js';
import RobotConfig from '../ui/ftc/robot-config.js';
import {setupHubReset} from './hub-reset-view.js';
import {putWifiLink,idle as robotIdle} from './wifi-link.js';
import {shared,takeBack,letRobotGo,robotHeld} from './takeover.js';
import {station} from './station.js';
import {debugActions} from './debug.js';
import {servoActions} from './servo.js';
import {hubUsbActions} from './hub-usb.js';
import {driverHub} from './driver-hub.js';
import * as own from './own.js';
import {unplug} from './unplug.js';
import {update as updateApp} from './rc-update.js';
import {openReport,aboutText,savedCopy} from './bug-report.js';
import {setupHubWifi} from './hub-wifi-view.js';

const resume=createResume(window.TorqueWorkspace?.id);
const robotStorage=window.TorqueWorkspace?.storage||window.TorqueTemporary?.storage||localStorage;
const read=(key,fallback)=>{try{return JSON.parse(robotStorage.getItem('torque-web:'+key))??fallback;}catch{return fallback;}};
const write=(key,data)=>robotStorage.setItem('torque-web:'+key,JSON.stringify(data));
const app={version:TORQUE_VERSION,channel:'testing'};
const hardware={model:'Web browser',platform:'web',display:{width:screen.width,height:screen.height,scale:devicePixelRatio}};
const network={native:false,connected:false,ssid:''};
class BrowserRobots extends RobotAddresses {
  constructor(){super();this.seen=robotStorage.getItem('torque-web:robots');this.restore();}
  restore(){
    const saved=read('robots',null);
    if(!Array.isArray(saved?.robots)){this.data={version:2,robots:[],lastId:null};return;}
    // A damaged entry is left out and a nameless one gets its address, so the screens still start.
    this.data={...saved,robots:saved.robots.filter(r=>{try{new URL(r.url);return typeof r.id==='string';}catch{return false;}}).map(r=>typeof r.name==='string'&&r.name?r:{...r,name:new URL(r.url).hostname})};}
  save(){
    // Two tabs on one browser library: never write over robots another tab saved since this one read them. This tab keeps
    // its change until it reloads, and says so (web/startup.js), so opening a robot still works.
    if(robotStorage===localStorage&&robotStorage.getItem('torque-web:robots')!==this.seen)
      return this.refused=true,window.TorqueStorageUI?.projectError({error:Object.assign(Error('Another Torque tab changed the robots saved in this browser.'),{name:'TorqueOtherTab'})});
    try{write('robots',this.data);this.seen=robotStorage.getItem('torque-web:robots');}
    catch(e){
      this.restore();
      throw e.name==='QuotaExceededError'?Error('There is no room to save this robot. Free space in this browser or choose a robot folder.'):e;
    }
  }
}
const robots=new BrowserRobots();
let page='drive',onState,notice,awake=false,lock,openProject;
// any: no robot was asked for by name, so Try again looks for any robot again (ui/app.js). A robot on the cable never shows Try again.
const snapshot=()=>({page,network,loading:false,url:'',title:'',error:'',robot:null,any:!askedHost,...drive.state(),linked:drive.linked(),robots:robots.list()});
function render(){keepTabRobot();onState?.(snapshot());}
// A page in a new tab, at its own address from the start: the tab never shows about:blank, and Torque never writes into it.
function openTab(address){
  const url=normalizeUrl(address);
  const tab=window.open(url,'_blank');
  if(!tab){
    const error=Error('Allow pop-ups for Torque to open this page.');
    window.TorqueAccessHelp?.(error,{popup:true,retry:()=>{try{openTab(address);}catch(e){window.toast?.(e.message);}}});
    throw error;
  }
  tab.opener=null;
}
const hostOf=address=>{try{return new URL(normalizeUrl(address)).hostname;}catch{return '';}};
// A robot's address as one key: trimmed, lower case, without brackets or a port, and only an address or a name (checkHost in src/robot-link.cjs).
const robotHost=address=>{const h=String(address??'').trim().toLowerCase().replace(/^\[(.*)\](?::\d+)?$/,'$1').replace(/^([^:]+):\d+$/,'$1');
  if(!/^[a-z0-9]([a-z0-9-]{0,62}\.)*[a-z0-9-]{1,63}$/.test(h))throw Error('Enter the robot address, such as 192.168.43.1.');return h;};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
// Drive's Driver Station state that open(), robot.show and detect() share. dismissed: the student closed the robot (main page or the
// station's own bar); a press that connects clears it. opening: a station is on its way.
let dismissed=false,opening=false;
// An FTC robot over Wi-Fi in Drive's Driver Station, never a browser tab. The robot is asked first: one that answers without Torque's
// Wi-Fi link says how to put it on; one that doesn't answer fails in the station's own link attempt, with the carrier's reason.
// askedHost: the address of the robot the student asked for by name (a saved one, or Connect by address). While Drive shows that it
// couldn't be reached, no other robot opens by itself. The standard Wi-Fi button asks for the Hub address explicitly.
// askedOne: it was asked for as one robot, not only by an address, which several saved robots can share.
// presses: how often a robot was asked for at all, or an attempt cancelled. An attempt that finds it changed opens nothing.
let askedHost='',askedOne=false,presses=0;
// The Wi-Fi robot this tab has open, kept over its reload (sessionStorage is each tab's own), so a hub on the cable, maybe another robot,
// never takes its place by itself. comingBack: that robot, from the page load until a robot is open or the student closes it.
// A folder or temporary session must never reconnect to this browser's robot
// or leave an address behind for a subsequent session.
const TAB_ROBOT=window.TorqueWorkspace||window.TorqueTemporary?null:'torque-web:tab-robot';
let comingBack=null;
if(TAB_ROBOT)try{const r=JSON.parse(sessionStorage.getItem(TAB_ROBOT));if(r&&hostOf(r.url)&&hostOf(r.url)!=='usb.control-hub')comingBack=r;}catch{}
function forgetTabRobot(){comingBack=null;if(TAB_ROBOT)try{sessionStorage.removeItem(TAB_ROBOT);}catch{}}
// On every state change, so each way a robot opens counts. One that is still asked for or didn't answer changes nothing.
function keepTabRobot(){
  if(!TAB_ROBOT)return;
  const s=driven();if(!s)return;if(s.host==='usb')return forgetTabRobot();
  const r=drive.state().robot;if(!drive.linked()||!r)return;comingBack=null;
  try{sessionStorage.setItem(TAB_ROBOT,JSON.stringify({id:r.id,url:r.url,ssid:r.ssid,name:r.autoName===false?r.name:''}));}catch{}
}
// The page has loaded again: that robot opens as if asked for by name. One this browser no longer has saved is asked for at its address.
function openTabRobot(){
  if(!comingBack)return;
  const {id,...bare}=comingBack,r=robots.find(id)||bare;
  dismissed=false;askedHost=hostOf(r.url);askedOne=true;
  void openFtc(r,true).catch(e=>{forgetTabRobot();window.toast?.(e.message);});
}
function stationOpener(c,explicit,wired,current){
  // The robot refuses Wi-Fi while the cable's relay on it is still ending: asked again for 5 s, as web/unplug.js does.
  // Only an explicit Connect may request a handoff. A later relink, tab
  // restore or background discovery must never take the robot back.
  let mayAsk=explicit;
  return async()=>{let moved=false,end=Date.now()+5000;
    for(;;)try{const link=await c.robocol();mayAsk=false;return link;}catch(e){
      if(!current())throw e;
      if(e.code==='tab'&&mayAsk){
        mayAsk=false;
        if(!await requestStation(c.host)||!current())throw e;
        // The browser releases the lock first. The Hub may still remember
        // the previous station name for three seconds after its last poll.
        moved=true;end=Date.now()+5000;
      }else if(e.code!=='held'||Date.now()>end||
        !(wired&&/USB cable/.test(e.message)||moved&&/Another Driver Station/.test(e.message)))throw e;
      else await delay(moved?350:500);
      if(!current())throw e;
    }};
}
// named: this saved robot was asked for, so another one that answers at an address every hub shares is said, never opened as it.
async function openFtc(r,named=false,explicit=false){
  if(kept())throw Error(KEPT);
  const host=hostOf(r.url),press=presses,wired=drive.current()?.host==='usb'||!!TorqueUsb.current();opening=true;
  try{
    if(page!=='drive')await navigate('drive');
    const c=await carrier(host);if(press!==presses)return {opened:false};
    // The robot open now closes first, so a cancel meanwhile still counts, and before the hold, which would keep Torque's own cable open.
    if(drive.current())await drive.close();if(press!==presses)return {opened:false};
    cableOut.forget();letGo();
    const robocol=stationOpener(c,explicit,wired,()=>press===presses&&drive.current()?.id===c.id);
    return await hold(()=>drive.open({...c,robocol},r,{ready:async()=>{const p=await TorqueWifi.ping(host,1500);if(p.robot&&!p.helper)throw Error(TorqueWifi.missing(host));
      if(!named||!p.helper||!r.ssid||!HUB_HOSTS.includes(host))return;
      const info=await hubInfo(c),names=namesOf(info);
      if(names.length&&!names.includes(r.ssid))throw Error(`Another robot, ${names[0]}, answers at ${host}. Join ${r.ssid} in this computer’s Wi-Fi settings, then press Try again. To drive ${names[0]} instead, press Connection settings, then Connect over Wi-Fi.`);
      return info;}}));
  }finally{opening=false;}
}
// Who the hub says it is, null when it can't be read, and its Wi-Fi's name first.
const hubInfo=c=>Promise.resolve(Wire.rcInfo(c,{timeout:1500})).catch(()=>null),namesOf=info=>[info?.networkName,info?.deviceName].filter(n=>n&&typeof n==='string');
// Every Control Hub is 192.168.43.1 on its own Wi-Fi, and a Robot Controller phone 192.168.49.1.
const HUB_HOSTS=['192.168.43.1','192.168.49.1'];
const ftcRobots=()=>robots.list().filter(r=>r.kind==='ftc'&&hostOf(r.url)&&hostOf(r.url)!=='usb.control-hub');
// The addresses where an FTC robot may answer over Wi-Fi, each with its saved name: saved robots, the last opened first, then a hub's own.
const wifiHosts=own=>{const named=new Map();for(const r of ftcRobots()){const h=hostOf(r.url);if(!named.has(h))named.set(h,r.name||'');}
  if(own)for(const h of HUB_HOSTS)if(!named.has(h))named.set(h,'');return named;};
const pingAll=named=>Promise.all([...named].map(async([host,name])=>({host,name,...await TorqueWifi.ping(host).catch(()=>({}))})));
// Which saved FTC robot is at host, or null. At an address every hub shares, the hub is asked its Wi-Fi's name (network: already known)
// once a saved robot there has one; a hub that is none of them gets an entry of its own, named after its Wi-Fi.
// typed: the name the student typed. When the hub can't be asked, only the robot saved under that name is it, never another one.
async function savedAt(host,network,typed){
  const at=ftcRobots().filter(r=>hostOf(r.url)===host);
  if(!HUB_HOSTS.includes(host)||!at.some(r=>r.ssid))return at[0]||null;
  const names=namesOf(network?{networkName:network}:await hubInfo(TorqueWifi.open(host)));if(!names.length)return typed?at.find(r=>r.name===typed)||null:at[0];
  const own=at.find(r=>names.includes(r.ssid)),bare=at.filter(r=>!r.ssid);
  return own||(bare.length===1?bare[0]:{url:host,kind:'ftc',ssid:names[0]});
}
// A new robot under another name would take the place of one the student named, saved at the same address and Wi-Fi.
const nameOf=input=>String(input.name||'').trim();
const taken=input=>{if(input.id||input.kind==='web'||!nameOf(input))return null;const url=normalizeUrl(input.url),ssid=cleanSsid(input.ssid);
  return robots.list().find(r=>r.url===url&&r.ssid===ssid&&r.autoName===false&&r.name!==nameOf(input))||null;};
const TAKEN=r=>Error(HUB_HOSTS.includes(hostOf(r.url))?`${r.name} is already saved at this address. To keep both robots, add this one in Drive → Manage robots with its Wi-Fi name.`
  :`${r.name} is already saved at this address. Leave the name empty to open it, or change its name in Drive → Manage robots.`);
// Connect by address with a saved robot's name typed, its own or its Wi-Fi's: that robot, when only one there has it.
const namedAt=input=>{const name=nameOf(input),at=name?ftcRobots().filter(r=>hostOf(r.url)===hostOf(input.url)):[],own=at.filter(r=>r.name===name),all=own.length?own:at.filter(r=>r.ssid===name);
  return all.length===1?all[0]:null;};
// Connect by address: the robot Torque already saved there, with the name typed now, else a new one.
async function known(input){
  const there=taken(input);if(there)throw TAKEN(there);
  const host=hostOf(input.url),name=nameOf(input),r=await savedAt(host,'',name);if(!r)return input;
  if(r.id&&name&&r.autoName===false&&r.name!==name){if(HUB_HOSTS.includes(host))return input;throw TAKEN(r);}
  return name?{...r,name}:r;
}
// Retry a legacy request for any available Wi-Fi robot.
async function openWifi(){
  let r;const press=presses;askedHost='';opening=true;
  try{const found=await pingAll(wifiHosts(true)),at=found.find(f=>f.helper)||found.find(f=>f.robot);
    r=at?await savedAt(at.host)||{url:at.host,kind:'ftc'}:ftcRobots()[0]||{url:HUB_HOSTS[0],kind:'ftc'};}
  finally{opening=false;}
  if(press!==presses)return {opened:false};
  dismissed=false;return openFtc(r,false,true);
}
// Cancel in Connect by address: the attempt stops wherever it is, a robot already open stays, and none opens by itself, as after Close robot.
function cancelOpen(){presses++;if(!drive.current())dismissed=true;}
async function open(input){
  const press=++presses;setupHost='';if(input.any)return openWifi();
  let r=input.id?robots.get(input.id):input;
  const url=new URL(normalizeUrl(r.url));
  if(url.hostname==='usb.control-hub'){dismissed=false;return inspectUSB(true,{driveNow:true});}
  // A pasted page's address is that page, though the form starts on FTC Control Hub.
  if(!input.id&&r.kind==='ftc'&&(url.pathname!=='/'||url.search))r={...r,kind:'auto'};
  const one=input.id?r:r.kind==='ftc'||r.kind!=='web'&&!url.port&&url.pathname==='/'&&!url.search?namedAt(r):null;if(one)r=one;
  // A Control Hub has no page at its bare address, so one saved as another robot opens in Drive too once Torque's link answers there.
  // An address with its own port is a page, such as a dashboard on the robot.
  const inDrive=r.kind==='ftc'||r.kind!=='web'&&!url.port&&url.pathname==='/'&&(await TorqueWifi.ping(url.hostname,1500)).helper;
  if(press!==presses)return {opened:false};
  if(inDrive){
    if(!one){opening=true;try{r=await known(r);}finally{opening=false;}if(press!==presses)return {opened:false};}
    dismissed=false;askedHost=url.hostname;askedOne=!!(input.id||nameOf(input));return openFtc(r,!!one,true);
  }
  const there=taken(r);if(there)throw TAKEN(there);
  openTab(url.href);
  // The browser can confirm a tab was opened, but cannot read the other origin's connection state.
  robots.upsert(r,{opened:true});render();
}
// Only an explicit USB connection opens Drive. Background Setup reads never do.
// instead: the cable takes the place of a station that lost its robot's Wi-Fi (web/unplug.js), on any page.
async function show(raw,{pressed=false,instead=false}={}){
  // A station showing an error (the robot didn't answer over Wi-Fi) has no robot: the cable takes its place, as in an empty Drive.
  if(!pressed&&!instead)return;
  const c=shared(raw),cur=driven();
  if(changingWifi||updating||resetting){if(pressed)throw Error(BUSY_ROBOT);return;}
  // Another station would stop the calibration's op mode (kept).
  if(kept()){if(pressed)throw Error(KEPT);return;}
  // Already open on this hub, its own relink brings it back; another robot open stays unless the student asked for this one.
  if(cur?.id===c.id){if(pressed){dismissed=false;if(page!=='drive')navigate('drive');}return;}
  if(cur&&!pressed&&(!instead||drive.linked()||drive.unsaved()))return;// its Wi-Fi came back, or changes in Configure Robot began, while the hub was opening
  if(!pressed&&opening)return letGo();
  opening=true;
  try{
    if(pressed){dismissed=false;if(page!=='drive')await navigate('drive');}
    const saved=robots.list().find(r=>hostOf(r.url)==='usb.control-hub');
    // STARTS THE ROBOT CONTROLLER APP on the hub when it isn't running, in the background, as usbLink in src/robot-link.cjs.
    const starting=hold(()=>rcStart(c));starting.catch(()=>{});
    // Held while it opens, so a let-go between the old station's close and this one's open never drops the hub.
    return await hold(()=>drive.open(c,saved||{name:'Control Hub (USB)',url:'http://usb.control-hub/',kind:'ftc'},{starting,...(instead?{owed:drive.owed(true,true)}:{})}));
  }finally{opening=false;}
}
async function setupFile(name,content,files=[]){
  if(window.TorqueTemporary)throw Error('Saving is off in a temporary session. Choose a robot folder to save your work.');
  if(window.TorqueWorkspace){
    const robotId=JSON.parse(robotStorage.getItem('deck-simulation-project-v2')||'{}').setupId;
    const result=await window.TorqueWorkspace.saveArtifact({robotId,category:'Setup',name,bytes:content,files});
    return result.path;
  }
  const href=URL.createObjectURL(new Blob([content])),a=document.createElement('a');
  a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
  return name;
}
async function appearance(store,action,data){
  if(action==='export-colour')return setupFile(data.name+'.torque-colour.json',data.text);
  return appearanceItem(store,action,data);
}
async function keepAwake(enabled){
  awake=enabled;
  if(!awake){const held=lock;lock=null;await held?.release();return;}
  if(document.hidden||!navigator.wakeLock||lock&&!lock.released)return;
  const got=await navigator.wakeLock.request('screen');
  // Turned off meanwhile, or another call got one first: this one is let go, never written over.
  if(!awake||lock&&!lock.released)await got.release();else lock=got;
}
// While a calibration runs on the robot (ui/simulation.js runTick, over and over): a screen wake lock ends when the tab is hidden, but a
// browser does not let the computer fall asleep while a page has a live WebRTC connection. This one goes from the page to itself and
// carries nothing. A closed lid still sleeps, and a browser without it sleeps as before: the run then ends (ui/field-camera-auto.js SLEPT).
let awakePair=null,awakeNext=0;
function holdAwake(on){
  const drop=()=>{for(const c of awakePair||[])c.close();awakePair=null;};
  if(!on||awakePair?.[0].connectionState==='failed')drop();
  if(!on){awakeNext=0;return;}
  if(awakePair||!window.RTCPeerConnection||performance.now()<awakeNext)return;
  // One that could not be made is tried again in 15 s; the run goes on without it.
  awakeNext=performance.now()+15000;const pair=awakePair=[];
  try{pair.push(new RTCPeerConnection());pair.push(new RTCPeerConnection());}catch{drop();return;}
  const [a,b]=pair;
  const described=async c=>{await c.setLocalDescription();
    while(c.iceGatheringState!=='complete')await new Promise(r=>c.addEventListener('icegatheringstatechange',r,{once:true}));
    return c.localDescription;};
  void (async()=>{a.createDataChannel('awake');await b.setRemoteDescription(await described(a));await a.setRemoteDescription(await described(b));})().catch(()=>{if(awakePair===pair)drop();});
}
document.addEventListener('visibilitychange',()=>{if(awake)void keepAwake(true).catch(()=>{});});
window.TorqueModel={...geometry,convertStep:file=>new Promise((resolve,reject)=>{
  const worker=new Worker('cad-worker.js');
  const stop=()=>{clearTimeout(timer);worker.terminate();};
  const timer=setTimeout(()=>{stop();reject(Error('This model took too long to read. Try a smaller file.'));},1200000);
  worker.onmessage=({data})=>{stop();data.error?reject(Error(data.error)):resolve(data.value);};
  worker.onerror=e=>{stop();reject(Error(e.message||'The CAD reader stopped.'));};
  worker.postMessage(file);
})};
// The robot over this browser's USB cable (web/usb.js) or Torque's Wi-Fi link on the robot (web/wifi.js), through the desktop's own
// robot work (ui/ftc/robot-wire.js): Drive's FTC Driver Station (web/station.js), Setup's and Calibrate's reads and writes, and Torque
// Debug (web/debug.js), Export's Send to robot, Setup → Servo Test over the cable (web/servo.js) and what is plugged into the hub's own USB ports
// (web/hub-usb.js). A MotionModule and the guided check still need the Torque app on a computer.
const NO_ROBOT='This browser can’t connect to a robot. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android. You can still set up your robot here and save the configuration as a file.';
const NO_ROBOT_APPLE='iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.';
const apple=()=>{const n=globalThis.navigator;return /iPhone|iPad|iPod/.test(n?.userAgent||'')||n?.platform==='MacIntel'&&n?.maxTouchPoints>1;};
const NO_USB='USB access is unavailable in this browser. Join the robot’s Wi-Fi, or set up your robot here and save the configuration as a file.';
const PLUG='Plug in the Control Hub with USB-C, or join its Wi-Fi. For the cable, press Connect USB.';
// Chrome lets this site use a hub only after someone chooses it once in its picker.
const FIRST='Plug in the Control Hub with USB-C and press Connect USB, or join its Wi-Fi.';
const MM='The website doesn’t connect to this controller. Use the Torque app on a computer.';
const PUTTING='Torque is putting its Wi-Fi link on this robot. This takes about a minute, and the Robot Controller app restarts at the end.';
const UNSUPPORTED={'usb-dashboard':'Program & Manage opens over the robot’s Wi-Fi. Join the robot’s Wi-Fi, press Connect over Wi-Fi in Drive, then open Program & Manage from the Driver Station’s menu.',
  'debug-mm-spin':MM};
const CHOOSE='Press Connect USB and choose the Control Hub.';
// The hub the person opened with Connect USB, or the one named. With none named, another hub is used only when it is the only one
// plugged in, so a write never goes to a Control Hub nobody chose; with one named, never another (a Driver Station on hub A must not
// carry on with hub B).
// Each robot is one carrier object for the page's life, and its Robocol joins the one shared Driver Station link (web/link.js): a
// second Wi-Fi carrier for the same host would start a second poll loop on the helper's queue.
const wifiCarriers=new Map();
async function carrier(host,serial,press=false){if(changingWifi||updating||resetting)throw Error(BUSY_ROBOT);return shared(await rawCarrier(host,serial,press));}
async function rawCarrier(host,serial,press,allowPicker=press){
  if(host!=='usb'){host=robotHost(host);
    // Said once a visit for each robot: an older Wi-Fi link drives, but only the cable updates it.
    if(!wifiCarriers.has(host)){wifiCarriers.set(host,TorqueWifi.open(host));void TorqueWifi.ping(host,1500).then(p=>{if(p.helper&&p.version<TorqueWifi.linkVersion)window.toast?.(TorqueWifi.outdated());},()=>{});}
    return wifiCarriers.get(host);}
  const open=TorqueUsb.current()?.serial;
  if(serial&&open&&serial!==open)throw Error(CHOOSE);
  if(open)return TorqueUsb.open(open);
  const hubs=await TorqueUsb.devices();
  if(serial&&hubs.some(h=>h.serial===serial))return TorqueUsb.open(serial,press);
  if(!serial&&hubs.length===1)return TorqueUsb.open(hubs[0].serial,press);
  // Chrome lets a site use a USB device only after someone picks it once, and the picker opens only on a press. So the first
  // press that needs the robot opens it there and then; background work (relinks, timers) never does: press comes from robotLink.
  if(TorqueUsb.supported&&allowPicker){const picked=await TorqueUsb.choose().catch(()=>null);if(picked){if(serial&&picked!==serial)throw Error(CHOOSE);return TorqueUsb.open(picked,true);}}
  throw Error(!TorqueUsb.supported?NO_USB:hubs.length?CHOOSE:read('hub-seen',false)?PLUG:FIRST);
}
// Control Hub tools already used Chrome’s picker. A press can request the chosen Hub from an idle tab, even after the form sat open, without asking the user to pick again.
const cable=async(task,serial,press=false)=>{if(updating||resetting)throw Error(BUSY_ROBOT);return hold(async()=>{while(linking)await linking;return task(shared(await rawCarrier('usb',serial,press,false)));});};
// CHANGES THE ROBOT'S WI-FI, so it is alone on the robot: Drive's Driver Station, Torque Debug and the Servo Test end first, reads and
// writes on their way finish, and carrier() and show() refuse everything else until it is over.
let changingWifi=false;
async function alone(task,serial){
  // A Servo Test switch-off already on its way writes and builds on the robot: it ends first.
  await servo.idle();
  if(kept())throw Error(KEPT);
  if(changingWifi||sending||checking)throw Error(BUSY_ROBOT);
  changingWifi=true;
  try{
    while(linking)await linking;await window.TorqueLeaving({alone:true});
    // Longer than a build of the robot's code, which Setup may have just begun (45 s on a Control Hub).
    for(const end=Date.now()+90000;holds>0;){if(Date.now()>end)throw Error(BUSY_ROBOT);await delay(100);}
    return await hold(async()=>task(shared(await rawCarrier('usb',serial,true,false))));
  }finally{changingWifi=false;}
}
// The Robot Controller app listens for Driver Stations on UDP 20884 (:5194) at the hub's own address, as src/robot-link.cjs.
const rcUp=async c=>/^\s*\d+:\s+(?![0-9A-F]*0100007F:)[0-9A-F]+:5194 /im.test(await c.shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null'));
// STARTS THE ROBOT CONTROLLER APP on the hub when it is not running (am start), then waits up to 70 s for it, as usbController.
async function rcStart(c){
  if(await rcUp(c))return false;
  await c.shell('am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper').catch(()=>{});
  for(const end=Date.now()+70000;Date.now()<end;){await new Promise(r=>setTimeout(r,500));if(await rcUp(c))return true;}
  throw Error('The Robot Controller app on this Control Hub is not running and did not start. Restart the robot, then try again.');
}
// A Robocol task on the robot at host. Over the cable a press may start the Robot Controller app first (noStart: nobody pressed),
// and a stale station dropped with the relay (USB_RELAY_RESTARTED) gets one more try, as overLink in src/main.cjs.
// Over the cable the first Robocol session WRITES ON ROBOT: it puts Torque's relay on the hub (web/usb.js).
// The robot Drive has open is the one Setup and Calibrate use, over the same shared link, as driveLink in src/main.cjs. A station showing
// an error has no link, so it doesn't count.
const driven=()=>{const s=drive.current();return s&&!drive.state().error?s:null;};
// Over Wi-Fi it has the robot only while its link is up or it is still loading: one that lost its robot leaves the cable free. Should that
// Wi-Fi come back meanwhile, the robot's helper refuses its station for as long as the cable's relay runs (src/onbot/TorqueLink.java).
const wifiHeld=s=>!!s&&s.host!=='usb'&&(drive.linked()||!!drive.state().loading);
function driveLink(host){
  // Nor do Setup and Calibrate write to or MOVE the robot on the cable in its place (comingBack).
  if(comingBack&&host==='usb')throw Error('This tab was connected to a robot over Wi-Fi. Press Try again in Drive to connect to it again, or press Connect USB to use the robot on the cable.');
  const s=driven();if(!s||s.host!=='usb'&&!wifiHeld(s))return;
  if(s.host==='usb'&&host!=='usb')throw Error('Close the robot in Drive to use its Wi-Fi here: Drive is connected to the robot over the USB cable, and Setup and Calibrate use that connection.');
  if(s.host!=='usb'&&host==='usb')throw Error('Close the robot in Drive to use the USB cable here: Drive is connected to the robot over Wi-Fi, and Setup and Calibrate use that connection. Or unplug the cable to keep working over Wi-Fi.');
  if(s.host!=='usb'&&host!==s.host)throw Error(`Close the robot in Drive to reach ${host}: Drive is connected to ${s.name||s.host}, and Setup and Calibrate use that connection.`);}
const NOT_ANSWERING='The Robot Controller app on this Control Hub is not answering. Press Scan to start it, or restart the robot.';
async function over(host,data,task){return hold(async()=>{
  driveLink(host);
  const c=await carrier(host,data?.serial,data?.pressed===true);
  // Nobody pressed: the app is not started, and the page hears it is down (as usbController's noStart).
  if(c.kind==='usb'){if(data?.noStart!==true)await rcStart(c);else if(!await rcUp(c))throw Error(NOT_ANSWERING);}
  try{return await task(c);}catch(e){if(e?.code!=='USB_RELAY_RESTARTED')throw e;return task(c);}
});}
// The configuration files over the cable: unlike Robocol they keep the wiring notes. As readUsb in src/robot-link.cjs.
async function readUsb(c,onlyConfig){
  const serial=c.serial,none={source:'usb',serial,configurations:[],active:null,devices:[],hubs:[],files:{}};
  const listing=await c.shell('ls -1t /sdcard/FIRST/ 2>/dev/null');
  // The hub answers on USB before Android has finished starting, so its storage can fail to list.
  if(!listing.trim()&&(await c.shell('getprop sys.boot_completed')).trim()!=='1')
    throw Object.assign(Error('The Control Hub is still starting up. This takes about a minute after the battery goes on.'),{code:'HUB_STARTING'});
  const files=listing.split(/\r?\n/).map(s=>s.trim()).filter(s=>/\.xml$/i.test(s)&&!/^\./.test(s)&&(onlyConfig===undefined||s.replace(/\.xml$/i,'')===onlyConfig));
  if(!files.length)return none;
  // The newest twenty, and the active one however old it is.
  const out={},info=await Wire.rcInfo(c),kept=files.slice(0,20),on=files.indexOf(info?.activeConfigName+'.xml');if(on>=20)kept.push(files[on]);
  // A cable pulled part way is said, never answered with the files read so far.
  for(const f of kept){const xml=await c.shell(`cat '/sdcard/FIRST/${f.replace(/'/g,"'\\''")}'`).catch(e=>{if(e?.code==='disconnected')throw e;return '';});if(/<Robot\b/.test(xml))out[f.replace(/\.xml$/i,'')]=xml;}
  const names=Object.keys(out);if(!names.length)return none;
  const active=typeof info?.activeConfigName==='string'&&out[info.activeConfigName]?info.activeConfigName:null;
  const deviceName=typeof info?.deviceName==='string'&&info.deviceName?info.deviceName:null;
  let blocks=[];
  if(onlyConfig===undefined)try{const r=await c.http('GET','/hardware',undefined,{timeout:10000});if(r.status===200)blocks=Wire.blocksHardware(r.text);}catch{}
  const name=active||names[0];
  return {source:'usb',serial,configurations:names,active:{name,...(active?{}:{guessed:true})},xml:out[name],...RobotConfig.parse(out[name]),blocks,files:out,...(deviceName?{deviceName}:{})};
}
// Robocol strips a configuration's wiring notes, so what the cable reads is kept in this browser and Wi-Fi reads get it back (notesThrough in src/robot-link.cjs).
let notesRobot=null;
const notes={key:(robot,name)=>`${String(robot).slice(0,80)}\n${String(name).slice(0,80)}`,
  get:(robot,name)=>read('configuration-notes',{})[notes.key(robot,name)]||null,
  set(robot,name,value){const all=read('configuration-notes',{}),k=notes.key(robot,name);if(JSON.stringify(all[k]??null)===JSON.stringify(value))return;all[k]=value;try{write('configuration-notes',all);}catch{}}};
function readThrough(r){
  const robot=r?.deviceName;notesRobot=robot||null;if(!robot||!r.files)return r;
  for(const [name,xml] of Object.entries(r.files)){
    const own=RobotConfig.notesOf(xml);if(Object.keys(own).length){notes.set(robot,name,own);continue;}
    if(r.source!=='wifi')continue;const kept=notes.get(robot,name);if(kept&&Object.keys(kept).length)r.files[name]=RobotConfig.withNotes(xml,kept);
  }
  return r;
}
// Calibrate's measured checks kept on the hub, as usbTuning in src/robot-link.cjs: the same file, checks and limits.
const TUNING_DIR='/sdcard/FIRST/settings/torque/tuning',TUNING_LIMIT=4*1024*1024,size=text=>new TextEncoder().encode(text).length,tuningJobs=new Map();
function tuningRecord(value){
  if(!value||typeof value.config!=='string'||!value.config.trim()||value.config.length>512)throw Error('The tuning record needs a verified active robot configuration.');
  if(value.runs!=null&&(!Array.isArray(value.runs)||value.runs.some(r=>r?.source!=='control-hub')))throw Error('Only measured Control Hub runs can be saved on the robot.');
  const history=window.DeckCalibrationHistory,runs=history.sanitize(value.runs),progress=history.sanitizeProgress({'control-hub':value.progress})?.['control-hub']||null;
  if(value.progress&&!progress||!progress&&!runs.length)throw Error('The tuning record contains no valid measured checks.');
  return {config:value.config,progress,runs};
}
// tuning-write WRITES ON ROBOT: one file of measurements in /sdcard/FIRST/settings/torque/tuning, staged then moved into place.
async function tuning(action,data){
  const {host,serial,setupId,config}=data||{};
  if(host!=='usb'||typeof serial!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(serial)||/^(?:adb-|emulator-)/i.test(serial))throw Error('Connect the Control Hub over USB to sync its tuning checks.');
  if(typeof setupId!=='string'||!setupId.trim()||setupId.length>256)throw Error('The robot setup needs an ID to sync its tuning checks.');
  if(typeof config!=='string'||!config.trim()||config.length>512)throw Error('Verify the active robot configuration before syncing tuning checks.');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([setupId,config])));
  const file=TUNING_DIR+'/'+[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('')+'.json',key=serial+':'+file;
  let text,record;
  if(action==='tuning-write'){
    if(size(JSON.stringify(data.record)||'')>TUNING_LIMIT)throw Error('The tuning record is too large.');
    record=tuningRecord(data.record);
    if(record.config!==config)throw Error('The tuning record belongs to a different robot configuration.');
    text=JSON.stringify({version:1,serial,setupId,record});
    if(size(text)>TUNING_LIMIT)throw Error('The tuning record is too large.');
  }
  // A slower earlier write must not replace a later completed phase.
  const job=(tuningJobs.get(key)||Promise.resolve()).catch(()=>{}).then(()=>hold(async()=>{
    // Named only when it is plugged in, so another hub there is told apart below rather than refused as one nobody chose.
    const c=await carrier('usb',(await TorqueUsb.devices()).some(h=>h.serial===serial)?serial:undefined);
    if(c.serial!==serial)throw Error(`These tuning checks belong to Control Hub ${serial}, and a different Control Hub is plugged in. Plug in Control Hub ${serial} with USB-C, then try again.`);
    const active=await readUsb(c,config.slice(0,config.lastIndexOf('-'))),name=active.active?.name,xml=active.files?.[name];
    if(active.active?.guessed||!xml||name+'-'+window.DeckTune.hash(xml)!==config)throw Error('The active configuration changed. Refresh the Control Hub configuration before syncing.');
    if(action==='tuning-read'){
      const body=await c.shell(`if [ -f ${file} ]; then dd if=${file} bs=4096 count=${TUNING_LIMIT/4096+1} 2>/dev/null; else echo missing; fi`);
      if(body.trim()==='missing')return {record:null};
      if(size(body)>TUNING_LIMIT)throw Error('The tuning file on the Control Hub is too large.');
      const saved=JSON.parse(body);
      if(saved?.version!==1||saved.serial!==serial||saved.setupId!==setupId||saved.record?.config!==config)throw Error('The tuning file belongs to a different robot setup.');
      return {record:tuningRecord(saved.record)};
    }
    const staged=file+'.'+crypto.randomUUID()+'.tmp';
    try{
      await c.shell('mkdir -p '+TUNING_DIR);await c.push(staged,new TextEncoder().encode(text));
      // The shell gives no exit code, so the move says when it worked.
      if(!/^moved/m.test(await c.shell(`mv -f ${staged} ${file} && echo moved`)))throw Error('The Control Hub did not save the tuning checks.');
    }catch(e){await c.shell('rm -f '+staged).catch(()=>{});throw e;}
    return {record};
  }));
  tuningJobs.set(key,job);
  try{return await job;}finally{if(tuningJobs.get(key)===job)tuningJobs.delete(key);}
}
// Setup's look, every 3 s: a Control Hub this site may use on the cable (never opened here), else a saved FTC robot whose Wi-Fi link answers.
// The hub is let go (so desktop Torque, the REV Hardware Client or adb can have it) only when no page wants it (the last usb-watch was
// off), no work holds it, Drive's station isn't on it, and screen.js isn't connecting it or waiting for Done.
let holds=0,wanted=true;
// A Servo Test switch-off waiting for its grace period needs the hub still open.
const usbBusy=()=>holds>0||drive.current()?.host==='usb'||usbPending()||servo.pending();
// A passive Setup watcher does not own the cable. Guard entire multi-step
// jobs as well as the individual USB transfers guarded by the carrier.
const robotInUse=()=>holds||usbPending()||servo.pending()||robotWork||changingWifi||updating||resetting||linking||sending||checking||kept()||debug.active()||servo.active()||opening;
TorqueUsb.onYield?.(()=>{
  if(robotInUse())return false;
  if(drive.current()?.host==='usb'){
    if(page==='drive'&&!document.hidden||drive.busy()||drive.unsaved()||!drive.linked()||drive.state().loading)return false;
    void drive.close().catch(()=>{});
    return false;
  }
  letRobotGo();return true;
});
// The Web Lock remains authoritative. Only the linked station for this
// address can respond. Other open tabs (including failed attempts) stay quiet.
let stationChannel;
try{if(window.BroadcastChannel)stationChannel=new BroadcastChannel('torque-wifi-handoff');}catch{}
function requestStation(host){
  if(!stationChannel)return false;
  const id=crypto.randomUUID();
  return new Promise(resolve=>{
    const finish=ok=>{clearTimeout(timer);stationChannel.removeEventListener('message',reply);resolve(ok);};
    const reply=({data})=>{if(data?.reply===id)finish(data.released===true);};
    const timer=setTimeout(()=>finish(false),2400);
    stationChannel.addEventListener('message',reply);
    stationChannel.postMessage({host,id,until:Date.now()+2000});
  });
}
stationChannel?.addEventListener('message',async({data})=>{
  const s=drive.current();
  if(!data?.id||!(data.until>=Date.now())||!s||s.host==='usb'||s.host!==data.host||!drive.linked())return;
  let released=false;
  if(!robotInUse()&&!drive.state().loading&&!drive.busy()&&!drive.unsaved()&&drive.wifiIdle()){
    presses++;dismissed=true;askedHost=setupHost='';forgetTabRobot();cableOut.forget();
    await drive.close();released=true;
    window.toast?.('Released the robot for another Torque tab.');
  }
  stationChannel.postMessage({reply:data.id,released});
});
function letGo(){if(!wanted&&!usbBusy()){letRobotGo();TorqueUsb.close();}}
async function hold(task){holds++;try{return await task();}finally{if(!--holds)letGo();}}
const LINK_SAID={true:'Torque put its Wi-Fi link on this robot, so it connects over the robot’s Wi-Fi too. The Robot Controller app restarted.',
  undone:'Torque couldn’t put its Wi-Fi link in this robot’s OnBot Java, so it put the robot’s code back as it was. Your op modes are as they were.',
  rebuild:'Torque couldn’t finish putting its Wi-Fi link on this robot. Join the robot’s Wi-Fi, open Program & Manage from the Driver Station’s menu in Drive, then OnBot Java, and press Build so your op modes are on the robot.',
  theirs:'This robot’s OnBot Java has a file of yours called TorqueLink.java, so Torque didn’t add its Wi-Fi link. To let Torque connect over the robot’s Wi-Fi, rename that file and the class inside it in OnBot Java.',
  broken:'OnBot Java on this robot doesn’t build. Join the robot’s Wi-Fi, open Program & Manage from the Driver Station’s menu in Drive, then OnBot Java, and press Build so your op modes are on the robot.'};
// What detect() says about the cable, and what the hub watch pushes as its status: the open hub first, else the first this site may
// use. missingSaid: the last look found a robot over Wi-Fi without Torque's link, which is what to do next.
let missingSaid='';
async function usbStatus(){
  const hubs=TorqueUsb.supported?await TorqueUsb.devices().catch(()=>[]):[];
  const open=TorqueUsb.current()?.serial;
  if(hubs.length){if(!read('hub-seen',false))try{write('hub-seen',true);}catch{}return {found:true,serial:hubs.find(h=>h.serial===open)?.serial??hubs[0].serial};}
  const none=await noHub();
  return {...none,message:missingSaid||none.message};
}
// unsupported: this browser can't connect to a robot at all, by cable or Wi-Fi.
async function noHub(){
  if(!TorqueUsb.supported&&await TorqueWifi.cannot?.())return {found:false,message:apple()?NO_ROBOT_APPLE:NO_ROBOT,unsupported:true};
  return {found:false,message:!TorqueUsb.supported?NO_USB:read('hub-seen',false)?PLUG:FIRST};
}
// What detect() says about the cable that differs from last time goes to the pages too: they keep the last pushed status over detect's.
let lastSaid=null;
async function detect(asked=false){
  const d=await look(asked),said=JSON.stringify(d.usb);
  if(said!==lastSaid){lastSaid=said;void hubState().then(s=>usbFn?.(s),()=>{});}
  return d;
}
// A manual Setup connection must never fall back to a different saved Hub.
let setupHost='';
async function connectAddress(host){
  const current=driven();
  if(current&&current.host!==host)throw Error('Close the current robot in Drive before switching robots.');
  if((await usbStatus()).found)throw Error('Unplug the USB cable before switching to a Wi-Fi address.');
  const result=await TorqueWifi.ping(host);
  if(!result.helper)throw Error(result.robot?TorqueWifi.missing(host):`No Control Hub answered at ${host}. Check its address and Wi-Fi.`);
  const robot=await known({url:host,kind:'ftc'});
  // Setup normally needs only a ping. If another tab holds this address,
  // complete the handoff before Setup starts its first configuration read.
  if(!current&&stationChannel&&window.navigator?.locks?.query){
    const press=presses,{held}=await navigator.locks.query();
    if(held.some(lock=>lock.name==='torque-wifi:'+host)){
      const c=await carrier(host);
      const open=stationOpener(c,true,false,()=>press===presses&&!drive.current());
      await hold(async()=>{const link=await open();await link.close();});
    }
    if(press!==presses)throw Error('Another connection was selected.');
  }
  robots.upsert(robot,{connected:true});
  setupHost=host;render();
}
async function look(asked=false){
  // The robot Drive has open over Wi-Fi is the one Setup and Calibrate use, and it has Torque's link: once its station has loaded
  // without an error, so a robot that is still being asked for (or isn't there) doesn't count as one that answers.
  const s=driven(),drove=s&&s.host!=='usb'&&!drive.state().loading?s:null;if(drove)missingSaid='';
  const usb=await usbStatus();
  // Its link ended (the robot stopped or left the Wi-Fi) and the station is trying again: it is not there until the link is back, the
  // way a hub off the cable isn't. Nothing more is asked of the robot for this; the station's own relink is the check.
  if(drove&&!drive.linked())return {usb,wifi:{ssid:'',robot:true,reachable:false,host:drove.host,name:'',drive:true}};
  if(drove)return {usb,wifi:{ssid:'',robot:true,reachable:true,host:drove.host,name:drove.name||'',drive:true}};
  if(usb.found&&!asked)return {usb,wifi:null};
  const none=await noHub();let message=none.message;
  // Saved robots and a hub's own addresses, all at once, so joining the robot's Wi-Fi is all it takes.
  // Asking a local address brings up Chrome's local network prompt, so a visitor who never had a robot here isn't asked about one unless they pressed for it (Setup → Connect's Connect over Wi-Fi: asked).
  const lan=await TorqueWifi.permission?.().then(p=>p?.state,()=>null);
  const found=await pingAll(setupHost?new Map([[setupHost,ftcRobots().find(r=>hostOf(r.url)===setupHost)?.name||'']]):wifiHosts(asked||ftcRobots().length>0||lan==='granted'||read('hub-seen',false)));
  // The robot asked for comes first, or it could never open again while another answers.
  const wanting=drive.state().error?askedHost:'',live=found.find(f=>f.helper&&f.host===wanting)||found.find(f=>f.helper),bare=!live&&found.find(f=>f.robot);
  const wifi=live?{ssid:'',robot:true,reachable:true,host:live.host,name:live.name}:null;
  // missing: a robot answers over Wi-Fi without Torque's link, and this says how to put it on, or, when a press found nothing,
  // why the browser refuses or what it may be asking (Setup → Connect shows it).
  const why=async()=>bare?TorqueWifi.missing(bare.host):!asked?'':await TorqueWifi.blocked?.()||(await TorqueWifi.permission?.().catch(()=>null))?.state==='prompt'&&ASKING;
  // Pressed with the cable in, it only says what answers over Wi-Fi: Setup stays on the cable, and Drive opens nothing.
  if(usb.found){const missing=!live&&await why();return {usb,wifi,...(missing?{missing}:{})};}
  missingSaid=bare?TorqueWifi.missing(bare.host):'';
  if(live){if(drive.state().error)void autoDrive(live).catch(()=>{});return {usb:{...none,message},wifi};}
  if(bare)message=missingSaid;
  const missing=await why();
  return {usb:{...none,message},wifi,...(missing?{missing}:{})};
}
// Chrome says 'prompt' both while its question shows and before it has asked, so this is right for either.
const ASKING='Torque found no robot over Wi-Fi. If your browser asks to let Torque find devices on this network, press Allow. Check that this computer is on the robot’s Wi-Fi and the robot is switched on, then press Connect over Wi-Fi again.';
// Retry a failed request only. Discovery alone never opens a station.
async function autoDrive(live){
  const free=()=>page==='drive'&&!kept()&&!document.hidden&&!driven()&&!opening&&!dismissed&&!usbPending()&&!document.querySelector('dialog[open]');
  if(!free())return;
  // Another tab of this browser drives it: said once, not asked again every few seconds.
  const said=drive.state().error;if(said&&said===TorqueWifi.otherTab)return;
  if(!said||askedHost&&askedHost!==live.host)return;
  // Held while the hub says which robot it is; a press or a page meanwhile goes first.
  const before=presses;let saved;opening=true;try{saved=await savedAt(live.host);}finally{opening=false;}
  if(!free()||presses!==before)return;
  // Another robot answers at the address they share: the one asked for keeps its error and Try again.
  if(askedHost&&askedOne&&saved?.id!==drive.state().robot?.id)return;
  await openFtc(saved||{url:live.host,kind:'ftc',name:live.name||''});
}
// What the hub watch pushes to the pages (ui/simulation.js hubPushed): the hub this site may use that is plugged in, open or not, and the
// cable's status as detect() gives it. drop says the hub that was in the last answer has been unplugged.
let seq=0,lastHub=null;const usbFns=new Set(),usbFn=s=>{for(const fn of usbFns)try{fn(s);}catch{}};
// What is plugged into the hub's own USB ports, read again every few seconds while a page wants the hub (the desktop's HubUsbFollower):
// a change reaches the pages as one more status push, why 'hub-usb'. These only read the hub, and never open the browser's device picker.
const ports=hubUsbActions({carrier:serial=>carrier('usb',serial),open:()=>TorqueUsb.current(),hold,
  emit:hubUsb=>void hubState('hub-usb').then(s=>usbFn({...s,hubUsb}),()=>{})});
// reply: the answer to usb-watch, which never says a hub left and only adds one (a poll between an unplug and its push can't hide the drop).
async function hubState(why,{reply=false}={}){
  const status=await usbStatus(),hub=status.found?{serial:status.serial,state:'device'}:null;
  const drop=!reply&&lastHub&&!hub?'unplugged':null;if(!reply||hub)lastHub=hub;
  ports.follow(wanted&&hub?hub.serial:null);const list=ports.latest();
  return {seq:++seq,at:Date.now(),...(why?{why}:{}),usb:TorqueUsb.supported,hub,status,drop,...(linking?{linking:true}:{}),...(list&&list.serial===hub?.serial?{hubUsb:list}:{})};
}
let scanned,linking=null,debugAsked=0,sending=0,checking=0,sentOpMode=null;
const fans=()=>{const fns=new Set();return {on:fn=>{fns.add(fn);return()=>fns.delete(fn);},emit:e=>{for(const fn of fns)try{fn(e);}catch{}}};};
const debugFans=fans(),linkFans=fans(),servoFans=fans();
// Preserve the original before overwriting a file on the robot. Folder backups
// keep the source intact beside its identity in a dated Setup subfolder.
// Browser storage de-duplicates consecutive copies by robot and filename.
let backupDb,copies=0;
async function keepCopy(robot,name,text){
  if(window.TorqueTemporary)throw Error('Choose a robot folder before replacing '+name+'. Torque needs to save a backup first.');
  if(window.TorqueWorkspace){
    try{
      const original='Before overwrite - '+String(name).replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').slice(-162).replace(/[.~ ]+$/,'_');
      await setupFile(original,text,[{name:'Robot backup.json',bytes:JSON.stringify({robot,name,original},null,2)}]);
      return name;
    }catch(error){throw Error('Torque couldn’t back up '+name+' in the robot’s Setup folder, so it stopped before overwriting it. '+error.message,{cause:error});}
  }
  try{
    backupDb??=new Promise((resolve,reject)=>{const r=indexedDB.open('torque-robot-backups',1);r.onupgradeneeded=()=>r.result.createObjectStore('copies');r.onsuccess=()=>{r.result.onclose=()=>{backupDb=null;};resolve(r.result);};r.onerror=()=>reject(r.error);});
    const database=await backupDb.catch(e=>{backupDb=null;throw e;});
    return await new Promise((resolve,reject)=>{
      const tx=database.transaction('copies','readwrite'),kept=tx.objectStore('copies'),at=new Date().toISOString(),of=[String(robot),String(name)];
      // Keys [robot, name, time, count]: every string key under [robot, name] sorts before [robot, name, []].
      const last=kept.openCursor(IDBKeyRange.bound(of,[...of,[]]),'prev');
      last.onsuccess=()=>{if(last.result?.value!==text)kept.put(text,[...of,at,++copies]);};
      tx.oncomplete=()=>resolve(name);tx.onabort=()=>reject(tx.error);
    });
  }catch{throw Error(`Torque couldn’t keep a copy of your ${name} in this browser, so it didn’t write over it on the robot. Free some space in this browser, then send again.`);}
}
// Torque Debug: the desktop's debug-* actions over the website's carrier. Its install and the Wi-Fi link's never run together.
// A calibration that moves the robot goes on whatever page shows, until it ends or is canceled (ui/simulation.js deckRun).
const kept=()=>!!window.deckRun?.(),KEPT='Calibration is running on the robot. Press the spacebar to cancel it first.';
const debug=debugActions({own,over,hold,kept,page:()=>kept()?'calibrate':page,emit:debugFans.emit,progress:linkFans.emit,read,write,keep:keepCopy,servoRunning:()=>servo.active(),otherWork:()=>sending>0||robotWork>0});
// Setup → Servo Test over the cable: MOVES A SERVO, and WRITES AND BUILDS ON ROBOT (web/servo.js). Its switch-off uses only the hub already
// open, through the one shared Driver Station link, and waits while Torque Debug, the Wi-Fi link or other robot work (robotWork) goes on.
let robotWork=0;
const servo=servoActions({own,over,hold,page:()=>page,emit:servoFans.emit,giveWay:action=>debug.giveWay(action),settle:async()=>{while(linking)await linking;},
  busy:()=>sending>0||checking>0||changingWifi,working:()=>debug.active()||!!linking||robotWork>0,open:()=>{const c=TorqueUsb.current();return c&&shared(c);},keep:keepCopy,
  // After the switch-off has fully finished, so the hub's let-go no longer sees it waiting.
  released:()=>void servo.idle().then(()=>letGo())});
// The hub last read on the cable: a hub reached again lets a Servo Test left on go off, once a connection (ownHub in src/main.cjs).
let servoHub=null;
// What waits for Torque Debug first, as the desktop's gate before other robot work: an install finishes, a session nobody claimed gives
// way. send gives way too, in sendCode.
const GIVE_WAY=new Set(['take-back','rc-start','read-usb','read-all','check','scan','configure','activate','delete-config','usb-recover']);
// These restart the Robot Controller app or build, so they wait for Torque's Wi-Fi link to finish going on, as Torque Debug does.
const LINK_WAITS=new Set(['take-back','configure','activate','delete-config']);
// What a person presses for: only these may open Chrome's USB picker, and not when the page says nobody pressed (noStart, auto).
const PRESSED=new Set(['take-back','read-usb','read-all','check','scan','configure','activate','delete-config','rc-start','send','debug-install','servo-test-start']);
const BUSY_ROBOT='The robot is busy. Wait for the current operation to finish.';
// WRITES AND BUILDS ON ROBOT: the team's code goes into OnBot Java, which builds everything, as the desktop's send (src/main.cjs).
async function sendCode(host,data){
  if(sending||checking||servo.active())throw Error(BUSY_ROBOT);
  sending++;
  try{
    await debug.giveWay('send');
    const usb=host==='usb',serial=data.serial;
    if(usb&&!serial)throw Error('Reconnect the Control Hub before sending.');
    while(linking)await linking;
    return await over(host,data,c=>{
      // The hub Export showed, even if a different one took its place while this waited.
      if(usb&&c.serial!==serial)throw Error(CHOOSE);
      return own.send(c,data.files,{keep:Array.isArray(data.keep)?data.keep:[],sent:{read:()=>read('sent-code',{}),write:all=>write('sent-code',all)},replace:data.replace,
        backup:(name,text)=>keepCopy(usb?serial:host,name,text),onProgress:(stage,file)=>linkFans.emit({stage,file})});
    });
  }finally{sending--;}
}
// Robot work waits for a Servo Test switch-off to finish, and a switch-off stops while any of it goes on (robotWork), as the desktop's
// handle('robot-link') with DEBUG_HOLDS, so the two never share the robot's Driver Station link or a build. servo-test-start waits inside
// (ownSwitch.idle), as on the desktop, so a Stop pressed meanwhile cancels it.
const SWITCH_WAITS=new Set([...GIVE_WAY,'send','debug-current','debug-install','debug-start','servo-test-hubs']);
async function robotLink(action,data){
  if(!SWITCH_WAITS.has(action))return robotLinkAction(action,data);
  robotWork++;try{await servo.idle();return await robotLinkAction(action,data);}finally{robotWork--;}
}
async function robotLinkAction(action,data){
  if(resetting)throw Error(BUSY_ROBOT);
  if(debug.handles(action)&&!['debug-current','debug-install','debug-start'].includes(action))return debug.run(action,data);
  // The hub's own USB ports only read it, so they go on while Torque Debug runs, as on the desktop.
  if(ports.handles(action))return ports.run(action,data);
  if(typeof data?.host==='string'&&data.host.startsWith('mm:'))throw Error(MM);
  const host=data?.host==='usb'||data?.host==null?'usb':robotHost(data.host);
  data={...data,...(data?.host!=null?{host}:{}),pressed:PRESSED.has(action)&&data?.noStart!==true&&data?.auto!==true};
  if(debug.handles(action)){
    debugAsked++;try{while(linking)await linking;return await debug.run(action,data);}finally{debugAsked--;}
  }
  if(action==='send')return sendCode(host,data);
  if(servo.handles(action))return servo.run(action,{...data,host});
  if(GIVE_WAY.has(action))await debug.giveWay(action);
  if(LINK_WAITS.has(action))while(linking)await linking;
  switch(action){
    case 'detect':if(data?.look&&!data.manual)setupHost='';return detect(data?.look===true);
    case 'robots':return robots.list().filter(r=>r.kind==='ftc').map(r=>({name:r.name,host:hostOf(r.url)})).filter(r=>r.host);
    // On: a page uses the hub. Off (every 3 s off Setup, Calibrate, Simulate and Export): let it go when nothing else wants it.
    case 'usb-watch':if(data?.shown)return;wanted=data?.on===true;if(!wanted)letGo();return hubState(undefined,{reply:true});
    // The op mode Export just sent: Drive picks it when it next opens this robot, within the hour (env.selected).
    case 'select':{const name=typeof data?.opMode==='string'?data.opMode:'';if(!name||name.length>200)throw Error('No op mode to select.');sentOpMode={host,name,at:Date.now()};return true;}
    // Nothing runs on the robot from the website for these to claim, stop or log.
    case 'net-log':case 'competition':return;
    // Lets go of the hub, unless work or Drive's station is on it; the next action opens it again.
    case 'usb-recover':if(!usbBusy())letRobotGo();return {did:!usbBusy()&&TorqueUsb.close()?'closed':null};
    // STOPS THE OP MODE ON THE ROBOT and restarts the Robot Controller app: Setup's Take the robot back (web/takeover.js), only on its press.
    case 'take-back':
      if(host!=='usb'||!data.pressed)throw Error('Plug the Control Hub into this computer with a USB-C cable, then press Take the robot back.');
      if(sending||checking||servo.active())throw Error(BUSY_ROBOT);
      await over(host,data,c=>takeBack(c,rcUp));return true;
    case 'hub-rc-up':return hold(async()=>rcUp(await carrier('usb',data?.serial)));
    // STARTS THE ROBOT CONTROLLER APP when it isn't running.
    case 'rc-start':if(host==='usb')await hold(async()=>rcStart(await carrier('usb',data?.serial,data.pressed)));return true;
    case 'read-usb':{let c;const r=await hold(async()=>{c=await carrier('usb',data?.serial,data.pressed);return readThrough(await readUsb(c));});
      // Setup → Connect's Connect over USB, the one press that names the cable here: the cable's robot was chosen, as with Drive's Connect USB.
      if(comingBack&&data.pressed&&data.host==='usb')forgetTabRobot();
      // WRITES AND BUILDS ON ROBOT, and restarts the Robot Controller app: Torque's Wi-Fi link (web/wifi-link.js), never beside Torque Debug
      // or a send. It stops before it starts the build or the restart once Drive shows (still), so it never restarts under a Driver Station.
      if(!comingBack&&c.serial!==servoHub){servoHub=c.serial;servo.connected();}
      if(!comingBack&&!linking&&!debug.active()&&!debugAsked&&!sending&&!servo.active()){const job=hold(()=>putWifiLink(c,{onWrite:()=>window.toast?.(PUTTING),onHeld:text=>window.toast?.(text),still:()=>page!=='drive',backup:(n,t)=>keepCopy(c.serial,n,t)}))
        .then(put=>{const said=LINK_SAID[put];if(said)window.toast?.(said);},()=>{})
        .finally(()=>{if(linking===job){linking=null;void hubState().then(usbFn,()=>{});}});
        linking=job;void hubState().then(usbFn,()=>{});}
      return r;}
    case 'read-all':return readThrough(await over(host,data,c=>Wire.readConfigurations(c)));
    // Over the cable the hub itself comes first; a robot that has only just come up gets one more try, as the desktop's check.
    case 'check':{checking++;let serial=null;const talk=()=>over(host,data,c=>{serial=c.serial||null;return Wire.connectionCheck(c);});
      try{
        let steps;try{steps=await talk().catch(async e=>{if(!/not found|offline|closed/i.test(e?.message))throw e;await delay(1200);return talk();});}
        catch(e){let detail=e.message;
          // The robot holds one Driver Station at a time, and says only that it has one. Over the cable the hub can say who is on its
          // Wi-Fi (the desktop's usbWifiClients): most often a Driver Hub left on.
          if(host==='usb'&&/^Another Driver Station is connected/.test(detail)){
            const on=await over(host,{...data,noStart:true},async c=>(await c.shell('ip neigh show dev wlan0')).split(/\r?\n/)
              .map(l=>/^(\d+\.\d+\.\d+\.\d+)\s+lladdr\s+\S+\s+(REACHABLE|DELAY|PROBE)\b/.exec(l.trim())?.[1]).filter(Boolean)).catch(()=>[]);
            if(on.length)detail=`Another Driver Station is connected to this robot: a device on the robot’s own Wi-Fi (${on.join(', ')}), most likely a Driver Hub that is switched on. Turn it off, or close the Driver Station on it, then try again.`;}
          steps=[{name:'Talk to the robot',ok:false,detail}];}
        return [...(host==='usb'&&serial?[{name:'Control Hub on USB-C',ok:true,detail:serial}]:[]),...steps];
      }finally{checking--;}}
    case 'scan':return over(host,data,async c=>{
      const live=await Wire.rcHubs(c),onProgress=p=>scanned?.(p);
      if(live.length)onProgress({portals:RobotConfig.openHubs(live)});
      return Wire.scanDevices(c,{live,onProgress});
    });
    // WRITES ON ROBOT: these three change its saved configurations; configure and activate restart the Robot Controller app.
    case 'configure':{
      const robot=notesRobot;// another robot may be read while this one is written
      const saved=await over(host,data,c=>Wire.writeConfiguration(c,{name:data?.name,xml:data?.xml,replace:data?.replace===true,...(data?.base!==undefined?{base:data.base}:{}),...(data?.active!==undefined?{active:data.active}:{})}));
      if(robot)notes.set(robot,data?.name,RobotConfig.notesOf(data?.xml));
      return saved;
    }
    case 'activate':return over(host,data,c=>Wire.activateConfiguration(c,data?.name));
    case 'delete-config':return over(host,data,c=>Wire.deleteConfiguration(c,data?.name));
    case 'tuning-read':case 'tuning-write':return tuning(action,data);
  }
  throw Error(UNSUPPORTED[action]||'The website can’t do that with a robot yet. The Torque app on a computer can.');
}
const ignore=async()=>{};
let driveHeld=false;
window.addEventListener('deck-run-end',()=>{if(page==='drive'&&driveHeld)void navigate('drive');});
// Drive goes live only once Torque Debug's STOP has gone (5 s at most, debugStop), so that STOP can't stop an op mode the student
// INITs in Drive, as the desktop's setPage. The promise is for page(); other callers need not wait.
function navigate(next){
  const from=page;
  if(from==='simulation'&&next!==from)window.TorquePhysics.practiceInput(null);
  page=next;const stopped=Promise.allSettled([debug.pageChanged(next,from),servo.pageChanged(next,from)]).then(()=>{});
  // Drive waits for a calibration that is running: it goes live when that ends (deck-run-end).
  if(next==='drive'&&kept())driveHeld=true;
  else if(next==='drive')void stopped.then(()=>{if(page!==next)return;drive.pageChanged(next);driveHeld=false;});else{drive.pageChanged(next,kept()||debug.running());driveHeld=false;}
  render();resume.navigate(next);
  return stopped;
}
// Settings → Controllers' User 1 and User 2 for Drive's Driver Station (pads: can MOVE THE ROBOT), live only while Drive shows an open
// robot. robot() is first called from the controllers' poll, after drive exists.
const {station:pads,...controllerApi}=controllers({read,write,download:setupFile,practice:()=>page==='simulation',robot:()=>page==='drive'&&drive.isOpen(),preview:()=>page==='export'&&!!document.querySelector('#export-teleop')?.getClientRects().length});
// Hold one USB connection from identification through confirmation. Never
// take down a Driver Station, stop an op mode or run Setup work as part of a reset.
let resetting=false;
async function withResetHub(serial,run){
  if(drive.isOpen())throw Error('Press Close robot in Drive before resetting the Control Hub.');
  if(kept()||debug.active()||servo.active()||servo.pending()||usbPending()||opening||robotWork||holds||linking||sending||checking||changingWifi||updating||resetting)throw Error(BUSY_ROBOT);
  resetting=true;sending++;robotWork++;
  try{
    return await hold(async()=>{
      const c=await rawCarrier('usb',serial,true,false);
      return run(c,async()=>{
        // No Robot Controller installed is a valid state. A failed read is not.
        const ports=await c.shell('cat /proc/net/udp /proc/net/udp6 2>/dev/null');
        if(!/local_address/.test(ports))throw Error('Torque cannot verify that the robot is stopped.');
        if(/^\s*\d+:\s+[0-9A-F]+:5194\s/im.test(ports)&&!await robotIdle(shared(c)))
          throw Error('Stop the running op mode before resetting the Control Hub.');
      });
    });
  }finally{resetting=false;sending--;robotWork--;}
}

// Drive's Update Robot Controller, on the hub Drive has open over the cable: WRITES, REMOVES AND INSTALLS ON ROBOT (web/rc-update.js).
// Meanwhile carrier() and the other robot work are refused, as while code is sent, so Drive, Setup and Calibrate keep off the robot.
let updating=false;
const UPDATING='The Robot Controller update is still running. Leave the USB cable plugged in until Torque says it is done.';
const stillUpdating=()=>{if(updating)window.toast?.(UPDATING,8000);};
// Why Torque can't reload now, '' when it can. It only asks: nothing stops or closes.
window.TorqueWriting=()=>resetting?'Finish or cancel the Control Hub factory reset first.':updating?UPDATING:changingWifi||sending>0||linking||debug.installing()?'Torque is still working on the robot. Wait until it finishes, then try again.':'';
// Said as a robot is closed that still has to restart for its new configuration, before its Driver Station goes.
const stillOwed=()=>{const said=drive.owed(false);if(said)window.toast?.(said,8000);};
async function updateRobotController({file,replace,serial},progress){
  // Asked about this hub already (a file, or Remove and update), and the cable came out meanwhile.
  if(serial&&!(await TorqueUsb.devices().catch(()=>[])).length)throw Error('Plug the Control Hub in with USB-C, then press Update Robot Controller again.');
  const s=driven();
  if(s?.host!=='usb')throw Error((await TorqueUsb.devices().catch(()=>[])).length?'Drive is connected to this robot over Wi-Fi, and the update goes over the USB cable. Press Close robot, then Connect USB, then press Update Robot Controller again.':'Plug the Control Hub in with USB-C to update it.');
  if(updating||changingWifi||robotWork||sending||checking||servo.active()||debug.active())throw Error(BUSY_ROBOT);
  updating=true;sending++;robotWork++;
  try{const r=await hold(async()=>{await servo.idle();while(linking)await linking;
      return updateApp(shared(await rawCarrier('usb',s.serial)),{file,replace:replace===true,serial,progress,up:rcUp,start:rcStart});});
    // Closed meanwhile, so is the page that would have said how it ended, or asked for more. On another page only the end is said: Drive still asks for more itself.
    if(!drive.isOpen()||page!=='drive'&&(r.installed||r.upToDate))window.toast?.(r.installed?`Robot Controller ${r.versionName} is installed.${r.wifi?' The robot may stay on its own Wi-Fi. Press Join now in Control Hub tools.':''}`
      :r.upToDate?`The Robot Controller app is up to date (${r.versionName}).`:'The Robot Controller app was not updated. Open the robot in Drive and press Update Robot Controller again.',8000);
    return r;}
  // The robot was closed in Drive meanwhile, or another page shows: Drive's page can't say what went wrong.
  catch(e){if(!drive.isOpen()||page!=='drive')window.toast?.(e.message);throw e;}
  finally{updating=false;sending--;robotWork--;}
}
// Drive's FTC Driver Station: the desktop's own page in a frame over #robot-mount (web/station.js).
const drive=station({driverHub,render,pads,updateRobotController,carrier,robots,hardware,navigate,openTab,download:setupFile,notes,mount:()=>document.querySelector('#robot-mount'),
  dismissed:()=>{presses++;dismissed=true;forgetTabRobot();stillOwed();stillUpdating();letGo();},learn:(c,info)=>cableOut.learn(c,info),lost:ms=>void cableOut.lost(ms),
  // Setup's Configure Robot with nothing open: a press, so the hub on the cable opens as Done does (Chrome's picker if need be).
  openCable:async()=>show(await rawCarrier('usb',undefined,true),{pressed:true}),
  // The first of the hub's own Wi-Fi addresses where a robot answers, else null.
  reach:async()=>{const found=await Promise.all(HUB_HOSTS.map(h=>TorqueWifi.ping(h,1500).then(p=>p?.robot?h:null,()=>null)));return found.find(Boolean)??null;},
  // What to say when a robot answers there without Torque's Wi-Fi link, else ''.
  missing:async host=>{const p=await TorqueWifi.ping(host);return p.robot&&!p.helper?TorqueWifi.missing():'';},
  // The op mode Export just sent to this robot, once and within the hour, as ftc-info's select.
  selected:host=>{const s=sentOpMode;if(!s||s.host!==host||Date.now()-s.at>=3600e3)return null;sentOpMode=null;return s.name;}});
// The cable pulled while Drive is on it: Drive goes on over the same robot's Wi-Fi when it answers there (web/unplug.js), on whatever page shows.
const cableOut=unplug({drive,devices:TorqueUsb.devices,carrier,page:()=>page,calibrating:()=>kept(),toast:text=>window.toast?.(text),missing:TorqueWifi.missing,plug:PLUG,
  ping:host=>TorqueWifi.ping(host,1000),rcInfo:host=>Wire.rcInfo(TorqueWifi.open(host),{timeout:1500}),
  // Control Hub tools keeps which saved robot each hub is, by its serial (web/hub-wifi-view.js).
  saved:serial=>{const ftc=robots.list().filter(r=>r.kind==='ftc'&&hostOf(r.url)&&hostOf(r.url)!=='usb.control-hub'),id=read('hub-wifi-robots',{})[serial];
    return {own:ftc.filter(r=>r.id===id).map(r=>hostOf(r.url)),all:ftc.map(r=>hostOf(r.url))};},
  // A gamepad button or stick held at a switch does nothing until it is let go (pads.block).
  open:async(c,{host,name,...said})=>{opening=true;askedHost='';
    try{pads.block();
      const saved=await savedAt(host,said.network),r=await hold(()=>drive.open(c,saved||{url:host,kind:'ftc',name},said));
      // Setup's and Calibrate's "The Control Hub disconnected" (ui/simulation.js): this same robot is reached again.
      if(r?.opened)document.getElementById?.('hub-dropped')?.close();return r;
    }finally{opening=false;}},
  // That robot's Wi-Fi is lost and its cable is in: show() STARTS THE ROBOT CONTROLLER APP when it isn't running.
  back:async serial=>{pads.block();await show(await rawCarrier('usb',serial),{instead:true});}});
// A hub leaving ends a Torque Debug session over the cable at once, and the Servo Test (cable only); one over Wi-Fi carries on.
TorqueUsb.onChange?.(({why})=>{
  if(why==='unplugged'||why==='dropped'){debug.end('lost',{usbOnly:true});servo.unplugged();servoHub=null;}
  // A cable pulled during an update: Drive stays, to say so and wait for the cable (web/rc-update.js).
  if(why==='unplugged'&&!updating&&!resetting)void cableOut.left();
  if(why==='plugged'||why==='unplugged')void hubState(why==='plugged'?'+':'-').then(s=>usbFn?.(s),()=>{});
});
window.addEventListener('pagehide',()=>{debug.end('stopped');servo.end('stopped');});
// Before web/usb.js hushes the cable as the page goes, so the stop starts while it still can.
TorqueUsb.onLeave?.(()=>{debug.end('stopped');servo.end('stopped');});
// Before Torque reloads (web/screen.js): Torque Debug and the Servo Test end and Drive's Driver Station closes, so the robot gets its STOP. Settles within
// 3 s even when the robot doesn't answer.
// Refused, with nothing stopped, while the robot is being written. alone: the Wi-Fi change's own turn, before it writes.
window.TorqueLeaving=async({alone=false}={})=>{const why=!alone&&window.TorqueWriting();if(why)throw Error(why);letRobotGo();await Promise.race([Promise.allSettled([debug.stop(),servo.stop(),drive.close()]),delay(3000)]);};
// A Driver Station is open, Torque Debug or the Servo Test runs, or a robot read or write is on its way.
window.TorqueRobotBusy=()=>drive.isOpen()||debug.active()||servo.active()||holds>0||sending>0;
const bugAbout=()=>{const s=driven();return aboutText({...app,build:globalThis.document?.body?.dataset?.torqueBuild?.slice(0,8),link:s?(s.host==='usb'?'usb':'wifi'):TorqueUsb.current()?'usb':''});};
window.deck={
  askSetupName,setupNameKey:nameKey,
  setupNameProblem:(name,id)=>nameProblem(name)||window.TorqueWorkspace?.nameProblem(name,id)||'',
  web:true,webUsb:TorqueUsb.supported,resume,robotStorage,bootstrap:async()=>({app,hardware,state:snapshot()}),
  ...controllerApi,
  ...window.TorqueFiles,...window.TorqueServos,fieldCamera:window.TorqueCamera,motionModule:window.TorqueMotionModule,
  sim:window.TorquePhysics.sim,onSim:window.TorquePhysics.onSim,robotLink,connectAddress,onRobotScan:fn=>{scanned=fn;},
  onRobotDebug:debugFans.on,onRobotLink:linkFans.on,onRobotServo:servoFans.on,onUsbWatch:fn=>{usbFns.add(fn);return()=>usbFns.delete(fn);},
  // The website has no robot network watch or guided check, so these never hear anything.
  onRobotNet:()=>{},onRobotCheck:()=>{},
  onState:fn=>{onState=fn;},onNotice:fn=>{notice=fn;},onNetwork:()=>{},onAuth:()=>{},
  onWindowState:fn=>document.addEventListener('visibilitychange',()=>fn({hidden:document.hidden})),
  page:async next=>navigate(next),
  save:async data=>{
    const there=taken(data);
    if(there)throw Error(`${there.name} is already saved at this address${there.ssid?' and Wi-Fi name':''}. To keep both robots, enter the Wi-Fi name of this one.`);
    robots.upsert(data);render();
    if(robots.refused)return {unsaved:true};
    // A pending folder change remains available for download if the commit fails.
    try{await window.TorqueWorkspace?.flush();}catch{return {unsaved:true};}
  },
  // Drive showing that this robot couldn't be reached has nothing left to try again.
  remove:async id=>{robots.remove(id);const {error,robot}=drive.state();if(error&&robot?.id===id){presses++;forgetTabRobot();await drive.close();}render();await window.TorqueWorkspace?.flush();},
  devicePhoto:async tag=>{const file=window.DeckDeviceArt.PHOTOS[window.DeckDeviceArt.photoKey(tag)]?.[2]?.file;return file?"assets/mechanisms/"+file:null;},
  open,cancelOpen,openExternal:async address=>openTab(address),
  // Close robot: the student closed it, so nothing reopens it by itself until a press connects.
  close:async()=>{presses++;dismissed=true;forgetTabRobot();stillOwed();await drive.close();stillUpdating();letGo();},
  reload:async()=>drive.reload(),back:async()=>{},robotFocus:async()=>drive.focus(),
  stationLook:look=>drive.look(look),onStationTheme:fn=>drive.onStationTheme(fn),setTheme:theme=>drive.theme(theme),
  robotBattery:()=>drive.battery(),
  robotHeld:o=>robotHeld({...o,driving:drive.isOpen}),configureRobot:()=>drive.configureRobot(),onRobotConfig:fn=>drive.onRobotConfig(fn),
  bounds:ignore,overlay:ignore,touchKeyboard:ignore,keepAwake,holdAwake,
  network:async()=>network,scan:async()=>[],fullscreen:()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen(),
  themes:(action,data)=>appearance('themes',action,data),fonts:(action,data)=>appearance('fonts',action,data),
  themeGuide:async()=>openTab(new URL('THEMES.txt',location.href).href),
  savePinout:async({name,data,kind})=>setupFile(name+'.'+kind,kind==='png'?Uint8Array.from(atob(data),x=>x.charCodeAt(0)):data),
  bugReport:async report=>openReport(report,bugAbout()),
  bugReportBrowser:async report=>{const {name,text,message}=savedCopy(report,bugAbout());const path=await setupFile(name,text);return {message:window.TorqueWorkspace?'Saved '+path+'.':message};},
  updateInfo:async()=>app,updateState:async()=>app,updateCheck:offline.check,
  programmerButton:(box,kind)=>programmerButton(box,kind,text=>notice?.(text)),
  onProjectOpen:fn=>{openProject=fn;},
  webReady:()=>{
    setupBrowserUI({app,robot:{show,auto:()=>false}});setupNetwork({robots,open});
    setupHubReset({usb:TorqueUsb,withHub:withResetHub});
    setupHubWifi({usb:TorqueUsb,wifi:TorqueWifi,cable,alone,overWifi:()=>wifiHeld(driven()),robots,open,read,write,render,keep:keepCopy,resume});
    const file=window.TorqueStorageUI.mount();
    resume.mount(navigate);openTabRobot();
    if(file){navigate('setup');void openProject(file);}
  }
};
