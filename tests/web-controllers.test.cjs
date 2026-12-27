'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const available=fs.existsSync(require('node:path').resolve(__dirname,'../.cache/simulation-deps/node_modules/esbuild'));
const browserTest=(name,fn)=>test(name,{skip:available?false:'Build simulation dependencies first.'},fn);

function browser(featurePolicy,robot,preview,storage){
  const {SimEngine}=require('../src/sim-engine.cjs');
  const sim=new SimEngine({local:{},now:()=>0});
  sim.practice={phase:'teleop',neutralRequired:true};
  sim.playing=true;
  sim.config={robot:{}};
  const events={},on=(name,fn)=>{events[name]=fn;};
  let tick,time=0,notify,focus=true,modal=false,editing=false;
  const pad={index:0,id:'Test controller',mapping:'standard',connected:true,axes:[0,0,0,0],buttons:[]};
  const window={DeckKeyboard:require('../ui/keyboard-layout.js'),addEventListener:on,
    TorquePhysics:{onSim:fn=>{notify=fn;},practiceInput:p=>sim.practiceInput(p)}};
  const document={featurePolicy,hidden:false,addEventListener:on,querySelector:()=>modal,hasFocus:()=>focus,activeElement:{matches:()=>editing}};
  const code=require('../.cache/simulation-deps/node_modules/esbuild').buildSync({
    entryPoints:[require.resolve('../web/controllers.js')],bundle:true,write:false,external:['node:fs'],
    format:'iife',globalName:'api',platform:'browser'
  }).outputFiles[0].text;
  const navigator={getGamepads:()=>[pad]};
  const {controllers}=vm.runInNewContext(code+';api',{window,document,navigator,requestAnimationFrame:fn=>{tick=fn;}});
  const api=controllers({read:(key,fallback)=>key==='keyboard'?0:fallback,write(){},...storage,practice:()=>!robot&&!preview,robot,preview});
  function poll(){tick(time+=40);}
  function key(code,type='keydown',extra={}){
    let prevented=false;
    events[type]({target:{closest:()=>modal},code,key:code,repeat:false,preventDefault:()=>{prevented=true;},...extra});
    poll();return prevented;
  }
  return {sim,pad,api,poll,key,navigator,document,window,drive:playing=>notify({type:'frame',playing,practice:sim.practice}),
    focus(v){focus=v;if(!v)events.blur();poll();},
    dialog(v){modal=v;if(v)events.focusin();else events.close();poll();},
    edit(v){editing=v;events.focusin();poll();}};
}

browserTest('TeleOp requires actual centered input after losing focus, opening dialogs or assigning a controller',async()=>{
  const {pad,poll,sim,focus,dialog,api}=browser();
  poll();pad.axes[1]=-1;poll();assert.equal(sim.manualInput.y,1);
  for(const change of [v=>focus(!v),dialog,async v=>{await (v?api.controllerCapture(1):api.controllerCancel());poll();}]){
    await change(true);poll();assert.equal(sim.manualInput,null);
    await change(false);poll();assert.equal(sim.practice.neutralRequired,true);
    assert.equal(sim.manualInput,null);
    pad.axes[1]=0;poll();pad.axes[1]=-1;poll();assert.equal(sim.manualInput.y,1);
  }
  await api.controllerCalibration(1,.1);poll();
  assert.equal(sim.practice.neutralRequired,true);
  assert.equal(sim.manualInput,null);
});

