'use strict';
const {openSetupTool}=require('./fixtures/setup-tool.cjs');
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// Every screen a student uses fits the window, in the real app: at a laptop's maximized 1280 × 718, the Steam Deck's
// 1280 × 800 and a small 1024 × 600, the page itself never scrolls (what is long scrolls in its own list, pane or column),
// and no button, field or tab is cut off where no scrolling reaches it. Drive is not checked here.
// Every other shape a window takes, from a narrow phone (320 × 568) to 4K, ultrawide, portrait and very
// short, and the sizes Ctrl + / − and a display's scaling hand the page (1280 × 800 at 150% and 200%, 1920 × 1080 at
// 125%): no control is cut off, nothing scrolls sideways and no picture is stretched, Drive included. At every size the
// bar's five places are all in view, a finger's size, and never scroll sideways (a narrow window gives them a row). Below the sizes
// above a page may scroll down, as its columns stack. They come in an order that grows, shrinks and grows the window.
// At every size nothing inside a page scrolls sideways either: a row of steps, tabs or parts that does not fit takes
// another row, so every place in it is in view. Only what is meant to scroll along may (ALONG). A row of steps or tabs
// (Calibrate's, Setup's, Simulate's) that takes another row breaks into even lines: no place is cut off at its edge and
// none stands alone on a line. The places stay clumped from the left: each line starts at the row's edge and none is set
// apart from the one before it.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/window-fit-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/window-fit');fs.mkdirSync(out,{recursive:true});
const SIZES=[[1280,718],[1280,800],[1024,600]];
const MORE=[[320,568],[704,340],[768,1024],[360,480],[1920,1080],[640,400],[640,480],[3840,2160],[480,640],[1157,733],[853,533],[900,1400],[1920,600],[1536,864],[3440,1440],[800,600],[1366,768]];
// What may scroll sideways inside a page, and why: each is longer than any window by its nature, not a row that should wrap.
const ALONG={
  '.studio-scroll':"the Video editor's timeline is as long as the run it films, so it scrolls along time",
  'table.cal-elec-slots':"a table of a hub's ports keeps its columns readable and scrolls inside itself in a phone-narrow window",
  '.pin-view':'the pinout drawing zooms in, so it scrolls both ways',
  'pre, .cal-java, .cal-cam-code':'program text keeps its lines as they are written',
};

