'use strict';
// Exercise the browser build in embedded Chromium without loading the desktop app.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-embedded');
fs.mkdirSync(results,{recursive:true});

(async()=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torque-embedded-'));
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  let app;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    app=await _electron.launch({executablePath:process.env.DECK_ELECTRON||require('electron'),
      args:['--user-data-dir='+profile,'--disable-background-networking',path.join(__dirname,'fixtures/web-embedded.cjs')],
      env:env({TORQUE_EMBEDDED_TEST_URL:url})});
    const ctx=app.context();
    await isolate(ctx,url);
    await ctx.addInitScript(()=>Object.defineProperty(navigator,'serviceWorker',{value:undefined}));
    const p=await app.firstWindow({timeout:15000});
    p.setDefaultTimeout(15000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    // Leaving a temporary session asks first. Electron can close that question before Playwright answers it.
    p.on('dialog',d=>d.accept().catch(()=>{}));
    await p.goto(url);
    assert.match(await p.evaluate(()=>navigator.userAgent),/Electron\//);
    assert.equal(await p.evaluate(()=>typeof require),'undefined');
    const shot=name=>p.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    const storage=p.getByRole('button',{name:'Create library',exact:true});
    await storage.waitFor();
    assert.deepEqual(await p.locator('#web-folder-actions button:visible').allTextContents(),['Create library','Choose robot folder','Opt out']);
    await shot('welcome');
    await p.click('#web-opt-out');await p.click('#web-opt-confirm');
    await p.locator('#web-storage-label').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
    await p.reload();
    await storage.waitFor();
    await storage.click();
    await p.locator('#web-storage-label').filter({hasText:'Browser storage'}).waitFor();
    assert.equal(await p.evaluate(()=>window.deck.web),true);
    await p.click('#robot-setup-tab');
    await p.locator('#sim-save').waitFor();
    await shot('setup');
    await p.click('#drive-tab');
    await p.locator('#open-usb').waitFor();
    await p.reload();
    await p.locator('#web-storage-label').waitFor();
    await shot('drive');
    assert.deepEqual(errors,[]);
    console.log('Embedded Chromium passed welcome, temporary session, browser storage, Setup, Drive and reload.');
  }finally{
    await app?.close();
    server.close();
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:3});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
