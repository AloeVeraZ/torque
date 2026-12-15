'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// The straight line from Configure to Debug on the virtual Control Hub over the cable, with only ADB stood in for. Connecting puts the program on the robot in the background. Save takes what is plugged in with it,
// the program is already going when Debug opens, Camera has its picture, Debug shows what was just configured, with no build and nothing pressed. A camera plugged in later configures itself.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/save-flow-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),{parseUsb}=require('../src/hub-usb.cjs'),{onBotCompile}=require('../tools/ftc-sim.cjs'),RobotConfig=require('../ui/ftc/robot-config.js');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/save-flow');fs.mkdirSync(out,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms)),SERIAL='24677c4269e7e709',RELAY_STATION='127.0.0.73',HEX=fs.readFileSync(path.join(root,'tests/fixtures/uvc-a108-2240.hex'),'utf8');
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Robot type="FirstInspires-FTC">\n    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">\n        <LynxModule name="Control Hub" port="173">\n            <goBILDA5202SeriesMotor name="arm" port="0" />\n        </LynxModule>\n    </LynxUsbDevice>\n</Robot>\n`;
const INSIDE=`3-1|05e3|0608|09|8538|480|3|2||USB2.0 Hub||100mA|e0|4|09/00/00/hub,\n3-1.1|0bda|c820|ef|0200|480|3|3|Realtek|802.11ac NIC|123456|500mA|a0|0|e0/01/01/rtk_btusb,ff/ff/ff/rtl8821cu,\nusb1|1d6b|0002|09|0310|480|1|1|Linux 3.10.245 xhci-hcd|xHCI Host Controller|xhci-hcd.0.auto|0mA|e0|1|`,CAM=`1-1|a108|2240|ef|0090|480|1|2|HHYL|UVC Camera|Ucamera001|200mA|c0|0|0e/01/00/uvcvideo,0e/02/00/uvcvideo,`,C270=`1-1.3|046d|0825|ef|0010|480|1|6|Logitech|C270|ABC270|500mA|80|0|0e/01/00/uvcvideo,0e/02/00/uvcvideo,`;
const ports=(...lines)=>parseUsb([INSIDE,...lines].join('\n'));
(async()=>{
  if(!onBotCompile()){console.log('The straight line: skipped, the simulator’s Java is not built');return;}
  const ROBOT=await require('./fixtures/robocol-loopback.cjs').robotAddress('127.0.0.71');
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-save-flow-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  const soon=async(what,fn,ms=40000)=>{const end=Date.now()+ms;for(;;){if(await fn().catch(()=>false))return Date.now()-(end-ms);if(Date.now()>end)throw Error(`Not within ${ms} ms: ${what}`);await wait(100);}};
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(40000);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model,null,{polling:100});await page.setViewportSize({width:1280,height:800});
    await app.evaluate(async({app,BrowserWindow,ipcMain},{ROBOT,RELAY_STATION,SERIAL,XML,list,HEX})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),Sim=req('./tools/ftc-sim.cjs'),L=req('./src/robot-link.cjs'),H=req('./src/hub-usb.cjs');
      if(ROBOT==='127.0.0.1')req('./tests/fixtures/robocol-loopback.cjs').routeLoopback([ROBOT,RELAY_STATION]);
      // Setup keeps Debug running over USB. Capture the simulator's state as
      // compilation finishes, before the separate Debug start can win a UI poll.
      const robot=await Sim.startUdpRobot({address:ROBOT,opModes:[],configurations:[{name:'robot',xml:XML}],active:'robot',hubs:[{serial:'(embedded)',modules:[{moduleAddress:173,isParent:true,imuType:'BHI260'}]}],usb:[{serial:'Ucamera001',type:'WEBCAM'}],restartMs:1200}),relay=await Sim.startUsbRelay({robot:ROBOT,station:RELAY_STATION}),listBuilt=Sim.listBuilt(robot.sim),onbot=await Sim.startOnBotJava({address:ROBOT,port:8080,buildMs:50,compile:Sim.onBotCompile(),built(files){listBuilt(files);g.firstBuildState??=robot.sim.opState;}});
      const g=global.__hub={robot,relay,onbot,Sim,list,at:1,guards:0,xml:null,debug:null,actions:{}};
      // Torque Debug takes whatever the configuration has when it starts.
      const serve=async()=>{const xml=robot.sim.configurations.find(c=>c.name===robot.sim.active)?.xml;if(xml===g.xml||g.swapping)return;g.swapping=true;g.xml=xml;await g.debug?.close();g.debug=await Sim.startDebugServer({address:ROBOT,sim:robot.sim,xml,port:20886,webcam:{range:[0,100,1,10],modes:['Manual']}});g.swapping=false;};await serve();g.serving=setInterval(()=>void serve(),50);
      const client=()=>new L.OnBotJava(ROBOT,{port:8080}),{send,debugCurrent,runDebug,switchOff}=L;
      L.switchOff=(to,kind,options)=>switchOff(to==='usb'?ROBOT:to,kind,{...options,client:to==='usb'?client():options?.client});
      L.usbStatus=async()=>({found:true,serial:SERIAL});L.usbCheck=async()=>[{name:'Control Hub on USB-C',ok:true,detail:SERIAL}];L.usbLink=async()=>({link:relay.port,serial:SERIAL});L.usbForward=async()=>({serial:SERIAL,port:8080,link:relay.port,debug:20886});L.usbControllerUp=async()=>true;L.usbCrashes=async()=>[];L.rcHubs=async()=>[];L.usbDebugGuard=async()=>{g.guards++;};
      L.readUsb=async()=>{const files=Object.fromEntries(robot.sim.configurations.map(c=>[c.name,c.xml]));return {source:'usb',serial:SERIAL,configurations:Object.keys(files),active:{name:robot.sim.active},files};};
      L.send=(to,files,options)=>send(to==='usb'?ROBOT:to,files,{...options,client:to==='usb'?client():options?.client});L.debugCurrent=to=>debugCurrent(to==='usb'?ROBOT:to,{client:to==='usb'?client():undefined});L.runDebug=(to,options)=>runDebug(to,to==='usb'?{...options,connect:{host:ROBOT,port:20886}}:options);
      H.readHubUsbList=async serial=>({serial,devices:g.list,addresses:[],at:g.at});H.readDescriptors=async()=>HEX;H.recentDrops=async()=>[];H.readLimelight=async()=>({status:null});
      const real=ipcMain._invokeHandlers.get('robot-link');ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',(e,action,d)=>{g.actions[action]=(g.actions[action]||0)+1;return action==='usb-watch'?{ok:false,error:'not in this test'}:real(e,action,d);});},{ROBOT,RELAY_STATION,SERIAL,XML,list:ports(CAM),HEX});
    const hub=fn=>app.evaluate(fn),sim=()=>hub(()=>{const g=global.__hub,s=g.robot.sim;return {xml:s.configurations.find(c=>c.name===s.active)?.xml,op:s.opMode,state:s.opState,restarts:s.restarts,builds:g.onbot.counts.builds,guards:g.guards,opModes:s.opModes.map(m=>m.name)};});
    const plug=(...lines)=>app.evaluate(({BrowserWindow},{list,others,SERIAL})=>{const g=global.__hub;g.list=list;g.at++;g.robot.sim.usb=others;const hubUsb={serial:SERIAL,devices:list,addresses:[],at:g.at};BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('ui/index.html')).webContents.send('usb-watch',{seq:g.at,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'hub-usb',drop:null,hubUsb});},{list:ports(...lines),others:lines.map(l=>({serial:l.split('|')[10],type:'WEBCAM'})),SERIAL});
    const picture=()=>page.evaluate(async()=>{const i=document.querySelector('[data-cam-image]');if(!i||i.hidden||!i.src)return false;try{const n=new Image();n.src=i.src;await n.decode();return n.naturalWidth>0;}catch{return false;}});
    const running=async()=>{const s=await sim();return s.state==='running'&&/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(s.op);};
    // ---- The build itself lists the program without starting it.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await soon('connected',async()=>/connected over USB-C/.test(await page.textContent('#rs-plug span')));
    await soon('the build, with nothing pressed',async()=>(await sim()).builds===1);await soon('it is listed',async()=>(await sim()).opModes.some(n=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(n)));assert.equal(await hub(()=>global.__hub.firstBuildState),'stopped','the first build lists Debug without starting it');
    // ---- Save takes what is plugged in with it. Nothing was edited, and the button says there is something to save.
    await page.click('#setup-view .flow-steps [data-flow=configure]');await page.waitForSelector('.ce-grid');await soon('Save can be pressed',async()=>!await page.locator('[data-ce-save]').isDisabled());const before=(await sim()).restarts;await page.click('[data-ce-save]');
    await soon('it is on the robot',async()=>{const c=RobotConfig.parse((await sim()).xml);return c.devices.some(d=>d.tag==='Webcam'&&d.serial==='Ucamera001')&&c.devices.some(d=>d.tag==='ControlHubImuBHI260AP'&&d.bus===0);});assert.ok(RobotConfig.parse((await sim()).xml).devices.some(d=>d.name==='arm'),'what was there stays');await soon('the robot restarted',async()=>(await sim()).restarts===before+1);
    // ---- It is already going, on this page, before anyone gets to Calibrate.
    await soon('it starts in the background',running);assert.equal((await sim()).builds,1,'no second build');
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');assert.equal(await page.getAttribute('#cal-debug','data-debug-run'),'running','already going');
    // A webcam is on the hub, so Camera has its tab beside Debug.
    await openCalibrationSection(page,'camera');
    const took=await soon('the picture',picture,8000);console.log(`picture ${took} ms after opening Camera`);await page.screenshot({path:path.join(out,'a-camera.png')});
    // ---- Debug shows what was just configured, on its own bus.
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));assert.equal(await page.getAttribute('#cal-debug','data-debug-run'),'running','still going');await soon('the IMU',async()=>await page.locator('#cal-debug [data-bus="control:0"] [data-live="ib:imu"]').innerText()==='Connected');await soon('its readings',async()=>/Yaw °/.test(await page.locator('#cal-debug [data-bus="control:0"]').innerText()));
    // ---- Something configured afterwards is on Debug by the time it is back, with no build. Its own run gave way to the Save, even one someone was using.
    await page.locator('#cal-debug [data-hold][data-name=arm]').focus();await page.keyboard.press('ArrowRight');await wait(100);await page.keyboard.press('Tab');
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('#setup-view .flow-steps [data-flow=configure]');await page.waitForSelector('.ce-grid');
    await page.locator('.ce-main button',{hasText:/Analog/}).first().click();await page.locator('[data-ce-type="0"]').click();await page.click('.ce-menu .ce-option[data-pick=AnalogInput]');const name=page.locator('.ce-main input.ce-name').first();await name.fill('pot');await name.press('Tab');
    const twice=(await sim()).restarts;await soon('Save can be pressed',async()=>!await page.locator('[data-ce-save]').isDisabled());await page.click('[data-ce-save]');await soon('saved',async()=>RobotConfig.parse((await sim()).xml).devices.some(d=>d.name==='pot'));await soon('restarted',async()=>(await sim()).restarts===twice+1);
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await page.waitForSelector('#cal-debug .cal-port-group [data-port="analog:pot"]',{timeout:40000});assert.equal((await sim()).builds,1,'a configuration needs no build');assert.match(await page.locator('#cal-debug [data-port="analog:pot"]').innerText(),/Volts/);await page.screenshot({path:path.join(out,'b-debug.png')});
    // ---- A camera plugged in later goes in by itself on Camera, with nothing pressed.
    await openCalibrationSection(page,'camera');await plug(CAM,C270);await soon('it configures itself',async()=>RobotConfig.parse((await sim()).xml).devices.some(d=>d.tag==='Webcam'&&d.serial==='ABC270'));assert.deepEqual(errors,[]);
    // ---- Every page that uses it left: after the grace period (TORQUE_OWN_GRACE_MS, 2 s here) it goes off (@Disabled), built once, and the robot lists it no more.
    if(Number(process.env.TORQUE_OWN_GRACE_MS)>0){const b0=(await sim()).builds,file=()=>hub(()=>global.__hub.onbot.files.get('/src/TorqueDebug.java'));
      await page.evaluate(()=>window.deck.page('drive'));await soon('switched off',async()=>/^@Disabled$/m.test(await file()),40000);
      await soon('built once more',async()=>(await sim()).builds===b0+1);await soon('not listed',async()=>!(await sim()).opModes.some(n=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(n)));
      await wait(4000);assert.equal((await sim()).builds,b0+1,'once');
      // Back on Calibrate it goes on again by itself and runs.
      await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await soon('on again and running',running,90000);assert.doesNotMatch(await file(),/^@Disabled$/m);}
    console.log('The straight line: all passed');
  }finally{await app.evaluate(()=>{clearInterval(global.__hub?.serving);}).catch(()=>{});await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2400));process.exit(1);});
