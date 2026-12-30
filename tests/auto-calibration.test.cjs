'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const A=require('../ui/auto-calibration.js'),C=require('../ui/sim-config.js'),W=require('../ui/sim-wiring.js');
const F=require('../ui/sim-ftc.js'),T=require('../ui/sim-tune.js');
const slots=['frontLeft','frontRight','backLeft','backRight'];
function project(loc='encoders'){
  return {setupId:'one',controller:'ftc',robot:C.robot({},'ftc'),sensors:{localization:loc},calibration:{chassis:{}}};
}
function general(p,source='control-hub'){
  const rows=W.state(p).rows,wheels={},encoders={};
  for(const [i,k] of slots.entries()){
    const n=rows.find(r=>r.key==='robot.'+k).name;
    wheels[k]={name:n,driveSign:i%2?-1:1};encoders[n]={role:'drive',status:'observed',sign:1};
  }
  p.calibration.chassis.byGeneral={source,physicalDriveKey:'test-hub',hardware:A.dependency(p,'drive'),evidence:{wheels,encoders}};
}
function live(p){
  const rows=W.state(p).rows,motors=rows.filter(r=>r.role==='drive'||r.role==='pod').map(r=>r.via||r.name);
  const i2c=rows.filter(r=>['imu','pinpoint','otos'].includes(r.role)).map(r=>({n:r.name,k:r.role}));
  const values=Object.fromEntries(motors.map(n=>['m:'+n+':pos',0]));
  return {source:'control-hub',physicalDriveKey:'test-hub',manifest:{motors,i2c},frame:{on:i2c.map(()=>1),i:i2c.map(()=>({v:{yaw:0,h:0,ex:0,ey:0,x:0,y:0}}))},values};
}
function measure(p,axis,direction,scale=1,source='control-hub'){
  const signs=axis==='strafe'?[-1,-1,1,1]:[1,-1,1,-1];
  const samples=[0,60,140].map((t,i)=>({t,heading:0,counts:signs.map(v=>v*direction*i*80)}));
  const input={axis,source,hardware:A.dependency(p,'drive'),samples,method:'powered',reference:{kind:'marks',inches:(axis==='strafe'?6:12)*direction*scale}};
  return {input,trial:A.driveTrial(p,input)};
}
const trials=(p,scale=1,source='control-hub')=>['forward','strafe'].flatMap(axis=>[1,-1].map(direction=>measure(p,axis,direction,scale,source).trial));

