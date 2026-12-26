'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const catalog=require('../ui/sim-mech-catalog.js'),types=require('../ui/sim-mechanism-types.js');
const library=require('../ui/sim-mech-library.js'),records=require('../ui/sim-mech-library-data.js');
const source=fs.readFileSync(require.resolve('../ui/sim-mechanism-list.js'),'utf8');
// Render the actual catalog and capture the picker click handler. Browser tests
// exercise live filtering, so this fixture doesn't need to model a DOM.
function openPicker(){
  const context={DeckMechanismTypes:types,DeckMechCatalog:catalog,
    DeckMechLibrary:library,DeckMechLibraryData:records,document:{addEventListener(){}},URL};
  vm.runInNewContext(source,context);
  const listeners={},calls=[];
  const host={contains:()=>false,querySelectorAll:()=>[],addEventListener(){}};
  const picker={...host,querySelector:()=>null,addEventListener:(name,handler)=>{listeners[name]=handler;}};
  const api={kinematics:()=>({joints:[],actuators:[],couplings:[]}),cad:()=>false,game:()=>true,draw(){},
    chassis:id=>calls.push(['chassis',id]),addGame:(kind,id)=>calls.push([kind,id]),
    joints:()=>({add:id=>{calls.push(['joint',id]);}})};
  context.DeckMechanismList.create({host,picker,api}).open();
  const add=v=>listeners.click({target:{closest:s=>s==='[data-m]'?{dataset:{m:'add',v}}:null}});
  return {html:picker.innerHTML,add,calls};
}

test('mechanisms can be added on desktop and on the website',()=>{
  assert.equal(types.CHASSIS_ONLY,false);
  assert.equal(types.PREVIEW_MESSAGE,undefined);
});

test('the picker adds mechanisms, chassis kits and game parts',()=>{
  for(const [value,expected] of [['cat:gb-strafer',['chassis','gb-strafer']],['lib:gobilda-pinpoint',['chassis','fused']],
    ['cat:gb-viper-2s-336',['joint','lift']],['game:shooter:fixed',['shooter','fixed']]]){
    const picker=openPicker();
    assert.ok(!/data-chassis-only|aria-disabled|future update/.test(picker.html));
    assert.ok(picker.html.includes('data-m="add" data-v="'+value+'"'),value);
    picker.add(value);assert.deepEqual(picker.calls,[expected],value);
  }
});

// The list's own handler for a box or menu in a part's card.
function edit(kinematics,el){
  const K=require('../ui/sim-kinematics.js'),A=require('../ui/sim-actuators.js');let now=K.sanitize(kinematics),change;
  const context={DeckMechanismTypes:types,DeckMechCatalog:catalog,DeckMechLibrary:library,DeckMechLibraryData:records,DeckKinematics:K,DeckActuators:A,structuredClone,document:{addEventListener(){}},URL};
  vm.runInNewContext(source,context);const box={contains:()=>false,querySelectorAll:()=>[],querySelector:()=>null};
  context.DeckMechanismList.create({host:{...box,addEventListener:(type,f)=>{if(type==='change')change=f;}},picker:{...box,addEventListener(){}},api:{kinematics:()=>now,draw(){},rows:()=>[[1,0,0],[0,1,0],[0,0,1]],commit:next=>{now=K.sanitize(next);}}});
  change({target:{type:'text',blur(){},matches:s=>s===el.is,closest:s=>el.rows[s]?{dataset:el.rows[s]}:null,dataset:{},...el}});return now;
}
test('a part that gets a servo by changing its type never takes another part’s configuration name',()=>{
  const now=edit({joints:[{id:'a',name:'爪',type:'revolute',drive:{signal:'action'}},{id:'b',name:'手首',type:'revolute',drive:{signal:'action'}}],actuators:[{id:'a_motor',joint:'a',name:'爪',kind:'servo',device:'part'}]},
    {dataset:{mF:'kind'},value:'claw',rows:{'[data-mech]':{mech:'b'}}});
  const names=now.actuators.map(a=>a.device);assert.equal(names.length,2);assert.equal(new Set(names).size,2,names.join());
});
test('a renamed position keeps the action steps that go to it',()=>{
  const now=edit({joints:[{id:'lift',name:'Lift',type:'prismatic',states:{down:0,up:12},drive:{signal:'action'}}],actuators:[{id:'m',joint:'lift',kind:'servo'}],actions:[{name:'Score',steps:[{actuator:'m',command:{state:'up'}},{actuator:'m',command:{state:'down'},after:0}]}]},
    {is:'[data-m-state-name]',value:'high',rows:{'[data-mech]':{mech:'lift'},'[data-state]':{state:'up'}}});
  assert.deepEqual(Object.keys(now.joints[0].states),['down','high']);assert.deepEqual(now.actions[0].steps.map(s=>s.command.state),['high','down']);
});
