'use strict';
// A disposable, disconnected web workspace. Never talk to a physical Hub.
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),C=require('../ui/sim-config.js');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
  try{
    const ctx=await browser.newContext({viewport:{width:1366,height:800}});await isolate(ctx,url);
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(8000);page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,450));});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    await require('./fixtures/web-pods.cjs')(page);
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo'}).waitFor();
    await page.click('#sim-setup');await page.click('[data-setup-id="preset:starterswerve"]');
    await page.click('#sim-setup-step-robot');
    const choose=async n=>{
      await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
      await page.selectOption('#sim-drive-count',String(n));await page.click('#sim-setup-step-robot');
    };
    const check=async n=>{
      assert.equal(await page.locator('#sim-starter-pods').count(),0);
      await page.waitForFunction(n=>document.querySelector('#sim-starter-count').textContent===n+' pods'&&document.querySelector('#sim-starter-preview canvas'),n);
      const p=await project();
      assert.equal(p.robot.drivetrain,C.keyOf(n===2?'diffSwerve':'swerve',{modules:n,steering:'servo'}));
      assert.equal(C.moduleLayout(p.robot).length,n);
      const pods=require('../ui/sim-wiring.js').swerveFeedback(p).modules;
      assert.equal(pods.length,n);assert.ok(pods.every(m=>n===2?m.second&&!m.steer&&!m.encoder:m.encoder&&m.steer.kind==='crservo'));
      assert.equal(p.layouts[0].pins.length,4);
      if(n===3){
        await page.getByText('Kiwi Swerve V2 · 52 mm wheels',{exact:true}).waitFor();
        assert.deepEqual(await page.locator('.kiwi-labels span:visible').allTextContents(),['Front','Back left','Back right']);
        assert.equal(p.robot.wheelDiameterMm,52);
        assert.deepEqual(C.moduleLayout(p.robot).map(m=>[m.key,m.x,m.y]),[['front',4.923,0],['backLeft',-5.218,5.855],['backRight',-5.218,-5.855]]);
        await page.waitForFunction(()=>document.querySelector('.kiwi-labels span:not([hidden])')?.style.left);
      }else if(n===4){
        await page.getByText('Final Bot · Coaxial swerve · 52 mm wheels',{exact:true}).waitFor();
        assert.equal(p.robot.wheelDiameterMm,52);
        assert.equal(p.robot.length,10.375);
        assert.deepEqual(C.moduleLayout(p.robot).map(m=>[m.x,m.y]),[[3.835,3.892],[3.835,-3.892],[-3.96,3.892],[-3.96,-3.892]]);
      }else{
        assert.equal(p.beforeKiwi,undefined);
        await page.getByText('Diffy Swerve V8 · Differential · 63.5 mm wheels',{exact:true}).waitFor();
        assert.equal(p.robot.wheelDiameterMm,63.5);
        assert.deepEqual(C.moduleLayout(p.robot).map(m=>[m.key,m.x,m.y]),[['left',-0.905,6.988],['right',-0.905,-6.988]]);
      }
      await page.waitForFunction(n=>document.querySelectorAll('.kiwi-labels span:not([hidden])').length===n,n);
      assert.deepEqual((await page.locator('.kiwi-labels span:visible').allTextContents()).sort(),C.modulesOf(p.robot.drivetrain).map(m=>m.name).sort());
    };
    for(const n of [4,3,2]){
      if(n!==4)await choose(n);
      await check(n);
      // The model may have loaded while Setup was hidden behind Mechanisms.
      await page.waitForFunction(()=>{const labels=[...document.querySelectorAll('.kiwi-labels span:not([hidden])')];
        const xs=labels.map(l=>l.getBoundingClientRect().x);
        return Math.max(...xs)-Math.min(...xs)>180;
      });
      if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'starter-'+n+'.png')});
      if(n===3){
        await page.click('#setup-view [data-flow=configure]');
        await page.click('[data-ce-family=servo]');
        await page.locator('.ce-port .ce-pick').first().click();
        await page.waitForFunction(()=>document.querySelector('.ce-menu [data-pick=ContinuousRotationServo] img')?.naturalWidth);
        assert.equal(await page.locator('.ce-option [data-fig] svg').count(),0);
        if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'servo-options.png')});
        await page.locator('.ce-menu [data-pick=Servo]').hover();
        assert.equal(await page.locator('.ce-tip').count(),1);
        await page.keyboard.press('Escape');
        await page.click('[data-ce-back]');
        await page.click('[data-ce-family=analog]');
        await page.waitForFunction(()=>document.querySelector('.ce-port [data-fig^="model-axon-feedback"] img')?.naturalWidth);
      }
      await page.click('#calibrate-tab');
      await page.locator('#cal-swerve [data-swr-layout]').filter({hasText:n+'-pod '+(n===2?'differential':'coaxial')}).waitFor();
      assert.equal(await page.locator('[data-swr-cad][href]').count(),1);
      assert.ok(await page.isDisabled('#cal-swerve [data-swr=all]'));
      if(n>=3){
        assert.ok(await page.isDisabled('#cal-swerve [data-swr=steering]'));
        assert.deepEqual(await page.locator('#cal-swerve [data-swr-phases] h4').allTextContents(),
          ['Semi-automatic setup','Automatic steering tests','Semi-automatic drive checks','Automatic stand tests','Automatic floor tests']);
        assert.deepEqual(await page.locator('#cal-swerve [data-phase]').evaluateAll(rows=>rows.map(r=>r.dataset.phase)),
          ['straight','pair','order','tune','verify','wheels','together','speed','still','forward','left','turn','results']);
      }
      assert.equal(await page.locator('[data-swerve-preview] .swr-mod').count(),n);
      if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'checks-'+n+'.png')});
      if(n>=3){
        await page.evaluate(()=>window.enableTestPods());
        await page.click('#cal-swerve [data-swr=steering]');
        await page.click('[data-swr-ask=straight] [data-swr-answer=yes]');
        await page.waitForFunction(()=>document.querySelector('[data-swr-expected]')?.textContent==='25.0°',null,{timeout:30000});
        const model=page.locator('[data-swr-model]');
        await model.locator('canvas').waitFor();
        assert.equal(await model.locator('.swr-pod-label').count(),n);
        assert.equal(await model.locator('.swr-pod-label.on').textContent(),n===3?'Front':'Front left');
        await page.waitForFunction(()=>document.querySelector('[data-swr-expected]')?.textContent==='-25.0°');
        if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'confirm-'+n+'.png')});
        await page.locator('[data-swr-ask=order]').waitFor();
        assert.match(await page.locator('[data-swr-feedback]').textContent(),/Simulated .*°/);
        await page.click('#cal-swerve [data-swr=stop]');
        await model.waitFor({state:'detached'});
        await page.evaluate(()=>{window.testPods=false;});
      }
      await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');
    }
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
    assert.equal(await page.inputValue('#sim-drive-count'),'2');
    assert.equal(await page.inputValue('#sim-drive-type'),'differential');
    await page.selectOption('#sim-drive-type','coaxial');
    assert.equal(await page.inputValue('#sim-drive-count'),'4');
    await page.click('#simulate-tab');await page.click('#sim-tab-plan');
    await page.click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-robot="model"] canvas');
    if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'coax-field.png')});
    await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');await check(4);
    await choose(2);await check(2);
    await page.reload();await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');await check(2);
    await page.click('#sim-setup-new');assert.equal(await page.inputValue('#web-chassis'),'mecanum');
    await page.selectOption('#web-chassis','swerve');assert.equal(await page.inputValue('#web-pods'),'4');
    await page.selectOption('#web-pods','3');
    await page.click('dialog[open] button[type=submit]');await check(3);
    await page.reload();await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');await check(3);
    await page.click('#simulate-tab');await page.click('#sim-tab-plan');
    await page.waitForFunction(()=>Number(document.querySelector('#sim-robot-image')?.getAttribute('width'))>12);
    if(await page.locator('#sim-3d').isHidden())await page.click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-robot="model"] canvas');
    if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'kiwi-field.png')});
    assert.ok(!(await project()).setupId.startsWith('preset:'));
    await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');
    await page.click('#sim-setup-new');await page.selectOption('#web-chassis','swerve');
    await page.selectOption('#web-pods','2');await page.click('dialog[open] button[type=submit]');await check(2);
    await page.click('#simulate-tab');await page.click('#sim-tab-plan');
    if(await page.locator('#sim-3d').isHidden())await page.click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-robot="model"] canvas');
    if(process.env.DECK_SHOTS)await page.screenshot({path:path.join(process.env.DECK_SHOTS,'diffy-field.png')});
    assert.deepEqual(errors,[]);console.log('PASS: starter defaults, preview, wiring, Calibrate, persistence and New robot.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
