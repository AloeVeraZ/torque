// The four FLOWERS. One is modelled in its own frame (u into the field, v to its left, z up) and drawn four times.
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import FIELD from '../../../ui/field-biobuzz.js';
import {material,batch} from './kit.js';
const {flower:F,flowers,wall}=FIELD,TAU=2*Math.PI;
// Measured here because the dimension module does not have them. All est.
const BOTTOM=[[2.4,2.2,.65],[0,3.06,.5],[-2.43,2.23,.8],[-2.43,-2.23,.8],[0,-3.06,.5],[2.4,-2.2,.65]]; // EG 10.2 and IG 5.3 plan views: its back edge is .03 further out, with rounder corners
const CHAMFER={radius:1.66,drop:.15};                     // IG 5.3, EG 10.3: lead-in round the bottom hole
const LUG=[[-2.4,1.75,.05],[-2.6,1.02,.05],[-2.4,.84,.05]]; // M Fig 9-12 top view: the middle ring reaches round the uprights
const FRONT_SCREW={u:2.13,recess:.22,head:.16};           // IG 5.3: through the bottom ring into the tile mount
const SLOT={width:.17,screw:.51,head:.13};       // M Fig 9-12: slot and pipe screw on the outer side of every socket
const STRIP_SCREW=.2;                                     // M Fig 9-12: pan heads on the backstop
const CLIP={front:-.92,horn:2.4,arc:2.1,bore:.56,plate:.14,lip:.25,over:.25}; // EG 10.1, IG 5.4: horns round the pipes, plate over the rail, lip behind it
const TINT=new THREE.Color().setScalar(.55);               // the view's light is bright: this brings the plastics back to the colours in Fig 9-12
const PIN={u:-3.1,v:2.85,ring:.36,wire:.045};             // EG 10.3: ring pins that hold the clip to the wall
// A closed outline of [x, y, corner radius].
function outline(points,path=new THREE.Shape()){
  const n=points.length,a=new THREE.Vector2(),b=new THREE.Vector2();
  points.forEach(([x,y,r=0],i)=>{
    const p=points[(i+n-1)%n],q=points[(i+1)%n];a.set(p[0]-x,p[1]-y).normalize();b.set(q[0]-x,q[1]-y).normalize();
    const half=Math.acos(THREE.MathUtils.clamp(a.dot(b),-1,1))/2,t=r/Math.tan(half);
    if(!r){path[i?'lineTo':'moveTo'](x,y);return;}
    path[i?'lineTo':'moveTo'](x+a.x*t,y+a.y*t);path.quadraticCurveTo(x,y,x+b.x*t,y+b.y*t);
  });
  path.closePath();return path;
}
const arc=(x,y,r,from,to,n)=>Array.from({length:n+1},(_,i)=>{const t=from+(to-from)*i/n;return new THREE.Vector2(x+r*Math.cos(t),y+r*Math.sin(t));});
const circle=(x,y,r,n=10)=>new THREE.Path(arc(x,y,r,TAU,0,n).slice(0,-1));
// Upright from z0 to z1, its edges eased inside the outline so published sizes stay true.
function solid(shape,[z0,z1],{bevel=.035,curve=4}={}){
  const g=new THREE.ExtrudeGeometry(shape,{depth:z1-z0-2*bevel,bevelEnabled:bevel>0,bevelSize:bevel,bevelOffset:-bevel,bevelThickness:bevel,bevelSegments:1,curveSegments:curve});
  return toCreasedNormals(g.translate(0,0,z0+bevel),.7);
}
const turned=(r,[z0,z1],n=16,open=false,top=r)=>new THREE.CylinderGeometry(top,r,z1-z0,n,1,open).rotateX(Math.PI/2).translate(0,0,(z0+z1)/2);
// A pipe socket: a cup cut open where it would reach into the hole, which is why a sliver of pipe shows from above.
function socket([x,y],r,hole,bore){
  const d=Math.hypot(x,y),away=Math.atan2(y,x),cut=q=>Math.acos(THREE.MathUtils.clamp((hole*hole-d*d-q*q)/(2*d*q),-1,1)),o=cut(r),i=cut(bore);
  return new THREE.Shape([...arc(x,y,r,away-o,away+o,14),...arc(x,y,bore,away+i,away-i,9)]);
}
function ring(points,hole,...holes){const s=outline(points);s.holes.push(circle(0,0,hole/2,40),...holes);return s;}
function model(){
  const smooth=material({vertexColors:true,color:TINT,roughness:.4,envMapIntensity:.35}),matte=material({vertexColors:true,roughness:.62,envMapIntensity:.4}),metal=material({vertexColors:true,roughness:.36,metalness:.75});
  const parts=batch(),fine=batch(),color=new THREE.Color(),c=F.colors,move=(x,y,z=0)=>new THREE.Matrix4().makeTranslation(x,y,z);
  const add=(mat,hex,g,matrix,to=parts)=>{color.set(hex);const list=new Float32Array(g.attributes.position.count*3);for(let i=0;i<list.length;i+=3)color.toArray(list,i);g.setAttribute('color',new THREE.BufferAttribute(list,3));to.add(mat,g,matrix);},detail=(mat,hex,g,matrix)=>add(mat,hex,g,matrix,fine); // detail = too fine to cast a shadow anyone sees
  const pipe=F.pipes.diameter/2,steel='#c4c7c9';
  // Rings.
  const {top,middle,bottom}=F;
  add(smooth,c.top,solid(ring(top.outline,top.hole),top.z));
  const back=middle.outline.findIndex(p=>p[0]<0),lugged=[...middle.outline];lugged.splice(back+1,0,...LUG,...[...LUG].reverse().map(([u,v,r])=>[u,-v,r]));
  add(matte,c.middle,solid(ring(lugged,middle.hole,circle(FRONT_SCREW.u,0,.09)),middle.z));
  add(matte,c.bottom,solid(ring(BOTTOM,CHAMFER.radius*2,circle(FRONT_SCREW.u,0,FRONT_SCREW.recess)),bottom.z,{bevel:.03}));
  const lip=bottom.hole/2,[b0,b1]=bottom.z;
  detail(matte,c.bottom,toCreasedNormals(new THREE.LatheGeometry([[CHAMFER.radius+.01,b0],[lip,b0],[lip,b1-CHAMFER.drop],[CHAMFER.radius+.01,b1-.02]].map(p=>new THREE.Vector2(...p)),40).rotateX(Math.PI/2),.5));
  detail(metal,'#55585a',turned(FRONT_SCREW.head,[b0,b1-.1],12),move(FRONT_SCREW.u,0));
  // Pipes, their sockets, the slots with the pipe in their shade, and the screw at the end of each slot.
  const [[u0,v0],[u1,v1]]=top.outline,slope=Math.atan2(v1-v0,u0-u1); // the slots are cut in the rings' slanting sides
  for(const at of F.pipes.at){
    const [x,y]=at,side=Math.sign(y),edge=side*(v0+(u0-Math.abs(x))*Math.tan(slope));
    add(smooth,c.pipe,turned(pipe,F.pipes.z,20,true),move(x,y));
    detail(smooth,c.pipe,new THREE.RingGeometry(pipe-.09,pipe,20,1),move(x,y,F.pipes.z[1]));
    for(const [part,hex,mat,down] of [[top,c.top,smooth,1],[middle,c.middle,matte,0]]){
      const {radius,z}=part.socket,end=down?z[1]:z[0],into=down?-1:1,face=side*(Math.abs(y)+radius);
      add(mat,hex,solid(socket(at,radius,part.hole/2,pipe+.01),z,{bevel:.03}));
      detail(matte,'#2c4a22',new THREE.BoxGeometry(SLOT.width,.06,part.z[1]-part.z[0]-.08).rotateZ(-Math.sign(x)*side*slope),move(x,edge-side*.025,(part.z[0]+part.z[1])/2));
      detail(metal,steel,new THREE.SphereGeometry(SLOT.head,8,3,0,TAU,0,Math.PI/2).scale(1,.6,1).rotateX(side>0?0:Math.PI),move(x,face-side*.01,end+into*SLOT.screw));
    }
  }
  // Square uprights on the wall side.
  const h=F.uprights.size/2,post=solid(outline([[-h,-h,.07],[h,-h,.07],[h,h,.07],[-h,h,.07]]),F.uprights.z,{bevel:0,curve:2});
  for(const [x,y] of F.uprights.at)add(metal,c.upright,post.clone(),move(x,y).multiply(new THREE.Matrix4().makeRotationZ(-Math.sign(y)*F.uprights.turn*Math.PI/180)));
  backstop(add,detail,smooth,metal,steel);
  clip(add,detail,matte,metal,steel);
  const group=new THREE.Group();parts.into(group);return fine.into(group,{cast:false});
}
// The bent strip: holes every half inch and moulded pockets between them, on two spacers.
function backstop(add,detail,smooth,metal,steel){
  const {path,width,z,holes:hole}=F.backstop,w=width/2,s=new THREE.Shape(),p=path.map(a=>new THREE.Vector2(...a)),pockets=[],holes=[],n=[];
  for(let i=0;i<3;i++){const d=p[i+1].clone().sub(p[i]).normalize();n.push(new THREE.Vector2(-d.y,d.x));}
  const corner=(i,k)=>{const m=n[i-1].clone().add(n[i]).normalize();return p[i].clone().addScaledVector(m,k*w/m.dot(n[i]));},end=n.map(a=>Math.atan2(a.y,a.x));
  s.absarc(p[0].x,p[0].y,w,end[0],end[0]+Math.PI,false);for(const i of [1,2]){const q=corner(i,-1);s.lineTo(q.x,q.y);}
  s.absarc(p[3].x,p[3].y,w,end[2]-Math.PI,end[2],false);for(const i of [2,1]){const q=corner(i,1);s.lineTo(q.x,q.y);}s.closePath();
  const drill=(o,d,at)=>{const q=o.clone().addScaledVector(d,at);holes.push(circle(q.x,q.y,hole/2,8));};
  const pocket=(o,d,at)=>{const q=o.clone().addScaledVector(d,at),e=new THREE.Vector2(-d.y,d.x);for(const k of [1,-1])pockets.push(new THREE.Path([[-.07,.05],[.07,.05],[.14,.18],[-.14,.18]].map(([a,b])=>q.clone().addScaledVector(d,a).addScaledVector(e,k*b))));};
  for(const i of [0,3]){const d=p[i?2:1].clone().sub(p[i]).normalize();for(let k=1;k<=4;k++){drill(p[i],d,k/2);if(k>1)pocket(p[i],d,k/2-.25);}}
  const mid=p[1].clone().add(p[2]).divideScalar(2),along=new THREE.Vector2(0,1);for(const v of [-.75,-.25,.25,.75])drill(mid,along,v);for(const v of [-.5,0,.5])pocket(mid,along,v);
  const floor=z[1]-.05,base=s.clone(),face=s.clone();base.holes=holes;face.holes=[...holes,...pockets];
  add(smooth,'#4b2450',solid(base,[z[0],floor],{bevel:0,curve:4}));detail(smooth,F.colors.backstop,solid(face,[floor,z[1]],{bevel:0,curve:4}));
  for(const [x,y] of F.spacers.at){
    add(smooth,F.colors.spacer,turned(F.spacers.diameter/2,F.spacers.z,14,true),new THREE.Matrix4().makeTranslation(x,y,0));
    detail(metal,steel,new THREE.SphereGeometry(STRIP_SCREW,10,2,0,TAU,0,Math.PI/2).scale(1,.5,1).rotateX(Math.PI/2),new THREE.Matrix4().makeTranslation(x,y,z[1]));
    for(const t of [.4,.4+Math.PI/2])detail(metal,'#3c3e40',new THREE.BoxGeometry(.2,.035,.02).rotateZ(t),new THREE.Matrix4().makeTranslation(x,y,z[1]+.095));
  }
}
// The black clip: horns round the two wall-side pipes, a plate lying on the rail, a lip down its far side, and the ring pins.
function clip(add,detail,matte,metal,steel){
  const {width,u:[far],z:rail}=F.wallBracket,[px,py]=F.pipes.at.find(p=>p[0]<0&&p[1]>0),half=width/2,back=far-CLIP.over;
  // The bore is open towards the column: `gap` is half that opening, and meet() where its two ends lie on the big arc.
  const d=Math.hypot(px,py),toward=Math.atan2(-py,-px),gap=Math.acos((d*d+CLIP.bore**2-CLIP.arc**2)/(2*d*CLIP.bore)),meet=a=>Math.atan2(py+CLIP.bore*Math.sin(a),px+CLIP.bore*Math.cos(a));
  const edge=[[back,half-.35],[back+.25,half],[far+1.05,half],[px+.1,CLIP.horn+.2],[CLIP.front,CLIP.horn-.1]].map(p=>new THREE.Vector2(...p));
  const inside=[...arc(0,0,CLIP.arc,Math.acos(CLIP.front/CLIP.arc),meet(toward+gap),3),...arc(px,py,CLIP.bore,toward+gap,toward-gap+TAU,14),...arc(0,0,CLIP.arc,meet(toward-gap),Math.PI,6)];
  const plan=line=>{const side=[...line,...inside];return new THREE.Shape([...side,...side.slice(0,-1).reverse().map(p=>new THREE.Vector2(p.x,-p.y))]);};
  add(matte,F.colors.bracket,solid(plan(edge),[rail,rail+CLIP.plate],{bevel:.03}));
  add(matte,F.colors.bracket,solid(plan([new THREE.Vector2(far+wall.rail.depth+.05,CLIP.horn+.35),...edge.slice(3)]),[rail-CLIP.lip,rail+.01],{bevel:0}));
  add(matte,F.colors.bracket,new THREE.BoxGeometry(CLIP.over-.02,width-.7,CLIP.lip+.04),new THREE.Matrix4().makeTranslation(far-CLIP.over/2-.01,0,rail-CLIP.lip/2+.02));
  for(const k of [1,-1]){
    const at=new THREE.Matrix4().makeTranslation(PIN.u,k*PIN.v,rail+CLIP.plate);
    detail(metal,steel,turned(.1,[0,.2],8),at);detail(metal,steel,new THREE.TorusGeometry(PIN.ring,PIN.wire,4,16).rotateX(1.2).rotateZ(k*.5).translate(0,-k*.05,.2),at);
  }
}
export function buildFlowers(){
  const group=new THREE.Group(),m=new THREE.Matrix4();
  for(const part of [...model().children]){
    const mesh=new THREE.InstancedMesh(part.geometry,part.material,flowers.length);mesh.castShadow=part.castShadow;mesh.receiveShadow=true;
    flowers.forEach(({at,into:[a,b]},i)=>mesh.setMatrixAt(i,m.set(a,-b,0,at[0],b,a,0,at[1],0,0,1,0,0,0,0,1)));group.add(mesh);
  }
  return {group};
}
