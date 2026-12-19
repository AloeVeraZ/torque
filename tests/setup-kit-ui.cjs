'use strict';
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-setup-kit-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[path.resolve(__dirname,'..')],
    env:env({DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:dir})});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const flow=s=>page.click(`#setup-view .setup-flow [data-flow="${s}"]`),kit=async(query,id)=>{
      // Torque is chassis only for now (DeckMechanismTypes.CHASSIS_ONLY); the add flow is still tested with it switched off.
      await page.evaluate(()=>{window.DeckMechanismTypes.CHASSIS_ONLY=false;});
      await page.click('#mech-add');await page.fill('[data-types-search]',query);await page.click(`[data-v="cat:${id}"]`);
    };
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await flow('configure');await page.click('#sim-setup-new');
    const name=page.getByRole('textbox',{name:'Setup name'});await name.fill('Kit test');await name.press('Enter');
    // A new robot starts at Connect; Next goes on to Robot.
    await page.click('[data-setup-page=connect] .sim-setup-nav .primary');
    await page.fill('#sim-width','17.25');await page.click('[data-setup-page=robot] .sim-setup-nav .primary');
    assert.equal((await project()).robot.width,17.25);assert.ok(!(await project()).needsCad);
    assert.match(await page.getAttribute('#mech-from-cad','title'),/Import CAD/);
    await kit('November','os-roller-pack');
    assert.equal(await page.innerText('#mech-stats h3'),'November intake bundle');
    assert.equal(await page.textContent('#mech-list-status'),'');
    const roller='[data-wire-kind="intakes.0.motor"]';
    assert.deepEqual(await page.locator(roller+' option').allTextContents(),['Motor','Continuous servo']);
    await page.selectOption(roller,'crservo');assert.equal((await project()).mechanisms.intakes[0].device,'crservo');
    await page.selectOption(roller,'dcmotor');assert.equal(await page.inputValue(roller),'dcmotor');
    await kit('rack','gb-rack-5kg');
    const drive='#mech-parts [data-m-f=actuator]:visible',model='#mech-parts [data-m-f=model]:visible';
    assert.equal(await page.inputValue(drive),'servo');const original=await page.inputValue(model);
    await page.selectOption(drive,'crservo');assert.equal(await page.inputValue(drive),'crservo');
    const twin=await page.evaluate(id=>DeckActuators.MODELS[id]?.cr,original);
    if(twin)assert.equal(await page.inputValue(model),twin);
    await page.selectOption(drive,'servo');assert.equal(await page.inputValue(model),original);
    await page.selectOption(drive,'dcmotor');assert.equal(await page.inputValue(drive),'dcmotor');
    await page.selectOption(drive,'servo');
    await kit('viper','gb-viper-2s-336');
    const lift=(await project()).kinematics.actuators.find(a=>a.model==='gobilda-5203-435');assert.ok(lift);
    await flow('setup');await page.click('#rs-wire-more-expansion');await page.click('#rs-wire-more-spm');
    await page.click('#calibrate-tab');if(await page.isVisible('#cal-gate-sim'))await page.click('#cal-gate-sim');await openCalibrationSection(page,'mechanisms',{all:true});
    assert.match(await page.innerText('#cal-mech-rail'),/November intake bundle/);
    await page.getByRole('button',{name:/Servo-Driven Gear Rack Kit/}).click();
    assert.match(await page.innerText('#cal-gates .cal-mech:visible'),/Position servo/);
    assert.doesNotMatch(await page.innerText('#cal-gates .cal-mech:visible'),/Feedforward|Motor encoder/);
    await page.click(`[data-mech-pick="mech:kin:${lift.id}"]`);
    const row=page.locator(`[data-cal-mech-row="kin:${lift.id}"]:visible`);
    assert.match(await row.innerText(),/Expansion Hub motor port/);
    assert.match(await row.innerText(),/Motor encoder.*120.0. mm per shaft turn/);
    assert.equal(await row.locator('[data-cal-act="g2-pulse"]').count(),0);
    await page.click('#simulate-tab');await page.waitForFunction(()=>state.page==='simulation');
    await page.click('#export-tab');await page.click('#export-tab-teleop');await page.waitForSelector('#export-teleop .cal-elec-list');
    assert.match(await page.innerText('#export-teleop .cal-elec-list'),/Viper-Slide Kit/);
    await page.click('#robot-setup-tab');
    await flow('configure');assert.equal(await page.locator('[data-ce-hub]').count(),2);
    await page.selectOption('#ce-tracking','odometry3');
    assert.equal((await project()).sensors.localization,'odometry3');
    await page.click('[data-ce-target=motor]');await page.waitForSelector('[data-ce-encoder]');
    await page.click('[data-ce-sensor]');await page.click('.ce-menu [data-pick="RevExternalImu"]');
    await page.fill('[data-ce-name]','heading');await page.press('[data-ce-name]','Tab');
    await page.selectOption('[data-ce-role]','imu');await page.click('[data-ce-save]');
    await page.waitForSelector('[data-ce-save][data-draft="0"]');
    await page.reload();await page.waitForFunction(()=>window.deck?.page&&document.querySelector('#sim-setup-step-mechanisms'));
    await page.evaluate(()=>deck.page('setup'));await flow('configure');await page.click('[data-ce-target=i2c]');
    assert.equal(await page.inputValue('[data-ce-name]'),'heading');
    assert.equal(await page.inputValue('[data-ce-role]'),'imu');
    const saved=await project();assert.equal(saved.robot.sensorPlace.imu.kind,'externalImu');
    assert.equal(saved.robot.wiring.devices['robot.imu'].bus,1);assert.equal(saved.robot.wiring.hubs.spm,1);
    assert.equal(saved.mechanisms.intakes[0].kit,'os-roller-pack');assert.deepEqual(errors,[]);
    console.log('Kit selection, actuator switching, hub configuration, odometry and external IMU passed.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