// In the page: how far the page scrolls, each control cut off where no scrolling reaches it, and what scrolls sideways.
function check(along){
  const scrolls=v=>v==='auto'||v==='scroll',name=e=>`${e.tagName.toLowerCase()}${e.id?'#'+e.id:''}${e.classList.length?'.'+[...e.classList].slice(0,2).join('.'):''} "${(e.getAttribute('aria-label')||e.textContent||e.value||'').replace(/\s+/g,' ').trim().slice(0,40)}"`;
  const shown=(e,drive)=>{if(!e.getClientRects().length||e instanceof SVGElement)return false;const cs=getComputedStyle(e);if(cs.visibility==='hidden'||+cs.opacity===0)return false;if(e.closest('[hidden],[inert],details:not([open])>:not(summary),.sr-only,[aria-hidden=true]'+(drive?'':',#drive-view')))return false;const r=e.getBoundingClientRect();return r.width>=3&&r.height>=3;};
  const cut=[],pageScrolls=document.scrollingElement.scrollHeight>innerHeight+1;
  for(const e of document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[role=tab]')){if(!shown(e))continue;
    const r=e.getBoundingClientRect();let x0=r.left,y0=r.top,x1=r.right,y1=r.bottom,by=null;
    for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){const cs=getComputedStyle(a);if(cs.overflowX==='visible'&&cs.overflowY==='visible')continue;
      const b=a.getBoundingClientRect(),ax0=b.left+a.clientLeft,ay0=b.top+a.clientTop,ax1=ax0+a.clientWidth,ay1=ay0+a.clientHeight,outY=y0<ay0-1||y1>ay1+1,outX=x0<ax0-1||x1>ax1+1;
      if(outY&&!scrolls(cs.overflowY)||outX&&!scrolls(cs.overflowX)){by=a;break;}if(outY||outX){by='scrolls';break;}
      x0=Math.max(x0,ax0);y0=Math.max(y0,ay0);x1=Math.min(x1,ax1);y1=Math.min(y1,ay1);}
    if(by==='scrolls')continue;if(!by&&!pageScrolls&&(y1>innerHeight+1||x1>innerWidth+1))by=document.documentElement;if(!by)continue;
    const seen=Math.max(0,Math.min(x1,innerWidth)-Math.max(x0,0))*Math.max(0,Math.min(y1,innerHeight)-Math.max(y0,0))/(r.width*r.height);
    if(seen<.9)cut.push(`${name(e)} ${Math.round(seen*100)}% seen, cut by ${by===document.documentElement?'the window':name(by)}`);}
  // A canvas drawn at another shape than its box is stretched. The simulated camera is a 640 × 480 camera's picture, shown as
  // big as there is room for, as a real one's is.
  const stretched=[];for(const c of document.querySelectorAll('canvas:not([data-cam-canvas])')){if(!shown(c))continue;const r=c.getBoundingClientRect();if(r.width<20||r.height<20||!c.width||!c.height)continue;if(Math.abs(c.width/c.height/(r.width/r.height)-1)>.03)stretched.push(`${name(c)} drawn ${c.width}×${c.height} in a ${Math.round(r.width)}×${Math.round(r.height)} box`);}
  // The bar's five places never scroll sideways: each is in the window whole, a finger's size, and on top where it is.
  const bar=[],nav=document.querySelector('header nav');if(nav.scrollWidth>nav.clientWidth+1)bar.push(`the bar's places scroll sideways (${nav.scrollWidth} in ${nav.clientWidth})`);
  for(const t of nav.querySelectorAll('.tab')){const r=t.getBoundingClientRect(),label=t.textContent.trim();
    if(r.left<-.5||r.right>innerWidth+.5||r.top<-.5||r.bottom>innerHeight+.5)bar.push(`${label} is not all in the window`);
    if(r.width<43.5||r.height<43.5)bar.push(`${label} is ${Math.round(r.width)}×${Math.round(r.height)}, under a finger's 44`);
    const at=document.elementFromPoint(Math.min(innerWidth-1,Math.max(0,r.left+r.width/2)),Math.min(innerHeight-1,Math.max(0,r.top+r.height/2)));if(!at||!t.contains(at))bar.push(`${label} is covered at its middle`);}
  // A row of steps or tabs breaks into even lines: each place is inside its row, and none stands alone on a line of its own.
  const rails=[];for(const rail of document.querySelectorAll('.flow-steps,.sim-tabs,.editor-rail')){if(!shown(rail,true))continue;
    // A pointer and a wide screen put these same buttons in the left sidebar instead of wrapping rows.
    if(rail.matches('.editor-rail')){
      if(getComputedStyle(rail).flexDirection==='column'&&getComputedStyle(rail).position==='fixed'){
        const bounds=rail.getBoundingClientRect();
        let last=bounds.top;
        for(const button of rail.querySelectorAll(':scope > button')){
          if(!shown(button,true))continue;
          const b=button.getBoundingClientRect();
          if(b.left<bounds.left||b.right>bounds.right||b.top<last||b.bottom>bounds.bottom||
            b.width<43.5||b.height<43.5||!button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))
            rails.push(`${name(button)} is cut off, covered or too small in the sidebar`);
          last=b.bottom;
        }
        continue;
      }
      if(!rail.matches('.sim-tabs'))continue; // Horizontal groups are checked by their .flow-steps parent.
    }
    const places=[...rail.querySelectorAll('button')].filter(b=>b.getClientRects().length),rr=rail.getBoundingClientRect(),lines=new Map();
    for(const b of places){const r=b.getBoundingClientRect(),top=Math.round(r.top);if(!lines.has(top))lines.set(top,[]);lines.get(top).push(b);if(r.left<rr.left-.5||r.right>rr.right+.5)rails.push(`${name(b)} is cut off at the edge of its row`);}
    if(lines.size>1)for(const l of lines.values())if(l.length===1)rails.push(`${name(l[0])} stands alone on a row of its own (${places.length} places)`);
    // The places stay together. Setup's tools align to the right when they wrap onto their own line.
    for(const l of lines.values()){l.sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left);
      const last=l.at(-1),toolsOnly=l.every(button=>button.closest('#setup-tools'));
      if(toolsOnly){
        if(Math.abs(rr.right-last.getBoundingClientRect().right-parseFloat(getComputedStyle(last).marginRight))>4)rails.push(`${name(last)} is not at the right end of its row`);
      }else if(l[0].getBoundingClientRect().left-rr.left>4)rails.push(`${name(l[0])} starts ${Math.round(l[0].getBoundingClientRect().left-rr.left)}px in from its row's edge`);
      // The two groups align at opposite edges on wide screens. Within either group the tabs must stay together.
      for(let i=1;i<l.length;i++){const gap=l[i].getBoundingClientRect().left-l[i-1].getBoundingClientRect().right,groups=l[i].parentElement!==l[i-1].parentElement;
        if(groups?gap<35.5:gap>48)rails.push(`${name(l[i])} is set ${Math.round(gap)}px from ${name(l[i-1])}, apart from the rest of its row`);}}}
  // The field can collapse between the columns without clipping any buttons.
  const stage=document.querySelector('#simulation-view:is([data-tab=plan],[data-tab=run]) .sim-stage');
  if(stage?.getClientRects().length){
    const {width,height}=stage.getBoundingClientRect();
    const room=stage.closest('#simulation-view').clientHeight;
    if(Math.min(width,height)<Math.min(200,room*.9))cut.push(`the field is only ${Math.round(width)}×${Math.round(height)}`);
    if(innerWidth<=700&&height>room+1)cut.push(`the field is ${Math.round(height)}px tall in ${room}px`);
  }
  const code=document.querySelector('#simulation-view[data-tab=run] .sim-panel');
  if(code?.clientHeight>Math.max(innerHeight,680))cut.push('the generated program stretches the page');
  // Nothing in the page scrolls sideways, Drive included, but what ALONG lists.
  const sideways=[...document.querySelectorAll('body *')].filter(e=>scrolls(getComputedStyle(e).overflowX)&&e.scrollWidth>e.clientWidth+1&&!e.matches(along)&&shown(e,true)).map(e=>`${name(e)} scrolls sideways (${e.scrollWidth}px in ${e.clientWidth}px)`);
  return {stretched,bar,sideways,rails,down:Math.round(document.scrollingElement.scrollHeight-innerHeight),across:Math.round(document.scrollingElement.scrollWidth-innerWidth),cut};}

