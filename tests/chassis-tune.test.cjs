'use strict';
// Calibrate → General chassis tuning (ui/chassis-tune.js, run by ui/imu-drive-cal.js createRun with general: true): each
// decision by itself, then whole runs on the simulated mecanum robot (ui/field-camera-auto.js createSimRobot) on a clock
// that steps it, so they take no real time. Nothing here talks to a robot.
const test=require('node:test'),assert=require('node:assert/strict');
const CT=require('../ui/chassis-tune.js'),I=require('../ui/imu-drive-cal.js'),A=require('../ui/field-camera-auto.js'),L=require('../ui/sim-links.js'),T=require('../ui/sim-chassis-teleop.js');
const K=require('../ui/sim-chassis-cal.js');
const KEYS=['frontLeft','frontRight','backLeft','backRight'],NAMES=['lf','rf','lb','rb'],GUESS=Object.fromEntries(KEYS.map((k,i)=>[k,NAMES[i]]));

test('the phases, in order',()=>{
  assert.deepEqual(CT.PHASES.map(p=>p.id),['checks','wheels','corners','hub','moves','xy','turn','results']);
  assert.ok(CT.inOrder(['checks','wheels','hub']));assert.ok(CT.inOrder(['checks','wheels','corners','hub']));assert.ok(!CT.inOrder(['checks','hub']));assert.ok(!CT.inOrder(['wheels']));});

// The wheel finder on the model it is built on: every wheel turned by the robot's motion (DeckChassisTune.wheelRolls), the
// yaw as the run reads it (imu), a person who answers from where the robot really went.
const pairsOn=(truth,{yaw=40,ticks=300}={})=>[1,2,3].flatMap(j=>[1,-1].map(s=>{const pw=[1,0,0,0];pw[j]=s;
  return {j,s,dYaw:truth.imu*CT.wheelMotion(truth,pw).turn*yaw,travel:CT.wheelRolls(truth,pw).map(x=>Math.abs(x)*ticks)};}));
function binarySurvey(truth,list){
  const answers=[];
  while(list.length>1){
    const q=CT.wheelAsk(list);
    assert.ok(q,'an observable question distinguishes the remaining wheel positions');
    for(const l of list){const w=CT.wheelWent(l,q.pattern);assert.equal(q.kind==='go'?w.turn:w.go,'none');}
    const yes=CT.wheelWent(truth,q.pattern)[q.kind]===q.want;
    list=list.filter(l=>(CT.wheelWent(l,q.pattern)[q.kind]===q.want)===yes);
    answers.push(yes);
  }
  assert.deepEqual(list,[truth]);return answers;
}
test('yes/no forward, left slide and left turn observations distinguish every layout after clean or ambiguous pair pulses',()=>{
  for(const truth of CT.LAYOUTS){
    const fromPairs=CT.wheelLayouts(CT.wheelPairs(pairsOn(truth)));
    assert.equal(fromPairs.length,16);assert.ok(binarySurvey(truth,fromPairs).length<=6);
    const clockwise=CT.wheelPattern(truth,'turnLeft').map(sign=>-truth.imu*sign);
    const fromTurn=CT.wheelLayoutsFromTurn(clockwise);
    assert.equal(fromTurn.length,48);assert.ok(binarySurvey(truth,fromTurn).length<=10);
  }
});
test('the wheel finder says what is wrong instead of guessing',()=>{
  const truth=CT.LAYOUTS[5];
  assert.match(CT.wheelPairs(pairsOn(truth,{yaw:.5})).text,/hardly turned/);
  assert.match(CT.wheelPairs(pairsOn(truth).map(p=>({...p,travel:p.travel.map(()=>150)}))).text,/across from each other/,'every pair leaves the other wheels turning alike');
  assert.match(CT.wheelPairs(pairsOn(truth).map(p=>({...p,travel:[0,0,0,0]}))).text,/encoder cable/);
  const tied=pairsOn(truth).map(p=>({...p,dYaw:12}));
  assert.equal(CT.wheelPairs(tied).ambiguous,true);
  const lost=CT.wheelPairs(tied.map(p=>p.j===3?{...p,travel:[]}:p));
  assert.ok(!lost.ok&&!lost.ambiguous,'an earlier tied pair cannot mask a later encoder fault');
  assert.match(lost.text,/encoder/);
  assert.match(CT.wheelPairs(pairsOn(truth).map(p=>({...p,dYaw:p.j===2?-p.dYaw:p.dYaw}))).text,/one way in one test pulse/);
  const list=CT.wheelLayouts(CT.wheelPairs(pairsOn(truth)));assert.deepEqual(CT.wheelNarrow(list,CT.wheelPattern(list[0],'forward'),'go','none'),[],'hardly moved fits nothing');});

test('encoders: its own, another motor’s, none',()=>{
  assert.deepEqual(CT.encoderFinding(NAMES,0,[0,0,0,0],[50,0,0,0]),{seen:'own',other:null});
  assert.deepEqual(CT.encoderFinding(NAMES,0,[0,0,0,0],[0,0,60,2]),{seen:'other',other:'lb'});
  assert.deepEqual(CT.encoderFinding(NAMES,0,[0,0,0,0],[3,0,0,0]),{seen:'none',other:null});
  assert.equal(CT.encoderFinding(NAMES,0,[],[]).seen,'unknown');
  const p=CT.encoderProblem('lf','Front left',{seen:'other',other:'lb'});assert.match(p.text,/Torque powered the front left motor \(lf\) and saw counts on the port of lb\./);assert.equal(p.fault.part,'lf');
  const crossed=CT.encoderProblem('lf','Front left',{seen:'other',other:'lb'},n=>n==='lf'?'Control Hub port 0':'Expansion Hub port 0');
  assert.match(crossed.fault.fault,/lf on Control Hub port 0.*lb on Expansion Hub port 0/);
  assert.equal(CT.encoderProblem('lf','Front left',{seen:'none'}),null);});

test('drive attribution separates passive roll, ambiguous counts and a non-reversing encoder',()=>{
  const zero=[0,0,0,0],find=d=>CT.encoderFinding(NAMES,2,zero,d);
  assert.deepEqual(find([0,0,30,-80]),{seen:'other',other:'rb'});
  // On the floor the powered wheel carries the robot and the others roll with it, as far on a tight chassis: still its own turn.
  assert.equal(find([0,0,-69,80]).seen,'own');
  assert.equal(find([29,0,50,0]).seen,'own');assert.equal(find([45,0,50,0]).seen,'own');
  // A tight back wheel at 70 %: its own 40 ticks, the front wheels dragged 38 and 36 (the owner's backLeft).
  assert.equal(find([38,36,40,12]).seen,'own');
  // A wrong or dead encoder port still shows: its own port hardly moved while the robot rolled.
  assert.equal(find([45,0,8,50]).seen,'ambiguous');assert.deepEqual(find([5,0,0,60]),{seen:'other',other:'rb'});
  assert.deepEqual(find([0,0,null,80]),{seen:'unknown',other:'rb'});
  const rotation={out:{lf:0,rf:0,lb:-80,rb:30},back:{lf:0,rf:0,lb:65,rb:-24},seconds:.2,returnSeconds:.2};
  assert.ok(CT.rotationVerified('lb',rotation));
  for(const lb of [-65,10,400])assert.equal(CT.rotationVerified('lb',{...rotation,back:{...rotation.back,lb}}),false);
  assert.equal(CT.rotationVerified('lb',{...rotation,back:{...rotation.back,rb:null}}),false);
});
test('the IMU at rest: no reading, noisy, drifting, fine',()=>{
  assert.match(CT.imuProblem({n:2}),/gives no reading/);assert.match(CT.imuProblem({n:20,sd:3,rate:0}),/wanders 3\.0°/);
  assert.match(CT.imuProblem({n:20,sd:.1,rate:4}),/drifts 4\.0° a second/);assert.equal(CT.imuProblem({n:20,sd:.1,rate:.2}),null);});

test('the hub axis that turned, and Setup’s facing against it',()=>{
  assert.deepEqual(CT.pickAxis({X:1,Y:2,Z:40}),{axis:'Z',clear:true});assert.equal(CT.pickAxis({X:30,Y:20,Z:1}).clear,false);assert.equal(CT.pickAxis({X:0,Y:0,Z:3}).clear,false);
  const w=CT.axisWatch('imu');w.feed({'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':10},0);w.feed({'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':10},1);w.feed({'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':-10},1.5);assert.equal(w.sums().Z,10,'size only: a turn back counts too');
  assert.deepEqual(CT.hubCheck({axis:'Z',sign:1},{hubLogo:'up',hubUsb:'forward'},L),{agree:true,text:''});
  const no=CT.hubCheck({axis:'Z',sign:-1},{hubLogo:'up',hubUsb:'forward'},L);assert.equal(no.agree,false);
  assert.match(no.text,/^Setup → Mechanisms had the Control Hub with its logo facing Top and its USB ports facing Front, but the robot’s turns say its logo faces Bottom\. Torque goes by the turns and sets the hub in Setup → Mechanisms to its logo facing Bottom and its USB ports facing Front\.$/);
  assert.deepEqual(no.facing,{hubLogo:'down',hubUsb:'forward'});
  assert.equal(CT.hubCheck({axis:'Y',sign:1},{hubLogo:'up',hubUsb:'forward'},L).agree,false);});

test('the hub’s facing from the axis the robot turned about, whatever Setup had',()=>{
  // Every up axis and way round gives a facing with that axis up, the nearest to Setup's it can be.
  for(const axis of ['X','Y','Z'])for(const sign of [1,-1])for(const mount of [{hubLogo:'up',hubUsb:'forward'},{hubLogo:'left',hubUsb:'down'},{hubLogo:'backward',hubUsb:'right'}]){
    const f=CT.facingFor({axis,sign},mount,L);assert.deepEqual(L.setupUp(f),{axis,sign},`${axis} ${sign} from ${JSON.stringify(mount)}`);}
  assert.deepEqual(CT.facingFor({axis:'Z',sign:1},{hubLogo:'down',hubUsb:'left'},L),{hubLogo:'up',hubUsb:'left'},'the USB end kept');
  assert.deepEqual(CT.facingFor({axis:'Y',sign:1},{hubLogo:'up',hubUsb:'forward'},L).hubUsb,'up');});

test('a turn from the IMU’s fused orientation, about each of the hub’s own axes',()=>{
  const about=(deg,i)=>{const h=deg*Math.PI/360,q=[Math.cos(h),0,0,0];q[1+i]=Math.sin(h);return q;},mul=(a,b)=>[a[0]*b[0]-a[1]*b[1]-a[2]*b[2]-a[3]*b[3],a[0]*b[1]+a[1]*b[0]+a[2]*b[3]-a[3]*b[2],a[0]*b[2]-a[1]*b[3]+a[2]*b[0]+a[3]*b[1],a[0]*b[3]+a[1]*b[2]-a[2]*b[1]+a[3]*b[0]];
  for(let i=0;i<3;i++){const d=CT.turnBetween([1,0,0,0],about(30,i));assert.ok(Math.abs(d[i]-30)<1e-9&&d.filter((_,j)=>j!==i).every(x=>Math.abs(x)<1e-9),`about ${'XYZ'[i]}: ${d}`);}
  // A hub stood on its side (turned 90° about its Y), then the robot turns 20° left: the turn is about the hub's own X.
  const side=about(90,1),turned=mul(about(20,2),side),d=CT.turnBetween(side,turned);assert.ok(Math.abs(Math.abs(d[0])-20)<1e-9&&Math.abs(d[1])<1e-9&&Math.abs(d[2])<1e-9,`${d}`);
  // From yaw, pitch and roll, the SDK's intrinsic Z, X, Y angles: the hub on its side (roll 90°) after a 20° left turn.
  const ypr=(yaw,pitch,roll)=>({'i:imu:yaw':yaw,'i:imu:pitch':pitch,'i:imu:roll':roll,'i:imu:attitudeTime':1});
  assert.deepEqual(CT.quatIn(ypr(0,0,0),'imu'),[1,0,0,0]);assert.equal(CT.quatIn({'i:imu:yaw':0},'imu'),null);
  CT.quatIn(ypr(20,0,90),'imu').forEach((c,i)=>assert.ok(Math.abs(c-turned[i])<1e-9,`${CT.quatIn(ypr(20,0,90),'imu')} vs ${turned}`));
  {const p=CT.quatIn(ypr(10,30,-40),'imu'),e=mul(mul(about(10,2),about(30,0)),about(-40,1));p.forEach((c,i)=>assert.ok(Math.abs(c-e[i])<1e-9));}
  // Vibration that comes and goes adds nothing to the watch, and nothing to a heading read on X.
  const w=CT.axisWatch('imu'),y=I.yawReader('hub','imu',{axis:'X',sign:1}),at=pitch=>({...ypr(0,pitch,0),'i:imu:wx':900});
  for(let k=0;k<50;k++){w.feed(at(0),k*.02);y(at(0),k*.02);}assert.equal(w.sums().X,0);assert.equal(y(at(0),1.1),0,'raw rates are not added up when the orientation is there');
  assert.ok(Math.abs(y(at(15),1.2)-15)<1e-9,'a real turn about X counts');});

test('Motor and encoder response: each motor at 20 %, a stiff one at 50 %, a motor that needs full power, and each wheel as it goes',async()=>{
  const grades=[],s=setup({reverse:[],friction:{frontLeft:.1,frontRight:.3,backLeft:.1,backRight:.75}},{more:{checks:['motor-encoder'],onWheel:(n,g)=>grades.push(`${n} ${g}`)}});
  const r=await s.run.go();assert.ok(r.ok,r.text);
  assert.deepEqual(grades,['lf testing','lf free','rf testing','rf stiff','lb testing','lb free','rb testing','rb bad']);
  // The step that turned a wheel grades it; the least power that turns it is found in the climb's steps under that step.
  assert.deepEqual(NAMES.map(n=>r.motors[n].breakaway),[.2,.4,.2,.85]);assert.ok(s.said.includes('Finding the least power that turns rf: 30%.'),s.said.join('\n'));
  assert.ok(s.said.includes('Checking rb again at 50%.')&&s.said.includes('Checking rb again at 80%.'),s.said.join('\n'));
  assert.equal(I.validReusableCheck('motor-encoder',{axis:'Z',motors:r.motors,encoders:r.evidence.encoders},NAMES),true,'the motor record keeps the current and counts from its measured breakaway');
  const g2=[],dead=setup({reverse:[],friction:{backRight:1}},{more:{checks:['motor-encoder'],onWheel:(n,g)=>g2.push(`${n} ${g}`)}}),d=await dead.run.go();
  assert.equal(d.ok,false);assert.match(d.text,/The back right motor \(rb\) drew [\d.]+ A at 100%, but its encoder did not show enough movement/);assert.equal(g2.at(-1),'rb dead');assert.equal(d.recoverable,true);
  assert.deepEqual(d.log.filter(p=>p.pattern==='000+'&&'moved' in p).map(p=>p.power),[...I.LIMITS.ladder,1],'100 % once more before it is called dead');
  const stiff=setup({reverse:[],friction:{frontLeft:.89}},{more:{checks:['motor-encoder'],
    motorsOn:async()=>({ok:false,off:['lf']})}});
  const recovered=await stiff.run.go();assert.ok(recovered.ok,recovered.text);
  assert.equal(recovered.motors.lf.breakaway,1);assert.equal(recovered.motors.lf.movedBy,'encoder');
  assert.deepEqual([.1,.2,.3,.5,.51,.8,NaN].map(CT.wheelGrade),['free','free','stiff','stiff','bad','bad','dead']);});

