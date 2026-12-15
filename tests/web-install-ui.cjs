'use strict';
// Download exactly what a student gets, then launch from a fresh folder
// without node_modules, Electron, network access or the source checkout.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const server=serve(undefined,0),home=fs.mkdtempSync(path.join(os.tmpdir(),'torque-student-'));
  const out=path.resolve(__dirname,'../test-results/web');fs.mkdirSync(out,{recursive:true});
  let browser,child,closed;
  try{
    await once(server,'listening');
    const address=port=>'http://127.0.0.1:'+port+'/torque/';
    browser=await chromium.launch({channel:'chrome',env:env()});
    async function open(url){
      const ctx=await browser.newContext({viewport:{width:1024,height:640}});
      await isolate(ctx,url);
      const p=await ctx.newPage();
      p.setDefaultTimeout(12000);
      await p.goto(url);await p.click('#web-browser-store');await p.locator('#web-storage-label').waitFor();
      return p;
    }
    const p=await open(address(server.address().port));
    await p.click('#more');await p.click('#menu-settings');await p.click('[data-settings-section=about]');
    await p.locator('#web-local-download').waitFor();
    await p.screenshot({path:path.join(out,'local-download.png'),animations:'disabled'});
    const [file]=await Promise.all([p.waitForEvent('download'),p.click('#web-local-download')]);
    assert.equal(file.suggestedFilename(),'Torque-Local.zip');
    const {unzipSync}=await import('../.cache/simulation-deps/node_modules/three/examples/jsm/libs/fflate.module.js');
    const copy=path.join(home,'Torque-Local');
    for(const [name,bytes] of Object.entries(unzipSync(fs.readFileSync(await file.path())))){
      const dest=path.resolve(home,name);
      assert.ok(dest.startsWith(copy+path.sep));
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.writeFileSync(dest,bytes);
    }
    await p.context().close();
    child=spawn(process.execPath,['start.cjs'],{cwd:copy,env:env({PORT:'0',HOME:home,USERPROFILE:home}),stdio:'pipe'});
    closed=once(child,'close');
    const url=await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('The local host did not start.')),8000);
      child.stdout.on('data',chunk=>{
        const url=String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\/torque\//);
        if(url){clearTimeout(timeout);resolve(url[0]);}
      });
      child.stderr.on('data',chunk=>{clearTimeout(timeout);reject(Error(String(chunk)));});
    });
    assert.equal((await fetch(new URL('/src/remote-host.cjs',url))).status,404);
    assert.equal((await fetch(new URL('/_torque/status',url))).status,404);
    const local=await open(url);
    await local.click('#robot-setup-tab');await local.locator('#sim-save').waitFor();
    await local.waitForFunction(()=>document.querySelector('#web-offline')?.textContent==='Ready offline');
    await local.screenshot({path:path.join(out,'installed-setup.png'),animations:'disabled'});
    await local.context().setOffline(true);await local.reload();await local.locator('#web-storage-label').waitFor();
    console.log('PASS: downloaded ZIP, ran node start.cjs in a clean directory, opened Setup, confirmed host isolation and reloaded offline.');
  }finally{
    if(child){child.kill();await closed;}
    await browser?.close();server.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
