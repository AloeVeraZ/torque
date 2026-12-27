'use strict';
// A chassis tuning on the website goes on in a tab that is really hidden and on every other page of Torque, its heartbeat to the robot
// still ten a second, and Space ends it from any of them, a text field included. The Control Hub is simulated
// (tests/fixtures/web-hub.cjs), and the run's moves are made on the page's simulated robot, in real time.
// HIDDEN_SECONDS: how long the tab stays hidden (20). Chrome slows a hidden tab further after 5 minutes.
// Usage: node tests/web-run-goes-on-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-run-goes-on');
fs.mkdirSync(results,{recursive:true});
// Playwright makes every tab think it shows. Here a tab behind another is a hidden one, as in anybody's browser.
const stringify=JSON.stringify;JSON.stringify=(v,...a)=>stringify(v?.method==='Emulation.setFocusEmulationEnabled'?{...v,params:{enabled:false}}:v,...a);
const beats=[],HIDDEN=Number(process.env.HIDDEN_SECONDS)||20,wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  let hub=await startWebHub({port:0});
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,ignoreDefaultArgs:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    // isolate takes WebRTC away; the page's connection to itself reaches nothing outside, so this check has the real one.
    await ctx.addInitScript(()=>{window.realRTC=window.RTCPeerConnection;});
    await isolate(ctx,url);
    // hub is null while the robot is gone: nothing answers, as a robot switched off.
    await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();
      // An answer still on its way from a robot that has since gone is lost with it, as a switched-off robot's is.
      const mine=hub;if(/\/torque\/debug/.test(req.url())&&req.method()==='POST'&&/P/.test(req.postData()||''))beats.push(performance.now());try{if(!mine)throw Error('gone');const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',mine.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(hub!==mine)throw Error('gone');
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
    await ctx.addInitScript(()=>{let v;Object.defineProperty(window,'DeckFieldAuto',{configurable:true,get:()=>v,set(x){v=x;const h=x?.host;
      if(typeof h==='function')x.host=o=>{const d=o?.debug;
        if(d){const latest=d.latest;d.latest=()=>{const r=latest();if(r.manifest)r.manifest.chassisPulse=r.manifest.chassisPulseCurrent=true;return r;};window.__calHost=o;}
        return h.call(x,o);};}});});
    // The connection that keeps the computer awake during a run (web/runtime.js holdAwake).
    await ctx.addInitScript(()=>{window.awakeCalls=[];Object.defineProperty(window,'RTCPeerConnection',{configurable:true,value:class extends window.realRTC{constructor(...a){super(...a);window.awakeCalls.push(this);}}});});
    const awake=()=>page.evaluate(()=>window.awakeCalls.filter(c=>c.connectionState==='connected').length);
    page=await ctx.newPage();page.setDefaultTimeout(60000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#drive-other');await page.click('#other-connection');await page.fill('#robot-url','127.0.0.1');
    await page.evaluate(()=>{document.querySelector('#robot-ftc').checked=true;});await page.click('#open-robot');
    await page.waitForSelector('#robot-options',{state:'hidden'});
    await page.evaluate(()=>{const I=window.DeckImuDriveCal,A=window.DeckFieldAuto;window.steps=0;
      window.DeckImuDriveCal={...I,createRun:o=>{
        const guess=Object.fromEntries(A.SLOTS.map((s,i)=>[s.key,o.names[i]]));
        const robot=A.createSimRobot({start:{x:500,y:500,heading:90},wheels:A.wheelsOf(),truth:A.simTruth(guess,{},{}),imu:{sign:1,reads:.97,drift:.2,noise:.05},size:1000,half:1,friction:{}});
        // Its first check only stands still, for as long as the test looks.
        const clock={now:o.clock.now,wait:async ms=>{await o.clock.wait(ms);robot.step(Math.min(.1,ms/1000));window.steps++;}};
        const run=I.createRun({...o,sim:true,boundedPulse:false,tuneTurn:null,acceleration:null,listen:null,beforeObservation:null,clock,
          link:{send:l=>o.link.running()&&robot.send(l),running:()=>o.link.running(),values:()=>robot.values()},
          yaw:I.yawReader('hub',o.imuName,{axis:'Z',sign:1}),yawFor:axis=>I.yawReader('hub',o.imuName,{axis,sign:1}),inPerTick:.0237});
        const go=run.go;let stopped=false;const stop=run.stop;run.stop=r=>{stopped=true;return stop(r);};
        run.go=async(...a)=>{while(!stopped&&!o.away())await clock.wait(50);return go(...a);};return run;}};});
    const pane=page.locator('#cal-imucal'),dialog=page.locator('dialog[data-fca-clearance]'),banner=page.locator('#run-banner');
    const start=async()=>{await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');
      await page.waitForFunction(()=>window.__calHost?.debug.running()&&!!window.__calHost.debug.latest().manifest&&!window.__calHost.checkReadiness().motion,null,{timeout:240000});
      await pane.locator('[data-fca="start"]:enabled').click();await dialog.waitFor();await dialog.getByRole('button',{name:'Space is clear · start'}).click();await banner.waitFor();};
    const going=async what=>{const n=await page.evaluate(()=>window.steps);await wait(700);assert.ok(await page.evaluate(n=>window.deckRun()&&window.steps>n+3&&window.__calHost.debug.running(),n),what+': the run goes on');};
    const ended=async what=>{await page.waitForFunction(()=>!window.deckRun(),null,{timeout:10000}).catch(()=>{throw Error(what+': Space did not end it');});await banner.waitFor({state:'hidden'});};
    const fits=async what=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),what+': nothing scrolls sideways');
      assert.ok(await banner.evaluate(e=>{const b=e.getBoundingClientRect(),bar=document.querySelector('header').getBoundingClientRect();return Math.abs(b.top-bar.bottom)<1&&[...e.querySelectorAll('p,button:not([hidden])')].every(x=>{const r=x.getBoundingClientRect();return r.left>=b.left&&r.right<=b.right+1&&r.top>=b.top&&r.bottom<=b.bottom&&x.scrollWidth<=x.clientWidth+1;});}),what+': the words and buttons fit under the bar');};
    const shot=n=>page.screenshot({path:path.join(results,n+'.png'),animations:'disabled'});
    assert.equal(await page.evaluate(()=>window.awakeCalls.length),0,'nothing keeps the computer awake before a run');
    await start();await going('Calibrate');
    await page.waitForFunction(()=>window.awakeCalls.filter(c=>c.connectionState==='connected').length===2,null,{timeout:10000});
    assert.match(await banner.innerText(),/Calibration is running on the robot\. Press\s+spacebar\s+to cancel\./);
    for(const [width,height] of [[1280,800],[390,844]]){await page.setViewportSize({width,height});await wait(300);await fits('at '+width);await shot('calibrate-'+width);}
    await page.setViewportSize({width:1280,height:800});
    // Really hidden: another tab in front, and the browser's own slowing of hidden tabs left on.
    const video=await ctx.newPage();await video.goto('about:blank');await video.bringToFront();
    await page.waitForFunction(()=>document.hidden,null,{timeout:10000,polling:200});
    const natural=await page.evaluate(()=>new Promise(r=>{const f=document.createElement('iframe');document.body.append(f);const w=f.contentWindow,t=performance.now();let n=0;const tick=()=>++n===6?(f.remove(),r((performance.now()-t)/6)):w.setTimeout(tick,50);tick();}));
    beats.length=0;const from=performance.now();await wait(HIDDEN*1000);
    const at=[from,...beats,performance.now()],gap=Math.max(...at.slice(1).map((t,i)=>t-at[i]));
    console.log(`hidden ${HIDDEN} s: ${beats.length} heartbeats, longest gap ${Math.round(gap)} ms; late ones (second: ms) ${at.slice(1).map((t,i)=>[Math.round((t-from)/1000),Math.round(t-at[i])]).filter(x=>x[1]>=250).slice(0,20).map(x=>x.join(': ')).join(', ')||'none'}; a timer the browser slows took ${Math.round(natural)} ms instead of 50`);
    assert.ok(natural>200,'the browser really slows this tab');
    // macOS sometimes holds a hidden browser back for a moment. After 300 ms the robot lets its motors go until the next one: its own turning
    // pauses and a cut move is made again. After 2 s of silence the connection is given up, so nothing may come near that.
    const late=at.slice(1).filter((t,i)=>t-at[i]>=300).length;assert.ok(late<=1+beats.length*.01&&gap<1500,`${late} heartbeats came after 300 ms, the longest after ${Math.round(gap)} ms`);
    // Every 100 ms, as in a tab that shows.
    assert.ok(beats.length>HIDDEN*8.5,'ten heartbeats a second: '+beats.length/HIDDEN);
    await going('hidden');assert.equal(await awake(),2,'and the computer is kept awake behind another tab');await page.bringToFront();await video.close();await going('shown again');
    // Every other page.
    for(const [name,open] of [['Setup',()=>page.click('#robot-setup-tab')],['Simulate',()=>page.click('#simulate-tab')],['Export',()=>page.click('#export-tab')],['Drive',()=>page.click('#drive-tab')],['Settings',async()=>{await page.click('#more');await page.click('#menu-settings');}]]){
      await open();await wait(700);await going(name);await fits(name);await shot(name.toLowerCase());
      assert.ok(await banner.getByRole('button',{name:'Open Calibrate'}).isVisible(),name);}
    // Back from Settings with a robot open in Drive: Drive's own STOP is not for the calibration.
    await page.click('#robot-setup-tab');await wait(700);await going('Setup after Settings');await page.click('#more');await page.click('#menu-settings');await going('Settings again');
    // Space in a text field is the stop, and types again once nothing runs.
    const field=page.locator('#settings-view input:is([type=text],:not([type])):visible').first();
    if(await field.count()){await field.focus();await page.keyboard.press('Space');}else await page.keyboard.press('Space');
    await ended('Settings');assert.equal(await awake(),0,'the computer may sleep again');
    await page.waitForFunction(()=>!window.__calHost.debug.running(),null,{timeout:15000});
    await start();await going('again');await banner.getByRole('button',{name:'Cancel'}).click();await ended('Cancel');
    assert.match(await pane.innerText(),/[Cc]ancell?ed|[Ss]topped/);await shot('canceled');
    // Drive waits for the run, then goes live by itself.
    const driveInert=()=>page.evaluate(()=>[...document.querySelectorAll('#drive-view>:not(#drive-held),#connect-view>:not(#drive-held)')].every(e=>e.inert));
    await start();await page.click('#drive-tab');await going('Drive');assert.ok(await driveInert());
    // With no robot open there, Drive is the connect page: the same words and the same STOP stand on it.
    await page.evaluate(()=>{document.querySelector('#connect-view').hidden=false;document.querySelector('#drive-view').hidden=true;});
    await page.locator('#connect-view>#drive-held').getByRole('button',{name:'STOP',exact:true}).waitFor();assert.ok(await driveInert());await shot('drive-no-robot');
    // The STOP on Drive is a real one while the run goes on.
    await page.getByRole('button',{name:'STOP',exact:true}).click();await ended('STOP on Drive');
    await page.waitForFunction(()=>document.querySelector('#drive-held').hidden&&!document.querySelector('#drive-view>[inert],#connect-view>[inert]')&&!window.__calHost.debug.running(),null,{timeout:15000});
    assert.deepEqual(errors,[]);
    console.log('PASS: a chassis tuning goes on in a hidden tab and on every page, and Space cancels it from each.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    console.error((await page?.locator('#cal-imucal').innerText().catch(()=>''))?.slice(0,2000));
    throw error;
  }finally{await browser?.close();server.close();await hub?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
