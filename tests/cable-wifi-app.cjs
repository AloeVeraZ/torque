'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// The cable comes first, and the hub's own Wi-Fi takes over when the cable comes out. One simulated Control Hub answers on a simulated
// cable (a relay where ADB's would be) and at its Wi-Fi address. What its Robot Controller says of its Wi-Fi (robot-link's rcInfo, read
// in robot-usb.test.cjs) and this computer's Wi-Fi are stood in for.
//  1. Plugged in: Drive opens it over the cable, and joining its Wi-Fi, where it is saved too, opens nothing more.
//  2. The cable comes out: Drive carries on over the hub's Wi-Fi, and says so.
//  3. The Wi-Fi drops and comes back: the robot reconnects without Try again.
//  4. Another hub on the cable (another password) leaves the Wi-Fi robot alone. The same hub plugged in while an op mode runs waits
//     for it to stop, then Drive moves to the cable and says so.
//  5. The cable comes out while this computer is on another network: it joins the hub's, with the password the cable read, and Drive
//     carries on there. The password is kept only encrypted.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/cable-wifi-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const ROBOT='127.0.0.14',RELAY_STATION='127.0.0.15',USB='http://usb.control-hub/',WIFI=`http://${ROBOT}/`;
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-cable-wifi-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  fs.writeFileSync(path.join(data,'robots.json'),JSON.stringify({version:2,lastId:null,robots:[{id:'hub-wifi',name:'1234-RC',url:WIFI,ssid:'1234-RC',controllerCount:2,autoName:false,createdAt:1,lastOpened:1,kind:'ftc'}]}));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model,null,{polling:100});
    await app.evaluate(async({app},{ROBOT,RELAY_STATION})=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),Sim=req('./tools/ftc-sim.cjs'),L=req('./src/robot-link.cjs'),{Network}=req('./src/network.cjs');
      const {robotAddress,routeLoopback}=req('./tests/fixtures/robocol-loopback.cjs');
      if(await robotAddress(ROBOT)!==ROBOT)routeLoopback([ROBOT,RELAY_STATION,'127.0.0.1']);
      const off={available:true,connected:false,native:true,ssid:'',device:'en0'},on={available:true,connected:true,native:true,ssid:'1234-RC',device:'en0',robotHost:ROBOT};
      const g=global.__hub={Sim,off,on,wifi:off,plugged:'hub-1',pass:{'hub-1':'password1','hub-2':'password2'},joins:[],robot:await Sim.startUdpRobot({address:ROBOT}),relay:await Sim.startUsbRelay({robot:ROBOT,station:RELAY_STATION})};
      Network.prototype.status=async()=>({...g.wifi});Network.prototype.scan=async()=>[];
      Network.prototype.join=async(ssid,o)=>{g.joins.push({ssid,password:o?.password});if(ssid!=='1234-RC')throw Error('Not here.');g.wifi=g.on;return {...g.on};};
      const cable=()=>{if(!g.plugged)throw Error('No Control Hub on USB.');return g.plugged;};
      L.usbStatus=async()=>g.plugged?{found:true,serial:g.plugged}:{found:false,message:'Not plugged in.'};
      L.usbLink=async()=>({link:g.relay.port,serial:cable()});L.usbForward=async()=>({serial:cable(),port:1,link:g.relay.port,debug:2});
      // Both hubs call their network 1234-RC; the second has another password, so it is another robot.
      const info=host=>host==='usb'?g.plugged&&{deviceName:'1234-RC',networkName:'1234-RC',passphrase:g.pass[g.plugged]}:host===ROBOT&&g.wifi.robotHost===ROBOT?{deviceName:'1234-RC',networkName:'1234-RC',passphrase:'password1'}:null;
      L.rcInfo=async host=>info(host)||null;L.rcWifi=async host=>L.wifiOf(info(host));
    },{ROBOT,RELAY_STATION});
    const hub=(fn,arg)=>app.evaluate(fn,arg),url=()=>page.evaluate(()=>state.url),toast=text=>page.waitForFunction(t=>document.querySelector('#toast').textContent===t,text);
    const station=async()=>{let s;for(let i=0;i<100&&!(s=app.context().pages().find(p=>p.url().includes('ui/ftc/index.html')));i++)await wait(100);assert.ok(s,'the Driver Station shows');await s.waitForFunction(()=>document.querySelector('#link-text')?.textContent==='Robot Connected');return s;};
    if(await page.evaluate(()=>state.page)!=='drive')await page.evaluate(()=>window.deck.page('drive'));

    // 1. Plugged in: the cable opens. Joining the hub's Wi-Fi, where it is saved too, opens nothing more.
    await page.waitForFunction(u=>state.url===u&&state.kind==='ftc'&&!state.loading,USB);await station();
    await hub(()=>{global.__hub.wifi=global.__hub.on;});await page.evaluate(()=>window.deck.network());await wait(6000);
    assert.equal(await url(),USB,'the cable stays');assert.equal(await page.evaluate(()=>state.robots.find(r=>r.id==='hub-wifi').lastOpened),1,'nothing opened over Wi-Fi');

    // 2. The cable comes out: Drive carries on over the hub's Wi-Fi, and says so.
    await hub(async()=>{const g=global.__hub;g.plugged=null;await g.relay.close();});
    await page.waitForFunction(u=>state.url===u&&!state.loading&&!state.error,WIFI);await station();
    await toast('The USB cable came out, so Drive now reaches 1234-RC over its Wi-Fi.');

    // 3. The Wi-Fi drops and comes back: the robot reconnects without Try again.
    await hub(()=>{global.__hub.wifi=global.__hub.off;});await page.evaluate(()=>window.deck.network());
    await page.waitForFunction(()=>state.recovering&&state.error==='Wi-Fi disconnected. Drive reconnects to your robot by itself once this computer is back on its network.');
    await hub(()=>{global.__hub.wifi=global.__hub.on;});await page.evaluate(()=>window.deck.network());
    await page.waitForFunction(u=>state.url===u&&!state.recovering&&!state.loading&&!state.error,WIFI,{timeout:15000});let s=await station();

    // 4. Another hub on the cable, with another password: the Wi-Fi robot stays (and past the 10 s a loose cable waits for).
    await hub(async({},{ROBOT,RELAY_STATION})=>{const g=global.__hub;g.relay=await g.Sim.startUsbRelay({robot:ROBOT,station:RELAY_STATION});g.plugged='hub-2';},{ROBOT,RELAY_STATION});
    await wait(11000);assert.equal(await url(),WIFI,'another robot on the cable does not take over');
    // The same hub, plugged in while an op mode runs over Wi-Fi: nothing moves until the op mode stops.
    await hub(()=>{global.__hub.plugged=null;});await wait(2000);
    await s.locator('#teleop-list').click();await s.locator('#picker-list button').filter({hasText:'Field Centric'}).click();
    await s.locator('#main-action').click();await s.waitForFunction(()=>document.body.dataset.robotState==='init');await s.locator('#main-action').click();await s.waitForFunction(()=>document.body.dataset.robotState==='running');
    await hub(()=>{global.__hub.plugged='hub-1';});await wait(5000);
    assert.equal(await url(),WIFI,'a running op mode is not interrupted');assert.equal(await hub(()=>global.__hub.robot.sim.opState),'running');
    await s.locator('#main-action').click();await s.waitForFunction(()=>document.body.dataset.robotState==='stopped');
    await page.waitForFunction(u=>state.url===u&&!state.loading,USB,{timeout:15000});await station();
    await toast('1234-RC is plugged into this computer, so Drive now uses the USB cable.');
    assert.equal(await hub(()=>global.__hub.robot.sim.opState),'stopped','nothing started on the robot by itself');

    // 5. On another network when the cable comes out: the hub's network is joined with the password the cable read, and Drive goes on.
    await hub(()=>{const g=global.__hub;g.wifi={...g.on,ssid:'Home',robotHost:undefined};});await page.evaluate(()=>window.deck.network());await wait(1000);
    assert.equal(await url(),USB,'a Wi-Fi change leaves the cable alone');
    await hub(async()=>{const g=global.__hub;g.plugged=null;await g.relay.close();});
    await page.waitForFunction(u=>state.url===u&&!state.loading&&!state.error,WIFI,{timeout:30000});await station();
    await toast('The USB cable came out, so this computer joined 1234-RC and Drive now reaches 1234-RC over it.');
    assert.deepEqual(await hub(()=>global.__hub.joins),[{ssid:'1234-RC',password:'password1'}],'joined once, with the cable\'s password');
    const kept=path.join(data,'robot-wifi.json');if(fs.existsSync(kept))assert.ok(!fs.readFileSync(kept,'utf8').includes('password1'),'the password is kept encrypted');
    assert.deepEqual(errors,[]);
    console.log('Cable and Wi-Fi: all passed');
  }finally{await app.evaluate(async()=>{const g=global.__hub;await g?.relay?.close().catch(()=>{});await g?.robot?.close();}).catch(()=>{});await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
