'use strict';
// Saved robots with the game's mechanisms, as Setup → Mechanisms stores them, and what the simulator and every export make
// of each. tests/mechanisms-unchanged.test.cjs checks that this stays exactly as it was when Setup → Mechanisms began to
// work values out from the CAD instead of asking for them: `node tests/fixtures/saved-mechanisms.cjs --write` records it.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const Mech=require('../../ui/sim-mechanisms.js'),C=require('../../ui/sim-config.js'),F=require('../../ui/sim-ftc.js'),Pedro=require('../../ui/sim-pedro.js'),P=require('../../ui/sim-planner.js'),K=require('../../ui/sim-kinematics.js');
const {SimEngine}=require('../../src/sim-engine.cjs');
// 1. A deployable ramp on its rollers and two turrets with hoods on geared servos (as Lunala was set up from its CAD).
// 2. A sweeper on both sides and a fixed shooter firing left. 3. A kicker, side rollers and a turret on a motor.
const SETUPS={
  rampTwoTurrets:{enabled:true,intakes:[{kind:'ramp',sides:['front'],reach:4.25,width:16.25,height:14.5,motor:'intake',power:1,parts:['intake v4 <1>','FRONT RAMP'],column:{a:[8.47,-6.45,3.69],b:[8.47,6.44,3.69],d:1.85},pickup:'rollers',down:.27,up:.27,servo:'ramp',downPos:0,upPos:1,travel:95}],
    shooters:[{type:'turret',pieces:'pollen',mount:'back',facing:'front',motor:'shooter',indexer:'intake',indexerKind:'motor',turretMotor:'turret',turretMotor2:'turretb',hood:'hood',at:{x:-4.92,y:-.04,z:14.33},parts:['POLLEN V2 <1>','turret final <2>']},
      {type:'turret',pieces:'nectar',mount:'front',facing:'front',motor:'shooter2',indexer:'intake',indexerKind:'motor',turretMotor:'turret2',turretMotor2:'turret2b',hood:'hood2',at:{x:4.02,y:.16,z:14.39},parts:['NECTAR V2 <1>','turret final <2>']}],
    capacity:{pollen:4,nectar:4},preload:{pollen:3},turret:{speed:669,min:-170,max:170,ticksPerDegree:4.6,kind:'servo',servoCenter:.5,servoDegrees:351.40562248995985,gears:[[100,24],[20,83]],motor:'turret'}},
  sweeperFixed:{enabled:true,intakes:[{kind:'sweeper',sides:['left','right'],reach:2,width:12,height:5,motor:'intake',power:.8,withFeeder:true}],
    shooters:[{type:'fixed',pieces:'both',mount:'right',facing:'left',motor:'shooter',motor2:'shooterB',reversed2:true,indexer:'gate',indexerKind:'gate',turretMotor:'turret'}],
    capacity:{pollen:3,nectar:1},preload:{pollen:2},transfer:{seconds:1.4},indexer:{seconds:.5,power:1,pushSeconds:.15},shooter:{hood:78,rpm:3400,ticksPerRev:28,spinUp:1,control:'velocity',power:1,tolerance:.05}},
  kickerTurretMotor:{enabled:true,intakes:[{kind:'kicker',sides:['back'],reach:6,width:9,height:4,motor:'intake',power:1,down:.5,up:.45,servo:'kicker',downPos:.1,upPos:.9},{kind:'siderollers',sides:['front'],reach:1,height:6,motor:'intake2',power:1,device:'crservo'}],
    shooters:[{type:'turret',pieces:'pollen',mount:'center',facing:'front',motor:'shooter',indexer:'indexer',indexerKind:'pusher',feedPos:.8,restPos:.2,turretMotor:'turret'}],
    turret:{speed:200,min:-120,max:150,ticksPerDegree:5.2,kind:'motor',servoCenter:.5,servoDegrees:300}}};
const hash=v=>crypto.createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex').slice(0,16);
async function outputs(raw){
  const m=Mech.sanitize(raw),robot=C.robot({},'ftc'),kin=K.sanitize({}),start={x:30,y:30,heading:0},layout={name:'Route',field:'biobuzz',width:144,height:144,start,zones:[],pins:[{x:60,y:40,action:'Intake'},{x:72,y:60,action:'Shoot'}]};
  const e=new SimEngine({workDir:fs.mkdtempSync(path.join(os.tmpdir(),'deck-mech-same-')),now:()=>0,emit(){}});
  const info=await e.load({field:'biobuzz',start,robot,controller:'ftc',mechanisms:raw,sensors:{localization:'encoders'}});
  const route=P.plan({start,zones:[],pins:layout.pins,style:'spline',clearance:1},info.footprint,info.fieldZones,info.bounds);
  const out={sanitized:m,engine:Mech.engineSpec(m),actions:Mech.actions(m),target:Mech.target(m,'biobuzz','red'),loaded:{mechanisms:info.mechanisms,target:info.target,footprint:info.footprint},
    hardware:F.mechanismHardware(m),devices:F.mechanismDevices(m,robot,kin),config:hash(F.robotConfiguration({robot,localization:'encoders',mechanisms:m,kinematics:kin}).xml),checklist:F.checklist({mechanisms:m,actions:['Intake','Shoot']})};
  try{const files=Pedro.files({route,layout,mechanisms:m,kinematics:kin,localization:'encoders',target:info.target,robot:info.robot,setupName:'Saved',hardware:F.hardwareIfSupported(info.robot,'encoders'),tuning:null}).files;out.pedro=Object.fromEntries(Object.entries(files).map(([k,v])=>[k,hash(v)]));}catch(err){out.pedro=String(err.message);}
  // The simulator with them: a few seconds of the robot intaking and shooting from the start.
  e.mechCmd={intake:true,spin:true,aim:true,feed:true};const trace=[];for(let i=0;i<240;i++){e.tick({forward:.2,strafe:0,turn:.1});if(i%40===39){const s=e.mech?.state?.();trace.push(s?JSON.parse(JSON.stringify(s,(k,v)=>typeof v==='number'?+v.toFixed(4):v)):null);}}
  out.sim=hash(trace);return out;}
async function all(){const out={};for(const [k,v] of Object.entries(SETUPS))out[k]=JSON.parse(JSON.stringify(await outputs(v)));return out;}
module.exports={SETUPS,outputs,all,file:path.join(__dirname,'saved-mechanisms.json')};
if(require.main===module&&process.argv.includes('--write'))all().then(o=>{fs.writeFileSync(module.exports.file,JSON.stringify(o,null,1)+'\n');console.log('wrote',module.exports.file);});
