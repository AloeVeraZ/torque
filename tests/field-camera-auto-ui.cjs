'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Calibrate → Field camera → Automatic calibration in the real app with no robot: the simulated camera watches the simulated
// mecanum robot, which has two motors reversed, two on each other's wheels and an IMU that reads 4 % short. One run finds all
// of it and writes it where Calibrate → Electronics reads it (the simulated robot's records), with the field camera's note
// showing there; Undo puts everything back; Stop in the middle of a second run stops it and changes nothing. The robot link is
// stubbed: nothing is ever sent to a robot (no debug-send at all). The refusal for other drivetrains is in field-camera-auto.test.cjs.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/field-camera-auto-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-field-auto-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // No robot anywhere: every robot-link call says so, and any line sent to a robot is counted.
    await app.evaluate(({ipcMain})=>{const g=global;g.__sent=[];ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{
      if(action==='debug-send'){g.__sent.push(d?.line);return {ok:true,value:true};}
      if(action==='detect')return {ok:true,value:{usb:{found:false},wifi:{robot:false}}};if(action==='usb-status')return {ok:true,value:{found:false}};
      return {ok:false,error:'no robot in this test: '+action};});});
    // The robot turns by the Control Hub's IMU (plain drive encoders), so its scale is the one measured.
    await page.evaluate(()=>{const s=document.querySelector('#sim-localization');s.value='encoders';s.dispatchEvent(new Event('change'));});
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await page.click('#cal-gate-sim');
    const fieldView=id=>page.locator(`#cal-line-nav [data-line-view="${id}"]`).click();
    const editStage=async id=>{
      await fieldView('setup');const edit=page.locator('details[data-fc-extra=setup-edit]');
      if(await edit.getAttribute('open')===null)await edit.locator('summary').click();
      await edit.locator(`[data-fc-edit=${id}]`).click();
    };
    const openAuto=async()=>{
      await fieldView('tags');const settings=page.locator('[data-lane-options]');
      if(await settings.getAttribute('open')===null)await settings.locator('summary').click();
      await settings.locator('[data-fc-view=auto]').click();
    };
    await page.click('[data-cal-top=fieldcam]');await fieldView('setup');
    // Setup: printed tags, the simulated camera above the middle, the field found and checked, the robot's tag measured.
    if(await page.locator('[data-fc-src=sim]').getAttribute('aria-pressed')!=='true')await page.click('[data-fc-src=sim]');
    await page.click('[data-fc-view=setup]');
    // Keep the tags large enough to measure heading while the real detector runs on 1080p frames.
    await page.click('.fc-fixed summary');await page.click('[data-fc=unlock]');await page.fill('[data-fc-size]','128');await page.locator('[data-fc-size]').blur();
    await page.click('[data-fc-printed=yes]');
    await editStage('camera');await page.click('[data-fc-extra=sim] summary');await page.click('[data-fc-place=middle]');await page.click('[data-fc-quality=ordinary]');
    await page.waitForFunction(()=>/^Torque sees all 5 tags\./.test(document.querySelector('[data-fc-camsay]')?.textContent||''),null,{timeout:30000});
    await editStage('field');await page.click('[data-fc=find]');
    await page.waitForFunction(()=>!!document.querySelector('.fc-result .fc-quality')||!!document.querySelector('[data-fc-red]'),null,{timeout:30000});
    if(await page.locator('[data-fc-red="3"]').isVisible())await page.click('[data-fc-red="3"]');
    await page.click('[data-fc=field-yes]');
    await page.click('[data-fc=robot-done]');await page.click('[data-fc=demo-reference]');
    // The simulated robot's mistakes, before its pane opens. It is a stiff chassis too: the motor named for the back left wheel
    // turns only at 75 %, the others at 30 %.
    await page.evaluate(()=>window.DeckFieldAuto.simFaults({reverse:['frontRight','backLeft'],swap:['frontLeft','backRight'],imuReads:.96,imuSign:1,friction:{frontLeft:.3,frontRight:.3,backLeft:.75,backRight:.3}}));
    await openAuto();await page.waitForSelector('[data-fc-auto] [data-fca=start]');
    assert.equal((await page.evaluate(()=>window.DeckFieldAuto.chassisNow())).imuKind,'hub','it turns by the hub IMU');assert.ok((await page.evaluate(()=>window.DeckFieldAuto.chassisNow())).imu);
    const pane=()=>page.textContent('[data-fc-auto]');
    assert.match(await pane(),/This works only for a mecanum robot/);assert.match(await pane(),/raises its power a step at a time until it moves, up to 100 %/);assert.match(await pane(),/at least 24 in from every wall/);assert.match(await pane(),/Stop is on screen the whole time/);
    assert.equal(await page.locator('#cal-panel-fieldcam [data-fca-sim]').count(),1,'it says this is the simulated robot');
    async function startWhenSeen(){
      const start=page.locator('#cal-panel-fieldcam [data-fca=start]'),stop=page.locator('#cal-panel-fieldcam [data-fca=stop]');
      for(let i=0;i<5&&!await stop.isVisible();i++){await start.click().catch(async e=>{
        const poses=await page.evaluate(()=>({sim:DeckFieldAuto.simPose(),camera:document.querySelector('[data-fc-stage]')?.dataset.pose}));
        throw Error(e.message+' '+await pane()+' '+JSON.stringify(poses));
      });await wait(300);}
      assert.ok(await stop.isVisible(),'Stop shows while it runs: '+await pane());
    }
    const before=await page.evaluate(()=>window.DeckFieldAuto.records());
    const guess=await page.evaluate(()=>{const s=window.DeckFieldAuto.records();return s;});assert.ok(guess);
    // ---- the run
    const t0=Date.now();await startWhenSeen();
    // If Torque cannot tell moved motors from a turned tag, it asks once whether the robot drove toward its front: it did.
    let askedFront=0;for(const end=Date.now()+180000;Date.now()<end;){if(await page.locator('#cal-panel-fieldcam :is([data-fca-results],[data-fca-said])').count())break;
      const input=page.locator('dialog[data-fca-input][open]'),ready=input.locator('[data-watch-ok]');
      if(await ready.isVisible())await ready.click();
      const reposition=page.getByRole('button',{name:'Return to start and continue'});
      if(await reposition.isVisible())await reposition.click();
      if(await input.locator('[data-fca-answer=yes]').count()){assert.match(await input.locator('[data-fca-paused]').innerText(),/Did the robot just drive toward its front\?/);askedFront++;await input.locator('[data-fca-answer=yes]').click();}await wait(250);}
    console.log('asked about the front',askedFront,'times');assert.ok(askedFront<=1);
    const said=await pane();console.log(`run took ${((Date.now()-t0)/1000).toFixed(0)} s:\n${said}`);
    assert.equal(await page.locator('#cal-panel-fieldcam [data-fca-results]').count(),1,'it finished: '+said);
    assert.match(said,/drives the front left wheel\. Torque put it there\./);assert.match(said,/drives the back right wheel\. Torque put it there\./);
    const scaleMeasured=/Torque corrected it\./.test(said);
    if(scaleMeasured)assert.match(said,/IMU reads turns (3\.[5-9]|4(\.\d)?) % short\. Torque corrected it\./,'the simulated IMU reads 4.2 % short');
    else assert.match(said,/The two turns did not agree about the IMU, so Torque left it as it was\./);
    // The stiff wheel, wherever its motor really is, and each motor's least power.
    assert.match(said,/wheel needs 8\d ?% to turn while the others turn at (30|40) ?%\. Check it for rubbing, a tight bevel gear or a bent shaft\./);assert.match(said,/The least power that moved each motor, as measured \(not a setting\): /);
    const after=await page.evaluate(()=>window.DeckFieldAuto.records());
    const el=after.electronics,slots=el.chassis.slots,names=Object.fromEntries(Object.entries(slots).map(([k,v])=>[k,v.motor]));
    const was=before.electronics?.chassis?.slots;const wasName=k=>was?.[k]?.motor;
    if(was){assert.equal(names.frontLeft,wasName('backRight'),'the two swapped motors are on each other’s wheels');assert.equal(names.backRight,wasName('frontLeft'));
      assert.equal(names.frontRight,wasName('frontRight'));assert.equal(names.backLeft,wasName('backLeft'));}
    for(const k of ['frontLeft','frontRight','backLeft','backRight']){const d=el.dir[names[k]];assert.ok(d,`${k} has Electronics' answer`);assert.equal(d.by,'field camera');}
    for(const id of ['forward','back','left','right'])assert.equal(after.chassis.moves[id],true,`Mechanisms' ${id} checked`);
    assert.ok(after.chassis.byCamera?.at);assert.equal(Object.values(el.breakaway||{}).filter(m=>m.stiff).length,1,'the motor data is kept, one stiff motor');
    const left=(el.left||[]).find(x=>x.by==='field camera');
    if(scaleMeasured){assert.ok(left,'the IMU’s left turn is kept');assert.equal(left.sign,1);assert.ok(Math.abs(left.scale-1/.96)<.01,`IMU scale ${left.scale}`);}
    else assert.deepEqual(el.left||[],before.electronics?.left||[],'unconfirmed turns preserve the previous IMU calibration');
    // The reversed ones: each wheel's direction against what was kept before (a reversed motor and a swapped one).
    const changed=['frontRight','backLeft'].map(k=>names[k]);for(const n of changed)assert.match(said,new RegExp(`\\(${n}\\) was (reversed when it should not be|not reversed when it should be)\\. Torque flipped it\\.`));
    // ---- Electronics shows the camera's answer
    await openCalibrationSection(page,'electronics');// Robot's row has no Electronics button: its deep link, as links-ui opens it
    const pick=page.locator(`#cal-links [data-elec-pick="${names.frontRight}"]`);
    if(await pick.count()){await pick.first().click();await page.waitForSelector('[data-elec-dir-kept]',{timeout:10000});assert.match(await page.textContent('[data-elec-dir-kept]'),/The field camera checked this\./);}
    else console.log('Electronics has no tile for',names.frontRight,'(not checked here)');
    // ---- Undo
    await page.click('[data-cal-top=fieldcam]');await openAuto();await page.waitForSelector('#cal-panel-fieldcam [data-fca=undo]');
    await page.click('#cal-panel-fieldcam [data-fca=undo]');await page.waitForSelector('#cal-panel-fieldcam [data-fca=start]');
    const undone=await page.evaluate(()=>window.DeckFieldAuto.records());
    assert.deepEqual(undone.electronics,before.electronics,'Undo puts Electronics back');assert.deepEqual(undone.chassis,before.chassis,'and Mechanisms');
    // ---- Stop in the middle
    await startWhenSeen();
    await wait(3500);if(!await page.locator('#cal-panel-fieldcam [data-fca=stop]').count())throw Error('the second run was not running: '+await pane());await page.click('#cal-panel-fieldcam [data-fca=stop]');
    await page.waitForSelector('#cal-panel-fieldcam [data-fca-said]',{timeout:15000}).catch(async()=>{throw Error('Stop did not end the run: '+await pane());});assert.match(await page.textContent('#cal-panel-fieldcam [data-fca-said]'),/Stopped\..*Nothing was changed\./);
    const stopped=await page.evaluate(()=>window.DeckFieldAuto.records());assert.deepEqual(stopped.electronics,before.electronics);assert.deepEqual(stopped.chassis,before.chassis);
    assert.deepEqual(await app.evaluate(()=>global.__sent),[],'nothing was sent to a robot');
    assert.deepEqual(errors,[]);console.log('field-camera-auto-ui: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
