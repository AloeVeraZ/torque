'use strict';
// The website ships the Starter Mecanum kit. Serve the build as a plain static
// site on a name that is not loopback, as GitHub Pages does, and check that the
// demo shows the model by itself after Opt out, in a linked folder and in a
// browser library (Create library with no folder picker), then offline.
const {env}=require('./no-robot.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto');
const kit=path.resolve(__dirname,'../ui/assets/robots/strafer.glb.gz');
const build=fs.realpathSync(process.argv[2]?path.resolve(process.argv[2]):path.resolve(__dirname,'../dist/web/torque'));
const out=path.resolve(__dirname,'../test-results/web-clone');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const host='torque.test';
fs.mkdirSync(out,{recursive:true});

// No checkout routes: only the built files, with ETags and a short max-age as GitHub Pages sends.
const kitDownloads=[];
const types={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp',avif:'image/avif',wasm:'application/wasm',woff2:'font/woff2'};
function staticSite(){
  return http.createServer((req,res)=>{
    const name=decodeURIComponent(new URL(req.url,'http://'+host).pathname.replace(/^\/torque\//,''))||'index.html';
    const file=path.resolve(build,name);
    if(!file.startsWith(build+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);return res.end();}
    const stat=fs.statSync(file),etag='"'+stat.size+'-'+stat.mtimeMs+'"';
    if(req.headers['if-none-match']===etag){res.writeHead(304,{ETag:etag});return res.end();}
    if(name==='assets/robots/strafer.glb.gz')kitDownloads.push(name);
    res.writeHead(200,{'Content-Type':types[name.split('.').pop()]||'application/octet-stream','Cache-Control':'max-age=600',ETag:etag});
    fs.createReadStream(file).pipe(res);
  }).listen(0,'127.0.0.1');
}

async function check(browser,url,mode){
  let ctx,page;
  try{
    ctx=await browser.newContext({viewport:{width:1278,height:767}});
    // Stay on the test site. A linked folder is a disposable OPFS directory.
    await ctx.route('**/*',r=>new URL(r.request().url()).host===new URL(url).host?r.continue():r.abort());
    // As tests/fixtures/web-browser.cjs: no device access and downloads instead of file pickers.
    await ctx.addInitScript(folder=>{
      const fake=(object,key,value)=>Object.defineProperty(object,key,{value,writable:true,configurable:true});
      const usb=new EventTarget();
      usb.getDevices=async()=>[];
      usb.requestDevice=async()=>{throw new DOMException('Denied','SecurityError');};
      fake(navigator,'usb',usb);
      for(const key of ['hid','serial','bluetooth'])fake(navigator,key,undefined);
      for(const key of ['showSaveFilePicker','showOpenFilePicker'])fake(window,key,undefined);
      fake(window,'showDirectoryPicker',folder?async()=>(await navigator.storage.getDirectory()).getDirectoryHandle('Team',{create:true}):undefined);
    },mode==='folder');
    page=await ctx.newPage();page.setDefaultTimeout(120000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(out,mode+'-'+name+'.png'),animations:'disabled'});
    async function enter(){
      if(mode==='opt-out'){await click('#web-opt-out');await click('#web-opt-confirm');}
      else if(mode==='folder')await click('#web-folder-pick');
      else await click('#web-browser-store');
      await click('#robot-setup-tab');
    }
    // Hold back the mesh so the editor can be used while it is still arriving.
    const gate=Promise.withResolvers();
    if(mode==='library')await page.route(url+'assets/robots/strafer.glb.gz',async route=>{
      await gate.promise;await route.fallback();
    });
    kitDownloads.length=0;
    await page.goto(url);await enter();
    assert.equal(await page.evaluate(()=>location.hostname),host);
    const demo='Starter Mecanum demo',copy='Practice Mecanum';
    const selected=name=>page.locator('#sim-setup strong').filter({hasText:name}).waitFor();
    await selected(demo);
    assert.ok(await page.evaluate(async()=>(await window.deck.simFile('assets')).robots.includes('strafer')),'The site offers its own kit.');
    const expected=digest(gunzipSync(fs.readFileSync(kit)));
    async function preview(label){
      await page.waitForFunction(()=>/Strafer.*in tall\./i.test(document.querySelector('#sim-mesh-size')?.textContent));
      await page.click('#sim-setup-step-robot');await page.locator('#sim-model-preview canvas').first().waitFor();
      const state=await page.evaluate(()=>{
        const p=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
        return {id:p.setupId,appearance:p.robot.appearance,model:p.model?.id||null,
          dimensions:document.querySelector('#sim-mesh-size').textContent,mass:document.querySelector('#sim-mass').value};
      });
      assert.equal(state.appearance,'strafer',label);assert.equal(state.model,null,label+' should use the shipped kit');
      assert.equal(await page.locator('.sim-robot-cad[data-kit-missing]').count(),0,label);
      await shot(label);
      return state;
    }
    async function verifyMesh(){
      const sha=await page.evaluate(async()=>{
        const {bytes}=await window.deck.simFile('builtin-model','strafer');
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
      });
      assert.equal(sha,expected,'The browser must use the exact uncompressed kit mesh.');
    }
    async function reloadOffline(robot){
      await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#web-offline')?.textContent==='Ready offline');
      await ctx.setOffline(true);
      await page.reload();
      if(mode==='opt-out')await enter();else await click('#robot-setup-tab');
      await selected(robot);
    }
    if(mode!=='library'){
      const original=await preview('demo');await verifyMesh();
      if(mode==='folder'){
        await page.locator('#sim-setup').click({button:'right'});await click('[data-setup-act=clone]');
        const name=page.getByLabel('Setup name',{exact:true});
        await name.fill(copy);await name.press('Enter');await selected(copy);
        assert.equal((await preview('clone')).dimensions,original.dimensions);
        // The folder keeps no second copy of a model the site already has.
        const record=await page.evaluate(async()=>{
          const team=window.TorqueWorkspace;await team.flush();
          return JSON.parse(await (await (await team.dir.getFileHandle('Torque.json')).getFile()).text());
        });
        assert.equal(record.kit,null);
      }else{
        await reloadOffline(demo);
        assert.equal((await preview('offline')).dimensions,original.dimensions);await verifyMesh();
      }
      // The parts' product photos ship with the site: every row in Setup → Mechanisms and the detail panel show one.
      await click('#sim-setup-step-mechanisms');
      const rows=page.locator('#mech-rail [data-garage]');await rows.first().waitFor();
      await page.waitForFunction(()=>[...document.querySelectorAll('#mech-rail [data-garage]')].every(b=>b.querySelector('img')?.naturalWidth>0));
      const srcs=await rows.evaluateAll(list=>list.map(b=>b.querySelector('img').getAttribute('src')));
      for(const f of ['gb-mecanum-104.jpg','rev-control-hub.webp','gb-pinpoint.jpg','gb-odometry-pod.jpg'])assert.ok(srcs.includes('assets/mechanisms/'+f),f);
      await click('#mech-rail [data-garage="chassis:controller"]');
      await page.waitForFunction(()=>[...document.querySelectorAll('[data-fig="#ControlHub"] img')].some(i=>i.offsetParent&&!i.closest('#mech-rail')&&i.naturalWidth>0));
      await shot('parts');
      console.log(mode+': the model was downloaded '+kitDownloads.length+' time(s).');
      assert.deepEqual(errors,[]);
      console.log('PASS: '+mode+' shows the shipped Starter Mecanum model'+(mode==='opt-out'?', also offline.':', and its clone keeps it.'));
      return;
    }
    await page.click('#sim-setup-step-robot');await page.locator('#sim-model-drop').filter({hasText:'Loading the Starter Mecanum model'}).waitFor();
    assert.notEqual(await page.locator('#web-offline').textContent().catch(()=>''),'Ready offline');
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
    await page.click('#sim-setup-step-robot');await page.fill('#sim-mass',mass);await page.keyboard.press('Tab');
    await reloadOffline(copy);
    const reloaded=await preview('reloaded');
    assert.deepEqual(reloaded,{...clone,mass});await verifyMesh();
    await click('#sim-setup');await page.locator('#sim-setup-list').getByText(demo,{exact:true}).click();
    await selected(demo);
    assert.deepEqual(await preview('original'),original);
    assert.deepEqual(errors,[]);
    console.log(mode+': the model was downloaded '+kitDownloads.length+' time(s).');
    console.log('PASS: the shipped Strafer mesh loads while the editor is in use and matches the demo, clone export and offline reload. The original retained its mass.');
  }catch(e){
    await page?.screenshot({path:path.join(out,mode+'-failure.png')}).catch(()=>{});
    throw e;
  }finally{await ctx?.close();}
}

(async()=>{
  const server=staticSite();
  await new Promise(resolve=>server.once('listening',resolve));
  const port=server.address().port,url=`http://${host}:${port}/torque/`;
  const executable=process.env.TORQUE_CHROMIUM?{executablePath:process.env.TORQUE_CHROMIUM}:{channel:'chrome'};
  const browser=await chromium.launch({...executable,headless:true,env:env(),args:['--enable-unsafe-swiftshader',
    `--host-resolver-rules=MAP ${host} 127.0.0.1`,`--unsafely-treat-insecure-origin-as-secure=http://${host}:${port}`]});
  try{
    for(const mode of ['opt-out','folder','library'])await check(browser,url,mode);
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
