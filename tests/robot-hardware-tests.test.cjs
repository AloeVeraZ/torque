'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../ui/robot-hardware-tests.js'),C=require('../ui/sim-config.js');

const proof=(amps,result='on')=>({result,amps,why:'',idle:[0,0],during:[amps,amps],idleAmps:0,samples:2});

test('single motor evidence distinguishes tracking pods, possible swapped ports, and no encoder movement',()=>{
  const names=['a','b','c','d'],roles={a:'drive',b:'pod'},e0=[0,0,0,0],amps={a:1.12};
  const result=e1=>H.association('a',names,roles,{e0,e1,amps,current:{a:proof(amps.a)}});
  assert.deepEqual(result([42,20,0,0]),{name:'a',amps:1.12,currentResult:'on',status:'matched',counts:[{name:'a',ticks:42},{name:'b',ticks:20}]});
  assert.equal(result([0,0,-39,0]).status,'ambiguous');
  assert.equal(result([0,40,0,0]).status,'no-drive-counts');
  assert.equal(result([null,0,0,0]).status,'encoder-unavailable');
  assert.equal(H.association('a',names,roles,{e0,e1:[45,0,0,0],amps}).status,'current-unverified');
  assert.equal(H.association('b',names,roles,{e0,e1:[0,40,0,0],amps:{b:.4},current:{b:proof(.4)}}).status,'tracking-pod');
});
test('individual motor and drive response checks raise power until encoder movement and keep testing the other wheels',async()=>{
  const imu=require('../ui/imu-drive-cal.js'),calls=[],names=['a','b','c','d'],limits=[.95,.3,2,.7];
  const ctx={debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:{},wheels:names.map(name=>({name,sign:1})),current:()=>true,setStop(){},say(){}};
  global.DeckImuDriveCal={...imu,createRun(){return {sample:async(pattern,seconds,power)=>{
    calls.push({pattern,power});
    const amps=Object.fromEntries(names.map(n=>[n,.35])),current=Object.fromEntries(names.map(n=>[n,proof(.35)]));
    return {ok:true,amps,current,e0:[0,0,0,0],e1:pattern.map((v,i)=>v*(power>=limits[i]?32:0)),ran:seconds,dYaw:0};
  }}}};
  try{
    const out=await H.diagnostic('motor-encoder',ctx);
    assert.deepEqual(out.motors.map(m=>[m.name,m.power,m.status]),[['a',.95,'matched'],['b',.3,'matched'],['c',1,'no-drive-counts'],['d',.7,'matched']]);
    assert.deepEqual(calls.filter(c=>c.pattern[0]>0&&c.power>=.7).map(c=>c.power),[.7,.75,.8,.85,.9,.95]);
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
test('a disconnected motor on port zero fails even if its encoder moves, while the other three are checked',async()=>{
  const imu=require('../ui/imu-drive-cal.js'),names=['left','right','backL','backR'];
  const ctx={debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:{},wheels:names.map(name=>({name,sign:1})),
    manifest:{chassisPulseCurrent:true,motors:[...names].reverse(),motorPorts:['Expansion Hub port 3','Expansion Hub port 2','Control Hub port 1','Control Hub port 0']},
    current:()=>true,setStop(){},say(){}};
  global.DeckImuDriveCal={...imu,createRun(){return {sample:async(pattern,seconds)=>{
    const i=pattern.findIndex(Boolean),name=names[i],amps=i===0?0:.4;
    return {ok:true,e0:[0,0,0,0],e1:pattern.map(v=>v*40),amps:{[name]:amps},current:{[name]:proof(amps,i===0?'off':'on')},ran:seconds,dYaw:0};
  }}}};
  try{
    await assert.rejects(H.diagnostic('motor-encoder',{...ctx,manifest:{...ctx.manifest,chassisPulseCurrent:false}}),/current Torque Debug/);
    const out=await H.diagnostic('motor-encoder',ctx);
    assert.deepEqual(out.motors.map(m=>m.status),['no-current','matched','matched','matched']);
    assert.equal(out.motors[0].power,1);assert.equal(out.motors[0].port,'Control Hub port 0');
    assert.match(H.resultLines('motor-encoder',out)[0],/left \(Control Hub port 0\).*No current draw.*power plug/);
    assert.equal(H.reviewDiagnostic('motor-encoder',out).state,'failed');
    assert.match(H.reviewDiagnostic('motor-encoder',out).issue,/Control Hub port 0/);
    // A printed status and a cached current display cannot override the raw pulse.
    out.motors[0].currentResult='on';out.motors[0].current.result='on';out.motors[0].amps=.6;
    assert.equal(H.reviewDiagnostic('motor-encoder',out).state,'failed');
    delete out.motors[0].current;assert.equal(H.reviewDiagnostic('motor-encoder',out),null);
  }finally{delete global.DeckImuDriveCal;}
});
test('individual motor checks stop climbing on missing channels and require measured return current',async t=>{
  const imu=require('../ui/imu-drive-cal.js'),names=['a','b','c','d'],calls=[];
  const ctx={debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:{},wheels:names.map(name=>({name,sign:1})),
    current:()=>true,setStop(){},say(){}};
  t.mock.method(imu,'createRun',()=>({sample:async(pattern,seconds,power)=>{
    const i=pattern.findIndex(Boolean),name=names[i],off=i===0&&pattern[i]<0,amps=off?0:.4;
    calls.push({name,power,sign:pattern[i]});
    return {ok:true,e0:[0,0,0,0],e1:pattern.map((v,j)=>i===1&&j===1?null:v*40),amps:{[name]:amps},
      current:{[name]:proof(amps,off?'off':'on')},ran:seconds,dYaw:0};
  }}));
  const run=await H.diagnostic('motor-encoder',ctx);
  assert.deepEqual(run.motors.map(m=>m.status),['no-current','encoder-unavailable','matched','matched']);
  // A motor that fails is checked once more at the same power (one bad reading is no answer), never at a higher one.
  assert.deepEqual(calls.filter(c=>c.name==='a'||c.name==='b').map(c=>[c.name,c.power,c.sign]),[['a',.2,1],['a',.2,-1],['a',.2,1],['a',.2,-1],['b',.2,1],['b',.2,1]]);
  const restored=H.reviewDiagnostic('motor-encoder',JSON.parse(JSON.stringify(run)));
  assert.equal(restored.state,'failed');assert.match(restored.issue,/Return pulse.*No current draw/);
});
test('a motor that fails once at a power and passes when checked again there keeps the pass; a drive power problem is measured twice before it stands',async t=>{
  const imu=require('../ui/imu-drive-cal.js'),names=['a','b','c','d'];let n=0;
  const ctx={debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:{},wheels:names.map(name=>({name,sign:1})),current:()=>true,setStop(){},say(){}};
  t.mock.method(imu,'createRun',()=>({sample:async(pattern,seconds)=>{
    const i=pattern.findIndex(Boolean),name=names[i],off=pattern[i]<0;
    // Motor a's first pulse comes back with its encoder stale (no counts), then it reads right.
    const stale=i===0&&!off&&n++===0;
    return {ok:true,e0:[0,0,0,0],e1:pattern.map(v=>stale?0:v*40),amps:{[name]:.4},current:{[name]:proof(.4,'on')},ran:seconds,dYaw:0};
  }}));
  const run=await H.diagnostic('motor-encoder',ctx);
  assert.equal(run.motors[0].status,'matched','the second look at the same power is kept');
  t.mock.restoreAll();const powers=[];
  t.mock.method(imu,'createRun',()=>({sample:async(pattern,seconds,power)=>{powers.push(power);
    // Only part of the motion each time: a problem at 25%, measured again there before it stands.
    return {ok:true,e0:[0,0,0,0],e1:pattern.map((v,j)=>j===0?v*40:0),amps:{},current:{},ran:seconds,dYaw:0};}}));
  const drive=await H.diagnostic('turn-response',{...ctx,roles:Object.fromEntries(names.map(x=>[x,'drive']))});
  assert.equal(powers.filter(p=>p===.25).length,4,'two pulses at 25%, twice: '+powers);assert.match(drive.problem,/measured twice/);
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
          for(const fn of listeners)fn({t:525,tt:{id,fin:1,result}}, {'i:imu:age':999});
        },450);
        for(const fn of listeners)fn({t:25,tt:{id,fin:0}},{});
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

test('Calibrate reads the IMU Setup → Configure marks as the robot’s, the hub’s own only when the robot does not list that one',()=>{
  const hub={n:'onboard',k:'imu',h:173,b:0},added={n:'external',k:'imu',h:173,b:1};
  const readout=[{name:'onboard',kind:'imu',hub:'control',tag:'ControlHubImuBHI260AP'},{name:'external',kind:'imu',hub:'control',tag:'RevExternalImu'}];
  assert.equal(H.robotImuName({i2c:[added,hub]},readout,'external'),'external');
  assert.equal(H.robotImuName({i2c:[added,hub]},readout,'onboard'),'onboard');
  assert.equal(H.robotImuName({i2c:[hub]},readout,'gone'),'onboard','a name the robot does not list falls back to the hub’s IMU');
  assert.equal(H.robotImuName(undefined,readout,'external'),'external');
});

function liveImu(){
  const ch={imu:'onboard',mount:{hubLogo:'up',hubUsb:'forward'},guess:{frontLeft:'a',frontRight:'b',backLeft:'c',backRight:'d'}};
  const manifest={i2c:[{n:'other',k:'imu',h:173,b:1},{n:'onboard',k:'imu',h:173,b:0}],motors:['a','b','c','d'],chassisPulse:true,relativeTurn:true};
  const frame={t:0,on:[0,1]},v={'i:onboard:yaw':0,'i:onboard:age':0,'i:other:age':999};
  const project={robot:{},calibration:{hub:{readout:[]}}},sent=[],listeners=new Set();
  const debug={running:()=>true,latest:()=>({manifest,frame}),values:()=>v,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},send:async line=>{sent.push(line);return true;}};
  const host={project:()=>project,chassis:()=>ch,debug:()=>debug,source:()=>'control-hub',targetKey:()=>'k'};
  const tests=H.create({box:{addEventListener(){}},host});
  const emit=fields=>{Object.assign(frame,fields);for(const fn of listeners)fn(frame,v);};
  return {project,ch,frame,v,manifest,sent,emit,listeners,host,debug,tests,live:()=>H.availability(project,ch,debug,'control-hub'),run:id=>tests.automatic(id,{stopped:()=>false})};
}

test('IMU diagnostics distinguish checking, missing, stale, paused for a turn and unresponsive, using only the selected sensor',()=>{
  const {project,ch,frame,v,manifest,live}=liveImu();
  assert.equal(live().motion,'','the unrelated external IMU is offline');
  frame.on[1]=-1;assert.match(live().motion,/checking the built-in Control Hub IMU/i);
  frame.on[1]=0;assert.match(live().motion,/built-in Control Hub IMU is not responding/);
  frame.on[1]=1;v['i:onboard:age']=300;assert.equal(live().motion,'');
  v['i:onboard:age']=301;
  assert.match(live().motion,/built-in Control Hub IMU.*300 ms.*restart the Control Hub/);
  assert.doesNotMatch(live().hub,/cable|name|bus|Configure/i);
  frame.tt={fin:0};assert.match(live().motion,/Wait for the turn/);
  frame.tt.fin=1;assert.match(live().motion,/300 ms/,'a completed turn still needs fresh data');
  project.calibration.hub.readout=[{name:'onboard',kind:'imu',hub:'control',tag:'RevExternalImu'}];
  assert.match(live().motion,/external IMU/,'an explicit external device on bus zero');
  ch.imu='other';assert.match(live().hub,/external IMU is not responding/);
  ch.imu='gone';assert.match(live().motion,/does not list.*Setup → Configure/);
  ch.imu='onboard';manifest.i2c[1].k='pinpoint';assert.match(live().motion,/does not list/);
});

test('an unresponsive Hub blocks even fresh headings and movement, and a legacy frame still works',async()=>{
  const {frame,manifest,live,run,sent}=liveImu();
  frame.hubUnresponsive=true;
  for(const id of ['imu-still','power','relative-turn']){
    const r=await run(id);
    assert.equal(r.outcome,'failed');assert.equal(r.blocksDrive,true);
    assert.match(r.problem,/Control Hub is unresponsive/);assert.doesNotMatch(r.problem,/IMU|cable/);
  }
  assert.deepEqual(sent,[]);
  manifest.hubs=[{address:173},{address:2}];
  assert.match(live().hub,/A robot hub is unresponsive/,'the signal can come from an Expansion Hub');
  frame.hubUnresponsive=false;assert.equal(live().motion,'');
  delete frame.hubUnresponsive;assert.equal(live().motion,'');
});

test('a telemetry gap is not an IMU failure, and a later frame cannot hide the first fault',async()=>{
  for(const [time,reason] of [[330,/built-in Control Hub IMU.*300 ms/],[55,/built-in Control Hub IMU.*300 ms/]]){
    const {run,v,emit,listeners}=liveImu(),pending=run('imu-still');
    emit({t:25});v['i:onboard:age']=499;emit({t:time});emit({t:time+30,on:[0,0]});
    const r=await pending;assert.equal(r.outcome,'failed');assert.match(r.problem,reason);
    assert.equal(listeners.size,0);
  }
});

test('an onboard turn stops immediately on a Hub fault, even with fresh Debug traffic',async()=>{
  const {run,sent,listeners,emit}=liveImu(),pending=run('relative-turn');
  assert.match(sent[0],/^U\t/);
  emit({t:25,hubUnresponsive:true});
  const r=await pending;
  assert.equal(r.outcome,'failed');assert.equal(r.blocksDrive,true);assert.match(r.problem,/Control Hub is unresponsive/);
  assert.equal(sent.at(-1),'X');assert.equal(sent.filter(s=>s.startsWith('U')).length,1);assert.equal(listeners.size,0);
});

test('an older turn helper cannot give cable advice for the built-in IMU',async()=>{
  const {run,sent,emit}=liveImu(),pending=run('relative-turn');
  const id=Number(sent[0].split('\t')[2]);
  emit({t:25,tt:{id,fin:1,state:"problem: The heading sensor stopped answering for over a second. Check the IMU's cable."}});
  const r=await pending;
  assert.equal(r.outcome,'failed');assert.equal(r.blocksDrive,true);
  assert.match(r.problem,/built-in Control Hub IMU/);assert.doesNotMatch(r.problem,/cable|Configure/);
});

test('every hardware diagnostic has exactly one destination and the stand check comes last',()=>{
  assert.deepEqual(H.automaticIds,['imu-still','power','turn-response','relative-turn','odometry-line','heading-finish']);
  assert.deepEqual([...H.guidedIds,'imu-orientation'].sort(),H.catalog.map(t=>t.id).sort());
});

test('a stationary, sideways or backwards pose cannot pass a forward estimate',()=>{
  const review=pose=>H.reviewDiagnostic('odometry-line',{pose,goal:6,control:{power:.25,seconds:.4},localizer:'Pinpoint'});
  for(const x of [0,-5,.1])assert.equal(review({x,y:.2,h:0}).state,'incomplete');
  assert.equal(review({x:4,y:.2,h:0}).state,'done');
});

test('manual checks share one notice and retain individual disabled reasons',()=>{
  const was=globalThis.DeckChassisOdometry;globalThis.DeckChassisOdometry={steps:()=>[]};
  try{let blocked=true;const box={innerHTML:'',ownerDocument:{activeElement:null},contains:()=>false,addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]};
    const ui=H.create({box,host:{view:()=>'manual',blocked:()=>blocked,project:()=>({robot:{},sensors:{localization:'encoders'}}),source:()=>'control-hub',debug:()=>({running:()=>true}),targetKey:()=>'x',tuningPlan:()=>({steps:[]})}});
    ui.refresh();const say='<div class="notice warn cal-wait"><p>Finish or stop the current check first.</p></div>';
    assert.ok(box.innerHTML.startsWith(say));
    assert.equal(box.innerHTML.match(/class="notice warn cal-wait"/g).length,1);
    assert.match(box.innerHTML,/data-hardware-guided="" disabled data-disabled-reason="Finish or stop the current check first."/);
    assert.match(box.innerHTML,/data-hardware-run="imu-orientation" disabled/);
    blocked=false;ui.refresh();assert.doesNotMatch(box.innerHTML,/Finish or stop the current check first/,'nothing running: no block');
  }finally{globalThis.DeckChassisOdometry=was;}});
test('a hardware check ends as canceled only on Stop: lost readings fail with a reason, and a late frame is skipped',async()=>{
  const manifest={i2c:[{n:'imu',k:'imu'}],motors:['a','b','c','d'],chassisPulse:true};
  let t=0,mode='late',listeners=new Set();
  const values=()=>({'i:imu:yaw':0,'i:imu:age':0});
  const debug={running:()=>true,latest:()=>({manifest,frame:{t,on:[1]}}),values,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},send:async()=>true,onEnd:()=>()=>{}};
  const timer=setInterval(()=>{
    if(mode==='silent')return;
    t+=30;for(const fn of listeners)fn({t,on:[1]},values());
    // One frame a little older than the last, as a link can deliver it late.
    if(mode==='late')for(const fn of listeners)fn({t:t-45,on:[1]},values());
  },30);
  const host={project:()=>({robot:{}}),chassis:()=>({imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'},guess:{frontLeft:'a',frontRight:'b',backLeft:'c',backRight:'d'}}),
    debug:()=>debug,source:()=>'control-hub',targetKey:()=>'k',saveResult:async()=>{}};
  const doc={hidden:false,addEventListener(){},removeEventListener(){}};
  const tests=H.create({box:{ownerDocument:doc,addEventListener(){}},host});
  try{
    // Wall-clock timers: a machine busy with other tests can stall them past 0.3 s, which is a real loss of readings, so try again.
    let ok;for(let i=0;i<3&&ok?.outcome!=='completed';i++)ok=await tests.automatic('imu-still',{stopped:()=>false});
    assert.equal(ok.outcome,'completed',ok.problem);
    mode='silent';
    const lost=await tests.automatic('imu-still',{stopped:()=>false});
    assert.equal(lost.outcome,'failed',lost.problem);assert.match(lost.problem,/stopped for a moment/);
    assert.doesNotMatch(lost.problem,/Setup → Debug/);
  }finally{clearInterval(timer);}
});
test('a moving check cut short holds the floor checks after it, unless a person pressed Stop',async()=>{
  // No readings ever come, so the check fails inside its guards before any reading is kept.
  const manifest={i2c:[{n:'imu',k:'imu'}],motors:['a','b','c','d'],chassisPulse:true,chassisPulseCurrent:true};
  const debug={running:()=>true,latest:()=>({manifest,frame:{t:0,on:[1]}}),values:()=>({'i:imu:yaw':0,'i:imu:age':0}),listen:()=>()=>{},send:async()=>true,onEnd:()=>()=>{}};
  const host={project:()=>({robot:{}}),chassis:()=>({imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'},guess:{frontLeft:'a',frontRight:'b',backLeft:'c',backRight:'d'}}),
    debug:()=>debug,source:()=>'control-hub',targetKey:()=>'k',saveResult:async()=>{}};
  const tests=H.create({box:{ownerDocument:{hidden:false,addEventListener(){},removeEventListener(){}},addEventListener(){}},host});
  const cut=await tests.automatic('power',{stopped:()=>false});
  assert.equal(cut.outcome,'failed');assert.equal(cut.blocksDrive,true,cut.problem);
  const pressed=await tests.automatic('power',{stopped:()=>true,canceled:()=>true});
  assert.equal(pressed.outcome,'aborted');assert.equal(pressed.blocksDrive,false);
  assert.equal(pressed.problem,'Stopped.');assert.deepEqual(pressed.lines,['Stopped.'],'a person’s Stop never blames the connection or setup');
});
test('IMU noise and drift passes on a real Control Hub standing still',()=>{
  const I=require('../ui/imu-drive-cal.js'),{frames}=require('./fixtures/real-still-imu.json'),read=I.yawReader('hub','imu',{axis:'Z',sign:1}),kept=[];
  for(const {t,imu} of frames){const h=read(Object.fromEntries(Object.entries(imu).map(([k,v])=>['i:imu:'+k,v])),t/1000);if(Number.isFinite(h))kept.push({t:t/1000,yaw:h});}
  const s=I.stillOf(kept),review=H.reviewDiagnostic('imu-still',{axis:'Z',noise:s.sd,drift:s.rate,samples:s.n,duration:kept.at(-1).t-kept[0].t});
  assert.equal(review.state,'done',review.issue);assert.ok(frames.every((f,i)=>!i||f.t-frames[i-1].t<300),'no gap a check counts as lost');
});
// The drive checks: which pulses move the robot is scripted by power, one answer per pair of pulses, the last repeating.
async function drivePulses(t,id,script){const imu=require('../ui/imu-drive-cal.js'),names=['a','b','c','d'],order=[];let n=0,ok=true;t.mock.restoreAll();
  const said=[];
  t.mock.method(imu,'createRun',()=>({sample:async(pattern,seconds,power)=>{
    if(n++%2===0){order.push(power);const l=script[power]||[true];ok=l.length>1?l.shift():l[0];}
    return {ok:true,e0:[0,0,0,0],e1:pattern.map((v,j)=>ok===true||ok===false&&j===0?v*power*100:0),amps:{},current:{},ran:seconds,dYaw:id==='turn-response'&&ok===true?Math.sign(-pattern[0])*20:0};}}));
  const r=await H.diagnostic(id,{debug:{},ch:{imu:'imu'},project:{},up:{axis:'Z',sign:1},roles:Object.fromEntries(names.map(x=>[x,'drive'])),wheels:names.map(name=>({name,sign:1})),current:()=>true,setStop(){},say:x=>said.push(x)});
  return {r,order,said,powers:r.moves.map(m=>m.power)};}
test('Drive power response keeps the previous verified pair on a miss without extra motion',async t=>{
  for(const [miss,kept,order] of [[.3,.2,[.2,.3]],[.4,.3,[.2,.3,.4]]]){
    for(const failed of [false,null]){
      const {r,order:sent}=await drivePulses(t,'power',{[miss]:[failed]});
      assert.deepEqual(sent,order);
      assert.deepEqual(r.higher,{kept,next:miss});
      assert.ok(r.problem.includes(`missed at ${miss*100}%, so Torque kept ${kept*100}%`),r.problem);
      const review=H.reviewDiagnostic('power',r);
      assert.equal(review.state,'done');
      assert.match(review.lines.join(' '),/Wheel count spread/);
      assert.equal(H.reviewDiagnostic('power',{...r,higher:{kept:.1,next:miss}}),null);
      const invalid=structuredClone(r);
      invalid.moves.find(m=>m.power===kept).ticks[0]=0;
      assert.equal(H.reviewDiagnostic('power',invalid),null);
    }
  }
  const stiff=await drivePulses(t,'power',{.2:[false],.3:[null]});
  assert.deepEqual(stiff.order,[.2,.3,.4]);assert.equal(stiff.r.problem,'');
  const none=await drivePulses(t,'power',{.2:[null],.3:[null],.4:[false]});assert.ok(none.r.problem);assert.equal(none.r.higher,undefined,'nothing landed, so it did not pass');
  for(const id of ['balance','turn-response']){const r=await drivePulses(t,id,{.25:[false]});assert.ok(r.r.problem);assert.equal(r.r.higher,undefined,id+' stops at the first power that lands');}
  const top=await drivePulses(t,'power',{.2:[null],.3:[null],.4:[null],.5:[null],.6:[null],.7:[null],.75:[null],.8:[null],.85:[null],.9:[null],.95:[null],1:[false,true]});
  assert.equal(top.r.problem,'',top.r.problem);assert.deepEqual(top.order.slice(-3),[1,1,1],'100% landed on its second try, so once more');
});
test('Relative turns that do not settle are made once more under a new id, and not a third time',async()=>{
  for(const settles of [1,2,9]){const listeners=new Set(),ids=[];
    const debug={listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},values:()=>({}),send(line){const id=Number(line.split('\t')[2]);ids.push(id);const ok=ids.length>=settles;
      setTimeout(()=>{for(const fn of [...listeners])fn({t:25,tt:{id,fin:1,result:JSON.stringify({tolerance:2,turns:[45,-45].map(x=>({target:x,peak:x,final:ok?x:x/2,settled:ok,seconds:1}))})}},{});},2);return true;}};
    const r=await H.diagnostic('relative-turn',{debug,ch:{imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'}},project:{controller:'ftc',robot:C.robot({},'ftc'),calibration:{chassis:{}}},up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'},
      wheels:['lf','rf','lb','rb'].map(name=>({name,sign:1})),current:()=>true,sameRobot:()=>true,stop(){},say(){}},{angle:45});
    assert.equal(ids.length,Math.min(settles,2));assert.equal(new Set(ids).size,ids.length);assert.equal(r.turns.every(x=>x.settled),settles<=2);
    if(settles<=2)assert.equal(r.problem,undefined);else assert.match(r.problem,/^Relative turns to a target missed at 45% twice\. Both target turns must settle\.$/);}
});
// A real mecanum (2026-12-22): Turn tuning had landed, and this check run alone turned by the default numbers and stood 2.6° and 4.3° short.
test('Relative turns run alone go by the Turn tuning on its row, and by the default numbers with none, one of another setup or one not kept',async()=>{
  const project={controller:'ftc',robot:C.robot({},'ftc'),calibration:{chassis:{}}},hardware=require('../ui/auto-calibration.js').dependency(project,'drive');
  const row={best:{power:1,slowFrom:85,brake:.00138},least:.144,tolerance:2,hardware};
  for(const [turnRow,own] of [[row,true],[undefined,false],[{...row,hardware:'other wheels'},false],[{...row,hardware:undefined},false],[{...row,unsaved:true},false]]){const listeners=new Set(),sent=[];
    const debug={listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},values:()=>({}),send(line){sent.push(line.split('\t'));const id=+sent.at(-1)[2];
      setTimeout(()=>{for(const fn of [...listeners])fn({t:25,tt:{id,fin:1,result:JSON.stringify({tolerance:2,turns:[45,-45].map(x=>({target:x,peak:x,final:x,settled:true,seconds:1}))})}},{});},2);return true;}};
    const r=await H.diagnostic('relative-turn',{debug,turnRow,ch:{imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'}},project,up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'},
      wheels:['lf','rf','lb','rb'].map(name=>({name,sign:1})),current:()=>true,sameRobot:()=>true,stop(){},say(){}},{angle:45});
    // power, least power, where it slows: never over 45% here, whatever the tuning kept.
    assert.deepEqual(sent[0].slice(4,7),own?['0.45','0.144','85']:['0.45','0.07','60']);assert.equal(r.profile,own?'measured':'default');}
});
test('Relative turns that made one turn only are not made again: the robot was not at rest',async()=>{
  const listeners=new Set(),ids=[];
  const debug={listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},values:()=>({}),send(line){const id=Number(line.split('\t')[2]);ids.push(id);
    setTimeout(()=>{for(const fn of [...listeners])fn({t:25,tt:{id,fin:1,result:JSON.stringify({tolerance:2,turns:[{target:45,peak:45,final:20,settled:false,seconds:1}]})}},{});},2);return true;}};
  const r=await H.diagnostic('relative-turn',{debug,ch:{imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'}},project:{controller:'ftc',robot:C.robot({},'ftc'),calibration:{chassis:{}}},up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'},
    wheels:['lf','rf','lb','rb'].map(name=>({name,sign:1})),current:()=>true,sameRobot:()=>true,stop(){},say(){}},{angle:45});
  assert.equal(ids.length,1);assert.equal(r.problem,'Relative turns to a target made one turn that did not come to rest, so Torque did not turn the robot back.');
});
test('a floor check whose reading was missed twice is reported and holds no later check',async t=>{
  await drivePulses(t,'power',{.2:[null],.3:[null],.4:[false]});  // the scripted pulses stay in place for the run below
  const roles={a:'drive',b:'drive',c:'drive',d:'drive'};
  const manifest={i2c:[{n:'imu',k:'imu'}],motors:['a','b','c','d'],chassisPulse:true,chassisPulseCurrent:true};
  const debug={running:()=>true,latest:()=>({manifest,frame:{t:0,on:[1]}}),values:()=>({'i:imu:yaw':0,'i:imu:age':0}),listen:()=>()=>{},send:async()=>true,onEnd:()=>()=>{}};
  const host={project:()=>({robot:{}}),chassis:()=>({imu:'imu',encoderRoles:roles,mount:{hubLogo:'up',hubUsb:'forward'},guess:{frontLeft:'a',frontRight:'b',backLeft:'c',backRight:'d'}}),
    debug:()=>debug,source:()=>'control-hub',targetKey:()=>'k',saveResult:async()=>{}};
  const go=()=>H.create({box:{ownerDocument:{hidden:false,addEventListener(){},removeEventListener(){}},addEventListener(){}},host}).automatic('power',{stopped:()=>false});
  const r=await go();assert.equal(r.outcome,'missed',r.problem);assert.equal(r.blocksDrive,false);assert.match(r.problem,/measured twice\)$/);
  await drivePulses(t,'power',{.4:[false]});const low=await go();
  assert.equal(low.outcome,'completed','it passed at 30%');assert.equal(low.blocksDrive,false);assert.match(low.problem,/missed at 40%, so Torque kept 30%/,'and still says what 40% did');
});
test('motors named in Setup that this Control Hub does not have are named, and nothing connected is no error',()=>{
  global.DeckLinks=require('../ui/sim-links.js');global.DeckSimConfig=C;
  try{
    const slots=['frontLeft','frontRight','backLeft','backRight'],ch={imu:'imu',guess:Object.fromEntries(slots.map(k=>[k,k]))};
    assert.match(H.availability({},ch,null,'none').motion,/^Connect the Control Hub/);
    const debug=motors=>({running:()=>true,latest:()=>({frame:{on:[1]},manifest:{motors,i2c:[{n:'imu',k:'imu'}],chassisPulse:true}}),values:()=>new Proxy({},{get:(_,k)=>/yaw|:[XYZxyz]$|quat|:[hpr]$/.test(k)?0:undefined})});
    const say=motors=>H.availability({},ch,debug(motors),'control-hub').motion;
    assert.match(say(['a','b','c','d']),/^This Control Hub has no motor named frontLeft, frontRight, backLeft, backRight\. In Setup, open/);assert.equal(say(slots),'');
  }finally{delete global.DeckLinks;delete global.DeckSimConfig;}
});
test('the odometry straight line goes on past a reading that comes twice or late, and drives back; a new Torque Debug session fails it',async t=>{
  const imu=require('../ui/imu-drive-cal.js'),names=['a','b','c','d'],keys=['frontLeft','frontRight','backLeft','backRight'];
  const reference={motors:Object.fromEntries(keys.map((k,i)=>[k,{name:names[i],sign:1}])),forwardInchesPerTick:.01,strafeInchesPerTick:.01};
  for(const [back,ok] of [[0,true],[20,true],[2000,false]]){let listener=null,time=5000,pos=0,pulses=0;t.mock.restoreAll();
    const values=()=>({'i:imu:yaw':0,...Object.fromEntries(names.map(n=>[`m:${n}:pos`,pos]))}),send=at=>listener?.({t:at},values());
    t.mock.method(imu,'createRun',()=>({stop(){},sample:async pattern=>{pulses++;for(let k=0;k<12;k++){pos+=50*pattern[0];send(time+=25);if(k===5)send(time-back);}return {ok:true,ran:.4};}}));
    const p={controller:'ftc',robot:C.robot({},'ftc'),sensors:{localization:'encoders'},calibration:{chassis:{}}};
    const go=()=>H.diagnostic('odometry-line',{debug:{listen(fn){listener=fn;return ()=>{listener=null;};},values,send(){}},manifest:{motors:names},ch:{imu:'imu'},project:p,reference,up:{axis:'Z',sign:1},roles:Object.fromEntries(names.map(x=>[x,'drive'])),
      wheels:names.map(name=>({name,sign:1})),current:()=>true,setStop(){},say(){}},{goal:6});
    if(!ok){await assert.rejects(go(),/readings were incomplete/);continue;}
    const r=await go();assert.ok(Math.abs(r.pose.x-5.5)<.01,`${r.pose.x}`);assert.equal(pulses,6,'three round trips');}
});

