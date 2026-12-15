'use strict';
// Everything Torque works out from a saved Kiwi swerve (3 modules, 1 motor and 1 servo each, as the team's robot Lunala
// is): its wheels and module names, where it turns about, its Setup rows, Calibrate's chassis and TeleOp, and the
// autonomous and Pedro exports. tests/lunala-kiwi-swerve.test.cjs checks these against what the code gave before swerve
// became one family with 2, 3 or 4 modules (tests/fixtures/lunala-kiwi-swerve.json, written by this file from commit
// 12029f9: `node tests/fixtures/lunala-derive.cjs <root of that checkout> > tests/fixtures/lunala-kiwi-swerve.json`).
// It sets the browser globals the modules read, so it runs in a process of its own (the test spawns one).
const path=require('node:path'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
function derive(root){
  const ui=f=>require(path.join(root,'ui',f));
  const C=ui('sim-config.js'),H=ui('sim-hardware.js'),T=ui('sim-chassis-teleop.js'),L=ui('sim-links.js'),F=ui('sim-ftc.js'),K=ui('sim-chassis-cal.js'),P=ui('sim-planner.js'),X=ui('sim-export.js'),Pe=ui('sim-pedro.js');
  Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H,DeckChassisTeleop:T,DeckLinks:L,DeckSimFtc:F});
  // Calibrate's page as the app runs it (its browser half: create, teleopInput), with no page to draw into.
  vm.runInThisContext(fs.readFileSync(path.join(root,'ui/sim-chassis-cal.js'),'utf8'),{filename:'sim-chassis-cal.js'});const KC=globalThis.DeckChassisCal;
  const names={front:'frontPod',backLeft:'leftPod',backRight:'rightPod',steerFront:'frontPodS',steerBackLeft:'leftPodS',steerBackRight:'rightPodS',imu:'imu'};
  const abs=(id,key,port,name)=>({id,model:'analog-absolute',for:'robot.'+key,use:'position',hub:'control',port,name});
  const wiring={devices:{'robot.front':{hub:'control',port:0},'robot.backRight':{hub:'control',port:1},'robot.backLeft':{hub:'control',port:2},'robot.steerFront':{model:'axon-max-cr',hub:'control',port:0},'robot.steerBackRight':{model:'axon-max-cr',hub:'control',port:1},'robot.steerBackLeft':{model:'axon-max-cr',hub:'control',port:2}},
    sensors:[abs('sF','steerFront',0,'frontPodE'),abs('sL','steerBackLeft',2,'leftPodE'),abs('sR','steerBackRight',1,'rightPodE')]};
  const raw={drivetrain:'kiwiSwerve',length:16,width:16,driveRpm:435,wheelDiameterMm:72,appearance:'custom',devices:{...Object.fromEntries(Object.entries(names).map(([k,name])=>[k,{name}])),backRight:{name:'rightPod',reversed:true}},
    wheelPos:{front:{x:6.5,y:0.2,from:'cad'},backLeft:{x:-3.4,y:5.8,from:'cad'},backRight:{x:-3.3,y:-5.7,from:'cad'}},odometry:{imu:{scale:1.00123}},wiring};
  const robot=C.robot(raw,'ftc');
  const pid=(g,more={})=>({v:6,kP:40,leadP:.083,leadN:.071,cP:.115,cN:.085,vP:.3,vN:.4,slope:19,vmax:4.4,rP:1.1,rN:.65,zone:.0733,ease:.0092,still:.11,lag:.14,g,settle:.31,...more});
  const calibration={chassis:{steer:{at:'2026-11-19T20:00:00.000Z',zero:{frontPodE:1.214,leftPodE:.743,rightPodE:2.906}},
    pods:{front:{drive:true,left:true,right:true,sense:1,pid:pid(-1)},backLeft:{drive:true,left:true,right:true,sense:-1,pid:pid(1,{kP:36})},backRight:{drive:true,left:true,right:true,sense:1,pid:pid(-1,{cP:.12})}},
    moves:{forward:true,back:true,left:true,right:true},map:{drive:'left',turn:'right',spin:'bumpers',lock:'x',slow:'right_bumper',reset:'start'}}};
  const project={controller:'ftc',robot,sensors:{localization:'encoders'},calibration,mechanisms:{enabled:false}};
  const rows=H.rows(project);
  // As Setup hands them to Calibrate (ui/simulation.js steerEncoders): each steering with its absolute encoder.
  const steerEncoders=()=>rows.filter(r=>r.role==='steer').map(r=>{const e=rows.find(x=>x.role==='sensor'&&x.for===r.key&&x.family==='analog');return e?{key:r.key,label:r.label,servo:r.name,name:e.name,volts:H.SENSOR_MODELS[e.model]?.voltage||3.3}:null;}).filter(Boolean);
  const cal=KC.create({box:null,debug:null,project:()=>project,save(){},C,devices:()=>({actuators:[],sensors:[]}),steerEncoders,config:()=>'Lunala'});
  const input=cal.teleopInput(),dated={...input,date:'2026-11-27'};
  const ch=K.chassisOf(project,C),steer=steerEncoders();
  const start={x:24,y:24,heading:0},layout={name:'Lunala',field:'empty',width:144,height:144,start,zones:[]};
  const route=P.plan({start,zones:[],pins:[{x:72,y:24},{x:72,y:60}],style:'sharp',clearance:1},C.footprint(robot)),routeJava=X.java(route,layout,{polygon:P.polygon});
  const auto=F.onBotJava({route,layout,tuning:{},robot,localization:'encoders',routeJava,swerve:dated,autoName:'Lunala'});
  const pedro=Pe.files({route,layout,setupName:'Lunala',robot,defaultPower:.8,hardware:F.hardwareIfSupported(robot,'encoders'),tuning:{}});
  const sha=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
  return {robot,drive:C.drives.kiwiSwerve.engine,holonomic:C.drives.kiwiSwerve.holonomic,wheels:C.WHEELS_OF.kiwiSwerve,turnCentre:C.turnCentre(robot),centred:C.centredOdometry(robot),
    slots:H.DRIVE_SLOTS.kiwiSwerve,rows:rows.map(r=>({key:r.key,label:r.label,role:r.role,family:r.family,kind:r.kind,device:r.device,name:r.name,model:r.model,hub:r.hub,port:r.port})),
    driveKeys:K.driveKeys('kiwiSwerve'),chassis:{type:ch.type,swerve:ch.swerve,holonomic:ch.holonomic,motors:ch.motors},moves:K.togetherMoves(ch),pods:K.podsOf(ch,steer),steer,
    code:K.codeOf({ch,rec:calibration.chassis,steer,config:'Lunala',date:'2026-11-27'}),teleopInput:dated,teleop:T.teleopOf(dated).source,
    autoSha:sha(auto.source),autoLength:auto.source.length,pedroSha:sha(JSON.stringify(pedro.files||pedro)),checklist:Pe.checklist({mechanisms:{enabled:false},actions:[],drivetrain:'kiwiSwerve'})};
}
module.exports={derive};
if(require.main===module)process.stdout.write(JSON.stringify(derive(path.resolve(process.argv[2]||path.join(__dirname,'../..'))),null,1)+'\n');