test('chassis prerequisites follow the robot’s wiring and motor measurements, whichever Control Hub or link it is measured over',()=>{
  const p=project(),l=live(p),names=['front left','front right','back left','back right'];
  const manifest={...l.manifest,controlHubSerial:'ABC123',motors:names,motorPorts:['hub port 0','hub port 1','hub port 2','hub port 3']};
  const chassis={guess:Object.fromEntries(slots.map((key,i)=>[key,names[i]])),imu:manifest.i2c[0].n,
    encoderRoles:Object.fromEntries(names.map(n=>[n,'drive'])),up:{axis:'Z',sign:1}};
  const xml='<Robot><LynxUsbDevice serialNumber="(embedded)"><LynxModule name="Hub" port="173">'+
    names.map((n,i)=>`<Motor name="${n}" port="${i}" />`).join('')+'</LynxModule></LynxUsbDevice></Robot>';
  const config={source:'control-hub',xml,manifest,chassis};
  const first=A.measurementTarget(p,config);
  const current={result:'on',amps:.4,idle:[.002],during:[.4,.4]};
  const motor={axis:'Z',motors:Object.fromEntries(names.map(n=>[n,{breakaway:.2,movedBy:'encoder',testedPower:.2,encoderTicks:44,rotation:{out:Object.fromEntries(names.map(k=>[k,k===n?44:0])),back:Object.fromEntries(names.map(k=>[k,k===n?-44:0])),seconds:.2,returnSeconds:.2,returnCurrent:current},currentResult:'on',current,ampsAtBreakaway:.4,vsOthers:{breakaway:.91}}])),
    encoders:Object.fromEntries(names.map(n=>[n,{role:'drive',status:'observed',sign:1}]))};
  assert.ok(first);assert.deepEqual(A.reusableChecks(p,first),{});
  assert.ok(A.storeMeasuredCheck(p,first,'motor-encoder',motor));
  const directions={axis:'Z',names,signs:[1,-1,1,-1],imuFlipped:false,headingSign:1,turns:{cw:[-30,-30],ccw:[30,30]},selection:{margin:3,pair:1}};
  assert.ok(A.storeMeasuredCheck(p,first,'directions',directions));
  p.calibration=T.sanitize(JSON.parse(JSON.stringify(p.calibration)));
  assert.deepEqual(A.reusableChecks(p,first),{'motor-encoder':motor,directions});
  const legacy=structuredClone(p);delete legacy.calibration.chassis.measuredChecks[0].checks['motor-encoder'].motors[names[0]].current;
  assert.deepEqual(A.reusableChecks(legacy,first),{},'old motor and direction approvals need the new motor check');
  const target=(patch={})=>A.measurementTarget(p,{...config,...patch});
  assert.deepEqual(target({usbSerial:'abc123',xml:xml.replace('<Robot>','<Robot><!-- USB-only wiring note -->')}),first);
  assert.deepEqual(target({manifest:{...manifest,controlHubSerial:undefined},usbSerial:'ABC123'}),first);
  // Over Wi-Fi with no serial reported, or on another Control Hub: the same robot, the same checks.
  assert.deepEqual(target({manifest:{...manifest,controlHubSerial:'unknown'}}),first);
  const other=target({manifest:{...manifest,controlHubSerial:'XYZ789'}});
  assert.deepEqual(other,first);assert.deepEqual(A.reusableChecks(p,other),{'motor-encoder':motor,directions});
  for(const change of [{source:'simulation'},{source:'disconnected'},{usbSerial:'other'},{xml:''},{manifest:{...manifest,motors:names.slice(0,3)}}]){
    assert.equal(target(change),null);
  }
  // A row saved per hub before checks followed the robot is still found by its wiring.
  p.calibration.chassis.measuredChecks=p.calibration.chassis.measuredChecks.map(row=>({serial:'ABC123',...row}));
  p.calibration=T.sanitize(JSON.parse(JSON.stringify(p.calibration)));
  assert.deepEqual(A.reusableChecks(p,first),{'motor-encoder':motor,directions});
  const rewired=target({manifest:{...manifest,motorPorts:[...manifest.motorPorts].reverse()}});
  assert.deepEqual(A.reusableChecks(p,rewired),{});
  assert.deepEqual(A.reusableChecks(p,target({xml:xml.replace('port="173"','port="2"')})),{});
  assert.equal(target({xml:'malformed'}),null);
  p.robot.massLb+=5;assert.deepEqual(A.reusableChecks(p,target()),{});
  assert.equal(A.storeMeasuredCheck(p,first,'directions',{...directions,signs:[0,0,0,0]}),false);
  const updated=structuredClone(motor);updated.encoders[names[0]].sign=-1;updated.motors[names[0]].encoderTicks=-44;
  updated.motors[names[0]].rotation.out[names[0]]=-44;updated.motors[names[0]].rotation.back[names[0]]=44;
  assert.ok(A.storeMeasuredCheck(p,first,'motor-encoder',updated));
  assert.equal(A.reusableChecks(p,first).directions,undefined,'new counter evidence supersedes the previous directions');
  assert.ok(A.storeMeasuredCheck(p,first,'motor-encoder',null));
  assert.deepEqual(A.reusableChecks(p,first),{});
  // Old drive keys, "<hub serial>:<wiring>", load as the wiring alone.
  p.calibration.chassis.byGeneral={physicalDriveKey:'ABC123:'+first.key};
  assert.equal(T.sanitize(JSON.parse(JSON.stringify(p.calibration))).chassis.byGeneral.physicalDriveKey,first.key);
});
test('separate powered reference scales, one-step Undo and dependency invalidation',()=>{
  const p=project();general(p);const ch=p.calibration.chassis,first=A.acceptDrive(p,trials(p));
  assert.equal(first.forwardInchesPerTick,.075);assert.equal(first.strafeInchesPerTick,.0375);
  assert.equal(first.motors.frontRight.sign,-1);assert.equal(A.driveCalibration(p),first);
  A.acceptDrive(p,trials(p,1.1));assert.equal(A.undoDrive(p),true);assert.equal(ch.driveReference,first);assert.equal(A.undoDrive(p),false);
  const dep=A.dependency(p,'foresight');p.robot.massLb+=4;assert.notEqual(A.dependency(p,'foresight'),dep);assert.equal(A.driveCalibration(p),first);
  p.calibration=T.sanitize(p.calibration);assert.equal(A.driveCalibration(p).strafeInchesPerTick,.0375);
  p.sensors.localization='odometry';assert.equal(A.driveCalibration(p),null);
  assert.equal(A.encoderRoles(p).front_left,'pod');assert.equal(p.calibration.chassis.driveReference.at,first.at);
});
test('physical drive scale retains the common live robot identity of its four measured moves',()=>{
  const p=project();general(p);
  p.calibration.chassis.byGeneral.physicalDriveKey='ABC123:test';
  const measured=trials(p).map(t=>({...t,physicalDriveKey:'ABC123:test'}));
  assert.equal(A.acceptDrive(p,measured).physicalDriveKey,'ABC123:test');
  assert.throws(()=>A.acceptDrive(p,[...measured.slice(0,3),{...measured[3],physicalDriveKey:'XYZ789:test'}]),/same connected robot/);
  assert.throws(()=>A.acceptDrive(p,[...measured.slice(0,3),trials(p)[3]]),/same connected robot/);
  assert.equal(A.driveCalibration(p).physicalDriveKey,'ABC123:test');
  p.calibration.chassis.byGeneral.physicalDriveKey='new-wiring';
  assert.equal(A.driveCalibration(p),null);
  assert.throws(()=>A.acceptDrive(p,measured),/same connected robot/);
});
test('manual strafe, drift, incomplete channels and interrupted or inconsistent sets cannot replace an accepted record',()=>{
  const p=project();general(p);const good=trials(p),prev=A.acceptDrive(p,good),{input}=measure(p,'strafe',1);
  assert.throws(()=>A.driveTrial(p,{...input,method:'hand-push'}),/powered/);
  assert.throws(()=>A.driveTrial(p,{...input,reference:{inches:12,kind:'imu'}}),/marks/);
  assert.throws(()=>A.driveTrial(p,{...input,samples:[...input.samples.slice(0,2),{...input.samples.at(-1),heading:14}]}),/turned/);
  assert.throws(()=>A.driveTrial(p,{...input,samples:[...input.samples.slice(0,2),{...input.samples.at(-1),t:1023}]}),/stopped/);
  assert.throws(()=>A.acceptDrive(p,good.slice(1)),/both directions/);
  assert.throws(()=>A.acceptDrive(p,[...good.slice(0,-1),{...good.at(-1),inches:good.at(-1).inches*2}]),/disagree/);
  assert.equal(A.driveCalibration(p),prev);
  p.calibration.chassis.byGeneral.evidence.encoders.front_left={role:'drive',status:'unavailable'};
  assert.equal(A.driveCalibration(p),null);assert.throws(()=>A.driveTrial(p,input),/four drive/);
});
test('simulated trials can be inspected separately from a measured profile',()=>{
  const p=project();general(p,'simulation');A.acceptDrive(p,trials(p,1,'simulation'));
  assert.equal(p.calibration.chassis.simDriveReference.source,'simulation');
  assert.equal(A.driveCalibration(p),null);assert.equal(p.calibration.chassis.driveReference,undefined);
});
test('plan follows live roles and distinguishes a silent configured counter from an optional drive encoder',()=>{
  const p=project('odometry');general(p);const l=live(p);
  assert.ok(A.plan(p,l).steps.find(s=>s.id==='odometry').detail.includes('front_left'));
  delete l.values['m:front_left:pos'];const missing=A.plan(p,l);
  assert.ok(missing.faults.some(t=>t.includes('configured odometry pod on front_left')));assert.ok(!missing.steps.some(s=>s.id==='odometry'||s.id==='drive-reference'));
  const pin=project('fused');general(pin);const pl=live(pin);pl.frame.i[1].v.status='FAULT_X_POD_NOT_DETECTED';
  assert.ok(A.plan(pin,pl).faults.some(t=>t.includes('FAULT_X_POD')));assert.ok(!A.plan(pin,pl).steps.some(s=>s.id==='foresight'));
  const g=project('gyro');assert.deepEqual(A.plan(g,live(g)).steps.map(s=>s.id),['general']);
  const ot=project('optical');general(ot);assert.ok(A.plan(ot,live(ot)).steps.some(s=>s.id==='optical'));
});
test('separate endpoint evidence, explicit readiness and route changes',()=>{
  const p=project(),goal={x:10,y:20,heading:179},
    input={source:'control-hub',routeId:'red',routeVersion:'v1',leg:2,goal,estimate:goal,outcome:'settled',mechanismReady:true,scored:true,positionToleranceIn:1,headingToleranceDeg:3};
  assert.equal(A.recordEndpoint(p,input).scoring,'unknown');
  const withMarks={...input,reference:{kind:'marks'},actual:{x:10,y:20.5,heading:-179}};
  const hit=A.recordEndpoint(p,withMarks);assert.equal(hit.errorDeg,2);assert.equal(hit.scoring,'verified');
  assert.equal(A.recordEndpoint(p,{...withMarks,actual:{...goal,x:15}}).scoring,'missed');
  assert.equal(A.recordEndpoint(p,{...withMarks,source:'simulation'}).scoring,'simulated');
  assert.equal(A.recordEndpoint(p,{...withMarks,mechanismReady:undefined}).scoring,'unknown');
  assert.throws(()=>A.recordEndpoint(p,{...withMarks,reference:{kind:'field-camera'}}),/independent/);
  assert.equal(A.endpoints(p,'red','v1').length,5);assert.equal(A.endpoints(p,'red','v2').length,0);
});
test('custom Pinpoint resolution survives project reload and overrides the stock pod ticks/mm',()=>{
  const r=C.robot({odometry:{pinpoint:{ticksPerMm:11.125}}},'ftc');
  const h=F.hardware(r,'fused');assert.equal(h.pinpointMount.ticksPerMm,11.125);assert.equal(h.pinpointMount.customResolution,true);
  assert.equal(C.robot({odometry:{pinpoint:{ticksPerMm:-2}}},'ftc').odometry,undefined);
});

