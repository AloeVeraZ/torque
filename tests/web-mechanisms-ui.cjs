'use strict';
// On the website a student adds mechanisms as on desktop: on the Starter demo + Add mechanism makes a copy and opens the
// picker there; on a robot of their own mechanisms are added, renamed, removed and undone, Hubs and Configure work with no
// Control Hub, and a robot folder in this browser keeps them after a reload. Chassis still switches Mecanum and Swerve.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.resolve(__dirname,'../test-results/web-mechanisms');
fs.mkdirSync(out,{recursive:true});

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  let browser,page;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    const executable=process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'};
    browser=await chromium.launch({...executable,headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    const errors=[];
    async function open(session){
      const ctx=await browser.newContext({viewport:{width:1278,height:767}});
      await isolate(ctx,url);
      page=await ctx.newPage();page.setDefaultTimeout(15000);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(url);
      if(session==='opt-out'){await page.click('#web-opt-out');await page.click('#web-opt-confirm');}
      else await page.click('#web-browser-store');
      await page.click('#robot-setup-tab');
      await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo'}).waitFor();
      await page.click('#sim-setup-step-mechanisms');
      return ctx;
    }
    const shot=name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    const project=()=>page.evaluate(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')));
    const joints=async()=>(await project()).kinematics.joints.map(j=>j.id);
    const picker=()=>page.locator('#mech-picker');
    async function add(words,value){
      if(!await picker().isVisible())await page.click('#mech-add');
      await picker().locator('[data-types-search]').fill(words);
      await picker().locator(`[data-m=add][data-v="${value}"]`).click();
      await picker().waitFor({state:'hidden'});
      // Robot undo takes one step per pause; a student does not add two parts within a second.
      await page.waitForTimeout(1100);
    }

    // Opt out: the demo's + Add mechanism lands in a copy with the picker open.
    await open('opt-out');
    assert.equal(await page.locator('#mech-add').isDisabled(),false);
    await page.click('#mech-add');
    await picker().locator('[data-types-search]').waitFor();
    await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo copy'}).waitFor();
    assert.equal(await picker().locator('[data-chassis-only],[aria-disabled=true]').count(),0);
    await add('viper','cat:gb-viper-2s-336');
    await add('arm','arm');
    await add('claw','cat:tx-gripper');
    assert.deepEqual(await joints(),['lift','arm','claw']);
    await shot('added');

    // Rename, then remove and undo.
    await page.click('#mech-rail [data-garage="kin:lift"]');
    const lift=page.locator('[data-mech="lift"]');
    await lift.locator('[data-worked-change]').click();
    await lift.locator('[data-m-f=name]').fill('Main lift');await lift.locator('[data-m-f=name]').press('Enter');
    await page.waitForFunction(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).kinematics.joints[0].name==='Main lift');
    await page.waitForTimeout(1100);
    await page.click('#mech-rail [data-garage="kin:arm"]');
    await page.locator('[data-mech="arm"] [data-m=remove]').click();
    await page.waitForFunction(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).kinematics.joints.length===2);
    await page.waitForTimeout(1100);
    await page.locator('#sim-setup-step-mechanisms').focus();
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForFunction(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).kinematics.joints.length===3);
    assert.deepEqual(await joints(),['lift','arm','claw']);

    // Hubs: an Expansion Hub is added with no Control Hub; Configure opens on the simulated hubs.
    await page.locator('[data-flow=setup]').first().click();
    await page.click('#rs-wire-more-expansion');
    await page.locator('#rs-hubs .rs-hub-list').filter({hasText:'Expansion Hub'}).waitFor();
    await page.locator('[data-flow=configure]').first().click();
    await page.getByText('Expansion Hub 2').first().waitFor();
    await shot('configure');
    await page.context().close();

    // A robot folder in this browser keeps the mechanisms after a reload.
    await open('library');
    // Both presses land before the browser finishes creating the demo copy.
    await page.locator('#mech-add').evaluate(b=>{b.click();b.click();});
    await picker().locator('[data-types-search]').waitFor();
    assert.equal((await project()).setups.filter(s=>s.name.startsWith('Starter Mecanum demo copy')).length,1);
    await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo copy'}).waitFor();
    await add('viper','cat:gb-viper-2s-336');
    await page.waitForTimeout(1500);
    await page.reload();
    if(await page.locator('#web-continue').isVisible().catch(()=>false))await page.click('#web-continue');
    await page.click('#robot-setup-tab');
    await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo copy'}).waitFor();
    await page.click('#sim-setup-step-mechanisms');
    await page.locator('#mech-rail [data-garage="kin:lift"]').waitFor();
    assert.deepEqual(await joints(),['lift']);

    // Chassis switches between Mecanum and Swerve on the copy.
    const family=page.locator('#sim-drive-family');
    await page.click('#mech-rail [data-garage=chassis]');
    for(const value of ['swerve','mecanum']){
      await family.selectOption(value);
      await page.waitForFunction(expected=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).robot.drivetrain===expected,
        value==='swerve'?'coaxSwerve':'mecanum');
    }

    // A value typed on a card is saved by the press on the next control, and that press still lands.
    const type=async text=>{await page.keyboard.press('ControlOrMeta+a');await page.keyboard.type(text);};
    const focused=()=>page.evaluate(()=>document.activeElement.getAttribute('aria-label')||document.activeElement.id);
    const states=async()=>(await project()).kinematics.joints.find(j=>j.id==='arm').states;
    await add('arm','arm');
    const card=page.locator('[data-mech="arm"]'),names=card.locator('[data-m-state-name]'),values=card.locator('[data-m-state-value]');
    await card.locator('[data-worked-change]').click();
    await names.nth(0).click();await type('home');await page.keyboard.press('Enter');
    await values.nth(0).click();await type('20');await values.nth(1).click();await type('45');
    await card.locator('[data-m=state]').click();
    assert.deepEqual(await states(),{home:20,up:45,'position 3':0});
    await names.nth(0).click();await type('base');await page.keyboard.press('Tab');
    assert.match(await focused(),/^base, degrees/);
    await page.keyboard.type('33');await page.keyboard.press('Enter');
    assert.equal((await states()).base,33);
    // A redraw while a name is being typed keeps the text and the caret.
    const name=card.locator('[data-m-f=name]');
    await name.click();await type('My arm');await page.keyboard.press('ArrowLeft');
    await values.nth(1).evaluate(box=>{box.value='50';box.dispatchEvent(new Event('change',{bubbles:true}));});
    await page.keyboard.type('X');assert.equal(await name.inputValue(),'My arXm');assert.equal((await states()).up,50);
    await page.click('#mech-rail [data-garage="kin:lift"]');
    await page.locator('[data-mech="lift"]').waitFor();
    await page.click('#mech-rail [data-garage="kin:arm"]');
    const pause=()=>page.waitForTimeout(1100),undo=async()=>{await page.keyboard.press('ControlOrMeta+z');await page.waitForTimeout(400);};
    await pause();
    // Another kind shows at once, and its list keeps the focus.
    await card.locator('[data-m-f=kind]').focus();await card.locator('[data-m-f=kind]').selectOption('claw');
    assert.deepEqual(await names.evaluateAll(x=>x.map(e=>e.value)),['open','closed']);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.mF),'kind');
    // Undo works with the focus still on the list or tick box just used, and both show what the robot has again.
    await pause();await undo();
    assert.equal(await card.locator('[data-m-f=kind]').inputValue(),'arm');assert.equal((await states()).up,50);
    const reversed=async()=>!!(await project()).kinematics.actuators.find(a=>a.joint==='arm').reversed,turns=card.locator('[data-m-f=reversed]');
    await pause();await turns.click();assert.equal(await reversed(),true);
    await pause();await undo();
    assert.deepEqual([await reversed(),await turns.isChecked()],[false,false]);

    // The game's intakes: the next box, its slider, the ? between two boxes and a side.
    await add('sweeper','game:intake:sweeper');
    await page.locator('#mech-rail [data-garage^="intake:0"]').first().click();
    await page.click('[data-worked-change="intake:0"]');
    const reach=page.locator('#mech-intake-reach-0'),height=page.locator('#mech-intake-height-0');
    await reach.click();await type('3');await page.keyboard.press('Tab');
    assert.match(await focused(),/^What is this\? Mouth width/);
    await height.click();await type('6');await page.click('#mech-intakes [data-value=left]');
    let intake=(await project()).mechanisms.intakes[0];
    assert.deepEqual([intake.reach,intake.height,intake.sides],[3,6,['front','left']]);
    assert.equal(await page.locator('#mech-intake-height-0-slider').inputValue(),'6');
    await reach.click();await type('99');await page.keyboard.press('Enter');
    assert.equal(await reach.inputValue(),'18','a number past the limit shows the one the robot took');
    await reach.click();await type('4');await page.click('#mech-intakes [data-intake-more-add]');
    intake=(await project()).mechanisms.intakes[0];assert.deepEqual([intake.reach,intake.more?.length],[4,1]);

    // A CAD that is ready after another robot was opened changes neither robot.
    const newRobot=async text=>{await page.click('#sim-setup-new');await page.getByLabel('Setup name',{exact:true}).fill(text);await page.keyboard.press('Enter');await page.locator('#sim-setup strong').filter({hasText:text}).waitFor();};
    await newRobot('Beta');await newRobot('Alpha');
    await page.evaluate(()=>{const simFile=window.deck.simFile;window.deck.simFile=async(op,...a)=>{if(op==='model-save')await new Promise(done=>{window.releaseCad=done;});return simFile(op,...a);};});
    await page.click('#sim-setup-step-robot');
    const choose=async file=>{const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.click('#sim-model-open')]);
      await chooser.setFiles({name:file,mimeType:'model/stl',buffer:Buffer.from('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 300 0 0\nvertex 0 300 200\nendloop\nendfacet\nendsolid a\n')});};
    await choose('Alpha.stl');
    await page.click('#sim-start-yes');await page.waitForFunction(()=>window.releaseCad);
    await page.click('#sim-setup');await page.locator('#sim-setup-list').getByText('Beta',{exact:true}).click();
    await page.locator('#sim-setup strong').filter({hasText:'Beta'}).waitFor();
    await page.evaluate(()=>window.releaseCad());
    await page.locator('#start-status').filter({hasText:'Another robot was opened, so Alpha.stl was not imported. Open “Alpha” and import it again.'}).waitFor({state:'attached'});
    const unchanged=async()=>{const p=await project();assert.equal(p.setupName,'Beta');assert.ok(!p.model);assert.ok(p.setups.every(s=>!/^Alpha/.test(s.data.model?.name)));};
    await unchanged();
    // Nor does one whose question is answered after Torque opened another robot by itself (its Control Hub was plugged in).
    const pick=text=>page.evaluate(name=>{document.querySelector('#sim-setup').click();[...document.querySelectorAll('#sim-setup-list [data-setup-id]')].find(b=>b.textContent.includes(name)).click();},text);
    await pick('Alpha');await page.locator('#sim-setup strong').filter({hasText:'Alpha'}).waitFor();
    await page.click('#sim-setup-step-robot');await choose('Alpha 2.stl');await page.locator('#sim-start-yes').waitFor();
    await pick('Beta');await page.locator('#sim-setup strong').filter({hasText:'Beta'}).waitFor();
    await page.click('#sim-start-yes');
    await page.locator('#start-status').filter({hasText:'Another robot was opened, so Alpha 2.stl was not imported. Open “Alpha” and import it again.'}).waitFor({state:'attached'});
    await unchanged();
    // With Alpha left open its CAD goes in. In Moving parts, a list whose first choice stands for nothing goes back to it on undo.
    await pick('Alpha');await page.locator('#sim-setup strong').filter({hasText:'Alpha'}).waitFor();
    await page.click('#sim-setup-step-robot');await page.evaluate(()=>{window.releaseCad=null;});await choose('Alpha.stl');
    await page.click('#sim-start-yes');await page.waitForFunction(()=>window.releaseCad);await page.evaluate(()=>window.releaseCad());
    await page.waitForFunction(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).model?.name==='Alpha.stl');
    await page.click('#sim-setup-step-mechanisms');await add('arm','arm');await add('lift','lift');
    await page.click('#mech-rail [data-garage="kin:arm"]');await page.locator('[data-mech="arm"] [data-m=show]').click();
    await page.click('#mech-rail [data-garage=moving]');
    const part=page.locator('#mech-joints [data-id="arm"]'),rides=part.locator('[data-f=parent]'),parent=async()=>(await project()).kinematics.joints.find(j=>j.id==='arm').parent??null;
    if(!await rides.isVisible())await part.locator('[data-more^="joint:"]>summary').click();
    await pause();await rides.selectOption('lift');assert.equal(await parent(),'lift');
    await pause();await undo();
    assert.deepEqual([await parent(),await rides.inputValue()],[null,'']);
    assert.deepEqual(errors,[]);
    console.log('PASS: mechanisms are added on a demo copy, renamed, removed, undone, wired to hubs and kept after a reload; what is typed on a card and the press after it both count; a late CAD changes no other robot.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
