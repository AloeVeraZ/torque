'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// Sending to a robot in the real app (Export → Autonomous → Send to robot), against the simulated
// Control Hub and its OnBot Java server:
//  A. the robot is found by itself over its Wi-Fi and Export's line says so; a robot configured with other drive names and
//     without two of the mechanism's devices is named as not matching before anything is sent; the autonomous and its check
//     TeleOp are uploaded and built, the robot keeps its configuration, and Drive opens with the autonomous selected;
//     Calibrate does not wait for Torque Debug, which Debug puts on the robot;
//  C. Calibrate → Live debug: Torque Debug put on the robot and run (the simulated hub's stand-in), a motor held to run
//     and read back, and the Mechanisms gates: the hub read by Live debug, the intake confirmed, pulsed and signed.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/robot-setup-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),{startUdpRobot}=require('./fixtures/robocol-loopback.cjs'),{startOnBotJava,startDebugServer,listBuilt,CONFIG_XML}=require('../tools/ftc-sim.cjs');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/robot-setup');fs.mkdirSync(out,{recursive:true});
// On hosts without loopback aliases the simulator needs exclusive use of TCP 8080 and 20886.
const UDP_ROBOT='127.0.0.6',STATION='127.0.0.7',DEBUG_PORT=9337;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=20000,what='condition'){const end=Date.now()+ms;while(Date.now()<end){try{const v=await fn();if(v)return v;}catch{}await wait(150);}throw Error('Timed out: '+what);}
class Cdp{constructor(url){this.ws=new WebSocket(url);this.id=0;this.cbs=new Map();this.ws.onmessage=m=>{const d=JSON.parse(m.data);if(d.id&&this.cbs.has(d.id)){this.cbs.get(d.id)(d);this.cbs.delete(d.id);}};this.ready=new Promise(r=>this.ws.onopen=r);}
  send(method,params={}){const id=++this.id;return new Promise(r=>{this.cbs.set(id,r);this.ws.send(JSON.stringify({id,method,params}));});}
  async eval(expr){const r=await this.send('Runtime.evaluate',{expression:expr,awaitPromise:true,returnByValue:true});if(r.result?.exceptionDetails)throw Error(JSON.stringify(r.result.exceptionDetails).slice(0,400));return r.result?.result?.value;}
  async shot(file){const r=await this.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(file,Buffer.from(r.result.data,'base64'));}
  close(){this.ws.close();}}