browserTest('keyboard controls consume mapped keys only in active TeleOp and the controller monitor',async()=>{
  const {api,sim,drive,key,focus,dialog,edit,poll}=browser();
  await api.controllerSource('keyboard');
  assert.equal(key('Enter'),false);
  drive(true);poll();
  for(const code of ['Space','Enter','ArrowRight']){
    assert.equal(key(code),true);
    key(code,'keyup');
  }
  assert.equal(key('KeyW'),true);assert.equal(sim.manualInput.y,1);
  focus(false);focus(true);
  key('KeyW','keydown',{repeat:true});assert.equal(Math.abs(sim.manualInput.y),0);
  key('KeyW','keyup');key('KeyW');assert.equal(sim.manualInput.y,1);
  edit(true);assert.equal(key('Space'),false);edit(false);
  assert.equal(key('KeyW','keydown',{ctrlKey:true}),false);
  assert.equal(key('KeyZ'),false);
  drive(false);assert.equal(key('Enter'),false);
  dialog(true);assert.equal(key('Space'),true);
  assert.equal((await api.controllerInfo()).readings[0].buttonPressed[0],true);
  dialog(false);assert.equal((await api.controllerInfo()).readings[0].buttonPressed[0],false);
});

browserTest('Cmd lets go of every held key, since macOS never says a key came up while Cmd is down',async()=>{
  const {api,sim,drive,key,poll}=browser();await api.controllerSource('keyboard');drive(true);poll();
  key('KeyW');assert.equal(sim.manualInput.y,1);
  key('MetaLeft','keydown',{key:'Meta'});assert.equal(Math.abs(sim.manualInput.y),0);
  key('MetaLeft','keyup',{key:'Meta'});assert.equal(Math.abs(sim.manualInput.y),0);
  key('KeyW');assert.equal(sim.manualInput.y,1,'a fresh press drives again');
});

browserTest('Export → TeleOp → Controls hears the keyboard, and lets go of it when it is left',async()=>{
  let shows=true;const {api,key,dialog,edit,poll}=browser(undefined,undefined,()=>shows),y=async()=>(await api.controllerInfo()).readings[0].axes[1];
  await api.controllerSource('keyboard');poll();
  assert.equal(key('KeyW'),true);assert.equal(await y(),-1);
  shows=false;poll();assert.equal(Math.abs(await y()),0);key('KeyW','keyup');assert.equal(key('KeyW'),false,'not on another page');shows=true;poll();
  const onButton={closest:s=>s.startsWith('button')};
  for(const [code,k] of [['Space',' '],['Enter','Enter']])assert.equal(key(code,'keydown',{key:k,target:onButton}),false,'they press the button that has focus');
  edit(true);assert.equal(key('KeyW'),false);edit(false);
});

browserTest('blocked gamepad access clears stale practice input and leaves the keyboard available',async()=>{
  const {navigator,sim,pad,poll,api,drive,key}=browser();
  poll();pad.axes[1]=-1;poll();assert.equal(sim.manualInput.y,1);
  navigator.getGamepads=()=>{throw new DOMException('Blocked','SecurityError');};
  poll();assert.equal(sim.manualInput,null);
  await api.controllerSource('keyboard');
  drive(true);poll();key('KeyW');assert.equal(sim.manualInput.y,1);
});

browserTest('a known gamepad policy restriction prevents polling entirely',async()=>{
  const {navigator,poll,api}=browser({allowsFeature:key=>key!=='gamepad'});
  let requests=0;
  navigator.getGamepads=()=>{requests++;return [];};
  poll();poll();await api.controllerInfo();
  assert.equal(requests,0);
});

