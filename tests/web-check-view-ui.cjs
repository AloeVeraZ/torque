'use strict';
// Calibrate → Robot → Chassis tuning on the website with the simulated robot: a check's view keeps the robot's picture still while
// its words scroll beneath it (never behind it) and end at Close, with no scroll bar of its own, then the same wheel moves the pane;
// a stopped run says so first, at the top of the pane, in the shared notice look. At every window size and scroll position no line
// of a check's words lies under the picture, on a mecanum and on each kind of swerve. Usage: node tests/web-check-view-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-check-view');
fs.mkdirSync(results,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const C=require('../ui/sim-config.js'),lunala=require('./fixtures/lunala-kiwi-swerve.json');
// In the page: the picture, the check's words, and the lines of words that show (cut to what their scrollers leave in view) under it.
const covered=({picture,words})=>{
  const pic=document.querySelector(picture),p=pic.getBoundingClientRect(),under=[];let lines=0,first=null;
  const walk=document.createTreeWalker(document.querySelector(words),NodeFilter.SHOW_TEXT);
  for(let n;n=walk.nextNode();){
    if(!n.data.trim()||!n.parentElement.checkVisibility({visibilityProperty:true}))continue;
    let top=0,bottom=innerHeight,floats=false;
    for(let e=n.parentElement;e;e=e.parentElement){const css=getComputedStyle(e);if(css.position==='fixed')floats=true;
      if(css.overflowY!=='visible'){const c=e.getBoundingClientRect();top=Math.max(top,c.top);bottom=Math.min(bottom,c.bottom);}}
    if(floats)continue;// a Stop that floats over the page
    const range=document.createRange();range.selectNodeContents(n);
    for(const line of range.getClientRects()){lines++;first??=line.toJSON();const a=Math.max(line.top,top),b=Math.min(line.bottom,bottom);
      if(b-a>1&&Math.min(b,p.bottom)-Math.max(a,p.top)>1&&Math.min(line.right,p.right)-Math.max(line.left,p.left)>1)under.push(n.data.trim());}
  }
  return {pic:p.toJSON(),lines,first,under,wide:document.documentElement.scrollWidth-innerWidth};};
async function clear(page,name,at){
  for(const width of [360,480,640,768,1024,1280])for(const height of [540,720,800]){
    await page.setViewportSize({width,height});await wait(200);
    const stacked=width<=860||height<560,size=`${name} at ${width}×${height}`;let still=null;
    for(const part of [0,.15,.3,.5,.75,1]){
      const moved=await page.evaluate(part=>{let most=0;for(const e of [document.scrollingElement,document.querySelector('#cal-panel-imucal'),document.querySelector('[data-run-text]')]){
        const room=e.scrollHeight-e.clientHeight;if(e!==document.scrollingElement&&!/auto|scroll/.test(getComputedStyle(e).overflowY))continue;e.scrollTop=part*room;most=Math.max(most,e.scrollTop);}return most;},part);
      await wait(60);const now=await page.evaluate(covered,at);
      assert.ok(now.pic.width>50&&now.lines>3,size+': the picture and the words show');
      assert.deepEqual(now.under,[],`${size}, scrolled ${part}: no words under the picture`);
      assert.ok(now.wide<=0,size+': nothing scrolls sideways');
      if(part===0&&stacked)assert.ok(now.first.top>=now.pic.bottom-1,size+': the words start below the picture');
      if(part===1&&stacked)assert.ok(moved>0,size+': the page scrolled');
      if(!stacked&&at.words==='[data-run-text]'){still??=now.pic.top;assert.equal(Math.round(now.pic.top),Math.round(still),size+': the picture stays put');}
      if(part===.5&&height===720&&[480,1280].includes(width))await page.screenshot({path:path.join(results,`${name.replace(/\W+/g,'-')}-${width}.png`),animations:'disabled'});
    }
  }
  await page.setViewportSize({width:1280,height:800});await wait(200);
}
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(60000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.click('#robot-setup-tab');
    await page.click('#calibrate-tab');await page.click('#cal-gate-sim');await page.click('#cal-robot-chassis');
    await page.click('[data-fca-rerun=wheels]');
    await page.locator('#cal-imucal [data-fca-detail=wheels]').waitFor({timeout:120000});
    await page.locator('#cal-imucal [data-fca="stop"]').waitFor({state:'detached'});
    await page.click('#cal-imucal [data-fca-detail=wheels]');await page.locator('[data-run-found] [data-fca-detail-close]').waitFor();await wait(500);
    const read=()=>page.evaluate(()=>{
      const box=s=>document.querySelector(s).getBoundingClientRect(),text=document.querySelector('[data-run-text]'),pane=document.querySelector('#cal-panel-imucal');
      const bars=[...pane.querySelectorAll('*')].filter(e=>e.offsetWidth-e.clientWidth>2&&e.scrollHeight>e.clientHeight&&getComputedStyle(e).overflowY!=='visible').map(e=>e.id||e.className);
      return {pic:box('[data-run-still]').toJSON(),text:box('[data-run-text]').toJSON(),title:box('[data-run-found] .fca-detail h3').toJSON(),close:box('[data-run-found] [data-fca-detail-close]').toJSON(),
        inner:text.scrollTop,innerEnd:text.scrollHeight-text.clientHeight,pane:pane.scrollTop,paneBox:pane.getBoundingClientRect().toJSON(),bars};});
    const start=await read();
    assert.deepEqual(start.bars,[],'no scroll bar inside the pane');
    assert.ok(start.text.top>=start.pic.bottom,'the words start below the picture');
    assert.ok(start.innerEnd>0,'the check view is longer than its room, so this test scrolls it');
    const over=await page.locator('[data-run-text]').boundingBox();
    await page.mouse.move(over.x+over.width/2,over.y+Math.min(over.height-10,40));
    // Spaced out: Chrome keeps a quick run of wheel steps on the scroller it started in.
    let mid=null;
    for(let i=0;i<40;i++){
      await page.mouse.wheel(0,80);await wait(150);
      const now=await read();
      if(now.inner<now.innerEnd){
        assert.equal(Math.round(now.pic.top),Math.round(start.pic.top),'the picture stays put while the words scroll');
        assert.equal(now.pane,start.pane,'the pane waits until the words end');
        mid=now;
      }else break;
    }
    assert.ok(mid,'the words scrolled on their own first');
    let end=await read();
    assert.ok(end.inner>=end.innerEnd-1,'the words reach their end');
    assert.ok(end.close.bottom<=end.text.bottom+1&&end.close.top>=end.text.top,'Close is the last thing in view');
    assert.ok(end.title.bottom<=end.text.top+1,'the first words passed under the picture, out of view');
    await page.screenshot({path:path.join(results,'words-end.png'),animations:'disabled'});
    for(let i=0;i<8;i++){await page.mouse.wheel(0,120);await wait(200);}
    end=await read();
    assert.ok(end.pane>start.pane,'the same wheel then moves the pane');
    assert.ok(end.text.top>=end.pic.bottom,'the words never pass behind the picture');
    await page.screenshot({path:path.join(results,'pane-moved.png'),animations:'disabled'});
    for(let i=0;i<40;i++){await page.mouse.wheel(0,-120);await wait(80);}
    await wait(400);const back=await read();
    assert.equal(back.inner,0,'scrolling up brings the words back to their first line');
    assert.ok(back.title.top>=back.text.top-1&&back.title.bottom<=back.text.bottom,'the check title shows again');
    const mecanum={picture:'.hardware-preview',words:'[data-run-text]'};
    await clear(page,'mecanum',mecanum);
    // A stopped run says so at the top of the pane, first, in view.
    await page.click('[data-run-found] [data-fca-detail-close]');
    await page.click('#cal-imucal [data-fca="start"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();await wait(1500);
    // A check's words can be opened while a run is live too: the picture then moves with the page as well.
    await page.setViewportSize({width:480,height:720});await wait(200);
    assert.equal(await page.evaluate(()=>{const found=document.querySelector('[data-run-found]'),was=found.hidden;found.hidden=false;const at=getComputedStyle(document.querySelector('.hardware-preview')).position;found.hidden=was;return at;}),'static','the words of a live run do not pass behind the picture');
    await page.setViewportSize({width:1280,height:800});await wait(200);
    await page.click('#cal-imucal [data-fca="stop"]');
    const said=page.locator('#cal-imucal [data-fca-said]');await said.waitFor();
    assert.equal(await page.locator('#cal-imucal [data-fca-said]').count(),1,'the message shows once');
    assert.ok(await said.evaluate(e=>e.classList.contains('notice')&&e.previousElementSibling?.matches('h2')),'the message is first under the title');
    assert.ok(await said.evaluate(e=>{const r=e.getBoundingClientRect(),p=document.querySelector('#cal-panel-imucal').getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1;}),'the message is in view');
    await page.screenshot({path:path.join(results,'stopped.png'),animations:'disabled'});
    // Each kind of swerve: the run before it starts, and while it asks for the wheels to be set by hand.
    const swerve={picture:'.swr-preview',words:'#cal-swerve'};
    for(const [name,robot] of [['kiwi swerve',lunala.robot],...['coaxSwerve','diffSwerve'].map(drivetrain=>[drivetrain,C.robot({drivetrain,hubs:{expansion:true}},'ftc')])]){
      await page.evaluate(([robot,name])=>{
        const k='deck-simulation-project-v2',{setups=[],setupId,setupName,...rest}=JSON.parse(localStorage.getItem(k)),id='test:'+name;
        const data={...rest,robot,controller:'ftc',calibration:{},setupDone:true,robotPreset:null,model:null,kinematics:null,setupName:name};
        localStorage.setItem(k,JSON.stringify({...data,setups:[...setups.filter(s=>s.id!==id),{id,name,data}],setupId:id,setupName:name}));
        // The page's own save on the way out would put the last robot back.
        const was=Storage.prototype.setItem;Storage.prototype.setItem=function(a,b){if(a!==k)was.call(this,a,b);};},[robot,name]);
      await page.reload();await page.click('#robot-setup-tab');await page.click('#calibrate-tab');
      await page.locator('#cal-gate-sim, #cal-robot-chassis').filter({visible:true}).first().waitFor();
      if(await page.locator('#cal-gate-sim').isVisible())await page.click('#cal-gate-sim');
      await page.click('#cal-robot-chassis');await page.locator('#cal-swerve [data-swr=start]').waitFor();
      await clear(page,name,swerve);
      await page.click('#cal-swerve [data-swr=start]');await page.locator('#cal-swerve [data-swr-ask]').waitFor({timeout:60000});
      await clear(page,name+' asking',swerve);
      // Stop stays in reach under the app's bar however far the page is scrolled.
      for(const size of [{width:480,height:720},{width:1024,height:540}]){
        await page.setViewportSize(size);await wait(200);await page.evaluate(()=>scrollTo(0,document.querySelector('#cal-swerve [data-swr-ask]').getBoundingClientRect().bottom+scrollY-200));await wait(200);
        assert.ok(await page.locator('#cal-swerve [data-swr=stop]').evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),`${name} at ${size.width}×${size.height}: Stop is in reach`);
      }
      await page.click('#cal-swerve [data-swr=stop]');await page.locator('#cal-swerve [data-swr=start]').waitFor();
      await page.setViewportSize({width:1280,height:800});
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: a check view keeps the picture still, its words end at Close and hand the scroll on, and never lie under the picture at any size; a stopped run says so first.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
