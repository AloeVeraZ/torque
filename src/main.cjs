'use strict';
const BugReport=require('./bug-report.cjs');
const {app,BrowserWindow,WebContentsView,ipcMain,screen,Menu,shell,powerMonitor,powerSaveBlocker,utilityProcess,dialog,net,systemPreferences,nativeTheme,safeStorage}=require('electron');
const testIsolation=process.env.DECK_NO_ROBOT==='1'?require('./test-isolation.cjs'):null;
testIsolation?.install(app);
const fs=require('node:fs'),path=require('node:path');const {execFile,spawn}=require('node:child_process');const {promisify}=require('node:util');const {createHash,randomUUID}=require('node:crypto');
const {Library,normalizeUrl,cleanSsid}=require('./library.cjs');const {Network,mergeNetworks}=require('./network.cjs');const {RobotProxy}=require('./robot-proxy.cjs');const {FtcSocket,UsbFtcSocket,probeFtc,findFtc,usbHold,sharedLink}=require('./ftc.cjs');
const {Updater,prepareInstall,launchInstall,pruneStages}=require('./updater.cjs');const {shortcut}=require('./shortcuts.cjs');let build={};try{build=JSON.parse(fs.readFileSync(path.join(__dirname,'../build.json'),'utf8'));}catch{}const meta=require('../package.json');let updater;
const {identifyHardware,detectHardware}=require('./hardware.cjs');let device=identifyHardware();
const {ControllerHub}=require('./controller-hub.cjs');let controllerHub,lastControllerState='',lastInputConfig='';
// Controller 1 can be the keyboard: a virtual standard pad built from held physical keys.
// keyboardSource is the controller the keyboard is (1 or 2), or 0; its keys come from that controller's keybind profile.
// While Change keybinds waits for a key (keybindListening), the keyboard presses nothing and every key reaches the app.
const DeckKeyboard=require('../ui/keyboard-layout.js');let keyboardSource=0,sourceFile='',lastPads=[];const {KeyboardInput}=require('./keyboard-input.cjs');const {KeybindStore}=require('./keybinds.cjs');
let keybinds=new KeybindStore(),keybindListening=false,keyboardUsed=DeckKeyboard.usedOf();const keyboardKeysNow=()=>keyboardSource?keybinds.keys(keyboardSource):DeckKeyboard.DEFAULT_KEYS;
const keyboardInput=new KeyboardInput({used:()=>keybindListening?new Set():keyboardUsed});let shellKeyboardEditing=false;
const {controllerOutput}=require('./controller-output.cjs');let lastControllerInput=0;
const {deadzone}=require('../ui/controller-calibration.js');let calibrationFile,calibrations=Object.create(null);
const discovery=require('./discovery.cjs');let finding=null;
const {RobotKeyboard}=require('./touch-keyboard.cjs');let robotKeyboard;
const controllerSessions=new WeakSet(),controllerArguments=process.env.DECK_CONTROLLER_TEST==='1'?['--deck-controller-fixtures']:[];
const robotArguments=()=>[...controllerArguments,...(device.builtInController?['--deck-touch-first']:[]),...(touchKeyboard?[]:['--deck-touch-keyboard-off'])];
const run=promisify(execFile);let win,library,robotView=null,bridge=null,auth=null,pollTimer,active=null,currentNetwork=null,opening=false,viewBounds={x:0,y:127,width:1280,height:643};
// FTC robots: robotView is the bundled Driver Station page, bridge its UDP socket; managerView is Program & Manage.
let managerView=null,managerProxy=null;
let robotExitView=null,robotExitReady=null,robotFullscreenPrevious=false;
let suspended=false,interruption=null,connectionEpoch=0,pageEpoch=0;const recoveryControllers=new Set();
// Setup, Simulate and Calibrate work offline from a robot's Driver Station: they close it and share the simulation process.
const offlinePage=page=>page==='simulation'||page==='calibrate'||page==='setup'||page==='export';
const state={page:'drive',loading:false,url:'',title:'',error:'',robot:null,kind:'',manager:false,robotFullscreen:false,recovering:false};let overlay=false;
// Where the system keeps the Wi-Fi's name to itself, a robot's network is named by its Robot Controller (not in Competition mode,
// where nothing of Torque's goes to the robot over Wi-Fi).
const network=new Network(testIsolation?{platform:'fixture'}:{robotName:host=>competition?'':robotLink.rcWifi(host,{timeout:1500}).then(w=>w?.ssid||'')});
app.setName('Torque');
// Torque was Deck Driver Station: a computer that has that app's data (saved setups, robots, CAD, settings) keeps using
// its folder, so nothing is moved or lost.
const LEGACY_NAME='Deck Driver Station';
if(!process.env.DECK_DATA_DIR){const legacy=path.join(app.getPath('appData'),LEGACY_NAME);if(fs.existsSync(legacy)&&!fs.existsSync(path.join(app.getPath('appData'),'Torque')))app.setPath('userData',legacy);}
// Offline simulator: a utility process started by the Simulation view, never connected to a robot.
const {DevicePhotos}=require('./device-photos.cjs');let devicePhotos=null;const photos=()=>devicePhotos||=new DevicePhotos(path.join(app.getPath('userData'),'device-photos'),testIsolation?.photoOptions);
const {SimulationHost}=require('./sim-bridge.cjs');const {RobotNetWatch}=require('./robot-net-watch.cjs');let simulation=null;const robotLink=require('./robot-link.cjs'),{OwnSwitch}=require('./own-switch.cjs'),axonProgrammer=require('./axon-programmer.cjs'),swyftProgrammer=require('./swyft-programmer.cjs'),axonSoftware=require('./axon-software.cjs'),{UsbWatch}=require('./usb-watch.cjs'),HubUsb=require('./hub-usb.cjs');let axon=null,usbWatch=null;const axons={};
if(testIsolation){
  // A test can supply a simulator explicitly. Never discover physical programmers.
  for(const api of [axonProgrammer,swyftProgrammer])api.overrides.transport={supported:false};
}
if(process.env.DECK_DATA_DIR){fs.mkdirSync(process.env.DECK_DATA_DIR,{recursive:true});app.setPath('userData',process.env.DECK_DATA_DIR);}
// UI checks on GPU-less CI displays: Chromium's software WebGL, which it no longer falls back to on its own. Compositing
// is software from the start: a mid-run fallback from SwiftShader compositing left a hidden window's renderer drawing no
// more frames on Linux CI ("Creation of StagingBuffer's SharedImage failed"), so its next resize and picture never came.
// A test copy never reaches this computer's keychain (robotWifi).
if(process.env.DECK_HEADLESS==='1')app.commandLine.appendSwitch('use-mock-keychain');
if(process.env.DECK_TEST_SOFTWARE_GL==='1'){app.commandLine.appendSwitch('enable-unsafe-swiftshader');app.commandLine.appendSwitch('disable-gpu-compositing');}
if(!app.requestSingleInstanceLock())app.quit();app.on('second-instance',(_event,argv)=>{win?.show();win?.focus();terminalSetup(argv);});
// Terminal integration: `tools/deck-sim.cjs show` launches the app (or reaches the running one
// through the single-instance hand-off) with --deck-sim-open=<setup.json>. The setup opens in
// Simulation once the window says it is listening; only .json setup files are read.
let terminalRequest=null,terminalReady=false;
function terminalSetup(argv){
  const arg=name=>{const prefix=`--deck-sim-${name}=`,a=argv.find(v=>typeof v==='string'&&v.startsWith(prefix));return a?a.slice(prefix.length):'';},file=arg('open');if(!file)return;
  try{
    const abs=path.resolve(file);if(!/\.json$/i.test(abs)||!fs.statSync(abs).isFile()||fs.statSync(abs).size>150*1024*1024)throw Error('Use a simulation setup .json file.');
    const model=arg('model'),axis=v=>['+x','-x','+y','-y','+z','-z'].includes(v)?v:'';
    terminalRequest={name:path.basename(abs),text:fs.readFileSync(abs,'utf8'),tab:['setup','field','plan','run'].includes(arg('tab'))?arg('tab'):'run',run:argv.includes('--deck-sim-run'),model:model&&path.isAbsolute(model)&&fs.existsSync(model)?model:'',front:axis(arg('front')),top:axis(arg('top'))};
    void deliverTerminalSetup();
  }catch(e){emit('notice',`Could not open ${path.basename(file)} from the terminal: ${e.message}`);}
}
async function deliverTerminalSetup(){
  if(!terminalReady||!terminalRequest||!win||win.isDestroyed())return;const request=terminalRequest;terminalRequest=null;
  try{if(state.page!=='simulation')await setPage('simulation');emit('sim-open',request);}catch(e){emit('notice',e.message);}
}
// The shell's webContents, or null once the window is destroyed (late IPC during shutdown).
function shellContents(){return win&&!win.isDestroyed()?win.webContents:null;}
function emit(channel,value){try{if(win&&!win.isDestroyed())win.webContents.send(channel,value);}catch{}}
function snapshot(){return {...state,zoom:currentZoom(),robots:library?.list(currentNetwork?.ssid),network:currentNetwork};}
function update(patch={}){Object.assign(state,patch);if(state.page!=='drive'||state.error||!state.url)robotKeyboard?.hide({focus:false});if(state.robotFullscreen&&(state.page!=='drive'||state.error||!state.url))void setRobotFullscreen(false);syncAwake();emit('state',snapshot());windowState();}
// Keep the display on while a robot is open (Settings preference, on by default).
let keepAwake=true,awakeBlocker=null,touchKeyboard=false;
// Robot pages learn the on-screen keyboard preference on load and whenever it changes.
function sendTouchKeyboard(contents){if(contents&&!contents.isDestroyed())contents.send('deck-touch-keyboard-enabled',touchKeyboard);}
function syncAwake(){const wanted=keepAwake&&!!robotView&&!suspended;if(wanted&&awakeBlocker===null)awakeBlocker=powerSaveBlocker.start('prevent-display-sleep');else if(!wanted&&awakeBlocker!==null){powerSaveBlocker.stop(awakeBlocker);awakeBlocker=null;}}
// Robot page zoom, remembered per saved robot (and separately for Program & Manage).
const zoomSteps=[.5,.67,.75,.8,.9,1,1.1,1.25,1.5,1.75,2];let zoomFile='',zooms={};
function zoomKey(contents){const id=active?.id||active?.url||'';return id&&(contents===managerView?.webContents?'manage:'+id:id);}
function currentZoom(){try{return Number(((managerView||robotView)?.webContents.getZoomFactor()||1).toFixed(2));}catch{return 1;}}
function applyZoom(contents){const factor=zooms[zoomKey(contents)]||1;if(contents.getZoomFactor()!==factor){contents.setZoomFactor(factor);emit('state',snapshot());}}
function setZoom(step){const contents=(managerView||robotView)?.webContents;if(!contents)return 1;const current=contents.getZoomFactor(),nearest=zoomSteps.reduce((best,z,i)=>Math.abs(z-current)<Math.abs(zoomSteps[best]-current)?i:best,0),next=step===0?1:zoomSteps[Math.max(0,Math.min(zoomSteps.length-1,nearest+step))],key=zoomKey(contents);
  if(key){if(next===1)delete zooms[key];else zooms[key]=next;try{fs.writeFileSync(zoomFile,JSON.stringify(zooms),{mode:0o600});}catch{}}contents.setZoomFactor(next);emit('state',snapshot());return next;}
function trusted(e){const shell=shellContents();if(!shell||e.sender!==shell||e.senderFrame!==shell.mainFrame)throw Error('Only app settings can perform this action.');}
function handle(channel,fn){ipcMain.handle(channel,async(e,...args)=>{try{trusted(e);return {ok:true,value:await fn(...args)};}catch(e){return {ok:false,error:e.message,code:e.code};}});}
// ⋮ → Report a bug (src/bug-report.cjs). It opens on GitHub, with its pictures in a folder to drag from.
const bugAbout=()=>BugReport.about({version:meta.version,channel:meta.updateChannel,platform:process.platform,arch:process.arch,release:require('node:os').release()});
handle('bug-report',async report=>{const r=BugReport.clean(report);
  if(r.images.length){const dir=fs.mkdtempSync(path.join(app.getPath('temp'),'torque-bug-report-'));r.images.forEach((image,i)=>fs.writeFileSync(path.join(dir,`picture-${i+1}.${image.type}`),image.bytes));void shell.openPath(dir);}
  await shell.openExternal(BugReport.issueUrl(report,{repo:meta.repository.url,about:bugAbout()}));return {opened:true,message:'Opened on GitHub. Press Submit there to send it.'};});
