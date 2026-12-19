'use strict';
// Recreate an early browser clone in a disposable profile from the current demo.
// No project dumps or private CAD bytes belong in the test source.
const {env}=require('./no-robot.cjs');
const {isolate}=require('./fixtures/web-browser.cjs');
const {serve}=require('../tools/web.cjs');
const {chromium}=require(process.env.DECK_PLAYWRIGHT||'../.cache/playwright/node_modules/playwright-core');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const key='deck-simulation-project-v2';
const oldId='29b87ac594627fc6e10288b13cf8de5d.glb';
const output=path.resolve(__dirname,'../test-results/web-migration');
(async()=>{
  if(!fs.existsSync(path.resolve(__dirname,'../ui/assets/robots/strafer.glb.gz'))){
    console.log('SKIP: no private Strafer model in this checkout.');return;
  }
  fs.mkdirSync(output,{recursive:true});
  const server=serve(undefined,0);
  let browser,p;
  try{
    await new Promise(resolve=>server.once('listening',resolve));
    const url='http://127.0.0.1:'+server.address().port+'/torque/';
    browser=await chromium.launch({channel:'chrome',headless:true,env:env(),args:['--enable-unsafe-swiftshader']});
    const ctx=await browser.newContext({viewport:{width:1280,height:800}});
    await isolate(ctx,url);
    // Apply each fixture before the page reads storage, after outgoing autosaves.
    await ctx.addInitScript(key=>{
      const fixture=sessionStorage.getItem('migration-fixture');
      if(fixture){sessionStorage.removeItem('migration-fixture');localStorage.setItem(key,fixture);}
    },key);
    const errors=[];
    p=await ctx.newPage();p.setDefaultTimeout(45000);
    p.on('pageerror',e=>errors.push(e.message));
    const read=()=>p.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
    const shot=label=>p.screenshot({path:path.join(output,label+'.png'),animations:'disabled'});
    async function preview(name){
      await p.waitForFunction(name=>{
        const text=document.querySelector('#sim-mesh-size')?.textContent;
        return text?.includes(name)&&text.includes('in tall.');
      },name);
      // Setup opens on Connect; the model shows on Robot.
      await p.click('#sim-setup-step-robot');await p.locator('#sim-model-preview canvas').first().waitFor();
    }
    await p.goto(url);await p.click('#web-browser-store');await p.click('#robot-setup-tab');
    await preview('Strafer');
    const demo=await read();
    await p.click('#sim-setup',{button:'right'});await p.click('[data-setup-act=clone]');
    const name=p.getByLabel('Setup name',{exact:true});
    await name.fill('Team chassis');await name.press('Enter');
    await p.locator('#sim-setup strong').filter({hasText:'Team chassis'}).waitFor();
    await preview('Strafer');
    const clone=await read();
    assert.equal(clone.robotPreset,null);
    assert.notEqual(clone.setupId,demo.setupId);
    const {meta,rig,custom}=await p.evaluate(async()=>{
      const id='startermecanum',model=window.DeckRobotModel;
      const result=await window.deck.simFile('preset-robot',{id});
      const body=await model.bodyFromImport(result);
      // A student's differently sized CAD with the same display name must still load.
      body.geometry.scale(.75,.75,1);
      const bytes=await model.toGlb(body.geometry);
      const custom=await window.deck.simFile('model-save',{name:'Starter Mecanum.glb',bytes});
      return {meta:window.DeckPresetRobots.model(id),rig:window.DeckPresetRobots.kinematics(id),custom};
    });
    assert.notEqual(custom.id,oldId);
    clone.robot.appearance='custom';
    clone.robot.massLb=12.5;
    clone.robot.driveRpm=435;
    clone.robot.sensorPlace={
      imu:{kind:'controlHub',x:.61,y:.709,z:3.434,from:'cad',part:'Control Hub'},
      pinpoint:{x:6.61,y:0,z:3.31,from:'cad',part:'Pinpoint',a:'up',b:'left'}
    };
    clone.model={...meta,id:oldId,drivetrain:'mecanum'};
    clone.kinematics={...rig,model:oldId};
    assert.equal(rig.joints.length,4);
    async function load(project,label){
      const {setups,...data}=project;
      setups.find(s=>s.id===project.setupId).data=data;
      await p.evaluate(value=>sessionStorage.setItem('migration-fixture',value),JSON.stringify(project));
      await p.reload();await p.click('#robot-setup-tab');
      await p.locator('#sim-setup strong').filter({hasText:'Team chassis'}).waitFor();
      await preview(project.model.id===oldId?'Strafer':'Starter Mecanum');
      await shot(label);
      const saved=await read();
      assert.equal(saved.setupId,clone.setupId);
      assert.equal(saved.robot.massLb,12.5);assert.equal(saved.robot.driveRpm,435);
      assert.equal(saved.setups.find(s=>s.id===demo.setupId).data.robot.massLb,demo.robot.massLb);
      if(project.model.id===oldId){
        assert.equal(saved.robot.appearance,'strafer');assert.equal(saved.model,null);
        assert.equal(saved.kinematics.model,null);
        assert.equal(saved.setups.find(s=>s.id===clone.setupId).data.model,null);
      }
      return saved;
    }
    const automatic=await load(structuredClone(clone),'automatic');
    assert.deepEqual(automatic.robot.sensorPlace,demo.robot.sensorPlace);
    assert.deepEqual(automatic.kinematics.joints,[]);
    const edited=structuredClone(clone);
    Object.assign(edited.robot.sensorPlace.imu,{from:'typed',x:2.5,y:1.5,z:3});
    edited.robot.sensorPlace.pinpoint.clicked=true;
    edited.kinematics.joints.push({id:'lift',type:'prismatic',name:'Team lift',axis:[0,0,1],source:'user'});
    const manual=await load(edited,'manual');
    assert.deepEqual(manual.robot.sensorPlace,edited.robot.sensorPlace);
    assert.deepEqual(manual.kinematics.joints.map(j=>j.id),['lift']);
    const team=structuredClone(clone);
    team.model.id=custom.id;team.kinematics.model=custom.id;
    const retained=await load(team,'custom');
    assert.equal(retained.robot.appearance,'custom');assert.equal(retained.model.id,custom.id);
    assert.equal(retained.model.name,'Starter Mecanum');
    assert.deepEqual(errors,[]);
    console.log('PASS: migrated legacy starter CAD and retained student settings, placements, joint and same-name custom CAD.');
  }catch(error){
    await p?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
    throw error;
  }finally{await browser?.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
