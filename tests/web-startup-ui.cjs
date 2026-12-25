'use strict';
// A script that does not arrive: Torque reloads once by itself, then says why it could not start.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict');

(async()=>{
  const server=serve(undefined,0);
  let browser;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    // Without the service worker, so that each failure here is one this test made. fail(n): whether the nth request fails.
    async function visit(file,fail,init,more){
      const ctx=await browser.newContext({viewport:{width:1366,height:660},serviceWorkers:'block'});
      await isolate(ctx,url);
      let asked=0,loads=0;
      await ctx.route('**/'+file,route=>fail(++asked)?route.abort():route.fallback());
      if(init)await ctx.addInitScript(init);
      await more?.(ctx);
      const page=await ctx.newPage();page.setDefaultTimeout(20000);
      page.on('framenavigated',frame=>{if(frame===page.mainFrame())loads++;});
      await page.goto(url,{waitUntil:'commit'});
      return {ctx,page,loads:()=>loads,asked:()=>asked};
    }
    const store=async page=>{await page.click('#web-browser-store');};
    const title=page=>page.locator('#web-title').filter({hasText:'Torque couldn’t start'}).waitFor();
    for(const file of ['startup.js','sim-export.js']){
      const once=await visit(file,n=>n===1);
      await store(once.page);
      await once.page.locator('#manage-robots').waitFor();
      await once.page.waitForFunction(()=>!document.body.classList.contains('web-loading')&&!document.querySelector('#web-welcome'));
      assert.equal(once.loads(),2,file+' failed once');
      await once.ctx.close();

      const never=await visit(file,()=>true);
      if(file!=='startup.js')await store(never.page);
      await title(never.page);
      const note=await never.page.innerText('#web-note');
      assert.ok(note.startsWith(file+' did not load.'),note);
      assert.match(note,/connection and the free space on this device, then reload Torque/);
      await never.page.waitForTimeout(2500);
      assert.deepEqual([never.loads(),never.asked()],[2,2],file+' never arrives');
      // The student's own reload is a new try, with no second automatic one.
      await never.page.reload();await title(never.page);
      await never.page.waitForTimeout(1500);
      assert.equal(never.loads(),3);
      await never.ctx.close();
    }
    // A tab that can't remember its reload doesn't start one, and being offline is said only when it is so.
    const full=await visit('sim-export.js',()=>true,()=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(key==='torque-web:retried')throw new DOMException('Full','QuotaExceededError');
        return set.call(this,key,value);
      };
      Object.defineProperty(navigator,'onLine',{get:()=>false});
    });
    await store(full.page);
    await title(full.page);
    assert.equal(await full.page.innerText('#web-note'),'You are offline and sim-export.js is not saved on this device. Reconnect to the internet, then reload Torque.');
    await full.page.waitForTimeout(1500);
    assert.equal(full.loads(),1);
    await full.ctx.close();
    // A reload the browser never answers is asked for again after 5 s; when that is lost too, the page says what to do.
    for(const answered of [true,false]){
      let pages=0;
      // Playwright can't look into a page with a reload under way, so the page tells its words.
      const words=[];
      const lost=await visit('startup.js',n=>n===1,()=>setInterval(()=>console.log(document.querySelector('#web-note')?.textContent),500),async ctx=>{
        ctx.on('console',message=>words.push(message.text()));
        await ctx.route(url,route=>{if(++pages===1||answered&&pages===3)return route.fallback();});
      });
      if(answered)await lost.page.locator('#web-browser-store').waitFor();
      else{
        await new Promise(resolve=>setTimeout(resolve,12000));
        assert.equal(words.at(-1),'Close this tab, then open Torque again.');
      }
      assert.equal(pages,3);
      await lost.ctx.close();
    }
    // A new version on its way takes over before the reload: Chrome never answers a reload the old worker gets just as it is stopped.
    const taken=await visit('startup.js',n=>n===1,()=>{
      if(sessionStorage.getItem('order'))return;
      const order=[],note=what=>{order.push(what);sessionStorage.setItem('order',order.join(' '));};
      const registration={scope:new URL('./',location.href).href,waiting:{postMessage(data,[port]){port.postMessage('failed');}}};
      const workers=Object.assign(new EventTarget(),{getRegistration:async()=>registration,controller:{postMessage(data){
        note(data);
        setTimeout(()=>{registration.waiting=null;note('takeover');},300);
      }}});
      Object.defineProperty(navigator,'serviceWorker',{value:workers,configurable:true});
      addEventListener('pagehide',()=>note('reload'));
    });
    await taken.page.locator('#web-browser-store').waitFor();
    const order=(await taken.page.evaluate(()=>sessionStorage.getItem('order'))).split(' ');
    assert.equal(order[0],'torque-wake');
    assert.ok(order.indexOf('takeover')>0&&order.indexOf('takeover')<order.indexOf('reload'),order.join(' '));
    await taken.ctx.close();
    console.log('PASS: Torque opened by itself after a script failed once, stopped after one reload when it kept failing, never reloaded when the tab could not remember it, asked again for a lost reload, and let a new version take over first.');
  }finally{
    await browser?.close();server.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
