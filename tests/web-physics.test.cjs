'use strict';
// Exercise both halves of the browser bridge with the built worker in a
// separate JS realm. No app, hardware, network, process or require in it.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {build}=require('../tools/web-physics.cjs');
const built=['sim-runtime/torque-physics.cjs','ui/vendor/planning.cjs','.cache/simulation-deps/node_modules/esbuild']
  .every(file=>fs.existsSync(path.join(__dirname,'..',file)));
const skip=built?false:'Build simulation dependencies first with node tools/simulation/build.cjs.';

async function browser(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-worker-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  await build(dir);
  const source=name=>fs.readFileSync(path.join(dir,name),'utf8');
  let pump,time=0;
  class Worker{
    constructor(url){
      assert.equal(url.href,'https://example.test/torque/physics-worker.js');
      const scope={
        TextEncoder,TextDecoder,structuredClone,atob,btoa,performance:{now:()=>time},
        setInterval:fn=>(pump=fn),clearInterval:()=>{pump=null;},
        postMessage:message=>{
          const data=structuredClone(message);
          queueMicrotask(()=>this.onmessage?.({data}));
        }
      };
      scope.self=scope;
      vm.runInNewContext(source('physics-worker.js'),scope,{contextCodeGeneration:{strings:false,wasm:true}});
      this.postMessage=data=>scope.onmessage({data:structuredClone(data)});
    }
    terminate(){pump=null;this.onmessage=null;}
  }
  const window={},document={currentScript:{src:'https://example.test/torque/physics.js'}};
  vm.runInNewContext(source('physics.js'),{window,document,Worker,URL});
  const api=window.TorquePhysics,events=[];
  api.onSim(e=>events.push(e));
  t.after(()=>api.close());
  async function advance(){
    time+=40;
    pump();
    await new Promise(resolve=>setImmediate(resolve));
  }
  return {...api,events,advance};
}

test('offline worker drives odometry routes, preserves practice input, and runs timed and 3D physics',{skip},async t=>{
  const P=require('../ui/sim-planner.js');
  const {sim,events,practiceInput,advance,close}=await browser(t);
  const robot={intake:'sloped',length:14.5,width:16.5,massLb:23.5,driveRpm:500};
  const start={x:25,y:72,heading:0},pins=[{x:60,y:72,wait:.5,turn:45},{x:85,y:97}];
  const info=await sim('load',{robot,field:'empty',start,sensors:{localization:'odometry'}});
  const route=P.plan({start,pins,zones:[]},info.footprint,[],info.bounds);
  const program={kind:'route',route};
  const preview=await sim('preview',{program,timing:{autoSeconds:12,transitionSeconds:0}});
  assert.equal(preview.ok,true,preview.error);
  assert.ok(preview.frames.some(f=>f.wait?.remaining>0));
  const result=preview.frames.at(-1).result;
  assert.equal(result.reason,'finished');
  assert.ok(P.dist(result.truth,pins[1])<1&&Math.abs(result.truth.heading-45)<2);
  assert.notEqual(result.truth.x,result.estimate.x);
  const [trial]=await sim('evaluate',[route]);
  assert.equal(trial.ok,true,trial.error);
  assert.equal(trial.time,result.time);
  assert.ok(events.some(e=>e.type==='optimize'&&e.index===0));
  const frame=()=>events.findLast(e=>e.type==='frame');
  assert.equal(frame().time,0,'preview and trials leave the visible robot alone');
  assert.match((await sim('run',program)).program,/browser/);
  await advance();await advance();
  await sim('pause');
  assert.ok(frame().time>0&&!frame().playing);
  await sim('play');
  await sim('stop');
  for(const kind of ['source','opmode','motionmodule'])await assert.rejects(sim('run',{kind}),/desktop/);
  await sim('practice',{mode:'teleop'});
  practiceInput({mapping:'standard',axes:[0,0,0]});
  practiceInput({mapping:'standard',axes:[0,-1,0]});
  for(let i=0;i<8;i++)await advance();
  assert.ok(frame().truth.x>start.x+1);
  await sim('reset');
  await sim('load',{robot,start,sensors:{localization:'gyro'}});
  const timed=P.plan({start,pins:[{x:60,y:72}],zones:[]},info.footprint,[],info.bounds);
  const previewTimed=await sim('preview',{program:{kind:'route',route:timed},timing:{autoSeconds:6,transitionSeconds:0}});
  assert.equal(previewTimed.ok,true,previewTimed.error);
  assert.equal(previewTimed.frames.at(-1).result.kind,'timed');
  assert.ok(previewTimed.frames.at(-1).truth.x>55);
  const game=await sim('load',{robot,field:'biobuzz',physics:'3d',start});
  assert.equal(game.physics,'3d');
  await sim('step',3);
  assert.equal(frame().tick,3);
  assert.ok(frame().fieldState.balls.length>0);
  const pending=sim('stop');
  close();
  await assert.rejects(pending,/closed/);
});

// The deployed browser bundle needs no JVM. When a local desktop runtime is
// available, compare the two independent implementations using identical Torque
// sensors, including a pause, a pin turn, a curve and a moving rotation.
const hasJava=fs.existsSync(path.join(__dirname,'../sim-runtime/driver/classes/deck/sim/RunBridge.class'))&&
  fs.existsSync(path.join(__dirname,'../sim-runtime/java/bin',process.platform==='win32'?'java.exe':'java'));
test('browser route follower tracks the desktop controller across drivetrains',{
  skip:skip||(!hasJava&&'Desktop simulation runtime unavailable.')
},async t=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),P=require('../ui/sim-planner.js');
  const physicsHost=require('../sim-runtime/torque-physics.cjs'),{RouteController}=require('../web/physics-route.js');
  const browserEngine=new SimEngine({local:{physicsHost,RouteController}}),desktop=new SimEngine();
  t.after(()=>{browserEngine.dispose();desktop.dispose();});
  const start={x:25,y:45,heading:0};
  for(const drivetrain of ['mecanum','swerve','tank']){
    const robot={drivetrain,intake:'sloped',length:14.5,width:16.5,massLb:23.5,driveRpm:500};
    const config={robot,start,sensors:{localization:'odometry'}};
    const info=await browserEngine.load(config);
    await desktop.load(config);
    const routes=[
      [{x:80,y:45,turn:90,wait:.5},{x:80,y:100}],
      [{x:80,y:80,path:{rotate:'relative',angle:90}}],
      [{x:80,y:80,path:{controls:[{x:40,y:70},{x:70,y:20}]}}]
    ].map(pins=>P.plan({start,pins,zones:[],drivetrain},info.footprint,[],info.bounds));
    const actual=await browserEngine.evaluate(routes),expected=await desktop.evaluate(routes);
    for(const [i,run] of actual.entries()){
      const reference=expected[i],label=drivetrain+' route '+(i+1);
      assert.ok(run.ok&&reference.ok,label);
      assert.ok(Math.abs(run.time-reference.time)<.02,label+' completion within one tick');
      assert.ok(P.dist(run.truth,reference.truth)<.1,label+' finish within 0.1 inch');
      assert.ok(Math.abs(run.truth.heading-reference.truth.heading)<.5,label+' heading within half a degree');
    }
  }
});
