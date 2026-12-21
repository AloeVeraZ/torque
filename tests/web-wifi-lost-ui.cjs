'use strict';
// The website, on a simulated Control Hub over Wi-Fi (tests/fixtures/web-hub.cjs), open in Drive and shown in Setup → Configure:
// the robot stops, and within a few seconds the bar and Setup → Hubs say it is not connected, as when a hub leaves the cable.
// Setup's Connect step has a tick while the robot is connected, and loses it when the robot goes.
// It starts again, and the website connects to it by itself. Before, the bar said Wi-Fi and the hubs said connected until Save failed.
// Build the site first (npm run package:web). DECK_PLAYWRIGHT=$PWD/.cache/web-tests/node_modules/playwright-core node tests/web-wifi-lost-ui.cjs
// The browser's requests to 127.0.0.1:8080 are carried to the fixture's port, as tests/web-configure-save-ui.cjs does.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  let hub=await startWebHub({port:0});const server=serve(process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser,asked=0;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    // hub is null while the robot is stopped: nothing answers, as a robot switched off.
    await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();asked++;
      try{if(!hub)throw Error('stopped');const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#other-connection');await page.fill('#robot-url','127.0.0.1');
    await page.evaluate(()=>{document.querySelector('#robot-ftc').checked=true;});await page.click('#open-robot');
    await page.waitForSelector('#robot-options',{state:'hidden',timeout:60000});await page.click('#robot-setup-tab');await page.waitForSelector('#setup-view [data-cfg=edit]');
    await page.click('#setup-view [data-flow=configure]');await page.waitForSelector('[data-ce-save]');
    const bar=()=>page.evaluate(()=>document.querySelector('#network-chip span')?.textContent??`(no bar: ${location.href} ${document.querySelector('#network-chip')?.outerHTML.slice(0,300)})`);
    // Setup → Hubs lists each hub with "connected" while the robot is there.
    const hubsSay=()=>page.evaluate(()=>/Control Hub\s+Address[^\n]*· connected/.test(document.querySelector('#setup-view').innerText));
    const until=async(test,ms,what)=>{for(const end=Date.now()+ms;Date.now()<end;await new Promise(r=>setTimeout(r,200)))if(await test())return Date.now();
      throw Error(`${what} within ${ms} ms. Bar: ${await bar()}. Dot live: ${await page.locator('#network-chip .dot.live').count()}. Setup: ${(await page.locator('#setup-view').innerText()).replace(/\n›\n/g,' ').slice(0,3000)}`);};
    await until(async()=>await bar()==='Wi-Fi'&&await hubsSay(),20000,'connected at first');
    const connectStep=()=>page.evaluate(()=>{const b=document.querySelector('#sim-setup-step-connect');return {state:b.dataset.state||'',tick:getComputedStyle(b,'::after').content,said:document.querySelector('#rs-conn-status').textContent};});
    {const c=await connectStep();assert.equal(c.state,'done','Connect is done while the robot is connected');assert.notEqual(c.tick,'none','its step shows a tick');assert.match(c.said,/^Connected to the Control Hub .*over Wi-Fi\.$/);}
    // The robot stops.
    const stoppedAt=Date.now();await hub.close();hub=null;asked=0;
    const goneAt=await until(async()=>await bar()!=='Wi-Fi'&&!await hubsSay()&&!await page.locator('#network-chip .dot.live').count(),10000,'shown as not connected');
    await until(async()=>(await connectStep()).state==='',10000,'Connect step without its tick');assert.equal((await connectStep()).tick,'none');
    // Every request while it was away, to see what the website sends.
    await new Promise(r=>setTimeout(r,6000));const away=(Date.now()-stoppedAt)/1000,perSecond=asked/away;
    console.log(`not connected after ${goneAt-stoppedAt} ms; ${asked} requests in ${away.toFixed(1)} s while away (${perSecond.toFixed(2)}/s)`);
    assert.ok(perSecond<=2,'at most a few small requests a second while the robot is away');
    // It starts again.
    hub=await startWebHub({port:0});const backAt=Date.now();
    const upAt=await until(async()=>await bar()==='Wi-Fi'&&await hubsSay(),20000,'connected again');
    console.log(`connected again after ${upAt-backAt} ms`);
    await until(async()=>(await connectStep()).state==='done',10000,'Connect step ticked again');
    assert.deepEqual(errors,[]);
    console.log('web-wifi-lost-ui: passed');
  }finally{await browser?.close();server.close();await hub?.close();}
})().catch(e=>{console.error(e);process.exit(1);});
