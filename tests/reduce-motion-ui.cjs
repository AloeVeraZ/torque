'use strict';
require('./no-robot.cjs');// no test copy of Torque reaches a real Control Hub
// Reduce motion (ui/motion.js, docs/MOTION.md): the three-dot menu's tick box turns it on and off, Simulate → Video editor
// shows the same state, and while it is on nothing moves: no CSS animation or transition longer than a press runs, DEV's
// text-character background turns at a fifth of its speed, and the robot model's view cube jumps instead of turning. Each check is
// first made with it off, so it cannot pass on a screen where nothing moves anyway.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.join(__dirname,'..');
(async()=>{
  const env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:fs.mkdtempSync(path.join(os.tmpdir(),'deck-motion-'))};delete env.ELECTRON_RUN_AS_NODE;let app;
  try{
    app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root,...(env.DECK_ELECTRON_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[])],env});
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!window.DeckMotion&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.emulateMedia({reducedMotion:'no-preference'});
    const on=()=>page.evaluate(()=>document.documentElement.hasAttribute('data-reduce-motion'));
    const go=p=>page.evaluate(async p=>{await window.deck.page(p);for(let i=0;i<100&&state.page!==p;i++)await new Promise(r=>setTimeout(r,50));},p);
    // Every running CSS animation and transition longer than a press (150 ms), as name and duration.
    const moving=()=>page.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running'&&(a.effect?.getComputedTiming?.().duration===Infinity||a.effect?.getComputedTiming?.().activeDuration>150)).map(a=>`${a.animationName||a.transitionProperty||'?'} on ${a.effect?.target?.id||a.effect?.target?.className?.baseVal||a.effect?.target?.className||a.effect?.target?.tagName}`));
    // Things that move when shown: the menu opening, a page arriving, a dialog, Wi-Fi joining. Opened together, then sampled.
    const stir=async()=>{await go('settings');await go('connect');await page.evaluate(()=>{document.querySelector('#more').click();});await page.evaluate(()=>{document.querySelector('#network-chip').toggleAttribute('data-joining',true);document.querySelector('#shortcuts-dialog')?.showModal();});await page.waitForTimeout(40);
      const seen=await moving();await page.evaluate(()=>{document.querySelector('#shortcuts-dialog')?.close();document.querySelector('#network-chip').removeAttribute('data-joining');});if(await page.evaluate(()=>!document.querySelector('#menu').hidden))await page.evaluate(()=>document.querySelector('#more').click());return seen;};
    // DEV's background: two pictures of its canvas 700 ms apart, once the page has settled (a page arriving can resize it once).
    const background=()=>page.evaluate(async()=>{await new Promise(r=>setTimeout(r,500));const c=document.querySelector('canvas.theme-ascii');if(!c)return null;const a=c.toDataURL();await new Promise(r=>setTimeout(r,700));return a!==c.toDataURL();});
    // The robot model's view cube: right after asking for a new view, is it still turning?
    const turning=()=>page.evaluate(()=>{const p=document.querySelector('#mech-model-preview').deckPreview;const was=p.viewNow();p.turnTo({dir:was.offset[2]>0?[1,0,-.4]:[0,-1,1]});return p.turned();});

    // Off to begin with (the system asks for no less motion): the menu's box says so, and things move.
    assert.equal(await on(),false,'off when the system asks for no less motion');
    await page.evaluate(()=>document.querySelector('#more').click());
    assert.equal(await page.getAttribute('#menu-motion','role'),'menuitemcheckbox');assert.equal(await page.getAttribute('#menu-motion','aria-checked'),'false');
    assert.match(await page.textContent('#menu-motion'),/Reduce motion/);await page.evaluate(()=>document.querySelector('#more').click());
    const before=await stir();assert.ok(before.length>0,'with Reduce motion off, opening the menu and a page moves');

    // DEV moves; the model's view turns.
    await go('settings');await page.locator('#themes-app [role=radio]',{hasText:'DEV'}).click();await page.waitForFunction(()=>!!document.querySelector('canvas.theme-ascii'));
    assert.equal(await background(),true,'DEV’s background moves with Reduce motion off');
    await go('simulation');await page.waitForFunction(()=>/Deck test robot: [0-9.]+ × /.test(document.querySelector('#sim-mesh-size')?.textContent||''),null,{timeout:90000});
    await go('setup');await page.click('#sim-setup-step-robot');await page.click('#rs-control-card [data-controller="ftc"]');await page.waitForTimeout(250);await page.click('#sim-setup-step-mechanisms');
    await page.waitForFunction(()=>!!document.querySelector('#mech-model-preview')?.deckPreview?.turnTo);
    assert.equal(await turning(),true,'with Reduce motion off the model’s view turns');await page.waitForFunction(()=>!document.querySelector('#mech-model-preview').deckPreview.turned());

    // On, from the menu: the box is ticked, the root carries the switch and it is kept.
    await go('connect');await page.evaluate(()=>document.querySelector('#more').click());await page.click('#menu-motion');
    assert.equal(await on(),true,'the menu turns Reduce motion on');assert.equal(await page.getAttribute('#menu-motion','aria-checked'),'true');
    assert.equal(await page.evaluate(()=>localStorage.getItem('deck-reduce-motion')),'on','the choice is kept');
    await page.evaluate(()=>{if(!document.querySelector('#menu').hidden)document.querySelector('#more').click();});
    const after=await stir();assert.deepEqual(after,[],'with Reduce motion on, nothing animates for longer than a press');
    await go('settings');assert.equal(await background(),true,'DEV’s background keeps turning, slowly, under Reduce motion');
    await go('setup');await page.click('#sim-setup-step-mechanisms');await page.waitForFunction(()=>!!document.querySelector('#mech-model-preview')?.deckPreview?.turnTo);
    assert.equal(await turning(),false,'the model’s view jumps to the new view');

    // The Video editor shows the same switch, and its box turns it off for the whole app.
    await go('simulation');await page.click('button[data-tab=run]');await page.click('[data-practice=teleop]');
    await page.click('#sim-run');
    await page.waitForFunction(()=>/TeleOp/.test(document.querySelector('#sim-practice-phase').textContent));await page.waitForTimeout(1200);await page.click('#sim-stop');
    await page.waitForFunction(()=>document.querySelector('#sim-tab-video').dataset.state==='done');await page.click('#sim-tab-video');
    await page.waitForFunction(()=>!!document.querySelector('#studio-reduce-motion'),null,{timeout:30000});
    assert.equal(await page.isChecked('#studio-reduce-motion'),true,'the Video editor shows Reduce motion on');
    await page.waitForFunction(()=>document.querySelector('#studio-loading').hidden,null,{timeout:30000});
    await page.click('#studio-play');await page.waitForTimeout(600);await page.click('#studio-play');
    await page.fill('#studio-name','Unsaved practice edit');await page.press('#studio-name','Tab');
    await page.click('#studio-end');
    const editState=()=>page.evaluate(()=>({
      page:state.page,tab:document.querySelector('#sim-tab-video').getAttribute('aria-selected'),
      name:document.querySelector('#studio-name').value,time:document.querySelector('#studio-time').textContent,
      undo:!document.querySelector('#studio-undo').disabled
    }));
    const edit=await editState();assert.equal(edit.undo,true,'the editor has an unsaved change to preserve');
    await page.evaluate(()=>{
      window.studioMotionReplays=[];
      window.DeckMotion.watch(on=>{
        if(!on)window.studioMotionReplays.push(document.querySelector('#simulation-view').getAnimations()
          .some(a=>a.animationName==='view-in'&&a.playState==='running'));
      });
    });
    await page.uncheck('#studio-reduce-motion');assert.equal(await on(),false,'the Video editor’s box turns it off');
    assert.deepEqual(await editState(),edit,'the Video editor’s box preserves the open edit and playhead');
    await page.evaluate(()=>document.querySelector('#more').click());assert.equal(await page.getAttribute('#menu-motion','aria-checked'),'false','the menu shows the change');await page.evaluate(()=>document.querySelector('#more').click());
    await page.check('#studio-reduce-motion');assert.equal(await on(),true,'and on again');

    // Off again from the menu: things move again.
    await page.evaluate(()=>document.querySelector('#more').click());await page.click('#menu-motion');
    assert.equal(await on(),false,'the menu turns Reduce motion off');await page.evaluate(()=>{if(!document.querySelector('#menu').hidden)document.querySelector('#more').click();});
    assert.deepEqual(await editState(),edit,'the menu preserves the open edit and playhead');
    assert.deepEqual(await page.evaluate(()=>window.studioMotionReplays),[false,false],'neither switch replays the current view’s entrance');
    assert.ok((await stir()).length>0,'with Reduce motion off again, things move');
    assert.ok(await page.evaluate(()=>parseFloat(getComputedStyle(document.querySelector('#more')).transitionDuration)>0),'buttons ease their colour again');
    await go('settings');assert.equal(await background(),true,'DEV’s background moves again');

    // The Driver Station is its own window: it follows the same switch, on and off, as soon as it changes.
    await app.evaluate(({app})=>{const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');const {FtcSocket}=req('./src/ftc.cjs'),{SimController}=req('./tools/ftc-sim.cjs');
      FtcSocket.prototype.open=async function(){this.address='10.9.9.9';const self=this;this.sim=new SimController({send:b=>{for(const fn of self.listeners)fn(new Uint8Array(b));}}).start();this.socket={close(cb){cb&&cb();}};return this;};
      FtcSocket.prototype.send=function(bytes){try{this.sim?.receive(new Uint8Array(bytes));}catch{}};FtcSocket.prototype.close=async function(){this.sim?.stop();this.sim=null;this.socket=null;this.listeners.clear();};});
    await page.evaluate(()=>window.deck.open({url:'10.9.9.9',name:'Practice bot',kind:'ftc'}));await page.waitForFunction(()=>state.kind==='ftc'&&!state.loading,null,{timeout:20000});
    let ds=null;for(let i=0;i<50&&!ds;i++){ds=app.context().pages().find(p=>p.url().includes('ui/ftc/index.html'));if(!ds)await page.waitForTimeout(100);}assert.ok(ds,'the Driver Station opened');
    await ds.waitForFunction(()=>!!window.DeckMotion);const dsOn=()=>ds.evaluate(()=>document.documentElement.hasAttribute('data-reduce-motion'));
    assert.equal(await dsOn(),false,'the Driver Station starts as the menu says');
    await page.evaluate(()=>window.DeckMotion.set(true));await ds.waitForFunction(()=>document.documentElement.hasAttribute('data-reduce-motion'),null,{timeout:3000});
    assert.equal(await ds.evaluate(()=>getComputedStyle(document.body).transitionDuration.split(',').every(d=>parseFloat(d)===0)),true);
    await page.evaluate(()=>window.DeckMotion.set(false));await ds.waitForFunction(()=>!document.documentElement.hasAttribute('data-reduce-motion'),null,{timeout:3000});assert.equal(await dsOn(),false);

    // Unticked while the system asks for less motion: the choice wins, so motion stays on; forgetting it follows the system.
    await page.emulateMedia({reducedMotion:'reduce'});await page.waitForTimeout(100);assert.equal(await on(),false,'a kept choice wins over the system');
    await page.evaluate(()=>window.DeckMotion.set(null));assert.equal(await on(),true,'with no choice kept, it follows the system');
    assert.deepEqual(errors,[]);console.log('Reduce motion checks passed');
  }finally{await app?.close();}
})().catch(e=>{console.error(e);process.exit(1);});
