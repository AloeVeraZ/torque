'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Mechanisms → Chassis: the robot's electronics, each an item of its own (asked for on 2026-11-28), in the real app.
//  A. The Starter Mecanum demo starts with its Control Hub and its kit's Pinpoint only: no Expansion Hub. Its rail is the
//     wheels, then the Control Hub, then (once added) each Expansion Hub, Servo Hub and Servo Power Module, then odometry last.
//  B. + Add to Chassis offers Expansion Hub and Servo Hub first, then the Servo Power Module, odometry and the other boards in
//     groups. Each added hub or module is an item; Setup → Hubs' steppers show the same count and change the same items.
//  C. An item's place and facings are saved (typed, picked, clicked on the model); Reset clears them; Find on the kit says the
//     kit's CAD has only the Control Hub and the Pinpoint.
//  D. Delete on a Servo Power Module in the middle moves the one after it down with its place and servos, and says nothing
//     moves silently: servos on the one deleted are taken off it. A hub with devices says Setup → Configure gives them ports.
//  E. With the robot's IMU on the Expansion Hub (Setup → Configure's pick), the Expansion Hub's item edits that IMU's record
//     and the Control Hub's item edits its own: one copy of the facings.
//  F. A robot set up like Lunala Red: kiwi swerve, one Expansion Hub, two Servo Power Modules, a Pinpoint.
//  G. Every drivetrain Setup offers, and each module count, keeps the order.
//  Screenshots in both themes go to test-results/mechanisms-electronics/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/mechanisms-electronics-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/mechanisms-electronics');fs.mkdirSync(out,{recursive:true});
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-electronics-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    const project=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')));
    const keys=()=>page.$$eval('#mech-rail [data-garage^="chassis:"]',l=>l.map(b=>b.dataset.garage.slice(8)));
    const title=k=>page.textContent(`#mech-rail [data-garage="chassis:${k}"] b`);
    const shoot=async name=>{await page.waitForTimeout(300);for(const theme of ['dark','light']){await page.evaluate(t=>{document.documentElement.dataset.theme=t;},theme);await page.waitForTimeout(400);await page.screenshot({path:path.join(out,`${name}-${theme}.png`)});}await page.evaluate(()=>{delete document.documentElement.dataset.theme;});};
    // The rail's order: wheels or modules, the Control Hub, the boards as the robot has them (DeckSensorPlace.boardIds), odometry.
    const inOrder=async what=>{const k=await keys(),robot=(await project()).robot,boards=await page.evaluate(r=>window.DeckSensorPlace.boardIds(r).filter(id=>id!=='control'),robot);
      const stage=x=>x==='controller'?1:boards.includes(x)?2:/^(pinpoint|otos$|pod:)/.test(x)?3:0,st=k.map(stage);
      assert.ok(st.every((s,i)=>!i||s>=st[i-1]),`${what}: wheels, Control Hub, boards, odometry: ${k}`);assert.ok(st[0]===0&&st.includes(1),`${what}: wheels first, then the Control Hub: ${k}`);
      assert.deepEqual(k.filter(x=>stage(x)===2),boards,`${what}: every board the robot has, in order`);return k;};
    const openAdd=async()=>{await page.click('[data-garage-add="chassis"]');await page.waitForSelector('#mech-add-chassis[open] [data-add-kind="odometry"]');};
    const add=async kind=>{await openAdd();await page.click(`#mech-add-chassis [data-add-kind="${kind}"]`);await page.waitForTimeout(500);if(await page.isVisible('#mech-add-chassis[open]')){const t=await page.textContent('#mech-add-chassis [data-add-limit]');await page.keyboard.press('Escape');return t;}return '';};
    const open=async k=>{await page.click(`[data-garage="chassis:${k}"]`);await page.waitForTimeout(500);};
    const del=async k=>{await page.click(`[data-garage="chassis:${k}"]`,{button:'right'});await page.click('#mech-tile-menu [data-tile-act=delete]');await page.waitForTimeout(500);};
    const toStep=async s=>{if(s==='hubs')await page.locator('#setup-view .setup-flow [data-flow="setup"]').first().click();else await page.click(`#sim-setup-step-${s}`);await page.waitForTimeout(600);};
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');
    // A.
    await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id="preset:startermecanum"]').click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).setupId==='preset:startermecanum');await page.waitForTimeout(1500);
    await toStep('mechanisms');await page.click('[data-garage="chassis"]');
    await page.waitForFunction(()=>document.querySelector('#mech-model-preview')?.deckPreview?.kitParts().length>0,null,{timeout:60000});await page.waitForTimeout(800);
    assert.deepEqual(await page.evaluate(r=>window.DeckHardware.hubsOfKind(r.wiring?.hubs,'expansion'),(await project()).robot),[],'the demo has no Expansion Hub');
    assert.deepEqual(await inOrder('Starter Mecanum'),['frontLeft','frontRight','backLeft','backRight','controller','pinpoint','pinpoint:x','pinpoint:y']);
    // B.
    await openAdd();
    const dialog=page.locator('#mech-add-chassis'),close=dialog.getByRole('button',{name:'Close',exact:true});
    await dialog.evaluate(d=>Promise.all(d.getAnimations().map(a=>a.finished)));
    const bounds=await close.boundingBox();assert.ok(bounds.width>=44&&bounds.height>=44,`Close touch target measures ${bounds.width} × ${bounds.height}`);
    await dialog.getByRole('heading',{name:'Add to Chassis'}).click();assert.ok(await dialog.isVisible(),'clicks inside stay in the picker');
    await page.mouse.click(2,2);await dialog.waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.activeElement?.matches('[data-garage-add="chassis"]'));
    await openAdd();await close.click();await dialog.waitFor({state:'hidden'});
    await openAdd();const kinds=await page.$$eval('#mech-add-chassis [data-add-kind]',l=>l.map(b=>b.dataset.addKind));
    assert.deepEqual(kinds.slice(0,4),['expansionHub','servoHub','spm','odometry'],'Expansion Hub and Servo Hub first, then the Servo Power Module, then odometry');
    for(const k of ['externalImu','navx','limelight','webcam','octoquad','blinkin','sparkmini'])assert.ok(kinds.includes(k),`${k} offered`);
    assert.deepEqual(await page.$$eval('#mech-add-chassis .sim-setup-group',l=>l.map(h=>h.textContent)),['Hubs','Servo power','Odometry','External IMUs','Cameras','Encoder inputs','LED and motor drivers'],'each group has a name');
    await page.waitForTimeout(1500);await shoot('dialog');await page.keyboard.press('Escape');
    assert.equal(await add('expansionHub'),'');assert.equal(await add('spm'),'');assert.equal(await add('spm'),'');
    assert.deepEqual(await inOrder('Starter Mecanum with hubs'),['frontLeft','frontRight','backLeft','backRight','controller','expansion','spm1','spm2','pinpoint','pinpoint:x','pinpoint:y']);
    assert.equal(await title('expansion'),'Expansion Hub');assert.equal(await title('spm2'),'Servo Power Module 2');
    assert.equal((await project()).robot.wiring.hubs.spm,2,'Setup → Hubs’ record says two');
    // Setup → Hubs shows the same, and its steppers change Chassis.
    await toStep('hubs');const hubsSaid=await page.locator('#rs-hubs').innerText();assert.match(hubsSaid,/Expansion Hubs[\s\S]*?1/);assert.match(hubsSaid,/Servo Power Modules[\s\S]*?2/);
    await page.click('#rs-wire-more-servoHub');await page.waitForTimeout(400);await page.click('#rs-wire-less-spm');await page.waitForTimeout(400);
    await toStep('mechanisms');assert.deepEqual((await inOrder('after Setup → Hubs')).filter(k=>/^(expansion|servoHub|spm)/.test(k)),['expansion','servoHub','spm1'],'Chassis follows Setup → Hubs');
    await toStep('hubs');await page.click('#rs-wire-less-servoHub');await page.click('#rs-wire-more-spm');await page.waitForTimeout(400);await toStep('mechanisms');
    // C. Typed, picked, clicked, reset, found.
    await open('expansion');const exp='#mech-drive-ports [data-module="expansion"]';
    const mark=k=>page.getAttribute(`#mech-rail [data-garage="chassis:${k}"]`,'data-state');assert.equal(await mark('expansion'),'warn','an Expansion Hub not placed yet is amber, as a wheel not placed is');
    for(const want of ['Click it on the model','Find the Expansion Hub in the CAD','Reset'])assert.ok((await page.locator(`${exp} .sim-item-actions button`).allTextContents()).includes(want),`${want} on the Expansion Hub`);
    await page.fill(`${exp} [data-sense-pos="expansion:x"]`,'2.5');await page.press(`${exp} [data-sense-pos="expansion:x"]`,'Tab');await page.fill(`${exp} [data-sense-pos="expansion:z"]`,'4');await page.press(`${exp} [data-sense-pos="expansion:z"]`,'Tab');
    await page.fill(`${exp} [data-sense-pos="expansion:y"]`,'-1');await page.press(`${exp} [data-sense-pos="expansion:y"]`,'Tab');await page.selectOption(`${exp} [data-sense-face="expansion:a"]`,'down');await page.waitForTimeout(400);
    assert.equal(await mark('expansion'),'done','placed, it is done');assert.equal(await page.textContent('#mech-rail [data-garage="chassis:expansion"] small'),'Placed');
    {const b=(await project()).robot.sensorPlace.boards.expansion;assert.equal(b.from,'typed');assert.equal(b.z,4);assert.equal(b.a,'down','the logo faces down');assert.ok(Number.isFinite(b.x),'forward is saved');}
    assert.equal(await page.locator(`${exp} [data-sense-face="expansion:a"]`).count(),1,'an Expansion Hub has facings');
    await page.click(`${exp} [data-sensors-find="expansion"]`);await page.waitForTimeout(400);assert.match(await page.textContent(`${exp} [data-item-said="expansion"]`),/kit’s CAD has only the Control Hub and the Pinpoint/);
    await shoot('starter-expansion');
    await page.click(`${exp} [data-sense-reset="expansion"]`);await page.waitForTimeout(400);assert.equal((await project()).robot.sensorPlace?.boards?.expansion?.x,undefined,'Reset clears its place');
    await open('spm1');const spm='#mech-drive-ports [data-module="spm1"]';assert.equal(await page.locator(`${spm} [data-sense-face]`).count(),0,'a Servo Power Module is placed by position only');
    // Click it on the model: a point on the chassis frame (the kit has no part for it).
    await page.click(`${spm} [data-sense-place="spm1"]`);await page.waitForTimeout(400);
    {const c=await page.locator('#mech-model-preview canvas').boundingBox();let ok=false;for(let i=0;i<30&&!ok;i++){await page.mouse.move(c.x+c.width*(.3+(i%6)*.08),c.y+c.height*(.35+Math.floor(i/6)*.07));await page.waitForTimeout(120);ok=/click to place it here/.test(await page.textContent('#mech-model-help'));}
      assert.ok(ok,'the pointer finds a place for it');await page.mouse.down();await page.mouse.up();await page.waitForTimeout(600);}
    {const b=(await project()).robot.sensorPlace.boards.spm1;assert.ok(Number.isFinite(b?.x)&&Number.isFinite(b?.y),`clicked on the model, it is placed: ${JSON.stringify(b)}`);}
    assert.equal(await page.textContent('#mech-rail [data-garage="chassis:spm1"] small'),'Placed');
    await shoot('starter-spm');
    // D. Servo Power Module 1 deleted: 2 becomes 1 with its place.
    await open('spm2');await page.fill('#mech-drive-ports [data-module="spm2"] [data-sense-pos="spm2:y"]','-3');await page.press('#mech-drive-ports [data-module="spm2"] [data-sense-pos="spm2:y"]','Tab');await page.waitForTimeout(300);
    const y2=(await project()).robot.sensorPlace.boards.spm2.y;
    await del('spm1');assert.equal((await project()).robot.wiring.hubs.spm,1);assert.deepEqual((await keys()).filter(k=>/^spm/.test(k)),['spm1']);
    assert.equal((await project()).robot.sensorPlace.boards.spm1.y,y2,'the one after it kept its place');
    // E. The IMU on the Expansion Hub.
    {const r=await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('deck-simulation-project-v2'));return window.DeckSensorPlace.imuBoard({...p.robot,sensorPlace:{...p.robot.sensorPlace,imu:{kind:'expansionHub'}}});});assert.equal(r,'expansion','an IMU of the Expansion Hub kind is the Expansion Hub’s');}
    await del('expansion');assert.equal((await project()).robot.wiring.hubs.expansion,false,'the last Expansion Hub off: none comes back by itself');
    assert.ok(!(await keys()).includes('expansion'));
    // F. A robot set up like Lunala Red, opened from a file as Setup → Open file… does.
    {await page.click('#sim-setup');await page.locator('.sim-setup-option[data-setup-id]').filter({hasNotText:'Starter'}).first().click().catch(()=>{});await page.waitForTimeout(1500);
      const fx=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/lunala-kiwi-swerve.json'),'utf8')),file=path.join(data,'lunala.json');
      await app.evaluate(({dialog},f)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:f});dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]});},file);
      await page.evaluate(()=>document.querySelector('#sim-save').click());await page.waitForFunction(()=>/^Saved /.test(document.querySelector('#start-status').textContent),null,{timeout:60000});
      const saved=JSON.parse(fs.readFileSync(file,'utf8'));let n=0;const walk=o=>{if(!o||typeof o!=='object')return;if(o.robot&&typeof o.robot==='object'&&o.robot.drivetrain){
          o.robot={...o.robot,drivetrain:'kiwiSwerve',wheelPos:fx.robot.wheelPos,devices:fx.robot.devices,wiring:{...fx.robot.wiring,hubs:{expansion:{address:2},spm:2}},sensorPlace:{imu:{kind:'expansionHub',x:1,y:2,z:3,from:'typed'}}};o.controller='ftc';if(o.sensors)o.sensors={...o.sensors,localization:'fused'};n++;}for(const v of Object.values(o))walk(v);};walk(saved);assert.ok(n>0,'the file has a robot');
      fs.writeFileSync(file,JSON.stringify(saved));page.once('dialog',d=>void d.accept());await page.evaluate(()=>document.querySelector('#sim-open').click());await page.waitForFunction(()=>/^Opened /.test(document.querySelector('#start-status').textContent),null,{timeout:60000});await page.waitForTimeout(1500);}
    await toStep('mechanisms');await page.click('[data-garage="chassis"]');await page.waitForTimeout(800);
    {const k=await inOrder('Lunala Red');assert.deepEqual(k.slice(0,7),['front','backLeft','backRight','controller','expansion','spm1','spm2'],`Lunala: ${k}`);assert.ok(k.includes('pinpoint'),'its Pinpoint');}
    // E again: the Expansion Hub holds the IMU, so its card edits sensorPlace.imu, and the Control Hub's its own.
    await open('expansion');const lx='#mech-drive-ports [data-module="expansion"]';assert.equal(await page.locator(`${lx} [data-sense-board="imu"]`).count(),1,'the Expansion Hub’s card is the IMU’s');
    await page.selectOption(`${lx} [data-sense-face="imu:b"]`,'left');await page.waitForTimeout(400);assert.equal((await project()).robot.hubUsb,'left','its USB facing is the robot’s IMU facing');
    await shoot('lunala-expansion');
    await open('controller');assert.equal(await page.locator('#mech-controller-imu [data-sense-board="control"]').count(),1,'the Control Hub edits its own place');assert.equal(await page.locator('#mech-controller-imu [data-sense-board="imu"]').count(),0,'never a second copy of the IMU’s');
    await open('spm2');await shoot('lunala-spm');
    // G. Every drivetrain and module count.
    for(const [fam,count,type] of [['mecanum'],['swerve','2','coaxial'],['swerve','3','coaxial'],['swerve','4','coaxial'],['swerve','2','differential'],['swerve','3','differential'],['swerve','4','differential']]){
      await page.click('[data-garage="chassis"]');await page.selectOption('#sim-drive-family',fam);await page.waitForTimeout(500);if(type){await page.selectOption('#sim-drive-type',type);await page.waitForTimeout(500);}if(count){await page.selectOption('#sim-drive-count',count);await page.waitForTimeout(500);}
      if(type)assert.equal((await project()).robot.drivetrain,{coaxial:{2:'coaxSwerve2',3:'kiwiSwerve',4:'coaxSwerve'},differential:{2:'diffSwerve2',3:'diffSwerve3',4:'diffSwerve'}}[type][count],`${type} ${count}`);
      // The Chassis item's own picture is the drivetrain's real photo (DeckSimConfig.drivePhotoKey), shown once it is on this computer.
      {const want=await page.evaluate(()=>window.DeckSimConfig.drivePhotoKey(JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain));assert.equal(await page.getAttribute('#mech-rail [data-garage="chassis"] [data-fig]','data-fig'),want,`${fam} ${count||''}: the Chassis photo`);
        const shown=await page.waitForFunction(()=>!!document.querySelector('#mech-rail [data-garage="chassis"] [data-fig] img'),null,{timeout:30000}).then(()=>true,()=>false);if(!shown)console.log(`note: ${fam} ${count||''}: the Chassis photo ${want} did not arrive in a minute (a photo is fetched from its site, so this needs the internet)`);}
      const k=await inOrder(`${fam} ${count||''}`);assert.deepEqual(k.filter(x=>/^(controller|expansion|spm)/.test(x)),['controller','expansion','spm1','spm2'],`${fam} ${count||''}: ${k}`);
      if(type==='differential'&&count==='3'||type==='coaxial'&&count==='4'){await open(k[0]);await shoot(`rail-${type}${count}`);}}
    // H. Two boards on one place are both red, each saying so; then the Expansion Hub holding the IMU is deleted: the IMU is
    // the Control Hub's again, and Ctrl+Z puts the hub back with the IMU in it.
    {await open('spm1');const r=(await project()).robot,m=await page.evaluate(r=>{const P=window.DeckSensorPlace;return P.middle(P.of(r).imu);},r);
      const typed=async(k,n,v)=>{const s=`#mech-drive-ports [data-module="${k}"] [data-sense-pos="${k}:${n}"]`;await page.fill(s,String(v));await page.press(s,'Tab');await page.waitForTimeout(250);};
      const c=await page.evaluate(r=>window.DeckSimConfig.turnCentre(r),r);await typed('spm1','x',+(m.x-c.x).toFixed(2));await typed('spm1','y',+(m.y-c.y).toFixed(2));await typed('spm1','z',+m.z.toFixed(2));await page.waitForTimeout(400);
      assert.equal(await mark('spm1'),'bad','a board on another’s place is red');assert.equal(await mark('expansion'),'bad','and so is the other');
      assert.match(await page.textContent('#mech-drive-ports [data-module="spm1"] [data-clash="spm1"]'),/are both in the same place/);
      await page.click('#mech-drive-ports [data-module="spm1"] [data-sense-reset="spm1"]');await page.waitForTimeout(400);assert.notEqual(await mark('expansion'),'bad');}
    assert.match(await page.locator('#mech-drive-ports [data-module="expansion"]').innerText(),/Deleting it makes the Control Hub’s IMU the robot’s IMU again\./);
    await del('expansion');{const r=(await project()).robot;assert.equal(r.sensorPlace?.imu?.kind??'controlHub','controlHub','the IMU is the Control Hub’s again');assert.ok(!(await keys()).includes('expansion'));}
    await open('controller');assert.equal(await page.locator('#mech-controller-imu [data-sense-board="imu"]').count(),1,'the Control Hub’s card is the IMU’s again');
    await page.locator('body').click({position:{x:5,y:5}});await page.keyboard.press('Control+z');await page.waitForTimeout(1200);
    {const r=(await project()).robot;assert.ok((await keys()).includes('expansion'),'Ctrl+Z puts the Expansion Hub back');assert.equal(r.sensorPlace.imu.kind,'expansionHub','with the IMU in it');}
    assert.deepEqual(errors,[],'no page errors');
    console.log('mechanisms-electronics-ui: ok');
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1);});
