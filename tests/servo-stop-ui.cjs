// Exercise the desktop's real IPC cancellation paths with an in-memory hub and socket.
'use strict';
const {env}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
(async()=>{
  const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-stop-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:env({DECK_HEADLESS:'1',DECK_DATA_DIR:dir})});
  try{
    const p=await app.firstWindow();
    await p.waitForFunction(()=>window.deck&&typeof state==='object');
    await app.evaluate((_,root)=>{
      const link=process.mainModule.require(root+'/src/robot-link.cjs');
      const {UsbFtcSocket}=process.mainModule.require(root+'/src/ftc.cjs');
      const f=global.servoFixture={plans:[],starts:0,stops:0};
      link.usbLink=async()=>({link:0});
      link.servoTestCurrent=async()=>true;
      link.servoPlan=async plan=>{f.plans.push(plan);if(f.plans.length===1)await new Promise(resolve=>f.resume=resolve);};
      UsbFtcSocket.prototype.open=async()=>({close:async()=>{}});
      link.runServoTest=()=>{f.starts++;return {stop:()=>f.stops++,ended:new Promise(resolve=>f.finish=resolve)};};
    },root);
    await p.evaluate(()=>deck.page('setup'));
    const start=()=>p.evaluate(()=>deck.robotLink('servo-test-start',{host:'usb',port:1,live:true,us:1500}).catch(e=>e.message));
    const stop=()=>p.evaluate(()=>deck.robotLink('servo-test-stop'));
    const pending=start();
    for(let i=0;i<100&&!await app.evaluate(()=>!!global.servoFixture.resume);i++)await p.waitForTimeout(50);
    assert.match(await start(),/already running/);
    await stop();await app.evaluate(()=>global.servoFixture.resume());
    assert.match(await pending,/servo port is off/);
    assert.equal(await app.evaluate(()=>global.servoFixture.starts),0);
    assert.equal(await start(),true);
    await stop();
    assert.equal(await p.evaluate(()=>deck.robotLink('servo-test-set',{us:1750})),false);
    await p.waitForTimeout(1150);
    assert.deepEqual(await app.evaluate(()=>{const f=global.servoFixture;f.finish('stopped');return [f.starts,f.stops,f.plans.map(p=>p.seq)];}),[1,1,[0,0,1]]);
    console.log('PASS: STOP cancels startup and stops slider writes and heartbeats before the hub answers.');
  }finally{await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
