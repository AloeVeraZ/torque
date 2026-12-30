'use strict';
// Setup's page code (ui/simulation.js) sits inside a page-sized closure, so each test runs the functions it is about, taken from
// the source, with the names they use given to them; any other name answers to anything and does nothing.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const lines=fs.readFileSync(path.join(__dirname,'../ui/simulation.js'),'utf8').split('\n');
const C=require('../ui/sim-config.js'),P=require('../ui/sim-sensor-place.js'),R=require('../ui/sim-robot-model.js'),MECH=require('../ui/sim-mechanisms.js'),X=require('../ui/sim-export.js');
// The statement that starts on the line matching `start` (a function's name, or a pattern).
function take(start){const re=typeof start==='string'?new RegExp(`^\\s*((async )?function ${start}\\(|(const|let) ${start}=)`):start,i=lines.findIndex(l=>re.test(l));assert.ok(i>=0,`${start} is in simulation.js`);
  for(let j=i+1;j<=i+200;j++){const text=lines.slice(i,j).join('\n');try{new Function(text);return text;}catch{}}throw Error(`no end found for ${start}`);}
const any=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>'':k==='then'?undefined:any(),apply:()=>any(),set:()=>true});
// run(starts, scope): the statements in one closure over `scope`, which they read and write; returns the named functions.
function run(starts,scope,give){const named=give??starts.filter(s=>typeof s==='string');
  const proxy=new Proxy(scope,{has:(t,k)=>k in t||!(k in globalThis),get:(t,k)=>k in t?t[k]:k===Symbol.unscopables?undefined:any()});
  return new Function('S',`with(S){${starts.map(take).join('\n')}\nreturn {${named.join(',')}};}`)(proxy);}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(r=>setImmediate(r));
// Every element asked for, made once.
const page=()=>{const els={},$=s=>els[s]??={hidden:false,value:'',textContent:'',classList:{add(){},remove(){},toggle(){}},focus(){}};return {$,els};};

test('the wheel type picked as Other on one robot does not stick to the next one',()=>{
  const {$,els}=page(),K=MECH.KIT,S={$,MECH,document:{},project:{setupId:'a',robot:{drivetrain:'mecanum',wheelDiameterMm:104}},settle(){},entered(){},robotPanel(){}};
  const {wheelTypePanel}=run(['wheelTypePanel',/^\s*\$\('#sim-wheel-type'\)\.onchange=/],S,['wheelTypePanel']);
  els['#sim-wheel-type']??=$('#sim-wheel-type');els['#sim-wheel-type'].onchange({target:{value:'other'}});
  assert.equal(els['#sim-wheel-box'].hidden,false);
  S.project={setupId:'b',robot:{drivetrain:'mecanum',wheelDiameterMm:K.wheels[0].mm}};wheelTypePanel();
  assert.equal(els['#sim-wheel-box'].hidden,true);assert.equal(els['#sim-wheel-type'].value,String(K.wheels[0].mm));
});

test('the unplugged robot leaves no "not on this robot yet" note behind',()=>{
  const {$,els}=page(),S={$,project:{controller:'ftc',planUnsent:true,robot:{}},setupRoot:{hidden:false},setupRobot:null,setupRead:null,setupConn:null,setupShown:true,sampleOn:()=>true,calHtml(){},window:any(),document:{}};
  const {setupRender}=run(['setupRender'],S);$('#rs-unsent').hidden=$('#rs-unsent-use').hidden=false;setupRender();
  assert.equal(els['#rs-unsent'].hidden,true);assert.equal(els['#rs-unsent-use'].hidden,true);
});

test('a CAD part marked Turret stays Turret, and Kicker stays Kicker after a reload',()=>{
  const S={MECH,model:{geometry:null},project:{model:{parts:[]}},partsOf:()=>({under:()=>new Set()}),M:()=>({meshesBox:()=>[0,0,0,1,1,1]}),setUpFromCad:()=>null,status(){},partSel:null};
  const {assignPart,choiceOf,modelMeta}=run(['ROLES','choiceOf','bare','assignPart','modelMeta'],S,['assignPart','choiceOf','modelMeta']);
  const reload=()=>modelMeta({id:'0'.repeat(32)+'.glb',parts:S.project.model.parts}).parts[0];
  assignPart({key:'t',name:'Turret <1>',children:[]},'turret');assert.equal(choiceOf(S.project.model.parts[0]),'turret');assert.equal(choiceOf(reload()),'turret');
  S.project.model.parts=[];assignPart({key:'t',name:'Turret <1>',children:[]},'shooter:pollen');assert.equal(choiceOf(reload()),'shooter:pollen');
  S.project.model.parts=[];assignPart({key:'k',name:'Arm <1>',children:[]},'kicker');assert.equal(choiceOf(reload()),'kicker');
});

test('swapped motor names keep each wheel on the port it was checked on',async()=>{
  const names=['fl','fr','bl','br'],keys=['frontLeft','frontRight','backLeft','backRight'],port=['fr','fl','bl','br'];
  const S={readout:names.map((name,i)=>({name,hub:'control',port:port.indexOf(name)})),autoSim:()=>false,activeConfig:()=>({name:'Team',xml:''}),setupConn:{},setupRead:{},confirm:()=>true,calKeepRead:f=>f(),
    project:{robot:{devices:{},wiring:{hubs:{expansion:false}}},calibration:{}},configReadout:()=>S.readout,wheelPlan:()=>({renames:{fr:'fl',fl:'fr'},rows:keys.map((key,i)=>({key,name:port[i],to:names[i],direction:'FORWARD'}))}),
    RobotConfig:{withMotorNames:()=>'',configurationName:n=>n,copyName:n=>n},window:{DeckFieldAuto:{renameFound(){}}},wheelChecked(){},applyWiring(w){S.project.robot.wiring=w;},
    putConfiguration:async()=>{S.readout=names.map((name,i)=>({name,hub:'control',port:i}));return {ok:true};}};
  const {putWheelNames}=run(['putWheelNames','chassisToSimulate'],S);assert.equal((await putWheelNames({})).ok,true);
  assert.deepEqual(keys.map(k=>S.project.robot.wiring.devices['robot.'+k].port),[0,1,2,3]);
});

