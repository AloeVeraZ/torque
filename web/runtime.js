// The renderer uses the same interface as Electron. All persistent data stays on this device.
import {RobotAddresses,normalizeUrl} from '../src/robot-addresses.cjs';
import * as geometry from '../src/sim-geometry.cjs';
import {createResume} from './resume.js';
import {askSetupName,nameKey,nameProblem} from './robot-names.js';
import {setupNetwork} from './network.js';
import {controllers} from './controllers.js';
import {setupBrowserUI,inspectUSB,offline,programmerButton} from './screen.js';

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
const readOnly=!window.TorqueHub.supported?'USB access is unavailable in this browser. You can set up your robot here and save the configuration as a file.':'Check USB reads the Hub’s software versions. Changes to your robot stay in this project.';
async function robotLink(action){
  switch(action){
    case 'detect':return {usb:{found:false,message:readOnly},wifi:null};
    case 'robots':return robots.list().filter(r=>r.kind==='ftc');
    case 'usb-watch':case 'net-log':return;
    default:throw Error(readOnly);
  }
}
const ignore=async()=>{};
function navigate(next){
  if(page==='simulation'&&next!==page)window.TorquePhysics.practiceInput(null);
  page=next;render();resume.navigate(next);
}
window.deck={
  askSetupName,setupNameKey:nameKey,
  setupNameProblem:(name,id)=>nameProblem(name)||window.TorqueWorkspace?.nameProblem(name,id)||'',
  web:true,webUsb:window.TorqueHub.supported,resume,robotStorage,bootstrap:async()=>({app,hardware,state:snapshot()}),
  ...controllers({read,write,download,practice:()=>page==='simulation'}),
  ...window.TorqueFiles,...window.TorqueServos,fieldCamera:window.TorqueCamera,motionModule:window.TorqueMotionModule,
  sim:window.TorquePhysics.sim,onSim:window.TorquePhysics.onSim,robotLink,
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
