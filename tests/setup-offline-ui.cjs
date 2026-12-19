'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup with no robot plugged in, in the real app: everything in Setup is editable offline (only Calibrate needs the robot).
//  A. The Starter Mecanum demo is set up on the same Mechanisms page as any robot: Your robot lists Chassis, the Control Hub,
//     each wheel and the Pinpoint, with + Add to Chassis; motors, encoders and the Pinpoint are all on to start with.
//  B. Setup has no "Simulated robot" banner (Calibrate keeps it).
//  C. Right-click the odometry tile → Delete odometry takes it off; Ctrl+Z (⌘Z) puts it back and Ctrl+Shift+Z takes it off again.
//  D. A new hitbox size leaves the kit's Pinpoint pods where its CAD has them; Reset puts typed ones back there.
//  E. + Add to Chassis → Odometry → three odometry pods works with no Control Hub.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/setup-offline-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/setup-offline');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-offline-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const loc=()=>project().then(p=>p.sensors.localization);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-robot');
    const debug=page.locator('#rs-tool-debug');
    const firstRobotSection=()=>page.locator('.sim-robot-layout').evaluate(layout=>layout.firstElementChild.className);
    assert.equal(await firstRobotSection(),'sim-robot-specs');
    assert.equal(await page.getByRole('button',{name:'Robot tools'}).count(),0,'no Robot tools button');
    assert.deepEqual(await page.locator('#setup-tools button:visible').allTextContents(),['Debug','Axon Programmer','SWYFT Programmer','Servo Test'],'the tools show without a click');
    await page.locator('#setup-tools [data-flow=axon]').click();assert.ok(await page.locator('#rs-step-axon').isVisible());assert.equal(await debug.isVisible(),true);
    await page.click('#sim-setup-step-robot');
    await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id="preset:startermecanum"]').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');await page.waitForTimeout(1500);
    // A. The same steps and the same Your robot list as a new robot.
    const mainSteps=page.locator('#setup-view .setup-flow .flow-group:not(.flow-tools) > [data-flow]:visible');
    assert.deepEqual(await mainSteps.allTextContents(),['1Connect','2Robot','3Mechanisms','4Hubs','5Configure'],'no kit-only Chassis step');
    await page.click('#sim-setup-step-mechanisms');await page.waitForSelector('[data-garage="chassis:controller"]');
    const next=page.locator('[data-setup-page=mechanisms] .sim-setup-nav .primary');
    assert.equal(await next.getAttribute('data-setup-go'),'plan','without a connected Hub, Mechanisms leads to path planning');
    const tiles=await page.$$eval('#mech-rail [data-garage],#mech-rail [data-garage-add]',l=>l.map(b=>b.dataset.garage||'+'+b.dataset.garageAdd));
    for(const t of ['chassis','chassis:controller','chassis:frontLeft','chassis:frontRight','chassis:backLeft','chassis:backRight','chassis:pinpoint','+chassis'])assert.ok(tiles.includes(t),`${t} in ${tiles}`);
    assert.equal(await loc(),'fused','the Pinpoint is on');
    await page.click('[data-garage="chassis:frontLeft"]');await page.waitForTimeout(300);
    assert.equal(await page.locator('#mech-drive-ports [data-wire-encoder]').count(),0,'its encoder tick is in Configure');
    // B. Setup needs no robot plugged in, so no step of it says anything about a missing one (only Calibrate does).
    for(const step of ['mechanisms','setup','configure']){await page.click(`#setup-view .setup-flow [data-flow="${step}"]`);await page.waitForTimeout(300);
      assert.equal(await page.locator('#setup-view [data-sample-banner]:visible').count(),0,`${step} has no visible simulated-robot notice`);
      assert.doesNotMatch(await page.locator('#setup-view').innerText(),/Simulated robot|No Control Hub is connected/,`${step} says nothing about a missing robot`);}
    await page.click('#setup-view .setup-flow [data-flow="mechanisms"]');await page.waitForTimeout(300);await page.click('[data-garage="chassis:frontLeft"]');await page.waitForTimeout(300);
    await page.screenshot({path:path.join(out,'demo-mechanisms.png')});
    // C. Delete odometry, then undo and redo it.
    await page.click('[data-garage="chassis:pinpoint"]',{button:'right'});await page.waitForSelector('#mech-tile-menu:not([hidden]) [data-tile-act=delete]');
    assert.equal((await page.textContent('#mech-tile-menu [data-tile-act=delete]')).trim(),'Delete odometry');
    await page.click('#mech-tile-menu [data-tile-act=delete]');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='encoders');
    assert.equal(await page.locator('[data-garage="chassis:pinpoint"]').count(),0,'its tile is gone');
    await page.locator('body').click({position:{x:5,y:5}});const mod=process.platform==='darwin'?'Meta':'Control';
    await page.keyboard.press(`${mod}+z`);if(process.env.DEBUG_UNDO){await page.waitForTimeout(800);console.log(await page.evaluate(()=>({act:document.activeElement?.tagName+'#'+document.activeElement?.id,status:document.querySelector('#mech-list-status')?.textContent,loc:JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization})));}await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='fused');
    await page.waitForSelector('[data-garage="chassis:pinpoint"]');
    await page.keyboard.press(`${mod}+Shift+z`);await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='encoders');
    await page.keyboard.press(`${mod}+z`);await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='fused');
    // D. A new hitbox size changes the hitbox only: the kit's Pinpoint pods keep the offsets its CAD has them at, offsets the
    //    team typed stay as typed, and Reset puts them back where the kit has them at any size.
    {const kit=await page.evaluate(()=>window.DeckMechanisms.PRESETS.startermecanum.robot.odometry.pinpoint),want=[kit.xOffset,kit.yOffset];
      const pods=async()=>{const o=(await project()).robot.odometry.pinpoint;return [o.xOffset,o.yOffset];};
      const width=async w=>{await page.click('#sim-setup-step-robot');
        await page.fill('#sim-width',String(w));await page.press('#sim-width','Tab');await page.waitForFunction(w=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.width===w,w);};
      assert.deepEqual(await pods(),want,'the demo starts with the kit’s pods');
      for(const w of [24,12]){await width(w);assert.deepEqual(await pods(),want,`at ${w} in wide the pods stay where the kit has them`);}
      // Pod 1 is the X pod: its numbers are on its own item, under the Pinpoint.
      const pod='#mech-drive-ports [data-module="pinpoint:x"] [data-pinpoint-pos="xOffset"]';
      await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis:pinpoint:x"]');await page.waitForSelector(pod);
      await page.fill(pod,'-5');await page.press(pod,'Tab');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.odometry.pinpoint.xOffset===-5);
      await width(20);assert.deepEqual(await pods(),[-5,kit.yOffset],'a typed pod stays as typed when the size changes');
      await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis:pinpoint:x"]');await page.click('#mech-drive-ports [data-module="pinpoint:x"] [data-sense-reset="pod:pinpoint:x"]');
      await page.waitForFunction(x=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.odometry.pinpoint.xOffset===x,kit.xOffset);
      assert.deepEqual(await pods(),want,'Reset puts them back where the kit has them, at 20 in wide');}
    // E. Only the position sensor choices on the mecanum picker.
    await page.click('[data-garage-add="chassis"]');await page.click('[data-add-kind="odometry"]');
    const dialog=page.locator('#mech-add-chassis'),choices=dialog.locator('[data-sensor-card]');
    assert.deepEqual(await choices.evaluateAll(cards=>cards.map(button=>button.dataset.sensorCard)),['fused','odometry3','optical']);
    assert.equal(await dialog.locator('[data-imu-card], [data-kit-sense]').count(),0,'no mixed motor or IMU choices');
    assert.equal(await dialog.locator('[data-sensor-card="fused"]').getAttribute('aria-pressed'),'true');
    await page.screenshot({path:path.join(out,'mecanum-odometry-picker.png')});
    await dialog.locator('[data-sensor-card="odometry3"]').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='odometry3');await page.click('#mech-add-chassis [data-dialog-done]');
    await page.waitForSelector('[data-garage^="chassis:pod"]');await page.screenshot({path:path.join(out,'three-pods.png')});
    // A saved two-pod setup still opens both installed pods and their settings.
    await page.evaluate(()=>{
      const mode=document.querySelector('#sim-localization');
      mode.value='odometry';
      mode.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='odometry');
    await page.reload();
    await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-mechanisms'));
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-mechanisms');
    await page.waitForSelector('[data-garage="chassis:pod:par"]');
    assert.deepEqual(await page.locator('[data-garage^="chassis:pod:"]').evaluateAll(tiles=>tiles.map(b=>b.dataset.garage)),['chassis:pod:par','chassis:pod:perp']);
    await page.click('[data-garage-add="chassis"]');await page.click('[data-add-kind="odometry"]');
    assert.match(await dialog.locator('[data-add-installed]').innerText(),/Two odometry pods are already installed/);
    await dialog.getByRole('button',{name:'Close'}).click();
    assert.equal(await loc(),'odometry');
    await page.click('#mech-rail [data-garage="chassis"]');
    assert.equal(await page.locator('#sim-drive-family').isDisabled(),true);
    // The demo's drivetrain is changed in a copy: Swerve with 3 modules, picked from the Drivetrain list's photos.
    assert.match(await page.getAttribute('#sim-drive-family','title'),/Change drivetrain in a copy/,'the disabled list says why');
    await page.getByRole('button',{name:'Change drivetrain in a copy'}).click();
    const copyName=page.getByRole('textbox',{name:'Setup name'});await copyName.fill('Team swerve');await copyName.press('Enter');
    await page.click('#sim-drive-family');await page.locator('.ce-menu [data-pick="swerve"]').click();
    await page.selectOption('#sim-drive-count','3');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain==='kiwiSwerve');
    const copied=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    assert.equal(copied.setupName,'Team swerve');assert.equal(copied.robotPreset,null);
    assert.equal(copied.setups.find(s=>s.id==='preset:startermecanum').data.robot.drivetrain,'mecanum');
    // A swerve opens again after a reload, as it was saved.
    await page.reload();await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-mechanisms'));
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-mechanisms');await page.click('#mech-rail [data-garage="chassis"]');
    await page.waitForSelector('#mech-model-preview canvas');assert.equal((await project()).setupName,'Team swerve');
    assert.equal(await page.inputValue('#sim-drive-family'),'swerve');assert.equal(await page.inputValue('#sim-drive-count'),'3');assert.equal(await page.inputValue('#sim-drive-type'),'coaxial');
    // F. Setup → Connect is step 1: with no robot it says so, Next goes on to Robot, a new robot opens on it, and a robot left on
    //    Mechanisms opens there again.
    const here=()=>page.evaluate(()=>document.querySelector('#setup-view .setup-flow [data-here]')?.dataset.flow);
    await page.evaluate(()=>{const k='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(k));for(const o of [p,p.setups.find(s=>s.id===p.setupId).data]){o.controllerSet=false;if(o.calibration)delete o.calibration.hub;if(o.robot?.wiring)o.robot.wiring.devices={};}localStorage.setItem(k,JSON.stringify(p));});
    await page.reload();await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-connect'));
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    assert.equal((await project()).controllerSet,false,'no controller picked yet');
    await page.click('#sim-setup-step-connect');assert.equal(await here(),'connect');
    assert.match(await page.textContent('#rs-conn-status'),/^Not connected\. Torque works without a robot/);
    assert.notEqual(await page.getAttribute('#sim-setup-step-connect','data-state'),'done','not connected, so not marked done');
    assert.equal(await page.locator('#rs-conn-wifi').isVisible(),true);assert.equal(await page.locator('#rs-conn-mm').isVisible(),true);
    assert.equal(await page.locator('#setup-view #other-connection, #setup-view [data-setup-connect=other]').count(),0,'no Other connection in Setup');
    await page.screenshot({path:path.join(out,'connect.png')});
    assert.equal(await page.textContent('[data-setup-page=connect] .sim-setup-nav .primary'),'Next: Robot','Next names the step as the step bar does');
    assert.match(await page.textContent('#rs-conn-status'),/without a robot\. Connect one to read its hubs and drive it\.$/);
    await page.click('[data-setup-page=connect] .sim-setup-nav .primary');assert.equal(await here(),'robot','Next goes on to Robot');
    // Back from Robot to Connect picks no controller; going on past Robot, even straight from Connect, keeps the one shown.
    assert.equal(await page.evaluate(()=>document.querySelector('[data-setup-page=connect] .sim-setup-nav .secondary').hidden),true,'Connect is the first step, so it has no Back');
    await page.click('[data-setup-page=robot] .sim-setup-nav .secondary');assert.equal(await here(),'connect','Robot’s Back goes to Connect');assert.equal((await project()).controllerSet,false,'Back to Connect picks no controller');
    await page.click('#sim-setup-step-mechanisms');assert.equal((await project()).controllerSet,true,'Connect to Mechanisms keeps the controller shown');
    const reopen=async step=>{await page.evaluate(step=>{const k='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(k));for(const o of [p,p.setups.find(s=>s.id===p.setupId).data]){o.setupDone=false;if(step)o.setupStep=step;else delete o.setupStep;}localStorage.setItem(k,JSON.stringify(p));},step);
      await page.reload();await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-connect'));
      await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.waitForTimeout(300);return here();};
    assert.equal(await reopen(null),'connect','a new robot starts at Connect');
    const got=await reopen('mechanisms');
    assert.equal(got,'mechanisms','a robot left on Mechanisms opens there again');
    // G. The link that worked is kept with each Setup robot, through a reload and a switch to another robot and back.
    const swerveId=(await project()).setupId,pick=async id=>{await page.click('#sim-setup');await page.locator(`.sim-setup-option[data-setup-id="${id}"]`).click();await page.waitForFunction(id=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId===id,id);await page.waitForTimeout(500);};
    await page.evaluate(()=>simulation.linked({via:'mm',address:'10.42.0.1'}));
    assert.match(await page.textContent('#rs-conn-status'),/^Connected to the MotionModule at 10\.42\.0\.1\./);
    assert.match(await page.textContent('#rs-conn-kind'),/Setup → Robot → Robot controller/,'a MotionModule on a Control Hub robot says where to change it');
    assert.equal(await page.getAttribute('#sim-setup-step-connect','data-state'),'done');
    assert.notDeepEqual((await project()).link,{via:'mm',address:'10.42.0.1'},'a MotionModule is not kept with a Control Hub robot');
    await page.evaluate(()=>simulation.linked({via:'wifi'}));
    await page.reload();await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-connect'));
    assert.deepEqual((await project()).link,{via:'wifi'},'kept through a reload');
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await pick('preset:startermecanum');assert.equal(await page.evaluate(()=>simulation.link()),null,'the other robot has none');
    await page.evaluate(()=>simulation.linked({via:'usb'}));
    await pick(swerveId);assert.deepEqual(await page.evaluate(()=>simulation.link()),{via:'wifi'});
    await pick('preset:startermecanum');assert.deepEqual(await page.evaluate(()=>simulation.link()),{via:'usb'});
    assert.deepEqual(errors,[]);console.log('setup offline UI: all passed');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
