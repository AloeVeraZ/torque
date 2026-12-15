'use strict';
const {env:offline}=require('./no-robot.cjs');
const {_electron}=require(process.env.DECK_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
(async()=>{
  const root=path.join(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'torque-debug-session-'));
  const app=await _electron.launch({executablePath:process.env.DECK_ELECTRON,args:[root],env:offline({DECK_DATA_DIR:data,DECK_HEADLESS:'1'})});
  try{
    const page=await app.firstWindow();
    await page.waitForFunction(()=>typeof state==='object'&&!!hardware.model);
    const result=await page.evaluate(async()=>{
      const host=document.createElement('section');document.body.append(host);
      const project=DeckTestRobot.setup(),calls=[],frames=[];
      let target='A',held=false;
      const debug=DeckLiveDebug.create({host,native:true,project:()=>project,sessionTarget:()=>target,handoff:()=>held,
        link:()=>({host:'127.0.0.1',label:target}),api:{robotLink:async(action,data)=>{
          calls.push({action,...data});
          return action==='debug-current'?{current:true,opMode:'Debug'}:true;
        }}});
      debug.listen(f=>frames.push(f.t));
      const manifest={motors:[],servos:[],crservos:[],digital:[],touch:[],cameras:[],analog:[],i2c:[],hubs:[]};
      const emit=(session,t)=>{debug.event({session,manifest});debug.event({session,frame:{t,m:[],s:[],c:[],d:[],touch:[],a:[],i:[],b:[]}});};
      await debug.run();const first=calls.find(x=>x.action==='debug-start').session;
      emit(first,10);
      target='B';
      const oldFrame=debug.latest().frame;
      const staleSend=await debug.send('P');
      emit(first,20);
      await debug.run();const second=calls.filter(x=>x.action==='debug-start').at(-1).session;
      emit(first,30);debug.event({session:first,ended:'lost'});debug.event({target:'A',error:'Old hub crashed.'});emit(second,40);
      const newRunning=debug.running(),sentToB=await debug.send('P'),lastSend=calls.findLast(x=>x.action==='debug-send');
      held=true;
      const released=await debug.stop({confirm:true}),n=calls.length;
      await debug.run();await debug.begin();await debug.prepare('127.0.0.1','B');await debug.install();
      emit(second,50);
      const heldCalls=calls.slice(n).map(x=>x.action);
      held=false;await debug.run();
      return {oldFrame,staleSend,newRunning,sentToB,sentOnSecond:lastSend.session===second,frames,distinct:first!==second,
        oldStopped:calls.some(x=>x.action==='debug-stop'&&x.session===first),released,heldCalls,resumed:debug.running()};
    });
    assert.deepEqual(result,{oldFrame:null,staleSend:false,newRunning:true,sentToB:true,sentOnSecond:true,frames:[10,40],
      distinct:true,oldStopped:true,released:true,heldCalls:[],resumed:true});
    // Exercise the real renderer IPC handler with a local stand-in at the transport boundary.
    await app.evaluate(({app})=>{
      const req=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/package.json');
      const link=req('./src/robot-link.cjs');global.debugWire=[];
      link.runDebug=(_host,events)=>{
        const commands=[];let end;const ended=new Promise(resolve=>{end=resolve;});
        global.debugWire.push({events,commands});
        return {ended,stop:end,send:line=>{commands.push(line);return true;},abandon(){}};
      };
    });
    await page.evaluate(()=>window.deck.page('calibrate'));
    await page.waitForFunction(()=>state.page==='calibrate');
    await page.evaluate(()=>{window.wireEvents=[];window.deck.onRobotDebug(e=>window.wireEvents.push(e));});
    const wire=(action,data)=>page.evaluate(([a,d])=>window.deck.robotLink(a,d),[action,data]);
    await wire('debug-start',{host:'127.0.0.1',session:'fixture-A'});
    await wire('debug-stop',{session:'fixture-A'});
    await wire('debug-start',{host:'127.0.0.2',session:'fixture-B'});
    await app.evaluate(()=>{global.debugWire[0].events.onFrame({t:1});global.debugWire[1].events.onFrame({t:2});});
    await page.waitForFunction(()=>wireEvents.some(e=>e.frame?.t===2));
    assert.deepEqual(await page.evaluate(()=>wireEvents.filter(e=>e.frame).map(e=>e.session)),['fixture-A','fixture-B']);
    assert.equal(await wire('debug-send',{session:'fixture-A',line:'P'}),false);
    assert.equal(await wire('debug-stop',{session:'fixture-A'}),false);
    assert.equal(await wire('debug-send',{session:'fixture-B',line:'P'}),true);
    assert.deepEqual(await app.evaluate(()=>global.debugWire.map(s=>s.commands)),[[],['P']]);
    await wire('debug-stop',{session:'fixture-B'});
    console.log('Debug keeps commands and telemetry with their originating robot and waits through a tuner handoff.');
  }finally{await app.close();fs.rmSync(data,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
