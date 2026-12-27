'use strict';
// Touch sessions use the browser's own storage and file download path. No desktop
// file handles, USB devices or connections to robot networks are available here.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const pw=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/web-mobile');
fs.mkdirSync(out,{recursive:true});

async function check(browser,url,label,device){
  const ctx=await browser.newContext({...device,reducedMotion:'reduce'});
  let page;
  const shot=view=>page.screenshot({path:path.join(out,label+'-'+view+'.png'),scale:'css'});
  try{
    await isolate(ctx,url);
    await ctx.addInitScript(label=>{
      // Chrome on Android has WebUSB, so it keeps it; Safari has none.
      if(label!=='android')navigator.usb=undefined;
      if(label==='ipad'){
        // Safari can request a desktop site, including the Mac user agent.
        Object.defineProperty(navigator,'platform',{value:'MacIntel'});
        Object.defineProperty(navigator,'maxTouchPoints',{value:5});
      }
    },label);
    page=await ctx.newPage();page.setDefaultTimeout(url.startsWith('https:')?90000:15000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const tap=selector=>page.locator(selector).tap();
    const selected=name=>page.locator('#sim-setup strong').filter({hasText:name}).waitFor();
    async function view(tab,id=tab){
      await tap('#'+tab+'-tab');
      await page.locator('#'+id+'-view').waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+' '+id+' overflows');
      await shot(id);
    }

    await page.goto(url);
    const optOut=page.locator('#web-opt-out');
    await optOut.waitFor();
    await page.locator('#web-project-pick').waitFor();
    assert.deepEqual(await page.locator('#web-folder-actions button:visible').allTextContents(),['Create library','Choose robot folder','Opt out']);
    await shot('welcome');
    assert.ok(await page.locator('#web-folder-pick').isHidden());
    assert.ok(await page.evaluate(label=>!window.showDirectoryPicker&&(label==='android')===!!navigator.usb,label));
    await optOut.tap();
    const warning=page.getByRole('dialog',{name:'Are you sure?'});
    await warning.waitFor();
    await shot('opt-out');
    await warning.getByRole('button',{name:'Cancel'}).tap();
    await optOut.tap();await tap('#web-opt-confirm');
    await page.locator('#web-storage-label').filter({hasText:'Temporary session'}).waitFor({state:'attached'});
    // Rotate without closing the editor. The field must remain usable beside the
    // tablet controls, and thin phones need a way to scroll past it.
    const original=page.viewportSize();
    await tap('#simulate-tab');
    for(const tab of ['plan','run']){
      await tap('#sim-tab-'+tab);
      await page.locator('#simulation-view[data-tab='+tab+'] .sim-stage').waitFor();
      for(const [width,height] of label==='ipad'?[[768,1024],[1024,768]]:[[320,568],[640,360]]){
        await page.setViewportSize({width,height});
        const sizes=await page.evaluate(async()=>{
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          const rect=document.querySelector('.sim-stage').getBoundingClientRect();
          const timing=document.querySelector('#sim-run-timing');
          return {field:Math.min(rect.width,rect.height),side:innerWidth-rect.width,
            overflow:document.documentElement.scrollWidth-innerWidth,clock:timing.scrollWidth-timing.clientWidth};
        });
        const where=label+' '+tab+' '+width+'×'+height+' '+JSON.stringify(sizes);
        assert.ok(sizes.field>=(width>=768?300:170),where);
        if(width>height&&width<700)assert.ok(sizes.side>=40,where);
        assert.ok(sizes.overflow<=1&&sizes.clock<=1,where);
      }
    }
    await page.setViewportSize(original);
    await tap('#robot-setup-tab');await tap('#sim-setup-new');
    const name=page.getByRole('textbox',{name:'Setup name'});
    await name.fill('Temporary chassis');await name.press('Enter');await selected('Temporary chassis');
    assert.equal(await page.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),null);
    await page.reload();await tap('#web-browser-store');
    await page.locator('#web-offline').filter({hasText:'Ready offline'}).waitFor();
    // Connect USB is offered on every phone. With WebUSB (Chrome on Android) it fits the screen beside Connect over Wi-Fi; without it (Safari) it says why.
    await tap('#drive-tab');await page.locator('#open-usb').waitFor();
    const [usb,wifi]=await Promise.all(['#open-usb','#open-wifi'].map(s=>page.locator(s).evaluate(el=>{const b=el.getBoundingClientRect();return {l:b.left,r:b.right,t:b.top,b:b.bottom};})));
    assert.ok(usb.l>=0&&usb.r<=await page.evaluate(()=>innerWidth)&&usb.b>usb.t,label+' Connect USB leaves the screen');
    assert.ok(usb.l>=wifi.r||usb.t>=wifi.b||usb.b<=wifi.t||usb.r<=wifi.l,label+' Connect USB overlaps Connect over Wi-Fi');
    if(label!=='android'){
      await tap('#open-usb');
      const why=page.locator('#web-hub p[role=status]');
      await why.filter({hasText:label==='iphone'||label==='ipad'?'iPhone and iPad can’t connect to a robot from a website':'This browser can\'t use USB devices'}).waitFor();
      await tap('#web-hub button:has-text("Done")');
    }
    await tap('#web-storage-label');
    await page.locator('#web-folder-info[open]').waitFor();
    assert.ok(await page.locator('#web-folder-change').isHidden());
    await tap('#web-folder-done');
    await view('robot-setup','setup');
    await tap('#sim-setup-new');
    assert.equal(await page.locator('.sim-robot-cad[data-kit-missing]').count(),0);
    await selected('Robot 1');
    await name.fill('Practice chassis');await name.press('Enter');
    await selected('Practice chassis');
    await tap('#sim-setup-step-robot');
    assert.ok(await page.locator('#sim-length').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=16));
    await page.fill('#sim-length','15.25');
    await tap('#sim-width');

    const [download]=await Promise.all([page.waitForEvent('download'),tap('#sim-save')]);
    const buffer=fs.readFileSync(await download.path()),saved=JSON.parse(buffer);
    assert.equal(saved.deckSimulation,2);assert.equal(saved.setupName,'Practice chassis');
    assert.equal(saved.robot.length,15.25);
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),tap('#sim-open')]);
    await picker.setFiles({name:'Reopened.json',mimeType:'application/json',buffer});
    await selected('Reopened');
    await tap('#sim-setup-step-mechanisms');
    await tap('#mech-add');
    await page.locator('#mech-picker [data-types-search]').fill('viper');
    await tap('#mech-picker [data-v="cat:gb-viper-2s-336"]');
    await page.locator('#mech-rail [data-garage="kin:lift"]').waitFor();
    await shot('mechanism');
    await view('calibrate');
    await view('simulate','simulation');
    await view('export');
    await view('drive','connect');

    // The first reload can race clients.claim() and leave this already-open
    // document uncontrolled. Ready offline was verified above. It is the next
    // navigation, with the network off, that must use the installed worker.
    await ctx.setOffline(true);await page.reload();
    assert.equal(await page.evaluate(()=>navigator.serviceWorker.controller?.state),'activated',label+' reopened without the offline worker');
    await view('robot-setup','setup');
    await selected('Reopened');
    await tap('#sim-setup-step-robot');
    assert.equal(await page.inputValue('#sim-length'),'15.25');
    // Return to the first screen offline and use the system file chooser
    // directly. The saved download is independent of the cleared browser.
    await tap('#more');await tap('#menu-restart');await tap('#web-restart-ok');
    await optOut.waitFor();
    const [first]=await Promise.all([page.waitForEvent('filechooser'),tap('#web-project-pick')]);
    await first.setFiles({name:'Team backup.json',mimeType:'application/json',buffer});
    await selected('Team backup');
    await page.locator('#setup-view').waitFor();
    assert.equal(await page.inputValue('#sim-length'),'15.25');
    await shot('restored');
    assert.deepEqual(errors,[]);
    console.log('PASS: '+label+' temporary session, touch navigation, project download, import and offline reopening.');
  }catch(error){
    await shot('failure').catch(()=>{});
    throw error;
  }finally{await ctx.close();}
}

(async()=>{
  const server=process.env.TORQUE_WEB_ORIGIN==='pages'?null:serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  try{
    if(server)await new Promise(resolve=>server.once('listening',resolve));
    const url=server?'http://127.0.0.1:'+server.address().port+'/torque/':'https://aloeveraz.github.io/torque/';
    const webkit=await pw.webkit.launch({env:env()});
    try{
      await check(webkit,url,'iphone',pw.devices['iPhone 13']);
      await check(webkit,url,'ipad',{...pw.devices['iPad Pro 11'],userAgent:pw.devices['Desktop Safari'].userAgent});
    }finally{await webkit.close();}
    const chrome=await pw.chromium.launch({env:env(),executablePath:process.env.TORQUE_CHROMIUM,args:['--enable-unsafe-swiftshader']});
    try{await check(chrome,url,'android',pw.devices['Pixel 7']);}finally{await chrome.close();}
  }finally{server?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
