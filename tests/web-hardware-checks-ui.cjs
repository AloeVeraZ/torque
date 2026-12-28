'use strict';
// What stops a robot part on the website, against the simulated Control Hub (tests/fixtures/web-hub.cjs): Setup → Debug's checks
// and STOP, a motor the hub cut, Calibrate → Mechanisms' ramp and step with their Stop, and what a robot measured staying its own.
// Every line sent to Torque Debug is recorded; a cut motor and a kept servo port are written into the frames the page hears.
// Usage: node tests/web-hardware-checks-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chooseCalibrationDemo}=require('./fixtures/calibration-navigation.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-hardware-checks');fs.mkdirSync(results,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const hub=await startWebHub({port:0}),server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  // The servo the frames below report is in the robot's configuration too.
  {const c=hub.robot.sim.configurations.find(x=>x.name===hub.robot.sim.active);c.xml=c.xml.replace('<ControlHubImu','<Servo name="claw" port="0" /><ControlHubImu');}
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin;
  let browser,page,block=false;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    await ctx.route('http://127.0.0.1:8080/**',async r=>{const req=r.request();if(block)return r.abort().catch(()=>{});try{const resp=await r.fetch({url:req.url().replace('http://127.0.0.1:8080',hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
      if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o&&/^http:\/\/127\.0\.0\.1:8080\//.test(String(u?.url||u))){o={...o};delete o.targetAddressSpace;}return f(u,o);};
      const wrap=(name,change)=>{let v;Object.defineProperty(window,name,{configurable:true,get:()=>v,set(x){const create=x.create;v={...x,create:o=>change(o,create)};}});};
      window.cutMotor='';
      wrap('DeckLiveDebug',(o,create)=>{const api=Object.create(o.api);
        let motors=[];api.onRobotDebug=f=>o.api.onRobotDebug(e=>{if(e?.manifest){motors=e.manifest.motors||[];e.manifest.railPorts=['173:5'];e.manifest.servos=['claw'];e.manifest.crservos=['roller'];}if(e?.frame){e.frame.s=[[.5,1,1]];e.frame.c=[0];}const k=motors.indexOf(window.cutMotor);if(e?.frame?.m?.[k])e.frame.m[k][4]=1;return f(e);});
        return window.live=create({...o,api});});
      wrap('DeckSensorCal',(o,create)=>{window.sensorHost??=o;return window.sensorCal=create(o);});});
    page=await ctx.newPage();page.setDefaultTimeout(40000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // The lines as the robot got them, in the order they arrived.
    const sent=async()=>hub.debug.commands.splice(0),moves=lines=>lines.filter(l=>/^[MCS]\t/.test(l)&&!/\t-?0(\.0+)?$/.test(l)||/^Q\t/.test(l));
    const shot=name=>page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    await page.goto(url);await page.click('#web-browser-store');

    // No robot: the demo's Mechanisms says where mechanisms are added, and the simulated camera's settings can be changed.
    await page.click('#robot-setup-tab');await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo'}).waitFor();
    await page.click('#calibrate-tab');await chooseCalibrationDemo(page);await page.click('#cal-robot-mechanisms');
    await page.locator('#cal-gates [data-cal-none]').filter({hasText:'Press + Add mechanism in Setup → Mechanisms, and Torque adds the mechanism to a copy of the demo.'}).waitFor();await shot('demo-mechanisms');
    await page.click('#cal-robot-camera');await wait(500);
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#cal-panel-camera [data-view-only]')].map(e=>e.id||e.innerText)),[],'the simulated camera’s controls work');
    await page.click('#robot-setup-tab');await page.click('#sim-setup-step-mechanisms');
    // A lift of its own, for the ramp and the step.
    await page.click('#mech-add');const picker=page.locator('#mech-picker');await picker.locator('[data-types-search]').fill('viper');await picker.locator('[data-m=add][data-v="cat:gb-viper-2s-336"]').click();await picker.waitFor({state:'hidden'});await wait(1200);

    // Setup → Debug draws the robot that is open: another one picked there brings its own devices.
    const debug=async()=>{await page.click('#robot-setup-tab');if(!await page.locator('#setup-tools').isVisible())await page.click('#setup-tools-toggle');await page.click('[data-flow=debug]');await page.locator('#cal-debug [data-check-all]').waitFor({state:'attached'});};
    const boxes=()=>page.evaluate(()=>[...document.querySelectorAll('#cal-debug [data-device]')].map(e=>e.dataset.device).join()),pickRobot=async words=>{await page.click('#sim-setup');await page.locator('.sim-setup-option').filter({hasText:words}).first().click();await wait(1200);};
    await debug();await wait(500);const copy=await boxes();assert.match(copy,/pinpoint/);
    await page.click('#sim-setup-new');await page.getByRole('button',{name:'Save name'}).click();await wait(1500);await debug();await wait(500);assert.doesNotMatch(await boxes(),/pinpoint/,'a new robot has no Pinpoint');
    await pickRobot('Starter Mecanum demo copy');assert.equal(await boxes(),copy);

    await page.evaluate(()=>window.deck.page('drive'));
    await page.click('#connect-view .hub-extras button[aria-controls]');await page.fill('#drive-hub-address-ip','127.0.0.1');await page.click('#drive-hub-address-connect');await page.waitForSelector('#drive-hub-address',{state:'hidden'});
    await page.click('#calibrate-tab');await page.waitForFunction(()=>window.live.running(),null,{timeout:240000});

    // Setup → Debug: the port that gets a centre pulse is named, leaving in the middle of a check stops it, STOP lets go of a kept servo too.
    await debug();await page.waitForFunction(()=>document.querySelector('#cal-debug [data-check-all]:not([disabled])'),null,{timeout:120000});
    assert.match(await page.locator('#cal-debug [data-kept-port]').innerText(),/servo port 5 on the Control Hub a pulse for the middle position/);await shot('debug');
    await sent();await page.click('#cal-debug [data-check-all]');await wait(600);assert.ok(moves(await sent()).length,'the check runs a motor');
    await page.click('[data-flow=configure]');await wait(300);assert.ok((await sent()).includes('X'),'leaving Debug sends X');
    await wait(2500);assert.deepEqual(moves(await sent()),[],'and no later device moves');
    await debug();const servo=await page.evaluate(()=>window.live.latest().manifest.servos[0]);
    await page.locator('#cal-debug [data-latch]').first().evaluate(e=>{e.checked=true;e.dispatchEvent(new Event('change',{bubbles:true}));});await wait(300);await sent();
    await page.click('#cal-debug [data-debug-stopall]');await wait(400);const stop=await sent();
    assert.deepEqual(stop.filter(l=>l==='X'||l.startsWith('L\t')),['X',`L\t${servo}\t0`,'X'],'STOP stops the motors first, then takes Keep holding off and lets go of the servo');
    const motor=await page.evaluate(()=>window.live.latest().manifest.motors[0]);
    // STOP and Space in the middle of a check: no power follows the last X. The check's own wait is slowed, so a repeat that is still due always comes first.
    await page.evaluate(()=>{const st=window.setTimeout;window.fastAgain=()=>{window.setTimeout=st;};window.setTimeout=(f,ms,...a)=>st(f,ms===50?400:ms,...a);});
    for(const name of ['roller',motor])for(const end of [()=>page.click('#cal-debug [data-debug-stopall]'),()=>page.keyboard.press('Space')]){
      await page.locator(`#cal-debug [data-check-one="${name}"]:enabled`).click();await wait(150);await sent();await end();await wait(700);
      const lines=await sent(),last=lines.lastIndexOf('X');assert.ok(last>=0,'STOP sends X');assert.deepEqual(moves(lines.slice(last)),[],`${name}: nothing drives it after STOP`);}
    await page.evaluate(()=>window.fastAgain());
    await page.locator(`#cal-debug [data-check-one="${motor}"]`).click();await wait(400);await page.evaluate(n=>window.cutMotor=n,motor);
    await page.locator(`#cal-debug [data-check-row="${motor}"] [data-check-text]`).filter({hasText:'It drew too much current, so the hub cut its power. Check that nothing is jammed.'}).waitFor();await page.evaluate(()=>window.cutMotor='');

    // The other pages that move a servo name that port too, before it moves; a motor's does not.
    const keptPort=()=>page.locator('[data-kept-port]').filter({visible:true}).allInnerTexts();
    await page.click('[data-flow=configure]');for(const name of ['Control Hub','Servos'])await page.locator('#rs-step-configure button').filter({hasText:name}).filter({visible:true}).first().click();
    await page.locator('[data-ce-servo="0|0"]').waitFor();const inConfigure=await keptPort();assert.equal(inConfigure.length,1,'Configure says it once');assert.match(inConfigure[0],/servo port 5 on the Control Hub a pulse/);await shot('configure-servo');
    await page.click('#calibrate-tab');await page.evaluate(()=>simulation.flow('electronics'));await page.click('[data-elec-pick="claw"]');await page.locator('[data-elec-enable]').waitFor();assert.deepEqual(await keptPort(),inConfigure,'the same words beside Enabled');
    await page.click('[data-elec-pick="front_left"]');await wait(300);assert.deepEqual(await keptPort(),[]);
    // A sensor's page can move a servo too: a link's Check runs whatever moves that sensor.
    await page.evaluate(()=>{const c=window.sensorHost.project().calibration;window.linksWas=c.links;c.links=[...(c.links||[]),{id:'kept-port',causes:[{name:'claw',kind:'servo',dir:1}],effect:{key:'i:pinpoint:h',dir:1},planned:true}];});
    await page.click('[data-elec-pick="pinpoint"]');await page.locator('[data-link="kept-port"] [data-link-check]').waitFor();assert.deepEqual(await keptPort(),inConfigure,'above the link’s Check');
    await page.click('[data-elec-pick="claw"]');await page.locator('[data-link="kept-port"]').waitFor();assert.deepEqual(await keptPort(),inConfigure,'once, though the servo and its link both move it');
    await page.evaluate(()=>{window.sensorHost.project().calibration.links=window.linksWas;});

    // Calibrate → Mechanisms: the ramp and the step each show Stop, and Stop, Space and leaving end them; a cut motor is named.
    await page.evaluate(()=>window.deck.page('calibrate'));await page.click('#calibrate-tab');await page.click('#cal-robot-mechanisms');await wait(800);
    const act=a=>page.locator(`#cal-gates [data-cal-act="${a}"]:enabled`).first(),pass=g=>page.click(`#cal-gates [data-cal-act="pass"][data-cal-gate="${g}"]:enabled`),chip=g=>page.locator(`#cal-gates .cal-chip[data-cal-gate="${g}"]`),said=()=>page.locator('#cal-gates').innerText();
    await page.locator('#cal-gates select').first().selectOption({label:'shooter · Expansion Hub motor port 0'});await wait(500);await pass('G1');
    await act('g2-pulse').click();await act('g2-sign').click({timeout:20000});await act('g3-pass').click();await wait(300);
    await act('g4-set').click();await wait(200);await pass('G4');await wait(300);
    // A long range, so the ramp keeps raising the power instead of finding its answer at once.
    await page.evaluate(()=>{const p=window.sensorHost.project();for(const m of Object.values(p.calibration.mechs))if(m.gates?.G4)m.range={lo:-90000,hi:90000};window.sensorHost.save();});await act('g5-set').waitFor();
    await pass('G5');await act('g6-run').waitFor();
    const run=async(start,seconds,end,words)=>{await act(start).click();const stop=page.locator('#cal-gates [data-cal-act="mech-stop"]');await stop.waitFor();await wait(seconds*1000);
      assert.ok(moves(await sent()).length,start+' moves it');await end(stop);await wait(250);const after=await sent();assert.ok(after.includes('X'),start+' ended with X: '+after);
      await wait(1500);assert.deepEqual(moves(await sent()),[],start+': nothing moves after it ended');if(words)assert.ok((await said()).includes(words),`${start} says “${words}”: ${await said()}`);};
    await run('g6-run',.8,b=>b.click(),'Stopped.');await shot('ramp-stopped');
    await run('g6-run',.8,()=>page.keyboard.press('Space'),'Stopped.');
    // Another part or page, or a hidden window, leaves it running, and Space there still ends it.
    const goesOn=(what,leave)=>async()=>{await leave();await wait(400);const after=await sent();assert.ok(!after.includes('X')&&await page.evaluate(()=>window.deckRun()),what+': it goes on: '+after);
      assert.match(await page.locator('#run-banner').innerText(),/Calibration is running on the robot\. Press\s+spacebar\s+to cancel\./,what);await page.keyboard.press('Space');};
    const hide=()=>page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;});
    await run('g6-run',.8,goesOn('Chassis tuning',()=>page.click('#cal-robot-chassis')));await page.click('#cal-robot-mechanisms');await act('g6-run').waitFor();
    await run('g6-run',.8,async()=>{await page.evaluate(()=>window.cutMotor='shooter');await wait(200);},'“shooter” drew too much current, so the hub cut its power.');await page.evaluate(()=>window.cutMotor='');
    const kept=()=>page.evaluate(()=>{const m=Object.values(window.sensorHost.project().calibration.mechs).find(x=>x.gates?.G4);return {ff:!!m.ff,pid:!!m.pid};});
    assert.deepEqual(await kept(),{ff:false,pid:false},'a ramp that was stopped or cut saves nothing');
    await page.evaluate(()=>{for(const m of Object.values(window.sensorHost.project().calibration.mechs))if(m.gates?.G4)m.ff={kS:.05,kG:0,kV:0};window.sensorHost.save();});await pass('G6');await act('g7-run').waitFor();
    await run('g7-run',.6,b=>b.click(),'Stopped.');await run('g7-run',2.2,()=>page.keyboard.press('Space'),'Stopped.');await shot('step-stopped');
    await run('g7-run',2.2,async()=>{await page.evaluate(()=>window.cutMotor='shooter');await wait(200);},'“shooter” drew too much current, so the hub cut its power.');await page.evaluate(()=>window.cutMotor='');
    await run('g7-run',1.6,goesOn('a hidden window',hide),'Stopped.');
    await run('g7-run',1.6,goesOn('Drive',()=>page.click('#drive-tab')));
    await page.click('#calibrate-tab');await page.click('#cal-robot-mechanisms');await page.waitForFunction(()=>window.live.running(),null,{timeout:120000});await act('g7-run').waitFor();
    assert.equal(await page.locator('#cal-gates [data-cal-act="g7-pass"]').count(),0,'a stopped step has nothing to use');

    // IMU tuning's Run test turns the robot by itself: another part, another page and a hidden window leave it turning, and Space there stops it with X.
    // The checks before it are answered here, and put back after.
    await page.evaluate(()=>{const h=window.sensorHost,p=h.project(),c=p.calibration,at=new Date().toISOString();window.calWas=structuredClone(c);const e=c.electronics??={};e.dir={};for(const n of ['front_left','front_right','back_left','back_right'])e.dir[n]={reversed:/left/.test(n),enc:1,at};
      const ch=window.DeckChassisCal.chassisOf(p,window.DeckSimConfig,{cpr:537.7});c.chassis={...c.chassis,moves:Object.fromEntries(window.DeckChassisCal.togetherMoves(ch).map(m=>[m.id,true])),pods:Object.fromEntries(['frontLeft','frontRight','backLeft','backRight'].map(k=>[k,{drive:true,enc:1}]))};
      window.DeckLinks.keepLeft(c,{name:'pinpoint',kind:'pinpoint',axis:'h',sign:1,turned:88,at});h.save();});
    for(const [what,leave] of [['another part',()=>page.click('[data-mech-pick]:not([data-mech-pick^="chassis"])')],['Show mechanisms only',()=>page.click('#cal-mech-all')],['Automatic tuning',()=>page.click('#cal-robot-chassis')],['Onboard camera',()=>page.click('#cal-robot-camera')],['Setup',()=>page.click('#robot-setup-tab')],['a hidden window',hide]]){
      await page.click('#calibrate-tab');await page.click('#cal-robot-mechanisms');await wait(300);if(await page.locator('#cal-mech-all[aria-expanded="false"]').isVisible())await page.click('#cal-mech-all');
      await page.click('[data-mech-pick="chassis-2"]');await page.locator('[data-chassis=tune-tune]:enabled').click();await wait(400);assert.ok((await sent()).some(l=>l.startsWith('U\ttune\t')),what+': the turn starts');
      await leave();await wait(400);assert.ok(!(await sent()).includes('X'),what+' leaves it turning');await page.keyboard.press('Space');await wait(300);assert.ok((await sent()).includes('X'),what+': Space stops the turn');
      await page.click('#calibrate-tab');await page.click('#cal-robot-mechanisms');await wait(300);assert.equal(await page.locator('[data-chassis=tune-stop]').count(),0,what+': it does not go on');}
    await shot('turn-stopped');await page.evaluate(()=>{const h=window.sensorHost;h.project().calibration=window.calWas;h.save();});

    // The chassis page's own sends: the readings a check there has claimed are stopped for them, and start again after.
    for(const [button,file,words] of [['send','TorqueChassis.java','It is on the robot. Open Drive'],['send-code','TorqueCalibration.java','On the robot, in OnBot Java, as TorqueCalibration.java.']]){
      await page.waitForFunction(()=>window.live.running(),null,{timeout:120000});await page.evaluate(()=>window.live.send('X'));
      await page.evaluate(b=>document.querySelector(`#cal-chassis [data-chassis="${b}"]`).click(),button);
      await page.waitForFunction(w=>[w,'It was not sent'].some(x=>document.querySelector('#cal-chassis').textContent.includes(x)),words,{timeout:60000});
      const text=await page.locator('#cal-chassis').textContent();assert.ok(text.includes(words),button+': '+text.match(/It was not sent.{0,160}/));
      assert.ok([...hub.onbot.files.keys()].some(n=>n.endsWith(file)),file);}

    // A pod's check: once used it says so and the page still draws; a measurement not used yet, and Undo, stay with the robot they were made on.
    await page.evaluate(()=>{const h=window.sensorHost;window.ticks=0;h.project().sensors.localization='odometry';const values=new Proxy({},{get:(_,k)=>String(k).endsWith(':pos')?window.ticks:0});h.debug.values=()=>values;h.debug.running=()=>true;h.save();});
    const pods=async()=>{await page.click('#calibrate-tab');await page.click('#cal-robot-chassis');await page.click('#cal-robot-mechanisms');await wait(500);if(await page.locator('#cal-mech-all[aria-expanded="false"]').isVisible())await page.click('#cal-mech-all');
      const pick=await page.evaluate(()=>[...document.querySelectorAll('[data-mech-pick]')].map(x=>x.dataset.mechPick).find(x=>/sens/.test(x)));if(pick)await page.click(`[data-mech-pick="${pick}"]`);await page.locator('[data-sense-step=forward]').waitFor();};
    const measure=async n=>{await page.click('[data-sense-go=forward]');await page.evaluate(n=>window.ticks+=n,n);await page.click('[data-sense-done]');await wait(300);};
    await pods();await measure(22000);await page.click('[data-sense-use=forward]');await wait(500);assert.deepEqual(errors,[]);
    assert.equal(await page.locator('[data-sense-use=forward]').count(),0,'a used check is not offered again');
    await measure(30000);await page.locator('[data-sense-use=forward]').waitFor();
    // Electronics: one change on this robot, for Undo to try on the next one.
    await page.evaluate(()=>window.sensorHost.project().setupId).then(id=>page.evaluate(x=>window.robotA=x,id));
    const skipped=()=>page.evaluate(()=>window.sensorHost.project().calibration.electronics?.skipped||[]);
    await page.evaluate(()=>simulation.flow('electronics'));await page.click('[data-elec-pick="front_left"]');await page.click('[data-elec-skip=on]');await wait(300);assert.deepEqual(await skipped(),['front_left']);
    // The connection drops while Setup is open, so the simulated robot stands in, and comes back: Undo and Redo still work on this robot.
    await page.click('#robot-setup-tab');block=true;await page.waitForFunction(()=>/:sim$/.test(window.sensorHost.answersKey()),null,{timeout:120000});await wait(1000);block=false;
    await page.waitForFunction(()=>window.sensorHost.answersKey()===window.robotA,null,{timeout:120000});await page.click('#calibrate-tab');await page.evaluate(()=>simulation.flow('electronics'));await wait(800);
    await page.keyboard.press('ControlOrMeta+z');await wait(300);assert.deepEqual(await skipped(),[],'Undo works after the connection came back');
    await page.keyboard.press('ControlOrMeta+Shift+z');await wait(300);assert.deepEqual(await skipped(),['front_left'],'and Redo');
    await page.evaluate(()=>document.querySelector('#sim-setup-new').click());await page.getByRole('button',{name:'Save name'}).click();
    await page.waitForFunction(()=>window.sensorHost.project().setupId!==window.robotA);await wait(1500);
    await page.evaluate(()=>simulation.flow('electronics'));await wait(800);for(let i=0;i<4;i++){await page.keyboard.press('ControlOrMeta+z');await wait(150);}
    assert.deepEqual(await skipped(),[],'Undo here never brings the other robot’s answers');
    await page.evaluate(()=>{window.sensorHost.project().sensors.localization='odometry';window.sensorHost.save();});await pods();
    assert.equal(await page.locator('[data-sense-use=forward]').count(),0,'the other robot’s measurement is not offered here');
    // Turning the robot left by hand: readings that stopped are said, not “it has hardly changed”.
    await page.evaluate(()=>{let hear;window.DeckImuLeft.leftDialog({kind:'hub',name:'imu',listen:f=>{hear=f;return ()=>{};}});for(let i=0;i<20;i++)hear({t:i*50},{'i:imu:yaw':0,'i:imu:pitch':0,'i:imu:roll':0});});
    await page.click('[data-left=done]');assert.match(await page.locator('[data-left-said]').innerText(),/It has hardly changed/);
    await wait(1200);await page.click('[data-left=done]');assert.match(await page.locator('[data-left-said]').innerText(),/The readings from the robot stopped/);await page.click('[data-left=cancel]');
    // A Pinpoint at 80° that was switched off comes back at 0: that jump is not a turn, with or without Done pressed in between, and the next turn counts.
    await page.evaluate(()=>{window.leftKept=null;window.DeckImuLeft.leftDialog({kind:'pinpoint',name:'pp',listen:f=>{window.hearLeft=(t,h)=>f({t},{'i:pp:h':h});return ()=>{};},done:r=>{window.leftKept=r;}});for(let i=0;i<20;i++)window.hearLeft(60000+i*50,80+i*.5);});
    const back=async(t,words)=>{await page.evaluate(t=>{for(let i=0;i<5;i++)window.hearLeft(t+i*50,0);},t);assert.match(await page.locator('[data-left-said]').innerText(),words);assert.equal(await page.locator('[data-left-turned]').innerText(),'0.0');};
    await back(2000,/started measuring again/);// the robot's clock went back
    await page.evaluate(()=>{for(let i=0;i<5;i++)window.hearLeft(2500+i*50,80);});await wait(1200);await back(90000,/started measuring again/);// its clock did not, but over a second passed
    await page.click('[data-left=done]');assert.equal(await page.evaluate(()=>window.leftKept),null);assert.match(await page.locator('[data-left-said]').innerText(),/It has hardly changed/);
    await page.evaluate(()=>{for(let i=0;i<=18;i++)window.hearLeft(91000+i*50,i*5);});await page.click('[data-left=done]');assert.deepEqual(await page.evaluate(()=>[window.leftKept.sign,window.leftKept.turned]),[1,90]);
    assert.deepEqual(errors,[]);
    console.log('PASS: every way out of a check stops it, a cut motor is named, and one robot’s measurements and Undo stay its own.');
  }catch(error){await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});throw error;}
  finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
