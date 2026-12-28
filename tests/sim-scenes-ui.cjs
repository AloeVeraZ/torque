// Settings → Appearance → Simulation theme, used as a student would: each one is picked, stands round the 3D field, moves
// (or holds still under Reduce motion), keeps the field and the zoom as they were, and is still picked after a reload.
// Make the site first (npm run package:web). Usage: node tests/sim-scenes-ui.cjs [site]
'use strict';
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/sim-scenes');fs.mkdirSync(results,{recursive:true});
const IDS=['plain','championship','christmas','forest','space','roosevelt'];
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    const errors=[],ctx=await browser.newContext({viewport:{width:1440,height:900},colorScheme:'light',serviceWorkers:'block'});await isolate(ctx,url);
    // Keeps the cameras and drawing counts the page's own renderer uses.
    await ctx.addInitScript(()=>{const kept=window.__scene={};let value;Object.defineProperty(window,'DeckThree',{configurable:true,get:()=>value,set:v=>{const T=v.THREE;
      class Renderer extends T.WebGLRenderer{constructor(...a){super(...a);const draw=this.render;this.render=(s,c)=>{draw.call(this,s,c);if(this.domElement.closest('#sim-3d .sim-3d-canvas')){kept.scene=s;kept.cam=c;kept.calls=this.info.render.calls;kept.triangles=this.info.render.triangles;}};}}
      class Orbit extends v.OrbitControls{constructor(...a){super(...a);if(a[1].closest('#sim-3d .sim-3d-canvas'))kept.controls=this;}}
      value=Object.create(v,{THREE:{value:Object.create(T,{WebGLRenderer:{value:Renderer}})},OrbitControls:{value:Orbit}});}});});
    const page=await ctx.newPage();page.setDefaultTimeout(40000);
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    const settings=async()=>{await page.click('#more');await page.click('#menu-settings');await page.locator('[data-settings-section=appearance]').click();await page.locator('#sim-scenes').scrollIntoViewIfNeeded();};
    const simulate=async()=>{await page.locator('#simulate-tab').click();await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));
      if(!await page.locator('#sim-3d .sim-3d-canvas canvas').isVisible().catch(()=>false))await page.locator('[data-view="3d"]:visible').click();
      await page.waitForFunction(()=>document.querySelector('#sim-3d').dataset.fieldReady==='biobuzz');await page.waitForTimeout(700);};
    const shot=async name=>(await page.locator('#sim-stage').screenshot({path:path.join(results,name+'.png')})).toString('base64');
    const moved=(a,b)=>page.evaluate(async list=>{const [p,q]=await Promise.all(list.map(async s=>{const i=await createImageBitmap(await (await fetch('data:image/png;base64,'+s)).blob()),c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);return c.getImageData(0,0,i.width,i.height).data;}));
      let n=0;for(let i=0;i<p.length;i+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(p[i+k]-q[i+k])))>12)n++;return n/(p.length/4);},[a,b]);
    const limits=()=>page.evaluate(()=>{const c=__scene.controls;return [c.minDistance,c.maxDistance,+c.object.position.distanceTo(c.target).toFixed(2)];});

    await page.goto(url);await page.locator('#web-browser-store').click();
    await settings();assert.equal(await page.innerText('#mode-pick [aria-pressed=true]'),'Dark');assert.equal(await page.innerText('#colours-app [aria-checked=true]'),'Mono');assert.deepEqual(await page.locator('#sim-scenes [role=radio]').evaluateAll(l=>l.map(b=>b.dataset.scene)),IDS);
    assert.deepEqual(await page.locator('#sim-scenes img').evaluateAll(images=>Promise.all(images.map(async image=>{
      await image.decode();return [image.getAttribute('src'),image.naturalWidth,image.naturalHeight];
    }))),IDS.map(id=>['assets/scenes/'+id+'.webp',480,270]));
    assert.equal(await page.locator('#sim-scenes [aria-checked=true]').getAttribute('data-scene'),'plain','plain until one is picked');
    await page.locator('#sim-scenes').screenshot({path:path.join(results,'settings.png')});
    await simulate();const plain=await shot('plain'),zoom=await limits(),report=[];
    assert.ok(await page.evaluate(()=>!__scene.scene.getObjectByName('surroundings')));
    for(const id of IDS.slice(1)){
      await settings();await page.click(`#sim-scenes [data-scene=${id}]`);assert.equal(await page.locator('#sim-scenes [aria-checked=true]').getAttribute('data-scene'),id);
      await simulate();assert.equal(await page.locator('#sim-3d').getAttribute('data-scene'),id);
      const meshes=await page.evaluate(()=>{
        const env=__scene.scene.getObjectByName('surroundings');
        let vertices=0,photos=0;
        env.traverse(o=>{
          if(o.isMesh)vertices+=o.geometry.attributes.position.count;
          if(o.material?.map?.image instanceof HTMLImageElement)photos++;
        });
        return {vertices,photos};
      });
      assert.ok(meshes.vertices>1000&&meshes.photos===0,id+' is modelled in 3D');
      const a=await shot(id);await page.waitForTimeout(900);const b=await shot(id+'-later'),share=await moved(plain,a),motion=await moved(a,b);
      assert.ok(share>.08,id+' shows round the field: '+share);if(id==='championship')assert.equal(motion,0,'the arena is still');else assert.ok(motion>0,id+' moves: '+motion);const now=await limits();assert.ok(now[1]<=zoom[1]&&now[0]===zoom[0]&&(id==='roosevelt'||now[2]===zoom[2]),id+' zooms out no further: '+now);
      const drawn=await page.evaluate(()=>({calls:__scene.calls,triangles:__scene.triangles}));
      // Low, from the side and from behind, zoomed right out: the field is never hidden.
      for(const [name,p] of [['low',[0,-1,.22]],['side',[1,-.2,.35]],['behind',[.3,1,.5]]]){await page.evaluate(p=>{const c=__scene.controls,n=Math.hypot(...p);c.object.position.set(...p.map((v,i)=>c.target.getComponent(i)+v/n*c.maxDistance*.8));c.update();},p);await page.waitForTimeout(350);const view=await shot(`${id}-${name}`);assert.ok(await moved(a,view)>.3,id+' turned to '+name);}
      await page.evaluate(d=>{const c=__scene.controls,p=[0,-1,.26],n=Math.hypot(...p);c.object.position.set(...p.map((v,i)=>c.target.getComponent(i)+v/n*d));c.update();},zoom[2]);
      report.push(`${id}: ${(share*100).toFixed(0)}% of the picture, ${drawn.calls} draws, ${Math.round(drawn.triangles/1000)}k triangles`);
    }
    // Explore the district without disturbing the field or its camera.
    const fieldCamera=await page.evaluate(()=>__scene.controls.object.position.toArray());
    await page.click('.sim-island-view');
    await page.waitForFunction(()=>__scene.scene.getObjectByName('Roosevelt Island')!==undefined);
    const island=await shot('island');
    assert.ok(await page.evaluate(()=>__scene.triangles>20000&&__scene.calls<12));
    const rect=await page.locator('#sim-3d canvas').first().boundingBox();
    await page.mouse.move(rect.x+rect.width*.6,rect.y+rect.height*.4);await page.mouse.down();
    await page.mouse.move(rect.x+rect.width*.45,rect.y+rect.height*.4,{steps:5});await page.mouse.up();
    assert.ok(await moved(island,await shot('island-orbit'))>.05,'drag orbits the whole island');
    await page.mouse.wheel(0,-160);
    await page.waitForTimeout(250);
    await page.click('.sim-island-view');
    await page.waitForFunction(()=>!!__scene.scene.getObjectByName('surroundings'));
    await page.click('.sim-island-view');
    await page.waitForFunction(()=>!!__scene.scene.getObjectByName('Roosevelt Island'));
    await page.click('.sim-island-plaza');
    await page.waitForFunction(()=>!!__scene.scene.getObjectByName('surroundings'));
    assert.ok(await page.evaluate(p=>__scene.cam.position.distanceTo(new DeckThree.THREE.Vector3(...p))<1e-6,fieldCamera),'camera restored');
    // The arrow keys pick too, as in any list of radio buttons.
    await settings();await page.locator('#sim-scenes [data-scene=space]').focus();await page.keyboard.press('ArrowLeft');assert.equal(await page.locator('#sim-scenes [aria-checked=true]').getAttribute('data-scene'),'forest');
    // Reduce motion holds the scene still.
    await page.evaluate(()=>{document.documentElement.toggleAttribute('data-reduce-motion',true);});await simulate();const s1=await shot('still-1');await page.waitForTimeout(900);assert.equal(await moved(s1,await shot('still-2')),0,'still under Reduce motion');
    // Kept after a reload, and plain gives the old picture back.
    await page.reload();await simulate();assert.equal(await page.locator('#sim-3d').getAttribute('data-scene'),'forest','kept after a reload');
    await settings();await page.click('#sim-scenes [data-scene=plain]');await simulate();assert.ok(await moved(plain,await shot('plain-again'))<.01,'plain is the old picture');
    await page.setViewportSize({width:390,height:844});await settings();await page.locator('#sim-scenes').screenshot({path:path.join(results,'settings-phone.png')});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'nothing runs off a phone');
    await page.click('#sim-scenes [data-scene=roosevelt]');
    // Force the inexpensive scene on a phone-size viewport without a physical device.
    await page.addInitScript(()=>Object.defineProperty(navigator,'deviceMemory',{value:2,configurable:true}));
    await page.reload();await simulate();await page.click('.sim-island-view');
    await page.waitForFunction(()=>!!__scene.scene.getObjectByName('Roosevelt Island'));
    assert.ok(await page.evaluate(()=>__scene.triangles<45000&&__scene.calls<=6),'mobile scene budget');
    await shot('island-phone');
    await page.click('.sim-island-plaza');
    await page.waitForFunction(()=>!!__scene.scene.getObjectByName('surroundings'));
    assert.deepEqual(errors,[]);console.log(report.join('\n'));console.log('sim-scenes-ui: passed');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
