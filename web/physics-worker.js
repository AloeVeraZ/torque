'use strict';
// Mirrors src/sim-host.cjs. The worker has no filesystem or subprocess access.
const {SimEngine}=require('../src/sim-engine.cjs');

const physicsHost=require('../sim-runtime/torque-physics.cjs');
const {RouteController}=require('./physics-route.js');
const emit=message=>self.postMessage(message);
const engine=new SimEngine({local:{physicsHost,RouteController},emit});
const calls={
  load:config=>engine.load(config),
  play(){
    if(!['program','timed'].includes(engine.mode)&&(!engine.practice||engine.practice.phase==='finished'))throw Error('Start a practice run first.');
    return engine.play();
  },
  pause:()=>engine.pause(),
  speed:value=>engine.setSpeed(value),
  practice:options=>engine.startPractice(options),
  practiceInput:pad=>engine.practiceInput(pad),
  run:program=>engine.run(program),
  calibrateTimed:power=>engine.timedCalibration(power),
  stop:()=>engine.stop(),
  reset:()=>engine.reset(),
  zones:zones=>engine.setZones(zones),
  start:pose=>engine.setStart(pose),
  step:n=>engine.step(Math.max(1,Math.min(600,n|0))),
  preview:options=>engine.preview(options),
  evaluate:routes=>engine.evaluate(routes,(index,total)=>emit({type:'optimize',index,total}))
};
self.onmessage=async({data})=>{
  const {id,method,args=[]}=data;
  if(method==='practice-input'){engine.practiceInput(args[0]);return;}
  try{
    if(!Object.hasOwn(calls,method))throw Error('Unknown simulator action.');
    const value=await calls[method](...args);
    emit({type:'reply',id,ok:true,value:value??null});
  }catch(e){emit({type:'reply',id,ok:false,error:e.message});}
};
emit({type:'host-ready'});
