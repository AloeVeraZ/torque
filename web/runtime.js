// The renderer uses the same interface as Electron. All persistent data stays on this device.
import {RobotAddresses,normalizeUrl} from '../src/robot-addresses.cjs';
import * as geometry from '../src/sim-geometry.cjs';
import {createResume} from './resume.js';
import {askSetupName,nameKey,nameProblem} from './robot-names.js';
import {setupNetwork} from './network.js';
import {controllers} from './controllers.js';
import {setupBrowserUI,inspectUSB,offline,programmerButton} from './screen.js';
import {TorqueUsb} from './usb.js';
import {TorqueWifi} from './wifi.js';
import Wire from '../ui/ftc/robot-wire.js';
import RobotConfig from '../ui/ftc/robot-config.js';
import {putWifiLink} from './wifi-link.js';

const resume=createResume(window.TorqueWorkspace?.id);
const robotStorage=window.TorqueWorkspace?.storage||window.TorqueTemporary?.storage||localStorage;
const read=(key,fallback)=>{try{return JSON.parse(robotStorage.getItem('torque-web:'+key))??fallback;}catch{return fallback;}};
const write=(key,data)=>robotStorage.setItem('torque-web:'+key,JSON.stringify(data));
const app={version:TORQUE_VERSION,channel:'testing'};
const hardware={model:'Web browser',platform:'web',display:{width:screen.width,height:screen.height,scale:devicePixelRatio}};
const network={native:false,connected:false,ssid:''};
class BrowserRobots extends RobotAddresses {
  constructor(){super();const saved=read('robots',null);if(Array.isArray(saved?.robots))this.data=saved;}
  save(){
    try{write('robots',this.data);}
    catch(e){
      this.data=read('robots',null)||{version:2,robots:[],lastId:null};
      throw e.name==='QuotaExceededError'?Error('There is no room to save this robot. Free space in this browser or choose a robot folder.'):e;
    }
  }
}
const robots=new BrowserRobots();
let page='drive',onState,notice,awake=false,lock,openProject;
const snapshot=()=>({page,network,loading:false,url:'',title:'',error:'',robot:null,robots:robots.list()});
function render(){onState?.(snapshot());}
function openTab(address,robot=false){
  const url=normalizeUrl(address);
  const tab=window.open('about:blank','_blank');
  if(!tab){
    const error=Error('Allow pop-ups for Torque to open this page.');
    window.TorqueAccessHelp?.(error,{popup:true,retry:()=>{try{openTab(address,robot);}catch(e){window.toast?.(e.message);}}});
    throw error;
  }
  // Chrome shows about:blank until the page answers, and a robot's page answers only over its Wi-Fi: say so meanwhile.
  try{
    tab.document.title='Opening '+url;
    for(const text of ['Opening '+url+' …',...robot?['If the robot’s page doesn’t open, this computer is not on the robot’s Wi-Fi. A USB cable alone can’t open the robot’s pages in a browser. Join the robot’s Wi-Fi in your computer’s Wi-Fi settings, then reload this tab.']:[]])
      tab.document.body.append(Object.assign(tab.document.createElement('p'),{textContent:text}));
  }catch{}
  tab.opener=null;tab.location.replace(url);
}
async function open(input){
  const r=input.id?robots.get(input.id):input;
  const url=new URL(normalizeUrl(r.url));
  if(url.hostname==='usb.control-hub')return inspectUSB();
  if(r.kind==='ftc'&&!url.port)url.port='8080';
  openTab(url.href,true);
  // The browser can confirm a tab was opened, but cannot read the other origin's connection state.
  robots.upsert(r,{opened:true});render();
}
function download(name,content){
  const href=URL.createObjectURL(new Blob([content])),a=document.createElement('a');
  a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
  return name;
}
let db;
async function appearance(store,action,data){
  if(action==='export-colour')return download(data.name+'.torque-colour.json',data.text);
  db??=new Promise((resolve,reject)=>{
    const r=indexedDB.open('torque-appearance',1);
    r.onupgradeneeded=()=>{for(const s of ['themes','fonts'])r.result.createObjectStore(s,{keyPath:'id'});};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  const database=await db;
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(store,action==='list'?'readonly':'readwrite'),items=tx.objectStore(store);
    const value=action==='save'&&store==='fonts'?{...data,id:'font-'+crypto.randomUUID()}:data;
    const req=action==='list'?items.getAll():action==='remove'?items.delete(data):items.put(value);
    tx.oncomplete=()=>resolve(action==='save'?value:req.result);
    tx.onabort=()=>reject(tx.error);
  });
}
async function keepAwake(enabled){
  awake=enabled;
  if(!awake){await lock?.release();lock=null;return;}
  if(document.hidden||!navigator.wakeLock||lock&&!lock.released)return;
  lock=await navigator.wakeLock.request('screen');
  if(!awake)await lock.release();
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
// robot work (ui/ftc/robot-wire.js). Live tuning, Servo Test and sending code still need the desktop app this round.
const NO_USB='USB access is unavailable in this browser. Join the robot’s Wi-Fi, or set up your robot here and save the configuration as a file.';
const PLUG='Plug in the Control Hub with USB-C, or join its Wi-Fi. Torque connects by itself; if it doesn’t, press Connect USB.';
// Chrome lets this site use a hub only after someone chooses it once in its picker.
const FIRST='Plug in the Control Hub with USB-C and press Connect USB, or join its Wi-Fi.';
const LIVE='Live tuning and Servo Test need the Torque app on a computer for now.';
const HUB_PORTS='The website can’t read what is plugged into the Control Hub’s own USB ports yet. The Torque app on a computer shows them.';
const UNSUPPORTED={'usb-dashboard':'Program & Manage opens over the robot’s Wi-Fi. Join it, then press Program & Manage.',
  send:'The website can’t send code to the robot yet. Save the code here, then open Drive → Program & Manage to upload it to the Hub.',
  'hub-usb':HUB_PORTS,'hub-usb-drops':HUB_PORTS,'hub-usb-camera':HUB_PORTS,limelight:HUB_PORTS};
const CHOOSE='Press Connect USB and choose the Control Hub.';
// The hub the person opened with Connect USB, or the one named. Another hub is used only when it is the only one plugged in, so
// a write never goes to a Control Hub nobody chose.
async function carrier(host,serial){
  if(host!=='usb')return TorqueWifi.open(host);
  const open=TorqueUsb.current()?.serial;
  if(serial&&open&&serial!==open)throw Error(CHOOSE);
  if(open)return TorqueUsb.open(open);
  const hubs=await TorqueUsb.devices();
  if(serial&&hubs.some(h=>h.serial===serial))return TorqueUsb.open(serial);
  if(hubs.length===1)return TorqueUsb.open(hubs[0].serial);
  // Chrome lets a site use a USB device only after someone picks it once, and the picker opens only on a press. So the first
  // press that needs the robot opens it there and then; background checks never do (they have no press).
  if(TorqueUsb.supported&&globalThis.navigator?.userActivation?.isActive){const picked=await TorqueUsb.choose();if(picked)return TorqueUsb.open(picked);}
  throw Error(!TorqueUsb.supported?NO_USB:hubs.length?CHOOSE:read('hub-seen',false)?PLUG:FIRST);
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
async function over(host,data,task){return hold(async()=>{
  const c=await carrier(host,data?.serial);
  if(c.kind==='usb'&&data?.noStart!==true)await rcStart(c);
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
  const out={};
  for(const f of files.slice(0,20)){const xml=await c.shell(`cat '/sdcard/FIRST/${f.replace(/'/g,'')}'`).catch(()=>'');if(/<Robot\b/.test(xml))out[f.replace(/\.xml$/i,'')]=xml;}
  const names=Object.keys(out);if(!names.length)return none;
  const info=await Wire.rcInfo(c),active=typeof info?.activeConfigName==='string'&&out[info.activeConfigName]?info.activeConfigName:null;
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
  const robot=r?.deviceName;if(!robot||!r.files)return r;notesRobot=robot;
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
    const c=await carrier('usb',serial);
    if(c.serial!==serial)throw Error(`These tuning checks belong to Control Hub ${serial}, and a different Control Hub is plugged in. Plug in Control Hub ${serial} with USB-C, then try again.`);
    const active=await readUsb(c,config.slice(0,config.lastIndexOf('-'))),name=active.active?.name,xml=active.files?.[name];
    if(active.active?.guessed||!xml||name+'-'+window.DeckTune.hash(xml)!==config)throw Error('The active configuration changed. Refresh the Control Hub configuration before syncing.');
    if(action==='tuning-read'){
      const body=await c.shell(`if [ -f ${file} ]; then head -c ${TUNING_LIMIT+1} ${file}; else echo missing; fi`);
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
// Leaving Setup lets go of the hub (usb-watch), but never in the middle of work that takes several steps on it.
let holds=0,closeLater=false;
async function hold(task){holds++;try{return await task();}finally{if(!--holds&&closeLater){closeLater=false;TorqueUsb.close();}}}
const LINK_SAID={true:'Torque put its Wi-Fi link on this robot, so it connects over the robot’s Wi-Fi too. The Robot Controller app restarted.',
  undone:'Torque couldn’t put its Wi-Fi link in this robot’s OnBot Java, so it put the robot’s code back as it was. Your op modes are as they were.',
  rebuild:'Torque couldn’t finish putting its Wi-Fi link on this robot. Open Drive → Program & Manage, then OnBot Java, and press Build so your op modes are on the robot.',
  broken:'OnBot Java on this robot doesn’t build. Open Drive → Program & Manage, then OnBot Java, to see why.'};
const HUB_HOSTS=['192.168.43.1','192.168.49.1'];
async function detect(){
  const hubs=TorqueUsb.supported?await TorqueUsb.devices().catch(()=>[]):[];
  const open=TorqueUsb.current()?.serial;
  if(hubs.length){if(!read('hub-seen',false))try{write('hub-seen',true);}catch{}return {usb:{found:true,serial:hubs.find(h=>h.serial===open)?.serial??hubs[0].serial,plugged:true,state:'device'},wifi:null};}
  let message=!TorqueUsb.supported?NO_USB:read('hub-seen',false)?PLUG:FIRST;
  // Saved robots, and where a Control Hub (192.168.43.1) or a Robot Controller phone (192.168.49.1) puts itself on its own Wi-Fi,
  // all at once, so joining the robot's Wi-Fi is all it takes.
  const named=new Map();
  for(const r of robots.list().filter(r=>r.kind==='ftc'))try{const h=new URL(normalizeUrl(r.url)).hostname;if(!named.has(h))named.set(h,r.name||'');}catch{}
  // Asking a local address brings up Chrome's local network prompt, so a visitor who never had a robot here isn't asked about one.
  const lan=await globalThis.navigator?.permissions?.query({name:'local-network-access'}).then(p=>p.state,()=>null);
  if(named.size||lan==='granted'||read('hub-seen',false))for(const h of HUB_HOSTS)if(!named.has(h))named.set(h,'');
  const found=await Promise.all([...named].map(async([host,name])=>({host,name,...await TorqueWifi.ping(host).catch(()=>({}))})));
  const live=found.find(f=>f.helper);
  if(live)return {usb:{found:false,message},wifi:{ssid:'',robot:true,reachable:true,host:live.host,name:live.name}};
  const bare=found.find(f=>f.robot);if(bare)message=TorqueWifi.missing(bare.host);
  return {usb:{found:false,message},wifi:null};
}
let scanned;
async function robotLink(action,data){
  const host=data?.host==='usb'||data?.host==null?'usb':data.host;
  switch(action){
    case 'detect':return detect();
    case 'robots':return robots.list().filter(r=>r.kind==='ftc');
    // Setup, Calibrate and Export all closed: let go of the hub (web/usb.js waits for work still running on it).
    case 'usb-watch':if(data?.on===false){if(holds)closeLater=true;else TorqueUsb.close();}else closeLater=false;return;
    // Nothing runs on the robot from the website for these to claim, stop or log.
    case 'net-log':case 'select':case 'competition':return;
    case 'debug-claim':case 'debug-release':case 'debug-stop':case 'servo-test-stop':return true;
    case 'debug-camera':case 'servo-test-set':return false;
    // Lets go of the hub; the next action opens it again.
    case 'usb-recover':return {did:TorqueUsb.close()?'closed':null};
    case 'hub-rc-up':return hold(async()=>rcUp(await carrier('usb',data?.serial)));
    case 'rc-start':if(host==='usb')await hold(async()=>rcStart(await carrier('usb',data?.serial)));return true;
    case 'read-usb':{let c;const r=await hold(async()=>{c=await carrier('usb',data?.serial);return readThrough(await readUsb(c));});void hold(()=>putWifiLink(c)).then(put=>{const said=LINK_SAID[put];if(said)window.toast?.(said);});return r;}
    case 'read-all':return readThrough(await over(host,data,c=>Wire.readConfigurations(c)));
    case 'check':return over(host,data,c=>Wire.connectionCheck(c)).catch(e=>[{name:'Talk to the robot',ok:false,detail:e.message}]);
    case 'scan':return over(host,data,async c=>{
      const live=await Wire.rcHubs(c),onProgress=p=>scanned?.(p);
      if(live.length)onProgress({portals:RobotConfig.openHubs(live)});
      return Wire.scanDevices(c,{live,onProgress});
    });
    // WRITES ON ROBOT: these three change its saved configurations; configure and activate restart the Robot Controller app.
    case 'configure':{
      const saved=await over(host,data,c=>Wire.writeConfiguration(c,{name:data?.name,xml:data?.xml,replace:data?.replace===true}));
      if(notesRobot)notes.set(notesRobot,data?.name,RobotConfig.notesOf(data?.xml));
      return saved;
    }
    case 'activate':return over(host,data,c=>Wire.activateConfiguration(c,data?.name));
    case 'delete-config':return over(host,data,c=>Wire.deleteConfiguration(c,data?.name));
    case 'tuning-read':case 'tuning-write':return tuning(action,data);
  }
  if(/^(debug|servo-test)-/.test(action))throw Error(LIVE);
  throw Error(UNSUPPORTED[action]||'The website can’t do that with a robot yet. The Torque app on a computer can.');
}
const ignore=async()=>{};
function navigate(next){
  if(page==='simulation'&&next!==page)window.TorquePhysics.practiceInput(null);
  page=next;render();resume.navigate(next);
}
window.deck={
  askSetupName,setupNameKey:nameKey,
  setupNameProblem:(name,id)=>nameProblem(name)||window.TorqueWorkspace?.nameProblem(name,id)||'',
  web:true,webUsb:TorqueUsb.supported,resume,robotStorage,bootstrap:async()=>({app,hardware,state:snapshot()}),
  ...controllers({read,write,download,practice:()=>page==='simulation'}),
  ...window.TorqueFiles,...window.TorqueServos,fieldCamera:window.TorqueCamera,motionModule:window.TorqueMotionModule,
  sim:window.TorquePhysics.sim,onSim:window.TorquePhysics.onSim,robotLink,onRobotScan:fn=>{scanned=fn;},
  onState:fn=>{onState=fn;},onNotice:fn=>{notice=fn;},onNetwork:()=>{},onAuth:()=>{},
  onWindowState:fn=>document.addEventListener('visibilitychange',()=>fn({hidden:document.hidden})),
  page:async next=>navigate(next),
  save:async data=>{
    robots.upsert(data);render();
    // A pending folder change remains available for download if the commit fails.
    try{await window.TorqueWorkspace?.flush();}catch{return {unsaved:true};}
  },
  remove:async id=>{robots.remove(id);render();await window.TorqueWorkspace?.flush();},
  devicePhoto:async tag=>{const file=window.DeckDeviceArt.PHOTOS[tag]?.[2]?.file;return file?"assets/mechanisms/"+file:null;},
  open,openExternal:async address=>openTab(address),
  bounds:ignore,overlay:ignore,touchKeyboard:ignore,keepAwake,
  network:async()=>network,scan:async()=>[],fullscreen:()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen(),
  themes:(action,data)=>appearance('themes',action,data),fonts:(action,data)=>appearance('fonts',action,data),
  themeGuide:async()=>openTab(new URL('THEMES.txt',location.href).href),
  savePinout:async({name,data,kind})=>download(name+'.'+kind,kind==='png'?Uint8Array.from(atob(data),x=>x.charCodeAt(0)):data),
  bugReport:async report=>{download('Torque report.json',JSON.stringify(report,null,2));return {saved:true};},
  updateInfo:async()=>app,updateState:async()=>app,updateCheck:offline.check,
  programmerButton:(box,kind)=>programmerButton(box,kind,text=>notice?.(text)),
  onProjectOpen:fn=>{openProject=fn;},
  webReady:()=>{
    setupBrowserUI({app});setupNetwork({robots,open});
    const file=window.TorqueStorageUI.mount();
    resume.mount(navigate);
    if(file){navigate('setup');void openProject(file);}
  }
};