// A robot running Torque Debug, for one bounded drive pulse: a frame every 25 ms. extra(f, send) sends more of them.
function pulseDebug(names,extra=()=>{}){
  const listeners=new Set(),ends=new Set(),lines=[],values={'i:imu:yaw':0},start=performance.now(),manifest={chassisPulse:true};let command=null,on=true;
  for(const n of names)values['m:'+n+':pos']=0;
  const send=f=>{for(const fn of [...listeners])fn(f,values);};
  const timer=setInterval(()=>{const t=performance.now(),f={t:t-start};
    if(command){const done=t>=command.until;
      if(!done)names.forEach((n,i)=>values['m:'+n+':pos']+=Math.sign(command.powers[i])*7);
      f.cp={id:command.id,done,problem:'',samples:done?[[0,0,0,0,0],[.5,...names.map(n=>values['m:'+n+':pos'])]]:[]};}
    send(f);extra(f,send);},25);
  return {lines,end(){clearInterval(timer);on=false;},debug:{running:()=>on,latest:()=>({manifest}),values:()=>values,
    listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},onEnd(fn){ends.add(fn);return ()=>ends.delete(fn);},
    send(line){lines.push(line);const f=line.split('\t');if(f[0]==='A')command={id:Number(f[1]),until:performance.now()+Number(f[2]),powers:[5,7,9,11].map(i=>Number(f[i]))};return true;}}};
}
const forwardMove=(p,extra)=>{const names=slots.map(k=>p.calibration.chassis.byGeneral.evidence.wheels[k].name),hub=pulseDebug(names,extra);
  return {hub,cap:A.captureDrive(p,{debug:hub.debug,physicalDriveKey:()=>'test-hub',axis:'forward',direction:1,source:'control-hub'})};};
