'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const FIELD=require('../ui/field-biobuzz.js'),root=path.join(__dirname,'..'),deps=path.join(root,'.cache/simulation-deps/node_modules');
const skip=['three','esbuild'].every(name=>fs.existsSync(path.join(deps,name)))?false:'build the simulation dependencies for Three.js';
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
 assert.equal(mesh(pieces,'pollen').count,4);assert.equal(mesh(pieces,'nectar').count,3);assert.equal(mesh(pieces,'shadow').count,5,'the two on the floor and the three in the tray');
 const {p}=read(pieces,'pollen');near(p.x,77);near(p.y,66);near(p.z,1.4);near(read(pieces,'pollen',3).p.x,79);
 FIELD.staging.nectar.area.red.slice(0,3).forEach((spot,i)=>{const {p}=read(pieces,'nectar',i);near(p.x,spot[0]);near(p.y,spot[1]);near(p.z,spot[2]);});
 pieces.update({balls:[]});pieces.update(undefined);assert.equal(mesh(pieces,'pollen').count,0);
});
test('a full match fits, and so does every saved kind of colour',{skip},()=>{
 const pieces=load().buildPieces(),balls=[];for(let i=0;i<56;i++)balls.push(ball(i,'ground',i,0,0,i<40?'yellow':i<48?'red':'blue'));
 pieces.update({balls});assert.equal(mesh(pieces,'pollen').count,40);assert.equal(mesh(pieces,'nectar').count,16);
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
