'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const FIELD=require('../ui/field-biobuzz.js'),root=path.join(__dirname,'..'),deps=path.join(root,'.cache/simulation-deps/node_modules');
const skip=['three','esbuild'].every(name=>fs.existsSync(path.join(deps,name)))?false:'build the simulation dependencies for Three.js';
const physics=skip||(fs.existsSync(path.join(root,'sim-runtime/dsim-host.cjs'))?false:'run node tools/simulation/build.cjs first');
let kit;
function load(){
 if(kit)return kit;
 const built=require(path.join(deps,'esbuild')).buildSync({bundle:true,write:false,format:'cjs',platform:'node',nodePaths:[deps],stdin:{contents:"export * as THREE from 'three';export {buildPieces} from './tools/simulation/field/pieces.js';",resolveDir:root}});
 const module={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(module,module.exports,require);return kit=module.exports;
}
const ball=(id,kind,x=0,y=0,z=0,color='yellow',more={})=>({id,color,r:color==='yellow'?1.4:1.8,pos:{x,y},z,state:{kind,...more}});
const mesh=(pieces,name)=>pieces.group.children.find(m=>m.name===name);
function read(pieces,name,i=0){const {THREE}=load(),m=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();mesh(pieces,name).getMatrixAt(i,m);m.decompose(p,q,s);return {p,q};}
const near=(a,b,tolerance=1e-4)=>assert.ok(Math.abs(a-b)<tolerance,`${a} is not ${b}`);
test('each kind of piece is drawn where it is, and held and scored ones are not drawn',{skip},()=>{
 const pieces=load().buildPieces(),stock=[1,2,3].map(id=>ball(id,'stock',-68,35,0,'red',{alliance:'red'}));
 pieces.update({balls:[ball(10,'ground',5,-6),ball(11,'held'),ball(12,'scored'),ball(13,'element',1,2,48),ball(14,'flight',3,4,20),ball(15,'something new',7,8),...stock]});
 assert.equal(mesh(pieces,'pollen').count,4);assert.equal(mesh(pieces,'nectar').count,0);assert.equal(mesh(pieces,'waiting').count,3,'outside the walls, on the layer the straight-down view leaves out');assert.equal(mesh(pieces,'waiting').layers.mask,2);assert.equal(mesh(pieces,'shadow').count,2,'the two on the floor');
 const {p}=read(pieces,'pollen');near(p.x,77);near(p.y,66);near(p.z,1.4);near(read(pieces,'pollen',3).p.x,79);
 FIELD.staging.nectar.area.red.slice(0,3).forEach((spot,i)=>{const {p}=read(pieces,'waiting',i);near(p.x,spot[0]);near(p.y,spot[1]);near(p.z,spot[2]);});
 pieces.update({balls:[]});pieces.update(undefined);assert.equal(mesh(pieces,'pollen').count,0);
});
test('a full match fits, and so does every saved kind of colour',{skip},()=>{
 const pieces=load().buildPieces(),balls=[];for(let i=0;i<56;i++)balls.push(ball(i,'ground',i,0,0,i<40?'yellow':i<48?'red':'blue'));
 pieces.update({balls});assert.equal(mesh(pieces,'pollen').count,40);assert.equal(mesh(pieces,'nectar').count+mesh(pieces,'waiting').count,16);
 assert.ok(pieces.group.children.every(m=>!m.frustumCulled));
});
test('a ball rolls by the distance it went, about the axis across its way, and the same frame again changes nothing',{skip},()=>{
 const {THREE}=load(),pieces=load().buildPieces(),at=x=>pieces.update({balls:[ball(1,'ground',x)]});
 at(0);const start=read(pieces,'pollen').q;at(1.4);const turned=read(pieces,'pollen').q;
 near(turned.angleTo(start.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),1))),0,1e-3);
 at(1.4);at(1.4);near(read(pieces,'pollen').q.angleTo(turned),0,1e-3);
 at(0);near(read(pieces,'pollen').q.angleTo(start),0,1e-3);
});
test('a jump, and a turn in the robot or the tray, does not spin a ball',{skip},()=>{
 const pieces=load().buildPieces(),show=(...b)=>pieces.update({balls:[ball(...b)]});
 show(1,'ground',0);const {q}=read(pieces,'pollen');show(1,'ground',60);near(read(pieces,'pollen').q.angleTo(q),0,1e-3);
 show(1,'held',61);show(1,'ground',62);near(read(pieces,'pollen').q.angleTo(q),0,1e-3);near(read(pieces,'pollen').p.x,134);
});
test('balls do not all show the same side',{skip},()=>{
 const pieces=load().buildPieces();pieces.update({balls:[1,2,3,4].map(id=>ball(id,'ground',id*3))});
 for(let i=1;i<4;i++)assert.ok(read(pieces,'pollen',i).q.angleTo(read(pieces,'pollen',i-1).q)>.3);
});
// Where every piece is drawn, by id, in the order update() draws them.
function drawn(pieces,world){
 pieces.update(world);const n={pollen:0,nectar:0,waiting:0},out=new Map();
 for(const b of world.balls)if(!['held','scored'].includes(b.state.kind)){const name=b.state.kind==='stock'?'waiting':b.color==='yellow'?'pollen':'nectar';out.set(b.id,read(pieces,name,n[name]++).p);}
 return out;
}
async function run(kind,ticks){
 const {SimEngine}=require('../src/sim-engine.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'field-pieces-')),e=new SimEngine({workDir:dir,now:()=>0,emit(){}}),frames=[];
 try{await e.load({field:'biobuzz',physics:kind,start:{x:9.83,y:27,heading:0},robot:{drivetrain:'mecanum',length:17,width:17}});
  for(let i=0;i<=ticks;i++){frames.push(JSON.parse(JSON.stringify(e.frame().fieldState)));e.tick({forward:0,strafe:0,turn:0});}
 }finally{e.dispose();fs.rmSync(dir,{recursive:true,force:true});}
 return frames;
}
test('pieces start where the simulator lets them settle, and never jump as it starts',{skip:physics},async()=>{
 const frames=await run('3d',90),pieces=load().buildPieces(),shown=frames.map(w=>drawn(pieces,w)),last=frames.at(-1).balls;let inside=0;
 for(const b of last){
  if(b.state.kind!=='element')continue;inside++;const p=shown[0].get(b.id),[,a]=b.state.el.split('hive:'),x=a?FIELD.staging.nectar.cell.field[a][b.state.slot][0]:b.pos.x+72,off=Math.hypot(p.x-x,p.y-b.pos.y-72,p.z-b.z-b.r);
  // DSIM's physics starts a CELL's NECTAR in its middle; the manual puts it against one side, so x is checked against that.
  // Which way a ball leans in a FLOWER is chance: the simulator rolls some of them further round than their drop tells.
  assert.ok(off<(b.state.el.startsWith('hive')?.2:.9),`${b.id} in ${b.state.el} is ${off.toFixed(2)} from its settled place`);
 }
 assert.equal(inside,22);
 for(let i=1;i<shown.length;i++)for(const [id,p] of shown[i])assert.ok(p.distanceTo(shown[i-1].get(id))<.6,`${id} jumps at tick ${i}`);
 for(const b of last)if(b.state.kind==='element')near(shown.at(-1).get(b.id).x,b.pos.x+72);
});
test('flat physics never settles its pieces, so they stay at rest and turn with the tray',{skip:physics},async()=>{
 const [world]=await run('2d',0),pieces=load().buildPieces(),clear=map=>{const list=world.balls.filter(b=>b.state.kind==='element');
  for(const a of list)for(const b of list)if(a.id<b.id)assert.ok(map.get(a.id).distanceTo(map.get(b.id))>a.r+b.r-.01,`${a.id} is inside ${b.id}`);};
 const rest=drawn(pieces,world);clear(rest);
 world.balls.filter(b=>b.state.el==='flower:0').forEach(b=>assert.ok(b.state.slot||Math.abs(rest.get(b.id).z-1.4)<1e-4));
 const nectar=world.balls.filter(b=>b.state.el==='hive:red');nectar.forEach((b,i)=>{const p=rest.get(b.id),want=FIELD.staging.nectar.cell.field.red[i];near(p.x,want[0]);near(p.y,want[1]);near(p.z,want[2]);});
 // Five more are shot in: the simulator gives them all one place.
 world.balls.filter(b=>b.state.kind==='ground').slice(0,5).forEach((b,i)=>{b.state={kind:'element',el:'hive:red',slot:3+i};b.pos={...nectar[1].pos};b.z=nectar[1].z;});clear(drawn(pieces,world));
 const h=world.biobuzz.hives.red,pivot=FIELD.hive.pivot.red,angle=p=>Math.atan2(p.z-pivot[2],p.y-pivot[1]);h.tipping=2;
 near(angle(drawn(pieces,world).get(nectar[0].id))-angle(rest.get(nectar[0].id)),Math.PI/6);
});
