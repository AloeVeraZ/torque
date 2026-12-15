'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Nothing churns while nobody touches it, in the real app: on Drive, Setup, Calibrate, Simulate, Settings and the Driver
// Station, two idle seconds change the page only a little (a clock, a status read once a second) and ask for no animation
// frames. A loop that draws a page again and again (Setup's Mechanisms once re-rendered 6 times a second and jittered its
// pickers; the controller calibration rewrote its buttons 20 times a second) shows up here as hundreds of changes.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/idle-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..');
// Changes allowed in 2 s on a page at rest: the Driver Station's session clock ticks, and Calibrate's board is drawn once a
// second; what is read every second (controllers, network) writes only when it changes. A loop writes hundreds.
const MOST=12;
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-idle-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,DECK_CONTROLLER_TEST:'1'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>{window.__frames=0;const r=window.requestAnimationFrame;window.requestAnimationFrame=function(f){window.__frames++;return r.call(this,f);};});
    const idle=()=>page.evaluate(()=>new Promise(done=>{const count={};let n=0;const name=e=>e&&e.nodeType===1?e.tagName.toLowerCase()+(e.id?'#'+e.id:''):String(e?.nodeName);
      const o=new MutationObserver(list=>{for(const m of list){n++;const k=`${m.type}:${m.attributeName||''}:${name(m.target)}<${name(m.target.parentElement)}`;count[k]=(count[k]||0)+1;}});
      o.observe(document,{subtree:true,childList:true,attributes:true,characterData:true});const f0=window.__frames;
      setTimeout(()=>{o.disconnect();done({changes:n,frames:window.__frames-f0,most:Object.entries(count).sort((a,b)=>b[1]-a[1]).slice(0,5)});},2000);}));
    const check=async(where,still)=>{await page.waitForTimeout(4000);const r=await idle();if(still)assert.ok(!r.most.some(([k])=>k.includes(still)),`${still} is written again and again while idle on ${where}: ${JSON.stringify(r.most)}`);console.log(`${where}: ${r.changes} changes, ${r.frames} frames in 2 s idle${r.changes?` (${r.most.map(([k,n])=>`${k} ×${n}`).join(', ')})`:''}`);
      assert.ok(r.changes<=MOST,`${where} churns while idle: ${r.changes} changes in 2 s, most from ${JSON.stringify(r.most)}`);assert.ok(r.frames<=4,`${where} asks for ${r.frames} animation frames in 2 s idle`);};
    for(const p of ['drive','setup','calibrate','simulation','settings']){await page.evaluate(n=>window.deck.page(n),p);
      if(p==='simulation'){
        // The first visit loads the field and plans both demonstration paths before it can idle.
        await page.waitForFunction(()=>document.querySelector('#sim-obstacles').hasChildNodes()&&
          !/planning|calculating/i.test(document.querySelector('#sim-plan-status').textContent),null,{timeout:60000});
      }
      await check(p);}
    // Setup → Mechanisms on the Starter Mecanum demo (its Control Hub), where the loop was.
    await page.evaluate(()=>window.deck.page('setup'));await page.click('#sim-setup-step-mechanisms');await page.click('[data-garage="chassis:controller"]');await check('Setup → Mechanisms → Control Hub');
    // Setup → Configure with no robot: the hub's list, then its Motors with Robot uses it as on each port.
    await page.click('#setup-view .setup-flow [data-flow="configure"]');await page.waitForSelector('#rs-step-configure [data-ce-family="motor"]');await check('Setup → Configure');
    await page.click('#rs-step-configure [data-ce-family="motor"]');await page.waitForSelector('#rs-step-configure [data-ce-use]');await check('Setup → Configure → Motors');
    // Keep the absent robot on loopback. Route the station to an ephemeral
    // port and leave the peer unbound so no discovery replies arrive.
    await app.evaluate(({app})=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      req('./tests/fixtures/robocol-loopback.cjs').routeLoopback(['127.0.0.1']);
      const {FtcSocket}=req('./src/ftc.cjs'),open=FtcSocket.prototype.open;
      FtcSocket.prototype.open=function(){this.localAddress='127.0.0.1';return open.call(this);};
    });
    await page.evaluate(()=>window.deck.page('drive'));await page.evaluate(()=>window.deck.open({url:'127.0.0.2',name:'Practice bot',kind:'ftc'}));await page.waitForFunction(()=>state.kind==='ftc'&&!state.loading,null,{timeout:20000});await check('the Driver Station');
    // A controller the OS does not map, with nothing in slot 1: the bar says so, and says it once.
    await page.evaluate(()=>window.deck.page('drive'));await page.evaluate(()=>window.__deckGamepadTest.set([{id:'Generic USB Joystick',index:0,mapping:'',connected:true,axes:[0,0,0,0],buttons:Array.from({length:12},()=>({pressed:false,value:0}))}]));
    await page.waitForFunction(()=>/Unmapped device/.test(document.querySelector('#controller-1 small')?.textContent||''));await check('Drive with an unmapped controller','controller-1');
    assert.deepEqual(errors,[]);console.log('idle UI: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