test('Measure drive encoder travel goes on past a reading that comes twice or late, and stops when Torque Debug starts again',async()=>{
  const p=project();general(p);
  for(const [what,back] of [['twice',0],['late',20]]){const {hub,cap}=forwardMove(p,(f,send)=>send({t:f.t-back}));
    try{assert.equal(await cap.done,true,what);assert.ok(cap.finish({inches:5,kind:'marks'}).ticks>0);}finally{hub.end();}}
  let n=0;const {hub,cap}=forwardMove(p,(f,send)=>{if(++n===60)send({t:f.t-1400});});
  try{await assert.rejects(cap.done,/stopped|restarted/i);assert.equal(hub.lines.at(-1),'X');}finally{hub.end();}
});
test('Measure drive encoder travel keeps a fast robot inside the clear space, and drives every other one as before',async()=>{
  for(const [rpm,ms] of [[312,500],[435,500],[1150,196]]){const p=project();p.robot.driveRpm=rpm;general(p);const {hub,cap}=forwardMove(p);
    try{await cap.done;assert.equal(+hub.lines.find(l=>l.startsWith('A\t')).split('\t')[2],ms,`${rpm} RPM`);
      assert.ok(Math.abs(cap.finish({inches:5,kind:'marks'}).pulse.seconds*1000-ms)<1);}finally{hub.end();}}
});
test('a virtual Debug pulse measures powered strafe, and a broken link invalidates a completed draft',async()=>{
  const p=project();general(p);
  const listeners=new Set(),ends=new Set(),lines=[],names=slots.map(k=>p.calibration.chassis.byGeneral.evidence.wheels[k].name);
  const values={'i:imu:yaw':0},start=performance.now();let command,connected=true;
  for(const n of names)values['m:'+n+':pos']=0;
  const manifest={chassisPulse:true};
  const debug={running:()=>connected,latest:()=>({manifest}),values:()=>values,
    listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},onEnd(fn){ends.add(fn);return ()=>ends.delete(fn);},
    send(line){lines.push(line);const f=line.split('\t');if(f[0]==='A')command={id:Number(f[1]),until:performance.now()+Number(f[2]),powers:[5,7,9,11].map(i=>Number(f[i]))};return true;}};
  const timer=setInterval(()=>{
    const t=performance.now(),f={t:t-start};
    if(command){
      const done=t>=command.until;
      if(!done)names.forEach((n,i)=>values['m:'+n+':pos']+=Math.sign(command.powers[i])*7);
      f.cp={id:command.id,done,problem:'',samples:done?[[0,0,0,0,0],[.5,...names.map(n=>values['m:'+n+':pos'])]]:[]};
    }
    for(const fn of listeners)fn(f,values);
  },25);
  try{
    assert.throws(()=>A.captureDrive(p,{debug,physicalDriveKey:()=>'different-hub',axis:'strafe',direction:1,source:'control-hub'}),/this Control Hub/);
    assert.deepEqual(lines,[]);
    const cap=A.captureDrive(p,{debug,physicalDriveKey:()=>'test-hub',axis:'strafe',direction:1,source:'control-hub'});await cap.done;
    const trial=cap.finish({inches:5,kind:'marks'});assert.ok(trial.ticks>0);assert.equal(trial.method,'powered');
    assert.equal(lines.filter(l=>l.startsWith('A\t')).length,1);assert.equal(lines.at(-1),'X');
    command=null;
    const stopped=A.captureDrive(p,{debug,physicalDriveKey:()=>'test-hub',axis:'forward',direction:1,source:'control-hub'});
    connected=false;for(const end of [...ends])end();
    await assert.rejects(stopped.done,/stopped/);assert.throws(()=>stopped.finish({kind:'marks',inches:5}),/did not finish/);
    assert.equal(p.calibration.chassis.driveReference,undefined);assert.equal(listeners.size,0);
  }finally{clearInterval(timer);}
});

