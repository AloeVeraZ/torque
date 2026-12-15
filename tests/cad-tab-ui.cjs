'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Robot in the real app, on the first run's Test setup (a generated robot attached like a CAD import):
//  A. step 1 is Robot, with its CAD, and fits one screen: Import CAD and Remove model side by side, the model, which side is which, then the
//     chassis hitbox (length, width, height, mass) above the robot's parts; only the parts list scrolls;
//  B. wheels, power and driving style are on the Chassis card in Mechanisms, and work there;
//  C. the Starter Mecanum kit, whose Mechanisms step is closed, keeps them beside its size.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/cad-tab-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/cad-tab');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-cad-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size').textContent),null,{timeout:90000});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    // A. One screen. The robot's pages are Setup's steps now: Robot (its CAD) first, then Mechanisms, Hubs and Configure.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    assert.deepEqual(await page.$$eval('#setup-view .setup-flow .flow-group:not(.flow-tools) [data-flow]:not([hidden])',l=>l.map(b=>b.textContent)),['1Robot','2Mechanisms','3Hubs','4Configure'],'Robot, with its CAD, is step 1');
    await page.click('#sim-setup-step-robot');await page.waitForTimeout(500);
    const fits=async(height,label)=>{await page.setViewportSize({width:1280,height});await page.waitForTimeout(300);
      const r=await page.evaluate(()=>{const box=s=>{const e=document.querySelector(s);if(!e||e.hidden||e.closest('[hidden]'))return null;const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,h:b.height};};
        return {doc:document.documentElement.scrollHeight,win:innerHeight,open:box('#sim-model-open'),remove:box('#sim-model-remove'),view:box('#sim-model-preview'),front:box('#sim-model-front'),bottom:box('#sim-model-bottom'),length:box('#sim-length'),mass:box('#sim-mass'),parts:box('#sim-parts'),list:box('#sim-part-list'),next:box('[data-setup-page=robot] .sim-setup-nav .primary')};});
      assert.ok(r.doc<=r.win,`${label}: the page does not scroll (${r.doc} > ${r.win})`);
      for(const k of ['open','remove','view','front','bottom','length','mass','next'])assert.ok(r[k]&&r[k].top>=0&&r[k].bottom<=r.win,`${label}: ${k} in view ${JSON.stringify(r[k])}`);
      assert.ok(r.remove.left>r.open.right&&r.remove.left-r.open.right<24&&Math.abs(r.remove.top-r.open.top)<2,'Remove model is beside Import CAD');
      assert.ok(Math.abs(r.front.top-r.bottom.top)<2,'the six sides fit one row');assert.ok(r.view.h>=(height<700?140:250),`${label}: the model has room: ${r.view.h}`);
      assert.ok(r.length.bottom<r.parts.top,'the hitbox is above the parts');assert.ok(Math.abs(r.length.top-r.mass.top)<2,'length, width, height and mass in one row');assert.ok(r.list&&r.list.bottom<=r.next.top,'the parts stay above the buttons');return r;};
    await fits(800,'Steam Deck');await page.waitForTimeout(2500);await page.screenshot({path:path.join(out,'cad-800.png')});await fits(1080,'1080p');await fits(660,'short');await page.setViewportSize({width:1280,height:800});
    // Only the fields it should have.
    const specs=await page.locator('.sim-robot-specs input:visible,.sim-robot-specs select:visible').evaluateAll(l=>l.map(e=>e.id));assert.deepEqual(specs,['sim-length','sim-width','sim-height','sim-mass'],'the hitbox is all there is');
    assert.equal(await page.locator('#sim-footprint').textContent(),'','no words under a size that fits');assert.equal(await page.locator('.sim-robot-cad h3:visible').count(),0);
    // A long parts list scrolls by itself.
    await page.setViewportSize({width:1280,height:640});await page.waitForTimeout(300);
    {const list=await page.locator('#sim-part-list').evaluate(e=>{for(let i=0;i<60;i++)e.append(e.firstElementChild.cloneNode(true));e.scrollTop=9999;return {scrolled:e.scrollTop>0,doc:document.documentElement.scrollHeight,win:innerHeight};});assert.ok(list.scrolled,'the parts scroll');assert.ok(list.doc<=list.win,'the page does not');}
    await page.setViewportSize({width:1280,height:800});
    // Choosing a part keeps the screen as it is.
    await page.locator('#sim-part-list button').first().click();await page.waitForSelector('#sim-part-pick:not([hidden])');assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight),'the part’s roles fit');await page.screenshot({path:path.join(out,'cad-part.png')});await page.click('#sim-part-clear');
    // B. Wheels, power and driving style are on the chassis.
    await page.click('#sim-setup-step-mechanisms');await page.waitForTimeout(300);
    // The wheel diameter box shows only for Other: the three mecanum wheel sets are picked by name.
    assert.equal(await page.locator('#mech-drive #sim-wheel-type').isVisible(),true,'the mecanum wheels are picked on the Chassis card');await page.selectOption('#sim-wheel-type','other');
    for(const id of ['sim-rpm','sim-wheel','sim-maxspeed','sim-drive-style'])assert.equal(await page.locator(`#mech-drive #${id}`).isVisible(),true,`${id} is on the Chassis card`);
    await page.fill('#sim-wheel','96');await page.press('#sim-wheel','Tab');await page.fill('#sim-maxspeed','0.6');await page.press('#sim-maxspeed','Tab');await page.selectOption('#sim-drive-style','field');await page.waitForTimeout(200);
    {const p=await project();assert.equal(p.robot.wheelDiameterMm,96);assert.equal(p.tuning.maxPathSpeed,0.6);assert.equal(p.robot.driveStyle,'field');}
    // The chassis asks for no port and no name: those are Setup → Configure's. The typed Wheel RPM stays.
    await page.fill('#sim-rpm','416');await page.press('#sim-rpm','Tab');
    for(const gone of ['[data-wire-model]','[data-wire-ratio]','[data-wire-kind]','[data-wire-port]','[data-wire-assign]','[data-wire-encoder]','[data-wire-chassis-encoder]','code'])assert.equal(await page.locator(`#mech-drive-ports ${gone}`).count(),0,`no ${gone}`);
    assert.match(await page.locator('label[for=sim-maxspeed]').textContent(),/^Default auto chassis motor power · 0–1/);
    // Each wheel is a part of the chassis, a tile under Chassis that opens it alone with where it is.
    await page.click('[data-garage="chassis:frontLeft"]');assert.equal(await page.locator('#sim-rpm').isVisible(),false,'a wheel shows itself, not the chassis settings');
    assert.equal(await page.locator('#mech-drive-ports [data-module="frontLeft"] [data-wheel-pos]').count(),2,'forward and left');
    {const p=await project();assert.equal(p.robot.driveRpm,416,'the wheels keep the RPM typed');}
    await page.click('[data-garage="chassis"]');
    await page.screenshot({path:path.join(out,'chassis.png')});
    const modules=()=>page.$$eval('#mech-drive-ports [data-module]',l=>l.filter(x=>!x.dataset.board&&!/^(pod:|pinpoint|otos)/.test(x.dataset.module)).map(x=>x.dataset.moduleTitle));
    // Kiwi swerve: three modules, each a drive motor with its steering.
    await page.selectOption('#sim-drivetrain','kiwiSwerve');await page.waitForFunction(()=>document.querySelector('#mech-drive-ports').textContent.includes('Front module'),null,{timeout:15000});
    assert.deepEqual(await modules(),['Front module','Back left module','Back right module']);
    await page.click('[data-garage="chassis:front"]');assert.equal(await page.locator('#mech-drive-ports [data-module="front"] select').count(),0,'a module has no port to pick');
    await page.setViewportSize({width:1280,height:1500});await page.evaluate(()=>document.querySelector('#mech-drive-ports').scrollIntoView({block:'center'}));await page.waitForTimeout(300);await page.screenshot({path:path.join(out,'kiwi.png')});await page.setViewportSize({width:1280,height:800});await page.click('[data-garage="chassis"]');
    // A differential module is two drive motors, one module each side.
    await page.selectOption('#sim-drivetrain','diffSwerve2');await page.waitForFunction(()=>document.querySelector('#mech-drive-ports').textContent.includes('Left module'),null,{timeout:15000});assert.deepEqual(await modules(),['Left module','Right module']);
    await page.selectOption('#sim-drivetrain','mecanum');await page.waitForFunction(()=>document.querySelector('#mech-drive-ports').textContent.includes('Front left wheel'),null,{timeout:15000});
    // The chassis picker: Mecanum or Swerve, a swerve's count of modules, its type and whether each module has an encoder on its output shaft.
    assert.deepEqual(await page.$$eval('#sim-drive-family option',l=>l.map(o=>o.textContent)),['Mecanum','Swerve']);
    assert.equal(await page.inputValue('#sim-drive-family'),'mecanum');assert.equal(await page.locator('#sim-drive-count-box').isHidden(),true,'mecanum has four motors, no choice');assert.equal(await page.locator('#sim-drive-type-box').isHidden(),true);assert.equal(await page.locator('#sim-drive-enc-box').isHidden(),true);
    assert.match(await page.textContent('#sim-drive-parts'),/^4 drive motors\.$/);
    await page.selectOption('#sim-drive-family','swerve');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain==='coaxSwerve');
    assert.equal(await page.inputValue('#sim-drive-count'),'4');assert.equal(await page.textContent('#sim-drive-count-label'),'Modules');
    await page.selectOption('#sim-drive-count','3');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain==='kiwiSwerve');
    await page.waitForFunction(()=>document.querySelectorAll('#mech-drive-ports .sim-chassis-module:not([data-module^="pod:"]):not([data-module^=pinpoint]):not([data-module=otos]):not([data-board])').length===3,null,{timeout:15000});assert.match(await page.locator('#mech-drive-ports .sim-chassis-module-head').first().innerText(),/Front module/);
    assert.match(await page.textContent('#sim-drive-parts'),/^3 drive motors, 3 steering servos in continuous mode and 3 absolute encoders on analog ports\.$/);
    // Each module is a part of the chassis: a tile under Chassis that opens it alone, where it is typed or clicked on the model.
    await page.waitForFunction(()=>document.querySelectorAll('#mech-rail .sim-tile-sub[data-garage]').length>=3);
    assert.deepEqual(await page.$$eval('#mech-rail .sim-tile-sub[data-garage]',l=>l.map(b=>b.dataset.garage).filter(k=>/^chassis:/.test(k)&&!/^chassis:(pod:|pinpoint|otos$|expansion|servoHub|spm)/.test(k))),['chassis:front','chassis:backLeft','chassis:backRight','chassis:controller'],'the modules first, then what runs the robot');
    assert.equal(await page.locator('[data-module="front"]').isVisible(),false,'Chassis shows the drivetrain, not each module');
    await page.click('[data-garage="chassis:front"]');assert.equal(await page.locator('[data-module="front"]').isVisible(),true);assert.equal(await page.locator('[data-module="backLeft"]').isVisible(),false);
    await page.fill('[data-wheel-pos="front"][data-wheel-axis="x"]','6');await page.press('[data-wheel-pos="front"][data-wheel-axis="x"]','Tab');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wheelPos?.front?.x===6);
    await page.waitForFunction(()=>/6\.00 in from the middle of the chassis/.test(document.querySelector('[data-module="front"]').textContent));
    // Click it on the model: moving over the model says what a click there would take, before anything is clicked.
    await page.click('[data-wheel-place="front"]');assert.equal(await page.getAttribute('[data-wheel-place="front"]','aria-pressed'),'true');
    {const c=await page.locator('#mech-model-preview canvas').boundingBox();for(let i=0;i<12;i++)await page.mouse.move(c.x+c.width*(.3+i*.04),c.y+c.height*(.4+i*.02),{steps:2});await page.mouse.move(c.x+c.width*.43,c.y+c.height*.42,{steps:3});}
    await page.waitForFunction(()=>/click to (take|place it here)/.test(document.querySelector('#mech-model-help').textContent));
    await page.keyboard.press('Escape');
    // Find all the wheels in the CAD is on Chassis itself, under Wheel RPM.
    await page.click('[data-garage="chassis"]');await page.click('#mech-wheels-find [data-wheels-find]');await page.waitForFunction(()=>/Import the robot’s CAD first|No drive wheels were found in the CAD|Found \d+ wheel/.test(document.querySelector('#mech-wheels-find [data-wheels-said]').textContent));// Without an encoder on each module's output shaft the steering servos go to set positions; with one, they turn on.
    await page.uncheck('#sim-drive-enc');await page.waitForFunction(()=>/^3 drive motors and 3 steering servos that go to set positions\.$/.test(document.querySelector('#sim-drive-parts').textContent));
    await page.check('#sim-drive-enc');await page.waitForFunction(()=>/3 steering servos in continuous mode/.test(document.querySelector('#sim-drive-parts').textContent));
    assert.equal((await project()).robot.drivetrain,'kiwiSwerve');
    await page.selectOption('#sim-drive-family','mecanum');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain==='mecanum');
    // An impossible value there stops the steps after it, not the ones before.
    await page.fill('#sim-rpm','');await page.waitForTimeout(200);assert.equal(await page.locator('[data-setup-page=mechanisms] .sim-setup-nav .primary').isDisabled(),true);assert.equal(await page.locator('#sim-setup-step-robot').isDisabled(),false);await page.fill('#sim-rpm','312');await page.press('#sim-rpm','Tab');await page.waitForTimeout(200);assert.equal(await page.locator('[data-setup-page=mechanisms] .sim-setup-nav .primary').isDisabled(),false);
    // What runs the robot is not a step: it is picked once, in Setup → Robot (Control Hub or another robot), and Chassis's tile for it holds that one's own settings.
    assert.equal(await page.locator('#sim-setup-step-controller').isVisible(),false,'no Robot controller step');assert.equal(await page.locator(`${'[data-setup-page=mechanisms] .sim-setup-nav .primary'}`).textContent(),'Start path planning');
    for(const gone of ['#sim-wiring-open','#sim-wiring-dialog'])assert.equal(await page.locator(gone).count(),0,`${gone} is gone`);assert.equal(await page.locator('#mech-controller [data-wire-model],#mech-controller [data-wire-ratio]').count(),0);
    await page.click('[data-garage="chassis:controller"]');await page.waitForTimeout(250);assert.equal(await page.locator('#mech-controller [data-controller]:visible').count(),0,'not picked again here');assert.equal(await page.locator('#mech-controller #sim-ctl-sensors').isVisible(),false,'position sensing is + Add to Chassis');
    await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(250);await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis:controller"]');await page.waitForTimeout(250);assert.equal(await page.locator('[data-garage="chassis:controller"] b').textContent(),'Control Hub','the tile is what was picked');assert.equal(await page.locator('#mech-controller-imu #sense-face-imu-a').isVisible(),true,'how the hub is mounted');await page.screenshot({path:path.join(out,'controller.png')});
    // Remove model: the drop zone takes its place, and it is still one screen.
    await page.click('#sim-setup-step-robot');await page.waitForTimeout(200);// Remove model asks first: No and Escape keep the CAD; only Yes takes it off the setup.
    {const has=()=>page.evaluate(()=>!!JSON.parse(localStorage.getItem('deck-simulation-project-v2')).model);assert.equal(await has(),true);
      await page.click('#sim-model-remove');assert.equal(await page.locator('#sim-remove-confirm').evaluate(d=>d.open),true,'it asks first');assert.match(await page.textContent('#sim-remove-confirm-title'),/Remove this robot’s CAD\?/);
      await page.click('#sim-remove-no');await page.waitForTimeout(400);assert.equal(await has(),true,'No keeps the CAD');
      await page.click('#sim-model-remove');await page.keyboard.press('Escape');await page.waitForTimeout(400);assert.equal(await has(),true,'Escape keeps the CAD');
      await page.click('#sim-model-remove');await page.click('#sim-remove-yes');}
    await page.waitForFunction(()=>document.querySelector('#sim-model-box').hidden);
    {const r=await page.evaluate(()=>({doc:document.documentElement.scrollHeight,win:innerHeight,remove:document.querySelector('#sim-model-remove').hidden,drop:document.querySelector('#sim-model-drop').getBoundingClientRect().height,dimensions:document.querySelector('#sim-length').getBoundingClientRect().height,parts:document.querySelector('#sim-parts').hidden}));assert.equal(r.remove,true,'nothing to remove');assert.ok(r.doc<=r.win,'one screen');assert.ok(r.drop>=44&&r.dimensions>0,'the drop target and inline dimensions are available with no CAD');assert.equal(r.parts,true);}
    await page.screenshot({path:path.join(out,'cad-empty.png')});
    // C. The kit: no CAD and no Mechanisms step, so wheels and power stay beside its size.
    await page.click('#sim-setup');const all=await page.locator('.sim-setup-option').evaluateAll(l=>l.map(o=>[o.dataset.setupId,o.textContent]));const kit=all.find(o=>/Starter Mecanum/.test(o[1]));
    await page.locator(`.sim-setup-option[data-setup-id="${kit[0]}"]`).click();await page.waitForFunction(i=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId===i,kit[0]);await page.waitForTimeout(300);
    assert.equal(await page.locator('#sim-setup-step-robot').textContent(),'1Robot');await page.click('#sim-setup-step-robot');await page.waitForTimeout(300);
    for(const id of ['sim-length','sim-mass'])assert.equal(await page.locator(`[data-setup-page=robot] #${id}`).isVisible(),true,`${id} on the kit`);
    await page.screenshot({path:path.join(out,'kit.png')});
    // It is set up on Mechanisms like any robot (no Chassis step of its own): its wheels, power and ports in Chassis there, and they work.
    assert.equal(await page.locator('#sim-setup-step-controller').isVisible(),false,'no kit-only Chassis step');await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');await page.waitForTimeout(300);
    for(const id of ['sim-rpm','sim-wheel-type'])assert.equal(await page.locator(`[data-setup-page=mechanisms] #${id}`).isVisible(),true,`${id} in Chassis`);
    // Its three wheel sets: one brings its diameter and the kit's size over those wheels, and the diameter box shows only for Other.
    // No Done button follows a number box: a typed number saves by itself.
    assert.deepEqual(await page.$$eval('#sim-wheel-type option',l=>l.map(o=>o.value)),['96','104','140','other']);
    if((await project()).robot.appearance==='strafer'){
      await page.selectOption('#sim-wheel-type','104');await page.waitForTimeout(300);await page.selectOption('#sim-wheel-type','140');await page.waitForTimeout(300);{const r=(await project()).robot;assert.equal(r.wheelDiameterMm,140);assert.equal(r.length,18.74);assert.equal(r.width,18.19);assert.equal(r.wheelPos.frontLeft.x,6.614,'the axles stay where they are');}
      assert.equal(await page.locator('#sim-wheel').isVisible(),false,'a named wheel set needs no diameter');
      await page.selectOption('#sim-wheel-type','104');await page.waitForTimeout(300);{const r=(await project()).robot;assert.equal(r.wheelDiameterMm,104);assert.equal(r.length,17.32);}}
    await page.selectOption('#sim-wheel-type','other');assert.equal(await page.locator('#sim-wheel').isVisible(),true,'Other asks for the diameter');
    await page.fill('#sim-wheel','');await page.locator('#sim-wheel').pressSequentially('75');await page.waitForTimeout(1500);assert.equal((await project()).robot.wheelDiameterMm,75,'a typed number saves by itself');
    assert.equal(await page.locator('.number-entry-done').count(),0,'no Done button');await page.selectOption('#sim-wheel-type','104');await page.waitForTimeout(300);
    await page.click('[data-garage="chassis:frontLeft"]');await page.waitForTimeout(300);assert.equal(await page.locator('[data-setup-page=mechanisms] #mech-drive-ports').isVisible(),true,'the kit places its wheels');assert.equal(await page.locator('#mech-drive-ports [data-module="frontLeft"] select').count(),0,'its ports are Setup → Configure’s');await page.screenshot({path:path.join(out,'kit-controller.png')});
    // Back on a team's robot they return to the chassis.
    const team=all.find(o=>!o[0].startsWith('preset:'));await page.click('#sim-setup');await page.locator(`.sim-setup-option[data-setup-id="${team[0]}"]`).click();await page.waitForFunction(i=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId===i,team[0]);await page.waitForTimeout(300);assert.equal(await page.locator('#mech-drive #sim-rpm').count(),1);assert.equal(await page.locator('#mech-drive #mech-drive-ports').count(),1,'the wheels come back too');
    assert.deepEqual(errors,[]);console.log('CAD tab: all passed');
  }finally{await app.close().catch(()=>{});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,1500));process.exit(1);});