function lineRobot(localization='encoders',frontLeftRatio=1){
  const A=require('../ui/auto-calibration.js'),slots=['frontLeft','frontRight','backLeft','backRight'];
  const robot=C.robot({wheelDiameterMm:96,driveRpm:435},'ftc');
  robot.wiring={devices:Object.fromEntries(slots.map(k=>['robot.'+k,{model:'gobilda-5203-435'}])),
    sensors:slots.map(k=>({id:'e'+k,model:'motor-encoder',for:'robot.'+k}))};
  robot.wiring.devices['robot.frontLeft'].ratio=frontLeftRatio;
  const devices=[{name:'imu',kind:'imu'}],project={controller:'ftc',robot,sensors:{localization},calibration:{hub:{config:{devices}},chassis:{}}};
  const rows=require('../ui/sim-wiring.js').state(project).rows,names=slots.map(k=>rows.find(r=>r.key==='robot.'+k).name);
  const ch={imu:'imu',up:{axis:'Z',sign:1},mount:{hubLogo:'up',hubUsb:'forward'},guess:{},reversed:{},encoderRoles:A.encoderRoles(project)};
  const wheels={},encoders={},motors={},v={'i:imu:yaw':179,'i:imu:age':0};
  for(const [i,name] of names.entries()){
    const key=slots[i],driveSign=i%2?1:-1,sign=i===0||i===3?-1:1;
    ch.guess[key]=name;ch.reversed[name]=driveSign<0;devices.push({name,kind:'motor'});
    wheels[key]={name,driveSign};encoders[name]={role:'drive',status:'observed',sign};motors[key]={name,sign:driveSign*sign};
    v[`m:${name}:pos`]=500+i;
  }
  const general=project.calibration.chassis.byGeneral={source:'control-hub',hardware:A.dependency(project,'drive'),physicalDriveKey:'test-hub',
    evidence:{wheels,encoders,heading:{name:'imu',kind:'hub'}}};
  const reference={motors,forwardInchesPerTick:.01,strafeInchesPerTick:.02};
  const manifest={motors:names,i2c:[{n:'imu',k:'imu',h:173,b:0}],chassisPulse:true},frame={t:1000,on:[1],i:[{age:0}]},listeners=new Set();
  const debug={running:()=>true,latest:()=>({manifest,frame}),values:()=>v,send:async()=>true,listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);}};
  const host={project:()=>project,chassis:()=>ch,debug:()=>debug,source:()=>'control-hub',targetKey:()=>'k',
    verifiedGeneral:()=>general,verifiedDriveReference:()=>null,evidence:()=>({manifest,frame,values:v})};
  const tests=H.create({box:{addEventListener(){}},host});
  const emit=(counts,yaw)=>{
    counts.forEach((ticks,i)=>{v[`m:${names[i]}:pos`]+=ticks;});v['i:imu:yaw']=yaw;frame.t+=50;
    for(const fn of listeners)fn(frame,v);
  };
  return {project,devices,names,general,reference,host,v,frame,manifest,emit,tests,
    source:()=>H.positionSource(project,ch,v,manifest,ch.up,frame,reference),
    run:(goal,stopped=()=>false)=>tests.automatic('odometry-line',{stopped,goal})};
}