// Drive's Driver Station (web/station.js) gets User 1 and User 2 from station.input(). can MOVE THE ROBOT: everything in doubt is at rest.
browserTest('Drive\'s Driver Station gets the controllers Settings → Controllers picked, at rest unless Drive shows a robot with nothing over it',async()=>{
  let robot=false;const b=browser(undefined,()=>robot),{api,pad,poll,document}=b,station=api.station,heard=[];
  station.onInput(c=>heard.push(c));
  const rest=c=>c.pads[0].axes.every(v=>v===0)&&c.pads[0].buttons.every(x=>!x.pressed&&x.value===0);
  poll();pad.axes[1]=-1;pad.buttons=[{value:1,pressed:true,touched:true}];poll();
  assert.equal(station.input().paused,true);assert.ok(rest(station.input()),'no robot: at rest');assert.equal(station.input().slots[0].id,'Test controller');
  robot=true;poll();let c=station.input();assert.equal(c.paused,false);assert.equal(c.pads[0].axes[1],-1);assert.equal(c.pads[0].buttons[0].pressed,true);
  assert.ok(Math.abs(c.at-Date.now())<1000);assert.equal(heard.at(-1),c);
  const n=heard.length;poll();assert.equal(heard.length,n,'only a change is told');
  b.dialog(true);assert.equal(station.input().paused,true);assert.ok(rest(station.input()),'a dialog is open');b.dialog(false);
  assert.equal(station.input().paused,false);
  document.hidden=true;poll();assert.ok(rest(station.input()),'the tab is hidden');document.hidden=false;poll();
  b.focus(false);assert.ok(rest(station.input()),'another window has the keys');b.focus(true);
  b.edit(true);assert.ok(rest(station.input()),'someone types in the page');b.edit(false);
  assert.equal(station.input().paused,false);
});

browserTest('Drive\'s Driver Station follows the controllers the gamepad list gives and the one a press assigns',async()=>{
  const {api,pad,poll,navigator}=browser(undefined,()=>true),station=api.station;
  const other={index:1,id:'Other controller',mapping:'standard',connected:true,axes:[0,0,0,0],buttons:[{value:0,pressed:false,touched:false}]};
  navigator.getGamepads=()=>[pad,other];poll();
  assert.equal(station.input().slots[0].id,'Test controller');
  station.capture(1);poll();assert.ok(station.input().pads.every(p=>!p||p.axes.every(v=>v===0)),'at rest while it waits for a press');
  other.buttons=[{value:1,pressed:true,touched:true}];poll();other.buttons=[{value:0,pressed:false,touched:false}];poll();
  assert.equal(station.input().slots[0].id,'Other controller');assert.equal(station.input().pads[0].id,'Other controller');
});

browserTest('A User button in the Driver Station tells the page which controller dialog to open, as the desktop does',async()=>{
  const {api}=browser(undefined,()=>true),heard=[],stop=api.onControllerCapture(info=>heard.push(info));
  api.station.capture(2);
  assert.equal(heard.length,1);assert.equal(heard[0].monitorSlot,2);assert.equal(heard[0].capture?.slot,2);
  stop();api.station.capture(1);assert.equal(heard.length,1,'stopped');
});

browserTest('A key pressed in the Driver Station counts only while the keyboard is a controller and Drive shows a robot',async()=>{
  let robot=false;const {api,poll}=browser(undefined,()=>robot),station=api.station;
  const y=async()=>(await api.controllerInfo()).readings[0]?.axes[1]||0;
  station.key({type:'keydown',code:'KeyW',key:'w'});poll();assert.equal(station.input().keyboardKeys.length,0);
  await api.controllerSource('keyboard');poll();assert.ok(station.input().keyboardKeys.includes('KeyW'));
  station.key({type:'keydown',code:'KeyW',key:'w'});poll();assert.equal(await y(),0,'no robot');
  robot=true;poll();station.key({type:'keydown',code:'KeyW',key:'w',repeat:true});poll();assert.equal(await y(),0,'a repeat is not a press');
  station.key({type:'keydown',code:'KeyW',key:'w'});poll();assert.equal(await y(),-1);assert.equal(station.input().pads[0].axes[1],-1);
  station.release();poll();assert.equal(await y(),0,'let go');assert.equal(station.input().pads[0].axes[1],0);
  station.key({type:'keydown',code:'KeyW',key:'w',repeat:true});poll();assert.equal(await y(),0,'a held key needs a fresh press');
  station.key({type:'keyup',code:'KeyW',key:'w'});station.key({type:'keydown',code:'KeyW',key:'w'});poll();assert.equal(await y(),-1);
  robot=false;poll();assert.equal(await y(),0,'leaving the robot lets go');
  await api.keybinds('listen',{on:true});robot=true;poll();assert.equal(station.input().keyboardKeys.length,0,'no keys while one is being bound');
  station.key({type:'keydown',code:'KeyW',key:'w'});poll();assert.equal(await y(),0);
});

