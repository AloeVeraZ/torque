'use strict';
// Setup → Mechanisms is where each wheel, module, pod and board sits; Setup → Configure is where each one is plugged in and
// what the robot's configuration calls it. The chassis in Mechanisms asks for no port and shows no name. Configure's Robot
// uses it as lists Setup's devices on every port, and a setup wired through the old Mechanisms pickers shows the same there.
const test=require('node:test'),assert=require('node:assert/strict');
global.window=global;
const H=require('../ui/sim-hardware.js');global.DeckHardware=H;global.DeckRobotConfig=require('../ui/ftc/robot-config.js');global.DeckSensorPlace=require('../ui/sim-sensor-place.js');
const W=require('../ui/sim-wiring.js'),F=require('../ui/sim-ftc.js'),E=require('../ui/sim-config-editor.js'),C=require('../ui/sim-config.js');
const project=(drivetrain,wiring,localization)=>({controller:'ftc',robot:C.robot({drivetrain,...(wiring?{wiring}:{})},'ftc'),sensors:{localization},mechanisms:{enabled:false},kinematics:{joints:[],actuators:[]}});
const chassis=st=>st.rows.filter(r=>['drive','steer'].includes(r.role));
// The configuration Configure opens with no robot: this robot's own, from its Setup.
const virtual=p=>E.load('robot',F.robotConfiguration({robot:p.robot,localization:p.sensors.localization,mechanisms:p.mechanisms,kinematics:p.kinematics}).xml,null);
const hubOf=(e,d)=>e.hubs.find(h=>h.address===d.module.address&&(h.tag==='ServoHub')===!!d.module.servoHub);
const roleOf=(st,e,d)=>W.portRoles(st,{family:d.family,name:d.name,hub:W.hubIdOf(hubOf(e,d),e.hubs),port:d.family==='i2c'?d.bus:d.port});

test('the chassis in Mechanisms has no port, no encoder tick and no configuration name',()=>{
  for(const dt of ['kiwiSwerve','mecanum']){const st=W.state(project(dt)),html=W.chassisHtml(chassis(st),st);
    for(const gone of ['data-wire-port','data-wire-assign','data-wire-encoder','data-wire-chassis-encoder','<code','<select'])assert.ok(!html.includes(gone),`${dt}: ${gone}`);
    assert.match(html,/data-wheel-pos=/,'where each wheel is stays');}
  const st=W.state(project('mecanum',null,'fused')),html=W.senseHtml(st.rows.filter(r=>r.role==='pinpoint'),st);
  for(const gone of ['data-wire-port','<code','I2C bus'])assert.ok(!html.includes(gone),gone);assert.match(html,/data-pinpoint-pos=/);
});

test('Configure lists Setup’s devices for each kind of port, and says which one each device is by its name',()=>{
  const p=project('kiwiSwerve',null,'odometry'),st=W.state(p),motor=W.portRoles(st,{family:'motor',name:'front',hub:'control',port:0});
  assert.equal(motor.now,'robot.front');assert.ok(motor.list.some(r=>r.key==='robot.par'),'a pod can be a motor port’s device');assert.ok(!motor.list.some(r=>r.key==='robot.steerFront'),'a servo is not');
  const servo=W.portRoles(st,{family:'servo',name:'steer_front',hub:'control',port:0});assert.equal(servo.now,'robot.steerFront');
  const analog=W.portRoles(st,{family:'analog',name:'',hub:'control',port:3});assert.equal(analog.now,'');assert.deepEqual(analog.list.map(r=>r.key),['abs:robot.steerFront','abs:robot.steerBackLeft','abs:robot.steerBackRight'],'a module’s absolute encoder, before it has a sensor');
  assert.match(analog.list[0].label,/absolute encoder$/);
});

test('a module encoder is added on its port with its name, keeps a model already given, and comes off',()=>{
  const st=W.state(project('kiwiSwerve')),row=chassis(st).find(r=>r.key==='robot.steerFront');
  let w=W.setChassisEncoder(st.wiring,row,'control:3','turnEnc');let enc=w.sensors.find(s=>s.for===row.key);
  assert.equal(enc.model,'analog-absolute');assert.equal(enc.hub,'control');assert.equal(enc.port,3);assert.equal(enc.name,'turnEnc');
  w={...w,sensors:w.sensors.map(s=>s.for===row.key?{...s,model:'axon-feedback'}:s)};w=W.setChassisEncoder(w,row,'control:1');enc=w.sensors.find(s=>s.for===row.key);assert.equal(enc.model,'axon-feedback','the model from Setup & Calibrate stays');assert.equal(enc.port,1);assert.equal(w.sensors.filter(s=>s.for===row.key).length,1);
  const shown=W.state(project('kiwiSwerve',w));assert.ok(!W.portRoles(shown,{family:'analog',name:'',hub:'control',port:1}).list.some(r=>r.key==='abs:robot.steerFront'),'it is a sensor of its own now');
  assert.equal(W.portRoles(shown,{family:'analog',name:enc.name||shown.rows.find(r=>r.key==='sensor.'+enc.id).name,hub:'control',port:1}).now,'sensor.'+enc.id);
  assert.equal(H.wiringOf({wiring:W.setChassisEncoder(w,row,'')}).sensors.some(s=>s.for===row.key),false);
});

