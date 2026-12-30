'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Calibrate → Robot → Chassis tuning on a swerve, in the real app with no robot (the simulated pods,
// ui/swerve-chassis-run.js). Lunala (tests/fixtures/lunala-kiwi-swerve.json) and a 4-module differential swerve show the
// swerve rows and no mecanum rows. On Lunala with two encoders crossed, Run Chassis Tuning finds and reports them, the
// student sets the wheels straight and answers the questions, Results show, and the end pop-up says "Torque found an error
// with your configuration" with "Make Swerve Chassis MM-DD-YY" (today). With correct wiring no pop-up appears. Manual
// tuning → Chassis tuning shows the chassis steps one at a time, and Mechanisms no longer has them.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright [DECK_SHOTS=dir] node tests/swerve-chassis-tuning-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const fx=require('./fixtures/lunala-kiwi-swerve.json');
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-swerve-run-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const shots=path.join(process.env.DECK_SHOTS||os.tmpdir(),'shots-swerve-run');fs.mkdirSync(shots,{recursive:true});
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.stack||e.message));
    const ready=async()=>{await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});};
    await ready();
    // Only this isolated test can exercise the simulated pod motors. The
    // production pane requires a real connection, even when the demo is open.
    await page.addInitScript(()=>Object.defineProperty(window,'DeckSwerveRun',{configurable:true,set(api){
      const create=api.create;
      api.create=opts=>{
        const original=opts.host.blocked;
        opts.host.blocked=()=>opts.host.sim()?'':original();
        opts.host.debug=()=>{throw Error('Unexpected hardware access');};
        return create(opts);
      };
      Object.defineProperty(window,'DeckSwerveRun',{value:api,writable:true,configurable:true});
    }}));
    const shoot=async name=>{for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await wait(250);await page.screenshot({path:path.join(shots,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});};
    // A robot as its saved setup, written where the app keeps it, then the app started again on it (its own save held back).
    const openRobot=async(robot,name='Swerve robot')=>{await page.waitForFunction(()=>!!localStorage.getItem('deck-simulation-project-v2'),null,{timeout:30000});
      await page.evaluate(([robot,name])=>{const k='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(k)),{setups=[],setupId:_i,setupName:_n,...rest}=p,id='test:'+name.replace(/\W+/g,'-').toLowerCase();
        const data={...rest,robot,controller:'ftc',calibration:{},setupDone:true,robotPreset:null,model:null,kinematics:null,setupName:name},bank=[...setups.filter(s=>s.id!==id),{id,name,data}];
        localStorage.setItem(k,JSON.stringify({...data,setups:bank,setupId:id,setupName:name}));const was=Storage.prototype.setItem;Storage.prototype.setItem=function(a,b){if(a!==k)was.call(this,a,b);};},[robot,name]);
      await page.reload();await ready();await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await page.click('[data-robot-section=chassis]');
      await page.waitForSelector('#cal-swerve [data-swr-layout]');};
    const rows=()=>page.evaluate(()=>[...document.querySelectorAll('#cal-swerve [data-phase]')].map(li=>li.dataset.phase));
    const visible=sel=>page.locator(sel).isVisible();
    const until=async(fn,arg,ms=40000)=>page.waitForFunction(fn,arg,{timeout:ms});
    const today=(()=>{const d=new Date();return [d.getMonth()+1,d.getDate(),d.getFullYear()%100].map(n=>String(n).padStart(2,'0')).join('-');})();

    // A. A 4-module differential swerve: its rows (no encoders: nothing to pair), no mecanum rows.
    const C=require('../ui/sim-config.js');await openRobot(C.robot({drivetrain:'diffSwerve',hubs:{expansion:true}},'ftc'));
    assert.ok(await visible('#cal-swerve'),'the swerve run shows');assert.equal(await visible('#cal-imucal'),false,'the mecanum run does not');assert.equal(await visible('[data-hardware-manual]'),false);
    assert.deepEqual(await rows(),['straight','directions','tune','wheels','together','speed','still','forward','left','turn','results']);
    assert.equal(await page.locator('#cal-swerve [data-fca-rerun]').count(),0);
    // Manual tuning → Chassis tuning: the per-step chassis page has no steps for differential modules, so the run's own rows
    // show there (each with its own Run), with no link back to themselves; the run on Automatic tuning has none either.
    assert.equal(await page.locator('#cal-swerve [data-swr=manual]').count(),0,'no Manual tuning link for a robot it has no steps for');
    await page.click('[data-robot-section=measurements]');await wait(400);
    assert.ok(await visible('#cal-swerve'),'the run rows show under Manual tuning');assert.equal(await visible('#cal-swerve-manual'),false,'not the per-step page');
    assert.deepEqual(await rows(),['straight','directions','tune','wheels','together','speed','still','forward','left','turn','results']);
    await page.click('[data-robot-section=chassis]');await wait(300);

    // The run in simulation, answering yes to every question (Set straight, Done, Yes): -> the questions asked and the rows'
    // states at the end.
    const ask=re=>until(re=>new RegExp(re).test(document.querySelector('#cal-swerve [data-swr-ask]')?.textContent||''),re.source);
    const runYes=async({nudge=false}={})=>{await page.click('#cal-swerve [data-swr=start]');const asked=[];let last='';
      for(const end=Date.now()+240000;;){assert.ok(Date.now()<end,'the run ends: '+asked.join(' | '));
        const now=await page.evaluate(()=>{const a=document.querySelector('#cal-swerve [data-swr-ask]');return {ask:a?.dataset.swrAsk||null,text:a?.textContent.trim()||'',ended:!!document.querySelector('#cal-swerve [data-swr=start]')};});
        if(now.ended&&!now.ask)break;if(!now.ask||now.text===last&&asked.length&&now.ask!=='tune'){await wait(150);continue;}
        if(now.ask==='straight'&&nudge){await page.click('#cal-swerve [data-swr-nudge]:first-of-type');await wait(100);}
        asked.push(now.text);last=now.text;await page.click('#cal-swerve [data-swr-answer=yes]');await wait(250);}
      return {asked,states:await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('#cal-swerve [data-phase]')].map(li=>[li.dataset.phase,li.dataset.state]))),
        why:'\n'+await page.evaluate(()=>[...document.querySelectorAll('#cal-swerve [data-phase]')].map(li=>`${li.dataset.phase}: ${li.dataset.state}, ${li.querySelector('small')?.textContent}`).join('\n'))};};
    const ALL={straight:'done',directions:'done',tune:'done',wheels:'done',together:'done',speed:'done',still:'todo',forward:'todo',left:'todo',turn:'todo',results:'done'};
    // A differential swerve's run in simulation, no encoders: straight kept for this session, directions, the steering tuned
    // from a full turn by hand of each module, wheels, and the wheels together held by Torque's own loop.
    {const got=await runYes();assert.deepEqual(got.states,ALL,got.asked.join(' | ')+got.why);
      assert.equal(got.asked.filter(q=>/one full turn to the left by hand, until its wheel points straight ahead again, then press Done/.test(q)).length,4,'one turn by hand a module');
      assert.equal(got.asked.filter(q=>/did every wheel do this/.test(q)).length,4,'four moves together');
      const res=await page.textContent('#cal-swerve [data-swr-results]');assert.match(res,/point the wheels straight each time it is turned on/);assert.match(res,/Steering tuned on the simulated robot on front left \(\d+\.\d motor counts a degree, measured by a full turn by hand\)/);}
    // The same with an absolute encoder on each module: pairing first, the steering tuned by the encoders, no turn by hand.
    {const enc=C.robot({drivetrain:'diffSwerve',hubs:{expansion:true}},'ftc');enc.wiring={...enc.wiring,sensors:['frontLeft','frontRight','backLeft','backRight'].map((k,i)=>({id:'e'+i,model:'rev-through-bore-abs',for:'robot.'+k,use:'position',hub:'control',port:i,name:k+'Enc'}))};
      await openRobot(enc,'Differential with encoders');assert.deepEqual(await rows(),['pair','straight','directions','tune','wheels','together','speed','still','forward','left','turn','results']);
      const got=await runYes();assert.deepEqual(got.states,{pair:'done',...ALL},got.asked.join(' | ')+got.why);assert.ok(!got.asked.some(q=>/one full turn/.test(q)),'no turn by hand with an encoder');
      assert.match(await page.textContent('#cal-swerve [data-swr-results]'),/Steering tuned on the simulated robot on front left \(\d+\.\d motor counts a degree\)/);
      await shoot('swerve-run-diff-results');}
    // Lunala with position servos and no encoders: nothing to pair, the servos nudged straight, no loop to tune.
    {const pos=JSON.parse(JSON.stringify(fx.robot));pos.wiring.sensors=[];for(const k of ['steerFront','steerBackLeft','steerBackRight'])pos.wiring.devices['robot.'+k].model='axon-max';
      await openRobot(pos,'Lunala servos');assert.deepEqual(await rows(),['straight','directions','tune','wheels','together','speed','still','forward','left','turn','results']);
      await page.click('#cal-swerve [data-swr=start]');await until(()=>!!document.querySelector('#cal-swerve [data-swr-nudge]'));
      assert.match(await page.textContent('#cal-swerve [data-swr-ask=straight]'),/Torque moved each steering servo to its middle/);await shoot('swerve-run-servos');await page.click('#cal-swerve [data-swr=stop]');
      await until(()=>!!document.querySelector('#cal-swerve [data-swr=start]'));
      {const got=await runYes({nudge:true});assert.deepEqual(got.states,{...ALL,tune:'skipped'},got.why);}}

    // B. Lunala, encoders on the front and back right modules crossed in the simulation.
    await openRobot(fx.robot,'Lunala');
    assert.deepEqual(await rows(),['straight','pair','tune','wheels','together','speed','still','forward','left','turn','results']);
    assert.match(await page.textContent('#cal-swerve [data-swr-layout]'),/3-pod coaxial swerve/);
    assert.ok(await page.isDisabled('#cal-swerve [data-swr=floor]'),'simulated pods cannot authorize a floor move');
    assert.match(await page.getAttribute('#cal-swerve [data-swr-rerun=wheels]','title'),/Point the wheels straight first/,'a disabled Run says why: steering waits for pairing, which measures the loop\u2019s sign');
    assert.ok(await visible('[data-swerve-preview] svg'),'the modules from above');
    await shoot('swerve-run-ready');
    await page.evaluate(()=>{window.__torqueSwerveSim={cross:[['front','backRight']]};});
    await page.click('#cal-swerve [data-swr=start]');
    await until(()=>!!document.querySelector('#cal-swerve [data-swr-ask=straight]'));
    assert.match(await page.textContent('#cal-swerve [data-swr-ask=straight]'),/bevel gears all on the same side.*Torque does the rest/s);
    await shoot('swerve-run-straight');
    await until(()=>document.querySelector('[data-run-what]').textContent==='Calibration is waiting for your answer.',null,5000);
    await page.click('#cal-swerve [data-swr-answer=yes]');
    // Pairing (the simulated servos sleep 0.7 s, as real ones do) and tuning run by themselves up to the one look.
    const look=()=>until(()=>!!document.querySelector('#cal-swerve [data-swr-ask=look]'),null,90000);await look();
    assert.match(await page.textContent('#cal-swerve [data-phase=pair]'),/1 configuration problem kept for the end/);
    assert.equal(await page.getAttribute('#cal-swerve [data-phase=tune]','data-state'),'done');assert.match(await page.textContent('#cal-swerve [data-phase=tune]'),/Tuned 3 simulated modules/);
    await shoot('swerve-run-look');
    // The back left wheel pointed to the front right: marked on the drawing, corrected and shown again.
    await page.click('#cal-swerve [data-swr-answer=no]');await page.waitForSelector('#cal-swerve [data-swr-ask=directions]');await page.click('#cal-swerve [data-swr-answer=no]');
    assert.equal(await page.isDisabled('#cal-swerve [data-swr-answer=marked]'),true);
    await page.click('[data-swerve-preview] [data-swr-pick=backLeft]');
    assert.ok(await page.isChecked('#cal-swerve [data-swr-mark=backLeft]'));
    await shoot('swerve-run-mark');
    await page.click('#cal-swerve [data-swr-answer=marked]');await page.waitForSelector('#cal-swerve [data-swr-ask=wheels]');await page.click('#cal-swerve [data-swr-answer=yes]');
    await look();await page.click('#cal-swerve [data-swr-answer=yes]');
    await until(()=>document.querySelector('#cal-swerve-config')?.open);
    const pop=await page.textContent('#cal-swerve-config');
    assert.match(pop,/Torque found an error with your configuration/);assert.match(pop,/Do you allow it to make its own\?/);
    assert.match(pop,/The encoders of the front and back right modules are swapped/);
    assert.match(pop,/Nothing is written to a robot in simulation/);
    assert.equal((await page.textContent('#cal-swerve-config [data-swr-popup=make]')).trim(),`Make Swerve Chassis ${today}`);
    assert.equal((await page.textContent('#cal-swerve-config [data-swr-popup=later]')).trim(),'Not now');
    await shoot('swerve-run-popup');
    await page.click('#cal-swerve-config [data-swr-popup=make]');
    await until(()=>!document.querySelector('#cal-swerve-config').open);
    assert.match(await page.textContent('#cal-swerve [data-swr-said]'),/In simulation nothing is written to a robot/);
    assert.equal(await page.evaluate(()=>document.querySelector('#cal-swerve [data-swr-said]').previousElementSibling?.tagName),'H2','the message is the first thing under the title');
    const res=await page.textContent('#cal-swerve [data-swr-results]');
    assert.match(res,/simulated robot/);assert.match(res,/Steering tuned on the simulated robot on front \(a quarter turn in \d\.\d\d s\)/);assert.match(res,/Front rightPodE/);assert.match(res,/Back right frontPodE/);assert.match(res,/other way round on back left/);
    await shoot('swerve-run-results');
    // Nothing of the simulation reached the robot's own record.
    const kept=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration?.chassis||null);
    assert.ok(!kept?.pairing&&!kept?.steer,'simulated readings are not the real robot’s');

    // C. Correct wiring: the same run ends with no pop-up.
    await page.evaluate(()=>{window.__torqueSwerveSim={};});await page.click('[data-cal-top=fieldcam]');await page.click('[data-cal-top=imucal]');
    await openRobot(fx.robot,'Lunala');
    {const got=await runYes();const {directions:_d,...MEASURED}=ALL;assert.deepEqual(got.states,{pair:'done',...MEASURED},got.asked.join(' | ')+got.why);assert.equal(got.asked.length,2,'two answers in the whole run: '+got.asked.join(' | '));}
    assert.match(await page.textContent('#cal-swerve [data-phase=pair]'),/as the configuration names them/);await wait(500);
    assert.equal(await page.evaluate(()=>document.querySelector('#cal-swerve-config').open),false,'no pop-up with correct wiring');

    // Stop stops the run.
    await page.click('#cal-swerve [data-swr-rerun=pair]');await wait(300);assert.ok(await visible('#cal-swerve [data-swr=stop]'));
    await page.click('#cal-swerve [data-swr=stop]');await until(()=>!!document.querySelector('#cal-swerve [data-swr=start]'));
    assert.equal(await page.getAttribute('#cal-swerve [data-phase=pair]','data-state'),'stopped');

    // D. Manual tuning → Chassis tuning: the chassis page, one step at a time; Mechanisms keeps the mechanisms only.
    await page.click('[data-robot-section=measurements]');await wait(500);
    assert.ok(await visible('#cal-swerve-manual'));assert.equal(await visible('#cal-swerve'),false);
    assert.equal(await page.evaluate(()=>document.querySelector('#cal-chassis').closest('#cal-swerve-pane')!==null),true,'the chassis page is here');
    const steps=await page.evaluate(()=>[...document.querySelectorAll('#cal-swerve-pane .cal-chassis-step')].map(li=>({id:li.dataset.chassisStep,shown:!li.hidden})));
    assert.ok(steps.length>=5,'straight, a step per pod, wheels together, code, drive');assert.equal(steps.filter(x=>x.shown).length,1,'one step at a time');
    assert.match(await page.textContent('#cal-swerve-rail [data-swerve-pick="1"]'),/Point the wheels straight/);
    assert.match(await page.getAttribute('#cal-swerve-pane [data-chassis=steer]','title'),/Connect the robot/,'a disabled button says why');
    await page.click('#cal-swerve-rail [data-swerve-pick="3"]');
    assert.ok(await visible('#cal-swerve-pane [data-chassis-step="3"]'));assert.match(await page.textContent('#cal-swerve-pane [data-chassis-step="3"]'),/Back left pod/);
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#cal-swerve-pane .cal-chassis-step')].filter(li=>!li.hidden).length),1);
    await shoot('swerve-manual');
    await page.click('[data-robot-section=mechanisms]');await wait(500);
    assert.equal(await page.locator('#cal-mech-pane .cal-chassis-step').count(),0,'Mechanisms has no chassis steps on a swerve');
    assert.deepEqual(errors,[]);
    console.log('swerve chassis tuning ui: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
