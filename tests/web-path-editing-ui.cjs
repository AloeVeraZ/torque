'use strict';
// Exercise the actual DOM pointer targets, including a release that arrives
// before the browser has dispatched a move at the pointer's final position.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-path-editing');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),args:['--enable-unsafe-swiftshader']});
    const desktop={width:1380,height:836};
    const ctx=await browser.newContext({viewport:desktop,reducedMotion:'no-preference'});
    await isolate(ctx,url);
    page=await ctx.newPage();page.setDefaultTimeout(12000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(results,name+'.png')});
    const route=()=>page.evaluate(()=>{
      const p=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
      return p.layouts.find(l=>l.id===p.active);
    });
    async function until(name,test){
      for(let i=0;i<80;i++){
        const l=await route();if(test(l))return l;
        await page.waitForTimeout(100);
      }
      const {pins,start,route:r}=await route();
      assert.fail(name+' '+JSON.stringify({start,pins,unclear:r?.unclear,errors}));
    }
    const point=({x,y})=>page.locator('#simulation-field').evaluate((g,{x,y})=>{
      const p=new DOMPoint(x,+g.querySelector('.field-floor').getAttribute('height')-y).matrixTransform(g.getScreenCTM());
      return {x:p.x,y:p.y};
    },{x,y});
    const center=async selector=>{
      const box=await page.locator(selector).boundingBox();assert.ok(box,selector+' missing');
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    };
    const move=(p,steps=1)=>page.mouse.move(p.x,p.y,{steps});
    const drag=async(from,to)=>{
      await move(from);await page.mouse.down();await move(to,10);await page.mouse.up();
    };
    const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1;
    const add=async q=>{const p=await point(q);await page.mouse.dblclick(p.x,p.y);};
    const grip='#sim-turn-grip',panel='#sim-pin-list [data-path="1"] ',settings=panel+'.pose-options';
    const heading=l=>l.pins[1].turn??l.pins[1].path.heading;
    const angle=(q,p)=>Math.atan2(p.y-q.y,q.x-p.x)*180/Math.PI;
    const close=(a,b)=>Math.abs((a-b+540)%360-180)<2;
    const first={x:30,y:30},end={x:30,y:86};
    await page.goto(url);await click('#web-browser-store');await click('#simulate-tab');await click('#sim-tab-plan');
    await click('#sim-demo-new-route');await page.getByLabel('Route name',{exact:true}).fill('Handle test');
    await page.keyboard.press('Enter');await click('[data-view="2d"]:visible');
    await page.waitForSelector('#simulation-field');
    await add(first);await until('first pin',l=>l.pins.length===1);
    await add(end);const initial=await until('two pins',l=>l.pins.length===2&&l.route);
    const origin=await point(initial.pins[1]);
    async function checkHeading(label,target){
      const expected=angle(target,origin);
      const saved=await until(label,l=>close(heading(l),expected)&&l.route);
      assert.deepEqual(saved.start,initial.start,label+' changed Start');
      assert.ok(near(saved.pins[0],first),label+' changed another pin');
      assert.ok(near(saved.pins[1],end),label+' moved the endpoint');
      const rendered=angle(await center(grip),origin);
      assert.ok(close(rendered,expected),label+' shows '+rendered+' but saved '+heading(saved));
      console.log('PASS:',label,heading(saved));
    }
    const middle=await point({x:72,y:72});
    await drag(await center(grip),middle);
    await checkHeading('drag to field centre',middle);
    const field=await page.locator('#simulation-field').boundingBox();
    const outside={x:field.x-32,y:origin.y-55};
    assert.ok(outside.x>0&&outside.x<field.x);
    await drag(await center(grip),outside);
    await checkHeading('release outside SVG',outside);
    const fast=await point({x:30,y:132}),cdp=await ctx.newCDPSession(page);
    // No intervening mouseMoved. The release itself is the final sample.
    const dispatch=(type,p,buttons)=>cdp.send('Input.dispatchMouseEvent',{type,...p,button:'left',buttons,clickCount:1});
    await dispatch('mousePressed',await center(grip),1);
    await dispatch('mouseReleased',fast,0);
    await cdp.detach();
    await checkHeading('immediate release',fast);
    await shot('released');
    await page.reload();await click('#simulate-tab');await click('#sim-tab-plan');await click('[data-view="2d"]:visible');
    await until('heading after reload',l=>l.name==='Handle test'&&l.pins.length===2&&close(heading(l),90));
    await click(panel+'.sim-path-pick');
    await checkHeading('heading after reload',fast);
    await shot('selected');
    // Put a third pin right under the selected endpoint's turn handle.
    const overlap=await center(grip),third={x:25,y:120};
    await add(third);await until('third pin',l=>l.pins.length===3);
    await drag(await point(third),overlap);
    const before=await until('overlap',l=>!near(l.pins[2],third)&&l.route);
    await click(panel+'.sim-path-pick');
    assert.ok(near(await center(grip),await point(before.pins[2])),'overlap setup missed the handle');
    await drag(await center(grip),middle);
    const after=await route();
    assert.deepEqual(after.pins[2],before.pins[2],'another pin stole the heading drag');
    await checkHeading('turn handle over another pin',middle);
    await click('#sim-plan-undo');await until('undo turn',l=>close(heading(l),90));
    await click('#sim-plan-undo');await until('undo overlap',l=>near(l.pins[2],third));
    await click('#sim-plan-undo');await until('undo third pin',l=>l.pins.length===2);
    if(!await page.locator(grip).isVisible())await click(panel+'.sim-path-pick');
    // Lose pointer capture mid-turn and finish over the sidebar.
    const svg=page.locator('#simulation-field');
    await svg.evaluate(g=>window.addEventListener('pointerdown',e=>{g.testPointer=e.pointerId;},{capture:true,once:true}));
    await move(await center(grip));await page.mouse.down();await move(middle,6);
    await svg.evaluate(g=>{if(!g.hasPointerCapture(g.testPointer))throw Error('no capture');g.releasePointerCapture(g.testPointer);delete g.testPointer;});
    await move(outside,6);await page.mouse.up();
    await checkHeading('turn after lost capture',outside);
    await click('#sim-plan-undo');await until('undo lost capture turn',l=>close(heading(l),90));
    // The turn handle for Start can sit just outside the playable area.
    await click('#sim-pin-list [data-edit-start]');
    const a=await point(initial.start);
    const toward=await point({x:86,y:110});
    await drag(await center(grip),toward);
    await until('Start heading',l=>close(l.start.heading,angle(toward,a)));
    await click('#sim-pin-list [data-edit-start]');
    await click('#sim-plan-undo');await until('undo Start',l=>close(l.start.heading,initial.start.heading));
    await drag(await point(end),await point({x:54,y:64}));
    await until('pin inside the hive',l=>l.route?.unclear?.some(issue=>issue.pin===1));
    const edit=page.locator('#sim-plan-diagnostics .sim-issue button.sim-edit-issue').filter({hasText:'Edit path 2'}).first();
    async function checkButton(button){
      await button.scrollIntoViewIfNeeded();
      const info=await button.evaluate(b=>{
        const box=b.getBoundingClientRect(),row=b.closest('li').getBoundingClientRect();
        const range=document.createRange();range.selectNodeContents(b);const text=range.getBoundingClientRect();
        const fits=(a,c)=>a.left>=c.left-1&&a.top>=c.top-1&&a.right<=c.right+1&&a.bottom<=c.bottom+1;
        return {label:b.textContent,inside:fits(box,row)&&fits(text,box)&&text.left-box.left>=5&&box.right-text.right>=5,box:box.toJSON(),row:row.toJSON(),text:text.toJSON(),
          reachable:b.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))};
      });
      assert.ok(info.inside&&info.reachable,JSON.stringify(info));
    }
    async function warning(view){
      const leg=page.locator(view+' .sim-path.unclear[data-path="1"]').first();
      await leg.waitFor();
      const state=()=>leg.evaluate(node=>{
        const style=getComputedStyle(node),glow=node.getAnimations().find(a=>a.playState==='running');
        return {stroke:style.stroke,glowing:!!glow&&new Set(glow.effect.getKeyframes().map(frame=>frame.filter)).size>1};
      });
      const yellow='rgb(255, 214, 10)';
      assert.deepEqual(await state(),{stroke:yellow,glowing:true},view+' should pulse yellow');
      const pin=page.locator(view+' .sim-pin.unclear[data-pin="1"] circle').first();
      assert.equal(await pin.evaluate(n=>getComputedStyle(n).fill),yellow);
      await page.emulateMedia({reducedMotion:'reduce'});
      assert.deepEqual(await state(),{stroke:yellow,glowing:false},view+' should stay yellow without motion');
      await page.emulateMedia({reducedMotion:'no-preference'});
    }
    await warning('#simulation-field');
    await shot('diagnostic-2d');
    await click('#export-tab');await click('#export-tab-auto');await click('#export-auto-tab-send');
    await page.waitForSelector('#export-auto .at-warning');
    assert.match(await page.innerText('#export-auto .at-warning'),/might run into something/);
    await click('#export-auto-tab-files');await click('#sim-export-formats > summary');
    await click('#export-auto-files [data-at=save]');
    await page.waitForSelector('dialog.at-review[open]');
    assert.match(await page.innerText('dialog.at-review'),/Path clearance/);
    await page.screenshot({path:path.join(results,'export-warning.png'),animations:'disabled'});
    await click('dialog.at-review [value=cancel]');
    await click('#export-auto-files [data-at=save]');
    const [download]=await Promise.all([page.waitForEvent('download'),click('dialog.at-review [value=continue]')]);
    assert.match(download.suggestedFilename(),/\.java$/);
    await click('#simulate-tab');await click('#sim-tab-plan');
    await click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-field-ready=biobuzz] .sim-3d-canvas canvas');
    await warning('#sim-3d');
    const turn3d='#sim-3d .sim-turn-handle';
    await page.waitForSelector(turn3d);
    for(const other of ['field','run']){
      await click('#sim-tab-'+other);await page.waitForSelector(turn3d,{state:'hidden'});
      await click('#sim-tab-plan');await page.waitForSelector(turn3d);
    }
    for(const viewport of [desktop,{width:1366,height:660},{width:390,height:844}]){
      await page.setViewportSize(viewport);
      if(viewport.width<700&&await page.locator('#sim-live-status').getAttribute('aria-expanded')==='false')await click('#sim-live-status');
      await edit.waitFor();await shot('diagnostic-'+viewport.width);await checkButton(edit);
    }
    await page.setViewportSize(desktop);await edit.click();
    await page.waitForSelector(panel+'.sim-path-pick[aria-pressed=true]');
    await checkButton(page.locator(settings));
    await click('#sim-plan-undo');await until('undo collision',l=>l.route&&near(l.pins[1],end)&&!l.route.unclear?.length);
    await page.waitForSelector('#sim-3d .sim-path.unclear',{state:'hidden'});
    await click('[data-view="2d"]:visible');
    await click(settings);
    await page.waitForSelector(panel+'.sim-path-body');
    assert.equal(await page.locator(panel+'input:is([id^=path-x-],[id^=path-y-])').count(),0,'remove endpoint boxes');
    assert.doesNotMatch(await page.innerText(panel+'.sim-path-body'),/End [XY]/);
    await click(panel+'[data-value=custom]');
    await page.waitForSelector('#path-c0x-1');
    async function focusCurve(view){
      await page.waitForSelector(view+' .sim-control[data-control="0"]');
      const leg=view+' .sim-path.sim-muted-leg[data-path="0"]';
      await page.waitForSelector(leg);
      assert.ok(await page.locator(leg).first().evaluate(e=>Number(getComputedStyle(e).opacity)<.6));
      assert.equal(await page.locator(view+' .sim-path.sim-muted-leg[data-path="1"]').count(),0);
      assert.deepEqual(await page.locator(view+' .sim-control-letter').allTextContents(),['A','B']);
    }
    await focusCurve('#simulation-field');
    assert.equal(await page.isVisible(grip),false);
    const controls=[{x:42,y:42},{x:16,y:72}];
    for(const [j,target] of controls.entries()){
      const handle='#simulation-field .sim-control[data-control="'+j+'"]';
      await drag(await center(handle),await point(target));
      await until('drag handle '+j,l=>l.route&&near(l.pins[1].path.controls[j],target));
      const x=+await page.inputValue('#path-c'+j+'x-1'),y=+await page.inputValue('#path-c'+j+'y-1');
      assert.ok(near({x,y},target),'curve inputs no longer match handle '+j);
      assert.ok(near(await center(handle),await point({x,y})),'curve handle is drawn in the wrong place');
    }
    await shot('curve');
    await click(panel+'[data-viewpath=heading]');await page.waitForSelector(grip);
    assert.equal(await page.locator('#simulation-field .sim-control').count(),0);
    await click(panel+'[data-viewpath=path]');await focusCurve('#simulation-field');
    await click('[data-view="3d"]:visible');await focusCurve('#sim-3d');
    const handle3='#sim-3d .sim-control[data-control="0"]';
    const h=await center(handle3),target={x:h.x+24,y:h.y-8};
    await drag(h,target);
    const curve=await until('3D curve handle',l=>l.route&&!near(l.pins[1].path.controls[0],controls[0]));
    assert.ok(near(curve.pins[1].path.controls[1],controls[1]));
    assert.ok(near(curve.pins[1],end)&&near(curve.pins[0],first));
    assert.ok(near(await center(handle3),target),'perspective handle missed its drop point');
    await shot('curve-3d');
    await click('#sim-plan-undo');await until('undo handle',l=>near(l.pins[1].path.controls[0],controls[0]));
    await click('[data-view="2d"]:visible');await click(settings);
    await page.waitForSelector(grip);assert.equal(await page.locator('#simulation-field .sim-control').count(),0);
    console.log('PASS: Start, overlap, collision glow, Edit path, custom curves and undo in 2D and 3D.');
    assert.deepEqual(errors,[]);
  }catch(e){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
