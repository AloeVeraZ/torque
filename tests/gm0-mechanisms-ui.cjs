'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-gm0-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[path.resolve(__dirname,'..')],
    env:env({DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:dir})});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const pick=async(cat,id)=>{
      await page.click('#mech-add');await page.click('button[data-pick-cat="'+cat+'"]');
      await page.click(id.startsWith('cat:')?'[data-v="'+id+'"]':'[data-lib="'+id+'"] [data-m="add"]');
    };
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.click('#robot-setup-tab');await page.click('#sim-setup-new');
    await page.getByRole('textbox',{name:'Setup name'}).press('Enter');
    await page.click('[data-setup-page=connect] .sim-setup-nav .primary');await page.click('[data-setup-page=robot] .sim-setup-nav .primary');
    await page.locator('#mech-from-cad').hover();await page.locator('#disabled-reason').waitFor();
    assert.match(await page.innerText('#disabled-reason'),/Import CAD/);
    // This test exercises the editable catalog, including its drivetrain choices.
    await page.evaluate(()=>{window.DeckMechanismTypes.CHASSIS_ONLY=false;});
    await page.click('#mech-add');
    assert.equal(await page.locator('#disabled-reason').count(),0);
    assert.deepEqual(await page.locator('#mech-picker [data-cat=drive]').evaluateAll(items=>items.map(el=>el.dataset.v||el.dataset.lib)),
      ['cat:gb-strafer','cat:rev-mecanum-v2','cat:sw-drive-v2','mecanum-drive']);
    await page.locator('[data-v="cat:gb-strafer"] img').waitFor();
    await page.click('[data-v="cat:rev-mecanum-v2"]');
    await pick('drive','cat:sw-drive-v2');
    const sw=(await project()).robot;
    assert.equal(sw.driveRpm,434);assert.equal(sw.wheelDiameterMm,110);
    assert.equal(Object.values(sw.wiring.devices).filter(x=>x.model==='other-motor').length,4);
    await pick('drive','cat:gb-strafer');
    assert.equal((await project()).robot.driveRpm,312);
    // A mecanum kit picked on a swerve changes the drivetrain, not only its wheels and motors.
    await page.evaluate(()=>{const s=document.querySelector('#sim-drivetrain');s.value='coaxSwerve';s.dispatchEvent(new Event('change'));});assert.equal((await project()).robot.drivetrain,'coaxSwerve');
    await pick('drive','cat:gb-strafer');assert.equal((await project()).robot.drivetrain,'mecanum');assert.equal(Object.values((await project()).robot.wiring.devices).filter(x=>x.model==='gobilda-5203-312').length,4);
    await pick('odometry','gobilda-pinpoint');
    assert.equal((await project()).sensors.localization,'fused');
    await pick('lift','cat:gb-rack-5kg');
    const reverse='#mech-parts [data-m-f=reversed]:visible',actuator='#mech-parts [data-m-f=actuator]:visible';
    await page.check(reverse);
    const rack=async()=>{const k=(await project()).kinematics;return {a:k.actuators[0],travel:k.joints[0].upper-k.joints[0].lower,states:Object.values(k.joints[0].states)};};
    assert.ok(Math.max(...(await rack()).states)>9);
    await page.selectOption(actuator,'linear');const linear=await rack();
    assert.ok(linear.travel>1.9&&linear.travel<2.1);assert.ok(Math.max(...linear.states)>1.9);
    await page.selectOption(actuator,'servo');
    assert.ok((await rack()).a.reversed);assert.ok((await rack()).travel>9);
    await pick('arm','arm-with-wrist');
    const arm=(await project()).kinematics.joints.find(j=>j.recipe==='arm-with-wrist');
    assert.ok(arm&&(await project()).kinematics.joints.some(j=>j.parent===arm.id&&j.kind==='wrist'));
    for(const id of ['crank-rocker','toggle-linkage']){
      await pick('linkage',id);
      const k=(await project()).kinematics,j=k.joints.find(j=>j.recipe===id);
      assert.equal(k.actuators.find(a=>a.joint===j.id)?.kind,id==='toggle-linkage'?'servo':'dcmotor');
    }
    await pick('intake','dual-servo-claw');await pick('intake','dual-servo-claw');
    const claws=(await project()).kinematics.actuators.filter(a=>a.device2);
    assert.equal(new Set(claws.flatMap(a=>[a.device,a.device2])).size,4);
    await pick('inside','direct-transfer');
    const k=(await project()).kinematics,passive=k.joints.find(j=>j.recipe==='direct-transfer');
    assert.equal(passive.type,'fixed');assert.ok(!k.actuators.some(a=>a.joint===passive.id));
    await pick('inside','roller-conveyor');await pick('turret','turret');
    assert.equal((await project()).kinematics.joints.at(-1).recipe,'turret');
    await pick('lift','cat:gb-viper-2s-336');
    const transmission=page.locator('[data-mech-gearing]:visible');
    await page.locator('[data-worked-change^="kin:"]:visible').last().click();
    const viper=async()=> (await project()).kinematics.actuators.find(a=>a.model==='gobilda-5203-435'&&a.transmission?.some(st=>st.kind==='spool'));
    const original=await viper();
    await transmission.locator('[data-j=stage-add]').click();
    await transmission.locator('[data-stage-f=kind]').last().selectOption('belt');
    const geared=await viper();
    assert.ok(Math.abs(geared.ratio/original.ratio-2)<.001);
    assert.ok(Math.abs(geared.speed/original.speed-.5)<.001);
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    assert.deepEqual((await viper()).transmission,geared.transmission);
    assert.deepEqual(errors,[]);console.log('Passed common mechanisms, drive kits, Pinpoint, passive and paired outputs, rack travel and CAD hints.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
