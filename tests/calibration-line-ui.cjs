'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
// DECK_TEST_NO_WEBGL=1 starts Torque without WebGL: a machine that draws WebGL in software (the cloud runner) blocks the page for seconds at
// each 3D picture, and the simulated run's safety timeouts then stop it. Only the check that the run's 3D picture shows is skipped.
const noGL=process.env.DECK_TEST_NO_WEBGL==='1';
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-line-')),app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[...(noGL?['--disable-gpu','--disable-software-rasterizer']:[]),path.join(__dirname,'..')],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:dir})});
  try{
    const p=await app.firstWindow(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(8000);
    const calibrate=async()=>{
      await p.waitForFunction(()=>window.deck&&typeof state==='object');await p.evaluate(()=>deck.page('calibrate'));
      await p.getByRole('tab',{name:'Robot',exact:true}).click();
    };
    // Setup → Mechanisms → the chassis' tiles, where the boards and the localizer are added and removed.
    const setup=async()=>{
      await p.evaluate(()=>deck.page('setup'));await p.click('#sim-setup-step-mechanisms');
      await p.locator('#mech-rail [data-garage="chassis"]').waitFor();
    };
    const add=async kind=>{await p.click('[data-garage-add="chassis"]');await p.click(`[data-add-kind="${kind}"]`);};
    const remove=async id=>{
      const tile=p.locator(`[data-garage="chassis:${id}"]`);
      await tile.click({button:'right'});await p.click('#mech-tile-menu [data-tile-act=delete]');
      await tile.waitFor({state:'detached'});
    };
    // Chassis tuning is the run itself: Run All over configured rows, its seven checks and Results, each check with its own Run.
    const chassisPane=p.locator('#cal-imucal'),runAll=chassisPane.locator('[data-fca=start]'),stopButton=chassisPane.locator('[data-fca=stop]');
    const phaseRows=chassisPane.locator('[data-fca-phases] li[data-phase]'),rowRun=id=>chassisPane.locator(`[data-fca-rerun="${id}"]`);
    const phases=()=>phaseRows.evaluateAll(xs=>xs.map(x=>x.dataset.phase));
    const states=()=>phaseRows.evaluateAll(xs=>Object.fromEntries(xs.map(x=>[x.dataset.phase,x.dataset.state])));
    const ROWS=['checks','wheels','corners','hub','moves','xy','turn','results','odometry'];
    const LABELS=['IMU at rest','Motor and encoder response','Which motor is on each wheel','Drive directions and IMU orientation',
      'Forward, reverse, and sideways motion','Drive encoder speed and balance','Turn tuning','Results','goBILDA Pinpoint · heading and travel'];
    const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration||{});
    // Waits for the run started after `before` saved runs to finish, and gives what it saved.
    const finished=async before=>{
      await p.waitForFunction(n=>(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration?.runs?.length||0)>n&&
        !document.querySelector('#cal-panel-imucal [data-fca=stop]'),before,{timeout:15000})
        .catch(async error=>{throw Error(error.message+' '+await chassisPane.innerText()+' '+errors.join(', '));});
      return (await saved()).runs.at(-1);
    };
    const individual=async()=>{await p.click('[data-robot-section=measurements]');await p.locator('[data-hardware-view=manual]').waitFor();};
    await p.setViewportSize({width:1024,height:600});
    await calibrate();
    assert.equal(await p.getAttribute('[data-robot-section=chassis]','aria-pressed'),'true','Robot opens on Chassis tuning');
    assert.equal(await runAll.textContent(),'Run All');
    assert.deepEqual(await phases(),ROWS,'Chassis tuning lists its configured rows directly');
    assert.deepEqual(await phaseRows.evaluateAll(xs=>xs.map(x=>x.querySelector('.fca-phase-name > :first-child').textContent)),LABELS);
    const runBox=await runAll.boundingBox(),firstRow=await phaseRows.first().boundingBox();
    assert.ok(runBox&&firstRow&&runBox.y>=0&&runBox.y+runBox.height<=Math.min(firstRow.y,600),'Run fits above the checks on a small laptop');
    assert.ok(await runAll.isDisabled(),'offline Run is blocked');
    assert.ok(await p.locator('#cal-gate').isVisible());
    assert.match(await p.locator('#cal-gate').textContent(),/Connect/,'the shared notice says why');
    assert.equal(await chassisPane.getByText('Connect the selected robot to start tuning.').count(),0);
    // Offline, each check can still be practised on the simulated robot; Results has no Run of its own.
    assert.deepEqual(await chassisPane.locator('[data-fca-rerun]').evaluateAll(xs=>xs.map(x=>[x.dataset.fcaRerun,x.textContent,x.disabled])),
      ROWS.filter(id=>id!=='results').map(id=>[id,'Run in simulation',false]));
    assert.deepEqual(await p.locator('[data-robot-section]').evaluateAll(xs=>xs.map(x=>[x.dataset.robotSection,x.textContent])),[['chassis','Chassis tuning'],['measurements','Chassis tuning'],['mechanisms','Mechanisms'],['camera','Onboard camera']],'Automatic tuning: Chassis tuning; Manual tuning: Chassis tuning, Mechanisms, Onboard camera; no Electronics');
    const heading=chassisPane.locator('[data-phase=odometry]');
    assert.match(await heading.innerText(),/Pinpoint/);
    await individual();
    assert.ok(await chassisPane.isHidden());
    assert.ok(await p.locator('[data-hardware-procedure]').isVisible());
    assert.ok(await p.locator('[data-hardware-run="imu-orientation"]').isDisabled());
    assert.equal(await p.locator('[data-hardware-all],[data-hardware-select],[data-robot-section=advanced],[data-robot-section=individual]').count(),0);
    assert.ok(await p.locator('[data-hardware-sensors-run]').isDisabled());
    if(process.env.DECK_SHOTS)await p.screenshot({path:path.join(process.env.DECK_SHOTS,'manual.png')});
    await p.click('[data-robot-section=chassis]');
    // Results opens before any run too: it says which settings simulation and autonomous go by, and nothing stands below the two columns.
    await p.locator('#cal-imucal [data-fca-detail=results]').click();

    await p.getByRole('heading',{name:'Which controller uses these values?',exact:true}).waitFor();
    assert.ok(await p.locator('#cal-hardware-tests').isHidden());
    await p.click('[data-robot-section=chassis]');
    await p.click('#cal-gate-sim');
    for(const section of ['camera','chassis']){
      const button=p.locator('[data-robot-section='+section+']');
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.equal(await p.getByRole('tab',{name:'Robot',exact:true}).getAttribute('aria-selected'),'true');
    }
    // The simulated robot: one Run starts every check, the rows stay on the run screen, and Stop returns straight to them.
    assert.ok(await runAll.isEnabled(),'the simulated robot can run Chassis tuning');
    assert.deepEqual(await chassisPane.locator('[data-fca-rerun]').allTextContents(),Array(ROWS.length-1).fill('Run'));
    await runAll.click();
    await stopButton.waitFor();
    assert.equal(await runAll.count(),0,'one Run starts the guided checks');
    assert.deepEqual(await phases(),ROWS,'the rows stay on the run screen');
    assert.ok(Object.values(await states()).includes('now'),'the check running is marked');
    assert.equal(await chassisPane.locator('[data-fca-rerun]').count(),0,'no row starts another run while one runs');
    // The right shows the robot (a canvas) turned to the check running, with nothing to type.
    const snapshot=p.locator('[data-hardware-run-plan]');
    assert.ok(await snapshot.isVisible());
    if(!noGL)await snapshot.locator('canvas').waitFor();
    assert.equal(await snapshot.locator('input').count(),0);
    await stopButton.click();
    await runAll.waitFor();
    assert.equal(await p.locator('[data-hardware-back]').count(),0,'Stop needs no Back');
    assert.ok(await runAll.isEnabled());
    assert.ok(await chassisPane.evaluate(el=>el.contains(document.activeElement)),'focus stays in Chassis tuning after Stop');
    // One row runs on its own: Turn tuning measures the wheels and the hub it needs first.
    await rowRun('turn').click();
    await stopButton.waitFor();
    const running=Object.entries(await states()).find(([,state])=>state==='now')?.[0];
    assert.ok(['wheels','hub','turn'].includes(running),'Turn tuning starts with what it needs, not '+running);
    await stopButton.click();await runAll.waitFor();
    // IMU at rest alone runs through to its result on the simulated robot.
    let before=(await saved()).runs?.length||0;
    await rowRun('checks').click();
    const imuRun=await finished(before),result=p.locator('#cal-panel-imucal [data-fca-results]');
    assert.equal(imuRun.outcome,'completed');assert.equal(imuRun.source,'simulation');
    assert.deepEqual(imuRun.checks,['imu-still']);
    assert.equal((await states()).checks,'done');
    await result.waitFor();assert.match(await result.textContent(),/IMU at rest completed.*heading drifted/,'the row shows its own readings');
    // Optional floor marks remain available for independent absolute scale.
    await individual();
    before=(await saved()).runs?.length||0;
    await p.click('[data-hardware-sensors-run]');
    assert.equal(await p.getAttribute('[data-robot-section=measurements]','aria-pressed'),'true');
    const travelRun=await finished(before);
    assert.equal(travelRun.outcome,'completed');assert.equal(travelRun.source,'simulation');
    assert.deepEqual(travelRun.checks||[],[],'the sensor run omits Control Hub checks');
    assert.equal(travelRun.odometry.checks.filter(c=>c.id==='odo-travel').length,4);
    assert.ok(travelRun.odometry.checks.some(c=>c.id==='odo-heading'));
    await p.locator('#cal-marked [data-fca-results]').waitFor();
    assert.equal((await saved()).chassis?.excludedChecks,undefined);
    await p.locator('[data-cal-exit-sim]').click();

    await p.getByRole('tab',{name:'Field',exact:true}).click();await p.locator('[data-fc-guide]').waitFor();
    assert.deepEqual(await p.locator('#cal-line-nav [data-line-view]').allTextContents(),['Camera and AprilTags','Setup']);
    const fieldSettings=p.locator('[data-lane-options]');
    const openFieldSettings=async()=>{if(await fieldSettings.getAttribute('open')===null)await fieldSettings.locator('summary').click();};
    await p.click('[data-line-view=tags]');await p.locator('#cal-line-panel h2').waitFor();
    const fieldRun=p.locator('[data-lane-act=start]');
    assert.equal(await p.locator('#cal-line-panel h2').textContent(),'Field tuning');
    assert.equal(await fieldRun.textContent(),'Run field tuning');
    assert.ok(!await fieldRun.isVisible()||await fieldRun.isDisabled());
    assert.equal(await p.locator('#cal-line-panel input:visible').count(),0);await openFieldSettings();await p.selectOption('[data-line-val=course]','custom');
    await p.fill('[data-line-val=length]','16');await p.locator('[data-line-val=length]').blur();await p.selectOption('[data-line-val=motion]','left');
    await p.selectOption('[data-line-val=target]','tape');await p.getByText('Register the tape on a frame from this field setup.',{exact:true}).waitFor();await p.click('[data-lane-act=freeze]');
    assert.match(await p.locator('[data-lane-status]').textContent(),/fresh registered/i);
    await p.click('[data-line-view=setup]');await p.locator('[data-fc-guide]').waitFor();
    await p.click('[data-line-view=tags]');await openFieldSettings();await p.selectOption('[data-line-val=mode]','recording');assert.equal(await fieldRun.count(),0);
    await p.reload();await p.waitForFunction(()=>window.deck&&typeof state==='object');await p.evaluate(()=>deck.page('calibrate'));
    await p.getByRole('tab',{name:'Field',exact:true}).click();
    await p.click('[data-line-view=tags]');
    await openFieldSettings();assert.equal(await p.inputValue('[data-line-val=course]'),'guided');
    await p.selectOption('[data-line-val=course]','custom');
    assert.equal(await p.inputValue('[data-line-val=length]'),'16');assert.equal(await p.inputValue('[data-line-val=motion]'),'left');
    await p.getByRole('tab',{name:'Robot',exact:true}).click();await individual();
    assert.match(await heading.innerText(),/Pinpoint/);

    const sensors=p.locator('[data-fca-devices]');
    const boards=[['externalImu','imu','REV 9-Axis IMU'],['webcam','webcam','Webcam'],['octoquad','octoquad','OctoQuad']];
    const device=(board,kind)=>sensors.locator(`[data-fca-device="device-${kind}:${board}1"]`);
    await setup();
    await remove('pinpoint');
    for(const [kind] of boards){await add(kind);await p.locator(`[data-garage="chassis:${kind}1"]`).waitFor();}
    await calibrate();
    for(const [board,kind,title] of boards){
      const checkbox=device(board,kind);
      await checkbox.waitFor();
      assert.match(await checkbox.innerText(),new RegExp(title,'i'));
    }
    assert.equal(await sensors.locator('[data-hardware-check^=odo-]').count(),0,'removing the selected Pinpoint removes its checks');
    assert.ok(await runAll.isDisabled(),'configured devices do not allow an offline run');

    await setup();await add('odometry');
    const pinpoint=p.locator('#mech-add-chassis [data-sensor-card=fused]'),pinpointTile=p.locator('[data-garage="chassis:pinpoint"]');
    await pinpoint.click();
    assert.equal(await pinpoint.getAttribute('aria-pressed'),'true');
    // As in Setup's other odometry tests, selection installs the sensor. Done opens its tile.
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization),'fused');
    assert.ok(await p.locator('#mech-add-chassis').isVisible(),'the picker stays open to show the placement instructions');
    await p.click('#mech-add-chassis [data-dialog-done]');
    await pinpointTile.waitFor();
    assert.equal(await pinpointTile.count(),1);
    await calibrate();
    await heading.waitFor();assert.equal(await heading.count(),1,'the Pinpoint is back with its checks');
    await p.reload();await calibrate();
    for(const [board,kind] of boards)await device(board,kind).waitFor();
    await heading.waitFor();

    // The configured boards alone, on the simulated robot: previews, with no measured values and no Control Hub checks.
    await p.click('[data-robot-section=chassis]');await p.click('#cal-gate-sim');
    assert.equal(await sensors.locator('input').count(),0);
    before=(await saved()).runs?.length||0;
    await rowRun('devices').click();
    const extrasRun=await finished(before);
    assert.equal(extrasRun.outcome,'completed');assert.equal(extrasRun.source,'simulation');
    assert.deepEqual(extrasRun.checks||[],[],'the extras-only run omits Control Hub checks');
    assert.deepEqual(extrasRun.odometry.checks.map(check=>check.id),boards.map(([board,kind])=>`device-${kind}:${board}1`));
    assert.ok(extrasRun.odometry.checks.every(check=>check.grade==='preview'&&!Object.hasOwn(check,'observed')),
      'the demo records previews without measured values');
    await p.locator('[data-cal-exit-sim]').click();

    await setup();
    for(const [kind] of boards)await remove(kind+'1');
    await calibrate();
    for(const [board,kind] of boards)assert.equal(await device(board,kind).count(),0,`deleted ${kind} leaves Calibrate`);
    await heading.waitFor();
    assert.deepEqual(errors,[]);console.log('Guarded Setup and Calibrate passed Chassis tuning rows, individual tests, configured sensors, demo checks, camera replay, and automatic selection.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
