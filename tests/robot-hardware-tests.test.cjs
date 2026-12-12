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
    await assert.rejects(H.diagnostic('motor-encoder',{...ctx,manifest:{...ctx.manifest,chassisPulseCurrent:false}}),/Install.*Torque Debug/);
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
  assert.deepEqual(calls.filter(c=>c.name==='a'||c.name==='b').map(c=>[c.name,c.power,c.sign]),[['a',.2,1],['a',.2,-1],['b',.2,1]]);
  const restored=H.reviewDiagnostic('motor-encoder',JSON.parse(JSON.stringify(run)));
  assert.equal(restored.state,'failed');assert.match(restored.issue,/Return pulse.*No current draw/);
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

test('run all holds a single lease, waits for the stand and floor, and stops on a target change',async t=>{
  const names=['lf','rf','lb','rb'],project={controller:'ftc',setupId:'kit',robot:C.robot({},'ftc')};
  const values={'i:imu:yaw':0},manifest={motors:names,i2c:[{n:'imu',k:'imu'}],chassisPulse:true,chassisPulseCurrent:true};
  const handlers={},sent=[],saved=[],samples=[];
  let key='robot',leases=0,releases=0,tab='individual';
  const box={ownerDocument:{addEventListener(){},removeEventListener(){}},querySelector(){return null;},contains(){return false;},
    addEventListener(type,fn){handlers[type]=fn;},innerHTML:''};
  const fakeDebug={running:()=>true,latest:()=>({manifest,frame:{}}),values:()=>values,send:line=>sent.push(line)};
  const ch={imu:'imu',mount:{hubLogo:'up',hubUsb:'forward'},up:{axis:'Z',sign:1},guess:{frontLeft:'lf',frontRight:'rf',backLeft:'lb',backRight:'rb'},encoderRoles:{}};
  const host={source:()=>'control-hub',project:()=>project,chassis:()=>ch,debug:()=>fakeDebug,targetKey:()=>key,view:()=>tab,
    startUse:()=>{leases++;return ()=>{releases++;};},saveResult:id=>saved.push(id)};
  t.mock.method(require('../ui/imu-drive-cal.js'),'createRun',()=>({sample:async(pattern,seconds,power)=>{
    samples.push(power);const n=names[pattern.findIndex(Boolean)];
    return {ok:true,amps:{[n]:.4},current:{[n]:proof(.4)},e0:[0,0,0,0],e1:pattern.map(sign=>sign*40),ran:seconds,dYaw:0};
  }}));
  const prev=global.DeckChassisOdometry;
  global.DeckChassisOdometry={steps:()=>[]};
  t.after(()=>{if(prev)global.DeckChassisOdometry=prev;else delete global.DeckChassisOdometry;});
  const view=H.create({box,host}),click=dataset=>handlers.click({target:{closest:()=>({dataset})}}),settle=()=>new Promise(resolve=>setImmediate(resolve));
  view.refresh();
  click({hardwareAll:''});click({hardwareAll:''});
  assert.equal(leases,1);assert.equal(view.busy(),true);assert.equal(samples.length,0);
  assert.match(box.innerHTML,/data-hardware-continue="motor-encoder"/);
  click({hardwareContinue:'motor-encoder'});await settle();
  assert.equal(samples.length,8);assert.deepEqual(saved,['motor-encoder']);assert.deepEqual(sent,['X']);
  assert.match(box.innerHTML,/data-hardware-continue="imu-still"/);
  key='other-robot';view.refresh();await settle();
  assert.equal(releases,1);assert.equal(view.busy(),false);assert.deepEqual(sent,['X']);
  assert.doesNotMatch(box.innerHTML,/Motor response and encoder ports: completed/);
  click({hardwareAll:''});click({hardwareStop:'motor-encoder'});await settle();
  assert.equal(releases,2);assert.equal(samples.length,8);
  tab='advanced';view.refresh();click({hardwareAll:''});
  assert.match(box.innerHTML,/data-hardware-view="advanced"/);assert.doesNotMatch(box.innerHTML,/data-hardware-run=/);assert.equal(leases,2);
});