(async()=>{
  // Pedro Quickstart drive names, and no indexer or turret yet.
  const xml=CONFIG_XML.replace('"front_left"','"leftFront"').replace('"front_right"','"rightFront"').replace('"back_left"','"leftRear"').replace('"back_right"','"rightRear"')
    .replace('            <goBILDA5202SeriesMotor name="indexer" port="1" />\n','').replace('            <goBILDA5202SeriesMotor name="turret" port="2" />\n','');
  const robot=await startUdpRobot({address:UDP_ROBOT,configurations:[{name:'competition',xml}]}),ROBOT=robot.tcpAddress,onbot=await startOnBotJava({address:ROBOT,port:8080,buildMs:300,built:listBuilt(robot.sim)});
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-robot-setup-')),env={...process.env,DECK_HEADLESS:'1',DECK_CONTROLLER_TEST:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  // This test's robot is the simulated one. A real Control Hub on this computer's USB takes no part: with this in ADB's place, nothing can talk to it.
  env.ADB=NO_ROBOT_ADB;
  // The example with its IMU tuned, as Calibrate → Mechanisms keeps it: Export → Autonomous sends nothing that turns by an untuned IMU.
  const example=path.join(data,'biobuzz-red-auto.json');{const e=JSON.parse(fs.readFileSync(path.join(root,'examples/biobuzz-red-auto.json'),'utf8'));e.calibration={...e.calibration,chassis:{...e.calibration?.chassis,turnTune:{at:'2026-11-01T00:00:00.000Z',top:0.9}}};fs.writeFileSync(example,JSON.stringify(e));}
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root,`--remote-debugging-port=${DEBUG_PORT}`,`--deck-sim-open=${example}`,'--deck-sim-tab=run'],env});
  const errors=[];let drive=null;
  // Torque Debug's stand-in answers from the start: what Debug puts on the robot in A runs in C, with no restart between.
  const debug=await startDebugServer({address:ROBOT,sim:robot.sim,xml});
  try{
    const page=await app.firstWindow();page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
    await app.evaluate(({app,BrowserWindow},[robotHost,station,udpPort])=>{
      // Keep the hidden test window's 100 ms motor check timers running at foreground speed.
      for(const win of BrowserWindow.getAllWindows())win.webContents.setBackgroundThrottling(false);
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),{FtcSocket}=req('./src/ftc.cjs'),open=FtcSocket.prototype.open;
      if(udpPort)req('./tests/fixtures/robocol-loopback.cjs').routeLoopback([station],{peer:robotHost,port:udpPort});
      FtcSocket.prototype.open=function(){if(this.host===robotHost)this.localAddress=station;return open.call(this);};
      // On the robot's Wi-Fi, so Setup finds the saved robot there: Debug and Calibrate wait for Setup to have read it.
      const {Network}=req('./src/network.cjs');Network.prototype.status=async()=>({connected:true,native:true,ssid:'FTC-Sim'});},[ROBOT,STATION,robot.udpPort]);
    const loaded=()=>page.waitForFunction(()=>document.querySelector('#sim-telemetry')?.children.length>0,null,{timeout:120000});
    const exportPanel=async()=>{await page.evaluate(()=>window.deck.page('export'));await page.waitForFunction(()=>state.page==='export');
      await page.click('#export-tab-auto');await page.click('#export-auto-tab-send');};
    const text=s=>page.textContent(s),finished=()=>page.waitForFunction(()=>/Built on the robot|could not build|It was not sent/.test(document.querySelector('[data-at-status]')?.textContent||''),null,{timeout:90000});
    await loaded();await page.evaluate(()=>window.deck.network());await page.evaluate(host=>window.deck.save({name:'Sim hub',url:host,kind:'ftc'}),ROBOT);await exportPanel();
    // Debug and Calibrate open once Setup has read the robot and its active configuration.
    const connected=async()=>{await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.waitForFunction(()=>/connected over Wi-Fi/.test(document.querySelector('#rs-plug span').textContent)&&document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length>0,null,{timeout:40000});
      await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');};
    const gate=()=>page.locator('#cal-gate'),calibrateStep=async()=>{await openCalibrationSection(page,'electronics');await gate().waitFor({state:'hidden',timeout:15000});};
    // ---- A: no connection to pick. Setup finds the robot saved for this Wi-Fi, and Export's line names it.
    await page.waitForFunction(()=>/^Connected to .+ over Wi-Fi\.$/.test(document.querySelector('#export-link').textContent),null,{timeout:40000});
    // Setup uses the robot’s matching drive names. Only the two missing mechanism devices need attention.
    await page.click('[data-at=send]');
    await page.waitForFunction(()=>/^2 device names in Setup/.test(document.querySelector('dialog.at-review li p[data-at-names]')?.textContent||''),null,{timeout:40000});
    const warning=await text('dialog.at-review li p[data-at-names]');assert.match(warning,/indexer/);assert.match(warning,/turret/);assert.doesNotMatch(warning,/front_left/);
    await page.screenshot({path:path.join(out,'a-names.png')});
    await page.click('dialog.at-review [value=continue]');await page.waitForSelector('dialog.at-name[open]');await page.click('[data-at-go]');await finished();
    const done=await text('[data-at-status]');assert.match(done,/^Built on the robot in /);
    assert.match(done,/run “BIOBUZZ red auto check \(Torque\)” \(TeleOp\) first to test each device, then “BIOBUZZ red auto \(Torque\)” \(Autonomous\)\. In Drive, “BIOBUZZ red auto \(Torque\)” is picked when you open this robot\./);
    await page.screenshot({path:path.join(out,'a-done.png')});
    // Sending changes no configuration: that is Setup → Hubs → Put on the robot.
    assert.equal(robot.sim.active,'competition');assert.equal(robot.sim.restarts,0);assert.equal(robot.sim.configurations.find(c=>c.name==='competition').xml,xml,'the robot\'s own configuration is kept as it was');
    const files=Object.fromEntries(onbot.files),auto=Object.entries(files).find(([f])=>/BiobuzzRedAuto\.java$/.test(f))?.[1]||'';
    // What is sent drives the route with the robot's own drive names; its Intake, Spin up and Shoot are methods left to fill
    // in (a TODO each), not Deck's mechanism code, until the team writes them (the user's call of 2026-11-14).
    for(const name of ['leftFront','rightFront','leftRear','rightRear'])assert.ok(auto.includes(JSON.stringify(name)),name+' is used by the generated drive code');assert.match(auto,/\/\/ TODO: Shoot\b/,'Shoot is left to fill in');
    assert.deepEqual(robot.sim.opModes.filter(m=>m.source==='ONBOTJAVA').map(m=>m.name),['BIOBUZZ red auto (Torque)','BIOBUZZ red auto check (Torque)'],'the robot lists what it built');
    // Calibrate does not wait for Debug: it opens once the robot has an active configuration, and starts Torque Debug by itself
    // over the cable. This robot is on Wi-Fi, where nothing is built by itself: Debug's button puts it on.
    await connected();await calibrateStep();assert.equal(await page.locator('#cal-panel-electronics').isVisible(),true,'Calibrate does not wait for Debug');assert.equal(await page.getAttribute('#setup-view [data-flow=debug]','data-locked'),null);
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await page.evaluate(()=>document.querySelector('[data-debug-install]').click());await page.waitForFunction(()=>/Torque Debug is on the robot|^Live/.test(document.querySelector('[data-debug-status]').textContent),null,{timeout:60000});
    await calibrateStep();assert.equal(await page.locator('#cal-panel-electronics').isVisible(),true);await openCalibrationSection(page,'mechanisms',{all:true});await page.click('[data-mech-pick=hub]');await page.waitForSelector('#cal-hub-setup',{state:'visible'});
    // Drive opens with the autonomous selected.
    await page.evaluate(host=>window.deck.open({url:host,name:'Sim hub',kind:'ftc'}),ROBOT);
    const target=await until(async()=>(await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()).find(t=>t.url.includes('ui/ftc/index.html')),20000,'Drive view');
    drive=new Cdp(target.webSocketDebuggerUrl);await drive.ready;
    const picked=await until(()=>drive.eval(`(()=>{const l=document.querySelector('#opmode-label').textContent;return l==='BIOBUZZ red auto (Torque)'?{label:l,config:document.querySelector('#config').textContent,toast:document.querySelector('#ds-toast').textContent}:null;})()`),20000,'the autonomous selected in Drive');
    assert.equal(picked.config,'competition');assert.match(picked.toast,/Torque just sent BIOBUZZ red auto \(Torque\) to the robot, so it is selected\.|Controller/);
    await drive.shot(path.join(out,'a-drive.png'));drive.close();drive=null;

    // Back to the simulator, which closes the robot in Drive, then Calibrate once Setup has the robot again.
    await page.click('#simulate-tab');await loaded();await connected();

    // ---- C: Live debug, then the Mechanisms gates, on the robot's own configuration.
    // Debug is its own step, beside Calibrate's, and the Calibrate panel hides Debug's tabs.
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));assert.equal(await page.getAttribute('#rs-tool-debug','data-here'),'');
    // It is on the robot from A, and nothing since restarted the robot: it starts by itself.
    await page.waitForSelector('#cal-debug [data-port="motor:intake"]',{timeout:20000});await until(()=>/^Torque_\d{4}-\d\d-\d\d_Debug$/.test(robot.sim.opMode)&&robot.sim.opState==='running',30000,'Torque Debug running');
    // What is really on a bus is what the hub heard, not that a read came back.
    {const pill=name=>text(`#cal-debug [data-live="ib:${name}"]`);
      await until(async()=>await pill('pinpoint')==='Connected',8000,'the Pinpoint answers');assert.equal(await pill('imu'),'Connected');
      debug.absent.add('pinpoint');await until(async()=>await pill('pinpoint')==='Not answering: check its cable',8000,'unplugged, it says so');debug.absent.delete('pinpoint');await until(async()=>await pill('pinpoint')==='Connected',8000,'and back');}
    // The device check: every device listed; a motor runs at the chosen speed both ways and its encoder proves it.
    await page.waitForSelector('#cal-debug [data-check-row="intake"]');await page.click('#cal-debug [data-check-one="intake"]');await page.waitForSelector('#cal-debug [data-check-row="intake"][data-state="pass"]',{timeout:15000});assert.match(await page.locator('#cal-debug [data-check-row="intake"]').innerText(),/encoder counted/);
    await page.locator('#cal-debug [data-check]').evaluate(e=>e.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(out,'c-device-check.png')});
    // Held, the intake runs and its encoder counts up; let go, it stops (the slider springs back to 0).
    const slider=page.locator('#cal-debug [data-hold][data-name="intake"]');await slider.evaluate(e=>e.scrollIntoView({block:'center'}));await wait(400);const box=await slider.boundingBox();assert.equal(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.dataset?.hold??document.elementFromPoint(x,y)?.outerHTML.slice(0,120),[box.x+box.width/2,box.y+box.height/2]),'M','the slider is under the pointer');await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width*.85,box.y+box.height/2,{steps:4});await wait(700);
    const held=debug.positions[debug.manifest.motors.indexOf('intake')];await page.mouse.up();assert.ok(held>200,'the held intake turned ('+held+' ticks; robot heard '+JSON.stringify(debug.commands.filter(c=>c[0]!=='P').slice(-4))+')');
    await until(async()=>+(await text('#cal-debug [data-live="m:intake:pos"]'))>200,5000,'ticks shown');assert.equal(await slider.inputValue(),'0');
    await wait(500);const still=debug.positions[debug.manifest.motors.indexOf('intake')];await wait(500);assert.equal(debug.positions[debug.manifest.motors.indexOf('intake')],still,'stopped when let go');
    await page.locator('#cal-debug').evaluate(e=>e.scrollIntoView({block:'start'}));await page.waitForTimeout(150);await page.screenshot({path:path.join(out,'c-live-debug.png')});
    // Mechanisms: the hub counts as read (Setup read it, which Calibrate needs first); the intake is confirmed (G1), pulsed and signed (G2).
    await openCalibrationSection(page,'mechanisms',{all:true});await page.waitForSelector('.cal-g0[data-state=pass]',{state:'attached'});assert.match(await page.textContent('[data-mech-pick=hub]'),/2 missing on the robot/,'the hub row shows the two unconfigured devices');
    const chip=g=>page.locator('[data-cal-mech-row="intake:0:roller"] [data-cal-gate="'+g+'"]').first();await page.click('[data-mech-pick="mech:intake:0:roller"]');await page.waitForSelector('[data-cal-mech="intake:0:roller"][data-cal-act=pass][data-cal-gate=G1]');await page.click('[data-cal-mech="intake:0:roller"][data-cal-act=pass][data-cal-gate=G1]');await until(async()=>await chip('G1').getAttribute('data-state')==='pass',5000,'G1 passed');
    await chip('G2').click();await page.click('[data-cal-mech="intake:0:roller"][data-cal-act=g2-pulse]');await page.waitForSelector('[data-cal-mech="intake:0:roller"][data-cal-act=g2-sign][data-sign="1"]',{timeout:15000});assert.match(await text('[data-cal-mech-row="intake:0:roller"] .cal-debug-pulse'),/intake:pos changed by/);
    await page.click('[data-cal-mech="intake:0:roller"][data-cal-act=g2-sign][data-sign="1"]');await until(async()=>await chip('G2').getAttribute('data-state')==='pass',5000,'G2 passed');
    const cal=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration);assert.ok(['wifi','usb','live'].includes(cal.hub.source),'read by Setup, which Calibrate now needs first, or by Live debug: '+cal.hub.source);assert.equal(cal.mechs['intake:0:roller'].motorSign,1);assert.equal(cal.mechs['intake:0:roller'].bind,'m:intake:vel');
    await page.screenshot({path:path.join(out,'c-gates.png')});
    // The Camera step (Calibrate's step 3, there with or without a camera): no camera is on this hub, so Debug's link opens it on the simulated webcam, which tunes itself the way the FTC docs say, and the view turns.
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));assert.equal(await page.evaluate(()=>!!document.querySelector('#cal-robot-camera')),true,'Camera is a step, camera or not');await page.click('#cal-sim-cam [data-sim-cam]');assert.equal(await page.getAttribute('#cal-robot-camera','aria-pressed'),'true');await page.waitForSelector('#cal-camera [data-cam-canvas]',{state:'visible'});await page.selectOption('#cam-moving','1');await page.selectOption('#cam-rotate','90');assert.ok((await page.locator("#cal-camera [data-cam-canvas]").evaluate(e=>e.style.transform)).includes("rotate(90deg)"));await page.selectOption('#cam-rotate','0');
    await page.click('#cal-camera [data-cam-tune]');await page.waitForFunction(()=>/Best: exposure/.test(document.querySelector('[data-cam-result]').textContent),null,{timeout:20000});assert.match(await text('[data-cam-result]'),/exposure 5 ms, gain 255/);assert.equal(await page.inputValue('#cam-exposure'),'5');
    await page.waitForFunction(()=>/Tag 584/.test(document.querySelector('[data-cam-tags]').textContent),null,{timeout:5000});await page.locator('#cal-camera').evaluate(e=>e.scrollIntoView({block:'start'}));await page.waitForTimeout(200);await page.screenshot({path:path.join(out,'c-camera.png')});
    // Opening Drive stops it.
    await page.evaluate(()=>window.deck.page('drive'));await until(()=>robot.sim.opState==='stopped',10000,'Torque Debug stopped');
    assert.deepEqual(errors,[]);
    console.log('PASS: the robot found over Wi-Fi by itself, its unmatched names said before sending, built with its configuration kept, Calibrate opened after Torque Debug went on, selected in Drive; Live debug ran a motor and read it back, and the Mechanisms gates confirmed, pulsed and signed the intake.');
  }finally{drive?.close();await debug?.close();await app.close();await robot.close();await onbot.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
