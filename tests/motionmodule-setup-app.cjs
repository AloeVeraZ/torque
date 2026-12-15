'use strict';
const {openSetupTool}=require('./fixtures/setup-tool.cjs');
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, and DECK_NO_MOTIONMODULE: no real robot or MotionModule is reached
// Setup for a MotionModule robot in the real app, against MotionModule's own Flask app with simulated GPIO
// (tests/motionmodule-runtime.py): Setup → Robot names the two choices; Setup → MotionModule says where Torque found it and
// what it has; Setup → Configure edits hardware.py (a Reversed and a name) and Save puts the program's folder back on with only
// that changed, GPIOs untouched and the old folder kept as a backup; Setup → Debug shows the IMU and Spin runs a motor at its
// Spin power, then asks which wheel turned and which way, and says what to change in Configure with a button that opens it.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/motionmodule-setup-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
// Each look gives up after 5 s, so a page that stops answering fails the step instead of hanging the test.
const soon=async(what,fn,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await Promise.race([fn(),wait(5000).then(()=>false)]).catch(()=>false);if(v)return v;await wait(100);}throw Error(`Not within ${ms/1000} s: ${what}`);};
const gpios=text=>[...text.matchAll(/(\d): \{"name": "\w+", "forward_gpio": (\d+), "reverse_gpio": (\d+)/g)].map(m=>m.slice(1).join(':'));
(async()=>{
  const server=spawn(process.env.DECK_PYTHON||'python3',[path.join(__dirname,'motionmodule-runtime.py')],{env:{...process.env,DECK_TEST_MM_FIRST_RESTART_SECONDS:'4'},stdio:['ignore','pipe','pipe']});
  let url='',stderr='';server.stderr.on('data',d=>stderr+=d);server.stdout.on('data',d=>{for(const line of d.toString().split(/\r?\n/)){try{url=JSON.parse(line).url||url;}catch{}}});let app;
  try{
    await soon('MotionModule runtime',async()=>url,20000);const host=new URL(url).host,state=async()=>(await fetch(url+'/__test_state')).json();
    const before=(await state()).files['hardware.py'];
    const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mm-setup-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB,DECK_MOTIONMODULE_HOST:host,TORQUE_OWN_GRACE_MS:'1500'};delete env.ELECTRON_RUN_AS_NODE;
    app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
    const page=await app.firstWindow(),errors=[],asked=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{asked.push(d.message());void d.accept();});
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    assert.equal(await app.evaluate(()=>process.env.DECK_NO_MOTIONMODULE),'1');
    // ---- Setup → Robot: the two choices by their own names.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('#setup-view [data-flow=robot]');
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.sim-big-toggle [data-controller]')].map(b=>b.textContent)),['Control Hub','MotionModule']);
    await page.click('#rs-control-card [data-controller=motionmodule]');
    await soon('MotionModule picked',()=>page.evaluate(()=>document.querySelector('#rs-control-card [data-controller=motionmodule]').getAttribute('aria-pressed')==='true'));
    await soon('Setup finds it',()=>page.evaluate(()=>/Connected to MotionModule/.test(document.querySelector('#rs-plug span')?.textContent||'')));
    // ---- Setup → MotionModule
    const step=await page.evaluate(()=>{const b=document.querySelector('#setup-view .setup-flow [data-flow=setup]');return {hidden:b.hidden,text:b.textContent.replace(/^\d+/,'')};});
    assert.deepEqual(step,{hidden:false,text:'MotionModule'});assert.equal(await page.evaluate(()=>document.querySelector('#setup-view .setup-flow [data-flow=configure]').hidden),false);
    await page.click('#setup-view .setup-flow [data-flow=setup]');
    await soon('its page',()=>page.evaluate(()=>!document.querySelector('#rs-mm-hubs').hidden&&document.querySelector('#rs-step-setup').hidden&&/Channel 8/.test(document.querySelector('#rs-mm-hubs').textContent)));
    for(const variant of ['full','mini']){
      await page.click(`[data-mm-pinout="${variant}"]`);const pinout=page.locator('#sim-pinout[open]');
      await pinout.locator('img').evaluate(img=>img.decode());
      assert.match(await pinout.locator('h2').innerText(),variant==='mini'?/MotionModule Mini$/:/MotionModule$/);
      await pinout.getByRole('button',{name:'100%',exact:true}).click();
      assert.equal(await pinout.locator('img').evaluate(img=>img.clientWidth),3800,'all pin labels can be viewed at full size');
      await pinout.getByRole('button',{name:'Close the pinout'}).click();
    }
    const hubs=await page.evaluate(()=>document.querySelector('#rs-mm-hubs').innerText);
    const ip=host.split(':')[0];assert.match(hubs,new RegExp(`Found MotionModule at ${host.replace(/\./g,'\\.')} on this Wi-Fi\\.`));assert.ok(!hubs.includes(`(${ip})`),'an address that is already a number is not said twice');
    for(const want of [/Software\s+MotionModule \d/,/Program in use\s+teleop\/Mecanum/,/IMU/,/Servo board/,/Channel 1\s+front_left/,/Channel 2\s+rear_left\s+GPIO 13 forward, GPIO 6 reverse, driver 1 output B/,/Channel 4\s+rear_right/])assert.match(hubs,want);
    // The initial FTC setup still has its hub wiring and Pinpoint when switched to MotionModule.
    const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const kept=(await saved()).robot.wiring;
    assert.ok(kept.devices['robot.frontLeft'],'the setup has an FTC port assignment to preserve');
    await page.click('#sim-setup-step-mechanisms');
    const chassis=page.locator('#mech-rail [data-garage=chassis]');await chassis.click();
    assert.deepEqual(await page.locator('#mech-rail [data-garage^="chassis:"]').evaluateAll(tiles=>tiles.map(t=>t.dataset.garage)),['chassis:frontLeft','chassis:frontRight','chassis:backLeft','chassis:backRight','chassis:controller']);
    assert.equal(await page.locator('[data-garage-add=chassis]').count(),0);
    for(const id of ['sim-drive-family','sim-rpm','sim-wheel-type'])assert.ok(await page.locator('#'+id).isVisible(),id);
    for(const id of ['sim-maxspeed','sim-drive-style','sim-drive-steer-box','mech-chassis-clash'])assert.ok(await page.locator('#'+id).isHidden(),id);
    await chassis.click({button:'right'});assert.equal(await page.locator('#mech-tile-menu [data-tile-add]').count(),0);await page.keyboard.press('Escape');
    await page.click('#mech-rail [data-garage="chassis:frontLeft"]');
    const place=page.locator('[data-wheel-pos=frontLeft][data-wheel-axis=x]');
    await place.fill('6.75');await place.press('Tab');
    assert.equal((await saved()).robot.wheelPos.frontLeft.x,6.75);
    assert.deepEqual((await saved()).robot.wiring,kept,'a wheel edit leaves the older FTC wiring in the setup');
    // ---- Setup → Configure: Reversed off on channel 2, channel 5 renamed, Robot uses it as for channel 1; then Save.
    await page.click('#mech-rail [data-garage="chassis:controller"]');await page.click('#mech-mm-configure');
    await soon('hardware.py read',()=>page.evaluate(()=>!document.querySelector('#rs-mm-configure').hidden&&!!document.querySelector('#rs-mm-configure [data-mm-motor="8"]')));
    const row=await page.evaluate(()=>{const r=document.querySelector('#rs-mm-configure [data-mm-motor="2"]');return {name:r.querySelector('[data-mm-name]').value,rev:r.querySelector('[data-mm-inverted]').checked,wire:r.lastElementChild.textContent,use:r.querySelector('[data-mm-use]').value};});
    assert.deepEqual(row,{name:'rear_left',rev:true,wire:'GPIO 13 forward, GPIO 6 reverse, driver 1 output B',use:'backLeft'});
    assert.match(await page.evaluate(()=>document.querySelector('#rs-mm-configure').textContent),/MotionModule cannot measure motor current, so Torque cannot check here that each motor is plugged in\./);
    assert.equal(await page.evaluate(()=>document.querySelector('[data-mm-save]').disabled),true,'nothing to save yet');
    await page.selectOption('#rs-mm-configure [data-mm-use="driver_3a"]','frontRight');
    await page.uncheck('#rs-mm-configure [data-mm-inverted="2"]');await page.fill('#rs-mm-configure [data-mm-name="5"]','intake');await page.locator('#rs-mm-configure [data-mm-name="5"]').blur();
    await soon('Save on',()=>page.evaluate(()=>!document.querySelector('[data-mm-save]').disabled));
    // Save asks first (accepted by the dialog listener above).
    await page.click('[data-mm-save]');
    assert.deepEqual(asked,['Torque puts teleop/Mecanum back on the MotionModule with these changes to hardware.py. MotionModule keeps the old folder as a backup and restarts, which takes a few seconds. Save now?']);
    await soon('saved',()=>page.evaluate(()=>/^Saved\. MotionModule restarted with teleop\/Mecanum/.test(document.querySelector('[data-mm-said]')?.textContent||'')),60000);
    const after=await state(),now=after.files['hardware.py'];
    assert.equal(after.active,'teleop/Mecanum');assert.deepEqual(gpios(now),gpios(before),'no GPIO moved');assert.equal(gpios(now).length,8);
    assert.match(now,/2: \{"name": "rear_left", "forward_gpio": 13, "reverse_gpio": 6, "inverted": False\}/);assert.match(now,/5: \{"name": "intake", "forward_gpio": 11/);
    assert.equal(now.split('\n').length,before.split('\n').length,'comments and layout kept');assert.ok(after.backups.length>=1,'MotionModule kept the old folder');
    assert.equal(after.files['robot.py'].length>0,true,'robot.py went back too');
    await soon('Configure reads the new file',()=>page.evaluate(()=>document.querySelector('[data-mm-name="5"]')?.value==='intake'&&document.querySelector('[data-mm-inverted="2"]')?.checked===false),15000);
    assert.equal(await page.inputValue('#rs-mm-configure [data-mm-use="intake"]'),'frontRight','the assigned drive role survived the rename and the restart');
    await page.selectOption('#rs-mm-configure [data-mm-use="front_right"]','frontRight');
    // ---- Setup → Debug: the IMU, and Spin.
    await openSetupTool(page,'debug');
    let started='by itself';
    if(!await soon('live',()=>page.evaluate(()=>!!document.querySelector('#cal-debug [data-mm-motors]')),25000).catch(()=>false)){started='Try again';
      console.log('Debug did not start by itself:',await Promise.race([page.evaluate(()=>document.querySelector('#cal-debug').innerText.slice(0,600)),wait(5000).then(()=>'(the page did not answer)')]),JSON.stringify(await state().catch(e=>e.message)).slice(0,300));
      await page.evaluate(()=>document.querySelector('#cal-debug [data-debug-retry]')?.click());await soon('live after Try again',()=>page.evaluate(()=>!!document.querySelector('#cal-debug [data-mm-motors]')),40000);}
    const imu=await page.evaluate(()=>[...document.querySelectorAll('#cal-debug [data-mm-imu] dt')].map(d=>d.textContent));
    assert.deepEqual(imu,['Yaw °','Turn rate °/s','Pitch °','Roll °','Accel X g','Accel Y g','Accel Z g']);
    const debug=page.locator('#cal-debug'),stop=debug.locator('[data-debug-stopall]');
    assert.ok(await stop.isVisible()&&await stop.isEnabled(),'STOP is available on MotionModule');
    for(const control of ['[data-check-all]','[data-check-markall]','[data-port="power:battery"]'])
      assert.equal(await debug.locator(control).isVisible(),false,'Control Hub check hidden: '+control);
    assert.equal(await page.evaluate(()=>document.querySelector('#cal-debug [data-mm-power="front_left"]').value),'30');
    await page.evaluate(()=>{const s=document.querySelector('#cal-debug [data-mm-power="front_left"]');s.value='40';s.dispatchEvent(new Event('input',{bubbles:true}));});
    let peak=0;const watch=(async()=>{const end=Date.now()+3000;while(Date.now()<end){const v=(await state()).outputs['1'];if(Math.abs(v)>Math.abs(peak))peak=v;await wait(40);}})();
    await page.click('#cal-debug [data-mm-spin="front_left"]');await watch;
    assert.equal(peak,0.4,'front_left ran at its Spin power');assert.equal((await state()).outputs['1'],0,'and stopped');
    await soon('which wheel',()=>page.evaluate(()=>/Which wheel turned, and which way\?/.test(document.querySelector('[data-mm-ask="front_left"]').textContent)));
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('[data-mm-ask="front_left"] button')].map(b=>b.textContent)),['Front left','Front right','Back left','Back right','Didn’t turn']);
    await page.click('[data-mm-ask="front_left"] [data-mm-wheel="backLeft"]');await page.click('[data-mm-ask="front_left"] [data-mm-way="-1"]');
    const said=await page.evaluate(()=>document.querySelector('[data-mm-ask="front_left"] p').textContent);
    assert.equal(said,'Setup → Configure has channel 1 (front_left) as the front left wheel, but the back left wheel turned. In Setup → Configure, set Robot uses it as on channel 1 (front_left) to back left drive. It turned backward at a forward power. In Setup → Configure, change Reversed on channel 1 (front_left), then press Save.');
    assert.equal((await state()).files['hardware.py'],now,'Debug changed nothing');
    await debug.locator('[data-mm-spin="rear_right"]').click();
    await soon('second motor running',async()=>(await state()).outputs['4']>0,2000);
    await stop.click();
    await soon('STOP released every motor',async()=>Object.values((await state()).outputs).every(v=>v===0),2000);
    await wait(800);
    assert.ok(Object.values((await state()).outputs).every(v=>v===0),'stopped motor stays off');
    assert.equal(await debug.locator('[data-mm-ask="rear_right"]').innerText(),'','an interrupted Spin has no observation question');
    await page.click('[data-mm-ask="front_left"] [data-mm-configure]');
    await soon('Configure opens',()=>page.evaluate(()=>!document.querySelector('#rs-mm-configure').hidden));
    assert.equal(await page.evaluate(()=>document.querySelector('#rs-mm-configure [data-mm-use="front_left"]').value),'frontLeft','Debug changed no pick');
    await page.evaluate(()=>window.deck.page('calibrate'));
    await page.click('[data-cal-top=imucal]');
    const tuning=page.locator('#cal-imucal');
    await soon('MotionModule IMU discovered',()=>page.evaluate(()=>window.DeckFieldAuto.chassisNow()?.imu==='imu'&&window.DeckFieldAuto.chassisNow()?.imuKind==='module'));
    assert.deepEqual(await page.evaluate(()=>window.DeckFieldAuto.chassisNow().guess),{frontLeft:'front_left',frontRight:'front_right',backLeft:'rear_left',backRight:'rear_right'});
    assert.match(await tuning.locator('[data-fca-encoders]').innerText(),/no drive encoders or motor current readings/);
    assert.ok(await tuning.locator('[data-fca=start]').isDisabled(),'MockGPIO has no physical IMU readings');
    assert.match(await tuning.locator('[data-fca-problem]').innerText(),/Setup → Debug/);
    assert.deepEqual(await page.evaluate(()=>window.DeckFieldAuto.startProblems({drivetrain:'mecanum',mode:'imu',imu:'imu',module:true,imuReady:true})),[]);
    await page.click('[data-robot-section=mechanisms]');
    assert.equal(await page.locator('#cal-mech-rail button[data-mech-pick="hub"]').count(),0,'MotionModule manual checks omit the FTC hub');
    assert.ok(await page.locator('#cal-hub-card').isHidden());
    const imuStep=page.getByRole('button',{name:/IMU tuning/i}).filter({has:page.locator('b')});
    await imuStep.click();
    assert.match(await page.locator('#cal-chassis [data-chassis-mm=imu]').innerText(),/Calibrate → Robot to tune with the MotionModule IMU/);
    assert.equal(await page.locator('#cal-chassis [data-chassis^=tune-]:visible').count(),0);
    await page.evaluate(()=>window.deck.page('export'));
    await page.click('[data-export-tab=auto]');
    assert.equal(await page.locator('#export-auto [data-at=send]').innerText(),'Send to MotionModule');
    assert.equal((await state()).hardware,false,'simulator must never open GPIO');
    server.kill();
    await page.evaluate(()=>window.deck.page('calibrate'));
    await page.click('[data-cal-top=imucal]');
    await soon('disconnected MotionModule',()=>page.locator('#cal-reconnect').isVisible(),20000);
    assert.ok(await page.locator('#cal-gate-sim').isHidden(),'MotionModule never falls back to a simulated FTC robot');
    assert.equal(await tuning.locator('[data-fca-sim]').count(),0);
    assert.ok(await tuning.locator('[data-fca=start]').isDisabled(),'offline tuning cannot send any commands');
    await page.click('#cal-reconnect');
    await soon('reconnect opens MotionModule setup',()=>page.locator('#rs-mm-hubs [data-mm-find]').isVisible());
    // A custom robot can switch controllers without losing its FTC mechanisms.
    await page.evaluate(()=>window.deck.page('setup'));await page.click('#sim-setup-new');
    await soon('custom robot',async()=>!(await saved()).setupId.startsWith('preset:'));
    // Torque is chassis only for now (DeckMechanismTypes.CHASSIS_ONLY); the add flow is still tested with it switched off.
    await page.evaluate(()=>{window.DeckMechanismTypes.CHASSIS_ONLY=false;});
    await page.click('#sim-setup-step-mechanisms');await page.click('#mech-add');
    await page.click('#mech-picker button[data-pick-cat="lift"]');
    await page.click('#mech-picker [data-m="add"][data-v="cat:gb-viper-2s-336"]');
    const lift=page.locator('#mech-rail [data-garage^="kin:"]').first();await lift.waitFor();
    const liftKey=await lift.getAttribute('data-garage'),custom=await saved();
    const choose=async kind=>{await page.click('#sim-setup-step-robot');await page.locator('.sim-big-toggle [data-controller='+kind+']').click();await page.click('#sim-setup-step-mechanisms');};
    await choose('motionmodule');
    assert.ok(await page.locator('#mech-add').isHidden());assert.ok(await page.locator('#mech-from-cad').isHidden());
    assert.equal(await page.locator('#mech-rail [data-garage]:not([data-garage^="chassis"]),#mech-rail [data-garage-add]').count(),0);
    assert.deepEqual((await saved()).kinematics,custom.kinematics);
    await choose('ftc');
    assert.ok(await page.locator('#mech-add').isEnabled());assert.ok(await page.locator('#mech-rail [data-garage="'+liftKey+'"]').isVisible());
    assert.deepEqual((await saved()).kinematics,custom.kinematics);
    assert.deepEqual(errors,[]);
    console.log(`PASS: MotionModule Setup in the app (Debug started ${started}): the two choices named, its page found it and lists software, program, IMU, servo board and channels, Configure saved a Reversed and a name through a deploy with GPIOs untouched and a backup kept, Debug showed the IMU, Spin ran front_left at 40 % and stopped, and the answer said what to change in Configure and opened it.`);
  }catch(e){console.error(stderr.slice(-3000));throw e;}
  finally{await app?.close().catch(()=>{});server.kill();}
})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