(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-window-fit-')),env={...process.env,DECK_HEADLESS:'1',DECK_CONTROLLER_TEST:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    // No real robot is reached (tests/no-robot.cjs): with a Control Hub on this computer's cable, Drive left alone opens nothing.
    // With none plugged in it passes trivially.
    await page.evaluate(()=>window.deck.page('drive'));await page.waitForTimeout(10000);assert.equal(await page.evaluate(()=>state.url||''),'','Drive opened a real robot: a test reached it');
    const go=async p=>{await page.evaluate(x=>window.deck.page(x),p);await page.waitForFunction(x=>state.page===x,p);},click=s=>page.locator(s).first().click(),simTab=t=>page.evaluate(x=>document.querySelector(`.sim-tabs [data-tab=${x}]`).click(),t);
    let loaded=false;const screens=[
      ['Setup → Robot',async()=>{await go('setup');await click('#sim-setup-step-robot');}],
      ['Setup → Mechanisms',()=>click('#sim-setup-step-mechanisms')],
      ['Setup → Hubs',()=>click('#setup-view .setup-flow [data-flow=setup]')],
      ['Setup → Configure',()=>click('#setup-view .setup-flow [data-flow=configure]')],
      ['Setup → Axon Programmer',()=>openSetupTool(page,'axon')],
      ['Setup → SWYFT Programmer',()=>openSetupTool(page,'swyft')],
      ['Setup → Servo Test',()=>openSetupTool(page,'servotest')],
      ['Setup → Debug',()=>openSetupTool(page,'debug')],
      ['Calibrate → Chassis tuning',async()=>{await go('calibrate');await click('#cal-tab-imucal');}],
      ['Calibrate → Electronics',async()=>{await go('calibrate');const sample=page.locator('#cal-gate-sim');if(await sample.isVisible())await sample.click();await openCalibrationSection(page,'electronics');}],
      ['Calibrate → Mechanisms',()=>openCalibrationSection(page,'mechanisms')],
      ['Calibrate → Camera',()=>openCalibrationSection(page,'camera')],
      // The first visit waits for Simulate to load its field and robot.
      ['Simulate → Field',async()=>{await go('simulation');if(!loaded){await page.waitForFunction(()=>document.querySelector('#sim-telemetry')?.children.length>0,null,{timeout:120000});loaded=true;}await simTab('field');}],
      ['Simulate → Path planning',()=>simTab('plan')],
      ['Simulate → Run & review',()=>simTab('run')],
      // The Video editor films a finished run: wait for Simulate's own, and say Not now if it still asks for one.
      ['Simulate → Video editor',async()=>{await page.waitForFunction(()=>document.querySelector('#sim-tab-video')?.dataset.state==='done',null,{timeout:120000}).catch(()=>{});await simTab('video');await page.waitForTimeout(400);if(await page.locator('#sim-video-run[open]').count())await page.click('#sim-video-run button[value=no]');}],
      ['Export → Autonomous',async()=>{await go('export');await click('#export-tab-auto');await click('#export-auto-tab-send');}],['Export → Autonomous → Save to a file',()=>click('#export-auto-tab-files')],
      ['Export → TeleOp',async()=>{await click('#export-tab-teleop');await click('#export-teleop-tab-controls');}],['Export → TeleOp → Save to a file',()=>click('#export-teleop-tab-files')],
      ['Settings',()=>go('settings')],
    ];
    const problems=[],along=Object.keys(ALONG).join(',');
    const report=()=>fs.writeFileSync(path.join(out,"issues.json"),JSON.stringify(problems,null,2));
    for(const [W,H] of SIZES){await page.setViewportSize({width:W,height:H});
      for(const [label,open] of screens){await open();await page.waitForTimeout(700);const r=await page.evaluate(check,along);
        if(r.down>2)problems.push(`${W}×${H} ${label}: the page scrolls ${r.down}px`);if(r.across>2)problems.push(`${W}×${H} ${label}: the page scrolls ${r.across}px sideways`);
        for(const c of [...r.cut,...r.bar,...r.sideways,...r.rails])problems.push(`${W}×${H} ${label}: ${c}`);
        if(label==='Calibrate → Chassis tuning'){
          const pane=await page.locator('#cal-panel-imucal').boundingBox();
          const preview=await page.locator('[data-run-still]').boundingBox();
          if(!preview||Math.abs(preview.width-preview.height)>1||preview.y+preview.height>pane.y+pane.height+1)
            problems.push(`${W}×${H} ${label}: the idle wheel preview must be square and fully visible`);
          if(await page.locator('#hardware-run-title').isVisible())problems.push(`${W}×${H} ${label}: the preview has a title while idle`);
        }
        if(W===1280&&H===718)await page.screenshot({path:path.join(out,`${label.replace(/[^a-z]+/gi,'-').toLowerCase()}.png`)});}}
    report();assert.deepEqual(problems,[],'every screen fits the window');
    screens.push(['Drive',()=>go('drive')]);
    for(const [W,H] of MORE){await page.setViewportSize({width:W,height:H});
      for(const [label,open] of screens){await open();await page.waitForTimeout(500);const r=await page.evaluate(check,along);
        if(r.across>2)problems.push(`${W}×${H} ${label}: the page scrolls ${r.across}px sideways`);for(const c of [...r.cut,...r.bar,...r.sideways,...r.rails])problems.push(`${W}×${H} ${label}: ${c}`);for(const c of r.stretched)problems.push(`${W}×${H} ${label}: ${c}`);}}
    report();assert.deepEqual(problems,[],'every screen works at every window size');
    // The automatic and manual choices sit side by side at laptop widths, then stack on a small screen.
    await go('calibrate');await openCalibrationSection(page,'electronics');
    const robotNav=page.locator('#cal-robot-nav');
    for(const width of [1600,1280,800,600,550,390,360]){
      await page.setViewportSize({width,height:800});
      const a=await robotNav.getByRole('group',{name:'Automatic'}).boundingBox();
      const m=await robotNav.getByRole('group',{name:'Manual tuning'}).boundingBox();
      assert.ok(width>550?m.x>=a.x+a.width-1:m.y>=a.y+a.height-1,'calibration groups fit at '+width);
      assert.ok(await robotNav.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'all choices fit');
    }
    // Drive at a laptop's size: Open robot shows without scrolling anything.
    await page.setViewportSize({width:1280,height:718});await go('drive');await page.evaluate(()=>scrollTo(0,0));const open=await page.locator('#open-wifi').boundingBox();assert.ok(open&&open.y>=0&&open.y+open.height<=718,'Open robot is in view');
    // Calibrate keeps the robot bar and its steps where they are while a list scrolls.
    await go('calibrate');await openCalibrationSection(page,'electronics');const bar=async()=>(await page.locator('#calibrate-view .cal-flow .flow-group').boundingBox()).y,y0=await bar();
    await page.evaluate(()=>{const l=document.querySelector('#cal-links .cal-elec-list');l.scrollTop=l.scrollHeight;document.querySelector('#cal-links [data-elec-pick]:last-of-type')?.scrollIntoView({block:'start'});});assert.equal(await bar(),y0,'the steps stay put');
    // Leaving the current check to inspect the checklist must keep Stop in reach.
    await click('[data-robot-section=chassis]');await click('#cal-imucal [data-fca=start]');
    const stop=page.locator('#cal-imucal [data-fca=stop]');await stop.waitFor();
    const runTitle=page.locator('#hardware-run-title');await runTitle.waitFor();
    for(const [width,height] of [[1024,600],[800,600],[360,480]]){
      await page.setViewportSize({width,height});
      await page.locator('#cal-imucal [data-phase=turn]').evaluate(el=>el.scrollIntoView({block:'center'}));
      // Side by side the picture stays beside the checklist; stacked it moves with the page, so words never pass behind it.
      if(width>860)assert.ok(await page.locator('[data-run-still]').evaluate(el=>{
        const b=el.getBoundingClientRect(),top=document.querySelector('header').getBoundingClientRect().bottom;
        return b.width>=80&&Math.abs(b.width-b.height)<=1&&b.top>=top-1&&b.bottom<=innerHeight;
      }),'the square preview stays visible while scrolling the checklist at '+width+'×'+height);
      assert.ok(await stop.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.top>=0&&r.bottom<=innerHeight&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }),'Stop is reachable while reading run progress at '+width+'×'+height);
    }
    await stop.click();await page.locator('#cal-imucal [data-phase=results][data-state=stopped]').waitFor();
    assert.equal(await runTitle.isVisible(),false,'the preview title clears when the run stops');
    await click('#cal-imucal [data-fca-rerun=checks]');
    const found=page.locator('[data-run-found]');await found.locator('[data-fca-results]').waitFor();
    assert.ok(await found.evaluate(el=>el.clientHeight>=el.scrollHeight-1),'narrow screens show the completed measurements');
    assert.deepEqual(errors,[]);console.log('Window fit: all passed');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,4000));process.exit(1);});