browserTest('at a switch of connection (web/unplug.js), what is held does nothing until it has been let go',async()=>{
  const {api,pad,poll}=browser(undefined,()=>true),station=api.station;
  poll();pad.axes[1]=-1;poll();assert.equal(station.input().pads[0].axes[1],-1);
  station.block();assert.equal(station.input().pads[0].axes[1],0,'at once, before the next poll');
  poll();assert.equal(station.input().pads[0].axes[1],0,'still held');
  pad.axes[1]=0;poll();pad.axes[1]=-1;poll();assert.equal(station.input().pads[0].axes[1],-1);
});

// One browser storage for two Torque tabs, as web/runtime.js reads and writes it.
browserTest('Controller 1 starts on the keyboard and keeps an explicit switch to gamepad',async()=>{
  const store=storage(),open=()=>browser(undefined,undefined,undefined,store).api;
  const api=open();
  assert.equal((await api.controllerInfo()).keyboardSlot,1);
  await api.controllerSource('controller',1);
  assert.equal((await open().controllerInfo()).keyboardSlot,0);
});
const storage=(data={})=>({data,read:(k,fallback)=>k in data?JSON.parse(data[k]):fallback,write:(k,v)=>{data[k]=JSON.stringify(v);}});
const saved=store=>Object.keys(JSON.parse(store.data.profiles).profiles).sort();

browserTest('a choice made in one tab keeps the profiles and stick calibrations saved in another',async()=>{
  const store=storage({keyboard:"0"}),a=browser(undefined,undefined,undefined,store),b=browser(undefined,undefined,undefined,store);
  await a.api.keybinds('save-as',{slot:1,name:'Driver Ana'});
  await b.api.controllerSource('keyboard',2);assert.equal(JSON.parse(store.data.keyboard),2);
  await b.api.keybinds('save-as',{slot:2,name:'Driver Sam'});
  assert.deepEqual(saved(store),['Driver Ana','Driver Sam']);
  b.pad.id='Other';b.poll();a.poll();
  await a.api.controllerCalibration(1,.1);await b.api.controllerCalibration(1,.2);
  assert.deepEqual(Object.keys(JSON.parse(store.data.zones)).sort(),['Other','Test controller']);
});

browserTest('a profile another tab deleted leaves this tab on Default, so Delete cannot take that tab\'s profile',async()=>{
  const store=storage(),a=browser(undefined,undefined,undefined,store);
  await a.api.keybinds('save-as',{slot:1,name:'X'});
  const b=browser(undefined,undefined,undefined,store);
  await a.api.keybinds('delete',{slot:1});await a.api.keybinds('save-as',{slot:1,name:'Driver Ana'});
  await assert.rejects(b.api.keybinds('delete',{slot:1}),/Default cannot be deleted/);
  assert.deepEqual(saved(store),['Driver Ana']);
});

browserTest('with browser storage full a controller choice is still carried out, and the problem is said once',async()=>{
  const b=browser(undefined,()=>true,undefined,{write(){throw Error('exceeded the quota');}}),{api,pad,poll,window}=b,said=[];window.toast=t=>said.push(t);
  await api.controllerSource('keyboard',1);assert.equal((await api.controllerInfo()).keyboardSlot,1);
  await api.controllerSource('controller',1);let info=await api.controllerInfo();assert.equal(info.slots[0]?.id,'Test controller');
  pad.axes[1]=-1;poll();await api.controllerAutomatic();poll();assert.equal((await api.controllerInfo()).blocked.length,1);
  await api.keybinds('listen',{on:true});await api.keybinds('set',{slot:1,id:'b4',code:'KeyZ'});
  info=await api.controllerInfo();assert.equal(info.keybindListening,false);assert.equal(info.keybinds.active[1],'My keybinds');
  assert.equal(said.length,1);assert.match(said[0],/no room to save/);
});
