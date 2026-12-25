'use strict';
// Simulate's own field on the website: the 2D plan is drawn before the 3D view has arrived, 3D opens on BIOBUZZ, Hitboxes come and
// go, a run moves the pieces and is filmed in 3D while the page keeps its field, light and dark both draw, no field model is asked
// for, and with less motion asked for nothing on a waiting field moves.
// Make the site first (npm run package:web). Usage: DECK_PLAYWRIGHT=path/to/playwright-core node tests/field-own-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/field-own');fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
  try{
    const errors=[],asked=[];let page,release;
    const shot=async(name,of='#sim-stage')=>(await page.locator(of).screenshot({path:path.join(results,name+'.png'),animations:'disabled'})).toString('base64');
    // How many of two pictures' pixels differ by more than the odd rounding, as a share, and how many colours the first has.
    const compare=(a,b)=>page.evaluate(async list=>{const [p,q]=await Promise.all(list.map(async s=>{const i=await createImageBitmap(await (await fetch('data:image/png;base64,'+s)).blob()),c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);return c.getImageData(0,0,i.width,i.height).data;}));
      let n=0;const colours=new Set();for(let i=0;i<p.length;i+=4){if(Math.max(...[0,1,2].map(k=>Math.abs(p[i+k]-q[i+k])))>12)n++;colours.add((p[i]>>4)<<8|(p[i+1]>>4)<<4|p[i+2]>>4);}return {moved:n/(p.length/4),colours:colours.size};},[a,b]);
    // Simulate in a new browser profile, with vendor/three-view.js held back until release().
    async function open(options){
      const ctx=await browser.newContext({viewport:{width:1280,height:800},colorScheme:'dark',serviceWorkers:'block',...options});await isolate(ctx,url);
      const held=new Promise(resolve=>{release=resolve;});await ctx.route('**/vendor/three-view.js',async r=>{await held;await r.fallback();});
      // Keeps the 3D views the page makes, and the pieces they draw.
      await ctx.addInitScript(()=>{const kept=window.__field={views:[],pieces:[]};
        const watch=(name,wrap)=>{let value;Object.defineProperty(window,name,{configurable:true,get:()=>value,set:v=>{value=Object.create(v,wrap(v));}});};
        watch('DeckThree',v=>({buildBiobuzzElements:{value:(...a)=>{const e=v.buildBiobuzzElements(...a);kept.pieces.push(e.group);return e;}}}));
        watch('DeckSim3D',v=>({create:{value:(host,o)=>{const view=v.create(host,o);kept.views.push({video:!!o?.video,view});return view;}}}));});
      page=await ctx.newPage();page.setDefaultTimeout(30000);
      page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});page.on('request',r=>asked.push(new URL(r.url()).pathname));
      await page.goto(url);await page.locator('#web-browser-store').click();await page.locator('#simulate-tab').click();
      await page.locator('#sim-obstacles [data-field-art=biobuzz]').waitFor({state:'attached'});return ctx;
    }
    const places=()=>page.evaluate(()=>{const out=[];__field.pieces[0].traverse(o=>{if(o.isInstancedMesh)for(let i=0;i<o.count;i++)out.push(...o.instanceMatrix.array.slice(i*16+12,i*16+15));});return out;});
    const to3d=async()=>{release();await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));await page.locator('[data-view="3d"]:visible').click();await page.waitForFunction(()=>{const e=document.querySelector('#sim-3d');return e.dataset.fieldReady==='biobuzz'&&e.dataset.robot==='model';});await page.waitForTimeout(800);};

    let ctx=await open();
    assert.equal(await page.evaluate(()=>typeof window.DeckThree),'undefined','the 3D view has not arrived');
    assert.equal(await page.locator('#sim-obstacles [data-field-art=biobuzz]').count(),1,'one drawing of the field');
    assert.ok(await page.locator('#sim-obstacles [data-field-art=biobuzz] path').count()>20,'our 2D field, whole');
    const dark2d=await shot('2d-dark');await page.emulateMedia({colorScheme:'light'});await page.waitForTimeout(400);const themes2d=await compare(await shot('2d-light'),dark2d);
    assert.ok(themes2d.moved>.4&&themes2d.colours>30,'the 2D field in light and dark: '+JSON.stringify(themes2d));
    // A route of our own, pressed onto the drawing, up the red wall through the loading zone's row of pollen.
    release();await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));await page.getByRole('button',{name:'New route',exact:true}).click();await page.waitForFunction(()=>/Add pins/.test(document.querySelector('#sim-plan-status').textContent));
    for(const to of [[11,90],[11,128]]){await page.mouse.click(...await page.evaluate(([x,y])=>{const p=new DOMPoint(x,144-y).matrixTransform(document.querySelector('#simulation-field').getScreenCTM());return [p.x,p.y];},to));await page.waitForTimeout(500);}
    assert.equal(await page.locator('#sim-pins .sim-pin').count(),2,'two pins on the field');
    await to3d();const light=await shot('3d-light');await page.emulateMedia({colorScheme:'dark'});await page.waitForTimeout(800);const dark=await shot('3d-dark'),themes=await compare(light,dark);
    assert.ok(themes.moved>.1&&themes.colours>100&&(await compare(dark,dark)).colours>100,'the 3D field in light and dark: '+JSON.stringify(themes));
    await page.click('#sim-hitboxes');await page.waitForTimeout(400);assert.ok((await compare(await shot('3d-hitboxes'),dark)).moved>.004,'the outlines show');
    await page.click('#sim-hitboxes');await page.waitForTimeout(400);assert.ok((await compare(await shot('3d-again'),dark)).moved<.001,'and go');

    // A run, then its video in 3D, filmed by a camera of its own.
    await page.click('#sim-tab-run');await page.waitForTimeout(800);const ready=await shot('3d-before-run'),before=await places();assert.ok(before.length>100,'pieces are drawn');
    await page.selectOption('#sim-speed','4');await page.click('#sim-run');
    await page.waitForFunction(old=>{let n=0,i=0;__field.pieces[0].traverse(o=>{if(o.isInstancedMesh)for(let k=0;k<o.count;k++,i+=3)if([0,1,2].some(c=>Math.abs(o.instanceMatrix.array[k*16+12+c]-old[i+c])>1))n++;});return n>2;},before);
    await page.waitForFunction(()=>/^Finished|^Ended|^Stopped/.test(document.querySelector('#sim-run-status').textContent),null,{timeout:60000});
    await page.click('#sim-tab-video');await page.waitForFunction(()=>/long/.test(document.querySelector('#studio-meta')?.textContent||''));await page.waitForTimeout(800);
    const film=await shot('film','#studio-canvas');assert.equal(await page.evaluate(()=>__field.pieces.length),2,'the video has a field of its own');
    assert.ok((await compare(film,film)).colours>100,'and shows it');
    await page.click('#sim-tab-run');await page.click('#sim-reset');await page.waitForTimeout(800);
    const kept=await compare(await shot('3d-after-run'),ready);assert.ok(kept.moved<.02,'the page keeps its field: '+JSON.stringify(kept));
    await ctx.close();

    ctx=await open({reducedMotion:'reduce'});release();await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status').textContent));await page.waitForTimeout(4000);// the robot's picture and the test drive's result
    for(const view of ['2d','3d']){if(view==='3d')await to3d();const still=await shot('still-'+view);await page.waitForTimeout(1500);assert.equal((await compare(await shot('still-'+view+'-later'),still)).moved,0,view+' stands still');}
    await ctx.close();
    assert.deepEqual(asked.filter(p=>/\.glb|vendor\/models/.test(p)&&!/assets\/robots/.test(p)),[],'no field model is asked for');assert.deepEqual(errors,[]);
    console.log('PASS: Simulate draws its own field in 2D and 3D, light and dark, with hitboxes, moving pieces and a 3D film, and stands still under reduced motion.');
  }finally{await browser.close();server.close();server.closeAllConnections?.();}
})().catch(e=>{console.error(e);process.exitCode=1;});