test('the individual hardware list exposes ready localizers before General and explains blocked rows',()=>{
  const p=project('optical');
  const options={individual:true};
  const online=A.plan(p,live(p),options).steps;
  const row=(list,id)=>list.find(step=>step.id===id);
  assert.ok(row(online,'mecanum'));
  assert.equal(row(online,'mecanum').blocked,undefined);
  assert.equal(row(online,'optical').blocked,undefined);
  assert.equal(row(online,'tests').blocked,undefined);
  assert.match(row(online,'drive-reference').blocked,/Verify the four drive encoder/);
  assert.match(row(online,'foresight').blocked,/localizer/);
  const offline=A.plan(p,undefined,options).steps;
  assert.match(row(offline,'optical').blocked,/Connect the Control Hub/);
  assert.equal(row(offline,'fused'),undefined);
  assert.deepEqual(A.plan(p,live(p)).steps.map(s=>s.id),['general']);
});

test('registered camera travel recovers independent axes from synchronized stationary wheel readings and survives reload',()=>{
  const p=project(),S=require('../ui/field-camera-solve.js'),FC=require('../ui/sim-field-camera.js');
  const R=require('../ui/field-calibration-reference.js'),History=require('../ui/calibration-history.js');
  general(p);
  const camera=p.calibration.fieldCamera=FC.settings({source:{kind:'local',deviceId:'test'},camera:{source:'local:test',
    cam:S.lookAt({position:[73,69,150],target:[72,72,0],width:860,height:640,f:700})},
    setup:{fieldOk:true,robotSet:true},tags:{corners:{ids:[1,2,3,4],turns:[0,0,0,0]},robot:{id:5}}});
  const dep=A.dependency(p,'field-camera'),pose={x:60,y:60,heading:90},ref={dependency:dep};
  camera.knownPose=R.register(camera,dep,pose,[.05,.15,.35,.45].map(t=>({...pose,t})),.5);
  const measured=[];
  for(const [motion,axis,inches] of [['forward','forward',12],['reverse','forward',-12],['left','strafe',6],['right','strafe',-6]]){
    const trace=[],readings=[];
    for(let i=0;i<=30;i++){
      const t=i/20,fraction=Math.max(0,Math.min(1,(i-9)/12)),d=inches*fraction;
      const row={t,x:pose.x-(axis==='strafe'?d:0),y:pose.y+(axis==='forward'?d:0),heading:pose.heading};
      trace.push(row);
      const ticks=Math.round(Math.sign(inches)*160*fraction);
      readings.push({t:t+.002,counts:(axis==='strafe'?[-1,-1,1,1]:[1,-1,1,-1]).map(v=>v*ticks)});
    }
    const leg={trace,motion,evidence:{settled:true}};
    assert.equal(A.cameraDriveTrial(p,leg,readings,ref,2),null,'uncertainty too large for travel');
    assert.equal(A.cameraDriveTrial(p,leg,readings.map(r=>({...r,t:r.t+4})),ref,.1),null,'unsynchronized sensors');
    const trial=A.cameraDriveTrial(p,leg,readings,ref,.1);assert.ok(trial);
    assert.equal(trial.axis,axis);assert.ok(Math.abs(trial.inches-inches)<1e-8);measured.push(trial);
    History.append(p,'camera-tags',{outcome:'miss',driveTrials:[trial],trace},'control-hub');
  }
  A.acceptDrive(p,measured);
  p.calibration=T.sanitize(JSON.parse(JSON.stringify(p.calibration)));
  assert.equal(p.calibration.runs.length,4);assert.equal(p.calibration.runs[2].trace.length,31);
  assert.equal(A.driveCalibration(p).forwardInchesPerTick,.075);
  assert.equal(A.driveCalibration(p).strafeInchesPerTick,.0375);
  p.calibration.fieldCamera.tags.robot.yaw=50;
  assert.equal(A.driveCalibration(p),null);assert.equal(p.calibration.runs[0].outcome,'miss');
});

