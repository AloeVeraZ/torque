'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// A Control Hub opens the Setup robot it was last used with, in the real app against a stubbed robot link. Two robots, A and B.
//  a. Read over USB while B is open, the hub is B's. Unplugged, A picked, plugged in again: Torque opens B and says so.
//  b. Over Wi-Fi the hub gives only its name, and that is enough: from A, Torque opens B.
//  c. A picked by hand while the hub stays connected stays picked, and A has the hub from then on.
//  d. Unsaved changes in Configure: no switch and no dialog; the hub stays B's.
//  e. Read while on Export, A open: nothing switches there, nothing of it goes into A, and B opens once Setup shows.
//  f. A hub B knows only by name, read over USB first without its name (the Robot Controller app not up yet): A claims nothing, and the full read opens B.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/hub-robot-match-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const soon=async(what,fn,ms=25000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(150);}throw Error('Not within '+ms+' ms: '+what);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Robot type="FirstInspires-FTC">\n    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">\n        <LynxModule name="Control Hub" port="173" />\n    </LynxUsbDevice>\n</Robot>\n`;
const SERIAL='24677c4269e7e709',NAME='1234-RC',KEY='deck-simulation-project-v2';
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-hub-match-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[],dialogs=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{dialogs.push(d.message());void d.dismiss();});
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // Robots A and B, the same chassis; B open.
    const seeded=await page.evaluate(k=>{const p=JSON.parse(localStorage.getItem(k)),{setups=[],...d}=p,robot=(id,name)=>({id,name,data:{...structuredClone(d),setupId:id,setupName:name,setupDone:true}});
      return JSON.stringify({...d,setupId:'robot-b',setupName:'Robot B',setupDone:true,setups:[...setups.filter(s=>s.id.startsWith('preset:')),robot('robot-a','Robot A'),robot('robot-b','Robot B')]});},KEY);
    await page.addInitScript(([k,p])=>{if(!sessionStorage.getItem('seeded')){sessionStorage.setItem('seeded','1');localStorage.setItem(k,p);}},[KEY,seeded]);
    await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // The robot link: a hub on the cable (serial and name), on Wi-Fi (its name only), or nowhere. The USB watch is down, so it is found by asking.
    await app.evaluate(({ipcMain},{SERIAL,NAME,xml})=>{const g=global;g.__on=null;g.__reads=0;g.__serial=SERIAL;g.__guess=0;ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action)=>{const ok=value=>({ok:true,value}),on=g.__on;
      const SERIAL=g.__serial;if(action==='detect')return ok(on==='usb'?{usb:{found:true,serial:SERIAL},wifi:{robot:false}}:on==='wifi'?{usb:{found:false,message:'Not plugged in.'},wifi:{robot:true,host:'192.168.43.1',ssid:NAME,reachable:true}}:{usb:{found:false,message:'Not plugged in.'},wifi:{robot:false}});
      if(action==='usb-status')return ok(on==='usb'?{found:true,serial:SERIAL}:{found:false});if(action==='usb-recover')return ok(null);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
      const files={configurations:['robot'],active:{name:'robot'},files:{robot:xml}};
      if(action==='read-usb'&&on==='usb'&&g.__guess>0&&g.__guess--&&++g.__reads)return ok({source:'usb',serial:SERIAL,...files,active:{name:'robot',guessed:true}});
      if(action==='read-usb'&&on==='usb'&&++g.__reads)return ok({source:'usb',serial:SERIAL,deviceName:NAME,...files});if(action==='read-all'&&on==='wifi')return ok({source:'wifi',host:'192.168.43.1',deviceName:NAME,...files});
      if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true}],servoHubs:[]}],others:[]});
      if(action==='debug-current')return ok({current:false});return {ok:false,error:'not in this test: '+action};});},{SERIAL,NAME,xml:XML});
    const stored=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),KEY),dataOf=async id=>{const p=await stored();return id===p.setupId?p:p.setups.find(s=>s.id===id)?.data||{};},hubsOf=async id=>(await dataOf(id)).hubs||[];
    const openId=async()=>(await stored()).setupId,connect=how=>app.evaluate((_,h)=>{global.__on=h;},how);
    await page.evaluate(()=>{window.__said=[];new MutationObserver(()=>{const t=document.querySelector('#toast');if(t&&!t.hidden)window.__said.push(t.textContent);}).observe(document.querySelector('#toast'),{attributes:true,childList:true,characterData:true,subtree:true});});
    const said=()=>page.evaluate(()=>window.__said.splice(0));
    const pick=async id=>{if(await page.locator('#sim-setup-list').isHidden())await page.click('#sim-setup');await page.locator(`.sim-setup-option[data-setup-id="${id}"]`).click();await soon('picked '+id,async()=>await openId()===id);};
    const connected=()=>soon('connected',async()=>/connected over (USB-C|Wi-Fi)/.test(await page.textContent('#rs-plug span')));
    const gone=async()=>/^Plug the Control Hub/.test(await page.textContent('#rs-plug span'));
    const unplug=async()=>{await connect(null);await soon('unplugged',gone).catch(async e=>{throw Error(e.message+'; says '+await page.textContent('#rs-plug span'));});await page.evaluate(()=>document.querySelector('#hub-dropped[open]')?.close());};
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');assert.equal(await openId(),'robot-b');

    // a. Read over USB on B: B has the hub, by serial and by name.
    await connect('usb');await connected();await soon('B has the hub',async()=>(await hubsOf('robot-b')).includes('s:'+SERIAL));
    assert.deepEqual(await hubsOf('robot-b'),['s:'+SERIAL,'n:'+NAME]);assert.deepEqual(await hubsOf('robot-a'),[]);
    await unplug();await said();await pick('robot-a');assert.deepEqual(await hubsOf('robot-b'),['s:'+SERIAL,'n:'+NAME],'picking A with nothing connected takes nothing');
    await connect('usb');await soon('Torque opens B',async()=>await openId()==='robot-b');await connected();
    {const heard=[];await soon('it says so',async()=>(heard.push(...await said()),heard.includes('Switched to “Robot B”, the robot this Control Hub was last used with.')));}
    // c. A picked by hand with the hub still on the cable stays picked, and has the hub now.
    await pick('robot-a');await wait(7000);assert.equal(await openId(),'robot-a','no switch back');
    assert.deepEqual(await hubsOf('robot-a'),['s:'+SERIAL,'n:'+NAME],'the last robot used has the hub');assert.deepEqual(await hubsOf('robot-b'),[],'and no other');
    // Back to B by hand, so B has it again; then off the cable and onto A.
    await pick('robot-b');await soon('B has it again',async()=>(await hubsOf('robot-b')).length===2);await unplug();await pick('robot-a');

    // b. Over Wi-Fi only the hub's name comes: enough to open B.
    await said();await connect('wifi');await soon('Torque opens B over Wi-Fi',async()=>await openId()==='robot-b');await soon('read over Wi-Fi',async()=>/connected over Wi-Fi/.test(await page.textContent('#rs-plug span')));
    await connect(null);await soon('Wi-Fi gone',gone);await pick('robot-a');

    // d. Unsaved changes in Configure: no switch, no dialog, and the hub stays B's.
    await page.click('#setup-view .flow-steps [data-flow=configure]');await page.locator('.ce-main button',{hasText:/Motors/}).first().click();
    await page.click('.ce-main [data-ce-type="0"]');await page.click('.ce-menu [data-pick="goBILDA5202SeriesMotor"]');await page.waitForSelector('[data-ce-save][data-draft="1"]:not([disabled])');
    await connect('usb');await soon('read into A',async()=>/connected over USB-C/.test(await page.textContent('#rs-plug span')));await wait(7000);
    assert.equal(await openId(),'robot-a','unsaved Configure edits: no switch');assert.deepEqual(dialogs,[],'and no dialog');
    assert.deepEqual((await hubsOf('robot-b')).sort(),['n:'+NAME,'s:'+SERIAL],'the hub stays B’s');assert.deepEqual(await hubsOf('robot-a'),[]);
    // e. Read on Export, off Setup: matched once Setup shows.
    await page.click('[data-ce-cancel]');await unplug();await pick('robot-a');await said();
    await page.evaluate(()=>window.deck.page('export'));await page.waitForFunction(()=>state.page==='export');const reads=await app.evaluate(()=>global.__reads),aHub=(await dataOf('robot-a')).calibration?.hub;
    await connect('usb');await soon('read on Export',async()=>await app.evaluate(()=>global.__reads)>reads);await wait(1500);assert.equal(await openId(),'robot-a','nothing switches on Export');
    await page.evaluate(()=>window.deck.page('setup'));await soon('Torque opens B once Setup shows',async()=>await openId()==='robot-b');
    {const heard=[];await soon('it says so',async()=>(heard.push(...await said()),heard.some(t=>t.startsWith('Switched to “Robot B”'))));}
    assert.deepEqual((await dataOf('robot-a')).calibration?.hub,aHub,'the read on Export did not go into A');assert.deepEqual(await hubsOf('robot-a'),[]);
    // f. A hub B knows only by its name (a new serial): the first USB read has no name and a guessed configuration, then the full read comes.
    await unplug();await pick('robot-a');await said();const SERIAL2='99887766aabbccdd';await app.evaluate((_,s)=>{global.__serial=s;global.__guess=1;},SERIAL2);
    await connect('usb');await soon('Torque opens B on the full read',async()=>await openId()==='robot-b');await connected();
    assert.deepEqual(await hubsOf('robot-a'),[],'A claimed nothing from the read without the name');
    await soon('B has the new serial',async()=>(await hubsOf('robot-b')).includes('s:'+SERIAL2));assert.ok((await hubsOf('robot-b')).includes('n:'+NAME),'and keeps the name');
    assert.equal(await app.evaluate(()=>global.__guess),0,'the first read had no name');
    assert.deepEqual(errors,[]);console.log('A Control Hub opens its robot: all passed');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2400));process.exit(1);});
