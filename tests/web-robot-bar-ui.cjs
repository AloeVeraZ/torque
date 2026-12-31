'use strict';
// The robot bar over Setup, Calibrate, Simulate and Export, then every choice on Export, by mouse and by keyboard,
// light and dark, at three sizes. No robot: tests/no-robot.cjs.
const {env}=require('./no-robot.cjs'),{isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-robot-bar');fs.mkdirSync(results,{recursive:true});
const TABS=[['Setup','#robot-setup-tab'],['Calibrate','#calibrate-tab'],['Simulate','#simulate-tab'],['Export','#export-tab']];
async function walk(browser,url,width,height,colorScheme){
  const ctx=await browser.newContext({viewport:{width,height},colorScheme,acceptDownloads:true}),errors=[];await isolate(ctx,url);
  const page=await ctx.newPage(),at=`${width} ${colorScheme}`;page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&/React/.test(m.text()))errors.push(m.text());});
  const shot=name=>page.screenshot({path:path.join(results,`${width}-${colorScheme}-${name}.png`),animations:'disabled'});
  const name=()=>page.textContent('#sim-setup strong'),shown=s=>page.locator(s).isVisible();
  await page.goto(url);await page.click('#web-browser-store');await page.waitForSelector('#robot-setup-tab');
  // The same bar, in the same place, on all four tabs.
  let first=null;
  for(const [tab,button] of TABS){await page.click(button);await page.waitForFunction(t=>document.querySelector('#workspace-title')?.textContent===t,tab);await page.waitForTimeout(350);
    assert.equal(await page.locator('.sim-setup-bar').count(),1,'one bar');
    const now=await page.evaluate(()=>['#sim-setup-new','#sim-open','#sim-save','#sim-setup'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),r.height>0];}));
    // Setup has Robot tools beside the picker, so only where things start is compared.
    if(!first)first=now;assert.deepEqual(now,first,`${at}: the bar moved on ${tab}`);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${at}: ${tab} scrolls sideways`);}
  // New robot, save it, switch back, open the file: all from Export.
  const demo=await name();await page.click('#sim-setup-new');await page.getByLabel('Setup name',{exact:true}).fill('Practice robot');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#sim-setup strong').textContent==='Practice robot');
  await page.click('#export-tab');const [file]=await Promise.all([page.waitForEvent('download'),page.click('#sim-save')]),saved=fs.readFileSync(await file.path());assert.equal(JSON.parse(saved).setupName,'Practice robot');
  await page.focus('#sim-setup');await page.keyboard.press('Enter');await page.locator('#sim-setup-list').getByText(demo,{exact:true}).click();await page.waitForFunction(n=>document.querySelector('#sim-setup strong').textContent===n,demo);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.click('#sim-open')]);await picker.setFiles({name:'Opened robot.json',mimeType:'application/json',buffer:saved});
  await page.waitForFunction(()=>document.querySelector('#sim-setup strong').textContent==='Opened robot');
  await page.click('#sim-setup');await page.locator('#sim-setup-list').getByText(demo,{exact:true}).click();await page.waitForFunction(n=>document.querySelector('#sim-setup strong').textContent===n,demo);
  // Export by mouse: each choice shows its own things, and one green button.
  await page.click('#export-tab');await page.click('#export-tab-auto');await page.click('#export-auto-tab-files');
  await page.waitForFunction(()=>/@Autonomous/.test(document.querySelector('[data-at-code]')?.textContent||''),null,{timeout:30000});
  const green=()=>page.evaluate(()=>[...document.querySelectorAll('#export-view .primary')].filter(b=>b.checkVisibility()).map(b=>b.textContent));
  assert.deepEqual(await green(),[]);await shot('auto-files');await page.click('#sim-export-formats > summary');
  const review=async()=>{const d=page.locator('dialog.at-review[open]');if(await d.isVisible())await d.locator('[value=continue]').click();};
  await page.click('#export-auto-files [data-at=copy]');await review();await page.waitForFunction(()=>document.querySelector('[data-at-saved]').textContent==='Copied.');
  const [code]=await Promise.all([page.waitForEvent('download'),page.click('#export-auto-files [data-at=save]').then(review)]);assert.match(code.suggestedFilename(),/\.java$/);
  assert.ok(await shown('#sim-export-onbot'));const [pp]=await Promise.all([page.waitForEvent('download'),page.click('#sim-export-pp')]);assert.match(pp.suggestedFilename(),/\.pp$/);
  await page.click('#sim-export-ready > summary');await page.waitForSelector('#sim-export-checklist li');  await page.click('[data-at-fieldcam]');assert.ok(await page.locator('[data-at-fieldcam]').isChecked());await page.click('[data-at-fieldcam]');assert.ok(!await page.locator('[data-at-fieldcam]').isChecked());await page.click('#sim-export-formats > summary');await page.click('#sim-export-ready > summary');
  await page.click('#export-auto-tab-send');assert.deepEqual(await green(),['Send to robot']);assert.ok(await page.locator('#export-auto [data-at=send]').isDisabled());await shot('auto-send');
  await page.click('[data-at=rename]');await page.fill('#at-name-input','Left side');await page.click('[data-at-go]');await page.waitForFunction(()=>/Left side/.test(document.querySelector('#export-auto .at-named').textContent));
  await page.waitForFunction(()=>/name = "Left side"/.test(document.querySelector('[data-at-code]')?.textContent||''));

  // Export by keyboard: the arrow keys along the steps and the pair, Tab into what they show, and a list that keeps its choice.
  await page.focus('#export-tab-auto');await page.keyboard.press('ArrowRight');assert.equal(await page.evaluate(()=>document.activeElement.id),'export-tab-teleop');await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'export-teleop-tab-controls');await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.dataset.rtView),'drive');
  await page.click('[data-rt-layout=triggers]');await page.click('.rt-custom summary');
  assert.equal(await page.inputValue('#rt-map-turn'),'triggers');await page.click('[data-rt-layout=left]');
  await page.focus('#rt-map-drive');await page.locator('#rt-map-drive').selectOption('right');
  assert.equal(await page.inputValue('#rt-map-drive'),'right');assert.equal(await page.inputValue('#rt-map-turn'),'left','the turning moves to the other stick, and its list says so');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'rt-map-drive','a choice keeps the focus');await page.locator('#rt-map-drive').selectOption('left');
  await page.click('[data-rt-bind="map:slow"]');assert.ok(await shown('[data-rt-binding]'));await page.click('[data-rt-bind="map:slow"]');assert.ok(!await shown('[data-rt-binding]'));await shot('teleop-driving');
  for(const view of ['nomech','send','code'])if(await page.locator(`[data-rt-view=${view}]`).count()){await page.focus(`[data-rt-view=${view}]`);await page.keyboard.press('Enter');assert.equal(await page.getAttribute(`[data-rt-view=${view}]`,'aria-pressed'),'true');await shot('teleop-'+view);}
  await page.focus('#export-teleop-tab-controls');await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>/@TeleOp/.test(document.querySelector('[data-rt-code]')?.textContent||''));assert.deepEqual(await green(),['Save source file…']);await shot('teleop-files');
  await page.focus('.rt-file-options > summary');await page.keyboard.press('Enter');assert.ok(await shown('[data-rt=config]'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${at}: Export scrolls sideways`);
  // Another robot, and back: the choices are that robot's own.
  await page.click('#sim-setup');await page.locator('#sim-setup-list').getByText('Practice robot',{exact:true}).click();await page.waitForFunction(()=>document.querySelector('#sim-setup strong').textContent==='Practice robot');
  await page.click('#export-tab-auto');await page.waitForFunction(()=>!/Left side/.test(document.querySelector('#export-auto').textContent));
  assert.deepEqual(errors,[],at);await ctx.close();console.log('ok',at);
}
(async()=>{
  const server=serve(undefined,0);await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/torque/';let browser;
  try{browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    for(const [w,h] of [[1600,1000],[1280,800],[390,844]])for(const scheme of ['light','dark'])await walk(browser,url,w,h,scheme);
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