test('accepted wheel losses lower simulated and exported speeds once, and stale matches do not',()=>{
  for(const limited of [false,true]){
    const p=project('fused');general(p);
    const c=p.calibration.chassis,r=c.byGeneral,names=Object.keys(r.evidence.encoders);
    r.at='2026-12-12T10:00:00Z';
    r.tracking={hardware:A.dependency(p,'localizer'),forward:.02,strafe:.016};
    c.motion={at:r.at,source:'wheel-encoder-estimate',weak:{name:names[3],fraction:.4,limited},
      forward:[{power:.3,ticks:600},{power:.45,ticks:900}],strafe:[{power:.3,ticks:450},{power:.45,ticks:675}]};
    c.comp={at:r.at,kS:Object.fromEntries(names.map(n=>[n,0])),
      balance:Object.fromEntries(names.map((n,i)=>[n,i===3&&!limited?1:.4]))};
    assert.deepEqual(A.simulationDrive(p),{forward:16,strafe:9.6});
    assert.deepEqual(F.autonomousHardware(p).response,{maxForward:16,maxStrafe:9.6});
    assert.deepEqual(F.autonomousHardware(p).drive.comp.balance,[.4,.4,.4,limited?.4:1]);
    c.comp.at='unrelated';
    assert.deepEqual(A.simulationDrive(p),{forward:40,strafe:24});
    c.comp.at=r.at;c.comp.balance[names[0]]=1;
    assert.deepEqual(A.simulationDrive(p),{forward:40,strafe:24});
  }
});

