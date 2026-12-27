'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-setup-measurements-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[path.join(__dirname,'..')],
    env:env({DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:dir})});
  try{
    const page=await app.firstWindow(),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup');await page.click('.sim-setup-option[data-setup-id="preset:startermecanum"]');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');
    await page.click('#sim-setup-step-robot');
    const width=page.locator('#sim-width'),control=page.getByRole('group',{name:'Robot controller'});
    const hub=control.getByRole('button',{name:'Control Hub',exact:true}),motion=control.getByRole('button',{name:'MotionModule',exact:true});
    const next=page.locator('[data-setup-page="robot"] [data-setup-go="mechanisms"]');
    const checkStep=async(step,status,token)=>{
      const button=page.locator('#sim-setup-step-'+step);
      await button.hover();
      await page.locator(`#sim-setup-step-${step}[data-state="${status}"]`).waitFor();
      const {number,label,edge,expected,indicator}=await button.evaluate(async(b,token)=>{
        await Promise.allSettled(b.getAnimations().map(a=>a.finished));
        const probe=document.createElement('span');probe.style.color='var('+token+')';b.append(probe);
        const expected=getComputedStyle(probe).color;probe.remove();
        return {number:getComputedStyle(b.querySelector('.flow-num')).color,label:getComputedStyle(b).color,
          edge:getComputedStyle(b).borderTopColor,expected,indicator:getComputedStyle(b,'::after').content};
      },token);
      assert.equal(edge,expected);assert.equal(number,label);assert.notEqual(label,expected);
      assert.ok(indicator.includes(status==='incomplete'?'×':'!'));
      assert.ok(await button.getAttribute('aria-description'));
      if(process.env.DECK_STEP_SHOTS)await page.screenshot({path:path.join(process.env.DECK_STEP_SHOTS,step+'-'+status+'.png')});
    };
    const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    assert.equal(await hub.getAttribute('aria-pressed'),'true');
    for(const key of ['length','width','height','mass'])assert.ok(await page.locator('#sim-'+key).isEditable());
    await width.fill('0');await width.blur();
    await checkStep('robot','incomplete','--bad');
    assert.equal(await next.isEnabled(),true,'Setup remains navigable with invalid measurements');
    assert.equal(await page.locator('#sim-tab-plan').isDisabled(),true,'invalid measurements still prevent planning');
    await width.fill('20.125');await width.blur();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.width===20.125);
    await next.click();await page.locator('[data-setup-page="mechanisms"]').waitFor();
    await page.click('#sim-setup-step-robot');
    assert.equal(await width.inputValue(),'20.125');
    await motion.click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).controller==='motionmodule');
    const copy=await stored();assert.notEqual(copy.setupId,'preset:startermecanum');
    assert.equal(copy.robot.width,20.125);
    assert.equal(copy.setups.find(r=>r.id==='preset:startermecanum').data.controller,'ftc');
    await page.reload();await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');
    assert.equal(await motion.getAttribute('aria-pressed'),'true');assert.equal(await width.inputValue(),'20.125');
    await hub.click();assert.equal((await stored()).controller,'ftc');
    assert.ok(await width.isEditable());

    await page.evaluate(()=>document.querySelector('#sim-setup-new').click());
    await page.waitForFunction(()=>!JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robotPreset);
    await page.getByRole('textbox',{name:'Setup name'}).waitFor();await page.keyboard.press('Escape');
    await page.click('#sim-setup-step-robot');
    for(const name of ['length','width','height','mass'])assert.equal(await page.locator(`#sim-${name}`).isVisible(),true);
    const useMeasurements=page.locator('#sim-use-measurements');
    await width.fill('0');await width.blur();
    assert.equal(await useMeasurements.isDisabled(),true);
    await checkStep('robot','incomplete','--bad');
    await width.fill('20');await width.blur();
    await useMeasurements.click();
    assert.equal(await useMeasurements.isVisible(),false);
    await page.waitForFunction(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return !p.needsCad&&p.robot.width===20&&!p.model;});
    await next.click();
    await checkStep('mechanisms','attention','--warn-fill');
    assert.match(await page.locator('#sim-setup-step-mechanisms').getAttribute('title'),/offsets/);
    const rpm=page.locator('#sim-rpm'),original=await rpm.inputValue();
    const startPlanning=page.locator('[data-setup-page="mechanisms"] .sim-setup-nav .primary');
    await rpm.fill('');
    await checkStep('mechanisms','incomplete','--bad');
    assert.ok(await startPlanning.isDisabled());
    await rpm.fill(original);await rpm.blur();
    await checkStep('mechanisms','attention','--warn-fill');
    await startPlanning.click();
    const planning=page.locator('.sim-tabs [data-tab="plan"]');
    await planning.waitFor();
    assert.equal(await planning.isEnabled(),true);
    assert.deepEqual(errors,[]);
    console.log('Controller switching, measurements, persistence, step warnings and planning without CAD passed.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
