'use strict';
const {openSetupTool}=require('./fixtures/setup-tool.cjs');
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Debug's boxes in the real app on a stubbed robot: each kind of device has the control that fits it, is checked from its own box with its own settings, and STOP or Space stops everything.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/debug-boxes-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms)),SERIAL='24677c4269e7e709';
const soon=async(what,fn)=>{const end=Date.now()+10000;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(60);}throw Error('Not within 10 s: '+what);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="arm" port="0" />
            <goBILDA5202SeriesMotor name="lift" port="1" />
            <ContinuousRotationServo name="spinner" port="0" />
            <Servo name="claw" port="1" />
            <RevBlinkinLedDriver name="strip" port="2" />
            <RevSPARKMini name="spark" port="3" />
            <DigitalDevice name="beam" port="0" />
            <Led name="lamp" port="1" />
            <RevTouchSensor name="home" port="2" />
            <AnalogInput name="pot" port="0" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
            <KauaiLabsNavxMicro name="navx" port="0" bus="3" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
const MAN={deck:'debug',version:1,motors:['arm','lift'],servos:['claw'],crservos:['spinner','spark'],digital:['beam'],touch:['home'],cameras:[],lights:[{n:'lamp',k:'led'},{n:'strip',k:'blinkin'}],analog:[{n:'pot',max:3.3}],i2c:[{n:'imu',k:'imu',h:173,b:0,a:40},{n:'navx',k:'other',h:173,b:3,a:50}],hubs:[{n:'Control Hub',address:173,parent:true}]};
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-debug-boxes-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    await app.evaluate(({ipcMain},{xml,SERIAL})=>{const g=global;g.__sent=[];g.__installs=0;ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{(g.__calls=g.__calls||[]).push(action);const ok=value=>({ok:true,value}),usb={serial:SERIAL,devices:[],addresses:[],at:1};
      if(action==='detect')return ok({usb:{found:true,serial:SERIAL},wifi:{robot:false}});if(action==='usb-status')return ok({found:true,serial:SERIAL});if(action==='usb-recover')return ok(null);
      if(action==='usb-watch')return ok({seq:1,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'+',drop:null,hubUsb:usb});
      if(action==='hub-usb')return ok(usb);if(action==='hub-usb-drops')return ok([]);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
      if(action==='read-usb')return ok({serial:SERIAL,active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
      if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true,imu:'BHI260'}],servoHubs:[]}],others:[]});
      if(action==='debug-send'){g.__sent.push(d.line);const [c,,v]=String(d.line).split('\t');if(c==='S')g.__servoOn=true;if(c==='E')g.__servoOn=v==='1'&&g.__servoOn!==undefined;if(c==='X')g.__servoOn=false;return ok(true);}if(action==='debug-install'){g.__installs++;return ok({opMode:'TorqueDebug-x'});}if(action==='debug-current')return ok({current:true,opMode:'TorqueDebug-x'});
      if(action==='debug-start'||action==='debug-stop'||action==='debug-claim')return ok(true);return {ok:false,error:'not in this test: '+action};});},{xml:XML,SERIAL});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.waitForFunction(()=>document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length===1);await wait(800);
    // Open Debug from Setup’s robot tools.
    await openSetupTool(page,'debug');await page.waitForFunction(()=>state.page==='setup');await soon('the gate opens',()=>page.locator('#rs-debug-gate').isHidden());assert.equal(await page.getAttribute('#rs-tool-debug','data-here'),'','on Debug');
    // A servo row says whether the robot holds it, as Torque Debug's does: on after S, off after E 0 or X.
    const send=m=>app.evaluate(({BrowserWindow},x)=>{if(x.frame?.s?.[0])x.frame.s[0][1]=global.__servoOn?1:0;for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',x);},m),sent=()=>app.evaluate(()=>global.__sent.filter(l=>l!=='P')),clear=()=>app.evaluate(()=>{global.__sent.length=0;});
    const box=name=>page.locator(`#cal-debug [data-port$=":${name}"]`);
    // Over the cable it starts by itself, and there is no Start or Stop: Try again shows only after a start that failed.
    const runState=()=>page.getAttribute('#cal-debug','data-debug-run'),retry=page.locator('#cal-debug-banner [data-banner-retry]');
    await soon('it starts with nothing pressed',async()=>await runState()==='running');assert.equal(await page.locator('[data-debug-start]').count(),0,'no Start live debug');assert.equal(await retry.isVisible(),false);
    // Another op mode started on the robot (the Driver Station's): that is theirs, so it waits, says why, and offers Try again.
    await send({ended:'ended'});await soon('it says why',async()=>/another op mode started/.test(await page.textContent('[data-debug-status]'))&&await retry.isVisible());await wait(3500);assert.notEqual(await runState(),'running','nothing starts it again by itself');
    await retry.click();await soon('Try again starts it',async()=>await runState()==='running'&&!await retry.isVisible());
    // An error on the robot is tried again by itself, with nothing pressed (the first one of a visit says nothing alarming).
    await send({error:'The robot has no Torque Debug op mode yet. Put Torque Debug on the robot first.'});await soon('the first failure only waits, with nothing red',async()=>/Waiting for the robot to be ready/.test(await page.textContent('[data-debug-status]'))&&await page.getAttribute('#cal-debug [data-debug-dot]','class')==='dot');
    await soon('started again by itself',async()=>await runState()==='running');
    // No timeline, and nothing to read first.
    assert.equal(await page.locator('[data-debug-install]').isVisible(),false);assert.equal(await page.locator('[data-debug-tools]').isVisible(),false);assert.equal(await page.locator('[data-debug-gate]').isVisible(),false);
    // Nothing to set before it goes on: the build is one call.
    assert.equal(await page.locator('[data-debug-params],[data-debug-go]').count(),0);
    await soon('running',async()=>await runState()==='running');
    await send({manifest:MAN});await page.waitForSelector('#cal-debug [data-port="motor:arm"]');
    let t=0,run=true,lights=[0,0];(async()=>{while(run){await send({frame:{t:t+=40,loop:6,v:13,m:[[0,0,0,0,0],[0,0,0,0,0]],s:[[NaN,0,0]],c:[0,0],d:[1],touch:[0],l:lights,a:[1.5],i:[{age:10,v:{yaw:1,pitch:2,roll:3,wx:4,wy:5,wz:6}},{age:null,v:null}],on:[1,0],b:[{h:173,swept:true,found:[[40],[],[],[]],a:[1.5,0,0,0]}]}}).catch(()=>{});await wait(40);}})();
    await soon('frames drawn',async()=>/robot clock/.test(await page.textContent('[data-debug-stats]')));
    // ---- the top of the tab, in the order they are used, USB devices under everything, and only the simulated-webcam link below them
    {const order=await page.evaluate(()=>{const at=s=>document.querySelector(s).getBoundingClientRect().top;return ['[data-debug-status]','[data-check-all]','[data-debug-hubs]','#cal-usb'].map(at);});assert.deepEqual(order,[...order].sort((a,b)=>a-b),'start, check, the boxes, then the USB devices card');assert.deepEqual(await page.evaluate(()=>{const last=document.querySelector('#cal-debug').lastElementChild;return [last.id,last.previousElementSibling.dataset.debugUsb];}),['cal-sim-cam','']);assert.equal(await page.locator('[data-check-stop],[data-check-rows]').count(),0,'one stop, and no list of checks');}
    // ---- the battery and STOP follow down the page, and the three are one size and shape
    {const bar=page.locator('.cal-debug-run'),shape=()=>page.evaluate(()=>['[data-port="power:battery"]','[data-check-all]','[data-debug-stopall]'].map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect(),c=getComputedStyle(el);return [Math.round(r.width),Math.round(r.height),c.borderTopLeftRadius];}));const [a,b,c]=await shape();assert.deepEqual(b,a);assert.deepEqual(c,a);
      await page.locator('#cal-debug [data-bus="control:3"]').scrollIntoViewIfNeeded();await wait(150);const top=(await bar.boundingBox()).y;await page.locator('#cal-usb').scrollIntoViewIfNeeded();await wait(150);const still=(await bar.boundingBox()).y;assert.equal(still,top,'it stays');const header=await page.evaluate(()=>document.querySelector('body>header').getBoundingClientRect().bottom);assert.ok(still>=header-1,`under the header: ${still} against ${header}`);assert.ok(await page.evaluate(()=>{const r=document.querySelector('[data-debug-stopall]').getBoundingClientRect(),el=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!el?.closest('[data-debug-stopall]');}),'nothing covers STOP');
      const heads=await page.$$eval('#cal-debug .cal-port-group>h4',l=>l.map(x=>x.textContent));assert.deepEqual(heads,['Motors','Servo ports','Digital','Analog','I2C buses']);await page.locator('#cal-debug [data-debug-status]').scrollIntoViewIfNeeded();}
    // ---- each device has the control that fits it
    const has=async(name,s)=>box(name).locator(s).count();
    for(const name of ['arm','spinner','spark'])assert.equal(await has(name,'.cal-spin input[type=range][data-hold]'),1,name+' spins: a slider');
    assert.equal(await has('claw','.cal-spin'),0,'a positional servo has no slider');assert.equal(await has('claw','[role=slider][data-dial]'),1,'it has a dial');
    for(const name of ['lamp','strip']){assert.equal(await has(name,'[role=switch][data-light]'),1,name+' is a light: a switch');assert.equal(await has(name,'[data-check-one]'),0,'the switch is its check');assert.equal(await has(name,'.cal-spin,[data-dial]'),0);}
    for(const name of ['beam','home','pot']){assert.equal(await has(name,'[data-check-one]'),1,name+' is checked from its box');assert.equal(await has(name,'[data-set]'),0,'with nothing to set');}
    assert.match(await box('spark').innerText(),/REV SPARK Mini/);
    await soon('the IMU reads',async()=>/imu[\s\S]*Connected[\s\S]*Yaw °\s+1\.00[\s\S]*Roll °\s+3\.00[\s\S]*Turn Z °\/s\s+6\.00/.test(await page.locator('#cal-debug [data-bus="control:0"]').innerText()));await soon('the battery reads',async()=>/Battery[\s\S]*13\.00 V/.test(await page.locator('#cal-debug [data-port="power:battery"]').innerText()));assert.match(await box('beam').locator('.cal-lamp').innerText(),/^1 · on$/);assert.match(await box('home').locator('.cal-lamp').innerText(),/^1 · released$/);assert.match(await box('pot').innerText(),/Volts\s+1\.500[\s\S]*Range seen\s+1\.50–1\.50 V[\s\S]*Full range\s+0–3\.30 V/);assert.match(await page.locator('#cal-debug [data-bus="control:3"]').innerText(),/navx[\s\S]*Not answering/);assert.match(await page.locator('#cal-debug [data-bus="control:1"]').innerText(),/Bus 1\s+Nothing configured/);
    // ---- a slider: held it runs, let go it goes back to 0
    {const s=box('arm').locator('[data-hold]'),b=await (await s.scrollIntoViewIfNeeded(),s.boundingBox());await clear();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width*.9,b.y+b.height/2,{steps:3});await wait(250);assert.ok((await sent()).some(l=>/^M\tarm\t0\.[5-9]/.test(l)),'forward');assert.match(await box('arm').locator('.cal-spin output').innerText(),/^[5-9]\d%$/);await page.mouse.up();await soon('sent 0',async()=>(await sent()).at(-1)==='M\tarm\t0');await soon('back at 0',async()=>await s.inputValue()==='0');
      await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width*.1,b.y+b.height/2,{steps:3});await wait(150);assert.ok((await sent()).some(l=>/^M\tarm\t-0\.[5-9]/.test(l)),'reverse');await page.mouse.up();}
    // ---- a dial: it turns, to the angle the pointer is at, and the number goes to one angle
    {const dial=page.locator('[data-dial="claw"]');await dial.scrollIntoViewIfNeeded();assert.equal(await dial.getAttribute('data-unset'),'','nothing told yet');const b=await dial.boundingBox(),cx=b.x+b.width/2,cy=b.y+b.height/2;await clear();await page.mouse.move(cx,cy-b.height*.4);await page.mouse.down();await wait(50);assert.equal(await dial.getAttribute('aria-valuenow'),'135','straight up is the middle of 270°');
      await page.mouse.move(cx+b.width*.4,cy,{steps:3});await page.mouse.up();await wait(80);assert.equal(await dial.getAttribute('aria-valuenow'),'225','a quarter turn on');assert.equal((await sent()).at(-1),'S\tclaw\t0.833');assert.match(await dial.locator('output').innerText(),/^225°$/);assert.match(await dial.locator('.cal-dial-knob').getAttribute('transform'),/^rotate\(90\.0 /,'the knob turned');assert.equal(await box('claw').locator('[data-enable]').isChecked(),true,'it holds there');
      await page.mouse.move(cx,cy+b.height*.4);await page.mouse.down();await wait(50);await page.mouse.up();assert.ok(+await dial.getAttribute('aria-valuenow')===0||+await dial.getAttribute('aria-valuenow')===270,'the gap at the bottom goes to an end');
      await box('claw').locator('[data-servo-deg]').fill('90');await box('claw').locator('[data-servo-deg]').dispatchEvent('change');assert.equal((await sent()).at(-1),'S\tclaw\t0.333');assert.equal(await dial.getAttribute('aria-valuenow'),'90');
      await dial.focus();await page.keyboard.press('ArrowRight');assert.equal(await dial.getAttribute('aria-valuenow'),'91');
      await box('claw').locator('[data-set=range]').selectOption('180');const again=page.locator('[data-dial="claw"]');assert.equal(await again.getAttribute('data-range'),'180');assert.equal(await box('claw').locator('[data-servo-deg]').getAttribute('max'),'180');assert.ok((await box('claw').locator('[data-set=a] option').allTextContents()).includes('180°'));assert.ok(!(await box('claw').locator('[data-set=a] option').allTextContents()).includes('185°'));await box('claw').locator('[data-set=range]').selectOption('270');}
    // ---- a light: on and off
    await box('lamp').locator('[data-light]').scrollIntoViewIfNeeded();await clear();await box('lamp').locator('[data-light]').click();assert.equal((await sent()).at(-1),'G\tlamp\t1');lights=[1,0];await soon('it says on',async()=>await box('lamp').locator('[data-light]').getAttribute('aria-checked')==='true'&&/On/.test(await box('lamp').locator('[data-light]').innerText()));await box('lamp').locator('[data-light]').click();assert.equal((await sent()).at(-1),'G\tlamp\t0');lights=[0,0];
    // ---- each device is checked with its own settings, kept by its name, and answers on its own box
    await box('lift').locator('[data-set=speed]').scrollIntoViewIfNeeded();await box('lift').locator('[data-set=speed]').selectOption('35');assert.equal(await box('arm').locator('[data-set=speed]').inputValue(),'20','the other motor keeps its own');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('torque-debug-devices')).lift.speed),35);
    await box('lift').locator('[data-set=speed]').selectOption('60');assert.match(await box('lift').innerText(),/Not recommended/);assert.doesNotMatch(await box('arm').innerText(),/Not recommended/);await box('lift').locator('[data-set=speed]').selectOption('35');
    await clear();await box('lift').locator('[data-check-one]').click();await soon('forward at its speed',async()=>(await sent()).includes('M\tlift\t0.350'));assert.equal(await box('lift').getAttribute('data-check-state'),'running');assert.match(await box('lift').locator('[data-check-text]').innerText(),/Running forward at 35%/);assert.equal(await box('arm').locator('[data-check-one]').isDisabled(),true,'one at a time');assert.equal(await page.locator('[data-check-all]').isDisabled(),true);
    await soon('backward',async()=>(await sent()).includes('M\tlift\t-0.350'));await soon('it asks on its box',async()=>await box('lift').locator('[data-check-answer]').count()===2);assert.match(await box('lift').locator('[data-check-text]').innerText(),/Did the motor turn/);await box('lift').locator('[data-check-answer=no]').click();await soon('the answer',async()=>await box('lift').getAttribute('data-check-state')==='fail');assert.match(await box('lift').locator('[data-check-text]').innerText(),/It did not turn/);
    await box('claw').locator('[data-set=a]').selectOption('10');await box('claw').locator('[data-set=b]').selectOption('15');assert.match(await box('claw').innerText(),/at least 20° apart/);assert.equal(await box('claw').locator('[data-check-one]').isDisabled(),true,'too close to check');await box('claw').locator('[data-set=b]').selectOption('100');assert.equal(await box('claw').locator('[data-check-one]').isDisabled(),false);
    await clear();await box('claw').locator('[data-check-one]').click();await soon('to its first angle',async()=>(await sent()).some(l=>l==='S\tclaw\t'+(10/270).toFixed(3)));
    // ---- Space stops it, wherever the focus is
    await page.locator('[data-debug-stopall]').focus();await clear();await page.keyboard.press('Space');await soon('stopped',async()=>(await sent()).includes('X'));assert.match(await box('claw').locator('[data-check-text]').innerText(),/Stopped/);
    // An in-flight frame can still report Holding until the first reply after X.
    await page.waitForFunction(()=>!document.querySelector('#cal-debug [data-enable="claw"]').checked,null,{timeout:1000});await wait(1200);{const l=await sent();assert.deepEqual(l.slice(l.indexOf('X'),l.lastIndexOf('X')+1),['X','L\tclaw\t0','X'],'one stop (X, the servo let go for good, X again), and the button under the focus did not press itself as well');}assert.ok(!(await sent()).some(l=>/^S\tclaw/.test(l)),'and the check does not go on');
    // ---- the big button does the same
    await box('arm').locator('[data-check-one]').click();await soon('going',async()=>(await sent()).some(l=>/^M\tarm\t0\.200/.test(l)));await clear();await page.click('[data-debug-stopall]');await soon('stopped',async()=>(await sent()).includes('X'));assert.equal(await box('arm').getAttribute('data-check-state'),'idle');
    // ---- stopped, the buses do not claim to be checking
    // Held off (as a test does), what shows while it is not running.
    run=false;await wait(100);await page.evaluate(()=>{window.deckHoldAuto=true;});await send({ended:'stopped'});await soon('it says to start it',async()=>await page.locator('#cal-debug [data-live="ib:imu"]').innerText()==='Checked once Torque Debug runs');assert.equal(await page.locator('#cal-debug [data-live="ib:navx"]').getAttribute('class'),'rs-pill');assert.equal(await page.locator('#cal-debug [data-live="il:imu"]').isHidden(),true);assert.equal(await page.locator('#cal-debug [data-debug-hubs]').getAttribute('data-idle'),'');assert.equal(await page.locator('[data-debug-stopall]').isDisabled(),true);
    await clear();await page.keyboard.press('Space');await wait(100);assert.deepEqual(await sent(),[],'Space does nothing with nothing running');
    // A late manifest from the stopped run must not restart the checks.
    await send({manifest:MAN});await page.waitForSelector('#cal-debug [data-port="motor:lift"]');assert.equal(await box('lift').locator('[data-set=speed]').inputValue(),'35');assert.equal(await box('claw').locator('[data-set=a]').inputValue(),'10');assert.equal(await page.locator('#cal-debug [data-live="ib:imu"]').innerText(),'Checked once Torque Debug runs','a stopped session ignores its old manifest');
    await page.evaluate(()=>{window.deckHoldAuto=false;});await soon('a fresh Debug session starts',async()=>await runState()==='running');
    await send({manifest:MAN});await soon('the fresh session checks the configured IMU',async()=>await page.locator('#cal-debug [data-live="ib:imu"]').innerText()==='Checking…');
    assert.equal(await box('lift').getAttribute('data-check-state'),'fail','its answer stays');assert.equal(await box('claw').getAttribute('data-check-state'),'idle');assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('torque-debug-checks')).map(([n,c])=>[n,c.state])),[['lift','fail']]);
    assert.deepEqual(errors,[]);console.log('Debug boxes: all passed');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2400));process.exit(1);});
