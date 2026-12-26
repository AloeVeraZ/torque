'use strict';
// Pressing something blocked flashes the button that unblocks it (ui/pointer.js), and never presses it.
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/web-flash');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const server=serve(path.resolve(__dirname,'../dist/web/torque'),0);await new Promise(r=>server.on('listening',r));
  const url=`http://127.0.0.1:${server.address().port}/torque/`,browser=await chromium.launch({env:env()});
  try{
    const ctx=await browser.newContext({viewport:{width:1440,height:900},colorScheme:process.env.SCHEME||'light'});await isolate(ctx,url);
    const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));
    await page.goto(url);await page.getByRole('button',{name:'Opt out'}).click();await page.locator('dialog[open]').getByRole('button',{name:'Opt out'}).click();
    await page.locator('#simulate-tab').waitFor();await page.waitForTimeout(1500);
    const flashed=()=>page.evaluate(()=>{const l=[...document.querySelectorAll('[data-flashed]')].map(e=>e.id||e.textContent.trim());for(const e of document.querySelectorAll('[data-flashed]'))delete e.dataset.flashed;return l;});
    const press=async sel=>{const b=await page.locator(sel).first().boundingBox();assert.ok(b,sel+' is on screen');await page.mouse.click(b.x+b.width/2,b.y+Math.min(b.height/2,200));return flashed();};
    const shot=n=>page.screenshot({path:path.join(out,n+'.png')});
    const audit=async tab=>{
      const list=await page.evaluate(()=>[...document.querySelectorAll('button:disabled,button[aria-disabled=true]')].filter(b=>b.getClientRects().length&&!b.closest('[inert]')).map((b,i)=>{b.dataset.auditId=i;return b.textContent.trim().slice(0,28)||b.id;}));
      const seen={};for(let i=0;i<list.length;i++){if(seen[list[i]])continue;const l=page.locator(`[data-audit-id="${i}"]`);await l.scrollIntoViewIfNeeded().catch(()=>{});const b=await l.boundingBox();if(!b)continue;await page.mouse.move(2,2);await page.mouse.move(b.x+b.width/2,b.y+b.height/2);const why=await page.locator('#disabled-reason').textContent({timeout:300}).catch(()=>'');await page.mouse.down();await page.mouse.up();seen[list[i]]=((await flashed()).join(' + ')||'NOTHING')+' <- '+why;}
      await page.evaluate(()=>{for(const e of document.querySelectorAll('[data-audit-id]'))delete e.dataset.auditId;});
      const wide=await page.evaluate(()=>[...document.querySelectorAll('button,summary')].filter(b=>b.getClientRects().length&&b.scrollWidth>b.clientWidth+2&&getComputedStyle(b).overflow==='visible').map(b=>b.textContent.trim().slice(0,24)));
      console.log(tab,JSON.stringify(seen),wide.length?'SPILLS '+JSON.stringify(wide.slice(0,6)):'');
    };
    for(const [t,n] of [['drive-tab','drive'],['robot-setup-tab','setup'],['calibrate-tab','calibrate'],['export-tab','export']]){await page.locator('#'+t).click();await page.waitForTimeout(1200);await shot(n);await audit(n);}
    await page.locator('#calibrate-tab').click();
    const edge=sel=>page.locator(sel).first().evaluate(e=>getComputedStyle(e).borderTopColor),tones=[await edge('[aria-label^="Run in simulation"]'),await edge('#cal-robot-mechanisms'),await edge('.hardware-run-view > button')];
    assert.equal(new Set(tones).size,3,'simulated, a place and a view each have their own colour');
    await page.locator('#robot-setup-tab').click();
    for(const step of ['robot','mechanisms']){await page.locator('#sim-setup-step-'+step).click();await page.waitForTimeout(900);await shot('setup-'+step);await audit('setup-'+step);}
    await page.locator('#simulate-tab').click();await page.waitForTimeout(800);await page.locator('#sim-tab-plan').click();await page.waitForTimeout(1500);await shot('plan');
    assert.deepEqual(await press('#sim-add-path'),['sim-demo-new-route'],'Add path points at New route');
    const b=await page.locator('#sim-stage').boundingBox();await page.mouse.click(b.x+b.width*.6,b.y+b.height*.4);await page.waitForTimeout(250);await shot('flash');
    assert.deepEqual(await flashed(),['sim-demo-new-route'],'the field points at New route');
    assert.equal(await page.locator('#sim-demo-note').isVisible(),true,'a flash presses nothing');
    await page.locator('#sim-tab-field').click();await page.waitForTimeout(600);
    assert.deepEqual(await press('[data-field-page] .sim-setup-cols'),['sim-tab-plan'],'the field settings point at Path planning');
    await page.locator('#sim-tab-plan').click();await page.locator('#sim-demo-new-route').click();await page.waitForTimeout(1200);
    await page.mouse.click(b.x+b.width*.6,b.y+b.height*.4);assert.deepEqual(await flashed(),[],'your own route is not blocked');await audit('own-route');
    assert.deepEqual(errors,[]);console.log('PASS');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
