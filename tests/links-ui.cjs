'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const C=require('../ui/sim-config.js');
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// the links board (Motors to sensors; Robot’s row no longer has an Electronics button, so it is opened by its deep link, as Chassis tuning does), on a stubbed drivetrain-only robot (four motors, the hub's IMU, a beam-break
// sensor and a claw servo with nothing on it): the student says everything is at zero, moves one thing at a time and
// links what followed it, sees a swapped encoder cable against the configuration, says a servo moves no sensor, and links
// the beam to a game piece put in by hand. Mechanisms then starts with the chassis. Electronics needs nothing from
// Simulate: with Simulate unfinished, Calibrate and Electronics still open and only Mechanisms waits. Links are kept.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/links-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms)),SERIAL='24677c4269e7e709';
const soon=async(what,fn,ms=10000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(60);}throw Error(`Not within ${ms/1000} s: ${what}`);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <!-- Deck wiring: {"rightBack":{"encoder":false}} -->
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="leftFront" port="0" />
            <goBILDA5202SeriesMotor name="leftBack" port="1" />
            <goBILDA5202SeriesMotor name="rightFront" port="2" />
            <goBILDA5202SeriesMotor name="rightBack" port="3" />
            <Servo name="claw" port="0" />
            <DigitalDevice name="beam" port="0" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
const MOTORS=['leftFront','leftBack','rightFront','rightBack'];
const MAN={deck:'debug',version:1,motors:MOTORS,servos:['claw'],crservos:[],digital:['beam'],touch:[],cameras:[],lights:[],analog:[],i2c:[{n:'imu',k:'imu',h:173,b:0,a:40}],hubs:[{n:'Control Hub',address:173,parent:true}]};

