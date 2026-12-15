'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms shows each part's real photo from its first draw, never its drawing first (the user, 2026-11-27: "the
// real image is the only image that's used"). On a fresh data folder:
//  1. First launch: the photos are fetched once (from the makers' listings, kept in the data folder). While one is on its way
//     its figure is blank: no drawing is ever shown for a kind that has a photo.
//  2. A fresh launch on that folder: the rail, the item's header, + Add to Chassis and its Odometry choices each have
//     the photo (an <img> with a data: URL) in the very task that draws them, before anything is painted.
// The no-robot fixture supplies listings and a bundled image for downloads.
// Screenshots: test-results/mechanisms-rebuild/fresh-launch-rail-<theme>.png and fresh-launch-add-chassis-<theme>.png.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanism-photos-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms-rebuild');fs.mkdirSync(out,{recursive:true});
const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-photos-'));
// Every figure drawn from now on, judged in the task that drew it (a MutationObserver's callback runs before the next paint):
// 'photo' (its <img> is in), 'wait' (blank until its photo comes) or 'drawing' (its drawing shows).
const WATCH=()=>{window.__figs=[];const judge=window.__judge=f=>{if(!f.isConnected||!f.getClientRects().length)return;const A=window.DeckDeviceArt,has=!!A?.photoOf?.(A.photoKey(f.dataset.fig));if(!has)return;
    const img=f.querySelector(':scope>img');window.__figs.push({tag:f.dataset.fig,where:f.closest('#mech-rail')?'rail':f.closest('#mech-stats,.sim-hero')?'header':f.closest('#mech-add-chassis')?'add':'other',
      state:img?(String(img.src).startsWith('data:')?'photo':'img'):f.hasAttribute('data-wait')?'wait':'drawing'});};
  new MutationObserver(list=>{for(const m of list)for(const n of m.addedNodes){if(n.nodeType!==1)continue;if(n.matches?.('[data-fig]'))judge(n);for(const f of n.querySelectorAll?.('[data-fig]')||[])judge(f);}}).observe(document,{subtree:true,childList:true});};
async function launch(){const env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env}),page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
  // Watching from before the page's first script, so a figure drawn at start-up is judged too (the page loaded again under it).
  await page.waitForFunction(()=>typeof state==='object');await page.context().addInitScript(WATCH);await page.reload();await page.waitForFunction(()=>typeof state==='object'&&Array.isArray(window.__figs));
  await page.setViewportSize({width:1280,height:800});return {app,page,errors};}
const toMechanisms=async page=>{await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
  await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]').catch(()=>{});await page.waitForTimeout(250);
  // The step opened and its figures judged in one task: what the first paint of Mechanisms shows.
  await page.evaluate(()=>{document.querySelector('#sim-setup-step-mechanisms').click();for(const f of document.querySelectorAll('#mech-rail [data-fig]'))window.__judge(f);});
  await page.waitForSelector('#mech-rail [data-garage="chassis:controller"]');};
const openAdd=async page=>{await page.evaluate(()=>{document.querySelector('[data-garage-add="chassis"]').click();for(const f of document.querySelectorAll('#mech-add-chassis [data-fig]'))window.__judge?.(f);});await page.waitForSelector('#mech-add-chassis[open] [data-add-kind="odometry"]');};
const figs=page=>page.evaluate(()=>window.__figs);
(async()=>{
  // 1. First launch on a fresh folder: blank while fetching, never the drawing; then every photo arrives.
  {const {app,page,errors}=await launch();
    try{await toMechanisms(page);await page.click('[data-garage="chassis:controller"]');await openAdd(page);await page.click('#mech-add-chassis [data-add-kind="odometry"]');await page.waitForSelector('#mech-add-chassis [data-add-odometry-cards] [data-sensor-card]');
      const shown=(await figs(page)).filter(f=>f.state==='drawing');assert.deepEqual(shown,[],'no drawing is drawn for a part that has a photo, even before its photo is on this computer');
      await page.waitForFunction(()=>[...document.querySelectorAll('#mech-rail [data-fig], #mech-add-chassis [data-fig]')].filter(f=>window.DeckDeviceArt.photoOf(window.DeckDeviceArt.photoKey(f.dataset.fig))).every(f=>f.querySelector(':scope>img')),null,{timeout:120000});
      // The fetch done, no figure fell back to its drawing either.
      assert.deepEqual((await figs(page)).filter(f=>f.state==='drawing'),[]);assert.deepEqual(errors,[]);}
    finally{await app.close();}}
  // 2. A fresh launch on that folder: every photo is in on the first draw.
  {const {app,page,errors}=await launch();
    try{await toMechanisms(page);
      const rail=(await figs(page)).filter(f=>f.where==='rail');assert.ok(rail.length>=4,`the rail draws its parts' photos: ${rail.length}`);assert.deepEqual(rail.filter(f=>f.state!=='photo'),[],'each rail picture is its photo from the first draw');
      for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(300);await page.screenshot({path:path.join(out,`fresh-launch-rail-${theme}.png`)});}
      await page.evaluate(()=>{document.querySelector('[data-garage="chassis:frontLeft"]').click();for(const f of document.querySelectorAll('#mech-stats [data-fig]'))window.__judge(f);});await page.waitForTimeout(200);
      const header=(await figs(page)).filter(f=>f.where==='header');assert.ok(header.length>=1,'the item’s header has a picture');assert.deepEqual(header.filter(f=>f.state!=='photo'),[],'the header’s picture is its photo from the first draw');
      await openAdd(page);let add=(await figs(page)).filter(f=>f.where==='add');assert.ok(add.length>=1);assert.deepEqual(add.filter(f=>f.state!=='photo'),[],'+ Add to Chassis shows the photo from the first draw');
      await page.evaluate(()=>{document.querySelector('#mech-add-chassis [data-add-kind="odometry"]').click();for(const f of document.querySelectorAll('#mech-add-chassis [data-fig]'))window.__judge(f);});await page.waitForSelector('#mech-add-chassis [data-add-odometry-cards] [data-sensor-card]');
      add=(await figs(page)).filter(f=>f.where==='add');const names=new Set(add.map(f=>f.tag));for(const t of ['goBILDAPinpoint','goBILDAOdometryPod','SparkFunOTOS'])assert.ok(names.has(t),`the Odometry choices show ${t}`);
      assert.deepEqual(add.filter(f=>f.state!=='photo'),[],'the Odometry choices (Pinpoint + 2 pods, three odometry pods, OTOS) show their photos from the first draw');
      for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(300);await page.screenshot({path:path.join(out,`fresh-launch-add-chassis-${theme}.png`)});}
      assert.deepEqual(errors,[]);console.log('mechanism photos UI: ok');}
    finally{await app.close();}}
})().catch(e=>{console.error(e);process.exit(1);}).finally(()=>fs.rmSync(data,{recursive:true,force:true}));