test('the straight-line check uses signed drive counts and wrapped IMU yaw when the Hub has no dedicated odometry',async t=>{
  global.DeckChassisOdometry=require('../ui/chassis-odometry.js');
  t.after(()=>{delete global.DeckChassisOdometry;});
  let bot,pulses;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds,power)=>{
    pulses.push({pattern,seconds,power});
    if(pulses.length%2)bot.emit([200,100,-100,-100],-179); // Front left has a 2:1 reduction.
    else bot.emit([-200,-100,100,100],179);
    return {ok:true,ran:seconds};
  }}));
  for(const loc of ['encoders','fused','optical','gyro']){
    bot=lineRobot(loc,2);pulses=[];
    if(loc==='gyro'){
      // Run All can use the checks from this run before General tuning is saved.
      bot.host.verifiedGeneral=()=>null;
      bot.host.reusableChecks=()=>({directions:{names:bot.names,signs:[-1,1,-1,1]},'motor-encoder':{encoders:bot.general.evidence.encoders}});
      delete bot.project.calibration.chassis.byGeneral;
    }
    const plan=bot.tests.plan();
    assert.ok(plan.tests.includes('odometry-line'),loc);
    assert.equal(plan.blocked['odometry-line'],'');
    const result=await bot.run(3.1);
    assert.equal(result.outcome,'completed',result.problem);
    assert.equal(result.readings.localizer,'Drive encoders and IMU');
    assert.equal(result.readings.nominal,true);
    const {x,y,h}=result.readings.pose,distance=100*Math.PI*96/25.4/384.5;
    assert.equal(h,2);
    assert.ok(Math.abs(x-distance*Math.cos(Math.PI/180))<1e-6,x);
    assert.ok(Math.abs(y-distance*Math.sin(Math.PI/180))<1e-6,y);
    assert.deepEqual(pulses.map(p=>p.pattern),Array(3).fill([[-1,1,-1,1],[1,-1,1,-1]]).flat());
    assert.ok(pulses.every(p=>p.power.every(v=>v>0&&v<=.25)&&p.seconds<=.5));
    assert.equal(result.readings.pairs.length,3);
    assert.ok(result.readings.pairs.every(p=>Math.abs(p.back.pose.x)<.01&&p.back.pose.h===0));
    assert.ok(pulses[2].power[1]<pulses[2].power[0],'reduce the right side after drifting left');
  }
});

