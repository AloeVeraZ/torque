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
    // Simulate's undo, field, routes and runs, in a browser that has never opened Torque.
    async function simulate(ctx){
      await isolate(ctx,url);page=await ctx.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
      let answer=true,asked='';page.on('dialog',d=>{asked=d.message();void (answer?d.accept():d.dismiss());});
      const read=()=>page.evaluate(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')));
      const route=async()=>{const p=await read();return p.layouts.find(l=>l.id===p.active);};
      const until=async(what,test)=>{for(let i=0;i<80;i++){const v=await test();if(v)return v;await page.waitForTimeout(250);}assert.fail(what);};
      const says=(s,re)=>until(`${s} never said ${re}`,async()=>re.test(await page.textContent(s)));
      const on=s=>until(s+' stayed off',()=>page.locator(s).isEnabled());
      const planned=()=>until('the route was not planned',async()=>(await route()).route);
      const at=(x,y)=>page.evaluate(([x,y])=>{const g=document.querySelector('#simulation-field'),h=+document.querySelector('.field-floor').getAttribute('height');
        const q=new DOMPoint(x,h-y).matrixTransform(g.getScreenCTM());return [q.x,q.y];},[x,y]);
      const pins=l=>JSON.stringify([l.start,l.pins.map(p=>[p.x,p.y])]);
      // Export plans the route itself, before Simulate was ever opened, and again when another route is picked.
      await page.goto(url);await click('#web-browser-store');await click('#export-tab');await click('#export-auto-tab-files');await on('#export-auto-files [data-at=save]');
      await page.selectOption('#at-route-pick',{label:'IMU turn test'});await says('#export-auto-files',/IMU turn test[^]*36\.11|36\.11[^]*IMU turn test/);await on('#export-auto-files [data-at=save]');
      // The demo's own route: its line and the Field tab say it is fixed.
      await click('#simulate-tab');await click('#sim-tab-plan');await says('#field-help',/^This route cannot be changed\. Press New route/);
      await click('#sim-tab-field');assert.equal(await page.textContent('#field-help'),'');assert.match(await page.innerText('#sim-field-fixed'),/belongs to the demo/);assert.equal(await page.locator('#sim-field-fixed').evaluate(e=>!!e.closest('[inert]')),false);await shot('demo-field');
      // Play above the field is the same button as the one beside Run.
      await click('#sim-tab-run');await on('#sim-play');assert.equal(await page.textContent('#sim-play'),'Play');await click('#sim-play');await says('#sim-play',/^Pause$/);
      assert.equal(await page.getAttribute('#sim-pause','aria-label'),'Pause');await click('#sim-play');await says('#sim-play',/^Play$/);
      // Undo on Run & review leaves the robot in Setup alone.
      await click('#robot-setup-tab');await click('#setup-view [data-flow=robot]');await page.fill('#sim-mass','31');await page.keyboard.press('Tab');await until('the weight was not saved',async()=>(await read()).robot.massLb===31);
      await click('#simulate-tab');await click('#sim-tab-plan');await click('#sim-demo-new-route');await page.getByLabel('Route name',{exact:true}).fill('Left side');await page.keyboard.press('Enter');
      await click('#sim-add-path');await planned();assert.equal(await page.locator('#sim-field-fixed').evaluate(e=>e.hidden),true);
      await click('#sim-tab-run');await page.keyboard.press('Control+z');await page.waitForTimeout(600);assert.equal((await read()).robot.massLb,31);
      // Undo brings the alliance back with the route.
      const red=pins(await route());await click('#sim-tab-field');await click('[data-alliance=blue]');await until('blue',async()=>(await route()).alliance==='blue');assert.notEqual(pins(await route()),red);
      await click('#sim-tab-plan');await page.keyboard.press('Control+z');await until('undo left the alliance on Blue',async()=>(await route()).alliance==='red');assert.equal(pins(await route()),red);
      assert.equal(await page.getAttribute('[data-alliance=red]','aria-pressed'),'true');assert.doesNotMatch(await page.textContent('#sim-alliance-note'),/^Moved/);
      await page.keyboard.press('Control+Shift+z');await until('redo',async()=>(await route()).alliance==='blue');await page.keyboard.press('Control+z');await until('undo again',async()=>(await route()).alliance==='red');await planned();
      // A clone has a Driver Station name of its own, and the pop-up refuses the first route's.
      await click('#export-tab');await click('#export-auto-tab-send');await click('[data-at=rename]');await page.fill('#at-name-input','My auto');await click('[data-at-go]');await until('named',async()=>(await route()).autoName==='My auto');
      // Renaming the route keeps the file that name is in, or the robot would list "My auto" twice.
      await click('#simulate-tab');const cls=(await route()).className,rename=async to=>{await click('#sim-active-path>button');await click('[data-path-act=rename]');await page.getByLabel('Route name',{exact:true}).fill(to);await page.keyboard.press('Enter');await until('not renamed',async()=>(await route()).name===to);};
      await rename('Left start');assert.equal((await route()).className,cls);await rename('Left side');
      await click('#sim-active-path>button');await click('[data-path-act=clone]');await page.getByLabel('Route name',{exact:true}).press('Enter');await until('no clone',async()=>(await route()).name==='Left side copy');assert.equal((await route()).autoName,undefined);await planned();
      await click('#export-tab');await click('[data-at=rename]');await page.fill('#at-name-input','My auto');await click('[data-at-go]');assert.match(await page.locator('#at-name-input').evaluate(i=>i.validationMessage),/“Left side” already has this name/);
      await page.locator('dialog.at-name[open] button[value=no]').click();await page.locator('dialog.at-name').waitFor({state:'hidden'});assert.equal((await route()).autoName,undefined);
      await click('#export-tab-teleop');await click('[data-rt-view=send]');await click('[data-rt=rename]');await page.fill('#rt-name-input','My auto');await click('[data-rt-go]');
      assert.match(await page.locator('#rt-name-input').evaluate(i=>i.validationMessage),/“Left side” already has this name/);await page.fill('#rt-name-input','Our drive');await click('[data-rt-go]');await until('TeleOp not named',async()=>(await read()).calibration.teleop?.name==='Our drive');
      // Optimize pressed right after an edit it cannot improve leaves the route planned.
      await click('#simulate-tab');await click('#sim-tab-plan');await page.locator('#sim-optimize').evaluate(b=>{const d=b.closest('details');if(d)d.open=true;});
      const box=axis=>page.locator(`input[id^=path-${axis}-]:not([type=range])`).last();await click('#sim-add-path');await page.waitForTimeout(2500);await says('#sim-plan-status',/^Route ready/);
      await box('y').fill('60');await box('y').press('Tab');await box('x').fill('91');await click('#sim-optimize');await says('#sim-plan-status',/whatever its shape/);await planned();assert.match(await page.textContent('#sim-plan-status'),/whatever its shape/);
      // The field changes under a route that keeps its name; its obstacles go only after a yes.
      await click('#sim-tab-field');await page.selectOption('#sim-field','empty');await until('empty',async()=>(await route()).field==='empty');assert.equal((await route()).name,'Left side copy');
      await click('#sim-tab-plan');await click('#sim-step-zones');await click('[data-tool=rect]');
      const [a,b]=[await at(60,100),await at(75,115)];await page.mouse.move(...a);await page.mouse.down();await page.mouse.move(...b,{steps:4});await page.mouse.up();await until('no obstacle',async()=>(await route()).zones.length===1);
      await click('#sim-tab-field');answer=false;await page.selectOption('#sim-field','biobuzz');assert.match(asked,/obstacle you drew on this route will be removed/);assert.equal(await page.inputValue('#sim-field'),'empty');assert.equal((await route()).zones.length,1);
      answer=true;await page.selectOption('#sim-field','biobuzz');await until('biobuzz',async()=>(await route()).field==='biobuzz');assert.equal((await route()).name,'Left side copy');
      // So does a size the student set, with no obstacle drawn.
      await page.selectOption('#sim-field','empty');await until('empty again',async()=>(await route()).field==='empty');await page.fill('#sim-field-height','180');await page.locator('#sim-field-height').press('Tab');await until('no size',async()=>(await route()).height===180);
      answer=false;await page.selectOption('#sim-field','biobuzz');assert.match(asked,/BIOBUZZ\? It has a size of its own, so the size you set \(144 × 180 in\) will be removed\.$/);assert.equal((await route()).height,180);
      answer=true;await page.selectOption('#sim-field','biobuzz');await until('biobuzz again',async()=>(await route()).field==='biobuzz');
      // TeleOp with no controller says what to press, and the message goes once there is one.
      await click('#sim-tab-run');await click('[data-practice=teleop]');await click('#sim-run');await says('#sim-run-status',/^Nothing is set up as Controller 1/);await says('#sim-practice-phase',/Press Set up input at the top/);
      await shot('teleop-no-controller');await page.evaluate(()=>window.deck.controllerSource('keyboard',1));await says('#sim-run-status',/^TeleOp practice started/);await click('#sim-stop');await page.evaluate(()=>window.deck.controllerSource('controller',1));
      // A full match has the same message once its TeleOp starts.
      await page.locator('#sim-auto-seconds').evaluate(e=>{e.value='1';e.dispatchEvent(new Event('change'));});await page.locator('#sim-transition-seconds').evaluate(e=>{e.value='0';e.dispatchEvent(new Event('change'));});
      await click('[data-practice=match]');await click('#sim-run');await says('#sim-practice-phase',/Press Set up input at the top/);await says('#sim-run-status',/^Nothing is set up as Controller 1/);await click('#sim-stop');
      // A new robot: the banner says why it cannot run, cannot be closed, and leads to the step that fixes it.
      await click('#robot-setup-tab');await click('#sim-setup-new');await page.keyboard.press('Enter');await click('#simulate-tab');await says('#sim-reliable',/^This robot cannot run yet\. Import CAD or confirm the measurements in Setup → Robot\./);
      assert.equal(await page.locator('.sim-reliable-close').isVisible(),false);await shot('held');await page.locator('#sim-reliable').getByRole('button',{name:'Go to Setup'}).click();
      await click('#sim-use-measurements');await click('#simulate-tab');await says('#sim-reliable',/^This simulation uses estimates/);assert.equal(await page.locator('#sim-tab-run').isEnabled(),true);
      assert.deepEqual(errors,[]);
    }
    await page.goto(url);await click('#web-browser-store');await click('#robot-setup-tab');
    const setup=f=>click('#setup-view [data-flow='+f+']');
    await visible('#sim-save');await setup('robot');await shot('robot');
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
    await visible('#sim-code-lines');await shot('code');
    await page.selectOption('#sim-speed','4');await click('#sim-run');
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
    await click('[data-rt-go]');await shot('teleop-review');assert.equal(await page.locator('[data-rt=send]').isDisabled(),true);await click('#export-teleop-tab-files');
    await click('[data-rt=copy]');const tele=await download('[data-rt=save]');
    assert.match(tele.text,/Practice drive/);assert.equal(tele.text,await page.evaluate(()=>navigator.clipboard.readText()));
    assert.equal(await page.locator('#export-teleop-files [data-rt=send],#export-teleop-files [data-rt-auto]').count(),0);
    await shot('teleop-files');assert.deepEqual(errors,[]);await ctx.close();
    await simulate(await browser.newContext({viewport:{width:1366,height:660}}));
    console.log('PASS: Chrome Setup, simulated calibration, field, route, Code, run, video controls, route and TeleOp downloads.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