test('a disconnected motor on port zero cannot pass on encoder motion, yaw or a previously successful run',async()=>{
  const saved={},names=Object.fromEntries(NAMES.map(n=>[n,'drive']));
  const chassis={encoderRoles:names,portOf:n=>`Control Hub port ${NAMES.indexOf(n)}`,saveReusableCheck:(id,record)=>{saved[id]=record;}};
  const previous=setup({reverse:[]},{more:{...chassis,checks:['motor-encoder']}});
  assert.ok((await previous.run.go()).ok);
  const checkpoints=[];
  const s=setup({reverse:[]},{more:{...chassis,checks:['imu-still','motor-encoder','wheel-map'],reused:saved,
    onCheckComplete:(id,data)=>{checkpoints.push([id,data]);},
    clearReusableCheck:id=>{delete saved[id];}}});
  const values=s.robot.values;
  // A disconnected power lead, with its encoder still plugged in and being turned by hand.
  // Keeping the virtual motion and the IMU response exercises both old false-positive routes.
  s.robot.values=()=>({...values(),'m:lf:amps':.002});
  const r=await s.run.go();
  assert.equal(r.ok,false);assert.equal(r.checkResults['imu-still'],'completed');
  assert.equal(r.checkResults['motor-encoder'],'failed');assert.equal(r.checkResults['wheel-map'],'not-run');
  assert.deepEqual(r.faults.map(f=>f.part),['lf']);assert.match(r.text,/lf, Control Hub port 0.*no measurable current at 100%/);
  assert.equal(r.motors.lf.currentResult,'off');assert.ok(Math.abs(r.motors.lf.encoderTicks)>=20);
  assert.equal(r.motors.lf.movedBy,null);assert.equal(r.motors.lf.testedPower,1);
  assert.equal(r.evidence.encoders.lf.status,'unavailable');
  assert.ok(NAMES.slice(1).every(n=>r.motors[n].currentResult==='on'&&r.evidence.encoders[n].status==='observed'));
  assert.deepEqual(checkpoints.map(([id])=>id),['imu-still','motor-encoder']);
  assert.equal(checkpoints[1][1].motors.lf.current.result,'off');
  assert.equal(saved['motor-encoder'],undefined);
});
for(const [disconnected,name] of NAMES.entries())test(`a physical wheel-map rerun catches a freshly unplugged ${name} with a saved pass and a moving encoder`,async()=>{
  const saved={},prior=setup({},{more:{checks:['motor-encoder'],saveReusableCheck:(id,r)=>{saved[id]=r;}}});
  assert.ok((await prior.run.go()).ok);
  const pulses=[],values=()=>Object.fromEntries([['i:imu:yaw',0],['i:imu:age',0],...NAMES.flatMap(n=>[[`m:${n}:pos`,200],[`m:${n}:amps`,.8]])]);
  let listen,pulse;
  const clock=clockOf(dt=>listen?.({t:(clock.now()+dt)*1000,cp:pulse},values()));
  const link={running:()=>true,values,send(line){
    if(line==='X')return true;
    const [cmd,id,ms,,...motors]=line.split('\t');
    assert.equal(cmd,'A');
    const powers=motors.filter((_,k)=>k%2).map(Number),slot=powers.findIndex(Boolean);
    assert.equal(powers.filter(Boolean).length,1,'only one motor can run before the hardware check passes');
    pulses.push({slot,power:powers[slot]});
    // The unplugged motor's encoder counts passively and its cached streaming current is .8 A.
    // The readings sampled during this exact command show that its motor has no power connection.
    pulse={id:Number(id),done:true,samples:[[0,0,0,0,0],[Number(ms)/1000,...powers.map(p=>Math.sign(p)*45)]],
      current:{index:slot,idle:.002,during:slot===disconnected?[.002,.002]:[.4,.4]}};
    return true;
  }};
  const s=setup({},{more:{checks:['wheel-map'],reused:saved,sim:false,boundedPulse:true,pulseCurrentSupported:true,
    motorsOn:()=>assert.fail('duplicate browser pulse'),link,clock,listen:fn=>{listen=fn;return ()=>{listen=null;};},encoderRoles:Object.fromEntries(NAMES.map(n=>[n,'drive']))}});
  const r=await s.run.go();
  assert.equal(r.ok,false);assert.equal(r.checkResults['motor-encoder'],'failed');assert.equal(r.checkResults['wheel-map'],'not-run');
  // The encoder counted at 100%, so each of the two tries there is driven back, in case the current reading was the wrong one.
  assert.deepEqual(pulses.filter(p=>p.slot===disconnected).map(p=>p.power),[...I.LIMITS.ladder,-1,1,-1]);
  assert.deepEqual(r.faults.map(f=>f.part),[name]);assert.equal(r.motors[name].currentResult,'off');assert.equal(r.motors[name].encoderTicks,45);
  assert.ok(NAMES.filter(n=>n!==name).every(n=>r.evidence.encoders[n].status==='observed'));
});
test('current alone cannot pass a configured encoder, and missing current stays unverified',async()=>{
  for(const fault of ['encoder','current']){
    const s=setup({reverse:[]},{more:{checks:['motor-encoder'],encoderRoles:{lf:'drive'}}});
    const values=s.robot.values;
    s.robot.values=()=>({...values(),[fault==='encoder'?'m:lf:pos':'m:lf:amps']:fault==='encoder'?15:null});
    const r=await s.run.go();
    assert.equal(r.ok,false);assert.equal(r.faults[0].part,'lf');assert.ok(r.motors.rb.breakaway>0);
    if(fault==='encoder'){
      assert.equal(r.motors.lf.currentResult,'on');assert.match(r.text,/encoder did not show enough movement/);
      assert.equal(r.motors.lf.testedPower,1);
    }else{
      assert.equal(r.motors.lf.currentResult,'unknown');assert.match(r.text,/could not be verified/);
      assert.equal(r.motors.lf.testedPower,I.LIMITS.climbFrom);
    }
  }
});
test('missing encoder telemetry and a return pulse without current stop the electrical ladder',async()=>{
  for(const missing of [true,false]){
    const s=setup({reverse:[]},{more:{checks:['motor-encoder'],encoderRoles:{lf:'drive'}}});
    const values=s.robot.values;
    s.robot.values=()=>{
      const v=values(),p=v['m:lf:power'];
      if(missing&&p>0){v['m:lf:pos']=null;v['m:lb:pos']+=100;}
      if(!missing&&p<0)v['m:lf:amps']=.002;
      return v;
    };
    const run=await s.run.go();
    assert.equal(run.checkResults['motor-encoder'],'failed');
    assert.equal(run.motors.lf.testedPower,I.LIMITS.climbFrom);
    assert.equal(run.motors.lf.movedBy,null);
    assert.equal(run.motors.rf.movedBy,'encoder');
    assert.match(run.text,missing?/readings were unavailable: lf.*encoder for lb moved/:/no measurable current during the return pulse/);
  }
});
test('an older hub finishes the IMU checkpoint and requests a Debug update before a motor can be powered',async()=>{
  const sent=[],s=setup({},{more:{checks:['imu-still','motor-encoder'],boundedPulse:true,pulseCurrentSupported:false,
    link:{send:line=>sent.push(line),running:()=>true,values:()=>({'i:imu:yaw':0})},
    motorsOn:()=>assert.fail('legacy hub powered a motor')}});
  const r=await s.run.go();
  assert.equal(r.checkResults['imu-still'],'completed');assert.equal(r.checkResults['motor-encoder'],'failed');
  assert.match(r.text,/Torque puts the current one on by itself/);assert.doesNotMatch(r.text,/Setup → Debug/);assert.ok(sent.every(l=>l==='X'));
});
test('a MotionModule bench limit ends the probe before sending a clipped command',async()=>{
  const s=setup({friction:{frontLeft:.8}},{more:{checks:['motor-encoder'],imuKind:'module',pulseMax:.5}});
  const result=await s.run.go();
  assert.equal(result.stopped,false,'only a person’s Stop is canceled');assert.match(result.text,/controller bench test.*50%/);
  assert.ok(result.log.every(p=>p.power<=.5));assert.ok(!result.recoverable);
});

test('front and back from a slide: one side, both sides, never',()=>{
  assert.deepEqual(CT.swapSide(['a','b','c','d'],'left'),['c','b','a','d']);assert.deepEqual(CT.swapSide(['a','b','c','d'],'right'),['a','d','c','b']);
  let s=CT.slideNext({},'right');assert.ok(s.done);
  s=CT.slideNext({},'left');assert.deepEqual(s.swap,['left','right']);assert.ok(CT.slideNext(s.state,'right').done);
  s=CT.slideNext({},'none');assert.deepEqual(s.swap,['left']);
  const r=CT.slideNext(s.state,'none');assert.deepEqual(r.swap,['left','right'],'the left swap is undone and the right one tried');assert.deepEqual([r.state.left,r.state.right],[false,true]);
  assert.ok(CT.slideNext(r.state,'none').fail);
  // Why a slide tells it: on the kinematics, a front and back swap on one side turns a slide into the wheels fighting (no motion,
  // no turn), and on both sides into a slide the other way.
  const w=A.wheelsOf(),p=A.slotPowers({left:-1}),one=A.twistOf(w,{...p,frontLeft:p.backLeft,backLeft:p.frontLeft}),both=A.twistOf(w,{frontLeft:p.backLeft,backLeft:p.frontLeft,frontRight:p.backRight,backRight:p.frontRight});
  assert.ok(Math.abs(one.vy)<1e-9&&Math.abs(one.w)<1e-9&&Math.abs(one.vx)<1e-9);assert.ok(both.vy>0&&Math.abs(both.w)<1e-9);});

test('health: a sound chassis, a stiff wheel, a hungry motor, a pull to one side',()=>{
  const m=(b,a=.5)=>({label:'x',breakaway:b,ampsAtRef:a,refPower:.2});
  const sound=CT.healthScore({motors:I.motorHealth(NAMES.map((n,i)=>({name:n,label:['Front left','Front right','Back left','Back right'][i],breakaway:.3,amps:.5,ampsRef:.5}))).motors,straight:[{label:'Drive forward',dYaw:.5}],turnDeg:20,turn:{ok:true,worst:1,tolerance:2}});
  assert.equal(sound.score,100);assert.equal(sound.grade,'good');assert.deepEqual(sound.reasons,[]);
  const h=I.motorHealth([{name:'lf',label:'Front left',breakaway:.4,ampsRef:.5},{name:'rf',label:'Front right',breakaway:.4,ampsRef:.5},{name:'lb',label:'Back left',breakaway:.8,ampsRef:1.2},{name:'rb',label:'Back right',breakaway:.4,ampsRef:.5}]);
  const bad=CT.healthScore({motors:h.motors,straight:[{label:'Drive forward',dYaw:-6}],turnDeg:20,turn:{ok:false}});
  assert.equal(bad.score,56);assert.equal(bad.grade,'poor');
  assert.match(bad.reasons[0],/^The back left wheel needs 80 % to start turning, 2\.0 times what the others need\. Something there rubs or binds/);
  assert.ok(bad.reasons.some(r=>/The back left motor draws 2\.4 times the current of the others at 20 %\. That costs battery/.test(r)));
  assert.ok(bad.reasons.some(r=>/^Drive forward turned the robot 6\.0° to the right\./.test(r)));
  assert.deepEqual(bad.parts.map(p=>p.part),['lb']);assert.match(bad.still,/reflects the responses seen/);
  void m;});

test('compensation: kS over the freest motor, balance slows the faster wheels, and 0 stays 0',()=>{
  const h=I.motorHealth([{name:'lf',label:'Front left',breakaway:.4},{name:'rf',label:'Front right',breakaway:.3},{name:'lb',label:'Back left',breakaway:.8},{name:'rb',label:'Back right',breakaway:.3}]).motors;
  const c=CT.compensation(h,{lf:1000,rf:900,lb:800,rb:1000});assert.deepEqual(c.kS,{lf:.1,rf:0,lb:.5,rb:0});assert.deepEqual(c.balance,{lf:.8,rf:.889,lb:1,rb:.8});
  assert.deepEqual(CT.compensation(h,{lf:1000,rf:990,lb:1000,rb:1000}).balance,{lf:1,rf:1,lb:1,rb:1},'within 3 %: left even');
  const motors=NAMES.map(name=>({name})),k=T.compOf(c,motors);assert.deepEqual(k.kS,[.1,0,.5,0]);
  assert.deepEqual(T.compensate([0,0,0,0],k),[0,0,0,0]);
  const out=T.compensate([.5,.5,.5,.5],k);assert.ok(Math.abs(out[0]-.5)<1e-9&&Math.abs(out[2]-1)<1e-9,`${out}`);// .5*.8+.1, .5*1+.5
  assert.equal(T.compOf({kS:{lf:0},balance:{lf:1}},motors),null,'nothing to change: no compensation');
  // The TeleOp's Java carries the same numbers, and leaves them out with no record.
  const o={kind:'mecanum',motors:[{key:'robot.leftFront',name:'lf'},{key:'robot.rightFront',name:'rf'},{key:'robot.leftBack',name:'lb'},{key:'robot.rightBack',name:'rb'}],robot:{},imu:{name:'imu',scale:1},map:{}};
  const with_=T.teleopOf({...o,comp:c}).source,without=T.teleopOf(o).source;
  assert.match(with_,/static final double\[\] DRIVE_KS = \{0\.1, 0\.0, 0\.5, 0\.0\};/);assert.match(with_,/DRIVE_BALANCE = \{0\.8, 0\.889, 1\.0, 0\.8\}/);assert.match(with_,/Math\.signum\(p\) \* \(Math\.abs\(p\) \* DRIVE_BALANCE\[i\] \+ DRIVE_KS\[i\]\)/);
  assert.doesNotMatch(without,/DRIVE_KS/);});

test('compensation: what each wheel needs is finer than its 10 % step, from how far it rolled at that power',()=>{
  // The real robot on 2026-12-23: three wheels turned at 20 %, the back right one at 30 %, and 30 % turned it well.
  const m=(breakaway,out,back,name)=>({breakaway,rotation:{out:{[name]:out},back:{[name]:back},seconds:.3,returnSeconds:.3}});
  const real={lf:m(.2,66,-72,'lf'),rf:m(.2,56,-63,'rf'),lb:m(.2,53,-54,'lb'),rb:m(.3,63,-100,'rb')},kS=CT.compensation(real).kS;
  assert.deepEqual(kS,{lf:0,rf:.02,lb:.03,rb:.08});
  // The same back right wheel turned at 20 % in another run, only less far than the others: it still gets more.
  const lucky=CT.compensation({...real,rb:m(.2,12,-15,'rb')}).kS;assert.ok(lucky.rb>.08&&lucky.rb<.1&&lucky.lf===0,JSON.stringify(lucky));
  // One wheel a tick past what the motor can do (hardly any weight on it): every wheel goes by its step, or the freest would get .18.
  const near=n=>CT.compensation({lf:m(.2,n,-n,'lf'),rf:m(.2,110,-110,'rf'),lb:m(.2,105,-105,'lb'),rb:m(.2,100,-100,'rb')}).kS;
  assert.deepEqual(near(123),{lf:0,rf:.02,lb:.03,rb:.04});assert.deepEqual(near(124),{lf:0,rf:0,lb:0,rb:0});
  assert.deepEqual(CT.compensation({...real,lf:m(.2,130,-130,'lf'),rb:m(.5,63,-63,'rb')}).kS,{lf:0,rf:0,lb:0,rb:.3},'a stiff wheel still gets its steps');
  // An encoder that says more than the motor can do: its step, as before.
  assert.deepEqual(CT.compensation({a:{breakaway:.2},b:{breakaway:.4,rotation:{out:{b:900},back:{},seconds:.3}}}).kS,{a:0,b:.2});});

test('X and Y from the encoders',()=>{
  const tr=[];for(let k=0;k<=14;k++){const t=k*.05,v=1000*Math.min(1,t/.2);tr.push({t,pos:[0,1,2,3].map(i=>(i===1?-1:1)*(t<=.2?500*t*t/.2:100+1000*(t-.2)))});void v;}
  const m=CT.motionOf(tr,[1,-1,1,1]);assert.ok(Math.abs(m.speed-1000)<1,`${m.speed}`);assert.ok(m.accel>2000&&m.accel<8000,`${m.accel}`);});

test('the turn tuning’s record is IMU tuning’s standard profile',()=>{
  const p=CT.turnProfile({mode:'standard',least:.12,tolerance:2,repeats:1,rounds:[],best:{power:.6,slowFrom:40,brake:.003,rate:90,coast:8,worst:1.1,seconds:3}},{at:'x'});
  assert.deepEqual(p,{top:.6,least:.12,slowFrom:40,brake:.003,done:2,rate:90,coast:8,worst:1.1,seconds:3,repeats:1,rounds:[],at:'x',by:'General chassis tuning'});
  assert.ok(K.imuDone({turnTune:{standard:p}}));assert.equal(CT.turnProfile({tolerance:2,rounds:[]}).none,true);});

// ---------------------------------------------------------------- whole runs
function clockOf(step){let t=0;return {now:()=>t,wait:async ms=>{const end=t+ms/1000;while(t<end-1e-9){const dt=Math.min(.01,end-t);step(dt);t+=dt;}}};}
// The simulated mecanum robot with its faults (field-camera-auto's simTruth), a person who answers from where it really went,
// and everything General chassis tuning is given in the app.
function setup(faults,{setupUp={axis:'Z',sign:1},imu={},more={},rollFree=false,sensing,answer=(q,a)=>a}={}){const truth=A.simTruth(GUESS,{},faults),wheels=A.wheelsOf();
  const robot=A.createSimRobot({start:{x:500,y:500,heading:90},wheels,truth,imu:{sign:1,reads:.97,drift:.2,noise:.05,...imu},size:1000,half:1,friction:truth.friction,rollFree});
  let frame;
  const watch=CT.axisWatch('imu'),clock=clockOf(dt=>{robot.step(dt);if(frame)frame({t:robot.time()},robot.values());}),link={send:l=>robot.send(l),running:()=>true,values:()=>robot.values()};
  let from=null;const phases=[],asked=[],said=[];
  const rel=()=>{const p=robot.pose(),h=from.heading*Math.PI/180;return {dx:Math.cos(h)*(p.x-from.x)+Math.sin(h)*(p.y-from.y),dy:-Math.sin(h)*(p.x-from.x)+Math.cos(h)*(p.y-from.y)};};
  const run=I.createRun({general:true,sim:true,link,clock,names:NAMES,kind:'mecanum',tune:CT,teleop:T,turnGains:K.turnGains,imuName:'imu',upAxis:setupUp.axis,
    ...(sensing?{acceleration:A.accelerationReader('imu',sensing.mount),listen:fn=>{frame=fn;return ()=>{frame=null;};}}:{}),
    yaw:I.yawReader('hub','imu',setupUp),yawFor:axis=>I.yawReader('hub','imu',axis===setupUp.axis?setupUp:{axis,sign:1}),watch:(v,t)=>watch.feed(v,t),axisSums:watch.sums,
    hub:({axis,flipped})=>{const sign=(axis===setupUp.axis?setupUp.sign:1)*(flipped?-1:1);return {axis,sign,...CT.hubCheck({axis,sign},{hubLogo:'up',hubUsb:'forward'},L)};},
    inPerTick:.0237,phase:id=>phases.push(id),say:t=>{said.push(t);if(/^(Drive forward|Slide right|Moving the robot a little|Turning the robot a little)\.$/.test(t))from=robot.pose();},
    ask:async q=>{asked.push(q);return rel().dx>0?'yes':'no';},
    choose:async(q,choices)=>{asked.push(q);assert.deepEqual(choices.map(c=>c[0]),['yes','no','retry']);
      const {dx,dy}=rel(),turned=((robot.pose().heading-from.heading+540)%360)-180;
      const yes=q==='Did the robot turn left?'?turned>2:q==='Did the robot slide left?'?dy>1&&dy>Math.abs(dx):dx>1&&dx>Math.abs(dy);
      return answer(q,yes?'yes':'no');},...more});
  return {run,clock,robot,phases,asked,truth,said};}

test('an automatic run with no accelerometer decides every direction itself: the IMU’s turn, then Setup’s names',async()=>{
  const moves=[],s=setup({},{more:{automaticOnly:true,beforeObservation:()=>assert.fail('asked the observer'),onMove:id=>moves.push(id)}});
  const result=await s.run.go();
  assert.ok(result.ok,result.text);assert.deepEqual(s.asked,[]);
  assert.ok(!moves.some(id=>/^wheel-/.test(id)),`no observation pulse: ${moves}`);
  assert.ok(!Object.values(result.checkResults).includes('blocked'));
  assert.deepEqual(result.evidence.translation.sources,{forward:'setup',left:'setup'});
  assert.deepEqual(result.roles,truthRoles(s.truth));assert.deepEqual(result.signs,s.truth.signs);
});

test('stopping at the observation prompt ends the check before its move',async()=>{
  let prompted=false;
  const s=setup({},{more:{beforeObservation:async()=>{prompted=true;return false;},onMove:()=>assert.fail('movement began without OK')}});
  const result=await s.run.go();
  assert.ok(prompted);
  assert.match(result.text,/Stopped before the robot moved, because Torque did not get your OK/,'a plain reason, not a bare Stopped');
  assert.equal(result.stopped,false,'no person pressed Stop');
  assert.deepEqual(s.asked,[]);
});

