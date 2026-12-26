'use strict';
// Configure from CAD and Find again (sim-joints.js discover, with the finder in sim-discovery.js) on the Test setup's
// generated CAD. Its file names the four mecanum wheels wheelFL to wheelBR; the finder finds the same four wheels as
// wheel1 to wheel4. Each wheel keeps one joint, however many times it runs.
const {test}=require('node:test'),assert=require('node:assert/strict');
const SM=require('../src/sim-model.cjs'),Mech=require('../ui/sim-mechanisms.js'),R=require('../ui/sim-robot-model.js'),D=require('../ui/sim-discovery.js'),K=require('../ui/sim-kinematics.js'),T=require('../ui/sim-test-robot.js');
Object.assign(globalThis,{DeckKinematics:K,DeckDiscovery:D,DeckRobotModel:R,DeckMechanisms:Mech,DeckMechanismTypes:require('../ui/sim-mechanism-types.js'),DeckCollide:require('../ui/sim-collide.js')});
globalThis.document??={activeElement:null,addEventListener(){}};
require('../ui/sim-joints.js');
const ID='0123456789abcdef0123456789abcdef.glb',WHEELS=['wheelFL','wheelFR','wheelBL','wheelBR'],res=T.result(SM);
// The Test setup as the app stores it (simulation.js storeGenerated), with these joints, on a page that keeps only what
// the Moving parts panel gives it.
function testSetup(kinematics=T.setup().kinematics){
  const meta=R.meta({...T.MODEL,id:ID,parts:T.metaParts(res.groups,Mech)}),line={textContent:''},on={};
  const project={kinematics:K.sanitize({...kinematics,model:ID}),mechanisms:Mech.sanitize(T.setup().mechanisms)};
  const host={innerHTML:'',hidden:false,querySelector:s=>s==='.sim-joints-status'?line:null,querySelectorAll:()=>[],contains:()=>false,addEventListener:(type,f)=>{on[type]=f;}};
  const geometry={attributes:{position:{array:res.positions},_part:{array:res.part}},index:{array:res.index},userData:{parts:res.tree}};
  const p=globalThis.DeckJointsPanel.create({host,api:{kinematics:()=>project.kinematics,mechanisms:()=>project.mechanisms,model:()=>({id:ID,geometry}),meta:()=>meta,preview:()=>null,
    commit(next){project.kinematics=K.sanitize(next);},setIntake(n,patch){const m=structuredClone(project.mechanisms);Object.assign(m.intakes[n],patch);project.mechanisms=Mech.sanitize(m);},
    footprint:()=>null,hitboxes:()=>false,refreshPicker(){},draw(box,html){box.innerHTML=html;},robot:()=>project.id}});
  return {p,project,on,wheels:()=>project.kinematics.joints.filter(j=>j.kind==='drive-wheel'),status:()=>line.textContent};
}
const ids=ui=>ui.wheels().map(j=>j.id);
test('Configure from CAD keeps one joint for each of the Test setup’s four wheels, however many times it runs, chassis only or not',async()=>{
  const TY=globalThis.DeckMechanismTypes;
  try{for(const only of [true,false]){globalThis.DeckMechanismTypes={...TY,CHASSIS_ONLY:only};const ui=testSetup();assert.deepEqual(ids(ui),WHEELS);
    for(const run of [1,2]){assert.ok(await ui.p.discover({fromCad:true}),ui.status());assert.deepEqual(ids(ui),WHEELS,`${only?'chassis only':'mechanisms on'}, run ${run}: the file’s four wheels and no second joint on any`);}}}
  finally{globalThis.DeckMechanismTypes=TY;}
});
test('a robot opened while the CAD is looked through is left as it is, also when it has the same CAD',async()=>{
  const ui=testSetup(),looking=ui.p.discover({fromCad:true});
  ui.project.id='beta';ui.project.kinematics=K.sanitize({model:ID,joints:[]});
  assert.equal(await looking,false);assert.deepEqual(ui.project.kinematics.joints,[]);
});
test('a setup saved with two joints on each wheel gets one again, and a wheel the file leaves out is still found',async()=>{
  const s=T.setup().kinematics,file=s.joints.filter(j=>j.drive?.signal==='wheel');
  const twice=testSetup({...s,joints:[...s.joints,...file.map((j,i)=>({...j,id:`wheel${i+1}`,name:`Drive wheel ${i+1}`,source:'inferred'}))]});
  assert.equal(twice.wheels().length,8);await twice.p.discover({fromCad:true});assert.deepEqual(ids(twice),WHEELS);
  const three=testSetup({...s,joints:s.joints.filter(j=>j.id!=='wheelBR')});await three.p.discover({fromCad:true});
  const found=three.wheels().filter(j=>!WHEELS.includes(j.id));
  assert.deepEqual([ids(three).filter(id=>WHEELS.includes(id)),found.length],[['wheelFL','wheelFR','wheelBL'],1],ids(three).join());
  const br=file.find(j=>j.id==='wheelBR').origin;assert.ok(found[0].source==='inferred'&&Math.hypot(...found[0].origin.map((v,i)=>v-br[i]))<.1,`the back-right wheel: ${found[0].origin}`);
});
// The Moving parts panel's own handlers: a box or button (its data) inside the rows it sits in.
const at=(data,rows={},value='')=>{const el={dataset:data,value,type:'text',matches:s=>s==='button',closest:s=>s==='button'||s==='[data-j]'?data.j?el:null:rows[s]?{dataset:rows[s]}:null,blur(){}};return {target:el};};
const LIFT={joints:[{id:'lift',name:'Lift',type:'prismatic',axis:[0,0,1],states:{down:0,up:12},drive:{signal:'action'}},{id:'claw',name:'Claw',type:'revolute',states:{open:0,up:9},drive:{signal:'action'}}],actuators:[{id:'clawM',joint:'claw',kind:'servo',speed:90}],
  poses:[{name:'Home',values:{lift:0}},{name:'High',values:{lift:12}}],actions:[{name:'Score',steps:[{actuator:'lift',command:{state:'up'}},{actuator:'clawM',command:{state:'up'},after:0,delay:1},{pose:'home',after:1},{pose:'High',after:2}]},{name:'Again',steps:[{action:'score'}]}]};
