'use strict';
// Exercise denial and retry with browser API stubs only, never a real picker.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chooseCalibrationDemo}=require('./fixtures/calibration-navigation.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const output=path.resolve(__dirname,'../test-results/web-device-permissions');
(async()=>{
  const server=process.env.TORQUE_WEB_ORIGIN==='pages'?null:serve(process.argv[2]&&path.resolve(process.argv[2]),0);
  let browser,page;
  try{
    fs.mkdirSync(output,{recursive:true});
    if(server)await new Promise(resolve=>server.once('listening',resolve));
    const url=server?'http://127.0.0.1:'+server.address().port+'/torque/':'https://aloeveraz.github.io/torque/';
    browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      const calls=window.permissionCalls={usb:0,hid:0,serial:0,camera:0};
      function request(key){
        return async()=>{
          if(++calls[key]===1)throw new DOMException('Denied',key==='hid'?'SecurityError':'NotAllowedError');
          throw new DOMException('Cancelled','NotFoundError');
        };
      }
      navigator.usb.requestDevice=request('usb');
      navigator.hid={requestDevice:request('hid')};
      navigator.serial={requestPort:request('serial')};
      navigator.mediaDevices={getUserMedia:request('camera'),enumerateDevices:async()=>[]};
    });
    const errors=[];
    page=await ctx.newPage();page.setDefaultTimeout(server?12000:90000);
    page.on('pageerror',e=>errors.push(e.message));
    const click=selector=>page.locator(selector).click();
    async function retry(key,category){
      const usb=key==='usb',dialog=page.locator(usb?'#web-hub':'#web-device-access');
      await dialog.waitFor();
      const message=await dialog.innerText();
      assert.ok(message.includes(category),message);
      assert.ok(message.includes('Site settings'),message);
      assert.ok(message.includes('school'),message);
      await page.screenshot({path:path.join(output,key+'.png'),animations:'disabled'});
      assert.equal(await page.evaluate(k=>window.permissionCalls[k],key),1);
      await click(usb?'#web-retry':'#web-device-access .primary');
      await dialog.waitFor({state:'hidden'});
      // A closed dialog stays in the page until its close event removes it; two copies would confuse the next read.
      if(!usb)await dialog.waitFor({state:'detached'});
      await page.waitForFunction(k=>window.permissionCalls[k]===2,key);
    }
    await page.goto(url);await click('#web-browser-store');
    await click('#open-usb');await retry('usb','USB devices');
    await click('#robot-setup-tab');await click('#setup-tools-toggle');
    for(const [kind,key,category] of [['axon','hid','HID devices'],['swyft','serial','Serial ports']]){
      await click('#setup-tools [data-flow='+kind+']');
      await click('[data-web-connect='+kind+']');await retry(key,category);
      assert.equal(await page.evaluate(k=>window.TorqueServos.connected(k),kind),false);
    }
    // A failed read should provide guidance without a repeat hardware action.
    await page.evaluate(()=>window.TorqueServos.swyft('read').catch(()=>{}));
    await page.locator('#web-device-access[open]').waitFor();
    assert.match(await page.innerText('#web-device-access'),/won’t repeat the transfer/);
    assert.ok(await page.isHidden('#web-device-access .primary'));
    await click('#web-device-access .secondary');
    await page.evaluate(()=>{
      window.showOpenFilePicker=async()=>{throw new DOMException('Denied','NotAllowedError');};
      return window.TorqueFiles.simFile('project-open').catch(()=>{});
    });
    await page.locator('#web-file-access[open]').waitFor();
    assert.match(await page.innerText('#web-file-access'),/Allow file access/);
    await click('#web-file-access .secondary');
    await click('#calibrate-tab');await chooseCalibrationDemo(page);await click('#cal-tab-fieldcam');
    await click('[data-line-view=setup]');await click('[data-fc-src=local]');
    await retry('camera','Camera');
    await page.getByText(/Torque cannot find a camera/).waitFor();
    // Managed policy cannot be fixed by relaunching the device picker.
    await page.evaluate(()=>Object.defineProperty(document,'permissionsPolicy',{
      value:{features:()=>['usb','hid'],allowsFeature:()=>false}
    }));
    await click('#drive-tab');await click('#open-usb');
    await page.locator('#web-hub[open]').waitFor();
    assert.match(await page.innerText('#web-hub'),/ask whoever runs that page to allow it/);
    assert.ok(await page.isHidden('#web-retry'));await click('#web-done');
    await click('#robot-setup-tab');
    if(!await page.isVisible('#setup-tools'))await click('#setup-tools-toggle');
    await click('#setup-tools [data-flow=axon]');await click('[data-web-connect=axon]');
    await page.locator('#web-device-access[open]').waitFor();
    assert.match(await page.innerText('#web-device-access'),/ask whoever runs that page to allow it/);
    assert.ok(await page.isHidden('#web-device-access .primary'));
    await click('#web-device-access .secondary');
    assert.deepEqual(await page.evaluate(()=>window.permissionCalls),{usb:2,hid:2,serial:2,camera:2});
    assert.deepEqual(errors,[]);
    console.log('PASS: denied USB, HID, serial and camera access explain site settings and retry only on request.');
  }catch(e){
    await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});throw e;
  }finally{await browser?.close();server?.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