test('a full run finds a left front/back swap, a reversed motor, an upside-down hub and a stiff wheel',async()=>{
  const s=setup({reverse:['frontRight'],swap:['frontLeft','backLeft'],friction:{frontLeft:.3,frontRight:.3,backLeft:.75,backRight:.3}},{imu:{sign:-1}});
  const r=await s.run.go();assert.ok(r.ok,r.text);
  assert.deepEqual(s.phases,CT.PHASES.filter(p=>!p.optional).map(p=>p.id),'every phase, in order (the wheel finder only when asked)');assert.deepEqual(r.phases,s.phases);
  // Which motor is really on which wheel, and which way round each one is.
  assert.deepEqual(r.roles,{frontLeft:'lb',frontRight:'rf',backLeft:'lf',backRight:'rb'});assert.deepEqual(r.swaps,['left']);
  for(const n of NAMES)assert.equal(r.signs[n],s.truth.signs[n],`${n} way round`);
  assert.equal(r.imuFlipped,true);assert.equal(r.hub.agree,false);assert.match(r.hub.text,/its logo faces Bottom/);
  // The motor named lb is the stiff one, whatever wheel it was named for; it is now on the front left.
  assert.equal(r.motors.lb.stiff,true);assert.equal(r.motors.lb.label,'Front left');
  assert.ok(r.comp.kS.lb>=.3,`${JSON.stringify(r.comp)}`);assert.equal(r.health.parts[0].part,'lb');assert.ok(r.health.score<85);
  assert.ok(r.turn.best,`turn tuning landed: ${JSON.stringify(r.turn)}`);
  assert.ok(r.motion.forward.length===2&&r.motion.forward.every(x=>x.speed>0),JSON.stringify(r.motion));
  assert.equal(s.asked.filter(q=>/forward/.test(q)).length,2,'the front question, and again after the flip');});

// The wheel finder in a whole run: motors on any wheel, any way round, the hub either way up. ALL asks for it as Calibrate does.
const ALL=I.CHECKS.map(c=>c.id),truthRoles=t=>Object.fromEntries(Object.entries(t.slots).map(([n,k])=>[k,n]));
// The owner's robot: a 4-wheel mecanum whose back wheels are tight (they turn less for their power, and roll less when the
// others carry the robot), and whose configuration ("Mecanum test") may not name the wheels right: port 0 frontLeft, 1 backLeft,
// 2 backRight, 3 frontRight. In the run's order of corners that is frontLeft, frontRight, backLeft, backRight on ports 0, 3, 1, 2.
const OWNER_PORTS={lf:'Control Hub motor port 0',rf:'Control Hub motor port 3',lb:'Control Hub motor port 1',rb:'Control Hub motor port 2'};
// back: how much of its share a back wheel gives the robot's motion; turn: of the turn alone (a tight wheel that slips turns
// the robot even less than it rolls).
const tightPairs=(truth,back=.5,turn=back)=>[1,2,3].flatMap(j=>[1,-1].map(s=>{const pw=[1,0,0,0];pw[j]=s;
  const gain=m=>/^back/.test(truth.at[m])?back:1,g=pw.map((p,m)=>p*gain(m)),t=pw.map((p,m)=>p*(/^back/.test(truth.at[m])?turn:1));
  return {j,s,dYaw:truth.imu*CT.wheelMotion(truth,t).turn*40,travel:CT.wheelRolls(truth,g).map((x,m)=>Math.abs(x)*300*(pw[m]?1:gain(m)))};}));
