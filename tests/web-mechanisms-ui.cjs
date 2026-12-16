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
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0,{desktopKit:true});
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
    await page.click('#mech-add');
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
    assert.deepEqual(errors,[]);
    console.log('PASS: mechanisms are added on a demo copy, renamed, removed, undone, wired to hubs and kept after a reload.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
