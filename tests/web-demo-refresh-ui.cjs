'use strict';
// Same-origin upgrades in disposable browser profiles. The old release has
// different kit defaults and a different secondary route, but identical pins.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const current=path.resolve(process.argv[2]||path.join(__dirname,'../dist/web/torque'));
const out=path.resolve(__dirname,'../test-results/web-demo-refresh');
const slot='preset:startermecanum',demo='Starter Mecanum demo',student='Student chassis';
const byId=(project,id)=>project.setups.find(s=>s.id===id).data;
const turn=data=>data.layouts.find(l=>l.id==='preset-startermecanum-imu');
const old=fs.mkdtempSync(path.join(os.tmpdir(),'torque-demo-'));
function replace(file,pattern,replacement){
  const before=fs.readFileSync(path.join(current,file),'utf8'),after=before.replace(pattern,replacement);
  assert.ok(before!==after,file+' fixture needs updating');
  fs.writeFileSync(path.join(old,file),after);
}
(async()=>{
  let source,browser,page;
  const server=serve(()=>source,0);
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    fs.mkdirSync(out,{recursive:true});fs.cpSync(current,old,{recursive:true});
    replace('sim-preset-robots.js',/(key:'imu',name:)'[^']*'/,"$1'Old turn test'");
    browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    for(const folder of [false,true]){
      // Browser storage predates the stamp. The folder was saved by a prior stamped build.
      replace('index.html',/data-torque-build="[^"]+"/,folder?'data-torque-build="previous"':'');
      // Every build before the stamp had today's kit; only a later one can have another.
      if(folder)replace('sim-mechanisms.js',/(startermecanum:\{name:.*?massLb:)[\d.]+/,(_,prefix)=>prefix+'14.75');
      source=old;
      const ctx=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
      await isolate(ctx,url);
      if(folder)await ctx.addInitScript(()=>{
        window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team',{create:true});
      });
      const errors=[];
      page=await ctx.newPage();page.setDefaultTimeout(15000);
      page.on('pageerror',e=>errors.push(e.message));
      const click=s=>page.locator(s).click();
      const selected=name=>page.locator('#sim-setup strong').filter({hasText:name}).waitFor();
      const read=()=>page.evaluate(async()=>{
        await window.TorqueWorkspace?.flush();
        return JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
      });
      const disk=name=>page.evaluate(async name=>{
        const dir=await window.showDirectoryPicker();
        const sub=await dir.getDirectoryHandle(name),file=await sub.getFileHandle('Robot.json');
        return (await file.getFile()).text();
      },name);
      await page.goto(url);await click(folder?'#web-folder-pick':'#web-browser-store');
      // What the student may set on the demo itself: its autonomous's name and the practice times.
      await click('#export-tab');await click('#export-auto-tab-send');await click('[data-at=rename]');await page.fill('#at-name-input','Red left side');await click('[data-at-go]');
      await click('#simulate-tab');await click('#sim-tab-run');await page.locator('#sim-auto-seconds').evaluate(e=>{e.value='20';e.dispatchEvent(new Event('change'));});
      await click('#sim-tab-plan');await click('#sim-demo-new-route');
      const route=page.getByLabel('Route name',{exact:true});
      await route.fill('Our route');await route.press('Enter');
      await click('#robot-setup-tab');await selected(demo);
      await page.click('#sim-setup',{button:'right'});await click('[data-setup-act=clone]');
      const name=page.getByLabel('Setup name',{exact:true});
      await name.fill(student);await name.press('Enter');await selected(student);
      const clone=await read(),id=clone.setupId;
      const mass=clone.robot.massLb;
      assert.notEqual(id,slot);if(folder)assert.equal(mass,14.75);
      assert.equal(turn(byId(clone,slot)).name,'Old turn test');
      if(!folder){
        await click('#sim-setup');await click('[data-setup-id="'+slot+'"]');await selected(demo);
      }
      const before=await read(),studentFile=folder&&await disk(student);
      source=current;
      await page.reload();await click('#robot-setup-tab');await selected(folder?student:demo);
      const after=await read(),kit=byId(after,slot),copy=byId(after,id);
      const expected=await page.evaluate(()=>({
        build:document.body.dataset.torqueBuild,mass:window.DeckMechanisms.PRESETS.startermecanum.robot.massLb,
        route:window.DeckPresetRobots.more('startermecanum')[0].layout.name
      }));
      assert.ok(expected.build);assert.equal(kit.demoBuild,expected.build);
      assert.equal(kit.robot.massLb,expected.mass);assert.equal(turn(kit).name,expected.route);
      assert.equal(kit.robot.appearance,'strafer');assert.equal(kit.model,null);
      assert.equal(kit.layouts.find(l=>l.id===kit.active).name,'Our route');
      assert.equal(byId(before,slot).layouts.find(l=>l.id==='preset-startermecanum').autoName,'Red left side');
      assert.equal(kit.layouts.find(l=>l.id==='preset-startermecanum').autoName,'Red left side');assert.equal(kit.practice.autoSeconds,20);
      assert.equal(after.setupId,before.setupId);
      assert.equal(after.setups.length,2);assert.equal(copy.robot.massLb,mass);
      assert.deepEqual(copy.robot,byId(before,id).robot);
      assert.deepEqual(copy.layouts,byId(before,id).layouts);
      if(folder){
        assert.equal(JSON.parse(await disk(demo)).robot.massLb,expected.mass);
        assert.ok((await disk(student))===studentFile,'An existing student file changed on upgrade');
        await click('#sim-setup');await click('[data-setup-id="'+slot+'"]');await selected(demo);
      }
      assert.equal((await read()).robot.massLb,expected.mass);
      await page.screenshot({path:path.join(out,(folder?'folder':'browser')+'.png'),animations:'disabled'});
      assert.deepEqual(errors,[]);await ctx.close();
    }
    // A demo the student changed is their robot: the upgrade keeps it whole beside the new demo, or leaves it alone in a full library.
    // 'plate' and 'lost': the demo names the first builds' generated model, or a student's CAD, and the folder lacks the file.
    for(const kind of ['open','unstamped','folder','plate','lost','full']){
      const linked=['folder','plate','lost'].includes(kind);
      source=old;
      const ctx=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});await isolate(ctx,url);
      if(linked)await ctx.addInitScript(()=>{window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team',{create:true});});
      const errors=[],key='deck-simulation-project-v2',mine='Starter Mecanum (yours)';
      const enter=async()=>{page=await ctx.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.goto(url);};
      const read=()=>page.evaluate(async key=>{await window.TorqueWorkspace?.flush();return JSON.parse(window.deck.robotStorage.getItem(key));},key);
      await enter();await page.click(linked?'#web-folder-pick':'#web-browser-store');
      await page.click('#robot-setup-tab');await page.click('#sim-setup-step-robot');await page.fill('#sim-length','15.5');await page.keyboard.press('Tab');
      await page.waitForFunction(key=>JSON.parse(window.deck.robotStorage.getItem(key)).robot.length===15.5,key);
      if(linked){
        // Another robot is open, and the folder already has something under the name the demo would take.
        await page.click('#sim-setup-new');await page.getByLabel('Setup name',{exact:true}).fill(student);await page.keyboard.press('Enter');
        await page.locator('#sim-setup strong').filter({hasText:student}).waitFor();
        await page.evaluate(async name=>{await (await window.showDirectoryPicker()).getDirectoryHandle(name,{create:true});},mine);
      }
      const before=await read();
      if(kind==='plate'||kind==='lost'){
        await page.goto(url+'icon.svg');
        await page.evaluate(async([slot,id])=>{
          const file=await (await window.showDirectoryPicker()).getFileHandle('Torque.json'),doc=JSON.parse(await (await file.getFile()).text());
          const d=doc.project.setups.find(s=>s.id===slot).data;
          d.model={id,name:'Starter Mecanum',units:'in',front:'+x',top:'+z',source:'step'};d.robot.appearance='custom';d.kinematics.model=id;
          const out=await file.createWritable();await out.write(JSON.stringify(doc,null,2));await out.close();
        },[slot,kind==='plate'?'29b87ac594627fc6e10288b13cf8de5d.glb':'f'.repeat(32)+'.glb']);
      }else if(!linked){
        const text=await page.evaluate(([project,slot,kind])=>{
          const d=project.setups.find(s=>s.id===slot).data,A=window.DeckAutoCalibration;
          // As a release before demoChanged saved it.
          delete d.demoChanged;
          // Before the build stamp too, with nothing but its size and mass to say it is the student's.
          if(kind==='unstamped'){delete d.demoBuild;delete project.demoBuild;delete project.demoChanged;return JSON.stringify({...project,...d});}
          d.hubs=['s:MADEUP1'];d.calibration={...d.calibration,hub:{config:'Team'},chassis:{byGeneral:{source:'control-hub',hardware:A.dependency(d,'drive')}}};
          while(kind==='full'&&project.setups.length<20)project.setups.push({id:'fill'+project.setups.length,name:'Fill '+project.setups.length,data:{...d,hubs:[]}});
          return JSON.stringify({...project,...d});
        },[before,slot,kind]);
        // Written with no Torque page open, whose own save on leaving would replace it.
        await page.goto(url+'icon.svg');await page.evaluate(([key,text])=>localStorage.setItem(key,text),[key,text]);
      }
      await page.close();source=current;await enter();await page.click('#robot-setup-tab');
      const after=await read(),kit=byId(after,slot);
      if(kind==='full'){
        assert.equal(after.setups.length,20);assert.equal(kit.robot.length,15.5);assert.ok(kit.calibration.hub);
        assert.equal(after.setups.some(s=>s.name===mine),false);
      }else{
        const name=linked?'Starter Mecanum (yours 2)':mine,own=after.setups.find(s=>s.name===name)?.data;
        assert.ok(own,'the changed demo is gone');assert.equal(after.setups.length,before.setups.length+1);
        assert.equal(own.robot.length,15.5);assert.equal(own.robot.massLb,14.75);assert.equal(own.tuningId,slot);assert.equal(own.robotPreset,null);
        assert.notEqual(kit.robot.length,15.5);assert.notEqual(kit.robot.massLb,14.75);assert.notEqual(kit.tuningId,slot);assert.equal(kit.demoChanged,false);
        assert.equal(after.setupName,linked?student:name);
        if(linked){
          // Every robot in the folder still saves (read() rejects when the save fails).
          assert.equal(own.model,null);assert.equal(own.robot.appearance,'strafer');
          await page.click('#sim-setup-step-robot');await page.fill('#sim-length','16.25');await page.keyboard.press('Tab');
          await page.waitForFunction(key=>JSON.parse(window.deck.robotStorage.getItem(key)).robot.length===16.25,key);await read();
          assert.equal(await page.evaluate(async()=>JSON.parse(await (await (await (await window.showDirectoryPicker()).getFileHandle('Torque.json')).getFile()).text()).project.robot.length),16.25);
        }
        if(kind==='open'){
          assert.deepEqual(own.hubs,['s:MADEUP1']);assert.equal(own.calibration.hub.config,'Team');assert.deepEqual(kit.calibration.hub,undefined);
          assert.ok(await page.evaluate(d=>d.calibration.chassis.byGeneral.hardware===window.DeckAutoCalibration.dependency(d,'drive'),own),'its wheel check no longer counts');
          await page.locator('#toast').filter({hasText:'is now your own robot, “'+name+'”'}).waitFor();
        }
        // Once: the next start leaves both alone.
        await page.close();await enter();await page.click('#robot-setup-tab');
        assert.deepEqual((await read()).setups.map(s=>s.name),after.setups.map(s=>s.name));
      }
      assert.deepEqual(errors,[]);await ctx.close();
    }
    console.log('PASS: website upgrades keep a changed demo as the student’s robot, refresh active and inactive demos, preserve team routes and copies, and update only the demo folder.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;
  }finally{await browser?.close();server.close();fs.rmSync(old,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
