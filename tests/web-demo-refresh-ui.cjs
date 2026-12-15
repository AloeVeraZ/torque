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
    replace('sim-mechanisms.js',/(startermecanum:\{name:.*?massLb:)[\d.]+/,(_,prefix)=>prefix+'14.75');
    replace('sim-preset-robots.js',/(key:'imu',name:)'[^']*'/,"$1'Old turn test'");
    browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    for(const folder of [false,true]){
      // Browser storage predates the stamp. The folder was saved by a prior stamped build.
      replace('index.html',/data-torque-build="[^"]+"/,folder?'data-torque-build="previous"':'');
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
      await click('#simulate-tab');await click('#sim-tab-plan');await click('#sim-demo-new-route');
      const route=page.getByLabel('Route name',{exact:true});
      await route.fill('Our route');await route.press('Enter');
      await click('#robot-setup-tab');await selected(demo);
      await page.click('#sim-setup',{button:'right'});await click('[data-setup-act=clone]');
      const name=page.getByLabel('Setup name',{exact:true});
      await name.fill(student);await name.press('Enter');await selected(student);
      const clone=await read(),id=clone.setupId;
      assert.notEqual(id,slot);assert.equal(clone.robot.massLb,14.75);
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
      assert.equal(after.setupId,before.setupId);
      assert.equal(after.setups.length,2);assert.equal(copy.robot.massLb,14.75);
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
    console.log('PASS: website upgrades refresh active and inactive demos, preserve team routes and copies, and update only the demo folder.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw e;
  }finally{await browser?.close();server.close();fs.rmSync(old,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
