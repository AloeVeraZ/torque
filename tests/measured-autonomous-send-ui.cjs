'use strict';
const {env}=require('./no-robot.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const xml=require('../tools/ftc-sim.cjs').CONFIG_XML.replace(/^.*name="pinpoint".*\n/m,'            <Servo name="armServo" port="0" />\n');
const root=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'torque-measured-send-'));
(async()=>{
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:data})});
  try{
    const page=await app.firstWindow();
    await page.waitForFunction(()=>typeof state==='object'&&!!window.DeckHubMount&&!!window.DeckAutoCalibration);
    await app.evaluate(async({app,ipcMain},xml)=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json'),host='127.0.0.1';
      const {startOnBotJava}=req('./tools/ftc-sim.cjs'),{send,OnBotJava}=req('./src/robot-link.cjs');
      const onbot=await startOnBotJava({address:host,port:0});
      global.measuredSend={onbot,invocations:[]};
      ipcMain.removeHandler('robot-link');
      const mock = async(action,input)=>{
        if(action==='detect')return {usb:{found:false},wifi:{robot:true,reachable:true,host}};
        if(action==='read-all'&&global.measuredSend.offline)throw Error('Hub unreachable');
        if(action==='read-all')return {configurations:['Mock setup'],active:{name:'Mock setup'},files:{'Mock setup':global.measuredSend.changed||xml}};
        if(action==='send'){
          global.measuredSend.invocations.push(input);
          if(input.host!==host)throw Error('Unexpected robot destination.');
          return send(host,input.files,{client:new OnBotJava(host,{port:onbot.port}),backupDir:app.getPath('userData')});
        }
        return true;
      };
      ipcMain.handle('robot-link',async(_event,action,input)=>{
        try{return {ok:true,value:await mock(action,input)};}catch(e){return {ok:false,error:e.message};}
      });
    },xml);
    const fixture=await page.evaluate(xml=>{
      const A=window.DeckAutoCalibration,C=window.DeckSimConfig,F=window.DeckSimFtc;
      const p={version:2,controller:'ftc',setupDone:true,setupId:'measured-send',setupName:'Measured send',robot:C.robot({drivetrain:'mecanum'},'ftc'),
        sensors:{localization:'encoders'},active:'blue',layouts:[{id:'blue',field:'empty',name:'Test route',start:{x:40,y:40,heading:90},
          zones:[{id:"wall",type:"rect",x:64,y:64,width:6,height:6,angle:0}],pins:[{x:40,y:64,action:'Arm up'},{x:64,y:64}]}],export:{className:'MeasuredRoute',packageName:'org.firstinspires.ftc.teamcode'}};
      p.kinematics={joints:[{id:'arm',name:'Arm',type:'revolute',axis:[0,1,0],lower:-10,upper:100,states:{up:45}}],
        actuators:[{id:'armServo',name:'Arm servo',joint:'arm',kind:'servo',model:'axon-max',device:'armServo',speed:90,servo:{center:.3}}]};
      const HS=window.DeckHubSetup,config=window.DeckRobotConfig.parse(xml);
      Object.assign(p,HS.apply(p,HS.plan(p,config)));
      const motors=F.hardware(p.robot,'encoders').drive.motors;
      const hardware=A.dependency(p,'drive'),at='2026-12-02T10:00:00.000Z';
      p.calibration={hub:{source:'usb',config,readout:HS.readout(config)},chassis:{turnTune:{v2:true,standard:{at,top:.45,least:.15,slowFrom:30,brake:.04,done:2}},byGeneral:{source:'control-hub',at,hardware,evidence:{
        wheels:Object.fromEntries(Object.entries(motors).map(([k,m])=>[k,{name:m.name,driveSign:m.mount}])),
        encoders:Object.fromEntries(Object.values(motors).map(m=>[m.name,{role:'drive',status:'observed',sign:1}])),
        heading:{name:'imu',kind:'hub'}
      }}}};
      A.acceptDrive(p,['forward','strafe'].flatMap((axis,i)=>[-1,1].map(sign=>({axis,ticks:sign*200,
        inches:sign*[4.25,7.125][i],hardware,source:'control-hub',kind:'marks',method:'powered'}))));
      p.setups=[{id:p.setupId,name:p.setupName,data:structuredClone(p)}];
      return JSON.stringify(p);
    },xml);
    await page.addInitScript(project=>localStorage.setItem('deck-simulation-project-v2',project),fixture);
    await page.reload();
    await page.waitForFunction(()=>!!window.deck&&typeof state==='object');
    await page.evaluate(()=>window.deck.page('simulation'));
    await page.waitForFunction(()=>/Route ready to run/.test(document.querySelector('#sim-plan-status')?.textContent),null,{timeout:12000});
    await page.evaluate(()=>window.deck.page('export'));
    await page.waitForSelector('#export-auto-tab-send[data-send-disabled="false"]',{timeout:8000}).catch(async err=>{
      const screen=await page.evaluate(()=>[state.page,document.querySelector('#export-link')?.textContent,document.querySelector('#export-auto')?.textContent,document.querySelector('#sim-run-status')?.textContent]);
      throw Error(screen.join('\n'),{cause:err});
    });
    assert.doesNotMatch(await page.locator('#export-auto').innerText(),/might run into something|both bumpers/);
    await page.press('#export-auto-tab-send','ArrowRight');
    await page.click('#sim-export-formats summary');
    const className=page.locator('#sim-export-class');
    await className.fill('RevisedAutoRoute');
    await className.blur();
    await page.waitForFunction(()=>document.querySelector('[data-at-code]')?.textContent.includes('class RevisedAutoRouteAuto '));
    await app.evaluate(({ipcMain})=>{
      ipcMain.removeHandler('sim-file');
      ipcMain.handle('sim-file',(_e,action,input)=>{
        if(action==='code-save'){global.measuredSend.saved=input;return {ok:true,value:'Mock source file'};}
        return {ok:true,value:null};
      });
    });
    const review=async()=>{
      const report=page.locator('dialog.at-review[open]');
      assert.match(await report.innerText(),/both bumpers/);
      assert.match(await report.innerText(),/Path 2 might run into something/);
      await report.locator('[value=continue]').click();
    };
    await page.click('#export-auto-tab-files');
    await page.waitForFunction(()=>document.querySelector('[data-at-saved]')?.textContent.includes('Saved'));
    assert.equal(await page.locator('#sim-export-ready,dialog.at-review').count(),0);
    await app.evaluate(()=>{global.measuredSend.offline=true;});
    await page.click('#export-auto-tab-send');
    await page.waitForFunction(()=>document.querySelector('[data-at-status]')?.textContent.includes('Hub unreachable'),null,{timeout:5000});
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(await app.evaluate(()=>{global.measuredSend.offline=false;return global.measuredSend.invocations.length;}),0);
    await page.click('#export-auto-tab-send');
    await page.click('dialog.at-review [value=cancel]');
    assert.equal(await app.evaluate(()=>global.measuredSend.invocations.length),0);

    await page.locator('#export-auto-tab-send').click();
    await review();await page.locator('#export-auto dialog[open] [data-at-go]').click();
    await page.waitForFunction(()=>/Built on the robot/.test(document.querySelector('[data-at-status]')?.textContent),null,{timeout:6000})
      .catch(async e=>{throw Error(await page.locator('#export-auto').innerText(),{cause:e});});
    const observed=await app.evaluate(()=>{
      const g=global.measuredSend;
      return {saved:g.saved,invocations:g.invocations,files:[...g.onbot.files.entries()],builds:g.onbot.counts.builds};
    });
    assert.equal(observed.builds,1);assert.equal(observed.invocations.length,1);
    const [rel,source]=Object.entries(observed.invocations[0].files).find(([key])=>key.endsWith('Auto.java'));
    assert.match(source,/joint0.setPosition/);
    assert.match(source,/actions.parts.checkHome/);
    assert.equal(observed.saved.name,'RevisedAutoRouteAuto.java');
    assert.equal(observed.saved.text,source,'Save and Send use the same generated code');
    assert.equal(observed.files.find(([key])=>key==='/src/'+rel)[1],source);
    const math=source.split('\n').filter(line=>/double (forward|left)=|DRIVE_ENCODER_SIGN/.test(line)).join('\n');
    assert.match(math,/\/4\*0\.02125/);
    assert.match(math,/\/4\*0\.035625/);
    assert.match(math,/DRIVE_ENCODER_SIGN/);
    assert.equal(await page.locator('#export-auto [data-at=send]').count(),0);
    await page.click('#export-auto-tab-send');
    const dialog=page.locator('dialog.at-review[open]');
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),dialog.locator('[data-open-cal]').click()]);
    assert.equal(await picker.element().getAttribute('accept'),'.torquecal');
    const calibration={format:'Torque calibration',version:1,drivetrain:'mecanum',settings:{turn:{top:.738,least:.12,brake:.002,slowFrom:50,done:2}}};
    calibration.settings.wheels=Object.fromEntries(['frontLeft','frontRight','backLeft','backRight'].map((k,i)=>[k,{balance:i===0?.939:1,kS:.02}]));
    await picker.setFiles({name:'test.torquecal',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(calibration))});
    await page.waitForSelector('dialog.at-review[open] :text("Calibration file loaded")',{timeout:6000});
    assert.match(await page.locator('[data-at-code]').textContent(),/turnTop=0\.738/);
    assert.match(await page.locator('[data-at-code]').textContent(),/DRIVE_BALANCE = \{0\.939/);
    await dialog.locator('[value=cancel]').click();
    assert.equal(await app.evaluate(()=>global.measuredSend.invocations.length),1);
    // A live configuration mismatch must fail before any new source file is uploaded.
    await app.evaluate((_e,changed)=>{global.measuredSend.changed=changed;},xml.replace('name="armServo" port="0"','name="armServo" port="1"'));
    await page.locator('#export-auto-tab-send').click();
    await review();await page.locator('#export-auto dialog[open] [data-at-go]').click();
    await page.waitForFunction(()=>/active configuration or route changed/.test(document.querySelector('[data-at-status]')?.textContent),null,{timeout:6000});
    assert.equal(await app.evaluate(()=>{global.measuredSend.changed=null;return global.measuredSend.invocations.length;}),1);
    await page.click('#export-tab-teleop');
    await page.click('[data-rt-view="send"]');
    assert.match(await page.innerText('#export-teleop'),/R704, R901/);
    assert.equal(await page.isChecked('[data-rt-auto]'),false);
    await page.check('[data-rt-auto]');
    await page.waitForFunction(()=>/On the robot as/.test(document.querySelector('[data-rt-status]')?.textContent),null,{timeout:6000}).catch(async e=>{throw Error(await page.innerText('#export-teleop'),{cause:e});});
    await page.uncheck('[data-rt-auto]');
    assert.equal(await app.evaluate(()=>global.measuredSend.invocations.length),2);
    console.log('Measured autonomous and opted-in TeleOp reached the mock OnBot Java server.');
  }finally{await app.evaluate(async()=>{await global.measuredSend?.onbot.close();}).catch(()=>{});await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(data,{recursive:true,force:true}));
