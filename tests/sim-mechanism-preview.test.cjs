'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const catalog=require('../ui/sim-mech-catalog.js'),types=require('../ui/sim-mechanism-types.js');
const library=require('../ui/sim-mech-library.js'),records=require('../ui/sim-mech-library-data.js');
const source=fs.readFileSync(require.resolve('../ui/sim-mechanism-list.js'),'utf8');
// Render the actual catalog and capture the picker click handler. Browser tests
// exercise live filtering, so this fixture doesn't need to model a DOM.
function openPicker(only){
  const context={DeckMechanismTypes:{...types,CHASSIS_ONLY:only},DeckMechCatalog:catalog,
    DeckMechLibrary:library,DeckMechLibraryData:records,document:{addEventListener(){}},URL};
  vm.runInNewContext(source,context);
  const listeners={},calls=[];
  const host={contains:()=>false,querySelectorAll:()=>[],addEventListener(){}};
  const picker={...host,querySelector:()=>null,addEventListener:(name,handler)=>{listeners[name]=handler;}};
  const api={kinematics:()=>({joints:[],actuators:[],couplings:[]}),cad:()=>false,game:()=>true,
    chassis:id=>calls.push(['chassis',id]),addGame:(kind,id)=>calls.push([kind,id]),
    joints:()=>({add:id=>{calls.push(['joint',id]);}})};
  context.DeckMechanismList.create({host,picker,api}).open();
  const add=v=>listeners.click({target:{closest:s=>s==='[data-m]'?{dataset:{m:'add',v}}:null}});
  return {html:picker.innerHTML,add,calls};
}

test('chassis-only catalog keeps searchable preview cards and excludes chassis choices',()=>{
  const {html}=openPicker(true);
  for(const marker of ['data-chassis-only','data-types-search','data-pick-cat="lift"','data-v="lib:arm-with-wrist"'])
    assert.ok(html.includes(marker),marker);
  assert.ok(!/data-(?:pick-)?cat="(?:drive|odometry)"|data-m="add"|data-lib-add/.test(html));
  for(const id of [...Object.keys(catalog.CHASSIS),...Object.keys(catalog.DRIVE_KITS)])
    assert.ok(!html.includes('data-v="lib:'+id+'"')&&!html.includes('data-v="cat:'+id+'"'),id);
  const cards=html.match(/<button [^>]*data-find="[^"]*"[^>]*>/g)||[];
  for(const card of cards)assert.match(card,/aria-disabled="true"/);
  const roller=cards.find(tag=>tag.includes('data-v="cat:os-roller-pack"'));
  const index=roller?.match(/data-find="([^"]*)"/)?.[1]||'';
  assert.match(index,/november/);assert.match(index,/pack-rol/);
});

test('stale Add actions are ignored in preview and still work in the editable picker',()=>{
  const preview=openPicker(true);
  for(const [value,expected] of [['cat:gb-strafer',['chassis','gb-strafer']],['lib:gobilda-pinpoint',['chassis','fused']],
    ['cat:gb-viper-2s-336',['joint','lift']],['game:shooter:fixed',['shooter','fixed']]]){
    preview.add(value);assert.deepEqual(preview.calls,[],value);
    const editable=openPicker(false);
    assert.ok(!editable.html.includes('data-chassis-only'));
    assert.ok(editable.html.includes('data-m="add" data-v="'+value+'"'),value);
    editable.add(value);assert.deepEqual(editable.calls,[expected],value);
  }
});
