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
  const go=async()=>{
    await start.click();
    await page.click('dialog[data-fca-clearance] [value=run]');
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
        stop(){},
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
          rig.samples.push(pattern.filter(Boolean).length);
          const amps={},current={};
          for(const n of o.names){amps[n]=.4;current[n]={result:'on',amps:.4,why:'',idle:[0,0],during:[.4,.4],idleAmps:0,samples:2};}
          return {ok:true,amps,current,e0:[0,0,0,0],e1:pattern.map(v=>v*50),ran:seconds,dYaw:10};
        }
      });
    });
    const core=['imu-still','motor-encoder','wheel-map','directions','sample-moves','turn','encoder-speed'];
    const ids=['imu-still','power','balance','turn-response','relative-turn','odometry-line'];
    assert.deepEqual(await page.evaluate(()=>rig.runs),[]);
    assert.deepEqual(Object.keys(await states()).filter(k=>k.startsWith('test:')),ids.map(k=>'test:'+k));
    await go();
    await setup.waitFor();assert.match(await setup.innerText(),/3 ft/);assert.deepEqual(await samples(),[]);
    await shot('floor-confirmation');
    await pane.locator('[data-fca=continue]').click();
    await start.waitFor();
    assert.deepEqual(await samples(),Array(10).fill(4),'six power, two balance and two turn pulses, no duplicate relative turns or stand check');
    // This station's configuration has no odometry sensor: one list, no odometry part, and the straight-line check (drive
    // encoders here) waits for the wheel travel Run All measures.
    const second=['devices','odometry'];
    const done=await states();
    assert.equal(done.results,'done',await pane.innerText());
    assert.equal(await pane.locator('[data-fca=odometry]').count(),0,'no odometry part without an odometry sensor');
    assert.equal(done['test:odometry-line'],'skipped');
    assert.ok(Object.entries(done).every(([id,state])=>state===(id==='test:odometry-line'?'skipped':'done')),JSON.stringify(done));
    assert.deepEqual(await page.evaluate(()=>rig.runs),[core]);
    const last=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.runs.at(-1));
    assert.deepEqual(last.tests.map(t=>t.id),ids);
    await shot('guided-results');
    await page.evaluate(()=>{rig.samples=[];rig.fail='checks';});
    await go();await pane.locator('[data-phase=checks][data-state=failed]').waitFor();await start.waitFor();
    const failed=await states();
    assert.equal(failed.checks,'failed');assert.equal(failed.results,'incomplete');
    assert.ok(Object.entries(failed).every(([id,state])=>['checks','results'].includes(id)||second.includes(id)?state!=='blocked':state==='blocked'),JSON.stringify(failed));
    assert.deepEqual(await samples(),[]);
    await page.evaluate(()=>{rig.fail=null;});
    await go();await setup.waitFor();
    const neutral=await app.evaluate(()=>global.__neutral);
    await pane.locator('[data-fca=stop]').click();await start.waitFor();
    assert.equal((await states()).results,'stopped');assert.deepEqual(await samples(),[]);
    assert.ok(await app.evaluate(()=>global.__neutral)>neutral);
    await go();await setup.waitFor();
    await app.evaluate(()=>{global.__online=false;});
    await setup.waitFor({state:'detached'});
    await page.locator('#cal-gate-sim').waitFor({state:'visible'});
    await app.evaluate(()=>{global.__online=true;});await start.waitFor();
    assert.deepEqual(await samples(),[]);assert.equal(await page.evaluate(()=>rig.runs.length),4);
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
    console.log('Run All left the stand test to Guided drive, saved one ordered result with no odometry part when the configuration has no odometry sensor, blocked failed prerequisites, stopped on cancel and disconnect, and saved a manual turn.');
  }catch(e){console.error(errors,await pane.innerText(),await samples());throw e;}
  finally{await app.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
