'use strict';
// Builds Simulate's 3D BIOBUZZ field without a screen and checks where its parts stand against ui/field-biobuzz.js.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const FIELD=require('../ui/field-biobuzz.js'),TAGS=require('../ui/field-camera-tags.js'),CODES=require('../ui/field-camera-36h11.js'),root=path.join(__dirname,'..'),deps=path.join(root,'.cache/simulation-deps/node_modules');
const skip=['three','esbuild'].every(name=>fs.existsSync(path.join(deps,name)))?false:'build the simulation dependencies for Three.js',C=FIELD.SIZE/2;
// A canvas that only remembers its rectangles, which is all the tags are made of.
function canvas(){
 const rects=[],ctx=new Proxy({fillStyle:'',fillRect(x,y,w,h){rects.push([x,y,w,h,ctx.fillStyle]);},createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})},{get:(t,k)=>k in t?t[k]:()=>{}});
 return {width:0,height:0,rects,getContext:()=>ctx};
}
let kit;
function load(){
 if(kit)return kit;
 const built=require(path.join(deps,'esbuild')).buildSync({bundle:true,write:false,format:'cjs',platform:'node',nodePaths:[deps],stdin:{contents:"export * as THREE from 'three';export {buildBiobuzzField,updateBiobuzzField} from './tools/simulation/field/index.js';",resolveDir:root}});
 const module={exports:{}};new Function('module','exports','require','document',built.outputFiles[0].text)(module,module.exports,require,{createElement:canvas});return kit=module.exports;
}
function build(){const {THREE,buildBiobuzzField}=load(),field=buildBiobuzzField(),scene=new THREE.Scene();scene.add(field.group);scene.position.set(C,C,0);scene.updateMatrixWorld(true);return {...field,scene};}
// Every corner of every mesh under `object`, in field inches; a mesh drawn many times counts each time.
function points(object,pick=()=>true){
 const {THREE}=load(),out=[],m=new THREE.Matrix4();
 object.traverse(o=>{if(!o.isMesh||!pick(o))return;const p=o.geometry.attributes.position,c=o.geometry.attributes.color;
  for(let n=0;n<(o.isInstancedMesh?o.count:1);n++){m.copy(o.matrixWorld);if(o.isInstancedMesh){const own=new THREE.Matrix4();o.getMatrixAt(n,own);m.multiply(own);}
   for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(m);if(c)v.color=[c.getX(i),c.getY(i),c.getZ(i)];out.push(v);}}});
 return out;
}
const box=list=>['x','y','z'].map(k=>list.reduce(([a,b],p)=>[Math.min(a,p[k]),Math.max(b,p[k])],[Infinity,-Infinity]));
const close=(got,want,off,what)=>got.flat().forEach((v,i)=>assert.ok(Math.abs(v-want.flat()[i])<=off,`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`));
const world=(red,blue)=>({biobuzz:{hives:{red:{up:'south',...red},blue:{up:'north',...blue}}}});

