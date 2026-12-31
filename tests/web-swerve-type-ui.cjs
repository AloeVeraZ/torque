'use strict';
// Setup → Mechanisms → Chassis and Calibrate → Robot on the isolated website.
// Select all six pod layouts, check the live-robot gate and run the simulated
// pods through both steering types. No old results carry over to a new layout.
// Usage: node tests/web-swerve-type-ui.cjs [site]
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),C=require('../ui/sim-config.js');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:760}});await isolate(ctx,url);
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    // Exercise the normal disconnected state first. Only this isolated test can
    // opt into the built-in pod simulator. Never open a hardware session.
    await page.addInitScript(()=>Object.defineProperty(window,'DeckSwerveRun',{configurable:true,set(api){
      const create=api.create;
      api.create=opts=>{
        const {host}=opts,blocked=host.blocked;
        host.blocked=()=>window.testPods&&host.sim()?'':blocked();
        host.debug=()=>{throw Error('Unexpected hardware request in the pod simulator');};
        const pane=create(opts);
        window.enableTestPods=()=>{window.testPods=true;pane.paint();};
        return pane;
      };
      Object.defineProperty(window,'DeckSwerveRun',{value:api,writable:true,configurable:true});
    }}));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.click('#sim-setup-new');await page.locator('dialog[open] input').first().press('Enter');
    const setup=async()=>{await page.click('#robot-setup-tab');await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');};
    const open=async()=>{await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');await page.locator('#cal-swerve [data-swr=start]').waitFor();};
    const rows=()=>page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#cal-swerve [data-phase]')].map(li=>[li.dataset.phase,li.dataset.state])));
    // The whole run, answering yes to every question.
    const run=async()=>{await page.click('#cal-swerve [data-swr=start]');await page.locator('#cal-swerve [data-swr=stop]').waitFor();
      for(const end=Date.now()+240000;await page.locator('#cal-swerve [data-swr=stop]').count();await new Promise(r=>setTimeout(r,200))){
        assert.ok(Date.now()<end,'the run ends: '+JSON.stringify(await rows()));
        const yes=page.locator('#cal-swerve [data-swr-answer=yes]');if(await yes.count())await yes.click({timeout:2000}).catch(()=>{});}};
    await setup();await page.selectOption('#sim-drive-family','swerve');
    assert.equal(await page.textContent('#sim-drive-count-label'),'Swerve pods');
    assert.deepEqual(await page.locator('#sim-drive-count option').evaluateAll(l=>l.map(o=>o.value)),['2','3','4']);
    let first=true;
    for(const [type,counts] of [['coaxial',[4,3,2]],['differential',[2,3,4]]])for(const modules of counts){
      if(!first)await setup();
      await page.selectOption('#sim-drive-type',type);await page.selectOption('#sim-drive-count',String(modules));
      const key=C.keyOf(type==='coaxial'?'swerve':'diffSwerve',{modules});
      await page.waitForFunction(k=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain===k,key);
      assert.equal(await page.inputValue('#sim-drive-count'),String(modules));
      assert.equal(await page.inputValue('#sim-drive-type'),type);
      await open();
      const preview=page.locator('[data-swerve-preview] .swr-mod text');
      await preview.first().waitFor();
      assert.deepEqual(await preview.allTextContents(),C.modulesOf(key).map(m=>m.name),key);
      const label=await page.textContent('#cal-swerve [data-swr-layout]');
      assert.ok(label.includes(modules+'-pod '+type+' swerve'),label);
      for(const m of C.modulesOf(key))assert.ok(label.includes(m.name),m.name);
      assert.ok(await page.isDisabled('#cal-swerve [data-swr=floor]'));
      const before=await rows();
      assert.ok(Object.values(before).every(state=>state==='todo'),JSON.stringify({key,before}));
      for(const id of ['straight','pair','tune','wheels','together','speed','results'])assert.ok(id in before,id);
      assert.equal('directions' in before,type==='differential');
      if(first){
        assert.ok(await page.isDisabled('#cal-swerve [data-swr=start]'),'a real robot must be connected');
        await page.evaluate(()=>window.enableTestPods());first=false;
      }
      const steer=page.locator('#cal-swerve [data-swr=steering]');
      assert.equal(await steer.count(),type==='coaxial'?1:0);
      if(type==='coaxial'&&modules===3){
        await steer.click();
        await page.locator('#cal-swerve [data-swr-ask=straight]').waitFor();
        await page.click('#cal-swerve [data-swr=stop]');
        await page.locator('#cal-swerve [data-swr=steering]').waitFor();
        assert.equal((await rows()).wheels,'todo');
      }
      if(modules===4&&!process.env.STEERING_SMOKE){
        await run();
        const after=await rows(),details=await page.locator('#cal-swerve [data-state=failed]').allTextContents();
        for(const id of ['straight','pair','tune','wheels','together','speed','results'])assert.equal(after[id],'done',JSON.stringify({key,after,details}));
        if(type==='differential')assert.equal(after.directions,'done');
        for(const id of ['still','forward','left','turn'])assert.equal(after[id],'todo','stand checks must leave '+id+' alone');
        assert.ok(await page.isDisabled('#cal-swerve [data-swr=floor]'),'floor checks require a live robot');
      }
    }
    assert.deepEqual(errors,[]);console.log('PASS: Setup and Calibrate use the same 2, 3 and 4 pods for both swerve types.');
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
