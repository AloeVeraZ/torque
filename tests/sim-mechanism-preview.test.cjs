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