test('the hive stands on its feet in the middle, with both trays on their pivots',{skip},()=>{
 const {scene,trays}=build(),{frame,pivot}=FIELD.hive,hive=trays.red.parent,w=frame.footBar.outerX,d=frame.depth/2;
 assert.ok(hive);const own=new Set(['red','blue'].flatMap(a=>{const l=[];trays[a].traverse(o=>l.push(o));return l;}));
 const [x,y,z]=box(points(hive,o=>!own.has(o)));close([x,y],[[C-w,C+w],[C-d,C+d]],.15,'frame');assert.ok(z[0]>-.05&&z[0]<.1&&z[1]>pivot.red[2]&&z[1]<46,`frame from ${z[0]} to ${z[1]}`);
 for(const a of ['red','blue']){
  let top=trays[a];while(top.parent)top=top.parent;assert.ok(top===scene,`the ${a} tray is part of the field`);
  const at=trays[a].getWorldPosition(new (load().THREE.Vector3)());close([at.toArray()],[pivot[a]],1e-6,`${a} tray`);
 }
});
test('a tray leans the way its cell is up, and a tip turns it over',{skip},()=>{
 const {scene,trays,...field}=build(),{updateBiobuzzField}=load();
 // Which end is up: the highest corner south of the pivot against the highest one north of it.
 const high=a=>{scene.updateMatrixWorld(true);const p=points(trays[a]),[,s]=box(p.filter(v=>v.y<C))[2],[,n]=box(p.filter(v=>v.y>C))[2];return s>n+15?'south':n>s+15?'north':'level';};
 const show=w=>{updateBiobuzzField({...field,trays},w);return [high('red'),high('blue')];};
 assert.deepEqual([high('red'),high('blue')],['south','north'],'as built');
 assert.deepEqual(show(world()),['south','north']);
 assert.deepEqual(show(world({up:'north'})),['north','north']);assert.deepEqual(show(world({},{up:'south'})),['south','south']);
 assert.deepEqual(show(world({angle:Math.PI/6},{angle:-Math.PI/6})),['north','south'],'the angle the physics gives');
 assert.deepEqual(show(world({angle:0},{angle:0})),['level','level']);
});
test('a flower stands at each of its four places, turned into the field',{skip},()=>{
 const {scene}=build(),all=points(scene),{outline,z}=FIELD.flower.top,R=outline.map(([u,v,r])=>[Math.abs(u),Math.abs(v)]),u=Math.max(...R.map(p=>p[0])),v=Math.max(...R.map(p=>p[1]));
 assert.equal(FIELD.flowers.length,4);
 for(const {at,into} of FIELD.flowers){
  const near=all.filter(p=>Math.hypot(p.x-at[0],p.y-at[1])<4),ring=box(near.filter(p=>p.z>z[0]-.05&&p.z<z[1]+.05)),[dx,dy]=into[0]?[u,v]:[v,u];
  close(ring.slice(0,2),[[at[0]-dx,at[0]+dx],[at[1]-dy,at[1]+dy]],.35,`top ring at ${at}`);
  // The backstop is on the side of the wall.
  const back=near.filter(p=>p.z>z[1]+.9),side=back.reduce((s,p)=>s+(p.x-at[0])*into[0]+(p.y-at[1])*into[1],0)/back.length;assert.ok(back.length&&side<-1,`backstop at ${at}: ${side}`);
  assert.ok(near.some(p=>p.z>=0&&p.z<.5&&Math.hypot(p.x-at[0],p.y-at[1])<3.4),`bottom ring at ${at}`);
 }
});
test('the tape, the walls and the trays beside them are where the manual puts them',{skip},()=>{
 const {scene}=build(),{zones,wall,elementTray}=FIELD,all=points(scene),tape=points(scene,o=>o.material.polygonOffset);
 const corners=r=>[[r.x0,r.y0],[r.x1,r.y0],[r.x1,r.y1],[r.x0,r.y1]];
 for(const a of ['red','blue']){
  const laid=(r,z)=>{for(const [x,y] of corners(r)){const p=tape.find(p=>Math.hypot(p.x-x,p.y-y)<.05&&Math.abs(p.z-z)<.05);assert.ok(p,`${a} tape at ${x}, ${y}`);const [red,,blue]=p.color;assert.ok(a==='red'?red>3*blue:blue>3*red,`${a} tape is ${p.color}`);}};
  for(const r of [...zones.loading[a].strips,zones.garden[a].rect])laid(r,0);for(const r of zones.area[a].strips)laid(r,wall.base);
  for(const [x,y] of corners(elementTray.rect[a]))assert.ok(all.some(p=>Math.hypot(p.x-x,p.y-y)<.01&&Math.abs(p.z-wall.base-elementTray.height)<.01),`${a} tray corner at ${x}, ${y}`);
 }
 const o=wall.outside,rail=all.filter(p=>p.z>wall.top-1&&p.z<=wall.top+.01&&p.x>o.x0-1&&p.x<o.x1+1&&p.y>o.y0-1&&p.y<o.y1+1);
 close(box(rail).slice(0,2),[[o.x0,o.x1],[o.y0,o.y1]],.3,'wall');
});
test('each AprilTag can be read from below, with its own id at its own place',{skip},()=>{
 const {trays}=build(),{THREE}=load(),{clusters,size,h}=FIELD.tags,ray=new THREE.Raycaster(),cell=size/8,up=new THREE.Vector3(),from=new THREE.Vector3(),read=[];
 for(const {alliance,top,tags} of clusters){
  const tray=trays[alliance],meshes=[];tray.traverse(o=>{if(o.isMesh)meshes.push(o);});up.set(0,0,1).transformDirection(tray.matrixWorld);
  for(const {id,x,y} of tags){
   const want=TAGS.cells(id,CODES);let wrong=0;
   // Seen from below with the tag's top away from you, +x is to the left when that top points north.
   for(let r=0;r<10;r++)for(let k=0;k<10;k++){
    from.set(x-top*(k-4.5)*cell,y+top*(4.5-r)*cell,FIELD.hive.tray.floor+h-3).applyMatrix4(tray.matrixWorld);ray.set(from,up);
    const hit=ray.intersectObjects(meshes,false)[0];assert.ok(hit?.object.material.map,`something hides tag ${id}, or it is not there`);
    const {image}=hit.object.material.map,px=hit.uv.x*image.width,py=(1-hit.uv.y)*image.height,paint=image.rects.findLast(([a,b,w,t])=>px>=a&&px<a+w&&py>=b&&py<b+t);
    if((paint[4]===FIELD.tags.colors.white)!==!!want[r*10+k])wrong++;
   }
   assert.equal(wrong,0,`tag ${id}: ${wrong} of 100 squares are wrong`);read.push(id);
  }
 }
 assert.deepEqual(read.sort((a,b)=>a-b),Array.from({length:16},(_,i)=>30+i));
});
