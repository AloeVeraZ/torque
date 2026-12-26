'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// Setup → Configure is where each part Setup → Mechanisms has is plugged in and named, with no robot connected:
//  A. Configure opens this robot's own configuration straight away, even after another robot's was open.
//  B. A drive motor moves to an Expansion Hub port: a motor is put on the port and Robot uses it as → Front left drive motor.
//  C. Its Encoder cable plugged in tick takes its encoder off and puts it back; Calibrate → Electronics says the same.
//  D. The Pinpoint moves to I2C bus 2 under a new name: Robot uses it as → Odometry and IMU.
//  E. An odometry pod goes on a drive motor's encoder input: It reads → the strafe pod.
//  F. Calibrate and the exported code see all of it, and Mechanisms asks for no port.
//  G. A brand-new robot (Setup → New): every step opens (none waits for its CAD), and Configure sets its ports with no error.
//  H. Not one of Setup's devices takes Setup's part off a port (with no robot the configuration is Setup's own, so the port
//     then shows what Torque plans there). Each pick says whether there is anything to save.
//  I. A saved setup with two motors on one port: Configure shows it on that port (or under the hub's list when the robot has
//     nothing there), and Calibrate's Finish Setup card names Setup → Configure and opens it.
//  K. A pod Torque only planned beside a drive motor is not shown as picked, so it can be picked.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/configure-roles-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/configure-roles');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-roles-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errors.push(m.text());});
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const until=(why,test)=>page.waitForFunction(test,null,{timeout:10000}).catch(()=>{throw Error(`Timed out: ${why}`);});
    const cfg='#rs-step-configure',flow=step=>page.click(`#setup-view .setup-flow [data-flow="${step}"]`);
    const family=async(hub,f,bus)=>{if(await page.locator(`${cfg} [data-ce-back]`).count())await page.click(`${cfg} [data-ce-back]`);await page.click(`${cfg} [data-ce-hub="${hub}"]`);await page.click(`${cfg} [data-ce-family="${f}"]${bus!==undefined?`[data-ce-bus="${bus}"]`:''}`);};
    const note=()=>page.textContent(`${cfg} .ce-note`);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    // A. The Test setup's configuration opens first; then the Starter Mecanum demo, and Configure shows the demo's at once.
    await flow('configure');await page.waitForSelector(`${cfg} [data-ce-family="motor"]`);
    await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id="preset:startermecanum"]').click();
    await until('the demo',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');await page.waitForTimeout(1500);
    assert.deepEqual(await page.$$eval('#setup-view .setup-flow .flow-group:not(.flow-tools) [data-flow]:not([hidden])',l=>l.map(b=>b.textContent)),['1Connect','2Robot','3Mechanisms','4Hubs','5Configure'],'Setup runs in order');
    await flow('configure');await page.waitForSelector(`${cfg} [data-ce-family="motor"]`);
    assert.match(await page.textContent(`${cfg} .ce-bar`),/Starter Mecanum demo/);
    await page.locator('#sim-setup').click({button:'right'});await page.click('[data-setup-act=clone]');
    const name=page.getByRole('textbox',{name:'Setup name'});await name.fill('Expansion Hub fixture');await name.press('Enter');
    await flow('setup');await page.click('#rs-wire-more-expansion');await flow('configure');
    // B. A goBILDA motor on the Expansion Hub's motor port 0, used as the front left drive motor. With no name, it takes Setup's.
    const hubs=await page.$$eval(`${cfg} [data-ce-hub]`,l=>l.map(b=>b.textContent));const exp=hubs.findIndex(t=>/^Expansion Hub/.test(t));assert.ok(exp>0,`an Expansion Hub to use: ${hubs}`);
    await family(exp,'motor');await page.click(`${cfg} [data-ce-type="0"]`);await page.click('.ce-menu [data-pick="goBILDA5202SeriesMotor"]');
    assert.deepEqual(await page.$$eval('#ce-use-motor-0 option',l=>l.map(o=>o.textContent)),['Not one of Setup’s devices','Front left drive motor','Front right drive motor','Back left drive motor','Back right drive motor']);
    await page.selectOption('#ce-use-motor-0','robot.frontLeft');
    await until('front left on the Expansion Hub',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.devices['robot.frontLeft'].hub==='expansion');
    {const p=await project();assert.equal(p.robot.wiring.devices['robot.frontLeft'].port,0);assert.equal(await page.inputValue('#ce-name-0'),'front_left','the port’s device takes Setup’s name');}
    assert.match(await note(),/Front left drive motor is “front_left” on Expansion Hub motor port 0\./);
    assert.equal(await page.inputValue('#ce-use-motor-0'),'robot.frontLeft','it stays picked');
    await page.screenshot({path:path.join(out,'drive-motor.png')});
    await page.click(`${cfg} [data-ce-save]`);await until('saved',()=>!document.querySelector('#rs-step-configure [data-ce-save]')?.dataset.draft||document.querySelector('#rs-step-configure [data-ce-save]').dataset.draft==='0');
    assert.equal((await project()).robot.wiring.devices['robot.frontLeft'].hub,'expansion','Save keeps it');
    assert.match(await note(),/Nothing was sent to a real robot\. To put them on the robot, connect to it, then press Put on the robot in Setup → Hubs, under Available configurations\./,'Save with no robot says how the changes reach the robot');
    {await family(0,'motor');const names=await page.$$eval(`${cfg} .ce-main input.ce-name`,l=>l.map(x=>x.value));assert.ok(!names.includes('front_left'),`the Control Hub no longer has it: ${names}`);}
    // C. Its encoder cable: off takes the motor encoder off in Setup, on puts it back. Calibrate says it as Configure does.
    const hasEnc=()=>project().then(p=>p.robot.wiring.sensors.some(s=>s.for==='robot.frontLeft'&&s.model==='motor-encoder'));
    await family(exp,'motor');assert.equal(await page.isChecked(`${cfg} [data-ce-encoder="0"]`),true);assert.equal(await hasEnc(),true);
    await page.uncheck(`${cfg} [data-ce-encoder="0"]`);await until('no encoder',()=>!JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors.some(s=>s.for==='robot.frontLeft'&&s.model==='motor-encoder'));
    await page.click(`${cfg} [data-ce-save]`);await page.waitForTimeout(500);
    await page.click('#calibrate-tab');if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');await openCalibrationSection(page,'electronics');await page.waitForSelector('#calibrate-view [data-elec-pick="front_left"]');
    assert.match(await page.textContent('#calibrate-view [data-elec-pick="front_left"]'),/Expansion Hub/,'Calibrate has it on the Expansion Hub');
    // Calibrate → Electronics → Wheels says each wheel's encoder cable as Configure does.
    await page.click('#calibrate-view [data-elec-pick="@setup"]');await page.waitForSelector('#calibrate-view [data-elec-cable]');
    assert.equal(await page.locator('[data-elec-cable-tick="front_left"]').isChecked(),false);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await flow('configure');
    await family(exp,'motor');assert.equal(await page.isChecked(`${cfg} [data-ce-encoder="0"]`),false,'the tick stays off');
    await page.check(`${cfg} [data-ce-encoder="0"]`);await until('the encoder back',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors.some(s=>s.for==='robot.frontLeft'&&s.model==='motor-encoder'));
    await page.click(`${cfg} [data-ce-save]`);await page.waitForTimeout(500);
    // D. The Pinpoint on I2C bus 2, named odo, and the one on bus 1 deleted.
    await family(0,'i2c',2);await page.click(`${cfg} [data-ce-add]`);await page.click(`${cfg} [data-ce-i2c="0"]`);await page.click('.ce-menu [data-pick="goBILDAPinpoint"]');
    await page.fill('#ce-name-i2c-0','odo');await page.press('#ce-name-i2c-0','Tab');await page.selectOption('#ce-role-0','odometry');
    await until('the Pinpoint on bus 2',()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return p.robot.devices?.pinpoint?.name==='odo'&&p.robot.wiring.devices['robot.pinpoint']?.bus===2;});
    assert.equal((await project()).sensors.localization,'fused');
    await family(0,'i2c',1);await page.click(`${cfg} [data-ce-remove="0"]`);await page.click(`${cfg} [data-ce-save]`);await page.waitForTimeout(500);
    {const p=await project();assert.equal(p.robot.devices.pinpoint.name,'odo');assert.equal(p.robot.wiring.devices['robot.pinpoint'].bus,2,'Save keeps it');}
    // E. Three odometry pods (Mechanisms → + Add to Chassis), then the strafe pod on back_right's encoder input.
    await flow('mechanisms');await page.click('[data-garage-add="chassis"]');await page.click('[data-add-kind="odometry"]');await page.click('#mech-add-chassis [data-sensor-card="odometry3"]');
    await until('pods',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='odometry3');await page.click('#mech-add-chassis [data-dialog-done]');
    await flow('configure');await family(0,'motor');
    const port=await page.$$eval(`${cfg} .ce-main input.ce-name`,l=>l.find(x=>x.value==='back_right')?.id.replace('ce-name-',''));assert.ok(port!==undefined,'back_right is on the Control Hub');
    if(!await page.isChecked(`${cfg} [data-ce-encoder="${port}"]`))await page.check(`${cfg} [data-ce-encoder="${port}"]`);
    await page.waitForSelector(`#ce-enc-use-${port}`);assert.deepEqual((await page.$$eval(`#ce-enc-use-${port} option`,l=>l.map(o=>o.textContent))).slice(0,1),['The motor’s own encoder']);
    const perp=await page.$$eval(`#ce-enc-use-${port} option`,l=>l.find(o=>/sideways|strafe/i.test(o.textContent))?.value);assert.equal(perp,'robot.perp');
    await page.selectOption(`#ce-enc-use-${port}`,'robot.perp');
    await until('the pod on back_right',()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return p.robot.devices?.perp?.name==='back_right'&&p.robot.wiring.devices['robot.perp']?.hub==='control';});
    assert.equal(await page.inputValue(`#ce-enc-use-${port}`),'robot.perp','it stays picked');assert.equal(await page.inputValue(`#ce-use-motor-${port}`),'robot.backRight','the port is still the drive motor’s');
    await page.screenshot({path:path.join(out,'pod.png')});
    // F. The exported code and configuration, Calibrate and Mechanisms.
    {const p=await project(),r=await page.evaluate(p=>{const F=window.DeckSimFtc,R=window.DeckRobotConfig,xml=F.robotConfiguration({robot:p.robot,localization:p.sensors.localization,mechanisms:p.mechanisms,kinematics:p.kinematics}).xml,c=R.parse(xml),hw=F.hardware(p.robot,p.sensors.localization),fl=c.devices.find(d=>d.name==='front_left');
        return {fl:fl&&{address:fl.module.address,port:fl.port},backRight:c.devices.filter(d=>d.name==='back_right').length,pods:hw.pods.map(x=>x.name),motors:Object.values(hw.drive.motors).map(m=>m.name)};},p);
      assert.deepEqual(r.fl,{address:2,port:0},'the exported configuration has front_left on the Expansion Hub’s port 0');assert.equal(r.backRight,1,'and back_right once');
      assert.ok(r.pods.includes('back_right'),`the exported code reads the strafe pod through back_right: ${r.pods}`);assert.ok(r.motors.includes('front_left'));
      const fused=await page.evaluate(p=>window.DeckSimFtc.hardware(p.robot,'fused'),p);assert.match(JSON.stringify(fused),/"odo"/,'the Pinpoint’s name in the exported code');}
    await page.click('#calibrate-tab');if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');await openCalibrationSection(page,'electronics');await page.waitForSelector('#calibrate-view [data-elec-pick="back_right"]');assert.match(await page.textContent('#calibrate-view [data-elec-pick="front_left"]'),/Expansion Hub/);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await flow('mechanisms');
    for(const tile of ['chassis:frontLeft','chassis:pod:perp']){await page.click(`[data-garage="${tile}"]`);await page.waitForTimeout(200);
      assert.equal(await page.locator('#mech-drive-ports select:visible, #mech-drive-ports code:visible, #mech-drive-ports [data-wire-encoder]').count(),0,`${tile}: no port, name or encoder tick`);}
    assert.doesNotMatch(await page.locator('#mech-rail').innerText(),/plugged in/,'no plugged-in counts on the tiles');
    // J. One robot IMU at a time. A REV 9-Axis IMU on I2C bus 1 marked as the robot's IMU takes the role from the Control Hub's
    //    own, and Calibrate turns by it; marking the built-in one again gives it back. Two devices named alike on different
    //    buses are not both it.
    {await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await flow('configure');
      const roles=async bus=>{await family(0,'i2c',bus);return page.$$eval(`${cfg} select[data-ce-role]`,l=>l.map(x=>[x.closest('.ce-port').querySelector('input.ce-name')?.value,x.value]));};
      const builtIn=(await roles(0)).find(([,v])=>v==='imu');assert.ok(builtIn,'the Control Hub’s IMU starts as the robot’s');
      await family(0,'i2c',1);const n=await page.locator(`${cfg} [data-ce-i2c]`).count();await page.click(`${cfg} [data-ce-add]`);await page.click(`${cfg} [data-ce-i2c="${n}"]`);await page.click('.ce-menu [data-pick="RevExternalImu"]');
      await page.fill(`#ce-name-i2c-${n}`,'ext_imu');await page.press(`#ce-name-i2c-${n}`,'Tab');await page.selectOption(`#ce-role-${n}`,'imu');
      await until('the external IMU is the robot’s',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices?.imu?.name==='ext_imu');
      assert.deepEqual((await roles(1)).filter(([,v])=>v==='imu').map(([k])=>k),['ext_imu']);
      assert.deepEqual((await roles(0)).filter(([,v])=>v==='imu'),[],'the built-in IMU lost the role');
      await page.click('#calibrate-tab');if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');
      assert.equal(await page.evaluate(()=>window.DeckFieldAuto.chassisNow('imu')?.imu),'ext_imu','Calibrate turns by the IMU Configure marks');
      await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await flow('configure');
      await family(0,'i2c',0);const port=await page.$$eval(`${cfg} select[data-ce-role]`,(l,name)=>l.find(x=>x.closest('.ce-port').querySelector('input.ce-name')?.value===name)?.dataset.ceRole,builtIn[0]);
      await page.selectOption(`#ce-role-${port}`,'imu');
      await until('the built-in IMU is the robot’s again',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices?.imu?.name!=='ext_imu');
      assert.deepEqual((await roles(1)).filter(([,v])=>v==='imu'),[],'the external IMU lost the role');
      // The external one renamed to the built-in one's name: still only the built-in one is the robot's IMU.
      await family(0,'i2c',1);await page.fill(`#ce-name-i2c-${n}`,builtIn[0]);await page.press(`#ce-name-i2c-${n}`,'Tab');
      assert.deepEqual((await roles(1)).filter(([,v])=>v==='imu'),[],'a same-named IMU on another bus is not the robot’s');
      assert.equal((await roles(0)).filter(([,v])=>v==='imu').length,1);
      await page.click(`${cfg} [data-ce-remove="${n}"]`);await page.click(`${cfg} [data-ce-save]`);await page.waitForTimeout(500);}
    // G. A new robot, end to end.
    const previousId=(await project()).setupId;await page.evaluate(()=>document.querySelector('#sim-setup-new').click());await page.waitForFunction(id=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId!==id,previousId);await page.waitForTimeout(800);
    assert.equal(await page.isDisabled('#sim-setup-step-mechanisms'),false,'Mechanisms opens before the CAD is in');assert.match(await page.getAttribute('#sim-setup-step-robot','title'),/Import your robot’s CAD/,'Robot says what is still to do');
    await flow('mechanisms');await page.waitForSelector('[data-garage="chassis:frontLeft"]');
    await flow('setup');await page.waitForTimeout(500);await flow('configure');await page.waitForSelector(`${cfg} [data-ce-family="motor"]`);await family(0,'motor');
    {const was=await page.inputValue('#ce-name-1');await page.selectOption('#ce-use-motor-0','robot.backLeft');
      await until('back left on port 0',()=>{const w=JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring;return w?.devices?.['robot.backLeft']?.port===0&&w.devices['robot.backLeft'].hub==='control';});
      assert.match(await note(),/Setup has it now\. Nothing to save\.$/,'a pick on a named device needs no Save');
      const p=await project();assert.notEqual(p.robot.devices?.frontLeft?.name,'front_left','the front left motor that had that name gets one of its own');assert.ok(was);}
    assert.equal(await page.isDisabled(`${cfg} [data-ce-save]`),true,'nothing left to save: Setup has it already');
    for(const f of ['servo','analog','digital'])await family(0,f);await family(0,'i2c',0);
    await page.screenshot({path:path.join(out,'new-robot.png')});
    // H. Port 0 is back left; Not one of Setup's devices takes that off, and the device stays as it is.
    await family(0,'motor');
    await page.selectOption('#ce-use-motor-0','');
    await until('back left off port 0',()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return !p.robot.wiring?.devices?.['robot.backLeft']?.hub;});
    {const p=await project();assert.notEqual(p.robot.devices?.backLeft?.name,'front_left','Setup calls it something else now');assert.match(await note(),/Back left drive motor is not “front_left” now\./);assert.notEqual(await page.inputValue('#ce-use-motor-0'),'robot.backLeft','port 0 is not back left now');}
    // A device with no name takes Setup's: that is a change to save.
    await family(0,'servo');await page.click(`${cfg} [data-ce-type="0"]`);await page.click('.ce-menu [data-pick="Servo"]');
    const servo=await page.$$eval('#ce-use-servo-0 option',l=>l.map(o=>o.value).find(v=>v));
    if(servo){await page.selectOption('#ce-use-servo-0',servo);await page.waitForTimeout(300);assert.match(await note(),/Press Save to keep it in this configuration\.$/);}
    // I. Two drive motors on the Control Hub's motor port 3, as an old saved setup can have.
    // Saved as a file, the clash written into it, then opened as Setup → Open file… does.
    {const file=path.join(data,'clash.json');await app.evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);
      await page.evaluate(()=>document.querySelector('#sim-save').click());await page.waitForFunction(()=>/^Saved /.test(document.querySelector('#start-status').textContent),null,{timeout:60000}).catch(async e=>{throw Error('save: '+await page.textContent('#start-status')+' / '+await page.textContent('#sim-model-status').catch(()=>''));});
      const text=fs.readFileSync(file,'utf8'),saved=JSON.parse(text);let n=0;const walk=o=>{if(!o||typeof o!=='object')return;if(o.robot&&typeof o.robot==='object'&&o.robot.drivetrain){const w=o.robot.wiring||{};o.robot.wiring={...w,devices:{...(w.devices||{}),'robot.frontLeft':{hub:'control',port:3},'robot.frontRight':{hub:'control',port:3}}};n++;}for(const v of Object.values(o))walk(v);};walk(saved);assert.ok(n>0,'the file has a robot');
      fs.writeFileSync(file,JSON.stringify(saved));page.once('dialog',d=>void d.accept());await page.evaluate(()=>document.querySelector('#sim-open').click());await page.waitForFunction(()=>/^Opened /.test(document.querySelector('#start-status').textContent),null,{timeout:60000});await page.waitForTimeout(800);}
    assert.equal((await project()).robot.wiring.devices['robot.frontRight'].port,3,'the clash was loaded');
    await page.click('#calibrate-tab');if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');await openCalibrationSection(page,'mechanisms',{all:true});await page.waitForSelector('#cal-mech-sim:not([hidden])');
    assert.match(await page.textContent('#cal-mech-sim [data-mech-sim]'),/^Setup → Configure has this to fix: Control Hub motor port 3 is used by Front left drive motor and Front right drive motor\./);
    assert.doesNotMatch(await page.textContent('#cal-mech-sim [data-mech-sim]'),/Setup → Mechanisms/);
    await page.click('#cal-mech-sim [data-mech-sim-open]');await page.waitForFunction(()=>state.page==='setup');await page.waitForSelector(`${cfg} [data-ce-family="motor"]:visible`);
    await family(0,'motor');assert.match(await page.locator(`${cfg} .ce-main`).innerText(),/Control Hub motor port 3 is used by Front left drive motor and Front right drive motor\./,'shown on that port');
    // The robot's configuration has nothing on port 3: the problem shows under the hub's list.
    await page.click(`${cfg} [data-ce-type="3"]`);await page.click('.ce-menu [data-pick=""]');await page.click(`${cfg} [data-ce-back]`);
    assert.match(await page.textContent(`${cfg} [data-ce-loose]`),/Control Hub motor port 3 is used by/);
    // K. A new robot's pods have no free motor port, so Torque plans each beside a drive motor. The port shows the motor's own
    //    encoder until the pod is picked there, and picking it gives the pod the motor's name.
    {const id=(await project()).setupId,yes=d=>void d.accept();page.on('dialog',yes);await page.evaluate(()=>document.querySelector('#sim-setup-new').click());await page.waitForFunction(id=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId!==id,id);await page.waitForTimeout(800);
      await flow('mechanisms');await page.click('[data-garage-add="chassis"]');await page.click('[data-add-kind="odometry"]');await page.click('#mech-add-chassis [data-sensor-card="odometry3"]');
      await until('three pods',()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='odometry3');await page.click('#mech-add-chassis [data-dialog-done]');
      const pod=await page.evaluate(p=>{const r=window.DeckWiring.state(p).rows.find(r=>r.role==='pod'&&r.planned&&r.via);return r&&{key:r.key,hub:r.hub,port:r.port,via:r.via};},await project());assert.equal(pod?.hub,'control','a pod is planned beside a drive motor');
      await flow('configure');await family(0,'motor');const pick=`#ce-enc-use-${pod.port}`;await page.waitForSelector(pick);assert.equal(await page.inputValue(pick),'','only planned, so not shown as picked');
      await page.selectOption(pick,pod.key);await page.waitForFunction(pod=>{const r=JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot;return r.devices?.[pod.key.slice(6)]?.name===pod.via&&r.wiring.devices[pod.key]?.port===pod.port;},pod);
      assert.equal(await page.inputValue(pick),pod.key,'it stays picked');}
    assert.deepEqual(errors,[]);console.log('configure roles UI: all passed');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