function hardware(){const d=screen.getDisplayMatching(win.getBounds());return {...device,platform:process.platform,launchedThroughSteam:[process.env.SteamGameId,process.env.SteamAppId].some(id=>/^[1-9]\d*$/.test(id||'')),display:{width:d.size.width,height:d.size.height,scale:d.scaleFactor}};}
function controllerState(){const value=controllerHub?.state()||{count:1,slots:[null,null],capture:null,blocked:[]};return {...value,source1:keyboardSource===1?'keyboard':'controller',keyboardSlot:keyboardSource,keybinds:keybinds.state(),keybindListening,deadzones:value.slots.map(p=>p?calibrations[p.id]||0:0),paused:suspended||state.recovering||state.page!=='drive'||!!overlay||!!auth||!!managerView||!!robotKeyboard?.visible||keyboardSource&&shellKeyboardEditing};}
function blockHeldControllers(){for(const pad of controllerHub?.state().slots||[])if(pad){recoveryControllers.add(pad.id);controllerHub.blocked.add(`${pad.index}:${pad.id}`);}}
// Let workspace controls receive the servo dial's arrows and Debug's Space to stop.
// Keep controller keys exclusive during guided checks and controller diagnostics.
function captureControllerKeys(){
  return !!keyboardSource&&!keybindListening&&(!offlinePage(state.page)||overlay||!!robotCheck);
}
function inputConfig(value=controllerState()){
  const {count,slots,capture,blocked,paused,deadzones}=value;
  return {count,slots,capture,blocked,paused,deadzones,keyboardKeys:captureControllerKeys()?[...keyboardUsed]:[],pads:controllerOutput(value)};
}
function ingestPads(pads){
  lastPads=Array.isArray(pads)?pads:[];
  controllerHub.ingest(keyboardSource?[...lastPads.filter(p=>p?.index!==DeckKeyboard.INDEX),DeckKeyboard.pad(keyboardInput.down,keyboardKeysNow())]:lastPads,{pin:keyboardSource?DeckKeyboard.ID:null,pinSlot:keyboardSource||1});
}
// A changed profile or keyboard controller: nothing stays held, and the robot and the app learn the new keys.
function keybindsChanged(){keyboardUsed=DeckKeyboard.usedOf(keyboardKeysNow());keyboardInput.reset();simulation?.practiceInput(null);if(controllerHub)ingestPads(lastPads);sendControllers(true);return controllerState();}
function keyboardKey(input){
  if(keyboardInput.key(input)&&controllerHub){ingestPads(lastPads);sendControllers();}
}
function releaseKeys(){const changed=keyboardInput.release();if(changed&&controllerHub)ingestPads(lastPads);if(keyboardSource)simulation?.practiceInput(null);sendControllers();}
function sendControllers(force=false){
  if(!controllerHub)return;controllerHub.tick();const value=controllerState(),signature=JSON.stringify([value,captureControllerKeys()]);if(!force&&signature===lastControllerState)return;lastControllerState=signature;
  emit('controller-state',value);
  // Raw diagnostics stay in the trusted app UI. Robot pages need only slot
  // routing and pause state, not the test screen's other-controller readings.
  const config=inputConfig(value),routing=JSON.stringify(config);if(force||routing!==lastInputConfig){lastInputConfig=routing;for(const view of [win,robotView])try{view?.webContents.send('controller-config',config);}catch{}}
}
const touchSessions=new WeakSet();
function touchSession(session){if(!touchSessions.has(session)){session.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'touch-preload.cjs')});touchSessions.add(session);}}
function controllerSession(session){if(!controllerSessions.has(session)){session.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'controller-preload.cjs')});touchSession(session);controllerSessions.add(session);}}
function controllerSender(e){return e.sender===shellContents()||e.sender===robotView?.webContents;}
ipcMain.on('controller-ready',e=>{if(controllerSender(e)&&e.senderFrame===e.sender.mainFrame)e.reply('controller-config',inputConfig());});
ipcMain.on('controller-keyboard-editing',(e,editing)=>{
  if(e.sender!==shellContents()||e.senderFrame!==e.sender.mainFrame||typeof editing!=='boolean'||editing===shellKeyboardEditing)return;
  shellKeyboardEditing=editing;releaseKeys();
});
ipcMain.on('controller-input',(e,pads)=>{
  if(!controllerHub||e.sender!==shellContents()||e.senderFrame!==e.sender.mainFrame)return;
  lastControllerInput=performance.now();ingestPads(pads);
  for(const pad of controllerHub.pads)if(recoveryControllers.has(pad.id)){if(!pad.pressed&&!controllerHub.axesActive(pad))recoveryControllers.delete(pad.id);else controllerHub.blocked.add(`${pad.index}:${pad.id}`);}
  if(suspended||state.recovering)blockHeldControllers();sendControllers();
  // The simulation process accepts Controller 1 only during an explicitly started TELEOP
  // practice phase. Autonomous and transition always reject it; robot output stays paused.
  // A guided check running from Calibrate takes Controller 1's face buttons and D-pad as its answers.
  if((simulation?.running||robotCheck)&&offlinePage(state.page)){const padState=controllerState(),blocked=suspended||state.recovering||overlay||auth||managerView||robotKeyboard?.visible||padState.capture||keyboardSource&&shellKeyboardEditing;
    const pad=blocked?null:controllerOutput({...padState,paused:false})[0];if(simulation?.running)simulation.practiceInput(pad);robotCheck?.pad(pad);}
});
function captureController(slot){
  if(keyboardSource&&keyboardSource===slot)controllerHub.cancel();else controllerHub.begin(slot);
  win.webContents.focus();sendControllers(true);
  const value=controllerState();emit('controller-capture',{...value,monitorSlot:slot});return value;
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function closeManager(){
  robotKeyboard?.hide({focus:false});
  const view=managerView,proxy=managerProxy;managerView=null;managerProxy=null;
  if(view){try{win.contentView.removeChildView(view);view.webContents.close();}catch{}}
  if(proxy)await proxy.close();if(state.manager)update({manager:false});fitView();
}
async function closeRobot({retain=false}={}){
  if(!retain&&interruption)await interruption;
  connectionEpoch++;
  const selection=retain?{robot:active||state.robot,url:state.url||active?.url||'',title:state.title,kind:state.kind}:{};
  robotKeyboard?.hide({focus:false});
  await setRobotFullscreen(false);
  if(auth){auth.callback();auth=null;}
  await closeManager();
  // An FTC station sends STOP for an active op mode before its socket closes; the robot also stops on its own after 2 s.
  if(robotView&&bridge instanceof FtcSocket){try{await Promise.race([robotView.webContents.executeJavaScript('window.deckShutdown?.()'),delay(300)]);await delay(80);}catch{}}
  const view=robotView,proxy=bridge;robotView=null;bridge=null;active=null;stationMenu=null;stationShown.view=null;
  controllerHub?.cancel();sendControllers(true);
  if(view){try{win.contentView.removeChildView(view);view.webContents.close();}catch{}}
  if(proxy)await proxy.close();update({loading:false,robot:null,url:'',title:'',error:'',kind:'',recovering:false,...selection,...(retain?{recovering:true}:{})});
}
function interruptRobot(message){
  connectionEpoch++;finding?.abort();
  if(interruption)return interruption;
  if(!state.url&&!active)return Promise.resolve();
  update({loading:false,recovering:true,error:message});blockHeldControllers();sendControllers(true);
  interruption=closeRobot({retain:true}).then(()=>update({error:message})).finally(()=>{interruption=null;});
  return interruption;
}
let appTheme='system';
const {COLOURS:[torqueColour]}=require('../ui/themes.js');
const startupGround=()=>torqueColour[appTheme==='system'?(nativeTheme.shouldUseDarkColors?'dark':'light'):appTheme].bg;
// Shell measurements are CSS pixels; native child-view bounds use window units.
function place(view,visible){const [width,fullHeight]=win.getContentSize(),height=fullHeight-(robotKeyboard?.visible?robotKeyboard.height():0);if(state.robotFullscreen){view.setBounds({x:0,y:0,width,height});view.setVisible(visible);return;}const zoom=win.webContents.getZoomFactor(),x=Math.min(Math.max(0,Math.round(viewBounds.x*zoom)),width),y=Math.min(Math.max(0,Math.round(viewBounds.y*zoom)),height);view.setBounds({x,y,width:Math.max(0,Math.min(Math.round(viewBounds.width*zoom),width-x)),height:Math.max(0,Math.min(Math.round(viewBounds.height*zoom),height-y))});view.setVisible(visible);}
function fitView(){
  if(!robotView||!win)return;const shown=state.page==='drive'&&!auth&&!state.error&&!overlay;
  if(managerView)place(managerView,shown);place(robotView,shown&&!managerView);
  // The round exit is for a robot page with no bar of its own: a website, or Program & Manage. The Driver Station keeps
  // its bar in fullscreen, and the fullscreen button there takes it out again.
  if(robotExitView){const [width]=win.getContentSize(),ownBar=bridge instanceof FtcSocket&&!managerView;robotExitView.setBounds({x:Math.max(0,width-60),y:12,width:48,height:48});robotExitView.setVisible(state.robotFullscreen&&shown&&!ownBar);}
  robotKeyboard?.layout();
  // Hidden Driver Station: gamepads are released to rest, the connection (and a running op mode) continues.
  if(bridge instanceof FtcSocket)try{robotView.webContents.send('ftc-active',shown&&!managerView);robotView.webContents.send('ftc-fullscreen',!!state.robotFullscreen);}catch{}
  sendControllers();windowState();
}
// DEV's moving ground (ui/theme-ascii.js) rests where nobody can see it. The windows run with background throttling off, so a
// page never learns by itself that it is out of sight: the app's page is told while the window is minimised or hidden and
// while a robot's view covers it in fullscreen; the Driver Station is told while the window is minimised or hidden and while
// its own view is put away (another page of the app, Program & Manage over it). Each is told only when that changes. A
// test run's window is never put on screen, and counts as shown, so its pictures still move.
let shellHidden=false;const stationShown={view:null,hidden:false};
const windowAway=()=>!win||win.isDestroyed()||win.isMinimized()||!win.isVisible()&&process.env.DECK_HEADLESS!=='1';
const viewShown=()=>state.page==='drive'&&!auth&&!state.error&&!overlay;
const stationAway=()=>windowAway()||!viewShown()||!!managerView;
function windowState(){
  if(!win||win.isDestroyed())return;
  const shell=windowAway()||!!state.robotFullscreen&&viewShown()&&!!robotView;
  if(shell!==shellHidden){shellHidden=shell;emit('window-state',{hidden:shell});}
  // The station is told once it has asked for its details (ftc-info), when it listens.
  if(robotView&&stationShown.view===robotView){const hidden=stationAway();if(hidden!==stationShown.hidden){stationShown.hidden=hidden;try{robotView.webContents.send('ftc-window-state',{hidden});}catch{}}}
}
async function ensureRobotExit(){
  if(robotExitView){await robotExitReady;win.contentView.removeChildView(robotExitView);win.contentView.addChildView(robotExitView);return;}
  const view=new WebContentsView({webPreferences:{preload:path.join(__dirname,'robot-fullscreen-preload.cjs'),partition:'robot-fullscreen-controls',sandbox:true,contextIsolation:true,nodeIntegration:false}});
  robotExitView=view;view.setVisible(false);view.setBackgroundColor('#00000000');win.contentView.addChildView(view);
  const file=path.join(__dirname,'../ui/robot-fullscreen-exit.html'),url=require('node:url').pathToFileURL(file).href;lockDown(view.webContents,target=>target===url);
  view.webContents.on('render-process-gone',()=>{if(robotExitView!==view)return;win?.contentView.removeChildView(view);robotExitView=null;void setRobotFullscreen(false);});
  robotExitReady=view.webContents.loadFile(file);
  try{await robotExitReady;}catch(error){if(robotExitView===view){win?.contentView.removeChildView(view);robotExitView=null;}view.webContents.close();throw error;}finally{robotExitReady=null;}
}
// The window's own fullscreen. macOS animates going in and out and says so only at the end (enter-full-screen,
// leave-full-screen), and Electron holds a change asked for mid-animation until then. So the app asks for one change at a
// time (windowMoving, what it asked) and, when that one ends, goes on to the last state asked for (windowGoal): pressing
// fullscreen off and on again mid-animation ends in fullscreen, and the end of the app's own change is never taken for the
// user leaving with the green button or a swipe. Windows ends each change at once and Linux's window manager soon after; a
// change that never ends (a window not on screen) is let go, and asked again only if what is wanted changed meanwhile.
let windowGoal=null,windowMoving=null,windowTimer=null;
const windowTarget=()=>windowGoal??(!!win&&!win.isDestroyed()&&win.isFullScreen());
function setWindowFullscreen(on){windowGoal=!!on;steerWindow();}
function steerWindow(){
  if(windowMoving!==null||windowGoal===null)return;
  if(!win||win.isDestroyed()||win.isFullScreen()===windowGoal){windowGoal=null;return;}
  const asked=windowMoving=windowGoal;clearTimeout(windowTimer);
  windowTimer=setTimeout(()=>{if(windowMoving!==asked)return;windowMoving=null;if(windowGoal===asked)windowGoal=null;steerWindow();if(win&&!win.isDestroyed())fitView();},process.platform==='darwin'?3000:1000);windowTimer.unref();
  win.setFullScreen(asked);
}
function windowChanged(on){
  if(windowMoving===on){windowMoving=null;clearTimeout(windowTimer);if(windowGoal!==null&&windowGoal!==on)setTimeout(steerWindow);else windowGoal=null;fitView();return;}
  // The user's own change: the green button, Control-Command-F, the window manager.
  if(!on&&state.robotFullscreen)void setRobotFullscreen(false);else fitView();
}
// robotWanted is the last fullscreen asked of the robot's view, ahead of state.robotFullscreen while the exit control loads,
// so a toggle turns that and the last press wins.
let robotWanted=false;
async function setRobotFullscreen(enabled){
  enabled=!!enabled;robotWanted=enabled;if(enabled===state.robotFullscreen)return snapshot();
  if(enabled){
    try{
      if(!robotView||state.page!=='drive'||state.loading||state.error||auth||overlay)throw Error('Open a robot before expanding its view.');
      await ensureRobotExit();if(!robotWanted||state.robotFullscreen)return snapshot();
      if(!robotView||state.page!=='drive'||state.loading||state.error||auth||overlay||!win||win.isDestroyed())throw Error('Open a robot before expanding its view.');
    }catch(error){robotWanted=state.robotFullscreen;throw error;}
    // Mid-change the window is read as where the app is taking it, not where its animation is.
    robotFullscreenPrevious=windowTarget();update({robotFullscreen:true});setWindowFullscreen(true);fitView();(managerView||robotView).webContents.focus();
  }else{
    update({robotFullscreen:false});robotExitView?.setVisible(false);if(win&&!win.isDestroyed()){if(!robotFullscreenPrevious)setWindowFullscreen(false);fitView();if(state.page==='drive') (managerView||robotView)?.webContents.focus();}
  }
  return snapshot();
}
async function runShortcut(action){
  if(action==='reload')return (managerView||robotView)?.webContents.reload();if(action==='back')return goBack();
  if(action==='zoom-in'||action==='zoom-out'||action==='zoom-reset')return setZoom(action==='zoom-in'?1:action==='zoom-out'?-1:0);
  if(action==='drive'||action==='settings')return setPage(action);
  if(action==='fullscreen'){if(robotView&&state.page==='drive'&&!state.error&&!state.loading)return setRobotFullscreen(!robotWanted);if(!robotWanted)setWindowFullscreen(!windowTarget());}
}
// Escape always leaves fullscreen (robot view first, then the app window) unless a station
// menu, dialog or page is open, where it only closes that. The key still reaches the page. stationMenu is the page that
// said so, so a menu left open when its robot closed holds nothing back for the next robot.
let stationMenu=null;
function leaveFullscreen(){if(robotWanted||state.robotFullscreen)void setRobotFullscreen(false);else if(windowTarget())setWindowFullscreen(false);}
function keys(contents,{shell=false}={}){contents.on('before-input-event',(event,input)=>{if(keyboardSource&&!keybindListening&&keyboardUsed.has(DeckKeyboard.code(input)))keyboardKey(input);if(input.type==='keyDown'&&input.key==='Escape'&&!(shell&&(overlay||auth))&&stationMenu!==contents)leaveFullscreen();const action=shortcut(input);if(!action||shell&&(overlay||auth)&&action!=='reload')return;event.preventDefault();void runShortcut(action).catch(e=>emit('notice',e.message));});}
function robotEscape(contents){keys(contents);contents.on('dom-ready',()=>sendTouchKeyboard(contents));contents.on('zoom-changed',(_event,direction)=>setZoom(direction==='in'?1:-1));contents.on('did-finish-load',()=>applyZoom(contents));contents.on('before-input-event',(_event,input)=>{if(input.type==='keyDown'&&input.key==='Escape')robotKeyboard?.hide();});contents.on('did-start-navigation',(_event,_url,inPlace,mainFrame)=>{if(mainFrame&&!inPlace)robotKeyboard?.hide({focus:false});});}
handle('robot-fullscreen',setRobotFullscreen);
ipcMain.handle('robot-fullscreen-exit',async e=>{if(e.sender!==robotExitView?.webContents||e.senderFrame!==e.sender.mainFrame)throw Error('Only the fullscreen exit button can restore this view.');await setRobotFullscreen(false);});
async function refreshNetwork(){return applyNetworkStatus(await network.status());}
// macOS hides the network's name until the Torque Wi-Fi app may use Location Services: Torque asks once a run, the first time the
// name is hidden and nobody has answered yet (network.macWifi). An answer of no stands until changed in System Settings.
let locationAsked=false;
async function applyNetworkStatus(next){
  const previous=currentNetwork;currentNetwork=next;
  if(next.nameHidden&&next.location==='ask'&&!locationAsked){locationAsked=true;void network.macWifi({ask:true}).then(()=>refreshNetwork()).catch(()=>{});}
  if(previous&&(next.ssid!==previous.ssid||next.device!==previous.device))finding?.abort();
  // A robot on the USB cable does not care which Wi-Fi this computer is on.
  const expected=isUsb(active?.url||state.robot?.url)?null:active?.ssid||state.robot?.ssid||previous?.ssid;
  // Where the system keeps the network's name to itself, a different name is not a different network: only losing the connection is.
  if((robotView||opening&&state.url)&&expected&&next.native!==false&&next.ssid!==expected&&!(next.nameHidden&&next.connected)&&!network.busy&&!suspended){
    // An FTC robot comes back by itself once this computer is on its network again (autoReconnect); a website waits for Try again.
    const back=state.kind==='ftc'?'Drive reconnects to your robot by itself once this computer is back on its network':'';
    await interruptRobot(next.ssid?(back?`Wi-Fi changed. ${back}, or choose Try again to join it now.`:'Wi-Fi changed. Your robot address is saved. Choose Try again to reconnect to its network.'):back?`Wi-Fi disconnected. ${back}.`:'Wi-Fi disconnected. Your robot address is saved. Reconnect Wi-Fi, then choose Try again.');}
  emit('network',next);return next;
}
// A Control Hub on the USB cable is saved at this address: Drive's Driver Station reaches it through ADB and a relay that
// runs only while the cable is in (robotLink.usbLink), whatever Wi-Fi this computer is on.
const USB_HOST='usb.control-hub',isUsb=url=>{try{return new URL(url).hostname===USB_HOST;}catch{return false;}};
async function openRobot(input){
  const navigation=pageEpoch;finding?.abort();
  if(opening)throw Error('A robot connection is already opening.');opening=true;
  try{
    if(interruption)await interruption;
    if(suspended)throw Error('Wait for this device to wake before reconnecting.');
    const saved=input.id?library.get(input.id):null,target={...saved,...input,url:normalizeUrl(input.url||saved?.url)},usb=isUsb(target.url);if(usb)target.kind='ftc';
    const wifi=usb?currentNetwork||{}:await refreshNetwork(),ssid=usb?'':cleanSsid(input.id&&!input.url?saved?.ssid||wifi.ssid:input.ssid||wifi.ssid);
    if(ssid&&wifi.ssid!==ssid)return {needsWifi:{ssid},request:target};
    // The automatic FTC check holds UDP 20884 for up to 1.5 s; let it finish first.
    for(let i=0;!usb&&auto.busy&&i<40;i++)await delay(50);
    if(navigation!==pageEpoch)return {opened:false};
    await closeRobot();
    if(navigation!==pageEpoch)return {opened:false};
    if(suspended)throw Error('Wait for this device to wake before reconnecting.');
    const epoch=++connectionEpoch;active={...target,ssid};
    update({page:'drive',loading:true,url:target.url,title:target.name||'Opening robot',robot:active,error:''});
    // FTC Robot Controllers answer Robocol discovery on UDP 20884 and get the Driver Station; everything else is a website.
    // The Settings "FTC robot" box forces the Driver Station; unticked ("auto") detects again.
    // The USB address is not a real host name: it is always the Driver Station over the cable, never a website.
    let kind=usb||input.kind==='ftc'?'ftc':input.kind==='web'?'web':input.kind==='auto'?undefined:saved?.url===target.url?saved.kind:undefined;
    if(!kind){kind=(await probeFtc(new URL(target.url).hostname)).ftc?'ftc':'web';}
    if(epoch!==connectionEpoch||suspended)return {opened:false};
    if(kind==='ftc')return await openFtc(target,ssid,epoch);
    const proxy=new RobotProxy(target.url),localUrl=await proxy.start();if(epoch!==connectionEpoch||suspended){await proxy.close();return {opened:false};}bridge=proxy;
    const identity=createHash('sha256').update(`${ssid}\0${new URL(target.url).origin}`).digest('hex');
    const view=new WebContentsView({webPreferences:{partition:`persist:robot-${identity}`,additionalArguments:robotArguments(),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,webSecurity:true}});
    robotView=view;active={...target,ssid};win.contentView.addChildView(view);
    const contents=view.webContents,session=contents.session;
    robotEscape(contents);
    controllerSession(session);
    session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.setPermissionCheckHandler(()=>false);
    session.webRequest.onBeforeRequest((details,cb)=>{
      try{if(testIsolation?.blocked(details.url))return cb({cancel:true});const u=new URL(details.url);
        if(['http:','https:'].includes(u.protocol)&&u.origin===proxy.target.origin)return cb({redirectURL:proxy.origin+u.pathname+u.search});
        if(['http:','https:','ws:','wss:'].includes(u.protocol)&&['127.0.0.1','localhost'].includes(u.hostname)&&u.port!==new URL(proxy.origin).port){u.hostname=proxy.target.hostname;if(testIsolation?.blocked(u.href))return cb({cancel:true});if(u.href!==details.url)return cb({redirectURL:u.href});}
      }catch{}cb({});
    });
    const allowed=url=>{try{return new URL(url).origin===proxy.origin;}catch{return false;}};
    contents.on('will-navigate',(e,url)=>{if(!allowed(url))e.preventDefault();});
    contents.on('will-redirect',(e,url)=>{if(!allowed(url)){e.preventDefault();let where='another address';try{const origin=new URL(url).origin;if(origin!=='null')where=origin;}catch{}update({error:`The robot’s page tried to go to ${where}, which is not the robot’s address. To open that address, go to Connection settings and enter it under Other connection…`});}});
    contents.setWindowOpenHandler(({url})=>{if(allowed(url))void contents.loadURL(url);return {action:'deny'};});
    let loadedRobotPage=false,recordedConnection=false;
    contents.on('did-navigate',(_event,url,status)=>{loadedRobotPage=allowed(url)&&status>=200&&status<400;});
    contents.on('did-start-loading',()=>{if(robotView===view)update({loading:true,error:''});});
    contents.on('did-finish-load',()=>{
      if(robotView!==view||!allowed(contents.getURL()))return;
      if(active.id&&!library.find(active.id)){update({loading:false});return;}
      const title=contents.getTitle(),u=new URL(contents.getURL());
      const robotUrl=proxy.target.origin+u.pathname+u.search+u.hash;
      const robot=library.upsert({...active,url:robotUrl,kind:'web'},{opened:true,connected:loadedRobotPage&&!recordedConnection,title});
      recordedConnection=loadedRobotPage;active=robot;update({loading:false,title:robot.name,url:robotUrl,robot,kind:'web'});
    });
    contents.on('page-title-updated',(_e,title)=>{if(robotView===view&&library.find(active?.id)){const robot=library.updateTitle(active.id,title);update({title:robot.name,robot});}});
    contents.on('did-fail-load',(_e,code,message,_url,isMainFrame)=>{if(robotView===view&&isMainFrame&&code!==-3){view.setVisible(false);update({loading:false,error:`Could not open the robot: ${message}`});}});
    contents.on('render-process-gone',()=>{if(robotView===view)void interruptRobot('Robot page closed unexpectedly. Your address is saved. Choose Try again to reconnect.');});
    update({page:'drive',loading:true,url:target.url,title:target.name||'Opening robot',robot:active,error:''});fitView();
    void contents.loadURL(localUrl).then(()=>{if(robotView===view)contents.focus();}).catch(e=>{if(robotView===view)update({loading:false,error:e.message});});return {opened:true};
  }finally{opening=false;}
}
function lockDown(contents,allowed){
  const session=contents.session;session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.setPermissionCheckHandler(()=>false);
  contents.on('will-navigate',(e,url)=>{if(!allowed(url))e.preventDefault();});contents.setWindowOpenHandler(({url})=>{if(allowed(url))void contents.loadURL(url);return {action:'deny'};});
}
async function openFtc(target,ssid,epoch){
  const host=new URL(target.url).hostname;if(competition&&host!==USB_HOST)throw Error(COMPETITION_WIFI);const socket=host===USB_HOST?new UsbFtcSocket(()=>robotLink.usbLink().then(f=>({port:f.link}))):new FtcSocket(host);
  // Over the cable the Driver Station shows at once and the link comes up behind it (usbRelink), however long the hub takes.
  const usb=socket instanceof UsbFtcSocket;if(usb){usbName='';cableHub=null;}
  // A Setup or Calibrate session that began before Drive opened has the port for a moment more: wait for it, then Drive's link is the one the app uses.
  if(!usb)try{for(let i=0;;i++){try{await socket.open();break;}catch(e){if(!/in use/.test(e.message)||i>=12||epoch!==connectionEpoch)throw e;await delay(250);}}}catch(e){if(epoch===connectionEpoch)update({page:'drive',loading:false,url:target.url,title:target.name||host,error:e.message});return {opened:false};}
  if(epoch!==connectionEpoch||suspended){await socket.close();return {opened:false};}
  const robot=library.upsert({...target,ssid,kind:'ftc'},{opened:true});
  const view=new WebContentsView({webPreferences:{preload:path.join(__dirname,'ftc-preload.cjs'),partition:'ftc-driver-station',additionalArguments:robotArguments(),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,webSecurity:true}});
  view.setBackgroundColor(startupGround());
  const page=path.join(__dirname,'../ui/ftc/index.html'),pageUrl=require('node:url').pathToFileURL(page).href;
  robotView=view;bridge=socket;active=robot;win.contentView.addChildView(view);lockDown(view.webContents,url=>url===pageUrl);
  robotEscape(view.webContents);
  controllerSession(view.webContents.session);
  socket.onPacket(bytes=>{if(robotView===view)view.webContents.send('ftc-packet',bytes);});
  if(usb){socket.onClose(()=>void usbRelink(socket,view));void usbRelink(socket,view,0);}
  view.webContents.on('render-process-gone',()=>{if(robotView===view)void interruptRobot('The Driver Station closed unexpectedly. Your robot address is saved. Choose Try again to reconnect.');});
  update({page:'drive',loading:false,url:target.url,title:robot.name,robot,kind:'ftc',error:''});fitView();
  // Reached again: one of Torque's own op modes left on there (the robot was unplugged before it went off) goes off now.
  ownSwitch.connected(usb?'usb':host);
  await view.webContents.loadFile(page);if(robotView===view){view.webContents.focus();fitView();}return {opened:true,kind:'ftc'};
}
// The cable's link dropped while its Driver Station is open: try again, sooner at first, until it is back or the robot is closed.
// The page stays and keeps searching (with its game) meanwhile, so nothing has to be pressed when the hub comes back.
let usbName='';
const toDs=(view,channel,value)=>{try{if(robotView===view)view.webContents.send(channel,value);}catch{}};
async function usbRelink(socket,view,first=250){
  for(let wait=first;bridge===socket&&robotView===view&&!suspended;wait=Math.min(Math.max(wait*2,250),2000)){
    if(wait)await delay(wait);if(bridge!==socket||robotView!==view||suspended)return;
    try{await socket.open();if(bridge!==socket){await socket.close();return;}toDs(view,'ftc-link-note','');handoffJoin=null;
      if(!cableHub)void readCableHub(socket,view);return;}
    catch(e){toDs(view,'ftc-link-note',e.message);if(await wifiHandoff(socket))return;}
  }
}
// The hub on the cable: its Wi-Fi as its Robot Controller gives it (robotLink.wifiOf) and the serial ADB knows it by, read once the
// cable's link is up. Its web server can start a little after the link, so it is asked a few times. Its password goes to robotWifi.
let cableHub=null,handoffJoin=null;
async function readCableHub(socket,view){
  for(let i=0;i<5&&bridge===socket&&!cableHub;i++){if(i)await delay(2000);
    const [info,serial]=await Promise.all([robotLink.rcInfo('usb'),robotLink.usbForward().then(f=>f.serial,()=>'')]),wifi=robotLink.wifiOf(info);
    if(bridge!==socket||!wifi||!serial)continue;cableHub={...wifi,serial};robotWifi.set(wifi.ssid,info.passphrase);
    if(!usbName){usbName=wifi.name;toDs(view,'ftc-robot-name',wifi.name);}}
}
// Each robot's Wi-Fi password as its Robot Controller gave it over the cable, by its network's name, so Torque can join that network
// later with no cable and nothing typed. Kept encrypted by this computer's keychain (safeStorage); where the system cannot encrypt
// (Linux with no keyring), only until Torque quits. Never sent to a page or written to a log.
const robotWifi={map:null,file:()=>path.join(app.getPath('userData'),'robot-wifi.json'),
  canSave:()=>safeStorage.isEncryptionAvailable()&&safeStorage.getSelectedStorageBackend?.()!=='basic_text',
  // sealed keeps every entry as read, so one that cannot be decrypted now is written back unchanged, not dropped.
  load(){if(this.map)return this.map;this.map=new Map();this.sealed={};
    try{if(this.canSave())this.sealed=JSON.parse(fs.readFileSync(this.file(),'utf8'))||{};}catch{}
    for(const [ssid,sealed] of Object.entries(this.sealed))try{this.map.set(ssid,safeStorage.decryptString(Buffer.from(sealed,'base64')));}catch{}
    return this.map;},
  has(ssid){return this.load().has(ssid);},get(ssid){return this.load().get(ssid)||'';},
  set(ssid,password){const m=this.load();if(!ssid||typeof password!=='string'||!password||m.get(ssid)===password)return;m.set(ssid,password);
    try{if(!this.canSave())return;this.sealed[ssid]=safeStorage.encryptString(password).toString('base64');
      const tmp=this.file()+'.tmp';fs.writeFileSync(tmp,JSON.stringify(this.sealed),{mode:0o600});fs.renameSync(tmp,this.file());}catch{}}};
// The cable came out while Drive had the robot over it: Drive carries on over that robot's own Wi-Fi (the same network name and
// password as the cable read). Where this computer is on another network, it joins the robot's once for each time the cable comes
// out (robotWifi has the password), and usbRelink's next try finds the robot there. A hub still on the cable (its app restarting,
// say) is waited for as before.
async function wifiHandoff(socket){
  const hub=cableHub;if(!hub?.key||bridge!==socket||state.page!=='drive'||opening||suspended||competition||Date.now()-auto.switchedAt<10000)return false;
  const usb=await robotLink.usbStatus().catch(()=>({found:false}));if(usb.found&&usb.serial===hub.serial||bridge!==socket)return false;
  const joined=handoffJoin===socket;if(joined&&!currentNetwork?.robotHost&&!network.busy)await refreshNetwork().catch(()=>{});
  for(const host of new Set([currentNetwork?.robotHost,...(netWatch?.nets||[]).map(n=>n.host)].filter(Boolean))){
    if((await robotLink.rcWifi(host,{timeout:1500}))?.key!==hub.key)continue;
    if(bridge!==socket||opening||state.page!=='drive')return false;
    auto.switchedAt=Date.now();blockHeldControllers();netWatch?.log(`The cable came out: Drive goes on over Wi-Fi at ${host}`);
    const said=joined?`The USB cable came out, so this computer joined ${hub.ssid} and Drive now reaches ${hub.name} over it.`:`The USB cable came out, so Drive now reaches ${hub.name} over its Wi-Fi.`;
    void openRobot({url:`http://${host}/`,name:hub.name,kind:'ftc'}).then(r=>{if(r?.opened)emit('notice',said);},e=>emit('notice',e.message));
    return true;}
  if(joined||currentNetwork?.ssid===hub.ssid||network.busy||bridge!==socket)return false;
  handoffJoin=socket;netWatch?.log(`The cable came out: joining ${hub.ssid}`);
  try{await applyNetworkStatus(await network.join(hub.ssid,{password:robotWifi.get(hub.ssid)}));update();}catch(e){netWatch?.log(`Could not join ${hub.ssid}: ${e.message}`);}
  return false;
}
// The Robot Controller app, updated over the cable (src/rc-update.cjs). The Driver Station link drops while the app is
// replaced and comes back once it is running again (usbRelink).
ipcMain.handle('ftc-rc-update',async(e,options)=>{fromDs(e);if(!(bridge instanceof UsbFtcSocket))throw Error('Plug the Control Hub into this computer with a USB-C data cable to update its Robot Controller app. Torque updates it over the cable.');
  const contents=e.sender;return robotLink.usbUpdateController({replace:options?.replace===true,expect:typeof options?.serial==='string'&&options.serial?options.serial:undefined,cache:path.join(app.getPath('userData'),'rc-apk'),progress:text=>{try{contents.send('ftc-rc-progress',String(text));}catch{}}});});
// What the robot's pages hand over (Download Logs, a Blocks or OnBot Java download) goes straight into this computer's Downloads
// folder, never over a file already there, and is shown in its folder once saved: Program & Manage covers Torque's own notices.
const downloadSessions=new WeakSet(),pendingDownloads=new Set();
function saveDownloads(session){if(downloadSessions.has(session))return;downloadSessions.add(session);
  session.on('will-download',(_e,item)=>{const dir=app.getPath('downloads'),name=path.basename(item.getFilename()||'download').replace(/^\.+/,'')||'download',ext=path.extname(name),stem=name.slice(0,name.length-ext.length);
    let file=path.join(dir,name);for(let n=1;pendingDownloads.has(file)||fs.existsSync(file);n++)file=path.join(dir,`${stem} (${n})${ext}`);item.setSavePath(file);pendingDownloads.add(file);
    item.once('done',(_d,done)=>{pendingDownloads.delete(file);if(done==='completed'){shell.showItemInFolder(file);emit('notice',`${path.basename(file)} is saved in your Downloads folder.`);}else emit('notice',`${path.basename(file)} did not download.`);});});}
// Program & Manage: the Robot Controller's own web interface (port 8080, its WebSocket 8081) over the website bridge.
async function openManager(){
  const socket=bridge;if(!(socket instanceof FtcSocket))throw Error('Program & Manage is available for FTC robots.');await closeManager();
  const usbPort=socket instanceof UsbFtcSocket?(await robotLink.usbForward()).port:null;
  // Its pages open a WebSocket one port above their own (8081; over the cable, the forward's next port, robotLink.usbForward).
  const proxy=new RobotProxy(usbPort?`http://127.0.0.1:${usbPort}/`:`http://${socket.host.includes(':')?`[${socket.host}]`:socket.host}:8080/`,{wsPort:usbPort?usbPort+1:8081}),localUrl=await proxy.start();
  if(bridge!==socket||managerView){await proxy.close();return false;}
  const view=new WebContentsView({webPreferences:{partition:`persist:robot-manage-${createHash('sha256').update(socket.host).digest('hex')}`,additionalArguments:robotArguments(),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  touchSession(view.webContents.session);saveDownloads(view.webContents.session);
  managerView=view;managerProxy=proxy;win.contentView.addChildView(view);lockDown(view.webContents,url=>{try{return new URL(url).origin===proxy.origin;}catch{return false;}});
  if(state.robotFullscreen&&robotExitView){win.contentView.removeChildView(robotExitView);win.contentView.addChildView(robotExitView);}
  robotEscape(view.webContents);
  view.webContents.on('did-fail-load',(_e,code,message,_u,main)=>{if(managerView===view&&main&&code!==-3)void closeManager().then(()=>emit('notice',`Program & Manage is not reachable: ${message}`));});
  update({manager:true});fitView();void view.webContents.loadURL(localUrl);return true;
}
ipcMain.on('ftc-send',(e,bytes)=>{if(robotView&&e.sender===robotView.webContents&&bridge instanceof FtcSocket&&bytes instanceof Uint8Array)bridge.send(bytes);});
ipcMain.on('ftc-connected',e=>{
  if(e.sender!==robotView?.webContents||!(bridge instanceof FtcSocket)||!library.find(active?.id))return;
  active=library.upsert(active,{connected:true});update({robot:active});
});
ipcMain.handle('ftc-info',e=>{if(!robotView||e.sender!==robotView.webContents||!(bridge instanceof FtcSocket))throw Error('No FTC robot is open.');
  // A station that has just loaded has no menu open, and from now on it is told whether it can be seen.
  stationMenu=null;stationShown.view=robotView;stationShown.hidden=stationAway();
  const select=sentOpMode?.host===bridge.host&&Date.now()-sentOpMode.at<3600e3?sentOpMode.name:null;if(select)sentOpMode=null;const open=dsOpenPage;dsOpenPage=null;
  return {name:active?.name||bridge.host,host:bridge.host,address:bridge.address,ssid:bridge instanceof UsbFtcSocket?usbName:active?.ssid||currentNetwork?.ssid||'',controllerCount:2,...device,steamDeck:device.controllerFamily==='steamdeck',...(select?{select}:{}),...(open?{open}:{}),theme:appTheme,look:stationLook,fullscreen:!!state.robotFullscreen,hidden:stationShown.hidden};});
// The Driver Station's own bar closes the robot and goes fullscreen, and it follows the app's colour theme.
ipcMain.handle('ftc-close',async e=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');auto.dismissed=true;if(bridge instanceof UsbFtcSocket)auto.usbDismissed='pending';await closeRobot();return true;});
// The station's fullscreen button goes in and, pressed again in fullscreen, comes back out. While one of the station's
// menus, dialogs or pages is open, Escape closes that and leaves fullscreen alone.
ipcMain.handle('ftc-fullscreen',async e=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');await setRobotFullscreen(!robotWanted);return state.robotFullscreen;});
ipcMain.on('ftc-menu',(e,open)=>{if(robotView&&e.sender===robotView.webContents)stationMenu=open===true?e.sender:null;});
ipcMain.on('app-theme',(e,theme)=>{if(e.sender!==win?.webContents||!['system','light','dark'].includes(theme))return;appTheme=theme;if(bridge instanceof FtcSocket)try{robotView?.webContents.send('ftc-theme',theme);}catch{}});
// The Driver Station's theme (docs/THEMES.md): the app works out which one this robot has and sends it here; the Driver
// Station's own Settings can pick another for this robot, which goes back to the app to keep.
let stationLook=null;
ipcMain.on('station-look',(e,look)=>{if(e.sender!==win?.webContents||!look||typeof look!=='object')return;const bytes=look.font?.data;if(bytes!==undefined&&!(bytes instanceof Uint8Array&&bytes.length<=10e6))return;if(JSON.stringify({...look,font:{...look.font,data:null}}).length>40e6)return;stationLook=look;if(bridge instanceof FtcSocket)try{robotView?.webContents.send('ftc-look',look);}catch{}});
// The Driver Station bar's looks menu: a theme or a colour for the Driver Station, the same setting as in Settings (no robot has its own).
ipcMain.handle('ftc-station-theme',(e,pick)=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');const kind=pick?.kind,id=pick?.id;if(!['theme','colour'].includes(kind)||typeof id!=='string'||!id||id.length>80)throw Error('Unknown theme or colour.');emit('station-theme',{kind,id});return true;});
// A configuration saved or picked in the Driver Station's Configure Robot goes to Setup, Simulate and Calibrate.
ipcMain.on('ftc-use-configuration',(e,c)=>{if(robotView&&e.sender===robotView.webContents&&typeof c?.xml==='string'&&c.xml.length<200000&&typeof c.name==='string')emit('robot-config',{name:c.name,xml:c.xml});});
ipcMain.handle('ftc-controller-capture',(e,slot)=>{if(e.sender!==robotView?.webContents||!(bridge instanceof FtcSocket))throw Error('No FTC driver station is open.');return captureController(slot);});
ipcMain.handle('ftc-manage',async e=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');return openManager();});
// The Driver Station's Settings > Pair with Robot Controller: Deck's Settings, with the robot kept connected.
ipcMain.handle('ftc-settings',async e=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');await setPage('connect');return true;});
// Configure Robot's product photos (read from the makers' listings while online and kept here) and saving a pinout.
const fromDs=e=>{if(!robotView||e.sender!==robotView.webContents)throw Error('No FTC robot is open.');};
handle('device-photo',tag=>photos().photo(String(tag||'')));
// A mechanism library reference opens in the browser: only a page the library itself cites, never a URL the page made up.
let libraryPages=null;
handle('open-reference',url=>{if(!libraryPages){libraryPages=new Set();try{for(const r of require('../ui/sim-mech-library-data.js'))for(const u of [...(r.refs||[]).map(f=>f.url),r.image?.page])if(u)libraryPages.add(u);}catch{}}
  const u=String(url||'');if(!u.startsWith('https://')||!libraryPages.has(u))throw Error('Only a page the mechanism library cites can be opened.');return shell.openExternal(u).then(()=>true);});
// The computer stays awake while a Control Hub is in use over USB: sleeping suspends the port, and the hub can then need a replug.
let hubSeenAt=0,awake=null;
// Also while a servo is being written or flashed: a laptop that dozes off part way leaves the servo needing Recover.
const programming=()=>{try{return Object.values(axons).some(a=>['flash','write'].includes(a.busy?.kind))||['flash','write'].includes(swyft?.busy?.kind);}catch{return false;}};
setInterval(()=>{const on=bridge instanceof UsbFtcSocket||Date.now()-hubSeenAt<15000||programming();if(on&&awake===null)awake=powerSaveBlocker.start('prevent-app-suspension');else if(!on&&awake!==null){powerSaveBlocker.stop(awake);awake=null;}},5000).unref();
ipcMain.handle('ftc-device-photo',async(e,tag)=>{fromDs(e);return photos().photo(String(tag||''));});
ipcMain.handle('ftc-device-photos',async e=>{fromDs(e);return photos().prefetch();});
// The hubs the open robot's web server lists, with each one's IMU (Configure Robot's New: the scan leaves it UNKNOWN).
// Self Inspect → Inspect Driver Station: a Driver Hub plugged into this computer, read over ADB (nothing is changed on it).
ipcMain.handle('ftc-inspect-driver-hub',async e=>{fromDs(e);try{return await robotLink.inspectDriverHub();}catch(err){return {found:false,error:err.message};}});
ipcMain.handle('ftc-rc-hubs',async e=>{fromDs(e);if(!(bridge instanceof FtcSocket))return [];return robotLink.rcHubs(bridge instanceof UsbFtcSocket?'usb':bridge.host);});
// The open robot's Robot Controller details for the station's Settings and About (rcInfo, without its Wi-Fi password); null when it does not answer.
const rcHost=()=>bridge instanceof UsbFtcSocket?'usb':bridge.host;
ipcMain.handle('ftc-rc-info',async e=>{fromDs(e);if(!(bridge instanceof FtcSocket))return null;const info=await robotLink.rcInfo(rcHost());if(!info)return null;
  const {passphrase,...shown}=info;return {...shown,usb:bridge instanceof UsbFtcSocket};});
// Settings → Robot Controller on a Control Hub: its name, Wi-Fi password and channel, applied as Manage applies them. Torque keeps the
// password the hub now has (robotWifi), and robots saved on its old network move to the new one, so a later join needs nothing typed.
ipcMain.handle('ftc-rc-network',async(e,values)=>{fromDs(e);if(!(bridge instanceof FtcSocket))throw Error('No FTC robot is open.');
  const socket=bridge,host=rcHost(),before=await robotLink.rcInfo(host);if(!before||bridge!==socket)throw Error('The robot did not answer. Check that it is connected, then try again.');
  if(!before.isREVControlHub)throw Error('A Robot Controller phone keeps its own Wi-Fi settings: change them on the phone.');
  const name=String(values?.name??'').trim(),password=typeof values?.password==='string'?values.password:'';
  await robotLink.rcNetworkSettings(host,{name,password,channel:typeof values?.channel==='string'?values.channel:''});
  const old=before.networkName||before.deviceName,pass=password||before.passphrase;robotWifi.set(name,pass);
  if(old&&old!==name)for(const r of library.list().filter(r=>r.ssid===old)){const moved=library.upsert({...r,ssid:name});library.updateTitle(moved.id,name);
    if(active?.id===moved.id)active=moved;if(state.robot?.id===moved.id)Object.assign(state,{robot:moved,title:moved.name});}
  if(bridge===socket&&socket instanceof UsbFtcSocket){if(cableHub)cableHub={...cableHub,...robotLink.wifiOf({deviceName:name,networkName:name,passphrase:pass})};usbName=name;toDs(robotView,'ftc-robot-name',name);}
  update();return {name,renamed:old!==name,newPassword:!!password};});
// Configure Robot's wiring notes (a motor's gearbox, whether its encoder cable is in) by robot and configuration: the robot
// sends configurations without them. notes: set (an empty object removes); omitted: read.
ipcMain.handle('ftc-wiring-notes',async(e,{robot,name,notes}={})=>{fromDs(e);const file=path.join(app.getPath('userData'),'wiring-notes.json'),key=`${String(robot||'').slice(0,80)}\n${String(name||'').slice(0,80)}`;
  let all={};try{all=JSON.parse(fs.readFileSync(file,'utf8'));}catch{}if(!all||typeof all!=='object'||Array.isArray(all))all={};
  if(notes!==undefined){const json=JSON.stringify(notes??{});if(json.length>20000)throw Error('Too many notes.');if(json==='{}')delete all[key];else all[key]=JSON.parse(json);fs.writeFileSync(file+'.tmp',JSON.stringify(all));fs.renameSync(file+'.tmp',file);}
  return all[key]||null;});
async function savePinoutFile({name,data,kind}){const types={png:['PNG image','png'],svg:['SVG drawing','svg']},t=types[kind];if(!t||typeof data!=='string')throw Error('Choose PNG or SVG.');
  const safe=String(name||'pinout').replace(/[\\/:*?"<>|]+/g,' ').trim().slice(0,80)||'pinout',r=await dialog.showSaveDialog(win,{title:'Save pinout',defaultPath:path.join(app.getPath('documents'),`${safe}.${t[1]}`),filters:[{name:t[0],extensions:[t[1]]}]});
  if(r.canceled||!r.filePath)return null;fs.writeFileSync(r.filePath,kind==='png'?Buffer.from(data,'base64'):data);return r.filePath;}
ipcMain.handle('ftc-save-file',async(e,file)=>{fromDs(e);return savePinoutFile(file);});
handle('save-pinout',savePinoutFile);
handle('manager-close',closeManager);
// An FTC robot makes its own Wi-Fi network. Once a robot is saved as FTC, joining that network opens Drive and
// its Driver Station as soon as the Robot Controller answers. Retries every poll (the hub's Wi-Fi starts before
// its software); closing the robot stops this until the network changes.
const auto={ssid:null,dismissed:false,busy:false,net:null,netDismissed:false,usbAt:0,usbSerial:'',switchedAt:0,same:null,lookedAt:0};let netWatch=null,usbChecking=null;
// A Control Hub on the cable comes first. Plugged in, it opens in Drive: an empty Drive, one whose robot connection paused, or the same
// robot open over Wi-Fi between runs (cableTakesOver). While it is plugged in, nothing opens over Wi-Fi by itself (cableFirst).
// One check at a time; a caller that comes during one waits for it.
function autoOpenUsb(){return usbChecking||=openCable().finally(()=>{usbChecking=null;});}
async function openCable(){
  const wifiDrive=bridge instanceof FtcSocket&&!(bridge instanceof UsbFtcSocket);
  // Each look starts ADB, so while a robot is driven over Wi-Fi it looks every 5 s, and never in Competition mode (cableTakesOver).
  if(state.page!=='drive'||suspended||robotView&&(!wifiDrive||competition||Date.now()-auto.lookedAt<5000)||opening||finding||updater?.busy||!library)return;
  if(robotView)auto.lookedAt=Date.now();
  try{const known=HubUsb.hubToFollow({hub:usbWatch?.hub}),s=known?{found:true,serial:known}:await robotLink.usbStatus();
    if(!s.found){auto.usbDismissed=null;return;}Object.assign(auto,{usbAt:Date.now(),usbSerial:s.serial});
    if(auto.usbDismissed==='pending')auto.usbDismissed=s.serial;if(auto.usbDismissed===s.serial||state.recovering&&otherRobot(s.serial))return;
    if(state.page!=='drive'||opening||robotView&&!await cableTakesOver(s.serial))return;
    const from=robotView?auto.same.name:'',saved=library.list().find(r=>isUsb(r.url));
    const opened=await openRobot(saved?{id:saved.id}:{url:USB_HOST,name:'Control Hub (USB)',kind:'ftc'});
    if(from&&opened?.opened)emit('notice',`${from} is plugged into this computer, so Drive now uses the USB cable.`);
  }catch{}
}
// A hub seen on the cable in the last few seconds and not closed in Drive: Wi-Fi waits, and the cable opens. A hub already found to be
// another robot than the one Drive had over Wi-Fi (cableTakesOver) does not take that robot's place when its connection pauses.
const otherRobot=serial=>auto.same?.serial===serial&&!auto.same.same;
const cableFirst=()=>Date.now()-auto.usbAt<5000&&auto.usbDismissed!==auto.usbSerial&&!(state.recovering&&otherRobot(auto.usbSerial));
// A hub plugged in while Drive has the same robot open over Wi-Fi (the same network name and password on both, robotLink.rcWifi)
// takes over from Wi-Fi, but only between runs: no op mode in init or running, no Driver Station menu or Program & Manage open,
// nothing from Setup or Calibrate on its link, and not within 10 s of the last switch (a loose cable). Each hub and link are compared once.
// Never in Competition mode: comparing asks the robot over Wi-Fi.
async function cableTakesOver(serial){
  const socket=bridge,view=robotView;
  if(competition||!(socket instanceof FtcSocket)||socket instanceof UsbFtcSocket||managerView||stationMenu||Date.now()-auto.switchedAt<10000||robotDebug||robotCheck||servoTest||sending||robotWork)return false;
  if(auto.same?.serial!==serial||auto.same.socket!==socket){
    const [cable,wifi]=await Promise.all([robotLink.rcWifi('usb'),robotLink.rcWifi(socket.host,{timeout:1500})]);
    if(!cable?.key||!wifi?.key)return false;auto.same={serial,socket,same:cable.key===wifi.key,name:cable.name};}
  if(!auto.same.same||bridge!==socket)return false;
  const busy=await Promise.race([view.webContents.executeJavaScript('window.deckBusy?.()??true'),delay(500).then(()=>true)]).catch(()=>true);
  if(busy||state.page!=='drive'||suspended||competition||bridge!==socket||robotView!==view||stationMenu||managerView||opening)return false;
  auto.switchedAt=Date.now();netWatch?.log(`${auto.same.name} is on the cable: Drive moves to it from Wi-Fi`);return true;
}
// A Wi-Fi robot whose connection paused (the Wi-Fi changed or went off) comes back by itself once this computer is on its network
// again and its Robot Controller answers: no Try again needed. FTC robots only; held controllers stay blocked until released.
async function autoReconnect(){
  const robot=state.robot,url=state.url,wifi=currentNetwork||{};let host='';try{host=new URL(url).hostname;}catch{}
  if(state.kind!=='ftc'||!host||isUsb(url)||interruption||competition||offlinePage(state.page)||suspended||auto.busy||robotView||opening||finding||updater?.busy||network.busy||!library||cableFirst())return;
  if(!wifi.connected||(robot?.ssid?wifi.ssid!==robot.ssid:!wifi.robotHost&&!netWatch?.nets?.length))return;
  auto.busy=true;
  try{if(await findFtc([host])!==host||!state.recovering||state.url!==url||robotView||opening||suspended)return;
    netWatch?.log(`Drive reconnects to ${host}`);auto.busy=false;await openRobot(robot?.id&&library.find(robot.id)?{id:robot.id}:{url,name:state.title,kind:'ftc'});
  }catch(e){netWatch?.log(`Drive could not reconnect: ${e.message}`);}finally{auto.busy=false;}
}
async function autoOpenFtc(){
  const ssid=currentNetwork?.ssid||'';if(auto.ssid!==ssid)Object.assign(auto,{ssid,dismissed:false});
  if(state.recovering)return autoReconnect();
  if(competition||offlinePage(state.page)||suspended||auto.busy||auto.dismissed||robotView||opening||finding||updater?.busy||network.busy||!library||cableFirst())return;
  const saved=ssid?library.list(ssid).filter(r=>r.ssid===ssid&&r.kind==='ftc'):[];if(!saved.length)return autoOpenNet();
  auto.busy=true;
  try{
    const host=await findFtc([...new Set(saved.map(r=>new URL(r.url).hostname))]);const robot=saved.find(r=>new URL(r.url).hostname===host);
    if(robot&&!offlinePage(state.page)&&!suspended&&!state.recovering&&!robotView&&!opening&&!auto.dismissed&&(currentNetwork?.ssid||'')===ssid){auto.busy=false;await openRobot({id:robot.id});}
  }catch(e){emit('notice',e.message);}finally{auto.busy=false;}
}
// A Control Hub's or a Robot Controller phone's network that no robot is saved for opens as the cable does (autoOpenUsb): on
// Drive with no robot open, once its Robot Controller answers. It is known by this computer's own address on it (RobotNetWatch),
// whatever the network is called and however many networks the computer is on; a phone hotspot handing out the same addresses
// does not answer, so it is never opened. Closing it in Drive keeps it closed until the computer joins a robot network again.
async function autoOpenNet(){const nets=netWatch?.nets||[],key=nets.map(n=>n.host).join(',');if(auto.net!==key)Object.assign(auto,{net:key,netDismissed:false});
  if(!nets.length||state.page!=='drive'||auto.netDismissed||competition||suspended||state.recovering||auto.busy||robotView||opening||finding||updater?.busy||network.busy||!library||cableFirst())return;
  auto.busy=true;
  try{const host=await findFtc([...new Set(nets.map(n=>n.host))]);if(!host)return;const net=nets.find(n=>n.host===host),wifi=currentNetwork||{};
    const name=wifi.ssid&&!wifi.nameHidden?wifi.ssid:net?.kind==='phone'?'Robot Controller phone (Wi-Fi)':'Control Hub (Wi-Fi)';
    if(state.page==='drive'&&!robotView&&!opening&&!suspended&&!state.recovering&&!auto.netDismissed&&(netWatch?.nets||[]).some(n=>n.host===host)){netWatch?.log(`Drive opens ${host} (${name})`);auto.busy=false;await openRobot({url:`http://${host}/`,name,kind:'ftc'});}
  }catch(e){netWatch?.log(`Drive could not open it: ${e.message}`);}finally{auto.busy=false;}
}
handle('bootstrap',async()=>{await refreshNetwork();setTimeout(()=>void autoOpenUsb().then(autoOpenFtc),300);return {state:snapshot(),hardware:hardware(),app:{version:meta.version,channel:meta.updateChannel}};});handle('open',input=>{driveRobot=null;return openRobot(input);});handle('close',async()=>{auto.dismissed=true;auto.netDismissed=true;driveRobot=null;await closeRobot();});
// The open robot stays connected while Settings is shown; it is hidden, not closed. An FTC robot stays connected on Setup and Calibrate too, which talk to it over
// Drive's link (driveLink), so the whole app has one connection to it. Simulate needs the robot connection itself, so what was open there comes back when Drive does.
let driveRobot=null;
// Competition mode, from the three-dot menu. R704 lets Wi-Fi streaming go only through the FTC Driver Station app, so Torque drives and streams only over the cable. docs/COMPETITION-RULES.md
let competition=false;
const COMPETITION_WIFI='Competition mode is on, and FTC rule R704 allows streaming over Wi-Fi only through the FTC Driver Station app. Use the USB-C cable, or turn Competition mode off in the three-dot menu once you are away from the event.';
async function driveAgain(){const robot=driveRobot;driveRobot=null;try{await debugStop();if(robotCheck){robotCheck.stop();await Promise.race([robotCheck.ended?.catch(()=>{}),delay(5000)]);}if(state.page==='drive'&&!robotView&&!opening)await openRobot(robot);}catch(e){emit('notice',e.message);}}
async function setPage(page){
  if(!['drive','connect','setup','settings','simulation','calibrate','export'].includes(page))throw Error('Unknown app view.');
  pageEpoch++;releaseKeys();const from=state.page;
  if(page!=='setup')stopServo();
  if(page!=='drive'){robotKeyboard?.hide({focus:false});await setRobotFullscreen(false);}
  update({page});fitView();
  // Simulation, Calibrate and Export are offline. Close the live robot, including its active FTC op mode.
  // An FTC robot stays open for Setup, Calibrate and Export, but what Drive was running on it stops as it did when Drive closed: no op mode runs on with nobody watching its Driver Station.
  if(offlinePage(page)){finding?.abort();if(page!=='simulation'&&robotView&&bridge instanceof FtcSocket){if(!offlinePage(from))try{await Promise.race([robotView.webContents.executeJavaScript('window.deckShutdown?.()'),delay(300)]);}catch{}}
    else {if(robotView&&active)driveRobot={...active};await closeRobot();}}
  // Leaving them ends the simulation's processes, including any running Java program, and a guided check running on a robot.
  else {simulation?.stop();robotCheck?.stop();}
  // Live debug drives the robot's outputs: it only runs while Setup, Calibrate or Simulate shows, and Drive (or Settings) stops it.
  // A test's claim on it (debug-claim) ends with the page it was on: on the next one it gives way to anything asked of the robot.
  // Awaited (5 s at most), so Drive's connect right after finds the robot's Driver Station place free. An install on its way stops at its next step (send's still).
  if(!DEBUG_PAGES.has(page))await debugStop();else if(robotDebug&&page!==from)robotDebug.auto=true;
  // Every page that uses one of Torque's own op modes left: it goes off once the grace period is over, unless it is needed again by then.
  if(!DEBUG_PAGES.has(page)&&DEBUG_PAGES.has(from))mmSwitch.release('debug');if(page!=='setup'&&from==='setup')ownSwitch.release('servo');
  if(page==='drive'&&driveRobot)void driveAgain();
  return snapshot();
}
handle('page',setPage);
// An exported colour's file is named after the colour, without what a file name cannot hold (on any system), dots or spaces
// at either end, or a Windows device name (CON, NUL, COM1 and the like, with or without an extension): "CON" saves as
// "CON colour". A name with nothing left is "colour".
const colourFileName=name=>{const safe=String(name||'').replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g,' ').slice(0,60).replace(/^[\s.]+|[\s.]+$/g,'');
  return safe?safe.replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\s*(\.|$))/i,'$1 colour'):'colour';};
// Imported themes (docs/THEMES.md), kept on this computer in the app's data folder, one JSON file each.
const themeDir=()=>path.join(app.getPath('userData'),'themes'),themeFile=id=>{if(typeof id!=='string'||!/^custom-[a-z0-9-]{1,40}$/.test(id))throw Error('Unknown theme.');return path.join(themeDir(),id+'.json');};
handle('themes',async(action,data)=>{
  if(action==='list'){let names=[];try{names=fs.readdirSync(themeDir()).filter(n=>/^custom-[a-z0-9-]{1,40}\.json$/.test(n));}catch{return [];}
    return names.map(n=>{try{return JSON.parse(fs.readFileSync(path.join(themeDir(),n),'utf8'));}catch{return null;}}).filter(Boolean);}
  if(action==='save'){const file=themeFile(data?.id),text=JSON.stringify(data);if(text.length>30e6)throw Error('This theme is larger than 30 MB.');fs.mkdirSync(themeDir(),{recursive:true});fs.writeFileSync(file+'.tmp',text);fs.renameSync(file+'.tmp',file);return true;}
  if(action==='remove'){const file=themeFile(data);fs.rmSync(file,{force:true});return true;}
  // A colour made in Settings, saved as a small file to share: {name, text}. Returns where, or null when the save was cancelled.
  if(action==='export-colour'){const text=String(data?.text||'');if(!text||text.length>4000)throw Error('That colour could not be saved.');const safe=colourFileName(data?.name);
    const r=await dialog.showSaveDialog(win,{title:'Export colour',defaultPath:path.join(app.getPath('documents'),`${safe}.torque-colour.json`),filters:[{name:'Torque colour',extensions:['json']}]});if(r.canceled||!r.filePath)return null;fs.writeFileSync(r.filePath,text);return r.filePath;}
  throw Error('Unknown theme action.');});
// Fonts added in Settings → Text, kept the same way: the font file, and beside it a line naming it.
const fontDir=()=>path.join(app.getPath('userData'),'fonts'),FONT_KINDS=['ttf','otf','woff','woff2'];
const fontKind=bytes=>{const tag=Buffer.from(bytes.subarray(0,4)).toString('latin1');return tag==='wOF2'?'woff2':tag==='wOFF'?'woff':tag==='OTTO'?'otf':tag==='\0\x01\0\0'||tag==='true'?'ttf':null;};
const fontId=id=>{if(typeof id!=='string'||!/^font-[a-z0-9-]{1,40}$/.test(id))throw Error('Unknown font.');return id;};
handle('fonts',async(action,data)=>{
  if(action==='list'){let names=[];try{names=fs.readdirSync(fontDir()).filter(n=>/^font-[a-z0-9-]{1,40}\.json$/.test(n));}catch{return [];}
    return names.map(n=>{try{const f=JSON.parse(fs.readFileSync(path.join(fontDir(),n),'utf8'));fontId(f.id);if(!FONT_KINDS.includes(f.kind))return null;
      return {id:f.id,name:String(f.name||'').slice(0,40),kind:f.kind,variable:!!f.variable,data:new Uint8Array(fs.readFileSync(path.join(fontDir(),f.id+'.'+f.kind)))};}catch{return null;}}).filter(Boolean);}
  if(action==='save'){const bytes=data?.data;if(!(bytes instanceof Uint8Array)||!bytes.length)throw Error('No font file was given.');if(bytes.length>10e6)throw Error('A font file can be up to 10 MB.');
    const kind=fontKind(bytes);if(!kind)throw Error('That file is not a TTF, OTF, WOFF or WOFF2 font.');
    const name=String(data.name||'').trim().slice(0,40)||'My font',id='font-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,24)+'-'+randomUUID().slice(0,6);
    fs.mkdirSync(fontDir(),{recursive:true});fs.writeFileSync(path.join(fontDir(),id+'.'+kind),bytes);const entry={id,name,kind,variable:!!data.variable};
    fs.writeFileSync(path.join(fontDir(),id+'.json'),JSON.stringify(entry));return entry;}
  if(action==='remove'){const id=fontId(data);for(const k of FONT_KINDS)fs.rmSync(path.join(fontDir(),id+'.'+k),{force:true});fs.rmSync(path.join(fontDir(),id+'.json'),{force:true});return true;}
  throw Error('Unknown font action.');});
// "How to make a theme": its section of the guide on GitHub, for the branch this install follows.
handle('theme-guide',which=>shell.openExternal(`https://github.com/AloeVeraZ/torque/blob/${meta.updateChannel==='testing'?'testing':'main'}/docs/THEMES.md#making-a-theme`).then(()=>true));
// Setup's Configure Robot button: the Driver Station's own page (its three-dot menu's Configure Robot), on the robot that is
// open or the Control Hub on the cable. Without a robot it says how to get one.
let dsOpenPage=null;
handle('configure-robot',async()=>{
  if(robotView&&bridge instanceof FtcSocket){await setPage('drive');robotView.webContents.send('ftc-open','configure');return {opened:true};}
  const usb=await robotLink.usbStatus().catch(e=>({found:false,message:e.message}));
  if(!usb.found)throw Error(`Configure Robot needs a robot. Plug the Control Hub in by USB-C, or connect to it in Setup → Connect. (${usb.message})`);
  dsOpenPage='configure';const opened=await openRobot({url:USB_HOST,name:'Control Hub (USB)',kind:'ftc',controllerCount:active?.controllerCount||1});if(!opened?.opened)dsOpenPage=null;return opened;});
handle('sim-open-ready',()=>{terminalReady=true;void deliverTerminalSetup();});
// A simulator robot drag locks the pointer; on release the system cursor is put back on the robot.
// Electron cannot move the cursor, so Windows uses user32 from one long-lived PowerShell (started
// when the drag begins) and Linux uses xdotool when it is installed. macOS leaves it in place.
let cursorHelper=null;
function cursorProcess(){
  if(process.platform!=='win32')return null;if(cursorHelper&&cursorHelper.exitCode===null&&!cursorHelper.killed)return cursorHelper;
  const script='$s=\'[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(System.IntPtr c);\';Add-Type -Namespace Deck -Name Cursor -MemberDefinition $s;try{[void][Deck.Cursor]::SetProcessDpiAwarenessContext([System.IntPtr]::new(-4))}catch{};while(($l=[Console]::In.ReadLine()) -ne $null){$a=$l.Split(\' \');[void][Deck.Cursor]::SetCursorPos([int]$a[0],[int]$a[1])}';
  cursorHelper=require('node:child_process').spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',script],{windowsHide:true,stdio:['pipe','ignore','ignore']});
  cursorHelper.on('error',()=>{cursorHelper=null;});cursorHelper.stdin.on('error',()=>{});return cursorHelper;
}
handle('cursor',(x,y)=>{
  if(x==='prepare'){cursorProcess();return false;}
  if(!win||win.isDestroyed()||![x,y].every(Number.isFinite))return false;
  const b=win.getContentBounds(),zoom=win.webContents.getZoomFactor(),dip={x:Math.round(b.x+x*zoom),y:Math.round(b.y+y*zoom)};
  if(process.platform==='win32'){const p=screen.dipToScreenPoint(dip);cursorProcess()?.stdin.write(`${Math.round(p.x)} ${Math.round(p.y)}\n`);return true;}
  if(process.platform==='linux'){const s=screen.getDisplayNearestPoint(dip).scaleFactor||1;execFile('xdotool',['mousemove',String(Math.round(dip.x*s)),String(Math.round(dip.y*s))],()=>{});return true;}
  return false;
});
app.on('will-quit',()=>{try{cursorHelper?.kill();}catch{}try{network.stop();}catch{}});
handle('sim',async(method,args)=>{if(!offlinePage(state.page))throw Error('Open the Simulation view first.');return simulation.call(method,args);});
handle('sim-file',(action,data)=>simulation.file(dialog,win,action,data));
// Calibrate → Field camera (src/field-camera.cjs): the camera's permission on macOS, a Raspberry Pi camera's status and its
// stream (one frame at a time, the next only after the page has taken the last), and the files a team saves for it.
const FieldCamera=require('./field-camera.cjs');let piStream=null;
const fieldPi=()=>piStream||=new FieldCamera.PiStream(frame=>emit('field-camera-frame',frame));
handle('field-camera',async(action,data)=>{
  if(action==='camera-access'){if(process.platform!=='darwin')return 'granted';const now=systemPreferences.getMediaAccessStatus('camera');if(now==='granted'||now==='denied'||now==='restricted')return now;return await systemPreferences.askForMediaAccess('camera')?'granted':'denied';}
  if(action==='pi-status')return FieldCamera.status(data);
  if(action==='pi-start')return fieldPi().start(data);
  if(action==='pi-ack'){piStream?.ack();return true;}
  if(action==='pi-stop'){piStream?.stop();return true;}
  if(action==='save-pi-files'){const r=await dialog.showOpenDialog(win,{title:'Save the Raspberry Pi files',buttonLabel:'Save here',defaultPath:app.getPath('documents'),properties:['openDirectory','createDirectory']});if(r.canceled||!r.filePaths?.[0])return null;return FieldCamera.savePiFiles(r.filePaths[0]);}
  if(action==='pi-settings')return FieldCamera.piSettings(data);
  if(action==='make-files')return FieldCamera.makeFiles(data,{chooseFolder:async()=>{const r=await dialog.showOpenDialog(win,{title:'Save the tag print files',buttonLabel:'Save here',defaultPath:app.getPath('documents'),properties:['openDirectory','createDirectory']});return r.canceled?null:r.filePaths?.[0]||null;}});
  throw Error('Unknown field camera action.');});
// Setup → Axon Programmer: Axon servos through Axon's V2 programmer. USB runs only between start and stop, while that tab shows.
const axonSoftwareFolders=()=>{const home=app.getPath('home'),cloud=process.env.OneDrive;return [app.getPath('downloads'),app.getPath('desktop'),app.getPath('documents'),path.join(home,'Downloads'),path.join(home,'Desktop'),path.join(home,'Documents'),...(cloud?['Downloads','Desktop','Documents'].map(n=>path.join(cloud,n)):[])];};
// One Axon service per programmer, so a V1 and a V2 programmer can both be plugged in and used side by side. A test that gives
// its own transport gets the one service that takes either. Each state says which it is for.
const axonWhich=()=>axonProgrammer.overrides.transport?['all']:['v1','v2'],axonAll=()=>axonWhich().map(w=>axonService(w));
const axonService=(which=axonWhich()[0])=>axons[which]||=new axonProgrammer.AxonService({only:which==='all'?null:which,findSoftware:axonSoftware.finder({folders:axonSoftwareFolders()}),firmwareDir:path.join(app.getPath('userData'),'axon-firmware'),keyFile:path.join(app.getPath('userData'),'axon-keys.json'),sharedKeyFile:process.env.DECK_DATA_DIR?null:path.join(app.getPath('documents'),'Torque Axon keys.json'),logFile:path.join(app.getPath('userData'),'axon-usb.log'),onState:s=>emit('axon-state',{...s,which}),
  fetchFile:async url=>{const r=await net.fetch(url,{signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error(`Axon's link answered ${r.status}.`);return Buffer.from(await r.arrayBuffer());},...axonProgrammer.overrides});
// Setup → SWYFT Programmer: SWYFT servos through SWYFT's USB programmer (a COM port). The port is open only between
// start and stop, while that tab shows. Tests give their own transport through swyftProgrammer.overrides.
let swyft=null;
const swyftService=()=>swyft||=new swyftProgrammer.SwyftService({logFile:path.join(app.getPath('userData'),'swyft-serial.log'),onState:s=>emit('swyft-state',s),...swyftProgrammer.overrides});
handle('swyft',async(action,data)=>{
  const s=swyftService();
  if(action==='start')return s.start();if(action==='stop')return void await s.dispose();if(action==='state')return s.state();if(action==='trace')return s.traceLines;
  if(action==='read')return s.read();if(action==='write')return s.write(data?.changes);if(action==='close-rivals')return void await s.closeRivals();
  throw Error('Unknown SWYFT action.');});
handle('axon',async(action,data)=>{
  if(action==='start')return axonWhich().map(w=>({...axonService(w).start(),which:w}));if(action==='stop')return void await Promise.all(axonAll().map(a=>a.dispose()));
  const which=axonWhich().includes(data?.which)?data.which:axonWhich()[0],s=axonService(which),ext=()=>s.state().servo.family==='v1'?'svo':'svp';
  if(action==='preview')return s.preview(data?.code,data?.mode);if(action==='state')return {...s.state(),which};if(action==='trace')return s.traceLines;
  if(action==='identify')return s.identify();if(action==='test')return s.test(data?.steps);if(action==='test-stop')return s.testStop();if(action==='drive')return s.drive(data?.speed??null);if(action==='read')return s.read();if(action==='write')return s.write(data?.changes);if(action==='defaults')return s.defaults();if(action==='close-rivals')return void await s.closeRivals();
  if(action==='firmware-status')return s.firmwareStatus(data?.code,data?.mode);if(action==='download')return s.download(data?.code,data?.mode);if(action==='flash')return s.flash(data||{});
  if(action==='choose-firmware'){const r=await dialog.showOpenDialog(win,{title:'Choose Axon firmware',filters:[{name:'Axon firmware',extensions:['sfw','sfm']}],properties:['openFile']});return r.canceled?null:s.chooseFirmware(data?.code,data?.mode,r.filePaths[0]);}
  if(action==='software-open'){const file=s.softwareFile(data?.family);if(!file)throw Error("Axon's software is not on this computer.");const problem=await shell.openPath(file);if(problem)throw Error(problem);return true;}
  if(action==='import-keys'){const r=await dialog.showOpenDialog(win,{title:'Import your key file',filters:[{name:'Key file',extensions:['json']}],properties:['openFile']});return r.canceled?null:s.importKeys(r.filePaths[0]);}
  if(action==='open-settings'){const r=await dialog.showOpenDialog(win,{title:'Open servo settings',filters:[{name:'Servo settings',extensions:[ext()]}],properties:['openFile']});return r.canceled?null:s.loadSettings(fs.readFileSync(r.filePaths[0]),path.basename(r.filePaths[0]));}
  if(action==='save-settings'){const file=s.packSettings(data?.changes),r=await dialog.showSaveDialog(win,{title:'Save servo settings',defaultPath:path.join(app.getPath('documents'),`${s.state().servo.name||'servo'}.${ext()}`),filters:[{name:'Servo settings',extensions:[ext()]}]});if(r.canceled||!r.filePath)return null;fs.writeFileSync(r.filePath,file);return {name:path.basename(r.filePath)};}
  throw Error('Unknown Axon action.');});
// Send to robot (Export → Send to robot): reads a Control Hub's configuration (and scans its hubs to add
// devices), saves a new configuration with the devices it lacks, and uploads and builds the exported OnBot Java over its
// Wi-Fi. It never starts an op mode. robots lists the saved FTC robots to pick from.
// select: the autonomous just built, which Drive selects when that robot is next opened (within the hour).
// check-start / check-press / check-stop: the guided check TeleOp, run from the Send panel; its telemetry arrives as
// robot-link-check events, then one {ended} (or {error}) when it stops.
// debug-install / debug-start / debug-send / debug-stop: Torque Debug (Calibrate → Camera and Setup → Debug). Its device
// list and readings arrive as robot-link-debug events ({manifest}, {frame}), then one {ended} (or {error}).
let sentOpMode=null,robotCheck=null,robotDebug=null,debugBusy=null,servoTest=null,servoLive=null;
// The Servo Test's slider: the pulse now, written to the robot's plan with a count the op mode watches. Writes never overlap
// (a newer pulse waits for the one going out, and only the newest goes), and the plan is written again every second so the op
// mode knows Torque is still there: 3 s without a new count and it turns the port off by itself.
function servoLiveWrite(){const l=servoLive;if(!l)return;if(l.writing){l.again=true;return;}l.writing=true;l.seq++;
  robotLink.servoPlan({port:l.port,hub:l.hub,enable:l.enable,live:true,us:l.us,seq:l.seq}).catch(()=>{}).finally(()=>{l.writing=false;if(servoLive===l&&l.again){l.again=false;servoLiveWrite();}});}
// Stop feeding the servo watchdog now, even if the hub takes time to acknowledge STOP.
let servoStops=0;
function clearServoLive(){if(servoLive){clearInterval(servoLive.timer);servoLive=null;}}
function stopServo(why){servoStops++;clearServoLive();servoTest?.stop?.(why);}
const debugStop=async(confirm=false)=>{const debug=robotDebug;if(!debug)return true;debug.stop('stopped',confirm);const over=await Promise.race([debug.ended.then(why=>why,()=>null),delay(5000).then(()=>false)]);
  // Given up on: what comes next must not be reached by a late stop of this one's. The page still hears that it ended.
  if(over===false&&!debug.told){debug.told=true;debug.abandon();emit('robot-link-debug',{session:debug.session,ended:'stopped'});}if(robotDebug===debug)robotDebug=null;
  return over==='stopped'||over==='ended';};
// A hub whose Robot Controller app really crashed on Torque Debug: it does not go on that hub again until someone presses for it. Kept on this computer, so relaunching does not try again.
const debugTripFile=()=>path.join(app.getPath('userData'),'torque-debug-crashes.json');
const debugTrips=()=>{try{const all=JSON.parse(fs.readFileSync(debugTripFile(),'utf8'));return all&&typeof all==='object'?all:{};}catch{return {};}};
function debugTrip(serial,on){const all=debugTrips();if(!!all[serial]===on)return;if(on)all[serial]=new Date().toISOString();else delete all[serial];try{fs.writeFileSync(debugTripFile(),JSON.stringify(all));}catch{}}
// The crash guard's watch after a build, beside whatever comes next. A newer build has its own. A real crash takes the program off and says so to whoever is listening, and that hub is remembered.
let debugGuarding=null;
function debugWatch(before,serial,target){const me={};debugGuarding=me;void robotLink.usbDebugGuard({before,serial,still:()=>debugGuarding===me}).catch(e=>{if(!e.crashed)return;
    debugTrip(serial,true);emit('robot-link-debug',{error:e.message,target:target??null});}).finally(()=>{if(debugGuarding===me)debugGuarding=null;});}
// The pages Torque Debug runs on by itself, over the cable or the robot's Wi-Fi: Setup, Calibrate and Simulate. Export sends code
// to the robot and never runs it: opening Export stops it.
const DEBUG_PAGES=new Set(['setup','calibrate','simulation']);
// Torque Debug onto the robot and built, and over the cable the crash guard then watches that the app survives it. auto: Calibrate → Camera asked, so nothing goes on unless the robot is free and that page still shows: a build
// on a robot someone is driving would disturb them. noStart with it: nobody pressed anything, which never happens on a hub it has crashed. Over Wi-Fi it goes on too: opening the page is the ask.
// The Servo Test switches off (@Disabled) after leaving Setup. Torque Debug stays installed, with its running session stopped on exit.
// Busy: anything else that sends to or builds on the robot, or runs on it, which a switch-off waits for.
let sending=0;
const ownSwitch=new OwnSwitch({grace:Number(process.env.TORQUE_OWN_GRACE_MS)||30000,
  kinds:['servo'],needed:()=>state.page==='setup'||!!servoTest,
  busy:()=>!!debugBusy||sending>0||robotWork>0||!!robotDebug||!!servoTest||!!robotCheck,
  off:(host,kind,{still})=>ownOff(host,kind,still),log:line=>netWatch?.log(`Torque op modes: ${line}`)});
// One switch-off: never over Wi-Fi in Competition mode, never while anything of Torque's runs, and through the Driver Station link
// first (debugIdle), which stops a Torque op mode left running and refuses when a team's op mode runs or another Driver Station
// has the robot. Over the cable it never starts the Robot Controller app.
async function ownOff(host,kind,still){
  if(competition&&host!=='usb')throw Error('Competition mode is on.');
  const busy=()=>{if(robotDebug||servoTest||robotCheck||debugBusy||sending||robotWork)throw Error('Torque is using the robot.');};busy();
  return robotLink.switchOff(host,kind,{still:()=>still()&&!robotWork&&!sending,idle:async()=>{busy();await ownLink(host,o=>robotLink.debugIdle(host,o));busy();}});}
// The Driver Station link for that, as overLink below: Drive's own when it has the robot open.
async function ownLink(host,task){const shared=driveLink(host);if(shared){try{return await task({socket:shared});}finally{await shared.close();}}if(host!=='usb')return task({});
  const socket=await new UsbFtcSocket(()=>robotLink.usbLink({noStart:true,wait:0}).then(f=>({port:f.link})),undefined).open();try{return await task({socket});}finally{await socket.close();}}
// ---- MotionModule (src/motionmodule-link.cjs): a robot whose controller is a MotionModule is reached over its HTTP API. The page
// names it 'mm:<address>' (Setup's connection for a MotionModule project), so no Control Hub action ever goes to it and none of
// these to a Control Hub. Its live link is robotDebug like Torque Debug's, so every way that ends one ends it too (leaving the
// pages, Drive, a page that crashed or reloaded, sleep, quit). Torque's own program (src/onmm/torque/robot.py) is selected while
// Setup, Calibrate or Simulate shows or the link runs, and the team's program again 30 s after (mmSwitch). What Torque last put
// on each MotionModule, and the team's program to go back to, are kept on this computer (motionmodule.json), so a crash loses neither.
const mmLink=require('./motionmodule-link.cjs');
const mmOf=h=>typeof h==='string'&&h.startsWith('mm:')?h.slice(3):null;
const mmFile=()=>path.join(app.getPath('userData'),'motionmodule.json');
function mmStore(){try{const all=JSON.parse(fs.readFileSync(mmFile(),'utf8'));return all&&typeof all==='object'?{saved:typeof all.saved==='string'?all.saved:'',hosts:all.hosts&&typeof all.hosts==='object'?all.hosts:{}}:{saved:'',hosts:{}};}catch{return {saved:'',hosts:{}};}}
function mmKeep(change){const all=mmStore();change(all);try{fs.writeFileSync(mmFile(),JSON.stringify(all));}catch{}return all;}
const mmRecord=host=>mmStore().hosts[host]||{};
const mmSet=(host,fields)=>mmKeep(all=>{all.hosts[host]={...(all.hosts[host]||{}),...fields};});
// The team's program, never Torque's own.
const mmRemember=host=>previous=>{if(previous?.program&&previous.program!==mmLink.OWN_ID)mmSet(host,{previous});};
const mmClients=new Map();const mmClient=host=>{let c=mmClients.get(host);if(!c){c=mmLink.client(host);mmClients.set(host,c);}return c;};
let mmBusy=null;
const mmSwitch=new OwnSwitch({grace:Number(process.env.TORQUE_OWN_GRACE_MS)||30000,
  needed:()=>DEBUG_PAGES.has(state.page)||!!robotDebug?.mm||!!mmBusy,busy:()=>!!mmBusy||!!robotDebug?.mm,
  off:async host=>{const at=mmOf(host);if(!at)return {changed:false};return mmLink.selectBack(mmClient(at),mmRecord(at).previous);},
  log:line=>netWatch?.log(`Torque on MotionModule: ${line}`)});
// One at a time: a deploy or a select is never overlapped by another, or by the start of a live link.
async function mmJob(fn){while(mmBusy)await mmBusy.catch(()=>{});const job=fn(),done=()=>{if(mmBusy===job)mmBusy=null;};mmBusy=job;job.then(done,done);return job;}
async function mmAction(action,host,data){const c=mmClient(host),key='mm:'+host;
  if(action==='rc-start')return true;
  if(action==='debug-current'){if(robotDebug?.mm)return {current:true,opMode:mmLink.OWN_NAME};mmSwitch.use('debug',key);await mmSwitch.idle();
    const r=await mmLink.ownCurrent(c,mmRecord(host));
    // An older MotionModule that cannot switch programs: its bench test (50 %) is used instead, and there is nothing to put on.
    return {current:r.current||!r.available,opMode:mmLink.OWN_NAME};}
  if(action==='debug-install'){if(robotDebug)throw Error('Torque is already using the robot.');if(!DEBUG_PAGES.has(state.page))throw Error('Torque left this page before the robot started.');
    mmSwitch.use('debug',key);await mmSwitch.idle();
    return mmJob(async()=>{const r=await mmLink.deployOwn(c,{remember:mmRemember(host)});mmSet(host,{stamp:r.stamp});return {built:true,opMode:mmLink.OWN_NAME};});}
  if(action==='debug-start'){
    if(robotDebug?.auto)await debugStop();if(robotDebug)throw Error('Torque Debug is busy with a test in Calibrate. Wait for the test to finish, or open Drive to stop it, then try again.');
    if(!DEBUG_PAGES.has(state.page))throw Error('Torque left this page before the robot started.');
    mmSwitch.use('debug',key);await mmSwitch.idle();
    const mode=await mmJob(async()=>{const p=await mmLink.programs(c);if(!p.available)return 'test';
      if(!p.list.includes(mmLink.OWN_ID))throw Error('This MotionModule has no op mode from Torque yet. Torque puts its own program on it first.');
      await mmLink.selectOwn(c,{remember:mmRemember(host)});return 'own';});
    if(!DEBUG_PAGES.has(state.page)){mmSwitch.release('debug',key);throw Error('Torque left this page before the robot started.');}
    // Another start got there while this one waited: one link only, so every stop reaches it.
    if(robotDebug)throw Error('Torque Debug is busy with a test in Calibrate. Wait for the test to finish, or open Drive to stop it, then try again.');
    const session=data?.session??null,report=event=>emit('robot-link-debug',{...event,session});
    const debug=mmLink.runDebug(host,{c,mode,onManifest:manifest=>report({manifest}),onFrame:frame=>report({frame})});debug.session=session;
    debug.mm=true;debug.usb=false;debug.auto=data?.auto===true;robotDebug=debug;
    debug.ended.then(why=>{if(!debug.told)report({ended:why});},e=>{if(!debug.told)report({error:e.message});}).finally(()=>{if(robotDebug===debug)robotDebug=null;mmSwitch.release('debug',key);});
    return true;}
  throw Error('This is a MotionModule robot: Torque reaches it through its own pages, not a Control Hub’s.');}
// Quitting: the team's program goes back at once rather than after the grace period, if Torque's is still selected.
async function mmLeave(){const key=mmSwitch.hosts.get('debug'),at=mmOf(key);if(!at)return;mmSwitch.cancel('debug');try{await mmLink.selectBack(mmClient(at),mmRecord(at).previous);}catch{}}
// Setup's look for the robot, and Export → Autonomous → Send to robot.
handle('motionmodule',async(action,data)=>{
  // An address entered in Setup is an exact target. Automatic discovery also checks the usual addresses.
  if(action==='find'){
    const address=data?.address||'',previous=mmStore().saved,saved=process.env.DECK_MOTIONMODULE_HOST||previous;
    const r=await mmLink.find({address,saved});if(!r)return null;
    if(r.host!==previous&&(address||mmStore().saved===previous))mmKeep(all=>{all.saved=r.host;});
    return {...r,host:'mm:'+r.host,address:r.host};}
  // Setup → MotionModule and Configure: what it is and its hardware.py, read with GETs only.
  if(action==='info'){const host=mmOf(data?.host);if(!host)throw Error('No MotionModule is connected.');return mmLink.info(mmClient(host),mmRecord(host).previous);}
  // Setup → Configure → Save: Torque's live link and program give way, then the team's folder goes back on with the edited
  // hardware.py (mmLink.saveHardware), one job at a time with every other send.
  if(action==='save-hardware'){const host=mmOf(data?.host);if(!host)throw Error('No MotionModule is connected.');
    await debugStop();mmSwitch.cancel('debug');
    return mmJob(()=>mmLink.saveHardware(mmClient(host),{edits:data?.edits||{},expectedProgram:data?.expectedProgram,expectedHardware:data?.expectedHardware,previous:mmRecord(host).previous}));}
  // Or the edited hardware.py as a file, for the team to put on from MotionModule's own page.
  if(action==='hardware-file'){const host=mmOf(data?.host);if(!host)throw Error('No MotionModule is connected.');const text=mmLink.hardwareEdited(data?.expectedHardware,data?.edits||{});
    if(process.env.DECK_HEADLESS==='1'&&process.env.DECK_TEST_SAVE_DIR){const file=path.join(process.env.DECK_TEST_SAVE_DIR,'hardware.py');fs.writeFileSync(file,text);return file;}
    const r=await dialog.showSaveDialog(win,{title:'Save hardware.py',defaultPath:path.join(app.getPath('documents'),'hardware.py'),filters:[{name:'Python',extensions:['py']}]});if(r.canceled||!r.filePath)return null;fs.writeFileSync(r.filePath,text);return r.filePath;}
  if(action==='send-auto'){const host=mmOf(data?.host);if(!host)throw Error('No MotionModule is connected.');
    // Torque's live link and program give way first: the folder goes on, and MotionModule restarts with it selected.
    await debugStop();mmSwitch.cancel('debug');
    return mmJob(async()=>{const mine=mmRecord(host).autos||[];const r=await mmLink.deployAutonomous(mmClient(host),{route:String(data?.route||''),files:data?.files||{},mine});
      mmSet(host,{autos:[...new Set([...mine,r.name])]});return r;});}
  throw Error('Unknown MotionModule action.');});
// Files of an earlier Torque that tried its op modes hidden, no longer read.
try{fs.rmSync(path.join(app.getPath('userData'),'torque-visible-op-modes.json'),{force:true});}catch{}
async function debugInstall(data,overLink,usbOptions){const usb=data?.host==='usb',nobody=data?.noStart===true,here=()=>{if(competition&&data?.auto)throw Error('Competition mode pauses automatic Torque Debug connections.');if(!DEBUG_PAGES.has(state.page))throw Error('Torque left this page before the robot started.');},serial=usb?(await robotLink.usbForward({expectedSerial:data.serial})).serial:null;
  if(data?.auto){here();
    if(nobody&&debugTrips()[serial])throw Error('Last time, the Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque will not put it back by itself. Press Try again to put it on once more.');
    await overLink(o=>robotLink.debugIdle(data?.host,o),undefined,{...usbOptions,expectedSerial:serial});here();}
  if(serial&&!nobody)debugTrip(serial,false);
  // A new install takes today's name. Later connections reuse its installed name.
  await ownSwitch.idle();
  const before=usb?await robotLink.usbCrashes({serial}):undefined;
  const built=await robotLink.send(data?.host,{[robotLink.DEBUG_FILE]:robotLink.debugSource()},{expectedSerial:serial,fix:false,retired:robotLink.RETIRED_FILES,still:()=>DEBUG_PAGES.has(state.page)&&!(competition&&data?.auto),backupDir:path.join(app.getPath('userData'),'robot-backups'),onProgress:(stage,file)=>emit('robot-link-progress',{stage,file})});
  if(built.built&&usb)debugWatch(before,serial,data?.target);
  return {...built,opMode:robotLink.debugName(),...(built.fixed?.length?{fixedNote:robotLink.fixNote(built.fixed)}:{}),...(built.built?{}:{problem:robotLink.buildProblem(built.errors)})};}
// What waits while that runs: a save or a restart would look like a crash to the guard, and a build is not to be interrupted. Reading the hub's files and ports does neither.
const DEBUG_HOLDS=new Set(['check-start','debug-start','debug-current','debug-install','rc-start','read','read-all','hubs','scan','delete-config','check','activate','configure','send']);
// Wiring notes read over the cable, for when Wi-Fi cannot read them (robotLink.notesThrough), and failing that those Drive's Configure Robot keeps. An entry here, empty or not, is what was last saved or read.
let notesRobot=null;const notesStore={file:()=>path.join(app.getPath('userData'),'configuration-notes.json'),key:(robot,name)=>`${String(robot).slice(0,80)}\n${String(name).slice(0,80)}`,
  all(file){try{const v=JSON.parse(fs.readFileSync(file,'utf8'));return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}},
  get(robot,name){const k=notesStore.key(robot,name),own=notesStore.all(notesStore.file());return k in own?own[k]:notesStore.all(path.join(app.getPath('userData'),'wiring-notes.json'))[k]||null;},
  set(robot,name,notes){const k=notesStore.key(robot,name),file=notesStore.file(),own=notesStore.all(file);if(JSON.stringify(own[k]??null)===JSON.stringify(notes))return;own[k]=notes;try{fs.writeFileSync(file+'.tmp',JSON.stringify(own));fs.renameSync(file+'.tmp',file);}catch{}}};
const readThrough=read=>{if(read?.deviceName)notesRobot=read.deviceName;return robotLink.notesThrough(read,notesStore);};
// The Control Hub left the cable: what was kept for it goes, and whatever runs through it has ended, now rather than when it times out.
function hubUnplugged(serial){robotLink.usbForget(serial);ownSwitch.unplugged('usb');if(auto.usbDismissed===serial)auto.usbDismissed=null;
  if(robotDebug?.usb&&(!robotDebug.serial||robotDebug.serial===serial)){const debug=robotDebug;robotDebug=null;debug.told=true;debug.stop('lost');emit('robot-link-debug',{ended:'lost',session:debug.session});}
  if(robotCheck?.usb){const check=robotCheck;robotCheck=null;check.told=true;check.stop('lost');emit('robot-link-check',{ended:'lost'});}
  // The Servo Test runs over the cable only: its link has gone with it (the op mode turns the port off by itself 3 s after Torque stops writing).
  stopServo('lost');}
// Sleep freezes this app, and whatever it drives on the robot stops by the op mode's own watchdog. On waking nothing carries on by itself:
// what ran from Calibrate or Setup has ended, and is started again only by a press.
function endRobotWork(why){robotDebug?.stop(why);robotCheck?.stop(why);stopServo(why);piStream?.stop();}
// The USB watch (src/usb-watch.cjs), while a tab that works with the Control Hub shows. Its changes arrive as usb-watch events. What is on the hub's own USB ports follows it
// (src/hub-usb.cjs): the same events carry the list as hubUsb, and a change there is one more event, why 'hub-usb'. It runs while ADB can talk to the hub and stops when the watch does.
const hubFollower=new HubUsb.HubUsbFollower({onChange:list=>{if(usbWatch?.wanted)emit('usb-watch',{...usbWatch.state(),why:'hub-usb',hubUsb:list});}});
let ownHub=null;const hubWatcher=()=>usbWatch||=new UsbWatch({adbPath:robotLink.adbPath,logFile:path.join(app.getPath('userData'),'usb-watch.log'),onChange:s=>{const hub=HubUsb.hubToFollow(s);hubFollower.follow(hub);if(hub&&hub!==ownHub)ownSwitch.connected('usb');ownHub=hub;emit('usb-watch',{...s,hubUsb:hubFollower.latest()});},onGone:hubUnplugged,onQuit:()=>hubFollower.follow(null)});
// The hub to ask, for a page that asks before the watch has said: the watch knows without running ADB.
const hubOnUsb=async()=>{const known=HubUsb.hubToFollow({hub:usbWatch?.hub});if(known)return known;const s=await robotLink.usbStatus();if(!s.found)throw Error(s.message||'No Control Hub on USB.');return s.serial;};
// The robot Drive has open is the one Setup and Calibrate use, over Drive's own link (src/ftc.cjs sharedLink): one connection for the
// whole app. null when Drive has no FTC robot open. A robot reached another way would be a second station from this computer, which
// the robot refuses, or over the cable takes the robot from Drive, so that is said instead.
function driveLink(host){if(!(bridge instanceof FtcSocket))return null;const usb=bridge instanceof UsbFtcSocket;
  if(usb&&host!=='usb')throw Error('Close the robot in Drive to use its Wi-Fi here: Drive is connected to the robot over the USB cable, and Setup and Calibrate use that connection.');
  if(!usb&&host==='usb')throw Error('Close the robot in Drive to use the USB cable here: Drive is connected to the robot over Wi-Fi, and Setup and Calibrate use that connection. Or unplug the cable to keep working over Wi-Fi.');
  if(!usb&&host!==bridge.host&&host!==bridge.address)throw Error(`Close the robot in Drive to reach ${host}: Drive is connected to ${active?.name||bridge.host}, and Setup and Calibrate use that connection.`);
  return sharedLink(bridge);}
// What Drive has open, for Setup's detect: its address, and whether the robot is answering on that link.
const driveOpen=()=>bridge instanceof FtcSocket?{host:bridge.host,via:bridge instanceof UsbFtcSocket?'usb':'wifi',name:active?.name||'',answering:bridge.answering()}:null;
// Anything that reads, writes or runs on the robot (DEBUG_HOLDS) waits for a switch-off of Torque's own op modes to finish, and
// a switch-off waits while any of them is going (robotWork), so the two never share the robot's Driver Station link or a build.
let robotWork=0;
handle('robot-link',async(action,data)=>{if(!DEBUG_HOLDS.has(action))return robotLinkAction(action,data);robotWork++;try{await ownSwitch.idle();return await robotLinkAction(action,data);}finally{robotWork--;}});
async function robotLinkAction(action,data){
  if(action==='competition'){competition=data?.on===true;robotLink.usbPriority.on=usbFirst&&!competition;usbHold.enable(usbFirst&&!competition?usbHoldLink:null);return competition;}
  if(action==='tuning-read'||action==='tuning-write'){
    if(competition)throw Error('Tuning sync is unavailable in Competition mode.');
    return robotLink.usbTuning(action,data);
  }
  if(competition&&(data?.noStart||data?.auto)&&['debug-current','debug-install','debug-start'].includes(action))
    throw Error('Competition mode pauses automatic Torque Debug connections.');
  if(action==='usb-watch'){if(data?.shown)return hubWatcher().shown(data.shown,data.at);if(!data?.on)return usbWatch?.stop()??null;const s=hubWatcher().start();hubFollower.follow(HubUsb.hubToFollow(s));return {...s,hubUsb:hubFollower.latest()};}
  // What is on the hub's own USB ports. They only read the hub, so they go on while live debug runs.
  if(action==='hub-usb'){const serial=await hubOnUsb();return hubFollower.serial===serial?hubFollower.latest()||await hubFollower.read():HubUsb.readHubUsbList(serial);}
  if(action==='hub-usb-camera')return {hex:await HubUsb.readDescriptors(await hubOnUsb(),String(data?.path||''))};
  if(action==='hub-usb-drops')return HubUsb.recentDrops(await hubOnUsb());
  if(action==='hub-rc-up')return robotLink.usbControllerUp(await hubOnUsb());
  if(action==='limelight'){const serial=await hubOnUsb();if(!data?.path)return HubUsb.readLimelight(serial);const at=await HubUsb.limelightAddress(serial);return HubUsb.limelightGet(serial,String(data.path),{host:at?.address});}
  if(action==='robots')return library.list().filter(r=>r.kind==='ftc').map(r=>{let host='';try{host=new URL(r.url).hostname;}catch{}return {name:r.name,host};}).filter(r=>r.host);
  if(action==='select'){const name=typeof data?.opMode==='string'?data.opMode:'';if(!name||name.length>200)throw Error('No op mode to select.');sentOpMode={host:robotLink.checkHost(data?.host),name,at:Date.now()};return true;}
  // Which ways Send to robot can reach a robot now: a Control Hub on the USB cable, and the robot whose Wi-Fi this
  // computer is on (a saved FTC robot on this network, or a Control Hub or Robot Controller phone network by its name).
  // Its address: the robot saved for this network, else one saved for any network, else the usual Control Hub address.
  if(action==='detect'){const ssid=currentNetwork?.ssid||'',ftc=library.list(ssid).filter(r=>r.kind==='ftc'),saved=ftc.find(r=>ssid&&r.ssid===ssid)||ftc.find(r=>!r.ssid),phone=/^DIRECT-/i.test(ssid);let host='';try{host=saved?new URL(saved.url).hostname:'';}catch{}
    // While the USB watch is up it already knows, so no ADB runs for this.
    const usb=usbWatch?.status()??await robotLink.usbStatus().catch(e=>({found:false,message:e.message})).then(p=>usbWatch?usbWatch.withPoll(p):p);if(usb.found)hubSeenAt=Date.now();
    // The robot Drive has open over Wi-Fi is the one: at the address Drive found, connected while it answers Drive. Over the cable the hub is found as always, and its work goes over Drive's link too.
    const drive=driveOpen();if(drive?.via==='wifi')return {usb,wifi:{ssid,robot:true,reachable:drive.answering,host:drive.host,name:drive.name||saved?.name||'',drive:true},drive};
    // A robot saved under this network, or a network named like one, is only a guess: without a hub on USB, ask whether it answers. A port already in use is usually this app holding a link to it, Live debug say, which nothing else could be doing.
    // Both ways: by the network's name (a saved robot's, or one named like a robot's), and by this computer's own address on it. A team may have renamed its
    // robot's network, and some systems do not say the name at all, but a Control Hub always hands out 192.168.43.x and a Robot Controller phone 192.168.49.x.
    // Several networks at once (Wi-Fi and Ethernet, two Wi-Fi adapters) are each asked, in turn so no two hold the robot's port
    // at once: the saved robot's address first, then each robot network the computer is on (RobotNetWatch).
    const nets=(netWatch?netWatch.check():[]),onNet=nets[0]?.host||robotLink.robotNetOf(require('node:os').networkInterfaces())||currentNetwork?.robotHost||'';
    const robot=!!saved&&!!ssid&&saved.ssid===ssid||/^FTC-|-RC$|^DIRECT-/i.test(ssid)||!!onNet,hosts=[...new Set([host,...nets.map(n=>n.host),onNet].filter(Boolean))];if(!hosts.length)hosts.push(phone?'192.168.49.1':'192.168.43.1');
    let wifiHost=hosts[0],reachable=robot;
    if(robot&&!usb.found){reachable=false;for(const h of hosts){if(await probeFtc(h,{timeout:700}).then(r=>!!r.ftc||/in use/.test(r.error||"")).catch(()=>false)){wifiHost=h;reachable=true;break;}}}
    const said=`${robot?`robot ${reachable?'answers':'does not answer'} at ${wifiHost}`:'no robot'} (network “${ssid}”${nets.length?`, on ${nets.map(n=>n.host+' via '+n.iface).join(', ')}`:''}${usb.found?', hub on USB':''})`;
    if(netWatch&&(nets.length||robot)&&said!==auto.detectSaid){auto.detectSaid=said;netWatch.log(`Setup looks: ${said}`);}
    return {usb,wifi:{ssid,robot,reachable,host:wifiHost,name:saved?.name||''},...(drive?{drive}:{})};}
  if(action==='net-log'){netWatch?.log(String(data?.line||'').slice(0,300));return true;}
  if(action==='servo-test-stop'){stopServo();return true;}
  const servoGeneration=servoStops;
  if(action==='check-press')return !!robotCheck?.press(String(data?.button||''));
  if(data?.session&&['debug-send','debug-stop','debug-claim','debug-release','debug-mm-spin'].includes(action)&&robotDebug&&robotDebug.session!==data.session)return false;
  if(action==='debug-camera')return !!robotDebug?.camera(data?.on===true);
  if(action==='debug-mm-spin')return robotDebug?.mm&&state.page==='setup'?robotDebug.spin(data?.name,data?.power):false;
  if(action==='debug-send')return !!robotDebug?.send(String(data?.line||''));
  if(action==='debug-stop'){
    const confirm=data?.confirm===true;
    if(confirm&&(robotDebug?.mm||debugBusy||robotCheck||servoTest||sending||robotWork))throw Error('Stop the other robot work before opening Pedro AutoTune.');
    return await debugStop(confirm)||!confirm;}
  // Calibrate → Camera runs it by itself, and that gives way to anything a student asks of the robot, until something has driven an output (debug-claim).
  if(action==='debug-claim'){if(robotDebug)robotDebug.auto=false;return true;}
  if(action==='debug-release'){if(robotDebug)robotDebug.auto=true;return true;}
  // A MotionModule (Setup names it mm:<address>): its own link, never a Control Hub's (mmAction).
  {const mm=mmOf(data?.host);if(mm)return mmAction(action,mm,data);}
  if(debugBusy&&DEBUG_HOLDS.has(action))await debugBusy.catch(()=>{});
  if(robotDebug?.auto||robotDebug&&(action==='configure'||action==='activate'))await debugStop();
  if(robotDebug)throw Error('Torque Debug is busy with a test in Calibrate. Wait for the test to finish, or open Drive to stop it, then try again.');
  // Resolves once the robot has stopped the check and the connection is free (5 s at most).
  if(action==='check-stop'){const check=robotCheck;if(check){check.stop();await Promise.race([check.ended.catch(()=>{}),delay(5000)]);}return true;}
  if(robotCheck)throw Error('The guided check is still running. Stop it first.');
  // The robot runs one op mode at a time: Torque Debug waits while the Servo Test runs.
  if(servoTest&&['debug-install','debug-start','check-start'].includes(action))throw Error('The Servo Test is using the robot. Torque Debug starts again once it stops.');
  // noStart: nobody pressed anything, so a stopped Robot Controller app stays stopped.
  const usbOptions=data?.noStart===true?{noStart:true,wait:0}:undefined;
  // Over the cable these go through the Driver Station link, as over Wi-Fi. link: for what nobody pressed, which does not start the Robot Controller app.
  // With a robot open in Drive, they go over Drive's link instead (driveLink), which a task never closes.
  const overLink=async(task,options,link)=>{const shared=driveLink(data?.host);if(shared){try{return await task({socket:shared});}finally{await shared.close();}}if(data?.host!=='usb')return task({});
    // A stale station that was holding the relay was dropped with it (USB_RELAY_RESTARTED): a new link gets through.
    for(let again=true;;again=false){const socket=await new UsbFtcSocket(()=>robotLink.usbLink(link).then(f=>({port:f.link})),options).open();
      try{return await task({socket});}catch(e){if(!again||e?.code!=='USB_RELAY_RESTARTED')throw e;}finally{await socket.close();}}};
  if(action==='debug-install'){if(competition&&data?.host!=='usb')throw Error(COMPETITION_WIFI);const job=debugInstall(data,overLink,usbOptions),done=()=>{if(debugBusy===job)debugBusy=null;};debugBusy=job;job.then(done,done);return job;}
  // Try again on Calibrate → Camera, when the Robot Controller app is not answering: a press may start it.
  if(action==='rc-start'){if(data?.host==='usb')await robotLink.usbController((await robotLink.usbForward()).serial);return true;}
  // Is the robot's Torque Debug this one? The app has to be up to say.
  if(action==='debug-current'){if(data?.host==='usb')await robotLink.usbLink(usbOptions);await ownSwitch.idle();return robotLink.debugCurrent(data?.host);}
  if(action==='check-start'){if(competition&&data?.host!=='usb')throw Error(COMPETITION_WIFI);
    const shared=driveLink(data?.host),check=robotLink.runCheck(data?.host,data?.opMode,{socket:shared,onUpdate:update=>emit('robot-link-check',update)});robotCheck=check;check.usb=data?.host==='usb';
    check.ended.then(why=>{if(!check.told)emit('robot-link-check',{ended:why});},e=>{if(!check.told)emit('robot-link-check',{error:e.message});}).finally(()=>{if(robotCheck===check)robotCheck=null;void shared?.close();});
    return true;}
  // Setup → Servo Test: its own op mode (src/onbot/TorqueServoTest.java), over the USB cable only. The plan's pulses
  // are written to the robot, the op mode is built if the robot's copy is not this one (only its own file: no team file is touched
  // or fixed), then run as a Driver Station runs one. Progress goes to the page as robot-link-servo.
  if(action==='servo-test-start'){
    if(data?.host!=='usb')throw Error('The Servo Test runs over the USB cable only.');
    if(state.page!=='setup')throw Error('Open Setup → Servo Test first.');
    if(servoTest)throw Error('A Servo Test is already running.');
    const checkStart=()=>{
      if(state.page!=='setup')throw Error('Torque left this page before the test started.');
      if(servoGeneration!==servoStops)throw Error('The servo port is off.');
      if(robotDebug||robotCheck||debugBusy||sending)throw Error('The robot is busy. Wait for the current operation to finish.');
    };
    robotLink.servoPlanText(data);checkStart();
    const say=stage=>emit('robot-link-servo',{stage}),live=data.live===true;
    // Reserve the test before opening USB. STOP, unplug and leaving Setup also cancel this pending start.
    let socket=driveLink('usb');
    servoTest={};
    try{
      say('connecting');await robotLink.usbLink(usbOptions);checkStart();
      ownSwitch.use('servo','usb');await ownSwitch.idle();checkStart();
      const current=await robotLink.servoTestCurrent('usb');checkStart();
      if(!current){
        say('building');sending++;let built;
        try{built=await robotLink.send('usb',{[robotLink.SERVO_TEST_FILE]:robotLink.servoTestSource()},{fix:false,backupDir:path.join(app.getPath('userData'),'robot-backups')});}finally{sending--;}
        checkStart();if(!built.built)throw Error(robotLink.buildProblem(built.errors));
      }
      if(live)servoLive={port:data.port??0,hub:data.hub??0,enable:data.enable!==false,us:Math.round(Number(data.us)||0),seq:0,writing:true,again:false,timer:null};
      say('plan');await robotLink.servoPlan(live?{port:servoLive.port,hub:servoLive.hub,enable:servoLive.enable,live:true,us:servoLive.us,seq:0}:data);checkStart();
      socket||=await new UsbFtcSocket(()=>robotLink.usbLink(usbOptions).then(f=>({port:f.link}))).open();checkStart();
      say('starting');const test=robotLink.runServoTest('usb',{socket,live,opMode:robotLink.servoTestName(),steps:live?0:data.steps.length,onUpdate:update=>emit('robot-link-servo',{update})});servoTest=test;
      if(live){servoLive.writing=false;servoLive.again=false;servoLive.timer=setInterval(servoLiveWrite,1000);servoLiveWrite();}
      test.ended.then(why=>emit('robot-link-servo',{ended:why}),e=>emit('robot-link-servo',{error:e.message})).finally(()=>{
        if(servoTest===test){servoTest=null;clearServoLive();ownSwitch.release('servo');}void socket.close();
      });
      return true;
    }catch(e){servoTest=null;clearServoLive();ownSwitch.release('servo');await socket?.close();throw e;}}
  // The hubs on the robot now, for the Servo Test's Hub picker: the Control Hub's own, and any Expansion Hub on its RS485.
  if(action==='servo-test-hubs'){if(data?.host!=='usb')throw Error('The Servo Test runs over the USB cable only.');await robotLink.usbForward();return (await robotLink.rcHubs('usb')).map(h=>({address:h.moduleAddress,name:h.name,parent:h.parentSerial==='(embedded)'||h.moduleAddress===173,firmware:h.firmwareVersion}));}
  // The slider moved: 0 (no pulse) to 2500 µs, sent at once.
  if(action==='servo-test-set'){const us=Math.round(Number(data?.us));if(!(us>=0&&us<=2500))throw Error('A pulse must be 0 to 2500 µs.');if(!servoLive)return false;servoLive.us=us;servoLiveWrite();return true;}
  if(action==='debug-start'){
    if(competition&&data?.host!=='usb')throw Error(COMPETITION_WIFI);
    const host=data?.host==='usb'?'usb':robotLink.checkHost(data?.host);
    const usb=host==='usb'?await robotLink.usbForward({expectedSerial:data.serial}):null;
    if(usb&&bridge instanceof UsbFtcSocket&&cableHub?.serial&&cableHub.serial!==usb.serial)throw Error('The Control Hub on USB changed. Connect to it again in Setup → Connect.');
    const socket=driveLink(host)||(usb?await new UsbFtcSocket(()=>robotLink.usbLink({...usbOptions,expectedSerial:usb.serial}).then(f=>({port:f.link}))).open():null);
    // The page may have changed while the cable's link came up, and Live debug only runs while Setup, Calibrate or Simulate shows.
    if(!DEBUG_PAGES.has(state.page)||competition&&data?.auto){await socket?.close();throw Error('The session changed before Torque Debug could start.');}
    const session=data?.session??null,report=event=>emit('robot-link-debug',{...event,session});
    const debug=robotLink.runDebug(host,{socket,expectedSerial:usb?.serial,opMode:typeof data?.opMode==='string'?data.opMode:null,onManifest:manifest=>report({manifest}),onFrame:frame=>report({frame}),onCamera:bytes=>report({camera:Uint8Array.from(bytes)})});robotDebug=debug;debug.session=session;debug.serial=data?.serial;debug.usb=host==='usb';debug.auto=data?.auto===true;
    // Release the session after Stop or disconnect; the compiled tool stays on the hub.
    debug.ended.then(why=>{if(!debug.told)report({ended:why});},e=>{if(!debug.told)report({error:e.message});}).finally(()=>{if(robotDebug===debug)robotDebug=null;if(socket)void socket.close();});
    return true;}
  if(action==='onbot-read')return robotLink.readFile(data?.host,String(data?.file||''));
  if(action==='read')return overLink(o=>robotLink.readRobot(data?.host,{...o,scan:data?.scan===true}));
  if(action==='read-usb')return readThrough(await robotLink.readUsb());
  // The robot's own dashboard (Program & Manage, OnBot Java, Blocks) through the USB cable, in a window of its own.
  if(action==='usb-dashboard'){const {port,serial}=await robotLink.usbForward();const view=new BrowserWindow({width:1200,height:820,title:`Robot Controller ${serial} (USB)`,autoHideMenuBar:true,webPreferences:{contextIsolation:true,sandbox:true}});await view.loadURL(`http://127.0.0.1:${port}/`);return {port,serial};}
  if(action==='usb-status')return robotLink.usbStatus();
  if(action==='usb-recover')return robotLink.usbRecover();
  if(action==='hubs')return overLink(o=>robotLink.scanRobot(data?.host,o));
  // The hubs the robot has open show first, from its web server in milliseconds; then each answer from the RS485 cable.
  if(action==='scan'){const live=await robotLink.rcHubs(data?.host),onProgress=p=>emit('robot-link-scan',p);if(live.length)onProgress({portals:robotLink.openHubs(live)});return overLink(o=>robotLink.scanDevices(data?.host,{...o,live,onProgress}),{grace:150},data?.noStart===true?{noStart:true,wait:0}:undefined);}
  if(action==='delete-config')return overLink(o=>robotLink.deleteConfiguration(data?.host,data?.name,o));
  if(action==='check'){const usb=data?.host==='usb'?await robotLink.usbCheck():[];if(usb.some(s=>!s.ok))return usb;const talk=()=>overLink(o=>robotLink.connectionCheck(data?.host,o),undefined,data?.noStart===true?{noStart:true}:undefined);try{return [...usb,...await talk().catch(async e=>{if(!/not found|offline|closed/i.test(e.message))throw e;await new Promise(r=>setTimeout(r,1200));return talk();})];}catch(e){
      // The robot holds one Driver Station at a time, and says only that it has one. Over the cable the hub can say who is on its Wi-Fi.
      let detail=e.message;if(data?.host==='usb'&&/^Another Driver Station is connected/.test(detail)){const on=await robotLink.usbWifiClients();
        if(on.length)detail=`Another Driver Station is connected to this robot: a device on the robot’s own Wi-Fi (${on.map(c=>c.address).join(', ')}), most likely a Driver Hub that is switched on. Turn it off, or close the Driver Station on it, then try again.`;}
      return [...usb,{name:'Talk to the robot',ok:false,detail}];}}
  if(action==='read-all')return readThrough(await overLink(o=>robotLink.readConfigurations(data?.host,o)));
  if(action==='activate')return overLink(o=>robotLink.activateConfiguration(data?.host,data?.name,o));
  if(action==='configure'){const saved=await overLink(o=>robotLink.writeConfiguration(data?.host,{name:data?.name,xml:data?.xml,replace:data?.replace===true,...(data?.base!==undefined?{base:data.base}:{}),...(data?.active!==undefined?{active:data.active}:{})},o));if(notesRobot)notesStore.set(notesRobot,data?.name,robotLink.notesOf(data?.xml));return saved;}
  if(action==='send'){
    await ownSwitch.idle();
    if(sending||servoTest||robotCheck||robotDebug)throw Error('The robot is busy. Wait for the current operation to finish.');
    sending++;
    try{
      // Use the same Hub that Export showed, even if a different one took its place while we waited.
      const {host,ssid,serial}=data,usb=host==='usb';
      if(usb&&!serial)throw Error('Reconnect the Control Hub before sending.');
      if(!usb&&ssid)await refreshNetwork();
      const still=()=>{
        if(!usb&&ssid&&ssid!==currentNetwork?.ssid)throw Error('The Wi-Fi network changed. Check the robot and send again.');
        return true;
      };
      still();
      // Building also compiles the team's other files. Leave those files alone even if they fail.
      return await robotLink.send(host,data.files,{expectedSerial:serial,still,fix:false,keep:Array.isArray(data.keep)?data.keep:[],
        backupDir:path.join(app.getPath('userData'),'robot-backups'),onProgress:(stage,file)=>emit('robot-link-progress',{stage,file})});
    }finally{sending--;}
  }
  throw Error('Unknown robot action.');
}
handle('save',async input=>{
  const url=normalizeUrl(input.url),saved=input.id?library.get(input.id):null;
  let ssid='';
  if(!isUsb(url)){
    if(saved)ssid=saved.ssid;
    else{const wifi=await refreshNetwork();if(wifi.connected&&!wifi.nameHidden)ssid=wifi.ssid;}
  }
  const robot=library.upsert({...input,url,ssid});if(active?.id===robot.id){active=robot;update({robot});sendControllers(true);}else update();return robot;
});handle('remove',id=>{library.remove(id);update();});
handle('network',refreshNetwork);
// The bar's Wi-Fi list. Torque keeps the list it last showed and puts each new scan in that order (mergeNetworks), so rows stay put.
// {cached:true} is the system's last scan, at once; otherwise a fresh scan, whose readings so far are sent on 'wifi-scan' as they come.
let nearbyWifi=[],savedWifi=new Set();const keepNearby=(list,partial=false)=>nearbyWifi=mergeNetworks(nearbyWifi,list,{connected:currentNetwork?.ssid||'',partial}).map(n=>({...n,saved:savedWifi.has(n.ssid)||robotWifi.has(n.ssid)}));
// The names of networks saved on this computer (never their passwords), so the list can say which ones join without asking.
const refreshSaved=fresh=>network.saved(fresh).then(names=>{savedWifi=new Set(names);},()=>{});
// No scan while a Wi-Fi join is under way (a scan takes the radio off its channel): the list as it is comes back instead.
handle('scan',async options=>network.busy?nearbyWifi:(await refreshSaved(options?.cached!==true),keepNearby(await network.scan({cached:options?.cached===true,onProgress:list=>emit('wifi-scan',keepNearby(list,true))}))));
handle('discovery-info',async()=>{const context=await network.context();return {...context,reason:discovery.eligibility(context)};});
handle('discover-robot',async input=>{if(finding)throw Error('Already finding a robot.');if(robotView||opening)throw Error('Close the current robot before finding another.');const controller=new AbortController();finding=controller;try{return await discovery.discover({network,ssid:input?.ssid,confirmed:input?.confirmed,signal:controller.signal});}finally{if(finding===controller)finding=null;}});
handle('discovery-cancel',()=>{finding?.abort();});
handle('join',async ssid=>{
  try{const info=await network.join(ssid,{password:robotWifi.get(ssid)||(ssid===mmLink.HOTSPOT.ssid?mmLink.HOTSPOT.password:undefined)});await applyNetworkStatus(info);update();setTimeout(()=>void autoOpenFtc(),500);return info;}
  catch(error){if(error.code==='SYSTEM_WIFI')return {needsSystem:true,ssid,message:error.message};throw error;}
});
handle('disconnect-wifi',async ssid=>{
  const info=await network.disconnect(ssid);await applyNetworkStatus(info);update();return info;
});
handle('location-settings',()=>shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices'));
handle('system-wifi',async()=>{
  if(process.platform==='win32')return shell.openExternal('ms-settings:network-wifi');
  if(process.platform==='darwin')return shell.openExternal('x-apple.systempreferences:com.apple.wifi-settings-extension');
  await new Promise((resolve,reject)=>{
    const child=spawn('systemsettings',['kcm_networkmanagement'],{detached:true,stdio:'ignore'});
    child.once('error',()=>reject(Error('Open Wi-Fi from the system network menu.')));
    child.once('spawn',()=>{child.unref();resolve();});
  });
});
handle('bounds',bounds=>{if(!bounds||!['x','y','width','height'].every(k=>Number.isFinite(bounds[k])&&bounds[k]>=0))throw Error('Invalid robot view bounds.');if(!state.robotFullscreen)viewBounds=bounds;fitView();});
handle('overlay',visible=>{const previous=overlay;overlay=!!visible;if(!overlay)keybindListening=false;if(previous!==overlay)releaseKeys();if(overlay)robotKeyboard?.hide({focus:false});fitView();if(previous&&!overlay&&state.page==='drive'&&win.isFocused())robotView?.webContents.focus();});
handle('robot-focus',()=>{if(state.page==='drive'&&!overlay&&!auth&&!robotKeyboard?.visible&&win.isFocused())(managerView||robotView)?.webContents.focus();});
async function goBack(){const view=managerView||robotView;if(view?.webContents.navigationHistory.canGoBack())view.webContents.navigationHistory.goBack();else if(managerView)await closeManager();}
handle('reload',()=>{const view=managerView||robotView;if(view)view.webContents.reload();});handle('back',goBack);handle('zoom',step=>setZoom(Math.sign(Number(step))||0));handle('keep-awake',enabled=>{keepAwake=enabled!==false;syncAwake();return keepAwake;});handle('touch-keyboard',enabled=>{touchKeyboard=enabled!==false;if(!touchKeyboard)robotKeyboard?.hide({focus:false});for(const view of [robotView,managerView])sendTouchKeyboard(view?.webContents);return touchKeyboard;});
handle('controllers',()=>controllerHub.state().slots);
handle('controller-info',()=>controllerState());handle('controller-capture',captureController);handle('controller-cancel',()=>{controllerHub.cancel();sendControllers(true);return controllerState();});
// The keyboard is one controller at a time: choosing it for one takes it from the other.
handle('controller-source',(source,slot=1)=>{if(!['controller','keyboard'].includes(source))throw Error('Choose a controller or the keyboard.');if(![1,2].includes(slot))throw Error('Choose controller 1 or controller 2.');
  const was=keyboardSource;keyboardSource=source==='keyboard'?slot:keyboardSource===slot?0:keyboardSource;keybindListening=false;
  // The keyboard keeps its profile when it moves to the other controller.
  if(was&&keyboardSource&&was!==keyboardSource)try{keybinds.use(keyboardSource,keybinds.active[was]);}catch{}
  try{fs.writeFileSync(sourceFile,JSON.stringify({controller1:keyboardSource===1?'keyboard':'controller',keyboard:keyboardSource}),{mode:0o600});}catch{}
  keybindsChanged();if(was===1&&keyboardSource!==1){controllerHub.promote();ingestPads(lastPads);}sendControllers(true);return controllerState();});
// Keybind profiles (src/keybinds.cjs) for the controller the keyboard is. Export and import go through the system's
// save and open windows; an imported file is checked, and what is wrong with a bad one is said in the error.
handle('keybinds',async(action,data={})=>{
  const slot=Number(data?.slot)||keyboardSource||1;
  if(action==='listen'){keybindListening=!!data?.on;keyboardInput.reset();if(controllerHub)ingestPads(lastPads);sendControllers(true);return controllerState();}
  // Any other action ends the wait for a key, so the keyboard drives again straight away (try the new key at once).
  let result;keybindListening=false;
  if(action==='use')result=keybinds.use(slot,String(data?.name||''));
  else if(action==='set')result=keybinds.set(slot,String(data?.id||''),String(data?.code||''));
  else if(action==='defaults')result=keybinds.defaults(slot);
  else if(action==='save-as')result=keybinds.saveAs(slot,data?.name);
  else if(action==='delete')result=keybinds.remove(slot);
  else if(action==='export'){const {name,text}=keybinds.exported(slot),safe=colourFileName(name).replace(/ colour$/,' keybinds');
    const r=await dialog.showSaveDialog(win,{title:'Export keybinds',defaultPath:path.join(app.getPath('documents'),`${safe}.torque-keybinds.json`),filters:[{name:'Torque keybinds',extensions:['json']}]});
    if(r.canceled||!r.filePath)return null;fs.writeFileSync(r.filePath,text);return {file:r.filePath,state:controllerState()};}
  else if(action==='import'){const r=await dialog.showOpenDialog(win,{title:'Import keybinds',filters:[{name:'Torque keybinds',extensions:['json']}],properties:['openFile']});if(r.canceled||!r.filePaths?.[0])return null;
    const file=r.filePaths[0];if(fs.statSync(file).size>64*1024)throw Error('This file is too big to be a Torque keybind profile.');result=keybinds.imported(slot,fs.readFileSync(file,'utf8'));}
  else throw Error('Unknown keybind action.');
  return {...result,state:keybindsChanged()};});
handle('controller-automatic',()=>{controllerHub.automatic();sendControllers(true);return controllerState();});
handle('controller-calibration',({slot,zone})=>{if(![1,2].includes(slot))throw Error('Choose controller 1 or controller 2.');const pad=controllerHub.state().slots[slot-1];if(!pad||pad.mapping!=='standard')throw Error('Connect a mapped controller first.');const next=Object.assign(Object.create(null),calibrations,{[pad.id]:deadzone(zone)});fs.writeFileSync(calibrationFile+'.tmp',JSON.stringify(next),{mode:0o600});fs.renameSync(calibrationFile+'.tmp',calibrationFile);calibrations=next;controllerHub.blocked.add(`${pad.index}:${pad.id}`);sendControllers(true);return controllerState();});
handle('auth',({id,username,password,cancel})=>{if(!auth||auth.id!==id)throw Error('This sign-in prompt expired.');const pending=auth;auth=null;if(cancel)pending.callback();else pending.callback(String(username||'').slice(0,256),String(password||'').slice(0,1024));fitView();});
// The three-dot menu's Fullscreen turns the window; coming out also takes the robot's view out, as leaving the window does.
handle('fullscreen',async()=>{const on=!windowTarget();if(!on&&robotWanted)await setRobotFullscreen(false);setWindowFullscreen(on);});// Quitting stops the programmer's helper at once: part way through a firmware write that leaves a servo needing Recover. The
// window's own close asks first; anything that quits by itself waits for the write.
const flashingServo=()=>Object.values(axons).some(a=>a.flashing);
handle('quit',()=>{if(flashingServo())throw Error('An Axon servo is being updated. Wait for it to finish, then quit.');app.quit();});
handle('update-info',async()=>{auto.dismissed=true;finding?.abort();await closeRobot();return updater.info();});
// The update icon's background check reads the version and channel without closing the robot page (update-info is the
// Updates popup opening, which does close it).
handle('update-state',()=>updater.info());handle('update-check',()=>updater.check());
handle('update-channel',(channel,confirmed)=>updater.setChannel(channel,confirmed));
handle('update-download',()=>{if(flashingServo())throw Error('An Axon servo is being updated. Wait for it to finish, then update Torque.');return updater.downloadAndInstall(async download=>{if(flashingServo())throw Error('An Axon servo is being updated. Wait for it to finish, then update Torque.');await closeRobot();const prepared=await prepareInstall(download,{appPath:app.getAppPath(),executable:process.execPath,development:!app.isPackaged});await launchInstall(prepared);quitForUpdate();return {restarting:true};});});
// The helper waits up to a minute for this process (the Electron main process, also under npm start) to end, then cancels.
// Closing asks nothing while an update takes over, and if something still holds quitting up the app exits after 15 seconds.
let updateQuit=false;function quitForUpdate(){updateQuit=true;setTimeout(()=>app.quit(),200);setTimeout(()=>app.exit(0),15000).unref();}
app.on('login',(event,contents,details,info,callback)=>{
  if(contents!==robotView?.webContents)return;event.preventDefault();if(auth)auth.callback();auth={id:randomUUID(),callback};robotKeyboard?.hide({focus:false});robotView.setVisible(false);emit('auth',{id:auth.id,host:active?.url||'',realm:info.realm||'',retry:!details.firstAuthAttempt});
  void setRobotFullscreen(false);
});
// A copy installed by a sandboxed Windows app (a packaged agent or shell) keeps its data inside that app's
// LocalCache, out of Explorer's reach. On the first start of a normal install, bring that robot list along.
function recoverSandboxedLibrary(dir){
  if(process.platform!=='win32'||process.env.DECK_DATA_DIR||fs.existsSync(path.join(dir,'robots.json'))||!process.env.LOCALAPPDATA)return;
  try{
    const packages=path.join(process.env.LOCALAPPDATA,'Packages');let best=null;
    for(const name of fs.readdirSync(packages)){for(const folder of [path.join(packages,name,'LocalCache','Roaming',app.getName()),path.join(packages,name,'LocalCache','Roaming',LEGACY_NAME)])try{const t=fs.statSync(path.join(folder,'robots.json')).mtimeMs;if(!best||t>best.t)best={folder,t};}catch{}}
    if(!best)return;fs.mkdirSync(dir,{recursive:true});
    for(const file of ['robots.json','update-settings.json'])if(fs.existsSync(path.join(best.folder,file))&&!fs.existsSync(path.join(dir,file)))fs.copyFileSync(path.join(best.folder,file),path.join(dir,file));
  }catch{}
}
// The Mac download is Torque.app alone (tools/package.py). Opened from Downloads (macOS runs it from a hidden
// read-only copy there), it moves itself to Applications and opens again from there, so app updates can replace it.
// An older Torque already in Applications is replaced; one that is running is brought forward instead.
function moveToApplications(){
  if(process.platform!=='darwin'||process.defaultApp||app.isInApplicationsFolder())return false;
  const exe=app.getPath('exe'),downloads=path.join(app.getPath('home'),'Downloads')+path.sep;
  if(!exe.includes('/AppTranslocation/')&&!exe.startsWith(downloads))return false;
  try{return app.moveToApplicationsFolder({conflictHandler:kind=>kind==='exists'});}catch(e){console.error('Could not move Torque to Applications:',e.message);return false;}
}
app.whenReady().then(async()=>{
  if(moveToApplications())return;
  powerMonitor.on('suspend',()=>{suspended=true;endRobotWork('lost');blockHeldControllers();sendControllers(true);void interruptRobot('Device sleeping. Your robot address is saved. After waking and reconnecting Wi-Fi, choose Try again.');});
  powerMonitor.on('resume',()=>{suspended=false;lastControllerInput=0;if(controllerHub)ingestPads([]);sendControllers(true);void (async()=>{if(interruption)await interruption;await refreshNetwork();if(state.recovering)update({error:'Device resumed. Your robot address is saved. Check Wi-Fi, then choose Try again. Robot controls stay neutral until released.'});})().catch(e=>emit('notice',e.message));});
  device=await detectHardware();
  recoverSandboxedLibrary(app.getPath('userData'));
  sourceFile=path.join(app.getPath('userData'),'input-source.json');try{const saved=JSON.parse(fs.readFileSync(sourceFile,'utf8'));keyboardSource=[1,2].includes(saved.keyboard)?saved.keyboard:saved.controller1==='keyboard'?1:0;}catch(error){if(error.code==='ENOENT')keyboardSource=1;}
  keybinds=new KeybindStore({file:path.join(app.getPath('userData'),'keybinds.json')}).load();keyboardUsed=DeckKeyboard.usedOf(keyboardKeysNow());
  const controllerFile=path.join(app.getPath('userData'),'controller-settings.json');let preferred=[];try{const saved=JSON.parse(fs.readFileSync(controllerFile,'utf8'));if(Array.isArray(saved))preferred=saved;}catch{}
  controllerHub=new ControllerHub({hardware:device,preferred,zoneFor:id=>calibrations[id]||0,persist:value=>fs.writeFileSync(controllerFile,JSON.stringify(value),{mode:0o600})});
  calibrationFile=path.join(app.getPath('userData'),'controller-calibration.json');try{for(const [id,zone]of Object.entries(JSON.parse(fs.readFileSync(calibrationFile,'utf8')))){if(id.length<=2048)calibrations[id]=deadzone(zone);}}catch{}
  zoomFile=path.join(app.getPath('userData'),'robot-zoom.json');try{for(const [key,factor]of Object.entries(JSON.parse(fs.readFileSync(zoomFile,'utf8'))))if(key.length<=2048&&zoomSteps.includes(factor))zooms[key]=factor;}catch{}
  updater=new Updater({directory:app.getPath('userData'),version:meta.version,repo:meta.repository.url,channel:meta.updateChannel,base:build.electron===process.versions.electron?build.base:'',onProgress:p=>emit('update-progress',p)});
  void pruneStages(app.getPath('userData')).catch(()=>{});
  // A library that cannot be read is set aside under another name and a new one started in its place: started under a new
  // name each launch instead, whatever was added afterwards was gone at the next launch.
  const libraryFile=path.join(app.getPath('userData'),'robots.json');
  try{library=new Library(libraryFile);}catch(e){state.error=`Saved library could not be read: ${e.message}`;
    try{fs.renameSync(libraryFile,path.join(app.getPath('userData'),`robots-unreadable-${Date.now()}.json`));library=new Library(libraryFile);}catch{library=new Library(path.join(app.getPath('userData'),`robots-recovered-${Date.now()}.json`));}}
  const d=screen.getPrimaryDisplay().workAreaSize;
  win=new BrowserWindow({show:false,width:Math.min(1280,d.width),height:Math.min(800,d.height),minWidth:360,minHeight:480,title:'Torque',icon:path.join(__dirname,'../ui/icon.png'),backgroundColor:startupGround(),autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.cjs'),additionalArguments:[...controllerArguments,'--deck-controller-shell',...(process.env.DECK_TEST_SETUP==='1'?['--deck-test-setup']:[])],partition:'persist:launcher',sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  // The renderer reads a saved Light or Dark choice before painting the first frame.
  if(process.env.DECK_HEADLESS!=='1')win.once('ready-to-show',()=>win.show());
  // On the GPU-less Linux CI display a window that is never shown stops drawing after a resize (every process idle, whatever
  // the page holds), so a check's pictures and later sizes never come. There it goes on the virtual screen, unfocused.
  else if(process.env.DECK_TEST_SHOW_WINDOW==='1')win.once('ready-to-show',()=>win.showInactive());
  robotKeyboard=new RobotKeyboard({WebContentsView,ipcMain,window:()=>win,robot:()=>managerView||robotView,allowed:()=>touchKeyboard&&!!win&&!win.isDestroyed()&&state.page==='drive'&&!overlay&&!auth&&!state.error,changed:()=>fitView(),released:()=>{for(const pad of controllerHub.state().slots)if(pad)controllerHub.blocked.add(`${pad.index}:${pad.id}`);}});
  // The app's own page may use a camera (video only, for Calibrate → Field camera) and keeps the few things it already uses:
  // copying to the clipboard, pointer lock in the 3D view, and full screen. Every other permission is refused, and only the
  // app's page (this window's own file: page) gets any. Robot pages have their own partitions, which refuse everything. Matching the
  // window and the file: scheme, not the exact path, keeps it working wherever Torque is installed and however Windows spells the path.
  {const KEEP=new Set(['clipboard-sanitized-write','pointerLock','fullscreen']);
    const ours=(contents,url)=>{if(!contents||contents!==win?.webContents)return false;try{return new URL(url||contents.getURL()).protocol==='file:';}catch{return false;}};
    win.webContents.session.setPermissionRequestHandler((contents,permission,cb,details)=>{const types=details?.mediaTypes;
      cb(ours(contents,details?.requestingUrl)&&(KEEP.has(permission)||permission==='media'&&Array.isArray(types)&&types.length>0&&types.every(t=>t==='video')));});
    win.webContents.session.setPermissionCheckHandler((contents,permission,_origin,details)=>ours(contents,details?.requestingUrl)&&(KEEP.has(permission)||permission==='media'&&details?.mediaType==='video'));}
  controllerSession(win.webContents.session);const controllerTimer=setInterval(()=>{if(lastControllerInput&&performance.now()-lastControllerInput>500)ingestPads([]);sendControllers();},100);controllerTimer.unref();
  // The page is what stops a live debug, a guided check or a Servo Test, and this process is what keeps them alive on the robot
  // (the heartbeat, the servo's count). A page that crashed or was loaded again can no longer stop anything, so they end here.
  win.webContents.on('render-process-gone',()=>{lastControllerInput=0;ingestPads([]);sendControllers(true);simulation.stop();endRobotWork('stopped');});
  win.webContents.on('did-start-navigation',(e,url,inPlace,mainFrame)=>{if((e?.isMainFrame??mainFrame)&&!(e?.isSameDocument??inPlace))endRobotWork('stopped');});
  simulation=new SimulationHost({utilityProcess,dataDir:app.getPath('userData'),emit:message=>emit('sim-event',message)});
  // Install and update checks launch the packaged app with DECK_SMOKE_FILE and read back what started.
  if(process.env.DECK_SMOKE_FILE)win.webContents.once('did-finish-load',()=>{fs.writeFileSync(process.env.DECK_SMOKE_FILE,JSON.stringify({version:meta.version,electron:process.versions.electron,base:build.base||'',appPath:app.getAppPath(),pid:process.pid}));setTimeout(()=>app.exit(0),200);});
  keys(win.webContents,{shell:true});Menu.setApplicationMenu(null);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());win.on('resize',fitView);win.webContents.on('did-start-loading',()=>{terminalReady=false;});win.loadFile(path.join(__dirname,'../ui/index.html'));terminalSetup(process.argv);
  win.on('blur',releaseKeys);for(const e of ['minimize','restore','hide','show'])win.on(e,windowState);win.webContents.on('did-finish-load',()=>{shellHidden=false;windowState();});win.on('enter-full-screen',()=>windowChanged(true));win.on('leave-full-screen',()=>windowChanged(false));
  // Closing while a Simulate setup is still being set up (Setup open, Path planning never opened) asks first; the setup
  // itself is already saved. Test runs (no window shown) close straight away.
  let closeAsked=false;
  win.on('close',e=>{
    if(!closeAsked&&!updateQuit&&process.env.DECK_HEADLESS!=='1'&&!win.webContents.isDestroyed()){e.preventDefault();closeAsked=true;
      const ask=Promise.race([win.webContents.executeJavaScript('window.deckUnfinishedSetup?.()??null',true),new Promise(r=>setTimeout(r,1500,null))]).catch(()=>null);
      void ask.then(async name=>{if(win.isDestroyed())return;
        if(Object.values(axons).some(a=>a.flashing)){const r=await dialog.showMessageBox(win,{type:'warning',buttons:['Keep running','Close anyway'],defaultId:0,cancelId:0,noLink:true,title:'Firmware update running',message:'An Axon servo is being updated.',detail:'Closing now can leave the servo needing Recover. It takes about a minute.'});if(r.response!==1){closeAsked=false;return;}}
        if(typeof name==='string'){const r=await dialog.showMessageBox(win,{type:'question',buttons:['Keep setting up','Close anyway'],defaultId:0,cancelId:0,noLink:true,title:'Setup not finished',
          message:`You haven’t finished setting up “${name}”.`,detail:'Your changes are saved. Finish the Robot, Robot controller and Mechanisms steps, then go to Path planning to plan its route.'});
          if(r.response!==1){closeAsked=false;return;}}
        win.close();});
      return;}
    robotKeyboard?.close();});win.on('closed',()=>{clearTimeout(windowTimer);robotExitView?.webContents.close();robotExitView=null;});
  pollTimer=setInterval(()=>{if(!network.busy)void refreshNetwork().then(()=>autoOpenFtc());},5000);pollTimer.unref();
  // Joining or leaving a robot network is seen within a second and a half, and told to the page as the cable is (robot-net):
  // Setup looks at once, and Drive opens the robot as it does one on the cable. Its lines go to wifi-watch.log.
  netWatch=new RobotNetWatch({logFile:path.join(app.getPath('userData'),'wifi-watch.log'),onChange:nets=>{void refreshNetwork().catch(()=>{}).then(()=>autoOpenFtc());if(!competition)emit('robot-net',{nets});}});netWatch.start();
  // A hub plugged in is looked for every second and a half while Drive shows empty: one quick ADB question.
  setInterval(()=>void autoOpenUsb(),1500).unref();
});
// Over the cable a stop reaches the robot through the relay, so Torque Debug's stop goes first and the relay last. A hub that does not answer holds quitting up for two seconds at most.
// USB comes first (src/robot-link.cjs usbPriority, src/ftc.cjs usbHold): the cable takes the robot from a Driver Station on its Wi-Fi and keeps it between uses.
// Not under test, where the robot is a stand-in that each test connects to by itself (DECK_USB_PRIORITY=1 turns it on there).
const usbFirst=process.env.DECK_USB_PRIORITY==='1'||process.env.DECK_HEADLESS!=='1'&&process.env.DECK_USB_PRIORITY!=='0',usbHoldLink=()=>robotLink.usbLink({noStart:true,wait:0}).then(f=>({port:f.link}));
if(usbFirst&&!competition){robotLink.usbPriority.on=true;usbHold.enable(usbHoldLink);}
let closing=false;app.on('before-quit',e=>{usbHold.enable(null);usbWatch?.quit();for(const a of Object.values(axons))a.quit();swyft?.quit();simulation?.stop();robotCheck?.stop();stopServo();if(closing){robotDebug?.stop();robotLink.stopUsbRelay();return;}e.preventDefault();closing=true;clearInterval(pollTimer);
  void Promise.all([Promise.race([Promise.all([debugStop().then(mmLeave),robotCheck?.ended.catch(()=>{})]),delay(2000)]),closeRobot().catch(()=>{}),simulation?.projects.flush()]).finally(()=>{robotLink.stopUsbRelay();app.quit();});});app.on('window-all-closed',()=>app.quit());
