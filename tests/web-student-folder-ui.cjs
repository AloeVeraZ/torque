'use strict';
// First run in a clean profile. Only the browser's native folder picker is
// simulated. Chrome reads and writes a real, private directory under OPFS.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/web-student');
fs.mkdirSync(out,{recursive:true});
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  const errors=[],downloads=[];
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:768}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>{
        sessionStorage.picks=1+Number(sessionStorage.picks||0);
        return (await navigator.storage.getDirectory()).getDirectoryHandle('Documents',{create:true});
      };
      window.showSaveFilePicker=async()=>{sessionStorage.unexpected='yes';throw Error('Unexpected save picker');};
      window.readFile=async path=>{
        const parts=path.split('/'),name=parts.pop();
        let dir=window.TorqueWorkspace.dir;
        for(const part of parts)dir=await dir.getDirectoryHandle(part);
        return (await (await dir.getFileHandle(name)).getFile()).text();
      };
    });
    page=await ctx.newPage();page.setDefaultTimeout(14000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    const click=selector=>page.locator(selector).click();
    const shot=name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    const file=name=>page.evaluate(name=>window.readFile(name),name);
    const sync=async()=>{await page.evaluate(()=>window.TorqueWorkspace.flush());return JSON.parse(await file('Torque.json'));};
    const chose=async name=>page.locator('#sim-setup strong').filter({hasText:name}).waitFor();
    const student='Falcons',demo='Starter Mecanum demo';
    const save=async(tab,selector,category,robot)=>{
      const last=await page.evaluate(s=>document.querySelector(s)?.textContent,selector);
      await click(tab);
      await page.waitForFunction(({selector,last})=>{
        const s=document.querySelector(selector)?.textContent;
        return s&&s!==last&&/Saved to|not saved/.test(s);
      },{selector,last});
      const note=await page.locator(selector).innerText();
      assert.ok(note.startsWith('Saved to '+robot+'/'+category+'/'),note);
      const filename=note.slice('Saved to '.length);
      assert.match(filename,/\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\/\w+\.java$/);
      const source=await file(filename);
      assert.ok(source.includes('@'+category+'('),filename);
      assert.ok(source.includes('class '+path.basename(filename,'.java')),filename);
      const receipt=JSON.parse(await file(path.dirname(filename)+'/Torque export.json'));
      assert.equal(receipt.setupId,(await sync()).project.setupId);
      for(const entry of receipt.files)assert.ok((await file(path.dirname(filename)+'/'+entry.name)).length);
      console.log('PASS',filename);
      return filename;
    };
    await page.goto(url);
    await page.waitForFunction(()=>document.querySelector('#web-cache-note').textContent==='Ready offline');
    await click('#web-browser-store');
    assert.equal(await page.inputValue('#web-create-name'),'Torque - Web App');
    await click('#web-create-confirm');await page.waitForSelector('#web-storage-label');
    await shot('drive');
    await click('#manage-robots');await click('#add-saved-robot');await page.fill('#robot-name','Practice Hub');
    await page.fill('#web-robot-ssid','Team practice');await click('#save-robot');
    await click('#calibrate-tab');await page.waitForSelector('#cal-reconnect');await shot('calibrate');
    await click('#cal-reconnect');await page.waitForSelector('#setup-view');await shot('connect');
    await click('#simulate-tab');await click('#sim-tab-field');await click('#sim-tab-plan');
    await chose(demo);
    const first=await sync();
    assert.equal(first.robots.robots[0].name,'Practice Hub');
    assert.equal(await page.evaluate(()=>window.TorqueWorkspace.dir.name),'Torque - Web App');
    for(const key of ['Setup/Setup','Calibrate/Calibration','TeleOp/Controls','Autonomous/Routes','Videos/Practice']){
      const mirror=JSON.parse(await file(demo+'/'+key+'.json'));
      assert.equal(mirror.setupId,first.project.setupId);
    }
    console.log('PASS fresh folder, saved connection and starter robot sections');
    await click('#sim-demo-new-route');
    await page.getByLabel('Route name',{exact:true}).fill('First run');await page.keyboard.press('Enter');
    await click('[data-view="2d"]:visible');
    const at=async(x,y)=>page.locator('#simulation-field').evaluate((g,[x,y])=>{
      const p=new DOMPoint(x,144-y).matrixTransform(g.getScreenCTM());return [p.x,p.y];
    },[x,y]);
    await page.mouse.dblclick(...await at(30,30));await page.waitForSelector('#sim-pin-list [data-path="0"]');
    await page.mouse.dblclick(...await at(32,58));await page.waitForSelector('#sim-pin-list [data-path="1"]');
    await shot('route');await click('#sim-tab-run');
    await page.waitForFunction(()=>document.querySelector('#sim-run-checks .sim-diag-value')?.textContent==='All clear');
    await page.selectOption('#sim-speed','4');await click('#sim-run');
    await page.waitForFunction(()=>/Finished in|Practice is over/.test(document.querySelector('#sim-run-status').textContent),null,{timeout:45000});
    await shot('run');await click('#sim-tab-video');await page.waitForSelector('#studio-play');await shot('video');
    await click('#studio-start');await click('#studio-fwd');await page.keyboard.press('o');
    await click('[data-sidetab=export]');await page.selectOption('[data-exp=part]','range');
    await click('#studio-save');
    await page.waitForFunction(()=>document.querySelector('#studio-output').textContent.includes('/Videos/'),null,{timeout:45000});
    await click('#export-tab');
    const robot=await page.innerText('#sim-setup strong');
    const auto=()=>save('#export-auto-tab-files','[data-at-saved]','Autonomous',robot);
    const a=await auto();await shot('auto');
    assert.notEqual(await auto(),a);
    await click('#export-tab-teleop');
    const tele=await save('#export-teleop-tab-files','[data-rt-saved]','TeleOp',robot);
    await shot('teleop');
    await click('#robot-setup-tab');await click('#sim-save');
    await page.waitForFunction(()=>document.querySelector('#sim-saved').textContent.includes('/Setup/'));
    assert.equal(JSON.parse(await file((await page.innerText('#sim-saved')).replace('Saved to ',''))).setupName,robot);
    await click('#sim-setup-new');await page.getByLabel('Setup name',{exact:true}).fill(student);await page.keyboard.press('Enter');await chose(student);
    await sync();assert.equal(JSON.parse(await file(student+'/Robot.json')).setupName,student);
    await click('#sim-save');await page.waitForFunction(()=>document.querySelector('#sim-saved').textContent.includes('Falcons/Setup/'));
    await click('#sim-setup');await page.locator('#sim-setup-list').getByText(robot,{exact:true}).click();await chose(robot);
    await sync();await ctx.setOffline(true);await page.reload();
    await click('#simulate-tab');await click('#sim-tab-plan');await chose(robot);
    const recovered=(await sync()).project;
    const route=recovered.layouts.find(l=>l.id===recovered.active);
    assert.equal(route.name,'First run');assert.equal(route.pins.length,2);
    assert.ok((await file(tele)).includes('@TeleOp'));
    await click('#export-tab');await click('#export-tab-auto');await auto();
    assert.deepEqual(await page.evaluate(()=>[sessionStorage.picks,sessionStorage.unexpected,localStorage.getItem('deck-simulation-project-v2')]),['1',undefined,null]);
    // Removing only our test workspace cannot resurrect a browser library.
    await sync();
    await page.evaluate(async()=>{
      const documents=await (await navigator.storage.getDirectory()).getDirectoryHandle('Documents');
      await documents.removeEntry('Torque - Web App',{recursive:true});
    });
    await page.reload();await page.waitForSelector('#web-folder-actions');
    assert.equal(await page.isVisible('#sim-setup'),false);
    assert.equal(await page.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),null);
    assert.deepEqual(downloads,[]);assert.deepEqual(errors,[]);
    console.log('PASS first run, offline reopen, offline export, switching robots, one picker, no stray downloads.');
  }catch(e){
    if(page){
      await page.screenshot({path:path.join(out,'failed.png')}).catch(()=>{});
      console.error(await page.locator('body').innerText().then(t=>t.slice(0,950)).catch(()=>''),errors);
    }
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
