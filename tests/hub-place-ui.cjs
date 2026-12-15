'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms → Chassis → Control Hub on the Starter Mecanum demo, in the real app: placement only.
//  A. Nothing on the page draws itself again while nobody touches it (a loop once re-rendered it several times a second,
//     and the facing pickers jittered and dropped clicks).
//  B. One pair of facing pickers, the card's Logo faces / USB ports face: every option takes effect, and each picker stays
//     the same element (the card is changed where it differs, not replaced under the pointer).
//  C. The card has no IMU connection pickers (Configure sets those); Find the Control Hub in the CAD puts the hub where
//     the kit has it, facing the way it is bolted there, and says so in one sentence.
//  D. Which way the numbers run is said once on the page; the part an open item is about is lit in the accent (off while
//     clicking); what the pointer is over while placing lights up whole in the ink; clicking a wheel while placing takes it.
//  E. Nothing follows from one robot to the next: on the Test setup (its own CAD) Find runs by itself and an intake is lit;
//     opening the Control Hub there puts the intake out and lights the hub, and on the demo the hub's item says nothing until
//     Find is pressed.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/hub-place-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/hub-place');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-hub-place-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const robot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    // E. The Test setup first.
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
    await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size').textContent),null,{timeout:90000});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(250);await page.click('#sim-setup-step-mechanisms');
    {const glow=()=>page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.glowing());
      await page.locator('#mech-rail [data-garage^="intake:"]').first().click();await page.waitForFunction(()=>document.querySelector('#mech-model-preview')?.deckPreview?.glowing().flash.groups.length>0,null,{timeout:30000});
      {const g=await glow();assert.equal(g.highlight,0,'a mechanism card keeps no steady accent');assert.ok(g.flash.color===g.colors.accent&&g.flash.xray,'its parts flash in the see-through accent');}
      await page.click('[data-garage="chassis:controller"]');await page.waitForFunction(()=>/Torque looked through your CAD/.test(document.querySelector('#mech-controller-imu [data-item-said="imu"]')?.textContent||''),null,{timeout:30000});
      await page.waitForTimeout(400);const g=await glow();assert.equal(g.highlight,0,'the intake opened before is no longer lit');assert.ok(g.flash.groups.length>0&&g.flash.groups[0].length>0&&g.flash.color===g.colors.accent&&g.flash.xray,'the hub, found, flashes in the accent, through the model');}
    await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id="preset:startermecanum"]').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');await page.waitForTimeout(1500);
    await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis:controller"]');
    const card='#mech-controller-imu';await page.waitForSelector(`${card} [data-sense-board="imu"]`);
    assert.equal(await page.textContent(`${card} [data-item-said="imu"]`),'','the demo says nothing of the Test robot before Find is pressed');
    await page.waitForFunction(()=>document.querySelector('#mech-model-preview')?.deckPreview?.kitParts().length>0,null,{timeout:60000});await page.waitForTimeout(1500);
    // A. Quiet while nobody touches it, once the card's flash has faded.
    await page.waitForFunction(()=>{const f=document.querySelector('#mech-model-preview').deckPreview.glowing().flash;return !f.on&&!f.running;},null,{timeout:5000});await page.waitForTimeout(300);
    // Device photos may still arrive after the CAD finishes. Once the first paint settles,
    // the pane must stay completely still for at least 1.5 seconds.
    const quiet=()=>page.evaluate(()=>new Promise(done=>{
      const pane=document.querySelector('#setup-view'),started=performance.now();let lastChange=started;
      const observer=new MutationObserver(()=>{lastChange=performance.now();});
      observer.observe(pane,{subtree:true,childList:true,attributes:true,characterData:true});
      const timer=setInterval(()=>{
        const now=performance.now(),still=now-lastChange>=1500;
        if(still||now-started>=10000){clearInterval(timer);observer.disconnect();done(still);}
      },100);
    }));
    assert.ok(await quiet(),'Setup stays still while nobody touches it');
    // C. Placement only: the connection pickers are gone, and Configure is named as where they are.
    for(const gone of ['#sense-imu-kind','[id="wire-port-robot.imu"]','[data-sense-kind]'])assert.equal(await page.locator(`${card} ${gone}`).count(),0,`${gone} is not on the card`);
    assert.doesNotMatch(await page.locator(card).innerText(),/Plugged into|Which IMU/);assert.match(await page.textContent('[data-setup-page=mechanisms] h2+.hint'),/Set their ports, names and the robot’s IMU in Setup → Configure\./,'the page says where, once');
    // B. Every facing, by both pairs of pickers.
    assert.deepEqual(await page.$$eval('#setup-view select',l=>l.filter(s=>s.offsetParent&&[...s.options].some(o=>o.value==='backward')).map(s=>s.id)),['sense-face-imu-a','sense-face-imu-b'],'one pair of facing pickers on the page');
    assert.equal(await page.locator('#sim-hub-logo, #sim-hub-usb, #sim-hub-mount').count(),0,'the second pair is gone');
    const sels=['#sense-face-imu-a','#sense-face-imu-b'];
    await page.evaluate(s=>{window.__pickers=s.map(q=>document.querySelector(q));},sels);
    const same=()=>page.evaluate(s=>s.every((q,i)=>window.__pickers[i]===document.querySelector(q)&&window.__pickers[i].isConnected),sels);
    for(const [sel,key] of [['#sense-face-imu-a','hubLogo'],['#sense-face-imu-b','hubUsb']]){
      const options=await page.$$eval(`${sel} option`,l=>l.map(o=>o.value));assert.equal(options.length,6,`${sel} has six facings`);
      for(const v of options){if(await page.locator(`${sel} option[value="${v}"]`).isDisabled())continue;
        await page.selectOption(sel,v);await page.waitForFunction(([k,v])=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot[k]===v,[key,v]);await page.waitForTimeout(120);
        assert.equal(await page.inputValue(sel),v,`${sel} shows ${v}`);assert.ok(await same(),`the pickers are the same elements after ${sel} → ${v}`);}}
    // C. Find the Control Hub in the CAD: the hub goes where the kit has it (4.25 in forward and 4.75 in left of the wheels' centre, USB ports Back).
    assert.equal((await page.textContent(`${card} [data-sensors-find]`)).trim(),'Find the Control Hub in the CAD');
    await page.fill(`${card} [data-sense-pos="imu:x"]`,'1');await page.press(`${card} [data-sense-pos="imu:x"]`,'Tab');await page.waitForTimeout(300);
    await page.click(`${card} [data-sensors-find]`);await page.waitForFunction(()=>/kit’s CAD/.test(document.querySelector('#mech-controller-imu [data-item-said="imu"]')?.textContent||''));
    {const said=await page.textContent(`${card} [data-item-said="imu"]`),r=await robot();
      assert.equal(said,'Placed where the kit’s CAD has it, with its logo facing Top and its USB ports facing Back.');
      assert.doesNotMatch(said,/no Control Hub|named in your CAD/i);assert.deepEqual([r.hubLogo,r.hubUsb],['up','backward']);
      assert.equal(await page.inputValue(`${card} [data-sense-pos="imu:x"]`),'4.25');assert.equal(await page.inputValue(`${card} [data-sense-pos="imu:y"]`),'4.75');}
    // D. Said once: where the numbers are measured from.
    assert.equal(await page.locator('#setup-view [data-frame]:visible').count(),1);assert.equal(await page.textContent('#mech-stats [data-frame]'),'Everything here is as you see the robot standing behind it. Forward and left are measured from the centre of the robot, where its wheels’ diagonals cross, and height from the floor.');
    // The part an open item is about is lit on the model, whole: the hub, then the wheel.
    const lit=()=>page.evaluate(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,parts=p.kitParts(),g=p.glowing();return {seen:g.flash.kitIds.map(u=>parts.find(x=>x.uuid===u)).map(x=>x&&(x.key||x.kind)),hover:g.hover.map(u=>parts.find(x=>x.uuid===u)).map(x=>x&&(x.key||x.kind))};});
    // A press in the pane (Find) left the card open but not selected, and the model plain; selecting the card lights the hub.
    await page.waitForTimeout(500);assert.deepEqual((await lit()).seen,[],'the model is plain while no card is selected');
    await page.click('[data-garage="chassis:controller"]');await page.waitForTimeout(400);assert.deepEqual((await lit()).seen,['hub'],'the Control Hub is lit');await page.screenshot({path:path.join(out,'hub.png')});
    await page.click('[data-garage="chassis:frontLeft"]');await page.waitForTimeout(800);assert.deepEqual((await lit()).seen,['wheel'],'and its wheel');
    // Placing a wheel: the wheel under the pointer lights up whole, and a click takes its centre.
    for(const axis of ['x','y']){const box=`#mech-drive-ports [data-wheel-pos="frontLeft"][data-wheel-axis="${axis}"]`;await page.fill(box,'0');await page.press(box,'Tab');}
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wheelPos.frontLeft.x===0);
    await page.click('#mech-drive-ports [data-wheel-place="frontLeft"]');
    // The model is put together again after the typed numbers (a reload of the simulation, a second or so): wait until it has
    // been still for a second, as a team's pointer would arrive after it.
    await page.evaluate(()=>new Promise(done=>{const p=document.querySelector('#mech-model-preview').deckPreview,u=p.update;let last=performance.now();p.update=function(...a){last=performance.now();return u.apply(this,a);};
      const end=performance.now()+20000,look=()=>{if(performance.now()-last>1000||performance.now()>end){p.update=u;done();}else setTimeout(look,100);};look();}));
    await page.locator('#mech-model-preview canvas').first().scrollIntoViewIfNeeded();
    const wheelPoint=()=>page.evaluate(()=>{const p=document.querySelector('#mech-model-preview').deckPreview,w=p.kitParts().filter(x=>x.kind==='wheel').sort((a,b)=>(b.lo[0]+b.hi[0])+(b.lo[1]+b.hi[1])-(a.lo[0]+a.hi[0])-(a.lo[1]+a.hi[1]))[0],c=[0,1,2].map(i=>(w.lo[i]+w.hi[i])/2);return {...p.screenAt([c[0],w.hi[1],c[2]]),c};});
    let at=await wheelPoint();await page.mouse.move(at.x,at.y);await page.waitForFunction(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().hover.length===1);assert.deepEqual((await lit()).hover,['wheel'],'the wheel under the pointer lights up whole');
    {const c=(await page.evaluate(()=>document.querySelector('#mech-model-preview').deckPreview.glowing())).colors;const ends=[c.ink,c.onInk].sort((a,b)=>a-b),got=[c.hover.dark,c.hover.light].sort((a,b)=>a-b);assert.deepEqual(got,ends,'what the pointer is over is washed and outlined in the ink and the colour on it, not the accent');assert.ok(!got.includes(c.accent));}
    assert.match(await page.textContent('#mech-model-help'),/click to take the 104 mm mecanum wheel/);
    // In both themes: the hovered wheel shows, repainted for the theme (the light one on its black tyre, outlined in the dark one).
    for(const theme of ['dark','light']){
      await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);
      await page.waitForFunction(()=>{
        const c=document.querySelector('#mech-model-preview').deckPreview.glowing().colors;
        return c.hover&&[c.hover.dark,c.hover.light].sort().join() === [c.ink,c.onInk].sort().join();
      });
      await page.screenshot({path:path.join(out,`wheel-hover-${theme}.png`)});
    }
    await page.evaluate(()=>{delete document.documentElement.dataset.theme;});await page.waitForTimeout(300);
    // From the wheel onto the frame: the wheel goes dark, and the line says a click places it at that point.
    {const pts=await page.evaluate(()=>{const p=document.querySelector('#mech-model-preview').deckPreview;return [[0,-7.6,3.2],[0,7.6,3.2],[-6.6,0,3.2],[0,0,3.2],[-3,-7.6,3.2],[3,7.6,3.2]].map(q=>p.screenAt(q));});let off=null;
      for(const q of pts){await page.mouse.move(q.x,q.y);await page.waitForTimeout(250);if(/click to place it here/.test(await page.textContent('#mech-model-help'))){off=q;break;}}
      assert.ok(off,'a point on the frame was found');assert.deepEqual((await lit()).hover,[],'the wheel is no longer lit once the pointer is on the frame');
      at=await wheelPoint();await page.mouse.move(at.x,at.y);await page.waitForFunction(()=>document.querySelector('#mech-model-preview').deckPreview.glowing().hover.length===1);assert.deepEqual((await lit()).hover,['wheel'],'and lights again back on the wheel');}
    await page.mouse.down();await page.mouse.up();await page.waitForTimeout(600);
    {const p=(await robot()).wheelPos.frontLeft;assert.ok(Math.abs(p.x-at.c[0])<.01&&Math.abs(p.y-at.c[1])<.01,`the wheel's centre is taken: ${JSON.stringify([p,at.c])}`);assert.ok(Math.abs(p.x-6.614)<.05&&Math.abs(p.y-8.15)<.05,`it is the front left wheel: ${JSON.stringify(p)}`);}
    assert.deepEqual(errors,[]);console.log('hub place UI: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
