'use strict';
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const out=path.resolve(__dirname,'../test-results/preferences');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const server=serve(undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  const browser=await chromium.launch({channel:'chrome',env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    const ctx=await browser.newContext({viewport:{width:1380,height:836},colorScheme:'dark',reducedMotion:'reduce'});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      if(sessionStorage.pickRobotFolder)window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle(sessionStorage.pickRobotFolder,{create:true});
      window.testPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('personal',{create:true});
      window.preferenceFile=async()=>(await window.testPicker()).getFileHandle('Torque preferences.json');
    });
    const p=await ctx.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000);
    const click=s=>p.click(s),settings=async()=>{await click('#more');await click('#menu-settings');await click('[data-settings-section=appearance]');};
    const shot=async name=>{await p.mouse.move(0,0);await p.waitForTimeout(320);await p.screenshot({path:path.join(out,name+'.png')});};
    const colour=id=>click('#colours-app [data-id='+id+']');
    await p.goto(url);await p.waitForSelector('#web-browser-store');await p.evaluate(()=>{window.showDirectoryPicker=window.testPicker;});await click('#web-browser-store');await settings();
    await p.waitForSelector('#colours-app [data-id=mono][aria-checked=true]');
    await click('#preferences-link');await p.waitForSelector('#preferences-unlink');
    for(const mode of ['dark','light']){
      await click('#mode-pick [data-mode='+mode+']');
      const palette=new Set();
      for(const id of ['mono','torque','orange','purple']){
        await colour(id);await click('#robot-setup-tab');await click('#sim-setup-step-robot');
        await shot(id+'-'+mode);
        const colors=await p.evaluate(()=>['#sim-setup-new','#sim-open','#sim-save','#setup-tools-toggle','#sim-setup-step-connect','#sim-setup-step-robot','#setup-view .primary:not([hidden])'].map(s=>getComputedStyle(document.querySelector(s)).backgroundColor));
        assert.equal(new Set(colors.slice(0,4)).size,1);assert.notEqual(colors[0],colors[4]);assert.notEqual(colors[4],colors[5]);palette.add(colors[0]);
        await settings();
      }
      assert.equal(palette.size,4);
    }
    await click('#mode-pick [data-mode=dark]');await colour('torque');
    await click('#sim-scenes [data-scene=championship]');
    await p.waitForFunction(async()=>JSON.parse(await (await (await preferenceFile()).getFile()).text()).settings['torque-sim-scene']==='championship');
    const cookie=(await ctx.cookies(url)).find(c=>c.name==='torquePreferences');
    assert.equal(JSON.parse(decodeURIComponent(cookie.value))['torque-app-colour'],'torque');
    await p.evaluate(()=>{localStorage.removeItem('torque-app-colour');localStorage.removeItem('torque-sim-scene');});
    await p.reload();await settings();await p.waitForSelector('#colours-app [data-id=torque][aria-checked=true]');
    await p.waitForSelector('#sim-scenes [data-scene=championship][aria-checked=true]');
    await p.evaluate(async()=>{const w=await (await preferenceFile()).createWritable();await w.write('edited elsewhere');await w.close();});
    await colour('purple');await p.waitForFunction(()=>document.querySelector('#preferences-status').textContent.includes('paused'));
    assert.equal(await p.evaluate(async()=> (await (await preferenceFile()).getFile()).text()),'edited elsewhere');
    await click('#preferences-unlink');await p.waitForSelector('#preferences-unlink',{state:'hidden'});
    await p.evaluate(()=>{localStorage.removeItem('torque-looks');localStorage.removeItem('torque-app-colour');});
    await p.reload();await settings();await p.waitForSelector('#colours-app [data-id=purple][aria-checked=true]');
    // A new folder inherits this browser's choices. Switching to another
    // empty folder starts fresh. Reopening either folder loads its own data.
    await p.evaluate(()=>{sessionStorage.pickRobotFolder='Team A';});
    await p.reload();await click('#web-save-folder-tab');await click('#web-save-folder-pick');
    const ready=name=>p.waitForFunction(name=>window.TorqueWorkspace?.dir.name===name&&window.deck&&document.querySelector('#web-storage-label')&&!window.TorqueWorkspace.dirty,name);
    const change=async name=>{
      await p.evaluate(name=>{sessionStorage.pickRobotFolder=name;},name);
      await click('#more');await click('#menu-folder');await click('#web-save-folder-pick');
      await ready(name);await settings();
    };
    await ready('Team A');await settings();
    await p.waitForSelector('#colours-app [data-id=purple][aria-checked=true]');
    const baseline=await p.evaluate(()=>[localStorage.getItem('torque-app-colour'),localStorage.getItem('deck-theme'),document.cookie]);
    await colour('orange');await click('#mode-pick [data-mode=light]');
    await p.evaluate(()=>window.deck.robotStorage.setItem('torque-web:configuration-notes','{"team":"A"}'));
    await change('Team B');
    await p.waitForSelector('#colours-app [data-id=mono][aria-checked=true]');
    assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'dark');
    assert.equal(await p.evaluate(()=>window.deck.robotStorage.getItem('torque-web:configuration-notes')),null);
    await change('Team A');
    await p.waitForSelector('#colours-app [data-id=orange][aria-checked=true]');
    assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),'light');
    assert.equal(await p.evaluate(()=>window.deck.robotStorage.getItem('torque-web:configuration-notes')),'{"team":"A"}');
    assert.deepEqual(await p.evaluate(()=>[localStorage.getItem('torque-app-colour'),localStorage.getItem('deck-theme'),document.cookie]),baseline);
    assert.deepEqual(errors,[]);console.log('PASS: Mono default, four palettes in both modes, preference file, external edits, cookie recovery and independent folders.');
  }catch(e){await browser.contexts()[0]?.pages()[0]?.screenshot({path:path.join(out,'failure.png')});throw e;}
  finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
