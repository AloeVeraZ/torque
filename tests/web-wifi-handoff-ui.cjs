'use strict';
// Exercise Chrome's real Web Locks and BroadcastChannel with a loopback Control Hub.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  let hub=await startWebHub({port:0});const server=serve(process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    await ctx.route('http://127.0.0.1:8080/**',async r=>{
      const req=r.request();
      try{const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});

    const errors=[],tabs=[];
    async function tab(){
      const p=await ctx.newPage();tabs.push(p);p.setDefaultTimeout(20000);
      p.on('pageerror',e=>errors.push(e.message));
      await p.goto(url);await p.waitForSelector('#web-browser-store:visible, [aria-controls=drive-hub-address]:visible');
      if(await p.isVisible('#web-browser-store'))await p.click('#web-browser-store');
      return p;
    }
    const station='#station-frame';
    for(let n=0;n<3;n++){
      const p=await tab();
      await p.click('[aria-controls=drive-hub-address]');
      await p.fill('#drive-hub-address-ip','127.0.0.1');await p.press('#drive-hub-address-ip','Enter');
      await p.waitForFunction(sel=>document.querySelector(sel)?.contentWindow?.deckWifiIdle?.(),station);
      for(const previous of tabs.slice(0,-1))assert.equal(await previous.locator(station).count(),0);
      if(process.env.TORQUE_HANDOFF_SHOT)await p.screenshot({path:process.env.TORQUE_HANDOFF_SHOT});
    }
    const setup=await tab();
    await setup.evaluate(()=>window.deck.connectAddress('127.0.0.1'));
    for(const p of tabs)assert.equal(await p.locator(station).count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: Wi-Fi moves between three Drive tabs and Setup.');
  }finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exit(1);});
