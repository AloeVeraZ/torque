'use strict';
// The website, Drive over Wi-Fi on a simulated Control Hub (tests/fixtures/web-hub.cjs): STOP and Space always stop the robot and never
// start it again, with a box open and with the focus in Torque's own bar, and the gamepad and keyboard drive again once a menu or dialog
// closes. Then Restart Robot, a configuration's promised restart, and a STOP pressed as the robot drops off.
// node tests/web-drive-stop-ui.cjs <site folder>   SHOTS=<folder> keeps a picture of STOP in the About box.
const {env}=require('./no-robot.cjs');
const path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'playwright-core');
const {serve}=require('../tools/web.cjs'),{isolate}=require('./fixtures/web-browser.cjs'),{startWebHub}=require('./fixtures/web-hub.cjs'),R=require('../ui/ftc/robocol.js');
const wait=ms=>new Promise(r=>setTimeout(r,ms)),HUB='http://127.0.0.1:8080',TELEOP='Field Centric TeleOp';
(async()=>{
  if(!fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin')))throw Error('The simulator’s JDK (sim-runtime/java) is not built here.');
  const hub=await startWebHub({port:0}),server=serve(process.argv[2]||process.env.TORQUE_WEB_DIR||undefined,0);await new Promise(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+server.address().port+'/torque/',origin=new URL(url).origin,sim=hub.robot.sim;let browser,up=true;
  try{
    browser=await chromium.launch({channel:'chrome',env:env(),headless:true,args:['--enable-unsafe-swiftshader','--disable-features=LocalNetworkAccessChecks']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});await isolate(ctx,url);
    await ctx.route(HUB+'/**',async r=>{const req=r.request();
      try{if(!up)throw Error('off');const resp=await r.fetch({url:req.url().replace(HUB,hub.url),headers:{...req.headers(),origin:'http://127.0.0.1:8787'},timeout:0}),h=resp.headers();
        if(!up)throw Error('off');if(h['access-control-allow-origin'])h['access-control-allow-origin']=origin;await r.fulfill({response:resp,headers:h});}catch{await r.abort().catch(()=>{});}});
    await ctx.addInitScript(()=>{const f=window.fetch;window.fetch=(u,o)=>{if(o){o={...o};delete o.targetAddressSpace;}return f(u,o);};
      if(window===window.top){window.__y=0;navigator.getGamepads=()=>[{id:'Test pad',index:0,connected:true,mapping:'standard',timestamp:performance.now(),axes:[0,window.__y,0,0],buttons:Array.from({length:17},()=>({pressed:false,touched:false,value:0}))}];}});
    const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);await page.click('#web-browser-store');await page.waitForFunction(()=>window.deck?.robotLink);
    // With the default keyboard Space is gamepad A. Select the fixture's gamepad for the Space-to-stop cases.
    assert.equal(await page.evaluate(async()=>(await deck.controllerInfo()).keyboardSlot),1);
    await page.click('#controller-1');await page.click('#input-source [data-source=controller]');await page.click('#controller-done');
    await page.waitForFunction(async()=>(await deck.controllerInfo()).slots[0]?.id==='Test pad');
    // As Export's Send to robot leaves it: the autonomous it just sent.
    await page.evaluate(()=>window.deck.robotLink('select',{host:'127.0.0.1',opMode:'Red Auto'}));
    await page.click('[aria-controls=drive-hub-address]');await page.fill('#drive-hub-address-ip','127.0.0.1');await page.click('#drive-hub-address-connect');
    const ds=page.frameLocator('#station-frame'),main=ds.locator('#main-action');await ds.locator('#link-banner.connected').waitFor();
    const chromeLayout=()=>page.evaluate(()=>[getComputedStyle(document.querySelector('#drive-tab .ui-icon')).display,
      document.querySelector('#station-rail').getBoundingClientRect().left,
      document.querySelector('#robot-mount').getBoundingClientRect().left]);
    const [icon,rail,station]=await chromeLayout();
    assert.equal(icon,'none');assert.ok(rail<12&&station>=64);
    if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'connected.png')});
    await page.click('#station-connections');await page.click('#connect-back-button');
    await ds.locator('#link-banner.connected').waitFor();
    assert.deepEqual(await chromeLayout(),[icon,rail,station]);
    const state=s=>page.waitForFunction(s=>document.querySelector('#station-frame').contentDocument.body.dataset.robotState===s,s);
    const commands=()=>sim.commands.splice(0).filter(c=>/_OP_MODE$/.test(c.name)).map(c=>c.name.replace(/CMD_|_OP_MODE/g,'')+' '+c.extra),STOPPED='INIT $Stop$Robot$';
    const toast=()=>ds.locator('#ds-toast').evaluate(t=>t.hidden?'':t.textContent),timer=()=>ds.locator('#timer-switch').isChecked();
    const rested=async()=>{await state('stopped');await wait(2600);commands();};
    const run=async()=>{await main.click();await state('init');await main.click();await state('running');await wait(300);commands();};
    const pick=async(list,name)=>{await ds.locator(list).click();await ds.locator('#picker-list button',{hasText:name}).click();};
    const mouse=async(times,gap)=>{const b=await main.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);for(let i=0;i<times;i++){await page.mouse.down();await page.mouse.up();await wait(gap);}};
    const stopped=async what=>{await wait(600);const c=commands();assert.ok(c.length&&c.every(x=>x===STOPPED),`${what}: only STOP reached the robot (${c})`);assert.equal(sim.opState,'stopped',what);};

    // The autonomous just sent has its 30 s stop on, counts down, and the stopwatch leaves it alone meanwhile.
    await ds.locator('#opmode-label',{hasText:'Red Auto'}).waitFor();assert.equal(await timer(),true);
    await run();assert.match(await ds.locator('#timer-text').textContent(),/^(30|29|28)$/);await mouse(1,0);await stopped('one STOP');await rested();

    // STOP pressed again and again, by mouse and by Space, and Space held down.
    await pick('#teleop-list',TELEOP);
    await run();await mouse(5,250);await stopped('STOP clicked five times');await rested();
    // Slowly too: each press begins the button's two-second rest again, and it is greyed for that long, with the mouse still on it.
    const greyed=()=>main.evaluate(b=>[b.getAttribute('aria-disabled'),b.disabled,getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)'].join());
    for(const gap of [600,1400]){await run();await mouse(4,gap);assert.equal(await greyed(),'true,false,true');await stopped(`STOP clicked every ${gap} ms`);await wait(1600);assert.equal(await greyed(),'false,false,false');await rested();}
    // Another op mode picked in that time can be INITed at once.
    await run();await mouse(1,0);await state('stopped');await pick('#teleop-list',TELEOP);await mouse(1,0);await state('init');await page.keyboard.press('Space');await rested();
    await run();for(let i=0;i<4;i++){await page.keyboard.press('Space');await wait(400);}await stopped('Space pressed four times');await rested();
    await run();await page.keyboard.down('Space');for(let i=0;i<40;i++){await wait(40);await page.keyboard.down('Space');}await page.keyboard.up('Space');await stopped('Space held');await rested();
    await main.focus();await page.keyboard.press('Space');await wait(300);assert.deepEqual(commands(),[],'Space on INIT does nothing');
    // An autonomous whose TeleOp is INITed after it: that one is never started, and Space ends it.
    await pick('#auto-list','Blue Auto');await run();await mouse(3,250);await wait(500);let c=commands();assert.ok(!c.some(x=>x.startsWith('RUN')),`nothing is started (${c})`);assert.notEqual(sim.opState,'running');
    await page.keyboard.press('Space');await stopped('Space ends the TeleOp’s INIT');await rested();
    await pick('#auto-list','Blue Auto');await run();await mouse(4,600);c=commands();assert.ok(!c.some(x=>x.startsWith('RUN')),`nothing is started by slower presses (${c})`);assert.equal(sim.opState,'init');
    if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'start-resting.png')});await page.keyboard.press('Space');await rested();
    // A robot that takes 150 ms over each command. Setup clicked, or Space pressed, before it says the TeleOp (or the INIT just pressed) is on: it is stopped.
    const act=sim.handle;sim.handle=function(...a){if(/_OP_MODE$/.test(a[0]))setTimeout(()=>act.apply(this,a),150);else act.apply(this,a);};
    const gone=async what=>{await wait(1500);assert.equal(sim.opState,'stopped',what);assert.equal(commands().at(-1),STOPPED,what);};
    const setup=()=>page.click('#robot-setup-tab'),drive=async()=>{await page.click('#drive-tab');await rested();};
    for(const gap of [100,200]){await pick('#auto-list','Blue Auto');await run();await mouse(1,gap);await setup();await gone(`Setup ${gap} ms after STOP`);await drive();}
    await pick('#auto-list','Blue Auto');await run();await mouse(1,0);await ds.locator('#ds-toast',{hasText:'Initializing '+TELEOP}).waitFor();await page.keyboard.press('Space');await gone('Space as the TeleOp’s INIT is on its way');await rested();
    await pick('#auto-list','Red Auto');await mouse(1,0);await setup();await gone('Setup right after INIT');await drive();
    // START's first copy lost, then Setup: the robot hears STOP and no START after it.
    const hear=sim.receive;let lost=0;await main.click();await state('init');await wait(300);commands();
    sim.receive=function(b){const p=R.decode(b);if(p.type===R.Msg.COMMAND&&p.name==='CMD_RUN_OP_MODE'&&!lost++)return;return hear.call(this,b);};
    await mouse(1,0);await setup();await gone('Setup after a lost START');assert.ok(lost>0);sim.receive=hear;sim.handle=act;await drive();
    // One command at a time, 150 ms each: the second of two STOPs is answered after the robot took the TeleOp's INIT, before it reports it.
    let free=0;sim.handle=function(...a){if(!/_OP_MODE$/.test(a[0]))return act.apply(this,a);free=Math.max(Date.now(),free)+150;setTimeout(()=>act.apply(this,a),free-Date.now());};
    for(const [how,leave,back] of [['Setup',setup,drive],['Space',()=>page.keyboard.press('Space'),rested]]){await pick('#auto-list','Blue Auto');await run();await mouse(1,60);await mouse(1,280);await leave();await gone(how+' after STOP twice');await back();}
    sim.handle=act;
    // The link lost while STOP is clicked on and on: the clicks after it is back start nothing.
    await pick('#teleop-list',TELEOP);await run();up=false;await mouse(6,600);up=true;await mouse(6,600);await ds.locator('#link-banner.connected').waitFor();c=commands();assert.ok(c.every(x=>x===STOPPED),`STOP clicked through a lost link (${c})`);await rested();
    // Restart Robot ends the autonomous with nothing INITed.
    await pick('#auto-list','Blue Auto');await run();await ds.locator('#ds-more').click();await ds.locator('#menu-restart').click();await wait(1500);assert.ok(!commands().some(x=>x.includes(TELEOP)),'Restart Robot INITs nothing');
    await ds.locator('#link-banner.connected').waitFor();await rested();

    // A box open over the station: its own STOP, the round one seen behind it, and Space.
    await pick('#teleop-list',TELEOP);
    const about=async()=>{await ds.locator('#ds-more').click();await ds.locator('#menu-about').click();await ds.locator('#ds-dialog[open]').waitFor();await wait(500);};
    const inBox=ds.locator('#ds-dialog').getByRole('button',{name:'STOP',exact:true});
    await about();assert.equal(await inBox.isVisible(),false,'nothing runs, no STOP');await ds.locator('#dialog-ok').click();
    await run();await about();assert.equal(await inBox.evaluate(b=>b===document.activeElement),false,'the box does not open with STOP focused');
    if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'stop-in-box.png')});
    await inBox.click();await stopped('STOP in the box');assert.equal(await inBox.isVisible(),false);await ds.locator('#dialog-ok').click();await rested();
    await run();await about();await mouse(3,250);await stopped('the round STOP behind the box');await ds.locator('#dialog-ok').click();await rested();
    // On a small window the box covers most of the round STOP, and its own can be pressed.
    await page.setViewportSize({width:1024,height:600});await run();await about();if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,'stop-in-box-1024.png')});
    await inBox.click();await stopped('STOP in the box at 1024x600');await ds.locator('#dialog-ok').click();await page.setViewportSize({width:1280,height:800});await rested();
    // A full page has one in its bar, only while something runs.
    const onPage=ds.locator('.page-stop');for(const [width,height] of [[1280,800],[1024,600]]){await page.setViewportSize({width,height});await run();await ds.locator('#ds-more').click();await ds.locator('#menu-settings').click();await ds.locator('#ds-page').waitFor();
      if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,`stop-on-page-${width}.png`)});await onPage.click();await stopped('STOP on a full page');assert.equal(await onPage.isVisible(),false);await ds.locator('#page-back').click();await rested();}await page.setViewportSize({width:1280,height:800});
    // The practice timer's list lies over the station too.
    await run();await ds.locator('#practice-play').click();await ds.locator('#picker').waitFor();await mouse(3,250);await stopped('the round STOP behind the practice list');await rested();
    await run();sim.command('CMD_SHOW_DIALOG',JSON.stringify({title:'Robot',message:'Hello',uuidString:'1'}));await ds.locator('#ds-dialog[open]').waitFor();
    await ds.locator('#dialog-ok').focus();await page.keyboard.down('Space');for(let i=0;i<20;i++){await wait(40);await page.keyboard.down('Space');}await page.keyboard.up('Space');
    await stopped('Space with the robot’s box open');assert.equal(await ds.locator('#ds-dialog').evaluate(d=>d.open),true,'the box stays');await ds.locator('#dialog-ok').click();await rested();

    // Torque's own bar: the sticks work again after each, and Space stops the robot even while something there is open.
    const stick=()=>sim.gamepads[1]?.left_stick_y||0,push=v=>page.evaluate(v=>{window.__y=v;},v);
    const drives=async what=>{for(let i=0;i<20&&stick()!==-1;i++)await wait(100);assert.equal(stick(),-1,what);};
    await run();await push(-1);await drives('the stick');
    for(const [what,act] of [['the theme button',()=>page.click('#theme-cycle')],['the menu, then Escape',async()=>{await page.click('#more');await wait(300);assert.equal(stick(),0,'at rest under the menu');await page.keyboard.press('Escape');}],
      ['the Wi-Fi list, then Escape',async()=>{await page.click('#network-chip');await wait(300);await page.keyboard.press('Escape');}],['an empty part of the bar',()=>page.mouse.click(640,8)],
      // A press inside the Driver Station closes them too, as one anywhere else does.
      ...[['#more','#menu'],['#network-chip','#wifi-popover']].map(([button,box])=>[`${box}, then a press in the Driver Station`,async()=>{await page.click(button);await wait(300);assert.equal(stick(),0,`at rest under ${box}`);
        assert.equal(await page.evaluate(()=>document.elementFromPoint(72,790).id),'station-frame');await page.mouse.click(72,790);await page.locator(box).waitFor({state:'hidden'});}]),
      ['the controller 1 dialog, then Done',async()=>{await page.click('#controller-1');await wait(300);await page.click('#controller-done');}]]){await act();await wait(300);await drives(what);}
    await page.click('#more');await page.keyboard.press('Space');await stopped('Space under Torque’s menu');await page.keyboard.press('Escape');await rested();
    await run();await page.click('#controller-1');await wait(300);await page.keyboard.press('Space');await stopped('Space under Torque’s dialog');
    // With nothing running, Space is itself again, and Enter held on Done starts nothing.
    await rested();await main.evaluate(b=>b.focus());await page.locator('#controller-done').focus();await page.keyboard.down('Enter');for(let i=0;i<20;i++){await wait(40);await page.keyboard.down('Enter');}await page.keyboard.up('Enter');await wait(300);
    assert.equal(await page.locator('#controller-dialog').evaluate(d=>d.open),false);assert.deepEqual(commands(),[],'Enter held on Done does not go on to INIT');

    // The keyboard as Controller 1: W drives after Done, and Cmd lets go of it, since macOS never says W came up.
    await push(0);await page.click('#controller-1');await page.click('#input-source [data-source=keyboard]');
    assert.match(await page.locator('.controller-buttons-panel>.hint').innerText(),/While you drive, Space is button A, so it does not stop the robot\. Click STOP with the mouse\.$/);
    await page.click('#controller-done');await run();await page.keyboard.down('w');await drives('W');
    await page.keyboard.down('Meta');await page.keyboard.up('Meta');await wait(400);assert.equal(stick(),0,'Cmd lets go of W');await page.keyboard.up('w');
    await page.keyboard.down('w');await drives('W again');await page.keyboard.up('w');await mouse(1,0);await stopped('STOP');await rested();

    // With the robot gone the waiting game shows, and Space plays it although the keyboard is Controller 1.
    up=false;await state('disconnected');await ds.locator('#waiting-game canvas').waitFor();
    const game=()=>ds.locator('#waiting-game canvas').evaluate(c=>c.toDataURL()),idle=await game();await wait(400);assert.equal(await game(),idle,'the game waits');
    await page.keyboard.press('Space');await wait(400);assert.notEqual(await game(),idle,'Space starts the game');up=true;await state('stopped');await rested();

    // The website ships every photo it has, so its pinout never says one is still to be downloaded.
    await page.evaluate(()=>window.deck.configureRobot());await ds.getByRole('button',{name:'Get pinout'}).first().click();await ds.locator('.pin-sheet').waitFor();
    assert.deepEqual((await ds.locator('.pin-note').allTextContents()).filter(t=>/download/i.test(t)),[]);await ds.locator('#page-back').click();await ds.locator('#page-back').click().catch(()=>{});await rested();

    // A configuration made active: the restart it needs is kept until it is sent, however Configure Robot was left.
    sim.configurations.push({name:'practice bot',xml:sim.configurations[0].xml});const restarts=sim.restarts;
    await page.evaluate(()=>window.deck.configureRobot());await ds.locator('.cfg-row',{hasText:'practice bot'}).getByText('Activate').click();await ds.locator('.cfg-row.active',{hasText:'practice bot'}).waitFor();
    await page.click('#robot-setup-tab');await page.waitForFunction(()=>/still needs a restart to use “practice bot”\. Open Drive, then press Back in Configure Robot/.test(document.querySelector('#toast').textContent));
    assert.equal(sim.restarts,restarts);await page.evaluate(()=>window.deck.configureRobot());await wait(800);await ds.locator('#page-back').click();await wait(800);assert.equal(sim.restarts,restarts+1,'Back restarts it');
    await ds.locator('#link-banner.connected').waitFor();await wait(1000);
    await page.evaluate(()=>window.deck.configureRobot());await ds.locator('.cfg-row',{hasText:'competition'}).getByText('Activate').click();await ds.locator('.cfg-row.active',{hasText:'competition'}).waitFor();
    up=false;await state('disconnected');await ds.locator('#page-back').click();assert.match(await toast(),/still needs a restart to use “competition”\. Choose Restart Robot in the three-dot menu once it is connected\./);
    up=true;await state('stopped');await wait(1500);assert.equal(sim.restarts,restarts+1,'never sent by itself');await ds.locator('#ds-more').click();await ds.locator('#menu-restart').click();await wait(1000);assert.equal(sim.restarts,restarts+2);
    await page.evaluate(()=>window.deck.configureRobot());await wait(800);await ds.locator('#page-back').click();await wait(800);assert.equal(sim.restarts,restarts+2,'that restart was the one');
    // Back in the first moments of a lost link, while the screen still says connected: that restart never reached the robot, so it is still owed.
    await page.evaluate(()=>window.deck.configureRobot());await ds.locator('.cfg-row',{hasText:'practice bot'}).getByText('Activate').click();await ds.locator('.cfg-row.active',{hasText:'practice bot'}).waitFor();
    up=false;await wait(150);await ds.locator('#page-back').click();assert.equal(await toast(),'Restarting Robot');await state('disconnected');
    assert.equal(await toast(),'The robot still needs a restart to use “practice bot”. Choose Restart Robot in the three-dot menu once it is connected.');
    up=true;await state('stopped');await wait(1500);assert.equal(sim.restarts,restarts+2,'never sent by itself');
    await page.evaluate(()=>window.deck.configureRobot());await wait(800);await ds.locator('#page-back').click();await wait(800);assert.equal(sim.restarts,restarts+3,'Back restarts it this time');
    await ds.locator('#link-banner.connected').waitFor();await wait(1000);

    // The robot drops off as STOP is pressed.
    await rested();await pick('#teleop-list',TELEOP);await run();up=false;await wait(100);await mouse(1,0);await state('disconnected');
    assert.equal(await toast(),'The robot did not confirm STOP. It stops by itself about 2 seconds after it loses the connection. If it is still moving, switch it off.');

    // Simulate's TeleOp keeps hearing the keyboard after the speed is changed.
    await page.click('#simulate-tab');await page.click('#sim-tab-run');await page.click('[data-practice=teleop]');await page.click('#sim-run');
    const phase=t=>page.waitForFunction(t=>document.querySelector('#sim-practice-phase').textContent===t,t);await phase('TeleOp · Controller 1');
    await page.locator('#sim-speed').focus();await page.selectOption('#sim-speed','2');await wait(500);await phase('TeleOp · Controller 1');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'','the list let go of the focus');await page.click('#sim-stop');
    // Changed during a match's autonomous, it does not hold the TeleOp that follows at rest either.
    await page.click('[data-practice=match]');for(const [id,v] of [['auto',4],['transition',1],['teleop',60]])await page.locator(`#sim-${id}-seconds`).evaluate((e,v)=>{e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}));},v);
    await wait(1000);await page.click('#sim-run');await phase('Autonomous');await page.locator('#sim-speed').focus();await page.selectOption('#sim-speed','1');await phase('TeleOp · Controller 1');await page.click('#sim-stop');
    assert.deepEqual(errors,[]);console.log('web-drive-stop-ui: passed');
  }finally{await browser?.close();server.close();await hub.close();}
})().catch(e=>{console.error(e);process.exit(1);});
