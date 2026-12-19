'use strict';
// Run only against disposable browser data and an emulated team directory.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium,webkit,devices}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/web-restart');
fs.mkdirSync(out,{recursive:true});
async function run(engine,url,mobile){
  const browser=await engine.launch({env:env(),headless:true,...(!mobile?{channel:'chrome'}:{})});
  const errors=[];
  try{
    const ctx=await browser.newContext({...(mobile?devices['iPhone 13']:{}),reducedMotion:'reduce'});
    await isolate(ctx,url);
    if(!mobile)await ctx.addInitScript(()=>{
      if(sessionStorage.getItem('test-folder')!=='yes')return;
      window.teamRoot=async()=> (await navigator.storage.getDirectory()).getDirectoryHandle('Robotics',{create:true});
      window.showDirectoryPicker=async()=>window.teamRoot();
      window.teamFile=async()=> (await (await (await window.teamRoot()).getFileHandle('Torque.json')).getFile()).text();
    });
    const page=await ctx.newPage();page.setDefaultTimeout(12000);
    page.on('pageerror',err=>errors.push(err.message));
    const click=s=>mobile?page.tap(s):page.click(s);
    const visible=s=>page.locator(s).waitFor();
    const shot=name=>page.screenshot({path:path.join(out,(mobile?'phone-':'desktop-')+name+'.png'),scale:'css'});
    const ready=async()=>{await visible('#drive-tab');await page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();};
    const open=async()=>{
      await click('#more');
      // A linked folder puts Change robot folder (web/startup.js) directly above Restart.
      const above=await page.evaluate(()=>window.TorqueWorkspace?'Change robot folder':'Licenses and credits');
      assert.deepEqual(await page.locator('#menu [role=menuitem]:visible').evaluateAll(bs=>bs.slice(-2).map(b=>b.innerText.trim())),[above,'Restart']);
      assert.equal(await page.locator('#menu-updates').count(),0);
      assert.ok(await page.locator('#menu-restart').evaluate(button=>{
        const box=button.getBoundingClientRect();
        return box.bottom<=innerHeight&&box.top>=0&&button.contains(document.elementFromPoint(box.x+10,box.y+10));
      }),'Restart must be on screen before scrolling');
      await shot(page.viewportSize().height<400?'short-menu':'menu');
      if(!mobile){
        await page.keyboard.press('End');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'menu-restart');
        await page.keyboard.press('ArrowDown');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'menu-keyboard');
      }
      await click('#menu-restart');await visible('#web-restart[open]');
      assert.match(await page.innerText('#web-restart-warning'),/permanently deletes/);
    };
    const reset=async()=>{
      await click('#web-restart-ok');
      await visible('#web-browser-store');
      assert.equal(await page.locator('#web-folder-resume').isVisible(),false);
      assert.equal(await page.locator('#drive-tab').count(),0);
    };
    await page.goto(url);await visible('#web-browser-store');await shot('first');
    await click('#web-browser-store');await ready();
    await click('#robot-setup-tab');await click('#sim-setup-new');
    const field=page.getByRole('textbox',{name:'Setup name'});
    await field.fill('Discard this project');await field.press('Enter');
    await page.locator('#sim-setup strong').filter({hasText:'Discard this project'}).waitFor();
    const hasRoot=await page.evaluate(async()=>{
      localStorage.setItem('other-site','keep');
      localStorage.setItem('deck-reduce-motion','off');
      sessionStorage.setItem('other-session','keep');
      sessionStorage.setItem('torque-test','discard');
      const root=await navigator.storage.getDirectory().catch(()=>null);
      if(root)for(const name of ['torque-update-v1','other-app.dat'])await root.getFileHandle(name,{create:true});
      await window.deck.fonts('save',{name:'Test font'});
      await window.deck.simFile('model-save',{name:'discard.glb',bytes:new Uint8Array([1,2,3])});
      return !!root;
    });
    assert.ok(mobile||hasRoot);
    const originalSize=page.viewportSize();
    await page.setViewportSize({width:760,height:350});
    await open();await shot('short-confirm');
    await page.setViewportSize(originalSize);
    await click('#web-restart button.secondary');await visible('#sim-setup-new');
    assert.match(await page.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),/Discard this project/);
    await click('#more');await click('#menu-settings');await click('[data-settings-section=about]');
    await visible('#about-reset');await shot('about');
    await click('#about-reset');await visible('#web-restart[open]');await shot('confirm');
    await click('#web-restart button.secondary');
    if(!mobile){
      const other=await ctx.newPage();await other.goto(url);await other.waitForSelector('#drive-tab');
      await open();await click('#web-restart-ok');await visible('#web-restart [role=alert]');
      assert.match(await page.innerText('#web-restart [role=alert]'),/other Torque tabs/);
      await other.close();
      // A full profile must still be able to restart without a stale
      // "storage is full" warning after the very data filling it was removed.
      await page.evaluate(()=>{
        for(let n=1024*1024;n>=16;n/=2){
          const chunk='x'.repeat(n);
          try{
            for(let i=0;i<20;i++)localStorage.setItem('torque-fill-'+n+'-'+i,chunk);
          }catch(e){if(e.name!=='QuotaExceededError')throw e;}
        }
      });
    }else await open();
    await ctx.setOffline(true);
    await reset();
    const data=await page.evaluate(async hasRoot=>{
      const files=[];
      if(hasRoot)for await(const key of (await navigator.storage.getDirectory()).keys())files.push(key);
      return {local:Object.keys(localStorage),session:Object.keys(sessionStorage),files,
        db:indexedDB.databases?(await indexedDB.databases()).map(o=>o.name):[]};
    },hasRoot);
    assert.deepEqual(data.local,['other-site']);assert.deepEqual(data.session,['other-session']);
    if(hasRoot)assert.ok(data.files.includes('other-app.dat')&&!data.files.includes('torque-update-v1'));
    assert.ok(!data.db.includes('torque-files')&&!data.db.includes('torque-appearance'));
    await shot('reset');
    if(!mobile){
      await click('#web-browser-store');await ready();
      await page.evaluate(()=>sessionStorage.setItem('test-folder','yes'));
      await open();await reset();
      await click('#web-folder-pick');await ready();
      await click('#robot-setup-tab');await click('#sim-setup-new');await field.fill('Keep these wheels');await field.press('Enter');
      await page.waitForFunction(async()=>!window.TorqueWorkspace.dirty&&(await window.teamFile()).includes('Keep these wheels'));
      await page.evaluate(async()=>{
        const dir=await window.teamRoot();
        const notes=await dir.getFileHandle('team notes.txt',{create:true});
        const writer=await notes.createWritable();await writer.write('keep');await writer.close();
      });
      await open();await shot('archive-confirm');
      assert.match(await page.innerText('#web-restart-backup'),/dated folder inside reset/);
      await click('#web-restart button.secondary');
      assert.deepEqual(await page.evaluate(async()=>Array.fromAsync((await teamRoot()).keys()).then(keys=>keys.filter(k=>k==='reset'))),[]);
      await open();const original=await page.evaluate(()=>window.teamFile());
      // A student may already have a file called reset. Never overwrite it
      // or clear the browser data if the folder cannot be archived.
      await page.evaluate(async()=>{await (await teamRoot()).getFileHandle('reset',{create:true});});
      await click('#web-restart-ok');await visible('#web-restart [role=alert]');
      assert.match(await page.innerText('#web-restart [role=alert]'),/file named “reset”/);
      assert.equal(await page.evaluate(()=>window.teamFile()),original);
      await page.evaluate(async()=>{await (await teamRoot()).removeEntry('reset');});
      await reset();
      const archive=await page.evaluate(async()=>{
        const dir=await teamRoot();
        const read=async(parent,name)=>(await (await parent.getFileHandle(name)).getFile()).text();
        const reset=await dir.getDirectoryHandle('reset');
        const [stamp]=await Array.fromAsync(reset.keys());
        const backup=await reset.getDirectoryHandle(stamp);
        const robot=await backup.getDirectoryHandle('Keep these wheels');
        return {stamp,live:await Array.fromAsync(dir.keys()),text:await read(backup,'Torque.json'),
          robot:JSON.parse(await read(robot,'Robot.json')).setupName,notes:await read(dir,'team notes.txt')};
      });
      assert.equal(archive.text,original);assert.equal(archive.robot,'Keep these wheels');assert.equal(archive.notes,'keep');
      assert.deepEqual(archive.live.sort(),['reset','team notes.txt']);
      assert.match(archive.stamp,/^\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}$/);
      assert.ok((await page.innerText('#web-reset-saved')).includes('reset/'+archive.stamp));
      await shot('archive-reset');
      await click('#web-folder-pick');await ready();await click('#robot-setup-tab');
      await page.waitForFunction(async()=>!window.TorqueWorkspace.dirty&&!(await window.teamFile()).includes('Keep these wheels'));
      assert.doesNotMatch(await page.innerText('#sim-setup'),/Keep these wheels/);
      await open();await reset();
      await page.evaluate(stamp=>{
        window.showDirectoryPicker=async()=> (await (await teamRoot()).getDirectoryHandle('reset')).getDirectoryHandle(stamp);
      },archive.stamp);
      await click('#web-folder-pick');await ready();await click('#robot-setup-tab');
      await page.locator('#sim-setup strong').filter({hasText:'Keep these wheels'}).waitFor();
    }else{
      await click('#web-browser-store');await ready();await click('#robot-setup-tab');
      assert.doesNotMatch(await page.innerText('#sim-setup'),/Discard this project/);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',mobile?'Mobile WebKit':'Chrome', 'restart, cancellation, offline reopening and storage isolation');
  }finally{await browser.close();}
}
(async()=>{
  const server=serve(undefined,0);
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    await run(chromium,url,false);await run(webkit,url,true);
  }finally{server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
