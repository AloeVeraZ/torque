'use strict';
// Calibrate → Robot → Chassis tuning on the website with the simulated robot: a check's view keeps the robot's picture still while
// its words scroll beneath it (never behind it) and end at Close, with no scroll bar of its own, then the same wheel moves the pane;
// a stopped run says so first, at the top of the pane, in the shared notice look. Usage: node tests/web-check-view-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-check-view');
fs.mkdirSync(results,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(20000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.click('#calibrate-tab');await page.click('#cal-gate-sim');await page.click('#cal-robot-chassis');
    await page.click('[data-fca-rerun=wheels]');
    await page.locator('#cal-imucal [data-fca-detail=wheels]').waitFor({timeout:120000});
    await page.locator('#cal-imucal [data-fca="stop"]').waitFor({state:'detached'});
    await page.click('#cal-imucal [data-fca-detail=wheels]');await page.locator('[data-run-found] [data-fca-detail-close]').waitFor();await wait(500);
    const read=()=>page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect(),text=document.querySelector('[data-run-text]'),pane=document.querySelector('#cal-panel-imucal');
      const bars=[...pane.querySelectorAll('*')].filter(e=>e.offsetWidth-e.clientWidth>2&&e.scrollHeight>e.clientHeight&&getComputedStyle(e).overflowY!=='visible').map(e=>e.id||e.className);
      return {pic:box('[data-run-still]').toJSON(),text:box('[data-run-text]').toJSON(),title:box('[data-run-found] .fca-detail h3').toJSON(),close:box('[data-run-found] [data-fca-detail-close]').toJSON(),
        inner:text.scrollTop,innerEnd:text.scrollHeight-text.clientHeight,pane:pane.scrollTop,paneBox:pane.getBoundingClientRect().toJSON(),bars};});
    const start=await read();
    assert.deepEqual(start.bars,[],'no scroll bar inside the pane');
    assert.ok(start.text.top>=start.pic.bottom,'the words start below the picture');
    assert.ok(start.innerEnd>0,'the check view is longer than its room, so this test scrolls it');
    const over=await page.locator('[data-run-text]').boundingBox();
    await page.mouse.move(over.x+over.width/2,over.y+Math.min(over.height-10,40));
    // Spaced out: Chrome keeps a quick run of wheel steps on the scroller it started in.
    let mid=null;
    for(let i=0;i<40;i++){
      await page.mouse.wheel(0,80);await wait(150);
      const now=await read();
      if(now.inner<now.innerEnd){
        assert.equal(Math.round(now.pic.top),Math.round(start.pic.top),'the picture stays put while the words scroll');
        assert.equal(now.pane,start.pane,'the pane waits until the words end');
        mid=now;
      }else break;
    }
    assert.ok(mid,'the words scrolled on their own first');
    let end=await read();
    assert.ok(end.inner>=end.innerEnd-1,'the words reach their end');
    assert.ok(end.close.bottom<=end.text.bottom+1&&end.close.top>=end.text.top,'Close is the last thing in view');
    assert.ok(end.title.bottom<=end.text.top+1,'the first words passed under the picture, out of view');
    await page.screenshot({path:path.join(results,'words-end.png'),animations:'disabled'});
    for(let i=0;i<8;i++){await page.mouse.wheel(0,120);await wait(200);}
    end=await read();
    assert.ok(end.pane>start.pane,'the same wheel then moves the pane');
    assert.ok(end.text.top>=end.pic.bottom,'the words never pass behind the picture');
    await page.screenshot({path:path.join(results,'pane-moved.png'),animations:'disabled'});
    for(let i=0;i<40;i++){await page.mouse.wheel(0,-120);await wait(80);}
    await wait(400);const back=await read();
    assert.equal(back.inner,0,'scrolling up brings the words back to their first line');
    assert.ok(back.title.top>=back.text.top-1&&back.title.bottom<=back.text.bottom,'the check title shows again');
    // A stopped run says so at the top of the pane, first, in view.
    await page.click('[data-run-found] [data-fca-detail-close]');
    await page.click('#cal-imucal [data-fca="start"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();await wait(1500);
    await page.click('#cal-imucal [data-fca="stop"]');
    const said=page.locator('#cal-imucal [data-fca-said]');await said.waitFor();
    assert.equal(await page.locator('#cal-imucal [data-fca-said]').count(),1,'the message shows once');
    assert.ok(await said.evaluate(e=>e.classList.contains('notice')&&e.previousElementSibling?.matches('h2')),'the message is first under the title');
    assert.ok(await said.evaluate(e=>{const r=e.getBoundingClientRect(),p=document.querySelector('#cal-panel-imucal').getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1;}),'the message is in view');
    await page.screenshot({path:path.join(results,'stopped.png'),animations:'disabled'});
    assert.deepEqual(errors,[]);
    console.log('PASS: a check view keeps the picture still, its words end at Close and hand the scroll on; a stopped run says so first.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
