'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Calibrate → General chassis tuning, its own page (ui/chassis-tune.js and ui/imu-drive-cal.js through ui/field-camera-auto.js),
// in the real app with no robot. The simulated mecanum robot has its front left and back left motors swapped, its front right
// motor reversed, its Control Hub upside down against Setup → Mechanisms (logo down, Setup says up), and a stiff back left
// wheel. The run goes through every phase in order, the test answering both questions from where the simulated robot really
// went, and must find and fix all four: the motors put on the right wheels, the reversed one flipped, the hub warning shown
// and the IMU turned round, and the stiff wheel in the health score and the compensation. Undo puts everything back.
// A second run with a motor that never turns stops with the Debug pop-up, whose Open Setup → Debug opens Debug with that
// motor outlined. Nothing is ever sent to a robot. No camera and no Field camera setup: the page needs neither.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright [DECK_SHOTS=dir] node tests/field-camera-imu-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-field-imu-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  let stopClock=false,advanceClock;
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // No robot anywhere: every robot-link call says so, and any line sent to a robot is counted.
    await app.evaluate(({ipcMain})=>{const g=global;g.__sent=[];ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{
      if(action==='debug-send'){g.__sent.push(d?.line);return {ok:true,value:true};}
      if(action==='detect')return {ok:true,value:{usb:{found:false},wifi:{robot:false}}};if(action==='usb-status')return {ok:true,value:{found:false}};
      return {ok:false,error:'no robot in this test: '+action};});});
    // Keep the simulated accelerometer's sample cadence independent of Chromium timer jitter under load.
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now()+1000));
    advanceClock=(async()=>{
      while(!stopClock){await page.clock.runFor(80);await wait(10);}
    })();
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    await page.click('#cal-gate-sim');
    await page.click('[data-cal-top=imucal]');
    assert.equal(await page.getAttribute('[data-cal-top=imucal]','data-here'),'');
    assert.equal((await page.textContent('[data-cal-top=imucal]')).trim(),'Robot');
    const start=page.locator('#cal-imucal [data-fca=start]');
    const phasesExpected=['checks','wheels','corners','hub','moves','xy','turn','results','odometry'];
    assert.ok(await start.isVisible());
    assert.deepEqual(await page.locator('#cal-imucal [data-phase]').evaluateAll(rows=>rows.map(x=>x.dataset.phase)),phasesExpected);
    assert.equal(await page.locator('#cal-imucal [data-fca-rerun]').count(),8);
    const shots=process.env.DECK_SHOTS;if(shots){fs.mkdirSync(shots,{recursive:true});await page.locator('#calibrate-view nav.cal-flow').screenshot({path:path.join(shots,'calibrate-bar.png')});await page.screenshot({path:path.join(shots,'robot-hardware-page.png')});}
    // The run's checks are on the left (#cal-imucal); what Torque found is on the right once it stops ([data-run-found]).
    const pane=async()=>await page.textContent('#cal-imucal')+await page.textContent('[data-run-found]'),P='#cal-panel-imucal ';
    // Only the fallback gets an observer: every answer comes from what the simulated robot actually did.
    const input=page.locator('dialog[data-fca-input][open]');
    async function run({automatic=false,cancelAtAnswer=false,replayFirst=false,recoverWrongAnswers=false}={}){
      if(!automatic){await page.click('[data-robot-section=measurements]');await page.click('[data-hardware-guided]');}
      await start.click();await page.waitForSelector(P+'[data-fca=stop]');
      assert.equal(await page.locator('#cal-imucal [data-fca=start]').count(),0,'Stop replaces Run during tuning');
      let approvals=0,replays=0,recoveries=0,firstDialog=null,replayQuestion;const answers=[],questions=[],phases=new Set();
      for(const end=Date.now()+480000;Date.now()<end;){
        if(await page.locator(P+'[data-fca-results], '+P+'[data-fca-said]').count())break;
        const now=await page.locator(P+'[data-fca-phases] [data-state=now]').evaluateAll(rows=>rows[0]?.dataset.phase);if(now)phases.add(now);
        // The status-only dialog closes when tuning finishes. A pending question stays until it receives an answer.
        if(await input.locator('[data-watch-ok], [data-fca-answer]').count()){
          if(automatic)assert.fail('The sensors resolved these directions, so no student input should be required: '+await input.textContent());
          firstDialog??=await input.elementHandle();
          assert.ok(await firstDialog.evaluate(el=>el.open&&el.matches(':modal')),'one dialog stays open through the observations');
          assert.equal(await input.count(),1);
          assert.equal(await page.locator(P+'[data-fca-answer]').count(),0,'the answer buttons are in the popup only');
          if(await input.locator('[data-watch-ok]').isVisible()){
            assert.equal(approvals,0,'readiness is requested only once per run');
            if(shots)await input.screenshot({path:path.join(shots,'manual-input-prompt.png')});
            const pose=()=>page.evaluate(()=>window.DeckFieldAuto.simPose()),before=await pose();
            await wait(350);const after=await pose();
            for(const key of ['x','y','heading'])assert.ok(Math.abs(after[key]-before[key])<.01,'robot stays still while waiting for OK');
            await input.locator('[data-watch-ok]').click();approvals++;
          }
          if(await input.locator('[data-fca-answer]').count()){
            if(cancelAtAnswer){await page.keyboard.press('Escape');break;}
            const retry=input.locator('[data-fca-answer=rerun]');
            if(await retry.count()){
              assert.ok(recoverWrongAnswers&&!recoveries,'unexpected direction retry: '+await input.innerText());
              if(shots)await page.screenshot({path:path.join(shots,'retry-direction-test.png')});
              assert.equal(await retry.innerText(),'Check directions again');await retry.click();recoveries++;
              continue;
            }
            const question=(await input.locator('h2').innerText()).replace(/\u00a0/g,' ');
            if(shots)await page.screenshot({path:path.join(shots,'chassis-direction-popup.png')});
            if(replayFirst&&!replays){
              replayQuestion=question;
              await input.getByRole('button',{name:'Rerun this move',exact:true}).click();replays++;
              continue;
            }
            if(replayQuestion){assert.equal(question,replayQuestion,'the repeated move gets the same question');replayQuestion=null;}
            const motion=await input.locator('[data-fca-observation]').innerText();
            const directions={forward:/forward|toward its front/,left:/\bleft\b/};
            const direction=Object.keys(directions).find(word=>question.toLowerCase().includes(word));
            assert.ok(direction,`Unrecognized observation question: ${question}`);
            const answer=recoverWrongAnswers&&!recoveries?'no':directions[direction].test(motion)?'yes':'no';
            answers.push(answer);questions.push(question);await input.locator(`[data-fca-answer=${answer}]`).click();
          }
        }
        await wait(100);
      }
      await input.waitFor({state:'detached',timeout:15000});
      await firstDialog?.dispose();
      if(cancelAtAnswer){
        await page.waitForSelector(P+'[data-fca-said]');
        assert.match(await pane(),/Stopped/i);
      }
      return {answers,questions,replays,recoveries,approvals,phases:[...phases]};
    }
    const remake=async faults=>{await page.evaluate(f=>window.DeckFieldAuto.simFaults(f),faults);
      // Away and back, so the simulated robot is made again with these mistakes.
      await page.click('[data-cal-top=fieldcam]');await page.click('[data-cal-top=imucal]');await start.waitFor();};
    // student: the slide question comes in words the simulator does not know (a no-break space), so the student's popup is used.
    const weakenLateralReading=(student=false)=>page.evaluate(student=>{
      const api=window.DeckImuDriveCal,create=api.createRun;
      api.createRun=o=>{
        api.createRun=create;
        let sweepCount=0;const words=t=>student?t.replace('slide left','slide\u00a0left'):t;
        return create({...o,ask:t=>o.ask(words(t)),choose:(t,c)=>o.choose(words(t),c),say:line=>{if(/pulse (8|16) of \1\./i.test(line))sweepCount++;o.say(line);},
          beforeObservation:kind=>{window.__sweepsBeforeReplay=sweepCount;return o.beforeObservation(kind);},
          acceleration:(...args)=>{
          const sample=o.acceleration(...args);
          return sample?{...sample,right:0}:sample;
        }});
      };
    },student);
    // ---- the robot with four things wrong
    await remake({reverse:['frontRight'],swap:['frontLeft','backLeft'],imuReads:.97,imuSign:-1,imuDrift:.3,imuNoise:.05,friction:{frontLeft:.75,frontRight:.3,backLeft:.3,backRight:.3}});
    assert.ok(await page.locator('[data-cal-exit-sim]').isVisible());
    const before=await page.evaluate(()=>window.DeckFieldAuto.records()),guess=await page.evaluate(()=>window.DeckFieldAuto.chassisNow().guess);
    const t0=Date.now(),{answers,phases}=await run(),said=await pane();
    console.log(`General chassis tuning: ${((Date.now()-t0)/1000).toFixed(0)} s, answers ${answers}, phases seen ${phases}:\n${said}`);
    assert.equal(await page.locator(P+'[data-fca-results]').count(),1,'it finished: '+said);
    assert.deepEqual(phases,phasesExpected.filter(p=>phases.includes(p)),'phases in order');assert.ok(phases.length>=4,`${phases}`);
    assert.deepEqual(await page.$$eval(P+'[data-fca-phases] li',l=>l.map(x=>x.dataset.state)),phasesExpected.map(id=>id==='odometry'?'todo':'done'),'Run All leaves the odometry part to its own button');
    // The sensors settle every direction since 2026-12-20 (b5e1481), the hub upside down too; what they settled is held to the four faults below.
    assert.deepEqual(answers,[],'the sensors resolve an upside-down IMU without an observer');
    // 1. The swap: each motor on the wheel it really drives.
    assert.match(said,new RegExp(`The motor named ${guess.backLeft} drives the front left wheel\\. Torque put it there\\.`));
    assert.match(said,new RegExp(`The motor named ${guess.frontLeft} drives the back left wheel\\. Torque put it there\\.`));
    assert.match(said,/Which motor is on each wheel/);
    // 2. The reversed motor flipped, the others kept.
    assert.match(said,new RegExp(`\\(${guess.frontRight}\\) was (reversed when it should not be|not reversed when it should be)\\. Torque flipped it\\.`));
    // 3. The hub: the warning, and the IMU turned round.
    // 3. The hub: Torque goes by the turns and sets Setup's facing to match, so nothing is turned round.
    assert.match(said,/logo facing Top.*robot’s turns say its logo faces Bottom\. Torque goes by the turns and sets the hub in Setup → Mechanisms to its logo facing Bottom and its USB ports facing /);
    assert.doesNotMatch(said,/Torque turned it round/);
    // 4. The stiff wheel: on its check's row, in the health score, and made up for.
    assert.match(await page.textContent(P+'[data-phase=wheels] small'),new RegExp(`^passed, but ${guess.frontLeft}.* needs 8\\d% to turn$`));
    const health=+await page.textContent(P+'[data-fca-health] .reading');assert.ok(health<85,`health ${health}`);
    assert.match(await page.textContent(P+'[data-fca-health-reasons]'),/The back left wheel needs 8\d % to start turning/);
    assert.match(said,new RegExp(`Torque gives the back left motor \\d+ % more power to start`));assert.match(said,/Turn tuning: the robot turns at up to 60%/);
    const after=await page.evaluate(()=>window.DeckFieldAuto.records()),el=after.electronics,slots=Object.fromEntries(Object.entries(el.chassis.slots).map(([k,v])=>[k,v.motor]));
    assert.equal(slots.frontLeft,guess.backLeft);assert.equal(slots.backLeft,guess.frontLeft);assert.equal(slots.frontRight,guess.frontRight);assert.equal(slots.backRight,guess.backRight);
    for(const n of Object.values(guess))assert.equal(el.dir[n].by,'General chassis tuning');
    assert.ok(after.chassis.comp.kS[guess.frontLeft]>=.3,JSON.stringify(after.chassis.comp));assert.equal(after.chassis.comp.by,'General chassis tuning');
    assert.ok(after.chassis.motion.forward.some(x=>x.speed>0));assert.equal(after.chassis.health.score,health);assert.equal(after.chassis.byGeneral.turnProfile.by,'General chassis tuning');
    assert.match(said,/Torque saved this turn profile with the chassis results/);
    const rec=after.chassis.byGeneral;assert.ok(rec?.at);assert.equal(rec.source,'simulation');
    assert.equal(rec.evidence.translation.forward,'confirmed');assert.equal(rec.evidence.translation.left,'confirmed');
    assert.equal(rec.evidence.translation.wheelCorners,'measured');assert.equal(rec.evidence.translation.endpoint,null);
    assert.equal(rec.evidence.scoring,'unknown');assert.equal(rec.evidence.heading.tuned,true);
    assert.equal(after.chassis.moves.forward,true);assert.equal(after.chassis.moves.left,true);
    assert.equal(!!after.chassis.moves.back,rec.evidence.translation.sources.forward==='accelerometer');
    assert.equal(!!after.chassis.moves.right,rec.evidence.translation.sources.left==='accelerometer');
    const left=(el.left||[]).find(x=>x.by==='General chassis tuning');assert.ok(left,'the IMU’s left turn is kept');assert.equal(left.sign,-1);assert.equal(left.axis,'Z');
    if(shots)await page.screenshot({path:path.join(shots,'general-chassis-tuning-results.png'),fullPage:true});
    // Each finished check, selected, shows what it measured in place of Results; Back to Results, or the same check again, goes back.
    const F=P+'[data-run-found] ',look=async id=>{await page.click(P+`[data-fca-detail=${id}]`);const v=F+`[data-fca-detail-view=${id}]`;await page.waitForSelector(v);
      assert.equal(await page.getAttribute(P+`[data-fca-detail=${id}]`,'aria-pressed'),'true');assert.equal(await page.locator(F+'[data-fca-results]').count(),0,'in place of What Torque found');
      return page.textContent(v);};
    assert.match(await look('checks'),/Drift-?[\d.]+°\/sWobble[\d.]+°/);
    const wheelsSaid=await look('wheels');assert.match(wheelsSaid,new RegExp(`Front left${guess.frontLeft}8\\d%`));assert.match(wheelsSaid,/static friction/);
    if(shots)await page.screenshot({path:path.join(shots,'check-readings-wheels.png')});
    await page.setViewportSize({width:360,height:600});
    const readings=page.locator('[data-run-found]');
    assert.ok(await readings.evaluate(el=>el.clientHeight>0&&el.scrollWidth<=el.clientWidth+1),'wheel measurements fit a narrow results pane');
    await page.setViewportSize({width:1280,height:800});
    assert.match(await look('hub'),/Clockwise.*Counter-clockwise/);assert.match(await look('moves'),/Drive forward/);
    assert.match(await look('turn'),/\(kept\)/);assert.match(await look('xy'),/in\/s/);
    assert.equal(await page.textContent(F+'[data-fca-detail-close]'),'Back to Results');
    await page.click(F+'[data-fca-detail-close]');await page.waitForSelector(F+'[data-fca-detail-view=results]');
    // Results, top to bottom: the rating, the report, what the run found, the settings. It has no picture and nothing to close.
    assert.match(await page.textContent(F),new RegExp(`${health} out of 100[\\s\\S]*Print the report[\\s\\S]*What this run found[\\s\\S]*Settings used in simulation and autonomous`));
    assert.equal(await page.locator(F+'[data-fca-detail-close]').count(),0);assert.equal(await page.locator('.hardware-preview').isVisible(),false);
    assert.equal(await page.locator(P+'[data-fca-detail][aria-pressed=true]').count(),0);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.fcaDetail),'xy','closing a reading returns keyboard focus to its check');
    await look('checks');await page.click(P+'[data-fca-detail=checks]');await page.waitForSelector(F+'[data-fca-detail-view=results]');
    // Undo puts everything back.
    await page.click(P+'[data-fca=undo]');await page.waitForSelector(P+'[data-fca-said]');
    const undone=await page.evaluate(()=>window.DeckFieldAuto.records());assert.deepEqual(undone.electronics,before.electronics,'Undo puts Electronics back');assert.deepEqual(undone.chassis,before.chassis,'and Mechanisms');
    // A well-mounted IMU and clear straight/sideways launches complete tuning without interrupting the student.
    const healthy={reverse:[],swap:null,imuReads:1,imuSign:1,imuDrift:.1,imuNoise:.02,friction:{}};
    await remake(healthy);
    const clear=await run({automatic:true});
    assert.equal(clear.approvals,0);assert.deepEqual(clear.answers,[]);
    assert.equal(await page.locator(P+'[data-fca-results]').count(),1,await pane());
    const clearResult=await pane();
    assert.equal((clearResult.match(/already turned the right way/g)||[]).length,4,'all four healthy motors keep their signs');
    assert.doesNotMatch(clearResult,/but the robot’s turns say its logo faces/,'the mounting agrees with Setup');
    const sources=await page.evaluate(()=>window.DeckFieldAuto.records().chassis.byGeneral.evidence.translation.sources);
    assert.deepEqual(sources,{forward:'accelerometer',left:'accelerometer'});
    if(shots)await page.screenshot({path:path.join(shots,'chassis-automatic-directions.png')});
    await page.click(P+'[data-fca=undo]');await page.waitForSelector(P+'[data-fca-said]');
    // With only the lateral channel suppressed, the forward result still comes from the sensor.
    await remake(healthy);
    await weakenLateralReading();
    // The simulator watches the simulated robot (72e70ed), so nobody is asked, and the result says who confirmed the slide.
    const mixed=await run({automatic:true});assert.equal(mixed.approvals,0);
    assert.equal(await page.evaluate(()=>window.__sweepsBeforeReplay),1,'only the slide is watched, after one sweep');
    assert.match(await pane(),/The accelerometer measured forward and backward\. The simulator confirmed the left slide\./);
    assert.equal(await page.locator(P+'[data-fca-results]').count(),1,await pane());
    assert.deepEqual(await page.evaluate(()=>window.DeckFieldAuto.records().chassis.byGeneral.evidence.translation.sources),
      {forward:'accelerometer',left:'simulator'});
    await page.click(P+'[data-fca=undo]');await page.waitForSelector(P+'[data-fca-said]');
    // The same with a student answering: the move run again, a wrong answer corrected, and Escape at the question stops the run.
    await remake(healthy);await weakenLateralReading(true);
    const seen=await run({replayFirst:true,recoverWrongAnswers:true});
    assert.equal(seen.replays,1);assert.equal(seen.recoveries,1);assert.deepEqual([...new Set(seen.questions)],['Did the robot slide left?'],'only the unresolved sideways move needs an observer');
    assert.equal(seen.answers.at(-1),'yes');assert.ok(seen.answers.includes('no'));
    assert.equal(await page.evaluate(()=>window.__sweepsBeforeReplay),1,'retry keeps the automatic motor measurements');
    assert.equal(await page.locator(P+'[data-fca-results]').count(),1,await pane());
    await page.click(P+'[data-fca=undo]');await page.waitForSelector(P+'[data-fca-said]');
    await remake(healthy);await weakenLateralReading(true);await run({cancelAtAnswer:true});
    // ---- the wheel finder: two motors each on the other's wheel and the hub upside down. Ticked, it finds every motor's wheel from
    // observed moves. The result and the test pulses appear beside the list.
    await remake({reverse:[],swap:['frontLeft','backRight'],imuReads:1,imuSign:-1,imuDrift:.1,imuNoise:.02,friction:{}});
    // Tie the measured turn for one motor pair: the full sweep and the simulator still settle it in the same run.
    await page.evaluate(()=>{
      const tune=window.DeckChassisTune,measure=tune.wheelPairs;
      tune.wheelPairs=(pairs,options)=>{
        tune.wheelPairs=measure;
        return measure(pairs.map(p=>p.j===1?{...p,dYaw:8}:p),options);
      };
    });
    const finder=await run(),foundWheels=await pane();
    assert.equal(await page.locator(P+'[data-fca-results]').count(),1,'it finished: '+foundWheels);
    assert.deepEqual(finder.answers,[]);
    // The wheels are in their own check, not on Results.
    assert.equal(await page.locator(F+'[data-fca-wheels]').count(),0);await look('corners');
    const card=await page.$$eval(F+'[data-fca-wheels] tbody tr',r=>r.map(x=>[...x.children].map(c=>c.textContent)));
    assert.deepEqual(card.map(r=>r.slice(0,2)),[['Front left',guess.backRight],['Front right',guess.frontRight],['Back left',guess.backLeft],['Back right',guess.frontLeft]],JSON.stringify(card));
    assert.equal(await page.locator(F+'[data-fca=wheel-print]').count(),1);assert.equal(await page.locator(F+'[data-fca=wheel-names]').count(),0,'no configuration on the simulated robot');
    assert.deepEqual(await page.$$eval(P+'[data-fca-detail]',b=>b.map(x=>x.dataset.fcaDetail)),phasesExpected.filter(id=>id!=='odometry'),'the odometry part has not run');
    const pulses=await page.textContent(F+'[data-fca-detail-view=corners]');assert.match(pulses,/compared 16 motor patterns/);assert.doesNotMatch(pulses,/\(across\)/);
    assert.equal(await page.locator('[data-run-still].reviewing [data-grade=stiff]').count(),2,'two measured corners differ from Setup');
    assert.equal(await page.locator('[data-run-still].reviewing [data-grade=free]').count(),2);
    assert.match(pulses,/Setup expected/);assert.match(pulses,/Direction checks/);assert.match(pulses,/The IMU measured a turn to the left/);
    const codeCell=page.locator(F+'[data-fca-wheels] tbody td:last-child').first();
    assert.equal(await codeCell.evaluate(cell=>{
      const text=document.createRange();text.selectNodeContents(cell);
      return text.getClientRects().length;
    }),1,'the direction is readable on one line');
    if(shots)await page.screenshot({path:path.join(shots,'wheel-finder-readings.png')});
    await page.setViewportSize({width:360,height:600});
    assert.ok(await readings.evaluate(el=>el.clientHeight>0&&el.scrollWidth<=el.clientWidth+1),'wheel mapping fits a narrow results pane');
    await page.setViewportSize({width:1280,height:800});
    await page.click(F+'[data-fca-detail-close]');await page.click(P+'[data-fca=undo]');await page.waitForSelector(P+'[data-fca-said]');
    // ---- a motor that never turns: the Debug pop-up, then Setup → Debug with that motor outlined
    await remake({reverse:[],swap:null,imuReads:1,imuSign:1,imuDrift:.1,imuNoise:.02,friction:{backRight:1}});
    await run();const stopped=await page.textContent(P+'[data-fca-said]');assert.ok(stopped.includes(guess.backRight)&&stopped.includes('100%'),stopped);
    const marks=await page.$$eval(P+'[data-fca-phases] li',l=>l.map(x=>[x.dataset.phase,x.dataset.state,x.querySelector('.fca-mark').textContent]));
    assert.deepEqual(marks.slice(0,4),[['checks','done','✓'],['wheels','failed','✗'],['corners','todo','3'],['hub','todo','4']],'IMU passed, the wheel check failed, and the checks after it can still be run');
    await page.waitForSelector('dialog.debug-prompt[open]');
    assert.equal(await page.textContent('#debug-prompt-title'),`Check the motor ${guess.backRight}`);
    assert.match(await page.textContent('dialog.debug-prompt'),/Then run it by itself in Setup → Debug to see that it works\./);
    if(shots)await page.screenshot({path:path.join(shots,'debug-prompt.png')});
    // Close dismisses it; the page's own button brings it back.
    await page.click('[data-debug-prompt=close]');assert.equal(await page.locator('dialog.debug-prompt').count(),0);
    const wheelRow=page.locator(P+'li[data-phase=wheels]');
    await wheelRow.hover();const why=await wheelRow.getAttribute('title');
    assert.ok(why.includes(guess.backRight)&&why.includes('100%'),why);assert.match(why,/turn the wheel by hand/i);assert.match(why,/reseat the encoder cable/i);
    await wheelRow.getByRole('button',{name:'Motor and encoder response',exact:true}).click();
    assert.equal(await page.locator(F+'[data-fca-detail-view=wheels] [data-fca-issue]').textContent(),why);
    if(shots)await page.screenshot({path:path.join(shots,'failed-motor-details.png')});
    assert.match(await page.getAttribute(P+'li[data-phase=hub]','title'),/Motor and encoder response/i);
    // An independent retry preserves the cause of the motor failure until the motor check itself is rerun.
    await page.click(P+'[data-fca-rerun=checks]');await page.waitForSelector(P+'[data-fca=stop]');await page.waitForSelector(P+'[data-fca=stop]',{state:'detached'});
    await page.click(P+'[data-fca-detail=wheels]');
    assert.equal(await page.locator(F+'[data-fca-detail-view=wheels] [data-fca-issue]').textContent(),why);
    // Fixed, the wheels' check runs again on its own and passes, IMU at rest keeping its mark; jammed again, it fails again.
    const rerunWheels=async friction=>{await page.evaluate(f=>window.DeckFieldAuto.simFaults({reverse:[],swap:null,imuReads:1,imuSign:1,imuDrift:.1,imuNoise:.02,friction:f}),friction);
      await page.click(P+'[data-fca-rerun=wheels]');await page.waitForSelector(P+'[data-fca=stop]');await page.waitForSelector(P+'[data-fca=stop]',{state:'detached',timeout:180000});
      return page.$$eval(P+'[data-fca-phases] li',l=>l.map(x=>[x.dataset.phase,x.dataset.state]));};
    let again=await rerunWheels({backRight:.3});assert.deepEqual(again,[['checks','done'],['wheels','done'],['corners','todo'],['hub','todo'],['moves','todo'],['xy','todo'],['turn','todo'],['results','todo'],['odometry','todo']],JSON.stringify(again)+' '+await pane());
    if(shots)await page.locator('#cal-imucal').screenshot({path:path.join(shots,'rerun-passed.png')});
    // Drop simulated frames during the motor check, while its link still claims to be connected.
    await page.evaluate(()=>{
      const create=window.DeckImuDriveCal.createRun;
      window.DeckImuDriveCal.createRun=o=>{
        window.DeckImuDriveCal.createRun=create;
        let drop=false;
        // sim off: a real robot's rule, which the simulated robot is excused from.
        return create({...o,sim:false,onWheel:(name,grade)=>{if(grade==='testing')drop=true;o.onWheel(name,grade);},
          listen:fn=>o.listen((...args)=>{if(!drop)fn(...args);})});
      };
    });
    again=await rerunWheels({backRight:.3});assert.deepEqual(again.slice(0,2),[['checks','done'],['wheels','failed']]);
    const lost=await wheelRow.getAttribute('title');assert.match(lost,/live readings from Torque Debug stopped.*Setup → Connect/);
    await wheelRow.getByRole('button',{name:'Motor and encoder response',exact:true}).click();
    assert.equal(await page.locator(F+'[data-fca-detail-view=wheels] [data-fca-issue]').textContent(),lost);
    again=await rerunWheels({backRight:1});assert.deepEqual(again.slice(0,2),[['checks','done'],['wheels','failed']],JSON.stringify(again));
    await page.waitForSelector('dialog.debug-prompt[open]');await page.click('[data-debug-prompt=close]');
    await page.click(P+'[data-fca=debug]');await page.waitForSelector('dialog.debug-prompt[open]');
    await page.click('[data-debug-prompt=open]');
    await page.waitForSelector(`#cal-debug [data-device="${guess.backRight}"].debug-flash`,{timeout:15000});
    if(shots)await page.screenshot({path:path.join(shots,'debug-flash.png')});
    assert.equal(await page.locator('#cal-debug .debug-flash').count(),1,'only that motor');
    assert.deepEqual(await app.evaluate(()=>global.__sent),[],'nothing was sent to a robot');
    assert.deepEqual(errors,[]);console.log('field-camera-imu-ui: ok');
  }finally{
    stopClock=true;
    try{await advanceClock;}finally{await app.close();}
  }
})().catch(e=>{console.error(e);process.exit(1);});