test('a measured drive reference takes precedence over nominal wheel travel and keeps the strafe sign',async t=>{
  const bot=lineRobot();
  bot.host.verifiedDriveReference=()=>bot.reference;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds)=>{
    bot.emit([180,220,-220,-180].map(v=>v*pattern[1]),179);
    return {ok:true,ran:seconds};
  }}));
  const result=await bot.run(2.2);
  assert.equal(result.outcome,'completed',result.problem);
  assert.ok(!result.readings.nominal);
  assert.deepEqual(result.readings.pose,{x:2,y:.4,h:0});
});

test('drive odometry requires all four verified encoders and a fresh IMU before moving',async t=>{
  let starts=0;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>{starts++;throw Error('unexpected pulse');});
  for(const invalidate of [
    b=>{b.v['i:imu:age']=301;},
    b=>{delete b.v['i:imu:yaw'];},
    b=>{delete b.v[`m:${b.names[2]}:pos`];},
    b=>{b.general.evidence.encoders[b.names[1]].role='pod';},
    b=>{b.general.evidence.encoders[b.names[0]].status='missing';},
    b=>{b.host.verifiedGeneral=()=>null;}
  ]){
    const bot=lineRobot();invalidate(bot);
    const result=await bot.run();
    assert.equal(result.outcome,'skipped',result.problem);
  }
  assert.equal(starts,0);
});

