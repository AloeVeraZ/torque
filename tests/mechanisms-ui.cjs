'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms in the real app, on the first run's Test setup: only what a new student needs.
//  A. no log of what the CAD held, no Configure from Setup, no range test, no Actuators sections; one Feeder and one Turret card;
//  B. every device row is the same few choices in the same order, with one sensor list that starts at No sensor;
//  C. a ramp has one fold time, and a range from 0 that a negative number flips;
//  D. a ramp can run on a DC motor or a servo of three types; a turret takes a second servo and a gear train.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanisms-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-ui-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    const tile=async key=>{await page.click(`[data-garage="${key}"]`);await page.waitForTimeout(200);};
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    // What Torque worked out is not said on the card (the user found the sentences read like debug text): a Change … button shows its fields.
    const change=async key=>{const b=page.locator(`[data-worked-change="${key}"]:visible`).first();if(await b.getAttribute('aria-expanded')!=='true'){await b.click();await page.waitForTimeout(150);}};
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:900});
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size').textContent),null,{timeout:90000});
    // Mechanisms is Setup's step 2 now.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-mechanisms');await page.waitForTimeout(800);
    // A. What is gone.
    assert.deepEqual(await page.locator('.sim-mech-toolbar button').allTextContents(),['+ Add mechanism','Configure from CAD']);
    for(const gone of ['#mech-from-setup','#mech-cad-details','#mech-hub-list','#mech-motion','#mech-fly-control','.sim-mech-devices'])assert.equal(await page.locator(gone).count(),0,`${gone} is gone`);
    assert.equal(await page.locator('.sim-mech-main details:not(#mech-joints details):not(#mech-controller details)').count(),0,'nothing is folded away in a details section');
    {const text=await page.locator('.sim-mech-main').innerText();for(const gone of ['What was found','Actuators','Range of motion','Flywheel and turret on the robot','Gear ratio after the motor','Set in Setup'])assert.ok(!text.includes(gone),`no “${gone}”`);}
    // Configure from CAD says one line, and no log appears.
    await page.click('#mech-from-cad');await page.waitForFunction(()=>/From your CAD|Nothing in your CAD/.test(document.querySelector('#mech-list-status').textContent),null,{timeout:60000});assert.ok((await page.locator('#mech-list-status').textContent()).length<220,'one line');
    {const tiles=await page.locator('#mech-rail .sim-tile b').allTextContents();for(const want of ['Chassis','Feeder','Preloads','Moving parts'])assert.ok(tiles.includes(want),`${want} tile: ${tiles}`);assert.ok(tiles.some(t=>t.startsWith('Turret 1 · '))&&!tiles.includes('Turret'),`the turret is named for its shooter: ${tiles}`);
      // The turret carries its shooter: the turret is the parent tile, the shooter rides under it.
      assert.equal(await page.locator('[data-garage="turret:0"].sim-tile-parent:not(.sim-tile-sub)').count(),1,'the turret is a parent');assert.equal(await page.locator('[data-garage="shooter:0"].sim-tile-sub').count(),1,'its shooter rides under it');assert.equal(await page.locator('#setup-view .sim-tile[aria-pressed=true]').count(),1);}
    await tile('feeder');assert.equal(await page.locator('#mech-feeder').isVisible(),true,'one part at a time');assert.equal(await page.locator('#mech-drive').isVisible(),false);assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight),'one screen');await page.screenshot({path:path.join(out,'garage.png')});
    await tile('turret:0');assert.equal(await page.locator('#mech-turret').isVisible(),true);assert.match(await page.locator('#mech-gears').textContent()+await page.locator('#mech-gear-add').textContent(),/gear pair/i);await tile('moving');assert.equal(await page.locator('#mech-joints').isVisible(),true);await page.screenshot({path:path.join(out,'moving.png')});
    assert.equal(await page.locator('[data-part^="shooter"] [data-wire-row*="indexer"]').count(),0,'the feeder is not under a shooter');assert.equal(await page.locator('[data-part^="shooter"] [data-wire-row*="turretMotor"]').count(),0,'the turret is not under a shooter');
    assert.deepEqual(await page.locator('#mech-feeder .sim-wire-head b').allTextContents(),['Feeder'],'one feeder');
    // A mechanism card does what a chassis card does: outlined, its parts flash in the see-through accent and fade back to the
    // CAD's own colours, again on the next click; a press elsewhere or Escape clears it, and no material of the model changes.
    {const glow=()=>page.evaluate(()=>{const g=document.querySelector('#mech-model-preview').deckPreview.glowing();return {...g.flash,highlight:g.highlight,accent:g.colors.accent};});
      const materials=()=>page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().materials()),before=await materials();
      for(const key of ['turret:0','intake:0:1','feeder']){await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.glowing().flash.running,null,{timeout:4000});
        await page.click(`[data-garage="${key}"]`);const t0=Date.now(),f=await glow();
        assert.ok(f.on&&f.marks>0&&f.groups[0]?.length>0,`${key}: its parts flash`);assert.equal(f.color,f.accent,`${key}: in the accent`);assert.equal(f.xray,true,`${key}: seen through the model`);assert.equal(f.highlight,0,`${key}: nothing stays lit`);
        assert.equal(await page.locator(`[data-garage="${key}"][data-selected]`).count(),1,`${key}: the card is outlined`);
        await page.waitForFunction(()=>{const f=document.querySelector('#mech-model-preview').deckPreview.glowing().flash;return !f.on&&!f.running;},null,{timeout:2600});
        const end=await glow();assert.ok(Date.now()-t0<=2600,`${key}: gone in about 2 s`);assert.ok(end.log.filter(v=>v>0&&v<1).length>=3,`${key}: it fades`);assert.equal(end.marks,0);}
      await page.click('[data-garage="turret:0"]');assert.equal((await glow()).on,true,'clicked again, it flashes again');await page.keyboard.press('Escape');
      {const f=await glow();assert.ok(!f.on&&!f.running&&f.marks===0,'Escape puts it out');}assert.equal(await page.locator('#mech-rail [data-selected]').count(),0,'and the card is no longer selected');
      await page.click('[data-garage="turret:0"]');await page.click('#mech-stats h3');{const f=await glow();assert.ok(!f.on&&f.marks===0,'a press elsewhere puts it out');}
      assert.deepEqual(await materials(),before,'no flash changed a material of the model');}
    // B. Every row, the same way.
    const labels=async key=>page.locator(`[data-wire-row="${key}"] label`).evaluateAll(l=>l.map(x=>x.textContent));
    // Mechanisms says what a part is, not which product: Runs on and its sensors. Its model comes from the CAD or the robot's
    // configuration (Setup → Configure), and Powered by shows only while it shares another's motor.
    const roller=await labels('intakes.0.motor');for(const want of ['Runs on','Feedback sensor'])assert.ok(roller.includes(want),`${want} on the roller: ${roller}`);for(const gone of ['Servo type','Turns at · rpm'])assert.ok(!roller.includes(gone),`no ${gone} on the roller: ${roller}`);
    // A model Torque knows waits behind the card's Change button; only one it could not work out is asked on the card.
    {const p=await project(),shown=await page.locator('.sim-mech-main [data-wire-model]').evaluateAll(l=>l.filter(s=>!s.closest('[hidden]')).map(s=>s.dataset.wireModel));
      for(const k of shown)assert.ok(!p.robot.wiring?.devices?.[k]?.model,`${k}: a model Torque knows is not asked on the card`);
      const known=Object.entries(p.robot.wiring?.devices||{}).filter(([k,d])=>d.model&&/^(intakes|shooters)\./.test(k)).map(([k])=>k);
      for(const k of known){const s=page.locator(`.sim-mech-main [data-wire-model="${k}"]`);if(await s.count())assert.equal(await s.evaluate(x=>!!x.closest('[data-worked-fields][hidden]')),true,`${k}: its model is behind Change`);}}
    // Mechanisms lists what it runs on and what measures it; its port and name are Setup → Configure's.
    assert.ok(!roller.includes('Plugged into'),'no port here');assert.equal(await page.locator('[data-wire-row="intakes.0.motor"] [data-wire-linked]').count(),0,'nothing about linking');assert.equal(await page.locator('[data-wire-row="intakes.0.motor"] select[data-wire-port],[data-wire-row="intakes.0.motor"] select[data-wire-assign]').count(),0);
    assert.equal(await page.locator('[data-wire-row="intakes.0.motor"] code').count(),0);assert.equal(await page.locator('[data-wire-row="intakes.0.motor"] .sim-wire-explain,[data-wire-row="intakes.0.motor"] .sim-wire-why').count(),0,'no sentences');
    await tile('intake:0:1');assert.equal(await page.locator('[data-wire-row="intakes.0.motor"]').isVisible(),true,'the rollers tile shows the rollers');assert.equal(await page.locator('[data-wire-row="intakes.0.servo"]').isVisible(),false,'and not the ramp');
    // A part takes several sensors of any kind (analog, digital, I2C), each with its own port and remove button.
    const pick=()=>page.locator('[id="wire-add-intakes.0.motor"]');assert.equal(await pick().locator('option').first().textContent(),'No sensor · + Add one…');assert.ok(!/tells/i.test((await pick().locator('option').allTextContents()).join()),'the list only names sensors');
    await pick().selectOption({label:'Motor encoder'});await page.waitForTimeout(250);await pick().selectOption({label:'Digital sensor'});await page.waitForTimeout(250);
    assert.deepEqual((await project()).robot.wiring.sensors.filter(s=>s.for==='intakes.0.motor').map(s=>s.model),['motor-encoder','digital-sensor'],'two sensors on one part');
    for(let n=0;n<2;n++){await page.locator('[data-wire-row="intakes.0.motor"] [data-wire-sensor-remove]').first().click();await page.waitForTimeout(250);}assert.ok(!(await project()).robot.wiring?.sensors?.some(s=>s.for==='intakes.0.motor'),'removed');
    // More motors on the rollers: Motors − 1 +. Each one more is its own row (its port and name are Setup → Configure's).
    const rollerSteps=()=>page.locator('[data-wire-for="intakeRoller:0"] .sim-mech-count-step:visible, [data-wire-for="intake:0"] .sim-mech-count-step:visible');
    {const main=(await project()).mechanisms.intakes[0].device==='crservo'?'crservo':'motor';assert.equal(await rollerSteps().count(),1,'one stepper');assert.equal(await rollerSteps().locator('output').textContent(),'1');
      await rollerSteps().locator(`[data-intake-more-add="0:${main}"]`).click();await page.waitForTimeout(250);await rollerSteps().locator(`[data-intake-more-add="0:${main}"]`).click();await page.waitForTimeout(250);
      assert.deepEqual((await project()).mechanisms.intakes[0].more.map(x=>x.device),[main,main]);assert.equal(await page.locator('[data-wire-row="intakes.0.more1"]').count(),1);assert.equal(await rollerSteps().locator('output').textContent(),'3');
      await rollerSteps().locator('[data-intake-more-off="0:1"]').click();await page.waitForTimeout(250);assert.deepEqual((await project()).mechanisms.intakes[0].more.map(x=>x.device),[main],'one fewer takes the last');await rollerSteps().locator('[data-intake-more-off="0:0"]').click();await page.waitForTimeout(250);assert.ok(!(await project()).mechanisms.intakes[0].more);
      assert.equal(await rollerSteps().locator('button').first().isDisabled(),true,'never fewer than one');}
    assert.deepEqual(await page.locator('.sim-mech-main .sim-wire-row.red').evaluateAll(l=>l.map(x=>x.querySelector('.sim-wire-problem')?.textContent)),[],'a port left unset is not an error, and the CAD leaves no model that cannot run');
    // C. The ramp.
    const ramp=(await project()).mechanisms.intakes.findIndex(i=>i.kind==='ramp');assert.ok(ramp>=0,'the test robot has a ramp');await tile(`intake:${ramp}:0`);assert.match(await page.locator('#mech-stats').textContent(),/Ramp/);
    // What Torque worked out is not said; its fields stay put away until Change size and position.
    {const said=await page.locator(`[data-worked="intake:${ramp}"]`).innerText();assert.equal(said.trim(),'Change size and position',said);assert.doesNotMatch(await page.locator('.sim-mech-main').innerText(),/Torque worked these out|picks up from the|Its mouth is/);
      assert.equal(await page.locator(`#mech-deploy-time-${ramp}`).isVisible(),false,'no fold time to answer');assert.equal(await page.locator(`[data-part="intake:${ramp}"] [data-field="side"]`).first().isVisible(),false,'no sides to answer');}
    await change(`intake:${ramp}`);assert.equal(await page.locator(`[data-worked-change="intake:${ramp}"]:visible`).first().textContent(),'Done');
    await page.fill(`#mech-deploy-time-${ramp}`,'0.5');await page.press(`#mech-deploy-time-${ramp}`,'Tab');await page.waitForTimeout(200);{const i=(await project()).mechanisms.intakes[ramp];assert.equal(i.down,.5);assert.equal(i.up,.5,'one time, both ways');}
    const jointOf=async()=>(await project()).kinematics.joints.find(j=>j.drive?.signal==='deploy'&&j.drive.of==='intake:'+ramp);
    const before=await jointOf();await page.fill(`#mech-intake-range-${ramp}`,'75');await page.press(`#mech-intake-range-${ramp}`,'Tab');await page.waitForTimeout(400);
    if(before){const j=await jointOf();assert.equal(j.states.lowered-j.states.raised,75);assert.deepEqual(j.axis.map(x=>+x.toFixed(4)),before.axis.map(x=>+x.toFixed(4)),'the same way round');
      await page.fill(`#mech-intake-range-${ramp}`,'-75');await page.press(`#mech-intake-range-${ramp}`,'Tab');await page.waitForTimeout(400);const k=await jointOf();assert.equal(k.states.lowered-k.states.raised,75,'that way is now positive');assert.deepEqual(k.axis.map(x=>+(-x).toFixed(4)),before.axis.map(x=>+x.toFixed(4)),'the axis is flipped');assert.equal(await page.inputValue(`#mech-intake-range-${ramp}`),'75');}
    // D. What it runs on.
    const key=`intakes.${ramp}.servo`;assert.deepEqual(await page.locator(`[id="wire-type-${key}"] option`).allTextContents(),['Servo','Linear servo','Continuous servo','Motor'],'one Runs on list');assert.equal(await page.locator(`[id="wire-servo-${key}"]`).count(),0,'no Servo type of its own');
    // The ramp's servos are a count: Servos − 1 +, one more moves with the ramp's own.
    {const step=page.locator(`[data-wire-for="intakeRamp:${ramp}"] .sim-mech-count-step`);assert.equal(await step.locator('.sim-mech-label').textContent(),'Servos');const n=+await step.locator('output').textContent();
      await step.locator(`[data-intake-more-add="${ramp}:servo"]`).click();await page.waitForTimeout(250);assert.equal(+await step.locator('output').textContent(),n+1);assert.equal((await project()).mechanisms.intakes[ramp].more.filter(x=>x.device==='servo').length,n);
      await step.locator('[data-intake-more-off]').click();await page.waitForTimeout(250);assert.equal(+await step.locator('output').textContent(),n);}
    await page.selectOption(`[id="wire-type-${key}"]`,'dcmotor');await page.waitForTimeout(300);assert.equal((await project()).mechanisms.intakes[ramp].rampKind,'dcmotor');assert.equal(await page.inputValue(`[id="wire-type-${key}"]`),'dcmotor');
    await page.selectOption(`[id="wire-type-${key}"]`,{label:'Servo'});await page.waitForTimeout(300);assert.equal((await project()).mechanisms.intakes[ramp].rampKind,undefined);
    // A turret on two servos, through a gear train.
    await tile('turret:0');
    if(await page.locator('[data-turret-second="0"]').count()){await page.locator('[data-turret-second="0"]').click();await page.waitForTimeout(300);}
    {const p=await project();assert.ok(p.mechanisms.shooters[0].turretMotor2,'a second device');assert.notEqual(p.mechanisms.shooters[0].turretMotor2,p.mechanisms.shooters[0].turretMotor);}
    assert.ok(await page.locator('[data-wire-row="shooters.0.turretMotor2"]').count(),'its row');
    assert.equal((await page.locator('[data-worked="turret"]').innerText()).trim(),'Change speed and gears');assert.equal(await page.locator('[data-turret-step="0"] output').textContent(),'2','Servos − 2 +');assert.equal(await page.locator('#mech-gear-add').isVisible(),false,'the gears are put away');await change('turret');
    while(await page.locator('[data-gear-remove]').count()){await page.locator('[data-gear-remove]').first().click();await page.waitForTimeout(150);}
    await page.click('#mech-gear-add');await page.waitForTimeout(200);await page.click('#mech-gear-add');await page.waitForTimeout(200);await page.fill('#mech-gear-0-0','100');await page.press('#mech-gear-0-0','Tab');await page.waitForTimeout(150);await page.fill('#mech-gear-0-1','24');await page.press('#mech-gear-0-1','Tab');await page.waitForTimeout(150);await page.fill('#mech-gear-1-0','20');await page.press('#mech-gear-1-0','Tab');await page.waitForTimeout(150);await page.fill('#mech-gear-1-1','83');await page.press('#mech-gear-1-1','Tab');await page.waitForTimeout(250);
    assert.deepEqual((await project()).mechanisms.turret.gears,[[100,24],[20,83]]);assert.match(await page.locator('#mech-gears .hint').textContent(),/1 turns? of the/);
    await page.locator('#mech-turret').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'turret.png')});
    await page.locator('[data-turret-second-off="0"]').click();await page.waitForTimeout(250);assert.equal((await project()).mechanisms.shooters[0].turretMotor2,undefined);
    // Right-click + A sensor opens that tile and goes to its own sensor list: the ramp and the rollers share one card, and a card has no id.
    for(const [key,row] of [['intake:0:1','intakes.0.motor'],['shooter:0','shooters.0.motor'],['turret:0','shooters.0.turretMotor']]){await page.click(`[data-garage="${key}"]`,{button:'right'});await page.locator('#mech-tile-menu [data-tile-add]').filter({hasText:/^\+ A sensor$/}).click();await page.waitForTimeout(250);
      assert.deepEqual(await page.evaluate(()=>[document.activeElement?.dataset?.wireSensorAdd,document.activeElement?.getClientRects().length>0]),[row,true],`${key}: + A sensor`);assert.deepEqual(errors,[]);}
    // A number deleted from a box comes back when the box is left, since the robot keeps it.
    await tile('shooter:0');{const was=await page.inputValue('#mech-rpm');await page.fill('#mech-rpm','');await page.press('#mech-rpm','Tab');assert.equal(await page.inputValue('#mech-rpm'),was);}
    // Every number a tile runs on is an input there, and there is no tile of read-only numbers.
    assert.equal(await page.locator('#mech-stats dl').count(),0,'no read-only numbers');assert.equal(await page.locator('[data-garage="timing"]').count(),0,'their tile is gone');
    await tile('shooter:0');assert.ok(await page.locator('#mech-rpm').isVisible());
    for(const id of ['#mech-rpm','#mech-spinup','#mech-pidf-p','#mech-pidf-f'])assert.ok(await page.locator(id).isVisible(),id+' on the shooter');
    await page.fill('#mech-rpm','2500');await page.press('#mech-rpm','Tab');await page.fill('#mech-spinup','1.2');await page.press('#mech-spinup','Tab');await page.fill('#mech-pidf-p','12');await page.press('#mech-pidf-p','Tab');await page.waitForTimeout(300);
    {const p=await project();assert.equal(p.mechanisms.shooter.rpm,2500);assert.equal(p.mechanisms.shooter.spinUp,1.2);assert.deepEqual(p.mechanisms.shooter.pidf,{p:12,i:0,d:0,f:0});}
    await page.fill('#mech-pidf-p','');await page.press('#mech-pidf-p','Tab');await page.waitForTimeout(200);assert.equal((await project()).mechanisms.shooter.pidf,undefined,'empty: the SDK default');
    await tile('feeder');assert.equal((await page.locator('[data-worked="feeder"]').innerText()).trim(),'Change times');await change('feeder');for(const id of ['#mech-transfer','#mech-index'])assert.ok(await page.locator(id).isVisible(),id+' on the feeder');await page.fill('#mech-index','.5');await page.press('#mech-index','Tab');await page.waitForTimeout(200);assert.equal((await project()).mechanisms.indexer.seconds,.5);
    await page.locator('#mech-with-intake').check();await page.waitForTimeout(250);assert.equal((await project()).mechanisms.intakes[0].withFeeder,true,'the feeder and intake run as one');await page.locator('#mech-with-intake').uncheck();await page.waitForTimeout(250);assert.equal((await project()).mechanisms.intakes[0].withFeeder,undefined);
    // A flywheel on one motor or two: Flywheel motors − 1 +.
    await tile('shooter:0');{const step=page.locator('[data-flywheel-motors^="0:"]').locator('xpath=ancestor::div[contains(@class,"sim-mech-count-step")]');const was=!!(await project()).mechanisms.shooters[0].motor2;
      await page.locator(`[data-flywheel-motors="0:${was?1:2}"]`).click();await page.waitForTimeout(250);assert.equal(!!(await project()).mechanisms.shooters[0].motor2,!was);assert.equal(await step.locator('output').textContent(),was?'1':'2');
      await page.locator(`[data-flywheel-motors="0:${was?2:1}"]`).click();await page.waitForTimeout(250);assert.equal(!!(await project()).mechanisms.shooters[0].motor2,was,'and back');}
    // The rail says what each part runs on, counted: "1 servo · Axon MAX", "2 servos".
    {const lines=await page.locator('#mech-rail .sim-tile small').allTextContents();assert.ok(lines.some(l=>/^\d (motor|servo|continuous servo|linear servo)s?\b/.test(l)),`counted: ${lines}`);}
    // Each model its own picture, not one maker's for all of them.
    assert.ok(await page.evaluate(()=>window.DeckHardware.pictureTag('axon-mini')!==window.DeckHardware.pictureTag('gobilda-speed')));
    // Reset: one part, and all of them, back where the CAD has it.
    await tile('moving');await page.locator('#mech-joints .sim-joint-row').first().click();await page.waitForTimeout(200);const tryIt=page.locator('#mech-joints [data-try]').first();await tryIt.fill('40');await page.waitForTimeout(100);assert.equal(await tryIt.inputValue(),'40');await page.locator('#mech-joints [data-j="reset-one"]').click();assert.equal(+await tryIt.inputValue(),0,'that part is back');await tryIt.fill('25');await page.locator('#mech-joints [data-j="reset"]').click();assert.equal(+await tryIt.inputValue(),0,'all are back');await page.locator('#mech-joints .sim-joint-row').first().click();
    // The keyboard walks the tiles, and the choice moves with it.
    await page.locator('[data-garage="chassis"]').focus();await page.keyboard.press('ArrowDown');await page.waitForTimeout(250);{const k=await page.evaluate(()=>document.activeElement?.dataset?.garage);assert.ok(k&&k!=='chassis','the next tile has focus: '+k);assert.equal(await page.locator(`[data-garage="${k}"]`).getAttribute('aria-pressed'),'true','and is chosen');}await page.keyboard.press('Home');await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>document.activeElement?.dataset?.garage),'chassis');
    // A number says what it is and how to measure it, and closes again.
    const help=page.locator('[data-help="sim-rpm"]');await help.click();await page.waitForTimeout(100);assert.match(await page.locator('#sim-drive-settings .sim-help').textContent(),/Measure it:/);assert.equal(await help.getAttribute('aria-expanded'),'true');assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight),'help stays on one screen');await help.click();assert.equal(await page.locator('#sim-drive-settings .sim-help').count(),0);
    // + Add to Chassis: a Pinpoint joins Chassis as a part of its own, the same setting as Robot controller's.
    await tile('chassis');assert.equal(await page.locator('#mech-drive-ports').isVisible(),false,'Chassis is the drivetrain and its numbers only');
    await page.click('[data-garage-add="chassis"]');await page.waitForSelector('#mech-add-chassis[open] [data-add-kind="odometry"]');assert.deepEqual(await page.locator('#mech-add-chassis [data-add-kind]').evaluateAll(l=>l.map(b=>b.dataset.addKind)).then(k=>k.slice(0,3)),['expansionHub','servoHub','odometry'],'the robot controller is always there, so the other hubs first, then odometry');assert.equal(await page.locator('#mech-add-chassis [data-add-odometry-cards]').isVisible(),false,'first, what kind');
    await page.click('#mech-add-chassis [data-add-kind="odometry"]');await page.waitForSelector('#mech-add-chassis [data-add-odometry-cards] [data-sensor-card]');assert.equal(await page.locator('#mech-add-chassis [data-sensor-card="encoders"]').isVisible(),false,'the drive encoders are each wheel’s tick');await page.screenshot({path:path.join(out,'add-chassis.png')});
    if((await project()).sensors.localization!=='fused')await page.click('#mech-add-chassis [data-sensor-card="fused"]');await page.click('#mech-add-chassis [data-dialog-done]');assert.equal(await page.locator('#mech-add-chassis').getAttribute('open'),null);await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization==='fused');
    // The Pinpoint opens, or its pod 1 when Torque waits for it to be clicked on the model; its two pods are items under it.
    await page.waitForSelector('[data-garage^="chassis:pinpoint"][aria-pressed="true"]');assert.equal(await page.locator('[data-module^="pinpoint"]:visible').count(),1,'the Pinpoint or its pod 1 opens');
    assert.deepEqual(await page.$$eval('#mech-rail [data-garage^="chassis:pinpoint"]',l=>l.map(b=>b.dataset.garage)),['chassis:pinpoint','chassis:pinpoint:x','chassis:pinpoint:y'],'with its two wheels under it');
    assert.equal(await page.inputValue('#sim-localization'),'fused','the same setting');assert.equal(await page.locator('#mech-controller #sim-ctl-sensors').count(),1,'its section went back under Chassis → Robot controller');await page.keyboard.press('Escape');
    // The wheels come first, then the robot controller, and odometry last; right-click Delete takes the Pinpoint off again, not the chassis.
    {const kids=await page.locator('#mech-rail [data-garage^="chassis:"]').evaluateAll(l=>l.map(b=>b.dataset.garage)),at=kids.indexOf('chassis:controller');assert.ok(at>0&&kids.slice(0,at).every(k=>!/^chassis:(pinpoint|otos|pod:)/.test(k)),`the wheels, then the robot controller: ${kids}`);assert.ok(/^chassis:(pinpoint|otos|pod:)/.test(kids[kids.length-1]),'odometry last');}
    await page.click('[data-garage="chassis"]',{button:'right'});assert.equal(await page.locator('#mech-tile-menu [data-tile-act=delete]').isDisabled(),true,'the chassis stays');await page.keyboard.press('Escape');
    await page.click('[data-garage="chassis:pinpoint"]',{button:'right'});await page.click('#mech-tile-menu [data-tile-act=delete]');await page.waitForTimeout(300);
    // Without odometry the wheels' Encoder ticks decide: the Test setup ticks none, so the robot drives its route by time.
    {const p=await project();assert.ok(!p.robot.wiring.sensors.some(s=>s.model==='motor-encoder'&&s.for.startsWith('robot.')),'no drive motor has its Encoder ticked');assert.equal(p.sensors.localization,'gyro','the Pinpoint is off');}
    assert.match(await page.locator('[data-wheels-said]').first().textContent(),/^Odometry removed\. A drive motor has no encoder, so the robot drives its route by time/,'and it says the robot now drives by time');assert.equal(await page.locator('[data-garage="chassis:pinpoint"]').count(),0);
    // + Add to a mechanism: a claw added to a lift rides on it, and sits under it in the rail.
    // + Add mechanism is a pop-up library: a category, optionally one company, then a card with its store photo.
    // Torque is chassis only for now (DeckMechanismTypes.CHASSIS_ONLY); the add flow is still tested with it switched off.
    await page.evaluate(()=>{window.DeckMechanismTypes.CHASSIS_ONLY=false;});
    await page.click('#mech-add');await page.waitForSelector('#mech-add-dialog[open] .sim-mech-cat');assert.equal(await page.locator('#mech-picker [data-m="add"][data-v="cat:gb-viper-2s-336"]').isVisible(),false,'one category at a time');
    await page.click('#mech-picker button[data-pick-cat="lift"]');assert.equal(await page.locator('#mech-picker [data-m="add"][data-v="cat:gb-viper-2s-336"] .sim-mech-type-art').locator('svg,img').count(),1,'a picture on each card: a drawing, or its real photo once fetched');
    await page.fill('#mech-picker [data-types-search]','claw');assert.equal(await page.locator('#mech-picker [data-m="add"][data-v="cat:tx-gripper"]').isVisible(),true,'search looks in every category');await page.fill('#mech-picker [data-types-search]','');
    await page.click('#mech-picker [data-m="add"][data-v="cat:gb-viper-2s-336"]');await page.waitForTimeout(300);assert.equal(await page.locator('#mech-add-dialog').getAttribute('open'),null,'it closes once picked');
    const lift=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).kinematics.joints.find(j=>j.kind==='lift')?.id);assert.ok(lift,'a lift');
    await tile('kin:'+lift);await page.click(`[data-garage-add="kin:${lift}"]`);await page.waitForSelector(`#mech-picker [data-adding-to="${lift}"]`);
    await page.click('#mech-picker button[data-pick-cat="intake"]');await page.click('#mech-picker [data-m="add"][data-v="cat:tx-gripper"]');await page.waitForTimeout(300);
    {const j=(await project()).kinematics.joints.find(x=>x.kind==='claw');assert.equal(j?.parent,lift,'the claw rides on the lift');
      assert.equal(await page.getAttribute(`[data-garage="kin:${j.id}"]`,'class'),'sim-tile sim-tile-sub','under the lift in the rail');}
    {const id=(await project()).kinematics.joints.find(x=>x.kind==='claw').id;await page.click(`[data-garage="kin:${id}"]`,{button:'right'});await page.click('#mech-tile-menu [data-tile-act=delete]');await page.waitForTimeout(400);
      assert.ok(!(await project()).kinematics.joints.some(x=>x.id===id),'right-click Delete takes the claw off');}
    // Right-click Rename names any tile; a CAD mechanism takes the name itself. Right-click Add puts another motor on the lift.
    {const menu=async k=>{await page.click(`[data-garage="${k}"]`,{button:'right'});await page.waitForSelector('#mech-tile-menu:not([hidden])');};
      await menu('kin:'+lift);await page.click('#mech-tile-menu [data-tile-act=rename]');await page.fill('#mech-tile-name','Main slide');await page.press('#mech-tile-name','Enter');await page.waitForTimeout(400);
      assert.equal((await project()).kinematics.joints.find(j=>j.id===lift).name,'Main slide');assert.equal(await page.textContent(`[data-garage="kin:${lift}"] b`),'Main slide');
      await menu('chassis');await page.click('#mech-tile-menu [data-tile-act=rename]');await page.fill('#mech-tile-name','Swerve base');await page.press('#mech-tile-name','Enter');await page.waitForTimeout(300);assert.equal(await page.textContent('[data-garage="chassis"] b'),'Swerve base');
      for(let n=0;n<2;n++){await menu('kin:'+lift);await page.click('#mech-tile-menu button:has-text("Another motor")');await page.waitForTimeout(300);}
      const a=(await project()).kinematics.actuators.find(x=>x.joint===lift);assert.ok(a.device2&&a.more?.length===1,'a second and a third motor');
      }
    // Right-click Delete on a part takes what rides on it. A shooter on a turret comes off and leaves the turret, which takes
    // a shooter again from right-click Add; the feeder comes off every shooter; the turret goes with its shooter.
    {const menu=async k=>{await page.click(`[data-garage="${k}"]`,{button:'right'});await page.waitForSelector('#mech-tile-menu:not([hidden])');},del=async k=>{await menu(k);assert.equal(await page.locator('#mech-tile-menu [data-tile-act=delete]').isDisabled(),false,k+' can be deleted');await page.click('#mech-tile-menu [data-tile-act=delete]');await page.waitForTimeout(400);},keys=()=>page.locator('#mech-rail [data-garage]').evaluateAll(l=>l.map(b=>b.dataset.garage));
      const had=(await project()).mechanisms.shooters.length;assert.ok((await keys()).includes('shooter:0')&&(await keys()).includes('turret:0'),'a turret with its shooter');
      await del('shooter:0');{const k=await keys();assert.ok(!k.includes('shooter:0'),'the shooter is gone');assert.ok(k.includes('turret:0'),'the turret stays');assert.equal((await project()).mechanisms.shooters[0].flywheel,false);}
      await menu('turret:0');await page.click('#mech-tile-menu button:has-text("A shooter on it")');await page.waitForTimeout(400);assert.ok((await keys()).includes('shooter:0'),'a shooter on the turret again');
      await del('feeder');assert.ok(!(await keys()).includes('feeder'),'the feeder is gone');assert.ok((await project()).mechanisms.shooters.every(s=>s.feeder===false));
      await menu('turret:0');await page.click('#mech-tile-menu button:has-text("A feeder")');await page.waitForTimeout(400);assert.ok((await keys()).includes('feeder'),'the feeder is back');
      const carried=await page.evaluate(()=>document.querySelectorAll('#mech-rail [data-garage^="shooter:"].sim-tile-sub').length);
      await del('turret:0');{const k=await keys();assert.ok(!k.includes('turret:0')&&(await project()).mechanisms.shooters.length===had-carried,'the turret and the shooters on it are gone');}}
    // A vendor's kit: goBILDA's 2-stage Viper-Slide, with goBILDA's travel, pulley and motor already in.
    await page.click('#mech-add');await page.waitForSelector('#mech-add-dialog[open] .sim-mech-cat');await page.click('#mech-picker button[data-pick-cat="lift"]');await page.click('#mech-picker button[data-pick-src="gobilda"]');
    assert.equal(await page.locator('#mech-picker [data-v="lift"]').isVisible(),false,'only goBILDA now');await page.screenshot({path:path.join(out,'add-vendor.png')});
    await page.click('#mech-picker [data-v="cat:gb-viper-2s-336"]');await page.waitForTimeout(300);
    {const p=await project(),j=p.kinematics.joints.find(x=>x.product?.sku==='3210-0003-0002');assert.ok(j,'the Viper-Slide, saying what it is');assert.equal(j.upper,19.213);const a=p.kinematics.actuators.find(x=>x.joint===j.id);assert.equal(a.model,'gobilda-5203-435');
      await tile('kin:'+j.id);assert.match(await page.textContent(`[data-mech="${j.id}"] [data-product]`),/goBILDA.*3210-0003-0002/);}
    // A new intake added from a robot with a CAD is found in it at once, with no question answered: its side, box and parts.
    {const before=(await project()).mechanisms.intakes,ramp=before.findIndex(i=>i.kind==='ramp');await tile(`intake:${ramp}:0`);await page.click('[data-hero-remove]');await page.waitForTimeout(400);
      assert.equal((await project()).mechanisms.intakes.length,before.length-1,'the ramp is gone');
      await page.click('#mech-add');await page.waitForSelector('#mech-add-dialog[open] .sim-mech-cat');await page.click('#mech-picker button[data-pick-cat="game"]');await page.click('#mech-picker [data-v="game:intake:ramp"]');await page.waitForTimeout(800);
      const now=(await project()).mechanisms.intakes,added=now.at(-1),was=before[ramp];
      assert.deepEqual([added.kind,added.sides,added.parts],[was.kind,was.sides,was.parts],'the same intake, found in the CAD');for(const k of ['reach','width','height'])assert.ok(Number.isFinite(added[k]),k);
      assert.equal(await page.locator('#mech-list-status').textContent(),'Matched to CAD.');
      assert.match((await page.locator(`[data-worked="intake:${now.length-1}"]`).innerText()).trim(),/^(Change size and position|Done)$/);}
    // Everything a student reads is readable, light and dark.
    const contrast=()=>page.evaluate(()=>{const rgb=v=>{const m=v.match(/[\d.]+/g).map(Number);return m;},lum=([r,g,b])=>{const f=x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4;};return .2126*f(r)+.7152*f(g)+.0722*f(b);},back=e=>{for(let n=e;n;n=n.parentElement){const c=rgb(getComputedStyle(n).backgroundColor);if(c.length<4||c[3]>.9)return c;}return [255,255,255];};
      return [...document.querySelectorAll('.sim-tile b,.sim-tile small,.sim-hero-text h3,.sim-hero-text p,.sim-stats dt,.sim-stats dd,#mech-drive label,#mech-drive .hint')].filter(e=>e.offsetParent&&e.textContent.trim()).map(e=>{const a=lum(rgb(getComputedStyle(e).color)),b=lum(back(e));return [e.className||e.tagName,e.textContent.trim().slice(0,24),+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)];}).filter(x=>x[2]<4.5);});
    for(const theme of ['dark','light']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await tile('chassis');await page.waitForTimeout(150);assert.deepEqual(await contrast(),[],'contrast in '+theme);await page.screenshot({path:path.join(out,`chassis-${theme}.png`)});}
    assert.deepEqual(errors,[]);console.log('Mechanisms: all passed');
  }finally{await app.close().catch(()=>{});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,1500));process.exit(1);});
