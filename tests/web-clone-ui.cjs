'use strict';
// Private CAD stays on loopback. A fresh public-site profile must not see it.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto');
const kit=path.resolve(__dirname,'../ui/assets/robots/strafer.glb.gz');
const build=process.argv[2]?path.resolve(process.argv[2]):undefined;
const out=path.resolve(__dirname,'../test-results/web-clone');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
fs.mkdirSync(out,{recursive:true});

async function check(browser,desktopKit){
  const server=desktopKit?serve(build,0,{desktopKit:true}):serve(build,0);
  let ctx,page;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    ctx=await browser.newContext({viewport:{width:1278,height:767}});
    await isolate(ctx,url);
    // Public import exercises a team folder. Local automatic loading exercises
    // browser-only storage. Both profiles are disposable.
    if(!desktopKit)await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team',{create:true});
    });
    page=await ctx.newPage();page.setDefaultTimeout(60000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(out,name+'.png'),animations:'disabled'});
    // Hold back the actual mesh so we can visit Mechanisms before it arrives.
    const gate=Promise.withResolvers();
    if(desktopKit)await page.route(url+'assets/robots/strafer.glb.gz',async route=>{
      await gate.promise;await route.fallback();
    });
    await page.goto(url);await click(desktopKit?'#web-browser-store':'#web-folder-pick');await click('#robot-setup-tab');
    const demo='Starter Mecanum demo',copy='Practice Mecanum';
    const selected=name=>page.locator('#sim-setup strong').filter({hasText:name}).waitFor();
    await selected(demo);
    const available=await page.evaluate(async()=>(await window.deck.simFile('assets')).robots.includes('strafer'));
    assert.equal(available,desktopKit,'Only the local server with desktop CAD should offer the private kit.');
    const expected=fs.existsSync(kit)?digest(gunzipSync(fs.readFileSync(kit))):null;
    async function preview(label){
      await page.waitForFunction(()=>/Strafer.*in tall\./i.test(document.querySelector('#sim-mesh-size')?.textContent));
      await page.locator('#sim-model-preview canvas').first().waitFor();
      const state=await page.evaluate(()=>{
        const p=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
        return {id:p.setupId,appearance:p.robot.appearance,model:p.model?.id||null,
          dimensions:document.querySelector('#sim-mesh-size').textContent,mass:document.querySelector('#sim-mass').value};
      });
      assert.equal(state.appearance,'strafer',label);assert.equal(state.model,null,label+' should use the desktop kit');
      await shot(label);
      return state;
    }
    async function verifyMesh(){
      const sha=await page.evaluate(async()=>{
        const {bytes}=await window.deck.simFile('builtin-model','strafer');
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
      });
      assert.equal(sha,expected,'The browser must use the exact uncompressed desktop mesh.');
    }
    async function reloadOffline(robot){
      await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#web-offline')?.textContent==='Ready offline');
      await ctx.setOffline(true);
      await page.reload();await click('#robot-setup-tab');await selected(robot);
    }
    if(!desktopKit){
      await page.locator('#sim-model-drop').filter({hasText:'strafer.glb.gz'}).waitFor();
      await page.locator('#sim-model-open').waitFor();
      assert.equal(await page.locator('#sim-model-preview canvas:visible').count(),0);
      await shot('public');
      const [wrong]=await Promise.all([page.waitForEvent('filechooser'),click('#sim-model-open')]);
      await wrong.setFiles({name:'strafer.glb.gz',mimeType:'application/gzip',buffer:Buffer.from('not a kit')});
      await page.locator('#sim-model-import-status').filter({hasText:'original strafer.glb.gz'}).waitFor();
      assert.equal(await page.evaluate(async()=>(await window.deck.simFile('assets')).robots.length),0);
      if(expected){
        const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('#sim-model-open')]);
        await picker.setFiles(kit);
        const imported=await preview('public-import');await verifyMesh();
        const file=await page.evaluate(async()=>{
          const team=window.TorqueWorkspace;
          await team.flush();
          const record=JSON.parse(await (await (await team.dir.getFileHandle('Torque.json')).getFile()).text());
          return record.kit.file;
        });
        assert.equal(file,expected.slice(0,32)+'.glb');
        await reloadOffline(demo);
        assert.deepEqual(await preview('public-reloaded'),imported);await verifyMesh();
        console.log('PASS: Import CAD loads the original Strafer mesh and keeps it after an offline reload.');
      }
      assert.deepEqual(errors,[]);
      console.log('PASS: public profile offers import help without supplying private desktop CAD.');
      return;
    }
    await click('#sim-setup-step-mechanisms');
    await click('#mech-rail [data-garage=chassis]');
    await page.locator('#mech-model-preview .sim-wheel-view').waitFor();
    gate.resolve();
    await page.waitForFunction(()=>document.querySelector('#mech-model-preview').deckPreview?.kitParts().some(p=>p.key==='hub'));
    assert.equal(await page.locator('#mech-model-preview .sim-wheel-view').count(),0);
    await click('#sim-setup-step-robot');
    const original=await preview('demo');await verifyMesh();
    await page.locator('#sim-setup').click({button:'right'});await click('[data-setup-act=clone]');
    const name=page.getByLabel('Setup name',{exact:true});
    await name.fill(copy);await name.press('Enter');await selected(copy);
    const clone=await preview('clone');
    assert.notEqual(clone.id,original.id);assert.equal(clone.dimensions,original.dimensions);
    await click('#more');await click('#menu-settings');await click('[data-settings-section=appearance]');
    await click('#mode-pick [data-mode=dark]');await click('#themes-app [data-id=dev]');
    await page.locator('html[data-look=dev]').waitFor();
    await click('#robot-setup-tab');await click('#sim-setup-step-mechanisms');
    await click('#mech-rail [data-garage=chassis]');
    await page.locator('#mech-rail [data-garage=chassis][aria-pressed=true]').waitFor();
    for(const part of ['frontLeft','frontRight','backLeft','backRight','controller']){
      await page.locator('#mech-rail [data-garage="chassis:'+part+'"]').waitFor();
    }
    await page.locator('#mech-model-preview canvas').first().waitFor();
    await page.waitForFunction(()=>{
      const view=document.querySelector('#mech-model-preview').deckPreview;
      return view?.kitParts().some(part=>part.key==='hub')&&!view.turned()&&!view.glowing().flash.kitIds.length;
    });
    const parts=await page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.kitParts());
    assert.equal(parts.filter(part=>part.kind==='wheel').length,4);
    assert.equal(await page.locator('#mech-model-preview .sim-wheel-view').count(),0);
    await page.mouse.move(3,3);
    await shot('dev-chassis');
    const camera=()=>page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.camera());
    const home=await camera();
    assert.ok(home[0]>0&&Math.abs(home[1])<home[0]*.1&&home[2]>0,'starts above the front of the kit');
    const canvas=await page.locator('#mech-model-preview canvas').first().boundingBox();
    await page.mouse.move(canvas.x+canvas.width/2,canvas.y+canvas.height/2);
    await page.mouse.down();await page.mouse.move(canvas.x+canvas.width*.65,canvas.y+canvas.height*.65,{steps:5});await page.mouse.up();
    assert.notDeepEqual(await camera(),home);
    await click('#mech-model-preview .cube-home');
    assert.ok((await camera()).every((n,i)=>Math.abs(n-home[i])<.001));
    await click('#mech-add');await page.fill('[data-types-search]','November');
    await page.locator('[data-v="cat:os-roller-pack"]').waitFor();
    await page.keyboard.press('Escape');await click('#sim-setup-step-robot');
    // Check the actual bytes in the student's portable copy, not just the asset library.
    const [download]=await Promise.all([page.waitForEvent('download'),click('#sim-save')]);
    const saved=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
    assert.equal(saved.kitCad?.id,'strafer');
    assert.equal(digest(Buffer.from(saved.kitCad.data,'base64')),expected);
    await download.delete();
    const mass=String(Number(original.mass)+1);
    await page.fill('#sim-mass',mass);await page.keyboard.press('Tab');
    await reloadOffline(copy);
    const reloaded=await preview('reloaded');
    assert.deepEqual(reloaded,{...clone,mass});await verifyMesh();
    await click('#sim-setup');await page.locator('#sim-setup-list').getByText(demo,{exact:true}).click();
    await selected(demo);
    assert.deepEqual(await preview('original'),original);
    assert.deepEqual(errors,[]);
    console.log('PASS: desktop Strafer mesh matches the demo, clone export and offline reload. The original retained its mass.');
  }catch(e){
    await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await ctx?.close();server.close();}
}

(async()=>{
  const executable=process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'};
  const browser=await chromium.launch({...executable,headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    await check(browser,false);
    if(fs.existsSync(kit))await check(browser,true);
    else console.log('SKIP: no private Strafer model in this checkout.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
