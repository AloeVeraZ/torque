'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Simulated OS power/network events against real Electron views and proxy.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..');
const {startUdpRobot,robotAddress}=require('./fixtures/robocol-loopback.cjs');
const out=path.join(root,'test-results/recovery');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const server=http.createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Recovery fixture robot</title><h1>Simulated robot</h1><script>setInterval(()=>window.sample=Array.from(navigator.getGamepads()).map(p=>p?{y:p.axes[1],pressed:p.buttons[0].pressed}:null),10)</script>');});
 const address=await robotAddress('127.0.0.2');
 await new Promise(r=>server.listen(0,address,r));
 const env={...process.env,DECK_HEADLESS:'1',DECK_CONTROLLER_TEST:'1',DECK_DEVICE_MODEL:'Steam Deck LCD',DECK_DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'deck-recovery-'))};delete env.ELECTRON_RUN_AS_NODE;
 const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root,...(env.DECK_ELECTRON_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])],env});let ftc;
 try{
  // The HTTP robot does not answer UDP. Keep discovery on a separate
  // station address so the suspend test interrupts a real pending probe.
  if(address==='127.0.0.1'){
    ftc=await startUdpRobot({address:'127.0.0.2'});
    await app.evaluate(({app},port)=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      const {FtcSocket}=req('./src/ftc.cjs'),open=FtcSocket.prototype.open;
      req('./tests/fixtures/robocol-loopback.cjs').routeLoopback(['127.0.0.3'],{peer:'127.0.0.2',port});
      FtcSocket.prototype.open=function(){
        if(this.host==='127.0.0.1'||this.host==='127.0.0.2')this.localAddress='127.0.0.3';
        return open.call(this);
      };
    },ftc.udpPort);
  }
  const page=await app.firstWindow();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>typeof state==='object'&&hardware.model==='Steam Deck LCD'&&!!window.__deckGamepadTest);
  await app.evaluate(({app})=>{const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),{Network}=req('./src/network.cjs');globalThis.testNetwork={connected:true,native:true,ssid:'Robot hotspot (simulated)',device:'wlan0'};Network.prototype.status=async()=>({...globalThis.testNetwork});Network.prototype.scan=async()=>[];globalThis.joins=[];Network.prototype.join=async(ssid)=>{globalThis.joins.push(ssid);return globalThis.testNetwork={connected:true,native:true,ssid,device:'wlan0'};};});
  await page.evaluate(()=>window.deck.network());
  const pad={id:'Steam Deck Controller',index:0,mapping:'standard',connected:true,axes:[0,-.7,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0,touched:false}))};
  await page.evaluate(p=>window.__deckGamepadTest.set([p]),pad);
  const url=`http://${address}:${server.address().port}/`;
  await page.evaluate(url=>window.deck.open({url,name:'Recovery robot',kind:'web',controllerCount:2}),url);await page.waitForFunction(()=>state.robot?.id&&!state.loading);
  const id=await page.evaluate(()=>state.robot.id),robotPage=()=>app.context().pages().find(p=>p.url().startsWith('http://127.0.0.1:'));
  await robotPage().waitForFunction(()=>window.sample?.[0]?.y===-.7);
  // A blank SSID is temporary disconnection, never a deleted selection.
  await app.evaluate(()=>globalThis.testNetwork={connected:false,native:true,ssid:'',device:'wlan0'});await page.evaluate(()=>window.deck.network());
  assert.deepEqual(await page.evaluate(()=>({url:state.url,id:state.robot.id,recovering:state.recovering})),{url,id,recovering:true});assert.equal(robotPage(),undefined);assert.equal(await page.locator('#current-url').textContent(),url);assert.equal(await page.locator('#page-status-title').textContent(),'Robot connection paused');
  await page.screenshot({timeout:60000,path:path.join(out,'wifi-recovery-lcd.png'),scale:'css'}).catch(e=>console.log('Screenshot not taken (it is only kept to look at): '+String(e.message).split('\n')[0]));
  // Repeated unavailable reports preserve metadata and do not auto-open anything.
  await app.evaluate(()=>globalThis.testNetwork={connected:false,native:false,ssid:''});await page.evaluate(()=>window.deck.network());assert.equal(await page.evaluate(()=>state.robot.id),id);assert.equal(robotPage(),undefined);
  await app.evaluate(()=>globalThis.testNetwork={connected:true,native:true,ssid:'Robot hotspot (simulated)',device:'wlan0'});await page.evaluate(()=>window.deck.network());await page.locator('#retry').click();await page.waitForFunction(()=>state.robot?.id&&!state.loading&&!state.recovering);
  let robot=robotPage();await robot.waitForFunction(()=>window.sample?.[0]?.y===0);assert.equal(await page.evaluate(()=>state.robot.controllerCount),2);
  // The held stick must be released before its next command is delivered.
  pad.axes[1]=0;await page.evaluate(p=>window.__deckGamepadTest.set([p]),pad);await page.waitForFunction(()=>window.deck.controllerInfo().then(s=>s.blocked.length===0));pad.axes[1]=-.7;await page.evaluate(p=>window.__deckGamepadTest.set([p]),pad);await robot.waitForFunction(()=>sample[0].y===-.7);
  // Real Electron powerMonitor listeners; no production test IPC is added.
  await app.evaluate(({powerMonitor})=>powerMonitor.emit('suspend'));await page.waitForFunction(()=>state.recovering&&state.error.includes('sleeping'));await page.waitForFunction(()=>!state.loading);await page.evaluate(()=>window.deck.network());assert.equal(await page.evaluate(()=>state.url),url);
  await app.evaluate(({powerMonitor})=>powerMonitor.emit('resume'));await page.waitForFunction(()=>state.error.includes('resumed'));assert.equal(robotPage(),undefined);assert.equal(await page.evaluate(()=>state.robot.id),id);
  await page.locator('#retry').click();await page.waitForFunction(()=>!state.loading&&!state.recovering);robot=robotPage();await robot.waitForFunction(()=>window.sample?.[0]?.y===0);assert.equal(await page.evaluate(()=>window.deck.controllerInfo().then(s=>s.slots[0].id)),'Steam Deck Controller');
  // An actual network change keeps Retry, which joins the original saved SSID.
  await app.evaluate(()=>globalThis.testNetwork.ssid='Home (simulated)');await page.evaluate(()=>window.deck.network());assert.equal(await page.evaluate(()=>state.robot.id),id);assert.equal(robotPage(),undefined);await page.locator('#retry').click();await page.waitForFunction(()=>state.robot?.id&&!state.loading&&!state.recovering);assert.deepEqual(await app.evaluate(()=>globalThis.joins),['Robot hotspot (simulated)']);
  // A renderer crash uses the same retained-target recovery path.
  robot=robotPage();await app.evaluate(({webContents})=>{const contents=webContents.getAllWebContents().find(w=>w.getURL().startsWith('http://127.0.0.1:'));contents.forcefullyCrashRenderer();});await page.waitForFunction(()=>state.recovering&&state.error.includes('unexpectedly'));await page.locator('#retry').click();await page.waitForFunction(()=>!state.recovering&&!state.loading&&!!state.robot?.id);assert.equal(await page.evaluate(()=>state.url),url);
  // Explicit Close remains intentional, including after another suspend.
  await app.evaluate(({powerMonitor})=>powerMonitor.emit('suspend'));await page.evaluate(()=>window.deck.close());await app.evaluate(({powerMonitor})=>powerMonitor.emit('resume'));await page.waitForFunction(()=>!state.url&&!state.robot&&!state.error);assert.equal(robotPage(),undefined);assert.equal(await page.evaluate(()=>state.robots.length),1);assert.deepEqual(errors,[]);
  // Suspend during the initial protocol probe, before an address has ever
  // been saved. A late probe must not resurrect a view behind recovery.
  await page.evaluate(url=>{window.pendingOpen=window.deck.open({url:url+'new',name:'Unsaved robot',controllerCount:2,kind:'auto'});},url);await page.waitForFunction(()=>state.loading&&state.robot?.name==='Unsaved robot');await app.evaluate(({powerMonitor})=>powerMonitor.emit('suspend'));await page.waitForFunction(()=>state.recovering&&state.error.includes('sleeping'));assert.equal(await page.evaluate(()=>state.robot.controllerCount),2);await page.evaluate(()=>window.pendingOpen);assert.equal(robotPage(),undefined);
  await app.evaluate(({powerMonitor})=>powerMonitor.emit('resume'));await page.waitForFunction(()=>state.error.includes('resumed'));await page.locator('#retry').click();await page.waitForFunction(()=>!state.loading&&!state.recovering&&!!state.robot?.id);assert.equal(await page.evaluate(()=>state.robot.controllerCount),2);assert.equal(await page.evaluate(()=>state.url),url+'new');assert.equal(await page.evaluate(()=>state.robot.ssid),'Robot hotspot (simulated)');assert.deepEqual(errors,[]);
  // An active simulated FTC op mode is stopped before sleeping. Recovery must
  // not INIT/START that mode on its own when a new station document is opened.
  await page.evaluate(()=>window.deck.close());ftc??=await startUdpRobot({address:'127.0.0.2'});await page.evaluate(()=>window.deck.open({url:'127.0.0.2',name:'FTC recovery fixture',kind:'ftc',controllerCount:2}));
  let station=app.context().pages().find(p=>p.url().includes('ui/ftc/index.html'));await station.waitForFunction(()=>document.querySelector('#link-text').textContent==='Robot Connected');await station.locator('#teleop-list').click();await station.locator('#picker-list button').filter({hasText:'Field Centric'}).click();await station.locator('#main-action').click();await station.waitForFunction(()=>document.body.dataset.robotState==='init');await station.locator('#main-action').click();await station.waitForFunction(()=>document.body.dataset.robotState==='running');
  await app.evaluate(({powerMonitor})=>powerMonitor.emit('suspend'));await page.waitForFunction(()=>state.recovering&&state.error.includes('sleeping'));await page.evaluate(()=>window.deck.network());assert.equal(ftc.sim.opState,'stopped');await app.evaluate(({powerMonitor})=>powerMonitor.emit('resume'));await page.waitForFunction(()=>state.error.includes('resumed'));assert.equal(app.context().pages().some(p=>p.url().includes('ui/ftc/index.html')),false);const nextFtc=app.context().waitForEvent('page');await page.locator('#retry').click();station=await nextFtc;await station.waitForURL('**/ui/ftc/index.html');await page.waitForFunction(()=>state.kind==='ftc'&&!state.recovering);await station.waitForFunction(()=>document.querySelector('#link-text').textContent==='Robot Connected');assert.equal(ftc.sim.opState,'stopped');assert.notEqual(await station.evaluate(()=>document.body.dataset.robotState),'running');
  console.log('PASS: Wi-Fi loss/unavailable reports preserve URL/name/SSID/controller count; Retry after network recovery and system suspend/resume; held input neutral until released; wrong-network Retry joins saved SSID; renderer-crash recovery; explicit Close stays closed; late protocol probes cancelled; unsaved target recovery; FTC UDP STOP on suspend without automatic INIT/START on wake. Simulated power events, no physical sleep claimed.');
 }finally{await app.close();if(ftc)await ftc.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