test('a drive estimate cannot count a null encoder as zero or integrate an old IMU sample',()=>{
  const {source,v,frame,names}=lineRobot();
  for(const bad of [{[`m:${names[0]}:pos`]:null},{'i:imu:age':301}]){
    const reader=source();
    assert.ok(reader.step(v,1,frame));
    assert.equal(reader.step({...v,...bad},1.05,frame),null);
  }
});

test('Pinpoint and OTOS have priority and losing them never silently changes the source to drive encoders',async t=>{
  let starts=0;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>{starts++;throw Error('unexpected pulse');});
  for(const [loc,kind,label] of [['fused','pinpoint','Pinpoint'],['optical','otos','OTOS']]){
    const bot=lineRobot(loc),{devices,manifest,frame,v}=bot;
    devices.push({name:kind,kind});
    assert.equal((await bot.run()).outcome,'skipped','configured but missing from the live manifest');
    manifest.i2c.push({n:kind,k:kind});frame.on.push(1);frame.i.push({age:0,v:{status:'READY'}});
    for(const key of ['x','y','h','ex','ey','age'])v[`i:${kind}:${key}`]=0;
    const sensor=bot.source();
    assert.equal(sensor.name,label);
    assert.ok(sensor.step(v,1,frame));
    v[`i:${kind}:age`]=301;
    assert.equal(sensor.step(v,1.05,frame),null);
    assert.equal((await bot.run()).outcome,'skipped');
  }
  assert.equal(starts,0);
});

test('tracking pods remain the position source when configured, even with four available drive encoders',()=>{
  for(const loc of ['odometry','odometry3']){
    const bot=lineRobot(loc);
    for(const row of require('../ui/sim-wiring.js').state(bot.project).rows.filter(r=>r.role==='pod')){
      bot.manifest.motors.push(row.name);
      bot.v[`m:${row.name}:pos`]=0;
    }
    assert.equal(bot.source().name,'Tracking wheels and IMU');
    delete bot.v['m:perp:pos'];
    assert.equal(bot.source(),null);
  }
});

test('line tuning adjusts distance and signed steering then keeps the closest complete round trip',async t=>{
  const bot=lineRobot(),moves=[];
  bot.host.verifiedDriveReference=()=>bot.reference;
  bot.manifest.chassisPulseLine=true;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',opts=>({stop(){},sample:async(pattern,seconds,power,hold)=>{
    assert.equal(opts.chassisPulseLine,true);
    const i=moves.length;
    const count=[520,-490,370,-400,430,-410][i],yaw=[174,178,179,179,175,179][i];
    moves.push({pattern,seconds,power,hold});
    bot.emit([count,count,-count,-count],yaw);
    return {ok:true,ran:seconds,line:{distance:count*.01,turn:yaw-179,reached:true,correction:.02}};
  }}));
  const result=await bot.run(4);
  assert.equal(result.outcome,'completed',result.problem);
  assert.equal(moves.length,6);
  assert.deepEqual(moves[0].hold.scales,[.01,.01,-.01,-.01]);
  assert.equal(moves[0].hold.goal,4);
  assert.ok(moves[1].hold.goal < -5,'return corrects overshoot');
  assert.equal(moves[1].hold.error,5,'maintain the original heading in reverse');
  assert.ok(moves[2].hold.goal < 4,'second forward distance accounts for the previous return');
  assert.ok(moves[2].power[0]<moves[2].power[1],'hold back left side after a clockwise error');
  assert.ok(moves[2].seconds<moves[0].seconds);
  assert.equal(result.readings.bestPass,2);
  assert.match(result.lines.join(' '),/Pass 3.*Kept pass 2/);
  assert.equal(H.reviewDiagnostic('odometry-line',result.readings).state,'done');
  assert.equal(H.reviewDiagnostic('odometry-line',{...result.readings,pairs:result.readings.pairs.slice(0,1)}),null);
});

