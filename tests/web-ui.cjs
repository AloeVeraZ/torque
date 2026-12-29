'use strict';
// Real Chrome, isolated profile, no access to robot devices or hosts. Build before running.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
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
      await isolate(ctx,url);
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
    // A browser named Safari is let in by what it can do, not by its name (desktop Safari and Firefox are in web-entry-ui).
    await until('#web-title','Where should Torque save your robots');
    await shot('safari-name');await page.context().close();
    page=await testPage();
    await click('#web-browser-store');
    await until('#web-offline','Ready offline');
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    assert.equal(await page.locator('#connect-view #drive-input,#connect-view #web-maintenance').count(),0);
    assert.equal(await page.evaluate(async()=>(await window.deck.controllerInfo()).keyboardSlot),1);
    await click('#controller-1');await page.locator('#controller-dialog[open]').waitFor();await click('#controller-done');
    await shot('drive');
    await click('#simulate-tab');await click('#sim-active-path > button');
    const routes=page.locator('#sim-path-list [role=option]');
    await routes.first().waitFor();
    assert.ok((await routes.allTextContents()).some(s=>s.includes('IMU turn test')));
    await page.keyboard.press('Escape');await click('#drive-tab');
    await click('#more');await page.keyboard.press('End');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'menu-restart');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'menu-keyboard');
    assert.equal(await page.locator('#menu-updates').count(),0);
    assert.ok(await page.locator('#web-packages').isVisible());
    assert.ok(await page.locator('#web-backup').isVisible());
    await page.keyboard.press('Escape');
    await page.keyboard.press('Alt+Shift+Digit2');
    assert.equal(await page.getAttribute('#menu-settings','aria-current'),'page');
    await page.keyboard.press('Alt+Shift+Digit1');await page.locator('#open-usb').waitFor();
    await click('#more');await click('#web-packages');await click('#web-maintenance summary');await page.locator('#web-maintenance a').first().waitFor();await click('#web-packages-dialog form button');
    // Connect USB asks the browser's picker; closing it without a hub shows nothing.
    await page.evaluate(()=>{window.usbAsks=0;navigator.usb.requestDevice=async()=>{window.usbAsks++;throw new DOMException('No device selected.','NotFoundError');};});
    await click('#open-usb');await page.waitForFunction(()=>window.usbAsks===1);
    assert.equal(await page.isVisible('#web-hub'),false);
    // Same approved Hub, first held by another program, then released without unplugging.
    // The hub answers each step of the version check only once Torque has sent its part, as a real one does.
    const {replies}=require('./fixtures/adb-replies.cjs'),hello=replies(),versions=replies(),bye=replies();
    hello.reply('CNXN',0x01000000,4096,'device::\0');versions.reply('OKAY',7,1);
    versions.reply('WRTE',7,1,'Control Hub\n1.1.6\n7.1.2\nversionName=12.0\n');bye.reply('CLSE',7,1);
    await page.evaluate(([hello,...later])=>{
      const packets=[];
      const alternate={alternateSetting:0,interfaceClass:255,interfaceSubclass:66,interfaceProtocol:1,
        endpoints:['in','out'].map((direction,i)=>({type:'bulk',direction,endpointNumber:i+3,packetSize:64}))};
      const configuration={configurationValue:1,interfaces:[{interfaceNumber:2,claimed:false,alternate,alternates:[alternate]}]};
      const d=window.testHub={vendorId:0x2207,productId:0x0011,productName:'Control Hub v1.0',serialNumber:'TESTHUB',busy:true,
        configuration,configurations:[configuration],opened:false,
        async open(){this.opened=true;},async close(){this.opened=false;},
        async claimInterface(){if(this.busy)throw new DOMException('Busy','NetworkError');},
        async releaseInterface(){},
        async transferOut(n,data){
          const sent=new Uint8Array(data.buffer||data,data.byteOffset||0,data.byteLength),said=String.fromCharCode(...sent.subarray(0,4));
          // Each hello is answered with the size it asked for, which web/usb.js knows its own answer by.
          if(said==='CNXN'){const [head,...rest]=hello;packets.push([...head.slice(0,8),...sent.subarray(8,12),...head.slice(12)],...rest);this.wake?.();}
          if(/OPEN|OKAY/.test(said)){packets.push(...later.shift()||[]);this.wake?.();}
          return {status:'ok',bytesWritten:data.byteLength};},
        // Each packet takes a moment, as on a cable. After its script the hub stays quiet.
        transferIn(){return packets.length?new Promise(r=>setTimeout(()=>r({status:'ok',data:new DataView(Uint8Array.from(packets.shift()).buffer)}),1)):new Promise(r=>{this.wake=()=>{this.wake=null;r(this.transferIn());};});}};
      navigator.usb.getDevices=async()=>[d];
    },[hello,versions,bye].map(({reads})=>reads.map(b=>[...b])));
    await click('#open-usb');await until('#web-hub p','Another program has');
    await click('#web-release summary');
    await page.getByText('adb -t ID detach',{exact:true}).waitFor();await shot('usb-busy');
    assert.equal(await page.evaluate(()=>window.testHub.opened),false);
    await page.evaluate(()=>{window.testHub.busy=false;});await click('#web-retry');
    await until('#web-hub p','Connected');await until('#web-hub dl','12.0');
    assert.equal(await page.locator('#web-retry').isVisible(),false);
    await shot('usb-recovered');await click('#web-done');
    // Unplugging lets go of the hub, so Setup later sees no hub on the cable.
    await page.evaluate(()=>{navigator.usb.getDevices=async()=>[];const e=new Event('disconnect');e.device=window.testHub;navigator.usb.dispatchEvent(e);});
    await page.waitForFunction(()=>!window.testHub.opened);
    await click('#network-chip');await until('#wifi-summary','press Connect over Wi-Fi in Setup → Connect');await until('#robot-link-status','Plug in the Control Hub');await click('#network-chip');
    await click('#controller-1');await click('#input-source [data-source=keyboard]');
    await page.keyboard.down('w');await page.waitForFunction(async()=>((await window.deck.controllerInfo()).readings[0]?.axes[1]||0)<0);
    await page.keyboard.up('w');await click('#controller-done');
    // Done in the USB dialog opened the hub's Driver Station in Drive, which hides the connect panel; Close robot in the station brings it back.
    const station=page.frameLocator('#station-frame');await station.locator('#ds-close').waitFor();
    assert.equal(await page.isVisible('#recent-title'),false);await station.locator('#ds-close').click();
    await click('#drive-tab');await click('#manage-robots');await click('#add-saved-robot');
    await page.fill('#robot-name','Practice robot');await click('#save-robot');
    await until('#robot-list','Practice robot');
    await page.context().setOffline(true);
    await page.reload();await until('#web-offline','Ready offline');
    await click('#drive-tab');await click('#manage-robots');await until('#robot-list','Practice robot');
    // The hub opened over USB is saved too, so only the practice robot's row is deleted.
    await page.locator('#robot-list li,#robot-list>*').filter({hasText:'Practice robot'}).locator('.delete').last().click();await click('#robot-setup-tab');
    // Setup → Other now uses the inline IP form. Automatic discovery is desktop only.
    await click('#drive-tab');await click('#robot-setup-tab');await click('#sim-setup-step-connect');await click('.setup-connect [data-device=mm]');
    assert.equal(await page.isVisible('#rs-conn-mm'),false);
    await click('#setup-other-connect');await until('#setup-other-error','Enter an IP address');
    assert.equal(await page.getAttribute('#setup-other-ip','aria-invalid'),'true');
    await page.fill('#setup-other-ip','127.0.0.1');assert.ok(await page.isHidden('#setup-other-error'));
    await click('#drive-tab');await click('#open-wifi');
    // Connect over Wi-Fi never opens a browser tab: with no robot reachable, Drive stays on its own page and says why.
    await until('#page-status-title','Robot page unavailable');await until('#page-status-message','could not reach the robot at 192.168.43.1');
    assert.equal(await page.evaluate(()=>window.lastRobotTab),undefined);assert.equal(await page.isVisible('#page-status'),true);
    await click('#robot-setup-tab');
    await page.locator('#sim-save').waitFor();await shot('setup');
    // Setup → Connect is step 1 of five, with a separate choice of controller that survives switching tabs.
    assert.deepEqual(await page.$$eval('#setup-view .setup-flow .flow-group:not(.flow-tools) [data-flow]:not([hidden])',l=>l.map(b=>b.textContent)),['1Connect','2Robot','3Mechanisms','4Hubs','5Configure']);
    await click('#sim-setup-step-connect');await until('#rs-conn-status','Not connected. Connect by USB-C');
    assert.equal(await page.isVisible('#setup-other-ip'),true);
    await click('.setup-connect [data-device=hub]');
    assert.equal(await page.isVisible('#rs-conn-usb'),true);await shot('setup-connect');await click('.setup-connect [data-device=mm]');assert.equal(await page.isVisible('#setup-other-ip'),true);
    await click('#sim-setup-step-robot');
    assert.equal(await page.evaluate(()=>document.querySelector('#setup-view .setup-flow [data-here]')?.dataset.flow),'robot');
    const file=page.waitForEvent('download');await click('#sim-save');
    const raw=fs.readFileSync(await (await file).path(),'utf8');assert.equal(JSON.parse(raw).deckSimulation,2);
    await click('#setup-view .setup-flow [data-flow=setup]');
    // With no hub on the cable, Setup says where to connect one.
    await click('#rs-read');await page.getByText(/Plug in the Control Hub with USB-C(,| and press Connect .*,) or join its Wi-Fi/).filter({visible:true}).first().waitFor();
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
    await click('#setup-tools-toggle');
    for(const kind of ['axon','swyft']){
      await click('#setup-tools [data-flow='+kind+']');
      await page.locator('#setup-tools-toggle').waitFor();
      await page.locator('[data-web-connect='+kind+']').waitFor();await shot(kind);
    }
    await click('#calibrate-tab');await page.locator('#cal-gate').waitFor();
    assert.equal(await page.locator('#cal-imucal [data-fca-problem]').filter({hasText:'Connect the selected robot'}).count(),0);
    // After unplugging, Calibrate requires live hardware even for the starter preset.
    await until('#cal-gate','Connect your Control Hub by USB-C or over Wi-Fi');
    assert.equal(await page.isVisible('#calibrate-view [data-sample-banner]'),false);
    await page.locator('#cal-reconnect').waitFor();await shot('calibrate');
    await click('#simulate-tab');
    await until('#sim-plan-status','Route ready');
    await click('[data-tab=run]');await page.selectOption('#sim-speed','4');await click('#sim-run');
    await until('#sim-run-status','Finished in|Practice is over');
    await shot('run');
    await click('#sim-tab-video');await until('#studio-meta','long');await shot('video');
    await click('#export-tab');await click('#export-auto-tab-files');await click('#sim-export-formats > summary');await page.locator('#sim-export-pp').waitFor();
    const route=page.waitForEvent('download');await click('#sim-export-pp');
    const download=await route;assert.match(download.suggestedFilename(),/\.pp$/);assert.ok(fs.statSync(await download.path()).size>50);
    const code=page.waitForEvent('download');await click('#sim-export-onbot');
    const source=await code;
    assert.match(source.suggestedFilename(),/\.(java|zip)$/);assert.ok(fs.statSync(await source.path()).size>500);
    await shot('export');
    await click('#robot-setup-tab');await click('#setup-view [data-flow=robot]');
    const pick=page.waitForEvent('filechooser');await click('#sim-open');
    const reopened=path.join(results,'Reopened.json');fs.writeFileSync(reopened,raw);// a project with its CAD is over the 50 MB Playwright allows as a buffer
    await (await pick).setFiles(reopened);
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
    console.log('PASS: Chrome gate, menu navigation, USB picker, busy and recovered hub, keyboard, offline reload, library, console link, project round trip, XML, STEP import, programmers, offline calibration gate, run, video editor, path and Java export, hardware.py edit.');
  }catch(error){
    if(page&&!page.isClosed()){
      await page.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
      console.log((await page.locator('body').innerText()).slice(0,1350));
    }
    throw error;
  }finally{await browser.close();server?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
