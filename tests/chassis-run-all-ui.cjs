'use strict';
// The real calibration UI and hardware diagnostics, with a fake IPC hub and deterministic chassis samples.
require('./no-robot.cjs');
const {station}=require('./chassis-file-progress-ui.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'torque-guided-'));
  const {app,page,errors}=await station(dir,path.join(dir,'robot.json'));
  const pane=page.locator('#cal-imucal'),start=pane.locator('[data-fca=start]:enabled'),setup=pane.locator('[data-fca-setup]');
  const states=()=>pane.locator('li[data-phase]').evaluateAll(rows=>Object.fromEntries(rows.map(r=>[r.dataset.phase,r.dataset.state])));
  const samples=()=>page.evaluate(()=>window.rig.samples);
  const shot=async name=>{if(process.env.DECK_SHOTS){await fs.mkdir(process.env.DECK_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.DECK_SHOTS,name+'.png')});}};
  // The floor is asked about once, before anything moves (b5e1481); the driving checks then follow without another question.
  const go=async()=>{
    await start.click();
    assert.match(await page.innerText('dialog[data-fca-clearance]'),/1.5 ft clear on every side/);assert.deepEqual(await samples(),[]);
    // Run All stays on screen for a moment after OK: the run has begun once it asks for its checks.
    const runs=await page.evaluate(()=>rig.runs.length);
    await page.click('dialog[data-fca-clearance] [value=run]');
    await page.waitForFunction(n=>rig.runs.length>n,runs);
  };
  try{
    page.setDefaultTimeout(18000);
    await page.setViewportSize({width:1280,height:800});
    await app.evaluate(()=>{global.__online=true;});
    await start.waitFor();
    // The robot's top-down picture is drawn once, from its CAD, after the app opens. Under software GL that takes seconds and
    // holds up the live readings, so a run started before it is drawn can lose its readings partway: start after it.
    if(require('node:fs').existsSync(path.join(__dirname,'..','ui/assets/robots/strafer.glb.gz')))await page.waitForFunction(()=>document.querySelector('#field-robot')?.classList.contains('has-model'),null,{timeout:60000});
    await page.evaluate(()=>{
      const rig=window.rig={runs:[],samples:[]};
      DeckImuDriveCal.createRun=o=>({
        stop(){rig.stops++;},
        async go(){
          rig.runs.push(o.checks);
          if(!o.automaticOnly)throw Error('An automatic run must never ask a student to judge motion.');
          const checkResults={};
          for(const [id,check] of Object.entries(DeckCalibrationHistory.phaseChecks)){
            if(!o.checks.includes(check))continue;
            o.phase(id);
            if(rig.fail===id)return {ok:false,text:'Fixture IMU moved.',checkResults:{...checkResults,[check]:'failed'}};
            checkResults[check]='completed';
            await o.onCheckComplete(check,{status:'completed'});
          }
          o.phase('results');
          const turns=[45,-45].map(target=>({target,peak:target,final:target,seconds:1,settled:true}));
          return {ok:true,general:true,partial:true,checks:o.checks,checkResults,turn:{best:{},relative:{turns,tolerance:2,profile:'measured'}}};
        },
        async sample(pattern,seconds,power){
          if(rig.hold){rig.held=true;while(rig.hold)await new Promise(r=>setTimeout(r,20));return {ok:false,text:'Stopped.'};}
          rig.samples.push(pattern.filter(Boolean).length);
          const amps={},current={};
          for(const n of o.names){amps[n]=.4;current[n]={result:'on',amps:.4,why:'',idle:[0,0],during:[.4,.4],idleAmps:0,samples:2};}
          return {ok:true,amps,current,e0:[0,0,0,0],e1:pattern.map(v=>v*50),ran:seconds,dYaw:10};
        }
      });
    });
    const core=['imu-still','motor-encoder','wheel-map','directions','sample-moves','encoder-speed','turn'];
    const ids=['imu-still','power','turn-response','relative-turn','odometry-line','heading-finish'];
    assert.deepEqual(await page.evaluate(()=>rig.runs),[]);
    assert.deepEqual(Object.keys(await states()).filter(k=>k.startsWith('test:')),ids.map(k=>'test:'+k));
    await go();
    await start.waitFor();assert.equal(await setup.count(),0);
    assert.deepEqual(await samples(),Array(8).fill(4),'six power pulses also check balance and two turn pulses, no duplicate relative turns or stand check');
    // This station's configuration has no odometry sensor: one list, no odometry part, and the straight-line check (drive
    // encoders here) waits for the wheel travel Run All measures.
    const second=['devices','odometry'];
    const done=await states();
    assert.equal(done.results,'done',await pane.innerText());
    assert.equal(await pane.locator('[data-fca=odometry]').count(),0,'no odometry part without an odometry sensor');
    assert.equal(done['test:odometry-line'],'skipped');
    assert.ok(Object.entries(done).every(([id,state])=>state===(['test:odometry-line','test:heading-finish'].includes(id)?'skipped':'done')),JSON.stringify(done));
    assert.deepEqual(await page.evaluate(()=>rig.runs),[core]);
    const last=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.runs.at(-1));
    assert.deepEqual(last.tests.map(t=>t.id),ids);
    await shot('guided-results');
    await page.evaluate(()=>{rig.samples=[];rig.fail='checks';});
    await go();await pane.locator('[data-phase=checks][data-state=failed]').waitFor();await start.waitFor();
    const failed=await states();
    assert.equal(failed.checks,'failed');assert.equal(failed.results,'incomplete');
    assert.ok(Object.entries(failed).every(([id,state])=>['checks','results'].includes(id)||second.includes(id)?state!=='blocked':state==='todo'),'a failed check never locks the ones after it: '+JSON.stringify(failed));
    assert.deepEqual(await samples(),[]);
    // Canceled, then unplugged, at the first driving pulse.
    const held=async()=>{await page.evaluate(()=>{rig.samples=[];rig.hold=true;rig.held=false;rig.stops=0;});await go();await page.waitForFunction(()=>rig.held);},release=()=>page.evaluate(()=>{rig.hold=false;rig.samples=[];});
    await page.evaluate(()=>{rig.fail=null;});
    await held();
    const neutral=await app.evaluate(()=>global.__neutral);
    await pane.locator('[data-fca=stop]').click();await release();await start.waitFor();
    assert.equal((await states()).results,'stopped');assert.deepEqual(await samples(),[]);
    assert.ok(await app.evaluate(()=>global.__neutral)>neutral);
    // Setup keeps Torque Debug, so the run goes on behind it; Settings ends Torque Debug, so the run stops there and says so.
    await held();
    await page.click('#robot-setup-tab');await page.locator('#setup-view').waitFor();await page.waitForTimeout(600);
    assert.equal(await page.evaluate(()=>!!window.deckRun()),true,'Setup does not stop it');
    await page.click('#more');await page.click('#menu-settings');await page.waitForFunction(()=>rig.stops);await release();
    await page.waitForFunction(()=>!window.deckRun());await page.click('#calibrate-tab');await start.waitFor();
    assert.match(await pane.innerText(),/Chassis tuning was closed while it ran\. Run it again\./);assert.deepEqual(await samples(),[]);
    await held();
    // The robot goes, and Torque Debug's link with it.
    await app.evaluate(({BrowserWindow})=>{global.__online=false;for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',{ended:'lost'});});await release();
    await page.locator('#cal-gate').waitFor({state:'visible'});
    assert.ok(await pane.locator('[data-fca=start]').isDisabled());
    await app.evaluate(()=>{global.__online=true;});await start.waitFor();
    assert.deepEqual(await samples(),[]);assert.equal(await page.evaluate(()=>rig.runs.length),5);
    await page.click('[data-robot-section=measurements]');await page.click('[data-hardware-guided]');
    await page.click('[data-fca-rerun="test:motor-encoder"]');
    await setup.waitFor();assert.match(await setup.innerText(),/stand/);
    assert.deepEqual(await samples(),[]);
    await shot('stand-confirmation');
    await pane.locator('[data-fca=continue]').click();await start.waitFor();
    assert.deepEqual(await samples(),Array(8).fill(1));
    await page.click('[data-robot-section=chassis]');
    assert.equal(await pane.locator('[data-phase="test:motor-encoder"]').count(),0);
    await page.click('[data-robot-section=measurements]');
    await page.click('[data-hardware-run=imu-orientation]:enabled');
    await page.waitForTimeout(200);
    await app.evaluate(()=>{global.__yaw=102;});
    await page.waitForTimeout(200);
    await page.click('[data-hardware-finish]');
    await page.locator('[data-hardware-diagnostics] .fca-results').waitFor();
    const hand=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.runs.at(-1));
    assert.equal(hand.id,'imu-orientation');assert.equal(Math.round(hand.turned),90);
    assert.deepEqual(await samples(),Array(8).fill(1));assert.deepEqual(errors,[]);
    await shot('hand-result');
    console.log('Run All left the stand test to Guided drive, saved one ordered result with no odometry part when the configuration has no odometry sensor, held nothing back after a failed check, stopped on cancel and disconnect, and saved a manual turn.');
  }catch(e){console.error(errors,await pane.innerText(),await samples().catch(()=>[]));throw e;}
  finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
