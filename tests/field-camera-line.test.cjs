'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../ui/field-camera-line.js'),S=require('../ui/field-camera-solve.js');
const point=(x,y)=>({x,y}),pose=(t,x,y=40,heading=0)=>({t,x,y,heading});
const virtual=(end=60,options={})=>L.lane({start:point(40,40),end:point(end,40),...options});
const same=(n,v)=>assert.ok(Math.abs(n-v)<1e-7,`${n} versus ${v}`);
const stripes=[{a:point(40,32),b:point(40,48)},{a:point(60,32),b:point(60,48)}];

test('the guided motion check shares one rotated home and chooses directions with stopping room',()=>{
  const options={datum:{kind:'roof',forward:2,left:1}};
  const trial=l=>({motion:l.motion,power:.25,seconds:.2,repeats:1});
  const pair=L.guidedLanes(options,pose(0,120,120,90),12,trial);
  assert.deepEqual(pair.map(l=>l.motion),['reverse','left']);
  assert.deepEqual(pair[0].start,pair[1].start);
  same(pair[0].start.x,119);same(pair[0].start.y,122);
  assert.throws(()=>L.guidedLanes(options,pose(0,3,3,90),12,trial),/middle of the field/);
});

test('the simulated standard check scores the same lane directions and both turn targets without robot evidence',()=>{
  const home=pose(0,72,72,171),options={datum:{kind:'roof',forward:4,left:-2},uncertainty:9};
  const trialOptions=l=>({motion:l.motion,power:.25,seconds:.2,pulses:2,repeats:1});
  const result=L.simulateStandard({options,pose:home,length:12,trialOptions});
  const plan=L.guidedLanes({...options,uncertainty:0},home,12,trialOptions);
  assert.deepEqual(result.plan,plan);
  assert.equal(result.outcome,'within-tolerance');
  assert.equal(result.synthetic,true);
  assert.equal(result.source,'simulation');
  assert.deepEqual(result.legs.map(x=>x.motion),['forward','reverse','left','right']);
  result.legs.forEach((x,i)=>same(x.travel,i%2===0?12:-12));
  assert.deepEqual(result.turns.map(x=>[x.target,x.final]),[[45,45],[-45,-45]]);
  assert.ok(result.turns.every(t=>t.outcome==='within-tolerance'&&t.settled));
  assert.ok(result.trace.every((p,i)=>i===0||p.t>result.trace[i-1].t));
  assert.equal(result.driveTrials,undefined);
  assert.equal(L.simulateStandard({turnDegrees:null}).turns.length,0);
  const tight=L.simulateStandard({pose:pose(0,20,72,90),options:{footprint:{front:16,rear:16,half:3}},length:12});
  assert.equal(tight.legs.length,4);assert.deepEqual(tight.turns,[]);
  assert.match(tight.turnsSkipped,/not enough clear space/);
});

test('camera turn scoring unwraps heading and retains signed peak and endpoint with uncertainty',()=>{
  const trace=[170,175,-175,-142,-147,-147,-147,-147,-147,-147].map((heading,i)=>pose(i*.1,72,72,heading));
  const left=L.scoreTurn(trace,45,{source:'control-hub',uncertainty:2,tolerance:3});
  assert.deepEqual([left.peak,left.final,left.error,left.overshoot,left.undershoot,left.outcome],[48,43,-2,3,2,'uncertain']);
  const right=L.scoreTurn(trace.map(p=>({...p,heading:-p.heading})),-45,{source:'control-hub',tolerance:1});
  assert.deepEqual([right.peak,right.final,right.error,right.overshoot,right.undershoot,right.outcome],[-48,-43,2,3,2,'miss']);
});

