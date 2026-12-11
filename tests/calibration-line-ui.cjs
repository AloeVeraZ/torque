'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-line-')),app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[path.join(__dirname,'..')],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:dir})});
  try{
    const p=await app.firstWindow(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(8000);
    const calibrate=async()=>{
      await p.waitForFunction(()=>window.deck&&typeof state==='object');await p.evaluate(()=>deck.page('calibrate'));
      await p.getByRole('tab',{name:'Robot',exact:true}).click();
    };
    const setup=async()=>{await p.click('[data-hardware-setup]');await p.locator('#mech-rail [data-garage="chassis"]').waitFor();};
    const add=async kind=>{await p.click('[data-garage-add="chassis"]');await p.click(`[data-add-kind="${kind}"]`);};
    const remove=async id=>{
      const tile=p.locator(`[data-garage="chassis:${id}"]`);
      await tile.click({button:'right'});await p.click('#mech-tile-menu [data-tile-act=delete]');
      await tile.waitFor({state:'detached'});
    };
    await p.setViewportSize({width:1024,height:600});
    await calibrate();
    const runBox=await p.locator('[data-hardware-general]').boundingBox();
    assert.ok(runBox&&runBox.y>=0&&runBox.y+runBox.height<=600,'Run fits above the checklist on a small laptop');
    assert.ok(await p.locator('[data-hardware-general]').isDisabled(),'offline Run is blocked');
    assert.equal(await p.locator('[data-hardware-general]').textContent(),'Run chassis tuning');
    const hubChecked=p.locator('[data-hardware-column=hub] [data-hardware-check]:checked');
    const motor=p.locator('[data-hardware-check=motor-encoder]'),directions=p.locator('[data-hardware-check=directions]');
    assert.equal(await hubChecked.count(),6);
    assert.ok(await motor.isDisabled()&&await directions.isDisabled(),'required measurements start locked');
    // Only the host decides which saved measurements belong to the current robot.
    const cached=await p.evaluate(()=>{
      const box=document.createElement('div'),project=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));
      box.hidden=true;document.body.append(box);
      let reusable={'motor-encoder':{id:'motors'},directions:{id:'directions'}},selection;
      const view=DeckRobotHardwareTests.create({box,host:{project:()=>project,debug:()=>null,source:()=>'simulation',
        targetKey:()=>'checklist-fixture',excludedChecks:()=>['wheel-map'],reusableChecks:()=>reusable,openGeneral:plan=>{selection=plan;}}});
      const field=id=>box.querySelector(`[data-hardware-check="${id}"]`);
      view.refresh();
      field('motor-encoder').click();field('directions').click();
      box.querySelector('[data-hardware-general]').click();
      reusable={};view.refresh();box.remove();
      return {ran:selection.checks,reused:Object.keys(selection.reused).sort(),locked:['motor-encoder','directions'].every(id=>field(id).checked&&field(id).disabled)};
    });
    assert.deepEqual(cached,{ran:['imu-still','sample-moves','turn','encoder-speed'],reused:['motor-encoder','directions'].sort(),locked:true});
    // On a live Control Hub the individual hardware tests are steps of the run too: the ones a check already covers start
    // unticked and say which, a ticked test that moves the robot needs the wheel directions, and Run sends the ticked ones.
    const tests=await p.evaluate(()=>{
      const box=document.createElement('div'),project=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));
      box.hidden=true;document.body.append(box);
      const names=['lf','rf','lb','rb'],manifest={motors:names,i2c:[{n:'imu',k:'imu',h:173,b:0}],chassisPulse:true,relativeTurn:true};
      const values=Object.fromEntries([['i:imu:yaw',0],...names.map(n=>[`m:${n}:pos`,0])]);
      let selection,saved=null;
      const view=DeckRobotHardwareTests.create({box,host:{project:()=>project,source:()=>'control-hub',targetKey:()=>'tests-fixture',
        debug:()=>({running:()=>true,latest:()=>({frame:{t:1},manifest}),values:()=>values}),
        chassis:()=>({imu:'imu',guess:{frontLeft:'lf',frontRight:'rf',backLeft:'lb',backRight:'rb'},up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'}}),
        reusableChecks:()=>({}),openGeneral:plan=>{selection=plan;},savePickedTests:ids=>{saved=ids;}}});
      view.refresh();
      const field=id=>box.querySelector(`[data-hardware-check="${id}"]`),row=id=>field(id).closest('label').textContent;
      const state=Object.fromEntries(['imu-still','power','balance','relative-turn','odometry-line'].map(id=>[id,[field('hw:'+id).checked,field('hw:'+id).disabled]]));
      const notes=[row('hw:imu-still'),row('hw:relative-turn'),row('hw:odometry-line')];
      field('hw:balance').click();
      box.querySelector('[data-hardware-general]').click();box.remove();
      return {state,notes,saved,tests:selection?.tests,checks:selection?.checks};
    });
    assert.deepEqual(tests.state,{'imu-still':[false,false],power:[true,false],balance:[false,false],'relative-turn':[false,false],'odometry-line':[false,true]});
    assert.match(tests.notes[0],/Covered by IMU at rest/);assert.match(tests.notes[1],/Covered by Turn tuning/);assert.match(tests.notes[2],/live XY localizer/);
    assert.deepEqual(tests.saved,['hw:power','hw:odometry-line','hw:balance'],'a ticked test that is blocked now stays ticked');assert.deepEqual(tests.tests,['power','balance']);
    assert.ok(tests.checks.includes('motor-encoder')&&tests.checks.includes('directions'));
    assert.equal(await p.locator('[data-hardware-general]').textContent(),'Run chassis tuning');
    const diagnostics=p.locator('[data-hardware-diagnostics]');
    assert.equal(await diagnostics.getAttribute('open'),null,'individual checks are folded');
    const hub=p.locator('[data-hardware-column=hub] [data-hardware-group=hub]');
    const odo=p.locator('[data-hardware-column=sensors] [data-hardware-group=odo]');
    assert.ok(await hub.evaluate(el=>el.indeterminate),'the wheel finder starts unticked');
    const imu=p.locator('[data-hardware-check=imu-still]');
    await imu.uncheck();
    assert.equal(await p.locator('[data-hardware-column=hub] [data-hardware-check]:checked').count(),5);
    assert.ok(await hub.evaluate(el=>el.indeterminate));
    await hub.check();await hub.uncheck();
    await p.locator('[data-hardware-check=turn]').check();
    assert.equal(await hubChecked.count(),3);
    assert.ok(await motor.isChecked()&&await motor.isDisabled());
    assert.ok(await directions.isChecked()&&await directions.isDisabled());
    assert.equal(await p.getByText(/This run also needs/).count(),0);
    await hub.check();
    assert.equal(await p.locator('[data-hardware-group]').count(),3,'Control Hub, the individual hardware tests and the odometry pods');
    assert.ok(await p.locator('[data-hardware-check=turn]').isVisible());
    assert.ok(await p.locator('[data-hardware-check=turn]').isChecked());
    await p.locator('[data-hardware-check=turn]').uncheck();
    assert.ok(await hub.evaluate(el=>el.indeterminate));
    assert.ok(await p.locator('[data-hardware-check=sample-moves]').isChecked());
    assert.equal(await p.locator('[data-hardware-advanced] [data-hardware-procedure]:visible').count(),0);
    // One test at a time is under Advanced tuning; what autonomous uses is under Settings.
    await p.click('[data-robot-section=advanced]');assert.ok(await p.locator('[data-hardware-check=turn]').isHidden());
    await diagnostics.locator('summary').click();
    assert.ok(await p.locator('[data-hardware-run="imu-still"]').isDisabled());
    await p.selectOption('[data-hardware-select]','motor-encoder');
    assert.equal(await p.locator('[data-hardware-run]').count(),1);
    assert.ok(await p.locator('[data-hardware-run="motor-encoder"]').isDisabled());
    await p.click('[data-robot-section=settings]');
    await p.getByRole('heading',{name:'Settings used in autonomous',exact:true}).waitFor();
    await p.getByRole('heading',{name:'Which controller uses these values?',exact:true}).waitFor();
    assert.ok(await p.locator('#cal-hardware-tests').isHidden());
    await p.click('[data-robot-section=chassis]');
    await p.click('#cal-gate-sim');
    for(const section of ['electronics','mechanisms','camera','chassis']){
      const button=p.locator('[data-robot-section='+section+']');
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.equal(await p.getByRole('tab',{name:'Robot',exact:true}).getAttribute('aria-selected'),'true');
    }
    if(await odo.isEnabled()){
      assert.ok(await odo.isChecked());
      const heading=p.locator('[data-hardware-check=odo-heading]');await heading.uncheck();
      if(await p.locator('[data-hardware-check=odo-travel]').count())assert.ok(await odo.evaluate(el=>el.indeterminate));
      await heading.check();
    }
    await p.click('[data-hardware-general]');
    await p.locator('#cal-imucal [data-fca=stop]').waitFor();
    assert.equal(await p.locator('#cal-imucal [data-fca=start]').count(),0,'one Run starts the guided checks');
    await p.click('#cal-imucal [data-fca=stop]');await p.click('[data-hardware-back]');
    assert.ok(await p.locator('#cal-hardware-tests').evaluate(home=>home.contains(document.activeElement)),'Back restores focus to the checklist even while stopping');
    await p.getByRole('button',{name:'Clear selection'}).click();
    assert.ok(await p.locator('[data-hardware-general]').isDisabled());
    await p.locator('[data-hardware-check=turn]').check();
    await p.getByRole('button',{name:'Run chassis tuning'}).click();
    await p.locator('#cal-imucal [data-fca=stop]').waitFor();
    const snapshot=p.locator('[data-hardware-run-plan]');
    assert.ok(await snapshot.isVisible());
    // The run's checks are listed on the left; the right shows the robot (a canvas) turned to the check running.
    assert.deepEqual((await p.locator('#cal-imucal [data-fca-phases] li[data-phase]').evaluateAll(xs=>xs.map(x=>x.dataset.phase))).filter(x=>x!=='results'),['wheels','hub','turn']);
    await snapshot.locator('canvas').waitFor();
    assert.equal(await snapshot.locator('input').count(),0);
    await p.click('#cal-imucal [data-fca=stop]');await p.click('[data-hardware-back]');
    assert.equal(await hubChecked.count(),3);
    await p.locator('[data-hardware-check=turn]').uncheck();
    // Run the passive hub check and selected Pinpoint travel as one uninterrupted demo.
    await odo.check();
    await p.locator('[data-hardware-check=imu-still]').check();
    await p.locator('[data-hardware-check=odo-heading]').uncheck();
    assert.ok(await p.locator('[data-hardware-check=odo-travel]').isChecked());
    await p.click('[data-hardware-general]');
    const result=p.locator('#cal-panel-imucal [data-fca-results]');
    await result.waitFor({timeout:12000}).catch(async error=>{throw Error(error.message+' '+await p.locator('#cal-imucal').innerText()+' '+errors.join(', '));});
    assert.match(await result.textContent(),/simulat/i);
    const run=await p.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.runs.at(-1));
    assert.equal(run.outcome,'completed');assert.equal(run.source,'simulation');
    assert.deepEqual(run.checks,['imu-still']);
    assert.deepEqual(run.odometry.checks.map(x=>[x.axis,x.direction]),[['forward',1],['forward',-1],['strafe',1],['strafe',-1]]);
    await p.click('[data-hardware-back]');
    await p.locator('[data-cal-exit-sim]').click();
    await p.getByRole('tab',{name:'Field',exact:true}).click();await p.locator('[data-fc-guide]').waitFor();
    assert.deepEqual(await p.locator('#cal-line-nav [data-line-view]').allTextContents(),['Check','Setup']);
    const fieldSettings=p.locator('[data-lane-options]');
    const openFieldSettings=async()=>{if(await fieldSettings.getAttribute('open')===null)await fieldSettings.locator('summary').click();};
    await p.click('[data-line-view=tags]');await p.locator('#cal-line-panel h2').waitFor();
    const fieldRun=p.locator('[data-lane-act=start]');
    assert.equal(await p.locator('#cal-line-panel h2').textContent(),'Field check');
    assert.equal(await fieldRun.textContent(),'Run field check');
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
    await p.getByRole('tab',{name:'Robot',exact:true}).click();
    assert.equal(await p.locator('[data-hardware-check=turn]').isChecked(),false,'saved selection survives reload');

    const sensors=p.locator('[data-hardware-column=sensors]');
    const boards=[['externalImu','imu','REV 9-Axis IMU'],['webcam','webcam','Webcam'],['octoquad','octoquad','OctoQuad']];
    const device=(board,kind)=>sensors.locator(`[data-hardware-check="device-${kind}:${board}1"]`);
    await setup();
    await remove('pinpoint');
    for(const [kind] of boards){await add(kind);await p.locator(`[data-garage="chassis:${kind}1"]`).waitFor();}
    await calibrate();
    for(const [board,kind,title] of boards){
      const checkbox=device(board,kind);
      await checkbox.waitFor();
      assert.match(await checkbox.evaluate(el=>el.labels[0].textContent),new RegExp(title,'i'));
    }
    assert.equal(await sensors.getByRole('checkbox',{name:/Pinpoint/i}).count(),0,'removing the selected Pinpoint removes its checks');
    assert.ok(await p.locator('[data-hardware-general]').isDisabled(),'configured devices do not allow an offline run');

    await setup();await add('odometry');
    const pinpoint=p.locator('#mech-add-chassis [data-sensor-card=fused]'),pinpointTile=p.locator('[data-garage="chassis:pinpoint"]');
    await pinpoint.click();
    assert.equal(await pinpoint.getAttribute('aria-pressed'),'true');
    assert.equal(await pinpointTile.count(),0,'choosing a localizer waits for Done before changing the robot');
    await p.click('#mech-add-chassis [data-dialog-done]');
    await pinpointTile.waitFor();
    await calibrate();
    assert.match(await odo.evaluate(el=>el.labels[0].textContent),/Pinpoint/i);
    await p.reload();await calibrate();
    for(const [board,kind] of boards)await device(board,kind).waitFor();
    assert.match(await odo.evaluate(el=>el.labels[0].textContent),/Pinpoint/i);

    await p.click('#cal-gate-sim');
    for(const group of [hub,odo]){await group.check();await group.uncheck();}
    for(const [board,kind] of boards){const check=device(board,kind);await check.uncheck();await check.check();}
    await p.click('[data-hardware-general]');
    await result.waitFor({timeout:12000}).catch(async error=>{throw Error(error.message+' '+await p.locator('#cal-imucal').innerText()+' '+errors.join(', '));});
    const extrasRun=await p.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.runs.at(-1));
    assert.equal(extrasRun.outcome,'completed');assert.equal(extrasRun.source,'simulation');
    assert.deepEqual(extrasRun.checks||[],[],'the extras-only run omits Control Hub checks');
    assert.deepEqual(extrasRun.odometry.checks.map(check=>check.id),boards.map(([board,kind])=>`device-${kind}:${board}1`));
    assert.ok(extrasRun.odometry.checks.every(check=>check.grade==='preview'&&!Object.hasOwn(check,'observed')),
      'the demo records previews without measured values');
    await p.click('[data-hardware-back]');await p.locator('[data-cal-exit-sim]').click();

    await setup();
    for(const [kind] of boards)await remove(kind+'1');
    await calibrate();
    for(const [board,kind] of boards)assert.equal(await device(board,kind).count(),0,`deleted ${kind} leaves Calibrate`);
    assert.match(await odo.evaluate(el=>el.labels[0].textContent),/Pinpoint/i);
    assert.deepEqual(errors,[]);console.log('Guarded Setup and Calibrate passed configured sensors, demo checks, camera replay, and saved selections.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
