'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// In the real app, against a stubbed Control Hub: in Setup → Configure, a device name typed and then Save pressed straight away
// with the mouse (no Tab first) saves at once. Before, leaving the name redrew the editor under the pointer, so the first press
// of Save did nothing. Cancel the same. A save whose restart was not answered says so.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/configure-save-click-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..');
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><Robot type="FirstInspires-FTC"><LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173"><LynxModule name="Expansion Hub 2" port="2"><goBILDA5202SeriesMotor name="arm" port="1" /><goBILDA5202SeriesMotor name="lift" port="2" /></LynxModule><LynxModule name="Control Hub" port="173"><goBILDA5202SeriesMotor name="leftFront" port="0" /></LynxModule></LynxUsbDevice></Robot>`;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-save-click-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({ipcMain},{files})=>{global.__saves=[];global.__restart=true;
      ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{const ok=value=>({ok:true,value});
        if(action==='detect')return ok({usb:{found:true,serial:'hub1'},wifi:{robot:false}});if(action==='usb-status')return ok({found:true,serial:'hub1'});
        if(action==='read-usb')return ok({serial:'hub1',active:{name:'lunala'},configurations:Object.keys(files),files});
        if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
        if(action==='scan')return ok({portals:[],others:[]});
        if(action==='configure'){global.__saves.push(d);files[d.name]=d.xml;return ok({name:d.name,devices:3,restarted:global.__restart});}
        return {ok:false,error:'not in this test: '+action};});},{files:{lunala:XML}});
    const saves=()=>app.evaluate(()=>global.__saves);
    await page.click('#robot-setup-tab');await page.waitForFunction(()=>document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length===1);
    await page.click('#setup-view .flow-steps [data-flow=configure]');await page.waitForSelector('[data-ce-save]');
    await page.locator('.ce-hubs').getByText('Expansion Hub 2').first().click().catch(()=>{});await wait(150);await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
    const name=i=>page.locator('.ce-main input[id^=ce-name-]').nth(i);
    // A real press: down and up on the button where it is now, as a hand does. locator.click() would wait for the button to be enabled.
    const press=async sel=>{const b=await page.locator(sel).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await wait(80);await page.mouse.up();};
    const typeIn=async(i,text)=>{await name(i).click();await page.keyboard.press(process.platform==='darwin'?'Meta+A':'Control+A');await page.keyboard.type(text);};
    // 1. Nothing changed yet, so Save starts disabled: typing a name is the first change.
    assert.equal(await page.locator('[data-ce-save]').isDisabled(),true,'nothing to save at first');
    await typeIn(0,'elbow');await press('[data-ce-save]');
    for(let i=0;i<60&&!(await saves()).length;i++)await wait(50);
    let s=await saves();assert.equal(s.length,1,'the first press of Save saved');assert.match(s[0].xml,/name="elbow"/);
    await page.waitForFunction(()=>/Saved/.test(document.querySelector('.ce-note').textContent));
    // 2. Already changed (a name taken with Tab), then another typed and Save pressed.
    await typeIn(0,'shoulder');await page.keyboard.press('Tab');await page.waitForSelector('[data-ce-save]:not([disabled])');
    await typeIn(1,'winch');await press('[data-ce-save]');
    for(let i=0;i<60&&(await saves()).length<2;i++)await wait(50);
    s=await saves();assert.equal(s.length,2,'saved on the first press');assert.match(s[1].xml,/name="shoulder"/);assert.match(s[1].xml,/name="winch"/);
    await page.waitForFunction(()=>/Saved/.test(document.querySelector('.ce-note').textContent));
    // 3. Cancel pressed straight after typing puts the name back.
    await typeIn(0,'oops');await press('[data-ce-cancel]');await wait(300);
    assert.equal(await name(0).inputValue(),'shoulder','Cancel took the typed name back');assert.equal(await page.locator('[data-ce-save]').isDisabled(),true);
    // 4. Saved, but the robot did not answer the restart after it.
    await app.evaluate(()=>{global.__restart=false;});await typeIn(0,'elbow');await press('[data-ce-save]');
    await page.waitForFunction(()=>/Restart the robot/.test(document.querySelector('.ce-note').textContent));
    assert.equal((await saves()).length,3);
    assert.deepEqual(errors,[]);
    console.log('configure-save-click-ui: passed');
  }finally{await app.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
