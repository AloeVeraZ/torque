// POLLEN and NECTAR: perforated hollow balls, drawn from the simulator's frame. buildPieces() -> {group, update(world)}.
import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import FIELD from '../../../ui/field-biobuzz.js';
import {material} from './kit.js';
import {hiveTiltAngle} from './index.js';
const {pieces,staging,wall,tape,SIZE,flower,flowers,hive}=FIELD;
const HOLE={pollen:.5,nectar:.7};                         // est, M Fig 9-13 and 9-14 at 450 dpi: the opening inside the moulded lip
const SHELL=.08;                                          // est, M Fig 9-13: wall seen through the holes
// 26 holes: a pole, 5 and 7 on each half, no hole on the seam. est, M Fig 9-13: rows near 20 and 50 degrees, 49 degrees between neighbours.
const HOLES=[1,-1].flatMap(half=>[[90,1],[52,5],[20,7]].flatMap(([lat,n],row)=>Array.from({length:n},(_,i)=>{
  const a=(i+row*.5+(half<0?.5:0))*2*Math.PI/n,b=lat*Math.PI/180;return new THREE.Vector3(Math.cos(b)*Math.cos(a),Math.cos(b)*Math.sin(a),half*Math.sin(b));})));
const SIDES=13,CAPACITY=64,JUMP=8,FADE=3;                 // a ball further than JUMP inches from its last place was moved, not rolled; its floor shadow is gone FADE inches up
const TINT=new THREE.Color().setScalar(.55);               // the view's light is bright: this brings the balls back to the colours in Fig 9-13 and 9-14
// The simulator starts pieces in the air and drops them in the first ticks, and flat physics never lets them down. Until SETTLED
// they are drawn where they come to rest, then handed over to the simulator's own places by tick HANDED.
const SETTLED=18,HANDED=42,SIDE=hive.tray.back,ROW=3;
const COLUMN=Math.hypot(...flower.pipes.at[0])-flower.pipes.diameter/2; // free radius between the four pipes
const SIM_CENTER=[.055,.158];                             // the simulator's flower axis from ours, [u, v]: only tells which way a piece leans
const shells={};
// The sphere between the hole rims is the convex hull of the rims and a few points between them, less the caps over the holes.
function shell(kind){
  if(shells[kind])return shells[kind];
  const R=pieces[kind].diameter/2,a=HOLE[kind]/2,reach=Math.asin(a/R),points=[],position=[],normal=[],color=[],u=new THREE.Vector3(),v=new THREE.Vector3();
  const vertex=(p,n,c)=>{position.push(p.x,p.y,p.z);normal.push(n.x,n.y,n.z);color.push(c,c,c);};
  HOLES.forEach((axis,hole)=>{
    u.set(0,0,1);if(Math.abs(axis.z)>.9)u.set(1,0,0);u.cross(axis).normalize();v.crossVectors(axis,u);
    const rim=Array.from({length:SIDES},(_,i)=>{
      const t=i*2*Math.PI/SIDES,side=new THREE.Vector3().addScaledVector(u,Math.cos(t)).addScaledVector(v,Math.sin(t)),at=r=>side.clone().multiplyScalar(a).addScaledVector(axis,Math.sqrt(r*r-a*a));
      const outer=Object.assign(at(R),{hole});points.push(outer);
      return {outer,inner:at(R-SHELL),lip:side.clone().negate().addScaledVector(axis,1).normalize(),in:side.clone().negate()};
    });
    rim.forEach((p,i)=>{const q=rim[(i+1)%SIDES];
      vertex(p.outer,p.lip,1);vertex(q.outer,q.lip,1);vertex(q.inner,q.in,.75);vertex(p.outer,p.lip,1);vertex(q.inner,q.in,.75);vertex(p.inner,p.in,.75);});
  });
  for(let i=0,n=230;i<n;i++){                             // evenly spread, so the outline stays round
    const z=1-(2*i+1)/n,t=i*2.399963,p=new THREE.Vector3(Math.cos(t),Math.sin(t),0).multiplyScalar(Math.sqrt(1-z*z)).setZ(z);
    if(HOLES.every(h=>h.angleTo(p)>reach+.1))points.push(p.multiplyScalar(R));
  }
  for(const face of new ConvexHull().setFromPoints(points).faces){
    const p=[0,1,2].map(i=>face.getEdge(i).head().point);if(p[0].hole!==undefined&&p.every(x=>x.hole===p[0].hole))continue;
    for(const x of p)vertex(x,u.copy(x).normalize(),1);
  }
  const g=new THREE.BufferGeometry();for(const [name,list] of Object.entries({position,normal,color}))g.setAttribute(name,new THREE.Float32BufferAttribute(list,3));
  return shells[kind]=g;
}
// Satin polyethylene. The inside is the same surface seen from behind, darker; the moulded seam is a ridge in the normals.
function plastic(){
  const m=material({vertexColors:true,color:TINT,side:THREE.DoubleSide,roughness:.42,envMapIntensity:.35});
  m.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying float vSeam;varying vec3 vPole;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvSeam=position.z/length(position);vPole=normalMatrix*mat3(instanceMatrix)*vec3(0.,0.,1.);');
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying float vSeam;varying vec3 vPole;')
      .replace('#include <color_fragment>','#include <color_fragment>\nif(!gl_FrontFacing)diffuseColor.rgb*=.42;')
      .replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\nfloat ridge=vSeam/.02;normal=normalize(normal+normalize(vPole)*ridge*exp(-ridge*ridge)*1.1*faceDirection);');
  };
  return m;
}
// Soft dark disc: white in the middle, black at the edge, taken away from what is under it.
function shade(){
  const g=new THREE.RingGeometry(0,1,18,3),p=g.attributes.position,color=[];
  for(let i=0;i<p.count;i++){const f=1-Math.min(1,Math.hypot(p.getX(i),p.getY(i))),c=f**3;color.push(c,c,c);}
  g.setAttribute('color',new THREE.Float32BufferAttribute(color,3));return g;
}
export function buildPieces(){
  const group=new THREE.Group(),plasticMaterial=plastic(),white=new THREE.Color(1,1,1);
  const instanced=(geometry,mat)=>{const m=new THREE.InstancedMesh(geometry,mat,CAPACITY);m.count=0;m.frustumCulled=false;m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);m.setColorAt(0,white);m.receiveShadow=false;group.add(m);return m;};
  const pollen=instanced(shell('pollen'),plasticMaterial),nectar=instanced(shell('nectar'),plasticMaterial),waiting=instanced(nectar.geometry,plasticMaterial);waiting.name='waiting';waiting.castShadow=true;waiting.layers.set(1);// outside the walls, as in ground.js
  pollen.name='pollen';nectar.name='nectar';pollen.receiveShadow=nectar.receiveShadow=waiting.receiveShadow=true;
  // A plain ball inside each one casts its shadow, for a fifth of the triangles, and keeps the sun out of the hollow.
  const caster=instanced(new THREE.IcosahedronGeometry(1,2),new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false}));caster.name='caster';caster.castShadow=true;
  const shadow=instanced(shade(),new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false,transparent:true,depthWrite:false,blending:THREE.CustomBlending,
    blendSrc:THREE.ZeroFactor,blendDst:THREE.OneMinusSrcColorFactor,blendSrcAlpha:THREE.ZeroFactor,blendDstAlpha:THREE.OneFactor}));shadow.name='shadow';
  const colors={yellow:new THREE.Color(pieces.pollen.color),red:new THREE.Color(pieces.nectar.color.red),blue:new THREE.Color(pieces.nectar.color.blue)};
  const seen=new Map(),stock={red:0,blue:0},at=new THREE.Vector3(),size=new THREE.Vector3(),axis=new THREE.Vector3(),step=new THREE.Quaternion(),still=new THREE.Quaternion(),m=new THREE.Matrix4(),dark=new THREE.Color(),spot=new THREE.Vector3();
  const first=id=>{const n=Number(id)||0,part=k=>(n*k)%1*2*Math.PI;return {x:NaN,y:NaN,turn:new THREE.Quaternion().setFromEuler(new THREE.Euler(part(.618034),part(.754878),part(.569840)))};};
  const put=(mesh,turn,scale,color)=>{mesh.setMatrixAt(mesh.count,m.compose(at,turn,size.setScalar(scale)));mesh.setColorAt(mesh.count++,color);};
  const columns=flowers.map(()=>new Array(10).fill(null)),rest=new Map(),centers=flowers.map((_,i)=>FIELD.flowerToField(i,SIM_CENTER));
  // Balls in a FLOWER stand on each other from the tile up, each leaning to the side it was dropped on, as far as the pipes let it.
  function stack(balls){
    for(const c of columns)c.fill(null);
    for(let i=0;i<balls.length;i++){const b=balls[i],el=b.state?.kind==='element'&&b.state.el;if(el&&el.startsWith('flower:')){const c=columns[+el.slice(7)];if(c&&b.state.slot<c.length)c[b.state.slot]=b;}}
    for(let f=0;f<columns.length;f++){
      const [cx,cy]=centers[f],into=flowers[f].into;let last=null,lastR=0;
      for(let k=0;k<columns[f].length;k++){
        const b=columns[f][k];if(!b)continue;let p=rest.get(b.id);if(!p)rest.set(b.id,p=new THREE.Vector3());
        const r=b.r,edge=flower.bottom.hole/2,dx=b.pos.x+SIZE/2-cx,dy=b.pos.y+SIZE/2-cy,d=Math.hypot(dx,dy),lean=Math.max(0,COLUMN-r),way=k%2?1:-1;
        if(!last)p.set(cx,cy,r>edge+.01?flower.bottom.z[1]+Math.sqrt(r*r-edge*edge):r);
        else{
          if(d>.005)p.set(cx+dx/d*lean,cy+dy/d*lean,0);else p.set(cx-into[1]*lean*way,cy+into[0]*lean*way,0);
          const gap=r+lastR;p.z=last.z+Math.sqrt(gap*gap-(p.x-last.x)**2-(p.y-last.y)**2);
        }
        last=p;lastR=r;
      }
    }
  }
  // Moves `at` from the simulator's place towards the resting one, by `share`.
  function settle(world,b,r,share){
    const el=b.state.el||'',slot=b.state.slot||0;
    if(el.startsWith('flower:')){const p=rest.get(b.id);if(p)at.lerp(p,share);return;}
    const a=el.slice(5),pivot=el.startsWith('hive:')&&hive.pivot[a];if(!pivot)return;
    // Rows of three across the CELL from its back skin; the first row is where the simulator puts its three NECTAR.
    const angle=hiveTiltAngle(world,a),c=Math.cos(angle),s=Math.sin(angle),y=(world.biobuzz.hives[a].up==='north'?1:-1)*(SIDE+r+Math.floor(slot/ROW)*pieces.nectar.diameter),z=hive.tray.floor+r;
    spot.set(FIELD.staging.nectar.cell.field[a][slot%ROW][0],pivot[1]+y*c-z*s,pivot[2]+y*s+z*c);at.lerp(spot,share);
  }
  function update(world){
    pollen.count=nectar.count=waiting.count=caster.count=shadow.count=stock.red=stock.blue=0;const balls=world?.balls||[],hives=world?.biobuzz?.hives;
    const falling=Number.isFinite(hives?.red?.angle),share=!hives?0:falling?1-THREE.MathUtils.clamp((world.tick-SETTLED)/(HANDED-SETTLED),0,1):1;
    if(share&&(!falling||world.tick<5||!rest.size))stack(balls); // once they bump into each other their places no longer tell the side
    for(let i=0;i<balls.length&&caster.count<CAPACITY;i++){
      const b=balls[i],kind=b.state?.kind,mesh=b.color==='yellow'?pollen:nectar;let s=seen.get(b.id);if(!s)seen.set(b.id,s=first(b.id));
      if(kind==='held'||kind==='scored'){s.x=NaN;continue;}
      const r=b.r||(mesh===pollen?pieces.pollen:pieces.nectar).diameter/2;let floor=0;
      if(kind==='stock'){                                 // all five are given one place: they wait in the tray outside the wall
        const place=staging.nectar.area[b.state.alliance]?.[stock[b.state.alliance]++];if(!place)continue;
        at.set(place[0],place[1],place[2]);s.x=NaN;put(waiting,s.turn,1,colors[b.color]||white);continue;
      }
      at.set(b.pos.x+SIZE/2,b.pos.y+SIZE/2,b.z+r);if(share&&kind==='element')settle(world,b,r,share);if(at.x<0||at.y<0||at.x>SIZE||at.y>SIZE)floor=wall.base;
      const dx=at.x-s.x,dy=at.y-s.y,d=Math.hypot(dx,dy);  // NaN when it has no last place, and then nothing turns
      if(d>0&&d<JUMP)s.turn.premultiply(step.setFromAxisAngle(axis.set(-dy/d,dx/d,0),d/r)).normalize();
      s.x=at.x;s.y=at.y;
      put(mesh,s.turn,1,colors[b.color]||white);put(caster,still,r*.94,white);
      const near=1-Math.max(0,at.z-r-floor)/FADE;
      if(near>0){at.z=floor+tape.z+.02;put(shadow,still,r*(1.25-.25*near),dark.setScalar(.6*near*near));}
    }
    for(const mesh of group.children){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;}
  }
  return {group,update};
}
