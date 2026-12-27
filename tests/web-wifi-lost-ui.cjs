'use strict';
// The website, on a simulated Control Hub over Wi-Fi (tests/fixtures/web-hub.cjs), open in Drive and shown in Setup → Configure:
// the robot stops, and within a few seconds the bar and Setup → Hubs say it is not connected, as when a hub leaves the cable.
// Setup's Connect step has a tick while the robot is connected, and loses it when the robot goes.
// It starts again, and the website connects to it by itself. Before, the bar said Wi-Fi and the hubs said connected until Save failed.
// Calibrate's robot key (what a run checks it is still on the same robot) changes across that drop; while a calibration run holds
// the robot, the same robot going away for longer than Setup waits and coming back keeps the key, so the run can pick it up again.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-wifi-lost-ui.cjs
// The browser's requests to 127.0.0.1:8080 are carried to the fixture's port, as tests/web-configure-save-ui.cjs does.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  let hub=await startWebHub({port:0});const server=serve(process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser,asked=0,held=false;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    // hub is null while the robot is stopped: nothing answers, as a robot switched off.
    await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();asked++;
      // Another computer has the robot: the helper's own answer (src/onbot/TorqueLink.java).
      if(held&&/torque\/robocol/.test(req.url()))return r.fulfill({status:409,headers:{'access-control-allow-origin':origin},body:"Another Driver Station is using Torque's Wi-Fi link on this robot."});
      try{if(!hub)throw Error('stopped');const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    // Calibrate's host, as simulation.js hands it to DeckFieldAuto: its robot key, and the lease a run takes.
    await ctx.addInitScript(()=>{let v;Object.defineProperty(window,'DeckFieldAuto',{configurable:true,get:()=>v,set(x){v=x;const h=x?.host;if(typeof h==='function')x.host=o=>{window.__calHost=o;return h.call(x,o);};}});});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#drive-other');await page.click('#other-connection');await page.fill('#robot-url','127.0.0.1');
    // An address with its own port is a page on the robot: a new tab, though Torque's link answers at that address.
    await page.evaluate(()=>{window.open=u=>{window.tabAt=u;return {location:{replace(){}}};};});await page.fill('#robot-url','127.0.0.1:8001');await page.click('#robot-kind-other');
    await page.click('#open-robot');await page.waitForFunction(()=>window.tabAt==='http://127.0.0.1:8001/');assert.equal(await page.locator('#station-frame').count(),0);
    if(!await page.locator('#robot-options').isVisible()){await page.click('#drive-other');await page.click('#other-connection');}await page.fill('#robot-url','127.0.0.1');
    // Saved as another robot by mistake: Torque's link answers there, so it still opens in Drive and never in a new tab.
    await page.click('#robot-kind-other');await page.click('#open-robot');
    await page.waitForSelector('#robot-options',{state:'hidden',timeout:60000});await page.click('#robot-setup-tab');await page.waitForSelector('#setup-view [data-cfg=edit]');
    await page.click('#setup-view [data-flow=configure]');await page.waitForSelector('[data-ce-save]');
    const bar=()=>page.evaluate(()=>document.querySelector('#network-chip span')?.textContent??`(no bar: ${location.href} ${document.querySelector('#network-chip')?.outerHTML.slice(0,300)})`);
    // Setup → Hubs lists each hub with "connected" while the robot is there.
    const hubsSay=()=>page.evaluate(()=>/Control Hub\s+Address[^\n]*· connected/.test(document.querySelector('#setup-view').innerText));
    const until=async(test,ms,what)=>{for(const end=Date.now()+ms;Date.now()<end;await new Promise(r=>setTimeout(r,200)))if(await test())return Date.now();
      throw Error(`${what} within ${ms} ms. Bar: ${await bar()}. Dot live: ${await page.locator('#network-chip .dot.live').count()}. Setup: ${(await page.locator('#setup-view').innerText()).replace(/\n›\n/g,' ').slice(0,3000)}`);};
    await until(async()=>await bar()==='Wi-Fi'&&await hubsSay(),20000,'connected at first');
    const station=q=>page.evaluate(q=>document.querySelector('#station-frame').contentDocument.querySelector(q).textContent,q);
    await until(async()=>await station('#network')==='9999-C-RC',10000,'Drive names the hub that answered');
    const connectStep=()=>page.evaluate(()=>{const b=document.querySelector('#sim-setup-step-connect');return {state:b.dataset.state||'',tick:getComputedStyle(b,'::after').content,said:document.querySelector('#rs-conn-status').textContent};});
    {const c=await connectStep();assert.equal(c.state,'done','Connect is done while the robot is connected');assert.notEqual(c.tick,'none','its step shows a tick');assert.match(c.said,/^Connected to the Control Hub .*over Wi-Fi\.$/);}
    const key=()=>page.evaluate(()=>window.__calHost.targetKey());const keyBefore=await key();
    // The robot stops.
    const stoppedAt=Date.now();await hub.close();hub=null;asked=0;
    const goneAt=await until(async()=>await bar()!=='Wi-Fi'&&!await hubsSay()&&!await page.locator('#network-chip .dot.live').count(),10000,'shown as not connected');
    await until(async()=>(await connectStep()).state==='',10000,'Connect step without its tick');assert.equal((await connectStep()).tick,'none');
    // Setup and Export say the robot stopped answering, never which Wi-Fi this computer is on.
    {const lost='The robot at 127.0.0.1 stopped answering. Check that it is switched on and that this computer is on the same Wi-Fi. Torque connects again by itself.',text=q=>page.locator(q).textContent();
      await until(async()=>(await text('#rs-plug span'))===lost&&(await text('#export-link p'))===lost,10000,'what to check');
      await page.click('#sim-setup-step-connect');await page.click('#rs-conn-wifi');await until(async()=>(await text('#rs-conn-note'))===lost+' If its address changed, press Close robot in Drive, then connect again.',10000,'the way out');await page.click('#setup-view [data-flow=configure]');}
    // Every request while it was away, to see what the website sends.
    await new Promise(r=>setTimeout(r,6000));const away=(Date.now()-stoppedAt)/1000,perSecond=asked/away;
    console.log(`not connected after ${goneAt-stoppedAt} ms; ${asked} requests in ${away.toFixed(1)} s while away (${perSecond.toFixed(2)}/s)`);
    assert.ok(perSecond<=2,'at most a few small requests a second while the robot is away');
    // It starts again.
    hub=await startWebHub({port:0});const backAt=Date.now();
    const upAt=await until(async()=>await bar()==='Wi-Fi'&&await hubsSay(),20000,'connected again');
    console.log(`connected again after ${upAt-backAt} ms`);
    await until(async()=>(await connectStep()).state==='done',10000,'Connect step ticked again');
    assert.notEqual(await key(),keyBefore,'with no run, a robot that went away and came back is a new connection, as before');
    // A calibration run holds the robot; it goes away for longer than Setup waits (10 looks, 30 s), then comes back.
    // Setup reads and scans the robot that just came back; a run takes it once Setup is idle, as Run All does.
    await until(()=>page.evaluate(()=>{window.__lease=window.__calHost.startUse();return !!window.__lease;}),30000,'a run taking the robot');
    const heldKey=await key();await hub.close();hub=null;
    await until(async()=>!await hubsSay(),45000,'let go of by Setup after its wait');
    assert.equal(await station('#status-line'),'Looking for robot at 127.0.0.1. Check that the robot is switched on. If its address changed, press Close robot, then connect again.');
    assert.equal(await key(),heldKey,'while it is away, the run is still on the same robot');
    hub=await startWebHub({port:0});await until(async()=>await bar()==='Wi-Fi'&&await hubsSay(),30000,'connected again under the run');
    assert.equal(await key(),heldKey,'the same robot back is the same target, so the run picks it up again');
    await page.evaluate(()=>window.__lease());
    // Another computer takes the robot: Drive says so and what to do, and connects once it is let go.
    held=true;await until(async()=>await station('#status-line')==="Another Driver Station is using Torque's Wi-Fi link on this robot. Disconnect it there, and Torque connects by itself.",20000,'why it can’t reconnect');
    held=false;await until(async()=>await station('#link-text')==='Robot Connected',20000,'connected once it is let go');
    assert.deepEqual(errors,[]);
    console.log('web-wifi-lost-ui: passed');
  }finally{await browser?.close();server.close();await hub?.close();}
})().catch(e=>{console.error(e);process.exit(1);});
