'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms → Chassis on a swerve, in the real app, on a new robot: Drivetrain Swerve, Modules 3, Type Coaxial,
// "Absolute encoder on each module's output shaft" ticked: three drive motors, three continuous steering servos and three
// absolute encoders on analog ports, and Setup → Configure lists them; unticked: position servos and no encoders; Type
// Differential: six drive motors; four differential modules: the R503 warning. A built-in robot's pickers are disabled and
// say why on hover. Screenshots of the Chassis card in both themes go to test-results/swerve-setup/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/swerve-setup-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/swerve-setup');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-swerve-setup-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(45000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:900});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const drive=key=>page.waitForFunction(k=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain===k,key);
    const parts=()=>page.textContent('#sim-drive-parts');
    const sensors=async()=>((await project()).robot.wiring?.sensors||[]).filter(s=>s.hub&&['axon-feedback','rev-through-bore-abs','andymark-am5200','analog-absolute'].includes(s.model));
    const card=async name=>{for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(300);
      await page.locator('#mech-drive .sim-drive-group').screenshot({path:path.join(out,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});};
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    // A built-in robot first: its drivetrain is changed in a copy, and each disabled control says so on hover.
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
    assert.equal((await project()).robotPreset,'startermecanum','a first run opens the Starter Mecanum demo');
    for(const id of ['#sim-drive-family']){assert.ok(await page.locator(id).isDisabled(),id);await page.hover(id,{force:true});assert.equal(await page.getAttribute(id,'title'),'This is a built-in robot. Use Change drivetrain in a copy to change it.',id);}
    assert.equal(await page.textContent('#sim-customize-drive'),'Change drivetrain in a copy');assert.equal(await page.locator('#sim-customize-drive').isVisible(),true);
    // A new robot.
    await page.click('#sim-setup-new');await page.getByRole('textbox',{name:'Setup name'}).press('Enter');
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
    assert.deepEqual(await page.locator('#sim-drive-family option').allTextContents(),['Mecanum','Swerve']);
    assert.equal(await page.locator('#sim-drive-count-box').isHidden(),true);assert.equal(await page.locator('#sim-drive-enc-box').isHidden(),true);
    assert.equal(await parts(),'4 drive motors.');
    // The robot drawn as goBILDA's Strafer while it is mecanum: a swerve is never drawn so.
    await page.evaluate(()=>{const s=document.querySelector('#sim-appearance');s.value='strafer';s.dispatchEvent(new Event('change'));});
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.appearance==='strafer');
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');
    // Swerve: four coaxial modules, each with an Axon's feedback wire, until the team says otherwise.
    await page.selectOption('#sim-drive-family','swerve');await drive('coaxSwerve');
    assert.equal((await project()).robot.appearance,'plain','a swerve with no CAD is the simple footprint');
    {const o=page.locator('#sim-appearance option[value="strafer"]');assert.equal(await o.isDisabled(),true);assert.match(await o.getAttribute('title'),/Strafer is a mecanum kit/);}
    assert.deepEqual(await page.locator('#sim-drive-count option').evaluateAll(l=>l.map(o=>o.value)),['2','3','4']);assert.equal(await page.inputValue('#sim-drive-type'),'coaxial');
    assert.equal(await page.isChecked('#sim-drive-enc'),true);assert.equal(await page.inputValue('#sim-drive-enc-model'),'axon-feedback');
    assert.equal(await page.locator('#sim-wheel-type-box').isHidden(),true,'Mecanum wheels is for mecanum');assert.equal(await page.locator('#sim-rpm').isVisible(),true);assert.equal(await page.locator('#sim-wheel').isVisible(),true);
    // 3 modules: the kiwi layout.
    await page.selectOption('#sim-drive-count','3');await drive('kiwiSwerve');
    await page.waitForFunction(()=>document.querySelector('#sim-drive-parts').textContent==='3 drive motors, 3 steering servos in continuous mode and 3 absolute encoders on analog ports.');
    assert.match(await page.textContent('#sim-drive-hint'),/^Set each Axon to continuous mode in Setup → Axon Programmer\.$/);
    assert.deepEqual((await sensors()).map(s=>[s.for,s.model,s.hub,s.port]),[['robot.steerFront','axon-feedback','control',0],['robot.steerBackLeft','axon-feedback','control',1],['robot.steerBackRight','axon-feedback','control',2]]);
    assert.deepEqual(await page.$$eval('#mech-rail .sim-tile-sub[data-garage]',l=>l.map(b=>b.dataset.garage).filter(k=>/^chassis:(front|back)/.test(k))),['chassis:front','chassis:backLeft','chassis:backRight']);
    await card('coaxial-3-encoders');
    // Configure lists them: the steering as continuous servos, the encoders as analog inputs.
    // Each port of a family on the Control Hub, as Configure shows it: [port's device type, name].
    const ports=async family=>{await page.click('#setup-view .setup-flow [data-flow="configure"]');await page.waitForTimeout(600);await page.click(`[data-ce-family="${family}"]`);await page.waitForTimeout(400);
      const got=await page.$$eval('.ce-port .ce-name',l=>l.map(i=>{const row=i.closest('.ce-port');return [row.querySelector('.ce-pick-name')?.textContent||'',i.value,row.querySelector('.ce-no')?.textContent||''];}).filter(x=>x[1]));
      await page.click('[data-ce-back]');await page.click('#setup-view .setup-flow [data-flow="mechanisms"]');await page.waitForTimeout(300);return got;};
    {const servos=await ports('servo'),analog=await ports('analog');fs.writeFileSync(path.join(out,'configure.json'),JSON.stringify({servos,analog},null,1));
      assert.deepEqual(servos.map(x=>x[1]).sort(),['steer_back_left','steer_back_right','steer_front']);assert.ok(servos.every(x=>/Continuous Rotation Servo/i.test(x[0])),JSON.stringify(servos));assert.deepEqual(servos.map(x=>x[2]),['Port 0','Port 1','Port 2']);
      assert.deepEqual(analog.map(x=>x[1]).sort(),['steer_back_leftPosition','steer_back_rightPosition','steer_frontPosition']);assert.ok(analog.every(x=>/Analog Input/i.test(x[0])),JSON.stringify(analog));assert.deepEqual(analog.map(x=>[x[1],x[2]]),[['steer_frontPosition','Port 0'],['steer_back_leftPosition','Port 1'],['steer_back_rightPosition','Port 2']]);}
    // The encoder's model, for every module at once.
    await page.selectOption('#sim-drive-enc-model','rev-through-bore-abs');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors.every(s=>s.model==='rev-through-bore-abs'));
    // Unticked: position servos, no analog encoders.
    await page.click('#sim-drive-enc');await page.waitForFunction(()=>!(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors||[]).length);
    await page.waitForFunction(()=>document.querySelector('#sim-drive-parts').textContent==='3 drive motors and 3 steering servos that go to set positions.');
    assert.match(await page.textContent('#sim-drive-hint'),/a module turns only as far as its servo’s travel/);assert.equal(await page.locator('#sim-drive-enc-model-box').isHidden(),true);
    await card('coaxial-3-no-encoders');
    {const servos=await ports('servo');assert.ok(servos.length===3&&servos.every(x=>x[0]==='Servo'),JSON.stringify(servos));assert.deepEqual(await ports('analog'),[]);}
    await page.click('[data-garage="chassis"]');
    // Ctrl+Z puts them back.
    await page.locator('body').click({position:{x:5,y:5}});await page.keyboard.press('Control+z');await page.waitForFunction(()=>(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors||[]).length===3);
    await page.waitForFunction(()=>document.querySelector('#sim-drive-enc').checked);
    await page.click('#sim-drive-enc');await page.waitForFunction(()=>!(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring.sensors||[]).length);
    // Differential: two motors a module, no encoder unless ticked, and a hint about pointing the wheels straight.
    await page.selectOption('#sim-drive-type','differential');await drive('diffSwerve3');
    await page.waitForFunction(()=>document.querySelector('#sim-drive-parts').textContent==='6 drive motors.');
    assert.match(await page.textContent('#sim-drive-hint'),/point every wheel straight ahead before each run/);
    assert.deepEqual(await page.locator('#sim-drive-enc-model option').evaluateAll(l=>l.map(o=>o.value)),['rev-through-bore-abs','andymark-am5200','analog-absolute']);
    await page.click('#sim-drive-enc');await page.waitForFunction(()=>document.querySelector('#sim-drive-parts').textContent==='6 drive motors and 3 absolute encoders on analog ports.');
    assert.equal(await page.inputValue('#sim-drive-enc-model'),'rev-through-bore-abs');
    // Four differential modules: all 8 motors.
    await page.selectOption('#sim-drive-count','4');await drive('diffSwerve');
    await page.waitForFunction(()=>/uses all 8 motors FTC rule R503 allows/.test(document.querySelector('#sim-drive-hint').textContent));
    assert.equal(await page.getAttribute('#sim-drive-hint','class'),'notice warn sim-drive-hint');assert.equal((await sensors()).length,4,'the fourth module gets its encoder too');
    await card('differential-4');
    // Back to mecanum: the module encoders go.
    await page.selectOption('#sim-drive-family','mecanum');await drive('mecanum');assert.equal((await sensors()).length,0);
    // A robot saved with a motor-steered swerve, which Setup no longer offers, opens with it and shows it as saved; picking
    // Swerve turns it into the servo-steered one with as many modules.
    await page.evaluate(()=>{const k='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(k));p.robot.drivetrain='swerve3';const own=p.setups.find(s=>s.id===p.setupId);if(own)own.data.robot.drivetrain='swerve3';
      localStorage.setItem(k,JSON.stringify(p));const set=Storage.prototype.setItem;Storage.prototype.setItem=function(key,v){if(key===k)return;return set.call(this,key,v);};});
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis"]');await drive('swerve3');
    assert.match(await page.locator('#sim-drive-family option:checked').textContent(),/^Swerve · 3 modules, drive motor and steering motor each \(saved drivetrain\)$/);
    assert.equal(await page.locator('#sim-drive-family option:checked').isDisabled(),true);assert.equal(await page.locator('#sim-drive-count-box').isHidden(),true);
    // Its steering runs on what its wiring says (the servos this test left there).
    await page.waitForFunction(()=>/^3 drive motors and 3 steering (motors|servos that go to set positions)\.$/.test(document.querySelector('#sim-drive-parts').textContent));
    await page.selectOption('#sim-drive-family','swerve');await drive('kiwiSwerve');
    assert.deepEqual(errors,[]);console.log('Swerve in Setup → Mechanisms → Chassis: all passed');
  }finally{await app.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