function turnFixture(fault){
  const A=require('../ui/auto-calibration.js'),C=require('../ui/sim-config.js');
  const keys=['frontLeft','frontRight','backLeft','backRight'],motors=['fl','fr','bl','br'];
  const home=pose(0,72,72,170),ch={imu:'imu',imuKind:'hub',mount:{hubLogo:'up',hubUsb:'forward'},up:{axis:'Z',sign:1}};
  const project={controller:'ftc',robot:C.robot({drivetrain:'mecanum'},'ftc'),sensors:{localization:'encoders'},calibration:{chassis:{}}};
  project.calibration.chassis.byGeneral={source:'control-hub',hardware:A.dependency(project,'drive'),
    turnProfile:{top:.65,least:.08,slowFrom:45,brake:.001,done:3},
    evidence:{heading:{name:'imu',axis:'Z'},wheels:Object.fromEntries(keys.map((k,i)=>[k,{name:motors[i],driveSign:i%2===0?1:-1}]))}};
  const lanes=L.guidedLanes({},home,8,l=>({motion:l.motion,power:.25,seconds:.2}));
  const manifest={motors,i2c:[{n:'imu',k:'imu'}],relativeTurn:true},lines=[],listeners=new Set(),poses=new Set();
  let now=0,frame=null,view=home,began=null,id,sequence=0,running=true,job;
  const onboard={tolerance:3,turns:[{target:45,peak:49,final:45,settled:true,seconds:1.1},{target:-45,peak:-45,final:-45,settled:true,seconds:1.1}]};
  const camera={pose:()=>view,ready:()=>true,onPose(fn){poses.add(fn);return ()=>poses.delete(fn);}};
  const values=cut=>Object.fromEntries(motors.flatMap(n=>[[`m:${n}:cut`,cut],[`m:${n}:amps`,.4],[`m:${n}:power`,0]]).concat([['i:imu:age',0],['i:imu:yaw',170]]));
  const debug={running:()=>running,latest:()=>({manifest,frame}),listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    send(line){lines.push(line);if(line.startsWith('U\t')){began=now;id=Number(line.split('\t')[2]);}return Promise.resolve(true);}};
  const clock={now:()=>now,async wait(ms){
    now+=ms/1000;const t=began===null?-1:now-began;
    const angle=t<1.2?Math.min(45,Math.max(0,90*(t-.1))):Math.max(0,45-90*Math.max(0,t-1.3));
    const tt=t<0?undefined:{id,fin:t>=2.2,h:angle,state:t<1.2?'Turning left':'Turning right',result:t>=2.2?JSON.stringify(onboard):null};
    frame={t:now*1000,on:[1],m:motors.map(()=>[0,0,0,.4,0,++sequence]),tt};
    for(const fn of listeners)fn(frame,values(fault==='current'&&t>.17?1:0));
    if(fault==='cancel'&&t>.17)job.cancel();
    if(fault==='disconnect'&&t>.17)running=false;
    if(fault!=='camera'||t<.17){
      view=pose(now,fault==='translation'&&t>.17?76:72,72,((170+angle+540)%360)-180);
      for(const fn of poses)fn(view);
    }
  }};
  return {home,project,ch,debug,camera,lanes,clock,lines,attach(j){job=j;}};
}

test('live field turns use one bounded Torque Debug job and score two independently tracked segments',async()=>{
  const fake=turnFixture(),run=L.hubTurns({...fake,uncertainty:1});
  assert.equal(run.available,true,run.reason);
  const result=await run.start().done;
  assert.equal(result.ok,true,result.reason);
  assert.deepEqual(result.turns.map(t=>[t.target,Math.round(t.final),t.outcome]),[[45,45,'within-tolerance'],[-45,-45,'within-tolerance']]);
  assert.equal(result.turns[0].onboard.peak,49);
  assert.deepEqual(fake.lines.map(line=>line.split('\t').slice(0,2)),[['U','angles-auto'],['X']]);
  assert.equal(Number(fake.lines[0].split('\t')[4]),.45);
  assert.throws(run.start,/already ran/);
});

test('the live turn check skips an unverified controller and stops on stale pose, current, drift, cancellation or disconnect',async()=>{
  const missing=turnFixture();delete missing.project.calibration.chassis.byGeneral.turnProfile;
  assert.match(L.hubTurns(missing).reason,/accept a measured turn profile/);assert.deepEqual(missing.lines,[]);
  for(const fault of ['camera','current','translation','cancel','disconnect']){
    const fake=turnFixture(fault),run=L.hubTurns(fake),job=run.start();fake.attach(job);
    const result=await job.done;
    assert.equal(result.stopped,true,`${fault}: ${result.reason}`);assert.deepEqual(result.turns,[]);
    // A lost session cannot receive X. Torque Debug's existing link watchdog stops the hub job in that case.
    assert.deepEqual(fake.lines.map(line=>line.split('\t')[0]),fault==='disconnect'?['U']:['U','X']);
  }
});

test('floor reprojection preserves stripe centers and projected width for a tilted, distorted camera',()=>{
  const camera=S.lookAt({position:[86,61,126],target:[68,76,0],f:850,width:1440,height:1080,k1:-.08,k2:.007});
  const project=({x,y})=>S.project(camera,[x,y,0]);
  const config=L.fromPixels({camera,stripes:stripes.map(({a,b})=>({a:project(a),b:project(b),edges:[project(point(a.x-.75,40)),project(point(a.x+.75,40))]}))});
  same(config.distance,20);same(config.targets[1].width,1.5);
  const mirrored=uv=>[camera.width-1-uv[0],uv[1]];
  const line=L.fromPixels({camera,mirroredPixels:true,stripes:[{a:mirrored(project(stripes[0].a)),b:mirrored(project(stripes[0].b))} ]});
  assert.equal(line.kind,'stripe-alignment');
  same(L.measure(line,pose(0,38)).cross,2);
  assert.throws(()=>L.preview(line),/both start and end/);
  assert.throws(()=>L.fromPixels({camera,start:[-1,20],end:[430,260]}),/calibrated camera image/);
  assert.throws(()=>L.fromPixels({camera,stripes:[{a:project(stripes[0].a),b:project(stripes[0].b),edges:[project(point(41,40)),project(point(42,40))]}]}),/opposite/);
});