test('a motor port’s encoder input: the motor’s own, or the pod Setup put on it',()=>{
  const st=W.state(project('mecanum',{devices:{'robot.frontLeft':{hub:'control',port:3}}},'odometry'));
  assert.equal(W.encoderRoles(st,{name:'front_left',hub:'control',port:3}).now,'robot.par','Torque reads the forward pod through front_left');
  assert.equal(W.encoderRoles(st,{name:'back_left',hub:'control',port:1}).now,'','back_left reads its own encoder');
  // A pod that takes the motor's name on that port rides on it, and the configuration has the motor once.
  const p=project('mecanum',{devices:{'robot.perp':{hub:'control',port:2}}},'odometry');p.robot=C.robot({...p.robot,devices:{perp:{name:'back_right'}}},'ftc');const two=W.state(p);
  assert.deepEqual(two.problems.filter(x=>x.port&&x.level==='red'),[]);assert.equal(W.encoderRoles(two,{name:'back_right',hub:'control',port:2}).now,'robot.perp');assert.equal(W.portRoles(two,{family:'motor',name:'back_right',hub:'control',port:2}).now,'robot.backRight');
  assert.equal((F.robotConfiguration({robot:p.robot,localization:'odometry',mechanisms:p.mechanisms,kinematics:p.kinematics}).xml.match(/name="back_right"/g)||[]).length,1);
});

test('two motors on one port say so on that port in Configure, and nowhere in Mechanisms',()=>{
  const base=W.state(project('mecanum')).wiring,w=W.setPort(W.setPort(base,'robot.frontLeft','control:0','motor'),'robot.frontRight','control:0','motor'),st=W.state(project('mecanum',w));
  assert.doesNotMatch(W.chassisHtml(chassis(st),st),/sim-wire-problem/);
  assert.match(W.portRoles(st,{family:'motor',name:'front_left',hub:'control',port:0}).problems.join(' '),/Control Hub motor port 0 is used by Front left drive motor and Front right drive motor/);
});

test('a setup wired through the old Mechanisms pickers shows the same assignments in Configure',()=>{
  // As the old pickers saved it: drive motors moved to other ports and onto an Expansion Hub, an encoder ticked on two of them,
  // the Pinpoint on I2C bus 2, and a swerve-free mecanum. Nothing in the file changes.
  const wiring={hubs:{expansion:{address:2}},devices:{'robot.frontLeft':{hub:'expansion',port:1},'robot.frontRight':{hub:'control',port:3},'robot.pinpoint':{hub:'control',bus:2}},sensors:[{id:'flEnc',model:'motor-encoder',for:'robot.frontLeft'},{id:'frEnc',model:'motor-encoder',for:'robot.frontRight'}]};
  const p=project('mecanum',wiring,'fused'),st=W.state(p),e=virtual(p);
  const at=(name)=>{const d=e.devices.find(x=>x.name===name);return d&&{hub:W.hubIdOf(hubOf(e,d),e.hubs),port:d.family==='i2c'?d.bus:d.port,role:roleOf(st,e,d).now};};
  assert.deepEqual(at('front_left'),{hub:'expansion',port:1,role:'robot.frontLeft'});assert.deepEqual(at('front_right'),{hub:'control',port:3,role:'robot.frontRight'});
  assert.equal(at('pinpoint').hub,'control');assert.equal(at('pinpoint').port,2);
  assert.deepEqual(W.unassigned(st,e.devices.map(d=>({family:d.family,name:d.name,hub:W.hubIdOf(hubOf(e,d),e.hubs),...(d.family==='i2c'?{bus:d.bus}:{port:d.port})}))),[],'everything Setup has is on a port');
  // Configure's own lists draw it so: Robot uses it as, with the device picked.
  e.hub=e.hubs.findIndex(h=>h.address===2);e.family='motor';
  const html=E.portsHtml(e,{portRole:(d,h,hubs)=>({...W.portRoles(st,{family:d.family,name:d.name,hub:W.hubIdOf(h,hubs),port:d.port}),encoder:W.encoderRoles(st,{name:d.name,hub:W.hubIdOf(h,hubs),port:d.port})})});
  assert.match(html,/<label for="ce-use-motor-1">Robot uses it as<\/label><select id="ce-use-motor-1" data-ce-use="motor\|1\|"><option value="">Not one of Setup’s devices<\/option><option value="robot\.frontLeft" selected>Front left drive motor<\/option>/);
});

test('one rule says whether a motor’s encoder cable is plugged in: the configuration’s note, else what Setup has',()=>{
  const wiring={sensors:[{id:'flEnc',model:'motor-encoder',for:'robot.frontLeft'}]},st=W.state(project('mecanum',wiring,'gyro'));
  assert.equal(W.encoderCable(st,'front_left',{}),true,'Setup has its encoder');assert.equal(W.encoderCable(st,'back_left',{}),false,'Setup has none');
  assert.equal(W.encoderCable(st,'back_left',{back_left:{encoder:true}}),true,'the configuration’s note wins');assert.equal(W.encoderCable(st,'front_left',{front_left:{encoder:false}}),false);
  assert.equal(W.encoderCable(st,'intake',{}),undefined,'Setup says nothing of a motor that is not a drive motor');
  assert.deepEqual(Object.keys(W.encoderNotes(st)).sort(),['back_left','back_right','front_right'],'the configuration Torque builds says the same');
  // A robot that follows its route by its drive encoders, with none written down, has one on every motor.
  assert.equal(W.encoderCable(W.state(project('mecanum',null,'encoders')),'back_left',{}),true);
  // A pod on a drive motor's encoder input: its cable is plugged in.
  assert.equal(W.encoderCable(W.state(project('mecanum',{devices:{'robot.frontLeft':{hub:'control',port:3}}},'odometry')),'front_left',{}),true);
});
