'use strict';
// Calibrate → Robot → Chassis tuning on the website with no robot: a coaxial swerve is tuned in simulation, then Setup → Robot's
// Type becomes differential. No row stays passed from the old chassis, and the next run drives the robot Setup has now.
// Usage: node tests/web-swerve-type-ui.cjs [site]
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),C=require('../ui/sim-config.js'),W=require('../ui/sim-wiring.js');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:760}});await isolate(ctx,url);
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.waitForFunction(()=>!!localStorage.getItem('deck-simulation-project-v2'));
    const bare=C.robot({drivetrain:'coaxSwerve',hubs:{expansion:true}},'ftc'),robot=C.robot({...bare,wiring:W.setSwerveFeedback({controller:'ftc',robot:bare},{on:true})},'ftc');
    // The robot as its saved setup, then the page loaded again on it (its own save held back).
    await page.evaluate(robot=>{const k='deck-simulation-project-v2',{setups=[],setupId:_i,setupName:_n,...rest}=JSON.parse(localStorage.getItem(k)),id='test:swerve',name='Swerve';
      const data={...rest,robot,controller:'ftc',calibration:{},setupDone:true,robotPreset:null,model:null,kinematics:null,setupName:name};
      localStorage.setItem(k,JSON.stringify({...data,setups:[...setups,{id,name,data}],setupId:id,setupName:name}));
      const was=Storage.prototype.setItem;Storage.prototype.setItem=function(a,b){if(a!==k)was.call(this,a,b);};},robot);
    await page.reload();
    const open=async()=>{await page.click('#calibrate-tab');await page.click('[data-robot-section=chassis]');await page.locator('#cal-swerve [data-swr=start]').waitFor();};
    const rows=()=>page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#cal-swerve [data-phase]')].map(li=>[li.dataset.phase,li.dataset.state])));
    // The whole run, answering yes to every question.
    const run=async()=>{await page.click('#cal-swerve [data-swr=start]');await page.locator('#cal-swerve [data-swr=stop]').waitFor();
      for(const end=Date.now()+240000;await page.locator('#cal-swerve [data-swr=stop]').count();await new Promise(r=>setTimeout(r,200))){
        assert.ok(Date.now()<end,'the run ends: '+JSON.stringify(await rows()));
        const yes=page.locator('#cal-swerve [data-swr-answer=yes]');if(await yes.count())await yes.click({timeout:2000}).catch(()=>{});}};
    // Continuous servos with encoders are asked for one look, so their run has no row for the steering directions.
    const all=(state,...left)=>Object.fromEntries(['pair','straight','directions','tune','wheels','together','results'].filter(id=>!left.includes(id)).map(id=>[id,state]));
    await open();await run();assert.deepEqual(await rows(),all('done','directions'));
    await page.click('#robot-setup-tab');await page.locator('#sim-drivetrain').evaluate(s=>{s.value='diffSwerve';s.dispatchEvent(new Event('change',{bubbles:true}));});
    await open();assert.deepEqual(await rows(),all('todo'),'nothing stays passed from the old chassis');
    await run();assert.deepEqual(await rows(),all('done'),'the run uses the robot Setup has now');
    assert.deepEqual(errors,[]);console.log('PASS: changing the swerve type starts Chassis tuning over, on the new chassis.');
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
