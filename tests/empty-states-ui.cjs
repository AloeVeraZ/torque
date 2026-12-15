'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Nothing stands empty: where a list or pane has nothing in it, a sentence says what is missing and what to do, in the
// real app on a fresh data folder. Drive with no saved robots, the Wi-Fi list with no networks, the Driver Station on a
// robot with no op modes and no telemetry, and Simulate's run report for a run that ended before its route did.
// The robot is kept in memory, so this needs no loopback address and runs on any system.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/empty-states-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-empty-states-')),env={...process.env,DECK_HEADLESS:'1',DECK_CONTROLLER_TEST:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root,...(env.DECK_ELECTRON_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    // A robot in memory with no op modes, and a Wi-Fi scan that finds nothing.
    await app.evaluate(({app})=>{const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),{FtcSocket}=req('./src/ftc.cjs'),{SimController}=req('./tools/ftc-sim.cjs'),{Network}=req('./src/network.cjs');
      FtcSocket.prototype.open=async function(){this.address='10.9.9.9';const self=this;this.sim=new SimController({opModes:[],send:b=>{for(const fn of self.listeners)fn(new Uint8Array(b));}}).start();this.socket={close(cb){cb&&cb();}};return this;};
      FtcSocket.prototype.send=function(bytes){try{this.sim?.receive(new Uint8Array(bytes));}catch{}};FtcSocket.prototype.close=async function(){this.sim?.stop();this.sim=null;this.socket=null;this.listeners.clear();};
      Network.prototype.status=async()=>({connected:false,available:true,native:true,ssid:''});Network.prototype.scan=async()=>[];});
    await page.evaluate(()=>window.deck.network());
    const said=async(target,selector,words,where)=>{await target.waitForFunction(([s,w])=>{const e=document.querySelector(s);return !!e&&e.getClientRects().length>0&&e.textContent.includes(w);},[selector,words]).catch(()=>{});
      const text=await target.evaluate(s=>{const e=document.querySelector(s);return e&&e.getClientRects().length?e.textContent.trim():null;},selector);assert.ok(text?.includes(words),`${where}: “${words}” shows in ${selector}, found ${JSON.stringify(text)}`);console.log(`${where}: ${text}`);};
    await page.evaluate(()=>window.deck.page('drive'));await page.waitForFunction(()=>state.page==='drive');
    await said(page,'#recent-empty','Robots appear here after you connect.','Drive with no recent connections');
    await page.click('#network-chip');await said(page,'#wifi-scan-message','No networks found','The Wi-Fi list with no networks');await page.evaluate(()=>closeWifiPicker());
    // Simulate's run report, for a run that ended before its route did: a sentence under the heading.
    const report=await page.evaluate(()=>{const host=document.createElement('div');window.DeckSimReport.render(host,null);return host.textContent;});
    assert.match(report,/stopped before the robot finished its route/,'an empty run report says why');console.log(`Run report with no result: ${report}`);
    // The Driver Station on a robot with no op modes.
    await page.evaluate(()=>window.deck.open({url:'10.9.9.9',name:'Practice bot',kind:'ftc'}));await page.waitForFunction(()=>state.kind==='ftc'&&!state.loading);
    const station=app.context().pages().find(p=>p.url().includes('ui/ftc/index.html'));assert.ok(station,'the Driver Station opened');station.on('pageerror',e=>errors.push('Driver Station: '+e.message));
    await station.waitForFunction(()=>document.querySelector('#link-text').textContent==='Robot Connected');
    await said(station,'#telemetry-empty','Pick one from Auto or TeleOp, then press INIT','Driver Station telemetry with nothing yet');
    await station.locator('#teleop-list').click();await said(station,'#opmode-label','No TeleOp on this robot','Driver Station TeleOp list with none');
    await station.locator('#auto-list').click();await said(station,'#opmode-label','No autonomous on this robot','Driver Station Auto list with none');
    assert.equal(await station.locator('#picker').isHidden(),true,'no empty op mode list opens');
    assert.deepEqual(errors,[]);console.log('empty states UI: ok');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,6000));process.exit(1);});
