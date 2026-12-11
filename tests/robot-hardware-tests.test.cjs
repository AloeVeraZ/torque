'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../ui/robot-hardware-tests.js'),C=require('../ui/sim-config.js');

test('single motor evidence distinguishes tracking pods, possible swapped ports, and no encoder movement',()=>{
  const names=['a','b','c','d'],roles={a:'drive',b:'pod'},e0=[0,0,0,0],amps={a:1.12};
  const result=e1=>H.association('a',names,roles,{e0,e1,amps});
  assert.deepEqual(result([42,20,0,0]),{name:'a',amps:1.12,status:'matched',counts:[{name:'a',ticks:42},{name:'b',ticks:20}]});
  assert.equal(result([0,0,-39,0]).status,'ambiguous');
  assert.equal(result([0,40,0,0]).status,'no-drive-counts');
  assert.equal(H.association('b',names,roles,{e0,e1:[0,40,0,0],amps}).status,'tracking-pod');
});
test('individual motor and drive response checks raise power until encoder movement and keep testing the other wheels',async()=>{
  const imu=require('../ui/imu-drive-cal.js'),calls=[],names=['a','b','c','d'],limits=[.95,.3,2,.7];
  const ctx={debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:{},wheels:names.map(name=>({name,sign:1})),current:()=>true,setStop(){},say(){}};
  global.DeckImuDriveCal={...imu,createRun(){return {sample:async(pattern,seconds,power)=>{
    calls.push({pattern,power});
    return {ok:true,e0:[0,0,0,0],e1:pattern.map((v,i)=>v*(power>=limits[i]?32:0)),ran:seconds,dYaw:0};
  }}}};
  try{
    const out=await H.diagnostic('motor-encoder',ctx);
    assert.deepEqual(out.motors.map(m=>[m.name,m.power,m.status]),[['a',.95,'matched'],['b',.3,'matched'],['c',1,'no-drive-counts'],['d',.7,'matched']]);
    assert.deepEqual(calls.filter(c=>c.pattern[0]&&c.power>=.7).map(c=>c.power),[.7,.75,.8,.85,.9,.95]);
    limits.fill(.95);calls.length=0;
    const drive=await H.diagnostic('balance',ctx);
    assert.equal(drive.moves.at(-1).power,.95);
    assert.equal(drive.problem,'');
    assert.ok(drive.moves.every(m=>Math.abs(m.direction)===1));
    ctx.roles=Object.fromEntries(names.map(n=>[n,'drive']));
    limits[0]=.2;
    const partial=await H.diagnostic('power',ctx);
    assert.match(partial.problem,/b, c, d/);
    assert.match(partial.problem,/stand/);
  }finally{delete global.DeckImuDriveCal;}
});
test('target metrics keep signed peaks and direction-independent overshoot and undershoot',()=>{
  const r=H.turnMetrics({tolerance:1.5,turns:[
    {target:45,peak:49,final:44,seconds:2,settled:true},{target:-45,peak:-53,final:-54,seconds:5,settled:false}
  ]});
  assert.deepEqual(r.turns.map(t=>[t.peak,t.error,t.overshoot,t.undershoot,t.settled]),[[49,-1,4,1,true],[-53,-9,8,0,false]]);
  assert.throws(()=>H.turnMetrics({tolerance:2,turns:[{target:-45,peak:-44,final:-39,seconds:2,settled:false}]}),/could not be interpreted/);
  assert.deepEqual(H.poseError({x:7,y:-1,h:3},8),{goal:8,pose:{x:7,y:-1,h:3},alongError:-1,crossError:-1,headingError:3,source:'onboard-estimate'});
});
test('relative turn uses a single guarded U command and rejects results after the live connection changes',async()=>{
  const project={controller:'ftc',robot:C.robot({},'ftc'),calibration:{chassis:{}}};
  const ch={imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'}};
  for(const disconnect of [false,true]){
    const listeners=new Set(),sent=[];
    let linked=true,stopped=false;
    const debug={listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},values:()=>({}),
      send(line){
        sent.push(line);
        const id=Number(line.split('\t')[2]);
        setTimeout(()=>{
          if(disconnect)linked=false;
          const result=JSON.stringify({tolerance:2,turns:[{target:45,peak:46,final:45,settled:true,seconds:1},{target:-45,peak:-46,final:-45,settled:true,seconds:1}]});
          for(const fn of listeners)fn({t:25,tt:{id,fin:1,result}}, {'i:imu:age':999});
        },5);
        return true;
      }};
    const ctx={debug,ch,project,up:{axis:'Z',sign:1},mount:ch.mount,wheels:['lf','rf','lb','rb'].map(name=>({name,sign:1})),
      current:()=>linked&&!stopped,sameRobot:()=>linked,stop:()=>{stopped=true;},say:()=>{}};
    const run=H.diagnostic('relative-turn',ctx,{angle:45});
    if(disconnect)await assert.rejects(run,/connection or setup changed/);
    else assert.deepEqual((await run).turns.map(r=>r.target),[45,-45]);
    assert.equal(sent.length,1);
    assert.match(sent[0],/^U\tangles-auto\t\d+\t.*\t45$/);
    assert.equal(listeners.size,0);
  }
});

