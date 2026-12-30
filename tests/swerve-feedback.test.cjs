'use strict';
// A swerve's "Absolute encoder on each module's output shaft" (Setup → Mechanisms → Chassis) lives in the wiring
// (ui/sim-wiring.js swerveFeedback, setSwerveFeedback): ticked, every module has an analog absolute encoder on its steering
// row (coaxial) or its first drive motor (differential) and a coaxial swerve's steering servos are continuous; unticked,
// none, and a coaxial swerve steers with set-position servos. Lunala (tests/fixtures/lunala-kiwi-swerve.json) reads as ticked.
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../ui/sim-config.js');globalThis.DeckSimConfig=C;
const H=require('../ui/sim-hardware.js'),W=require('../ui/sim-wiring.js'),RC=require('../ui/ftc/robot-config.js'),F=require('../ui/sim-ftc.js');
const lunala=require('./fixtures/lunala-kiwi-swerve.json');
const project=(drivetrain,wiring=null,extra={})=>({controller:'ftc',sensors:{localization:'gyro'},mechanisms:{enabled:false,intakes:[],shooters:[]},kinematics:{joints:[],actuators:[]},robot:C.robot({drivetrain,...(wiring?{wiring}:{}),...extra},'ftc')});
const tick=(p,o)=>({...p,robot:C.robot({...p.robot,wiring:W.setSwerveFeedback(p,o)},'ftc')});
const kinds=f=>f.modules.map(m=>m.steer?.kind);

test('Lunala reads as a coaxial swerve with an encoder on each module, on its own analog ports and names',()=>{
  const p=project('kiwiSwerve',null,lunala.robot),f=W.swerveFeedback(p);
  assert.equal(f.family,'swerve');assert.equal(f.outputEncoder,true);
  assert.deepEqual(f.modules.map(m=>[m.key,m.drive.name,m.steer.name,m.steer.kind,m.encoder.name,m.encoder.model,m.encoder.hub,m.encoder.port,m.encoder.voltage]),
    [['front','frontPod','frontPodS','crservo','frontPodE','analog-absolute','control',0,3.3],['backLeft','leftPod','leftPodS','crservo','leftPodE','analog-absolute','control',2,3.3],['backRight','rightPod','rightPodS','crservo','rightPodE','analog-absolute','control',1,3.3]]);
  // Ticking again changes nothing; unticking takes the three encoders off and steers with position servos (Axon MAX's own twin).
  assert.deepEqual(W.setSwerveFeedback(p,{on:true,model:'analog-absolute'}),H.sanitizeWiring(p.robot.wiring));
  const off=tick(p,{on:false}),g=W.swerveFeedback(off);assert.equal(g.outputEncoder,false);assert.ok(g.modules.every(m=>!m.encoder));
  assert.deepEqual(kinds(g),['servo','servo','servo']);assert.deepEqual(Object.values(off.robot.wiring.devices).filter(d=>d.model).map(d=>d.model),['axon-max','axon-max','axon-max']);
  assert.equal(off.robot.wiring.sensors.length,0);});

test('a coaxial swerve of 2, 3 or 4 modules: ticked, an Axon feedback wire per module on free analog ports, continuous steering',()=>{
  for(const [key,n] of [['coaxSwerve2',2],['kiwiSwerve',3],['coaxSwerve',4]]){
    const p=project(key),on=tick(p,{on:true}),f=W.swerveFeedback(on);
    assert.equal(f.modules.length,n,key);assert.equal(f.outputEncoder,true,key);
    assert.deepEqual(kinds(f),Array(n).fill('crservo'),key);
    assert.deepEqual(f.modules.map(m=>m.encoder.model),Array(n).fill('axon-feedback'),key);
    assert.deepEqual(f.modules.map(m=>[m.encoder.hub,m.encoder.port]),Array.from({length:n},(_,i)=>['control',i]),key+': the Control Hub’s analog ports first');
    assert.ok(f.modules.every(m=>m.encoder.wired),key+': each encoder is on its port');
    assert.deepEqual(f.modules.map(m=>m.encoder.name),f.modules.map(m=>m.steer.name+'Position'),key);
    for(const s of on.robot.wiring.sensors)assert.equal(s.use,'position');
    // Unticked: no encoder, and every steering servo goes to set positions.
    const off=tick(on,{on:false}),g=W.swerveFeedback(off);assert.equal(g.outputEncoder,false);assert.ok(g.modules.every(m=>!m.encoder));assert.deepEqual(kinds(g),Array(n).fill('servo'),key);
    // Ticked again: continuous (the position Axon's continuous twin) with encoders.
    const back=W.swerveFeedback(tick(off,{on:true}));assert.equal(back.outputEncoder,true);assert.deepEqual(kinds(back),Array(n).fill('crservo'));}});

