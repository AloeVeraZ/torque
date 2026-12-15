'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');

(async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-field-guide-')),root=path.join(__dirname,'..');
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:dir})});
  try{
    const page=await app.firstWindow(),errors=[];
    page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
    await page.setViewportSize({width:1280,height:800});
    const guide=page.locator('[data-fc-guide]'),pane=page.locator('#cal-fieldcam');
    const nav=page.locator('#cal-line-nav'),section=id=>nav.locator(`[data-line-view=${id}]`);
    const check=page.getByRole('heading',{name:'Field tuning',exact:true});
    const snapshot=()=>page.evaluate(()=>{
      const selectors=['#cal-line-nav','#cal-gate','#cal-reconnect','#cal-gate-sim'];
      const controls=selectors.map(selector=>document.querySelector(selector));
      const parent=controls.map(el=>el.parentElement);
      window.fieldHeaderFixture??={controls,parent};
      const same=controls.every((el,i)=>el===window.fieldHeaderFixture.controls[i]&&parent[i]===window.fieldHeaderFixture.parent[i]);
      const origin=document.querySelector('.cal-page').getBoundingClientRect();
      const positions=controls.map(el=>{const rect=el.getBoundingClientRect();return [rect.left-origin.left,rect.top-origin.top,rect.width,rect.height].map(Math.round);});
      const content=document.querySelector('#cal-field-content');
      const above=controls.every(el=>!content.contains(el)&&el.getBoundingClientRect().bottom<=content.getBoundingClientRect().top+1);
      return {same,above,positions};
    });
    const shot=async name=>{
      if(!process.env.DECK_FIELD_GUIDE_SHOTS)return;
      await page.screenshot({path:path.join(process.env.DECK_FIELD_GUIDE_SHOTS,`torque-field-after-${name}.png`)});
    };
    const ready=async(reload=false)=>{
      if(reload)await page.reload();
      await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
      await page.evaluate(()=>window.deck.page('calibrate'));
      await page.locator('[data-cal-top=fieldcam]').click();
    };
    const step=async(number,label)=>{
      await guide.filter({hasText:`Step ${number} of 4 · ${label}`}).waitFor();
      assert.equal(await check.isVisible(),false);
    };
    await ready();
    await step(1,'Choose a camera');
    assert.deepEqual(await page.locator('#calibrate-view nav.cal-flow [role=tab]:visible').allTextContents(),['Robot','Field']);
    assert.match(await page.locator('#cal-gate').textContent(),/set up the field camera and simulate a check now/);
    assert.equal(await page.locator('[data-fc-nav-slot]').count(),0);
    assert.equal(await pane.locator('[data-fc-fallback]:visible').count(),0,'embedded Field uses its single header navigation');
    assert.ok(await pane.locator('[data-fc-stage]').isVisible());
    assert.deepEqual(await nav.locator('[data-line-view]').evaluateAll(items=>items.map(el=>[el.dataset.lineView,el.textContent])),[['tags','Camera and AprilTags'],['setup','Setup']]);
    const menu=await nav.locator('[data-line-view]').evaluateAll(items=>items.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y};}));
    assert.ok(menu.every((item,i)=>Math.abs(item.y-menu[0].y)<2&&(!i||item.x>menu[i-1].x)),'Field sections share one horizontal row');
    const shared=await snapshot();
    assert.ok(shared.above,'navigation and connection controls sit above the scrollable Field content');
    assert.ok(shared.positions.every(([, ,w,h])=>w>0&&h>0),'menu, notice and both connection buttons are visible');
    const stationary=async()=>assert.deepEqual(await snapshot(),shared,'navigation and connection controls keep their identity, parents and position');
    const keyboardSelect=async id=>{
      const button=section(id);await button.focus();await page.keyboard.press('Enter');
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.ok(await button.evaluate(el=>el.ownerDocument.activeElement===el),'keyboard activation keeps focus in the menu');
    };
    await shot('setup');
    await keyboardSelect('tags');await check.waitFor();await stationary();await shot('check');
    const simulate=page.locator('[data-lane-act=simulate]'),start=page.locator('[data-lane-act=start]');
    assert.equal(await start.textContent(),'Run field tuning');
    assert.ok(await simulate.isEnabled(),'the field example can run before camera setup');
    assert.ok(!await start.isVisible()||await start.isDisabled(),'there is no live run while offline');
    const records=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration?.runs?.filter(run=>run.id==='camera-tags')||[]);
    assert.deepEqual(await records(),[],'opening Check does not start a run');
    await simulate.click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration?.runs?.some(run=>run.id==='camera-tags'));
    const runs=await records(),[trial]=runs;
    assert.equal(runs.length,1);
    assert.equal(trial.source,'simulation');assert.equal(trial.outcome,'simulated');assert.equal(trial.controller,'Simulated field check');
    assert.deepEqual(trial.legs.map(leg=>leg.motion).sort(),['forward','left','reverse','right'],'the simulated check records all four linear legs');
    assert.deepEqual(trial.turns.map(turn=>turn.direction),[1,-1],'the same run records both turns separately');
    assert.deepEqual(trial.driveTrials||[],[],'simulation provides no measured calibration');
    await keyboardSelect('setup');await step(1,'Choose a camera');await stationary();
    const demo=pane.locator('[data-fc-src=sim]');
    assert.equal(await demo.getAttribute('aria-pressed'),'false');
    await demo.click();await step(2,'Check the field corners');
    await keyboardSelect('tags');await check.waitFor();await stationary();
    await keyboardSelect('setup');await step(2,'Check the field corners');await stationary();
    // Change the picture before Find can finish, then restore the original source settings.
    await pane.evaluate(el=>{
      for(const selector of ['[data-fc=find]','[data-fc-edit=camera]','[data-fc-place=side]','[data-fc-place=middle]','[data-fc-go=field]'])
        el.querySelector(selector).click();
    });
    assert.ok(await pane.locator('[data-fc=find]').isEnabled(),'changing the picture cancels the old find');
    await pane.locator('[data-fc=find]').click();
    const chooseRed=pane.locator('[data-fc-red="3"]');
    await Promise.race([pane.locator('[data-fc=field-yes]').waitFor(),chooseRed.waitFor()]);
    if(await chooseRed.isVisible())await chooseRed.click();
    await pane.locator('[data-fc=field-yes]').click();await step(3,'Check the roof tag');
    assert.equal(await section('setup').getAttribute('aria-pressed'),'true');await stationary();
    await pane.locator('[data-fc=robot-done]').click();await step(4,'Use the demo reference');
    await pane.getByRole('heading',{name:'Field reference',exact:true}).waitFor();
    assert.equal(await pane.locator('[data-fc=record]').count(),0);
    assert.equal(await section('setup').getAttribute('aria-pressed'),'true');await stationary();
    await pane.locator('[data-fc=demo-reference]').click();
    await check.waitFor();await stationary();
    assert.equal(await guide.isVisible(),false);
    assert.deepEqual(await records(),runs,'finishing setup does not start a check');

    await keyboardSelect('setup');await pane.getByRole('heading',{name:'Setup complete',exact:true}).waitFor();await stationary();
    await pane.locator('[data-fc=open-check]').click();await check.waitFor();await stationary();
    await keyboardSelect('setup');
    const edit=pane.locator('details[data-fc-extra=setup-edit]');
    await edit.locator('summary').click();
    await edit.locator('[data-fc-edit=camera]').click();
    await pane.getByRole('heading',{name:'Camera setup',exact:true}).waitFor();
    assert.equal(await guide.isVisible(),false,'completed setup can be edited manually');
    await keyboardSelect('tags');await check.waitFor();await stationary();
    await ready(true);
    await check.waitFor();
    assert.equal(await guide.isVisible(),false,'completed setup survives a reload');
    await page.setViewportSize({width:1024,height:600});
    await keyboardSelect('setup');
    await shot('compact');
    const content=page.locator('#cal-field-content');
    const sizes=await content.evaluate(el=>({
      height:el.clientHeight,scrollHeight:el.scrollHeight,width:el.clientWidth,scrollWidth:el.scrollWidth,
      layout:el.querySelector('[data-fc-stage]').dataset.fcLayout
    }));
    assert.ok(sizes.scrollWidth<=sizes.width+1,'compact setup fits without horizontal scrolling');
    console.log(`Compact Field content: ${sizes.layout}, ${sizes.height}px tall, ${sizes.scrollHeight}px scroll height.`);
    await keyboardSelect('tags');await check.waitFor();
    const compact=await snapshot();
    await page.locator('[data-lane-options] > summary').click();
    await page.locator('#cal-line-panel [data-fc-view=watch]').scrollIntoViewIfNeeded();
    assert.ok(await content.evaluate(el=>el.scrollTop>0),'the compact Check content actually scrolls');
    assert.deepEqual(await snapshot(),compact,'scrolling Check keeps the header still');
    assert.deepEqual(errors,[]);
    console.log('Field navigation and connection controls stayed in place. The guided demo opened and remembered motion preview.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
