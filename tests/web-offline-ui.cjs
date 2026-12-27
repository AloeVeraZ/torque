'use strict';
// A reload in the same tab can use memory. Check a new Chrome process as well.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');

(async()=>{
  const hosted=process.env.TORQUE_WEB_ORIGIN==='pages';
  const server=hosted?null:serve(undefined,0);
  if(server)await new Promise(resolve=>server.once('listening',resolve));
  const url=hosted?'https://aloeveraz.github.io/torque/':'http://127.0.0.1:'+server.address().port+'/torque/';
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torque-web-offline-'));
  async function visit(offline){
    const ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,env:env(),offline});
    try{
      await isolate(ctx,url);
      const page=await ctx.newPage();
      page.setDefaultTimeout(hosted?90000:30000);
      const res=await page.goto(url);
      assert.equal(res.status(),200);
      if(!offline)await page.locator('#web-browser-store').click();
      if(offline)assert.ok(res.fromServiceWorker(),'the offline worker served the bookmark');
      await page.waitForFunction(()=>document.querySelector('#web-offline')?.textContent==='Ready offline');
      if(!offline&&!hosted){
        // Remove a lazy resource. The application must restore it on the next
        // online launch before announcing it is ready to use offline.
        const erased=await page.evaluate(async()=>{
          const name=(await caches.keys()).find(k=>k.startsWith('torque:'+location.href+':'));
          return (await caches.open(name)).delete(new URL('THEMES.txt',location.href));
        });
        assert.equal(erased,true);
        await page.reload();
        await page.waitForFunction(()=>document.querySelector('#web-offline')?.textContent==='Ready offline');
        assert.equal(await page.evaluate(async()=>!!await caches.match(new URL('THEMES.txt',location.href))),true);
      }
      await page.click('#drive-tab');await page.click('#manage-robots');
      if(!offline){
        await page.locator('#add-saved-robot').click();
        await page.fill('#robot-name','Offline practice');
        await page.locator('#save-robot').click();
      }
      await page.locator('#robot-list').getByText('Offline practice',{exact:true}).first().waitFor();
      return await page.evaluate(async()=>{
        const names=(await caches.keys()).filter(name=>name.startsWith('torque:'+location.href+':'));
        return (await (await caches.open(names[0])).keys()).length;
      });
    }finally{await ctx.close();}
  }
  try{
    const count=await visit(false);
    assert.ok(count>0);
    if(server)await new Promise(resolve=>server.close(resolve));
    assert.equal(await visit(true),count);
    console.log('PASS: saved robot and '+count+' cached assets survived closing Chrome and opening the bookmark offline.');
  }finally{
    if(server?.listening)server.close();
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
