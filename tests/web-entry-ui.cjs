'use strict';
// Run against a local web build with all three Playwright browsers installed.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const playwright=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-entry');
fs.mkdirSync(results,{recursive:true});

async function check(engine,url){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'torque-entry-'));
  // macOS adds a deny-delete ACL when Firefox creates these itself.
  for(const dir of ['Downloads','Library/Application Support'])fs.mkdirSync(path.join(home,dir),{recursive:true});
  let browser;
  try{
    const executablePath=engine==='chromium'?process.env.TORQUE_CHROMIUM:undefined;
    browser=await playwright[engine].launch({executablePath,env:env({HOME:home,CFFIXED_USER_HOME:home})});
    const errors=[];
    async function visit(mode){
      const ctx=await browser.newContext({viewport:{width:320,height:370}});
      await isolate(ctx,url);
      await ctx.addInitScript(mode=>{
        // Keep these tests independent of installation and the offline cache.
        Object.defineProperty(navigator,'serviceWorker',{value:undefined});
        if(mode==='unsupported')Object.defineProperty(window,'structuredClone',{value:undefined});
        // The fixture's stand-in WebUSB goes: these engines have none of their own.
        if(mode==='firefox'||mode==='webkit')navigator.usb=undefined;
        if(['localStorage','sessionStorage','indexedDB'].includes(mode))
          Object.defineProperty(window,mode,{get(){throw new DOMException('Denied','SecurityError');}});
        if(mode==='full')localStorage.setItem('data','x'.repeat(5*1024*1024-4));
        if(mode==='damaged')localStorage.setItem('deck-simulation-project-v2','{"setupName":"Robotics club",');
        if(mode==='picker'){
          let first=true;
          window.showDirectoryPicker=async()=>{
            const name=first?'NotAllowedError':'AbortError';
            first=false;
            throw new DOMException('Cancelled',name);
          };
        }
      },mode);
      const p=await ctx.newPage();
      p.setDefaultTimeout(12000);
      p.on('pageerror',e=>errors.push(e.message));
      if(mode==='missing')await p.route('**/startup.js',route=>route.abort());
      await p.goto(url);
      return p;
    }
    async function shot(p,name){
      assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth),name+' overflows');
      await p.screenshot({path:path.join(results,name+'.png'),animations:'disabled',fullPage:true});
    }
    // Supported phone and tablet sessions run in web-mobile-ui.cjs.
    if(engine!=='chromium'){
      // Desktop Safari and Firefox open Torque too; they keep their robots in the browser and say where USB isn't available.
      const p=await visit(engine);
      await p.locator('#web-opt-out').waitFor();
      assert.deepEqual(await p.locator('#web-folder-actions button:visible').allTextContents(),['Create library','Choose robot folder','Opt out']);
      await shot(p,engine+'-start');
      await p.setViewportSize({width:1280,height:800});
      await p.click('#web-browser-store');
      await p.locator('#web-storage-label').filter({hasText:'Browser storage'}).waitFor();
      await p.click('#open-usb');
      await p.locator('#web-hub p[role=status]').filter({hasText:'This browser can\'t use USB devices'}).waitFor();
      await shot(p,engine+'-usb');
      await p.click('#web-hub button:has-text("Done")');
      await p.click('#export-tab');await p.locator('#export-view').waitFor();
      await p.context().close();
    }
    for(const mode of engine==='chromium'?['unsupported','localStorage','sessionStorage','indexedDB','missing']:[]){
      const p=await visit(mode);
      const blocked=mode.endsWith('Storage')||mode==='indexedDB';
      const heading=blocked?'Allow site storage for Torque':mode==='missing'?'Torque couldn’t start':'Open Torque in a supported browser';
      await p.getByRole('heading',{name:heading}).waitFor();
      if(mode==='missing')assert.match(await p.innerText('#web-note'),/reload Torque/);
      else if(!blocked)await p.getByRole('link',{name:'Google Chrome'}).waitFor();
      assert.equal(await p.evaluate(()=>!!(window.deck||window.TorqueStart||document.querySelector('#welcome'))),false);
      await shot(p,mode);
      await p.context().close();
    }
    if(engine==='chromium'){
      const p=await visit('picker');
      const pick=p.getByRole('button',{name:'Choose robot folder'});
      await pick.waitFor();
      assert.deepEqual(await p.locator('#web-folder-actions button:visible').allTextContents(),['Create robot folder','Choose robot folder','Opt out']);
      await pick.click();
      await p.getByText(/Allow read and write access/).waitFor();
      const help=p.getByRole('dialog',{name:'Allow folder access'});
      await help.waitFor();
      await shot(p,'denied-folder');
      await help.getByRole('button',{name:'Try again'}).click();
      await help.waitFor({state:'hidden'});
      // A cancel returns to the screen with the folder hint (affa58e), not an empty note.
      await p.waitForFunction(()=>/Your browser won’t let a website use your home folder/.test(document.querySelector('#web-note').textContent));
      await p.click('#web-opt-out');
      const warning=p.getByRole('dialog',{name:'Are you sure?'});
      await warning.waitFor();
      assert.match(await warning.innerText(),/Robot and route changes disappear when you reload or close this tab/);
      await shot(p,'opt-out');
      await warning.getByRole('button',{name:'Cancel'}).click();
      assert.ok(await pick.isVisible());
      await p.click('#web-opt-out');await p.click('#web-opt-confirm');
      await p.setViewportSize({width:1280,height:800});
      await p.locator('#web-storage-label').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
      await p.locator('#recent-title').waitFor();
      assert.doesNotMatch(await p.innerText('#connect-view'),/Temporary session|Saved robots|Drive is for practice|Plug in the Control Hub with USB-C|Robots appear here/);
      await shot(p,'drive');
      await p.click('#more');await p.click('#web-storage-label');await p.click('#web-folder-done');
      await p.click('#drive-tab');await p.click('#manage-robots');await p.click('#add-saved-robot');
      await p.fill('#robot-name','Temporary robot');await p.click('#save-robot');
      // A temporary session offers a robot folder once; Not now keeps the session as it was.
      const prompt=p.getByRole('dialog',{name:'Where should Torque save your robots?'});
      await prompt.waitFor();
      await prompt.getByRole('button',{name:'Not now'}).click();
      await p.locator('#toast').filter({hasText:'for this session only'}).waitFor();
      await p.locator('#robot-list').getByText('Temporary robot',{exact:true}).first().waitFor();
      assert.equal(await p.evaluate(()=>!!window.TorqueTemporary&&!window.TorqueWorkspace),true);
      await p.click('#robot-setup-tab');await p.click('#sim-setup-new');
      const field=p.getByRole('textbox',{name:'Setup name'});
      await field.fill('Temporary chassis');await field.press('Enter');
      await p.locator('#sim-setup strong').filter({hasText:'Temporary chassis'}).waitFor();
      await p.locator('#sim-saved').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
      // The file is named after the robot, and its note goes once the robot is no longer what the file holds.
      const [chassis]=await Promise.all([p.waitForEvent('download'),p.click('#sim-save')]);
      assert.equal(chassis.suggestedFilename(),'Temporary chassis.json');
      await p.locator('#sim-saved').filter({hasText:'Saved to Temporary chassis.json'}).waitFor();
      await p.click('#sim-setup-step-robot');await p.waitForTimeout(500);
      assert.equal(await p.locator('#sim-saved').textContent(),'Saved to Temporary chassis.json','Looking around changes nothing in the file');
      await p.fill('#sim-length','15');await p.keyboard.press('Tab');
      await p.locator('#sim-saved').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
      assert.deepEqual(await p.evaluate(()=>['deck-simulation-project-v2','torque-web:robots'].map(key=>localStorage.getItem(key))),[null,null]);
      await p.reload();
      await pick.waitFor();
      assert.equal(await p.evaluate(()=>!!(window.TorqueTemporary||window.deck)),false);
      await p.click('#web-opt-out');await p.click('#web-opt-confirm');
      await p.click('#drive-tab');await p.click('#manage-robots');
      assert.equal(await p.locator('#robot-list').getByText('Temporary robot',{exact:true}).count(),0);
      await p.click('#robot-setup-tab');await p.click('#sim-setup');
      assert.equal(await p.locator('#sim-setup-list').getByText('Temporary chassis',{exact:true}).count(),0);
      await p.context().close();

      // A second tab that only opens leaves the first one, with a robot just made, saving.
      const tabA=await visit('tabs');await tabA.setViewportSize({width:1280,height:800});
      await tabA.click('#web-browser-store');await tabA.click('#robot-setup-tab');await tabA.click('#sim-setup-new');
      await tabA.getByLabel('Setup name',{exact:true}).fill('Season robot');await tabA.keyboard.press('Enter');
      await tabA.locator('#sim-setup strong').filter({hasText:'Season robot'}).waitFor();
      await tabA.click('#sim-setup-step-robot');
      // The first tab's own last save is in once the field has placed the robot.
      await tabA.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).layouts[0].start);await tabA.waitForTimeout(800);
      const stored=()=>tabA.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),alone=await stored();
      const tabB=await tabA.context().newPage();await tabB.goto(url);
      await tabB.locator('#web-storage-label').waitFor();await tabB.waitForTimeout(2000);
      assert.ok(await stored()===alone,'opening a second tab rewrote the robots');
      await tabA.bringToFront();await tabA.fill('#sim-length','16');await tabA.keyboard.press('Tab');
      await tabA.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.length===16);
      assert.ok(await tabA.locator('#web-save-error').isHidden());
      // Nor does one that only looks around: the Setup step it opened is stored, but it is not a change to a robot.
      const length=n=>tabA.waitForFunction(n=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.length===n,n);
      await tabB.reload();await tabB.click('#robot-setup-tab');await tabB.click('#sim-setup-step-mechanisms');
      await tabB.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupStep==='mechanisms');
      await tabA.bringToFront();await tabA.fill('#sim-length','15');await tabA.keyboard.press('Tab');await length(15);
      await tabB.bringToFront();await tabB.click('#sim-setup-step-robot');await tabB.waitForTimeout(500);
      assert.ok(await tabB.locator('#web-save-error').isHidden());await length(15);
      // A real change there would write over the first tab's: it is refused, and the error can be closed and brought back.
      await tabB.fill('#sim-length','12');await tabB.keyboard.press('Tab');
      await tabB.locator('#web-save-error').filter({hasText:'Another Torque tab changed the robots'}).waitFor();await length(15);
      await tabB.click('#web-save-close');await tabB.fill('#sim-length','13');await tabB.keyboard.press('Tab');await tabB.waitForTimeout(600);
      assert.deepEqual(await tabB.locator('#web-save-error').evaluate(e=>[e.hidden,e.hasAttribute('data-unsaved')]),[true,true]);
      await tabB.click('#drive-tab');await tabB.click('#web-storage-label');await tabB.click('#web-folder-done');
      assert.ok(await tabB.locator('#web-save-error').isVisible());
      await tabA.context().close();

      // Simulate plans the demo's route as it opens and stores it: no change to a robot either.
      const demoA=await visit('tabs-route');await demoA.click('#web-browser-store');await demoA.click('#robot-setup-tab');
      const saved=(p,f)=>p.waitForFunction(f,null,{timeout:60000}),demoB=await demoA.context().newPage();await demoB.goto(url);await demoB.click('#simulate-tab');
      await saved(demoB,()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).layouts[0].route);
      await demoA.bringToFront();await demoA.click('#sim-setup-new');
      await demoA.getByLabel('Setup name',{exact:true}).fill('Season robot');await demoA.keyboard.press('Enter');
      await saved(demoA,()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setups.some(s=>s.name==='Season robot'));
      assert.ok(await demoA.locator('#web-save-error').isHidden());
      await demoA.context().close();

      const full=await visit('full');
      await full.getByRole('button',{name:'Create library',exact:true}).click();
      await full.getByRole('heading',{name:'Browser storage is full'}).waitFor();
      await shot(full,'storage-full');
      await full.keyboard.press('Enter');
      await full.setViewportSize({width:1280,height:800});
      await full.locator('#web-storage-label').waitFor();
      await full.locator('#web-save-error').filter({hasText:'Browser storage is full'}).waitFor();
      // The notice alone says so: a dialog that opens by itself would cover Stop.
      assert.equal(await full.locator('dialog[open]').count(),0);
      await full.click('#web-save-retry');await full.locator('#web-save-error').waitFor();
      await shot(full,'autosave-full');
      for(const [width,height] of [[320,568],[640,320]]){
        await full.setViewportSize({width,height});
        assert.ok(await full.locator('#web-save-error').evaluate(e=>{
          const r=e.getBoundingClientRect();
          return r.top>=0&&r.left>=0&&r.bottom<=document.querySelector('header nav').getBoundingClientRect().top;
        }),'A full storage notice must leave the phone navigation clear');
      }
      await full.setViewportSize({width:1280,height:800});
      const [copy]=await Promise.all([full.waitForEvent('download'),full.click('#web-save-copy')]);
      assert.equal(JSON.parse(fs.readFileSync(await copy.path(),'utf8')).deckSimulation,2);
      assert.equal(await full.evaluate(()=>localStorage.getItem('data').length),5*1024*1024-4);
      await full.click('#drive-tab');await full.click('#manage-robots');await full.click('#add-saved-robot');
      await full.fill('#robot-name','Practice robot');await full.click('#save-robot');
      await full.locator('#robot-form-error').filter({hasText:'no room to save this robot'}).waitFor();
      assert.equal(await full.evaluate(()=>localStorage.getItem('torque-web:robots')),null);
      await shot(full,'robot-full');await full.click('#cancel-robot-edit');
      await full.click('#robot-setup-tab');await full.click('#sim-setup-new');
      await full.getByLabel('Setup name',{exact:true}).fill('Practice project');await full.keyboard.press('Enter');
      await full.locator('#sim-setup strong').filter({hasText:'Practice project'}).waitFor();
      await full.click('#drive-tab');
      // Release the fixture quota on the click itself. A background autosave could
      // otherwise succeed between freeing space and pressing Try again.
      await full.locator('#web-save-retry').evaluate(button=>button.addEventListener('click',
        ()=>localStorage.removeItem('data'),{capture:true,once:true}));
      await full.click('#web-save-retry');
      await full.locator('#web-save-error').waitFor({state:'hidden'});
      assert.equal(await full.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupName),'Practice project');
      await full.context().close();

      const damaged=await visit('damaged');
      await damaged.setViewportSize({width:1280,height:800});await damaged.click('#web-browser-store');
      await damaged.locator('#web-save-error').filter({hasText:'original is unchanged'}).waitFor();
      await damaged.click('#robot-setup-tab');await damaged.click('#sim-setup-new');
      await damaged.getByLabel('Setup name',{exact:true}).fill('Temporary');await damaged.keyboard.press('Enter');
      await damaged.locator('#sim-saved').filter({hasText:'Autosave paused'}).waitFor();
      await shot(damaged,'damaged');
      const [original]=await Promise.all([damaged.waitForEvent('download'),damaged.click('#web-save-original')]);
      const raw='{"setupName":"Robotics club",';
      assert.equal(fs.readFileSync(await original.path(),'utf8'),raw);
      assert.equal(await damaged.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),raw);
      await damaged.context().close();
    }
    assert.deepEqual(errors,[]);
    console.log(engine+' entry passed');
  }finally{
    await browser?.close();
    await fs.promises.rm(home,{recursive:true,force:true,maxRetries:4});
  }
}

(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    const failures=[];
    for(const engine of ['chromium','firefox','webkit']){
      try{await check(engine,url);}catch(error){failures.push(error);}
    }
    if(failures.length)throw new AggregateError(failures,'Browser entry failed');
  }finally{server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