test('route estimates use matching accepted drive and localizer measurements, never preview or stale readings',()=>{
  const p=project('fused');general(p);
  const c=p.calibration.chassis,r=c.byGeneral;
  r.at='2026-12-12T10:00:00Z';
  r.tracking={hardware:A.dependency(p,'localizer'),forward:.02,strafe:.016};
  c.motion={at:r.at,source:'wheel-encoder-estimate',forward:[{power:.2,ticks:400},{power:.4,ticks:800}],strafe:[{power:.2,ticks:300},{power:.4,ticks:600}]};
  assert.deepEqual(A.simulationDrive(p),{forward:40,strafe:24});
  assert.deepEqual(F.autonomousHardware(p).response,{maxForward:40,maxStrafe:24});
  const perWheel=value=>Object.fromEntries(Object.keys(r.evidence.encoders).map(name=>[name,value]));
  c.comp={at:'later',kS:perWheel(.08),balance:perWheel(1)};
  assert.ok(!F.autonomousHardware(p).drive.comp);
  r.turnProfile={at:'later'};
  assert.ok(F.autonomousHardware(p).drive.comp,'the accepted turn retry supplies motor compensation');
  p.sensors.localization='encoders';assert.equal(A.simulationDrive(p),null);
  r.hardware=A.dependency(p,'drive');
  r.evidence.heading={kind:'hub',still:{n:8,rate:-.1}};
  assert.deepEqual(A.simulationDrive(p),{gyroDrift:6});
  p.sensors.localization='fused';r.hardware=A.dependency(p,'drive');r.source='simulation';assert.equal(A.simulationDrive(p),null);
  r.source='control-hub';p.setupId='different';assert.equal(A.simulationDrive(p),null);
  p.setupId='one';p.robot.driveRpm+=30;assert.equal(A.simulationDrive(p),null);
});