test('the estimated straight-line plan changes duration with goal and rejects a goal outside the bounded pulse',()=>{
  const project={controller:'ftc',robot:C.robot({},'ftc'),calibration:{chassis:{}}};
  const short=H.linePlan(project,2),long=H.linePlan(project,6);
  assert.equal(short.ok,true);assert.equal(long.ok,true);assert.ok(long.seconds>short.seconds);
  assert.equal(short.power,.25);assert.equal(long.source,'configured wheel speed estimate');
  assert.equal(H.linePlan(project,long.max+.1).ok,false);
  assert.equal(H.linePlan(project,0).ok,false);
  project.calibration.chassis.motion={source:'wheel-encoder-estimate',forward:[{power:.25,ticks:400}]};
  const reference={forwardInchesPerTick:.05};
  assert.equal(H.linePlan(project,4,reference,null).source,'configured wheel speed estimate');
  assert.equal(H.linePlan(project,4,reference,{source:'control-hub'}).seconds,.2);
});

test('all optional hardware remains visible but only configured, ready routines are selectable on a live hub',()=>{
  const plan=[{id:'fused',detail:'Live Pinpoint with two pods.'},{id:'optical'},{id:'drive-reference',blocked:'Verify all four drive encoders.'}];
  const connected=H.optionalReadiness('control-hub',plan,'fused');
  const pick=(rows,id)=>rows.find(r=>r.id===id);
  assert.equal(pick(connected,'fused').ready,true);
  assert.match(pick(connected,'optical').reason,/Setup → Mechanisms/);
  assert.match(pick(connected,'odometry').reason,/both encoder inputs/);
  assert.equal(pick(connected,'drive-reference').reason,'Verify all four drive encoders.');
  assert.equal(H.optionalReadiness('simulation',plan,'fused').every(r=>!r.ready),true);
  assert.equal(pick(H.optionalReadiness('control-hub',[],'fused'),'fused').ready,false,'stale readings remove readiness');
});

test('the Control Hub column keeps the internal IMU when another IMU is selected',()=>{
  const hub={n:'onboard',k:'imu',h:173,b:0},added={n:'external',k:'imu',h:173,b:1};
  const readout=[{name:'onboard',kind:'imu',hub:'control',tag:'ControlHubImuBHI260AP'},{name:'external',kind:'imu',hub:'control',tag:'RevExternalImu'}];
  assert.equal(H.hubImuName({i2c:[added,hub]},readout,'external'),'onboard');
  assert.equal(H.hubImuName({i2c:[added]},readout,'external'),'');
  assert.equal(H.hubImuName({i2c:[{k:'imu',n:'onboard'}]},[],'onboard'),'onboard');
});
