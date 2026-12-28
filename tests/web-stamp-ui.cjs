'use strict';
// Build a route around a stationary starting robot. Only screen
// coordinates use the renderer. All edits use the real pointer and keyboard.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-stamp');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1480,height:940},reducedMotion:'reduce'});
    await isolate(ctx,url);
    await ctx.addInitScript(()=>{
      let renderer;
      Object.defineProperty(window,'DeckSim3D',{configurable:true,get:()=>renderer,set:value=>{
        renderer={...value,create(host,options){
          const view=value.create(host,options);
          if(host.id==='sim-3d'&&!options?.video)window.projectPoint=view.screenPoint;
          return view;
        }};
      }});
    });
    page=await ctx.newPage();page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click();
    const shot=name=>page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    const route=()=>page.evaluate(()=>{
      const project=JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2'));
      return project.layouts.find(l=>l.id===project.active);
    });
    async function until(name,test){
      for(let i=0;i<60;i++){
        const l=await route();if(test(l))return l;
        await page.waitForTimeout(100);
      }
      const {start,pins}=await route();
      assert.fail(name+' '+JSON.stringify({start,pins,errors}));
    }
    const point=q=>page.evaluate(q=>{
      if(!document.querySelector('#sim-3d').hidden)return window.projectPoint(q);
      const svg=document.querySelector('#simulation-field'),height=+svg.querySelector('.field-floor').getAttribute('height');
      const p=new DOMPoint(q.x,height-q.y).matrixTransform(svg.getScreenCTM());
      return {x:p.x,y:p.y};
    },q);
    const center=async selector=>{
      const box=await page.locator(selector).boundingBox();
      assert.ok(box,selector+' missing');
      return {x:box.x+box.width/2,y:box.y+box.height/2};
    };
    async function drag(from,...points){
      await page.mouse.move(from.x,from.y);await page.mouse.down();
      for(const p of points)await page.mouse.move(p.x,p.y,{steps:8});
      await page.mouse.up();
      assert.equal(await page.evaluate(()=>!!document.pointerLockElement),false);
    }
    const nearby=(a,b)=>a&&Math.hypot(a.x-b.x,a.y-b.y)<1;
    await page.goto(url);await click('#web-opt-out');await shot('mono-opt-out');await click('#web-opt-confirm');await click('#simulate-tab');
    assert.equal(await page.locator('#web-save-folder-tab').evaluate(b=>getComputedStyle(b,'::before').color),'rgb(255, 218, 68)');await click('#sim-tab-plan');
    await click('#sim-demo-new-route');
    await page.getByLabel('Route name',{exact:true}).fill('Two stops');
    await page.keyboard.press('Enter');
    const {start}=await until('new route',l=>l.name==='Two stops'&&!l.pins.length);
    const layout=()=>page.evaluate(()=>['#sim-active-path>button','.sim-view-controls','#sim-stage'].map(selector=>{
      const {x,y,width,height}=document.querySelector(selector).getBoundingClientRect();
      return [x,y,width,height].map(Math.round);
    }));
    const plan=await layout();await shot('empty-plan');
    await click('#sim-tab-field');await shot('field');
    assert.deepEqual(await layout(),plan,'Field and Plan should line up');
    await click('#sim-tab-run');
    for(const [width,height] of [[1380,836],[1366,660]]){
      await page.setViewportSize({width,height});await page.waitForTimeout(200);
      await shot('empty-run-'+height);
      const {clock,route,scroll}=await page.evaluate(()=>{
        const box=s=>{const {y,height}=document.querySelector(s).getBoundingClientRect();return [y,height].map(Math.round);};
        const timing=document.querySelector('#sim-run-timing');
        return {clock:box('#sim-practice-clock'),route:box('#sim-active-path>button'),scroll:timing.scrollHeight-timing.clientHeight};
      });
      assert.deepEqual(clock,route,'Ready should align with Route');
      assert.ok(scroll<=1,'empty Run panel overflows by '+scroll);
    }
    await page.setViewportSize({width:1480,height:940});await click('#sim-tab-plan');
    const draw='[data-tool=draw]:visible',clear='#sim-clear-pins',list='#sim-pin-list';
    const drawing=()=>page.locator(draw).getAttribute('aria-pressed');
    assert.equal(await page.locator('#sim-add-path,[data-tool=pin]').count(),0);
    const upper=await center(draw),lower=await center(clear);
    for(const button of ['#sim-import-pp','.sim-path-bar .sim-help-button']){
      assert.ok(Math.abs((await center(button)).y-upper.y)<2,button+' should be beside Draw path');
    }
    const rows=await page.locator(list).boundingBox();
    assert.ok(upper.y<rows.y&&rows.y+rows.height<lower.y,'path tools should bracket the list');
    assert.ok(await page.locator(clear).isDisabled());
    await click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-field-ready=biobuzz] .sim-3d-canvas canvas');
    const first={x:30,y:30},second={x:30,y:56},moved={x:22,y:36};
    const one=await point(first);
    await page.mouse.click(one.x,one.y);
    assert.equal((await route()).pins.length,0,'a single 3D tap added a pin');
    // Begin the double-click at a different point so the previous tap cannot count towards it.
    const at=await point({x:28,y:36});
    await page.mouse.dblclick(at.x,at.y);
    await until('oblique 3D double-click',l=>l.pins.length===1&&nearby(l.pins[0],{x:28,y:36}));
    await drag(at,one);
    await until('3D pin move',l=>l.pins.length===1&&nearby(l.pins[0],first)&&nearby(l.start,start));
    await shot('first-stop');
    await click('[data-view="2d"]:visible');
    await page.waitForSelector('#simulation-field');
    const robot=()=>page.locator('#field-robot').evaluate(g=>{
      const m=g.transform.baseVal.consolidate().matrix;
      return {x:m.e,y:+document.querySelector('.field-floor').getAttribute('height')-m.f};
    });
    assert.ok(nearby(await robot(),start),'the 2D robot should still be at Start');
    await page.waitForFunction(()=>document.querySelector('#sim-run-checks .sim-diag-value')?.textContent==='All clear');
    await click('#sim-pin-list [data-preview="0"]');
    const cad='#sim-preview-ghost use[href="#sim-robot-image"]';
    await page.waitForSelector(cad);
    assert.ok(await page.locator(cad).evaluate(el=>+el.getAttribute('opacity')<1&&el.getBBox().width>0));
    await shot('preview-single');
    await page.waitForSelector(cad,{state:'detached'});
    assert.ok(nearby(await robot(),start),'the preview moved the starting robot');
    await click('#sim-tab-run');
    await page.setViewportSize({width:1366,height:660});await page.waitForTimeout(200);
    await shot('run-clear');
    assert.ok(await page.locator('#sim-run-timing').evaluate(el=>el.scrollHeight<=el.clientHeight+1));
    assert.equal(await page.innerText('#sim-run-checks .sim-diag-value'),'All clear');
    await page.setViewportSize({width:1480,height:940});await click('#sim-tab-plan');
    const adjusted={x:start.x+4,y:start.y+5};
    await drag(await point(start),await point(adjusted));
    assert.deepEqual((await route()).start,start,'a drag outside Start editing moved the robot');
    assert.equal((await route()).pins.length,1,'dragging the robot added a pin');
    // Touching a second finger down while dragging must not add a stray stop.
    const cdp=await ctx.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const held={...await point(first),id:1},extra={...await point({x:80,y:100}),id:2};
    await touch('touchStart',[held]);
    await touch('touchStart',[held,extra]);
    await touch('touchEnd',[]);
    assert.equal((await route()).pins.length,1,'touching with two fingers changed the path');
    // At phone width, picking an endpoint must leave the field in place for the next gesture.
    const desktop=page.viewportSize(),stage=page.locator('.sim-stage');
    await page.setViewportSize({width:390,height:844});
    await stage.evaluate(e=>e.scrollIntoView({block:'center'}));
    const before=await stage.boundingBox(),tap=async q=>{
      await touch('touchStart',[{...await point(q),id:1}]);await touch('touchEnd',[]);
    };
    await tap(second);
    assert.equal((await route()).pins.length,1,'a single touch added a pin');
    await tap(second);
    await until('2D double-tap',l=>l.pins.length===2&&nearby(l.pins[1],second));
    assert.ok(Math.abs((await stage.boundingBox()).y-before.y)<=1,'adding a pin scrolled the field');
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await cdp.detach();
    await page.setViewportSize(desktop);
    await click('#sim-preview-play:enabled');
    await page.waitForSelector('[data-path="0"].previewing');
    await page.waitForSelector('[data-path="1"].previewing');
    await shot('preview-route');
    await click('#sim-preview-play');
    await page.waitForSelector(cad,{state:'detached'});
    await drag(await center('#sim-turn-grip'),await point({x:second.x,y:second.y+15}));
    const turned=await until('turn stop',l=>Math.abs((l.pins[1]?.turn??l.pins[1]?.path?.heading)-90)<3);
    assert.ok(nearby(await robot(),start),'turning a stop moved the robot');
    const buttons=page.locator('#sim-pin-list [data-path="1"] > .sim-path-head .icon-button');
    assert.deepEqual(await buttons.evaluateAll(nodes=>nodes.map(b=>b.dataset.move??(b.hasAttribute('data-remove')?'delete':'other'))),['-1','1','delete']);
    await shot('turned');
    await click('#sim-pin-list [data-path="0"] > .sim-path-head .sim-path-pick');
    await click('[data-view="3d"]:visible');
    await click('#sim-3d .cube-part[data-side=top]');
    await page.waitForSelector('#sim-3d .cube-part[data-side=top][aria-pressed=true]');
    await drag(await point(first),await point(moved));
    const after=await until('top view reposition',l=>l.pins.length===2&&nearby(l.pins[0],moved));
    assert.deepEqual(after.pins[1],turned.pins[1]);
    const labels=page.locator('#sim-3d .sim-stop-numbers > g:visible');
    await labels.first().waitFor();
    assert.deepEqual(await labels.allTextContents(),['1','2']);
    await shot('repositioned');
    await page.keyboard.press('Control+z');
    await until('undo reposition',l=>l.pins.length===2&&nearby(l.pins[0],first));
    await click(draw);
    assert.equal(await drawing(),'true');
    await drag(await point(second),await point({x:26,y:70}),await point({x:30,y:82}));
    const drawn=await until('extend with Draw',l=>l.pins.length>2&&nearby(l.pins[0],first)&&nearby(l.pins[1],second));
    assert.ok(drawn.pins.at(-1).y>72);
    assert.equal(await drawing(),'true');
    await shot('drawn');
    await click('[data-view="2d"]:visible');
    await drag(await point({x:24,y:104}),await point({x:24,y:123}));
    const extended=await until('second stroke',l=>l.pins.length>drawn.pins.length);
    assert.deepEqual(extended.pins.slice(0,drawn.pins.length),drawn.pins,'drawing away from the endpoint replaced earlier pins');
    assert.ok(nearby(await robot(),start),'drawing moved the robot');
    await click(draw);assert.equal(await drawing(),'false');
    const last=extended.pins.length-1,end={x:30,y:117};
    await drag(await point(extended.pins[last]),await point(end));
    await until('2D reposition',l=>l.pins.length===extended.pins.length&&nearby(l.pins[last],end));
    await page.keyboard.press('Enter');
    await page.waitForSelector('#sim-pin-list [data-path="'+last+'"] .sim-path-body');
    assert.equal((await route()).pins.length,extended.pins.length,'Enter added a pin');
    await shot('settings');
    await click('#sim-pin-list [data-value=custom]');
    await page.waitForSelector('#path-c0x-'+last);
    await click('[data-viewpath=heading]');
    await page.selectOption('#path-heading-'+last,'relative');
    const change=async (id,value)=>{
      const field=page.locator(id+last);await field.fill(value);await field.press('Tab');
    };
    await change('#path-heading-value-','45');
    await until('path heading',l=>l.pins[last].path.angle===45);
    await shot('heading');
    await click('[data-viewpath=actions]');await click('[data-timing=end]');
    await change('#pin-wait-','1.5');
    await until('pin wait',l=>l.pins[last].wait===1.5);
    await shot('actions');
    await click('#sim-pin-list .pose-options');
    const card='#sim-pin-list [data-path="'+last+'"] ';
    await click(card+'[data-move="-1"]');
    await until('move path up',l=>l.pins[last-1].wait===1.5);
    await click('#sim-pin-list [data-path="'+(last-1)+'"] [data-remove]');
    await until('remove path',l=>l.pins.length===last);
    await click('#sim-plan-undo');await until('undo remove',l=>l.pins[last-1].wait===1.5);
    await click('#sim-plan-redo');await until('redo remove',l=>l.pins.length===last);
    await click('#sim-plan-undo');await until('undo remove again',l=>l.pins[last-1].wait===1.5);
    await click(clear);
    const cleared=await until('clear paths',l=>l.pins.length===0);
    assert.deepEqual(cleared.start,start);
    assert.ok(await page.locator(clear).isDisabled());
    await page.keyboard.press('Control+z');
    await until('undo clear',l=>l.pins.length===extended.pins.length);
    await click('#sim-pin-list [data-edit-start]');
    await drag(await point(start),await point(adjusted));
    await until('edit Start',l=>!nearby(l.start,start)&&l.pins.length===extended.pins.length);
    await click('#sim-tab-run');
    await page.waitForSelector('#simulation-view[data-tab=run]');
    await page.waitForSelector('#sim-3d .sim-stop-numbers',{state:'hidden'});
    assert.equal(await labels.count(),0);await shot('run');
    assert.deepEqual(errors,[]);
    console.log('PASS: double-click and double-tap, drag and turn pins, draw in both views, clear and undo.');
  }catch(e){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