test('datum yaw, actual stripe intersections, home and yaw-aware chassis bounds',()=>{
  const roof=virtual(60,{datum:{kind:'roof',forward:4,left:2},footprint:{front:12,rear:7,half:5}});
  assert.deepEqual(L.measure(roof,pose(1,41,40,0)).datum,point(45,42));
  assert.deepEqual(L.measure(roof,pose(1,42,36,90)).datum,point(40,40));
  same(L.preview(roof,{motion:'left'}).heading,-90);
  assert.throws(()=>L.preview(virtual(65)),/24 inches/);
  assert.throws(()=>L.preview(L.lane({start:point(8,40),end:point(28,40),footprint:{front:12,rear:7,half:5}})),/clearance/);
  assert.throws(()=>L.preview(roof,{},pose(0,40,40,25)),/Align/);
  const l=L.lane({stripes:[stripes[0],{a:point(58,32),b:point(62,48)}]});
  const p=L.measure(l,pose(0,61,44));
  same(p.stripes[1].alongError,0);
  assert.equal(L.measure(l,pose(0,65,60)).stripes[1].onStripe,false);
});

test('score retains overshoot and final shortfall separately in either direction',()=>{
  const l=L.lane({stripes});
  const out=[pose(0,40),pose(.2,50),pose(.4,62),pose(.6,58),pose(.8,58),pose(1,58)];
  const a=L.score(l,out,{direction:1});
  assert.equal(a.outcome,'miss');assert.equal(a.settled,true);
  assert.equal(a.travel,18);assert.equal(a.peakOvershoot,2);assert.equal(a.finalShortfall,2);
  assert.equal(a.signedFinalError,-2);assert.deepEqual(a.crossing.datum,point(60,40));same(a.settleTime,.6);
  const returned=L.score(l,out.map(p=>({...p,x:100-p.x})),{direction:-1});
  assert.equal(returned.travel,-18);assert.equal(returned.signedFinalError,-2);assert.equal(returned.peakOvershoot,2);
  assert.deepEqual(returned.crossing.datum,point(40,40));
  assert.equal(L.score(l,out.map(p=>({...p,x:p.x>=58?59.1:p.x}))).outcome,'uncertain');
  const interval=L.score(l,out,{from:.1,to:.95});
  same(interval.travel,13);same(interval.peakOvershoot,2);same(interval.startedAt,.1);same(interval.endedAt,.95);
  assert.throws(()=>L.score(l,out.filter(p=>p.t<.25||p.t>=1)),/continuous camera trace/);
});

test('suggests clear contrasting tape but rejects glare, occlusion and equally plausible bands',()=>{
  const width=140,height=100,a=[15,49],b=[112,49];
  const image=draw=>({width,height,data:Uint8ClampedArray.from({length:width*height*4},(_,i)=>{
    const p=i>>2;return i%4===3?255:draw(p%width,Math.floor(p/width));})});
  const good=L.suggestStripe({image:image((_x,y)=>y>=50&&y<=53?215:75),a,b});
  assert.ok(good.requiresConfirmation);assert.ok(Math.abs(good.a[1]-51.5)<1);
  assert.equal(L.suggestStripe({image:image(()=>255),a,b}),null);
  assert.equal(L.suggestStripe({image:image((x,y)=>x<75&&y>=50&&y<=53?215:75),a,b}),null);
  assert.equal(L.suggestStripe({image:image((_x,y)=>[43,44,52,53].includes(y)?215:75),a,b}),null);
});

function rig(fault,speed=25){
  let now=0,x=40,last=pose(0,x),listener=()=>{},pending=null,stopCalls=0,drop=false,connected=true;
  const commands=[],camera={ready:()=>true,pose:()=>last,onPose(fn){listener=fn;return ()=>{listener=()=>{};};}};
  const drive={running:()=>connected,bounded:true,stop(){stopCalls++;pending?.finish({ok:false});pending=null;},
    pulse(opts){commands.push(opts);return new Promise(finish=>{pending={finish,motion:opts.motion,until:now+opts.seconds};});}};
  const clock={now:()=>now,async wait(ms){
    const next=now+ms/1000;
    if(pending){x+=(pending.motion==='forward'?1:-1)*speed*(Math.min(next,pending.until)-now);
      if(next>=pending.until){const call=pending;pending=null;call.finish({ok:true});}}
    now=next;
    if(commands.length&&fault==='lost')drop=true;
    if(commands.length&&fault==='disconnect')connected=false;
    if(!drop){last=pose(now,x,40,commands.length&&fault==='yaw'?25:0);listener(last);}
  }};
  return {camera,drive,clock,commands,stops:()=>stopCalls};
}
test('powered out-and-back records misses with identical bounded commands; replay never dispatches',async()=>{
  const r=rig(),l=virtual(52);
  assert.throws(()=>L.run({lane:l,...r,source:'replay'}),/cannot start/);
  const run=L.run({lane:l,...r,source:'control-hub',power:.3,seconds:.38});
  const out=await run.done;
  assert.equal(out.ok,true);assert.equal(out.legs.length,2);
  assert.deepEqual(r.commands.map(p=>[p.motion,p.power,p.seconds]),[['forward',.3,.38],['reverse',.3,.38]]);
  assert.equal(out.legs[0].evidence.outcome,'miss');
  same(out.legs[0].evidence.finalShortfall,2.5);
  same(out.legs[1].evidence.signedFinalError,0);
  assert.ok(r.stops()>0);
});

