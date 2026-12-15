'use strict';
// Crash only a disposable Chrome renderer. OPFS provides the real file/stream
// APIs without giving this test permission to see the student's filesystem.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torque-crash-'));
  const out=path.resolve(__dirname,'../test-results/web');fs.mkdirSync(out,{recursive:true});
  let ctx,p;
  const errors=[];
  async function launch(offline){
    ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,env:env(),offline,
      viewport:{width:1280,height:750},args:['--enable-unsafe-swiftshader']});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team 104',{create:true});
      window.contents=async name=>{
        const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('Team 104');
        return JSON.parse(await (await (await dir.getFileHandle(name)).getFile()).text());
      };
      const writable=FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable=function(...args){
        if(window.interrupt&&this.name==='Torque.json'){
          window.blocked=true;
          return new Promise(()=>{});
        }
        return writable.apply(this,args);
      };
    });
    p=await ctx.newPage();p.setDefaultTimeout(15000);
    p.on('pageerror',e=>errors.push(e.message));
    const response=await p.goto(url);
    if(offline)assert.ok(response.fromServiceWorker());
  }
  async function crash(){
    assert.equal(await p.evaluate(()=>window.lastRobotTab),undefined);
    const cdp=await ctx.newCDPSession(p);
    const stopped=p.waitForEvent('crash');
    void cdp.send('Page.crash').catch(()=>{});
    await stopped;
    await ctx.close();ctx=null;
  }
  const shot=name=>p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
  const click=selector=>p.locator(selector).click();
  const visible=selector=>p.locator(selector).waitFor();
  const saved=()=>p.waitForFunction(()=>window.TorqueWorkspace&&!window.TorqueWorkspace.dirty);
  try{
    await launch(false);
    await click('#web-folder-pick');
    await p.waitForFunction(()=>document.querySelector('#web-offline')?.textContent==='Ready offline');
    await click('#manage-robots');await click('#add-saved-robot');await p.fill('#robot-name','Algebra club');
    await saved();
    await p.evaluate(()=>{window.interrupt=true;});
    await click('#save-robot');await p.waitForFunction(()=>window.blocked===true);
    assert.equal(await p.evaluate(async()=> (await contents('Torque.json')).robots.robots.length),0);
    assert.equal(await p.evaluate(async()=> (await contents('Torque autosave.json')).workspace.robots.robots[0].name),'Algebra club');
    assert.ok(!await p.locator('#toast').isVisible());
    await crash();
    await new Promise(resolve=>server.close(resolve));
    await launch(true);
    await visible('#web-restore');await visible('#web-keep-original');
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    assert.equal(await p.evaluate(async()=> (await contents('Torque.json')).robots.robots.length),0);
    await p.setViewportSize({width:360,height:640});await shot('recovery-narrow');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setViewportSize({width:1280,height:750});await shot('recovery');
    await click('#web-restore');
    await p.locator('#robot-list').getByText('Algebra club',{exact:true}).first().waitFor();
    await saved();await shot('recovered-library');
    assert.equal(await p.evaluate(async()=> (await contents('Torque.json')).robots.robots[0].name),'Algebra club');
    assert.ok(!await p.evaluate(()=>JSON.stringify(localStorage).includes('Algebra club')));
    await click('#robot-setup-tab');await click('#setup-view [data-flow=mechanisms]');
    await visible('[data-setup-page=mechanisms]');await saved();
    await p.reload();
    await visible('#manage-robots');
    assert.equal(await p.innerText('#web-continue-work'),'Continue in Setup');
    await shot('continue-work');await click('#web-continue-work');
    await visible('[data-setup-page=mechanisms]');
    await click('#simulate-tab');await click('#sim-tab-field');await click('#sim-field-next');
    await visible('#sim-panel-plan');
    await p.waitForFunction(()=>window.deck.resume.read().tab==='plan');
    await saved();
    const second=await ctx.newPage();
    await second.goto(url);await second.locator('#web-continue-work').waitFor();
    assert.equal(await second.innerText('#web-continue-work'),'Continue in Simulate');
    await second.locator('#manage-robots').waitFor();
    assert.ok(await second.locator('#simulation-view').isHidden());
    await second.close();await p.bringToFront();
    await saved();await crash();
    await launch(true);await visible('#sim-panel-plan');await saved();
    assert.equal(await p.evaluate(()=>window.lastRobotTab),undefined);
    assert.equal(await p.locator('dialog[open]').count(),0);
    await shot('recovered-plan');
    await click('#drive-tab');await saved();
    assert.deepEqual(errors,[]);
    console.log('PASS: two isolated renderer crashes, cold offline restart, confirmed recovery, Setup continuation and return to path planning.');
  }catch(e){
    if(ctx&&p&&!p.isClosed()){
      await shot('crash-test-failure').catch(()=>{});
      console.error(errors,await p.evaluate(()=>document.body.innerText.slice(0,360)).catch(()=>null));
    }
    throw e;
  }finally{
    await ctx?.close();
    if(server.listening)server.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
