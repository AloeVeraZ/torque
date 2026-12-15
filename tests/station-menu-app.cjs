'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// The Driver Station's three-dot menu on a Control Hub over the cable, in the real app, against a simulated hub on a simulated cable.
// What its Robot Controller's web server says (robot-link's rcInfo) and the Wi-Fi settings it is sent (rcNetworkSettings) are stood in for.
//  1. The menu has no Configure Robot, and offers Update Robot Controller over the cable.
//  2. About shows the hub's own details, with no Wi-Fi password anywhere.
//  3. Settings → Robot Controller shows the hub's name and channel; Apply asks first, then sends name, password and channel, and the
//     robot saved on the old network moves to the new one.
//  4. Gamepad assignment starts User 1's.
//  5. Program & Manage opens the robot's pages over the cable, and a download from them (Download Logs) is saved in the Downloads
//     folder, a second copy beside the first rather than over it.
//  6. Restart Robot with the robot not connected says so instead of claiming to restart.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/station-menu-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const ROBOT='127.0.0.17',RELAY_STATION='127.0.0.18',USB='http://usb.control-hub/';
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-station-menu-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  fs.writeFileSync(path.join(data,'robots.json'),JSON.stringify({version:2,lastId:null,robots:[{id:'hub-wifi',name:'FTC-ZE6w',url:`http://${ROBOT}/`,ssid:'FTC-ZE6w',controllerCount:2,autoName:true,createdAt:1,lastOpened:1,kind:'ftc'}]}));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model,null,{polling:100});
    await app.evaluate(async({app},{ROBOT,RELAY_STATION})=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),Sim=req('./tools/ftc-sim.cjs'),L=req('./src/robot-link.cjs'),{Network}=req('./src/network.cjs');
      const {robotAddress,routeLoopback}=req('./tests/fixtures/robocol-loopback.cjs');
      if(await robotAddress(ROBOT)!==ROBOT)routeLoopback([ROBOT,RELAY_STATION]);
      const g=global.__hub={Sim,sent:[],robot:await Sim.startUdpRobot({address:ROBOT}),relay:await Sim.startUsbRelay({robot:ROBOT,station:RELAY_STATION})};
      Network.prototype.status=async()=>({available:true,connected:false,native:true,ssid:'',device:'en0'});Network.prototype.scan=async()=>[];
      // The robot's web server as the cable's forward reaches it: one page with Program & Manage → Manage's Download Logs link.
      g.web=process.getBuiltinModule('node:http').createServer((req,res)=>{
        if(req.url.startsWith('/downloadFile')){res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="robotControllerLog.txt"'});if(req.url.includes('slow')){res.write('first line\n');setTimeout(()=>res.end('last line\n'),1000);}else res.end('log line\n');return;}
        res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Manage</title><a id="logs" href="/downloadFile?name=robotControllerLog.txt">Download Logs</a>');});
      await new Promise(r=>g.web.listen(0,'127.0.0.1',r));
      L.usbStatus=async()=>({found:true,serial:'1b0b38174f9225c6'});L.usbLink=async()=>({link:g.relay.port,serial:'1b0b38174f9225c6'});L.usbForward=async()=>({serial:'1b0b38174f9225c6',port:g.web.address().port,link:g.relay.port,debug:2});
      g.info={deviceName:'FTC-ZE6w',networkName:'FTC-ZE6w',passphrase:'secret-pass',isREVControlHub:true,rcVersion:'12.0',sdkVersion:'12.0.0',chOsVersion:'1.1.6',serialNumber:'1b0b38174f9225c6',activeConfigName:'swerve',
        currentChannel:{name:'AUTO_5_GHZ',displayName:'auto (5 GHz)',band:'BAND_5_GHZ'},availableChannels:[{name:'AUTO_2_4_GHZ',displayName:'auto (2.4 GHz)',band:'BAND_2_4_GHZ'},{name:'AUTO_5_GHZ',displayName:'auto (5 GHz)',band:'BAND_5_GHZ'},{name:'CHAN_36',displayName:'36',band:'BAND_5_GHZ'}],
        revHubNamesAndVersions:[{firmwareVersion:'1.8.2',imuType:'BNO055',moduleAddress:173,name:'Control Hub'}]};
      L.rcInfo=async host=>host==='usb'?{...g.info}:null;
      L.rcNetworkSettings=async(host,values)=>{g.sent.push({host,...values});return {sent:true};};
    },{ROBOT,RELAY_STATION});
    const hub=(fn,arg)=>app.evaluate(fn,arg);
    if(await page.evaluate(()=>state.page)!=='drive')await page.evaluate(()=>window.deck.page('drive'));
    await page.waitForFunction(u=>state.url===u&&state.kind==='ftc'&&!state.loading,USB);
    let s;for(let i=0;i<100&&!(s=app.context().pages().find(p=>p.url().includes('ui/ftc/index.html')));i++)await wait(100);
    assert.ok(s,'the Driver Station shows');await s.waitForFunction(()=>document.querySelector('#link-text')?.textContent==='Robot Connected');
    const toast=text=>s.waitForFunction(t=>{const e=document.querySelector('#ds-toast');return !e.hidden&&e.textContent===t;},text);

    // 1. The menu over the cable.
    await s.click('#ds-more');
    assert.equal(await s.locator('#menu-configure').count(),0,'no Configure Robot in the menu');
    assert.equal(await s.locator('#menu-update-rc').isVisible(),true,'Update Robot Controller over the cable');
    // 2. About: the hub's own details, and never its password.
    await s.click('#menu-about');await s.waitForFunction(()=>document.querySelector('#ds-dialog').open&&/Control Hub OS/.test(document.querySelector('#dialog-text').textContent));
    const about=await s.locator('#dialog-text').textContent();
    for(const want of ['Robot: FTC-ZE6w','Connected by: USB cable','Robot Controller app: 12.0 (SDK 12.0.0)','Control Hub OS: 1.1.6','Serial number: 1b0b38174f9225c6','channel auto (5 GHz)','Control Hub (address 173): firmware 1.8.2, BNO055 IMU'])assert.ok(about.includes(want),`About says ${want}: ${about}`);
    assert.ok(!about.includes('secret-pass'),'no password in About');
    await s.evaluate(()=>document.querySelector('#ds-dialog').close());

    await hub(()=>global.__hub.robot.sim.command('CMD_REQUEST_ABOUT_INFO_RESP',JSON.stringify({networkConnectionInfo:'1234-RC'})));
    await s.waitForFunction(()=>document.querySelector('#ds-name').textContent==='1234-DS');
    assert.ok(!await s.locator('#ds-dialog').isVisible(),'a late robot reply leaves the closed About dialog closed');

    // 3. Settings → Robot Controller.
    await s.click('#ds-more');await s.click('#menu-settings');
    const name=s.locator('input[aria-label="Robot name"]'),pass=s.locator('input[aria-label="New Wi-Fi password"]'),chan=s.locator('select[aria-label="Wi-Fi channel"]');
    await name.waitFor();assert.equal(await name.inputValue(),'FTC-ZE6w');assert.equal(await chan.inputValue(),'AUTO_5_GHZ');assert.equal(await pass.inputValue(),'','the password is not shown');
    assert.deepEqual(await chan.locator('option').allTextContents(),['auto (2.4 GHz)','auto (5 GHz)','36 (5 GHz)']);
    assert.ok(!(await s.locator('#page-body').textContent()).includes('secret-pass'));
    await name.fill('FTC-Test1');await pass.fill('newpass12');await chan.selectOption('CHAN_36');
    await s.locator('#page-body button',{hasText:'Apply'}).click();await s.waitForFunction(()=>document.querySelector('#page-ask').open);
    assert.match(await s.locator('#page-ask-text').textContent(),/has to join FTC-Test1 again\. Torque remembers the new password\./);
    await s.click('#page-ask-ok');await toast('The robot’s Wi-Fi is restarting as FTC-Test1.');
    assert.deepEqual(await hub(()=>global.__hub.sent),[{host:'usb',name:'FTC-Test1',password:'newpass12',channel:'CHAN_36'}]);
    await page.waitForFunction(()=>state.robots.find(r=>r.id==='hub-wifi')?.ssid==='FTC-Test1');
    assert.equal(await page.evaluate(()=>state.robots.find(r=>r.id==='hub-wifi').name),'FTC-Test1','the saved robot moves to the new network');
    // A name with a space is turned back before anything is sent.
    await name.fill('My Robot');await s.locator('#page-body button',{hasText:'Apply'}).click();await toast('The robot name must be 2 to 32 characters, with no spaces.');
    assert.equal((await hub(()=>global.__hub.sent)).length,1);
    await s.click('#page-back');

    // 4. Gamepad assignment starts User 1's.
    await s.click('#ds-more');await s.click('#menu-gamepads');await toast('Press any button on the gamepad for User 1. For User 2, click User 2 in the bar and press a button on its gamepad.');
    await page.waitForFunction(()=>document.querySelector('#controller-dialog')?.open);

    // 5. Program & Manage, and Download Logs saved in (a stand-in for) the Downloads folder, with Finder's reveal stood in for.
    const downloads=fs.mkdtempSync(path.join(os.tmpdir(),'deck-station-downloads-'));
    await app.evaluate(({app,shell},dir)=>{app.setPath('downloads',dir);global.__hub.shown=[];shell.showItemInFolder=f=>global.__hub.shown.push(f);},downloads);
    await s.click('#ds-more');await s.click('#menu-manage');
    let m;for(let i=0;i<100&&!(m=app.context().pages().find(p=>p.url().startsWith('http://127.0.0.1:')));i++)await wait(100);
    assert.ok(m,'Program & Manage shows');await m.locator('#logs').waitFor();
    for(const [n,file] of [[1,'robotControllerLog.txt'],[2,'robotControllerLog (1).txt']]){
      await m.click('#logs');await page.waitForFunction(t=>document.body.innerText.includes(t),`${file} is saved in your Downloads folder.`);
      assert.equal(fs.readFileSync(path.join(downloads,file),'utf8'),'log line\n');assert.equal((await hub(()=>global.__hub.shown)).length,n,'Finder shows it');}
    // Two downloads may start before either file has reached Downloads.
    await app.evaluate(({webContents})=>{const manager=webContents.getAllWebContents().find(w=>w.getURL().startsWith('http://127.0.0.1:'));
      const url=new URL('/downloadFile?slow',manager.getURL()).href;
      manager.downloadURL(url);manager.downloadURL(url);});
    for(let i=0;i<100&&(await hub(()=>global.__hub.shown.length))<4;i++)await wait(100);
    for(const n of [2,3])assert.equal(fs.readFileSync(path.join(downloads,`robotControllerLog (${n}).txt`),'utf8'),'first line\nlast line\n');
    await page.locator('#manager-close').dispatchEvent('click');await page.waitForFunction(()=>!state.manager);

    // 6. Restart Robot while the robot is not connected.
    await hub(async()=>{await global.__hub.robot.close();});await s.waitForFunction(()=>document.querySelector('#link-text')?.textContent!=='Robot Connected',null,{timeout:20000});
    await s.click('#ds-more');await s.click('#menu-restart');await toast('The robot is not connected, so it cannot restart yet. Wait for Robot Connected, then choose Restart Robot again.');
    assert.deepEqual(errors,[]);
    console.log('Station menu on a Control Hub: all passed');
  }finally{await app.evaluate(async()=>{const g=global.__hub;g?.web?.close();await g?.relay?.close().catch(()=>{});await g?.robot?.close().catch(()=>{});}).catch(()=>{});await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
