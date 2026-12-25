'use strict';
const {env:offline}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
(async()=>{
  const root=path.join(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'torque-procedures-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:offline({DECK_DATA_DIR:data,DECK_HEADLESS:'1'})});
  try{
    const page=await app.firstWindow();page.setDefaultTimeout(15000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>!!window.DeckCalibrationProcedures&&!!window.DeckAutoCalibration&&!!window.DeckPedroHardwareCalibration);
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    await page.click('[data-robot-section=measurements]');await page.waitForSelector('[data-hardware-view=manual]');
    await page.evaluate(()=>{
      const project={setupId:'ui-test',controller:'ftc',robot:DeckSimConfig.robot({},'ftc'),sensors:{localization:'encoders'},calibration:{chassis:{}}};
      const A=DeckAutoCalibration,wheels={},encoders={},rows=DeckWiring.state(project).rows;
      for(const k of ['frontLeft','frontRight','backLeft','backRight']){
        const name=rows.find(r=>r.key==='robot.'+k).name;wheels[k]={name,driveSign:1};encoders[name]={role:'drive',status:'observed',sign:1};
      }
      project.calibration.chassis.byGeneral={source:'control-hub',hardware:A.dependency(project,'drive'),evidence:{wheels,encoders}};
      const t=window.procedureFixture={project,key:'one',source:'control-hub',canceled:0,pulses:[],saves:0,release:false,freeze:false};
      const camera=project.calibration.fieldCamera={camera:{cam:true,source:'local:fixture'},source:{kind:'local',deviceId:'fixture'},setup:{fieldOk:true,robotSet:true}};
      const R=DeckFieldCalibrationReference,cameraKey=A.dependency(project,'field-camera'),known={x:4,y:8,heading:90};
      camera.knownPose=R.register(camera,cameraKey,known,[.1,.2,.4].map(t=>({t,...known})),.4);
      t.record=at=>{camera.recording={at,seconds:5,route:'route',reference:R.beginRecording(camera,cameraKey,'v1'),samples:[[[1.8,4,8,90],[2,4,8,90],[2.2,4,8,90]]]};};
      const steps=['drive-reference','mecanum','foresight','tests'].map(id=>({id,title:id,detail:'Fixture instructions.'}));
      t.open=id=>DeckCalibrationProcedures.open(steps.find(s=>s.id===id),{project:()=>project,targetKey:()=>t.key,source:()=>t.source,isVisible:()=>true,
        debug:()=>t.debug,save:()=>{t.saves++;},tuningPlan:()=>({steps}),robotHost:()=> '127.0.0.1',releaseDebug:()=>t.release,
        fieldReference:route=>R.available(camera,cameraKey,route),
        fieldEndpoint:(route,time)=>R.endpoint(camera,cameraKey,route,time),
        endpointRoute:()=>({id:'route',version:t.version||'v1',name:'Route',goals:[{x:4,y:8,heading:90}]})});
      // Only the timed motor pulse is substituted. No link is constructed. Validation, save, Undo, and evidence use the real model.
      window.DeckAutoCalibration={...A,captureDrive(p,{axis,direction,source}){
        t.pulses.push([axis,direction]);let resolve;const done=t.freeze?new Promise(r=>{resolve=r;}):Promise.resolve(true);
        return {done,cancel(){t.canceled++;resolve?.(false);},finish:({inches,kind})=>({axis,source,hardware:A.dependency(p,'drive'),inches,kind,ticks:100*direction,method:'powered'})};
      }};
    });
    const act=name=>page.locator(`[data-proc="${name}"]`),status=page.locator('[data-proc-status]');
    const open=id=>page.evaluate(id=>window.procedureFixture.open(id),id);
    await open('drive-reference');
    await act('start').click();assert.match(await status.innerText(),/Reconnect the Control Hub/);
    assert.equal(await page.evaluate(()=>procedureFixture.pulses.length),0);
    await page.evaluate(()=>{procedureFixture.debug={running:()=>true};});
    const picture=await page.locator('.cal-procedure-dialog').screenshot();assert.ok(picture.length>1000);
    if(process.env.DECK_SHOTS){fs.mkdirSync(process.env.DECK_SHOTS,{recursive:true});fs.writeFileSync(path.join(process.env.DECK_SHOTS,'calibration-reference.png'),picture);}
    assert.equal(await page.evaluate(()=>procedureFixture.pulses.length),0);
    for(const amount of [8,-8,4,-4]){
      await act('start').click();const input=page.locator('[data-proc-inches]');await input.fill(String(amount));
      await act('finish').click();
    }
    assert.deepEqual(await page.evaluate(()=>procedureFixture.pulses),[['forward',1],['forward',-1],['strafe',1],['strafe',-1]]);
    await act('save-reference').click();
    assert.deepEqual(await page.evaluate(()=>{const r=DeckAutoCalibration.driveCalibration(procedureFixture.project);return [r.forwardInchesPerTick,r.strafeInchesPerTick];}),[.08,.04]);
    await act('undo-reference').click();assert.equal(await page.evaluate(()=>DeckAutoCalibration.driveCalibration(procedureFixture.project)),null);
    // Another tab, while the distance is typed and then during a move: only the move in progress is lost.
    const hide=hidden=>page.evaluate(hidden=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});document.dispatchEvent(new Event('visibilitychange'));},hidden);
    const kept=async()=>(await page.locator('[data-proc-body] ol').innerText()).match(/ticks/g)?.length||0;
    for(const amount of [8,-8]){await act('start').click();await page.locator('[data-proc-inches]').fill(String(amount));await act('finish').click();}
    await act('start').click();await page.locator('[data-proc-inches]').fill('4');await hide(true);await hide(false);
    assert.equal(await page.locator('.cal-procedure-dialog').count(),1,'the window stays');assert.equal(await page.locator('[data-proc-inches]').inputValue(),'4');assert.equal(await kept(),2);
    await act('finish').click();assert.equal(await kept(),3);
    await page.evaluate(()=>{procedureFixture.freeze=true;});const stops=await page.evaluate(()=>procedureFixture.canceled);await act('start').click();await hide(true);
    assert.ok(await page.evaluate(()=>procedureFixture.canceled)>stops,'a move is stopped');await hide(false);
    assert.match(await status.innerText(),/Torque was hidden/);assert.equal(await kept(),3);assert.ok(await act('start').isEnabled());
    await act('start').click();
    await act('discard').click();assert.match(await status.innerText(),/discarded/);
    const before=await page.evaluate(()=>procedureFixture.canceled);await act('start').click();await page.evaluate(()=>{procedureFixture.key='two';});
    await page.locator('.cal-procedure-dialog').waitFor({state:'detached'});assert.ok(await page.evaluate(()=>procedureFixture.canceled)>before);
    await open('foresight');await act('release').click();assert.match(await status.innerText(),/could not confirm/);
    assert.equal(await page.locator('[data-handoff]').isVisible(),false);await page.evaluate(()=>{procedureFixture.release=true;});
    await act('release').click();assert.equal(await page.locator('[data-tuner-url]').inputValue(),'http://127.0.0.1:10158/');
    await page.getByText('Foresight results',{exact:true}).click();
    await page.evaluate(()=>{const r=procedureFixture.project.robot;procedureFixture.mass=r.massLb;r.massLb=(r.massLb||0)+1;});
    await act('save-import').click();assert.match(await status.innerText(),/Release this hardware/);
    await page.evaluate(()=>{procedureFixture.project.robot.massLb=procedureFixture.mass;});
    await act('close').click();
    await open('mecanum');await page.getByText('Mecanum results',{exact:true}).click();
    const tab=await page.evaluate(()=>{
      const rows=DeckWiring.state(procedureFixture.project).rows;
      const body=['frontLeft','frontRight','backLeft','backRight'].map(k=>{
        const name=rows.find(r=>r.key==='robot.'+k).name;
        return 'c.'+k+'Name.set('+JSON.stringify(name)+'); c.'+k+'Direction.set(DcMotorSimple.Direction.FORWARD);';
      }).join(' ');
      return 'public static MecanumConfig drivetrainConfig = new MecanumConfig(c -> {'+body+'});';
    });
    await page.locator('[data-proc-java]').fill(tab);await act('save-import').click();assert.match(await status.innerText(),/Confirm/);
    await page.locator('[data-proc-confirm]').check();await act('save-import').click();assert.match(await status.innerText(),/Saved/);
    assert.equal(await page.evaluate(()=>DeckPedroHardwareCalibration.measured(procedureFixture.project).drivetrain.type),'MecanumConfig');
    await page.getByText('Mecanum results',{exact:true}).click();await act('undo-import').click();assert.match(await status.innerText(),/restored/);
    await act('close').click();
    await open('tests');await page.getByText('Record a route endpoint',{exact:true}).click();
    await act('save-endpoint').click();assert.match(await status.innerText(),/Scoring unknown/);
    for(const [axis,n] of Object.entries({x:4,y:8,heading:90}))await page.locator(`[data-actual="${axis}"]`).fill(String(n));
    for(const [field,value] of Object.entries({positionToleranceIn:'1',headingToleranceDeg:'2'}))await page.locator(`[data-observed="${field}"]`).fill(value);
    for(const [field,value] of Object.entries({outcome:'settled',mechanismReady:'yes',scored:'yes'}))await page.locator(`[data-observed="${field}"]`).selectOption(value);
    await act('save-endpoint').click();assert.match(await status.innerText(),/Scoring verified/);
    await page.evaluate(()=>{procedureFixture.version='changed';});await act('save-endpoint').click();assert.match(await status.innerText(),/route changed/);
    await act('close').click();await page.evaluate(()=>{procedureFixture.record('2026-12-01T12:00:00Z');procedureFixture.version='v1';});
    await open('tests');await page.getByText('Record a route endpoint',{exact:true}).click();
    await page.locator('[data-observed="reference"]').selectOption('camera');await page.locator('[data-observed="time"]').fill('2');
    await act('save-endpoint').click();assert.match(await status.innerText(),/confirm the observed end/);
    await page.locator('[data-camera-event]').check();await act('save-endpoint').click();assert.match(await status.innerText(),/Scoring unknown/);
    assert.equal(await page.evaluate(()=>procedureFixture.project.calibration.chassis.endpoints.at(-1).reference),'field-camera');
    await page.locator('[data-observed="reference"]').selectOption('camera');await page.locator('[data-observed="time"]').fill('1');await page.locator('[data-camera-event]').check();
    await act('save-endpoint').click();assert.match(await status.innerText(),/covered by the recording/);
    await page.evaluate(()=>{procedureFixture.record('2026-12-01T12:05:00Z');});await act('save-endpoint').click();assert.match(await status.innerText(),/recording changed/);
    await act('close').click();await page.evaluate(()=>{procedureFixture.source='disconnected';});await open('drive-reference');
    assert.equal(await page.locator('.cal-procedure-dialog').count(),0);assert.deepEqual(errors,[]);
    console.log('Advanced calibration UI passed signed captures, cancellation, target changes, guarded handoff and independent endpoint evidence.');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
