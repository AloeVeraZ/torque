'use strict';
const assert=require('node:assert/strict');
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  let browser;
  try{
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true});
    const ctx=await browser.newContext();
    await isolate(ctx,url);
    const page=await ctx.newPage();
    await page.goto(url);
    await page.click('#web-browser-store');
    await page.click('#calibrate-tab');
    const panel=page.locator('#cal-battery');
    await panel.waitFor();
    assert.equal(await panel.locator('strong').innerText(),'—');
    const sample=async(volts,low,age=0)=>{
      await page.evaluate(([volts,low,age])=>{
        const sample={volts,low,at:performance.now()-age};
        window.deck.robotBattery=()=>sample;
      },[volts,low,age]);
      await page.waitForFunction(v=>document.querySelector('#cal-battery strong').innerText===v,
        age?'—':volts.toFixed(2)+' V',{timeout:5000});
    };
    await sample(12.81,12.81);
    const before=await panel.boundingBox();
    assert.ok(before.y>=(await page.locator('#cal-tab-fieldcam').boundingBox()).y+44);
    await sample(12.35,10.95);
    assert.equal(await panel.locator('b').innerText(),'10.95 V');
    assert.deepEqual(await panel.boundingBox(),before);
    await sample(12.35,10.95,6000);
    assert.equal(await panel.locator('b').innerText(),'—');
    console.log('PASS: voltage, brief dip, fixed position and stale readings');
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