(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-links-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});let run=true;
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    await app.evaluate(({ipcMain,BrowserWindow},{xml,SERIAL})=>{const g=global;g.__sent=[];ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{const ok=value=>({ok:true,value}),usb={serial:SERIAL,devices:[],addresses:[],at:1};
      if(action==='detect')return ok({usb:{found:true,serial:SERIAL},wifi:{robot:false}});if(action==='usb-status')return ok({found:true,serial:SERIAL});if(action==='usb-recover')return ok(null);
      if(action==='usb-watch')return ok({seq:1,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'+',drop:null,hubUsb:usb});
      if(action==='hub-usb')return ok(usb);if(action==='hub-usb-drops')return ok([]);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
      if(action==='read-usb')return ok({serial:SERIAL,active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
      if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true,imu:'BHI260'}],servoHubs:[]}],others:[]});
      if(action==='send'){g.__files={...(g.__files||{}),...(d.files||{})};return ok({built:true,seconds:9,log:'',errors:[]});}if(action==='onbot-read')return ok(null);
      if(action==='debug-send'){g.__sent.push(d.line);return ok(true);}if(action==='debug-install')return ok({opMode:'TorqueDebug-x'});if(action==='debug-current')return ok({current:true,opMode:'TorqueDebug-x'});
      if(action==='debug-start'){g.__starts=(g.__starts||0)+1;return ok(true);}if(action==='debug-stop'||action==='debug-claim')return ok(true);return {ok:false,error:'not in this test: '+action};});},{xml:XML,SERIAL});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.waitForFunction(()=>document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length===1);await wait(800);
    // Calibrate does not wait for Debug: opened straight away over the cable, it starts Torque Debug by itself, with nothing pressed.
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');
    await soon('Calibrate opens',async()=>await page.locator('#cal-gate').isHidden());await soon('Torque Debug started by Calibrate',async()=>(await app.evaluate(()=>global.__starts||0))>0,20000);
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await soon('the gate opens',()=>page.locator('#rs-debug-gate').isHidden());
    const send=m=>app.evaluate(({BrowserWindow},x)=>{for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',x);},m);
    await soon('live debug starts by itself over the cable',async()=>await page.getAttribute('#cal-debug','data-debug-run')==='running');
    await send({manifest:MAN});await page.waitForSelector('#cal-debug [data-port="motor:leftFront"]');
    // The robot: each motor's power turns its wheel and its encoder counts it, but rightFront's and rightBack's encoder
    // cables are swapped. The left side turning turns the robot right. The claw servo moves nothing anyone reads, and the
    // beam reads LOW while a game piece is in it.
    let wheelsOnStand=false;
    let leftBackWay=1;/* -1 once leftBack is found to be mounted the other way round: its raw power then turns the robot the other way */const pos=[0,0,0,0],pow=[0,0,0,0],resets=[],motorLines=[],servoLines=[],turnLines=[];let t=0,yaw=0,pitch=0,wz=0,beam=1,turning=null,turnNext=null;
    (async()=>{while(run){const lines=await app.evaluate(()=>global.__sent.splice(0)).catch(()=>[]);for(const l of lines){const [c,n,v]=l.split('\t');if(c==='M')motorLines.push(l);if(c==='S'||c==='E')servoLines.push(l);const i=MOTORS.indexOf(n);if(c==='M'&&i>=0)pow[i]=+v;if(c==='R'&&i>=0){pos[i===2?3:i===3?2:i]=0;resets.push(n);}if(c==='X'){pow.fill(0);if(turning)turning.stopped=true;}if(c==='U'){turnLines.push(l);turning={job:n,id:+v,n:0,...turnNext};}}
      // IMU turning in Torque Debug: where it is for a few frames, each power done so far, then its result.
      let tt;if(turning){const x=turning,k=++x.n;tt={job:x.job,id:x.id,state:x.stopped?'stopped':k>=10&&x.problem?'problem: '+x.problem:x.job==='watch'?'Turn it by hand':k<4?'starting':k<8?'50%: round 1 of 3':'done',h:x.job==='watch'?-Math.min(k*3,45):k*3,p:k<8&&x.job!=='watch'?.3:0,fin:x.stopped||(x.job!=='watch'&&k>=10)?1:0,rows:k<6?[]:x.rows||[],result:k>=10&&!x.stopped&&!x.problem?x.result:null};if(tt.fin)turning=null;}
      for(let i=0;i<4;i++){const into=i===2?3:i===3?2:i;pos[into]+=Math.round(pow[i]*40);}
      if(!wheelsOnStand)yaw-=(pow[0]+leftBackWay*pow[1])*1.5;
      yaw+=wz*.04;
      await send({frame:{t:t+=40,loop:6,v:13,m:pos.map((p,i)=>[p,0,pow[i],Math.abs(pow[i]),0,t/40]),s:[[.5,1]],c:[],d:[beam],touch:[],l:[],a:[],i:[{age:10,v:{yaw,pitch,roll:0,wx:0,wy:0,wz}}],on:[1],b:[],...(tt?{tt}:{})}}).catch(()=>{});await wait(40);}})();
    await soon('frames drawn',async()=>/robot clock/.test(await page.textContent('[data-debug-stats]')));

    // Electronics, laid out like Simulate's robot: the chassis, then the configuration's devices as tiles, the picked one on the right.
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');await page.waitForSelector('#cal-links .cal-elec2');
    assert.deepEqual(await page.$$eval('#cal-links [data-elec-pick]',l=>l.map(b=>b.dataset.elecPick)),['@setup','@links','leftFront','leftBack','rightFront','rightBack','claw','beam','imu'],'Setup’s two steps, then the configuration port by port');
    // Setup in two steps: Wheels, then Links, since this robot has a claw and a beam to link beyond its drivetrain. Each heading sensor is under IMUs, by where it is.
    // Each part's pane is one box (a fill and a hairline all round), as wide as what is in it: its right edge is where its widest
    // text or control ends, not the pane's; nothing inside it is a box. -> {box, fill, edge (content right - box inner right), room
    // (pane right - box right), inner: boxes inside}.
    const paneBox=sel=>page.evaluate(sel=>{const b=document.querySelector(sel),cs=getComputedStyle(b),r=b.getBoundingClientRect(),pane=b.closest('.cal-links').getBoundingClientRect();
      const filled=c=>!/rgba\(0, 0, 0, 0\)|transparent/.test(c),all=s=>['Top','Right','Bottom','Left'].every(k=>parseFloat(s['border'+k+'Width'])>0&&s['border'+k+'Style']!=='none');
      let right=0;const walk=n=>{for(const c of n.childNodes){if(c.nodeType===3&&c.textContent.trim()){const g=document.createRange();g.selectNodeContents(c);for(const q of g.getClientRects())right=Math.max(right,q.right);}
        else if(c.nodeType===1&&c.getClientRects().length){if(c.matches('button,select,input,img,svg,canvas,textarea,figure'))right=Math.max(right,c.getBoundingClientRect().right);else walk(c);}}};walk(b);
      const inner=[...b.querySelectorAll('*')].filter(e=>!e.matches('button,select,input,textarea,img,svg,svg *,figure,figure *,label.check *')&&e.getClientRects().length&&all(getComputedStyle(e))&&filled(getComputedStyle(e).backgroundColor)).map(e=>e.className||e.tagName);
      return {box:all(cs)&&filled(cs.backgroundColor),edge:Math.round(right-(r.right-parseFloat(cs.paddingRight)-parseFloat(cs.borderRightWidth))),room:Math.round(pane.right-r.right),inner};},sel);
    const oneBox=async(sel,what,{narrow=true}={})=>{const b=await paneBox(sel);assert.ok(b.box,`${what}: one box`);assert.ok(Math.abs(b.edge)<=4,`${what}: its right edge is where its content ends (${b.edge} px)`);
      if(narrow)assert.ok(b.room>=24,`${what}: not stretched to the pane’s edge (${b.room} px short of it)`);assert.deepEqual(b.inner,[],`${what}: no box inside it`);};
    const tileText=async name=>[(await page.textContent(`[data-elec-pick="${name}"] b`)).trim(),(await page.textContent(`[data-elec-pick="${name}"] small`)).trim()];
    assert.deepEqual(await tileText('@setup'),['Wheels','Mecanum · to do']);assert.deepEqual(await tileText('@links'),['Links','Motors to sensors · to do']);
    assert.deepEqual(await page.$$eval('#cal-links .cal-elec-list>h3',l=>l.map(h=>h.textContent)),['Setup','Motors','Servos','Digital','IMUs']);assert.equal((await tileText('imu'))[0],'Control Hub IMU');
    assert.deepEqual(await tileText('leftFront'),['leftFront','Front left · to do'],'a drive motor says its wheel');assert.deepEqual(await tileText('rightBack'),['rightBack','Back right · no encoder'],'and that Configure says it has no encoder');
    assert.match(await page.textContent('[data-elec-pick="leftFront"]'),/M0/);assert.match(await page.textContent('[data-elec-pick="claw"]'),/S0/);assert.match(await page.textContent('[data-elec-pick="imu"]'),/I2C 0/);
    assert.ok(!/intake|shooter|turret|flywheel|Pinpoint|USB devices/i.test(await page.textContent('#cal-panel-electronics')),'nothing of the simulated robot, and no USB devices');
    assert.equal(await page.locator('#cal-hub-setup').isVisible(),false,'the hub card that fills Simulate is in Mechanisms');assert.equal(await page.locator('#cal-sensors').isVisible(),false,'so are the floor tests');
    // The chassis first: Simulate's drivetrain, each wheel guessed from the names, and Configure's note that rightBack has no encoder.
    assert.equal(await page.getAttribute('[data-elec-pick="@setup"]','aria-pressed'),'true','Wheels comes first');assert.equal((await page.textContent('[data-elec-device="@setup"] h3')).trim(),'Wheels');assert.equal(await page.locator('.cal-board-meter').count(),0,'no count bar');
    assert.equal(await page.inputValue('[data-elec-drive]'),'mecanum');
    assert.deepEqual(await page.locator('[data-elec-drive] option').evaluateAll(options=>options.map(o=>o.value)),Object.keys(C.drives).filter(C.driveOffered));
    // Camera is listed under Setup, to do until a lens is measured; its tile opens Calibrate's Camera tab, and Electronics is a press back.
    // The camera is set up in its own tab only: Electronics lists no Camera tile.
    assert.equal(await page.locator('[data-elec-camera]').count(),0,'no Camera tile in Electronics');assert.equal(await page.locator('#cal-robot-camera').isVisible(),true,'Onboard camera is in Robot’s row');
    await openCalibrationSection(page,'camera');assert.equal(await page.getAttribute('#cal-robot-camera','aria-pressed'),'true');assert.equal(await page.locator('#cal-panel-camera').isVisible(),true);assert.equal(await page.locator('#cal-robot-electronics').count(),0,'Robot’s row has no Electronics button any more');assert.equal(await page.locator('#cal-panel-electronics').isVisible(),false,'so the Camera tab does not show the Electronics board');
    await page.focus('#cal-tab-imucal');await page.keyboard.press('ArrowRight');assert.equal(await page.getAttribute('#cal-tab-fieldcam','aria-selected'),'true');await openCalibrationSection(page,'electronics');assert.equal(await page.locator('#cal-links').isVisible(),true);
    assert.deepEqual(await page.$$eval('[data-elec-field=motor]',l=>l.map(s=>s.value)),['leftFront','rightFront','leftBack','rightBack']);
    const cables=()=>page.$$eval('[data-elec-cable-tick]',l=>l.map(i=>[i.dataset.elecCableTick,i.checked]));
    assert.deepEqual(await page.$$eval('[data-elec-cable-tick]',l=>l.map(i=>[i.dataset.elecCableTick,i.checked,i.getAttribute('aria-label'),i.closest('label').textContent.trim()])),
      [['leftFront',true,'Front left: encoder cable plugged in','Plugged in'],['rightFront',true,'Front right: encoder cable plugged in','Plugged in'],['leftBack',true,'Back left: encoder cable plugged in','Plugged in'],['rightBack',false,'Back right: encoder cable plugged in','Plugged in']],'each encoder cable, as Configure says, as a tick');
    assert.equal(await page.locator('[data-elec-device="@setup"] [data-elec-configure]').count(),0,'the ticks are here: nothing to go to Configure for');
    await oneBox('[data-elec-device="@setup"]','Wheels');assert.equal(await page.locator('.cal-elec-zero').evaluate(z=>!z.closest('[data-elec-device]')),true,'the zero bar is above it, not in it');assert.equal(await page.locator('[data-elec-chassis-use]').count(),0,'nothing to press to use the guess');
    assert.doesNotMatch(await page.textContent('[data-elec-device="@setup"]'),/That makes|Ctrl\+Z/);
    // The guess goes on the board by itself, as planned links to be checked at the end: nothing to press.
    const pick=name=>page.click(`[data-elec-pick="${name}"]`);
    // Links leads with what to do; the keys are a quiet line after the board.
    await pick('@links');assert.equal((await page.textContent('[data-elec-device="@links"] .cal-board-card>p.hint')).trim(),'Tap a motor or servo on the left, then tap each reading on the right that it moves.');
    assert.equal(await page.locator('[data-elec-device="@links"] .cal-hub-head small').count(),0);assert.equal((await page.textContent('[data-elec-device="@links"] [data-elec-keys]')).trim(),'Ctrl+Z undoes, Ctrl+Shift+Z redoes, and Esc lets go.');
    assert.ok(await page.evaluate(()=>{const k=document.querySelector('[data-elec-keys]'),b=document.querySelector('[data-board]');return !!(b.compareDocumentPosition(k)&Node.DOCUMENT_POSITION_FOLLOWING);}),'after the board');
    await oneBox('[data-elec-device="@links"]','Links');
    await soon('three planned lines on the board, with nothing pressed',async()=>await page.locator('#cal-links svg .cal-board-line.planned').count()===3);await pick('@setup');
    const simName=key=>page.evaluate(k=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices[k]?.name,key),savedLinks=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.links);
    await soon('Simulate has the names',async()=>(await simName('backRight'))==='rightBack');
    // A wheel set to "Not on this robot": Simulate drops its name, and the motor's own encoder link, only planned, goes. Ctrl+Z puts
    // both back, Ctrl+Shift+Z takes both away again, so Calibrate and Simulate always agree.
    await page.selectOption('[data-elec-slot="frontRight"][data-elec-field="motor"]','');
    await soon('Simulate drops it',async()=>(await simName('frontRight'))===undefined);assert.ok(!(await savedLinks()).some(l=>l.effect.key==='m:rightFront:pos'),'its planned link goes with it');
    await page.locator('body').click({position:{x:5,y:5}});await page.keyboard.press('Control+z');
    await soon('undone in Simulate too',async()=>(await simName('frontRight'))==='rightFront');assert.ok((await savedLinks()).some(l=>l.effect.key==='m:rightFront:pos'&&l.planned));
    await page.keyboard.press('Control+Shift+z');await soon('redone in Simulate too',async()=>(await simName('frontRight'))===undefined);
    await page.keyboard.press('Control+z');await soon('and back',async()=>(await simName('frontRight'))==='rightFront');assert.equal(await page.inputValue('[data-elec-slot="frontRight"][data-elec-field="motor"]'),'rightFront');
    // The encoder cable is one answer, in every tab. rightBack's robot note says it has none; ticked here, it is plugged in, after a
    // repaint too, its tile and its own encoder's planned link follow at once, and Setup → Configure has it ticked as a change to save.
    const tick=name=>page.locator(`[data-elec-cable-tick="${name}"]`),cfg='#rs-step-configure';
    await tick('rightBack').check();await soon('kept ticked',async()=>(await cables()).every(([,on])=>on));
    assert.deepEqual(await tileText('rightBack'),['rightBack','Back right · to do'],'its tile no longer says no encoder');assert.ok((await savedLinks()).some(l=>l.effect.key==='m:rightBack:pos'&&l.planned),'its own encoder is planned');
    await pick('leftFront');await pick('@setup');assert.equal(await tick('rightBack').isChecked(),true,'after a repaint');
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.electronics.cables),{robot:{rightBack:true}},'kept with the setup, for this configuration');
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.click('#setup-view .setup-flow [data-flow="configure"]');
    await page.click(`${cfg} [data-ce-hub="0"]`);await page.click(`${cfg} [data-ce-family="motor"]`);
    assert.equal(await page.isChecked(`${cfg} [data-ce-encoder="3"]`),true,'Configure has it ticked');assert.equal(await page.getAttribute(`${cfg} [data-ce-save]`,'data-draft'),'1','as a change to save there');
    await page.screenshot({path:path.join(root,'test-results/links-cable-configure.png')}).catch(()=>{});
    // Unticked in Configure: Calibrate's Wheels and its tile say no encoder, and the planned link goes.
    await page.uncheck(`${cfg} [data-ce-encoder="3"]`);
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');await pick('@setup');
    assert.equal(await tick('rightBack').isChecked(),false,'Calibrate follows Configure');assert.deepEqual(await tileText('rightBack'),['rightBack','Back right · no encoder']);
    await soon('its planned link goes',async()=>!(await savedLinks()).some(l=>l.effect.key==='m:rightBack:pos'));
    // Setup's own wiring follows the same answer: rightBack's cable unticked in Configure takes its encoder off in Setup too.
    {const ticked=await page.evaluate(()=>(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.wiring?.sensors||[]).filter(s=>s.model==='motor-encoder').map(s=>s.for).sort());assert.deepEqual(ticked,['robot.backLeft','robot.frontLeft','robot.frontRight'],'Setup has an encoder on every wheel but rightBack’s');
      // Configure's encoder cable tick is the one answer: no second opinion from Setup, and rightBack's says None.
      assert.equal(await page.locator('[data-elec-sim-encoder]').count(),0);assert.doesNotMatch(await page.textContent('[data-elec-device="@setup"]'),/Built-in port|Setup: no encoder/);}
    // Live readings are on, so Electronics zeroed every motor's encoder by itself, once, with nothing pressed: Move it works straight away.
    await soon('every encoder zeroed by itself',async()=>resets.length===4);assert.deepEqual([...resets].sort(),[...MOTORS].sort());
    assert.match((await page.textContent('[data-elec-zero-said]')).trim(),/^Zeroed at \d{1,2}:\d{2}\s?[AP]M\.$/);assert.equal((await page.textContent('[data-elec-zero]')).trim(),'Zero again');assert.equal(await page.getAttribute('[data-elec-zero]','class'),'secondary');
    assert.doesNotMatch(await page.textContent('#cal-links'),/Zero the encoders/);
    const moveIt=async()=>{await page.click('[data-elec-go]');await page.waitForSelector('.cal-seen[data-seen]');};
    const seenRow=key=>page.locator(`[data-seen-key="${key}"]`);
    // leftFront positive at the speed the student picks: its own encoder checks itself off; the IMU's heading is linked with a tap.
    assert.equal((await page.textContent('[data-elec-next="leftFront"]')).trim(),'Check leftFront');await page.click('[data-elec-next="leftFront"]');assert.equal(await page.getAttribute('[data-elec-pick="leftFront"]','aria-pressed'),'true','the Wheels step goes to the first wheel to do');
    assert.equal((await page.textContent('[data-elec-device="leftFront"] .cal-hub-head small')).trim(),'Front left wheel · Control Hub · port 0');assert.equal(await page.locator('[data-elec-device="leftFront"] .robot-photo').count(),1,'the robot from behind');
    assert.doesNotMatch(await page.textContent('[data-elec-device="leftFront"]'),/Encoder cable|Which way it turns|Press Move it/);
    // The robot photo, ringed at that wheel, is bigger than a thumbnail on a laptop.
    assert.ok((await page.locator('[data-elec-device="leftFront"] .robot-photo img').boundingBox()).width>=240,'the photo is at least 240 px wide at 1280×800');
    await page.screenshot({path:path.join(root,'test-results/links-motor-1280x800.png')}).catch(()=>{});
    await oneBox('[data-elec-device="leftFront"]','A motor');
    // On a 1024×600 screen, Move it, what the encoder did and the question are all in view after a move, with nothing scrolled.
    await page.setViewportSize({width:1024,height:600});
    await page.selectOption('[data-elec-set=speed]','60');await page.selectOption('[data-elec-set=secs]','0.3');await moveIt();
    // The banner that says Space stops the robot goes a moment after the move, and the question is read then.
    await page.waitForSelector('#run-banner',{state:'hidden'});
    {const off=await page.evaluate(()=>['[data-elec-go]','[data-elec-enc-said]','[data-elec-dir-ask]'].filter(sel=>{const r=document.querySelector(sel).getBoundingClientRect();return !(r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth);}));
      await page.screenshot({path:path.join(root,'test-results/links-motor-1024x600.png')}).catch(()=>{});
      assert.deepEqual(off,[],'in view at 1024×600');await oneBox('[data-elec-device="leftFront"]','A motor after a move at 1024×600',{narrow:false});
      assert.equal(await page.locator('[data-elec-device="leftFront"]').evaluate(b=>['[data-elec-go]','[data-elec-enc-said]','[data-elec-dir-ask]'].every(s=>b.contains(document.querySelector(s)))),true,'its controls, encoder line and question are in its box');assert.equal(await page.evaluate(()=>document.querySelector('#cal-links .cal-elec-main>.cal-links').scrollTop),0);await page.setViewportSize({width:1280,height:800});}
    assert.ok(motorLines.includes('M\tleftFront\t0.600'),'the burst at the picked speed');
    assert.match((await page.textContent('[data-elec-enc-said]')).trim(),/^Its encoder counted up \d+\.$/,'its own encoder checks itself off');assert.equal(await seenRow('m:leftFront:pos').count(),0,'and is not listed again');
    assert.match(await page.textContent('[data-elec-dir-ask]'),/^Did the front left wheel roll forward\?YesNo$/);assert.match(await seenRow('i:imu:yaw').innerText(),/turns right/);
    await seenRow('i:imu:yaw').locator('[data-seen-link]').click();assert.match(await seenRow('i:imu:yaw').innerText(),/Linked/);
    assert.deepEqual(await tileText('leftFront'),['leftFront','Front left · to do'],'to do until which way it rolled is answered');
    // Its settings are its own, and kept: leftFront still says 60%.
    await pick('rightFront');assert.equal(await page.inputValue('[data-elec-set=speed]'),'50');await pick('leftFront');assert.equal(await page.inputValue('[data-elec-set=speed]'),'60');
    // A motor has no Direction to pick: it always moves on positive power, with only its Speed and Burst to set.
    // rightFront: another port's encoder counts, which the configuration does not have on it; its planned link stays planned.
    await pick('rightFront');assert.equal(await page.locator('[data-elec-set=dir]').count(),0,'no Direction on a motor');assert.deepEqual(await page.$$eval('[data-elec-device="rightFront"] [data-elec-set]',l=>l.map(x=>x.dataset.elecSet)),['speed','secs']);await moveIt();assert.ok(motorLines.includes('M\trightFront\t0.500'));
    assert.match(await seenRow('m:rightBack:pos').innerText(),/counts up/);assert.equal((await page.textContent('[data-elec-enc-said]')).trim(),'Its encoder did not count, but rightBack’s did, so the encoder cables may be swapped. Check the ports in Setup → Configure.');
    assert.ok((await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.links)).find(l=>l.effect.key==='m:rightFront:pos').planned,'its own encoder’s link stays planned');
    await pick('leftBack');await moveIt();assert.match(await page.textContent('[data-elec-enc-said]'),/^Its encoder counted up/);
    // rightBack: Configure says no encoder, so it only has to turn.
    await pick('rightBack');assert.equal(await page.locator('[data-elec-spins]').count(),0,'It turned comes after a move');await moveIt();assert.equal((await page.textContent('[data-elec-enc-said]')).trim(),'Its encoder cable is not plugged in.');
    await page.click('[data-elec-spins]');assert.equal(await page.locator('[data-elec-spins]').count(),0);assert.deepEqual(await tileText('rightBack'),['rightBack','Back right · no encoder'],'still to say which way it rolled');
    // The claw: a servo is enabled first (it goes to From and holds), then moved; it moves nothing, so it has no sensor.
    await pick('claw');assert.equal(await page.locator('[data-elec-go]').isDisabled(),true,'enable it first');
    await page.check('[data-elec-enable]');await soon('enabled at From',async()=>servoLines.includes('S\tclaw\t0.200'));await moveIt();assert.ok(servoLines.includes('S\tclaw\t0.800'),'moved to To');
    assert.match(await page.textContent('[data-seen]'),/Nothing changed when claw moves toward 1/);await page.click('[data-seen-none]');
    // The beam: nothing turns it; a game piece put in by hand.
    await pick('beam');await page.click('[data-elec-piece]');await page.waitForSelector('[data-elec-ready="1"]');
    beam=0;await page.waitForSelector('[data-seen-key="d:beam"]');assert.match(await seenRow('d:beam').innerText(),/goes LOW/);await seenRow('d:beam').locator('[data-seen-link]').click();beam=1;
    assert.deepEqual(await tileText('claw'),['✓ claw','Servo']);assert.deepEqual(await tileText('beam'),['✓ beam','Digital']);assert.match(await page.textContent('[data-elec-pick="rightFront"]'),/to do/);
    assert.match(await page.textContent('#cal-links .cal-elec-listhead'),/2 of 7 done/,'the claw and the beam: the IMU waits for its left turn, though leftFront moved its heading');
    assert.equal((await page.textContent('[data-elec-device="beam"] [data-elec-next]')).trim(),'Check leftFront','it names what is next');
    await page.click('[data-elec-next]');assert.equal(await page.getAttribute('[data-elec-pick="leftFront"]','aria-pressed'),'true','Next to do');
    // A check can be skipped (it counts as done) and taken back.
    await page.click('[data-elec-skip="on"]');assert.match(await page.textContent('#cal-links .cal-elec-listhead'),/3 of 7 done/);assert.deepEqual(await tileText('leftFront'),['leftFront','Front left · skipped']);
    await page.click('[data-elec-skip="off"]');assert.match(await page.textContent('#cal-links .cal-elec-listhead'),/2 of 7 done/);
    // The IMU: nothing turns it by itself, so the student turns the robot to its left once, in a pop-up. Here the pop-up is only
    // looked at and closed: the turn is made later, when IMU tuning's Run test asks for it, and comes back here as the same record.
    await pick('imu');await oneBox('[data-elec-device="imu"]','An IMU');assert.equal((await page.textContent('[data-elec-device="imu"] .cal-hub-head h3')).trim(),'Control Hub IMU');assert.equal((await page.textContent('[data-elec-device="imu"] .cal-hub-head small')).trim(),'imu · I2C 0');
    // Setup has this robot turning by a Pinpoint its configuration does not have: the full-size block right above the IMU's box says so, by what it is.
    assert.equal((await page.textContent('.cal-wait[data-elec-left-by]:has(+ [data-elec-device="imu"])')).trim(),'The robot turns by the Pinpoint, which the robot’s configuration doesn’t have.');assert.equal(await page.locator('[data-elec-device="imu"] [data-elec-left]').count(),1);
    await page.click('[data-elec-left]');await page.waitForSelector('dialog.cal-left-dialog[open]');
    assert.equal((await page.textContent('dialog.cal-left-dialog p')).trim(),'Stand behind the robot and turn it to its left by hand, about a quarter turn, then press Done.');assert.equal((await page.textContent('#cal-left-title')).trim(),'Turn the robot to its left');
    await page.click('dialog.cal-left-dialog [data-left=done]');assert.match(await page.textContent('dialog.cal-left-dialog [data-left-said]'),/hardly changed|No reading/,'Done before turning it keeps the pop-up open');
    await page.keyboard.press('Escape');await soon('Esc closes it',async()=>await page.locator('dialog.cal-left-dialog').count()===0);
    assert.equal((await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.electronics.left||[])).length,0,'nothing kept');assert.doesNotMatch(await page.textContent('[data-elec-pick="imu"]'),/✓/);await pick('rightFront');
    // The board is in Setup: a line for each link; tap a cause, then what it moves, to add one; tap again to take it away.
    await pick('@links');
    const lines=()=>page.locator('#cal-links svg .cal-board-line').count();assert.equal(await lines(),5);assert.equal(await page.locator('#cal-links svg .cal-board-line.pass').count(),4);
    await page.click('[data-board-cause="leftBack"]');await page.click('[data-board-effect="i:imu:yaw"]');assert.equal(await lines(),6);
    // Ctrl+Z undoes it, Ctrl+Shift+Z puts it back, and it is saved each time.
    const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.links.length);
    await page.locator('body').click({position:{x:5,y:5}});await page.keyboard.press('Control+z');await soon('undone',async()=>await lines()===5);assert.equal(await saved(),5);
    await page.keyboard.press('Control+Shift+z');await soon('redone',async()=>await lines()===6);assert.equal(await saved(),6);
    await page.click('[data-board-effect="i:imu:yaw"]');assert.equal(await lines(),5,'tapped again: gone');
    // Esc lets go of what is picked on the board.
    await page.keyboard.press('Escape');assert.equal(await page.locator('[data-board-effect]:not([disabled])').count(),0,'Esc lets go');
    // rightFront's encoder is in the wrong port: take its planned line away.
    await page.click('[data-board-cause="rightFront"]');await page.click('[data-board-effect="m:rightFront:pos"]');await page.keyboard.press('Escape');assert.equal(await lines(),4);
    // A link checks again from its device: the beam waits for a game piece.
    const linkOf=text=>page.locator('#cal-links .cal-link',{hasText:text});
    await pick('beam');await linkOf('beam · digital').locator('[data-link-check]').click();await page.waitForSelector('[data-elec-ready="1"]');beam=0;await soon('beam checked',async()=>/Works/.test(await linkOf('beam · digital').locator('.cal-link-head').innerText()));beam=1;
    // A wheel's own encoder is not listed with its motor (Links shows it): moving the motor again checks it again.
    await pick('leftBack');assert.equal(await linkOf('leftBack · encoder').count(),0);await moveIt();assert.match(await page.textContent('[data-elec-enc-said]'),/^Its encoder counted up/);
    await page.screenshot({path:path.join(root,'test-results/links-ui.png'),fullPage:true}).catch(()=>{});

    // Mechanisms starts with the chassis Setup describes. Setup's kit senses position with a Pinpoint, which this robot's
    // configuration lacks, and one of its drive motors has no encoder (Electronics saw it turn with nothing counting).
    // Calibrate says so and changes nothing. Delete the uninstalled Pinpoint in Setup to use the hub and remaining drive hardware.
    await openCalibrationSection(page,'mechanisms',{all:true});await page.waitForSelector('#cal-chassis .cal-chassis',{state:'attached'});
    // The list is Electronics' list: the Control Hub, the chassis' steps, then the mechanisms; one shows at a time.
    await page.click('[data-mech-pick=hub]');assert.equal(await page.locator('#cal-hub-setup').isVisible(),true,'the hub card is here');assert.equal(await page.locator('#cal-chassis').isVisible(),false,'one part at a time');
    await page.click('[data-mech-pick="chassis-1"]');assert.equal(await page.locator('#cal-hub-setup').isVisible(),false);
    const sensing=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).sensors.localization);
    assert.equal(await sensing(),'fused','Calibrate leaves Setup’s Pinpoint as it is');assert.match(await page.textContent('#cal-chassis'),/Pinpoint: Setup calls it pinpoint, but the hub has nothing by that name/);
    await page.click('#cal-chassis [data-chassis=to-sim]');await page.waitForFunction(()=>state.page==='setup');
    await page.click('[data-garage="chassis:pinpoint"]',{button:'right'});await page.click('#mech-tile-menu [data-tile-act=delete]');
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    await openCalibrationSection(page,'electronics');await pick('@setup');
    assert.deepEqual(await cables(),[['leftFront',true],['rightFront',true],['leftBack',true],['rightBack',false]],'Removing odometry preserves encoder wiring');
    await openCalibrationSection(page,'mechanisms',{all:true});await page.click('[data-mech-pick="chassis-1"]');
    assert.equal(await sensing(),'gyro','no Pinpoint in the configuration and a drive motor with no encoder: motors only');assert.doesNotMatch(await page.textContent('#cal-chassis'),/the hub has nothing by that name/);
    // A mecanum on motors only: nothing Electronics already checked is asked again, and plain motors have nothing to
    // calibrate. Its wheels are checked to roll forward, and it is good to use.
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('[data-mech-pick^=chassis]')].map(b=>b.querySelector('b').textContent.replace('✓','').trim())),['All wheels together','IMU tuning','Use it in your code','Drive it']);
    await page.click('[data-mech-pick="chassis-1"]');
    // Each motor by itself is Electronics' check: until every wheel's motor has been moved there and said to roll forward or backwards, nothing moves here.
    assert.match(await page.textContent('[data-chassis-step="1"]'),/Not checked yet: Front left \(leftFront\), Front right \(rightFront\), Back left \(leftBack\), Back right \(rightBack\)/);assert.equal(await page.locator('[data-chassis=move-go]').count(),0);
    await page.click('[data-chassis-step="1"] [data-chassis=to-elec]');await page.waitForSelector('#cal-links .cal-elec2',{state:'visible'});
    // Left unset, a left-side drive motor of a mecanum counts as reversed (the SDK default the generated code uses). Electronics moves the motor as it is and takes the answer as seen.
    const way=async(name,answer)=>{await pick(name);await moveIt();await page.waitForSelector('[data-elec-dir-ask]');assert.match(await page.textContent('[data-elec-dir-ask]'),new RegExp(`^Did the ${{leftFront:'front left',rightFront:'front right',leftBack:'back left',rightBack:'back right'}[name]} wheel roll forward\\?`));await page.click(`[data-elec-dir=${answer}]`);await page.waitForSelector('[data-elec-dir-kept]');};
    await way('leftFront','yes');await way('rightFront','yes');await way('leftBack','no');leftBackWay=-1;assert.equal((await page.textContent('[data-elec-device="leftBack"] [data-elec-dir-kept]')).trim(),'✓ Torque runs this motor reversed, so the wheel rolls forward.');
    // Answered backwards, Torque flips it there and then: Move it again, its control still on Positive, sends the opposite power,
    // so the wheel rolls forward, and Yes keeps it reversed in Setup.
    motorLines.length=0;await way('leftBack','yes');assert.ok(motorLines.some(l=>/^M\tleftBack\t-0\.[1-9]/.test(l))&&!motorLines.some(l=>/^M\tleftBack\t0\.[1-9]/.test(l)),'Positive is forward now: the motor got the opposite power');await pick('leftBack');assert.equal(await page.locator('[data-elec-set=dir]').count(),0,'still no Direction to set: the answer did the flip');
    assert.ok(await page.evaluate(()=>{const a=document.querySelector('[data-elec-dir-kept]'),b=document.querySelector('#cal-links h4.cal-group-title');return !!a;}));await way('rightBack','yes');
    assert.equal((await page.textContent('[data-elec-dir-kept]')).trim(),'✓ The wheel rolls forward.');assert.equal(await page.locator('[data-elec-dir-ask]').count(),0,'the question goes once answered');
    assert.deepEqual(await tileText('leftBack'),['✓ leftBack','Back left']);assert.deepEqual(await tileText('leftFront'),['✓ leftFront','Front left']);assert.deepEqual(await tileText('rightBack'),['✓ rightBack','Back right'],'its answer says it turned');
    await pick('leftBack');assert.equal((await page.textContent('[data-elec-dir-kept]')).trim(),'✓ Torque runs this motor reversed, so the wheel rolls forward.');
    await pick('@setup');assert.equal((await page.textContent('[data-elec-next="rightFront"]')).trim(),'Check rightFront','rightFront’s own encoder never counted');assert.deepEqual(await tileText('@setup'),['Wheels','Mecanum · to do']);
    {const d=await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return {dev:p.robot.devices,pods:p.calibration.chassis.pods};});
      assert.equal(d.dev.backLeft.reversed,true,'rolled backwards on positive power: reversed in Setup');assert.equal(d.dev.frontLeft.reversed,false);assert.deepEqual(Object.keys(d.pods).sort(),['backLeft','backRight','frontLeft','frontRight']);assert.ok(Object.values(d.pods).every(x=>x.drive===true),'Mechanisms takes each wheel as checked');}
    // Mechanisms: the chassis as one. All the wheels are driven four ways and the student says whether each did what is written.
    await openCalibrationSection(page,'mechanisms',{all:true});await page.click('[data-mech-pick="chassis-1"]');await page.waitForSelector('[data-chassis=move-go]');
    assert.deepEqual(await page.$$eval('[data-move-check] > b',l=>l.map(b=>b.textContent.trim())),['Drive forward','Drive backward','Slide left','Slide right']);assert.match(await page.textContent('[data-move-check=forward]'),/Every wheel rolls forward/);assert.match(await page.textContent('[data-move-check=left]'),/Front left leftFront rolls backward/);
    const drive=async(id,answer)=>{motorLines.length=0;await page.click(`[data-chassis=move-go][data-move=${id}]`);await page.waitForSelector(`[data-chassis=move-${answer}][data-move=${id}]`,{timeout:8000});await page.click(`[data-chassis=move-${answer}][data-move=${id}]`);};
    await drive('forward','yes');assert.ok(motorLines.some(l=>/^M\tleftBack\t-0\.30$/.test(l))&&motorLines.some(l=>/^M\tleftFront\t0\.30$/.test(l)),'every wheel at a third of its power, a reversed motor the other way');
    await drive('back','yes');await drive('left','no');assert.match(await page.textContent('[data-chassis-step="1"]'),/check that motor again in Electronics/);assert.equal(await page.locator('[data-chassis-step="1"]').getAttribute('data-state'),'todo','not done until all four are seen');
    await drive('left','yes');assert.ok(motorLines.some(l=>/^M\tleftFront\t-0\.30$/.test(l))&&motorLines.some(l=>/^M\trightBack\t-0\.30$/.test(l)),'sliding left: front left and back right backward');await drive('right','yes');
    await soon('the wheels are checked together',async()=>/✓/.test(await page.textContent('[data-mech-pick="chassis-1"]')));
    // IMU tuning, required, after the wheels: it runs in Torque Debug, the live readings already running, so nothing is sent to the robot. It starts at
    // its Turn power and goes up 5% at a time to 100%; the highest power that lands is kept. The robot in this test reports 80, 85 and 90% landing,
    // 95 and 100% swinging past.
    assert.doesNotMatch(await page.textContent('#cal-chassis .cal-chassis>.cal-hub-head'),/Good to use|Calibrated/,'not good to use until the IMU is tuned');
    await page.click('[data-mech-pick="chassis-2"]');const imu='[data-chassis-step="2"]';
    // The pane in both themes, to look at: test-results/imu-tuning-<when>-<theme>.png.
    const imuShots=async when=>{for(const t of ['light','dark']){await page.evaluate(x=>{document.documentElement.dataset.theme=x;},t);await page.locator('#cal-mech-pane').screenshot({path:path.join(root,`test-results/imu-tuning-${when}-${t}.png`)}).catch(()=>{});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});};
    await imuShots('rest');
    // At rest: its name and Required, the turn ends within and Turn power side by side, Run test. Nothing else.
    assert.equal((await page.textContent(`${imu} h4`)).trim(),'IMU tuning');assert.equal((await page.textContent(`${imu} [data-chassis-required]`)).trim(),'Required');
    assert.deepEqual(await page.$$eval(`${imu} .cal-field label`,l=>l.map(x=>x.textContent.trim())),['The turn ends within','Turn power']);
    assert.deepEqual(await page.$$eval(`${imu} [data-chassis-turn-most] option`,l=>l.map(o=>[o.textContent,o.selected])),[['100%',true],['80%',false]],'before a test has finished: 100% or 80%');
    assert.doesNotMatch(await page.textContent(imu),/Required\.|full power|Now: up to|Check it|Not tuned yet|quarter turns/);assert.equal(await page.locator(`${imu} table, [data-chassis=tune-check]`).count(),0);
    assert.equal(await page.locator(`${imu} [data-chassis-heading], ${imu} [data-chassis=nudge], ${imu} [data-chassis=live]`).count(),0);
    assert.equal((await page.textContent('[data-chassis=tune-tune]')).trim(),'Run test');
    const rnd=(power,seconds,ok,worst=1.1,over=2)=>({power,rate:200,coast:12,slowFrom:80,brake:.0017,worst,over,seconds,ok});
    const tuned=(backwards,rounds)=>{turnNext={rows:rounds.map(r=>`${Math.round(r.power*100)}% ${r.ok?'good':'no'}`),result:JSON.stringify({v:2,mode:'standard',backwards,least:.07,tolerance:3,repeats:3,readMs:7.2,problem:'',rounds})};};
    const climb=[rnd(.8,1.5,true),rnd(.85,1.45,true),rnd(.9,1.4,true),rnd(.95,1.3,false,4.2,14),rnd(1,1.2,false,6.1,19)];tuned(true,climb);
    const devsBefore=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices);
    // No left turn yet: the step says so and names Electronics, and Run test asks for it in the same pop-up first. This hub counts the
    // turn down on its Z axis while Setup has its logo facing Top, so Setup has it upside down. Then the tuning starts by itself.
    // One line points to Calibrate → Robot → Chassis tuning for every motor's direction, not only which way is left.
    assert.equal((await page.textContent('[data-chassis-imucal]')).trim(),'To check all four motors and tune the chassis together, open Chassis tuning.');
    assert.equal((await page.textContent('[data-chassis-left]')).trim(),'Torque doesn’t know which way is left on this robot yet. Run test first turns the robot to its left by itself and reads the IMU, so put it on the floor with room to turn. If that turn is unclear, Torque asks you to turn it by hand. You can also turn it by hand in Calibrate → Robot → Electronics → imu.');
    wheelsOnStand=true; // The wheels spin without turning the hub. Exercise the turn-by-hand fallback.
    await page.selectOption('[data-chassis-turn-want]','3');await page.selectOption('[data-chassis-turn-most]','0.8');await page.click('[data-chassis=tune-tune]');
    await page.waitForSelector('dialog.cal-left-dialog[open]');assert.equal(turnLines.length,0,'nothing sent to the robot before the turn');
    wz=-60;await soon('it was turned',async()=>+(await page.textContent('[data-left-turned]'))>=45,15000);wz=0;await page.locator('dialog.cal-left-dialog').screenshot({path:path.join(root,'test-results/left-turn-ui.png')}).catch(()=>{});
    await page.keyboard.press('Enter');await soon('the pop-up closes',async()=>await page.locator('dialog.cal-left-dialog').count()===0);
    await soon('the tuning line went',async()=>turnLines.length>=1);
    {const l=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.electronics.left);assert.deepEqual(l.map(x=>[x.name,x.kind,x.axis,x.sign,x.where,x.mount?.logo,x.mount?.usb]),[['imu','hub','Z',-1,'Control Hub','up','backward']],'kept in one place, with Setup’s facing');}
    // While it runs: what it is doing, and Stop; the choices wait.
    await soon('it says where it is',async()=>/50%: round 1 of 3/.test(await page.textContent(imu)));assert.equal(await page.locator(`${imu} [data-chassis=tune-stop]`).count(),1);assert.equal(await page.locator(`${imu} [data-chassis-turn-most]`).isDisabled(),true);
    await imuShots('running');
    await soon('the tuning finishes and says what it kept',async()=>(await page.textContent(`${imu} [data-chassis-imu-result]`).catch(()=>''))==='It kept 90% turn power and stopped within 1.1° of each target.',20000);
    assert.equal(turnLines.length,1);assert.match(turnLines[0],/^U\ttune\t\d+\t3\t[^\t]+\t[^\t]+\t[^\t]+\t[^\t]+\t[^\t]+\timu:imu\tL:UP:BACKWARD\t-1\tleftFront\t-?1\trightFront\t-?1\tleftBack\t-?1\trightBack\t-?1\t0\.8$/,'one line to Torque Debug, by the heading the left turn found, starting at 80%: '+turnLines[0]);
    assert.equal(await app.evaluate(()=>Object.keys(global.__files||{}).filter(f=>/Imu|Tune/i.test(f)).length),0,'nothing sent to the robot');
    {const p=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2'))),t=p.calibration.chassis.turnTune;assert.equal(t.standard.top,.9,'the highest power that landed');assert.equal(t.standard.done,3);assert.equal(t.standard.rounds.length,5);assert.equal(!!t.backwards,false);assert.equal(p.robot.odometry?.imu?.reversed,true,'Setup’s copy, written from the left turn');
      assert.equal(p.calibration.chassis.turnMost,.8,'its Turn power is kept');
      // It found a turn to the left counted backwards, after the IMU was known right: Torque says what it saw and what may cause it, and
      // changes nothing in Setup until the team presses the swap.
      assert.deepEqual(p.robot.devices,devsBefore,'Setup untouched');assert.match(await page.textContent('[data-chassis-right]'),/Asked to turn left, the robot turned right\. The left and right drive motors may be swapped in Setup → Configure, the turn by hand in Calibrate → Robot → Electronics may have gone to the right, or the hub may have been turned round on the robot since then\./);}
    // A test has finished: Turn power now goes from 50% to 100%, and keeps 80%.
    assert.deepEqual(await page.$$eval(`${imu} [data-chassis-turn-most] option`,l=>l.map(o=>o.textContent)),['100%','95%','90%','85%','80%','75%','70%','65%','60%','55%','50%']);assert.equal(await page.inputValue(`${imu} [data-chassis-turn-most]`),'0.8');
    await page.click('[data-chassis=swap-sides]');
    await soon('swapped when asked',async()=>(await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices)).frontLeft.name===devsBefore.frontRight.name);
    assert.match(await page.textContent('[data-chassis-imu-said]'),/^Torque swapped .* in Setup → Configure\. Press Run test again\. If that was wrong, press Swap the left and right drive motors again to put them back\./);
    assert.doesNotMatch(await page.textContent('#cal-chassis .cal-chassis>.cal-hub-head'),/Good to use|Calibrated/,'not while it turns right when asked to turn left');
    // A tuning whose turns drive away from their targets: Torque Debug stops it, and the page says so plainly.
    turnNext={problem:'The robot turned away from where it was asked to go, so Torque stopped it. Its left and right drive motors may be swapped in Setup → Configure, or its heading may count a left turn as a right one. See IMU tuning in Calibrate → Mechanisms.'};await page.click('[data-chassis=tune-tune]');
    await soon('stopped',async()=>/^Torque stopped a turn that drove the robot away from where it was asked to go\./.test(await page.textContent('[data-chassis-right]').catch(()=>'')),20000);
    assert.equal(await page.locator('[data-chassis-imu-said]').count(),0,'said once, not twice');
    // Both fixes, in order: the turn by hand had gone the wrong way (turn it left again; it flips the tuned heading, so the pop-up asks first), and
    // the motors go back on their own sides.
    await page.click('[data-chassis=left-again]');await page.waitForSelector('dialog.cal-left-dialog[open]');
    wz=60;await soon('turned left again',async()=>+(await page.textContent('[data-left-turned]'))>=45,15000);wz=0;await page.click('dialog.cal-left-dialog [data-left=done]');
    await page.waitForSelector('dialog.cal-left-dialog [data-left=keep]');await page.click('dialog.cal-left-dialog [data-left=keep]');await soon('closed',async()=>await page.locator('dialog.cal-left-dialog').count()===0);
    await soon('the one record and Setup’s copy follow',async()=>{const p=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));return p.calibration.electronics.left[0].sign===1&&!p.robot.odometry?.imu?.reversed;});
    await page.click('[data-chassis=swap-sides]');await soon('swapped back',async()=>(await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.devices)).frontLeft.name===devsBefore.frontLeft.name);
    // Run test again, with the motors on their own sides: it turns left when asked, and once a power lands the step is done.
    const tuneAgain=async(why,rounds=climb)=>{const n=turnLines.length;tuned(false,rounds);await page.click('[data-chassis=tune-tune]');
      await soon(why,async()=>turnLines.length>n&&/^It kept /.test(await page.textContent(`${imu} [data-chassis-imu-result]`).catch(()=>'')),20000);assert.equal(await page.locator('[data-chassis-right]').count(),0);};
    await tuneAgain('tuned again');
    await soon('good to use once a tuning lands',async()=>/Calibrated|Good to use/.test(await page.textContent('#cal-chassis .cal-chassis>.cal-hub-head')));
    // No power lands: one plain sentence, with the robot's one line of what to change.
    {const n=turnLines.length;turnNext={rows:[],result:JSON.stringify({v:2,mode:'standard',backwards:false,least:.07,tolerance:3,repeats:3,readMs:7.2,problem:'Pick a lower turn power, or allow a few more degrees.',rounds:[rnd(.8,1.5,false,4,9),rnd(.85,1.4,false,4,9),rnd(.9,1.3,false,4,9)]})};await page.click('[data-chassis=tune-tune]');
      await soon('none landed',async()=>turnLines.length>n&&(await page.textContent(`${imu} [data-chassis-imu-result]`).catch(()=>''))==='No power stopped within ±3°. Pick a lower turn power, or allow a few more degrees.',20000);await imuShots('none-landed');}
    await tuneAgain('tuned after that');await soon('calibrated once the IMU is tuned too',async()=>/Calibrated/.test(await page.textContent('#cal-chassis .cal-chassis>.cal-hub-head')));await imuShots('after');
    await page.locator('[data-chassis-step="2"]').screenshot({path:path.join(root,'test-results/imu-tuning-ui.png')}).catch(()=>{});
    await page.click('[data-mech-pick="chassis-code"]');assert.match(await page.textContent('[data-chassis-code]'),/LEFT_FRONT_REVERSED = (true|false);\n/);
    assert.equal(await page.locator('[data-cal-mech-row="drive"]').count(),0,'the chassis is not listed again below');
    await page.screenshot({path:path.join(root,'test-results/chassis-ui.png'),fullPage:true}).catch(()=>{});

    // Simulate unfinished (no path planned): Calibrate still opens and the links board (reached by its deep link now that Robot has no Electronics button) still works; only Mechanisms waits.
    await page.evaluate(()=>document.querySelector('#sim-clear-pins').click());
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');
    await page.getByRole('tab',{name:'Robot',exact:true}).click();
    assert.ok(await page.locator('#cal-robot-mechanisms').isEnabled(),'Calibrate’s Mechanisms step opens with no simulated path');assert.ok(await page.locator('#cal-robot-chassis').isEnabled(),'and so does Chassis tuning');
    // Mechanisms waits only for Simulate's Setup to have nothing in red: no path is needed, so this robot gets straight in.
    await openCalibrationSection(page,'mechanisms',{all:true});await page.waitForSelector('#cal-mech-rail [data-mech-pick=hub]',{state:'visible'});assert.equal(await page.locator('#cal-mech-sim').isVisible(),false,'nothing to finish in Simulate');await page.click('[data-mech-pick=hub]');assert.equal(await page.locator('#cal-hub-card').isVisible(),true);
    // Something in red there, and Mechanisms says only that.
    await page.evaluate(()=>{const box=document.querySelector('#cal-mech-sim');box.hidden=false;});assert.match(await page.textContent('#cal-mech-sim'),/^Finish Setup/);
    await openCalibrationSection(page,'electronics');assert.equal(await page.locator('#cal-gate').isVisible(),false);
    // The IMU tuning's turn is Electronics' too: one record. Turned left here again, it stays the same.
    await pick('imu');assert.equal((await page.textContent('[data-elec-left-said]')).trim(),'Torque knows which way is left on this IMU.');assert.equal(await page.locator('[data-elec-left-note]').count(),0,'Setup’s facing agrees');
    assert.equal((await tileText('imu'))[0],'✓ Control Hub IMU');
    // Turned the wrong way on this tuned, checked robot: the pop-up asks before keeping it. Turn it again goes back to measuring.
    await page.click('[data-elec-left]');await page.waitForSelector('dialog.cal-left-dialog[open]');wz=-60;await soon('turned',async()=>+(await page.textContent('[data-left-turned]'))>=45,15000);wz=0;
    await page.keyboard.press('Enter');await page.waitForSelector('dialog.cal-left-dialog [data-left=keep]');
    assert.equal((await page.textContent('dialog.cal-left-dialog [data-left-said]')).trim(),'This turn says left is the other way from the turn Torque tuned with. If you turned it to your left, press Keep it, then press Run test again in Calibrate → Mechanisms → IMU tuning. If not, press Turn it again.');
    assert.equal(await page.getAttribute('dialog.cal-left-dialog [data-left=again]','class'),'primary','the safer choice is the main button');assert.equal(await page.getAttribute('dialog.cal-left-dialog [data-left=keep]','class'),'secondary');
    await page.click('dialog.cal-left-dialog [data-left=again]');await page.waitForSelector('dialog.cal-left-dialog [data-left=done]');
    wz=60;await soon('turned the right way',async()=>+(await page.textContent('[data-left-turned]'))>=45,15000);wz=0;
    await page.keyboard.press('Enter');await soon('closed',async()=>await page.locator('dialog.cal-left-dialog').count()===0);
    {const t=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.chassis.turnTune);assert.ok(t.standard.top,'the same way: the tuning still counts');assert.equal(t.leftChanged,undefined);}
    await page.locator('[data-elec-device="imu"]').screenshot({path:path.join(root,'test-results/left-turn-kept-ui.png')}).catch(()=>{});
    assert.equal((await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.electronics.left)).length,1);
    // Kept the other way after all: the tuning no longer counts, and IMU tuning says to press Run test again.
    await page.click('[data-elec-left]');await page.waitForSelector('dialog.cal-left-dialog[open]');wz=-60;await soon('turned',async()=>+(await page.textContent('[data-left-turned]'))>=45,15000);wz=0;
    await page.keyboard.press('Enter');await page.click('dialog.cal-left-dialog [data-left=keep]');await soon('closed',async()=>await page.locator('dialog.cal-left-dialog').count()===0);
    {const p=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));assert.equal(p.calibration.electronics.left[0].sign,-1);assert.ok(p.calibration.chassis.turnTune.leftChanged);assert.equal(p.robot.odometry?.imu?.reversed,true);}
    await openCalibrationSection(page,'mechanisms',{all:true});await page.click('[data-mech-pick="chassis-2"]');
    assert.equal((await page.textContent('[data-chassis-left-changed]')).trim(),'Which way is left changed since IMU tuning ran, so its tuning no longer counts. Press Run test again.');
    assert.doesNotMatch(await page.textContent('#cal-chassis .cal-chassis>.cal-hub-head'),/Calibrated|Good to use/);
    await openCalibrationSection(page,'electronics');await pick('leftBack');await moveIt();assert.match(await page.textContent('[data-elec-enc-said]'),/^Its encoder counted down/,'Electronics works with Simulate unfinished (leftBack runs reversed, so rolling forward counts down)');
    assert.equal(resets.length,4,'zeroed once, not on every redraw');
    // Live readings started again (the link to the robot dropped, and Torque Debug started again by itself): the encoders are zeroed again by themselves.
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await send({ended:'lost'});await soon('live readings stop',async()=>await page.getAttribute('#cal-debug','data-debug-run')!=='running');
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');
    // Calibrate starts them again by itself (there is no button for it): nothing to zero by hand.
    await soon('zeroed again by itself',async()=>resets.length===8,20000);assert.equal(await page.locator('[data-link-live]').count(),0,'no Start live readings button');

    // Kept with the setup: saved, and back after a reload.
    const cal=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration);
    assert.equal(cal.links.length,4);assert.ok(cal.links.some(l=>l.causes[0].kind==='piece'&&l.effect.key==='d:beam'&&l.effect.dir===-1));assert.deepEqual(cal.electronics.none,['claw']);assert.ok(cal.electronics.zeroedAt);assert.ok(cal.chassis.pods.frontLeft.drive&&cal.chassis.pods.backLeft.drive);
    // A cable ticked in Calibrate stays ticked after a reload, until Configure saves it on the robot.
    await pick('@setup');await tick('rightBack').check();await soon('ticked',async()=>await tick('rightBack').isChecked());
    run=false;await wait(200);await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    assert.equal((await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration.links)).length,5,'kept across a reload, with rightBack’s own encoder planned');
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await openCalibrationSection(page,'electronics');await page.waitForSelector('[data-elec-pick="@setup"]');await pick('@setup');
    assert.equal(await tick('rightBack').isChecked(),true,'still ticked after a reload');
    assert.deepEqual(errors,[]);
    console.log('links-ui: ok');
  }finally{run=false;await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exit(1);});
