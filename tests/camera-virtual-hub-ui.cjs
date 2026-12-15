'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// Calibrate → Camera end to end on the virtual Control Hub: the real app, the real main process and the real robot link, with nothing stubbed above it. Only the robot is simulated: its Driver Station
// protocol and Camera Stream (startUdpRobot), its OnBot Java server with the real javac against stand-ins that carry SDK 12.0's classes (startOnBotJava, onBotCompile), and Torque Debug's port (startDebugServer).
// Nothing is pressed but what a student would press: open the tab, one button puts it on the robot, since over Wi-Fi nothing could bring the app back from a crash, a picture arrives, rotate and exposure work, leaving releases it, coming back starts it with nothing pressed and does not rebuild, Drive stops it.
// Then what stops it: a broken file of the team's, another Driver Station, a team's op mode, no camera. And quitting stops it.
// Then the same hub over the cable, with only ADB stood in for: a relay in place of the cable, the file and port lists it would read. There too it builds only when pressed; a team's broken file stops it, and Try again gets a picture; a real crash is not built over until a press.
// A real Control Hub on this computer takes no part: ADB is out of reach here. tests/usb-camera-ui.cjs covers the same tab against stubs, with more of its wording.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/camera-virtual-hub-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs');
const {startUsbRelay,startOnBotJava,onBotCompile,startDebugServer,listBuilt}=require('../tools/ftc-sim.cjs'),Cam=require('../ui/sim-camera.js'),K=require('../ui/ftc/usb-kinds.js'),{parseUsb}=require('../src/hub-usb.cjs');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/camera-virtual-hub');fs.mkdirSync(out,{recursive:true});
const UDP_ROBOT='127.0.0.61',STATION='127.0.0.62',RELAY_STATION='127.0.0.63',SERIAL='24677c4269e7e709';
const config=camera=>`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Robot type="FirstInspires-FTC">\n    ${camera?'<Webcam name="Webcam" serialNumber="Ucamera001" />\n    ':''}<LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">\n        <LynxModule name="Control Hub" port="173">\n            <goBILDA5202SeriesMotor name="leftFront" port="0" />\n        </LynxModule>\n    </LynxUsbDevice>\n</Robot>\n`;
// The camera on the user's hub: no gain control, in its own descriptors, and what the SDK reported for it on a real hub.
const uvc=K.parseUvc(fs.readFileSync(path.join(root,'tests/fixtures/uvc-a108-2240.hex'),'utf8').replace(/\s+/g,''));assert.equal(Cam.controlsOf(uvc).gain,false,'the fixture is a camera with no gain');
// What the robot's own Scan reports on its USB: Setup scans, and Camera goes by that scan over Wi-Fi.
const WEBCAM_SCAN={serial:'Ucamera001',type:'WEBCAM'};
const WEBCAM={range:[0,100,1,10],modes:['Manual','AperturePriority']};
(async()=>{
  const compile=onBotCompile();if(!compile){console.log('Camera on the virtual hub: skipped, the simulator’s Java is not built');return;}
  // Removing Torque Debug leaves the team's Android Studio op mode listed.
  // The real link waits for that list before deciding whether a build is safe.
  const teamModes=[{name:'Team Auto',flavor:'AUTONOMOUS',group:'Team',source:'ANDROID_STUDIO'}];
  const xml=config(true),robot=await startUdpRobot({address:UDP_ROBOT,opModes:teamModes,configurations:[{name:'Control Hub only',xml}],active:'Control Hub only',usb:[WEBCAM_SCAN]}),ROBOT=robot.tcpAddress,onbot=await startOnBotJava({address:ROBOT,port:8080,buildMs:50,compile,built:listBuilt(robot.sim)});
  const debug=await startDebugServer({address:ROBOT,sim:robot.sim,xml,port:20886,webcam:WEBCAM});
  let cable=null,relay=null,cableData=null;const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-camera-hub-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  env.ADB=NO_ROBOT_ADB;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    // Isolate Camera's own build consent and delayed release from the separate
    // always-on Debug service that otherwise starts in Calibrate and USB Setup.
    await page.evaluate(()=>{window.deckHoldAuto=true;});
    // A hidden window's timers and animation frames slow to a crawl, and this test goes by the clock.
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // The robot's Wi-Fi is the one thing this computer really is not on, and its address has to be reached from a loopback address of its own.
    await app.evaluate(({app},[host,station,udpPort])=>{const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),{FtcSocket}=req('./src/ftc.cjs'),{Network}=req('./src/network.cjs'),open=FtcSocket.prototype.open;
      if(udpPort)req('./tests/fixtures/robocol-loopback.cjs').routeLoopback([station],{peer:host,port:udpPort});
      FtcSocket.prototype.open=function(){if(this.host===host)this.localAddress=station;return open.call(this);};Network.prototype.status=async()=>({connected:true,ssid:'FTC-Virtual',native:true});},[ROBOT,STATION,robot.udpPort]);
    await page.evaluate(host=>window.deck.save({name:'Virtual hub',url:host,kind:'ftc'}),ROBOT);
    const status=()=>page.textContent('[data-cam-status]'),until=async(what,fn,ms=30000)=>{for(const end=Date.now()+ms;;await new Promise(r=>setTimeout(r,100))){if(await fn())return;if(Date.now()>end)assert.fail(`timed out: ${what}; the line says “${await status().catch(()=>'')}”`);}};
    const picture=()=>page.evaluate(async()=>{const i=document.querySelector('[data-cam-image]');if(!i||i.hidden||!i.src)return false;try{const n=new Image();n.src=i.src;await n.decode();return n.naturalWidth>0;}catch{return false;}}),mean=()=>page.evaluate(async()=>{for(let tries=0;;tries++){try{const i=new Image();i.src=document.querySelector('[data-cam-image]').src;await i.decode();const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;const g=c.getContext('2d');g.drawImage(i,0,0);const d=g.getImageData(0,0,c.width,c.height).data;let s=0;for(let k=0;k<d.length;k+=4)s+=d[k];return s/(d.length/4);}catch(e){if(tries>10)throw e;await new Promise(r=>setTimeout(r,60));}}});
    // Use a visible Robot tab to leave the camera without opening another Debug tool.
    const toCamera=(p=page)=>openCalibrationSection(p,'camera'),leaveFor=p=>openCalibrationSection(p,'chassis');
    // Debug, and Camera with it, wait for a robot with an active configuration: Setup reads it, then Calibrate opens, on Camera.
    // (Calibrate on its own opens on Electronics, whose helper puts Torque Debug on by itself over the cable; this is the Camera tab by itself.)
    const connected=async(p=page,{rescan=false,usb=0}={})=>{if(p.evaluate===undefined)({rescan,usb=0}=p,p=page);await p.evaluate(()=>window.deck.page('setup'));await p.waitForFunction(()=>state.page==='setup');await p.waitForFunction(()=>document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length>0,null,{timeout:30000});if(rescan){await p.evaluate(()=>document.querySelector('#rs-read').click());await p.waitForTimeout(1500);await p.evaluate(()=>document.querySelector('#rs-scan').click());await p.waitForFunction(n=>document.querySelector('#rs-hubs').textContent.includes('devices on the hub’s USB ports.'+n),usb,{timeout:30000});}await openCalibrationSection(p,'camera');await p.waitForFunction(()=>state.page==='calibrate');await p.waitForSelector('#cal-gate',{state:'hidden'});};
    const tuned=()=>connected().then(()=>toCamera());

    // Open the tab. The robot has no copy, and over Wi-Fi nothing goes on it by itself: one button, which builds with the real compiler, and starts.
    assert.equal(onbot.counts.builds,0);await tuned();await page.waitForSelector('[data-cam-install]:not([hidden])');assert.equal(await status(),'The camera program is not on this robot yet.');assert.equal(await page.textContent('[data-cam-install]'),'Put the camera program on the robot');assert.equal(await page.locator('[data-cam-again]').isVisible(),false);await new Promise(r=>setTimeout(r,3500));assert.equal(onbot.counts.builds,0,'nothing is built by itself');assert.equal(robot.sim.opState,'stopped');await page.screenshot({path:path.join(out,'0-put-it-on.png')});
    await page.click('[data-cam-install]');await until('the build',()=>onbot.counts.builds===1&&onbot.state.completed,60000);assert.ok(onbot.files.has('/src/TorqueDebug.java'),'Torque Debug went on the robot');assert.deepEqual(onbot.state.log.match(/ERROR/g),null,onbot.state.log);assert.equal(onbot.state.successful,true,onbot.state.log);
    await until('it runs',()=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode)&&robot.sim.opState==='running',60000);assert.equal(debug.open(),'Webcam','and has the camera');
    await until('a real frame, through the Camera Stream, on the tab',picture);assert.equal(await page.textContent('[data-cam-name]'),'Webcam');await until('the frame rate',async()=>/^\d+ frames a second$/.test(await status()));await page.screenshot({path:path.join(out,'1-picture.png')});
    assert.deepEqual(debug.commands.filter(l=>!/^[PVDKWX]\b/.test(l)),[],'it drives nothing: no motor or servo command on this path');
    // A camera with no gain control has no gain box. Automatic is offered, since it says it has one under another name.
    assert.equal(await page.locator('#cam-gain').count(),0);assert.ok((await page.$$eval('#cam-exposure option',l=>l.map(o=>o.textContent))).includes('Automatic'));
    // Rotate: the view's own.
    await page.selectOption('#cam-rotate','180');assert.match(await page.locator('[data-cam-image]').evaluate(e=>e.style.transform),/rotate\(180deg\)/);await page.selectOption('#cam-rotate','0');
    // Exposure: reaches the robot, and the picture follows.
    await page.selectOption('#cam-exposure','1');await until('short exposure on the robot',()=>debug.camera().exposure===1);await new Promise(r=>setTimeout(r,1500));const dark=await mean();await page.selectOption('#cam-exposure','50');await until('long exposure on the robot',()=>debug.camera().exposure===50);await new Promise(r=>setTimeout(r,1500));const light=await mean();assert.ok(light>dark+20,`the picture follows the exposure: ${dark} then ${light}`);await page.selectOption('#cam-exposure','auto');await until('back to automatic',()=>debug.camera().exposure==='auto');
    // AprilTag reading in plain words reaches it too, and tags read on the robot show beside the picture.
    await page.selectOption('#cam-decimation','1');await until('reading',()=>debug.camera().decimation===1);await page.selectOption('#cam-decimation','3');await until('a tag read',async()=>/Tag 584/.test(await page.textContent('[data-cam-tags]')));
    // A look at another tab keeps it going, with no restart.
    const builds=onbot.counts.builds,opMode=robot.sim.opMode;await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await new Promise(r=>setTimeout(r,1500));await openCalibrationSection(page,'camera');await new Promise(r=>setTimeout(r,700));assert.equal(robot.sim.opState,'running','no restart');
    // Leaving lets go, shortly after, and the camera with it.
    await leaveFor(page);const left=Date.now();await until('it lets go',()=>robot.sim.opState==='stopped',Cam.LINGER+10000);assert.ok(Date.now()-left>=Cam.LINGER-2000,`not at once: ${Date.now()-left} ms`);assert.equal(debug.open(),null,'the camera is released');
    // Back: the robot's copy is this one, so it is not built again.
    await toCamera();await until('it runs again',()=>robot.sim.opState==='running',30000);await until('its picture again',picture);assert.equal(onbot.counts.builds,builds,'not rebuilt');assert.equal(robot.sim.opMode,opMode,'the same copy');await page.screenshot({path:path.join(out,'2-back.png')});
    // Drive: it stops at once, and nothing starts it while Drive shows. A build asked for by a page that has gone is refused.
    await page.evaluate(()=>window.deck.page('drive'));await until('it stops for Drive',()=>robot.sim.opState==='stopped',8000);await new Promise(r=>setTimeout(r,3000));assert.equal(robot.sim.opState,'stopped','nothing starts on Drive');assert.equal(onbot.counts.builds,builds);assert.match(await page.evaluate(host=>window.deck.robotLink('debug-install',{host,auto:true}).then(()=>'built',e=>e.message),ROBOT),/left this page/);assert.equal(onbot.counts.builds,builds,'not built');

    // A team's broken file stops every build. It names the file, the line and the symbol, and leaves the file alone.
    onbot.files.delete('/src/TorqueDebug.java');robot.sim.opModes=teamModes;onbot.files.set('/src/TeamAuto.java','public class TeamAuto {\n    void go() {\n        bar();\n    }\n}\n');const team=onbot.files.get('/src/TeamAuto.java');
    await tuned();await page.waitForSelector('[data-cam-install]:not([hidden])');await page.click('[data-cam-install]');await until('the build fails',async()=>/TeamAuto\.java/.test(await status()),60000);assert.match(await status(),/^Your file TeamAuto\.java has an error on line 3: cannot find symbol: method bar\(\)\. OnBot Java builds every file together/);assert.match(await status(),/Torque did not change it/);assert.equal(onbot.files.get('/src/TeamAuto.java'),team);assert.equal(await page.locator('[data-cam-again]').isVisible(),true);await page.screenshot({path:path.join(out,'3-build-failed.png')});
    {const was=onbot.counts.builds;await new Promise(r=>setTimeout(r,3500));assert.equal(onbot.counts.builds,was,'it does not build over and over');onbot.files.delete('/src/TeamAuto.java');await page.click('[data-cam-again]');await until('fixed: a press gets it going',()=>robot.sim.opState==='running',60000);await until('its picture after that',picture);}

    // While Torque Debug goes on, what else would touch the robot waits for it: a save or a restart would look like a crash.
    await leaveFor(page);await until('it lets go for this',()=>robot.sim.opState==='stopped',Cam.LINGER+10000);
    assert.deepEqual(await page.evaluate(async host=>{const seen=[],note=word=>()=>seen.push(word),build=window.deck.robotLink('debug-install',{host}).then(note('build'),note('build'));await new Promise(r=>setTimeout(r,20));const read=window.deck.robotLink('read-all',{host}).then(note('read'),note('read'));await Promise.all([build,read]);return seen;},ROBOT),['build','read']);
    // Another Driver Station has the robot: says so, in a line, and comes back by itself when it lets go.
    robot.sim.reject=true;await toCamera();await until('it says so',async()=>/Another Driver Station is connected to this robot\. The picture starts once it disconnects\./.test(await status()),30000);await page.screenshot({path:path.join(out,'4-other-station.png')});assert.equal(robot.sim.opState,'stopped');
    robot.sim.reject=false;await until('it comes back by itself',()=>robot.sim.opState==='running',30000);await until('its picture once more',picture);

    // Someone driving is not disturbed, even by a press: no build while another Driver Station has the robot, or while a team's op mode runs. Their op mode is left alone.
    await leaveFor(page);await until('it lets go for the next',()=>robot.sim.opState==='stopped',Cam.LINGER+10000);onbot.files.delete('/src/TorqueDebug.java');robot.sim.opModes=teamModes;await new Promise(r=>setTimeout(r,2300));
    {const built=onbot.counts.builds;await toCamera();await page.waitForSelector('[data-cam-install]:not([hidden])');robot.sim.reject=true;await page.click('[data-cam-install]');await until('it says another station has it',async()=>/Another Driver Station is connected/.test(await status()));assert.equal(onbot.counts.builds,built,'no build');robot.sim.reject=false;await page.waitForSelector('[data-cam-install]:not([hidden])',{timeout:30000});assert.equal(onbot.counts.builds,built,'still none, with nobody pressing');
      // Background discovery can keep the simulator's peer alive. Announce
      // the team's running op mode to the new session that requests the list.
      const sim=robot.sim,handle=sim.handle,heard=sim.commands.length;
      sim.setOpMode('Team Auto','running');
      sim.handle=function(name,extra){
        handle.call(this,name,extra);
        if(name==='CMD_REQUEST_OP_MODE_LIST'&&this.opMode==='Team Auto'&&this.opState==='running')
          this.command('CMD_NOTIFY_RUN_OP_MODE',this.opMode);
      };
      try{
        await page.click('[data-cam-install]');
        await until('it says what is running',async()=>/“Team Auto” is running on the robot/.test(await status()));
        assert.equal(sim.opMode,'Team Auto');
        assert.equal(sim.opState,'running');
      }finally{sim.handle=handle;}
      assert.equal(onbot.counts.builds,built,'no build');assert.deepEqual(robot.sim.commands.slice(heard).filter(c=>/_OP_MODE$/.test(c.name)).map(c=>c.extra),[],'Torque told the robot to stop or start nothing');robot.sim.setOpMode('$Stop$Robot$','stopped');await page.waitForSelector('[data-cam-install]:not([hidden])',{timeout:30000});await page.click('[data-cam-install]');await until('free again: built and running',()=>robot.sim.opState==='running'&&/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode),60000);assert.equal(onbot.counts.builds,built+1);}

    // No camera in the configuration and none plugged in: the simulated webcam, and nothing goes on the robot.
    await leaveFor(page);await until('it lets go once more',()=>robot.sim.opState==='stopped',Cam.LINGER+10000);{const built=onbot.counts.builds;robot.sim.configurations[0].xml=config(false);robot.sim.usb=[];
      await connected({rescan:true});await toCamera();await until('the simulated webcam',async()=>await page.textContent('[data-cam-name]')==='Simulated webcam',30000);await new Promise(r=>setTimeout(r,2500));assert.equal(onbot.counts.builds,built);assert.equal(robot.sim.opState,'stopped','no camera, no program');assert.equal(await page.locator('[data-cam-canvas]').isVisible(),true);}

    assert.deepEqual(errors,[]);
    // Quitting with it running: the robot is told, and quitting does not hang on it.
    robot.sim.configurations[0].xml=config(true);robot.sim.usb=[WEBCAM_SCAN];await leaveFor(page);await new Promise(r=>setTimeout(r,700));await connected({rescan:true,usb:1});await toCamera();await until('it runs a last time',()=>robot.sim.opState==='running',30000);{const stops=()=>robot.sim.commands.filter(c=>c.name==='CMD_INIT_OP_MODE'&&c.extra==='$Stop$Robot$').length,was=stops(),began=Date.now();await app.close();assert.ok(stops()>was,'the stop reached the robot');assert.ok(Date.now()-began<10000,`${Date.now()-began} ms`);}

    // ---- Over the cable. Camera's own Try again handles a missing build and a team's broken file.
    onbot.files.delete('/src/TorqueDebug.java');robot.sim.opModes=teamModes;await new Promise(r=>setTimeout(r,2300));
    relay=await startUsbRelay({robot:UDP_ROBOT,station:RELAY_STATION});cableData=fs.mkdtempSync(path.join(os.tmpdir(),'deck-camera-cable-'));cable=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:{...env,DECK_DATA_DIR:cableData}});
    const onCable=await cable.firstWindow(),cableErrors=[];onCable.setDefaultTimeout(30000);onCable.on('pageerror',e=>cableErrors.push(e.message));await onCable.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await onCable.setViewportSize({width:1280,height:800});
    await onCable.evaluate(()=>{window.deckHoldAuto=true;});
    await cable.evaluate(({app,ipcMain,BrowserWindow},{host,relayPort,serial,xml,list,hex})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),L=req('./src/robot-link.cjs'),H=req('./src/hub-usb.cjs'),g=global.__cable={guards:0,crash:null},name='Control Hub only',client=()=>new L.OnBotJava(host,{port:8080}),{send,debugCurrent,runDebug}=L;
      L.usbStatus=async()=>({found:true,serial});L.usbCheck=async()=>[{name:'Control Hub on USB-C',ok:true,detail:serial}];L.usbLink=async()=>({link:relayPort,serial});L.usbForward=async()=>({serial,port:8080,link:relayPort,debug:20886});L.usbControllerUp=async()=>true;L.usbCrashes=async()=>[];L.rcHubs=async()=>[];
      L.usbDebugGuard=async()=>{g.guards++;if(g.crash){const message=g.crash;g.crash=null;throw Object.assign(Error(message),{crashed:true});}};
      L.readUsb=async()=>({source:'usb',serial,configurations:[name],active:{name},xml,files:{[name]:xml}});
      L.send=(to,files,options)=>send(to==='usb'?host:to,files,{...options,client:to==='usb'?client():options?.client});L.debugCurrent=to=>debugCurrent(to==='usb'?host:to,{client:to==='usb'?client():undefined});L.runDebug=(to,options)=>runDebug(to,to==='usb'?{...options,connect:{host,port:20886}}:options);
      H.readHubUsbList=async s=>({serial:s,devices:list,addresses:[],at:1});H.readDescriptors=async()=>hex;H.recentDrops=async()=>[];H.readLimelight=async()=>({status:null});
      const real=ipcMain._invokeHandlers.get('robot-link');ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',(e,action,d)=>action==='usb-watch'?{ok:false,error:'not in this test'}:real(e,action,d));},
      {host:ROBOT,relayPort:relay.port,serial:SERIAL,xml,list:parseUsb('1-1|a108|2240|ef|0090|480|1|2|HHYL|UVC Camera|Ucamera001|200mA|c0|0|0e/01/00/uvcvideo,0e/02/00/uvcvideo,'),hex:fs.readFileSync(path.join(root,'tests/fixtures/uvc-a108-2240.hex'),'utf8')});
    const line=()=>onCable.textContent('[data-cam-status]'),soon=async(what,fn,ms=30000)=>{for(const end=Date.now()+ms;;await new Promise(r=>setTimeout(r,100))){if(await fn())return;if(Date.now()>end)assert.fail(`over the cable, timed out: ${what}; the line says “${await line().catch(()=>'')}”`);}};
    const cablePicture=()=>onCable.evaluate(async()=>{const i=document.querySelector('[data-cam-image]');if(!i||i.hidden||!i.src)return false;try{const n=new Image();n.src=i.src;await n.decode();return n.naturalWidth>0;}catch{return false;}}),guards=()=>cable.evaluate(()=>global.__cable.guards),gone=async()=>{onbot.files.delete('/src/TorqueDebug.java');robot.sim.opModes=teamModes;};
    // Over the cable Calibrate's own steps keep Torque Debug going (Electronics works through it), so leaving here is leaving Calibrate, for Setup.
    const leave=async(what,warm=0)=>{await onCable.click('#robot-setup-tab');await soon(what,()=>robot.sim.opState==='stopped',Cam.LINGER+warm+10000);};
    await connected(onCable);await toCamera(onCable);
    // No copy on the robot: Camera builds nothing by itself, even over the cable, and says to press. One press builds, the guard watches, it starts, a picture comes.
    {const built=onbot.counts.builds;await soon('it says to press',()=>onCable.locator('[data-cam-again]').isVisible());await new Promise(r=>setTimeout(r,3500));assert.equal(onbot.counts.builds,built,'nothing is built by itself');assert.notEqual(robot.sim.opState,'running');
      await onCable.click('[data-cam-again]');await soon('one press builds it',()=>onbot.counts.builds===built+1,60000);await soon('it runs',()=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode)&&robot.sim.opState==='running',60000);await soon('its picture',cablePicture);assert.equal(await guards(),1,'the guard watched');assert.equal(await onCable.locator('[data-cam-install]').isVisible(),false,'no button to press over the cable');}
    // A team's broken file: it names the file, leaves it alone, and does not build over and over.
    // Opening Camera auto-configured the hub, and a save keeps Debug wanted for 90 s after it, so the first leave waits that out.
    await leave('it lets go',90000);await gone();onbot.files.set('/src/TeamAuto.java','public class TeamAuto {\n    void go() {\n        bar();\n    }\n}\n');const broken=onbot.files.get('/src/TeamAuto.java');await toCamera(onCable);await soon('it says to press',()=>onCable.locator('[data-cam-again]').isVisible());await onCable.click('[data-cam-again]');
    await soon('the build fails',async()=>/TeamAuto\.java/.test(await line()),60000);assert.match(await line(),/^Your file TeamAuto\.java has an error on line 3: cannot find symbol: method bar\(\)\./);assert.equal(onbot.files.get('/src/TeamAuto.java'),broken);assert.equal(await onCable.locator('[data-cam-again]').isVisible(),true);assert.equal(await onCable.locator('[data-cam-install]').isVisible(),false);await onCable.screenshot({path:path.join(out,'5-cable-build-failed.png')});
    {const built=onbot.counts.builds;await new Promise(r=>setTimeout(r,3500));assert.equal(onbot.counts.builds,built,'not over and over');
      // Fixed, and Try again: the robot has the source, not a build of it, so the press has to build, and it may even though this visit has built once.
      onbot.files.delete('/src/TeamAuto.java');await onCable.click('[data-cam-again]');await soon('a press gets it going',()=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode)&&robot.sim.opState==='running',60000);await soon('a picture after that',cablePicture);assert.equal(onbot.counts.builds,built+1,'built once for it');assert.doesNotMatch(await line(),/TeamAuto/);await onCable.screenshot({path:path.join(out,'6-cable-fixed.png')});}
    // A real crash: said plainly, remembered, and nothing puts it back by itself, even asked again from a new start. Only a press does.
    const CRASHED='The Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque took that program off and restarted the app. Your OnBot Java files are all still there, but their last build had to be cleared too, so your OnBot Java op modes will not show until you open OnBot Java and press Build Everything.';
    await leave('it lets go again');await gone();await cable.evaluate((_,message)=>{global.__cable.crash=message;},CRASHED);await toCamera(onCable);await soon('it says to press',()=>onCable.locator('[data-cam-again]').isVisible());await onCable.click('[data-cam-again]');await soon('it says so',async()=>/crashed when it loaded the camera program/.test(await line()),60000);assert.match(await line(),/press Build Everything\.$/);await gone();
    {const built=onbot.counts.builds,trips=()=>JSON.parse(fs.readFileSync(path.join(cableData,'torque-debug-crashes.json'),'utf8'));assert.ok(trips()[SERIAL],'kept on this computer');assert.match(await onCable.evaluate(()=>window.deck.robotLink('debug-install',{host:'usb',auto:true,noStart:true}).then(()=>'built',e=>e.message)),/^Last time, the Robot Controller app on this robot crashed/);assert.equal(onbot.counts.builds,built,'not built');
      await onCable.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>onCable.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await new Promise(r=>setTimeout(r,700));await toCamera(onCable);await new Promise(r=>setTimeout(r,2500));assert.equal(onbot.counts.builds,built,'coming back does not build');assert.match(await line(),/crashed when it loaded/);
      await onCable.click('[data-cam-again]');await soon('a press puts it back',()=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode)&&robot.sim.opState==='running',60000);await soon('and its picture',cablePicture);assert.equal(onbot.counts.builds,built+1);assert.deepEqual(trips(),{},'and that is forgotten');}
    assert.deepEqual(cableErrors,[]);
    console.log('Camera on the virtual hub: all passed');
  }finally{await app.close().catch(()=>{});await cable?.close().catch(()=>{});await relay?.close().catch(()=>{});if(cableData)fs.rmSync(cableData,{recursive:true,force:true});await debug.close().catch(()=>{});await onbot.close().catch(()=>{});await robot.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,1800));process.exit(1);});
