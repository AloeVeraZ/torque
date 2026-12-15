'use strict';
// Real service workers in disposable profiles, with a simulated rollout on
// loopback. An existing robot should survive both routes to a new release.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const hash=data=>require('node:crypto').createHash('sha256').update(data).digest('base64');
const build=path.resolve(process.argv[2]||path.join(__dirname,'../dist/web/torque'));
const out=path.resolve(__dirname,'../test-results/web-refresh');
fs.mkdirSync(out,{recursive:true});

function previousRelease(dir){
  fs.cpSync(build,dir,{recursive:true});
  const index=path.join(dir,'index.html'),worker=path.join(dir,'sw.js');
  const script=fs.readFileSync(worker,'utf8');
  const files=JSON.parse(script.slice('const assets='.length,script.indexOf(',version=')));
  const version=/,version="([^"]+)";/.exec(script)[1];
  for(const file of ['refresh.html','refresh.js']){
    assert.ok(!(file in files),'Refresh must stay outside the app cache');
    fs.unlinkSync(path.join(dir,file));
  }
  // Previous builds lacked both a page revision and a revision in cache replies.
  const html=fs.readFileSync(index,'utf8').replace(' data-torque-build="'+version+'"','');
  assert.ok(!html.includes('data-torque-build='));
  fs.writeFileSync(index,html);
  files['index.html']='sha256-'+hash(html);
  const old=hash(JSON.stringify(files));
  assert.notEqual(old,version,'Stamped shells cannot reuse an unmarked release’s cache');
  const body=script.slice(script.indexOf('\n')).replace('postMessage({ok,version})','postMessage({ok})');
  fs.writeFileSync(worker,'const assets='+JSON.stringify(files)+',version='+JSON.stringify(old)+';'+body);
  return {old,version};
}

(async()=>{
  const previous=fs.mkdtempSync(path.join(os.tmpdir(),'torque-refresh-'));
  let source,browser,page;
  const server=serve(()=>source,0);
  try{
    const {old,version}=previousRelease(previous);
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    for(const recovery of [true,false]){
      source=previous;
      const ctx=await browser.newContext({viewport:{width:1280,height:720},reducedMotion:'reduce'});
      ctx.setDefaultTimeout(20000);
      await isolate(ctx,url);
      if(recovery)await ctx.addInitScript(()=>{
        window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Club',{create:true});
      });
      const errors=[];
      ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
      page=await ctx.newPage();
      const click=s=>page.click(s);
      const shot=label=>page.screenshot({path:path.join(out,label+'.png')});
      const ready=()=>page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();
      const project=()=>page.evaluate(async()=>{
        const team=window.TorqueWorkspace;
        if(!team)return JSON.parse(localStorage.getItem('deck-simulation-project-v2'));
        await team.flush();
        const robot=await team.dir.getDirectoryHandle('Team project');
        return JSON.parse(await (await (await robot.getFileHandle('Robot.json')).getFile()).text());
      });
      await page.goto(url);await click(recovery?'#web-folder-pick':'#web-browser-store');
      await ready();
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
      await click('#robot-setup-tab');await click('#sim-setup-new');
      const input=page.getByLabel('Setup name',{exact:true});
      await input.fill('Team project');await input.press('Enter');
      await page.locator('#sim-setup strong').filter({hasText:'Team project'}).waitFor();
      await page.fill('#sim-length','15.25');await page.keyboard.press('Tab');
      const original=await project();
      assert.equal(original.robot.length,15.25);
      assert.deepEqual(await page.evaluate(()=>caches.keys()),['torque:'+url+':'+old]);
      source=build;
      if(recovery){
        const editor=page;
        page=await ctx.newPage();
        await page.goto(url+'refresh.html');await page.bringToFront();
        await page.locator('#refresh-retry').waitFor();
        assert.match(await page.innerText('#refresh-status'),/close the other Torque tabs/i);
        assert.ok(await editor.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting));
        assert.equal(await editor.getAttribute('body','data-torque-build'),null);
        assert.equal(await editor.inputValue('#sim-length'),'15.25');
        await shot('close-other-tabs');
        await editor.waitForFunction(()=>!window.TorqueWorkspace.dirty);
        await editor.close();await page.bringToFront();
        await click('#refresh-retry');
        await page.waitForURL(url);
      }else{
        await page.evaluate(()=>window.dispatchEvent(new Event('online')));
        await page.waitForFunction(()=>document.querySelector('#web-offline button'));
        await click('#drive-tab');await shot('manual');
        await page.getByRole('button',{name:'Apply update'}).click();
        // Automatic activation cannot start until five seconds after this click.
        await page.waitForFunction(build=>document.body?.dataset.torqueBuild===build,version,{timeout:4500});
      }
      await ready();
      assert.equal(await page.getAttribute('body','data-torque-build'),version);
      assert.deepEqual(await page.evaluate(()=>caches.keys()),['torque:'+url+':'+version]);
      // The newly shipped demo also has to finish saving in the linked folder.
      await page.waitForFunction(()=>!window.TorqueWorkspace?.dirty);
      await ctx.setOffline(true);await page.reload();await ready();
      assert.equal(await page.getAttribute('body','data-torque-build'),version);
      await click('#robot-setup-tab');
      await page.locator('#sim-setup strong').filter({hasText:'Team project'}).waitFor();
      assert.equal(await page.inputValue('#sim-length'),'15.25');
      const reopened=await project();
      assert.equal(reopened.setupId,original.setupId);
      assert.deepEqual(reopened.robot,original.robot);
      assert.deepEqual(errors,[]);
      await ctx.close();
      console.log(recovery?'PASS: refresh page blocked a second tab, then upgraded a stale worker and reopened the linked robot offline.':
        'PASS: Apply update activated immediately and preserved the browser robot offline.');
    }
  }catch(error){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw error;
  }finally{
    await browser?.close();server.close();fs.rmSync(previous,{recursive:true,force:true,maxRetries:3});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