test('line tuning does not continue blindly after a stale return, a reversed leg, excessive yaw, a stalled wheel or Stop',async t=>{
  for(const what of ['stale','reversed','heading','stall','one tick','stop','missing']){
    t.mock.restoreAll();
    const bot=lineRobot();
    bot.host.verifiedDriveReference=()=>bot.reference;
    let pulses=0,stopped=false;
    t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds)=>{
      pulses++;
      if(pulses===1)bot.emit([400,400,-400,-400],179);
      else {
        if(what==='stop')stopped=true;
        if(what==='stale')bot.v['i:imu:age']=301;
        if(what!=='missing')bot.emit(what==='reversed'?[100,100,-100,-100]:[-400,-400,400,400],what==='heading'?160:179);
      }
      return {ok:true,ran:seconds,...(pulses===2&&['stall','one tick'].includes(what)?{e0:[0,0,0,0],e1:[-400,-400,400,what==='stall'?0:1]}:{})};
    }}));
    const r=await bot.run(4,()=>stopped);
    assert.equal(r.outcome,what==='stop'?'aborted':'failed',what+' '+r.problem);
    assert.equal(pulses,2,what);
  }
});

test('three inaccurate round trips stay yellow even when forward motion is confirmed',async t=>{
  const bot=lineRobot();
  bot.host.verifiedDriveReference=()=>bot.reference;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds)=>{
    const c=pattern[1]*250;
    bot.emit([c,c,-c,-c],179);
    return {ok:true,ran:seconds};
  }}));
  const r=await bot.run(4);
  assert.equal(r.outcome,'missed');
  assert.equal(H.reviewDiagnostic('odometry-line',r.readings).state,'incomplete');
  assert.equal(r.readings.pairs.length,3);
});

test('a safety stop during pass two keeps pass one visible without passing or sending another move',async t=>{
  const bot=lineRobot();
  bot.host.verifiedDriveReference=()=>bot.reference;
  let n=0;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds)=>{
    const c=pattern[1]*400;
    if(++n===3)bot.v['i:imu:age']=301;
    bot.emit([c,c,-c,-c],179);
    return {ok:true,ran:seconds};
  }}));
  const r=await bot.run(4);
  assert.equal(n,3);assert.equal(r.outcome,'failed');assert.equal(r.blocksDrive,true);
  assert.equal(r.readings.bestPass,1);assert.equal(r.readings.pairs.length,1);
  assert.match(r.lines.join(' '),/1 of 3 complete round trips.*incomplete/);
  assert.equal(H.reviewDiagnostic('odometry-line',r.readings),null);
});

function lineWithExternalSensor(loc){
  const bot=lineRobot(loc),{manifest,frame,v,devices}=bot;
  const ch=require('../ui/chassis-odometry.js').trackingSetup(bot.project);
  bot.host.verifiedDriveReference=()=>({...bot.reference,source:'measured'});
  manifest.chassisPulseLine=true;
  manifest.chassisPulseLineMax=.35;
  if(loc==='fused'){
    devices.push({name:'pinpoint',kind:'pinpoint'});
    manifest.i2c.push({n:'pinpoint',k:'pinpoint'});
    frame.on.push(1);frame.i.push({age:0,at:frame.t,v:{status:'READY'}});
    for(const key of ['x','y','h','ex','ey','age'])v['i:pinpoint:'+key]=0;
  }else{
    manifest.motors=[...bot.names,...ch.pods.map(p=>p.name)];
    for(const p of ch.pods)v['m:'+p.name+':pos']=0;
  }
  return {bot,ch};
}

function externalLineRobot(t,loc,fault){
  const {bot,ch}=lineWithExternalSensor(loc),{frame,v}=bot,moves=[];
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds,power,hold)=>{
    const direction=pattern[1],problem=moves.length===1&&fault;
    moves.push({pattern,seconds,power,hold});
    // The tires report 4.4 in each way. Independent tracking wheels cover exactly 4 in.
    if(loc==='fused'){
      frame.i[1].at=frame.t+50;
      if(problem==='stale')v['i:pinpoint:age']=301;
      if(problem!=='frozen'){
        v['i:pinpoint:x']+=direction*4*25.4;
        if(problem!=='frozen-counter')v['i:pinpoint:ex']+=direction*Math.round(4*25.4*C.POD_TYPES[ch.odo.pinpoint.pods].ticksPerMm);
      }
    }else{
      for(const p of ch.pods)if(p.key!=='perp'&&problem!=='frozen'){
        // Even a perfect average must not hide a frozen individual wheel.
        const travel=problem==='frozen-counter'?(p.key==='par_left'?8:0):4;
        v['m:'+p.name+':pos']+=direction*travel*ch.podTicksPerIn;
      }
      if(problem==='missing')delete v['m:'+ch.pods[0].name+':pos'];
    }
    bot.emit([440,440,-440,-440].map(n=>direction*n),179);
    // The Hub sampled the encoder after crossing the cutoff. No post-cutoff coast.
    return {ok:true,ran:seconds,line:{turn:0,distance:direction*4.4,correction:.01,reached:true}};
  }}));
  return {bot,moves};
}

test('external line feedback measures both legs independently and changes the next Hub distance',async t=>{
  for(const loc of ['odometry','odometry3','fused']){
    t.mock.restoreAll();
    const {bot,moves}=externalLineRobot(t,loc);
    const result=await bot.run(4);
    assert.equal(result.outcome,'completed',loc+' '+result.problem);
    assert.equal(result.readings.external,true,loc);
    assert.equal(result.readings.localizer,loc==='fused'?'Pinpoint':'Tracking wheels and IMU');
    assert.equal(moves.length,6,loc);
    assert.equal(moves[0].hold.goal,4);
    assert.ok(moves[1].hold.goal<0);
    assert.ok(moves[2].hold.goal>4,loc+' must compensate for the difference measured on the first pass');
    for(const {out,back} of result.readings.pairs){
      for(const leg of [out,back]){
        assert.ok(Math.abs(leg.driveDistance-4.4)<1e-6,loc+' signed drive distance');
        assert.ok(Math.abs(leg.distance-4)<1e-6,loc+' signed external distance');
      }
      assert.ok(Math.abs(back.pose.x)<1e-6,loc+' returned to the starting position');
    }
  }
});

test('losing external feedback on the return stops the run while all four drive encoders keep counting',async t=>{
  for(const [loc,fault] of [['odometry','missing'],['odometry3','frozen'],['odometry3','frozen-counter'],
    ['fused','stale'],['fused','frozen'],['fused','frozen-counter']]){
    t.mock.restoreAll();
    const {bot,moves}=externalLineRobot(t,loc,fault);
    const result=await bot.run(4);
    assert.equal(result.outcome,'failed',loc+' '+fault+' '+result.problem);
    assert.equal(result.blocksDrive,true,loc+' '+fault);
    assert.equal(moves.length,2,loc+' '+fault+' must prevent the next forward command');
  }
});

async function rampRobot(t,{cap=.35,first=400,second=400,speeds=[8,10,12]}={}){
  const bot=lineRobot(),commands=[];
  bot.host.verifiedDriveReference=()=>bot.reference;
  Object.assign(bot.manifest,{chassisPulseLine:true,chassisPulseLineMax:cap});
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',opts=>({stop(){},sample:async(pattern,seconds,power,hold)=>{
    const direction=pattern[1],pass=Math.floor(commands.length/2),ticks=direction*[first,second,400][pass];
    commands.push({seconds,hold,power:Math.max(...power),max:opts.chassisPulseLineMax});
    bot.emit([ticks,ticks,-ticks,-ticks],179);
    return {ok:true,ran:seconds,line:{turn:0,distance:direction*seconds*speeds[pass],correction:.01,reached:false}};
  }}));
  const result=await bot.run(4);
  return {...result,commands};
}

