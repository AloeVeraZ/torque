'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Calibrate → Electronics' left turn by hand, in the real app, on a stubbed robot with three heading sensors: the Control Hub's
// IMU, an Expansion Hub's IMU and a Pinpoint. Each has its own step: the team's film of the robot turned to its left, one
// sentence, and the button that opens the pop-up. The pop-up plays the same film (its still, with an arrow, under reduced
// motion), reads the turn live, and keeps it on Done. It fits at 1280×800 and 1024×600. Tiles are picked by data-elec-pick only.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/imu-left-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms)),SERIAL='24677c4269e7e709';
const soon=async(what,fn,ms=10000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(60);}throw Error(`Not within ${ms/1000} s: ${what}`);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Expansion Hub 2" port="2">
            <LynxEmbeddedIMU name="imu2" port="0" bus="0" />
        </LynxModule>
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="leftFront" port="0" />
            <goBILDA5202SeriesMotor name="leftBack" port="1" />
            <goBILDA5202SeriesMotor name="rightFront" port="2" />
            <goBILDA5202SeriesMotor name="rightBack" port="3" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
            <goBILDAPinpoint name="pinpoint" port="0" bus="1" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
const MOTORS=['leftFront','leftBack','rightFront','rightBack'],I2C=[{n:'imu',k:'imu',h:173,b:0,a:40},{n:'imu2',k:'imu',h:2,b:0,a:40},{n:'pinpoint',k:'pinpoint',h:173,b:1,a:49}];
const MAN={deck:'debug',version:1,motors:MOTORS,servos:[],crservos:[],digital:[],touch:[],cameras:[],lights:[],analog:[],i2c:I2C,hubs:[{n:'Control Hub',address:173,parent:true},{n:'Expansion Hub 2',address:2}]};
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-imu-left-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});let run=true;
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    await app.evaluate(({ipcMain},{xml,SERIAL})=>{const g=global;g.__sent=[];ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{const ok=value=>({ok:true,value}),usb={serial:SERIAL,devices:[],addresses:[],at:1};
      if(action==='detect')return ok({usb:{found:true,serial:SERIAL},wifi:g.__wifi?{robot:true,reachable:true,drive:true,host:'127.0.0.1'}:{robot:false}});if(action==='usb-status')return ok({found:true,serial:SERIAL});if(action==='usb-recover')return ok(null);
      if(action==='usb-watch')return ok({seq:1,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'+',drop:null,hubUsb:usb});
      if(action==='hub-usb')return ok(usb);if(action==='hub-usb-drops')return ok([]);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
      if(action==='read-usb'||action==='read-all')return ok({serial:SERIAL,active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
      if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true,imu:'BHI260'},{address:2,parent:false,imu:'BNO055'}],servoHubs:[]}],others:[]});
      if(action==='send')return ok({built:true,seconds:9,log:'',errors:[]});if(action==='onbot-read')return ok(null);
      if(action==='debug-send'){g.__sent.push(d.line);if(/^[MAUQT]\t/.test(d.line))g.__driveCommands=(g.__driveCommands||0)+1;return ok(true);}if(action==='debug-install')return ok({opMode:'TorqueDebug-x'});if(action==='debug-current')return ok({current:true,opMode:'TorqueDebug-x'});
      if(action==='debug-start'){g.__starts=(g.__starts||0)+1;return ok(true);}if(action==='debug-stop'||action==='debug-claim')return ok(true);return {ok:false,error:'not in this test: '+action};});},{xml:XML,SERIAL});
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await page.waitForFunction(()=>document.querySelectorAll('#rs-configs .rs-config:has([data-cfg=edit])').length===1);await wait(800);
    // Start with this project's previous General result. The normal planner must still find a live Pinpoint with both pods.
    const marked={id:'camera-route',name:'Camera scoring route',field:'empty',fieldCamera:true,start:{x:20,y:24,heading:0},zones:[],pins:[{x:60,y:24}],style:'sharp',clearance:2};
    marked.route=require('../ui/sim-planner.js').plan(marked,{front:8,rear:8,half:8});
    const withGeneral=await page.evaluate(marked=>{
      const key='deck-simulation-project-v2',p=JSON.parse(localStorage.getItem(key));
      p.sensors.localization='fused';p.calibration??={};p.calibration.chassis??={};
      p.calibration.chassis.byGeneral={at:'2026-01-01T12:00:00Z',source:'control-hub',hardware:DeckAutoCalibration.dependency(p,'drive'),evidence:{}};
      p.layouts.forEach(l=>delete l.fieldCamera);p.layouts.push(marked);
      const saved=p.setups.find(s=>s.id===p.setupId);Object.assign(saved.data,{sensors:p.sensors,calibration:p.calibration,layouts:p.layouts,active:p.active});
      return JSON.stringify(p);
    },marked);
    await page.addInitScript(p=>localStorage.setItem('deck-simulation-project-v2',p),withGeneral);
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForSelector('#rs-configs .rs-config [data-cfg=edit]',{state:'attached'});
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await page.click('[data-cal-top=imucal]');await page.evaluate(()=>simulation.flow('electronics'));
    await soon('Calibrate opens',async()=>await page.locator('#cal-gate').isHidden());await soon('Torque Debug started by Calibrate',async()=>(await app.evaluate(()=>global.__starts||0))>0,20000);
    await page.evaluate(()=>document.querySelector('#rs-tool-debug').click()).then(()=>page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden));await soon('the gate opens',()=>page.locator('#rs-debug-gate').isHidden());
    const send=m=>app.evaluate(({BrowserWindow},x)=>{for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',x);},m);
    await soon('live debug starts by itself over the cable',async()=>await page.getAttribute('#cal-debug','data-debug-run')==='running');
    await send({manifest:MAN});await page.waitForSelector('#cal-debug [data-port="motor:leftFront"]');
    // The robot stands still until a test turns it: rate (°/s, a turn to the left positive) turns every heading sensor at once,
    // each reading it its own way (the IMUs a yaw and a rate about Z, the Pinpoint a heading).
    let t=0,heading=0,rate=0,pods=0;
    (async()=>{while(run){await app.evaluate(()=>global.__sent.splice(0)).catch(()=>[]);heading+=rate*.04;
      const imu={yaw:heading,pitch:0,roll:0,wx:0,wy:0,wz:rate},pin={x:0,y:0,h:heading,ex:pods,ey:pods};
      await send({frame:{t:t+=40,loop:6,v:13,m:MOTORS.map(()=>[0,0,0,0,0]),s:[],c:[],d:[],touch:[],l:[],a:[],i:[{age:10,v:imu},{age:10,v:{...imu}},{age:10,v:pin}],on:[1,1,1],b:[]}}).catch(()=>{});await wait(40);}})();
    await soon('frames drawn',async()=>/robot clock/.test(await page.textContent('[data-debug-stats]')));
    await page.evaluate(()=>window.deck.page('calibrate'));await page.waitForFunction(()=>state.page==='calibrate');await page.click('[data-cal-top=imucal]');await page.evaluate(()=>simulation.flow('electronics'));await page.waitForSelector('#cal-links [data-elec-pick]');
    assert.ok(await page.locator('#cal-gate-sim').isHidden(),'the live FTC hub stays the calibration target');
    assert.ok(await page.locator('#calibrate-view [data-sample-banner]').isHidden());
    assert.equal(await page.locator('#cal-imucal [data-fca-sim]').count(),0);
    await page.click('[data-cal-top=imucal]');
    const advanced=page.locator('#cal-hardware-tests [data-hardware-advanced]'),pickProcedure=advanced.locator('[data-hardware-procedure]');
    const openAdvanced=async id=>{
      if(!await advanced.isVisible())await page.click('[data-robot-section=measurements]');
      await advanced.waitFor();
      await pickProcedure.selectOption(id);
      return advanced.locator(`[data-hardware-optional="${id}"]`);
    };
    const specialist=()=>openAdvanced('fused');
    await soon('the live Pinpoint can be selected in Advanced',async()=>await (await specialist()).isEnabled());
    const sentBefore=await app.evaluate(()=>global.__driveCommands||0);
    await (await specialist()).click();
    const procedure=page.getByRole('dialog',{name:'Pinpoint',exact:true});
    assert.ok(await procedure.getByRole('button',{name:'Release robot for AutoTune'}).isEnabled());
    assert.equal(await procedure.locator('[data-import=localizer]').count(),1);
    await procedure.getByRole('button',{name:'Close',exact:true}).click();
    assert.equal(await app.evaluate(()=>global.__driveCommands||0),sentBefore,'opening the live Pinpoint procedure only shows instructions');
    await page.click('[data-cal-top=imucal]');await page.evaluate(()=>simulation.flow('electronics'));
    const pick=name=>page.click(`[data-elec-pick="${name}"]`);
    for(const name of ['imu','imu2','pinpoint'])assert.equal(await page.locator(`[data-elec-pick="${name}"]`).count(),1,`a tile for ${name}`);
    // Under IMUs, in order: the Control Hub's, the Expansion Hub's, then the Pinpoint, each by where it is. The one the robot turns by
    // says so on its tile, and every other one's step names it.
    const imus=await page.$$eval('#cal-links .cal-elec-list>h3',hs=>{const h=hs.find(x=>x.textContent==='IMUs');return [...h.nextElementSibling.querySelectorAll('[data-elec-pick]')].map(b=>[b.dataset.elecPick,b.querySelector('b').textContent.replace('✓','').trim(),b.querySelector('small').textContent]);});
    assert.deepEqual(imus.map(x=>x.slice(0,2)),[['imu','Control Hub IMU'],['imu2','Expansion Hub IMU'],['pinpoint','Pinpoint']]);
    const by=imus.filter(x=>/ · the robot’s heading/.test(x[2]));assert.equal(by.length,1,'one heading the robot turns by: '+JSON.stringify(imus));
    for(const [name,title] of imus){await pick(name);const said=(await page.textContent(`[data-elec-device="${name}"] [data-elec-left-by]`)).trim(),what=name==='pinpoint'?'Pinpoint':'IMU';
      assert.equal(said,name===by[0][0]?`The robot turns by this ${what}.`:`The robot turns by the ${by[0][1]}, not this ${what}.`);
      if(name!=='pinpoint')assert.equal((await page.textContent(`[data-elec-device="${name}"] .cal-hub-head h3`)).trim(),title,'its title heads its step');}
    // The film of the turn: what it is, and whether it plays (still in the page, not paused, and its time moving on).
    const film=sel=>page.evaluate(async s=>{const v=document.querySelector(s);if(!v)return null;const t0=v.currentTime;await new Promise(r=>setTimeout(r,600));
      return {src:v.getAttribute('src'),poster:v.getAttribute('poster'),muted:v.muted,loop:v.loop,controls:v.controls,hidden:v.getAttribute('aria-hidden'),paused:v.paused,connected:v.isConnected,moved:v.currentTime-t0,still:getComputedStyle(v.parentElement.querySelector('.robot-photo-still')).display!=='none'};},sel);
    const plays=async(what,sel)=>{let last;await soon(`${what}: the film plays`,async()=>{last=await film(sel);return last&&!last.paused&&last.connected&&last.moved>.2;},10000).catch(e=>{throw Error(e.message+' '+JSON.stringify(last));});return last;};
    const isFilm=(x,what)=>{assert.equal(x.src,'assets/calibrate/imu-turn-left.webm',what);assert.equal(x.poster,'assets/calibrate/imu-turn-left.avif',what);assert.equal(x.muted,true,what);assert.equal(x.loop,true,what);assert.equal(x.controls,false,what);assert.equal(x.hidden,'true',what);};
    const stands=async(what,sel)=>{await wait(600);const x=await film(sel);isFilm(x,what);assert.equal(x.paused,true,`${what}: reduced motion, no film playing`);assert.ok(Math.abs(x.moved)<.01,what);assert.equal(x.still,true,`${what}: the arrow on the still`);};
    // The pop-up never scrolls, and the film stays under 60% of its height.
    // Back, on a plate: where its middle is in the film's own pixels (720×720), and what it looks like.
    const back=sel=>page.evaluate(s=>{const f=document.querySelector(s),w=f?.querySelector('.robot-photo-back');if(!w)return null;const a=f.getBoundingClientRect(),b=w.getBoundingClientRect(),cs=getComputedStyle(w);
      return {text:w.textContent.trim(),x:(b.left+b.width/2-a.left)/a.width*720,y:(b.top+b.height/2-a.top)/a.height*720,opacity:+cs.opacity,shape:cs.cornerShape,radius:cs.borderTopLeftRadius,tag:getComputedStyle(document.documentElement).getPropertyValue('--r-tag').trim(),bg:cs.backgroundColor,font:cs.fontFamily};},sel);
    const plate=(b,what)=>{assert.ok(b,`${what}: Back is there`);assert.equal(b.text,'Back',what);assert.match(b.shape,/superellipse\(2\)|squircle/,`${what}: continuous corners`);assert.equal(b.radius,b.tag,`${what}: a tag's radius (tokens.css --r-tag)`);assert.match(b.bg,/\/ 0\.8/,`${what}: a translucent plate`);};
    // The robot's back in the film, read from its frames independently of the app: the battery's middle (720×720) and how far the
    // robot has turned to its left. The word stands on the robot side of it, so it is within reach of the battery and ahead of it.
    const MEASURED=[[1.5,440,524,28],[4.5,580,430,80]],near=(b,[t,x,y,deg],what)=>{const r=deg*Math.PI/180,ex=x-80*Math.sin(r),ey=y-80*Math.cos(r),d=Math.hypot(b.x-ex,b.y-ey);
      assert.ok(d<45,`${what}: Back at ${t} s is ${d.toFixed(0)} px from the robot's back (${JSON.stringify(b)})`);};
    const fits=async(what,dlg)=>{const box=await page.locator(`${dlg} .robot-photo`).boundingBox(),win=await page.locator(dlg).boundingBox();
      assert.ok(Math.abs(box.width-box.height)<1.5,`${what}: square (${JSON.stringify(box)})`);assert.ok(box.width<=win.width&&box.height<win.height*.6,`${what}: the film does not take over the pop-up (${JSON.stringify(box)} in ${JSON.stringify(win)})`);
      assert.equal(await page.$eval(dlg,d=>d.scrollHeight<=d.clientHeight+1),true,`${what}: the pop-up does not scroll`);};
    const kept=()=>page.evaluate(()=>(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).calibration?.electronics?.left||[]).map(x=>x.name).sort());
    // The Pinpoint the robot turns by has pods: rolling them is not enough, it is done once it is turned left too.
    const ticked=name=>page.textContent(`[data-elec-pick="${name}"] b`).then(t=>t.includes('✓'));
    await pick('pinpoint');await page.click('[data-elec-device="pinpoint"] [data-elec-hand]');await page.waitForSelector('[data-elec-ready="1"]');
    pods=400;await soon('the pods are seen rolling',async()=>await page.locator('[data-elec-device="pinpoint"] [data-hand-row]').count()>0,15000);
    assert.equal(await ticked('pinpoint'),false,'pods rolled, not turned left: the Pinpoint the robot turns by is not done');
    for(const [i,name] of ['imu','imu2','pinpoint'].entries()){
      const reduced=i===1;await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'});
      await pick(name);const pane=`[data-elec-device="${name}"]`;await page.waitForSelector(`${pane} [data-elec-left]`);
      // The step: the film of the turn, one sentence, the button. Nothing that explains IMU tuning.
      assert.equal(await page.locator(`${pane} .robot-photo[data-turn=left][role=img] video`).count(),1,`${name}: the film of the turn`);
      assert.match(await page.getAttribute(`${pane} .robot-photo[data-turn=left]`,'aria-label'),/above.*quarter turn to its left/);
      assert.equal(await page.locator(`${pane} .robot-photo[data-turn=left] img`).count(),0,'no photo in its place');
      assert.equal((await page.textContent(`${pane} [data-elec-left-hint]`)).trim(),'Stand behind the robot and turn it to its left by hand, about a quarter turn.');
      assert.equal((await page.textContent(`${pane} [data-elec-left]`)).trim(),'Turn it left');
      assert.doesNotMatch(await page.textContent(pane),/IMU tuning uses it|Nothing turns the IMU/,`${name}: no explaining`);
      if(name==='pinpoint')assert.match(await page.textContent(pane),/Which way is left/,'a Pinpoint with pods: only its left turn is this part');
      {const b=await back(`${pane} .robot-photo`);plate(b,`${name} pane`);
        // Under reduced motion it is the poster, about 45° turned: Back stands by the battery there.
        if(reduced){assert.ok(Math.hypot(b.x-443,b.y-458)<30,`${name}: Back at the still's back (${JSON.stringify(b)})`);assert.equal(b.opacity,1);}}
      if(reduced)await stands(`${name} pane`,`${pane} .robot-photo video`);else{const x=await plays(`${name} pane`,`${pane} .robot-photo video`);isFilm(x,name);assert.equal(x.still,false,'no arrow while it plays');}
      // The pop-up: title, the sentence, the picture, the live turn, Done and Cancel.
      await page.click(`${pane} [data-elec-left]`);await page.waitForSelector('dialog.cal-left-dialog[open]');const dlg='dialog.cal-left-dialog';
      assert.equal((await page.textContent('#cal-left-title')).trim(),'Turn the robot to its left');
      assert.equal((await page.textContent(`${dlg} p`)).trim(),'Stand behind the robot and turn it to its left by hand, about a quarter turn, then press Done.');
      assert.equal(await page.locator(`${dlg} .robot-photo[data-turn=left]`).count(),1,'the turning picture in the pop-up');
      assert.match(await page.getAttribute(`${dlg} [data-left-turned]`,'class'),/\breading\b/,'the turn in the display face');
      assert.deepEqual(await page.$$eval(`${dlg} [data-left-buttons] button`,l=>l.map(b=>b.textContent.trim())),['Done','Cancel']);
      if(reduced)await stands(`${name} pop-up`,`${dlg} .robot-photo video`);else isFilm(await plays(`${name} pop-up`,`${dlg} .robot-photo video`),name);
      // Back follows the robot's back while it plays: two moments, two places, each where the frames put the back.
      if(!reduced){const fig=`${dlg} .robot-photo`,seek=t=>page.evaluate(([s,t])=>new Promise(r=>{const v=document.querySelector(s);v.pause();v.addEventListener('seeked',()=>requestAnimationFrame(()=>r()),{once:true});v.currentTime=t;}),[`${fig} video`,t]);
        const moving=await back(fig);plate(moving,'pop-up');
        await seek(MEASURED[0][0]);const a=await back(fig);await seek(MEASURED[1][0]);const b=await back(fig);
        assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>60,`Back moves with the robot (${JSON.stringify([a,b])})`);near(a,MEASURED[0],name);near(b,MEASURED[1],name);
        await page.evaluate(s=>document.querySelector(s).play(),`${fig} video`);await plays(`${name} pop-up again`,`${fig} video`);}
      await fits(`${name} at 1280×800`,dlg);
      // Done before turning keeps it open; a turn to the left is read live and kept.
      await page.click(`${dlg} [data-left=done]`);assert.match(await page.textContent(`${dlg} [data-left-said]`),/hardly changed|No reading/);
      rate=60;await soon(`${name} turned`,async()=>+(await page.textContent(`${dlg} [data-left-turned]`))>=45,15000);rate=0;await wait(300);
      await page.click(`${dlg} [data-left=done]`);await soon('the pop-up closes',async()=>await page.locator(dlg).count()===0);
      await soon(`${name} kept`,async()=>(await kept()).includes(name));
      await page.waitForSelector(`${pane} [data-elec-left-said]`);
      assert.match(await page.textContent(`${pane} [data-elec-left-said]`),/^Torque knows which way is left on this (IMU|Pinpoint)\.$/,`${name}: one short line of what it found`);
      assert.equal((await page.textContent(`${pane} [data-elec-left]`)).trim(),'Turn it left again');
      // Cancel and Esc keep nothing new and close it.
      await page.click(`${pane} [data-elec-left]`);await page.waitForSelector(`${dlg}[open]`);await page.keyboard.press('Escape');await soon('Esc closes it',async()=>await page.locator(dlg).count()===0);
      // Space cancels it as the banner says, with the focus on Done too.
      await page.click(`${pane} [data-elec-left]`);await page.waitForSelector(`${dlg}[open]`);await page.waitForSelector('#run-banner:not([hidden])');await page.focus(`${dlg} [data-left=done]`);await page.keyboard.press('Space');await soon('Space closes it',async()=>await page.locator(dlg).count()===0);await page.waitForSelector('#run-banner',{state:'hidden'});
    }
    await page.emulateMedia({reducedMotion:'no-preference'});
    // A small window (1024×600): the pop-up still fits without scrolling. Reduced motion turned on while it is open pauses the
    // film and shows the arrow; turned off, it plays again.
    await page.setViewportSize({width:1024,height:600});{const dlg='dialog.cal-left-dialog',v=`${dlg} .robot-photo video`;
      await pick('imu');await page.click('[data-elec-device="imu"] [data-elec-left]');await page.waitForSelector(`${dlg}[open]`);
      await plays('pop-up at 1024×600',v);await fits('pop-up at 1024×600',dlg);
      await page.emulateMedia({reducedMotion:'reduce'});await stands('reduced motion turned on while open',v);
      await page.emulateMedia({reducedMotion:'no-preference'});await plays('reduced motion turned off again',v);
      await page.keyboard.press('Escape');await soon('closed',async()=>await page.locator(dlg).count()===0);}
    await page.setViewportSize({width:1280,height:800});
    assert.deepEqual(await kept(),['imu','imu2','pinpoint'],'each heading sensor keeps its own turn');
    assert.equal(await ticked('pinpoint'),true,'pods rolled and turned left: done');
    // The wheel photo beside a motor's controls: Back under its near side, on the same plate.
    await pick('leftBack');await page.waitForSelector('[data-elec-device="leftBack"] .robot-photo[data-wheel]');
    {const b=await page.evaluate(()=>{const f=document.querySelector('[data-elec-device="leftBack"] .robot-photo[data-wheel] img'),w=f.closest('.robot-photo').querySelector('.robot-photo-back'),a=f.getBoundingClientRect(),r=w.getBoundingClientRect(),cs=getComputedStyle(w);
      return {text:w.textContent.trim(),x:(r.left+r.width/2-a.left)/a.width*960,top:(r.top-a.top)/a.height*521,shape:cs.cornerShape,radius:cs.borderTopLeftRadius,tag:getComputedStyle(document.documentElement).getPropertyValue('--r-tag').trim(),bg:cs.backgroundColor};});
      plate(b,'photo');assert.ok(b.x>380&&b.x<600&&b.top>440&&b.top<521,`Back under the near crossbar (${JSON.stringify(b)})`);}
    // A live Quickstart takes the Wi-Fi connection. Debug stays released while its saved Pinpoint result changes the plan.
    await app.evaluate(()=>{global.__wifi=true;});
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForSelector('#rs-configs .rs-config [data-cfg=edit]',{state:'attached'});
    await page.evaluate(()=>window.deck.page('calibrate'));await page.click('[data-cal-top=imucal]');
    await soon('Debug starts for the Wi-Fi calibration',async()=>await page.getAttribute('#cal-debug','data-debug-run')==='running',20000);
    await send({manifest:MAN});await soon('Wi-Fi Pinpoint procedure',async()=>await (await specialist()).isEnabled());
    const resume=page.locator('#cal-hardware-tests [data-hardware-resume]');
    // The independent Tests procedure is available. Importing a matching localizer is still required for Foresight.
    assert.ok(await (await openAdvanced('foresight')).isDisabled());
    await (await specialist()).click();run=false;await procedure.locator('[data-proc=release]').click();
    await soon('Debug releases the robot for Quickstart',()=>procedure.locator('[data-handoff]').isVisible());
    assert.equal(await procedure.locator('[data-tuner-url]').inputValue(),'http://127.0.0.1:10158/');
    const starts=await app.evaluate(()=>global.__starts);
    await procedure.locator('[data-import=localizer] summary').click();
    await procedure.locator('[data-proc-java]').fill(`public static PinpointConfig localizerConfig = new PinpointConfig(c -> {
      c.name.set("pinpoint"); c.ticksPerUnit.set(OptionalDouble.of(523)); c.xPodOffset.set(-3.25); c.yPodOffset.set(2.75);
      c.xPodDirection.set(GoBildaPinpointDriver.EncoderDirection.REVERSED); c.yPodDirection.set(GoBildaPinpointDriver.EncoderDirection.FORWARD);
      c.offsetUnits.set(DistanceUnit.INCH); c.globalDistanceUnit.set(DistanceUnit.INCH);
    });`);
    await procedure.locator('[data-proc-confirm]').check();await procedure.locator('[data-proc=save-import]').click();
    assert.match(await procedure.locator('[data-proc-status]').innerText(),/Saved/);await procedure.locator('[data-proc=close]').click();
    await (await openAdvanced('foresight')).click();const foresight=page.getByRole('dialog',{name:'Pedro Foresight',exact:true});
    assert.ok(await foresight.locator('[data-proc=save-import]').isDisabled());
    await foresight.locator('[data-proc=begin-foresight]').click();assert.ok(await foresight.locator('[data-proc=save-import]').isEnabled());
    await foresight.locator('[data-proc=close]').click();await (await openAdvanced('tests')).click();
    const tests=page.getByRole('dialog',{name:'Pedro Tests',exact:true});await tests.getByText('Record a route endpoint',{exact:true}).click();
    assert.match(await tests.innerText(),/Camera scoring route/);assert.match(await tests.locator('[data-observed=leg]').innerText(),/goal \(60, 24\)/);
    await tests.locator('[data-proc=save-endpoint]').click();
    const saved=await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return {active:p.active,endpoint:p.calibration.chassis.endpoints.at(-1)};});
    assert.notEqual(saved.active,'camera-route');assert.equal(saved.endpoint.routeId,'camera-route');assert.equal(saved.endpoint.goal.x,60);
    await tests.locator('[data-proc=close]').click();await (await specialist()).click();await procedure.locator('[data-import=localizer] summary').click();
    await procedure.locator('[data-proc=undo-import]').click();await procedure.locator('[data-proc=close]').click();
    assert.ok(await (await openAdvanced('foresight')).isDisabled());
    assert.ok(await resume.isVisible());assert.equal(await app.evaluate(()=>global.__starts),starts,'no Debug restart between tuner steps');
    await resume.click();await soon('Debug restarts after explicit resume',async()=>(await app.evaluate(()=>global.__starts))>starts);
    assert.deepEqual(errors,[]);console.log('imu-left-ui: ok');
  }finally{run=false;await app.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exit(1);});
