'use strict';
// Calibrate → Robot → Chassis tuning on the website with the simulated robot: a check's view keeps the robot's picture still while
// its words scroll beneath it (never behind it) and end at Close, with no scroll bar of its own, then the same wheel moves the pane;
// a stopped run says so first, at the top of the pane, in the shared notice look. At every window size and scroll position no line
// of the checklist, the wheel readings or a check's words lies under the picture, idle or during a run, on a mecanum and on each
// kind of swerve; a row's button and a wheel reading never break a word apart, and Stop stays in reach. Usage: node tests/web-check-view-ui.cjs [site]
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chooseCalibrationDemo}=require('./fixtures/calibration-navigation.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-check-view');
fs.mkdirSync(results,{recursive:true});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const C=require('../ui/sim-config.js'),lunala=require('./fixtures/lunala-kiwi-swerve.json');
// In the page: the picture, the check's words, and the lines of words that show (cut to what their scrollers leave in view) under it;
// and as cut, each row button on two lines and each word of the list or the wheel readings broken apart.
const covered=({picture,words})=>{
  const pic=document.querySelector(picture),p=pic.getBoundingClientRect(),under=[];let lines=0,first=null;
  const tops=range=>new Set([...range.getClientRects()].map(r=>Math.round(r.top))).size,range=document.createRange(),cut=[];
  for(const b of document.querySelectorAll('.cal-phase-list li > button'))if(b.checkVisibility()){range.selectNodeContents(b);if(tops(range)>1)cut.push(b.textContent);
    const name=b.parentElement.querySelector('.fca-phase-name'),at=b.getBoundingClientRect();range.selectNodeContents(name);// and its words stay clear of it
    if([...range.getClientRects()].some(r=>r.right>at.left+1&&r.left<at.right&&r.bottom>at.top&&r.top<at.bottom))cut.push(name.textContent+' under its button');}
  // A stacked table's headings are clipped away, so only a shown heading counts.
  const clipped=cell=>cell.closest('thead')&&getComputedStyle(cell.closest('thead')).position==='absolute';
  for(const cell of document.querySelectorAll('.cal-phase-list .fca-phase-name, .fca-measurements :is(th,td)'))if(cell.checkVisibility()&&!clipped(cell)){
    const texts=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
    for(let n;n=texts.nextNode();)for(const word of n.data.matchAll(/[^\s\-\/·]+/g)){range.setStart(n,word.index);range.setEnd(n,word.index+word[0].length);if(tops(range)>1)cut.push(word[0]);}}
  for(const root of document.querySelectorAll(words))for(let walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),n;n=walk.nextNode();){
    if(!n.data.trim()||!n.parentElement.checkVisibility({visibilityProperty:true}))continue;
    let top=0,bottom=innerHeight,floats=false;
    for(let e=n.parentElement;e;e=e.parentElement){const css=getComputedStyle(e);if(css.position==='fixed')floats=true;
      if(css.overflowY!=='visible'){const c=e.getBoundingClientRect();top=Math.max(top,c.top);bottom=Math.min(bottom,c.bottom);}}
    if(floats)continue;// a Stop that floats over the page
    range.selectNodeContents(n);
    for(const line of range.getClientRects()){lines++;first??=line.toJSON();const a=Math.max(line.top,top),b=Math.min(line.bottom,bottom);
      if(b-a>1&&Math.min(b,p.bottom)-Math.max(a,p.top)>1&&Math.min(line.right,p.right)-Math.max(line.left,p.left)>1)under.push(n.data.trim());}
  }
  return {pic:p.toJSON(),lines,first,under,cut,wide:document.documentElement.scrollWidth-innerWidth};};