test('a camera gap, disconnect, excessive yaw and cancellation terminate without a next pulse',async()=>{
  for(const [fault,reason] of [['lost',/camera lost/],['yaw',/heading limit/],['disconnect',/changed/]]){
    const r=rig(fault),out=await L.run({lane:virtual(52),...r,source:'control-hub',repeats:2}).done;
    assert.equal(out.ok,false);assert.match(out.reason,reason);assert.equal(r.commands.length,1);assert.ok(r.stops()>0);
    assert.equal(out.aborted.evidence.outcome,'invalid');assert.ok(out.aborted.trace.length>=1);
  }
  const r=rig(),attempt=L.run({lane:virtual(52),...r,source:'control-hub'});
  attempt.cancel();
  assert.match((await attempt.done).reason,/operator/);assert.deepEqual(r.commands,[]);
  const fast=rig(null,100),limited=await L.run({lane:virtual(64),...fast,source:'control-hub',seconds:.5}).done;
  assert.equal(limited.ok,false);assert.equal(fast.commands.length,1);
  assert.ok(limited.aborted.trace.every(p=>p.x<=64));
});

test('real drive adapter sends a single bounded hub command with the verified strafe signs',async()=>{
  const motors=['fl','fr','bl','br'],manifest={chassisPulse:true,motors,i2c:[{n:'imu',k:'imu'}]},listeners=new Set(),sent=[];
  let now=0,pulse=null,connected=true,cut=false,stale=false;
  const values=()=>Object.fromEntries(motors.flatMap(n=>[[`m:${n}:amps`,.1],[`m:${n}:cut`,+cut],[`m:${n}:power`,0]]));
  const debug={latest:()=>({manifest}),running:()=>connected,values,
    listen(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    async send(line){sent.push(line);if(line.startsWith('A\t'))pulse={id:+line.split('\t')[1],until:now+.08};return true;}};
  const clock={now:()=>now,async wait(ms){
    now+=ms/1000;
    const cp=pulse?{id:pulse.id,done:now>=pulse.until,samples:[[0,0,0,0,0],[20,4,4,4,4]]}:undefined;
    const m=motors.map((_,i)=>[0,0,0,.1,+cut,stale&&i===0?1:Math.round(now*1000)]);
    for(const fn of listeners)fn({t:now*1000,cp,m},values());
  }};
  const opts={debug,clock,imuName:'imu',yaw:()=>0,names:motors,signs:[1,-1,1,-1]};
  assert.throws(()=>L.hubDrive({...opts,imuName:'unknown'}),/heading sensor/);
  assert.throws(()=>L.hubDrive({...opts,names:['fl','fr','bl','bad']}),/drive motors/);
  const drive=L.hubDrive(opts);
  assert.equal((await drive.pulse({motion:'left',power:.25,seconds:.08})).ok,true);
  const lines=sent.filter(s=>s.startsWith('A\t'));
  assert.equal(lines.length,1);assert.equal(sent.some(s=>s.startsWith('M\t')),false);
  assert.deepEqual(lines[0].split('\t').slice(2),['80','imu:imu','fl','-0.250','fr','-0.250','bl','0.250','br','0.250']);
  assert.equal(sent.at(-1),'X');
  cut=true;
  const blocked=await drive.pulse({motion:'right',power:.25,seconds:.08});
  assert.equal(blocked.ok,false);assert.match(blocked.text,/current limit/);
  assert.equal(sent.filter(s=>s.startsWith('A\t')).length,1);
  cut=false;stale=true;
  const old=await drive.pulse({motion:'right',power:.25,seconds:.08});
  assert.equal(old.ok,false);assert.match(old.text,/stale/);
  assert.equal(sent.filter(s=>s.startsWith('A\t')).length,1);
  connected=false;
  await assert.rejects(drive.pulse({motion:'right',power:.25,seconds:.08}),/changed/);
});
