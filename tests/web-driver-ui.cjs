'use strict';
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {createHost}=require('../src/remote-host.cjs');
const {certificate}=require('./fixtures/remote-tls.cjs'),{fixture}=require('./fixtures/remote-sim.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
(async()=>{
  const tls=certificate(),robot=fixture(),log=[];
  const host=createHost({...tls,...robot,origin:'https://127.0.0.1:0',port:0,notify:m=>log.push(m)});
  let browser,p;
  const out=path.resolve(__dirname,'../test-results/web');fs.mkdirSync(out,{recursive:true});
  const shot=name=>p.screenshot({path:path.join(out,'driver-'+name+'.png'),animations:'disabled'});
  try{
    const origin=await host.start();
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true});
    // Only this disposable context trusts the freshly generated loopback certificate.
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:720}});
    await isolate(ctx,origin+'/',{guest:true});
    await ctx.addInitScript(()=>{
      window.testPad={mapping:'standard',connected:true,id:'Student controller',index:0,
        axes:[0,0,0,0],buttons:Array.from({length:17},()=>({value:0}))};
      navigator.getGamepads=()=>window.testPad?[window.testPad]:[];
    });
    p=await ctx.newPage();await p.bringToFront();p.setDefaultTimeout(8000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const click=selector=>p.locator(selector).click();
    const phase=value=>p.waitForFunction(v=>document.querySelector('#drive-phase')?.textContent===v,value);
    async function join(first){
      const code=host.issue();
      await p.goto(origin+'/');
      await p.locator('#join-form').waitFor();
      if(first){
        await p.fill('#join-code','0'.repeat(32));await click('#join-submit');
        await p.getByText(/incorrect or expired/).waitFor();await shot('bad-code');
      }
      await p.fill('#join-code',code.match(/.{4}/g).join('-'));
      await click('#join-submit');await p.locator('#join-number').waitFor();
      const number=await p.innerText('#join-number');
      assert.match(number,/^[0-9]{6}$/);assert.equal(host.approve(''),false);
      assert.equal(robot.sim.peer,false);assert.equal(await p.evaluate(()=>document.cookie),'');
      assert.ok(!p.url().includes(code));await shot('approval');
      assert.ok(host.approve(number));await p.locator('#join-open').waitFor();
      assert.equal(robot.sim.peer,false);
      await click('#join-open');await p.locator('#drive-connect').waitFor();
      assert.equal(await p.evaluate(async()=> (await fetch('/torque/')).status),404);
      assert.equal(await p.evaluate(async()=> (await fetch('/_torque/approve')).status),404);
      assert.equal(typeof await p.evaluate(()=>window.deck),'undefined');
      await shot('ready');
      await click('#drive-connect');await click('#drive-init');await phase('Initialized');
      assert.equal(robot.sim.opState,'init');
      await click('#drive-start');await phase('Running');
      await p.evaluate(()=>{testPad.axes[1]=-.75;});
      await p.locator('#drive-telemetry').getByText(/-0.75/).waitFor();
      assert.equal(robot.sim.gamepads[1].left_stick_y,-.75);await shot('running');
    }
    await join(true);
    await p.evaluate(()=>{window.testPad=null;});await phase('Session ended');
    await p.waitForFunction(async()=> (await (await fetch('/_torque/status')).json()).state==='expired');
    assert.equal(robot.sim.opState,'stopped');await shot('unplugged');
    // Loading the next invitation uses the same browser but a fresh controller.
    robot.sim.peer=false;
    await join(false);
    host.revoke();
    assert.equal(robot.sim.opState,'stopped');await phase('Session ended');
    assert.deepEqual(errors,[]);
    console.log('PASS: TLS guest approval, scoped driver, simulated INIT/START/input, unplug and host revocation.');
  }catch(error){
    if(p){await shot('failure').catch(()=>{});console.error(log,await p.evaluate(()=>document.body.innerText.slice(0,450)).catch(()=>''));}
    throw error;
  }finally{
    host.close();robot.sim.stop();await browser?.close();tls.cleanup();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
