'use strict';
// Local web build, Chromebook viewport with space reserved for the browser's toolbar.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-workflows');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:660}});
    await isolate(ctx,url);
    page=await ctx.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click(),visible=s=>page.locator(s).waitFor();
    const shot=async name=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name);
      await page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    };
    const download=async s=>{
      const [file]=await Promise.all([page.waitForEvent('download'),click(s)]);
      return {name:file.suggestedFilename(),text:fs.readFileSync(await file.path(),'utf8')};
    };
    await page.goto(url);await click('#web-browser-store');await click('#robot-setup-tab');
    await visible('#sim-save');await shot('robot');
    const setup=f=>click('#setup-view [data-flow='+f+']');
    await setup('mechanisms');await visible('[data-setup-page=mechanisms]');await shot('mechanisms');
    await setup('setup');assert.match((await download('[data-cfg=virtual-file]')).text,/front_left/);await shot('hubs');
    await setup('configure');await click('[data-ce-family=motor]');
    assert.equal(await page.inputValue('#ce-name-0'),'front_left');await shot('motors');
    const tools=page.getByRole('button',{name:'Robot tools',exact:true});
    assert.equal(await tools.getAttribute('aria-expanded'),'false');
    await tools.press('ArrowDown');
    assert.equal(await tools.getAttribute('aria-expanded'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await tools.getAttribute('aria-expanded'),'false');
    await tools.click();
    await setup('debug');await visible('#cal-debug');await shot('debug');
    for(const tool of ['axon','swyft']){
      await setup(tool);await visible('[data-web-connect='+tool+']');await shot(tool);
    }
    await setup('servotest');await click('[data-st=port][data-v="2"]');await click('#st-preset-high');
    assert.match(await page.innerText('#rs-step-servotest'),/port 2/i);await shot('servo');
    await click('#calibrate-tab');await click('#cal-gate-sim');await click('#cal-robot-chassis');
    await click('[data-fca-rerun=checks]');await visible('[data-fca-detail=checks]');await shot('imu');
    await click('#cal-robot-measurements');await visible('#cal-hardware-tests');await shot('manual');
    await click('#cal-robot-mechanisms');await visible('#cal-mech-pane');await shot('cal-mechanisms');
    await click('#cal-robot-camera');await visible('#cal-camera');await shot('camera');
    await click('#cal-tab-fieldcam');await click('[data-line-view=setup]');await click('[data-fc-src=sim]');
    await visible('[data-fc=find]');await shot('field-camera');
    await click('[data-line-view=tags]');await click('[data-lane-act=simulate]');assert.match(await page.innerText('#cal-line-panel'),/Simulation complete/);await shot('field-tuning');
    await click('#simulate-tab');await click('#sim-tab-field');await shot('field');await click('#sim-field-next');
    await visible('#sim-panel-plan');await page.waitForFunction(()=>document.querySelector('#sim-plan-status').textContent.includes('Route ready'));
    await shot('plan');await click('#sim-tab-run');await page.getByRole('tab',{name:'Code',exact:true}).click();
    await click('[data-program=source]');
    const java='public class Practice {\n    // Day 1\n}\n';
    await page.fill('#sim-source',java);assert.ok(await page.isDisabled('#sim-run'));
    assert.deepEqual(await download('#sim-java-save'),{name:'Practice.java',text:java});await shot('source');
    await click('[data-program=route]');await page.selectOption('#sim-speed','4');await click('#sim-run');
    await page.waitForFunction(()=>/Finished in|Practice is over/.test(document.querySelector('#sim-run-status').textContent));
    await shot('run');await click('#sim-tab-video');await visible('#studio-play');await click('#studio-fwd');await shot('studio');
    await click('[data-sidetab=look]');await shot('overlays');await page.keyboard.press('o');await click('[data-sidetab=export]');
    await page.selectOption('[data-exp=part]','range');await shot('video-export');
    const [video]=await Promise.all([page.waitForEvent('download'),click('#studio-save')]);
    assert.match(video.suggestedFilename(),/\.(mp4|webm)$/);
    const bytes=fs.readFileSync(await video.path());
    assert.ok(bytes.length>1024&&(bytes.toString('ascii',4,8)==='ftyp'||bytes.readUInt32BE()===0x1a45dfa3));
    await click('#export-tab');await click('#export-auto-tab-send');await shot('auto-review');
    await click('[data-at=files]');await click('#sim-export-formats > summary');
    const route=await download('#sim-export-pp');assert.match(route.name,/\.pp$/);assert.ok(route.text.length>50);await shot('auto-files');
    await click('#export-tab-teleop');await click('[data-rt-view=drive]');await shot('driving');
    await click('[data-rt-view=nomech]');await visible('[data-rt=setup]');
    await click('[data-rt-view=code]');await shot('cal-code');
    await click('[data-rt-view=send]');await click('[data-rt=rename]');await page.fill('#rt-name-input','Practice drive');
    await click('[data-rt-go]');await shot('teleop-review');await click('[data-rt=files]');
    await click('[data-rt=copy]');const tele=await download('[data-rt=save]');
    assert.match(tele.text,/Practice drive/);assert.equal(tele.text,await page.evaluate(()=>navigator.clipboard.readText()));
    assert.equal(await page.locator('[data-rt=send],[data-rt-auto],[data-at=send]').count(),0);
    await shot('teleop-files');assert.deepEqual(errors,[]);
    console.log('PASS: Chrome Setup, simulated calibration, field, route, Java draft, run, video controls, route and TeleOp downloads.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
