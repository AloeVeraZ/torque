// Drive's FTC Driver Station on the website: the desktop's own page (ui/ftc/index.html) in a frame over #robot-mount, and
// window.TorqueStation, what web/station-host.js turns into its ftcHost (src/ftc-preload.cjs). This side does what src/main.cjs
// does for the desktop's view: openFtc, usbRelink, readCableHub, closeRobot and the ftc-* handlers, over the website's carrier.
import Wire from '../ui/ftc/robot-wire.js';

const delay=ms=>new Promise(r=>setTimeout(r,ms));
const OFFLINE=new Set(['setup','calibrate','export','simulation']);
const said={
  manage:'Program & Manage opens over the robot’s Wi-Fi. Join the robot’s Wi-Fi, then open Program & Manage again.',
  starting:'Starting the Robot Controller app on the robot…',
  capture:'In the browser, User 1 is the first gamepad this computer found and User 2 the second. To swap them, unplug both, then plug them back in in that order.',
  fullscreen:'The browser blocked full screen. Try the full screen option in your browser menu.'
};

export function station(env){
  // The page's own document: #robot-mount comes later, once the app's screens are put on the page.
  const doc=globalThis.document,win=globalThis.window;
  let cur=null,link=null,frame=null,st={},page='drive',appTheme='system',look=null,openPage=null,listeners=new Map();
  const themeFns=new Set(),configFns=new Set();let opens=0;
  const usb=()=>cur?.c.kind==='usb',host=()=>usb()?'usb':cur.c.host;
  const emit=(name,value)=>{for(const fn of listeners.get(name)||[])try{fn(value);}catch{}};
  const on=name=>fn=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);return()=>listeners.get(name)?.delete(fn);};
  const shown=()=>page==='drive'&&!st.error&&!st.loading;
  const hidden=()=>!!doc.hidden||!shown();
  let wasHidden=null;
  // What the desktop's fitView and windowState tell the station: whether Drive shows it (gamepads rest when not), and whether anyone can see it.
  function tell(){
    if(frame)frame.hidden=!!st.error||!!st.loading;
    emit('active',shown());
    const h=hidden();if(h!==wasHidden){wasHidden=h;emit('windowState',{hidden:h});}
  }
  function set(next){st={...st,...next};tell();env.render();}
  const note=text=>emit('linkNote',text);
  // Returning to Drive can finish opening the station after a student has
  // opened the menu. Focusing the frame would dismiss it and take its keys.
  function focus(){
    if(!frame||!shown()||doc.hidden||doc.querySelector('#menu:not([hidden]),#wifi-popover:not([hidden]),dialog[open]'))return;
    try{frame.focus();frame.contentWindow?.focus();}catch{}
  }
  // Stops a running op mode the way the desktop's deckShutdown does: INIT of the stop op mode, three times, and gamepads at rest.
  function shutdown(f=frame){try{f?.contentWindow?.deckShutdown?.();}catch{}}

  // ---- the link: one shared Driver Station link (web/link.js), whose packets can MOVE THE ROBOT
  function attach(mine,l){
    link=l;mine.waiting='';env.render();l.onPacket(bytes=>{if(link===l)emit('packet',bytes);});
    l.onClose?.(()=>{if(link!==l)return;link=null;env.render();if(cur===mine)void relink(mine);});
    // Every hub on its own Wi-Fi is 192.168.43.1, so whoever answers there is asked for its name again each time.
    note('');if(mine.c.kind!=='usb')mine.hub=null;if(!mine.hub)void readHub(mine,l);
  }
  // A robot that could not be written to the list (browser storage full) can still be driven: said once.
  let saveSaid=false;
  const keep=(robot,how)=>{try{return env.robots?.upsert?.(robot,how)||robot;}catch(e){if(!saveSaid){saveSaid=true;win.toast?.(e.message);}return robot;}};
  // What the status line says while a robot over Wi-Fi is looked for, ms after its link went: '' keeps "Looking for robot at" for one that
  // simply doesn't answer, any other reason is said, and after 10 s so is what to do.
  async function wifiNote(mine,e,ms){
    let why=e.code==='lost'?'':e.code==='held'?`${e.message} Disconnect it there, and Torque connects by itself.`:e.message;const at=`Looking for robot at ${mine.host}.`;
    if(ms<10000)return why;
    // A robot without Torque's link looks the same as none until it is asked. Each time: an app still starting answers before its link does.
    if(e.code==='lost')why=await env.missing?.(mine.host)||'';
    if((await globalThis.TorqueUsb?.devices?.().catch(()=>[]))?.length)return `${why||at} To use the USB cable instead, press Close robot, then Connect USB.`;
    return why||`${at} Check that the robot is switched on. If its address changed, press Close robot, then connect again.`;
  }
  // The link ended while the station is open (cable out, Wi-Fi lost): try again, sooner at first, until it is back or the robot is closed.
  // The page stays and keeps searching meanwhile, so nothing has to be pressed when the robot comes back. As usbRelink.
  async function relink(mine,first=250,given=null){
    if(mine.relinking)return;mine.relinking=true;const began=Date.now();
    try{
      for(let wait=first;cur===mine&&!link;wait=Math.min(Math.max(wait*2,250),2000)){
        if(wait)await delay(wait);if(cur!==mine||link)return;
        try{
          const c=given||await env.carrier(mine.host,mine.serial);given=null;const l=await c.robocol();
          if(cur!==mine){await l.close();return;}
          mine.c=c;attach(mine,l);return;
        }catch(e){const text=mine.waiting||(mine.starting?said.starting:mine.host==='usb'?e.message:await wifiNote(mine,e,Date.now()-began));
          if(cur===mine){note(text);if(mine.host!=='usb')env.lost?.(Date.now()-began);}}
      }
    }finally{mine.relinking=false;if(cur===mine&&!link)void relink(mine);}
  }
  // The hub that answered: its name as its Robot Controller gives it, read once the link is up (its web server can start a little after).
  async function readHub(mine,l){
    for(let i=0;i<5&&cur===mine&&link===l&&!mine.hub;i++){if(i)await delay(2000);
      const info=mine.info||await Wire.rcInfo(mine.c),text=v=>typeof v==='string'?v:'',name=text(info?.deviceName)||text(info?.networkName);
      mine.info=null;if(cur===mine)env.learn?.(mine.c,info);
      if(cur!==mine||link!==l||!name)continue;mine.hub=name;
      if(mine.name!==name){mine.name=name;emit('robotName',name);}
    }
  }

  // ---- what the frame's ftcHost calls (src/ftc-preload.cjs, answered as src/main.cjs answers it)
  const open1=()=>{if(!cur)throw Error('No FTC robot is open.');};
  let stationWork=0;
  const api={
    info(){open1();const open=openPage,select=env.selected?.(host()),{carried,owed}=cur,ended=[cur.ended,owed].filter(Boolean).join(' ');openPage=null;cur.carried=cur.ended=cur.owed='';wasHidden=hidden();
      return {name:cur.robot.name||cur.c.host,host:host(),address:cur.c.host,ssid:cur.name||(usb()?'':cur.robot.ssid||cur.network),controllerCount:2,
        ...env.hardware,steamDeck:false,...(select?{select}:{}),...(open?{open}:{}),...(carried?{carried}:{}),...(ended?{ended}:{}),...(owed?{owed:true}:{}),theme:appTheme,look,fullscreen:doc.fullscreenElement===frame,hidden:wasHidden};},
    // can MOVE THE ROBOT: every Driver Station packet the page makes, gamepads and op mode commands included.
    send(bytes){if(link&&bytes&&typeof bytes.length==='number')link.send(new Uint8Array(bytes));},
    // The saved robot as it is now, so an edit made in Settings while Drive is open stays.
    battery(volts){
      if(!cur||!link)return;
      cur.battery=Number.isFinite(volts)&&volts>0?{volts,low:Math.min(cur.battery?.low??Infinity,volts),at:performance.now()}:null;
    },
    connected(){const now=cur&&env.robots?.find?.(cur.robot.id);if(!now)return;cur.robot=keep(now,{connected:true});set({robot:cur.robot});},
    onPacket:on('packet'),onTheme:on('theme'),onLook:on('look'),onFullscreen:on('fullscreen'),onOpen:on('open'),onRobotName:on('robotName'),onLinkNote:on('linkNote'),
    onActive(fn){const off=on('active')(fn);queueMicrotask(()=>{try{fn(shown());}catch{}});return off;},
    onWindowState:on('windowState'),
    async pickTheme(pick){open1();const kind=pick?.kind,id=pick?.id;
      if(!['theme','colour'].includes(kind)||typeof id!=='string'||!id||id.length>80)throw Error('Unknown theme or colour.');
      for(const fn of themeFns)fn({kind,id});return true;},
    // The student closed the robot in the Driver Station's own bar: said first, so nothing reopens it while it closes.
    async closeRobot(){open1();env.dismissed?.();await close();return true;},
    async fullscreen(){open1();
      try{if(doc.fullscreenElement===frame)await doc.exitFullscreen();else await frame.requestFullscreen();}catch{throw Error(said.fullscreen);}
      return doc.fullscreenElement===frame;},
    // Something the station has to say once Drive no longer shows it.
    say(text){win.toast?.(String(text),8000);},
    // Escape in the browser always leaves full screen, so which menu is open changes nothing here.
    menuOpen(){},
    async openSettings(){open1();env.navigate('connect');return true;},
    async programAndManage(){open1();const h=usb()?await env.reach?.().catch(()=>null):cur.c.host;if(!h||typeof h!=='string')throw Error(said.manage);
      env.openTab(`http://${h.includes(':')?`[${h}]`:h}:8080/`);return true;},
    async devicePhoto(tag){const file=globalThis.DeckDeviceArt?.PHOTOS?.[globalThis.DeckDeviceArt.photoKey(tag)]?.[2]?.file;return file?new URL('assets/mechanisms/'+file,doc.baseURI).href:null;},
    async saveFile({name,data,kind}={}){open1();if(!['png','svg'].includes(kind)||typeof data!=='string')throw Error('Choose PNG or SVG.');
      const safe=String(name||'pinout').replace(/[\\/:*?"<>|]+/g,' ').trim().slice(0,80)||'pinout';
      return env.download(`${safe}.${kind}`,kind==='png'?Uint8Array.from(atob(data),x=>x.charCodeAt(0)):data);},
    async wiringNotes({robot,name,notes}={}){open1();const r=String(robot||'').slice(0,80),n=String(name||'').slice(0,80);
      if(notes!==undefined){const json=JSON.stringify(notes??{});if(json.length>20000)throw Error('Too many notes.');env.notes.set(r,n,json==='{}'?null:JSON.parse(json));}
      return env.notes.get(r,n)||null;},
    async rcHubs(){open1();return Wire.rcHubs(cur.c);},
    async rcInfo(){open1();const info=await Wire.rcInfo(cur.c);if(!info)return null;const {passphrase,...shown}=info;return {...shown,usb:usb()};},
    // Settings → Robot Controller on a Control Hub: its name, Wi-Fi password and channel, applied as Manage applies them.
    async rcNetwork(values){open1();const mine=cur,before=await Wire.rcInfo(mine.c);
      if(!before||cur!==mine)throw Error('The robot did not answer. Check that it is connected, then try again.');
      if(!before.isREVControlHub)throw Error('A Robot Controller phone keeps its own Wi-Fi settings: change them on the phone.');
      const name=String(values?.name??'').trim(),password=typeof values?.password==='string'?values.password:'',channel=typeof values?.channel==='string'?values.channel:'';
      if(name.length<2||name.length>32||/\s/.test(name))throw Error('The robot name must be 2 to 32 characters, with no spaces.');
      if(new TextEncoder().encode(name).length>32)throw Error('Shorten the robot name. A Wi-Fi name can use up to 32 bytes.');
      if(password&&!/^[\x20-\x7e]{8,63}$/.test(password))throw Error('The Wi-Fi password must be 8 to 63 letters, numbers or symbols.');
      const body=[['name',name],...(password?[['password',password]]:[]),...(channel?[['channelName',channel]]:[])].map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&');
      const old=before.networkName||before.deviceName,failed='Torque could not send the Wi-Fi settings. Check the robot connection and try again.';
      // Over Wi-Fi the robot answered just before and drops its network as it takes the new one, so a request that then times out or
      // loses the network may still have been taken: asked again 3 s later, a robot still under its old name did not take it, and one
      // that has gone (or answers with the new name) did (rcNetworkSettings).
      let r;try{r=await mine.c.http('POST','/changeNetworkSettings',body,{timeout:15000});}
      catch(e){if(mine.c.kind==='usb'||e?.code!=='timeout'&&e?.code!=='lost')throw Error(failed);
        await delay(3000);const now=await Wire.rcInfo(mine.c).catch(()=>null);
        if(now&&old!==name&&(now.networkName||now.deviceName)===old)throw Error('The robot still has its old Wi-Fi name, so it did not take the new settings. Try again.');r={status:200,text:''};}
      if(r.status!==200)throw Error(`The robot did not take the new Wi-Fi settings${r.text?`: ${r.text}`:'.'}`);
      // Robots saved on its old network move to the new one.
      if(old&&old!==name&&env.robots)for(const saved of env.robots.list().filter(x=>x.ssid===old)){let moved;
        // The robot has the new name already: a list that cannot be written is said, not thrown as a change that failed.
        try{moved=env.robots.upsert({...saved,ssid:name});env.robots.updateTitle?.(moved.id,name);}catch(e){win.toast?.(e.message);break;}
        if(cur?.robot.id===moved.id){cur.robot=moved;set({robot:moved,title:moved.name});}}
      if(cur===mine){env.learn?.(mine.c,{deviceName:name,networkName:name,passphrase:password||before.passphrase});mine.name=name;mine.hub=name;emit('robotName',name);}
      env.render();return {name,renamed:old!==name,newPassword:!!password};},
    useConfiguration(c){if(cur&&typeof c?.xml==='string'&&c.xml.length<200000&&typeof c.name==='string')for(const fn of configFns)fn({name:c.name,xml:c.xml});},
    // env.pads (web/controllers.js's station): Settings → Controllers picks User 1 and User 2. Without it the browser's own order stands.
    async controllerCapture(n){open1();if(env.pads)return env.pads.capture(n);throw Error(said.capture);},
    // Self Inspect's Driver Hub on this computer's cable (web/driver-hub.js), read only. choose opens the browser's list, so it runs in the press.
    async inspectDriverHub(){return env.driverHub.read(text=>emit('driverHubNote',text));},
    async chooseDriverHub(){return env.driverHub.choose(text=>emit('driverHubNote',text));},onDriverHubNote:on('driverHubNote')
  };
  for(const name of ['rcInfo','rcNetwork']){
    const operation=api[name];
    api[name]=async(...args)=>{stationWork++;try{return await operation(...args);}finally{stationWork--;}};
  }
  // can MOVE THE ROBOT: the gamepads the frame's Driver Station sends, read at once by web/station-host.js (src/controller-preload.cjs on the desktop).
  if(env.pads){
    env.pads.onInput(config=>emit('controllerInput',config));
    Object.assign(api,{controllerInput:()=>env.pads.input(),onControllerInput:on('controllerInput'),controllerKey:event=>env.pads.key(event),controllerRelease:()=>env.pads.release()});
  }
  // WRITES, REMOVES AND INSTALLS ON ROBOT: Update Robot Controller (web/rc-update.js, through the runtime). A frame that has gone hears no progress.
  if(env.updateRobotController)api.updateRobotController=async(options,progress)=>{open1();return env.updateRobotController(options||{},text=>{try{progress?.(text);}catch{}});};
  // The frame's page asks for this once it loads (web/station-host.js). A new page drops the old page's listeners.
  win.TorqueStation={connect(w){if(!frame||w!==frame.contentWindow)return null;listeners=new Map();return api;}};
  doc.addEventListener('fullscreenchange',()=>{if(frame)emit('fullscreen',doc.fullscreenElement===frame);});
  doc.addEventListener('visibilitychange',()=>{tell();if(!doc.hidden)focus();});
  // STOPS THE ROBOT: Space pressed in the page around the frame, which the frame never hears, is the Driver Station's own STOP (ui/ftc/ds.js)
  // while Drive shows a robot with an op mode on, whatever menu or dialog is open. Not while typing. Held on, it presses nothing after its STOP.
  let spaceStop=false;
  const busy=()=>{try{return !!frame?.contentWindow?.deckBusy?.();}catch{return false;}};
  // Changes in Configure Robot that nobody saved, and what to say about a restart the robot still needs ('' for none): both end with the frame.
  const unsaved=()=>{try{return !!frame?.contentWindow?.deckUnsaved?.();}catch{return false;}},owed=(shown,moved)=>{try{return frame?.contentWindow?.deckRestartOwed?.(shown,moved)||'';}catch{return '';}};
  doc.addEventListener('keydown',e=>{
    if(e.code!=='Space'||e.target?.closest?.('textarea,[contenteditable=true],input:not([type=checkbox],[type=radio],[type=range],[type=file])'))return;
    if(!e.repeat)spaceStop=false;
    if(shown()&&busy()){spaceStop=true;e.preventDefault();try{frame.contentWindow.deckStop();}catch{}}else if(spaceStop)e.preventDefault();
  },true);

  function mount(){
    const f=doc.createElement('iframe');
    Object.assign(f,{id:'station-frame',title:'FTC Driver Station',hidden:true});f.setAttribute('allow','gamepad; fullscreen');
    f.addEventListener('load',()=>{if(frame!==f)return;set({loading:false});focus();});
    frame=f;f.src='ftc/index.html';env.mount().append(f);
  }
  // ready: what has to be so before the link is joined (the runtime asks the robot first); its error shows as the link's would, and what
  // the hub said of itself, if it was asked, is not asked again.
  // starting: pending while Torque starts the Robot Controller app, when a link that fails says so instead of its error.
  // carried, ended: what the status line says first and the notice under it, when Drive went on over Wi-Fi by itself (web/unplug.js),
  // and network: the robot's network name as its hub said it over the cable, for the header. owed: what the station before this one said
  // about a restart the robot still needs.
  async function open(c,robot,{ready,starting,carried='',ended='',network='',owed=''}={}){
    // The last one asked for is the one that opens: two that waited on the same close would leave the first's station behind the second's.
    const turn=++opens;while(turn===opens&&(cur||frame))await close();if(turn!==opens)return {opened:false};
    const saved=keep({...robot,kind:'ftc'},{opened:true});
    const mine={c,robot:saved,host:c.kind==='usb'?'usb':c.host,serial:c.serial,name:'',hub:null,carried,ended,network,owed};cur=mine;
    set({url:saved.url||robot.url,title:saved.name||c.host,kind:'ftc',loading:true,error:'',robot:saved});
    if(ready)try{mine.info=await ready();}catch(e){if(cur===mine)set({loading:false,error:e.message});return {opened:false,error:e.message};}
    if(cur!==mine)return {opened:false};
    // Over Wi-Fi the robot has to answer first. Over the cable the Driver Station shows at once and the link comes up behind it.
    if(c.kind!=='usb'){let l;
      try{l=await c.robocol();}catch(e){if(cur===mine)set({loading:false,error:e.message});return {opened:false,error:e.message};}
      if(cur!==mine){await l.close();return {opened:false};}
      attach(mine,l);}
    if(starting){const done=()=>{mine.starting=false;};mine.starting=true;Promise.resolve(starting).then(done,done);}
    mount();if(c.kind==='usb')void relink(mine,0,c);
    return {opened:true,kind:'ftc'};
  }
  // What it closes is taken at the start: a newer station opened while this one closes keeps its frame, link and state.
  async function close(){
    const f=frame,mine=cur,l=link,ls=listeners;cur=null;
    // Not waited for: the browser takes most of a second to leave full screen, and the STOP below must not.
    if(f&&doc.fullscreenElement===f)doc.exitFullscreen().catch(()=>{});
    // An op mode the station started stops before its link closes; the robot also stops on its own once the station is gone.
    if(f&&l){shutdown(f);await delay(80);}
    if(link===l)link=null;if(frame===f){frame=null;wasHidden=null;}if(listeners===ls)listeners=new Map();
    // A key held in the frame never comes up once the frame is gone.
    f?.remove();env.pads?.release();await l?.close().catch(()=>{});
    if(!cur&&(mine||Object.keys(st).length)){st={};env.render();}
  }
  // The page's own pagehide sends STOP for a running op mode, as the desktop's webContents.reload().
  function reload(){if(!frame)return;set({loading:true});env.pads?.release();try{frame.contentWindow.location.reload();}catch{}}
  // The tab going away sends STOP: over the cable from web/usb.js's onLeave, before it hushes the cable; over Wi-Fi from pagehide,
  // whose Robocol post web/wifi.js sends with keepalive. Nothing after that is sure to reach the robot.
  globalThis.TorqueUsb?.onLeave?.(()=>{if(link)shutdown();});
  win.addEventListener('pagehide',()=>shutdown());

  return {
    open,close,reload,focus,isOpen:()=>!!cur,battery:()=>link&&cur?.battery||null,
    // The Driver Station link is up; false while it relinks after the robot stopped answering.
    linked:()=>!!cur&&!!link,
    // An op mode is in INIT or running, or on its way there.
    busy,unsaved,owed,
    wifiIdle(){try{return !stationWork&&frame?.contentWindow?.deckWifiIdle?.()===true;}catch{return false;}},
    // What the status line says instead of the link's own reason while its robot is looked for over Wi-Fi ('' ends that, as the link does).
    waiting(text){if(!cur)return;cur.waiting=text;if(text)note(text);},
    current:()=>cur&&{id:cur.c.id,host:cur.host,serial:cur.serial,name:cur.robot.name},
    state:()=>({...st}),
    // As setPage: Setup, Calibrate, Export and Simulate stop what Drive was running (the station stays open); Drive shown again gets focus.
    // Not Torque Debug (tools, web/debug.js), which those pages run themselves: back from Settings, a STOP would end the calibration.
    pageChanged(next,tools=false){const from=page;page=next;if(cur&&!tools&&OFFLINE.has(next)&&!OFFLINE.has(from))shutdown();
      if(next!=='drive'&&frame&&doc.fullscreenElement===frame)doc.exitFullscreen?.().catch(()=>{});tell();if(next==='drive')focus();},
    look(l){look=l&&typeof l==='object'?l:null;emit('look',look);},
    theme(t){if(!['system','light','dark'].includes(t))return;appTheme=t;emit('theme',t);},
    onStationTheme:fn=>{themeFns.add(fn);return()=>themeFns.delete(fn);},
    onRobotConfig:fn=>{configFns.add(fn);return()=>configFns.delete(fn);},
    // Setup's Configure Robot: shows it in the open Driver Station, or opens the robot on the cable with it showing.
    async configureRobot(){
      if(cur){env.navigate('drive');emit('open','configure');return {opened:true};}
      openPage='configure';
      // env.openCable: the runtime's pressed open over the cable (holding the hub, starting the Robot Controller app), when it gives one.
      try{const r=await(env.openCable?env.openCable():open(await env.carrier('usb'),{name:'Control Hub (USB)',url:'http://usb.control-hub/',kind:'ftc'}));if(!r?.opened)openPage=null;env.navigate('drive');return r;}
      catch(e){openPage=null;throw e;}
    }
  };
}
