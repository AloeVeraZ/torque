'use strict';
// Calibrate → Chassis tuning → Graphic / Code in the web build, on the simulated robot, used as a student would: Code shows the
// selected check's Java with this robot's motor names, its marked lines move while Run All goes, a line at the end of the turn's
// code is scrolled into view, and Graphic brings the picture back. Nothing spills sideways, wide or narrow. Build first:
//   npm run build:web && node tests/calibration-code-ui.cjs
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const shots=path.resolve(__dirname,'../.cache/calibration-code');fs.mkdirSync(shots,{recursive:true});
(async()=>{
  const server=serve(undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser,page;
  const shot=name=>page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'});
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(20000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/TypeError|ReferenceError/.test(m.text()))errors.push(m.text());});
    await page.goto(url);await page.click('#web-browser-store');await page.waitForFunction(()=>document.querySelector('#calibrate-tab')?.offsetParent);await page.waitForTimeout(500);
    await page.click('#calibrate-tab');const gate=page.locator('#cal-gate-sim');if(await gate.isVisible().catch(()=>false)||await gate.waitFor({timeout:3000}).then(()=>true,()=>false))await gate.click();
    await page.click('[data-cal-top=imucal]');await page.locator('#cal-imucal [data-fca=start]:enabled').waitFor();
    const view=n=>page.locator(`[data-run-view] [data-view=${n}]`),code=page.locator('[data-run-code]'),picture=page.locator('.hardware-preview');
    assert.equal(await view('graphic').getAttribute('aria-pressed'),'true');assert.ok(await picture.isVisible());assert.ok(!await code.isVisible());
    const inPane=async name=>assert.ok(await page.evaluate(()=>{const s=document.querySelector('[data-run-still]').getBoundingClientRect();return s.bottom<=innerHeight+1;}),name+': the whole picture fits');
    await inPane('graphic');await shot('graphic');await view('code').click();
    assert.ok(await code.isVisible());assert.ok(!await picture.isVisible());
    assert.match(await code.innerText(),/hardwareMap\.get\(IMU\.class/);assert.equal(await code.locator('[aria-current]').count(),0,'nothing runs yet');await shot('code-idle');
    await page.click('#cal-imucal [data-fca=start]');
    const ok=page.locator('dialog[data-fca-clearance] [value=run]');await page.locator('dialog[data-fca-clearance] [value=run], #cal-imucal [data-fca=stop]').first().waitFor();if(await ok.isVisible())await ok.click();
    await page.locator('#cal-imucal [data-fca=stop]').waitFor();
    const seen={},hidden=new Set(),done=new Set();
    for(const end=Date.now()+150000;Date.now()<end;){
      const s=await page.evaluate(()=>{const p=document.querySelector('[data-run-code]'),l=p.querySelector('ol'),on=[...l.querySelectorAll('[aria-current]')],r=l.getBoundingClientRect(),a=on[0]?.getBoundingClientRect();
        return {go:!!document.querySelector('#cal-imucal [data-fca=stop]'),phase:document.querySelector('#cal-imucal [data-state=now]')?.dataset.phase,title:p.querySelector('h2').textContent,on:on.map(x=>x.textContent.trim()),out:!!a&&(a.top<r.top-1||a.top>r.bottom),ask:!!document.querySelector('dialog[data-fca-input][open] button')};});
      if(!s.go)break;assert.ok(!s.ask,'the simulated robot needs no answers');
      if(s.phase&&s.on.length){(seen[s.phase]||=new Set()).add(s.on.join(' '));if(s.out)hidden.add(s.phase);if(!done.has(s.phase)&&(s.phase!=='turn'||/for \(double target/.test(s.on[0]))){done.add(s.phase);await shot('run-'+s.phase);}}
      await page.waitForTimeout(40);
    }
    console.log(Object.fromEntries(Object.entries(seen).map(([k,v])=>[k,v.size])));
    for(const p of ['checks','wheels','hub','moves','turn'])assert.ok(seen[p]?.size,`${p}: a line was marked while it ran`);
    assert.ok(seen.wheels.size>=8,'each motor by itself: '+[...seen.wheels].join(' | '));assert.ok(seen.turn.size>=2,'the turn’s lines move on');
    assert.deepEqual([...hidden],[],'the marked line stays in view');
    await page.locator('#cal-imucal [data-fca=start], #cal-imucal [data-fca=carry]').first().waitFor();await shot('after');
    // Results lists every turn power with its values, one of them the ideal one, and what each motor needs.
    await page.locator('#cal-imucal [data-fca-detail=results]').click();const found=page.locator('[data-run-found]');
    assert.equal(await found.getByRole('cell',{name:'Ideal',exact:true}).count(),1);assert.equal(await found.locator('table').filter({hasText:'Extra to start'}).locator('tbody tr').count(),4);
    for(const [w,h] of [[1280,800],[390,844]]){await page.setViewportSize({width:w,height:h});await page.waitForTimeout(300);await found.getByText('Turn powers',{exact:true}).scrollIntoViewIfNeeded();
      assert.ok(await found.evaluate(e=>e.scrollWidth<=e.clientWidth+1),w+': Results fits');await shot('results-'+w);}
    await page.setViewportSize({width:1280,height:800});
    // A check picked from the list shows its own code.
    const pick=page.locator('#cal-imucal [data-fca-detail=wheels]');await pick.click();assert.match(await code.innerText(),/Motor and encoder response/);assert.match(await code.innerText(),/one motor at a time/);
    for(const [w,h] of [[1280,800],[820,1180],[390,844]]){await page.setViewportSize({width:w,height:h});await page.waitForTimeout(300);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),w+' wide: nothing spills sideways');assert.ok(await code.isVisible());await shot('picked-'+w);}
    // The switch stays above what it switches, in a short window too.
    await page.setViewportSize({width:1280,height:700});const top=async s=>(await page.locator(s).boundingBox()).y,bottom=async()=>{const b=await page.locator('[data-run-view]').boundingBox();return b.y+b.height;};
    assert.ok(await top('[data-run-code]')>=await bottom()-1);await shot('code-short');await view('graphic').click();await page.waitForTimeout(300);assert.ok(await top('.hardware-preview')>=await bottom()-1);{const [t,v]=[await page.locator('[data-run-text]').boundingBox(),await page.locator('[data-run-view]').boundingBox()];assert.ok(t.y>=v.y+v.height-1||t.x>=v.x+v.width,'the words are below the switch or beside it');};assert.ok((await page.locator('[data-run-view]').boundingBox()).width<250,'the switch keeps its size');await shot('graphic-short');
    await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);assert.ok(!await code.isVisible());assert.ok(await page.locator('.hardware-preview').isVisible());await shot('graphic-390');
    assert.deepEqual(errors,[]);console.log('Calibrate code view passed.');
  }catch(e){if(page)await shot('failed').catch(()=>{});throw e;}
  finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1);});
