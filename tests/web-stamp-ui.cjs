'use strict';
// Follow the visible robot from the start through two stops. Only screen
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
    await page.goto(url);await click('#web-browser-store');await click('#simulate-tab');await click('#sim-tab-plan');
    await click('#sim-demo-new-route');
    await page.getByLabel('Route name',{exact:true}).fill('Two stops');
    await page.keyboard.press('Enter');
    const {start}=await until('new route',l=>l.name==='Two stops'&&!l.pins.length);
    await click('[data-view="3d"]:visible');
    await page.waitForSelector('#sim-3d[data-field-ready=biobuzz] .sim-turn-handle');
    const first={x:30,y:30},second={x:30,y:56},moved={x:22,y:36};
    await drag(await point(start),await point(first));
    await until('oblique 3D stamp',l=>l.pins.length===1&&nearby(l.pins[0],first)&&nearby(l.start,start));
    await shot('first-stop');
    await click('[data-view="2d"]:visible');
    await page.waitForSelector('#sim-turn-grip');
    // Touching the field with a second finger while dragging the robot must not add a stray stop.
    const cdp=await ctx.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    const touch=(type,touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const held={...await point(first),id:1},extra={...await point({x:80,y:100}),id:2};
    await touch('touchStart',[held]);
    await touch('touchStart',[held,extra]);
    await touch('touchEnd',[]);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:false});
    await cdp.detach();
    assert.equal((await route()).pins.length,1,'touching with two fingers changed the path');
    // At phone width the path list sits below the field. Updating the chosen
    // row must not scroll the whole workspace between consecutive gestures.
    const desktop=page.viewportSize(),stage=page.locator('.sim-stage');
    await page.setViewportSize({width:390,height:844});
    await stage.evaluate(e=>e.scrollIntoView({block:'center'}));
    const before=await stage.boundingBox();
    await drag(await point(first),await point(second));
    await until('2D stamp',l=>l.pins.length===2&&nearby(l.pins[1],second));
    assert.ok(Math.abs((await stage.boundingBox()).y-before.y)<=1,'stamping moved the field');
    await page.setViewportSize(desktop);
    await drag(await center('#sim-turn-grip'),await point({x:second.x,y:second.y+15}));
    const turned=await until('turn stop',l=>Math.abs((l.pins[1]?.turn??l.pins[1]?.path?.heading)-90)<3);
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
    assert.deepEqual(await labels.allTextContents(),['2']);
    await shot('repositioned');
    await page.keyboard.press('Control+z');
    await until('undo reposition',l=>l.pins.length===2&&nearby(l.pins[0],first));
    await click('[data-tool=draw]:visible');
    await drag(await point(second),await point({x:26,y:70}),await point({x:30,y:82}));
    const drawn=await until('extend with Draw',l=>l.pins.length>2&&nearby(l.pins[0],first)&&nearby(l.pins[1],second));
    assert.ok(drawn.pins.at(-1).y>72);
    await shot('drawn');
    const last=drawn.pins.length-1;
    await click('#sim-pin-list [data-path="'+last+'"] > .sim-path-head .sim-path-pick');
    await click('[data-view="2d"]:visible');
    const end={x:33,y:85};
    await drag(await point(drawn.pins[last]),await point(end));
    await until('2D retains selected stop',l=>l.pins.length===drawn.pins.length&&nearby(l.pins[last],end));
    await page.keyboard.press('Enter');
    await until('Enter adds one path',l=>l.pins.length===drawn.pins.length+1);
    await click('#sim-tab-run');
    await page.waitForSelector('#simulation-view[data-tab=run]');
    await page.waitForSelector('#sim-3d .sim-stop-numbers',{state:'hidden'});
    assert.equal(await labels.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: stamp in 3D and 2D, rotate, select, drag from Top, undo and draw.');
  }catch(e){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw e;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
