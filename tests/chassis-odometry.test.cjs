'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const O=require('../ui/chassis-odometry.js'),C=require('../ui/sim-config.js'),W=require('../ui/sim-wiring.js');
const F=require('../ui/sim-ftc.js'),K=require('../ui/sim-chassis-cal.js');
const T=require('../ui/sim-tune.js'),Pedro=require('../ui/sim-pedro.js');
const Planner=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js');
const SP=require('../ui/sim-sensor-place.js');
const project=(loc,robot={})=>({controller:'ftc',setupId:'test',robot:C.robot(robot,'ftc'),sensors:{localization:loc},calibration:{chassis:{}}});
const tuning={maxForward:86.6,maxStrafe:69.3,forwardDeceleration:83.8,strafeDeceleration:68.9,
  linearBrakeForward:.0941,linearBrakeStrafe:.0403,quadraticBrakeForward:.00176,quadraticBrakeStrafe:.00237,
  headingBrakeLinear:.0601,headingBrakeQuadratic:.00486,headingP:3.95,translationalP:.304,translationalSmall:.101};
function onBot(p){
  const start={x:30,y:30,heading:0},layout={name:'Marked calibration',start,zones:[]};
  const route=Planner.plan({...layout,pins:[{x:50,y:40}]},{front:6,rear:6,half:6});
  return F.onBotJava({route,layout,tuning,robot:p.robot,localization:p.sensors.localization,
    project:p,routeJava:X.java(route,layout,{polygon:Planner.polygon})});
}
const pin=(x=0,y=0,h=0,ex=x*25.4*13.3,ey=y*25.4*13.3)=>Object.fromEntries(
  Object.entries({x:x*25.4,y:y*25.4,h,ex,ey}).map(([k,v])=>['i:pinpoint:'+k,v]));
