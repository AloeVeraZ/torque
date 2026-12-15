'use strict';
// A student can browse the catalog on both a demo and an editable robot.
// Only Chassis can change the drivetrain.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.resolve(__dirname,'../test-results/web-chassis-preview');
fs.mkdirSync(out,{recursive:true});

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0,{desktopKit:true});
  let browser,page;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    const executable=process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'};
    browser=await chromium.launch({...executable,headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1278,height:767},colorScheme:process.env.TORQUE_CHROMIUM?'dark':'light'});
    await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const shot=name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    const click=s=>page.locator(s).click();
    const family=page.locator('#sim-drive-family'),picker=page.locator('#mech-picker');
    const snapshot=()=>page.evaluate(()=>{
      const {setupId,robot,mechanisms,kinematics,sensors,setups}=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
      return {setupId,robot,mechanisms,kinematics,sensors,count:setups.length};
    });
    async function preview(demo){
      await click('#sim-setup-step-mechanisms');
      await click('#mech-rail [data-garage=chassis]');
      await family.waitFor();
      assert.equal(await family.isDisabled(),demo);
      assert.deepEqual(await family.locator('option').allTextContents(),['Mecanum','Swerve']);
      const before=await snapshot();
      assert.equal(before.robot.drivetrain,'mecanum');
      await click('#mech-add');
      const notice=picker.locator('[data-chassis-only]');
      await notice.waitFor();
      assert.match(await notice.innerText(),/coming|future update/i);
      assert.equal(await picker.locator('[data-cat=drive],[data-pick-cat=drive],[data-cat=odometry],[data-pick-cat=odometry],[data-m=add],[data-lib-open]').count(),0);
      assert.equal(await picker.locator('[data-cat]:not([aria-disabled=true])').count(),0);
      await picker.locator('button[data-pick-cat=lift]').click();
      await picker.locator('[data-v="cat:gb-viper-2s-336"]').waitFor();
      if(demo)await shot('demo');
      const search=picker.locator('[data-types-search]');
      await search.fill('NoVeMbEr PACK-ROL');
      const card=picker.locator('[data-v="cat:os-roller-pack"]');
      await card.hover();
      assert.equal(await picker.locator('[data-cat]:visible').count(),1);
      assert.match(await card.getAttribute('title'),/coming|future update/i);
      await page.locator('#disabled-reason').filter({hasText:/coming|future update/i}).waitFor();
      if(!demo)await shot('search');
      // Playwright normally skips aria-disabled buttons. Send a real pointer click anyway.
      await card.click({force:true});
      assert.ok(await picker.isVisible());
      await card.focus();
      assert.ok(await card.evaluate(el=>el===document.activeElement));
      for(const key of ['Enter','Space']){
        await page.keyboard.press(key);
        assert.ok(await picker.isVisible());
      }
      await search.fill('no such mechanism');
      await picker.locator('.sim-mech-types-none').waitFor();
      if(demo){await search.clear();await page.keyboard.press('Escape');}
      else await picker.locator('[data-m=close]').click();
      await picker.waitFor({state:'hidden'});
      assert.ok(await family.isVisible());
      assert.deepEqual(await snapshot(),before,'Browsing mechanisms must leave the robot unchanged');
    }
    await page.goto(url);await click('#web-browser-store');await click('#robot-setup-tab');
    await page.locator('#sim-setup strong').filter({hasText:'Starter Mecanum demo'}).waitFor();
    await preview(true);
    await click('#sim-setup-new');
    const name=page.getByRole('textbox',{name:'Setup name'});
    await name.fill('Chassis practice');await name.press('Enter');
    await page.locator('#sim-setup strong').filter({hasText:'Chassis practice'}).waitFor();
    await preview(false);
    const wheel=page.locator('#mech-rail [data-garage="chassis:frontLeft"]');
    await wheel.click();
    await click('#mech-add');
    await page.setViewportSize({width:390,height:780});
    await picker.locator('[data-types-search]').fill('claw');
    await picker.locator('[data-cat=intake]:visible').first().waitFor();
    assert.ok(await picker.evaluate(el=>el.scrollWidth<=el.clientWidth),'Preview fits a narrow window');
    await shot('narrow');
    await picker.locator('[data-m=close]').click();
    await page.setViewportSize({width:1278,height:767});
    assert.equal(await wheel.getAttribute('aria-pressed'),'true','Closing the preview keeps the selected wheel');
    await click('#mech-rail [data-garage=chassis]');
    for(const value of ['swerve','mecanum']){
      await family.selectOption(value);
      await page.waitForFunction(expected=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).robot.drivetrain===expected,
        value==='swerve'?'coaxSwerve':'mecanum');
      assert.equal(await family.inputValue(),value);
      assert.equal(await page.locator('#sim-drive-type-box').isVisible(),value==='swerve');
      await shot(value);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: Starter and editable robot previews are read-only. Chassis switches from Mecanum to Swerve and back.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
