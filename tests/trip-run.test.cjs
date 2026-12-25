'use strict';
require('./no-robot.cjs');
// ui/ftc/trip-run.js, the game Drive shows while no robot answers, in a fake page: its keys, its record and a change of size.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../ui/ftc/trip-run.js'),'utf8');

function game(store={},setup=''){
  const on={},frames=[],drawn=[],texts=[],made=[];let now=0,height=320,resized;
  const context2d=()=>new Proxy({},{get:(o,k)=>k in o?o[k]:(o[k]=k==='drawImage'?(...a)=>drawn.push(a):k==='fillText'?s=>texts.push(String(s)):
    k==='measureText'?()=>({width:10}):()=>({addColorStop(){}})),set:(o,k,v)=>{o[k]=v;return true;}});
  const element=tag=>{let ctx;const e={tag,style:{},events:{},width:0,height:0,isConnected:true,offsetParent:{},innerHTML:'',hidden:false,
    getContext:()=>ctx||=context2d(),setAttribute(){},append(){},appendChild(){},remove(){},blur(){},setPointerCapture(){},
    addEventListener(t,fn){e.events[t]=fn;},getBoundingClientRect:()=>({left:0,top:0,width:800,height})};made.push(e);return e;};
  const document={createElement:element,body:{},documentElement:{},activeElement:null,querySelector:()=>null,addEventListener(){},removeEventListener(){}};
  const window={devicePixelRatio:1,addEventListener:(t,fn)=>{on[t]=fn;},removeEventListener(){}};
  const c=vm.createContext({window,document,navigator:{},performance:{now:()=>now},requestAnimationFrame:fn=>frames.push(fn),cancelAnimationFrame(){frames.length=0;},
    ResizeObserver:class{constructor(fn){resized=fn;}observe(){}disconnect(){}},getComputedStyle:()=>({}),
    localStorage:{getItem:k=>store[k]??null,setItem:(k,v)=>{store[k]=v;}}});
  vm.runInContext(setup+';'+code,c);
  const container={get clientHeight(){return height;},appendChild(){}};
  const run=window.DeckTripRun.create(container,{maxHeight:320,debug:true});
  const key=(type,code,extra={})=>{const e={type,code,key:code,repeat:false,target:{},defaultPrevented:false,...extra,preventDefault(){e.defaultPrevented=true;e.took=true;}};on[type](e);return !!e.took;};
  const step=(n=1)=>{for(let i=0;i<n;i++){now+=17;for(const fn of frames.splice(0))fn(now);}};
  // What the last frame drew of the world: [sprite, x, y] on the game's own back buffer.
  const sprites=()=>{drawn.length=0;step();return drawn.filter(a=>a.length===3&&a[0].tag==='canvas');};
  return {run,key,step,sprites,texts,store,document,state:()=>run.debug.state(),canvas:made.find(e=>e.className==='trip-run-canvas'),
    resize(h){height=h;resized();for(const fn of frames.splice(0))fn(now);}};
}
const button=(focusVisible=true)=>{const b={closest:s=>s.startsWith('button')?b:null,matches:s=>focusVisible&&s===':focus-visible'};return b;};

test('a button reached by keyboard keeps its Space, and a menu its arrows',()=>{
  const g=game();
  assert.equal(g.key('keydown','Space',{target:button()}),false,'the button is pressed');assert.equal(g.key('keyup','Space',{target:button()}),false);
  assert.equal(g.state().phase,'idle');
  g.key('keydown','ArrowUp',{defaultPrevented:true});assert.equal(g.state().phase,'idle','a menu handled it');
  // The Driver Station takes Space from its own INIT button (ui/ftc/ds.js), so that one is the game's.
  g.key('keydown','Space',{target:button(),defaultPrevented:true});assert.equal(g.state().phase,'play');
  const h=game();assert.equal(h.key('keydown','Space'),true);assert.equal(h.state().phase,'play');
});

test('tapping the game takes the focus off a button used before',()=>{
  const g=game();let blurred=0;g.document.activeElement={blur:()=>blurred++};
  g.canvas.events.pointerdown({button:0,preventDefault(){}});assert.equal(blurred,1);
});

test('a key let go with Ctrl down, or in a field, is let go; Cmd lets go of them all',()=>{
  for(const up of [{ctrlKey:true},{target:{tagName:'INPUT'}},null]){
    const g=game();g.key('keydown','Space');g.key('keyup','Space');g.step(60);
    const height=()=>g.sprites().find(a=>a[1]===16&&a[0].width<40)[0].height;
    const standing=height();g.key('keydown','ArrowDown');g.step(2);assert.ok(height()<standing,'ducking');
    if(up)g.key('keyup','ArrowDown',up);else g.key('keydown','MetaLeft',{key:'Meta',metaKey:true});
    g.step(2);assert.equal(height(),standing,JSON.stringify(up));
  }
});

test('a new record shows as the high score on the game over screen',()=>{
  const g=game({'torque-trip-best':'5'});g.key('keydown','Space');g.step(6000);assert.equal(g.state().phase,'over');
  const s=String(g.state().score).padStart(5,'0');assert.ok(g.state().score>5);assert.equal(g.texts.filter(t=>t.startsWith('HI')).at(-1),`HI ${s}   ${s}`);
});

test('a record another tab saved is not overwritten by a lower score',()=>{
  const g=game({'torque-trip-best':'5'});g.key('keydown','Space');g.store['torque-trip-best']='100000';g.step(6000);
  assert.equal(g.state().phase,'over');assert.equal(g.store['torque-trip-best'],'100000');
});

test('a change of height keeps the obstacles on the floor with the robot',()=>{
  // Chance held still: the first obstacle is a server, after about 2.5 s, on screen well before it can reach the robot.
  const g=game({},'Math.random=()=>0.5');g.key('keydown','Space');
  const things=()=>g.sprites().filter(a=>a[0].width<60),feet=list=>[...new Set(list.map(a=>a[2]+a[0].height))];
  for(let i=0;i<400&&things().length<2;i++);
  assert.equal(things().length,2,'the robot and an obstacle');const before=feet(things());assert.equal(before.length,1);
  g.resize(200);const after=things();assert.equal(after.length,2);assert.equal(feet(after).length,1,feet(after).join());assert.notDeepEqual(feet(after),before,'the floor moved');
});