// Calibrate's mechanism panels: one motor on a lift, its record, and what Torque Debug is sent.
function calRig(rec={}){
  const {$,els}=page(),m={id:'lift',name:'Lift',template:'T1',row:{name:'lift'},feedback:{},sensors:[]},on={},box={dataset:{html:'old'},addEventListener:(type,fn)=>{on[type]=fn;}};els['#cal-gates']=box;let now=0,at=0;const heard=[],sent=[];
  const S={$,m,sent,TU:require('../ui/sim-tune.js'),finite:Number.isFinite,mechRun:null,mechOff(){},calTemp:{setup:'a'},calOpen:{},performance:{now:()=>now},tuningFrameAt:0,calTargetKey:()=>'robot',calKey:()=>'m:lift:pos',calCmd:()=>'M',calFix:v=>String(v),calUnit:()=>'°',
    project:{setupId:'a',robot:{},mechanisms:{shooter:{}},calibration:{mechs:{lift:{range:{lo:-1000,hi:1000},transform:{perTurn:1},...rec}}}},calRec:id=>S.project.calibration.mechs[id],calTransform:(_m,r)=>r.transform,calUnitsNow:()=>at,calMechList:()=>[m],calGates(){S.drawn=(S.drawn||0)+1;},calRender(){},calSave(){},
    window:{DeckHardware:{MODELS:{}},DeckWiring:{state:()=>({rows:[]})}},liveDebug:{listen:fn=>{heard.push(fn);return ()=>{};},running:()=>true,values:()=>({'m:lift:pos':at}),send:async l=>{sent.push(l);},record:async()=>[]}};
  S.calWait=async ms=>{S.tuningFrameAt=now+=ms;const p=+(sent.at(-1)||'').split('\t')[2]||0;at+=p>.1?5:p<-.05?-5:0;for(const f of heard)f({t:now},{'m:lift:pos':at});S.during?.();};
  return {S,els,box,on,at:v=>{at=v;}};
}
test('the hold measured by the ramps is kept when something else saves Calibrate meanwhile',async()=>{
  const {S}=calRig(),{calRamp}=run(['calRamp'],S);S.during=()=>{S.project.calibration=structuredClone(S.project.calibration);};
  await calRamp(S.m);assert.ok(S.project.calibration.mechs.lift.ff?.kS>0,'the result went to a record nothing reads');
});
test('a gain that is not a number keeps the last good one, says so in its box, and is never sent',async()=>{
  const {S,on}=calRig({pid:{kP:.02,kI:0,kD:0,tolerance:2,from:0,target:45}}),{calStep}=run(['calFree','calPid','calStep',/^\s*\$\('#cal-gates'\)\?\.addEventListener\('change'/],S,['calStep']);
  const type=v=>{const el={dataset:{calP:'kP',calMech:'lift'},type:'number',value:Number.isFinite(v)?String(v):'',valueAsNumber:v,setCustomValidity(t){this.why=t;},reportValidity(){this.said=this.why;}};on.change({target:el});return el;};
  type(.05);const el=type(NaN);assert.equal(el.value,'0.05');assert.match(el.said,/number.*0\.05/);
  await calStep(S.m);assert.equal(S.sent.filter(l=>l.startsWith('Q')).length,2);for(const l of S.sent)assert.doesNotMatch(l,/NaN|undefined/);assert.equal(+S.sent.find(l=>l.startsWith('Q')).split('\t')[5],.05);
  S.sent.length=0;S.calTemp.lift.pid={kP:undefined};await calStep(S.m);assert.deepEqual(S.sent.filter(l=>l.startsWith('Q')),[]);assert.match(S.calTemp.lift.step.text,/number/);
  delete S.calTemp.lift.pid;S.project.calibration.mechs.lift.transform={analog:true,v0:0,v1:3,u0:90,u1:90};await calStep(S.m);assert.deepEqual(S.sent.filter(l=>l.startsWith('Q')),[]);
});
test('gains, marks and readings still being worked on stay with their robot',()=>{
  const {S}=calRig();delete S.calGates;S.calTemp.lift={pid:{kP:9},mark:4};const {calGates}=run(['calGates'],S);
  S.$=()=>null;calGates();assert.equal(S.calTemp.lift?.pid.kP,9);S.project.setupId='b';calGates();assert.equal(S.calTemp.lift,undefined);
});
test('a turn the other way round measures the same scale',()=>{
  const {S,on,at}=calRig();run([/^\s*\$\('#cal-gates'\)\?\.addEventListener\('click'/],S,[]);
  const press=act=>on.click({target:{closest:q=>q==='[data-cal-act]'?{dataset:{calAct:act,calMech:'lift'}}:null}});
  S.calTemp.lift={mark:0,actual:90};at(-45);press('g3-check');assert.equal(S.calTemp.lift.check.read,45);assert.equal(S.calTemp.lift.check.error,-.5);
  press('g3-scale');assert.equal(S.project.calibration.mechs.lift.transform.ratio,.5);
});
test('the constants file shown and copied follows what is measured after it was opened',async()=>{
  const {S,on}=calRig({gates:{G8:{}}}),copied=[];let saved='first';Object.assign(S,{TU:{constants:()=>saved},navigator:{clipboard:{writeText:async t=>{copied.push(t);}}}});
  run([/^\s*const calJava=/,/^\s*\$\('#cal-gates'\)\?\.addEventListener\('click'/],S,[]);const press=act=>on.click({target:{closest:q=>q==='[data-cal-act]'?{dataset:{calAct:act}}:null}});
  press('g8-java');saved='second';press('g8-copy');assert.deepEqual(copied,['second']);
});
test('Capture can be pressed again after the readings could not be recorded',async()=>{
  const {S,on}=calRig();S.CSS={escape:v=>v};S.$('#cal-gt-lift').value='d:beam';S.liveDebug.record=()=>Promise.reject(Error('The robot disconnected.'));
  run([/^\s*\$\('#cal-gates'\)\?\.addEventListener\('click'/],S,[]);const b={dataset:{calAct:'gt-cap',calMech:'lift',which:'a'}};
  const loud=()=>{};process.once('unhandledRejection',loud);on.click({target:{closest:q=>q==='[data-cal-act]'?b:null}});assert.equal(b.disabled,true);await tick();await tick();process.off('unhandledRejection',loud);assert.equal(b.disabled,false);
});
test('a box in Calibrate shows the value Torque kept, not the one it refused',()=>{
  const {S,els}=calRig(),on={},box=S.$('#cal-mechs');Object.assign(box,{dataset:{html:'same'},addEventListener:(t,f)=>{on[t]=f;}});S.calRender=()=>{S.seen=box.dataset.html;};
  run([/^\s*\$\('#cal-mechs'\)\.addEventListener\('change'/],S,[]);on.change({currentTarget:box,target:{dataset:{calSet:'shooter.rpm'},valueAsNumber:NaN}});assert.equal(S.seen,undefined);assert.ok('seen' in S);
  const gates=calRig({transform:{cpr:28}});gates.S.calSave=()=>{gates.S.seen=gates.box.dataset.html;};run([/^\s*\$\('#cal-gates'\)\?\.addEventListener\('change'/],gates.S,[]);
  gates.on.change({currentTarget:gates.box,target:{dataset:{calT:'cpr',calMech:'lift'},type:'number',value:'',valueAsNumber:NaN}});assert.equal(gates.S.seen,undefined);
});

// ---- Simulate
test('a robot log is compared again when the route changes under it',()=>{
  let route={n:1},n=0;const S={robotLog:{data:{},route:{n:1}},L:()=>({route}),drawRobotLog(){n++;S.robotLog.route=route;},logRefresh:null};S.robotLog.route=route;
  run([/^\s*logRefresh=/],S,[]);S.logRefresh();assert.equal(n,0);route={n:2};S.logRefresh();S.logRefresh();assert.equal(n,1);
  assert.match(take('draw'),/logRefresh\?\.\(\)/);assert.match(take('drawRobotLog'),/robotLog\.route=/);
});
test('a video filmed to the end of a run keeps that run’s frames when the next run starts first',async()=>{
  let frames=[{time:0},{time:1}],shown=null;const stop=deferred(),S={runData:{frames:()=>frames},video:{began:0},videoShow:{view:'3d',from:0},videoRec:{stop:()=>stop.promise,close(){}},project:{practice:{mode:'match'}},showTake:(...a)=>{shown=a[4];}};
  const {endLive}=run(['endLive'],S),done=endLive(0);frames=[];stop.resolve({});await done;assert.deepEqual(shown,[{time:0},{time:1}]);
});
test('a run that never started does not open the video editor after some later one',()=>{
  const S={openAfterRun:true,runState:'starting',ready:false,runReady:()=>S.ready,video:{}};run([/^\s*videoCheck=event=>/],S,[]);
  S.videoCheck();assert.equal(S.openAfterRun,true);S.runState='idle';S.ready=true;S.videoCheck();assert.equal(S.openAfterRun,true,'a run that did end still opens it');
  S.ready=false;S.videoCheck();assert.equal(S.openAfterRun,false);
});
test('Run and film asks for the editor once its run has started',()=>{
  const {$}=page(),on={},d=$('#sim-video-run');Object.assign(d,{querySelector:()=>({}),addEventListener:(t,f)=>{on[t]=f;},showModal(){}});
  const S={$,openAfterRun:false,runState:'idle',runReady:()=>false,setupGate:()=>null,video:{},project:{practice:{mode:'teleop'}},selectTab(){S.videoCheck();}};$('#sim-run').click=()=>{S.runState='starting';S.videoCheck();};
  const {editRun}=run([/^\s*videoCheck=event=>/,'editRun'],S);void editRun();d.returnValue='run';on.close();assert.equal(S.openAfterRun,true);
});
test('a check in Electronics holds Chassis tuning’s own buttons',()=>{
  const text=lines.find(l=>/^\s*chassisCal=window\.DeckChassisCal/.test(l)),code=/motorsOn:driveMotorsOn,blocked:(\(\)=>.*?),debug:/.exec(text)[1],held=(...a)=>new Function('calLease','swerveRun','linksCal','swerveSim=()=>false','return ('+code+')()')(...a);
  assert.match(held(null,null,null,()=>true),/^Connect the robot/);
  assert.equal(held(null,null,{busy:()=>false}),'');assert.match(held(null,null,{busy:()=>true}),/^Another check is using the robot\./);assert.equal(held(null,null,null),'');
});

// A lift with named positions and a saved action, and two routes whose pin and path use them.
function named(){
  const K=require('../ui/sim-kinematics.js'),planner=require('../ui/sim-planner.js'),pins=()=>[{x:1,y:2,...planner.pinEffects({steps:[{action:'Lift up',seconds:1},{action:'Shoot'},{action:'Score high'}],path:{steps:[{action:'lift to 12'}]}})}];
  const kin=()=>K.sanitize({joints:[{id:'lift',name:'Lift',type:'prismatic',axis:[0,0,1],lower:0,upper:30,states:{up:20,down:0},drive:{signal:'action'}}],actuators:[{id:'lift_motor',name:'Lift',joint:'lift',kind:'dcmotor'}],actions:[{name:'Score high',steps:[{actuator:'lift_motor',command:{state:'up'}}]}]});
  const layout=id=>({id,field:'empty',width:144,height:144,start:null,zones:[],pins:pins(),route:{},tested:{}}),S={MECH,planner,window:{DeckKinematics:K},project:{setupId:'a',layouts:[layout('1'),layout('2')],kinematics:kin(),mechanisms:{}},planHistories:new Map(),lastPlan:null,snapshot:()=>structuredClone({...S.project,setups:undefined}),sanitize:v=>v,save(){S.saves=(S.saves||0)+1;}};
  S.L=()=>S.project.layouts[0];S.PLAN_KEYS=['start','zones','pins','clearance','style','rotate','alliance'];const fns=run(['planKey','partsRenamed','tileRename','ROBOT_SKIP','robotState','robotHistory','recordRobot','stepRobot'],S,['partsRenamed','tileRename','planKey','robotHistory','recordRobot','stepRobot']);
  return {S,K,...fns,words:()=>S.project.layouts.map(l=>[...l.pins[0].steps,...l.pins[0].path.steps].map(s=>s.action))};
}
test('a renamed mechanism keeps its name on every route, and Undo puts both back',async()=>{
  const {S,tileRename,stepRobot,recordRobot,words}=named(),old=['Lift up','Shoot','Score high','lift to 12'],fresh=['Elevator up','Shoot','Score high','Elevator to 12'];recordRobot();
  S.project.layouts[1].pins.push({x:0,y:0,steps:[],path:{steps:[]}});const plain=S.project.layouts[1].pins[1];tileRename('kin:lift','Elevator');recordRobot();
  assert.deepEqual(words(),[fresh,fresh]);assert.match(S.project.layouts[0].pins[0].action,/^Elevator up 1 s then Shoot/);assert.equal(S.project.layouts[1].route,null);assert.equal(S.project.layouts[1].tested,null);assert.deepEqual(plain,{x:0,y:0,steps:[],path:{steps:[]}});
  await stepRobot(true);assert.equal(S.project.kinematics.joints[0].name,'Lift');assert.deepEqual(words().map(w=>w.map(x=>x.toLowerCase())),[old,old].map(w=>w.map(x=>x.toLowerCase())));
  await stepRobot(false);assert.deepEqual(words(),[fresh,fresh]);
});
test('a renamed position or saved action keeps its name on every route',()=>{
  const {S,K,partsRenamed,words}=named(),was=S.project.kinematics,k=structuredClone(was);K.renameState(k,k.joints[0],'up','top');k.actions[0].name='Score low';S.project.kinematics=K.sanitize(k);partsRenamed(was);
  assert.deepEqual(words()[1],['Lift top','Shoot','Score low','lift to 12']);
  const gone=S.project.kinematics,d=structuredClone(gone);d.actions=[];d.joints[0].states={};d.actuators[0].states&&(d.actuators[0].states={});S.project.kinematics=K.sanitize(d);partsRenamed(gone);assert.deepEqual(words()[1],['Lift top','Shoot','Score low','lift to 12'],'a deleted one is not renamed to something else');
});
test('a new name too long for a step leaves the old words, never a shorter move',()=>{
  const {S,tileRename}=named(),p=S.project.layouts[0].pins[0];p.path.steps[0].action='Lift to 120';tileRename('kin:lift','A lift with a very long name on the b');assert.equal(p.path.steps[0].action,'Lift to 120');
});
test('Chassis tuning is drawn again once a check in Electronics ends',()=>{
  let busy=true,drawn=0;const S={linksHeld:false,runShown:0,linksCal:{busy:()=>busy},chassisCal:{refresh(){drawn++;}},runsGoing:()=>false,checksGoing:()=>false,window:{deckRun:()=>false},runBanner:{hidden:true,querySelector:()=>null},document:any()},{runTick}=run(['runTick'],S);
  runTick();assert.equal(drawn,0);busy=false;runTick();runTick();assert.equal(drawn,1);
});
test('Undo in Path planning keeps the new name of a mechanism renamed since',()=>{
  const {S,planKey,tileRename}=named(),state=()=>JSON.stringify(S.PLAN_KEYS.map(k=>S.project.layouts[0][k]??null));
  S.planHistories.set(planKey(),{undo:[state()],redo:[]});S.lastPlan={key:planKey(),state:state()};tileRename('kin:lift','Elevator');
  assert.equal(JSON.parse(S.planHistories.get(planKey()).undo[0])[2][0].steps[0].action,'Elevator up');assert.equal(S.lastPlan.state,state(),'the rename is not a step of its own');
});

// Which hub is which: a pretend Torque Debug whose install, start and pulse answer when the test says so.
function hubTestRig(){
  const gates={install:[],start:[],pulse:[]},log=[],wait=name=>()=>{const d=deferred();gates[name].push(d);log.push(name);return d.promise;};
  const S={hubTest:null,setupRender(){},detectLink:async()=>{},setupFail:m=>log.push('fail '+m),RUN_FIRST:'',project:{robot:{wiring:{}},calibration:{}},window:{DeckHubSetup:{testSteps:()=>[{hub:'expansion',device:{command:'S',name:'arm'}},{hub:'control',device:null}]}},
    liveDebug:{install:wait('install'),start:wait('start'),pulse:wait('pulse'),stop:async()=>{log.push('stop');},send:async c=>{log.push('send '+c);},latest:()=>({frame:{}}),running:()=>true}};
  const {hubTestAct}=run(['hubTestAct'],S);return {S,gates,log,act:hubTestAct};
}
test('a hub test canceled while it is being built does not start under the next warning',async()=>{
  const {S,gates,log,act}=hubTestRig();await act('begin');const old=act('go');await tick();await act('cancel');await act('begin');
  gates.install[0].resolve(true);await tick();gates.start[0]?.resolve();await old;
  assert.equal(S.hubTest.stage,'confirm');assert.ok(!log.includes('start'));
  const wiped=hubTestRig();await wiped.act('begin');const first=wiped.act('go');await tick();await wiped.act('cancel');await wiped.act('begin');wiped.gates.install[0].resolve(false);await first;
  assert.equal(wiped.S.hubTest.stage,'confirm');assert.ok(!wiped.log.some(l=>l.startsWith('fail')));
});
test('a hub test canceled while it is starting is stopped again once it has started',async()=>{
  const {S,gates,log,act}=hubTestRig();await act('begin');const old=act('go');await tick();gates.install[0].resolve(true);await tick();await act('cancel');const at=log.length;gates.start[0].resolve();await old;
  assert.equal(S.hubTest,null);assert.ok(log.slice(at).includes('stop'));
});
test('Next while a hub’s motor still moves puts nothing on the next step, and a canceled move sends nothing more',async()=>{
  const {S,gates,log,act}=hubTestRig();await act('begin');const go=act('go');await tick();gates.install[0].resolve(true);await tick();gates.start[0].resolve();await go;
  const move=act('run');await tick();await act('next');gates.pulse[0].resolve({changes:[{text:'encoder A'}]});await move;
  assert.equal(S.hubTest.at,1);assert.equal(S.hubTest.ran,false);assert.equal(S.hubTest.note,'');assert.equal(S.hubTest.running,false);
  S.hubTest={...S.hubTest,at:0};const again=act('run');await tick();await act('cancel');const at=log.length;gates.pulse[1].resolve({changes:[]});await again;
  assert.equal(S.hubTest,null);assert.ok(!log.slice(at).some(l=>l.startsWith('send')));
});
test('a hub under test that leaves the wiring ends the test instead of stopping Setup from drawing',()=>{
  let stopped=0;const hubs={expansion:{label:0}},S={window:{DeckHubSetup:{needsTest:()=>[]},DeckHardware:{wiringOf:()=>({hubs}),HUBS:{},hubsOfKind:()=>[]},DeckWiring:{esc:String}},project:{robot:{}},
    hubTest:{stage:'steps',steps:[{hub:'servoHub',kind:'servoHub',device:null}],at:0},liveDebug:{stop:async()=>{stopped++;}}};
  const {setupTestHtml}=run(['setupTestHtml','W_esc'],S,['setupTestHtml']);
  assert.equal(setupTestHtml(),'');assert.equal(S.hubTest,null);assert.equal(stopped,1);
});

test('the Test robot built for one robot is not written onto another opened meanwhile',async()=>{
  const gate=deferred(),mine={id:'mine'},S={project:{setupId:'a',model:null,robot:{appearance:'custom'},kinematics:{joints:[]}},window:{DeckTestRobot:{NAME:'Test robot',MODEL:{},metaParts:()=>[],kinematics:()=>({joints:[]})},DeckKinematics:{sanitize:v=>v}},
    api:{simFile:name=>name==='test-robot'?gate.promise:Promise.resolve({id:'testmodel'})},three:async()=>{},M:()=>({bodyFromImport:async()=>({}),toGlb:async()=>0,meta:v=>v}),modelCache:new Map(),MECH,save(){},joints:()=>({joints:[]})};
  S.testRobotParts=()=>!S.project.model;const {testRobot}=run(['storeGenerated','testRobot'],S);
  const made=testRobot();S.project={setupId:'b',model:mine,robot:{appearance:'custom'},kinematics:{joints:[]}};gate.resolve({name:'Test robot'});await made;
  assert.equal(S.project.model,mine);
});

test('a kit model that failed to load is offered again',async()=>{
  let fails=true,now=0;const builtins=new Set(['strafer']),placeModel=()=>{};
  const S={api:{web:true,simFile:async()=>{if(fails)throw Error('offline');return {bytes:0,meta:{}};}},assetsReady:null,native:true,builtins,modelCache:new Map(),kitLoading:new Map(),model:null,status(){},oldStarter:()=>false,kitless:()=>false,presetCad:()=>null,testRobotParts:()=>false,
    project:{model:null,robot:{appearance:'strafer'},controller:'ftc',mechanisms:{},robotPreset:null},window:{DeckTestRobot:{NAME:'Test robot'}},appearanceOptions(){},PR:()=>null,three:async()=>{},Date:{now:()=>now},kitCad:()=>({}),chassisFootprint:()=>({}),view3d:null,M:()=>({builtin:async()=>({}),place:()=>({}),silhouette:()=>0})};
  const {placeModel:place}=run(['placeModel'],S);await place();assert.equal(S.model,null);fails=false;now+=60000;await place();assert.equal(S.model?.builtin,'strafer');
});

test('Put on the robot is remembered when a robot setting changes while it is sent',async()=>{
  const gate=deferred(),S={setupConn:{host:'usb'},setupRead:{},setupRobot:{},virtualUnsaved:()=>false,virtualConfig:()=>({name:'Torque',xml:''}),RobotConfig:{withHubImus:x=>x},confirm:()=>true,api:{robotLink:()=>gate.promise},save(){},
    setupAct:async(_,fn)=>{await fn();return true;},setupSwitch:async()=>{},setupNote(){},project:{setupId:'a',planUnsent:true}};
  const {virtualPush}=run(['virtualPush'],S);const sent=virtualPush();S.project={...S.project};gate.resolve();await sent;
  assert.equal(S.project.planUnsent,'Torque');
});

test('another robot starts with no Place it as the … button and no part being placed',()=>{
  const S={saidFor:'',saidSetup:null,project:{setupId:'a'},wheelsSaid:'',itemSaid:{},podAs:{},chassisAdding:false,trainSaid:[],wheelPlacing:null,mechPlacing:null,cardFocus:null,$:()=>null};
  const {forgetSaid}=run(['forgetSaid'],S);forgetSaid();
  Object.assign(S,{podAs:{'pod:par':{}},wheelPlacing:'frontLeft',mechPlacing:'column:0',cardFocus:'x',project:{setupId:'b'}});forgetSaid();
  assert.deepEqual([S.podAs,S.wheelPlacing,S.mechPlacing,S.cardFocus],[{},null,null,null]);
});

test('boards are looked for again once the CAD is turned',()=>{
  let turned=false;const S={project:{model:{id:'m'}},model:{holder:{}},joints:{placed:()=>true,toRobot:([x,y,z])=>turned?[-x,-y,z]:[x,y,z],sensorsFromCad:()=>[turned?'after':'before']},boardsFound:null};
  const {cadBoards}=run(['cadBoards'],S);assert.deepEqual(cadBoards(),['before']);turned=true;assert.deepEqual(cadBoards(),['after']);
});

test('a copy of the open robot goes after the original even when the autosave runs while it is named',async()=>{
  const data=()=>({layouts:[]}),S={project:{setups:[{id:'a',name:'A',data:data()},{id:'b',name:'B',data:data()}]},save(){},chassisProblem:()=>null,keepVirtualDraft:()=>true,window:{TorqueWorkspace:{}},refreshSetupNames:async()=>true,
    freeSetupName:()=>'B copy',askSetupName:async()=>{S.project.setups[1]={...S.project.setups[1]};return 'B copy';},newId:()=>'c',builtin:()=>false,switchSetup:async()=>{},status(){}};
  const {cloneSetup}=run(['cloneSetup'],S);await cloneSetup('b',true);
  assert.deepEqual(S.project.setups.map(s=>s.id),['a','b','c']);
});

test('a robot file with a package name the export refuses still gets a new route’s class name',()=>{
  let calls=0;const S={project:{layouts:[],export:{packageName:'com.Team.code',className:'PlannedRoute'}},exporter:{validName:(c,p)=>{if(++calls<500)X.validName(c,p);}}};
  S.project.layouts=[{id:'1'}];const {pathClassName}=run(['pathClassName'],S);
  assert.equal(pathClassName('Route 2'),'Route2');assert.ok(calls<500);
});

test('a CAD dropped while another is read wins over the slower one',async()=>{
  const {$}=page(),S={$,project:{setupId:'a',setupName:'A',robot:{},mechanisms:{intakes:[],shooters:[]},controller:'motionmodule'},importDropped(){},importProgress:null,three:async()=>{},
    api:{simFile:async(_,a)=>({id:a.name})},M:()=>({bodyFromImport:async r=>({geometry:r.name,parts:1}),toGlb:async g=>g,meta:v=>v}),MECH,builtins:new Set(),modelCache:new Map(),setUpFromCad:()=>null,sizeFromModel:()=>null,chassisOnly:()=>true,importStatus(){},C,cadOffered:()=>null,placeModel:Object.assign(async()=>{},{}),model:null};
  const {importModel}=run(['importModel'],S),slow=deferred(),first=importModel(()=>slow.promise),second=importModel(async()=>({name:'second.glb'}));await second;slow.resolve({name:'first.step'});await first;
  assert.equal(S.project.model.name,'second.glb');
  const a=S.project,reading=deferred(),pending=importModel(()=>reading.promise);
  S.project={...a,setupId:'b',setupName:'B'};
  await importModel(async()=>({name:'b.glb'}));
  assert.equal(S.project.model.name,'b.glb');
  S.project=a;
  await importModel(async()=>{throw Error('Bad file');});
  reading.resolve({name:'a.step'});await pending;assert.equal(a.model.name,'a.step');
});

test('a CAD with one forward-rolling pod is not said to have none on the right parallel wheel',()=>{
  const S={kitPreset:()=>null,SENSE_PLACING:{odometry3:['pod:par_left','pod:par_right','pod:perp']},project:{sensors:{localization:'odometry3'}},model:{holder:{}},cadPods:()=>[{measures:'forward',y:1},{measures:'sideways',y:0}],roleOf:k=>k==='pod:perp'?'y':'x',sayFor:(_,t)=>t};
  const {findPod}=run(['findPod'],S),said=findPod('pod:par_right');assert.doesNotMatch(said,/None of the pods/);assert.match(said,/only one pod/);
});

// A robot with places from its CAD, one typed pod and one typed wheel.
function turning(){
  const pos={x:3,y:5},S={C,SP:()=>P,MECH,project:{controller:'ftc',sensors:{localization:'fused'},robot:C.robot({wheelPos:{frontLeft:{x:6,y:7,from:'cad'},frontRight:{x:6,y:-7}},
    sensorPlace:{imu:{kind:'controlHub',x:4,y:1,z:3,from:'cad'},pinpoint:{x:2,y:3,from:'cad',a:'up',b:'right'},otos:{from:'cad',at:[1,2,-90]},boards:{navx1:{...pos,from:'cad',clicked:true,a:'forward',b:'up'},expansion:{x:1,y:2,from:'typed'}},pods:{x:{rolls:'forward',at:[1,2]},y:{rolls:'sideways',at:[3,4]}}},
    odometry:{otos:{x:1,y:2,heading:-90},pinpoint:{xForward:1,xOffset:2,yOffset:9,yLeft:4}},hubLogo:'up',hubUsb:'forward'},'ftc')},podAs:{a:1},itemSaid:{a:'b'},wheelsSaid:'x'};
  return {S,turnPlaces:run(['turnPlaces'],S).turnPlaces};
}
test('turning the CAD’s front turns the sensors found in it, and leaves typed places alone',()=>{
  const {S,turnPlaces}=turning(),before=P.of(S.project.robot,C),said=turnPlaces(1),r=S.project.robot,now=P.of(r,C),mid=p=>P.middle(p);
  // One quarter turn to the left, as DeckRobotModel.turnBetween counts them.
  for(const k of ['imu','pinpoint','navx1','otos']){assert.ok(Math.abs(mid(now[k]).x+mid(before[k]).y)<.01,k+' x');assert.ok(Math.abs(mid(now[k]).y-mid(before[k]).x)<.01,k+' y');}
  assert.equal(now.navx1.a,'left');assert.equal(now.navx1.clicked,true);assert.equal(now.otos.from,'cad');assert.equal(r.odometry.otos.heading??0,0);
  assert.deepEqual([r.hubLogo,r.hubUsb],['up','forward']);assert.deepEqual([r.sensorPlace.boards.expansion.x,r.sensorPlace.boards.expansion.y],[1,2]);
  assert.deepEqual(Object.keys(r.wheelPos),['frontRight']);
  const o=C.odometryOf(r).pinpoint,d=C.odometryOf({}).pinpoint;assert.deepEqual([o.xForward,o.xOffset],[d.xForward,d.xOffset]);
  // The Y pod's number was typed over (9, not the CAD's 3): it stays.
  assert.deepEqual([o.yOffset,o.yLeft],[9,4]);
  assert.match(said,/find or click/);assert.deepEqual([S.podAs,S.itemSaid,S.wheelsSaid],[{},{},'']);
});
test('a new top clears what came from the CAD, and only that',()=>{
  const {S,turnPlaces}=turning();turnPlaces(null);const r=S.project.robot,now=P.of(r,C);
  for(const k of ['imu','pinpoint','navx1'])assert.equal(now[k].placed,false,k);
  assert.deepEqual([r.sensorPlace.boards.expansion.x,r.sensorPlace.boards.expansion.y],[1,2]);assert.deepEqual(Object.keys(r.wheelPos),['frontRight']);assert.deepEqual([r.hubLogo,r.hubUsb],['up','forward']);
});
test('a turn of nothing changes nothing, and the pods’ CAD places are kept with the robot',()=>{
  const {S,turnPlaces}=turning(),was=JSON.stringify(S.project.robot);assert.equal(turnPlaces(0),'');assert.equal(JSON.stringify(S.project.robot),was);
  assert.deepEqual(P.sanitize({pods:{x:{at:[1,2]}}}).pods.x.at,[1,2]);assert.equal(R.turnBetween({front:'+x',top:'+z'},{front:'+y',top:'+z'}),3);
});

test('after a new top, opening the Pinpoint’s card never takes the hub’s facing from the CAD',async()=>{
  const {S,turnPlaces}=turning();turnPlaces(null);assert.equal(S.project.robot.sensorPlace.imu.from,'cad','its own card does not search by itself');
  const asked=[],opened={SP:()=>P,project:S.project,recOf:v=>v,ownCad:()=>true,cadSensors:()=>[{role:'imu'},{role:'pinpoint'}],findSensors:o=>{asked.push(o);},setTimeout:f=>f(),garagePick:'',railSelected:false};
  const {findOpened}=run(['findOpened'],opened);findOpened('chassis:pinpoint');findOpened('chassis:imu');await tick();
  assert.deepEqual(asked,[{auto:true,imu:false}]);
  const looked=[],all={model:{holder:{}},kitPreset:()=>null,project:{sensors:{localization:'fused'},robot:C.robot({},'ftc')},C,findBoard:k=>{looked.push(k);return '';},findPod:()=>'',SENSE_PLACING:{},save(){},reload(){},mechanismsPanel(){}};
  const {findSensors}=run(['findSensors'],all);findSensors({auto:true,imu:false});assert.deepEqual(looked,['pinpoint']);findSensors({auto:true});assert.deepEqual(looked,['pinpoint','imu','pinpoint']);
});
test('a pod’s height and an OTOS place or heading typed or measured since the CAD gave them are kept',()=>{
  const {S,turnPlaces}=turning(),pods=()=>C.robot({sensorPlace:{pods:{x:{rolls:'forward',at:[1,2,.5],z:.9},y:{rolls:'sideways',at:[3,4,.5],z:.5}}},odometry:{pinpoint:{xForward:1,xOffset:2,yOffset:3,yLeft:4}}},'ftc');
  const heights=()=>[P.podZ(S.project.robot).x,P.podZ(S.project.robot).y];
  S.project.robot=pods();turnPlaces(1);assert.deepEqual(heights(),[.9,.5],'a turn never changes a height');
  S.project.robot=pods();turnPlaces(null);assert.deepEqual(heights(),[.9,undefined]);
  const placed=()=>C.robot(P.place(C.robot({},'ftc'),'otos',{x:3,y:5,from:'cad',b:'left'},C),'ftc'),read=()=>{const o=C.odometryOf(S.project.robot).otos;return [o.x,o.y,o.heading];};
  S.project.robot=placed();S.project.robot.odometry.otos.x=7;turnPlaces(1);assert.deepEqual(read(),[7,5,0]);
  S.project.robot=placed();S.project.robot.odometry.otos.heading=12;turnPlaces(1);assert.deepEqual(read(),[-5,3,12]);
  turnPlaces(1);assert.deepEqual(read(),[-3,-5,12],'and turns again');
});

// ---- Setup → Mechanisms: its cards, picks on the model and tiles ----
const K=require('../ui/sim-kinematics.js'),H=require('../ui/sim-hardware.js'),W=require('../ui/sim-wiring.js');
const HOSTS=/^\s*for\(const host of \['#mech-intakes','#mech-shooters'\]\)/;
// The mechanism cards' own listeners on a project: click(dataset) and change(input) as the page gives them.
function cards(project,more={}){const on={},$=s=>({addEventListener:(type,fn)=>{(on[s]??={})[type]=fn;}}),said={},p={controller:'ftc',setupId:'a',sensors:{localization:'encoders'},kinematics:K.sanitize({}),...project,robot:C.robot(project.robot||{},'ftc'),mechanisms:MECH.sanitize({enabled:true,...project.mechanisms})};
  const S={$,MECH,C,project:p,window:{DeckKinematics:K,DeckHardware:H,DeckWiring:W},finite:Number.isFinite,mechPlacing:null,columnStart:null,wheelPlacing:null,garagePick:'',workedOpen:new Set(),status:(id,t)=>{said[id]=t;},save(){},reload(){},mechanismsPanel(){},...more};
  run(['setMech','moveKeys','dropMore',HOSTS],S,['setMech']);
  const click=(dataset,host='#mech-intakes')=>{const b={dataset,closest:q=>q==='button'?b:{dataset:{part:dataset.part}}};on[host].click({target:b});};
  const change=(el,host='#mech-intakes')=>{Object.assign(el,{closest:()=>({dataset:{part:el.dataset.part}})});on[host].change({target:el});return el;};
  return {S,p,said,click,change};}
const intakes=(...kinds)=>kinds.map((kind,n)=>({kind,sides:[['front','back','left'][n]],motor:'in'+n}));

test('a mechanism deleted takes only its own tile’s name, group and fold; the ones after it keep theirs',()=>{
  const rails={railNames:{'intake:0':'First','intake:1:0':'Second ramp','shooter:1':'Right','turret:0':'Left launcher','turret:1':'Right launcher'},railGroups:{'intake:0':'group:intake','intake:1':'','kin:lift':'group:intake'},railFolded:['chassis','turret:1'],mechTyped:{'intake:1':true,'shooter:0':true,turret:true}};
  const mechanisms={intakes:intakes('sweeper','sweeper','sweeper'),shooters:[{type:'turret'},{type:'turret'}]};
  {const {p,S,click}=cards({...structuredClone(rails),mechanisms},{garagePick:'intake:2'});click({mechRemove:'intake:0'});
    assert.deepEqual(p.railGroups,{'intake:0':'','kin:lift':'group:intake'});assert.deepEqual(p.railNames,{'intake:0:0':'Second ramp','shooter:1':'Right','turret:0':'Left launcher','turret:1':'Right launcher'});
    assert.deepEqual(p.mechTyped,{'intake:0':true,'shooter:0':true,turret:true});assert.equal(p.mechanisms.intakes.length,2);assert.equal(S.garagePick,'intake:1','the open tile stays open');}
  {const {p,click}=cards({...structuredClone(rails),mechanisms});click({mechRemove:'shooter:0'},'#mech-shooters');
    assert.deepEqual(p.railNames,{'intake:0':'First','intake:1:0':'Second ramp','shooter:0':'Right','turret:0':'Right launcher'});assert.deepEqual(p.railFolded,['chassis','turret:0']);assert.deepEqual(p.mechTyped,{'intake:1':true,turret:true});}
  // Two shooters on one turret: the turret stays when the first shooter goes, and so does its name.
  {const {p,click}=cards({railNames:{'turret:0':'Launcher'},mechanisms:{shooters:[{type:'turret'},{type:'turret',sharesTurret:true}]}});assert.equal(p.mechanisms.shooters[1].sharesTurret,true);click({mechRemove:'shooter:0'},'#mech-shooters');assert.deepEqual(p.railNames,{'turret:0':'Launcher'});}
});

test('deleting an intake ends the pick of any intake’s roller ends, whose number would be another’s',()=>{
  const {S,said,click}=cards({mechanisms:{intakes:intakes('sweeper','sweeper','sweeper')}},{mechPlacing:'column:1:a'});said['#mech-model-help']='Click one end wheel';
  click({mechRemove:'intake:0'});assert.equal(S.mechPlacing,null);assert.equal(said['#mech-model-help'],'');
  const other=cards({mechanisms:{intakes:intakes('sweeper'),shooters:[{type:'turret'}]}},{mechPlacing:'column:0:a'});other.click({mechRemove:'shooter:0'},'#mech-shooters');assert.equal(other.S.mechPlacing,'column:0:a','a shooter deleted leaves it');
});

test('an extra intake motor or servo taken off leaves the ones after it with their own ports, sensors and CAD notes',()=>{
  const more=[{name:'a',device:'servo'},{name:'b',device:'motor'},{name:'c',device:'motor'}],wiring={devices:{'intakes.0.more0':{model:'axon-mini'},'intakes.0.more1':{model:'gobilda-5203-435',hub:'control',port:1},'intakes.0.more2':{model:'gobilda-5203-1150',hub:'control',port:2}},sensors:[{id:'s1',model:'motor-encoder',for:'intakes.0.more1'},{id:'s2',model:'axon-feedback',for:'intakes.0.more0',hub:'control',port:0}]};
  const start=()=>cards({robot:{wiring},mechanisms:{intakes:[{...intakes('ramp')[0],more}],power:{'intakes.0.more1':{refs:['#1'],count:2},'intakes.0.motor':{refs:['#2'],count:1}},guessed:['intakes.0.more2']}});
  const check=(p,how)=>{assert.deepEqual(p.mechanisms.intakes[0].more.map(x=>x.name),['b','c'],how);assert.deepEqual(p.mechanisms.guessed,['intakes.0.more1'],how);assert.deepEqual(Object.keys(p.mechanisms.power).sort(),['intakes.0.more0','intakes.0.motor'],how);
    assert.deepEqual([p.robot.wiring.devices['intakes.0.more0'].port,p.robot.wiring.devices['intakes.0.more1'].port,p.robot.wiring.devices['intakes.0.more2']],[1,2,undefined],how);assert.deepEqual(p.robot.wiring.sensors.map(s=>[s.id,s.for]),[['s1','intakes.0.more0']],how);};
  {const {p,click}=start();click({intakeMoreOff:'0:0'});check(p,'One fewer');}
  {const {p,click}=start();click({field:'kind',value:'sweeper',part:'intake:0'});check(p,'another kind, with no ramp servo');}
  {const {p,S}=start(),{tileDelete}=run(['setMech','moveKeys','dropMore','tileDelete'],Object.assign(S,{garageItems:()=>[{key:'intake:0:0',title:'Ramp'}]}));tileDelete('intake:0:0').run();check(p,'the ramp deleted');}
});

test('roller ends half picked and then given up leave the rollers as they were',()=>{
  const column={a:[1,2,3],b:[1,-2,3],d:2},{S,p}=cards({mechanisms:{intakes:[{...intakes('sweeper')[0],column,pickup:'rollers'}]}}),was=structuredClone(p.mechanisms.intakes[0].column);let drawn=0;
  Object.assign(S,{cx:0,joints:{rollerColumn:()=>null},mechPlacing:'column:0:a',flashMech(){},mechanismsPanel(){drawn++;}});const {pickColumn}=run(['setMech','pickColumn'],S);
  pickColumn({x:5,y:4,z:3});assert.equal(S.mechPlacing,'column:0:b');assert.ok(drawn,'its button asks for the other end');assert.deepEqual(p.mechanisms.intakes[0].column,was);
  pickColumn({x:5,y:4,z:3});assert.deepEqual(p.mechanisms.intakes[0].column,was,'the same wheel twice is not a column');assert.equal(S.mechPlacing,'column:0:b');
  pickColumn({x:5,y:-4,z:3});const now=p.mechanisms.intakes[0].column;assert.deepEqual([now.a,now.b,now.by,S.mechPlacing],[[5,4,3],[5,-4,3],'hand',null]);
});

test('the turret’s gears use the servo of the shooter that has the turret',()=>{
  const {S,p}=cards({robot:{wiring:{devices:{'shooters.1.turretMotor':{model:'gobilda-5turn'}}}},mechanisms:{shooters:[{type:'fixed'},{type:'turret'}],turret:{kind:'servo'}}});
  assert.deepEqual(p.mechanisms.shooters.map(s=>s.type),['fixed','turret']);run(['setMech','gearRatio','setGears'],S).setGears(()=>[[20,60]]);
  assert.equal(p.mechanisms.turret.servoDegrees,H.MODELS['gobilda-5turn'].range/3);
});

test('an extra intake motor the CAD belts to the first one is saved as that one motor',()=>{
  const {p}=cards({mechanisms:{intakes:[{...intakes('sweeper')[0],more:[{name:'extra',device:'motor',reversed:true}]}]}}),m=structuredClone(p.mechanisms),said=[],st=W.state(p);
  run([/^\s*for\(const \[key,mateKey,why\] of shares\)/],{shares:[['intakes.0.more0','intakes.0.motor']],st,H,m,said,project:p},[]);
  assert.match(said[0],/share one motor “in0”/);const i=MECH.sanitize(m).intakes[0];assert.equal(i.more[0].name,'in0');assert.ok(!i.more[0].reversed,'and turns the way that motor does');assert.equal(i.more0,undefined);
  assert.equal(new Set(W.state({...p,mechanisms:MECH.sanitize(m)}).rows.filter(r=>r.key.startsWith('intakes.')).map(r=>r.name)).size,1);
});

test('the swing of two ramps typed one after the other puts both back up on the model',()=>{
  const posed={},waits=new Map();let id=0;const joints=[0,1].map(n=>({id:'ramp'+n,name:'Ramp '+n,type:'revolute',axis:[0,1,0],origin:[0,0,0],parts:['#'+n],drive:{signal:'deploy',of:'intake:'+n},states:{raised:0,lowered:40}}));
  const {S}=cards({kinematics:{joints},mechanisms:{intakes:intakes('ramp','ramp')}});Object.assign(S,{deployJoint:n=>S.project.kinematics.joints.find(j=>j.drive?.of==='intake:'+n),joints:{fitIntake(){},pose:(k,v)=>{posed[k]=v;}},setTimeout:f=>{waits.set(++id,f);return id;},clearTimeout:k=>waits.delete(k)});
  const {swingTo}=run(['setMech',/^\s*(let|const) swingBack=/,'swingTo'],S,['swingTo']);swingTo(0,90);swingTo(0,80);swingTo(1,90);assert.deepEqual(posed,{ramp0:80,ramp1:90});
  assert.equal(waits.size,2);for(const f of waits.values())f();assert.deepEqual(posed,{ramp0:0,ramp1:0});
});

test('a number deleted from a box is shown again, since the robot keeps it',()=>{
  const {change,p}=cards({mechanisms:{intakes:intakes('sweeper')}}),was=JSON.stringify(p.mechanisms),blank=dataset=>({type:'number',value:'',valueAsNumber:NaN,defaultValue:'2.5',dataset,closest(){return this;}});
  assert.equal(change(blank({field:'reach',part:'intake:0'})).value,'2.5');assert.equal(JSON.stringify(p.mechanisms),was);
  assert.equal(change(blank({wireRpm:'intakes.0.motor',part:'intake:0'})).value,'','a wire’s own box on the card may be empty');
  let fn;const S={$:()=>({addEventListener:(_,f)=>{fn=f;}}),C,project:{robot:C.robot({},'ftc')},setOdometry(){}};run([/^\s*\$\('#mech-drive-ports'\)\.addEventListener\('change',e=>\{const t=e\.target\.closest\('\[data-wheel-pos\]/],S,[]);
  for(const d of [{podPos:'par',wheelAxis:'x'},{pinpointPos:'xOffset',wheelAxis:'y'}]){const t=blank(d);fn({target:t});assert.equal(t.value,'2.5');}
  const g={$:()=>({addEventListener:(_,f)=>{fn=f;}}),setGears(){throw Error('nothing to set');}};run([/^\s*\$\('#mech-gears'\)\.addEventListener/],g,[]);const t=blank({gear:'0:1'});fn({target:t});assert.equal(t.value,'2.5');
  let drawn=0;run(['mechNumber'],{$:()=>({addEventListener:(_,f)=>{fn=f;}}),finite:Number.isFinite,mechanismsPanel(){drawn++;}}).mechNumber('#mech-rpm',()=>{});fn({target:blank({})});assert.equal(drawn,1);
});

test('a board or the odometry deleted while its click on the model is awaited ends the wait',()=>{
  const S={W,window:{DeckWiring:W,DeckHardware:H},SP:()=>P,C,project:{controller:'ftc',sensors:{localization:'fused'},robot:C.robot({wiring:{hubs:{expansion:{address:2}}}},'ftc')},wheelPlacing:'sense:expansion',withoutOdometry:()=>'encoders',setLocalization(){}};
  const {removeChassisBoard,tileDelete}=run(['removeChassisBoard','tileDelete'],Object.assign(S,{garageItems:()=>[{key:'chassis:pinpoint',title:'Pinpoint'}]}));
  removeChassisBoard('expansion','Expansion Hub');assert.equal(S.wheelPlacing,null);assert.ok(!P.boardIds(S.project.robot).includes('expansion'));
  S.wheelPlacing='pinpoint:x';tileDelete('chassis:pinpoint').run();assert.equal(S.wheelPlacing,null);
});

// + Add mechanism's chassis(key), as the picker calls it.
function picked(project,more){let api;const S={project,C,MECH,SP:()=>P,window:{DeckMechanismList:{create:o=>{api=o.api;}},DeckMechCatalog:require('../ui/sim-mech-catalog.js'),DeckWiring:W,DeckHardware:H,DeckActuators:require('../ui/sim-actuators.js')},wheelTypePanel:{},SENSE_PLACING:{},...more};
  S.applyWiring=w=>{S.project.robot=C.robot({...S.project.robot,wiring:w},'ftc');};S.setDrive??=key=>{S.project.robot=C.robot({...S.project.robot,drivetrain:key},'ftc');};S.setLocalization=v=>{S.project.sensors.localization=v;};
  run([/^\s*mechList=window\.DeckMechanismList\.create\(/],S,[]);return {S,chassis:api.chassis};}
test('a mecanum drivetrain picked on a swerve robot makes it a mecanum',()=>{
  const swerve=()=>({controller:'ftc',sensors:{localization:'encoders'},robot:C.robot({drivetrain:'coaxSwerve'},'ftc')});
  {const {S,chassis}=picked(swerve());chassis('mecanum');assert.equal(S.project.robot.drivetrain,'mecanum');}
  {const {S,chassis}=picked(swerve());chassis('gb-strafer');const r=S.project.robot;assert.equal(r.drivetrain,'mecanum');assert.equal(r.driveRpm,312);assert.ok(r.wiring.devices['robot.frontLeft']?.model);}
  // A drivetrain that can't be changed is not given another chassis's wheels.
  {const {S,chassis}=picked(swerve(),{setDrive(){}}),was=JSON.stringify(S.project.robot);chassis('gb-strafer');assert.equal(JSON.stringify(S.project.robot),was);}
});

// The odometry the CAD shows, given to a robot: podsToOdometry and boardFromCad.
function odometryCad(robot,localization,cad={}){const pod=(x,y,forward)=>({x,y,forward}),S={C,SP:()=>P,project:{controller:'ftc',sensors:{localization},robot:C.robot(robot,'ftc')},model:{holder:{}},ownCad:()=>true,toward:(v,a)=>`${v} ${a}`,save(){},mechanismsPanel(){},
  joints:{podsFromCad:()=>cad.pods||[pod(1,5,true),pod(2,-5,true),pod(-3,.5,false)],sensorsFromCad:()=>[{kind:'otos',name:'OTOS',lo:[2,3,1],hi:[3,4,1.2]}]}};
  return {S,...run(['fromBoxAt','otosOwn','setOdometry','podsToOdometry','boardFromCad'],S)};}
test('odometry picked again keeps the offsets the team typed or measured, and still takes the rest from the CAD',()=>{
  {const {S,podsToOdometry}=odometryCad({},'fused');assert.match(podsToOdometry(),/^From your CAD: the X pod is 5 y .*, the Y pod -3 x/);const o=()=>{const p=C.odometryOf(S.project.robot).pinpoint;return [p.xForward,p.xOffset,p.yOffset,p.yLeft];};assert.deepEqual(o(),[1,5,-3,.5]);
    // The CAD's own numbers follow a new CAD; one typed since stays.
    S.project.robot.odometry.pinpoint.yOffset=-7;S.joints.podsFromCad=()=>[{x:1,y:6,forward:true},{x:-4,y:.5,forward:false}];
    const said=podsToOdometry();assert.deepEqual(o(),[1,6,-7,.5]);assert.match(said,/^From your CAD: the X pod is 6 y/);assert.doesNotMatch(said,/-4/);assert.match(said,/kept/);}
  {const {S,podsToOdometry}=odometryCad({odometry:{pinpoint:{xOffset:3.1,yOffset:-6.2}}},'fused');assert.match(podsToOdometry(),/kept/);const p=C.odometryOf(S.project.robot).pinpoint;assert.deepEqual([p.xOffset,p.yOffset],[3.1,-6.2]);}
  {const {S,podsToOdometry}=odometryCad({odometry:{pods:{par_left:{x:0,y:4.4}}}},'odometry3');podsToOdometry();const o=C.odometryOf(S.project.robot).pods;assert.deepEqual([o.par_left.y,o.par_right.x,o.par_right.y,o.perp.x],[4.4,2,-5,-3]);}
  // An OTOS place measured in Calibrate.
  {const {S,boardFromCad}=odometryCad({odometry:{otos:{x:1.25,y:-2}}},'optical');assert.equal(boardFromCad(),'');const o=C.odometryOf(S.project.robot).otos;assert.deepEqual([o.x,o.y],[1.25,-2]);}
  {const {S,boardFromCad}=odometryCad({},'optical');assert.match(boardFromCad(),/OTOS/);assert.deepEqual([C.odometryOf(S.project.robot).otos.x],[2.5]);S.joints.sensorsFromCad=()=>[{kind:'otos',name:'OTOS',lo:[4,3,1],hi:[5,4,1.2]}];boardFromCad();assert.deepEqual([C.odometryOf(S.project.robot).otos.x],[4.5],'the CAD’s own place follows it');}
});

test('the Control Hub found or clicked in the CAD never changes the facing tuning measured or the student picked',()=>{
  const L=require('../ui/sim-cad-locate.js'),M=globalThis.DeckHubMount=require('../ui/sim-hub-mount.js'),hub=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/cad-boards.json'),'utf8')).hub.map(v=>v/254);
  // The CAD's hub: logo up, USB ports back, on a bracket tilted `deg`.
  const points=deg=>{const c=Math.cos(deg*Math.PI/180),s=Math.sin(deg*Math.PI/180),q=M.squareMatrix('up','backward'),m=[q[0],q[1].map((v,j)=>c*v-s*q[2][j]),q[1].map((v,j)=>s*v+c*q[2][j])],out=[];
    for(let i=0;i<hub.length;i+=3){const v=L.fromSdk(m.map(r=>r[0]*hub[i]+r[1]*hub[i+1]+r[2]*hub[i+2]));out.push(v[0]+1,v[1]+2,v[2]+4);}return new Float32Array(out);};
  const look=(robot,deg,{click=false,mount}={})=>{const S={C,MECH,SP:()=>P,LOC:()=>L,LOC_KIND:{controlHub:'controlHub'},HUB_NAMES:{controlHub:'Control Hub'},project:{controller:'ftc',calibration:{chassis:mount?{mount:{imu:mount}}:{}},robot:C.robot(robot,'ftc')},model:{holder:{}},kitPreset:()=>null,sayFor:(_,t)=>{S.said=t;return t;},partPoints:()=>points(deg),wheelPlacing:'sense:imu',wheelLabel:()=>'Control Hub',takenBy:()=>null,ownerOf:()=>null,
      joints:{sensorsFromCad:()=>[{kind:'controlHub',name:'Control Hub',leaves:[1],lo:[0,0,3],hi:[2,4,5]}],partBoxAt:()=>({name:'Control Hub',leaves:[1],lo:[0,0,3],hi:[2,4,5]})}};
    const f=run(['tryLoc','fromBoxAt','boardPatch','boardWords','findBoard','placeSensor'],S);if(click)f.placeSensor({x:1,y:2,z:4});else f.findBoard('imu',{auto:true});return {r:S.project.robot,said:S.said};};
  const facing=r=>[r.hubLogo,r.hubUsb],turn=r=>P.exactMount(r,C);
  for(const click of [false,true])for(const deg of [0,30]){
    // Tuning set the facing and dropped the tilt; or a student picked it.
    const tuned=look({hubLogo:'left',hubUsb:'forward'},deg,{click});assert.deepEqual(facing(tuned.r),['left','forward']);assert.equal(turn(tuned.r),null);assert.equal(tuned.r.sensorPlace.imu.from,'cad');
    assert.ok(Math.abs(P.middle(P.of(tuned.r,C).imu).x-1)<.05,'and it is placed where the CAD has it');assert.doesNotMatch(tuned.said,/with its logo/);
    // A turn gravity measured, tilt and all; a square one it measured.
    const q=M.quat(M.squareMatrix('up','backward')),lean={w:q.w*Math.cos(.1),x:q.x*Math.cos(.1),y:q.y*Math.cos(.1),z:q.z*Math.cos(.1)};lean.x+=Math.sin(.1)*q.w;lean.y-=Math.sin(.1)*q.z;lean.z+=Math.sin(.1)*q.y;lean.w-=Math.sin(.1)*q.x;
    const before=C.robot({hubLogo:'up',hubUsb:'backward',sensorPlace:{imu:{q:lean,off:11.5}}},'ftc'),gravity=look(before,deg,{click});assert.deepEqual(facing(gravity.r),['up','backward']);assert.deepEqual(turn(gravity.r)?.quaternion,turn(before)?.quaternion);
    const flat=look({hubLogo:'up',hubUsb:'backward'},deg,{click,mount:{logo:'up',usb:'backward',quaternion:q,how:'gravity'}});assert.equal(turn(flat.r),null);}
  // A bracket's tilt is still taken where the CAD and Setup agree on the facing.
  const tilted=look({hubLogo:'up',hubUsb:'backward'},30);assert.ok(Math.abs(turn(tilted.r).off-30)<1.5);assert.match(tilted.said,/with its logo facing Top/);
  assert.deepEqual(facing(look({},0).r),['up','forward'],'a robot nobody measured keeps Setup’s facing too');
});

test('an empty name for a mechanism is not called a rename, and a wheel’s tile names no chassis it is not on',()=>{
  let fn;const said=[],S={project:{kinematics:{joints:[{id:'lift',name:'Lift'}],actuators:[]}},window:{DeckKinematics:K},status:(_,t)=>said.push(t),menu:{dataset:{key:'kin:lift'},querySelector:()=>({value:'  '}),addEventListener:(_,f)=>{fn=f;}},hide(){},garageItems:()=>[{key:'chassis:frontLeft',title:'Front left'}]};
  const {tileDelete}=run(['tileRename','tileDelete',/^\s*menu\.addEventListener\('submit'/],S,['tileDelete']);fn({preventDefault(){}});assert.notEqual(said[0],'Renamed.');assert.match(said[0],/name/);
  assert.doesNotMatch(tileDelete('chassis:frontLeft').why,/mecanum/);
});

test('old setups keep their shared motor sign and generated class names avoid newly reserved SDK types',()=>{
  const S={C,window:{DeckMechanisms:MECH,DeckTimed:any(),DeckKinematics:any(),DeckTune:any(),DeckRobotConfig:any()},newId:()=> 'id',exporter:X,cleanLayout:v=>({...v}),ROBOT:{},EXAMPLE:'',KIT_PLACES:2,finite:Number.isFinite};
  const {sanitize}=run(['defaults','layout','sanitize','rollToRobot','pathClassName'],S);
  const raw={version:2,robot:{devices:{par:{name:'front_left'}}},layouts:[{id:'a',className:'Servo',classAuto:true},{id:'b',className:'ServoRoute'},{id:'c',className:'Thread'}]};
  const old=sanitize(raw);
  assert.equal(C.odometryOf(old.robot).podCounts,'motor');
  assert.equal(C.odometryOf(sanitize(old).robot).podCounts,'motor');
  assert.equal(C.odometryOf(sanitize({...raw,podDirectionsSaved:true}).robot).podCounts,'encoder');
  assert.deepEqual(old.layouts.map(l=>l.className),['ServoRoute2','ServoRoute','Thread']);
});
