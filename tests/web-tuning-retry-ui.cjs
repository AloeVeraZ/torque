'use strict';
// Calibrate → Robot → Chassis tuning → Run All on the website with the simulated robot, when a check misses twice: the run goes
// on to the checks after it, and the missed check's row says where it stopped. The misses are put into the readings the run
// takes. First run: the heading veers on every Drive forward, so turn tuning still runs but nothing of it is saved. Second run:
// the speed of Drive forward at 45% never comes through.
// Usage: node tests/web-tuning-retry-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-tuning-retry');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(60000);
    // The website only tunes connected robots. Bind its actual pane and result views
    // to a private simulated chassis before the page installs its hardware host.
    await page.addInitScript(()=>{
      Object.defineProperty(window,'DeckFieldAuto',{configurable:true,set(api){
        Object.defineProperty(window,'DeckFieldAuto',{value:api,configurable:true,writable:true});
        const bind=api.host;
        api.host=({runView,runAside,runFocus})=>{
          const guess={frontLeft:'leftFront',frontRight:'rightFront',backLeft:'leftBack',backRight:'rightBack'};
          const project={controller:'ftc',setupId:'retry',robot:DeckSimConfig.robot({},'ftc'),calibration:{chassis:{}}};
          let progress=null;
          bind({runView,runAside,runFocus,project:()=>project,hardwareTabs:()=>true,
            robotConnected:()=>false,simulationSelected:()=>true,targetKey:()=>'retry',camera:()=>'sim',drivetrain:()=>'mecanum',
            chassis:()=>({names:Object.values(guess),guess,reversed:{},imu:'imu',imuKind:'hub',imuReady:true,hardware:'retry'}),
            hardware:()=>'retry',checkReadiness:()=>({}),startUse:()=>()=>{},loadProgress:()=>progress,saveProgress:p=>{progress=structuredClone(p);},
            records:{snapshot:()=>api.recordsOf(project,true),restore:s=>api.recordsBack(project,s,DeckSimConfig),
              write:r=>api.keepFound(project,r,{C:DeckSimConfig,L:DeckLinks,K:DeckChassisCal,sim:true,hardware:()=>'retry'})},
            savedChassis:()=>project.calibration.chassis});
        };
      }});
    });
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');
    await page.locator('#cal-imucal [data-fca="start"]').waitFor();
    await page.evaluate(()=>{const I=window.DeckImuDriveCal,make=I.createRun;window.saidAll=[];window.miss='moves';
      // Deliver the simulator's 20 ms ticks sooner. Each tick still advances both the
      // simulated robot and calibration clock by the original 20 ms.
      const interval=window.setInterval.bind(window),clock=DeckChassisCal.simClock;
      DeckChassisCal.simClock=(...args)=>{
        window.setInterval=(fn,ms,...a)=>{window.setInterval=interval;return interval(fn,ms===20?2:ms,...a);};
        return clock(...args);
      };
      window.DeckImuDriveCal={...I,createRun:o=>{let moving=false,veer=false,skew=0,line='';
        return make({...o,phase:id=>{moving=id==='moves';veer=false;o.phase(id);},onMove:id=>{veer=moving&&id==='forward';o.onMove?.(id);},
          say:t=>{line=t;window.saidAll.push(t);o.say(t);},yaw:(v,t)=>{const y=o.yaw(v,t);if(window.miss==='moves'&&veer&&/^Drive forward\.$/.test(line))skew+=4;return y===null?y:y+skew;},
          tune:{...o.tune,motionOf:(...a)=>window.miss==='speed'&&/^Drive forward at 45% /.test(line)?{speed:NaN,accel:NaN,each:[]}:o.tune.motionOf(...a)}});}};});
    const row=id=>page.locator(`#cal-imucal [data-phase="${id}"]`);
    const state=async id=>row(id).getAttribute('data-state');
    const runAll=async()=>{await page.evaluate(()=>{window.saidAll=[];});await page.click('#cal-imucal [data-fca="start"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();
      await page.locator('#cal-imucal [data-fca="stop"]').waitFor({state:'detached',timeout:480000});return page.evaluate(()=>window.saidAll);};
    const said=()=>page.locator('#cal-imucal [data-fca-said]').innerText();
    // Each row named, pressed at both sizes: its notice, the reason in the shared block, nothing sideways.
    const look=async rows=>{for(const [width,height] of [[1280,800],[390,844]]){
      await page.setViewportSize({width,height});
      for(const [id,words] of rows){
        await row(id).locator('[data-fca-detail]').click();
        const issue=page.locator('[data-run-found] [data-fca-issue]');await issue.waitFor();
        assert.match(await issue.innerText(),words);
        assert.ok(await issue.evaluate(e=>e.classList.contains('notice')),'the reason is the shared notice block');
        // On a narrow window the press brings the detail's heading into view by itself.
        if(width<600){const box=await page.locator('[data-fca-detail-view] h3').first().boundingBox();assert.ok(box&&box.y>=0&&box.y<height,`${id}: its heading is on screen, at ${box?.y}`);}
        await issue.scrollIntoViewIfNeeded();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${id} at ${width}: nothing scrolls sideways`);
        await page.screenshot({path:path.join(results,`${id}-${width}x${height}.png`),animations:'disabled'});
        await page.click('[data-run-found] [data-fca-detail-close]');
      }
    }await page.setViewportSize({width:1280,height:800});};

    const snapshot=()=>page.evaluate(()=>DeckFieldAuto.records());
    assert.equal((await snapshot()).sim,true,'only the in-memory robot may move');
    let all=await runAll();
    assert.ok(all.includes('A move turned the robot, so Torque makes the four moves once more.'),'the moves were made a second time\n'+all.join('\n')+await page.locator('#cal-imucal').innerText());
    assert.equal(await state('moves'),'failed',await row('moves').getAttribute('title'));
    assert.equal(await state('turn'),'incomplete',await row('turn').getAttribute('title'));
    assert.match(await row('moves').innerText(),/failed at \d+%: /);assert.match(await row('turn').innerText(),/not saved, because the moves before it missed/);
    assert.equal(await state('xy'),'skipped',await row('xy').getAttribute('title'));
    assert.equal((await snapshot()).chassis,null,'rejected sample moves leave settings untouched');
    assert.match(await said(),/^Forward, reverse, and sideways motion missed at \d+% twice\..* Torque went on with the turn check, but it saves none of these settings until the sample moves pass\. Fix that, then press Run All again\.$/s);
    await look([['moves',/Forward, reverse, and sideways motion missed at \d+% twice\./],['turn',/landed\. Nothing is saved until the sample moves pass and Run All is pressed again\./],['xy',/Torque did not run this check, because the sample moves did not go the way they were told\./]]);

    await page.evaluate(()=>{window.miss='speed';});all=await runAll();
    assert.deepEqual(all.filter(t=>/^Drive forward at \d+% /.test(t)),[
      'Drive forward at 30% to measure its speed.','Drive forward at 45% to measure its speed.'
    ],'a missed higher power keeps the verified speed without repeating either move');
    assert.equal(await state('moves'),'done',await row('moves').getAttribute('title'));
    assert.equal(await state('turn'),'done',await row('turn').getAttribute('title'));
    assert.equal(await state('xy'),'done',await row('xy').getAttribute('title'));
    assert.match(await row('xy').innerText(),/missed at 45%, kept 30%/);
    assert.equal(await row('xy').getAttribute('data-turn-warning'),'');
    const saved=(await snapshot()).chassis;
    assert.equal(saved.byGeneral.source,'simulation');
    assert.deepEqual(saved.motion.forward.map(m=>m.power),[.3]);
    // The check says what it kept and offers the next power (pressed at the end).
    const higher=page.locator('[data-run-found] [data-fca-higher="xy"]');
    await row('xy').locator('[data-fca-detail]').click();await higher.waitFor();
    assert.match(await page.locator('[data-run-found]').innerText(),/Drive forward missed at 45%, so Torque kept 30%\.[\s\S]*measured the speeds at 30% power\. It could go higher\./);
    assert.equal(await higher.innerText(),'Try 45%');await page.screenshot({path:path.join(results,'xy-higher-1280x800.png'),animations:'disabled'});
    await page.click('[data-run-found] [data-fca-detail-close]');
    // Results rates the robot and offers the report beside the list without an extra click.
    await page.evaluate(()=>{window.print=()=>{window.printed=(window.printed||0)+1;};});
    const report=async when=>{
      assert.match(await row('results').innerText(),/\d+ out of 100, (good|fair|poor)/,when);assert.doesNotMatch(await row('results').innerText(),/failed/);
      const aside=page.locator('[data-run-found]');await aside.locator('[data-fca="report"]').waitFor();
      assert.match(await aside.innerText(),/\d+ out of 100/,when);assert.equal(await aside.locator('[data-fca="values"]').count(),0,'the simulated robot has no values for real code');
      await page.evaluate(()=>{window.printed=0;window.print=()=>{window.printed++;};document.querySelector('#wheel-sheet-print')?.remove();});
      await aside.locator('[data-fca="report"]').click();assert.equal(await page.evaluate(()=>window.printed),1,when);
      const paper=await page.locator('#wheel-sheet-print').textContent();
      for(const words of ['simulated robot','Wheels','Back right','Driving straight','Speed','Turning','passed at 30%, could be higher'])assert.ok(paper.includes(words),`${when}: ${words}\n${paper}`);
      assert.doesNotMatch(paper,/NaN|undefined|null/);};
    await report('after the run');await page.screenshot({path:path.join(results,'results-1280x800.png'),animations:'disabled'});
    const pdf=await page.pdf({path:path.join(results,'report.pdf'),format:'Letter'});assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1,'the report is one page');
    await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'nothing scrolls sideways on a phone');
    await page.screenshot({path:path.join(results,'results-390x844.png'),animations:'disabled'});await page.setViewportSize({width:1280,height:800});
    // Try 45% runs that check again; with nothing in its way it lands, and there is nothing higher to offer.
    await page.evaluate(()=>{window.miss='';});await row('xy').locator('[data-fca-detail]').click();await higher.click();
    await page.locator('#cal-imucal [data-fca=stop]').waitFor();await page.locator('#cal-imucal [data-fca=stop]').waitFor({state:'detached',timeout:180000});
    assert.match(await row('xy').innerText(),/\bpassed\b(?! at)/);assert.equal(await state('turn'),'done');assert.equal(await higher.count(),0);
    assert.match(await row('results').innerText(),/\d+ out of 100/,'the rating saved with the settings stays');
    assert.deepEqual((await snapshot()).chassis,saved,'retrying one check leaves accepted Run All settings unchanged');
    assert.deepEqual(errors,[]);
    console.log('PASS: a check that misses twice names where it stopped, and the checks after it run.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
