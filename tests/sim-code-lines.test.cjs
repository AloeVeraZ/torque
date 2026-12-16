'use strict';
// The exported autonomous's runOpMode() is a route script, one statement per step (Simulate → Run & review → Code
// highlights the running one). Each step is on the line the map says, the steps written match the route's arrays, and
// every leg and phase a run reports, from the exported Java or Torque's built-in follower, lands on a line of its leg.
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),F=require('../ui/sim-ftc.js'),C=require('../ui/sim-config.js');
const start={x:20,y:20,heading:0},layout={name:'Lines',field:'empty',width:144,height:144,start,zones:[]};
// A turn and a pause at pin 1, an action at pin 2, an action path, a pin the robot drives straight through, a pause at the end.
const pins=[{x:40,y:20,turn:90,wait:.5},{x:40,y:60,action:'Intake',actionSeconds:.3},{x:70,y:80,path:{kind:'action',action:'Intake'}},{x:100,y:80},{x:120,y:80,wait:.3}];
const route=P.plan({start,zones:[],pins,style:'sharp',clearance:1,defaultPower:.8},{front:8,rear:8,half:8});
const robot={...C.robot({},'ftc'),length:16,width:16},routeJava=X.java(route,layout,{polygon:P.polygon});
const legs=X.legs(route),array=name=>new RegExp(`${name} = \\{([^}]*)\\}`).exec(routeJava)[1].split(/,\s*/);

for(const onbot of [true,false])test(`every step is on its line (${onbot?'OnBot Java':'TeamCode'})`,()=>{
  const out=F[onbot?'onBotJava':'files']({route,layout,tuning:{},robot,localization:'odometry',routeJava});
  const source=onbot?out.source:Object.entries(out.files).find(([k])=>k.endsWith('Auto.java'))[1],lines=source.split('\n');
  assert.ok(out.lines.length>legs.length,'a line per step');
  for(const s of out.lines){const code={start:'begin();',finish:'finish();',drive:`drive(${s.leg});`,turn:`turnAfter(${s.leg});`,pause:`pause(${s.leg});`,action:`action(${s.leg});`,pin:`atPin(${s.leg});`}[s.kind];
    assert.ok(lines[s.line-1].trim().startsWith(code),`line ${s.line} is ${code}: ${lines[s.line-1]}`);}
  assert.deepEqual(out.lines.map(s=>s.line),[...out.lines.map(s=>s.line)].sort((a,b)=>a-b),'in route order');
  // A step is written exactly where the route's arrays give it something to do.
  const has=(kind,i)=>out.lines.some(s=>s.kind===kind&&s.leg===i),wait=array('WAIT_SECONDS'),turn=array('TURN_AFTER'),act=array('ACTIONS'),pin=array('PIN');
  legs.forEach((l,i)=>{assert.ok(has('drive',i));assert.equal(has('turn',i),turn[i]!=='Double.NaN');assert.equal(has('pause',i),Number(wait[i])>0);assert.equal(has('action',i),act[i]!=='""');assert.equal(has('pin',i),Number(pin[i])>0);});
  assert.ok(legs.some((l,i)=>has('turn',i)&&has('pause',i))&&legs.some((l,i)=>has('action',i))&&legs.some(l=>l.moving),'the route has turns, pauses, actions and an action path');
});

test('every leg and phase of a run resolves to a line of its leg',()=>{
  const {lines}=F.onBotJava({route,layout,tuning:{},robot,localization:'odometry',routeJava}),n=legs.length,at=k=>lines[k];
  const frame=(leg,phase,key='Phase')=>({telemetry:leg===null?{[key]:phase}:{[key==='Phase'?'Leg':'leg']:`${leg+1} of ${n}`,[key]:phase}});
  const last=frames=>at(F.runSteps(frames,lines).at(-1));
  assert.equal(last([{}]).kind,'start','before the route');
  assert.equal(last([frame(0,'Your code at the start')]).kind,'start');
  for(let i=0;i<n;i++){const l=legs[i],pinStop=l.pin>0;
    // The exported Java: a turn before the leg is drive(i); after driving it is the turn at the pin.
    assert.deepEqual(last([frame(i,'Turning')]),{line:last([frame(i,'Driving')]).line,kind:'drive',leg:i});
    for(const p of ['Driving','Action path','Settling'])assert.deepEqual([last([frame(i,p)]).leg,last([frame(i,p)]).kind],[i,'drive'],p);
    const after=[frame(i,'Driving'),frame(i,'Settling'),frame(i,'Turning'),frame(i,'Settling')];
    assert.equal(last(after).kind,l.turn!==null?'turn':'drive','turn at the pin, and settling after it stays there');
    assert.equal(last([frame(i,'Driving'),frame(i,'Pause')]).kind,l.wait>0?'pause':'drive');
    assert.equal(last([frame(i,'Driving'),frame(i,'Action')]).kind,l.action?'action':'drive');
    if(pinStop)assert.equal(last([frame(i,'Driving'),frame(i,`Your code at pin ${l.pin}`)]).kind,'pin');
    // Torque's built-in follower (browser and desktop).
    const f=(p)=>frame(i,p,'phase');
    assert.equal(last([f('Turning chassis')]).kind,'drive');assert.equal(last([f('Driving leg')]).kind,'drive');assert.equal(last([f('Backing out')]).kind,'drive');
    assert.equal(last([f('Driving leg'),f('Turning at pin')]).kind,l.turn!==null?'turn':'drive');
    assert.equal(last([f('Driving leg'),f('Pause')]).kind,l.wait>0?'pause':'drive');
    assert.equal(last([f('Driving leg'),f('Action: Intake')]).kind,l.action?'action':'drive');
    if(l.moving)assert.equal(last([f('Action path: Intake')]).kind,'drive');
    for(const k of F.runSteps([f('Driving leg'),f('Pause'),f('Action: x'),f('Turning at pin')],lines))assert.equal(at(k).leg,i,'stays on its leg');}
  assert.equal(last([frame(n-1,'Driving'),frame(null,'Done')]).kind,'finish');
  assert.equal(last([frame(n-1,'Driving leg','phase'),{result:{reason:'finished'}}]).kind,'finish');
  assert.equal(last([frame(1,'Driving'),frame(null,'Stopped: no progress for 2.0 s')]).leg,1,'a fault stays where it happened');
  assert.deepEqual(last([frame(1,'Driving'),frame(null,'Zero motor power: stopped'),frame(null,'Zero motor power: stopped')]),{...at(F.runSteps([frame(2,'Driving')],lines)[0])},'zero motor power stops in the next drive(i)');
  assert.equal(last([frame(1,'Driving leg','phase'),{result:{reason:'time-limit'}}]).leg,1,'so does running out of time');
});
