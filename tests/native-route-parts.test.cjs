'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const F=require('../ui/sim-ftc.js'),C=require('../ui/sim-config.js'),K=require('../ui/sim-kinematics.js'),P=require('../ui/sim-planner.js'),X=require('../ui/sim-export.js'),W=require('../ui/sim-wiring.js');
function fixture(cr=false){
  const p=structuredClone(require('./fixtures/route-parts.json'));
  p.sensors.localization='encoders';
  delete p.kinematics.actuators[1].device2;
  p.robot.wiring.hubs.expansion={};
  p.robot.wiring.devices['kin.liftMotor'].hub='expansion';
  if(cr){
    const a=p.kinematics.actuators[0];
    a.kind='crservo';delete a.servo;delete a.model;delete p.robot.wiring.devices['kin.armServo'].model;
  }else p.robot.wiring.sensors.shift();
  p.robot=C.robot(p.robot,'ftc');p.kinematics=K.sanitize(p.kinematics);
  p.calibration={hub:{source:'usb',readout:W.state(p).rows.map(r=>({hub:r.hub,port:r.port,name:r.name,kind:r.device||r.kind}))}};
  return p;
}
const start={x:40,y:40,heading:90},layout={name:'Lift',field:'empty',width:144,height:144,start,zones:[]};
function rollerFixture(){
  const p=fixture();
  p.mechanisms=require('../ui/sim-mechanisms.js').sanitize({enabled:true,intakes:[{sides:['front'],kind:'sweeper',motor:'intake',power:.3}],shooters:[]});
  p.robot.wiring.devices['intakes.0.motor']={hub:'expansion',port:2};
  p.robot.wiring.sensors.push({id:'enc',model:'motor-encoder',for:'intakes.0.motor',use:'velocity'});
  p.robot=C.robot(p.robot,'ftc');
  p.calibration.hub.readout.push({hub:'expansion',port:2,name:'intake',kind:'motor'});
  return p;
}
const checked=id=>id==='intake:0:roller'?{motorSign:1,committed:{source:'robot'},bind:'m:intake:vel',transform:{unit:'rpm',sign:1,cpr:400,ratio:1},ff:{kV:.002,kS:.1,r2:.98}}:id==='armServo'?{motorSign:1,committed:{source:'robot'},zeros:[0],bind:'a:armAngle',range:{lo:0,hi:150},transform:{unit:'deg',sign:1,offset:0,analog:true,v0:.5,v1:1.5,u0:0,u1:90}}:id==='liftMotor'?{motorSign:1,committed:{source:'robot'},zeros:[0],bind:'m:liftMotor:pos',range:{lo:0,hi:500},transform:{unit:'mm',sign:1,offset:0,ratio:1,cpr:400,perTurn:101.6}}:null;
function options(project,actions=['Arm up','Lift up'],tuning={},footprint={front:8.5,rear:8.5,half:8.5}){
  const pins=actions.map((action,i)=>({x:40,y:56+16*i,...(typeof action==='string'?{action}:action),path:{rotate:'constant',heading:90}}));
  const route=P.plan({start,zones:[],pins,style:'sharp',clearance:2,defaultPower:.35},footprint);
  return {project,checked,robot:project.robot,kinematics:project.kinematics,localization:'encoders',layout,route,tuning,routeJava:X.java(route,layout,{polygon:P.polygon})};
}
test('only verified referenced joints enter the robot file',()=>{
  const p=fixture(),args=options(p),out=F.onBotJava(args);
  assert.deepEqual(out.armActions,['armServo','liftMotor'],out.omittedActions);
  assert.match(out.source,/checkHome\(\)/);
  assert.match(out.source,/setTargetPosition\(\(int\)Math.round\(target\*100.0/);
  assert.match(out.source,/liftHome/);
  assert.match(out.source,/joint0.setPosition/);
  const incomplete=F.onBotJava({...args,checked:null});
  assert.deepEqual(incomplete.armActions,['armServo']);
  assert.deepEqual(incomplete.pendingActions,['Lift up']);
  assert.match(incomplete.omittedActions,/Calibrate/);
  assert.doesNotMatch(incomplete.source,/liftMotor/);
  p.calibration.hub.readout=[];
  assert.deepEqual(F.onBotJava(args).armActions,[]);
});
test('removing the first part leaves the remaining move, unless there was timing to preserve',()=>{
  for(const removed of [{actuator:'gone',command:{target:2}},{actuator:'gone',command:{target:2},seconds:1},{wait:{sensor:'gone',is:true}}]){
    const p=fixture();
    p.kinematics.actions=[{name:'Score',steps:[removed,{actuator:'liftMotor',command:{target:6},after:0}]}];
    p.kinematics=K.sanitize(p.kinematics);
    const out=F.onBotJava(options(p,['Score']));
    assert.deepEqual(out.armActions,removed.seconds||removed.wait?[]:['liftMotor'],out.omittedActions);
  }
});
test('an action whose middle part was removed never sends its other parts together',()=>{
  const p=fixture(),at=id=>p.kinematics.actuators.find(x=>x.id===id),step=(id,after)=>({actuator:id,command:{target:at(id)?.home??0},after});
  p.kinematics.actions=[{name:'Both',steps:[step('armServo',null),step('liftMotor',null)]},{name:'Turns',steps:[step('armServo',null),step('gone',null),step('liftMotor',1)]}];p.kinematics=K.sanitize(p.kinematics);
  assert.deepEqual(F.onBotJava(options(p,['Both'])).armActions,['armServo','liftMotor']);
  const out=F.onBotJava(options(p,['Turns']));assert.deepEqual(out.armActions,[]);assert.match(out.omittedActions,/separate steps at a pin/);
});
test('a move that needs more time than the 10 seconds a part gets is left out of the export, with the reason',()=>{
  const p=fixture();p.kinematics.actuators.find(a=>a.id==='liftMotor').speed=1;p.kinematics=K.sanitize(p.kinematics);
  const slow=F.onBotJava(options(p,['Arm up','Lift to 12']));
  assert.deepEqual(slow.armActions,['armServo']);assert.deepEqual(slow.pendingActions,['Lift to 12']);
  assert.match(slow.omittedActions,/^Lift to 12 — .*10 seconds/);assert.doesNotMatch(slow.source,/liftMotor/);
  assert.deepEqual(F.onBotJava(options(p,['Lift to 2'])).armActions,['liftMotor']);
  const stepped=F.onBotJava(options(p,['Lift to 6','Lift to 12','Lift to 6']));
  assert.deepEqual(stepped.armActions,['liftMotor'],stepped.omittedActions);
  assert.deepEqual(stepped.pendingActions,[]);
  const first=F.onBotJava(options(p,['Lift to 12','Lift to 6']));
  assert.deepEqual(first.pendingActions,['Lift to 12']);
  // A preset with one slow part is left out whole.
  p.kinematics.actions=[{name:'Both',steps:[{actuator:'armServo',command:{state:'up'}},{actuator:'liftMotor',command:{target:12}}]}];
  assert.deepEqual(F.onBotJava(options(p,['Both'])).armActions,[]);
  // A continuous servo runs at no more than 35 percent, so the same speed takes it about three times as long.
  const cr=fixture(true),arm=cr.kinematics.actuators.find(a=>a.id==='armServo');arm.speed=25;cr.kinematics=K.sanitize(cr.kinematics);
  assert.deepEqual(F.onBotJava(options(cr,['Arm up'])).armActions,[]);
});
test('unreachable targets and incomplete wiring omit hardware outputs',()=>{
  const p=fixture();
  p.robot.wiring.sensors=[];
  const out=F.onBotJava(options(p,['Arm to 999','Lift up']));
  assert.deepEqual(out.armActions,[]);
  assert.deepEqual(out.pendingActions,['Arm to 999','Lift up']);
  assert.match(out.omittedActions,/home switch/);
});
test('incomplete presets never run one joint and a guessed config never arms outputs',()=>{
  const p=fixture();
  p.kinematics.actions=[{name:'Both',steps:[{actuator:'armServo',command:{state:'up'}},{actuator:'liftMotor',command:{target:12}}]}];
  const args=options(p,['Both']);
  assert.deepEqual(F.onBotJava(args).armActions,['armServo','liftMotor']);
  assert.deepEqual(F.onBotJava({...args,checked:()=>null}).armActions,[]);
  p.calibration.hub.guessed=true;
  assert.deepEqual(F.onBotJava(args).armActions,[]);
});
test('Intake requires a bounded pin duration, live calibration and one low-power encoder motor',()=>{
  const p=rollerFixture(),args=options(p,[{action:'Intake',actionSeconds:.6}]),out=F.onBotJava(args);
  assert.deepEqual(out.armActions,['intake'],out.omittedActions);
  assert.match(out.source,/roller.setPower\(0.3\)/);
  assert.match(out.source,/rollerStop/);
  assert.deepEqual(F.onBotJava({...args,checked:()=>null}).pendingActions,['Intake']);
  for(const actionSeconds of [null,.1,6]){
    const bad=F.onBotJava(options(p,[{action:'Intake',actionSeconds}]));
    assert.deepEqual(bad.armActions,[]);assert.match(bad.omittedActions,/0.25–2/);
  }
  p.mechanisms.intakes[0].withFeeder=true;
  assert.deepEqual(F.onBotJava(args).armActions,[],'a linked feeder cannot be started as a standalone roller');
  delete p.mechanisms.intakes[0].withFeeder;
  p.mechanisms.intakes[0].power=1;
  assert.deepEqual(F.onBotJava(args).armActions,[]);
});
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const skip=!fs.existsSync(path.join(__dirname,'../sim-runtime/driver/classes/deck/sim/RunBridge.class'));
test('virtual INIT requires explicit confirmation before motion',{skip},async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-joints-')),e=new SimEngine({workDir:dir,now:()=>0});
  try{
    for(const [confirmParts,cr] of [[false,false],[true,false],[true,true]]){
      const p=cr?fixture(true):rollerFixture(),info=await e.load({mechanisms:p.mechanisms,field:'empty',start,robot:p.robot,kinematics:p.kinematics,sensors:{localization:'encoders',noise:0,gyroDrift:0,scaleError:0}});
      const out=F.onBotJava(options(p,cr?undefined:[{action:'Intake',actionSeconds:.6},'Arm up','Lift up'],info.tuning,info.footprint));
      if(!cr)assert.deepEqual(out.armActions,['intake','armServo','liftMotor'],out.omittedActions);
      if(cr){
        assert.deepEqual(out.armActions,['armServo','liftMotor'],out.omittedActions);
        assert.match(out.source,/joint0.setPower\(Math.copySign/);
      }
      const launched=await e.run({kind:'opmode',files:out.files,opMode:out.opMode,confirmParts,partsCalibration:out.partsCalibration});
      assert.equal(launched.ok,true,JSON.stringify(launched));
      for(let i=0;i<1200&&e.mode==='program';i++){await e.programTick();if(/^(Done|Stopped)/.test(e.telemetry?.Phase))break;}
      assert.match(e.telemetry?.Phase||'',confirmParts?/^Done$/:/^Stopped: Confirm/,JSON.stringify(e.telemetry));
      assert.ok(Math.abs(e.truth().y-(confirmParts?(cr?72:88):40))<2);
      const {arm,lift}=e.kin.values();
      assert.ok(Math.abs(arm-(confirmParts?90:0))<3,String(arm));
      assert.ok(Math.abs(lift-(confirmParts?12:0))<.15,String(lift));
    }
  }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
});