test('a tight back pair still gives every motor’s turn and the diagonal partner, for every layout, with no question',()=>{
  for(const truth of CT.LAYOUTS){
    const found=CT.wheelPairs(tightPairs(truth));assert.ok(found.ok,`${truth.at} ${truth.f}: ${found.text}`);
    const list=CT.wheelLayouts(found);assert.equal(list.length,16);assert.ok(list.includes(truth));
    // The IMU's way up from gravity leaves the eight a symmetric chassis reads the same as.
    assert.equal(list.filter(l=>l.imu===truth.imu).length,8);
    // A back wheel that turns the robot a fifth as much as a front one still gives its sign, where comparing the bigger
    // pulse with the smaller called the pair a tie and fell back to the sixteen pulses.
    const slips=CT.wheelPairs(tightPairs(truth,.7,.2));assert.ok(slips.ok,`${truth.at}: ${slips.text}`);assert.ok(CT.wheelLayouts(slips).includes(truth));
  }
});
test('Setup’s names settle what the sensors leave open, and a tie between mirror images is never guessed',()=>{
  const named=l=>l.at.every((c,i)=>c===CT.CORNERS[i]);
  for(const truth of CT.LAYOUTS.filter(named)){
    const list=CT.wheelLayouts(CT.wheelPairs(tightPairs(truth))).filter(l=>l.imu===truth.imu);
    assert.equal(CT.wheelByRoles(list),truth,'the names, when they fit, pick the layout');
    if(truth.imu===1)assert.equal(CT.wheelByRoles(CT.wheelLayouts(CT.wheelPairs(tightPairs(truth)))),truth,'the IMU’s way up open: Setup’s hub facing');
  }
  // Front left and back left swapped reads the same as front right and back right swapped: neither fits the names.
  const swapped=CT.LAYOUTS.find(l=>l.imu===1&&l.f.every(x=>x===1)&&l.at.join()==='backLeft,frontRight,frontLeft,backRight');
  assert.equal(CT.wheelByRoles(CT.wheelLayouts(CT.wheelPairs(tightPairs(swapped))).filter(l=>l.imu===1)),null);
});
test('The front is the other end turns the result end for end, and back again',()=>{
  const r={roles:{frontLeft:'lf',frontRight:'rf',backLeft:'lb',backRight:'rb'},names:NAMES.slice(),signs:{lf:1,rf:-1,lb:1,rb:-1},R:[1,1,1,1],F:[1,-1,1,-1],
    motors:{lf:{label:'Front left'},rf:{label:'Front right'},lb:{label:'Back left'},rb:{label:'Back right'}},
    wheelMap:{before:NAMES.slice(),wheels:KEYS.map((key,i)=>({key,label:key,name:NAMES[i],portLabel:OWNER_PORTS[NAMES[i]],forward:i%2?-1:1}))},
    evidence:{wheels:Object.fromEntries(KEYS.map((k,i)=>[k,{name:NAMES[i],driveSign:i%2?-1:1}]))}};
  const o=CT.otherEnd(r);
  assert.deepEqual(o.roles,{frontLeft:'rb',frontRight:'lb',backLeft:'rf',backRight:'lf'});assert.deepEqual(o.names,['rb','lb','rf','lf']);
  assert.deepEqual(o.signs,{lf:-1,rf:1,lb:-1,rb:1});assert.deepEqual(o.F,[1,-1,1,-1].map((_,i)=>-r.F[r.names.indexOf(o.names[i])]));
  assert.deepEqual(o.R,o.names.map(n=>r.R[r.names.indexOf(n)]),'a turn stays the same turn');
  assert.deepEqual(o.wheelMap.wheels.map(w=>[w.key,w.name,w.portLabel,w.forward]),[['frontLeft','rb',OWNER_PORTS.rb,1],['frontRight','lb',OWNER_PORTS.lb,-1],['backLeft','rf',OWNER_PORTS.rf,1],['backRight','lf',OWNER_PORTS.lf,-1]]);
  assert.equal(o.motors.rb.label,'Front left');assert.equal(o.evidence.wheels.frontLeft.name,'rb');assert.equal(o.otherEnd,true);
  const back=CT.otherEnd(o);for(const k of ['roles','names','signs','R','F'])assert.deepEqual(back[k],r[k]);assert.equal(back.otherEnd,false);
});
test('The front is the other end renames the moves and the wheels its findings name',()=>{
  const straight=[{id:'forward',label:'Drive forward',dYaw:6,measuredDirection:'front'},{id:'reverse',label:'Drive backward',dYaw:0},{id:'left',label:'Slide left',dYaw:1,measuredDirection:'left'},{id:'right',label:'Slide right',dYaw:-5}];
  const health=CT.healthScore({motors:{lf:{label:'Front left',stiff:true,breakaway:.4}},straight}),r={roles:{frontLeft:'lf',frontRight:'rf',backLeft:'lb',backRight:'rb'},names:NAMES.slice(),signs:{},straight,health,reasons:['Drive forward turned the robot 6.0° counter-clockwise, so a wheel drags or slips.']};
  const o=CT.otherEnd(r);assert.deepEqual(o.straight.map(s=>[s.id,s.label,s.dYaw,s.measuredDirection]),[['reverse','Drive backward',6,'back'],['forward','Drive forward',0,undefined],['right','Slide right',1,'right'],['left','Slide left',-5,undefined]]);
  assert.match(o.health.reasons[0],/^The back right wheel needs 40/);assert.deepEqual(o.health.reasons.slice(1),['Drive backward turned the robot 6.0° to the left.','Slide left turned the robot 5.0° to the right.']);assert.match(o.reasons[0],/^Drive backward turned the robot 6\.0° counter/);
  const back=CT.otherEnd(o);for(const k of ['straight','health','reasons'])assert.deepEqual(back[k],r[k]);
});
test('every line that says a motor is moving names the motor powered and its port, when the names are wrong for the wiring',async()=>{
  const mount={a:'up',b:'backward'};
  const s=setup({swap:['frontLeft','backLeft'],reverse:['backRight']},{imu:{mount},rollFree:true,sensing:{mount},more:{checks:['motor-encoder','wheel-map'],portOf:n=>OWNER_PORTS[n],automaticOnly:true}});
  const send=s.robot.send.bind(s.robot),seen=[];let checked=-1,batch=null;
  s.robot.send=line=>{const m=/^M\t(\S+)\t(\S+)$/.exec(line);
    if(m&&checked<s.said.length-1&&/^(Turning \S+ \(|Checking \S+ \(|Finding|Test pulse \d of 6:)/.test(s.said.at(-1)||'')){batch??={text:s.said.at(-1),on:[],n:0};batch.n++;if(+m[2]!==0)batch.on.push(m[1]);
      if(batch.n===4){seen.push(batch);batch=null;checked=s.said.length-1;}}
    return send(line);};
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(s.asked,[]);
  assert.ok(seen.length>=10,`${seen.length} labelled pulses`);
  for(const {text,on} of seen){assert.ok(on.length>=1,text);for(const n of on)assert.ok(text.includes(`${n} (${OWNER_PORTS[n]})`),`"${text}" powered ${on}`);}
  assert.deepEqual(r.roles,truthRoles(s.truth));
});
test('a wheel finder the sensors and names cannot settle is held for Guided drive, and Motor and encoder response keeps its pass',async()=>{
  const s=setup({swap:['frontLeft','backLeft'],reverse:[]},{rollFree:true,more:{checks:['motor-encoder','wheel-map'],automaticOnly:true,beforeObservation:()=>assert.fail('asked the observer')}});
  const r=await s.run.go();
  assert.equal(r.ok,false);assert.equal(r.stopped,false);assert.equal(r.needsObserver,true);assert.deepEqual(s.asked,[]);
  assert.match(r.text,/The sensors could not tell which motor is on each wheel/);
  assert.equal(r.checkResults['motor-encoder'],'completed');assert.equal(r.checkResults['wheel-map'],'blocked');
});
test('a wheel finder with no accelerometer takes the front from Setup’s names and says so',async()=>{
  const s=setup({reverse:['frontRight'],friction:{frontLeft:.1,frontRight:.1,backLeft:.45,backRight:.45}},{rollFree:true,more:{checks:['motor-encoder','wheel-map'],automaticOnly:true,beforeObservation:()=>assert.fail('asked the observer')}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(s.asked,[]);
  assert.deepEqual(r.roles,truthRoles(s.truth));assert.match(r.wheelMap.note,/took the rest, and which end is the front, from the motor names in Setup → Configure/);
});

test('an automatic run takes a measured front/back swap itself and says so in the result',async()=>{
  const mount={a:'up',b:'backward'};
  const s=setup({swap:['frontLeft','backLeft'],reverse:[]},{imu:{mount},rollFree:true,sensing:{mount},more:{automaticOnly:true,confirmWheels:true,beforeObservation:()=>assert.fail('asked the observer')}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(s.asked,[]);
  assert.deepEqual(r.swaps,['left']);assert.deepEqual(r.roles,truthRoles(s.truth));assert.equal(r.checkResults.directions,'completed');
});
for(const swap of [['frontLeft','backLeft'],['frontRight','backRight'],['frontLeft','frontRight'],['backLeft','backRight'],null])test(`an automatic wheel finder with an accelerometer but no hub mount in Setup finds ${swap?swap.join(' and ')+' swapped':'the wiring as named'} by itself`,async()=>{
  const mount={a:'up',b:'backward'},moves=[];
  const s=setup({...(swap?{swap}:{}),reverse:[]},{imu:{mount},rollFree:true,sensing:{mount:null},more:{checks:['motor-encoder','wheel-map'],automaticOnly:true,onMove:id=>moves.push(id),beforeObservation:()=>assert.fail('asked the observer')}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(s.asked,[]);
  assert.deepEqual(r.roles,truthRoles(s.truth));
});
test('moving both motor and encoder leads between ports 2 and 3 passes electrical pairing and changes both measured corners',async()=>{
  const mount={a:'up',b:'backward'};
  const s=setup({swap:['backLeft','backRight'],reverse:[]},{imu:{mount},rollFree:true,sensing:{mount},
    more:{checks:ALL,portOf:n=>`Control Hub port ${NAMES.indexOf(n)}`}});
  const r=await s.run.go();assert.ok(r.ok,r.text);
  assert.equal(r.checkResults['motor-encoder'],'completed');
  assert.deepEqual(r.wheelMap.wheels.slice(2).map(w=>[w.key,w.name,w.portLabel]),[
    ['backLeft','rb','Control Hub port 3'],['backRight','lb','Control Hub port 2']]);
  assert.deepEqual(r.wheelMap.before,NAMES);
});
test('sensor-first wheel mapping resolves swapped wheels, and a confirmed move orients an unknown mounting',async()=>{
  const mount={a:'up',b:'backward'};
  for(const known of [true,false]){
    const s=setup({swap:['frontLeft','backRight'],reverse:['backLeft']},{imu:{mount},rollFree:true,sensing:{mount:known?mount:null},more:{checks:ALL}});
    const r=await s.run.go();assert.ok(r.ok,r.text);
    assert.deepEqual(r.roles,truthRoles(s.truth));assert.deepEqual(r.signs,s.truth.signs);
    assert.ok(known?s.asked.length===0:s.asked.length>=1,s.asked.join('; '));
    assert.equal(r.wheelMap.answers.filter(a=>a.check&&a.source==='imu').length,1);
    assert.deepEqual(r.evidence.translation.sources,{forward:known?'accelerometer':'driver',left:'accelerometer'});
  }
});
test('mapped wheels drive the forward and reverse pair once, with the odometry observer on sample moves',async()=>{
  const mount={a:'up',b:'backward'};
  for(const sampleMoves of [true,false]){
    const moves=[],observed=[],checks=['motor-encoder','wheel-map','directions'];
    if(sampleMoves)checks.push('sample-moves');
    const s=setup({swap:['frontLeft','backRight'],reverse:['backLeft']},{imu:{mount},rollFree:true,sensing:{mount},more:{
      checks,automaticOnly:true,onMove:id=>moves.push(id),
      observeMotion:id=>(pulse,names)=>{assert.ok(pulse.ran>0);assert.deepEqual(names.map(n=>s.truth.slots[n]),KEYS);observed.push(id);}
    }});
    const r=await s.run.go();assert.ok(r.ok,r.text);
    const expected=sampleMoves?['forward','reverse','left','right']:['forward','reverse'];
    assert.deepEqual(moves.filter(id=>expected.includes(id)),expected);
    assert.deepEqual(observed,['cw','ccw','cw','ccw',...(sampleMoves?expected:[])]);
    assert.deepEqual(r.straight.map(m=>m.id),sampleMoves?expected:[]);
    assert.equal(r.checkResults.directions,'completed');
    assert.ok(NAMES.every(n=>Number.isFinite(r.enc[n])&&Math.abs(r.enc[n])>0));
    assert.deepEqual(r.signs,s.truth.signs);
  }
});
test('the normal tuning run finds a swapped pair from the measured slide directions',async()=>{
  const mount={a:'up',b:'backward'};
  for(const known of [true,false]){
    const s=setup({swap:['frontLeft','backLeft'],reverse:['frontRight']},{imu:{mount},sensing:{mount:known?mount:null}});
    const r=await s.run.go();assert.ok(r.ok,r.text);
    assert.deepEqual(r.roles,truthRoles(s.truth));assert.deepEqual(r.signs,s.truth.signs);
    assert.ok(known?s.asked.length===0:s.asked.length>=1,s.asked.join('; '));
    assert.ok(r.slideFromSweep);assert.equal(r.evidence.translation.sources.left,'accelerometer');
  }
});
test('a fresh accelerometer reading that contradicts the sweep keeps the direction settings out',async()=>{
  const mount={a:'up',b:'backward'},read=A.accelerationReader('imu',mount);
  let reversed=false;
  const s=setup({reverse:[]},{imu:{mount},sensing:{mount},more:{
    onMove:id=>{if(id==='forward')reversed=true;},
    acceleration:(values,axis)=>{
      const reading=read(values,axis);
      return reversed&&Number.isFinite(reading?.forward)?{...reading,forward:-reading.forward}:reading;
    }}});
  const r=await s.run.go();
  assert.equal(r.ok,false);assert.match(r.text,/accelerometer measured different directions/);
  assert.equal(r.retryPhase,'hub');assert.equal(r.checkResults.directions,'failed');
  assert.equal(r.checkResults['motor-encoder'],'completed');
});
test('the four-move test reuses the measured axes and rejects a reversed slide even with a steady heading',async()=>{
  const mount={a:'up',b:'backward'},faults={reverse:[]},reused={};
  const baseline=setup(faults,{imu:{mount},sensing:{mount:null},
    more:{saveReusableCheck:(id,record)=>{reused[id]=record;}}});
  const result=await baseline.run.go();assert.ok(result.ok,result.text);
  assert.deepEqual(result.straight.map(s=>s.measuredDirection),['front','back','left','right']);
  for(const changed of [false,true]){
    let sliding=false;
    const read=A.accelerationReader('imu',null);
    const s=setup(faults,{imu:{mount},sensing:{mount:null},more:{checks:['sample-moves'],reused,
      onMove:id=>{sliding=id==='left'||id==='right';},acceleration:(values,axis)=>{
        const sample=read(values,axis);
        if(!changed||!sliding||!sample?.raw)return sample;
        return {...sample,raw:[-sample.raw[0],-sample.raw[1],sample.raw[2]]};
      }}});
    const r=await s.run.go();assert.deepEqual(s.asked,[]);
    assert.equal(r.ok,!changed,r.text);assert.equal(r.checkResults['motor-encoder'],'reused');
    assert.deepEqual(r.straight.map(row=>row.measuredDirection),changed?['front','back','right','left']:['front','back','left','right']);
    if(changed){assert.match(r.text,/accelerometer measured right movement/);assert.equal(r.retryPhase,'hub');}
  }
});
test('a level hub mounted a half turn away from Setup needs one observation and preserves the correct motor signs',async()=>{
  const s=setup({reverse:[]},{imu:{mount:{a:'up',b:'forward'}},sensing:{mount:{a:'up',b:'backward'}}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(s.asked.length,1);
  assert.deepEqual(r.signs,s.truth.signs);assert.equal(r.imuFlipped,false);
  assert.deepEqual(r.evidence.translation.sources,{forward:'driver',left:'accelerometer'});
});
for(const [what,faults,imu] of [
  ['left and right swapped at the front, a motor reversed',{reverse:['backLeft'],swap:['frontLeft','frontRight']},{}],
  ['every motor on the wheel across from its name, the hub upside down',{reverse:['frontRight','backRight'],swap:[['frontLeft','backRight'],['frontRight','backLeft']]},{sign:-1}],
  ['three motors turned round the robot, one reversed',{reverse:['frontLeft'],cycle:{lf:'frontRight',rf:'backRight',rb:'frontLeft'}},{}],
  ['every name right',{reverse:[]},{}]])
  test(`the wheel finder in a whole run: ${what}`,async()=>{const s=setup(faults,{rollFree:true,imu,more:{checks:ALL}});Object.assign(s.truth.slots,faults.cycle||{});
    const r=await s.run.go();assert.ok(r.ok,r.text);
    assert.deepEqual(r.roles,truthRoles(s.truth),'each wheel’s motor');for(const n of NAMES)assert.equal(r.signs[n],s.truth.signs[n],`${n} way round`);
    assert.equal(r.imuFlipped,imu.sign===-1);assert.equal(r.wheelMap.moved,Object.entries(truthRoles(s.truth)).some(([k,n])=>GUESS[k]!==n));
    assert.deepEqual(r.wheelMap.wheels.map(w=>[w.key,w.name,w.forward]),KEYS.map(k=>[k,truthRoles(s.truth)[k],s.truth.signs[truthRoles(s.truth)[k]]]));
    assert.ok(s.phases.includes('corners'));assert.ok(CT.inOrder(s.phases),s.phases.join());assert.deepEqual(r.swaps,[]);
    assert.ok(s.asked.every(q=>['Did the robot turn left?','Did the robot slide left?','Did the robot move forward?'].includes(q)));

    assert.deepEqual(r.wheelMap.answers.filter(a=>a.check).map(a=>a.answer),['front','left','left']);});
test('ambiguous pair turns recover in the same run, including when only the wheel check was requested',async()=>{
  const tune={...CT,wheelPairs:(pairs,limits)=>CT.wheelPairs(pairs.map(p=>({...p,dYaw:12})),limits)};
  for(const checks of [ALL,['motor-encoder','wheel-map']]){
    const s=setup({reverse:['frontRight'],swap:['frontLeft','backLeft']},{imu:{sign:-1},rollFree:true,more:{checks,tune}});
    const r=await s.run.go();
    assert.ok(r.ok,r.text);assert.equal(r.checkResults['wheel-map'],'completed');
    assert.equal(r.wheelMap.method,'turn-patterns');assert.equal(r.wheelMap.across,undefined);
    assert.deepEqual(r.wheelMap.wheels.map(w=>[w.name,w.forward]),KEYS.map(k=>[truthRoles(s.truth)[k],s.truth.signs[truthRoles(s.truth)[k]]]));
    assert.deepEqual(r.wheelMap.answers.filter(a=>a.check).map(a=>a.answer),['front','left','left']);
    assert.equal(s.said.filter(x=>x.endsWith('pulse 16 of 16.')).length,1);
  }
  const wrong=setup({reverse:[]},{rollFree:true,more:{tune,checks:['motor-encoder','wheel-map']},answer:()=> 'no'});
  const rejected=await wrong.run.go();
  assert.equal(rejected.ok,false);assert.equal(rejected.wheelMap,undefined);
});
test('the automatic pulse sweep finishes before the first observation, and a verified IMU checks the last turn',async()=>{
  const s=setup({reverse:[]},{rollFree:true,more:{checks:ALL,verifiedLeftAxis:'Z',
    beforeObservation:async()=>{assert.ok(s.said.includes('Test pulse 8 of 8.'));return true;}}});
  const r=await s.run.go();
  assert.ok(r.ok,r.text);
  assert.ok(s.asked.length>=2);
  assert.ok(!s.asked.some(q=>q.includes('turn left?')),'the sweep and the final turn check both use the verified IMU');
  const {pattern,...finalTurn}=r.wheelMap.answers.at(-1);
  assert.equal(pattern.length,4);
  assert.deepEqual(finalTurn,{move:'turnLeft',answer:'left',check:true,source:'imu'});
});
test('8 patterns find the directions once the pair pulses said which way each motor turns it; all 16 run when they could not, and on a second try',async()=>{
  const sweeps=s=>s.said.filter(x=>/pulse 1 of (8|16)\.$/.test(x)).map(x=>+x.match(/of (\d+)/)[1]);
  for(const [n,faults] of [[8,{}],[8,{reverse:['frontRight','backLeft'],swap:['frontLeft','backRight']}],[16,{reverse:['backRight'],friction:{frontLeft:.3,frontRight:.3,backLeft:.75,backRight:.3}}]]){
    const s=setup(faults,{rollFree:true,more:{checks:ALL}}),r=await s.run.go();
    assert.ok(r.ok,r.text);assert.deepEqual(sweeps(s),[n]);assert.deepEqual(r.roles,truthRoles(s.truth));assert.deepEqual(r.signs,s.truth.signs);
    // Fewer pulses never make it surer, and a later run can still use what they measured.
    assert.ok(r.select.margin>=I.LIMITS.lead&&(n===16||r.select.margin<=2),String(r.select.margin));}
  // Someone knocks the robot 20° clockwise during the first move that should not turn it.
  let bump=0,reads=0;const read=I.yawReader('hub','imu',{axis:'Z',sign:1}),s=setup({},{rollFree:true,more:{checks:ALL,yaw:(...a)=>{if(reads&&!--reads)bump=-20;return read(...a)+bump;}}});
  const push=s.said.push.bind(s.said);s.said.push=t=>{if(t==='Test pulse 1 of 8.')reads=8;return push(t);};
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(sweeps(s),[8,16]);assert.deepEqual(r.signs,s.truth.signs);
});
test('replaying a move and correcting an answer keep the initial motor and sensor readings',async()=>{
  const faults={reverse:['backLeft'],swap:['frontLeft','frontRight']};
  const base=setup(faults,{rollFree:true,more:{checks:ALL}});
  assert.ok((await base.run.go()).ok);
  let replayed=false,wrong=false,retries=0,answered=0;
  const checkpoints=[];
  const s=setup(faults,{rollFree:true,answer:(q,correct)=>{
    if(!replayed){replayed=true;return 'retry';}
    if(++answered===base.asked.length){wrong=true;return 'no';}
    return correct;
  },more:{checks:ALL,retryDirections:async message=>{assert.match(message,/direction checks/);return ++retries===1;},
    onCheckComplete:(id,detail)=>checkpoints.push([id,detail])}});
  const r=await s.run.go();
  assert.ok(r.ok,r.text);assert.ok(replayed&&wrong);assert.equal(retries,1);
  assert.deepEqual(r.roles,truthRoles(s.truth));
  assert.equal(s.asked[0],s.asked[1]);
  assert.equal(s.said.filter(x=>x.includes('pulse 1 of 6')).length,1);
  assert.equal(s.said.filter(x=>x.includes('pulse 1 of 8')).length,1);
  for(const id of ['imu-still','motor-encoder','wheel-map','directions']){
    const matches=checkpoints.filter(c=>c[0]===id);
    assert.equal(matches.length,1,id);assert.equal(matches[0][1].status,'completed');
  }
  assert.ok(checkpoints.find(([id])=>id==='imu-still')[1].still.n>0);
  assert.deepEqual(checkpoints.find(([id])=>id==='directions')[1].directions.directionSources,r.evidence.translation.sources);
  const moves=checkpoints.find(([id])=>id==='sample-moves')[1];
  assert.deepEqual(moves.evidence.heading.turns,r.evidence.heading.turns);
  assert.deepEqual(moves.straight,r.straight);
});
test('the next powered check waits for the robot file, and leaving during its write stops the run',async()=>{
  let recordStarted,release;
  const writing=new Promise(resolve=>{recordStarted=resolve;}),saved=new Promise(resolve=>{release=resolve;});
  let left=false;
  const s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder'],away:()=>left,
    onCheckComplete:async id=>{assert.equal(id,'imu-still');recordStarted();await saved;},
    onWheel:()=>assert.fail('the next motor check must not start')}});
  const running=s.run.go();
  await writing;left=true;release();
  const r=await running;
  assert.equal(r.ok,false);assert.equal(r.stopped,false,r.text);assert.match(r.text,/hidden or Calibrate was left/);assert.equal(r.checkResults['imu-still'],'completed');
  assert.equal(r.checkResults['motor-encoder'],'not-run');assert.deepEqual(r.log,[]);
});
test('changed wheel connections are reviewed after motion measurements and saved only on acceptance',async()=>{
  for(const accept of [true,false]){
    let reviewed=false,saved=false;
    const s=setup({reverse:['frontRight'],swap:['frontLeft','backLeft']},{imu:{sign:-1},more:{confirmWheels:true,
      saveReusableCheck:id=>{if(id==='directions'){assert.ok(reviewed);saved=true;}},
      ask:async q=>{
        if(q.startsWith('Can you confirm')){assert.equal(s.phases.at(-1),'results');reviewed=true;return accept?'yes':'no';}
        return q.includes('this time')?'yes':'no';
      }}});
    const r=await s.run.go();assert.ok(reviewed,r.text);assert.equal(saved,accept);assert.equal(r.ok,accept);
  }
});
test('only the real layout passes its own forward move, left slide and left turn',()=>{let caught=0;
  for(const truth of CT.LAYOUTS)for(const found of CT.LAYOUTS){if(found===truth)continue;
    const fits=CT.WHEEL_CHECK.every(([m,kind,want])=>CT.wheelWent(truth,CT.wheelPattern(found,m))[kind]===want);
    if(fits)assert.deepEqual([found.at,found.f],[truth.at,truth.f],'the same wheels, the IMU aside');else caught++;}
  assert.ok(caught>0);});
// A mistaken answer can reject a candidate, but the three independent final checks must never accept a wrong layout.
for(const wrong of [0,1,2,3,4,5])for(const [what,faults,imu] of [['swapped wheels',{reverse:['backLeft'],swap:['frontLeft','frontRight']},{}],['correct names',{reverse:[]},{}],['upside-down hub',{reverse:[]},{sign:-1}]]){
  test(`one mistaken yes/no answer ${wrong+1} (${what}) keeps incorrect wheel mappings out`,async()=>{let n=0;
    const s=setup(faults,{rollFree:true,imu,more:{checks:ALL},answer:(_,a)=>n++===wrong?(a==='yes'?'no':'yes'):a});
    const r=await s.run.go();
    if(r.ok)assert.deepEqual(r.roles,truthRoles(s.truth));
    else {assert.equal(r.wheelMap,undefined);assert.equal(r.retryPhase,'corners');}
  });
}
test('the wheel finder needs the drive encoders: with none it says so and moves nothing more',async()=>{
  const s=setup({reverse:[]},{rollFree:true,more:{checks:ALL,noEncoders:true,inPerTick:NaN}});const values=s.robot.values;
  s.robot.values=()=>{const v=values();for(const k of Object.keys(v))if(/^m:.*:pos$/.test(k))v[k]=null;return v;};
  const r=await s.run.go();assert.equal(r.ok,false);assert.match(r.text,/all four drive encoders/);assert.equal(r.checkResults['wheel-map'],'failed');});
test('a whole run stays on a 2 × 2 block of tiles, started in its middle',async()=>{
  // Setup's default robot is 18 in square with 312 rpm motors on 104 mm wheels: from the middle of the 48 in block it has
  // (48 − 18) / 2 − 3 = 12 in each way. The simulated robot is about that fast (60 in/s flat out).
  const s=setup({reverse:[]}),p0=s.robot.pose(),step=s.robot.step;let most=0;
  s.robot.step=dt=>{step(dt);const p=s.robot.pose();most=Math.max(most,Math.abs(p.x-p0.x),Math.abs(p.y-p0.y));};
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.ok(r.motion.forward.every(x=>x.speed>0),'X and Y still measured');
  assert.ok(most<=12,`the robot went ${most.toFixed(1)} in from where it started`);});

test('an encoder on another motor’s port stops the checks and names both',async()=>{
  const s=setup({reverse:[]});const values=s.robot.values;s.robot.values=()=>{const v=values();const a=v['m:lf:pos'];v['m:lf:pos']=v['m:rb:pos'];v['m:rb:pos']=a;return v;};
  const r=await s.run.go();assert.equal(r.ok,false);assert.match(r.text,/Torque powered the front left motor \(lf\) and saw counts on the port of rb\./);assert.deepEqual(r.faults.map(f=>f.part),['lf','rb']);assert.equal(r.recoverable,true);assert.equal(r.evidence.encoders.rf.status,'observed');assert.deepEqual(r.phases,['checks','wheels']);});

test('the hub on its side in the robot, Setup says flat: the turns are read on the axis that turned',async()=>{
  const s=setup({reverse:[]},{imu:{axis:'Y',sign:1}});const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(r.axis,'Y');assert.equal(r.hub.agree,false);assert.match(r.hub.text,/USB ports face Top/);});

test('the Debug pop-up names the part, what is wrong, and to check it by hand first',()=>{
  const D=require('../ui/debug-prompt.js'),w=D.words({part:'rb',kind:'motor',fault:'It did not turn even at 85 %.',check:'Check its power cable.'});
  assert.equal(w.title,'Check the motor rb');assert.deepEqual(w.lines,['It did not turn even at 85 %.','Check its power cable. Then run it by itself in Setup → Debug to see that it works.']);
  assert.equal(D.words({part:'imu',kind:'sensor'}).title,'Check the sensor imu');});

test('a robot with no drive encoders (a MotionModule): every check from the IMU alone, the turn tuned from it, and no X and Y speed',async()=>{
  const s=setup({reverse:['frontRight']},{more:{noEncoders:true,inPerTick:NaN}}),said=s.said;const values=s.robot.values;
  s.robot.values=()=>{const v=values();for(const k of Object.keys(v))if(/^m:.*:pos$/.test(k))v[k]=null;return v;};
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(r.signs.rf,s.truth.signs.rf,'the reversed motor is found');
  assert.ok(r.turn.best,`turn tuned from the IMU: ${JSON.stringify(r.turn)}`);assert.deepEqual([r.motion.forward,r.motion.strafe],[[],[]]);
  assert.ok(said.includes('This robot has no drive encoders, so Torque cannot measure its X and Y speed.'));assert.ok(!said.some(t=>/encoder\.$/.test(t)&&/^Checking/.test(t)),'no encoder check is said');});

test('optional drive feedback and a configured silent pod preserve the motor and heading diagnostics',async()=>{
  const s=setup({reverse:[]},{more:{encoderRoles:{lf:'drive',rf:'pod'}}}),values=s.robot.values;
  s.robot.values=()=>({...values(),'m:rf:pos':0,'m:lb:pos':0,'m:rb:pos':0});
  const r=await s.run.go();
  assert.ok(r.ok,r.text);
  assert.equal(r.evidence.encoders.lf.status,'observed');
  assert.deepEqual(r.evidence.encoders.rf,{role:'pod',status:'no-counts'});
  assert.equal(r.evidence.encoders.lb.status,'unavailable');
  assert.equal(r.evidence.wheels.backLeft.movedBy,'yaw');
  assert.ok(r.evidence.heading.turns.clockwise.every(x=>x<0));
  assert.deepEqual(r.evidence.translation,{forward:'confirmed',left:'confirmed',sources:{forward:'driver',left:'driver'},wheelCorners:'configured',endpoint:null});
  assert.equal(r.evidence.scoring,'unknown');
  assert.deepEqual(r.motion.forward,[]);
  assert.deepEqual(r.motion.strafe,[]);
});

test('drive reference uses one bounded hub pulse and rejects interruption before accepting samples',async()=>{
  // late: over Wi-Fi the hub's readings and its answer come in bursts up to a second late; the hub times the pulse itself.
  // out-of-order: one frame a little older than the last arrives late (skipped, the run goes on); restarted: time jumps far back.
  // stale-older-imu: every reading stops, the IMU's a little older than its frame, as on a robot: the link is named, not the IMU.
  // paused: with nothing moving, readings stop for 0.8 s just before the pulse (Wi-Fi, or a check being saved): it waits for them.
  // paused-after: the same 0.8 s just after it, while the robot settles.
  for(const scenario of ['complete','late','out-of-order','paused','stale','stale-older-imu','paused-after','replayed','restarted','disconnected','cancelled','current-cut','old-hub']){
    const sent=[],encoder=[0,0,0,0];
    let listener=null,pulse=null,linked=true,frameTime=0;
    const values=()=>({...Object.fromEntries(NAMES.map((n,i)=>[`m:${n}:pos`,encoder[i]])),'i:imu:yaw':0,'i:imu:age':scenario==='stale-older-imu'?100:0});
    const clock=clockOf(dt=>{
      frameTime+=dt;
      if(scenario==='paused-after'&&pulse?.done&&clock.now()-(pulse.doneAt??=clock.now())>.05&&clock.now()-pulse.doneAt<.85)return;
      if(scenario==='paused'&&!pulse&&Math.abs(clock.now()-I.LIMITS.stillS)<.4)return;
      if(pulse&&clock.now()-pulse.at<=.1)pulse.frameStamp=frameTime*1000;
      if(pulse&&clock.now()-pulse.at>.1){
        if(scenario.startsWith('stale'))return;
        if(scenario==='late'&&clock.now()-pulse.at<1.2)return;
        if(scenario==='replayed'){listener?.({t:pulse.frameStamp},values());return;}
        if(scenario==='out-of-order'&&!pulse.reordered){pulse.reordered=true;listener?.({t:frameTime*1000-60},values());}
        if(scenario==='restarted'){listener?.({t:5},values());return;}
        if(scenario==='disconnected'){linked=false;return;}
        if(scenario==='cancelled')run.stop();
        if(scenario==='current-cut')listener?.({t:frameTime*1000},{...values(),'m:lf:cut':1});
      }
      if(pulse&&!pulse.done){
        if(clock.now()-pulse.at>=(scenario==='late'?1.2:.49))pulse.done=true;
        for(let i=0;i<4;i++)encoder[i]+=2;
        pulse.samples.push([clock.now()-pulse.at,...encoder]);
      }
      listener?.({t:frameTime*1000,cp:pulse},values());
    });
    const link={running:()=>linked,values,send(line){
      sent.push(line);
      if(line.startsWith('A\t'))pulse={id:Number(line.split('\t')[1]),at:clock.now(),frameStamp:undefined,done:false,samples:[]};
      return linked;
    }};
    const run=I.createRun({general:true,boundedPulse:true,link,listen:fn=>{listener=fn;return ()=>{listener=null;};},clock,
      names:NAMES,imuName:'imu',imuKind:'hub',pulseMax:scenario==='old-hub'?.85:1,yaw:I.yawReader('hub','imu')});
    const r=await run.sample([1,1,1,1],.5,scenario==='old-hub'?.9:.25);
    if(scenario==='old-hub'){assert.equal(r.ok,false);assert.match(r.text,/current Torque Debug/);assert.ok(sent.every(s=>s==='X'));continue;}
    assert.equal(r.ok,['complete','late','out-of-order','paused','paused-after'].includes(scenario),scenario+': '+r.text);
    assert.equal(sent.filter(s=>s.startsWith('A\t')).length,1);
    assert.match(sent[0],/^A\t\d+\t500\timu:imu\tlf\t0\.250/);
    assert.ok(sent.slice(1).every(s=>s==='X'));
    assert.equal(listener,null);
    if(r.ok){assert.equal(r.ran,.5);assert.ok(r.e1.every((x,i)=>x>r.e0[i]));assert.ok(r.trace.length>4);}
    else{
      assert.equal(r.stopped,scenario==='cancelled','only a person’s Stop is canceled; a hub or link problem is a failure');
      if(scenario==='restarted')assert.match(r.text,/restarted/);
      if(scenario==='current-cut')assert.match(r.text,/cut power to lf/);
      if(scenario.startsWith('stale')||scenario==='replayed')assert.match(r.text,/live readings from Torque Debug stopped. Check that Setup → Connect shows the robot connected/);
    }
  }
});

test('selected chassis checks leave independent probes and unselected results out',async()=>{
  const lines=[];
  const only=setup({reverse:[]},{more:{checks:['imu-still'],link:{send:l=>lines.push(l),values:()=>({'i:imu:yaw':0}),running:()=>true},
    motorsOn(){assert.fail('a passive IMU check must not check motor current');}}});
  const still=await only.run.go();assert.equal(still.ok,true,still.text);
  assert.deepEqual(still.checks,['imu-still']);assert.equal(still.partial,true);
  assert.equal(still.checkResults['imu-still'],'completed');assert.equal(still.checkResults['motor-encoder'],'skipped');
  assert.deepEqual(lines,[]);assert.deepEqual(only.phases,['checks','results']);
  assert.equal(still.evidence.heading.still.rate,0);

  const m=setup({reverse:[]},{more:{checks:['motor-encoder']}});
  const motors=await m.run.go();assert.equal(motors.ok,true,motors.text);
  assert.equal(motors.checkResults['imu-still'],'skipped');assert.deepEqual(m.phases,['wheels','results']);
  assert.equal(motors.evidence.heading.still,null);
  assert.equal(motors.checkResults['motor-encoder'],'completed');assert.equal(motors.evidence.encoders.lf.status,'observed');
  assert.equal(motors.evidence.wheels,undefined);assert.deepEqual(m.asked,[]);
  assert.equal(m.said.some(s=>s.includes('of 16')),false);
  const noHeading=setup({}, {more:{checks:['motor-encoder'],yaw:()=>null,
    motorsOn(){assert.fail('motion needs a steady heading even when the IMU report is deselected');}}});
  const failed=await noHeading.run.go();assert.equal(failed.ok,false);
  assert.equal(failed.checkResults['motor-encoder'],'failed');assert.equal(failed.checkResults['imu-still'],'skipped');

  const d=setup({reverse:[]},{more:{checks:['encoder-speed','directions','motor-encoder','imu-still'],
    tuneTurn(){assert.fail('the turn check was deselected');}}});
  const speed=await d.run.go();assert.equal(speed.ok,true,speed.text);
  assert.equal(speed.checkResults['encoder-speed'],'completed');assert.equal(speed.checkResults.turn,'skipped');
  assert.equal(speed.evidence.heading.tuned,undefined);assert.equal(speed.turn,undefined);
  assert.deepEqual(d.phases,['checks','wheels','hub','xy','results']);
  assert.equal(d.asked.length,2);

  // Turn tuning that stopped short (the hub's issue) keeps the power it landed, says where, and the run moves on to the next check.
  const best={power:.95,slowFrom:80,brake:.0015,worst:1,ok:true},issue='Turn tuning missed at 100% twice, so Torque kept 95%.';
  const short=setup({reverse:[]},{more:{checks:['encoder-speed','turn','directions','motor-encoder','imu-still'],
    tuneTurn:()=>({done:Promise.resolve({mode:'standard',tolerance:2,rounds:[best],best,issue}),stop(){}})}});
  const kept=await short.run.go();assert.equal(kept.ok,true,kept.text);
  assert.equal(kept.checkResults.turn,'incomplete','the check says it stopped short');assert.equal(kept.checkResults['encoder-speed'],'completed','and the run went on');
});

test('invalid selected dependencies do not acquire or send motor commands',async()=>{
  const lines=[];
  const s=setup({}, {more:{checks:['turn'],link:{send:l=>lines.push(l),running:()=>true,values:()=>({'i:imu:yaw':0})}}});
  const result=await s.run.go();
  assert.equal(result.ok,false);assert.match(result.text,/Drive directions and IMU orientation/);
  assert.deepEqual(lines,[]);
});

test('later chassis checks use the robot’s measured motors and confirmed directions',async()=>{
  const saved={},faults={reverse:['frontRight'],swap:['frontLeft','backLeft']};
  const motor=setup(faults,{more:{checks:['motor-encoder'],saveReusableCheck:(id,record)=>{saved[id]=record;}}});
  assert.ok((await motor.run.go()).ok);
  assert.ok(I.validReusableCheck('motor-encoder',saved['motor-encoder'],NAMES));
  const directions=setup(faults,{more:{checks:['directions'],reused:saved,saveReusableCheck:(id,record)=>{saved[id]=record;}}});
  const mapped=await directions.run.go();assert.ok(mapped.ok,mapped.text);
  assert.deepEqual(directions.phases,['hub','results']);
  assert.equal(mapped.checkResults['motor-encoder'],'reused');
  assert.ok(I.validReusableCheck('directions',saved.directions,NAMES));

  const currents=[];
  const later=setup(faults,{more:{checks:['sample-moves','encoder-speed'],reused:JSON.parse(JSON.stringify(saved)),
    motorsOn:async names=>{currents.push([...names]);return {ok:true};},
    saveReusableCheck:()=>assert.fail('reusing readings must not renew them')}});
  const result=await later.run.go();
  assert.ok(result.ok,result.text);
  assert.deepEqual(currents,[NAMES]);
  assert.deepEqual(later.phases,['moves','xy','results']);
  assert.deepEqual(later.asked,[]);
  assert.deepEqual(result.roles,mapped.roles);
  assert.deepEqual(result.signs,mapped.signs);
  assert.equal(result.checkResults.directions,'reused');
  assert.equal(result.checkResults['sample-moves'],'completed');
  assert.equal(result.checkResults['encoder-speed'],'completed');
  assert.equal(result.straight.length,4);

  const motorAgain=setup(faults,{more:{checks:['motor-encoder','sample-moves'],reused:saved}});
  const updated=await motorAgain.run.go();assert.ok(updated.ok,updated.text);
  assert.deepEqual(motorAgain.phases,['wheels','moves','results']);
  assert.equal(updated.checkResults.directions,'reused');
  assert.deepEqual(motorAgain.asked,[]);

  // The prerequisite run for a floor diagnostic still checks the motors with live current.
  // A fresh measurement that invalidates the saved mapping must end before the floor test.
  for(const valid of [true,false]){
    let refreshed=false;
    const preflight=setup(faults,{more:{checks:['imu-still','motor-encoder'],reused:{directions:saved.directions},
      saveReusableCheck:id=>{assert.equal(id,'motor-encoder');refreshed=true;},
      stillReusable:id=>{assert.equal(id,'directions');assert.ok(refreshed);return valid;}}});
    const ready=await preflight.run.go();
    assert.equal(ready.ok,valid,ready.text);assert.ok(refreshed);
    assert.equal(ready.checkResults['motor-encoder'],'completed');
    assert.ok(!preflight.phases.includes('hub'));
    assert.ok(!preflight.said.some(line=>/of 16/.test(line)));
    if(valid){assert.equal(ready.checkResults.directions,'reused');assert.deepEqual(ready.roles,mapped.roles);}
    else{assert.equal(ready.checkResults.directions,'failed');assert.match(ready.text,/saved drive directions changed/);}
  }

  const failed=setup(faults,{more:{checks:['turn'],reused:saved,
    motorsOn:async()=>({ok:false,text:'A drive motor draws no current.',off:['lf']}),
    clearReusableCheck:id=>assert.equal(id,'motor-encoder'),
    tuneTurn:()=>assert.fail('a saved result cannot bypass a failed motor presence check')}});
  assert.match((await failed.run.go()).text,/no current/);
  assert.deepEqual(failed.phases,[]);

  for(const corrupt of [
    c=>{c.directions.names[0]='anotherMotor';},
    c=>{c.directions.signs[1]=0;},
    c=>{c.directions.turns.cw=[0,0];},
    c=>{delete c['motor-encoder'].motors.lf.current;},
    c=>{c['motor-encoder'].motors.lf.current.during=[0,0];},
    c=>{c['motor-encoder'].motors.lf.encoderTicks=0;},
    c=>{c['motor-encoder'].motors.lf.breakaway=0.99;},
    c=>{c['motor-encoder'].encoders.lf.sign=0;},
    c=>{c['motor-encoder'].encoders.anotherWheel=c['motor-encoder'].encoders.lf;}
  ]){
    const copy=structuredClone(saved);corrupt(copy);
    const sends=[],stale=setup(faults,{more:{checks:['turn'],reused:copy,
      link:{send:l=>sends.push(l),running:()=>true,values:()=>({})}}});
    const refusal=await stale.run.go();assert.equal(refusal.ok,false);assert.match(refusal.text,/required/i);
    assert.deepEqual(sends,[]);
  }
});

test('saved directions keep their physical heading sign when Setup adopts the measured orientation',async()=>{
  const reused={},faults={reverse:['frontRight']},imu={sign:-1};
  const first=setup(faults,{imu,more:{checks:['motor-encoder','directions'],
    saveReusableCheck:(id,record)=>{reused[id]=record;}}});
  const original=await first.run.go();assert.ok(original.ok,original.text);
  assert.equal(original.imuFlipped,true);
  assert.equal(reused.directions.headingSign,-1);
  const later=setup(faults,{imu,setupUp:{axis:'Z',sign:-1},more:{
    checks:['sample-moves'],reused,headingSignFor:()=>-1}});
  const result=await later.run.go();assert.ok(result.ok,result.text);
  assert.equal(result.imuFlipped,false);
  assert.deepEqual(result.signs,original.signs);
  assert.equal(result.checkResults['sample-moves'],'completed');
  assert.deepEqual(later.asked,[]);
});

test('a heading that stands still while the wheels turn fails the directions check on the IMU, not the battery',async()=>{
  const s=setup({},{imu:{reads:0,drift:0}});const r=await s.run.go();
  assert.equal(r.ok,false);assert.match(r.text,/^The wheels turned in the test pulses, but the IMU’s heading did not change\. .* Chassis settings were kept\.$/);
  assert.deepEqual(r.faults.map(f=>f.part),['imu']);});

test('a checkpoint that cannot be saved ends the run before powered checks',async()=>{
  const recorded=[];
  const s=setup({},{more:{checks:['imu-still','motor-encoder'],onCheckComplete:id=>{recorded.push(id);return false;}}});
  const result=await s.run.go();
  assert.deepEqual(recorded,['imu-still']);
  assert.equal(result.ok,false);assert.equal(result.stopped,false);
  assert.match(result.text,/could not save this check/);
  assert.equal(result.checkResults['motor-encoder'],'not-run');
});
test('tight back wheels that carry the robot on the floor are stiff wheels with their own power floor, never a wiring fault',async()=>{
  const s=setup({friction:{backLeft:.55,backRight:.55}},{rollFree:true,more:{checks:['imu-still','motor-encoder']}});
  const r=await s.run.go();
  assert.equal(r.checkResults['motor-encoder'],'completed',r.text);
  assert.ok(!(r.faults||[]).length,JSON.stringify(r.faults));
  const back=['lb','rb'].map(n=>r.motors?.[n]||{}),front=['lf','rf'].map(n=>r.motors?.[n]||{});
  for(const m of back)assert.ok(m.breakaway>front[0].breakaway&&m.stiff,JSON.stringify(m));
});
test('Run All on a healthy robot with a known hub mounting passes every check without asking anyone to watch',async()=>{
  for(const mount of [{a:'up',b:'forward'},{a:'up',b:'backward'}])
  // The website's simulated Starter Mecanum: its back right motor wired the other way round (SIM_DEFAULT), the IMU a little off.
  for(const [rollFree,reverse] of [[true,[]],[false,[]],[true,['backRight']]]){
    const s=setup({reverse},{imu:{mount,reads:.97,drift:.2,noise:.05},rollFree,sensing:{mount},more:{checks:ALL,automaticOnly:true,beforeObservation:()=>assert.fail('asked the observer')}});
    const r=await s.run.go();assert.ok(r.ok,`${mount.b} rollFree ${rollFree} reverse ${reverse}: ${r.text}`);assert.deepEqual(s.asked,[]);
  }
});
test('on the simulated robot a page too busy to step it on time never stops a pulse for a link it does not have',async()=>{
  const s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder']}});
  const robot=s.robot;
  // The busy page: one frame comes, then none for the whole pulse, as when the simulator is stepped late.
  const run=I.createRun({general:true,sim:true,link:{send:l=>robot.send(l),running:()=>true,values:()=>robot.values()},clock:clockOf(dt=>{robot.step(dt);}),
    listen:fn=>{fn({t:0},robot.values());return ()=>{};},names:NAMES,imuName:'imu',imuKind:'hub',yaw:I.yawReader('hub','imu')});
  const r=await run.sample([1,1,1,1],.3,.25);
  assert.ok(r.ok,r.text);
});
test('a watchdog cut during a trimmed line on an older Hub never replays the pulse',async()=>{
  const sent=[],values={'i:imu:yaw':0};
  let time=0,listener,cp;
  const link={running:()=>true,values:()=>values,send(command){
    sent.push(command);
    if(command.startsWith('A\t'))cp={id:+command.split('\t')[1],done:true,problem:'Torque Debug disconnected.',
      samples:[[0,0,0,0,0],[.02,5,5,5,5]]};
    return true;
  }};
  const clock={now:()=>time,wait:async ms=>{time+=ms/1000;listener({t:time*1000,cp},values);}};
  const run=I.createRun({general:true,boundedPulse:true,link,clock,names:NAMES,imuName:'imu',imuKind:'hub',
    yaw:I.yawReader('hub','imu'),listen:fn=>{listener=fn;return ()=>{listener=null;};}});
  const result=await run.sample([1,1,1,1],.3,[.2,.21,.22,.23]);
  assert.equal(result.ok,false);assert.match(result.text,/Torque Debug disconnected/);
  assert.equal(sent.filter(c=>c.startsWith('A\t')).length,1);
  assert.equal(sent.at(-1),'X');assert.equal(listener,null);
});
test('a pulse waits for a robot still rocking from the move before it, and one that never settles gets no power',async()=>{
  // On the real robot (2026-12-23) Drive power response failed twice at 40% this way with nobody touching it.
  for(const [settles,sent] of [[1.5,true],[1e9,false]]){
    const s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder']}}),robot=s.robot;let t=0,powered=false;
    const sway=()=>t<settles?6*Math.sin(t*5):0,values=()=>{const v=robot.values();return {...v,'i:imu:yaw':v['i:imu:yaw']+sway()};};
    const run=I.createRun({general:true,sim:true,link:{send:l=>{if(/^M\t/.test(l)&&+l.split('\t')[2])powered=true;return robot.send(l);},running:()=>true,values},clock:clockOf(dt=>{t+=dt;robot.step(dt);}),
      listen:fn=>{fn({t:0},values());return ()=>{};},names:NAMES,imuName:'imu',imuKind:'hub',yaw:I.yawReader('hub','imu')});
    const r=await run.sample([1,1,1,1],.3,.25);
    assert.equal(r.ok,sent,r.text);assert.equal(powered,sent);if(!sent)assert.match(r.text,/steady heading/);
  }
});

// ---- the retry rule (DeckChassisTeleop.powerWalk) in every run of this page that tries powers or makes a move again
test('the shared walk: a search ends at its first landing, too little power is no miss, and a power by itself is made twice at most',async()=>{
  const go=async(powers,script,options)=>{const order=[],left=Object.fromEntries(Object.entries(script).map(([p,l])=>[p,[...l]]));
    const w=await T.walkPowers(powers,async(p,label)=>{order.push(p+label);const l=left[p];return l.length>1?l.shift():l[0];},options);return {order,kept:w.kept,issue:w.issue,words:w.words('Drive forward')};};
  assert.deepEqual(await go([.2,.3,1],{.2:[null],.3:[true],1:[true]},{enough:0}),{order:['0.2','0.3'],kept:1,issue:-1,words:''});
  assert.deepEqual((await go([.2,.5,1],{.2:[null],.5:[null],1:[false,true,true]},{enough:0})).order,['0.2','0.5','1','1 again','1 once more'],'the top, landed on its second try, once more');
  assert.equal((await go([.2,1],{.2:[null],1:[false,true,false]},{enough:0})).kept,-1);
  assert.deepEqual(await go([.35],{.35:[false,true]}),{order:['0.35','0.35 again'],kept:0,issue:-1,words:''});
  assert.equal((await go([.35],{.35:[false]})).words,'Drive forward missed at 35% twice.');
  assert.deepEqual(await go([.3,.4,.5],{.3:[true],.4:[true,false,false],.5:[false]}),{order:['0.3','0.4','0.5','0.4 checked again','0.4 checked again'],kept:0,issue:2,
    words:'Drive forward missed at 50%, and 40%, which had landed, missed twice when tried again, so Torque stopped there and kept 30%.'});
  assert.deepEqual((await go([.3,.4],{.3:[undefined]})).order,['0.3'],'a stopped run tries nothing more');});

// X and Y at 30 % and 45 %: whether each try's speed comes through is scripted, by the words on the screen.
async function speeds(script){const tries=[];let s=null;
  s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder','directions','encoder-speed'],tune:{...CT,motionOf:(...a)=>{const line=s.said.findLast(x=>/to measure its speed|again first\.$/.test(x)),[,move,at]=line.match(/^(.*) at (\d+)% to/)||line.match(/^(.*) missed at \d+%\. Checking (\d+)%/),key=`${move} ${at}`;tries.push(key);
    const l=script[key]||[true];return (l.length>1?l.shift():l[0])?CT.motionOf(...a):{speed:NaN,accel:NaN,each:[]};}}}});
  const r=await s.run.go();return {r,said:s.said,forward:tries.filter(x=>/forward/.test(x)).map(x=>+x.slice(-2)),slide:tries.filter(x=>/Slide/.test(x)).map(x=>+x.slice(-2))};}
test('a verified 20% measurement survives a 25% miss and no higher power is commanded',async()=>{
  const powers=[.2,.25,.3],attempts=[];
  const walk=await T.walkPowers(powers,async power=>{attempts.push(power);return power===.2;},{keepVerified:true});
  assert.deepEqual(attempts,[.2,.25]);
  assert.deepEqual(walk.good,[true,false,false]);
  assert.equal(powers[walk.kept],.2);
  assert.equal(powers[walk.issue],.25);
  assert.equal(walk.words('Drive forward'),'Drive forward missed at 25%, so Torque kept 20%.');
});

test('X and Y speed keeps the verified speed immediately on a higher miss and still runs the slide',async()=>{
  const {r,forward,slide}=await speeds({'Drive forward 45':[false,true]});
  assert.ok(r.ok,r.text);assert.deepEqual(forward,[30,45]);assert.deepEqual(slide,[30,45]);
  assert.equal(r.checkResults['encoder-speed'],'completed','it passed at 30%');
  assert.deepEqual(CT.higher({id:'xy',run:r}),{kept:.3,next:.45});
  assert.equal(r.motion.issue,'Drive forward missed at 45%, so Torque kept 30%.');
  assert.deepEqual(r.motion.forward.map(x=>x.power),[.3]);assert.deepEqual(r.motion.strafe.map(x=>x.power),[.3,.45]);
  // The lower speed missing twice does not hide the higher one: it is measured, kept, and the lower miss is named.
  const low=await speeds({'Drive forward 30':[false]});assert.deepEqual(low.forward,[30,30,45]);assert.deepEqual(low.r.motion.forward.map(x=>x.power),[.45]);
  assert.equal(low.r.motion.issue,'Drive forward missed at 30% twice, so Torque kept 45%.');assert.equal(low.r.checkResults['encoder-speed'],'incomplete');
});

// The heading reads 80° off for a moment while Drive forward at 30 % runs, on the first `bad` tries; or (spin) the wheels spin the robot faster and faster.
async function jumps(bad,spin=false){let tries=0,on=false,skew=0,since=0,rate=0,seen=0,s=null;
  const wrap=read=>(v,t)=>{const y=read(v,t),line=s?.said.at(-1)||'',driving=/^Drive forward at 30% to measure/.test(line)&&['lf','rf','lb','rb'].some(n=>v['m:'+n+':power']);
    if(driving&&!on){on=true;since=seen=t;tries++;}else if(!driving&&!/^Drive forward at 30%/.test(line))on=false;
    if(on&&tries<=bad){if(!spin&&t-since>.1)skew=80;if(spin){rate=driving?Math.min(400,rate+1200*(t-seen)):Math.max(0,rate-1200*(t-seen));skew+=rate*(t-seen);}seen=t;}if(!spin&&(!driving||t-since>.3))skew=0;return y===null?null:y+skew;};
  s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder','directions','encoder-speed'],yaw:wrap(I.yawReader('hub','imu',{axis:'Z',sign:1})),yawFor:()=>wrap(I.yawReader('hub','imu',{axis:'Z',sign:1}))}});
  return {r:await s.run.go(),said:s.said};}
test('X and Y speed: a stop for turning too fast is tried again when the robot did not really turn, and a real spin ends the run',async()=>{
  const once=await jumps(1);assert.ok(once.r.ok,once.r.text);assert.equal(once.r.log.filter(x=>x.falseSpin!==undefined||x.kicked).length,1,'it did stop');
  assert.equal(once.r.checkResults['encoder-speed'],'completed');assert.deepEqual(once.r.motion.forward.map(x=>x.power),[.3,.45]);
  const real=await jumps(9,true);assert.equal(real.r.ok,false);assert.match(real.r.text,/turned faster than 200° a second/);assert.equal(real.r.checkResults['encoder-speed'],'failed');
  assert.ok(real.r.motors.lf&&Array.isArray(real.r.notes),'what the wheels showed stays with a run that ends early');});

// The speed moves by where the robot's middle is, in inches from where that check began.
async function speedPath(kick=0,by=20,late=0,on45=true,dir=1){let on=false,since=0,home=null,far=0,last=null,kicked=0,s=null,was=false;const read=I.yawReader('hub','imu',{axis:'Z',sign:1});
  // The robot's own clock on each heading, and a kick: the robot is turned by `by` degrees at once, `late` seconds into each of the first `kick` moves forward (dir 1) or back (-1) at 45%, or at 30%.
  const yaw=(v,t)=>{v['i:imu:attitudeTime']=t;const y=read(v,t);if(y===null)return y;const go=(on45?/^Drive forward at 45%/:/^Drive forward at 30%/).test(s?.said.at(-1)||'')&&NAMES.every(n=>v['m:'+n+':power']*dir>0);
    if(go&&!was)since=t;if(go&&since!==null&&t-since>=late&&kicked<kick){since=null;kicked++;const p=s.robot.pose();s.robot.place({...p,heading:p.heading+by*(kicked%2?1:-1)});}was=go;return y;};
  s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder','directions','sample-moves','encoder-speed'],onCheckComplete:id=>{if(id==='sample-moves'){on=true;home=s.robot.pose();}if(id==='encoder-speed')on=false;},...(kick?{yaw,yawFor:()=>yaw}:{})}});
  const step=s.robot.step.bind(s.robot);s.robot.step=dt=>{step(dt);if(on){last=s.robot.pose();far=Math.max(far,Math.hypot(last.x-home.x,last.y-home.y));}};
  const r=await s.run.go();return {r,far,left:Math.hypot(last.x-home.x,last.y-home.y),said:s.said};}
test('the speed moves run through the middle: never far from where they began, and back there at the end',async()=>{
  const {r,far,left}=await speedPath();assert.ok(r.ok,r.text);assert.equal(r.checkResults['encoder-speed'],'completed');assert.equal(r.motion.issue,undefined);
  assert.ok(far<8,`went ${far.toFixed(1)} in from where it began`);assert.ok(left<1.5,`ended ${left.toFixed(1)} in away`);});
test('a kick during the higher speed move keeps only the earlier speed and reports the bump',async()=>{
  const once=await speedPath(1);assert.ok(once.r.ok,once.r.text);assert.equal(once.r.log.filter(x=>x.bumped&&x.move).length,1);assert.match(once.r.motion.issue,/missed at 45%.*kept 30%.*bumped/);assert.deepEqual(once.r.motion.forward.map(x=>x.power),[.3]);
  const hard=await speedPath(1,70);assert.ok(hard.r.ok,hard.r.text);assert.equal(hard.r.log.filter(x=>x.kicked).length,1,'the fast spin was stopped');assert.match(hard.r.motion.issue,/kept 30%/);
  // Kicked part of the way out: it comes back before moving to the other axis.
  for(const by of [70,140])for(const late of [.05,.1,.15,.2,.25])for(const n of [1,2]){const k=await speedPath(n,by,late);assert.ok(k.r.ok,k.r.text);assert.ok(k.far<(by>90?11.5:9),`kicked ${n} times, ${late} s in: went ${k.far.toFixed(1)} in`);assert.ok(k.left<6,`ended ${k.left.toFixed(1)} in away`);}
  // Kicked on a way back, which measures nothing: the very first one (30%), and the one after a measured move (45%).
  for(const on45 of [false,true]){const k=await speedPath(1,70,.15,on45,-1);assert.ok(k.r.ok,k.r.text);assert.ok(k.r.log.some(x=>x.kicked),'it was kicked');assert.ok(k.far<7.5,`kicked on the way back at ${on45?45:30}%: went ${k.far.toFixed(1)} in`);}
  const always=await speedPath(9);assert.ok(always.r.ok,always.r.text);assert.match(always.r.motion.issue,/missed at 45%.*ran into something or was bumped/);});
test('a kick is told from a robot its own wheels spin up, however often the readings come and also when one is repeated',()=>{
  // The turn rate at each moment -> readings every dt seconds for 0.8 s, the newest one sent twice (again).
  const read=(rate,dt,again)=>{const R=[];let yaw=0;for(let k=0,n=0;n<=800;n++){if(n>=k*dt*1000-1e-6){R.push({at:n/1000,yaw});k++;}yaw+=rate(n/1000)/1000;}return again?[...R,{...R.at(-1)}]:R;};
  const spin=t=>Math.min(300,1000*t),kick=t=>t>.7&&t<.75?1200:0;
  for(const dt of [.01,.02,.028,.03,.04,.05])for(const again of [false,true])for(let cut=0;cut<6;cut++){
    const upTo=(rate)=>{const R=read(rate,dt,false);R.length-=cut;return again?[...R,{...R.at(-1)}]:R;};
    const own=I.joltOf(upTo(spin));assert.ok(own<100,`its own wheels, every ${dt} s: ${own}`);
    if(!cut){const hit=I.joltOf(upTo(kick));assert.ok(hit>I.LIMITS.jolt,`a kick, every ${dt} s: ${hit}`);}}
  assert.equal(I.joltOf([]),0);assert.equal(I.joltOf([{at:NaN,yaw:0},{yaw:90},{at:1,yaw:0}]),0,'no clock of the robot: no judgement');});
test('a move that something stopped is told from one that only speeds up, slips a little or has a stuck wheel',()=>{
  const trace=speeds=>{const pos=[0,0,0,0];return [{t:0,pos:[...pos]},...speeds.map((v,i)=>{v=[].concat(v);for(let j=0;j<4;j++)pos[j]+=(v[j]??v[0])*20;return {t:(i+1)*.02,pos:[...pos]};})];};
  const up=[.2,.4,.6,.8,.9,1,1,1,1,1,1,1];
  assert.equal(CT.ranInto(trace(up)),false);assert.equal(CT.ranInto(trace(up.map((v,i)=>i>8?v*.75:v))),false,'a little slip');
  assert.equal(CT.ranInto(trace(up.map((v,i)=>[v,v,v,i>5?0:v]))),false,'one wheel locks');assert.equal(CT.ranInto(trace(up.map((v,i)=>i>7?.1:v))),true,'a wall');assert.equal(CT.ranInto([]),false);});

// The four moves with the accelerometer reading the slides backwards for the first `bad` rounds. sent: the signs of every
// motor, tick by tick, from the moment the sample moves' row is saved.
async function fourMoves(bad){const mount={a:'up',b:'backward'},faults={reverse:[]},reused={},cleared=[],rows={},sent=[],tick={};let done=false;
  const base=setup(faults,{imu:{mount},sensing:{mount:null},more:{saveReusableCheck:(id,record)=>{reused[id]=record;}}});assert.ok((await base.run.go()).ok);
  let sliding=false,round=0;const read=A.accelerationReader('imu',null);
  const s=setup(faults,{imu:{mount},sensing:{mount:null},more:{checks:['sample-moves','turn','encoder-speed'],reused,clearReusableCheck:id=>cleared.push(id),onCheckComplete:(id,x)=>{rows[id]=x;done||=id==='sample-moves';},
    onMove:id=>{if(id==='forward')round++;sliding=id==='left'||id==='right';},acceleration:(v,axis)=>{const x=read(v,axis);return round<=bad&&sliding&&x?.raw?{...x,raw:[-x.raw[0],-x.raw[1],x.raw[2]]}:x;}}});
  const send=s.robot.send;s.robot.send=line=>{const [c,n,p]=String(line).split('\t');if(done&&c==='M'){tick[n]=Math.sign(+p);if(n==='rb')sent.push(NAMES.map(m=>tick[m]));}return send(line);};
  return {r:await s.run.go(),rounds:round,cleared,rows,phases:s.phases,sent,said:s.said};}
test('the four moves: one bad round is made again; two name where they stopped, turn tuning still runs, X and Y does not, and no direction is kept',async()=>{
  const once=await fourMoves(1);assert.ok(once.r.ok,once.r.text);assert.equal(once.rounds,2);
  assert.ok(once.said.includes('A move did not go the way it was told, so Torque makes the four moves once more.'),'the slides read backwards: nothing turned');assert.equal(once.r.checkResults['sample-moves'],'completed');assert.deepEqual(once.cleared,[]);
  const twice=await fourMoves(9);assert.equal(twice.rounds,2,'never a third round');
  assert.equal(twice.r.ok,false,'nothing of this run is written');assert.equal(twice.r.recoverable,true);assert.equal(twice.r.retryPhase,'hub');assert.deepEqual(twice.cleared,['directions']);
  assert.match(twice.r.text,/^Forward, reverse, and sideways motion missed at \d+% twice\. The accelerometer measured/);
  // The turn check runs, but its row is not done: the settings it was measured by are not trusted, so nothing of it is saved.
  assert.deepEqual(['sample-moves','turn','encoder-speed'].map(id=>twice.r.checkResults[id]),['failed','incomplete','unavailable']);
  assert.ok(twice.r.turn.best);assert.equal(twice.r.turn.unsaved,true);assert.equal(twice.rows.turn.status,'incomplete');
  assert.match(twice.r.turn.issue,/^\d+% landed\. Nothing is saved until the sample moves pass and Run All is pressed again\.$/);assert.equal(twice.rows.turn.issue,twice.r.turn.issue);
  assert.match(twice.r.text,/ Torque went on with the turn check, but it saves none of these settings until the sample moves pass\. Fix that, then press Run All again\.$/);assert.equal(twice.r.evidence.translation,undefined,'nothing says the moves were confirmed');
  assert.ok(twice.sent.length&&twice.sent.every(([lf,rf,lb,rb])=>lf===lb&&rf===rb&&lf===-rf),'after the failed sample moves only turns are sent');
  assert.equal(twice.said.some(x=>/to measure its speed/.test(x)),false);assert.deepEqual([twice.r.motion.forward,twice.r.motion.strafe],[[],[]],'no speed of this run');
  assert.equal(twice.r.motion.issue,'Torque did not run this check, because the sample moves did not go the way they were told. Fix those first, then run it again.');
  assert.equal(twice.rows['encoder-speed'].status,'unavailable');assert.equal(twice.rows['encoder-speed'].issue,twice.r.motion.issue,'its row says why');
  assert.match(twice.rows['sample-moves'].text,/missed at \d+% twice/);assert.deepEqual(twice.phases,['moves','xy','turn']);
});
test('Turn tuning comes last and turns with all that was measured before it: each wheel’s own start, and the balance from the speeds',async()=>{
  const best={power:.95,rate:300,slowFrom:80,brake:.0015,worst:1,ok:true},go=async more=>{const seen=[],s=setup({reverse:[],friction:{frontLeft:.1,frontRight:.1,backLeft:.1,backRight:.45}},{more:{
      tuneTurn:c=>{seen.push(structuredClone(c));return {done:Promise.resolve({mode:'standard',tolerance:2,rounds:[best],best}),stop(){}};},...more}}),r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(seen.length,1);return {r,s,comp:seen[0].comp};};
  const all=await go({});assert.deepEqual(all.s.phases.slice(-3),['xy','turn','results']);
  assert.deepEqual(all.comp,all.r.comp,'the turn is tuned with what the settings keep');assert.deepEqual(all.r.turn.comp,all.r.comp);
  assert.ok(all.comp.kS.rb>.1&&all.comp.kS.lf<.03,JSON.stringify(all.comp));
  // By itself: the balance saved with the settings.
  const alone=await go({checks:['imu-still','motor-encoder','directions','turn'],balance:{lf:.8,other:.7}});assert.deepEqual(alone.comp.balance,{lf:.8,rf:1,lb:1,rb:1});
});
test('a run stopped after the four moves missed keeps both reasons apart',async()=>{
  const mount={a:'up',b:'backward'};let sliding=false,moved=false;const read=A.accelerationReader('imu',null);
  const s=setup({reverse:[]},{imu:{mount},sensing:{mount:null},more:{checks:['imu-still','motor-encoder','directions','sample-moves','turn'],onMove:id=>{sliding=moved&&(id==='left'||id==='right');},
    phase:id=>{moved=id==='moves';},acceleration:(v,axis)=>{const x=read(v,axis);return sliding&&x?.raw?{...x,raw:[-x.raw[0],-x.raw[1],x.raw[2]]}:x;},
    tuneTurn:()=>({done:Promise.resolve({interrupted:true,problem:'Stopped: the connection dropped.'}),stop(){}})}});
  const r=await s.run.go();assert.match(r.text,/^Stopped: the connection dropped/);assert.equal(r.checkResults.turn,'failed');assert.match(r.checkIssues['sample-moves'],/missed at \d+% twice/);
});

test('the turns that check the directions: one bad pair is made again, two end the drive checks with the power',async()=>{
  for(const bad of [1,9]){let s=null,rounds=0,off=false;const plain=I.yawReader('hub','imu',{axis:'Z',sign:1});let skew=0,last=null;
    // A bad round: the IMU misses nearly all of the turns while they are checked.
    s=setup({reverse:[]},{more:{checks:['imu-still','motor-encoder','directions'],yaw:(v,t)=>{const y=plain(v,t),line=s?.said.at(-1)||'';
      if(/^Turning clockwise to check/.test(line)&&!off){off=true;rounds+=.5;}else if(!/^Turning clockwise to check/.test(line))off=false;
      const quiet=/^Turning (counter-)?clockwise to check/.test(line)&&Math.ceil(rounds)<=bad;if(last!==null&&quiet)skew+=y-last;last=y;return y-skew;}}});
    const r=await s.run.go(),again=s.said.some(x=>x==='Turning clockwise to check again.');assert.ok(again);
    if(bad===1)assert.ok(r.ok,r.text);else{assert.equal(r.ok,false);assert.match(r.text,/^The turns that check the directions missed at 25% twice\. /);assert.equal(r.recoverable,true);assert.equal(r.checkResults.directions,'failed');}}
});

test('Motor and encoder response: one bad reading at a power is read again; two stop that motor there, bring it back each time, and the other motors run',async()=>{
  const go=async(drop,faults={reverse:[]})=>{const s=setup(faults,{more:{checks:['motor-encoder'],encoderRoles:{lf:'drive'}}}),values=s.robot.values,out=[];let was=0,n=0;
    s.robot.values=()=>{const v=values(),p=v['m:lf:power']||0;if(p>0&&was<=0){n++;out.push(p);}if(p<0&&was>=0)out.push(p);was=p;if(p>0&&drop(p,n))v['m:lf:pos']=null;return v;};
    return {r:await s.run.go(),out};};
  const once=await go((p,n)=>n===1);assert.ok(once.r.ok,once.r.text);assert.equal(once.r.motors.lf.breakaway,.2);assert.deepEqual(once.out,[.2,-.2,.2,-.2]);
  const twice=await go(()=>true);assert.equal(twice.r.ok,false);assert.deepEqual(twice.out,[.2,-.2,.2,-.2],'never a higher power for a missing reading');assert.deepEqual(twice.r.faults.map(f=>f.part),['lf']);assert.ok(['rf','lb','rb'].every(n=>twice.r.motors[n].breakaway===.2));
  // It turns at 50 %; on the way down, 40 % gives a bad reading: once is read again, twice keeps 50 % and says so.
  const stiff={reverse:[],friction:{frontLeft:.3}},down=await go((p,n)=>p===.4&&n===4,stiff);assert.ok(down.r.ok,down.r.text);assert.equal(down.r.motors.lf.breakaway,.4,down.out.join());
  const kept=await go(p=>p===.4,stiff);assert.ok(kept.r.ok,kept.r.text);assert.equal(kept.r.motors.lf.breakaway,.5);assert.ok(kept.r.notes.some(n=>/front left motor \(lf\) missed at 40% twice\. Torque kept 50%/.test(n)),kept.r.notes.join('\n'));
});
test('Motor and encoder response: a motor that lands 100 % only on its second try runs once more to be sure',async()=>{
  for(const third of [true,false]){const s=setup({reverse:[],friction:{frontLeft:.89}},{more:{checks:['motor-encoder']}}),values=s.robot.values;let n=0,was=0,held=0;
    s.robot.values=()=>{const v=values(),p=v['m:lf:power']||0;if(p===1&&was!==1)n++;was=p;const bad=n===1||n===3&&!third;if(bad)v['m:lf:pos']=held;else held=v['m:lf:pos'];return v;};
    const r=await s.run.go();assert.equal(n,3,'100 % three times');assert.equal(r.ok,third,r.text);assert.equal(r.motors.lf.breakaway,third?1:NaN);}
});

test('the test pulses that find the wheels and the directions: a set that reads nothing is made once more, never a third time',async()=>{
  for(const [first,checks,check] of [[/^Test pulse 1 of 6:/,['motor-encoder','wheel-map'],'wheel-map'],[/^Test pulse 1 of 16\./,['motor-encoder','directions'],'directions']]){
    for(const bad of [1,9]){let s=null,rounds=0,seen=0,skew=0,last=null;const plain=I.yawReader('hub','imu',{axis:'Z',sign:1});
      // The first `bad` sets: the heading stands still while the wheels turn.
      s=setup({reverse:[]},{rollFree:true,more:{checks,automaticOnly:true,yaw:(v,t)=>{const y=plain(v,t),lines=s?.said||[];
        while(seen<lines.length)if(first.test(lines[seen++]))rounds++;
        if(last!==null&&rounds&&rounds<=bad&&/^Test pulse/.test(lines.at(-1)))skew+=y-last;last=y;return y-skew;}}});
      const r=await s.run.go();assert.equal(rounds,2,`${check}: ${r.text}`);
      if(bad===1)assert.equal(r.checkResults[check],'completed',r.text);else{assert.equal(r.checkResults[check],'failed');assert.match(r.text,/heading did not change/);assert.equal(r.recoverable,true);}}}
});

// ---- a continued Run All (o.carry): what the checks before a dropped connection measured, in the run that finishes it
const HIST=require('../ui/calibration-history.js');
const CARRIED={'imu-still':['checks','still'],'wheel-map':['corners','wheelMap'],'sample-moves':['moves','straight'],turn:['turn','turn']};
// What the page hands a continued run: each finished check's status, and its readings as Robot.json keeps them.
function carryOf(done){const carry={results:{}};for(const [id,sample] of Object.entries(done)){carry.results[id]=sample.status;const [row,key]=CARRIED[id]||[];
  const v=row&&JSON.parse(JSON.stringify(HIST.readings(row,sample)))[key];if(v)carry[key]=v;}return carry;}
const TUNED={mode:'standard',least:.3,tolerance:2,repeats:1,rounds:[{power:.95,worst:1,ok:true}],best:{power:.95,slowFrom:80,brake:.0015,rate:200,coast:10,worst:1,seconds:3,ok:true}};
const tunes=turn=>()=>({done:Promise.resolve(turn),stop(){}});
// A whole Run All on a wrongly wired robot, then the run that finishes it, which makes only `again` and X and Y.
// (mount: the hub has an accelerometer, so the sensors can find wheels the names have wrong; without it Setup's names decide.)
const MOUNT={a:'up',b:'backward'},WRONG={reverse:['frontRight'],swap:['frontLeft','backLeft']};
async function continued(again,{checks=ALL,faults={reverse:['frontRight']},mount,turn=TUNED,more={},carry:alter=c=>c,ready=()=>{}}={}){
  const done={},records={},robot=extra=>setup(faults,{rollFree:true,...(mount?{imu:{mount},sensing:{mount}}:{}),more:{automaticOnly:true,confirmWheels:true,...extra}});
  const whole=await robot({checks,tuneTurn:tunes(turn),saveReusableCheck:(id,record)=>{records[id]=record;},
    onCheckComplete:(id,sample)=>{if(!again.includes(id)&&id!=='encoder-speed')done[id]=structuredClone(sample);}}).run.go();
  assert.ok(whole.ok,whole.text);
  const carry=alter(carryOf(done));
  const s=robot({checks:['motor-encoder',...again,'encoder-speed'],reused:JSON.parse(JSON.stringify(records)),carry,
    tuneTurn:()=>assert.fail('the carried turn tuning is not run again'),...(again.includes('sample-moves')?{}:{onMove:()=>assert.fail('a carried move is not driven again')}),...more});ready(s.run);
  return {whole,r:await s.run.go(),s,carry};}
// What is saved beside a turn is what that turn was tuned with.
const sameTurn=r=>{assert.ok(r.ok,r.text);assert.equal(r.partial,false);assert.equal(r.checkResults.turn,'completed');assert.equal(r.evidence.heading.tuned,true);assert.deepEqual(r.comp,r.turn.comp);};
// Everything of a result that reaches the robot's settings.
const settings=r=>({roles:r.roles,signs:r.signs,names:r.names,R:r.R,F:r.F,axis:r.axis,imuFlipped:r.imuFlipped,hub:r.hub,turn:r.turn,straight:r.straight,wheelMap:r.wheelMap,still:r.still,
  confidence:r.confidence,level:r.level,problems:r.problems,evidence:r.evidence,kS:r.comp.kS,breakaway:NAMES.map(n=>r.motors[n].breakaway)});
const sameAsWhole=({whole,r})=>{assert.ok(r.ok,r.text);assert.equal(r.partial,false,'so its settings are applied');assert.deepEqual(Object.keys(r).sort(),Object.keys(whole).sort());
  // As saved and read back, both sides: what Robot.json cannot hold (undefined, an array's gap) is not a setting.
  assert.deepEqual(JSON.parse(JSON.stringify(settings(r))),JSON.parse(JSON.stringify(settings(whole))));
  for(const move of ['forward','strafe']){assert.deepEqual(r.motion[move].map(x=>x.power),whole.motion[move].map(x=>x.power));r.motion[move].forEach((x,i)=>assert.ok(Math.abs(x.ticks/whole.motion[move][i].ticks-1)<.1,move));}
  for(const n of NAMES)assert.ok(Math.abs((r.comp.balance?.[n]??1)-(whole.comp.balance?.[n]??1))<.05,n);
  assert.equal(r.health.grade,whole.health.grade);assert.ok(Math.abs(r.health.score-whole.health.score)<=2,`${r.health.score} ${whole.health.score}`);};
test('a continued run whose earlier checks are carried applies every setting a whole run would, and tunes no turn again',async()=>{
  const x=await continued([],{faults:WRONG,mount:MOUNT});sameAsWhole(x);
  assert.ok(x.r.wheelMap.moved&&x.r.turn.best&&x.r.straight.length===4&&x.r.still);assert.equal(x.r.evidence.heading.tuned,true);
  assert.deepEqual(['imu-still','wheel-map','directions','sample-moves','turn','motor-encoder'].map(id=>x.r.checkResults[id]),Array(6).fill('completed'));
  assert.equal(x.s.phases.join(),'wheels,xy,results');
});
test('8 patterns with a weak motor are no surer than all 16, and what they measured can be used again',()=>{
  const still={rate:0,sd:.05},margins=w=>{const k=[-10,10,-10,10*w],rows=I.PATTERNS.map(pattern=>({pattern,dYaw:pattern.reduce((t,x,i)=>t+x*k[i],0)}));
    return [rows,rows.filter(r=>r.pattern.reduce((t,x)=>t*x,1)===1)].map(list=>I.select(list,still));};
  for(const w of [1,.5,.3,.2]){const [all,pure]=margins(w);assert.ok(all.ok&&pure.ok);assert.deepEqual(pure.R,all.R);assert.ok(Math.abs(pure.margin-all.margin)<1e-9,`${w}: ${pure.margin} ${all.margin}`);}
  // Weaker still: the 8 are accepted as before, by the least lead a saved record may have.
  const pure=margins(.16)[1];assert.ok(pure.ok,pure.text);assert.equal(pure.margin,I.LIMITS.lead);
});
test('a continued run keeps the carried turn with the compensation it was tuned with, and tunes it again when the wheels changed',async()=>{
  const faults={reverse:['frontRight'],friction:{frontLeft:.1,frontRight:.1,backLeft:.1,backRight:.45}},go=(alter,tune)=>{const seen=[];
    return continued([],{faults,carry:alter,more:{tuneTurn:c=>{seen.push(c.comp);return (tune||tunes({...TUNED,best:{...TUNED.best,power:.8}}))();}}}).then(x=>({...x,seen}));};
  // A little scatter: the pair that landed is what is saved, not this run's numbers.
  const same=await go(c=>{c.turn.comp.kS.rb=+(c.turn.comp.kS.rb+.03).toFixed(2);return c;});sameTurn(same.r);
  assert.equal(same.seen.length,0);assert.equal(same.r.comp.kS.rb,same.carry.turn.comp.kS.rb);assert.equal(same.r.turn.best.power,.95);assert.ok(!same.s.phases.includes('turn'));assert.ok(!same.r.checks.includes('turn'));
  // Freed or jammed since, slowed more since, or tuned before a turn kept its compensation.
  for(const alter of [c=>{c.turn.comp.kS.lb=.4;return c;},c=>{c.turn.comp.balance.lf=.8;return c;},c=>{delete c.turn.comp;return c;}]){const x=await go(alter);sameTurn(x.r);
    assert.equal(x.seen.length,1);assert.deepEqual(x.seen[0],x.r.comp);assert.equal(x.r.turn.best.power,.8);assert.ok(x.r.comp.kS.rb>.2&&x.r.comp.kS.lb<.05,JSON.stringify(x.r.comp));
    assert.ok(x.s.said.includes('The wheels changed since the turn was tuned, so Torque tunes it again.'));assert.equal(x.s.phases.join(),'wheels,xy,turn,results');assert.ok(x.r.checks.includes('turn'));}
  // No power landed this time: the row and the settings say so, whatever the carried turn had.
  const none=await go(c=>{delete c.turn.comp;return c;},tunes({mode:'standard',tolerance:2,rounds:[],best:null,problem:'x'}));
  assert.ok(none.r.ok);assert.equal(none.r.checkResults.turn,'incomplete');assert.equal(none.r.evidence.heading.tuned,false);
  // Stop while it is tuned again ends it there.
  let run=null,cut=0;const {r}=await continued([],{faults,ready:x=>{run=x;},carry:c=>{delete c.turn.comp;return c;},more:{tuneTurn:()=>{let done;const job={done:new Promise(r=>{done=r;}),stop(){cut++;done({interrupted:true,problem:'Stopped.'});}};setImmediate(()=>run.stop());return job;}}});
  assert.equal(cut,1);assert.equal(r.ok,false);assert.equal(r.stopped,true);assert.equal(r.checkResults.turn,'stopped');
});
test('a continued run keeps a swap the directions verified, and says Setup’s names decided where they did',async()=>{
  const swap=await continued([],{checks:ALL.filter(id=>id!=='wheel-map'),faults:WRONG,mount:MOUNT});sameAsWhole(swap);
  assert.deepEqual(swap.whole.swaps,['left']);assert.equal(swap.r.evidence.translation.wheelCorners,'confirmed');
  const named=await continued([],{checks:ALL.filter(id=>id!=='wheel-map')});sameAsWhole(named);
  assert.deepEqual(named.r.evidence.translation.sources,{forward:'setup',left:'setup'});
});
test('turn tuning made again in the continued run replaces the carried one; one that stopped short stays incomplete',async()=>{
  const other={...TUNED,best:{...TUNED.best,power:.8}},again=await continued(['turn'],{more:{tuneTurn:tunes(other)}});
  assert.equal(again.r.turn.best.power,.8);assert.equal(again.r.partial,false);
  const short=await continued([],{turn:{...TUNED,issue:'Turn tuning missed at 100% twice, so Torque kept 95%.'}});sameAsWhole(short);assert.equal(short.r.checkResults.turn,'incomplete');
});
test('carried sample moves that failed still hold the X and Y speed runs, and the run keeps nothing',async()=>{
  const {r,s}=await continued(['turn'],{more:{tuneTurn:tunes(TUNED)},carry:c=>{c.results['sample-moves']='failed';return c;}});
  assert.equal(r.ok,false);assert.equal(r.checkResults['sample-moves'],'failed');assert.equal(r.checkResults['encoder-speed'],'unavailable');
  assert.match(r.text,/did not go the way it was told/);assert.match(r.checkIssues['sample-moves'],/before the connection dropped/);
  assert.equal(s.said.some(x=>/to measure its speed/.test(x)),false);
});
test('a carried check counts only where the run reaches the drive directions and it did not fail',async()=>{
  // Failed, never run, or without the readings it should have left: the run is missing it, so nothing is applied.
  for(const spoil of [c=>{c.results.turn='failed';},c=>{c.results.turn='skipped';},c=>{delete c.turn;},c=>{delete c.straight;}])
    assert.equal((await continued([],{carry:c=>{spoil(c);return c;}})).r.partial,true,String(spoil));
  const s=setup({reverse:[]},{more:{checks:['motor-encoder'],carry:{results:{'imu-still':'completed','wheel-map':'completed',directions:'completed','sample-moves':'completed',turn:'completed'}}}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(r.partial,true,'no saved directions, so there are no wheels to write');assert.equal(r.roles,undefined);
});
// ---- after a long wait: the still reading's drift is not trusted over minutes
const LANDED={mode:'standard',tolerance:2,rounds:[{power:.75,worst:1,ok:true}],best:{power:.75,slowFrom:80,brake:.0015,worst:1,ok:true}},TURN=['imu-still','motor-encoder','directions','turn'];
const off90=s=>((s.robot.pose().heading-90+540)%360)-180;
test('a turn tuning of two minutes leaves the robot facing as the tuning left it, whatever its IMU drifts',async()=>{
  for(const drift of [0,.3]){const sent=[];let s,at;
    s=setup({reverse:[]},{imu:{drift},more:{checks:TURN,tuneTurn:()=>({done:(async()=>{for(let k=0;k<120;k++)await s.clock.wait(1000);
      at=s.robot.pose().heading;const send=s.robot.send;s.robot.send=l=>{if(l.startsWith('M')&&+l.split('\t')[2])sent.push(l);return send(l);};return LANDED;})(),stop(){}})}});
    const r=await s.run.go();assert.ok(r.ok,r.text);assert.deepEqual(sent,[],`drift ${drift}: no motor runs after the tuning`);assert.equal(s.robot.pose().heading,at);}
});
test('a question answered minutes later never turns the robot away from where it faced',async()=>{
  // The IMU drifts while the robot works and holds still while it waits, so the drift it read says nothing of the wait.
  let s,waited=0;const plain=I.yawReader('hub','imu',{axis:'Z',sign:1});
  s=setup({reverse:[]},{imu:{drift:0,noise:0},more:{checks:TURN.slice(0,3),yaw:(v,t)=>plain(v,t)+.05*(t-waited),yawFor:null},
    answer:async(q,a)=>{for(let k=0;k<240;k++){await s.clock.wait(1000);waited+=1;}return a;}});
  const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(s.asked.length,2);assert.ok(Math.abs(off90(s))<=I.LIMITS.trimDeg+2,`${off90(s)}° off`);
});
test('steady IMU drift during a guided question cannot add a powered turn',async()=>{
  const patterns=r=>r.log.filter(x=>x.pattern).map(x=>x.pattern);
  const baseline=await setup({reverse:[]},{more:{checks:TURN.slice(0,3)}}).run.go();assert.ok(baseline.ok,baseline.text);
  for(const [drift,seconds] of [[.2,30],[.3,120],[-.2,120]]){
    let s;
    s=setup({reverse:[]},{imu:{drift},more:{checks:TURN.slice(0,3)},answer:async(q,a)=>{await s.clock.wait(seconds*1000);return a;}});
    const r=await s.run.go();assert.ok(r.ok,r.text);assert.equal(s.asked.length,2);
    assert.deepEqual(patterns(r),patterns(baseline));
    assert.ok(Math.abs(off90(s))<=I.LIMITS.trimDeg,`${drift}°/s after ${seconds} s: ${off90(s)}° off`);}
});
test('an unexplained heading change during a question stops the run before the next pulse',async()=>{
  let s,offset=0;const plain=I.yawReader('hub','imu',{axis:'Z',sign:1}),sent=[];
  s=setup({reverse:[]},{imu:{drift:0,noise:0},more:{checks:TURN.slice(0,3),yaw:(v,t)=>plain(v,t)+offset,yawFor:null},
    answer:async(q,a)=>{const send=s.robot.send;s.robot.send=l=>{if(l.startsWith('M')&&+l.split('\t')[2])sent.push(l);return send(l);};
      await s.clock.wait(120000);offset=10;return a;}});
  const r=await s.run.go();assert.equal(r.ok,false);assert.match(r.text,/heading changed/);assert.deepEqual(sent,[]);
});
test('a motor the current limit stopped during turn tuning ends the run only when no lower power landed',async()=>{
  for(const best of [LANDED.best,null]){let cut=false,frame=null;
    const s=setup({reverse:[]},{more:{checks:TURN,listen:fn=>{frame=fn;return ()=>{frame=null;};},
      tuneTurn:()=>({done:(async()=>{await s.clock.wait(200);cut=true;await s.clock.wait(80);cut=false;await s.clock.wait(500);return {...LANDED,best,issue:'Turn tuning missed at 100% because the drive motor “rb” drew too much current, so Torque checked 75% again and kept it.'};})(),stop(){}})}});
    const step=s.robot.step;s.robot.step=dt=>{step(dt);frame?.({t:s.robot.time()},{...s.robot.values(),'m:rb:cut':cut?1:0});};
    const r=await s.run.go();
    if(best){assert.ok(r.ok,r.text);assert.equal(r.turn.best.power,.75);}else{assert.equal(r.ok,false);assert.match(r.text,/hub cut power to rb/);}}
  // The same cut in any other pulse still ends the run at once.
  let frame=null,on=false;const s=setup({reverse:[]},{more:{checks:TURN,listen:fn=>{frame=fn;return ()=>{frame=null;};},say:t=>{if(/^Test pulse 3 /.test(t))on=true;}}});
  const step=s.robot.step;s.robot.step=dt=>{step(dt);frame?.({t:s.robot.time()},{...s.robot.values(),'m:rb:cut':on?1:0});};
  const r=await s.run.go();assert.ok(on);assert.equal(r.ok,false);assert.match(r.text,/hub cut power to rb/);
});

// Torque Debug stopped the 85% turn when heading went missing. Other sensor frames still arrive.
// Feed the simulator's frames through the same freshness checks as a live Hub.
async function lostTurnHeading({recover,landed=true,stop=false}){
  const best=landed?{...LANDED.best,power:.8}:null,issue='The IMU stopped reporting heading at 85%.';
  const result={mode:'standard',tolerance:2,headingLost:true,failedPower:.85,best,issue,rounds:best?[best]:[]};
  let frame,lostAt=null,saved,stops=0;const sent=[];
  const s=setup({reverse:[]},{more:{checks:TURN,sim:false,
    listen:fn=>{frame=fn;fn({t:s.robot.time()},s.robot.values());return ()=>{frame=null;};},
    onCheckComplete:(id,row)=>{if(id==='turn')saved=row;},
    tuneTurn:()=>({done:(async()=>{
      lostAt=s.clock.now();await s.clock.wait(500);
      if(stop)s.run.stop();
      return result;
    })(),stop(){stops++;}})}});
  const {step,send}=s.robot;
  s.robot.step=dt=>{
    step(dt);const v=s.robot.values();
    if(lostAt!==null&&(!recover||s.clock.now()-lostAt<.6))v['i:imu:age']=1000;
    frame?.({t:s.robot.time()},v);
  };
  s.robot.send=line=>{if(lostAt!==null)sent.push(line);return send(line);};
  const r=await s.run.go();
  assert.ok(lostAt!==null,r.text);
  assert.deepEqual(sent.filter(l=>l.startsWith('M\t')&&+l.split('\t')[2]),[],'no powered trim after heading loss');
  assert.equal(sent.at(-1),'X');
  return {r,saved,stops};
}
test('heading loss at 85% keeps the 80% result and records whether live heading returned',async()=>{
  for(const recover of [true,false]){
    const {r,saved}=await lostTurnHeading({recover});
    assert.ok(r.ok,r.text);assert.equal(r.checkResults.turn,'incomplete');assert.equal(saved.status,'incomplete');
    for(const turn of [r.turn,saved.turn]){
      assert.equal(turn.best.power,.8);assert.equal(turn.failedPower,.85);assert.equal(turn.headingLost,true);
      assert.equal(turn.headingRecovered,recover);assert.match(turn.issue,/85%/);
    }
  }
});
test('heading loss without a landed power leaves turn tuning incomplete and untuned',async()=>{
  const {r}=await lostTurnHeading({recover:false,landed:false});
  assert.ok(r.ok,r.text);assert.equal(r.checkResults.turn,'incomplete');assert.equal(r.turn.best,null);
  assert.equal(r.turn.headingRecovered,false);assert.equal(r.evidence.heading.tuned,false);
  assert.doesNotMatch(r.health.reasons.join(' '),/slide on this floor|a wheel drags/);
});
test('Stop while the Hub reports heading loss still cancels the run',async()=>{
  const {r,stops,saved}=await lostTurnHeading({recover:true,stop:true});
  assert.equal(stops,1);assert.equal(r.ok,false);assert.equal(r.stopped,true);
  assert.equal(r.checkResults.turn,'stopped');assert.equal(saved,undefined);
});

test('proportional loss requires the same single wheel at two different duties on every axis',()=>{
  const row=(p,gain=.4)=>({sent:[p+.1,p,-p,-p],each:[(p+.1)*gain,p,p,p].map(x=>x*1800)});
  const good=[row(.3),row(.45)];
  assert.deepEqual(CT.wheelResponse(NAMES,[good,good]),{name:'lf',fraction:.4});
  for(const bad of [[],[row(.3)],[row(.3),row(.3)],[row(.3),row(.45,.55)],[row(.3,0),row(.45,0)],[row(.3,NaN),row(.45)]]){
    assert.equal(CT.wheelResponse(NAMES,[good,bad]),null);
  }
  const twoSlow=[row(.3),row(.45)];for(const s of twoSlow)s.each[1]*=.5;
  assert.equal(CT.wheelResponse(NAMES,[twoSlow]),null);
  const below=CT.wheelResponse(NAMES,[[row(.3,.2),row(.45,.2)]]);
  assert.equal(below.fraction,.2);
  const motors=Object.fromEntries(NAMES.map(name=>[name,{breakaway:.2}]));
  assert.deepEqual(CT.compensation(motors,null,below).balance,{lf:1,rf:.4,lb:.4,rb:.4});
});

// Model speed loss after the power command. The motor sees full duty but delivers a
// fraction of the normal wheel speed. The simulator computes current, counts, IMU
// readings and the motion of the other wheels from that reduced output.
function limitWheel(robot,truth,key,gain){
  const send=robot.send,name=GUESS[key];
  robot.send=line=>{
    const [command,n,power]=line.split('\t');
    if(command==='M'&&n===name){
      const duty=Math.abs(Number(power)),fraction=typeof gain==='function'?gain(duty,robot.time()):gain;
      truth.friction[name]=duty*(1-fraction);
    }
    return send(line);
  };
}
// Drive a fresh copy of the same chassis for one second. Measure the final 200 ms
// of encoder rates and the settled field pose, independent of estimated odometry.
function straightTrial({friction,key,gain},cal,power){
  const truth=A.simTruth(GUESS,{},{friction});
  const robot=A.createSimRobot({start:{x:72,y:72,heading:0},wheels:A.wheelsOf(),truth,friction:truth.friction,rollFree:true});
  if(key)limitWheel(robot,truth,key,gain);
  const motors=NAMES.map(name=>({name})),powers=T.compensate(NAMES.map(n=>power*(cal?.signs[n]??1)),T.compOf(cal?.comp,motors));
  assert.ok(powers.every(p=>p>0&&p<=1));
  const positions=()=>{const v=robot.values();return NAMES.map(n=>v['m:'+n+':pos']);};
  let steady;
  for(let i=0;i<20;i++){
    NAMES.forEach((n,j)=>robot.send('M\t'+n+'\t'+powers[j]));
    for(let n=0;n<5;n++)robot.step(.01);
    if(i===15)steady=positions();
  }
  const counts=positions().map((n,i)=>n-steady[i]);
  robot.send('X');for(let n=0;n<60;n++)robot.step(.01);
  const {x,y,heading}=robot.pose();
  // At the simulator's 60 in/s and 30 ticks/in, 360 ticks in 200 ms is full speed.
  return {forward:x-72,side:y-72,heading,ratio:Math.min(...counts)/Math.max(...counts),powers,speeds:counts.map(t=>t/360)};
}
async function loadedRun({friction,key,gain},options={}){
  const s=setup({friction},{imu:{mount:MOUNT},rollFree:true,sensing:{mount:MOUNT},more:{checks:ALL,automaticOnly:true,...options}});
  if(key)limitWheel(s.robot,s.truth,key,gain);
  const result=await s.run.go();
  assert.deepEqual(s.asked,[],'no manual help during automatic calibration');
  return result;
}
const loads=[
  {name:'clean chassis'},
  {name:'uneven starting friction',friction:{frontLeft:.04,frontRight:.08,backLeft:.11,backRight:.14}},
  {name:'dragging back right',friction:{backRight:.23}},
  {name:'left side rolling resistance',friction:{frontLeft:.1,backLeft:.1}},
  ...[.4,.55,.7,.85].flatMap(gain=>KEYS.map(key=>({name:key+' limited to '+Math.round(100*gain)+'% speed',key,gain})))
];
for(const fixture of loads)test('repeated automatic tuning with '+fixture.name,async t=>{
  const tuned=await loadedRun(fixture),repeat=await loadedRun(fixture);
  for(const r of [tuned,repeat]){
    assert.ok(r.ok,r.text);
    assert.deepEqual(r.roles,GUESS);
    assert.ok(r.turn.best?.worst<=r.turn.tolerance);
    for(const samples of [r.motion.forward,r.motion.strafe])assert.ok(samples.length>=2&&samples.every(x=>x.speed>0));
    const severe=fixture.gain<.65;
    for(const id of ALL)assert.equal(r.checkResults[id],severe&&id==='encoder-speed'?'incomplete':'completed',id);
    if(severe){
      assert.ok(r.motion.issue.includes('('+GUESS[fixture.key]+')'));
      assert.ok(r.motion.issue.includes(Math.round(100*fixture.gain)+'%'));
      assert.match(r.motion.issue,/drag|gearing/);
      assert.match(CT.missWords({id:'xy',run:r}),/readings kept/);
    }
    if(fixture.key){
      assert.equal(r.comp.kS[GUESS[fixture.key]],0);
      for(const n of NAMES)assert.ok(Math.abs(r.comp.balance[n]-(n===GUESS[fixture.key]?1:fixture.gain))<.015);
    }
  }
  assert.deepEqual(repeat.comp,tuned.comp);
  const results=[];
  for(const power of [.25,.4,.7,1]){
    const before=straightTrial(fixture,null,power),after=straightTrial(fixture,tuned,power);
    const summary=o=>`${o.forward.toFixed(2)} in forward, ${o.side.toFixed(2)} in left, ${o.heading.toFixed(2)}°, ${(100*o.ratio).toFixed(1)}% wheel speed ratio`;
    const wheels=after.powers.map((p,i)=>`${NAMES[i]} ${(100*p).toFixed(1)}→${(100*after.speeds[i]).toFixed(1)}`).join(', ');
    t.diagnostic(`${power*100}% command. Before ${summary(before)}. After ${summary(after)}. Power → speed (% of rated) ${wheels}.`);
    results.push({power,before,after});
  }
  for(const {power,before,after} of results){
    if(!fixture.key&&!fixture.friction){
      assert.deepEqual(after,before);
      assert.ok(after.ratio===1&&Math.abs(after.heading)<.01&&Math.abs(after.side)<.01);
      continue;
    }
    if(fixture.key){
      const weak=NAMES.indexOf(GUESS[fixture.key]);
      // Equal wheel rates by stopping or crawling would not be a valid correction.
      assert.ok(after.forward>=.8*60*power*fixture.gain);
      for(const trial of [before,after])for(let i=0;i<NAMES.length;i++){
        const gain=i===weak?fixture.gain:1;
        assert.ok(Math.abs(trial.speeds[i]/trial.powers[i]-gain)<.015);
      }
    }
    assert.ok(after.forward>0&&after.ratio>before.ratio);
    assert.ok(Math.abs(after.heading)<Math.abs(before.heading));
    assert.ok(Math.abs(after.side)<Math.abs(before.side));
    assert.ok(after.ratio>=.9&&Math.abs(after.heading)<3,JSON.stringify(after));
  }
});
test('a turn rerun retains the measured speed correction only for the same wheels',async()=>{
  const fixture={key:'frontLeft',gain:.4},all=await loadedRun(fixture);
  const savedWeak={weak:all.motion.weak,wheels:all.evidence.wheels,prior:all.comp};
  const checks=ALL.filter(id=>id!=='encoder-speed');
  const same=await loadedRun(fixture,{checks,savedWeak});
  assert.ok(same.ok,same.text);assert.deepEqual(same.comp,all.comp);
  const changed=structuredClone(savedWeak);changed.wheels.frontLeft.driveSign*=-1;
  const other=await loadedRun(fixture,{checks,savedWeak:changed});
  assert.ok(other.ok,other.text);assert.equal(other.comp.balance.rf,1);assert.ok(other.comp.kS.lf>0);
});
test('a fully stalled wheel cannot earn a successful calibration',async()=>{
  const result=await loadedRun({key:'frontLeft',gain:0});
  assert.equal(result.ok,false);assert.equal(result.checkResults['motor-encoder'],'failed');
  assert.equal(result.checkResults['encoder-speed'],'not-run');assert.equal(result.checkResults.turn,'not-run');
  assert.match(result.text,/front left.*100%.*encoder/);
});

// A hard speed ceiling leaves the low end of the command range intact.
const ceilingGain=cap=>duty=>duty>cap?cap/duty:1;
for(const key of KEYS)test('a 40% speed ceiling on '+key+' keeps all four wheels matched across the command range',async()=>{
  const fixture={key,gain:ceilingGain(.4)},name=GUESS[key],weak=NAMES.indexOf(name);
  const tuned=await loadedRun(fixture),repeat=await loadedRun(fixture);
  for(const r of [tuned,repeat]){
    assert.ok(r.ok,r.text);
    assert.deepEqual(r.roles,GUESS);
    for(const id of ALL)assert.equal(r.checkResults[id],id==='encoder-speed'?'incomplete':'completed',id);
    assert.equal(r.motion.weak?.name,name);
    assert.equal(r.motion.weak.limited,true);
    assert.ok(Math.abs(r.motion.weak.fraction-.4)<.01);
    assert.ok(r.motion.issue.includes(name));
    assert.ok(r.turn.best?.worst<=r.turn.tolerance);
    for(const n of NAMES){
      assert.equal(r.comp.kS[n],0);
      assert.equal(r.comp.balance[n],.4);
    }
  }
  assert.deepEqual(tuned.comp,repeat.comp);
  for(const power of [.25,.4,.55,.7,1]){
    const before=straightTrial(fixture,null,power),after=straightTrial(fixture,tuned,power);
    assert.ok(Math.abs(before.speeds[weak]-Math.min(power,.4))<.005);
    assert.ok(before.speeds.every((v,i)=>i===weak||Math.abs(v-power)<.005));
    assert.ok(after.powers.every(p=>Math.abs(p-.4*power)<1e-6));
    assert.ok(after.speeds.every(v=>Math.abs(v-.4*power)<.005));
    assert.ok(Math.abs(after.forward-60*.4*power)<.05);
    assert.ok(Math.abs(after.heading)<.01&&Math.abs(after.side)<.01);
  }
});

test('a turn-only rerun keeps the verified common limit for the same four wheels',async()=>{
  const fixture={key:'backRight',gain:ceilingGain(.4)},all=await loadedRun(fixture);
  const savedWeak={weak:all.motion.weak,wheels:all.evidence.wheels,prior:all.comp};
  assert.equal(savedWeak.weak?.limited,true);
  const repeat=await loadedRun(fixture,{checks:ALL.filter(id=>id!=='encoder-speed'),savedWeak});
  assert.ok(repeat.ok,repeat.text);
  assert.deepEqual(repeat.comp,all.comp);
});

test('a high-power limit needs the same response on both axes and a normal low-power response',()=>{
  const row=(duty,ceiling,wheel=0)=>{
    const sent=[duty,-duty,-duty,duty];
    return {sent,each:sent.map((p,i)=>1800*(i===wheel?Math.min(duty,ceiling):Math.abs(p)))};
  };
  const good=[row(.3,.4),row(.45,.4)];
  assert.equal(CT.wheelResponse(NAMES,[good,good])?.limited,true);
  for(const bad of [[],[good[0]],[good[0],good[0]],[good[0],row(.45,.4,2)],
    [good[0],row(.45,.45)],[row(.3,.21),good[1]],[good[0],row(.45,.28)]]){
    assert.notEqual(CT.wheelResponse(NAMES,[good,bad])?.limited,true);
  }
  assert.notEqual(CT.wheelResponse(NAMES,[good])?.limited,true);
});

test('intermittent loads, inconsistent gains and unobserved limits do not earn a common speed limit',async()=>{
  for(const gain of [(_,t)=>Math.floor(t/.27)%2===0?1:.55,(_,t)=>Math.floor(t/.15+.5)%2===0?1:.55,
    duty=>duty>.4?.55:.8,ceilingGain(.55)]){
    const r=await loadedRun({key:'frontLeft',gain});
    assert.ok(r.ok,r.text);
    assert.ok(r.motion.forward.length>=2&&r.motion.strafe.length>=2);
    assert.notEqual(r.motion.weak?.limited,true);
    assert.ok(Object.values(r.comp.balance).some(b=>b===1));
  }
});

test('a changing load on any corner uses all four samples and stays inside the normal balance range',async()=>{
  for(const key of KEYS)for(const period of [.12,.23,.39,.53,.73]){
    const gain=(_,t)=>Math.floor(t/period)%2===0?1:.55;
    const tuned=await loadedRun({key,gain});
    assert.ok(tuned.ok,tuned.text);
    assert.ok(Object.values(tuned.comp.balance).every(x=>x>=CT.LIMITS.balanceLeast&&x<=1));
    // Start some trials at a different point in the drag cycle than the calibration.
    const fixture={key,gain:(d,t)=>gain(d,t+(period>.4?.34:0))};
    for(const power of [.25,.4,.55,.7,1]){
      const before=straightTrial(fixture,null,power),after=straightTrial(fixture,tuned,power);
      assert.ok(after.forward>0&&Math.abs(after.heading)<Math.abs(before.heading),JSON.stringify({key,period,power,before,after}));
    }
  }
});
