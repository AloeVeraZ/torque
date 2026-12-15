'use strict';
// Real Chrome, isolated profile, no access to robot devices or hosts. Build before running.
const {env}=require('./no-robot.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=process.env.TORQUE_WEB_ORIGIN==='pages'?null:serve(undefined,0);
  if(server)await new Promise(resolve=>server.once('listening',resolve));
  const url=server?'http://127.0.0.1:'+server.address().port+'/torque/':'https://aloeveraz.github.io/torque/';
  const browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
  let page;
  try{
    const errors=[];
    async function testPage(options={}){
      const ctx=await browser.newContext({viewport:{width:1280,height:800},...options});
      await ctx.addInitScript(()=>{
        // Record robot tab destinations without opening another origin or touching a Hub.
        window.open=()=>({location:{replace:url=>{window.lastRobotTab=url;}}});
        // Prevent both existing grants and new USB, serial, HID or camera requests.
        const usb=new EventTarget();
        usb.getDevices=async()=>[];
        usb.requestDevice=async()=>{throw new DOMException('Denied','SecurityError');};
        for(const key of ['usb','hid','serial','mediaDevices'])Object.defineProperty(navigator,key,{value:key==='usb'?usb:undefined});
        for(const key of ['showSaveFilePicker','showOpenFilePicker','showDirectoryPicker'])Object.defineProperty(window,key,{value:undefined});
      });
      await ctx.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
      const p=await ctx.newPage();
      p.setDefaultTimeout(server?12000:90000);
      p.on('pageerror',e=>{errors.push(e.message);console.error(e);});
      p.on('response',r=>{if(!r.ok())errors.push(r.status()+' '+r.url());});
      await p.goto(url);return p;
    }
    const click=selector=>page.locator(selector).click();
    const shot=name=>page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    const until=(selector,re)=>page.waitForFunction(([s,re])=>new RegExp(re).test(document.querySelector(s)?.textContent),[selector,re]);
    page=await testPage({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.5 Safari/605.1.15'});
    await until('#web-title','supported browser');
    assert.equal(await page.evaluate(()=>!!window.deck),false);
    await shot('unsupported');await page.context().close();
    page=await testPage();
    await until('#web-offline','Ready offline');
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await shot('drive');
    await click('#more');await page.keyboard.press('End');
    assert.ok(await page.evaluate(()=>document.activeElement.closest('#menu')&&!document.activeElement.closest('[hidden]')));
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'menu-keyboard');
    await click('#menu-updates');
    await until('#update-version','Web');await click('#update-check');await until('#update-status','up to date');
    await shot('updates');await click('#update-close');
    await page.keyboard.press('Alt+Shift+Digit2');
    assert.equal(await page.getAttribute('#menu-settings','aria-current'),'page');
    await page.keyboard.press('Alt+Shift+Digit1');await page.locator('#open-usb').waitFor();
    await click('#web-maintenance summary');await page.locator('#web-maintenance a').first().waitFor();await click('#web-maintenance summary');
    await click('#open-usb');await until('#web-hub p','permissions');await shot('usb');await click('#web-done');
    // Same approved Hub, first held by another client, then released without unplugging.
    const {reply,reads}=require('./fixtures/adb-replies.cjs').replies();
    reply('CNXN',0x01000000,4096,'device::\0');reply('OKAY',7,1);
    reply('WRTE',7,1,'Control Hub\nREV\n1.1.6\n7.1.2\nversionName=12.0\n');reply('CLSE',7,1);
    await page.evaluate(packets=>{
      const alternate={alternateSetting:0,interfaceClass:255,interfaceSubclass:66,interfaceProtocol:1,
        endpoints:['in','out'].map((direction,i)=>({type:'bulk',direction,endpointNumber:i+3,packetSize:64}))};
      const d=window.testHub={vendorId:0x2207,productId:0x0011,productName:'Control Hub v1.0',busy:true,
        configuration:{interfaces:[{interfaceNumber:2,alternate,alternates:[alternate]}]},
        async open(){this.opened=true;},async close(){this.opened=false;},
        async claimInterface(){if(this.busy)throw new DOMException('Busy','NetworkError');},
        async releaseInterface(){this.released=true;},
        async transferOut(n,data){return {status:'ok',bytesWritten:data.byteLength};},
        async transferIn(){return {status:'ok',data:new DataView(Uint8Array.from(packets.shift()).buffer)};}};
      navigator.usb.getDevices=async()=>[d];
    },reads.map(b=>[...b]));
    await click('#open-usb');await until('#web-hub p','could not claim');
    await until('#web-hub dl','2207:0011');await click('#web-release summary');
    await page.getByText('adb -t ID detach',{exact:true}).waitFor();await shot('usb-busy');
    assert.equal(await page.evaluate(()=>window.testHub.opened),false);
    await page.evaluate(()=>{window.testHub.busy=false;});await click('#web-retry');
    await until('#web-hub p','Version check complete');await until('#web-hub dl','12.0');
    assert.equal(await page.evaluate(()=>window.testHub.released&&!window.testHub.opened),true);
    assert.equal(await page.locator('#web-retry').isVisible(),false);
    await shot('usb-recovered');await click('#web-done');
    await click('#network-chip');await until('#wifi-summary','computer');await click('#network-chip');
    await click('#controller-1');await click('#input-source [data-source=keyboard]');
    await page.keyboard.down('w');await page.waitForFunction(async()=>((await window.deck.controllerInfo()).readings[0]?.axes[1]||0)<0);
    await page.keyboard.up('w');await click('#controller-done');
    await click('#manage-robots');await click('#add-saved-robot');
    await page.fill('#robot-name','Practice robot');await click('#save-robot');
    await until('#robot-list','Practice robot');
    await page.context().setOffline(true);
    await page.reload();await until('#web-offline','Ready offline');
    await click('#manage-robots');await until('#robot-list','Practice robot');
    await click('#robot-list .delete');await click('#robot-setup-tab');
    await click('#drive-tab');await click('#open-wifi');
    assert.equal(await page.evaluate(()=>window.lastRobotTab),'http://192.168.43.1:8080/');
    await click('#robot-setup-tab');
    await page.locator('#sim-save').waitFor();await shot('setup');
    const file=page.waitForEvent('download');await click('#sim-save');
    const raw=fs.readFileSync(await (await file).path(),'utf8');assert.equal(JSON.parse(raw).deckSimulation,2);
    await click('#setup-view .setup-flow [data-flow=setup]');
    await click('#rs-read');await until('#web-hub p','permissions');await click('#web-done');
    const xml=page.waitForEvent('download');await click('[data-cfg="virtual-file"]');
    assert.match(fs.readFileSync(await (await xml).path(),'utf8'),/<Robot\b/);await shot('hubs');
    await click('[data-cfg="virtual-edit"]');await page.locator('#rs-step-configure').waitFor();
    const step=require('../ui/field-camera-print.js').makeFiles({kind:'one-colour',sizeMm:32,tags:[{role:'robot',id:3}]}).files.find(f=>f.name.endsWith('.step'));
    const mesh=await page.evaluate(async text=>{
      const file=new File([text],'tag.step');
      const data=await window.deck.simFile('model-drop',{file:window.deck.simDropPath(file)});
      return [data.kind,data.triangles];
    },step.data.toString());
    assert.equal(mesh[0],'step');assert.ok(mesh[1]>0);
    for(const kind of ['axon','swyft']){
      await click('#setup-tools [data-flow='+kind+']');
      await page.locator('[data-web-connect='+kind+']').waitFor();await shot(kind);
    }
    await click('#calibrate-tab');await click('#cal-gate-sim');await page.locator('[data-sample-banner]:visible').first().waitFor();await shot('calibrate');
    await click('#simulate-tab');
    await until('#sim-plan-status','Route ready');
    await click('[data-tab=run]');await page.selectOption('#sim-speed','4');await click('#sim-run');
    await until('#sim-run-status','Finished in|Practice is over');
    await shot('run');
    await click('#sim-tab-video');await until('#studio-meta','long');await shot('video');
    await click('#export-tab');await click('#sim-export-formats > summary');await page.locator('#sim-export-pp').waitFor();
    const route=page.waitForEvent('download');await click('#sim-export-pp');
    const download=await route;assert.match(download.suggestedFilename(),/\.pp$/);assert.ok(fs.statSync(await download.path()).size>50);
    const code=page.waitForEvent('download');await click('#sim-export-onbot');
    const source=await code;
    assert.match(source.suggestedFilename(),/\.(java|zip)$/);assert.ok(fs.statSync(await source.path()).size>500);
    await shot('export');
    await click('#robot-setup-tab');await click('#setup-view [data-flow=robot]');
    const pick=page.waitForEvent('filechooser');await click('#sim-open');
    await (await pick).setFiles({name:'Reopened.json',mimeType:'application/json',buffer:Buffer.from(raw)});
    await until('#start-status','Opened Reopened');
    await click('#rs-control-card [data-controller=motionmodule]');
    await page.locator('#rs-control-card [data-controller=motionmodule][aria-pressed=true]').waitFor();
    await click('#setup-view .setup-flow [data-flow=configure]');
    const hardware=page.waitForEvent('filechooser');await click('[data-mm-import]');
    await (await hardware).setFiles(path.join(__dirname,'fixtures/motionmodule/hardware.py'));
    await page.fill('[data-mm-name="5"]','leftDrive');await page.keyboard.press('Tab');
    const copy=page.waitForEvent('download');await click('[data-mm-file]');
    assert.match(fs.readFileSync(await (await copy).path(),'utf8'),/leftDrive/);
    assert.ok(await page.locator('[data-mm-servo-name]').first().evaluate(e=>e.clientWidth>=160));
    await shot('motion-module');
    assert.deepEqual(errors,[]);
    console.log('PASS: Chrome gate, updates, USB denial, keyboard, offline reload, library, console link, project round trip, XML, STEP import, programmers, simulated calibration, run, video editor, path and Java export, hardware.py edit.');
  }catch(error){
    if(page&&!page.isClosed()){
      await page.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
      console.log((await page.locator('body').innerText()).slice(0,1350));
    }
    throw error;
  }finally{await browser.close();server?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
