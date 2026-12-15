'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Simulate → Run & review: Run autonomous on the Starter Mecanum demo's planned route plays the autonomous Torque already drove
// for the timeline. Run output still says what happened: it starts with "Starting autonomous…", ends with how the route
// finished, and its tile counts the lines. Reset and Run again write it afresh.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/run-output-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..');
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-run-output-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId),'preset:startermecanum','people start on the Starter Mecanum demo');
    await page.evaluate(()=>window.deck.page('simulation'));await page.click('.sim-tabs [data-tab=run]');
    assert.match(await page.textContent('#sim-log'),/^No run yet\./);
    await page.selectOption('#sim-speed','4');
    for(const round of [1,2]){
      await page.click('#sim-run');await page.waitForFunction(()=>!/Finished in/.test(document.querySelector('#sim-log').textContent),null,{timeout:30000});
      await page.waitForFunction(()=>/Finished in/.test(document.querySelector('#sim-run-status').textContent),null,{timeout:120000});
      await page.waitForFunction(()=>/Finished in/.test(document.querySelector('#sim-log').textContent),null,{timeout:10000});
      const log=(await page.textContent('#sim-log')).split('\n');
      assert.equal(log[0],'Starting the autonomous route…',`run ${round}: the log starts with the run`);
      assert.equal(log.at(-1),(await page.textContent('#sim-run-status')).trim(),`run ${round}: the log ends as the status line does`);assert.doesNotMatch(log.join('\n'),/\(s\)/);
      assert.equal((await page.textContent('[data-diagview=output] .sim-diag-value')).trim(),`${log.length} lines`,`run ${round}: the Run output tile counts them`);
      await page.click('#sim-stop');await page.click('#sim-reset');await page.waitForTimeout(500);}
    // Run, stopped halfway: the log says so.
    const log=()=>page.textContent('#sim-log'),last=async()=>(await log()).split('\n').at(-1);
    await page.selectOption('#sim-speed','1');await page.click('#sim-run');await page.waitForFunction(()=>/Running\./.test(document.querySelector('#sim-log').textContent));await page.waitForTimeout(1500);
    await page.click('#sim-stop');assert.equal(await last(),'You stopped the run.');
    // Run again, and while it replays a TeleOp run starts. Its log is its own: the autonomous replayed to the end later adds nothing.
    await page.click('#sim-run');await page.waitForFunction(()=>/^Starting the autonomous route…\nRunning\.$/.test(document.querySelector('#sim-log').textContent));await page.waitForTimeout(1000);
    await page.click('[data-practice=teleop]');await page.click('#sim-run');await page.waitForFunction(()=>/^Starting TeleOp practice…$/.test(document.querySelector('#sim-log').textContent),null,{timeout:30000}).catch(async e=>{throw Error('teleop log: '+JSON.stringify(await log())+' status '+await page.textContent('#sim-run-status'));});
    await page.waitForTimeout(1000);await page.click('#sim-stop');await page.waitForTimeout(500);const teleop=await log();assert.equal(teleop,'Starting TeleOp practice…\nYou stopped the run.');
    await page.click('[data-practice=autonomous]');await page.waitForTimeout(2000);await page.selectOption('#sim-speed','4');await page.click('#sim-pause');await page.waitForTimeout(12000);
    assert.equal(await log(),teleop,'the replay adds nothing to another run’s log');
    assert.deepEqual(errors,[]);console.log('run output UI: all passed');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