test('at 40% wheel response, shorten the goal and match the other wheels without exceeding the power cap',async t=>{
  const bot=lineRobot(),sent=[];
  bot.host.verifiedDriveReference=()=>bot.reference;
  Object.assign(bot.manifest,{chassisPulseLine:true,chassisPulseLineMax:.35});
  global.DeckChassisOdometry=require('../ui/chassis-odometry.js');
  t.after(()=>{delete global.DeckChassisOdometry;});
  const max=bot.tests.plan().max;
  bot.project.calibration.chassis.comp={balance:Object.fromEntries(bot.names.map((n,i)=>[n,i===3?1:.4]))};
  assert.ok(Math.abs(bot.tests.plan().max-.4*max)<.11);
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds,power,hold)=>{
    sent.push(power);
    const ticks=Math.round(hold.goal*100);
    bot.emit([ticks,ticks,-ticks,-ticks],179);
    return {ok:true,ran:.1/power[3],line:{turn:0,distance:hold.goal,correction:0,reached:true}};
  }}));
  const r=await bot.run();
  assert.equal(r.outcome,'completed',r.problem);
  assert.deepEqual(sent.map(p=>p[3]),[.25,.25,.3,.3,.35,.35]);
  for(const row of sent)assert.ok(row.slice(0,3).every(p=>Math.abs(p/row[3]-.4)<.001));
});

test('a delayed Wi-Fi frame at rest requires fresh unchanged readings, and a moving gap stops the check',async t=>{
  for(const gap of ['rest','moving','stale','long']){
    t.mock.restoreAll();
    const bot=lineRobot();bot.host.verifiedDriveReference=()=>bot.reference;
    bot.manifest.chassisPulseLine=true;
    let n=0;
    t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds)=>{
      n++;
      bot.frame.t+=gap==='long'?1050:350;
      if(gap==='stale')bot.frame.i[0].age=301;
      bot.emit([gap==='moving'?12:0,0,0,0],179);
      const d=pattern[1]*400;bot.emit([d,d,-d,-d],179);
      return {ok:true,ran:seconds,line:{turn:0,distance:d/100,correction:0,reached:true}};
    }}));
    const r=await bot.run(4);
    assert.equal(n,gap==='rest'?6:1,gap);
    assert.equal(r.outcome,gap==='rest'?'completed':'failed',r.problem);
    if(gap==='moving'||gap==='long')assert.match(r.problem,/paused for .* ms/);
  }
});

test('a faster line needs a full passing trip before each increase, with shorter deadlines and a 35% ceiling',async t=>{
  const r=await rampRobot(t,{cap:1});
  assert.equal(r.outcome,'completed',r.problem);
  assert.deepEqual(r.commands.map(c=>c.power),[.25,.25,.3,.3,.35,.35]);
  assert.ok(r.commands.every(c=>c.max===.35&&c.seconds<=.5));
  assert.ok(r.commands[4].seconds<r.commands[0].seconds);
  assert.equal(r.readings.control.power,.35);
  assert.equal(r.readings.bestPass,3);
  assert.match(r.lines.join(' '),/Pass 3 at 35%.*12\.0 in\/s/);
  assert.equal(H.reviewDiagnostic('odometry-line',r.readings).state,'done');
  const changed=structuredClone(r.readings);changed.pairs[0].limit=.35;
  assert.equal(H.reviewDiagnostic('odometry-line',changed),null);
});

test('when a faster pair misses distance or speed, stop climbing and retain the last verified power',async t=>{
  for(const trial of [{second:490},{second:300},{speeds:[9,8,10]}]){
    t.mock.restoreAll();
    const r=await rampRobot(t,trial);
    assert.equal(r.outcome,'completed',r.problem);
    assert.equal(r.blocksDrive,false);
    assert.deepEqual(r.commands.map(c=>c.power),[.25,.25,.30,.30]);
    assert.equal(r.readings.control.power,.25);
    assert.equal(r.readings.fallback,true);
    assert.match(r.lines.join(' '),/Missed at 30%.*Kept 25%/);
    assert.match(r.lines.join(' '),trial.second===490?/Overshoot 0\.9 in/:trial.second===300?/Undershoot 1\.0 in/:/no speed increase/);
    assert.equal(H.reviewDiagnostic('odometry-line',r.readings).state,'done');
    assert.equal(H.reviewDiagnostic('odometry-line',{...r.readings,control:{...r.readings.control,power:.35}}),null);
  }
});

test('a slow first attempt adjusts the time at 25% before raising power',async t=>{
  const r=await rampRobot(t,{first:300});
  assert.equal(r.outcome,'completed',r.problem);
  assert.deepEqual(r.commands.map(c=>c.power),[.25,.25,.25,.25,.3,.3]);
  assert.ok(r.commands[2].seconds>r.commands[0].seconds);
  assert.equal(r.readings.control.power,.3);
});

// Model only the hardware boundary. Every leg responds to the real controller's
// latest cutoff, deadline, heading hold and individual motor powers.
async function simulateLine(t,loc,{forward=1,reverse=forward,coast=0,curve=0,stalled=false,frozen=false}){
  const {bot,ch}=lineWithExternalSensor(loc),commands=[];
  const driveCounts=()=>bot.names.map(n=>bot.v['m:'+n+':pos']);
  let heading=0;
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({stop(){},sample:async(pattern,seconds,power,hold)=>{
    const sign=pattern[1],speed=power.reduce((s,p)=>s+p,0)*30;
    const target=Math.abs(hold.goal),powered=Math.min(target,(seconds-.025)*speed);
    const ran=.025+powered/speed,drive=sign*(powered+coast);
    const floor=drive*(sign>0?forward:reverse);
    const steering=sign*(-power[0]+power[1]-power[2]+power[3])/4;
    const turn=hold.error*.8+curve*drive/4+steering*180,theta=turn*Math.PI/180;
    commands.push({power,seconds,goal:hold.goal});
    const e0=driveCounts();
    for(let i=0;i<3;i++){
      // Rotation adds displacement at each wheel's measured offset from center.
      if(!frozen)for(const p of ch.pods){
        const travel=p.key==='perp'?p.x*theta:floor-p.y*theta;
        bot.v['m:'+p.name+':pos']+=travel*ch.podTicksPerIn/3;
      }
      heading+=turn/3;
      const counts=hold.scales.map((s,j)=>stalled&&j===0?0:(drive+(j%2?6:-6)*theta)/(3*s));
      bot.emit(counts,(heading+179+540)%360-180);
    }
    return {ok:true,ran,e0,e1:driveCounts(),line:{turn,distance:sign*powered,correction:steering,reached:powered===target}};
  }}));
  const result=await bot.run(4);
  return {...result,commands};
}

test('line controller corrects simulated travel errors and stops on unsafe motion or lost feedback',async t=>{
  const cases=[
    ['ideal',{}],
    ['small slip',{forward:.97,reverse:.98}],
    ['undershoot',{forward:.85,reverse:.88}],
    ['overshoot',{forward:1.15,reverse:1.12}],
    ['coast',{coast:.35}],
    ['curve',{curve:2.5}],
    ['harsh slip',{forward:.45},true],
    ['severe curve',{curve:18},true],
    ['stalled motor',{stalled:true},true],
    ['frozen pods',{frozen:true},true]
  ];
  for(const loc of ['odometry','odometry3'])for(const [name,options,stop] of cases){
    t.mock.restoreAll();
    const r=await simulateLine(t,loc,options),label=loc+' '+name;
    assert.ok(r.commands.every(c=>c.power.every(p=>p>=0&&p<=.35)&&c.seconds<=.5),label);
    if(stop){
      assert.equal(r.outcome,'failed',label+' '+r.problem);
      assert.equal(r.blocksDrive,true,label);
      assert.equal(r.commands.length,1,label);
      continue;
    }
    assert.equal(r.outcome,'completed',label+' '+r.problem);
    const pairs=r.readings.pairs;
    const error=p=>Math.max(Math.hypot(4-p.out.pose.x,p.out.pose.y),Math.hypot(p.back.pose.x,p.back.pose.y));
    const first=pairs[0],last=pairs.at(-1);
    t.diagnostic(label+' '+pairs.map(p=>error(p).toFixed(4)+' in / '+Math.max(Math.abs(p.out.pose.h),Math.abs(p.back.pose.h)).toFixed(3)+' deg').join(' -> '));
    assert.equal(pairs.length,3,label);
    assert.ok(error(last)<.5,label);
    if(name==='ideal')assert.ok(error(last)<1e-6,label);
    else assert.ok(error(last)<error(first),label);
    if(options.curve)assert.ok(Math.abs(last.out.pose.h)<Math.abs(first.out.pose.h),label);
  }
});