test('the Encoder select changes every module’s model; a differential swerve never takes an Axon wire',()=>{
  const p=tick(project('kiwiSwerve'),{on:true}),to=tick(p,{model:'andymark-am5200'}),f=W.swerveFeedback(to);
  assert.deepEqual(f.modules.map(m=>[m.encoder.model,m.encoder.voltage]),Array(3).fill(['andymark-am5200',1.056]));
  assert.deepEqual(f.modules.map(m=>[m.encoder.hub,m.encoder.port]),W.swerveFeedback(p).modules.map(m=>[m.encoder.hub,m.encoder.port]),'the ports stay');
  const d=W.swerveFeedback(tick(project('diffSwerve3'),{on:true,model:'axon-feedback'}));assert.deepEqual(d.modules.map(m=>m.encoder.model),Array(3).fill('rev-through-bore-abs'));});

test('a mixed state reads as not ticked, and ticking gives every module one',()=>{
  const p=project('coaxSwerve',{sensors:[{id:'one',model:'axon-feedback',for:'robot.steerFrontLeft',use:'position',hub:'control',port:3,name:'fl'}]}),f=W.swerveFeedback(p);
  assert.deepEqual(f.modules.map(m=>!!m.encoder),[true,false,false,false]);assert.equal(f.outputEncoder,false);
  const all=W.swerveFeedback(tick(p,{on:true}));assert.equal(all.outputEncoder,true);
  assert.deepEqual(all.modules.map(m=>[m.encoder.hub,m.encoder.port]),[['control',3],['control',0],['control',1],['control',2]],'the one there keeps its port, the others take the free ones');});

test('a differential swerve of 2, 3 or 4 modules: each encoder is on the module’s first drive motor; unticked, none',()=>{
  for(const [key,n] of [['diffSwerve2',2],['diffSwerve3',3],['diffSwerve',4]]){
    const p=project(key),f0=W.swerveFeedback(p);assert.equal(f0.family,'diffSwerve');assert.equal(f0.outputEncoder,false);assert.ok(f0.modules.every(m=>m.second&&!m.steer));
    const on=tick(p,{on:true}),f=W.swerveFeedback(on);assert.equal(f.outputEncoder,true,key);
    assert.deepEqual(on.robot.wiring.sensors.map(s=>s.for),f.modules.map(m=>m.drive.key),key);
    assert.deepEqual(f.modules.map(m=>m.encoder.model),Array(n).fill('rev-through-bore-abs'));
    // Four analog ports on the Control Hub: a fourth module's encoder is the Control Hub's port 3.
    assert.deepEqual(f.modules.map(m=>[m.encoder.hub,m.encoder.port]),Array.from({length:n},(_,i)=>['control',i]));
    assert.equal(W.swerveFeedback(tick(on,{on:false})).modules.filter(m=>m.encoder).length,0);}});

test('past the Control Hub’s four analog ports, an encoder goes on the Expansion Hub',()=>{
  const busy=[0,1,2].map(i=>({id:'x'+i,model:'rev-potentiometer',for:'robot.steerFrontLeft',use:'position',hub:'control',port:i,name:'pot'+i}));
  const p=project('kiwiSwerve',{hubs:{expansion:{address:2}},sensors:busy}),f=W.swerveFeedback(tick(p,{on:true}));
  assert.deepEqual(f.modules.map(m=>[m.encoder.hub,m.encoder.port]),[['control',3],['expansion',0],['expansion',1]]);});

test('not a swerve: null, and the wiring is left as it is',()=>{
  assert.equal(W.swerveFeedback(project('mecanum')),null);
  const p=project('mecanum');assert.deepEqual(W.setSwerveFeedback(p,{on:true}),H.sanitizeWiring(p.robot.wiring));});