// Every width at every height, and a phone.
const SIZES=[...[360,480,640,768,1024,1280].flatMap(width=>[540,720,800].map(height=>[width,height])),[390,844]];
// The stacked windows where a picture that stayed put would reach the words, and one side by side for Stop.
const SMALL=[[360,540],[360,720],[390,844],[768,720],[1024,540]],STOPS=[...SMALL,[1280,800]];
const scrolled=(page,part)=>page.evaluate(part=>{for(const e of [document.scrollingElement,document.querySelector('#cal-panel-imucal')])e.scrollTop=part*(e.scrollHeight-e.clientHeight);},part);
const reach=(page,stop)=>page.locator(stop).evaluate(e=>{
  const r=e.getBoundingClientRect(),nav=document.querySelector('header nav');
  const clear=getComputedStyle(nav).position!=='fixed'||r.bottom<=nav.getBoundingClientRect().top;
  return clear&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
});
// A school Chromebook's window and a small laptop's: the words keep at least 220px (and 40%) of the pane, the picture stays whole.
async function room(page,state,at){
  for(const [width,height] of [[1366,630],[1024,640]]){
    await page.setViewportSize({width,height});await scrolled(page,0);await wait(400);const size=`${state} at ${width}×${height}`;
    const got=await page.evaluate(({picture,words})=>{const pane=document.querySelector('#cal-panel-imucal').getBoundingClientRect(),text=document.querySelector(words);text.scrollTop=0;
      const w=text.getBoundingClientRect(),art=document.querySelector(picture+' :is([data-run-still],svg)').getBoundingClientRect(),end=Math.min(pane.bottom,innerHeight);
      return {words:Math.min(w.bottom,end)-Math.max(w.top,pane.top),pane:end-pane.top,whole:art.top>=pane.top&&art.bottom<=end+1,ratio:art.width/art.height};},at);
    assert.ok(got.words>=220&&got.words>=.4*got.pane,`${size}: the words get ${Math.round(got.words)}px of the pane's ${Math.round(got.pane)}px`);
    assert.ok(got.whole,size+': the picture is not cropped');
    if(at.picture==='.hardware-preview')assert.ok(Math.abs(got.ratio-1)<.01,size+': the picture keeps its shape');
    const now=await page.evaluate(covered,at);assert.deepEqual([now.under,now.cut],[[],[]],size+': no words under the picture and none broken apart');assert.ok(now.wide<=0,size+': nothing scrolls sideways');
    await page.screenshot({path:path.join(results,`room-${state.replace(/\W+/g,'-')}-${width}x${height}.png`),animations:'disabled'});
  }
  await page.setViewportSize({width:1280,height:800});await wait(200);
}
// The mecanum checklist and wheel readings at every scroll position; during a run Stop is in reach too.
async function list(page,state,[width,height],live){
  await page.setViewportSize({width,height});await wait(200);
  for(const part of [0,.15,.3,.5,.75,.9,1]){
    await scrolled(page,part);await wait(60);const size=`mecanum ${state} at ${width}×${height}, scrolled ${part}`;
    if(width<=860||height<560){const now=await page.evaluate(covered,{picture:'.hardware-preview',words:'#cal-imucal, [data-run-text]'});
      assert.deepEqual(now.under,[],size+': no words under the picture');assert.deepEqual(now.cut,[],size+': no button or word breaks apart');assert.ok(now.wide<=0,size+': nothing scrolls sideways');}
    if(live)assert.ok(await reach(page,'#cal-imucal [data-fca="stop"]'),size+': Stop is in reach');
    if([0,.5].includes(part)&&width===390)await page.screenshot({path:path.join(results,`mecanum-list-${state}-${part}.png`),animations:'disabled'});
  }
}
async function clear(page,name,at){
  for(const [width,height] of SIZES){
    await page.setViewportSize({width,height});await wait(200);
    const stacked=width<=860||height<560,size=`${name} at ${width}×${height}`;
    // Side by side, a check's words scroll alone first and the picture stays put; then the pane takes the whole view along.
    for(const alone of !stacked&&at.words==='[data-run-text]'?[true,false]:[false]){let still=null;
      for(const part of [0,.15,.3,.5,.75,1]){
        const moved=await page.evaluate(([part,alone])=>{let most=0;for(const e of [document.scrollingElement,document.querySelector('#cal-panel-imucal'),document.querySelector('[data-run-text]')]){
          if(e!==document.scrollingElement&&!/auto|scroll/.test(getComputedStyle(e).overflowY))continue;
          e.scrollTop=alone&&!e.matches('[data-run-text]')?0:part*(e.scrollHeight-e.clientHeight);most=Math.max(most,e.scrollTop);}return most;},[part,alone]);
        await wait(60);const now=await page.evaluate(covered,at);
        assert.ok(now.pic.width>50&&now.lines>3,size+': the picture and the words show');
        assert.deepEqual(now.under,[],`${size}, scrolled ${part}: no words under the picture`);
        assert.deepEqual(now.cut,[],`${size}: no button or word breaks apart`);
        assert.ok(now.wide<=0,size+': nothing scrolls sideways');
        if(part===0&&stacked)assert.ok(now.first.top>=now.pic.bottom-1,size+': the words start below the picture');
        if(part===1&&(stacked||alone))assert.ok(moved>0,size+': it scrolled');
        if(alone){still??=now.pic.top;assert.equal(Math.round(now.pic.top),Math.round(still),size+': the picture stays put');}
        else if([0,.5].includes(part)&&(width===390||width===1280&&height===800))await page.screenshot({path:path.join(results,`${name.replace(/\W+/g,'-')}-${width}x${height}-${part}.png`),animations:'disabled'});
      }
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
    await page.click('#calibrate-tab');await chooseCalibrationDemo(page);await page.click('#cal-robot-chassis');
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
      // scrollHeight and clientHeight round independently. At a fractional pane
      // height the last scrollTop can be one pixel short of their difference.
      if(now.inner<now.innerEnd-1){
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
    await room(page,'mecanum',mecanum);
    await clear(page,'mecanum',mecanum);
    // No check open: the checklist and the wheel readings, idle and then during a wheel check.
    await page.click('[data-run-found] [data-fca-detail-close]');
    for(const size of SMALL)await list(page,'idle',size);
    for(const size of STOPS){
      await page.setViewportSize({width:1280,height:800});await scrolled(page,0);
      await page.click('#cal-imucal [data-fca-rerun=wheels]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();await page.locator('[data-run-wheels]').waitFor();
      await list(page,'during a run',size,true);
      assert.ok(await page.locator('[data-run-wheels]').isVisible()&&await page.locator('#cal-imucal [data-fca="stop"]').count(),'the wheel check was still live');
      await page.click('#cal-imucal [data-fca="stop"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor({state:'detached'});
    }
    await page.setViewportSize({width:1280,height:800});await wait(200);
    // A stopped run says so at the top of the pane, first, in view.
    await page.click('#cal-imucal [data-fca="start"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();await wait(1500);
    await page.click('#cal-imucal [data-fca="stop"]');
    const said=page.locator('#cal-imucal [data-fca-said]');await said.waitFor();
    assert.equal(await page.locator('#cal-imucal [data-fca-said]').count(),1,'the message shows once');
    assert.ok(await said.evaluate(e=>e.classList.contains('notice')&&e.previousElementSibling?.matches('h2')),'the message is first under the title');
    assert.ok(await said.evaluate(e=>{const r=e.getBoundingClientRect(),p=document.querySelector('#cal-panel-imucal').getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1;}),'the message is in view');
    await page.screenshot({path:path.join(results,'stopped.png'),animations:'disabled'});
    // A check that did not finish can be opened while another runs: its words do not pass behind the picture either.
    await page.setViewportSize({width:360,height:540});await wait(200);// the least room, where these words reach the picture's place
    await page.click('#cal-imucal [data-fca-rerun=wheels]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor();
    await page.locator('#cal-imucal [data-fca-detail]:not([data-fca-detail=results])').last().click();await page.locator('[data-run-found] [data-fca-issue]').waitFor();
    for(const part of [.6,.7,.8,.9,1]){await page.evaluate(part=>scrollTo(0,part*(document.documentElement.scrollHeight-innerHeight)),part);await wait(60);
      assert.deepEqual((await page.evaluate(covered,mecanum)).under,[],`a live run, scrolled ${part}: no words under the picture`);}
    assert.equal(await page.locator('#cal-imucal [data-fca="stop"]').count(),1,'the run was still live');
    await page.click('#cal-imucal [data-fca="stop"]');await page.locator('#cal-imucal [data-fca="stop"]').waitFor({state:'detached'});
    await page.setViewportSize({width:1280,height:800});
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
      // Offline swerve runs simulate the selected chassis. Picking the mecanum demo here would replace it.
      assert.equal(await page.evaluate(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).robot.drivetrain),robot.drivetrain,name);
      await page.click('#cal-robot-chassis');await page.locator('#cal-swerve [data-swr=start]').waitFor();
      await clear(page,name,swerve);
      await page.click('#cal-swerve [data-swr=start]');await page.locator('#cal-swerve [data-swr-ask]').waitFor({timeout:60000});
      await room(page,name+' asking',swerve);
      await clear(page,name+' asking',swerve);
      // Stop stays in reach wherever the page is scrolled, its top included.
      for(const [width,height] of STOPS){
        await page.setViewportSize({width,height});await wait(200);
        for(const part of [0,.15,.3,.5,.75,.9,1]){await scrolled(page,part);await wait(60);assert.ok(await reach(page,'#cal-swerve [data-swr=stop]'),`${name} at ${width}×${height}, scrolled ${part}: Stop is in reach`);}
      }
      await page.click('#cal-swerve [data-swr=stop]');await page.locator('#cal-swerve [data-swr=start]').waitFor();
      await page.setViewportSize({width:1280,height:800});
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: a check view keeps the picture still, its words end at Close and hand the scroll on; no words lie under the picture and no button or word breaks apart at any size; Stop stays in reach; a stopped run says so first.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
