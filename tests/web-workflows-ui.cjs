'use strict';
// Local web build, Chromebook viewport with space reserved for the browser's toolbar.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const {serve}=require('../tools/web.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const results=path.resolve(__dirname,'../test-results/web-workflows');
fs.mkdirSync(results,{recursive:true});
(async()=>{
  const server=serve(process.argv[2]?path.resolve(process.argv[2]):undefined,0);
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/torque/';
  let browser,page;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1366,height:660}});
    await isolate(ctx,url);
    page=await ctx.newPage();
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).click(),visible=s=>page.locator(s).waitFor();
    const shot=async name=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name);
      await page.screenshot({path:path.join(results,name+'.png'),animations:'disabled'});
    };
    const download=async s=>{
      const [file]=await Promise.all([page.waitForEvent('download'),click(s)]);
      return {name:file.suggestedFilename(),text:fs.readFileSync(await file.path(),'utf8')};
    };
    const at=(x,y)=>page.evaluate(([x,y])=>{const g=document.querySelector('#simulation-field'),h=+document.querySelector('.field-floor').getAttribute('height');
      const q=new DOMPoint(x,h-y).matrixTransform(g.getScreenCTM());return [q.x,q.y];},[x,y]);
    const addPin=async(x,y)=>page.mouse.dblclick(...await at(x,y));
    const dragPin=async(from,to)=>{
      await page.mouse.move(...await at(...from));await page.mouse.down();
      await page.mouse.move(...await at(...to),{steps:6});await page.mouse.up();
    };
    // Simulate's undo, field, routes and runs, in a browser that has never opened Torque.
    async function simulate(ctx){
      await isolate(ctx,url);page=await ctx.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
      let answer=true,asked='';page.on('dialog',d=>{asked=d.message();void (answer?d.accept():d.dismiss());});
      const read=()=>page.evaluate(()=>JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')));
      const route=async()=>{const p=await read();return p.layouts.find(l=>l.id===p.active);};
      const until=async(what,test)=>{for(let i=0;i<80;i++){const v=await test();if(v)return v;await page.waitForTimeout(250);}assert.fail(what);};
      const says=(s,re)=>until(`${s} never said ${re}`,async()=>re.test(await page.textContent(s)));
      const on=s=>until(s+' stayed off',()=>page.locator(s).isEnabled());
      const planned=()=>until('the route was not planned',async()=>(await route()).route);
      const pins=l=>JSON.stringify([l.start,l.pins.map(p=>[p.x,p.y])]);
      // Export plans the route itself, before Simulate was ever opened, and again when another route is picked.
      await page.goto(url);await click('#web-browser-store');await click('#export-tab');await click('#export-auto-tab-files');await click('#sim-export-formats > summary');await on('#export-auto-files [data-at=save]');
      await page.selectOption('#at-route-pick',{label:'IMU turn test'});await says('#at-route-pick option:checked',/^IMU turn test$/);await says('[data-at-code]',/36\.11/);await on('#export-auto-files [data-at=save]');
      // The demo's own route: its line and the Field tab say it is fixed.
      await click('#simulate-tab');await click('#sim-tab-plan');await says('#field-help',/^This route cannot be changed\. Press New route/);
      await click('#sim-tab-field');assert.equal(await page.textContent('#field-help'),'');assert.match(await page.innerText('#sim-field-fixed'),/belongs to the demo/);assert.equal(await page.locator('#sim-field-fixed').evaluate(e=>!!e.closest('[inert]')),false);await shot('demo-field');
      // The single replay control pauses and resumes the recorded run.
      await click('#sim-tab-run');await on('#sim-play');assert.equal(await page.textContent('#sim-play'),'Replay');await click('#sim-play');await says('#sim-play',/^Pause$/);
      await click('#sim-play');await says('#sim-play',/^(Resume|Replay)$/);
      // Undo on Run & review leaves the robot in Setup alone.
      await click('#robot-setup-tab');await click('#setup-view [data-flow=robot]');await page.fill('#sim-mass','31');await page.keyboard.press('Tab');await until('the weight was not saved',async()=>(await read()).robot.massLb===31);
      await click('#simulate-tab');await click('#sim-tab-plan');await click('#sim-demo-new-route');await page.getByLabel('Route name',{exact:true}).fill('Left side');await page.keyboard.press('Enter');
      await click('[data-view="2d"]:visible');await addPin(30,30);await planned();assert.equal(await page.locator('#sim-field-fixed').evaluate(e=>e.hidden),true);
      await click('#sim-tab-run');await page.keyboard.press('Control+z');await page.waitForTimeout(600);assert.equal((await read()).robot.massLb,31);
      // Undo brings the alliance back with the route.
      const red=pins(await route());await click('#sim-tab-field');await click('[data-alliance=blue]');await until('blue',async()=>(await route()).alliance==='blue');assert.notEqual(pins(await route()),red);
      await click('#sim-tab-plan');await page.keyboard.press('Control+z');await until('undo left the alliance on Blue',async()=>(await route()).alliance==='red');assert.equal(pins(await route()),red);
      assert.equal(await page.getAttribute('[data-alliance=red]','aria-pressed'),'true');assert.doesNotMatch(await page.textContent('#sim-alliance-note'),/^Moved/);
      await page.keyboard.press('Control+Shift+z');await until('redo',async()=>(await route()).alliance==='blue');await page.keyboard.press('Control+z');await until('undo again',async()=>(await route()).alliance==='red');await planned();
      // A clone has a Driver Station name of its own, and the pop-up refuses the first route's.
      await click('#export-tab');await click('#export-auto-tab-send');await click('[data-at=rename]');await page.fill('#at-name-input','My auto');await click('[data-at-go]');await until('named',async()=>(await route()).autoName==='My auto');
      // Renaming the route keeps the file that name is in, or the robot would list "My auto" twice.
      await click('#simulate-tab');const cls=(await route()).className,rename=async to=>{await click('#sim-active-path>button');await click('[data-path-act=rename]');await page.getByLabel('Route name',{exact:true}).fill(to);await page.keyboard.press('Enter');await until('not renamed',async()=>(await route()).name===to);};
      await rename('Left start');assert.equal((await route()).className,cls);await rename('Left side');
      await click('#sim-active-path>button');await click('[data-path-act=clone]');await page.getByLabel('Route name',{exact:true}).press('Enter');await until('no clone',async()=>(await route()).name==='Left side copy');assert.equal((await route()).autoName,undefined);await planned();
      await click('#export-tab');await click('[data-at=rename]');await page.fill('#at-name-input','My auto');await click('[data-at-go]');assert.match(await page.locator('#at-name-input').evaluate(i=>i.validationMessage),/“Left side” already has this name/);
      await page.locator('dialog.at-name[open] button[value=no]').click();await page.locator('dialog.at-name').waitFor({state:'hidden'});assert.equal((await route()).autoName,undefined);
      await click('#export-tab-teleop');await click('[data-rt-view=send]');await click('[data-rt=rename]');await page.fill('#rt-name-input','My auto');await click('[data-rt-go]');
      assert.match(await page.locator('#rt-name-input').evaluate(i=>i.validationMessage),/“Left side” already has this name/);await page.fill('#rt-name-input','Our drive');await click('[data-rt-go]');await until('TeleOp not named',async()=>(await read()).calibration.teleop?.name==='Our drive');
      // Optimize pressed right after an edit it cannot improve leaves the route planned.
      await click('#simulate-tab');await click('#sim-tab-plan');await page.locator('#sim-optimize').evaluate(b=>{const d=b.closest('details');if(d)d.open=true;});
      await addPin(30,56);await until('second pin',async()=>(await route()).pins.length===2);await planned();
      await dragPin([30,56],[91,60]);await click('#sim-optimize');await says('#sim-plan-status',/whatever its shape/);await planned();assert.match(await page.textContent('#sim-plan-status'),/whatever its shape/);
      // The field changes under a route that keeps its name; its obstacles go only after a yes.
      await click('#sim-tab-field');await page.selectOption('#sim-field','empty');await until('empty',async()=>(await route()).field==='empty');assert.equal((await route()).name,'Left side copy');
      await click('#sim-tab-plan');await click('#sim-step-zones');await click('[data-tool=rect]');
      const [a,b]=[await at(60,100),await at(75,115)];await page.mouse.move(...a);await page.mouse.down();await page.mouse.move(...b,{steps:4});await page.mouse.up();await until('no obstacle',async()=>(await route()).zones.length===1);
      await click('#sim-tab-field');answer=false;await page.selectOption('#sim-field','biobuzz');assert.match(asked,/obstacle you drew on this route will be removed/);assert.equal(await page.inputValue('#sim-field'),'empty');assert.equal((await route()).zones.length,1);
      answer=true;await page.selectOption('#sim-field','biobuzz');await until('biobuzz',async()=>(await route()).field==='biobuzz');assert.equal((await route()).name,'Left side copy');
      // So does a size the student set, with no obstacle drawn.
      await page.selectOption('#sim-field','empty');await until('empty again',async()=>(await route()).field==='empty');await page.fill('#sim-field-height','180');await page.locator('#sim-field-height').press('Tab');await until('no size',async()=>(await route()).height===180);
      answer=false;await page.selectOption('#sim-field','biobuzz');assert.match(asked,/BIOBUZZ\? It has a size of its own, so the size you set \(144 × 180 in\) will be removed\.$/);assert.equal((await route()).height,180);
      answer=true;await page.selectOption('#sim-field','biobuzz');await until('biobuzz again',async()=>(await route()).field==='biobuzz');
      // TeleOp with no controller says what to press, and the message goes once there is one.
      await page.evaluate(()=>window.deck.controllerSource('controller',1));
      await click('#sim-tab-run');await click('[data-practice=teleop]');await click('#sim-run');await says('#sim-run-status',/^Nothing is set up as Controller 1/);await says('#sim-practice-phase',/Press Set up input at the top/);
      await shot('teleop-no-controller');await page.evaluate(()=>window.deck.controllerSource('keyboard',1));await says('#sim-run-status',/^TeleOp practice started/);await click('#sim-stop');await page.evaluate(()=>window.deck.controllerSource('controller',1));
      // A full match has the same message once its TeleOp starts.
      await page.locator('#sim-auto-seconds').evaluate(e=>{e.value='1';e.dispatchEvent(new Event('change'));});await page.locator('#sim-transition-seconds').evaluate(e=>{e.value='0';e.dispatchEvent(new Event('change'));});
      await click('[data-practice=match]');await click('#sim-run');await says('#sim-practice-phase',/Press Set up input at the top/);await says('#sim-run-status',/^Nothing is set up as Controller 1/);await click('#sim-stop');
      // A new robot: the banner says why it cannot run, cannot be closed, and leads to the step that fixes it.
      await click('#robot-setup-tab');await click('#sim-setup-new');await page.keyboard.press('Enter');await click('#simulate-tab');await says('#sim-reliable',/^This robot cannot run yet\. Import CAD or confirm the measurements in Setup → Robot\./);
      assert.equal(await page.locator('.sim-reliable-close').isVisible(),false);await shot('held');await page.locator('#sim-reliable').getByRole('button',{name:'Go to Setup'}).click();
      await click('#sim-use-measurements');await click('#simulate-tab');await says('#sim-reliable',/^This simulation uses estimates/);assert.equal(await page.locator('#sim-tab-run').isEnabled(),true);
      assert.deepEqual(errors,[]);
    }
    // Path planning's cards, pop-up, drawing and obstacles, and a run whose route or field changes under it.
    async function editing(ctx){
      await isolate(ctx,url);page=await ctx.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
      const key='deck-simulation-project-v2',read=()=>page.evaluate(key=>JSON.parse(window.deck.robotStorage.getItem(key)),key);
      const route=async()=>{const p=await read();return p.layouts.find(l=>l.id===p.active);},pin=async(i=0)=>(await route()).pins[i];
      const until=async(what,test)=>{for(let i=0;i<120;i++){const v=await test();if(v)return v;await page.waitForTimeout(100);}assert.fail(what);};
      const planned=()=>until('the route was not planned',async()=>/^Route ready/.test(await page.textContent('#sim-plan-status')));
      const press=s=>page.locator(s).evaluate(e=>e.click()),leave=()=>page.evaluate(()=>document.activeElement.blur());
      const right=async(x,y)=>{const [a,b]=await at(x,y);await page.mouse.click(a,b,{button:'right'});};
      const stroke=async(...points)=>{const list=[];for(const p of points)list.push(await at(...p));await page.mouse.move(...list[0]);await page.mouse.down();for(const p of list.slice(1))await page.mouse.move(...p,{steps:12});await page.mouse.up();};
      const draw=async(...points)=>{await press('[data-tool=draw]');await stroke(...points);return until('nothing was drawn',async()=>{const l=await route();return l.pins.length&&l.pins;});};
      // A robot of the student's own, saved with this route, then opened in Path planning.
      const saved=await (async()=>{await page.goto(url);await click('#web-browser-store');await click('#simulate-tab');return read();})();
      const open=async(route,robot={})=>{
        const {setups,...data}=structuredClone(saved);Object.assign(data,{setupId:'team',setupName:'Team robot',tuningId:'team',setupDone:true,...robot,active:'mine',
          layouts:[{name:'Mine',field:'empty',width:144,height:144,start:{x:12,y:72,heading:0},zones:[],pins:[],id:'mine',...route}]});
        await page.goto(url+'icon.svg');await page.evaluate(([key,text])=>localStorage.setItem(key,text),[key,JSON.stringify({...data,setups:[...setups,{id:'team',name:'Team robot',data}]})]);
        await page.goto(url);await click('#simulate-tab');await click('#sim-tab-plan');await click('[data-view="2d"]:visible');if(route.pins?.length)await planned();};
      const card=async()=>{await click('#sim-pin-list [data-path="0"] > .sim-path-head .sim-path-pick');await click('.pose-options');},fill=async(s,v)=>{await page.fill(s,v);await page.locator(s).press('Tab');};
      const checks={
        'an open card goes on working after Undo':async()=>{
          await open({pins:[{x:50,y:72}]});await card();await dragPin([50,72],[70,72]);
          await until('move pin',async()=>Math.abs((await pin()).x-70)<1);await planned();
          await leave();await page.keyboard.press('Control+z');await until('undo',async()=>(await pin()).x===50);
          await fill('#path-note-0','pickup');await until('the note typed after Undo was lost',async()=>(await pin()).path.note==='pickup');
          await fill('#path-power-0','0.3');await until('the power typed after Undo was lost',async()=>(await pin()).path.power===.3);
          assert.equal(await page.inputValue('#path-power-0'),'0.3');
          // The endpoint moves on the field. Custom curve handles still accept exact coordinates.
          await click('#sim-pin-list [data-value=custom]');
          await page.fill('#path-c0x-0','34');await page.locator('#path-c0x-0').press('Tab');
          assert.match(await page.evaluate(()=>document.activeElement.id),/^path-c0x-0-slider$|^path-c0y-0$/);
          await until('curve handle',async()=>(await pin()).path.controls?.[0].x===34);
          await leave();await page.keyboard.press('Control+z');await until('undo handle',async()=>(await pin()).path.controls?.[0].x!==34);
          await addPin(95,72);await until('no second pin',async()=>(await route()).pins.length===2);
          await click('#sim-pin-list [data-path="1"] [data-move="-1"]');await until('move earlier',async()=>(await pin(1)).x===50);
          await click('#sim-pin-list [data-path="0"] [data-move="1"]');await until('move later',async()=>(await pin()).x===50);
          await click('#sim-pin-list [data-path="1"] [data-remove]');await until('delete',async()=>(await route()).pins.length===1);assert.equal((await pin()).path.power,.3);},
        'Ctrl+Z takes back an added or drawn path, and Redo brings it back':async()=>{
          for(const add of [()=>addPin(110,72),()=>draw([23,72],[110,72])]){
            await open({});await add();await planned();await page.waitForTimeout(500);await leave();await page.keyboard.press('Control+z');await until('Undo left the path',async()=>!(await route()).pins.length);
            await page.waitForTimeout(500);await page.keyboard.press('Control+Shift+z');await until('Redo did nothing',async()=>(await route()).pins.length===1);
            await planned();await page.waitForTimeout(500);await page.keyboard.press('Control+z');await until('Undo after Redo left the path',async()=>!(await route()).pins.length);}},
        'a change made in the pop-up stays after an edit in the open card':async()=>{
          await open({pins:[{x:90,y:72}]});await card();await right(50,72);await page.uncheck('#eff-power-inherit');await fill('#eff-path-power','0.3');await click('#sim-effects [data-close]');
          await until('power',async()=>(await pin()).path.power===.3);await click('#sim-pin-list [data-viewpath=path]');await fill('#path-note-0','hello');
          await until('note',async()=>(await pin()).path.note==='hello');assert.equal((await pin()).path.power,.3);assert.equal(await page.inputValue('#path-power-0'),'0.3');},
        'Done closes the pop-up when the box left empty no longer counts':async()=>{
          await open({pins:[{x:90,y:72}]});await right(90,72);await page.getByRole('tab',{name:'Heading',exact:true}).click();await page.selectOption('#eff-heading-mode','relative');await fill('#eff-angle','');
          await click('#sim-effects [data-close]');assert.equal(await page.isVisible('#sim-effects'),true);
          await page.selectOption('#eff-heading-mode','keep');await click('#sim-effects [data-close]');assert.equal(await page.isVisible('#sim-effects'),false,'Done did nothing');},
        'an open card shows the route\u2019s new shape':async()=>{
          await open({pins:[{x:90,y:72}]});await card();await press('[data-style=spline]');
          assert.equal(await page.getAttribute('#sim-pin-list [data-choice=path-shape] [aria-checked=true]','data-value'),'spline');},
        'arrow keys keep the pin on the field after the path pop-up':async()=>{
          await open({pins:[{x:110,y:72}]});await right(60,72);await click('#sim-effects [data-close]');for(let i=0;i<50;i++)await page.keyboard.press('ArrowRight');
          const {x}=await pin();assert.ok(x>120&&x<144,'the pin is at '+x);},
        'an obstacle stays selected when its handle is dragged':async()=>{
          await open({zones:[{id:'z1',type:'rect',x:70,y:100,width:20,height:20,angle:0}]});await click('#sim-step-zones');
          const pick=async()=>{await page.mouse.click(...await at(70,100));await page.locator('.sim-handle').first().waitFor();},corner=()=>page.locator('.sim-handle').first().evaluate(e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];});
          await pick();const [x,y]=await corner();await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+25,y-25,{steps:5});await page.mouse.up();
          await until('no resize',async()=>(await route()).zones[0].width>21);assert.equal(await page.locator('.sim-handle').count(),1,'the handle went');
          await page.keyboard.press('Delete');await until('Delete did nothing',async()=>!(await route()).zones.length);
          await page.keyboard.press('Control+z');await until('undo',async()=>(await route()).zones.length);await pick();await page.mouse.click(...await corner(),{button:'right'});await until('a right-click on the handle did not delete it',async()=>!(await route()).zones.length);},
        'a cancelled touch drag preserves the start and route checks':async()=>{
          await open({pins:[{x:90,y:72}]});const cdp=await ctx.newCDPSession(page),touch=async(type,...p)=>{const [x,y]=p.length?await at(...p):[];await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:p.length?[{x,y}]:[]});};
          await click('#sim-pin-list [data-edit-start]');const before=(await route()).start;await touch('touchStart',12,72);for(let y=74;y<90;y+=3)await touch('touchMove',12,y);const label=()=>page.textContent('[data-diagview=checks] .sim-diag-value');assert.deepEqual((await route()).start,before);
          await touch('touchCancel');assert.deepEqual((await route()).start,before);await until('the checks stayed on Checking…',async()=>await label()!=='Checking…');},
        'cancel discards a draft pin move and retains live obstacle edits':async()=>{
          // Kept at once, as a drop is, not only when the route planned after it is saved.
          const now=fire=>page.evaluate(([fire,key])=>{const g=document.querySelector('#simulation-field');g.dispatchEvent(fire==='cancel'?new PointerEvent('pointercancel',{bubbles:true,pointerId:1}):new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
            const p=JSON.parse(window.deck.robotStorage.getItem(key)),l=p.layouts.find(l=>l.id===p.active);return (l.pins[0]||l.zones[0]).x;},[fire,key]),drag=async(from,to)=>{await page.mouse.move(...await at(...from));await page.mouse.down();await page.mouse.move(...await at(...to),{steps:6});};
          for(const stop of ['cancel','Escape']){await open({pins:[{x:90,y:72}]});await page.locator('#simulation-field').focus();await drag([90,72],[70,90]);const x=await now(stop);await page.mouse.up();assert.equal(x,90,stop);await planned();assert.equal((await pin()).x,90,stop);}
          await open({zones:[{id:'z1',type:'rect',x:70,y:100,width:20,height:20,angle:0}]});await click('#sim-step-zones');await drag([70,100],[90,100]);const x=await now('cancel');await page.mouse.up();assert.ok(x>85,'the obstacle is saved at '+x);},
        'a good number the pop-up shows is not held against Done by a bad one typed before':async()=>{
          await open({pins:[{x:90,y:72}]});await right(50,72);await page.uncheck('#eff-power-inherit');await fill('#eff-path-power','9');await page.check('#eff-power-inherit');await page.uncheck('#eff-power-inherit');await click('#sim-effects [data-close]');assert.equal(await page.isVisible('#sim-effects'),false,'Done refused a good power');assert.ok((await pin()).path.power<=1);
          await open({zones:[{id:'z1',type:'polygon',x:70,y:100,points:[{x:60,y:90},{x:80,y:90},{x:70,y:110}]}]});await click('#sim-step-zones');await page.mouse.dblclick(...await at(70,97));await page.fill('#zone-corner-x','');await page.locator('#zone-corner-x').dispatchEvent('change');
          await page.selectOption('#zone-corner','1');assert.equal(await page.inputValue('#zone-corner-x'),'80');await click('#zone-edit-done');assert.equal(await page.isVisible('#sim-effects'),false,'Done refused a good corner');},
        'a drawn route keeps its far point, its loop and where it began':async()=>{
          const near=(p,x,y)=>assert.ok(Math.hypot(p.x-x,p.y-y)<4,JSON.stringify(p));
          await open({});let pins=await draw([23,72],[110,72],[40,72]);assert.equal(pins.length,2);near(pins[0],110,72);near(pins[1],40,72);
          await open({});pins=await draw([60,110],[120,110]);assert.equal(pins.length,2);near(pins[0],60,110);near(pins[1],120,110);
          await open({});pins=await draw([60,110],[110,110],[110,30],[60,30],[60,110]);assert.equal(pins.length,5);near(pins[0],60,110);near(pins[2],110,30);near(pins[4],60,110);
          await open({});pins=await draw([23,72],[80,72],[80,120],[23,120],[23,72]);assert.equal(pins.length,4);near(pins[3],23,72);},
        'a pin clicked near a wall says why it moved':async()=>{
          await open({});await page.evaluate(()=>{window.said=[];new MutationObserver(()=>window.said.push(document.querySelector('#sim-plan-status').textContent)).observe(document.querySelector('#sim-plan-status'),{childList:true});});
          await addPin(142,72);await until('no pin',async()=>(await route()).pins.length);
          const said=await page.evaluate(()=>window.said);assert.ok(said.includes('Pin 1 moved so the whole robot stays on the field.'),said.join());},
        'Optimize leaves the aim of a Shoot pin to follow the shooter':async()=>{
          await open({field:'biobuzz',start:{x:9.83,y:27,heading:0},pins:[{x:24,y:30,action:'Shoot',steps:[{action:'Shoot',seconds:1}]}]},{mechanisms:await page.evaluate(()=>window.DeckMechanisms.sanitize({...JSON.parse(window.deck.robotStorage.getItem('deck-simulation-project-v2')).mechanisms,enabled:true,shooters:[{type:'fixed',facing:'front'}]}))});
          await press('#sim-optimize');await until('Optimize did not finish',async()=>/^Fastest safe route found/.test(await page.textContent('#sim-plan-status')));
          const p=await pin();assert.equal(p.turn,null);assert.equal(p.path.rotate,'keep');assert.equal(p.path.shapeAuto,true);},
        'a run is measured to the paths it started with':async()=>{
          await open({pins:[{x:70,y:72}]});await click('#sim-tab-run');await page.selectOption('#sim-speed','4');await press('[data-practice=match]');await click('#sim-run');
          await until('not running',async()=>await page.textContent('#sim-run-status')==='Running.');await click('#sim-play');await until('not paused',async()=>/Resume/.test(await page.textContent('#sim-play')));
          await click('#sim-tab-plan');await addPin(110,72);await planned();await click('#sim-tab-run');await click('#sim-play');
          const said=await until('no finish',async()=>/^Finished in .*/.exec(await page.textContent('#sim-run-status'))?.[0]);assert.ok(+/Ended ([\d.]+) in/.exec(said)[1]<2,said);},
        'a field that changes under a run stops it':async()=>{
          await open({field:'biobuzz',pins:[{x:40,y:100}]});await click('#sim-tab-run');
          for(const [mode,wait] of [['teleop',1500],['match',0],['match',60]]){
            await press(`[data-practice=${mode}]`);await click('#sim-run');await page.waitForTimeout(wait);await press('#sim-game-elements');await page.waitForTimeout(2500);
            assert.equal(await page.textContent('#sim-run-status'),'Stopped. Press Run to start again.',mode+' '+wait);assert.equal(await page.isEnabled('#sim-run'),true);assert.doesNotMatch(await page.textContent('#sim-play'),/Resume/);}
          await click('#sim-run');await until('Run did not start again',async()=>await page.textContent('#sim-run-status')==='Running.');}
      };
      for(const [name,check] of Object.entries(checks))try{await check();}catch(e){e.message=name+': '+e.message;throw e;}
      assert.deepEqual(errors,[]);
    }
    await page.goto(url);await click('#web-browser-store');await click('#robot-setup-tab');
    const setup=f=>click('#setup-view [data-flow='+f+']');
    await visible('#sim-save');await setup('robot');await shot('robot');
    await setup('mechanisms');await visible('[data-setup-page=mechanisms]');await shot('mechanisms');
    await setup('setup');assert.match((await download('[data-cfg=virtual-file]')).text,/front_left/);await shot('hubs');
    await setup('configure');await click('[data-ce-family=motor]');
    assert.equal(await page.inputValue('#ce-name-0'),'front_left');await shot('motors');
    const tools=page.getByRole('button',{name:'Robot tools',exact:true});
    assert.equal(await tools.getAttribute('aria-expanded'),'false');
    await tools.press('ArrowDown');
    assert.equal(await tools.getAttribute('aria-expanded'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await tools.getAttribute('aria-expanded'),'false');
    await tools.click();
    await setup('debug');await visible('#cal-debug');await shot('debug');
    for(const tool of ['axon','swyft']){
      await setup(tool);await visible('[data-web-connect='+tool+']');await shot(tool);
    }
    await setup('servotest');await click('[data-st=port][data-v="2"]');await click('#st-preset-high');
    assert.match(await page.innerText('#rs-step-servotest'),/port 2/i);await shot('servo');
    await click('#calibrate-tab');await click('#sim-setup');await click('#sim-setup-list [data-setup-id="preset:startermecanum"]');await click('#cal-robot-chassis');
    await click('[data-fca-rerun=checks]');await visible('[data-fca-detail=checks]');await shot('imu');
    await click('#cal-robot-measurements');await visible('#cal-hardware-tests');await shot('manual');
    await click('#cal-robot-mechanisms');await visible('#cal-mech-pane');await shot('cal-mechanisms');
    await click('#cal-robot-camera');await visible('#cal-camera');await shot('camera');
    await click('#cal-tab-fieldcam');await click('[data-line-view=setup]');await click('[data-fc-src=sim]');
    await visible('[data-fc=find]');await shot('field-camera');
    await click('[data-line-view=tags]');await click('[data-lane-act=simulate]');assert.match(await page.innerText('#cal-line-panel'),/Simulation complete/);await shot('field-tuning');
    await click('#simulate-tab');await click('#sim-tab-field');await shot('field');await click('#sim-field-next');
    await visible('#sim-panel-plan');await page.waitForFunction(()=>document.querySelector('#sim-plan-status').textContent.includes('Route ready'));
    await shot('plan');await click('#sim-tab-run');await page.getByRole('tab',{name:'Code',exact:true}).click();
    await visible('#sim-code-lines');await shot('code');
    await page.selectOption('#sim-speed','4');await click('#sim-run');
    await page.waitForFunction(()=>/Finished in|Practice is over/.test(document.querySelector('#sim-run-status').textContent));
    await shot('run');await click('#sim-tab-video');await visible('#studio-play');await click('#studio-fwd');await shot('studio');
    await click('[data-sidetab=look]');await shot('overlays');await page.keyboard.press('o');await click('[data-sidetab=export]');
    await page.selectOption('[data-exp=part]','range');await shot('video-export');
    const [video]=await Promise.all([page.waitForEvent('download'),click('#studio-save')]);
    assert.match(video.suggestedFilename(),/\.(mp4|webm)$/);
    const bytes=fs.readFileSync(await video.path());
    assert.ok(bytes.length>1024&&(bytes.toString('ascii',4,8)==='ftyp'||bytes.readUInt32BE()===0x1a45dfa3));
    await click('#export-tab');await click('#export-auto-tab-send');await shot('auto-review');
    await click('[data-at=files]');await click('#sim-export-formats > summary');
    const route=await download('#sim-export-pp');assert.match(route.name,/\.pp$/);assert.ok(route.text.length>50);await shot('auto-files');
    await click('#export-tab-teleop');await click('[data-rt-view=drive]');await shot('driving');
    await click('[data-rt-view=nomech]');await visible('[data-rt=setup]');
    await click('[data-rt-view=code]');await shot('cal-code');
    await click('[data-rt-view=send]');await click('[data-rt=rename]');await page.fill('#rt-name-input','Practice drive');
    await click('[data-rt-go]');await shot('teleop-review');assert.equal(await page.locator('[data-rt=send]').isDisabled(),true);await click('#export-teleop-tab-files');
    await click('[data-rt=copy]');const tele=await download('[data-rt=save]');
    assert.match(tele.text,/Practice drive/);assert.equal(tele.text,await page.evaluate(()=>navigator.clipboard.readText()));
    assert.equal(await page.locator('#export-teleop-files [data-rt=send],#export-teleop-files [data-rt-auto]').count(),0);
    await shot('teleop-files');assert.deepEqual(errors,[]);await ctx.close();
    await simulate(await browser.newContext({viewport:{width:1366,height:660}}));
    await editing(await browser.newContext({viewport:{width:1366,height:660},hasTouch:true}));
    console.log('PASS: Chrome Setup, simulated calibration, field, route, Code, run, video controls, route and TeleOp downloads.');
  }catch(error){
    await page?.screenshot({path:path.join(results,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