function hub({name='pinpoint',kind='pinpoint',motors=[],values=pin(),status='READY'}={}){
  const manifest={i2c:[{n:name,k:kind}],motors},listeners=new Set();
  let frame={t:1000,i:[{v:{status}}]}, readings=values;
  const debug={latest:()=>({manifest,frame}),values:()=>readings,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  function feed(v,t=frame.t+20){
    frame={...frame,t};
    readings=v;
    for(const fn of listeners)fn(frame,readings);
  }
  return {...debug,evidence:()=>({...debug.latest(),values:readings}),feed};
}

function withBoards(...kinds){
  const p=project('encoders');
  for(const kind of kinds)p.robot=SP.addBoard(p.robot,kind).robot;
  return p;
}

function installedDebug(manifest,first){
  let frame={...first,t:1000},listeners=new Set();
  return {sent:[],running:()=>true,latest:()=>({manifest,frame}),listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    send(line){this.sent.push(line);return true;},feed(next,step=200){frame={...next,t:frame.t+step};for(const fn of listeners)fn(frame);}};
}

test('placed devices remain visible offline and bind only to suitable configured or unambiguous live hardware',()=>{
  const p=withBoards('externalImu','webcam','octoquad'),manifest={i2c:[{n:'imu',k:'imu',h:173,b:0},{n:'board',k:'imu',h:173,b:1}],cameras:['Lens']};
  p.calibration.hub={readout:[{name:'imu',kind:'imu'},{name:'old_pin',kind:'pinpoint'}]};
  const offline=O.steps(p);
  assert.deepEqual(offline.map(r=>r.id),['device-imu:externalImu1','device-webcam:webcam1','device-octoquad:octoquad1']);
  assert.ok(offline.every(r=>r.requiresSetup&&r.deviceTitle&&r.blocked));
  const frame={t:1000,on:[1,1],i:[{}, {age:0,v:{yaw:0,pitch:0,roll:0,wx:0,wy:0,wz:0}}]};
  const live={manifest,frame,source:'control-hub'};
  assert.deepEqual(O.steps(p,live).map(r=>[r.name,!!r.blocked]),[['board',false],['Lens',false],[null,true]]);
  assert.equal(O.steps(p,{...live,manifest:{...manifest,cameras:['A','B']}}).find(r=>r.kind==='webcam').requiresSetup,true);
  assert.equal(O.steps(p,{...live,frame:{...frame,i:[{}, {age:501,v:frame.i[1].v}]}})[0].blocked.includes('No fresh'),true);
});

test('installed IMU and OctoQuad require new device samples, report only observed evidence and keep unrelated history',async()=>{
  const p=withBoards('externalImu','octoquad'),manifest={i2c:[{n:'backup',k:'imu',h:173,b:1},{n:'octo',k:'octoquad',h:173,b:2}]};
  const imu=yaw=>({yaw,pitch:0,roll:0,wx:.05,wy:0,wz:0}),octo={firmware:'3.0.4',...Object.fromEntries(Array.from({length:8},(_,i)=>[`e${i}`,i]))};
  const frame=yaw=>({on:[1,1],i:[{age:0,v:imu(yaw)},{age:0,v:octo}]}),debug=installedDebug(manifest,frame(179.9));
  const context={project:p,source:'control-hub',debug,current:()=>true,ask:()=>assert.fail('passive checks need no motion prompt')};
  const imuRun=O.runSelected(['device-imu:externalImu1'],context);
  for(let i=0;i<6;i++)debug.feed(frame(i%2?179.9:-179.9));
  const still=await imuRun;
  assert.equal(still.checks[0].observed,.2);assert.equal(still.checks[0].grade,'observed');
  assert.ok(O.accept(p,still,{live:debug.latest()}));
  const octoRun=O.runSelected(['device-octoquad:octoquad1'],context);
  for(let i=0;i<3;i++)debug.feed(frame(-179.9));
  const counters=await octoRun;
  assert.deepEqual(counters.checks[0].counts,[0,1,2,3,4,5,6,7]);
  assert.match(counters.checks[0].detail,/Quickstart OctoQuadTuner/);
  assert.ok(O.accept(p,counters,{live:debug.latest()}));
  assert.equal(p.calibration.chassis.odometryChecks.checks.length,2);
  assert.ok(O.undo(p));assert.deepEqual(p.calibration.chassis.odometryChecks.checks,still.checks);
  assert.equal(O.accept(p,counters),false,'live evidence is required at acceptance');
  assert.equal(debug.sent.length,0);
});

test('a webcam is verified by fresh streaming frame rates and restores the earlier source, including after an error',async()=>{
  const p=withBoards('webcam'),manifest={cameras:['Front','Side view']},id='device-webcam:webcam1';
  p.calibration.hub={config:{devices:[{name:'Side view',kind:'webcam',tag:'Webcam',serial:'side'}]}};
  for(const fail of [false,true]){
    const cam=(open,state,fps,t)=>({cam:{open,state,fps,t}}),debug=installedDebug(manifest,cam('Front','STREAMING',30,1000));
    const run=O.runSelected([id],{project:p,source:'control-hub',debug,current:()=>true});
    await Promise.resolve();
    debug.feed(cam('Front','STREAMING',29,1200));
    debug.feed(cam('Side view','OPENING',0,1400));
    debug.feed(cam('Side view',fail?'ERROR':'STREAMING',26,1600));
    if(!fail){debug.feed(cam('Side view','STREAMING',26,1800));debug.feed(cam('Side view','STREAMING',25,2000));}
    const out=await run;
    assert.deepEqual(debug.sent,['W\tSide view','W\tFront']);
    assert.equal(out.ok,!fail,out.text);
    assert.deepEqual(out.checks.map(c=>c.observed),fail?[]:[25]);
  }
});

test('device-only Demo previews without live readings and stale IDs stop before a localizer prompt',async()=>{
  const p=withBoards('webcam'),id='device-webcam:webcam1';
  const out=await O.runSelected([id],{project:p,source:'simulation'});
  assert.equal(out.checks[0].grade,'preview');assert.equal(out.checks[0].observed,undefined);
  assert.ok(O.accept(p,out));assert.equal(p.calibration.chassis.odometryChecks,undefined);
  p.sensors.localization='fused';
  const missing=await O.runSelected(['odo-heading','device-webcam:deleted'],{project:p,source:'control-hub',ask:()=>assert.fail('No work starts with stale selection')});
  assert.equal(missing.ok,false);
});

test('zero-frame webcams and repeated IMU samples cannot produce a completed sensor check',async()=>{
  const p=withBoards('externalImu','webcam'),id='device-imu:externalImu1',manifest={i2c:[{n:'backup',k:'imu',b:1}],cameras:['Camera']};
  const sensor={age:0,at:1200,v:{yaw:0,pitch:0,roll:0,wx:0,wy:0,wz:0}};
  const frame=()=>({i:[sensor],cam:{open:'Camera',state:'STREAMING',fps:0}});
  const debug=installedDebug(manifest,frame());
  for(const selection of [id,'device-webcam:webcam1']){
    let active=true;
    const result=O.runSelected([selection],{project:p,source:'control-hub',debug,current:()=>active});
    for(let i=0;i<6;i++)debug.feed(frame());
    active=false;
    const out=await result;
    assert.equal(out.ok,false);assert.deepEqual(out.checks,[]);
  }
  assert.equal(p.calibration.chassis.odometryChecks,undefined);
});

test('Pinpoint uses independently marked reciprocal moves to apply one resolution and keep Undo',async()=>{
  const p=project('fused'),debug=hub();
  const auto=require('../ui/auto-calibration.js'),before=auto.dependency(p,'foresight');
  let x=0,y=0,h=0;
  const run=await O.runSelected(['odo-heading','odo-travel'],{project:p,source:'control-hub',debug,current:()=>true,
    clock:{wait:async()=>debug.feed(pin(x,y,h))},async ask({phase,axis,direction,unit}){
      if(phase==='start')return 'continue';
      if(axis==='heading'){assert.equal(unit,'deg');debug.feed(pin(x,y,90));debug.feed(pin(x,y,0));debug.feed(pin(x,y,90));h=90;return 90;}
      assert.equal(unit,'in');
      const d=12*direction;
      // Field +Y is forward at 90°. The Pinpoint counters measure along its two pod axes.
      if(axis==='forward')y+=d;else x-=d;
      debug.feed(pin(x,y,h,y*25.4*13.3,-x*25.4*13.3));
      return d;
    }});
  assert.equal(run.ok,true,run.text);
  assert.deepEqual(run.checks.map(c=>c.observed),[0,90,12,-12,12,-12]);
  assert.equal(run.candidate?.settings.ticksPerMm,13.3);
  assert.ok(run.checks.every(c=>c.grade==='verified'));
  assert.equal(O.applied(p),null);
  assert.ok(O.accept(p,run));
  assert.equal(O.applied(p),null,'keeping the readings does not apply new settings');
  assert.ok(O.accept(p,run,{apply:true}));
  assert.notEqual(auto.dependency(p,'foresight'),before);
  p.calibration=T.sanitize(p.calibration);
  assert.equal(F.autonomousHardware(p).pinpointMount.ticksPerMm,13.3);
  assert.match(onBot(p).source,/pinpoint.setEncoderResolution\(13\.3, DistanceUnit.MM\)/);
  assert.match(Pedro.starterConstants({hardware:F.autonomousHardware(p),tuning}),/c\.ticksPerUnit\.set\(java.util.OptionalDouble.of\(13\.3\)\)/);
  assert.deepEqual(F.usedCalibration(p).at(-1),{parameter:'Pinpoint resolution',value:13.3,unit:'ticks/mm',target:'native'});
  assert.ok(O.undo(p));
  assert.equal(auto.dependency(p,'foresight'),before);
  assert.equal(O.applied(p),null);
  assert.ok(O.accept(p,run,{apply:true}));
  p.robot.devices={pinpoint:{name:'another_pinpoint'}};
  assert.equal(O.applied(p),null);
  assert.equal(O.accept(p,run,{apply:true}),false,'a report cannot be transferred to different hardware');
});

test('measured powered reference requires a clearance answer and still uses signed marks',async()=>{
  const p=project('fused'),debug=hub();
  let x=0,y=0,calls=0;
  const run=await O.runSelected(['odo-travel'],{project:p,source:'control-hub',debug,stop:()=>assert.fail('unexpected stop'),
    poweredReference:{forward:{power:.4,seconds:.5}},
    async pulse({axis,direction,guard,power,seconds}){
      assert.equal(axis,'forward');assert.equal(guard(),true);
      assert.equal(power,.4);assert.equal(seconds,.5);
      calls++;x+=10*direction;debug.feed(pin(x,y));
      return {ok:true};
    },
    async ask({phase,axis,direction,choices,text}){
      if(phase==='start'){
        if(axis==='forward'){assert.match(text,/2 × 2 tiles/);assert.equal(choices[0][0],'powered');return 'powered';}
        return 'continue';
      }
      if(axis==='strafe'){y+=12*direction;debug.feed(pin(x,y));}
      return 12*direction;
    }});
  assert.equal(run.ok,true,run.text);
  assert.equal(calls,2);
  assert.deepEqual(run.checks.slice(0,2).map(c=>[c.observed,c.reference,c.grade]),[[10,12,'mismatch'],[-10,-12,'mismatch']]);
});

test('reports bad configured Pinpoint pods separately and never offers travel for a heading-only Pinpoint',()=>{
  const debug=hub({status:'FAULT_X_POD_NOT_DETECTED'});
  const p=project('fused');
  const rows=O.steps(p,debug.evidence());
  assert.equal(rows[0].blocked,'');
  assert.match(rows[1].blocked,/FAULT_X_POD_NOT_DETECTED/);
  const solo=project('gyro');solo.robot.pinpointImu=true;
  assert.deepEqual(O.steps(solo,debug.evidence()).map(s=>s.id),['odo-heading']);
  const configured=project('encoders',{devices:{pinpoint:{name:'pinpoint'}}});
  assert.deepEqual(O.steps(configured,debug.evidence()).map(s=>s.id),['odo-heading']);
  // The hub's configuration, once read, has no Pinpoint: Calibrate doesn't ask for the one Setup still lists.
  const gone=project('encoders',{devices:{pinpoint:{name:'pinpoint'}}});gone.calibration={...gone.calibration,hub:{config:{devices:[{name:'imu',kind:'imu'}]}}};
  assert.ok(!O.steps(gone,debug.evidence()).some(s=>s.id==='odo-heading'||/Pinpoint/.test(s.blocked||'')),'no Pinpoint asked for');
  // Pinpoint with pods: its rows only while the read configuration has it; an IMU-only configuration drops them, and pods
  // with the hub IMU need an IMU in the configuration.
  const withPin=project('fused');withPin.calibration.hub={config:{devices:[{name:'imu',kind:'imu'},{name:'pinpoint',kind:'pinpoint'}]}};
  assert.deepEqual(O.steps(withPin,debug.evidence()).filter(s=>s.id.startsWith('odo-')).map(s=>s.id),['odo-heading','odo-travel']);
  const noPin=project('fused');noPin.calibration.hub={config:{devices:[{name:'imu',kind:'imu'}]}};
  assert.ok(!O.steps(noPin,debug.evidence()).some(s=>s.id.startsWith('odo-')),'a Pinpoint missing from the configuration has no odometry rows');
  assert.equal(O.inConfiguration(noPin,'imu','imu'),true);assert.equal(O.inConfiguration(project('fused'),'pinpoint','pinpoint'),true,'before a read, Setup decides');
  const noImu=project('odometry');noImu.calibration.hub={config:{devices:[{name:'leftFront',kind:'motor'}]}};
  assert.equal(O.inConfiguration(noImu,'imu','imu'),false);assert.ok(!O.steps(noImu,{}).some(s=>s.id.startsWith('odo-')),'pods with no IMU configured');
  const unmatched=O.steps(project('encoders'),debug.evidence());
  assert.deepEqual(unmatched.map(s=>s.id),['device-pinpoint:pinpoint']);
  assert.match(unmatched[0].blocked,/does not match Setup/);
});

test('a three-wheel run detects an immobile configured pod even when the other pod counts',async()=>{
  const p=project('odometry3',{devices:{par_left:{name:'counter_left'},par_right:{name:'counter_right'},perp:{name:'counter_side'}}});
  const motors=W.state(p).rows.filter(r=>r.role==='pod').map(O.counterName);
  assert.deepEqual(motors,['counter_left','counter_right','counter_side']);
  const values=(left,right,side)=>({'i:imu:yaw':0,'m:counter_left:pos':left,'m:counter_right:pos':right,'m:counter_side:pos':side});
  const debug=hub({name:'imu',kind:'imu',motors,values:values(0,0,0)});
  const scale=K.chassisOf(p,C).podTicksPerIn;
  let f=0,s=0;
  const out=await O.runSelected(['odo-travel'],{project:p,source:'control-hub',debug,async ask({phase,axis,direction}){
    if(phase==='start')return 'continue';
    if(axis==='forward')f+=12*direction;else s+=12*direction;
    debug.feed(values(f*2*scale,0,s*scale));
    return 12*direction;
  }});
  assert.equal(out.ok,true,out.text);
  assert.equal(out.checks[0].grade,'mismatch');
  assert.match(out.checks[0].detail,/counter_right did not count/);
  assert.equal(out.candidate,null);
});

test('accepts separate signed tracking-wheel scales, using configured counter roles for autonomous',async()=>{
  const p=project('odometry',{devices:{par:{name:'parallel'},perp:{name:'perpendicular'}}});
  const motors=W.state(p).rows.filter(r=>r.role==='pod').map(O.counterName);
  const values=(forward,side)=>({'i:imu:yaw':0,'m:parallel:pos':forward,'m:perpendicular:pos':side});
  const debug=hub({name:'imu',kind:'imu',motors,values:values(0,0)});
  const scale=K.chassisOf(p,C).podTicksPerIn;
  let f=0,s=0;
  const out=await O.runSelected(['odo-travel'],{project:p,source:'control-hub',debug,async ask({phase,axis,direction}){
    if(phase==='start')return 'continue';
    if(axis==='forward')f+=12*direction;else s+=12*direction;
    debug.feed(values(-f*scale/.9,s*scale/1.1));
    return 12*direction;
  }});
  assert.equal(out.ok,true,out.text);
  assert.deepEqual(out.candidate?.settings,{par:{reversed:true,scale:.9},perp:{reversed:false,scale:1.1}});
  assert.ok(O.accept(p,out,{apply:true}));
  const native=F.autonomousHardware(p);
  assert.equal(native.measuredPodEncoders,true);
  assert.deepEqual(native.pods.map(x=>[x.name,x.reversed||false,x.inchesPerTick*scale]),[
    ['parallel',true,.9],['perpendicular',false,1.1]]);
  const code=onBot(p).source;
  assert.match(code,/POD_SIGN = \{-1, 1\}/);
  assert.match(code,/pods\[0\]=map.get\(DcMotorEx.class,"parallel"\)/);
  assert.match(code,/pods\[i\].getDirection\(\)==DcMotorSimple.Direction.REVERSE\?-1:1/);
});

test('unequal forward pod scales are preserved in Torque and require a team localizer in Pedro',async()=>{
  const p=project('odometry3',{devices:{par_left:{name:'counter_left'},par_right:{name:'counter_right'},perp:{name:'counter_side'}}});
  const scale=K.chassisOf(p,C).podTicksPerIn;
  const checks=[];
  for(const direction of [1,-1]){
    const reference=12*direction,count=reference*scale;
    checks.push({id:'odo-travel',axis:'forward',direction,reference,straight:true,counts:{par_left:count/.9,par_right:count/1.1}},
      {id:'odo-travel',axis:'strafe',direction,reference,straight:true,counts:{perp:count}});
  }
  assert.ok(O.accept(p,{ok:true,source:'control-hub',configuration:O.dependency(p),checks},{apply:true}));
  const hardware=F.autonomousHardware(p);
  assert.notEqual(hardware.pods[0].inchesPerTick,hardware.pods[1].inchesPerTick);
  assert.match(Pedro.starterNeeds(hardware),/stock three-wheel localizer has one forward scale/);
});

test('a stale or cancelled sample stops and discards preceding observations',async()=>{
  for(const stale of [true,false]){
    const p=project('fused'),debug=hub();
    let stopped=0;
    const out=await O.runSelected(['odo-travel'],{project:p,source:'control-hub',debug,stop:()=>stopped++,async ask({phase,direction}){
      if(phase==='start')return 'continue';
      if(stale)debug.feed(pin(),debug.latest().frame.t+700);
      return stale?12*direction:null;
    }});
    assert.equal(out.ok,false);
    assert.deepEqual(out.checks,[]);
    assert.equal(stopped,stale?1:0);
    assert.equal(O.accept(p,out,{apply:true}),false);
  }
});

test('Demo uses virtual pose to show signed readings and saves separately',async()=>{
  const p=project('optical'),listeners=new Set();
  let pose={x:70,y:70,heading:33},time=0;
  // The simulated robot's own clock, far behind the page's as after a run on a slow computer: only it says how old a reading is.
  const clock={now:()=>time/1000,async wait(ms){
    const n=Math.ceil(ms/20);
    for(let i=0;i<n;i++){time+=20;for(const f of listeners)f({t:time});}
  }};
  const demo={pose:()=>pose,place:p=>pose=p};
  const debug={listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  const out=await O.runSelected(['odo-heading','odo-travel'],{project:p,source:'simulation',debug,demo,clock,ask(){
    assert.fail('the simulated floor already has known virtual positions');
  }});
  assert.equal(out.ok,true,out.text);
  assert.deepEqual(out.checks.map(c=>c.observed),[0,90,12,-12,12,-12]);
  assert.ok(out.checks.every(c=>c.grade==='simulated'));
  assert.ok(O.accept(p,out,{apply:true}));
  assert.equal(p.calibration.chassis.odometryChecks,undefined);
  assert.equal(O.applied(p),null);
  assert.equal(listeners.size,0);
});

test('automatic Pinpoint observes the same moves, rejects frozen pods and wrong buses, and never needs a command',()=>{
  function run({stuck=false,bus=1}={}){
    const p=project('fused'),d=hub(),a=O.automatic(p,d);
    p.calibration.hub={config:{devices:[{name:'pinpoint',kind:'pinpoint',bus}]}};
    d.latest().manifest.i2c[0].b=1;
    for(const [id,x,y,h] of [['cw',0,0,-30],['ccw',0,0,30],['forward',8,0,0],['reverse',-8,0,0],['left',0,8,0],['right',0,-8,0]]){
      d.feed(pin());
      const end=a.observe(id);
      d.feed(pin(x,y,h,stuck?0:undefined));
      end?.({dYaw:h,e0:[0,0,0,0],e1:[400,400,400,400]},['fl','fr','bl','br']);
    }
    return {p,result:a.result()};
  }
  const {p,result}=run();
  assert.equal(result.ok,true,result.text);assert.equal(result.checks.length,6);
  assert.equal(result.candidate,null);
  assert.equal(result.tracking.forward,.02);assert.equal(result.tracking.strafe,.02);
  assert.ok(O.accept(p,result));assert.equal(O.applied(p),null);
  assert.equal(T.sanitize(p.calibration).chassis.odometryChecks.checks.length,6);
  assert.match(run({stuck:true}).result.text,/pod did not count/);
  assert.match(run({bus:2}).result.text,/I²C bus/);
});

test('automatic readings require fresh evidence, the configured module and both directions',()=>{
  const p=project('fused'),d=hub(),a=O.automatic(p,d);
  a.observe('cw')({dYaw:-20},[]);
  assert.match(a.result().text,/did not update/);
  assert.match(O.automatic(p,hub({status:'FAULT_X_POD_NOT_DETECTED'})).result().text,/FAULT_X/);
  assert.match(O.automatic(p,hub({name:'wrong'})).result().text,/Setup → Configure/);
  assert.match(O.automatic(p,d).result().text,/both directions/);
});

test('automatic Pinpoint checks require status and distinct hardware samples on the device clock',()=>{
  const p=project('fused'),d=hub(),a=O.automatic(p,d);
  d.latest().frame.i[0].at=1800000000000;
  const done=a.observe('cw');
  d.feed(pin(0,0,-20));
  done({dYaw:-20},[]);
  assert.match(a.result().text,/did not update/);
  const b=O.automatic(p,d),end=b.observe('ccw');
  d.latest().frame.i[0].at+=20;
  d.feed(pin());
  end({dYaw:20},[]);
  assert.equal(b.result().checks[0].agrees,true);
  assert.match(O.automatic(p,hub({status:null})).result().text,/did not report its status/);
});

test('a marked run that agrees with Setup takes back a correction an earlier run got wrong, and nothing less does',async()=>{
  const nominal=C.POD_TYPES[K.chassisOf(project('fused'),C).odo.pinpoint.pods].ticksPerMm;
  // One marked run whose tape read each 12 inch move as `marked` (the moves in off: 1.2 inches more).
  async function run(p,marked,off=[]){const debug=hub();let x=0,y=0,k=0;const at=()=>pin(x,y,0,x*25.4*nominal,y*25.4*nominal);debug.feed(at());
    return O.runSelected(['odo-travel'],{project:p,source:'control-hub',debug,current:()=>true,async ask({phase,axis,direction}){
      if(phase==='start')return 'continue';
      if(axis==='forward')x+=12*direction;else y+=12*direction;debug.feed(at());return (marked+(off.includes(k++)?1.2:0))*direction;}});}
  const p=project('fused'),wrong=await run(p,12.7);assert.equal(wrong.ok,true,wrong.text);assert.ok(wrong.candidate,'the marks were read long');
  assert.ok(O.accept(p,wrong,{apply:true}));const applied=O.applied(p);assert.ok(applied);
  const uneven=await run(p,12,[1]);assert.equal(uneven.candidate,null);assert.ok(O.accept(p,uneven));assert.deepEqual(O.applied(p),applied,'marks that do not repeat say nothing');
  assert.ok(O.accept(p,await run(p,12.7)));assert.deepEqual(O.applied(p),applied,'a run whose settings were not applied changes nothing');
  const right=await run(p,12);assert.equal(right.ok,true,right.text);assert.equal(right.candidate,null,'nothing to apply');
  assert.ok(O.accept(p,right));assert.equal(O.applied(p),null,'Setup was right');
  assert.ok(O.undo(p));assert.deepEqual(O.applied(p),applied,'Undo brings it back');
});

test('moves made again after one veered count by the second try, not the first',()=>{
  const p=project('fused'),d=hub(),a=O.automatic(p,d);
  const move=(id,x,y,h)=>{d.feed(pin());const end=a.observe(id);d.feed(pin(x,y,h));end({dYaw:h,e0:[0,0,0,0],e1:[400,400,400,400]},['fl','fr','bl','br']);};
  // The turns are made twice each way a try; the first try's did not agree with the hub.
  const turns=bad=>{for(let i=0;i<2;i++)for(const [id,h] of [['cw',-30],['ccw',30]]){d.feed(pin());const end=a.observe(id);d.feed(pin(0,0,bad?-h:h));end({dYaw:h,e0:[],e1:[]},[]);}};
  turns(true);turns(false);
  for(const veer of [20,0])for(const [id,x,y] of [['forward',8,0],['reverse',-8,0],['left',0,8],['right',0,-8]])move(id,x,y,veer);
  const r=a.result();assert.equal(r.ok,true,r.text);assert.equal(r.checks.filter(c=>c.id==='odo-travel').length,4);assert.equal(r.checks.filter(c=>c.id==='odo-heading').length,4);
  assert.equal(r.tracking.forward,.02);assert.equal(r.tracking.strafe,.02);
});

const signedMoves=[['forward',1,0],['reverse',-1,0],['left',0,1],['right',0,-1]];
function automaticPods({source='measured',alter,shared=false}={}){
  const p=project('odometry3'),ch=K.chassisOf(p,C),motors=W.state(p).rows.filter(r=>r.role==='pod').map(O.counterName);
  const names=[shared?motors[0]:'fl','fr','bl','br'];
  const values=(ticks=[0,0,0])=>({'i:imu:yaw':0,...Object.fromEntries(motors.map((n,i)=>['m:'+n+':pos',ticks[i]]))});
  const debug=hub({name:'imu',kind:'imu',motors,values:values()});
  const reference={source,forwardInchesPerTick:.02,strafeInchesPerTick:.016,
    motors:Object.fromEntries(['frontLeft','frontRight','backLeft','backRight'].map((s,i)=>[s,{name:names[i],sign:1}]))};
  const a=O.automatic(p,debug,reference);
  for(const [id,x,y] of signedMoves){
    debug.feed(values());
    const finish=a.observe(id),counts=[x*12/.95,x*12/.95,y*12/1.04].map(inches=>inches*ch.podTicksPerIn);
    alter?.(id,counts);
    debug.feed(values(counts));
    finish({e0:[0,0,0,0],e1:[-1,1,1,-1].map(sign=>x*600+y*sign*750)},names);
  }
  return {p,report:a.result()};
}

test('automatic dead wheels record all four signed positions and use only independent measured drive counters',()=>{
  const {p,report}=automaticPods();
  assert.ok(report.ok,report.text);
  assert.deepEqual(report.checks.map(c=>[c.move,c.position.x,c.position.y,c.reference]),[
    ['forward',12.632,0,12],['backward',-12.632,0,-12],['left',0,11.538,12],['right',0,-11.538,-12]]);
  assert.match(report.checks[3].detail,/right .*ticks/);
  assert.equal(report.candidate.settings.par_left.scale,.95);
  assert.equal(report.candidate.settings.perp.scale,1.04);
  for(const opts of [{source:'nominal'},{source:'simulation'},{shared:true}]){
    const r=automaticPods(opts).report;
    assert.equal(r.ok,true,r.text);
    assert.equal(r.candidate,null);
    assert.ok(r.checks.every(c=>!c.reference));
  }
  const duplicate=structuredClone(report);
  duplicate.checks[1]=duplicate.checks[0];
  assert.ok(O.accept(p,duplicate,{apply:true}));
  assert.equal(O.applied(p),null);
  assert.ok(O.accept(p,report,{apply:true}));
  assert.equal(O.trackingSetup(p).pods[2].scale,1.04);
  assert.equal(F.autonomousHardware(p).pods[0].inchesPerTick,.95/K.chassisOf(p,C).podTicksPerIn);
});

test('individual counter faults stay visible even when the average and axis appear correct',()=>{
  const faults=[
    ['forward',c=>{c[1]=-c[1]*.25;},/par_right counted backward/],
    ['reverse',c=>{c[1]*=.05;},/par_right barely counted/],
    ['left',c=>{c[0]=1800;c[1]=-1800;},/counted across/],
    ['right',c=>{c[0]=c[2];c[2]=0;},/swapped pod ports/],
    ['reverse',c=>{c[1]*=.85;},/disagreed between forward and backward/]
  ];
  for(const [move,change,detail] of faults){
    const {report}=automaticPods({alter:(id,c)=>{if(id===move)change(c);}});
    assert.equal(report.ok,false,report.text);
    assert.equal(report.checks.length,4);
    assert.match(report.text,detail);
    assert.equal(report.candidate,null);
  }
});

async function centeredRun(loc,{drift=0,angle=180,swap=false}={}){
  const p=project(loc),ch=K.chassisOf(p,C),pinpoint=loc==='fused';
  const motors=W.state(p).rows.filter(r=>r.role==='pod').map(O.counterName);
  let h=0,f=0,s=0;
  const offsets=loc==='odometry3'?(swap?[-4,5,-2]:[5,-4,-2]):[5,-2];
  function values(){
    const turn=h*Math.PI/180;
    const inches=offsets.map((n,i)=>(i===offsets.length-1?s+n*turn:f-n*turn)+(h===90?drift:0));
    if(pinpoint){
      const t=25.4*C.POD_TYPES[ch.odo.pinpoint.pods].ticksPerMm;
      return pin(-f,-s,h,inches[0]*t,inches[1]*t);
    }
    return {'i:imu:yaw':h,...Object.fromEntries(motors.map((name,i)=>['m:'+name+':pos',inches[i]*ch.podTicksPerIn]))};
  }
  const debug=hub({...(!pinpoint?{kind:'imu',name:'imu'}:{}),motors,values:values()});
  const report=await O.runSelected(['odo-heading','odo-travel'],{project:p,source:'control-hub',debug,
    clock:{wait:async()=>debug.feed(values())},async ask({phase,axis,direction,text}){
      if(phase==='start'){
        if(axis==='heading')assert.match(text,/180°.*fixed center/);
        return 'continue';
      }
      if(axis==='heading'){
        h=90;debug.feed(values());h=angle;debug.feed(values());return angle;
      }
      if(axis==='forward')f+=48*direction;else s+=48*direction;
      debug.feed(values());return 48*direction;
    }});
  assert.ok(report.ok,report.text);
  return {p,report};
}

test('a centered marked half turn and reciprocal marks give physical offsets to diagnostics and autonomous',async()=>{
  for(const loc of ['odometry','odometry3','fused']){
    const {p,report}=await centeredRun(loc);
    assert.ok(report.candidate,report.text);
    assert.ok(O.accept(p,report,{apply:true}));
    p.calibration=T.sanitize(p.calibration);
    const hw=F.autonomousHardware(p),ch=O.trackingSetup(p);
    if(loc==='fused'){
      assert.equal(hw.pinpointMount.xOffset,5);
      assert.equal(hw.pinpointMount.yOffset,-2);
      assert.match(onBot(p).source,/pinpoint\.setOffsets\(5(?:\.0)?,-2(?:\.0)?,DistanceUnit.INCH\)/);
    }else{
      const expected=loc==='odometry3'?[5,-4,-2]:[5,-2];
      for(const pods of [ch.pods,hw.pods])assert.deepEqual(pods.map(pod=>pod.key==='perp'?pod.x:pod.y),expected);
      const tr=K.tracker(ch);
      const sample=h=>({'i:imu:yaw':h,...Object.fromEntries(ch.pods.map((pod,i)=>['m:'+pod.name+':pos',
        (pod.key==='perp'?1:-1)*expected[i]*h*Math.PI/180*ch.podTicksPerIn]))});
      assert.ok(tr.zero(sample(0)));
      const pose=tr.update(sample(90));
      assert.ok(Math.hypot(pose.x,pose.y)<.001);
    }
    assert.ok(O.undo(p));assert.equal(O.applied(p),null);
  }
});

test('an off-center or short turn and inverted left-right geometry never replace offsets',async()=>{
  for(const opts of [{drift:2},{angle:90},{swap:true}]){
    const {p,report}=await centeredRun('odometry3',opts);
    assert.equal(report.candidate,null,report.text);
    assert.ok(O.accept(p,report,{apply:true}));
    assert.equal(O.applied(p),null);
  }
});

test('later travel-only readings and a rejected center turn keep the last accepted geometry',async()=>{
  for(const loc of ['odometry3','fused']){
    const {p,report}=await centeredRun(loc);
    assert.ok(O.accept(p,report,{apply:true}));
    const saved=O.applied(p);
    const again=await centeredRun(loc,{drift:3});
    assert.match(again.report.text,/Pod offsets were kept/);
    assert.ok(O.accept(p,again.report,{apply:true}));
    assert.deepEqual(O.applied(p),saved);
    const checks=report.checks.filter(c=>c.axis!=='heading'&&c.axis!=='stationary');
    assert.ok(O.accept(p,{...report,checks}));
    assert.deepEqual(O.applied(p),saved);
  }
});
