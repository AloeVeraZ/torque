'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const available=fs.existsSync(require('node:path').resolve(__dirname,'../.cache/simulation-deps/node_modules/esbuild'));
const browserTest=(name,fn)=>test(name,{skip:available?false:'Build simulation dependencies first.'},fn);

function browser(featurePolicy){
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
  const document={featurePolicy,addEventListener:on,querySelector:()=>modal,hasFocus:()=>focus,activeElement:{matches:()=>editing}};
  const code=require('../.cache/simulation-deps/node_modules/esbuild').buildSync({
    entryPoints:[require.resolve('../web/controllers.js')],bundle:true,write:false,external:['node:fs'],
    format:'iife',globalName:'api',platform:'browser'
  }).outputFiles[0].text;
  const navigator={getGamepads:()=>[pad]};
  const {controllers}=vm.runInNewContext(code+';api',{window,document,navigator,requestAnimationFrame:fn=>{tick=fn;}});
  const api=controllers({read:(_,fallback)=>fallback,write(){},practice:()=>true});
  function poll(){tick(time+=40);}
  function key(code,type='keydown',extra={}){
    let prevented=false;
    events[type]({target:{closest:()=>modal},code,key:code,repeat:false,preventDefault:()=>{prevented=true;},...extra});
    poll();return prevented;
  }
  return {sim,pad,api,poll,key,navigator,drive:playing=>notify({type:'frame',playing,practice:sim.practice}),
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