test('stationary drift waits through silence and starts a clean sample after a Wi-Fi gap',async()=>{
  const {run,v,emit,listeners,sent}=liveImu(),pending=run('imu-still');
  emit({t:30});v['i:onboard:yaw']=100;
  await new Promise(r=>setTimeout(r,480));
  let t=800;
  const timer=setInterval(()=>emit({t:t+=40}),40);
  try{
    const r=await pending;assert.equal(r.outcome,'completed',r.problem);
    assert.equal(listeners.size,0);assert.equal(sent.filter(l=>l.startsWith('M\t')).length,0);
  }finally{clearInterval(timer);}
});

test('pivot sweep uses measured time, starts at the passing line and verifies a frozen profile',async()=>{
  const pose=x=>({pose:{x,y:0,h:0}});
  const start=H.firstLinePower({goal:6,pairs:[{limit:.25,out:pose(2),back:pose(0)},{limit:.30,out:pose(6),back:pose(0)}]});
  assert.equal(start,.3);
  const run=(miss,initial=start)=>H.headingFinish({slowFrom:80},async(angle,top,approach)=>({tolerance:angle*.005,
    turns:[angle,-angle].map(target=>({target,final:target,peak:target,settled:true,quiet:true,crossings:0,seconds:1,motion:1-top/2,off:.3,speed:100,peakPower:top,fastShare:.65,release:4,cutRate:50,...miss(top,approach,target)}))}),()=>.5,initial);
  const good=await run(()=>({}),.25);
  assert.deepEqual([...new Set(good.rounds.filter(r=>r.angle===75).map(r=>r.top))],[.25,.3,.4,.5,.6,.7,.8,.9,1]);
  assert.ok(good.rounds.some(r=>r.rampTime<.205));assert.ok(good.rounds.some(r=>r.rampTime>.205));assert.equal(good.coastTime,.068);assert.equal(good.top,1);assert.equal(good.rounds.find(r=>r.validation&&r.angle===30).top,.38);
  const limited=await run((t,a,x)=>a>.6?{crossings:3}:t>.9?{final:x+.5}:{});
  assert.equal(limited.rounds[0].top,.3);assert.equal(limited.rounds.filter(r=>r.validation&&r.top===.9).length,1);assert.equal(limited.top,.9);
  assert.equal((await run(()=>({settled:false}))).partial,true);
  await assert.rejects(run(()=>({quiet:false})),/rest/);
});
test('the compensated pivot floor supplies every measured start plus three points',()=>{
  const names=['fl','fr','bl','br'],map=a=>Object.fromEntries(names.map((n,i)=>[n,a[i]]));
  const motors=map([.10,.16,.11,.20].map(startPower=>({startPower})));
  assert.equal(H.pivotMinimum(names,motors,{kS:map([0,.03,.02,.05]),balance:map([.939,.913,.955,1])}),.18);
  assert.equal(H.pivotMinimum(names,motors,null),.23);
  assert.equal(H.pivotMinimum(names,{},null),null);
});
test('small misses are reported as partial and never called a 0.5% pass',async()=>{
  const result=await H.headingFinish({slowFrom:76,least:.072},async(angle,top,approach,i,profile)=>{
    assert.equal(profile.minRolling,.18);
    return {tolerance:angle*.005,turns:[angle,-angle].map(target=>({target,final:target+.6,peak:target+.6,quiet:true,release:2,settled:false,seconds:1,motion:.5,off:.3,speed:150,peakPower:top,fastShare:.65,cutRate:100,crossings:1}))};
  },()=>.5,.25,.18);
  assert.equal(Math.max(...result.rounds.map(r=>r.top)),1);
  assert.equal(result.partial,true);assert.ok(result.problem);assert.equal(result.ok,false);
});

test('a pivot that loses encoder motion or timing cannot publish even a fallback',async()=>{
  for(const fault of [{stalled:true},{off:undefined},{cutRate:NaN},{crossings:4},{peakPower:1}]){
    const r=await H.headingFinish({slowFrom:76,done:2},async(angle,top,approach,i,k)=>{
      assert.equal(k.lab,3);
      return {tolerance:angle*.005,turns:[angle,-angle].map(target=>({target,final:target,peak:target,
        quiet:true,release:4,settled:true,seconds:1,motion:.7,off:.5,speed:100,peakPower:top,fastShare:.65,cutRate:90,crossings:0,...fault}))};
    },()=>.5,.25,.18);
    assert.equal(r.rounds.length,1);
    assert.ok(r.problem);assert.equal(r.top,undefined);
  }
});
test('a faster ramp can replace a weaker fallback without overwriting a precision pass',()=>{
  const previous={hardware:'a',partial:true,worst:.98,top:.4},next={worst:.95,seconds:.70,top:.7};
  assert.equal(H.keepPivot(previous,next,'a'),false);
  assert.equal(H.keepPivot({...previous,partial:false},next,'a'),true);
  assert.equal(H.keepPivot({...previous,seconds:.60},next,'a'),true);
  assert.equal(H.keepPivot(previous,{...next,worst:1.1},'a'),true);
  assert.equal(H.keepPivot(previous,next,'b'),false);
});

function pivotReply(angle,top,error=0){
  return {tolerance:2,turns:[angle,-angle].map(target=>({target,final:target+error,peak:target+error,
    settled:true,quiet:true,crossings:0,seconds:1,motion:1-top/2,off:.3,speed:100,
    peakPower:top,fastShare:.65,release:4,cutRate:50}))};
}

test('a lost link keeps the frozen six-turn fallback over a later unfinished profile',async()=>{
  let count=0;
  await assert.rejects(H.headingFinish({slowFrom:76,done:2},async(angle,top,approach,i,k)=>{
    count++;
    if(i===16)throw Error('lost');
    return pivotReply(angle,top,angle===30?.7:0);
  },()=>.5,.3),error=>{
    const r=error.partial;
    assert.equal(r.rounds.length,15);
    assert.equal(r.top,1);
    assert.equal(r.partial,true);
    assert.ok(r.interrupted&&!r.sweepOnly&&!r.ok);
    assert.match(r.problem,/lost.*six verification/);
    return true;
  });
  assert.equal(count,16);
});

test('a link interruption keeps only accepted settings for this drive and never sends a retry',async()=>{
  for(const mode of ['lost','previous','immediate','stop','changed','miss']){
    const {host,debug,manifest,project,tests,emit}=liveImu();
    const hardware=require('../ui/auto-calibration.js').dependency(project,'drive');
    const previous={hardware,top:.7,partial:true,seconds:1.2,worst:1.75};
    if(mode==='previous'||mode==='immediate')project.calibration.chassis={headingFinish:previous};
    let n=0,linked=true,saved;
    host.saveResult=(id,r)=>{saved=r;};
    manifest.pivotCurve=true;
    debug.running=()=>linked;
    debug.send=async line=>{
      if(line==='X')return true;
      const id=Number(line.split('\t')[2]);
      n++;
      if(n===3||mode==='immediate'){
        if(mode==='changed')project.robot.driveRpm=234;
        linked=false;
        return false;
      }
      emit({t:100*n,tt:{id,fin:1,result:JSON.stringify(pivotReply(75,n===1?.25:.3,mode==='miss'?.9:.2))}});
      return true;
    };
    const r=await tests.automatic('heading-finish',{stopped:()=>false,canceled:()=>mode==='stop'&&!linked});
    if(mode==='immediate'){
      assert.equal(n,1);
      assert.equal(r.outcome,'missed');
      assert.ok(saved.keepPrevious);
      assert.equal(saved.activeTop,.7);
      assert.equal(saved.activeWorst,1.75);
      continue;
    }
    assert.equal(n,3,r.problem);
    if(mode==='lost'||mode==='previous'){
      assert.equal(r.outcome,'missed');
      assert.equal(r.blocksDrive,true);
      assert.ok(saved.sweepOnly&&saved.interrupted&&saved.partial);
      assert.equal(saved.top,.3);
      assert.equal(saved.leftLead,saved.rounds[1].leftLead);
      assert.equal(saved.activeTop,mode==='previous'?.7:.3);
      assert.equal(saved.keepPrevious,mode==='previous');
      assert.equal(saved.activeSweep,mode!=='previous');
    }else{
      assert.equal(r.outcome,mode==='stop'?'aborted':'failed');
      assert.equal(saved?.approach,undefined);
    }
  }
});

test('an unreliable higher pivot ends movement and keeps the accepted lower pair',async()=>{
  const result=await H.headingFinish({slowFrom:60,done:2},async(angle,top,approach,i)=>{
    const r=pivotReply(angle,top);
    if(i===4)r.turns[0].stalled=true;
    return r;
  });
  assert.equal(result.rounds.length,4);
  assert.equal(result.top,.4);
  assert.ok(result.sweepOnly&&result.partial&&result.interrupted&&!result.ok);
  assert.match(result.problem,/75°/);
});
