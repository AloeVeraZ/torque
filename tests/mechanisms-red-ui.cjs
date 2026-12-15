'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms has one rule for what is red (mechChecks in ui/simulation.js), read by the rail, the step bar and
// Calibrate's lock, in the real app on the first run's Test setup:
//  A. More servos than the game allows (R503): the step is red and so is every item whose servo counts, and the family
//     above it, folded or not. The open item says what is wrong. No item is green while the step is red, and no item is red
//     while the step is not.
//  B. Calibrate shows only the red items, each with a button that opens it in Setup → Mechanisms.
//  C. A number marked red is red on its own item, the step and Calibrate the same way.
//  D. With nothing red, the step is not red, every item is green or amber, and Calibrate opens.
// Screenshots go to test-results/mechanisms-red/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanisms-red-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms-red');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-red-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    const ready=async()=>{await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
      // Production is chassis-only. Exercise the same full mechanism fixture as mechanisms-ui on each reload.
      await page.evaluate(()=>{window.DeckMechanismTypes.CHASSIS_ONLY=false;});};
    await ready();
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size').textContent),null,{timeout:90000});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(250);
    await page.click('#sim-setup-step-mechanisms');await page.click('#mech-from-cad');
    await page.waitForFunction(()=>/From your CAD|Nothing in your CAD/.test(document.querySelector('#mech-list-status').textContent),null,{timeout:60000});await page.waitForTimeout(800);
    // The robot's saved setup is changed and the page reloaded, so the app starts on it (a save on the way out is held back).
    const extraServos=async n=>{await page.evaluate(n=>{const k='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(k)),set=m=>{m.others=(m.others||[]).filter(o=>o.name.indexOf('Extra servo')!==0).concat(Array.from({length:n},(_,i)=>({name:'Extra servo '+(i+1),kind:'servo'})));};
      set(p.mechanisms);for(const s of p.setups||[])if(s.id===p.setupId)set(s.data.mechanisms);localStorage.setItem(k,JSON.stringify(p));const was=Storage.prototype.setItem;Storage.prototype.setItem=function(a,b){if(a!==k)was.call(this,a,b);};},n);
      await page.reload();await ready();await page.waitForTimeout(2500);};
    const theme=t=>page.evaluate(t=>{document.documentElement.dataset.theme=t;},t);
    const shots=async name=>{for(const t of ['dark','light']){await theme(t);await page.waitForTimeout(250);await page.screenshot({path:path.join(out,`${name}-${t}.png`)});}};
    const gate=()=>page.evaluate(()=>{const v=document.querySelector('#calibrate-view'),g=v.querySelector('#cal-gate');return {gated:v.querySelector('.cal-page').hasAttribute('data-gated'),shown:!g.hidden,text:g.firstChild.textContent,
      items:[...v.querySelectorAll('#cal-gate-items [data-gate-item]')].map(b=>b.dataset.gateItem),open:[...v.querySelectorAll('[data-cal-top-panel=calibrate]')].filter(e=>e.getClientRects().length).length};});
    const rail=()=>page.evaluate(()=>{const b=document.querySelector('#sim-setup-step-mechanisms');return {step:b.dataset.state||'',why:b.title,tiles:Object.fromEntries([...document.querySelectorAll('#mech-rail [data-garage]')].map(t=>[t.dataset.garage,t.dataset.state||''])),notice:document.querySelector('#mech-stats .notice')?.textContent||''};});
    const toMech=async()=>{await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('#sim-setup-step-mechanisms');await page.waitForTimeout(800);};
    const toCal=async()=>{await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');await page.click('[data-robot-section=mechanisms]');await page.waitForTimeout(800);};
    // One rule: the step is red exactly when an item is red.
    const agree=(r,what)=>{const bad=Object.entries(r.tiles).filter(([,s])=>s==='bad').map(([k])=>k);assert.equal(r.step==='incomplete',bad.length>0,`${what}: step ${r.step||'clear'}, red items ${bad.join(', ')||'none'}`);
      for(const [k,s] of Object.entries(r.tiles))assert.ok(['done','warn','bad',''].includes(s),`${what}: ${k} has a state`);return bad;};

    // A. Nine servos over the eight R503 allows. Calibrate is opened first, before Mechanisms is drawn on this launch.
    await extraServos(9);
    await toCal();{const g=await gate();assert.ok(g.gated&&g.shown,`Calibrate is locked: ${JSON.stringify(g)}`);assert.match(g.text,/Fix these parts in Setup → Mechanisms/);assert.equal(g.open,0,'Calibrate shows nothing but the list');assert.ok(g.items.length>0,'it lists the red items');}
    await shots('locked-calibrate');
    const listed=(await gate()).items;
    await toMech();{const r=await rail(),bad=agree(r,'over the limit');assert.equal(r.step,'incomplete');assert.match(r.why,/servos.*R503/);assert.ok(bad.length>=listed.length);
      // The count under Your robot and the R503 sentence say the same number of servos.
      {const said=await page.locator('#mech-count').textContent();assert.equal(/and (\d+) servos?/.exec(said)?.[1],/(\d+) servos/.exec(r.why)?.[1],`${said} / ${r.why}`);}
      for(const k of listed)assert.equal(r.tiles[k],'bad',`${k}, listed by Calibrate, is red in the rail`);
      // A family is red when a part under it is: the Intake over its ramp, a turret over its shooter.
      for(const [k,s] of Object.entries(r.tiles))if(s==='bad'){const fam=await page.evaluate(k=>{const t=document.querySelector(`#mech-rail [data-garage="${CSS.escape(k)}"]`);let x=t.closest('.sim-tile-fam')||t;for(let p=x.previousElementSibling;p;p=p.previousElementSibling){const own=p.matches('.sim-tile-fam')?p.querySelector('[data-garage]'):p.matches('[data-garage]')?p:null;if(own&&!own.classList.contains('sim-tile-sub')&&t.classList.contains('sim-tile-sub'))return own.dataset.garage;if(own&&!own.classList.contains('sim-tile-sub'))return null;}return null;},k);if(fam)assert.equal(r.tiles[fam],'bad',`${fam} is red over ${k}`);}}
    // B. A button in Calibrate opens that item, which says what is wrong.
    await toCal();await page.locator('#calibrate-view #cal-gate-items [data-gate-item]').first().click();await page.waitForFunction(()=>state.page==='setup');await page.waitForTimeout(800);
    {const r=await rail(),picked=await page.evaluate(()=>document.querySelector('#mech-rail [aria-pressed=true]')?.dataset.garage);assert.equal(picked,listed[0],'the item opens');assert.match(r.notice,/servos.*R503/,'the open item says why');
      assert.ok(await page.evaluate(k=>{const t=document.querySelector(`#mech-rail [data-garage="${CSS.escape(k)}"]`).getBoundingClientRect();return t.top>=0&&t.bottom<=innerHeight;},picked),'its item is in view in the rail');}
    await shots('locked-mechanisms');
    // Folded, a family still shows it.
    {const fam=await page.evaluate(()=>[...document.querySelectorAll('#mech-rail .sim-tile-fam')].map(f=>f.querySelector('[data-garage]')).find(t=>t.dataset.state==='bad'&&!t.classList.contains('sim-tile-sub'))?.dataset.garage);
      if(fam){await page.click(`[data-garage-fold="${fam}"]`);await page.waitForTimeout(300);const r=await rail();assert.equal(r.tiles[fam],'bad',`${fam} folded is still red`);await page.click(`[data-garage-fold="${fam}"]`);await page.waitForTimeout(300);}}

    // D. Back under the limit: nothing red, and Calibrate opens.
    await extraServos(0);
    await toCal();{const g=await gate();assert.doesNotMatch(g.text,/Fix these parts in Setup → Mechanisms/,'Calibrate is not held by Mechanisms');assert.deepEqual(g.items,[]);}
    await shots('open-calibrate');
    await toMech();{const r=await rail(),bad=agree(r,'under the limit');assert.deepEqual(bad,[],'nothing is red');assert.notEqual(r.step,'incomplete');}
    await shots('open-mechanisms');

    // C. A number marked red: on its own item and the step, at once. (It is never kept, so it does not reach Calibrate.)
    {let key=null,box=null;for(const k of await page.locator('#mech-rail [data-garage]').evaluateAll(ts=>ts.map(t=>t.dataset.garage))){if(/^(group:|chassis)/.test(k))continue;await page.click(`[data-garage="${k}"]`);await page.waitForTimeout(250);
        // A number that keeps what was typed (one Torque puts back in range at once, like the flywheel's speed, never shows red).
        const b=page.locator('.sim-mech-main input[type=number][min]:visible');for(let n=0;n<await b.count()&&!box;n++){const x=b.nth(n),min=Number(await x.getAttribute('min')),was=await x.inputValue();
          await x.fill(String(min-1000));await x.press('Tab');await page.waitForTimeout(400);if(await x.inputValue()===String(min-1000)){key=k;box=x;box.was=was;}else{await x.fill(was);await x.press('Tab');await page.waitForTimeout(300);}}
        if(box)break;}
      assert.ok(box,'a mechanism has a number');const was=box.was;await page.waitForTimeout(200);
      const r=await rail();agree(r,'a red number');assert.equal(r.tiles[key],'bad',`${key} is red`);assert.equal(r.step,'incomplete');assert.match(r.notice,/marked red/);
      await box.fill(was);await box.press('Tab');await page.waitForTimeout(600);
      assert.deepEqual(agree(await rail(),'fixed'),[]);}
    assert.deepEqual(errors,[]);
    console.log(`mechanisms-red-ui: passed. Screenshots in ${out}`);
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
