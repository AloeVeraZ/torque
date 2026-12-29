'use strict';
// Calibrate → Robot → Chassis tuning on the website, connected over Wi-Fi to a simulated Control Hub (tests/fixtures/web-hub.cjs):
// the robot goes away in the middle of Run All. Back, the page says so first under the title, with Continue Run All and Start Run
// All over; Continue asks for the floor again, makes only what is left and saves the settings. The connection, the drop and the
// page are the real ones. The simulated hub answers no drive pulses, so the run's moves are made on the page's simulated robot
// (field-camera-auto createSimRobot) behind the real link, and its Torque Debug is taken to answer pulses.
// Usage: node tests/web-tuning-resume-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-tuning-resume');
fs.mkdirSync(results,{recursive:true});
// Playwright makes every tab think it shows. Here a tab behind another is a hidden one, as in anybody's browser.
const stringify=JSON.stringify;JSON.stringify=(v,...a)=>stringify(v?.method==='Emulation.setFocusEmulationEnabled'?{...v,params:{enabled:false}}:v,...a);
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
    await isolate(ctx,url);
    // hub is null while the robot is gone: nothing answers, as a robot switched off.
    await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();
      // An answer still on its way from a robot that has since gone is lost with it, as a switched-off robot's is.
      const mine=hub;try{if(!mine)throw Error('gone');const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',mine.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(hub!==mine)throw Error('gone');
        if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};});
    await ctx.addInitScript(()=>{let v;Object.defineProperty(window,'DeckFieldAuto',{configurable:true,get:()=>v,set(x){v=x;const h=x?.host;
      if(typeof h==='function')x.host=o=>{const d=o?.debug;
        if(d){const latest=d.latest;d.latest=()=>{const r=latest();if(r.manifest)r.manifest.chassisPulse=r.manifest.chassisPulseCurrent=true;return r;};window.__calHost=o;}
        return h.call(x,o);};}});});
    page=await ctx.newPage();page.setDefaultTimeout(60000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.exposeFunction('__cut',async()=>{const gone=hub;hub=null;await gone.close();});
    await page.goto(url);await page.click('#web-browser-store');await page.click('#connect-view .hub-extras button[aria-controls]');
    await page.fill('#drive-hub-address-ip','127.0.0.1');await page.click('#drive-hub-address-connect');
    await page.waitForSelector('#drive-hub-address',{state:'hidden'});
    // The real General chassis tuning, its moves and readings on a simulated robot, its link the page's own.
    await page.evaluate(()=>{const I=window.DeckImuDriveCal,A=window.DeckFieldAuto,CT=window.DeckChassisTune;window.made=[];window.cutAt='xy';
      window.DeckImuDriveCal={...I,createRun:o=>{window.made.push(o);
        const guess=Object.fromEntries(A.SLOTS.map((s,i)=>[s.key,o.names[i]]));
        const robot=A.createSimRobot({start:{x:500,y:500,heading:90},wheels:A.wheelsOf(),truth:A.simTruth(guess,{},{}),imu:{sign:1,reads:.97,drift:.2,noise:.05},size:1000,half:1,friction:{}});
        let t=0,steps=0,cut=false;const watch=CT.axisWatch(o.imuName);
        const clock={now:()=>t,wait:async ms=>{const end=t+ms/1000;while(t<end-1e-9){const dt=Math.min(.01,end-t);robot.step(dt);t+=dt;}
          if(++steps%25===0)await new Promise(r=>setTimeout(r,0));
          // Gone: nothing more happens until the page has heard that the link dropped.
          while(cut&&o.link.running())await new Promise(r=>setTimeout(r,100));
          // The carried-on run waits here until the tab is hidden, however fast this computer is.
          while(window.made.length===2&&!window.goOn&&o.link.running())await new Promise(r=>setTimeout(r,100));}};
        return I.createRun({...o,sim:true,boundedPulse:false,tuneTurn:null,acceleration:null,listen:null,beforeObservation:null,clock,
          link:{send:l=>o.link.running()&&robot.send(l),running:()=>o.link.running(),values:()=>robot.values()},
          yaw:I.yawReader('hub',o.imuName,{axis:'Z',sign:1}),yawFor:axis=>I.yawReader('hub',o.imuName,{axis,sign:1}),watch:(v,s)=>watch.feed(v,s),axisSums:watch.sums,inPerTick:.0237,
          phase:id=>{o.phase(id);if(id===window.cutAt){window.cutAt='';cut=true;void window.__cut();}}});}};});
    await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');
    const pane=page.locator('#cal-imucal'),runAll=pane.locator('[data-fca="start"]:enabled'),dialog=page.locator('dialog[data-fca-clearance]');
    // Once Torque Debug's readings are up and nothing holds the moving checks.
    const ready=()=>page.waitForFunction(()=>window.__calHost?.debug.running()&&!!window.__calHost.debug.latest().manifest&&!window.__calHost.checkReadiness().motion,null,{timeout:240000})
      .catch(async e=>{throw Error(e.message+' '+await page.evaluate(()=>JSON.stringify(window.__calHost?.checkReadiness())));});
    await ready();await runAll.click();await dialog.waitFor();
    assert.match(await dialog.innerText(),/Torque keeps the turn tuning’s progress in a file on the robot and removes it once the result is saved\. If the connection drops during turn tuning, the robot starts turning again by itself/);
    await page.screenshot({path:path.join(results,'dialog-1280x800.png'),animations:'disabled'});
    await dialog.getByRole('button',{name:'Space is clear · start'}).click();
    for(const end=Date.now()+240000;hub;){assert.ok(Date.now()<end,'the run reached Drive encoder speed: '+await pane.innerText());await new Promise(r=>setTimeout(r,250));}
    // The robot comes back, once the page has heard that it went, so the cut is a clean one.
    await page.waitForFunction(()=>!window.__calHost.debug.running(),null,{timeout:120000});
    hub=await startWebHub({port:0});
    const notice=pane.locator('[data-fca-dropped]');await notice.waitFor({timeout:120000});
    // Seed the simulated pulse capabilities on the new manifest before waiting for the button they enable.
    await ready();
    await pane.locator('[data-fca="carry"]:enabled').waitFor({timeout:120000});
    assert.equal(await notice.locator('p').innerText(),'Run All stopped at Drive encoder speed and balance because the connection to the robot dropped. Press Continue Run All to carry on from there. The robot will move again, starting with a motor check.');
    assert.deepEqual(await notice.locator('button').allInnerTexts(),['Continue Run All','Start Run All over']);
    assert.equal(await pane.locator('[data-fca="start"]').count(),1,'no second Run All button');
    // First under the title, in the shared notice and buttons.
    assert.ok(await notice.evaluate(e=>e.classList.contains('notice')&&e.classList.contains('warn')&&e.previousElementSibling?.tagName==='H2'));
    for(const [width,height] of [[1280,800],[390,844]]){
      await page.setViewportSize({width,height});await notice.evaluate(e=>e.scrollIntoView({block:'nearest'}));await new Promise(r=>setTimeout(r,300));
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`at ${width}: nothing scrolls sideways`);
      assert.ok(await notice.evaluate(e=>{const box=e.getBoundingClientRect();return [...e.querySelectorAll('p,button')].every(x=>{const r=x.getBoundingClientRect();return r.left>=box.left&&r.right<=box.right+1&&x.scrollWidth<=x.clientWidth+1;});}),`at ${width}: the words and buttons fit the notice`);
      await page.screenshot({path:path.join(results,`notice-${width}x${height}.png`),animations:'disabled'});
    }
    await page.setViewportSize({width:1280,height:800});
    await pane.locator('[data-fca="carry"]').click();await dialog.waitFor();
    await dialog.getByRole('button',{name:'Space is clear · start'}).click();
    await page.waitForFunction(()=>window.made.length===2,null,{timeout:120000});
    // Every step after it is made behind Settings, in a tab behind another one, and ends as it does in view.
    await page.click('#more');await page.click('#menu-settings');const video=await ctx.newPage();await video.goto('about:blank');await video.bringToFront();
    await page.waitForFunction(()=>document.hidden&&window.deckRun()&&(window.goOn=true),null,{timeout:20000,polling:200});
    await page.waitForFunction(()=>!window.deckRun(),null,{timeout:240000,polling:200});assert.ok(await page.evaluate(()=>document.hidden),'the run ended in the hidden tab');
    await page.bringToFront();await video.close();await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');
    await pane.locator('[data-fca="stop"]').waitFor({state:'detached',timeout:10000});
    const second=await page.evaluate(()=>({checks:window.made[1].checks,carried:Object.keys(window.made[1].carry.results)}));
    assert.deepEqual(second.checks,['motor-encoder','encoder-speed','turn']);
    for(const id of ['imu-still','directions','sample-moves'])assert.ok(second.carried.includes(id),id+' is carried');
    // Every chassis row passed or kept, and the settings applied: only a whole run offers to undo them. The floor tests after them
    // are not judged: the simulated hub answers no drive pulses, and the stand-in run above has no readings to give them. Odometry is its own press.
    await pane.locator('[data-fca="undo"]').waitFor();
    assert.equal(await notice.count(),0);
    const states=await pane.locator('[data-phase]').evaluateAll(rows=>rows.map(r=>[r.dataset.phase,r.dataset.state]));
    for(const [id,state] of states)if(id!=='results'&&id!=='odometry'&&!id.startsWith('test:'))assert.ok(['done','skipped','incomplete'].includes(state),`${id} is ${state}: ${await pane.innerText()}`);
    await page.locator('#run-banner').waitFor({state:'hidden',timeout:3000});
    assert.doesNotMatch(await page.evaluate(()=>document.querySelector('#cal-debug-banner')?.innerText||''),/another op mode/);
    await page.screenshot({path:path.join(results,'applied-1280x800.png'),animations:'disabled'});
    // The report and the values stand beside the run: one page to print, and the file with what this run saved.
    const aside=page.locator('[data-run-found]');await page.evaluate(()=>{window.printed=0;window.print=()=>{window.printed++;};delete window.showSaveFilePicker;});
    await aside.locator('[data-fca="report"]').click();assert.equal(await page.evaluate(()=>window.printed),1);
    const paper=await page.locator('#wheel-sheet-print').textContent();assert.match(paper,/rated \d+ out of 100/);assert.doesNotMatch(paper,/simulated robot|NaN|undefined/);
    const [file]=await Promise.all([page.waitForEvent('download'),aside.locator('[data-fca="values"]').click()]);assert.equal(file.suggestedFilename(),'TorqueCalibration.java');
    const java=fs.readFileSync(await file.path(),'utf8');for(const k of [/FRONT_LEFT_START_POWER = /,/BACK_RIGHT_BALANCE = /])assert.match(java,k);
    // This robot turns by its Pinpoint in code, and the run tuned the hub IMU, so no turn numbers are passed off as its own.
    assert.equal(await page.evaluate(()=>window.made[1].headingForExport??window.DeckFieldAuto.chassisNow("imu").headingForExport),"pinpoint");assert.doesNotMatch(java,/TURN_/);
    await aside.locator('[data-fca-report-said]').waitFor();await page.screenshot({path:path.join(results,'values-1280x800.png'),animations:'disabled'});
    assert.deepEqual(errors,[]);
    console.log('PASS: a Run All cut by a lost connection is carried on with Continue Run All, and its settings are applied.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    console.error((await page?.locator('#cal-imucal').innerText().catch(()=>''))?.slice(0,3000));
    throw error;
  }finally{await browser?.close();server.close();await hub?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
