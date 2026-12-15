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
        if(mode==='mobile')Object.defineProperty(navigator,'userAgent',{value:'Mozilla/5.0 (Linux; Android 14) Chrome/132.0 Mobile'});
        if(mode==='tablet')Object.defineProperty(navigator,'userAgentData',{value:{mobile:false,platform:'Android'}});
        if(mode==='ipad'){
          Object.defineProperty(navigator,'platform',{value:'MacIntel'});
          Object.defineProperty(navigator,'maxTouchPoints',{value:5});
        }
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
    for(const mode of engine==='chromium'?['mobile','tablet','ipad','localStorage','sessionStorage','indexedDB','missing']:[engine]){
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
      await pick.click();
      await p.getByText(/Allow read and write access/).waitFor();
      await shot(p,'denied-folder');
      await pick.click();
      await p.waitForFunction(()=>!document.querySelector('#web-note').textContent);
      await p.getByRole('button',{name:'Use browser storage'}).click();
      await p.setViewportSize({width:1280,height:800});
      await p.locator('#web-storage-label').waitFor();
      await shot(p,'drive');
      await p.reload();
      await p.locator('#web-storage-label').waitFor();
      await p.context().close();

      const full=await visit('full');
      await full.getByRole('button',{name:'Use browser storage'}).click();
      await full.getByRole('heading',{name:'Browser storage is full'}).waitFor();
      await shot(full,'storage-full');
      await full.keyboard.press('Enter');
      await full.setViewportSize({width:1280,height:800});
      await full.locator('#web-storage-label').waitFor();
      await full.locator('#web-save-error').filter({hasText:'Browser storage is full'}).waitFor();
      await full.click('#web-save-retry');
      await shot(full,'autosave-full');
      const [copy]=await Promise.all([full.waitForEvent('download'),full.click('#web-save-copy')]);
      assert.equal(JSON.parse(fs.readFileSync(await copy.path(),'utf8')).deckSimulation,2);
      assert.equal(await full.evaluate(()=>localStorage.getItem('data').length),5*1024*1024-4);
      await full.click('#manage-robots');await full.click('#add-saved-robot');
      await full.fill('#robot-name','Practice robot');await full.click('#save-robot');
      await full.locator('#robot-form-error').filter({hasText:'no room to save this robot'}).waitFor();
      assert.equal(await full.evaluate(()=>localStorage.getItem('torque-web:robots')),null);
      await shot(full,'robot-full');await full.click('#cancel-robot-edit');
      await full.click('#robot-setup-tab');await full.click('#sim-setup-new');
      await full.getByLabel('Setup name',{exact:true}).fill('Practice project');await full.keyboard.press('Enter');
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