test('Configure: continuous steering is a ContinuousRotationServo, position steering a Servo, each encoder an AnalogInput on its port',()=>{
  const xml=p=>F.robotConfiguration({robot:p.robot,localization:p.sensors.localization,mechanisms:p.mechanisms,kinematics:p.kinematics}).xml,devs=p=>RC.parse(xml(p)).devices.filter(d=>d.module);
  const on=tick(project('kiwiSwerve'),{on:true}),d=devs(on),of=tag=>d.filter(x=>x.tag===tag).map(x=>[x.name,x.port]).sort();
  assert.deepEqual(of('ContinuousRotationServo'),[['steer_back_left',1],['steer_back_right',2],['steer_front',0]]);
  assert.deepEqual(of('AnalogInput'),[['steer_back_leftPosition',1],['steer_back_rightPosition',2],['steer_frontPosition',0]]);
  assert.equal(of('Servo').length,0);
  const off=devs(tick(on,{on:false}));assert.deepEqual(off.filter(x=>x.tag==='Servo').map(x=>x.name).sort(),['steer_back_left','steer_back_right','steer_front']);
  assert.equal(off.filter(x=>x.tag==='AnalogInput'||x.tag==='ContinuousRotationServo').length,0);
  // Lunala's own names and ports.
  const l=devs(project('kiwiSwerve',null,lunala.robot));assert.deepEqual(l.filter(x=>x.tag==='AnalogInput').map(x=>[x.name,x.port]).sort(),[['frontPodE',0],['leftPodE',2],['rightPodE',1]]);
  assert.deepEqual(l.filter(x=>x.tag==='ContinuousRotationServo').map(x=>x.name).sort(),['frontPodS','leftPodS','rightPodS']);
  // A differential swerve's encoders are AnalogInputs too, beside its six motors.
  const dd=devs(tick(project('diffSwerve3',{hubs:{expansion:{address:2}}}),{on:true}));assert.equal(dd.filter(x=>x.kind==='motor').length,6);assert.equal(dd.filter(x=>x.tag==='AnalogInput').length,3);});

test('reading that configuration back into a swerve with no encoders gives every module its encoder and continuous steering',()=>{
  for(const n of ['DeckSimConfig'])globalThis[n]=C;globalThis.DeckHardware=H;globalThis.DeckWiring=W;globalThis.DeckRobotConfig=RC;
  globalThis.DeckMechanisms=require('../ui/sim-mechanisms.js');globalThis.DeckKinematics=require('../ui/sim-kinematics.js');globalThis.DeckSensorPlace=require('../ui/sim-sensor-place.js');
  const HS=require('../ui/sim-hub-setup.js'),on=tick(project('kiwiSwerve'),{on:true}),xml=F.robotConfiguration({robot:on.robot,localization:'gyro',mechanisms:on.mechanisms,kinematics:on.kinematics}).xml;
  const off=tick(on,{on:false}),got=HS.apply(off,HS.plan(off,RC.parse(xml))),f=W.swerveFeedback(got);
  assert.equal(f.outputEncoder,true);assert.deepEqual(kinds(f),['crservo','crservo','crservo']);
  assert.deepEqual(f.modules.map(m=>[m.encoder.name,m.encoder.hub,m.encoder.port]),[['steer_frontPosition','control',0],['steer_back_leftPosition','control',1],['steer_back_rightPosition','control',2]]);});

const changeDrive=(p,drivetrain)=>({...p,robot:C.robot({...p.robot,drivetrain,wiring:W.driveWiring(p,drivetrain)},p.controller)});
test('Setup keeps custom feedback on shared swerve pods and assigns free ports to the new pods',()=>{
  const p=project('kiwiSwerve',null,lunala.robot),before=W.swerveFeedback(p);
  const four=changeDrive(p,'coaxSwerve'),newPods=W.swerveFeedback(four).modules;
  assert.deepEqual(newPods.slice(2).map(m=>m.encoder),before.modules.slice(1).map(m=>m.encoder));
  assert.deepEqual(newPods.map(m=>m.encoder.port),[0,3,2,1]);
  assert.ok(!four.robot.wiring.sensors.some(s=>s.for==='robot.steerFront'));
  assert.deepEqual(W.swerveFeedback(changeDrive(four,'kiwiSwerve')).modules.map(m=>m.encoder.name),['frontPodE','leftPodE','rightPodE']);
  assert.deepEqual(W.swerveFeedback(p),before,'an edit does not change the previous robot');
});

test('Setup resizes both swerve types across 2, 3 and 4 pods without carrying over discarded feedback',()=>{
  let p=project('mecanum');
  for(const family of ['swerve','diffSwerve'])for(const modules of [4,3,2,3,4]){
    p=changeDrive(p,C.keyOf(family,{modules}));
    const f=W.swerveFeedback(p);
    assert.equal(f.family,family);
    assert.equal(f.modules.length,modules);
    assert.equal(p.robot.wiring.sensors.length,modules);
    assert.deepEqual(f.modules.map(m=>m.encoder.port),Array.from({length:modules},(_,i)=>i));
    assert.ok(f.modules.every(m=>m.encoder.model===W.outputEncoderDefault(family)));
    assert.ok(f.modules.every(m=>family==='swerve'?m.steer.kind==='crservo':m.second&&!m.steer));
  }
  const off=changeDrive(tick(p,{on:false}),'diffSwerve2');
  assert.ok(W.swerveFeedback(off).modules.every(m=>!m.encoder));
  assert.equal(H.wiringOf(changeDrive(p,'mecanum').robot).sensors.length,0);
});
