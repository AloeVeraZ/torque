'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
const {openCalibrationSection}=require('./fixtures/calibration-navigation.cjs');
// Torque Debug starts by itself, in the real app on a stubbed robot: with the Control Hub plugged in it runs in Setup, Calibrate
// and Simulate with nothing pressed, opening Drive stops it, coming back starts it again, and a failed install says what went
// wrong and tries again by itself (a build that failed waits for Try again).
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/debug-auto-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms)),SERIAL='24677c4269e7e709';
const soon=async(what,fn,ms=10000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(60);}throw Error(`Not within ${ms/1000} s: ${what}`);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="arm" port="0" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-debug-auto-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // The robot: g.current says whether its Torque Debug is this one; g.install, what the next installs answer, in turn.
    await app.evaluate(({ipcMain,BrowserWindow},{xml,SERIAL})=>{const g=global;Object.assign(g,{__starts:0,__stops:0,__installs:0,current:true,install:[],startedWith:[],calls:[],startTimes:[],installDelay:0,rcDown:false,rcStarts:0,wifi:false});ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,d)=>{const ok=value=>({ok:true,value}),usb={serial:SERIAL,devices:[],addresses:[],at:1};g.calls.push([Date.now(),action]);
      // wifi: no hub on the cable, the robot answering on its own Wi-Fi. rcDown: its Robot Controller app is not running.
      if(action==='detect')return ok(g.wifi?{usb:{found:false,message:'Not plugged in.'},wifi:{ssid:'FTC-test-RC',robot:true,reachable:true,host:'192.168.43.1',name:'FTC-test'}}:{usb:{found:true,serial:SERIAL},wifi:{robot:false}});
      if(action==='read-all')return ok({active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='rc-start'){g.rcStarts++;return ok(true);}
      if(action==='detect')return ok({usb:{found:true,serial:SERIAL},wifi:{robot:false}});if(action==='usb-status')return ok({found:true,serial:SERIAL});if(action==='usb-recover')return ok(null);
      if(action==='usb-watch'&&g.wifi)return ok({seq:2,at:Date.now(),usb:false,devices:[],hub:null,adb:{running:true,devices:[]},status:{found:false,message:'Not plugged in.'},why:'-',drop:null,hubUsb:null});
      if(action==='usb-watch')return ok({seq:1,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'+',drop:null,hubUsb:usb});
      if(action==='hub-usb')return ok(usb);if(action==='hub-usb-drops')return ok([]);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
      if(action==='read-usb')return ok({serial:SERIAL,active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
      if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true,imu:'BHI260'}],servoHubs:[]}],others:[]});
      // Today's copy, named for the day (src/robot-link.cjs debugName).
      const NAME='Torque_2026-12-01_Debug';
      if(action==='debug-current'&&g.rcDown)return {ok:false,error:'The Robot Controller app on this Control Hub is not answering. Start it on the robot.'};
      if(action==='debug-current')return ok({current:g.current,opMode:g.current?NAME:null});
      if(action==='debug-install'){g.__installs++;if(g.installDelay)await new Promise(r=>setTimeout(r,g.installDelay));const next=g.install.shift();if(next?.error)return {ok:false,error:next.error};if(next?.problem)return ok({built:false,problem:next.problem});g.current=true;return ok({opMode:NAME});}
      if(action==='debug-start'){g.__starts++;g.startTimes.push(Date.now());g.startedWith.push(d.opMode);return ok(true);}if(action==='debug-stop'){g.__stops++;return ok(true);}
      if(['debug-send','debug-claim','debug-release','net-log'].includes(action))return ok(true);return {ok:false,error:'not in this test: '+action};});},{xml:XML,SERIAL});
    const G=k=>app.evaluate((_,k)=>global[k],k),set=v=>app.evaluate((_,v)=>Object.assign(global,v),v),run=()=>page.getAttribute('#cal-debug','data-debug-run'),status=()=>page.textContent('#cal-debug [data-debug-status]');
    const event=x=>app.evaluate(({BrowserWindow},x)=>{for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',x);},x);
    const to=p=>page.evaluate(p=>window.deck.page(p),p).then(()=>page.waitForFunction(p=>state.page===p,p));
    // Setup → Debug, the last of Setup's tools: its button opens Setup on it from anywhere.
    const toDebug=async()=>{await page.evaluate(()=>document.querySelector('#rs-tool-debug').click());await page.waitForFunction(()=>state.page==='setup'&&!document.querySelector('#rs-step-debug').hidden);};
    // Torque Debug's one banner: same sentence, same place, on Calibrate's three tabs, and the same sentence on Setup → Debug; Calibrate's panes locked while it is put on.
    const TABS=[['Electronics','electronics'],['Mechanisms','mechanisms'],['Camera','camera']];
    const SHOTS=path.join(process.env.DECK_SHOTS||os.tmpdir(),'shots-c1');fs.mkdirSync(SHOTS,{recursive:true});
    const banner=()=>page.evaluate(()=>{const b=document.querySelector('#cal-debug-banner'),r=b.getBoundingClientRect();return {shown:!b.hidden&&r.height>0,text:b.querySelector('[data-banner-text]').textContent,top:Math.round(r.top),left:Math.round(r.left),height:Math.round(r.height),kind:b.classList.contains('bad')?'bad':b.classList.contains('warn')?'warn':'',retry:!b.querySelector('[data-banner-retry]').hidden};});
    const locked=()=>page.evaluate(()=>['#cal-panel-calibrate','#cal-panel-camera'].map(id=>document.querySelector(id).inert));
    async function everyTab(label,shoot){await to('calibrate');const seen=[];for(const [name,section] of TABS){
        if(section==='electronics')await openCalibrationSection(page,section);
        else await page.locator('#cal-robot-'+section).click();
        await wait(350);const b=await banner();seen.push({name,...b});
        if(shoot)for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await wait(150);await page.screenshot({path:path.join(SHOTS,`${label}-${name}-${theme}.png`)});}}
      await page.evaluate(()=>{delete document.documentElement.dataset.theme;});return seen;}
    function same(seen,what){for(const b of seen){assert.equal(b.shown,true,`${what}: the banner shows on ${b.name}`);for(const k of ['text','top','left','height','kind','retry'])assert.equal(b[k],seen[0][k],`${what}: the banner's ${k} on ${b.name} is the one on ${seen[0].name}`);}return seen[0];}
    // Setup, with the hub plugged in: it starts with nothing pressed.
    await to('setup');await soon('it starts in Setup',async()=>await G('__starts')===1&&await run()==='running',20000);
    // Calibrate and Setup → Debug keep it: no second start, and no Start live debug anywhere.
    await to('calibrate');await wait(2500);assert.equal(await G('__starts'),1,'still the same run');assert.equal(await run(),'running');
    await toDebug();await wait(1500);assert.equal(await G('__starts'),1,'still the same run on Setup → Debug');assert.equal(await page.locator('[data-debug-start]').count(),0);assert.equal(await page.locator('#cal-debug-banner [data-banner-retry]').isVisible(),false);
    // Drive stops it; coming back to Calibrate starts it again.
    await to('drive');await soon('Drive stops it',async()=>await G('__stops')>=1&&await run()!=='running');await wait(2500);assert.equal(await G('__starts'),1,'nothing starts it in Drive');
    await to('calibrate');await soon('back in Calibrate it starts again',async()=>await G('__starts')===2&&await run()==='running');
    // Export sends code to the robot and never runs Torque Debug: opening it stops it, and nothing starts it there.
    await to('export');await soon('Export stops it',async()=>await run()!=='running');await wait(2500);assert.equal(await G('__starts'),2,'nothing starts it in Export');assert.equal(await run()!=='running',true);
    // Simulate runs it too.
    await to('drive');await soon('stopped again',async()=>await run()!=='running');await to('simulation');await soon('it starts in Simulate',async()=>await G('__starts')===3&&await run()==='running');
    // A robot with an older copy whose install fails: it says what went wrong, tries again by itself, and then runs.
    await to('drive');await soon('stopped for the install test',async()=>await run()!=='running');await set({current:false,install:[{error:'The robot did not answer in time'},{error:'The robot did not answer in time'}]});
    await toDebug();
    // The first failure of a visit is quiet (a hub just plugged in is often still starting); the next says why, in a full sentence.
    await soon('the first failure only waits',async()=>/Waiting for the robot to be ready/.test(await status()));assert.equal(await page.getAttribute('#cal-debug [data-debug-dot]','class'),'dot','no red');assert.equal(await page.locator('#cal-debug-banner [data-banner-retry]').isVisible(),false);
    await soon('then it says what went wrong',async()=>/did not start: The robot did not answer in time\. Torque tries again by itself\./.test(await status()),20000);await soon('Try again shows while it waits',()=>page.locator('#cal-debug-banner [data-banner-retry]').isVisible());
    await soon('it tries again by itself and runs',async()=>await G('__installs')===3&&await run()==='running',15000);await soon('Try again goes once it runs',async()=>!await page.locator('#cal-debug-banner [data-banner-retry]').isVisible());
    // A build that failed would only fail again: it waits for Try again, which builds and starts it.
    await to('drive');await soon('stopped for the build test',async()=>await run()!=='running');await set({current:false,install:[{problem:'TeamAuto.java does not compile: a semicolon is missing on line 12.'}]});
    await toDebug();
    await soon('it says the build failed',async()=>/semicolon is missing/.test(await status())&&await page.locator('#cal-debug-banner [data-banner-retry]').isVisible());const installs=await G('__installs');
    await wait(7000);assert.equal(await G('__installs'),installs,'no build again by itself');assert.notEqual(await run(),'running');
    await page.click('#cal-debug-banner [data-banner-retry]');await soon('Try again builds and starts it',async()=>await G('__installs')===installs+1&&await run()==='running');
    // It is started by its name for the day.
    assert.equal((await G('startedWith')).at(-1),'Torque_2026-12-01_Debug','started by its name');
    // Back from Drive with the robot's copy current: it starts again without a build.
    {const before=await G('__installs');await to('drive');await soon('stopped',async()=>await run()!=='running');await to('calibrate');await soon('it starts again',async()=>await run()==='running');assert.equal(await G('__installs'),before,'not built again');}
    // A link that keeps dropping is tried again less and less often.
    {await soon('running',async()=>await run()==='running');const n=(await G('startTimes')).length;await event({ended:'lost'});await soon('back after a dropped link',async()=>(await G('startTimes')).length===n+1&&await run()==='running',8000);
      const back=(await G('startTimes')).at(-1);await event({ended:'lost'});await wait(4500);assert.equal((await G('startTimes')).length,n+1,'the second drop waits longer');await soon('and then it is back',async()=>(await G('startTimes')).length===n+2,8000);assert.ok((await G('startTimes')).at(-1)-back>=5500,'about 6 s');}
    // A Robot Controller app that is down: one wake for the visit, then it waits for Try again with a plain sentence.
    await to('drive');await soon('stopped for the app test',async()=>await run()!=='running');await set({rcDown:true,rcStarts:0});await toDebug();
    await soon('it says the app is not running',async()=>/The Robot Controller app on the Control Hub is not running\./.test(await status())&&await page.locator('#cal-debug-banner [data-banner-retry]').isVisible());assert.equal(await G('rcStarts'),1,'woken once');
    await wait(7000);assert.equal(await G('rcStarts'),1,'not woken again by itself');await set({rcDown:false});await page.click('#cal-debug-banner [data-banner-retry]');await soon('Try again starts it',async()=>await run()==='running');
    // Drive opened while it is being put on: nothing more goes to the robot.
    await to('drive');await soon('stopped for the Drive test',async()=>await run()!=='running');await set({current:false,installDelay:2500});const i0=await G('__installs');await to('calibrate');
    await soon('an install is on its way',async()=>await G('__installs')===i0+1);await to('drive');const left=Date.now();await wait(5000);
    assert.deepEqual((await G('calls')).filter(([at,a])=>at>left+50&&/^debug-(install|start|current)$/.test(a)),[],'no install, start or question after Drive opened');assert.notEqual(await run(),'running');await set({installDelay:0});
    // Hidden or minimised, nothing starts; it picks up when the window shows.
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{get:()=>'hidden',configurable:true});});const s0=await G('__starts');await to('calibrate');await wait(3000);assert.equal(await G('__starts'),s0,'nothing starts while the window is hidden');
    await page.evaluate(()=>{delete document.visibilityState;});await soon('it starts once the window shows',async()=>await G('__starts')>s0&&await run()==='running');
    // Over the robot's Wi-Fi it starts by itself only in Calibrate and Setup → Debug: elsewhere it would hold the robot's one Driver Station place.
    await to('drive');await soon('stopped for the Wi-Fi test',async()=>await run()!=='running');await set({wifi:true});await to('setup');await page.evaluate(()=>document.querySelector('#setup-view .setup-flow [data-flow=setup]').click());/* Setup opens where it was left, Debug; Hubs is a page that only runs it over the cable */await wait(4000);if(await run()==='running')await event({ended:'lost'});/* the cable's run ends as an unplug ends it */await wait(500);const s1=await G('__starts');await wait(6000);assert.equal(await G('__starts'),s1,'not in Setup over Wi-Fi');
    await to('simulation');await wait(3000);assert.equal(await G('__starts'),s1,'nor in Simulate');await to('calibrate');await soon('in Calibrate over Wi-Fi',async()=>await G('__starts')>s1&&await run()==='running',15000);
    await to('drive');await soon('stopped for Setup → Debug over Wi-Fi',async()=>await run()!=='running');{const s2=await G('__starts');await toDebug();await soon('in Setup → Debug over Wi-Fi',async()=>await G('__starts')>s2&&await run()==='running',15000);}
    // The Robot Controller app crashed on Torque Debug: the crash guard took it off, so the robot has none, and main will not put it back on that hub by itself (debugTrip). It waits for Try again.
    {await soon('running before the crash',async()=>await run()==='running');const n=await G('__starts');
      await set({current:false,install:[{error:'Last time, the Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque will not put it back by itself. Press Try again to put it on once more.'}]});
      await event({error:'The Robot Controller app on this robot crashed when it loaded Torque Debug, so Torque took that program off and restarted the app. Your OnBot Java files are all still there, but their last build had to be cleared too, so your OnBot Java op modes will not show until you open OnBot Java and press Build Everything.'});
      await soon('it waits for Try again',async()=>await page.locator('#cal-debug-banner [data-banner-retry]').isVisible(),20000);await wait(6000);assert.equal(await G('__starts'),n,'not started again by itself');await set({current:true,install:[]});}
    // Being put on: amber, the same sentence and place on all four tabs, and those tabs' panes cannot be used.
    await set({wifi:false});await to('drive');await soon('stopped for the banner test',async()=>await run()!=='running');await set({current:false,installDelay:12000,install:[]});await to('calibrate');
    await soon('the banner says it is being put on',async()=>(await banner()).text.startsWith('Putting Torque Debug on the robot'),15000);
    {const b=same(await everyTab('installing',true),'installing');assert.equal(b.kind,'warn');assert.equal(b.retry,false);assert.equal(b.text,'Putting Torque Debug on the robot. The first build takes about a minute…');
      await openCalibrationSection(page,'electronics');assert.deepEqual(await locked(),[true,true],'the panes cannot be used');assert.equal(await page.evaluate(()=>document.querySelector('#cal-robot-mechanisms').closest('[inert]')),null,'the tab row can');
      // Setup → Debug: the same banner, moved under its bar, saying the same; Debug itself is not locked.
      await toDebug();await wait(400);{const d=await banner();assert.equal(d.shown,true,'the banner shows on Setup → Debug');assert.equal(d.text,b.text);assert.equal(d.kind,'warn');
        assert.equal(await page.evaluate(()=>!!document.querySelector('#rs-step-debug #cal-debug-banner')&&!document.querySelector('#rs-step-debug').closest('[inert]')),true,'in Setup → Debug, and usable');
        for(const theme of ['light','dark']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await wait(150);await page.screenshot({path:path.join(SHOTS,`installing-Setup-Debug-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});}
      await to('calibrate');}
    // Live: no banner, nothing locked.
    await soon('installed and started',async()=>await run()==='running',20000);await event({manifest:{deck:'debug',version:1,motors:[],servos:[],crservos:[],digital:[],touch:[],cameras:[],lights:[],analog:[],i2c:[],hubs:[]}});
    await soon('no banner once live',async()=>!(await banner()).shown);assert.deepEqual(await locked(),[false,false],'unlocked once live');
    // A start that failed: red, with Try again in it, the same on every tab, and nothing locked.
    await to('drive');await soon('stopped for the failure test',async()=>await run()!=='running');await set({current:false,installDelay:0,install:[{problem:'TeamAuto.java does not compile: a semicolon is missing on line 12.'}]});await to('calibrate');
    await soon('the banner says it failed',async()=>(await banner()).kind==='bad');{const b=same(await everyTab('failed',true),'failed');assert.equal(b.retry,true);assert.match(b.text,/semicolon is missing/);}
    await openCalibrationSection(page,'electronics');assert.deepEqual(await locked(),[false,false],'a failure leaves the panes usable');
    await page.click('#cal-debug-banner [data-banner-retry]');await soon('Try again in the banner starts it',async()=>await run()==='running');
    assert.deepEqual(errors,[]);console.log('Debug auto-start: all passed');
  }finally{await app.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1);});
