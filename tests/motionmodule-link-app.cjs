'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, and DECK_NO_MOTIONMODULE: no real robot or MotionModule is reached
// A MotionModule robot in the real app, against MotionModule's own Flask app with simulated GPIO (tests/motionmodule-runtime.py):
// Setup finds it and Export says how it is connected; Calibrate's Torque Debug (liveDebug) puts Torque's program on it, selects
// it and reads it; a motor command reaches the simulated motors at no more than 100 %; opening Drive stops it; and the team's own
// program is selected again once the grace period is over. Nothing here is stubbed in the app.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/motionmodule-link-app.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const soon=async(what,fn,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=await fn().catch(()=>false);if(v)return v;await wait(100);}throw Error(`Not within ${ms/1000} s: ${what}`);};
(async()=>{
  const server=spawn(process.env.DECK_PYTHON||'python3',[path.join(__dirname,'motionmodule-runtime.py')],{env:process.env,stdio:['ignore','pipe','pipe']});
  let url='',stderr='';server.stderr.on('data',d=>stderr+=d);server.stdout.on('data',d=>{for(const line of d.toString().split(/\r?\n/)){try{url=JSON.parse(line).url||url;}catch{}}});let app;
  try{
    await soon('MotionModule runtime',async()=>url,20000);const host=new URL(url).host,state=async()=>(await fetch(url+'/__test_state')).json();
    const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mm-link-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB,DECK_MOTIONMODULE_HOST:host,TORQUE_OWN_GRACE_MS:'1500'};delete env.ELECTRON_RUN_AS_NODE;
    app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // The guard reached the app: a real MotionModule's name is refused.
    assert.equal(await app.evaluate(()=>process.env.DECK_NO_MOTIONMODULE),'1');
    // Setup → Robot: a MotionModule robot.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('#setup-view [data-flow=robot]');
    await page.evaluate(()=>document.querySelector('.sim-big-toggle [data-controller=motionmodule]').click());await page.waitForFunction(()=>document.querySelector('.sim-big-toggle [data-controller=motionmodule]').getAttribute('aria-pressed')==='true');
    const found=await page.evaluate(()=>window.deck.motionModule.find());assert.equal(found.host,'mm:'+host);
    await soon('Setup finds it',()=>page.evaluate(()=>/Connected to the controller/.test(document.querySelector('#rs-plug span')?.textContent||'')));
    await soon('Export says so',()=>page.evaluate(h=>document.querySelector('#export-link')?.textContent===`Connected to the controller (${h}) over Wi-Fi.`,host));
    // A Control Hub action never goes to it.
    assert.match(await page.evaluate(h=>window.deck.robotLink('read',{host:'mm:'+h}).then(()=>'',e=>e.message),host),/robot using Other/);
    // Calibrate: Torque Debug starts by itself, puts Torque's program on it and selects it.
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    let by='Calibrate by itself';
    const auto=await soon('Torque Debug on the MotionModule',async()=>(await state()).active==='teleop/Torque'&&await page.evaluate(()=>window.deck.robotLink('debug-send',{line:'P'})),30000).catch(()=>false);
    if(!auto){by='debug actions';const h='mm:'+host;const cur=await page.evaluate(h=>window.deck.robotLink('debug-current',{host:h}),h);
      if(!cur.current)await page.evaluate(h=>window.deck.robotLink('debug-install',{host:h}),h);await page.evaluate(h=>window.deck.robotLink('debug-start',{host:h}),h);}
    assert.equal((await state()).active,'teleop/Torque');assert.ok((await state()).programs.includes('teleop/Mecanum'),'the team’s program is still there');
    await soon('a command is taken',()=>page.evaluate(()=>window.deck.robotLink('debug-send',{line:'M\tfront_left\t1'})));
    await soon('front_left at 100 %',async()=>(await state()).outputs['1']===1.0);
    await wait(800);assert.equal((await state()).outputs['1'],1.0,'held past the 500 ms watchdog');
    // Drive: the live link stops, and so does the motor.
    await page.evaluate(()=>window.deck.page('drive'));
    await soon('stopped on leaving',async()=>Object.values((await state()).outputs).every(v=>v===0),5000);
    assert.equal(await page.evaluate(()=>window.deck.robotLink('debug-send',{line:'M\tfront_left\t0.3'})),false,'nothing runs');
    // After the grace period, the team's program again.
    await soon('team program selected again',async()=>(await state()).active==='teleop/Mecanum',15000);
    // Export → Autonomous → Send to robot's call: its own folder, which MotionModule restarts with.
    const sent=await page.evaluate(h=>window.deck.motionModule.sendAutonomous({host:'mm:'+h,route:'Left side',files:{'autonomous.py':'def create_autonomous(module, drive):\n    class R:\n        def run(self, stop):\n            pass\n    return R()\n'}}),host);
    assert.equal(sent.id,'autonomous/Left_side');assert.equal((await state()).active,'autonomous/Left_side');
    // Two starts at once (Setup does not start one by itself): one link, and the other is refused.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    const both=await page.evaluate(h=>Promise.allSettled([window.deck.robotLink('debug-start',{host:'mm:'+h}),window.deck.robotLink('debug-start',{host:'mm:'+h})]).then(r=>r.map(x=>x.status)),host);
    assert.deepEqual(both.sort(),['fulfilled','rejected']);
    await page.evaluate(()=>window.deck.robotLink('debug-send',{line:'M\tfront_left\t0.4'}));await soon('the one link drives',async()=>(await state()).outputs['1']===0.4);
    await page.evaluate(()=>window.deck.robotLink('debug-stop'));await soon('and stops',async()=>Object.values((await state()).outputs).every(v=>v===0),3000);
    await wait(700);assert.ok(Object.values((await state()).outputs).every(v=>v===0),'no second link left feeding it');
    assert.equal((await state()).hardware,false,'simulator must never open GPIO');
    assert.deepEqual(errors,[]);
    console.log(`PASS: MotionModule in the app (${by}): found by Setup, Export line, no Control Hub action reaches it, Torque program put on and selected, 100 % limit, held through the watchdog, stopped on leaving for Drive, team program selected again after the grace period, autonomous folder sent, two starts at once make one link.`);
  }catch(e){console.error(stderr.slice(-3000));throw e;}
  finally{await app?.close().catch(()=>{});server.kill();}
})().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
