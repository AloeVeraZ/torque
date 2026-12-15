'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Simulate with a swerve robot that has no CAD of its own: Lunala (tests/fixtures/lunala-kiwi-swerve.json's robot: a kiwi
// swerve, three coaxial modules), the same robot saved with no look of its own (plain: a swerve is never drawn as the
// Strafer kit, a mecanum chassis), and a 4-module differential swerve. Each plans a short route, runs it, and the 3D view
// draws the swerve's own modules, with no error on the page. Screenshots go to test-results/swerve-simulate/.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/swerve-simulate-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const C=require('../ui/sim-config.js');
const root=path.resolve(__dirname,'..'),out=path.join(root,'test-results/swerve-simulate');fs.mkdirSync(out,{recursive:true});
const lunala=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/lunala-kiwi-swerve.json'),'utf8')).robot;
const {appearance:_,...plainLunala}=lunala;
const ROBOTS=[['lunala',{...lunala,appearance:'plain'},'swerve 3'],['lunala-no-look',C.robot(plainLunala,'ftc'),'swerve 3'],['diff-swerve',C.robot({drivetrain:'diffSwerve',length:17,width:17,appearance:'plain'},'ftc'),'swerve 4']];
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-swerve-sim-')),env={...process.env,DECK_HEADLESS:'1',DECK_TEST_SETUP:'1',DECK_DATA_DIR:data};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1400,height:900});
    await page.evaluate(()=>window.deck.page('simulation'));await page.waitForTimeout(1000);
    assert.equal(C.robot(plainLunala,'ftc').appearance,'plain','with no look of its own, a kiwi swerve is plain: never the goBILDA Strafer, a mecanum kit');
    for(const [name,robot,drawn] of ROBOTS){
      // The robot goes into the saved project (and its entry in the robot library), with no CAD, on an empty field.
      const was=await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2'))),p={...was,robot,model:null,robotPreset:null},lay=p.layouts.find(l=>l.id===p.active);
      Object.assign(lay,{field:'empty',width:144,height:144,zones:[],start:{x:58,y:64,heading:0},pins:[{x:80,y:64},{x:80,y:80}]});delete lay.route;
      p.setups=(p.setups||[]).map(s=>s.id===p.setupId?{...s,data:{...s.data,robot,model:null,robotPreset:null,layouts:p.layouts,active:p.active}}:s);
      await page.evaluate(j=>{localStorage.setItem('deck-simulation-project-v2',j);const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='deck-simulation-project-v2')return;return set.call(this,k,v);};},JSON.stringify(p));
      await page.reload();await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('deck-simulation-project-v2')).robot.drivetrain),robot.drivetrain,`${name}: the swerve opens`);
      await page.evaluate(()=>window.deck.page('simulation'));await page.waitForFunction(()=>state.page==='simulation');
      await page.waitForFunction(()=>document.querySelector('#sim-telemetry')?.children.length>0,null,{timeout:90000});
      await page.click('button[data-tab=plan]');await page.waitForFunction(()=>/Route ready/.test(document.querySelector('#sim-plan-status')?.textContent||''),null,{timeout:60000});
      await page.click('button[data-tab=run]');await page.locator('[data-view="3d"]').click();
      await page.waitForFunction(d=>document.querySelector('#sim-3d')?.dataset.robot===d,drawn,{timeout:30000}).catch(()=>{});
      assert.equal(await page.evaluate(()=>document.querySelector('#sim-3d')?.dataset.robot),drawn,`${name}: the 3D view draws the swerve's own modules`);
      const box=await page.locator('#sim-3d canvas').first().boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);for(let i=0;i<7;i++){await page.mouse.wheel(0,-250);await page.waitForTimeout(100);}
      await page.selectOption('#sim-speed','1');await page.click('#sim-run');await page.waitForTimeout(1500);await page.screenshot({path:path.join(out,`${name}-3d.png`)});
      await page.waitForFunction(()=>/Finished in/.test(document.querySelector('#sim-run-status')?.textContent||''),null,{timeout:90000});
      const report=await page.locator('#sim-run-status').innerText();assert.match(report,/No zones touched/,`${name}: ${report}`);assert.ok(Number(/Ended ([\d.]+) in/.exec(report)[1])<1.5,`${name}: ${report}`);
      await page.locator('[data-view="2d"]').click();await page.waitForTimeout(500);await page.screenshot({path:path.join(out,`${name}-2d.png`)});
      console.log(`PASS: ${name} (${robot.drivetrain}): planned, ran (${report.split('\n')[0]}), drawn as ${drawn}.`);}
    assert.deepEqual(errors,[],'no errors on the page');
    console.log('PASS: no errors on the page.');
  }catch(e){console.error(e);process.exitCode=1;}finally{await app.close();}
})();
