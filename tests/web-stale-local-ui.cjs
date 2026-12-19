'use strict';
// Reproduce a local server upgrade with the old editor still controlled by
// its cache-first worker. Both versions share one disposable Chrome profile.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {once}=require('node:events');
const key='deck-simulation-project-v2';
const build=path.resolve(process.argv[2]||path.join(__dirname,'../dist/web/torque'));
const kit=path.resolve(__dirname,'../ui/assets/robots/strafer.glb.gz');
const out=path.resolve(__dirname,'../test-results/web-stale');

function previousSite(dir){
  // Keep only the old toolbar, an in-progress edit, and the persisted starter
  // clone. A stale boot.js also catches a new HTML page loading old scripts.
  fs.writeFileSync(path.join(dir,'index.html'),`<!doctype html><meta charset="utf-8"><title>Previous Torque</title>
    <header id="old-toolbar">Drive · Setup · Calibrate · Simulate · Export</header>
    <h1>Setup</h1><label>Setup name <input id="draft"></label>
    <script src="boot.js"></script>`);
  fs.writeFileSync(path.join(dir,'boot.js'),`
    const project={
      version:2,setupId:'legacy-team',setupName:'Team robot',controller:'ftc',setupDone:true,
      robot:{drivetrain:'mecanum',massLb:12.75,appearance:'custom',wheelDiameterMm:104},
      model:{id:'29b87ac594627fc6e10288b13cf8de5d.glb',name:'Starter Mecanum',units:'in',source:'step',bodyChassis:true}
    };
    const key='${key}';
    if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(project));
    document.querySelector('#draft').value=JSON.parse(localStorage.getItem(key)).setupName;
    document.querySelector('#draft').addEventListener('change',e=>{
      project.setupName=e.target.value;
      localStorage.setItem(key,JSON.stringify(project));
    });
    navigator.serviceWorker.register('./sw.js');
  `);
  fs.writeFileSync(path.join(dir,'sw.js'),`
    self.addEventListener('install',e=>e.waitUntil(caches.open('torque:'+self.registration.scope+':old')
      .then(cache=>cache.addAll(['./index.html','./boot.js']))));
    self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
    self.addEventListener('fetch',e=>{
      const url=new URL(e.request.url);
      if(url.pathname==='/torque/')url.pathname+='index.html';
      if(url.pathname==='/torque/index.html'||url.pathname==='/torque/boot.js')
        e.respondWith(caches.match(url.href,{ignoreSearch:true}));
    });
  `);
}

(async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'torque-prior-web-'));
  let root=temp,browser,server;
  try{
    previousSite(temp);
    fs.mkdirSync(out,{recursive:true});
    server=serve(()=>root,0);
    await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    const url=origin+'/torque/';
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    const errors=[];
    const editor=await ctx.newPage();
    editor.setDefaultTimeout(30000);
    editor.on('pageerror',e=>errors.push(e.message));
    await editor.goto(url);
    await editor.waitForFunction(()=>navigator.serviceWorker.controller);
    await editor.fill('#draft','Unfinished team name');
    // Replace the served files on this port. Existing clients still get v1,
    // even with a cache-busting search parameter.
    root=build;
    const stale=await editor.evaluate(async()=>await (await fetch('./?fresh=1')).text());
    assert.match(stale,/old-toolbar/);
    const [next]=await Promise.all([
      ctx.waitForEvent('serviceworker',{timeout:15000}),
      editor.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).update();})
    ]);
    await editor.waitForFunction(async()=>(await navigator.serviceWorker.getRegistration()).waiting?.state==='installed');
    assert.equal(await editor.inputValue('#draft'),'Unfinished team name');
    assert.ok(await editor.isVisible('#old-toolbar'));
    await editor.fill('#draft','Team robot after edit');
    await editor.press('#draft','Tab');
    await editor.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).setupName==='Team robot after edit',key);
    // Leave the previous worker's scope without clearing origin data, then
    // return in this same tab, as on a saved browser profile.
    await editor.goto('about:blank');
    // A synchronous return can race the activation event and reopen v1.
    await next.evaluate(()=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Updated worker did not activate')),15000);
      function check(){
        if(self.serviceWorker.state==='activated'){clearTimeout(timer);resolve();}
      }
      self.serviceWorker.addEventListener('statechange',check);check();
    }));
    const response=await editor.goto(url);
    assert.ok(response.fromServiceWorker());
    await editor.click('#web-browser-store');
    assert.equal(new URL(editor.url()).origin,origin);
    assert.equal(await editor.locator('#old-toolbar').count(),0);
    await editor.locator('#web-storage-label').waitFor();
    await editor.click('#robot-setup-tab');
    await editor.locator('#sim-setup strong').filter({hasText:'Team robot after edit'}).waitFor();
    assert.equal(await editor.inputValue('#sim-mass'),'12.75');
    await editor.click('#setup-tools-toggle');
    await editor.locator('#setup-tools-toggle[aria-expanded=true]').waitFor();
    await editor.click('#setup-tools-toggle');
    if(fs.existsSync(kit)){
      await editor.waitForFunction(()=>/Strafer.*in tall\./i.test(document.querySelector('#sim-mesh-size')?.textContent));
      await editor.click('#sim-setup-step-robot');await editor.locator('#sim-model-preview canvas').first().waitFor();
    }
    const saved=await editor.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
    assert.equal(saved.setupId,'legacy-team');
    if(fs.existsSync(kit)){
      assert.equal(saved.robot.appearance,'strafer');
      assert.equal(saved.model,null);
    }
    await editor.screenshot({path:path.join(out,'current.png'),animations:'disabled'});
    assert.deepEqual(errors,[]);
    console.log('PASS: leaving the old worker scope and returning in the same tab preserved the saved Setup edit.');
  }finally{
    await browser?.close();server?.close();
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