test('a renamed pose, action or position keeps the steps that use it',()=>{
  const {on,project}=testSetup(LIFT),steps=i=>project.kinematics.actions[i].steps;
  on.change(at({poseF:'name'},{'[data-pose]':{pose:'0'}},'Start'));assert.deepEqual(steps(0).slice(2).map(s=>s.pose),['Start','High']);
  on.change(at({act:'name'},{'[data-action]':{action:'0'}},'Place'));assert.equal(steps(1)[0].action,'Place');
  on.change(at({stateName:'up'},{'[data-id]':{id:'claw'}},'shut'));assert.deepEqual(steps(0).slice(0,2).map(s=>s.command.state),['up','shut'],'only the part whose position it is');
  // Two poses of one name: the steps mean the first, so renaming the second leaves them.
  on.change(at({poseF:'name'},{'[data-pose]':{pose:'1'}},'Start'));on.change(at({poseF:'name'},{'[data-pose]':{pose:'1'}},'Top'));assert.deepEqual(steps(0).slice(2).map(s=>s.pose),['Start','Start']);
});
test('a removed step hands the step it followed, and its wait, to the steps that followed it',()=>{
  const {on,project}=testSetup(LIFT);on.click(at({j:'step-remove'},{'[data-action]':{action:'0'},'[data-step]':{step:'1'}}));
  assert.deepEqual(project.kinematics.actions[0].steps.map(s=>[s.pose??s.actuator,s.after,s.delay]),[['lift',null,0],['home',0,1],['High',1,0]]);
});
