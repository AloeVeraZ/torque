'use strict';
const {ADB:NO_ROBOT_ADB}=require('./no-robot.cjs');// a stand-in ADB, so no real Control Hub on this computer is reached
// Setup → Configure's and Setup → Debug's motor check on a Control Hub that is only this test's: the robot-link answers and
// Torque Debug's lines are played here, with each motor's current and encoder following the power Torque sends it.
// The robot: left (port 0) and right (port 1) have their encoder cables crossed, arm (port 2) is wired right but stiff (it
// turns only above 60 %), and lift (port 3) has no power cable, its encoder cable still in.
//  A. With no robot, Check motors is off and says to connect first.
//  B. With a robot, Configure's Check motors runs each motor at the power on its slider (20 % at first), one at a time, each
//     ended with X, after one warning: the crossed encoders and the motor with no power cable show. arm's slider at 80 % turns
//     the stiff arm. Afterwards Torque Debug gives way again to what Setup asks of the robot (debug-release).
//  C. The results stay while the configuration is the same; an unsaved change turns the check off until Save.
//  E. Configure shows Setup → Debug's box under each port: a motor runs from its own hold-to-run slider. Servos go to either
//     end of the PWM range, a continuous servo spins for a second, and leaving the list lets the servos go (X). A ticked
//     Check shows a digital input's 1 or 0, an analog input's volts and the range seen, and an IMU's angles.
//  D. Setup → Debug: Check cables at the power the person sets (50 % at first, at most 100 %), warned once; the stiff arm is
//     offered Find response up to 100 %, and only that press raises the power. Check motors at 30 % finds the crossed encoders. Nothing in
//     Setup changes.
// DECK_ELECTRON=path/to/electron DECK_PLAYWRIGHT=path/to/playwright node tests/motor-check-ui.cjs
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright'),root=path.join(__dirname,'..'),wait=ms=>new Promise(r=>setTimeout(r,ms));
const soon=async(what,fn,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await fn().catch(()=>false))return;await wait(100);}throw Error(`Not within ${ms/1000} s: ${what}`);};
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<Robot type="FirstInspires-FTC">\n    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">\n        <LynxModule name="Control Hub" port="173">\n            <goBILDA5202SeriesMotor name="left" port="0" />\n            <goBILDA5202SeriesMotor name="right" port="1" />\n            <goBILDA5202SeriesMotor name="arm" port="2" />\n            <goBILDA5202SeriesMotor name="lift" port="3" />\n            <Servo name="claw" port="0" />\n            <ContinuousRotationServo name="spin" port="1" />\n            <DigitalDevice name="limit" port="1" />\n            <AnalogInput name="pot" port="0" />\n            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />\n        </LynxModule>\n    </LynxUsbDevice>\n</Robot>\n`;
(async()=>{
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'deck-motor-check-')),env={...process.env,DECK_HEADLESS:'1',DECK_DATA_DIR:data,ADB:NO_ROBOT_ADB};delete env.ELECTRON_RUN_AS_NODE;
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env});
  try{
    const page=await app.firstWindow(),errors=[],dialogs=[];page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.stack||e.message));
    page.on('dialog',d=>{dialogs.push(d.message());void d.accept();});
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);await page.setViewportSize({width:1280,height:800});
    await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false);});
    // The robot: unplugged until __plugged. Torque Debug's lines are recorded, and once it starts it sends its manifest and a frame
    // every 20 ms, reading one motor's current each 10 ms loop. A powered motor's encoder counts about 600 ticks a second at 20 %
    // into the port its encoder cable is in, and coasts to a stop.
    await app.evaluate(({ipcMain,BrowserWindow},{SERIAL,xml})=>{const g=global,usb={serial:SERIAL,devices:[],addresses:[],at:1};g.__sent=[];g.__power={left:0,right:0,arm:0,lift:0};g.__at=0;g.__servo=null;g.__cr=0;g.__limit=1;g.__pot=.5;
      const toAll=m=>{for(const w of BrowserWindow.getAllWindows())w.webContents.send('robot-link-debug',m);};
      const startDebug=()=>{if(g.__debug)return;const names=['left','right','arm','lift'],powered={left:1,right:1,arm:1,lift:0},encIn={left:'right',right:'left',arm:'arm',lift:'lift'},amps=names.map(()=>NaN),reads=names.map(()=>0),speed=names.map(()=>0),pos=names.map(()=>0);let turn=0,t=0;
        setTimeout(()=>{toAll({manifest:{deck:'debug',version:1,motors:names,servos:['claw'],crservos:['spin'],digital:['limit'],touch:[],cameras:[],analog:[{n:'pot'}],i2c:[{n:'imu',k:'imu'}],hubs:[{n:'Control Hub',address:173,parent:true}]}});
          g.__debug=setInterval(()=>{for(let k=0;k<2;k++){if(Date.now()-g.__at>300)for(const n of names)g.__power[n]=0;const m=turn++%names.length;amps[m]=powered[names[m]]?Math.abs(g.__power[names[m]])*1.2+.003:.002;reads[m]++;}
            const stiff={arm:.6};names.forEach((n,i)=>{const p=g.__power[n],b=stiff[n]||0;speed[i]+=((powered[n]?Math.sign(p)*Math.max(0,Math.abs(p)-b)*3000:0)-speed[i])*.25;pos[names.indexOf(encIn[n])]+=speed[i]*.02;});
            toAll({frame:{t:t+=20,loop:10,v:12.6,m:names.map((n,i)=>[Math.round(pos[i]),0,g.__power[n],amps[i],0,reads[i]]),s:[[g.__servo??NaN,g.__servo===null?0:1]],c:[g.__cr],d:[g.__limit],touch:[],a:[g.__pot],i:[{v:{yaw:12,pitch:-1.5,roll:.3,wx:0,wy:0,wz:0}}],on:[1],b:[]}});},20);},300);};
      ipcMain.removeHandler('robot-link');ipcMain.handle('robot-link',async(e,action,arg)=>{const ok=value=>({ok:true,value});if(!g.__plugged&&['detect','usb-status'].includes(action))return ok(action==='detect'?{usb:{found:false,message:'Not plugged in.'},wifi:{robot:false}}:{found:false});if(!g.__plugged)return {ok:false,error:'not plugged in'};
        if(action==='detect')return ok({usb:{found:true,serial:SERIAL},wifi:{robot:false}});if(action==='usb-status')return ok({found:true,serial:SERIAL});if(action==='usb-recover')return ok(null);
        if(action==='usb-watch')return ok({seq:1,at:Date.now(),usb:true,devices:[],hub:{serial:SERIAL,state:'device',model:null,vid:'2207',pid:'0011',usb:true},adb:{running:true,devices:[]},status:{found:true,serial:SERIAL},why:'+',drop:null,hubUsb:usb});
        if(action==='hub-usb')return ok(usb);if(action==='hub-usb-drops')return ok([]);if(action==='limelight')return ok({status:null});if(action==='hub-rc-up')return ok(true);
        if(action==='read-usb')return ok({serial:SERIAL,active:{name:'robot'},configurations:['robot'],files:{robot:xml}});if(action==='check')return ok([{name:'Robot Controller app',ok:true,detail:'FTC SDK 12.0'}]);
        if(action==='scan')return ok({portals:[{serial:'(embedded)',modules:[{address:173,parent:true}],servoHubs:[]}],others:[]});
        if(action==='debug-current')return ok({current:true,opMode:'TorqueDebug-x'});
        if(action==='debug-start'){startDebug();return ok(true);}
        if(action==='debug-send'){const line=arg?.line||'';g.__sent.push(line);const [c,n,v]=line.split('\t');if(c==='M'&&n in g.__power){g.__power[n]=+v;g.__at=Date.now();}if(c==='S'&&n==='claw')g.__servo=+v;if(c==='C'&&n==='spin')g.__cr=+v;if(c==='X'){for(const k of Object.keys(g.__power))g.__power[k]=0;g.__servo=null;g.__cr=0;}
          if(Object.values(g.__power).filter(Boolean).length>1)g.__twoAtOnce=true;return ok(true);}
        if(['debug-stop','debug-claim','debug-release'].includes(action)){g.__claim=action==='debug-claim'?true:action==='debug-release'?false:g.__claim;return ok(true);}return {ok:false,error:'not in this test: '+action};});},{SERIAL:'24677c4269e7e709',xml:XML});
    const cfg='#rs-step-configure',flow=step=>page.click(`#setup-view .setup-flow [data-flow="${step}"]`);
    const motors=async()=>{if(await page.locator(`${cfg} [data-ce-back]`).count())await page.click(`${cfg} [data-ce-back]`);await page.click(`${cfg} [data-ce-hub="0"]`);await page.click(`${cfg} [data-ce-family="motor"]`);};
    // A. No robot: the sample configuration, and Check motors is off with the words to connect first.
    await page.evaluate(()=>window.deck.page('setup'));await page.waitForFunction(()=>state.page==='setup');await flow('configure');await page.waitForSelector(`${cfg} [data-ce-family="motor"]`);await motors();
    await page.waitForSelector(`${cfg} [data-ce-motors-check]`);assert.equal(await page.isDisabled(`${cfg} [data-ce-motors-check]`),true,'off with no robot');
    assert.match(await page.textContent(`${cfg} .cal-wait:has(+ .ce-check-bar)`),/^Connect to the robot first/);
    // B. The robot answers. Its own configuration opens, with left and right.
    await app.evaluate(()=>{global.__plugged=true;});
    await soon('the robot’s configuration in Configure',async()=>(await page.textContent(`${cfg} .ce-bar`)).includes('robot')&&await page.locator(`${cfg} [data-ce-hub]`).count()>0);
    await motors();await soon('Check motors on',async()=>!(await page.isDisabled(`${cfg} [data-ce-motors-check]`)));
    // Configure runs each motor at the power beside its Check: 20 % at first, one at a time, after one warning.
    assert.match(await page.textContent(`${cfg} .ce-check-bar .hint`),/^Check runs one motor for about a second at the power beside it/);
    assert.deepEqual(await page.$$eval(`${cfg} [data-ce-power]`,l=>l.map(x=>[x.min,x.max,x.value])),[['20','100','20'],['20','100','20'],['20','100','20'],['20','100','20']]);
    await page.click(`${cfg} [data-ce-motors-check]`);
    await soon('every motor checked',async()=>{const t=await page.$$eval(`${cfg} .ce-check-result`,l=>l.map(x=>x.textContent));return t.length===4&&t.every(x=>x&&!x.startsWith('Checking'));},60000);
    assert.equal(dialogs.length,1,'warned once');
    const said=await page.$$eval(`${cfg} .ce-check-result`,l=>l.map(x=>x.textContent));
    assert.match(said[0],/encoder response came from port 1 \(right\)/);assert.match(said[1],/encoder response came from port 0 \(left\)/);assert.match(said[2],/no encoder moved/,'the stiff arm does not turn at 20 %');assert.equal(said[3],'Draws no current: check its power cable and port');
    const {sent,two}=await app.evaluate(()=>({sent:global.__sent,two:!!global.__twoAtOnce}));const pulses=sent.filter(l=>/^M\t/.test(l));
    assert.equal(two,false,'one motor at a time');assert.ok(pulses.length>=8&&pulses.every(l=>[0,.2].includes(+l.split('\t')[2])),`20 % only: ${pulses.slice(0,3)}`);
    for(const n of ['left','right','arm','lift']){const i=sent.lastIndexOf(`M\t${n}\t0`);assert.ok(i>=0,`${n} is stopped`);assert.equal(sent[i+1],'X',`X after ${n}`);}
    assert.deepEqual(await page.$$eval(`${cfg} .ce-check-result`,l=>l.map(x=>x.dataset.state)),['fix','fix','fix','fix']);
    await page.screenshot({path:path.join(root,'test-results','motor-check.png')}).catch(()=>{});
    await soon('Torque Debug given back to Setup',async()=>await app.evaluate(()=>global.__claim)===false,3000);
    const fault=page.locator('dialog[open][data-debug-prompt="lift"]');
    assert.match(await fault.innerText(),/Check the motor lift/);await fault.getByRole('button',{name:'Close',exact:true}).click();
    // arm's own slider at 80 %: only arm runs, at 80 %, and it turns.
    await app.evaluate(()=>{global.__sent=[];});await page.locator(`${cfg} [data-ce-power="2"]`).fill('80');assert.equal(await page.textContent(`${cfg} [data-ce-power="2"] + output`),'80 %');
    await page.click(`${cfg} [data-ce-motor-check="2"]`);await soon('arm checked at 80 %',async()=>/^Working/.test(await page.locator(`${cfg} .ce-check-result`).nth(2).textContent()),20000);
    {const s=await app.evaluate(()=>global.__sent),m=s.filter(l=>/^M\t/.test(l));assert.ok(m.length&&m.every(l=>l.startsWith('M\tarm\t')&&[0,.8].includes(+l.split('\t')[2])),`arm at 80 % only: ${m.slice(0,3)}`);}
    assert.equal(dialogs.length,1,'warned once only');
    // Debug's box under each motor: its readings, and its hold-to-run slider drives it from Configure.
    await soon('Debug’s readings under arm',async()=>/^-?\d+$/.test(await page.textContent(`${cfg} .ce-debug [data-live="m:arm:pos"]`)));
    await app.evaluate(()=>{global.__sent=[];});const hold=`${cfg} .ce-debug [data-hold="M"][data-name="arm"]`;
    await page.$eval(hold,el=>{el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));el.value='0.5';el.dispatchEvent(new Event('input',{bubbles:true}));});
    await soon('arm runs from its own port',async()=>(await app.evaluate(()=>global.__sent)).includes('M\tarm\t0.500'),3000);
    await page.$eval(hold,()=>document.dispatchEvent(new PointerEvent('pointerup')));await soon('and stops when let go',async()=>(await app.evaluate(()=>global.__sent)).at(-1)==='M\tarm\t0',3000);
    await page.screenshot({path:path.join(root,'test-results','configure-motors.png')}).catch(()=>{});
    // A redraw can remove a held slider without a pointerup or blur event.
    await app.evaluate(()=>{global.__sent=[];});
    await page.$eval(hold,el=>{el.value='0.5';el.dispatchEvent(new Event('input',{bubbles:true}));});
    await soon('arm running before navigation',async()=>(await app.evaluate(()=>global.__sent)).includes('M\tarm\t0.500'));
    await page.$eval(`${cfg} [data-ce-back]`,el=>el.click());
    await soon('arm released when its row disappears',async()=>(await app.evaluate(()=>global.__sent)).at(-1)==='M\tarm\t0');
    await motors();await app.evaluate(()=>{global.__sent=[];});
    await page.click(`${cfg} [data-ce-motor-check="2"]`);
    await soon('arm check starts',async()=>(await app.evaluate(()=>global.__sent)).includes('M\tarm\t0.800'));
    await page.click(`${cfg} [data-ce-back]`);
    await soon('leaving the motor list stops its check',async()=>(await app.evaluate(()=>global.__sent)).at(-1)==='X',650);
    // C. Away and back: still there. A new name is a change to save: the check is off until Save, and that motor's result goes.
    await motors();assert.match(await page.textContent(`${cfg} .ce-check-result`),/encoder response came from port 1/);
    await page.fill(`${cfg} #ce-name-0`,'drive');await page.press(`${cfg} #ce-name-0`,'Tab');await soon('the check waits for Save',()=>page.isDisabled(`${cfg} [data-ce-motors-check]`));
    assert.match(await page.textContent(`${cfg} .cal-wait:has(+ .ce-check-bar)`),/^Save first/);assert.equal(await page.textContent(`${cfg} .ce-check-result`),'','drive has not been checked');
    // E. Servos: either end of the PWM range. claw holds at 2400 µs; spin turns for a second at 600 µs, sent again every 100 ms.
    const family=async(f,bus)=>{if(await page.locator(`${cfg} [data-ce-back]`).count())await page.click(`${cfg} [data-ce-back]`);await page.click(`${cfg} [data-ce-family="${f}"]${bus===undefined?'':`[data-ce-bus="${bus}"]`}`);};
    await app.evaluate(()=>{global.__sent=[];});await family('servo');
    assert.deepEqual(await page.$$eval(`${cfg} [data-ce-servo]`,l=>l.map(x=>x.textContent)),['Minimum PWM, 600 µs','Maximum PWM, 2400 µs','Minimum PWM, 600 µs','Maximum PWM, 2400 µs']);
    assert.equal(await page.locator(`${cfg} .ce-debug [data-dial="claw"]`).count(),1,'Debug’s dial under claw');
    await page.click(`${cfg} [data-ce-servo="0|1"]`);await soon('claw at its maximum',async()=>await app.evaluate(()=>global.__servo)===1);
    await soon('claw says so',async()=>(await page.locator(`${cfg} [data-ce-servo="0|1"] ~ .ce-check-result`).textContent())==='At 2400 µs. It holds there until you leave this list.');
    await page.screenshot({path:path.join(root,'test-results','configure-servos.png')}).catch(()=>{});
    await page.click(`${cfg} [data-ce-servo="1|0"]`);await soon('spin has spun',async()=>/^Spun for a second at 600 µs/.test(await page.locator(`${cfg} [data-ce-servo="1|0"] ~ .ce-check-result`).textContent()),5000);
    {const s=await app.evaluate(()=>global.__sent);assert.ok(s.filter(l=>l==='C\tspin\t-1').length>=5,'sent again while it spins');assert.equal(s.filter(l=>l.startsWith('C\t')).at(-1),'C\tspin\t0');assert.equal(dialogs.length,1,'no second warning');}
    await page.click(`${cfg} [data-ce-back]`);await soon('servos let go on leaving the list',async()=>(await app.evaluate(()=>global.__sent)).at(-1)==='X');
    await family('servo');
    await page.click(`${cfg} [data-ce-servo="1|1"]`);await soon('spin started',async()=>await app.evaluate(()=>global.__cr)===1);
    await page.click(`${cfg} [data-ce-back]`);await soon('spin released on leaving the servo list',async()=>await app.evaluate(()=>global.__cr)===0,600);
    // A ticked Check shows Debug's box: a switch's 1 or 0, an analog input's volts and the range seen, an IMU's angles.
    const tick=async(f,key,bus)=>{await family(f,bus);assert.equal(await page.locator(`${cfg} .ce-debug`).count(),0,'nothing until ticked');await page.check(`${cfg} [data-ce-live="${key}"]`);};
    await tick('digital','digital|1|');const lamp=page.locator(`${cfg} .ce-debug [data-live="d:limit"]`);
    await soon('the switch reads 1',async()=>await lamp.textContent()==='1 · on');await app.evaluate(()=>{global.__limit=0;});await soon('the switch reads 0',async()=>await lamp.textContent()==='0 · off');
    await tick('analog','analog|0|');await app.evaluate(async()=>{for(const v of [2.8,1.2]){await new Promise(r=>setTimeout(r,300));global.__pot=v;}});
    await soon('volts with their range',async()=>await page.textContent(`${cfg} .ce-debug [data-live="a:pot"]`)==='1.200'&&await page.textContent(`${cfg} .ce-debug [data-live="a:pot:seen"]`)==='0.50–2.80 V',5000);
    await tick('i2c','i2c|0|0',0);await soon('the IMU’s angles',async()=>/Yaw °\s*12\.00[\s\S]*Pitch °\s*-1\.50[\s\S]*Roll °\s*0\.30/.test(await page.innerText(`${cfg} .ce-debug`)));
    await page.screenshot({path:path.join(root,'test-results','configure-live-checks.png')}).catch(()=>{});
    await page.uncheck(`${cfg} [data-ce-live="i2c|0|0"]`);assert.equal(await page.locator(`${cfg} .ce-debug`).count(),0,'gone when unticked');
    // D. Setup → Debug: Check cables, at the power the person sets. It warns once, never raises the power by itself, and offers
    // Find response up to 100 % for the stiff arm; only that press raises the power. Nothing in Setup changes.
    // What Torque keeps, less Debug's own note of which encoders it has seen count (the motors turn here first, since Configure's
    // check no longer turns them).
    const kept=()=>JSON.stringify(Object.entries(localStorage).filter(([k])=>k!=='torque-debug-sensing').sort()),before=await page.evaluate(kept);await app.evaluate(()=>{global.__sent=[];});
    await flow('debug');const box=n=>page.locator(`#cal-debug [data-port="motor:${n}"]`);await soon('Debug shows the motors',()=>box('arm').isVisible());
    await soon('Check cables on',async()=>!(await box('arm').locator('[data-cable-one]').isDisabled()));
    assert.equal(await page.inputValue('#cal-debug [data-cable-power]'),'50','50 % at first');
    await box('arm').locator('[data-cable-one]').click();await soon('arm checked',async()=>/^Runs, but no encoder moved/.test(await box('arm').locator('[data-cable-text]').textContent()),20000);
    assert.equal(dialogs.length,2,'Debug asks once');const retry=box('arm').locator('[data-cable-retry]');assert.equal(await retry.isVisible(),true,'Find response up to 100 % is offered');
    assert.equal(await retry.textContent(),'Find response up to 100 %');
    {const s=await app.evaluate(()=>global.__sent);assert.ok(s.filter(l=>/^M\t/.test(l)).every(l=>+l.split('\t')[2]<=.5),'50 % until the press');}
    const STIFF='Working at 70 %, but it did not turn at 50 %. Encoder on its own port. Check its wheel for rubbing, a tight bevel gear or a bent shaft.';
    await retry.click();await soon('arm checked at 70 %',async()=>(await box('arm').locator('[data-cable-text]').textContent())===STIFF,20000);
    assert.equal(await box('arm').locator('[data-cable-text]').getAttribute('data-state'),'fix');assert.equal(await retry.isVisible(),false,'not offered again');assert.equal(dialogs.length,2);
    {const s=await app.evaluate(()=>global.__sent);assert.ok(s.includes('M\tarm\t0.700'));const i=s.lastIndexOf('M\tarm\t0');assert.equal(s[i+1],'X');}
    // The person's own power: 30 % for every motor on the hub.
    await app.evaluate(()=>{global.__sent=[];});await page.fill('#cal-debug [data-cable-power]','30');await page.press('#cal-debug [data-cable-power]','Tab');
    await page.click('#cal-debug [data-cable-all]');await soon('every motor checked in Debug',async()=>(await page.$$eval('#cal-debug [data-cable-text]',l=>l.map(x=>x.textContent))).every(x=>x&&!x.startsWith('Checking')),60000);
    const dsaid=Object.fromEntries(await page.$$eval('#cal-debug [data-cable-text]',l=>l.map(x=>[x.dataset.cableText,x.textContent])));
    assert.match(dsaid.left,/encoder response came from port 1 \(right\)/);assert.match(dsaid.right,/encoder response came from port 0 \(left\)/);assert.equal(dsaid.lift,'Draws no current: check its power cable and port');
    assert.match(dsaid.arm,/^Runs, but no encoder moved/,'the stiff arm does not turn at 30 %');assert.equal(await retry.isVisible(),true);
    assert.match(await page.textContent('#cal-debug [data-cable-pairs]'),/Swap the encoder cables in port 0 and port 1/);
    {const sent=await app.evaluate(()=>global.__sent),pulses=sent.filter(l=>/^M\t/.test(l));assert.ok(pulses.length&&pulses.every(l=>[0,.3].includes(Math.abs(+l.split('\t')[2]))),`30 % only: ${pulses.slice(0,4)}`);assert.equal(await app.evaluate(()=>!!global.__twoAtOnce),false);
      for(const n of ['left','right','arm','lift']){const i=sent.lastIndexOf(`M\t${n}\t0`);assert.ok(i>=0);assert.equal(sent[i+1],'X',`X after ${n} in Debug`);}}
    // Never above 100 %, whatever is typed.
    await page.fill('#cal-debug [data-cable-power]','105');await page.press('#cal-debug [data-cable-power]','Tab');assert.equal(await page.inputValue('#cal-debug [data-cable-power]'),'100');
    assert.equal(await page.evaluate(kept),before,'Debug changed nothing that Torque keeps');
    await page.screenshot({path:path.join(root,'test-results','motor-check-debug.png')}).catch(()=>{});
    assert.deepEqual(errors,[]);console.log('Configure and Debug, motor check: all passed');
  }finally{await app.close().catch(()=>{});fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(String(e.stack||e).slice(0,2400));process.exit(1);});
