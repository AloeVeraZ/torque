'use strict';
// A real Chromium directory and IndexedDB grant inside a temporary profile.
// Replace the picker so the browser has no access to the student's files.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'torque-folders-'));
  const out=path.resolve(__dirname,'../test-results/web');fs.mkdirSync(out,{recursive:true});
  let ctx,p;
  const errors=[];
  async function visit(offline=false){
    ctx=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,env:env(),offline,viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      window.picks=0;
      if(!sessionStorage.noPicker)window.showDirectoryPicker=async options=>{
        window.picks++;
        if(window.cancelPick)throw new DOMException('Cancelled','AbortError');
        const root=await navigator.storage.getDirectory();
        if(options.id==='torque-create'){
          await root.getDirectoryHandle('Team 200',{create:true});
          return root;
        }
        return root.getDirectoryHandle('Team 101',{create:true});
      };
      window.teamDir=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team 101');
      window.teamText=async()=> (await (await (await teamDir()).getFileHandle('Torque.json')).getFile()).text();
      window.saveOutside=async text=>{
        const target=await (await teamDir()).getFileHandle('Torque.json');
        const stream=await target.createWritable();
        await stream.write(text);await stream.close();
      };
      if(sessionStorage.denied){
        FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'prompt';
        FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
      }
    });
    p=await ctx.newPage();p.setDefaultTimeout(12000);
    p.on('pageerror',error=>errors.push(error.message));
    await p.goto(url);
  }
  const click=selector=>p.locator(selector).click();
  const shot=name=>p.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
  const drive=()=>p.locator('#web-storage-label').waitFor();
  const done=()=>p.waitForFunction(()=>window.TorqueWorkspace&&!window.TorqueWorkspace.dirty);
  const add=async(name,ssid)=>{
    await click('#add-saved-robot');await p.fill('#robot-name',name);
    if(ssid)await p.fill('#web-robot-ssid',ssid);
    await click('#save-robot');await p.locator('#robot-list').getByText(name,{exact:true}).first().waitFor();
  };
  try{
    await visit();
    await p.locator('#web-folder-pick').waitFor();
    assert.deepEqual(await p.locator('#web-folder-actions button:visible').allTextContents(),['Create robot folder','Choose robot folder','Opt out']);
    await p.waitForFunction(()=>document.querySelector('#web-cache-note').textContent==='Ready offline');
    await shot('first-boot');
    await p.setViewportSize({width:360,height:640});await shot('first-boot-narrow');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await p.setViewportSize({width:1280,height:800});
    await p.evaluate(()=>{window.cancelPick=true;});
    await click('#web-folder-pick');await p.waitForFunction(()=>!document.querySelector('#web-folder-pick').disabled);
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    await click('#web-browser-store');
    await p.fill('#web-create-name','Team 101');await click('#web-create-confirm');
    await p.locator('#web-create-confirm:enabled').waitFor();
    assert.ok(await p.locator('#web-create[open]').isVisible());
    await p.evaluate(()=>{window.cancelPick=false;});
    await p.fill('#web-create-name','team 200');await click('#web-create-confirm');
    await p.locator('#web-create-error').filter({hasText:'name is taken'}).waitFor();
    await shot('create-duplicate');
    await p.fill('#web-create-name','Team 101');await click('#web-create-confirm');await drive();
    assert.ok(await p.evaluate(async()=>window.TorqueWorkspace.dir.isSameEntry(await teamDir())));
    assert.ok(await p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      for await(const name of root.keys())if(name==='Torque.json'||name==='team 200')return false;
      for await(const name of (await root.getDirectoryHandle('Team 200')).keys())return false;
      return true;
    }));
    await click('#manage-robots');await add('Test robot','Network test');
    await done();
    const library=await p.evaluate(async()=>JSON.parse(await teamText()).robots.robots);
    assert.equal(library[0].ssid,'Network test');
    assert.equal(await p.evaluate(()=>localStorage.getItem('torque-web:robots')),null);
    await click('#web-device-settings');await p.locator('[data-capability="folder"]').waitFor();
    await shot('device-support');await click('#web-device-settings-dialog form button');
    await click('#network-chip');await click('#web-network-copy');
    assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),'Network test');
    await shot('saved-network');
    await click('#web-network-open');await p.waitForFunction(()=>/could not reach the robot/.test(document.querySelector('#wifi-scan-message').textContent));
    assert.equal(await p.evaluate(()=>document.querySelector('#wifi-scan-message').textContent),"Torque could not reach the robot at 192.168.43.1. Join the robot's Wi-Fi, and allow Torque to find devices on this network if your browser asks, then try again.");
    assert.equal(await p.evaluate(()=>window.lastRobotTab),undefined);
    await click('#network-chip');await click('#robot-setup-tab');
    await p.locator('#setup-view').waitFor();await p.waitForFunction(async()=>!!JSON.parse(await teamText()).project);
    await done();
    const data=await p.evaluate(async()=>JSON.parse(await teamText()));
    assert.ok(data.project.setups.length);
    assert.equal(await p.evaluate(()=>localStorage.getItem('deck-simulation-project-v2')),null);
    await click('#drive-tab');assert.equal(await p.locator('#page-status-title').textContent(),'Robot page unavailable');await click('#close-page');await click('#web-storage-label');await shot('folder-info');
    await click('#web-folder-done');await done();await ctx.close();
    await visit(true);await drive();await done();
    assert.equal(await p.evaluate(()=>window.picks),0);
    await click('#manage-robots');await p.locator('#robot-list').getByText('Test robot',{exact:true}).first().waitFor();
    assert.equal(await p.evaluate(async()=>JSON.parse(await teamText()).project.setupId),data.project.setupId);
    await p.evaluate(()=>{sessionStorage.denied='yes';});await p.reload();
    await p.locator('#web-folder-resume').waitFor();
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    await p.evaluate(()=>{delete sessionStorage.denied;});await click('#web-folder-resume');await drive();
    await click('#manage-robots');await done();
    const external=await p.evaluate(async()=>{const doc=JSON.parse(await teamText());doc.robots.robots[0].name='Outside change';const raw=JSON.stringify(doc);await saveOutside(raw);return raw;});
    await add('Another robot');
    await p.locator('#web-save-error').waitFor();
    assert.equal(await p.evaluate(()=>teamText()),external);
    await p.waitForFunction(()=>!document.querySelector('#robot-options').open);
    assert.equal(await p.locator('#toast').isVisible(),false);
    await shot('folder-conflict');
    const recovery=p.waitForEvent('download');await click('#web-save-copy');
    assert.equal(JSON.parse(fs.readFileSync(await (await recovery).path(),'utf8')).robots.robots.length,2);
    await p.evaluate(()=>saveOutside('bad data'));
    p.on('dialog',dialog=>dialog.accept());
    await p.reload();await p.locator('#web-folder-pick').waitFor();
    assert.equal(await p.evaluate(()=>!!window.deck),false);
    assert.equal(await p.evaluate(()=>teamText()),'bad data');
    await shot('folder-repair');

    // Leave a damaged folder untouched. Migrate a separate browser library
    // into a new location, with real FileSystemFileHandle reads and writes.
    await p.evaluate(()=>{sessionStorage.noPicker='yes';});await p.reload();
    await p.locator('#web-project-pick').waitFor();
    await click('#web-browser-store');await drive();
    await p.evaluate(()=>{delete sessionStorage.noPicker;});await p.reload();await drive();
    await click('#manage-robots');
    await add('From this browser','Imported network');
    await click('#web-folder-settings');await click('#web-folder-change');
    await p.locator('#web-folder-pick').waitFor();
    assert.equal(await p.locator('#web-folder-copy').isChecked(),true);
    await p.evaluate(()=>{
      window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Other team',{create:true});
    });
    await click('#web-folder-pick');await drive();await done();
    const copied=await p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory();
      const other=await root.getDirectoryHandle('Other team');
      return JSON.parse(await (await (await other.getFileHandle('Torque.json')).getFile()).text());
    });
    assert.deepEqual(copied.robots.robots.map(r=>r.name),['From this browser']);
    assert.equal(await p.evaluate(()=>teamText()),'bad data');
    const model=await p.evaluate(async()=>window.deck.simFile('model-save',{name:'Local CAD.glb',bytes:new Uint8Array([1,2,3,4])}));
    await p.reload();await drive();
    const loaded=await p.evaluate(async id=>Array.from((await window.deck.simFile('model-read',id)).bytes),model.id);
    assert.deepEqual(loaded,[1,2,3,4]);
    assert.equal(await p.evaluate(()=>window.picks),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: created a named subfolder, blocked duplicate names, cancelled selection, saved robot and project, network handoff, permission renewal, external edits, bad data, switching folders, migrating a browser library and loading CAD bytes.');
  }catch(e){
    if(p&&!p.isClosed()){
      await shot('folder-failure').catch(()=>{});
      console.error(errors,(await p.locator('body').innerText()).slice(0,520));
    }
    throw e;
  }finally{
    await ctx?.close();server.close();fs.rmSync(profile,{force:true,recursive:true,maxRetries:5});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
