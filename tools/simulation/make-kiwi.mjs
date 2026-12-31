// node tools/simulation/make-kiwi.mjs [path to portfolio cad/models/2026-12-04]
// Convert the portfolio's Kiwi V2 display assembly and pocketed plate to Torque inches.
import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import * as T from '../../.cache/simulation-deps/node_modules/three/build/three.module.js';
import {MeshoptDecoder} from '../../.cache/simulation-deps/node_modules/three/examples/jsm/libs/meshopt_decoder.module.js';
import {GLTFLoader} from '../../.cache/simulation-deps/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from '../../.cache/simulation-deps/node_modules/three/examples/jsm/exporters/GLTFExporter.js';

const dir=process.argv[2]||'../AloeVeraZ.github.io/cad/models/2026-12-04';
const load=async file=>{
  const input=fs.readFileSync(path.join(dir,file));
  const {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(input.buffer.slice(input.byteOffset,input.byteOffset+input.length),'');
  scene.updateMatrixWorld(true);
  return scene;
};
const chassis=await load('kiwi-v2/light.glb'),plate=await load('kiwi-plate/assembly.glb');
const joints=JSON.parse(fs.readFileSync(path.join(dir,'kiwi-v2/joints.json')));
const names=['front','backLeft','backRight'];
const inch=1/.0254;
const robot=new T.Matrix4().set(0,0,inch,0,inch,0,0,0,0,inch,0,0,0,0,0,1);
const output=new T.Scene(),batches=new Map();
const modules=joints.map(({origin,axis,radius},i)=>{
  const at=new T.Vector3(...origin).applyMatrix4(robot);
  const pod=new T.Group(),wheel=new T.Group();
  pod.name=names[i];pod.position.copy(at);output.add(pod);pod.add(wheel);
  pod.userData.deckSteer={index:i,x:at.x,y:at.y};
  wheel.name=names[i]+'Wheel';
  wheel.userData.deckWheel={kind:'swerve',module:i,x:at.x,y:at.y,axis:[0,1,0],radius:radius*inch,angle:0};
  // All wheels start facing forward. The supplied front axle is sideways.
  const local=new T.Matrix4().makeRotationZ(Math.atan2(axis[2],axis[0])).multiply(new T.Matrix4().makeTranslation(-at.x,-at.y,-at.z));
  return {at,pod,wheel,local};
});
if(modules.length!==3||modules[0].at.x<=0||modules[1].at.y<=0||modules[2].at.y>=0)throw Error('Unexpected Kiwi axes');

// Split the STEP compound at shared vertices so the shipping bumper and the
// solid plate can be replaced without losing the two small odometry mounts.
function solidGeometries(geometry) {
    const position = geometry.attributes.position, index = geometry.index;
    const parents = Int32Array.from({length:position.count}, (_,i)=>i);
    function root(i) {
        while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; }
        return i;
    }
    const seams = new Map();
    for (let i=0; i<position.count; i++) {
        const key = [position.getX(i),position.getY(i),position.getZ(i)].join(',');
        if (seams.has(key)) parents[i] = seams.get(key);
        else seams.set(key,i);
    }
    const indices = index ? index.array : parents.map((_,i)=>i);
    for (let i=0; i<indices.length; i+=3) {
        const a = root(indices[i]);
        parents[root(indices[i+1])] = a;
        parents[root(indices[i+2])] = a;
    }
    const shells = new Map();
    for (const i of indices) {
        const key = root(i);
        if (!shells.has(key)) shells.set(key,[]);
        shells.get(key).push(i);
    }
    if (shells.size === 1) return [geometry];
    return [...shells.values()].map(triangles => {
        const shell = new T.BufferGeometry();
        for (const [name, value] of Object.entries(geometry.attributes)) shell.setAttribute(name,value);
        shell.setIndex(triangles);
        return shell;
    });
}
function add(node,isPlate){
  if(!node.isMesh)return;
  const chain=[];
  for(let o=node;o;o=o.parent)if(o.userData.name)chain.push(o.userData.name);
  const frame=!isPlate&&chain[0]==='COMPOUND'&&chain.length===2;
  const mount=chain[0]==='COMPOUND'&&chain[1]==='New Moduel v1';
  const fork=chain.some(n=>/^v4 Pod/.test(n));
  const tire=chain.some(n=>/^v4 Wheel/.test(n))||/^(Tread|AXON-ROBOTICS_52T_BEVEL|2106 Series Stainless Steel REX Shaft|1611-0514-0008)/.test(chain[0]);
  const transform=robot.clone().multiply(node.matrixWorld);
  let parent=output;
  if(fork){
    const c=new T.Box3().setFromObject(node,true).getCenter(new T.Vector3()).applyMatrix4(robot);
    const m=modules.reduce((a,b)=>c.distanceTo(a.at)<c.distanceTo(b.at)?a:b);
    parent=tire?m.wheel:m.pod;
    transform.premultiply(m.local);
  }
  for(const g of frame||mount?solidGeometries(node.geometry):[node.geometry]){
    const {position,normal}=g.attributes,v=new T.Vector3();
    if(frame||mount){
      const box=new T.Box3();
      for(const i of g.index.array)box.expandByPoint(v.fromBufferAttribute(position,i).applyMatrix4(node.matrixWorld));
      const {x,y,z}=box.getSize(v);
      if(frame&&((y>.035&&x>.18&&z>.12)||(x>.4&&y<.007&&z>.3))||mount&&Math.abs(y-.00635)<.0001)continue;
    }
    const key=parent.name+':'+node.material.uuid;
    if(!batches.has(key))batches.set(key,{parent,mat:node.material.clone(),pos:[],norm:[],idx:[]});
    const {mat,pos,norm,idx}=batches.get(key),remap=new Map();
    if(isPlate)mat.color.setHex(0x858991);
    mat.metalness=.24;mat.roughness=.55;
    const nm=new T.Matrix3().getNormalMatrix(transform);
    for(const i of g.index.array){
      if(!remap.has(i)){
        remap.set(i,pos.length/3);
        v.fromBufferAttribute(position,i).applyMatrix4(transform);
        pos.push(...v.toArray().map(x=>Math.round(x*10000)/10000));
        v.fromBufferAttribute(normal,i).applyNormalMatrix(nm);
        norm.push(...v.toArray());
      }
      idx.push(remap.get(i));
    }
  }
}
chassis.traverse(n=>add(n,false));plate.traverse(n=>add(n,true));
for(const {parent,mat,pos,norm,idx} of batches.values()){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(norm,3));
  g.setIndex(idx);
  parent.add(new T.Mesh(g,mat));
}
const box=new T.Box3().setFromObject(output,true),center=box.getCenter(new T.Vector3());
console.log('Envelope',box,box.getSize(new T.Vector3()));
for(const m of modules){
  if(!m.wheel.children.length)throw Error('Missing wheel');
  console.log(m.pod.name,m.at.clone().sub(center).toArray(),m.wheel.children.length);
}
globalThis.FileReader??=class{readAsArrayBuffer(b){b.arrayBuffer().then(r=>{this.result=r;this.onloadend?.();});}};
const bytes=await new GLTFExporter().parseAsync(output,{binary:true});
fs.writeFileSync('ui/assets/robots/kiwi.glb.gz',gzipSync(Buffer.from(bytes),{level:9}));
