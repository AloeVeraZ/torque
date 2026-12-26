// What the game stands on: foam tiles, tape, the clear wall round them, the two cardboard trays and the shadows underneath.
import * as THREE from 'three';
import FIELD from '../../../ui/field-biobuzz.js';
import {material,matte,batch,painted} from './kit.js';
const {tiles,wall,zones,tape,elementTray,hive,flowers,flower,SIZE}=FIELD,C=SIZE/2,PITCH=tiles.pitch,TAB=tiles.tab.depth,IN=wall.inside,OUT=wall.outside,RAIL=wall.rail.depth;
// est, EG 11.3 corner picture (POLLEN 2.8 in = 159 px) and EG 10.2 (base bracket 6.1 in = 460 px): where the rails are drilled, measured from
// a rail's corner end and from a joint, and `line`, how far the holes sit from the inner face. The channel and the hinge are read off EG 10.1 and 11.3.
// The hall's lamps more than double what a surface sends back: colours read off FIRST's pictures are dimmed so they come out as pictured.
const seen=(color,k=.34)=>new THREE.Color(color).multiplyScalar(k);
const DRILLED={line:.63,hole:.1,screws:[.58,2.59],holes:[11.4,23.45,35.5],joint:.64},PIN=2.65,LINK=10;
const CHANNEL={from:.17,to:.62,floor:.5},SHEET=.2,GAP=.06,PIVOT=1.13;
const mm=(...a)=>new THREE.Matrix4().makeTranslation(...a);
const box=(x0,y0,z0,x1,y1,z1)=>new THREE.BoxGeometry(x1-x0,y1-y0,z1-z0).applyMatrix4(mm((x0+x1)/2,(y0+y1)/2,(z0+z1)/2));
// One colour, and with `a` one opacity, over a whole part, so parts of different colours share a mesh.
function dye(geometry,color,a){
  const g=geometry.index?geometry.toNonIndexed():geometry,c=new THREE.Color(color),n=g.attributes.position.count,v=a===undefined?[c.r,c.g,c.b]:[c.r,c.g,c.b,a];
  return g.setAttribute('color',new THREE.BufferAttribute(Float32Array.from({length:n*v.length},(_,i)=>v[i%v.length]),v.length));
}
const seeded=seed=>()=>(seed=(seed*1664525+1013904223)>>>0)/2**32;
const cached=make=>{let made;return ()=>made??=make();};

// ---- Tiles ----
// One side of a tile with its tooth corners rounded.
const side=cached(()=>{
  const path=FIELD.seam(),out=[path[0]],near=(p,q)=>{const l=Math.hypot(q[0]-p[0],q[1]-p[1]),k=Math.min(tiles.tab.radius,l/2)/l;return [p[0]+(q[0]-p[0])*k,p[1]+(q[1]-p[1])*k];};
  for(let i=1;i<path.length-1;i++){const p=path[i],a=near(p,path[i-1]),b=near(p,path[i+1]);out.push(a,[(a[0]+2*p[0]+b[0])/4,(a[1]+2*p[1]+b[1])/4],b);}
  return [...out,path.at(-1)];
});
const along=(x,y)=>side().map(([s,d])=>[x+s,y+d]),up=(x,y)=>side().map(([s,d])=>[x-d,y+s]);
// Cuts an outline at the wall; the teeth that reach it end there and the notches between them stay open.
function cut(points,axis,limit,sign){
  const out=[],inside=p=>sign*(p[axis]-limit)>=0;
  points.forEach((p,i)=>{const q=points[(i+1)%points.length];if(inside(p))out.push(p);if(inside(p)!==inside(q)){const k=(limit-p[axis])/(q[axis]-p[axis]);out.push([p[0]+(q[0]-p[0])*k,p[1]+(q[1]-p[1])*k]);}});
  return out;
}
const floor=cached(()=>{
  const position=[],normal=[],color=[],random=seeded(26),edge=PITCH*3-TAB/2-.01;
  const put=(p,z,n,tone)=>{position.push(p[0],p[1],z);normal.push(...n);color.push(tone,tone,tone);};
  for(let j=0;j<tiles.across;j++)for(let i=0;i<tiles.across;i++){
    const x=C+(i-3)*PITCH,y=C+(j-3)*PITCH,tone=1-.1*random();
    let ring=[...along(x,y).slice(0,-1),...up(x+PITCH,y).slice(0,-1),...along(x,y+PITCH).reverse().slice(0,-1),...up(x,y).reverse().slice(0,-1)];
    if(i===0)ring=cut(ring,0,IN.x0,1);if(j===0)ring=cut(ring,1,IN.y0,1);if(i===5)ring=cut(ring,0,IN.x1,-1);if(j===5)ring=cut(ring,1,IN.y1,-1);
    for(const f of THREE.ShapeUtils.triangulateShape(ring.map(p=>new THREE.Vector2(...p)),[]))for(const k of f)put(ring[k],0,[0,0,1],tone);
    // The cut edge of the foam, seen down the notches.
    ring.forEach((p,k)=>{const q=ring[(k+1)%ring.length];if(Math.max(Math.abs((p[0]+q[0])/2-C),Math.abs((p[1]+q[1])/2-C))<edge)return;
      const l=Math.hypot(q[0]-p[0],q[1]-p[1]);if(l<1e-6)return;const n=[(q[1]-p[1])/l,(p[0]-q[0])/l,0];
      for(const [v,z] of [[p,0],[p,1],[q,1],[p,0],[q,1],[q,0]])put(v,-z*tiles.thickness,n,.55);});
  }
  const g=new THREE.BufferGeometry(),set=(name,list,n)=>g.setAttribute(name,new THREE.Float32BufferAttribute(list,n));
  set('position',position,3);set('normal',normal,3);set('color',color,3);return onField(g);
});
// uv counts tiles from the field's centre; uv1 spans the field, for the contact shadows.
function onField(g){
  const p=g.attributes.position,uv=new Float32Array(p.count*2),uv1=new Float32Array(p.count*2);
  for(let i=0;i<p.count;i++){uv[i*2]=(p.getX(i)-C)/PITCH;uv[i*2+1]=(p.getY(i)-C)/PITCH;uv1[i*2]=p.getX(i)/SIZE;uv1[i*2+1]=p.getY(i)/SIZE;}
  g.setAttribute('uv',new THREE.BufferAttribute(uv,2));g.setAttribute('uv1',new THREE.BufferAttribute(uv1,2));return g;
}
const tiled=(texture,repeat=1)=>{texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(repeat,repeat);texture.anisotropy=16;return texture;};
// Closed-cell foam: fine pits, the same on every side so they repeat without a line.
const pits=()=>{
  const canvas=document.createElement('canvas'),w=canvas.width=canvas.height=256,ctx=canvas.getContext('2d'),random=seeded(7),raw=Float32Array.from({length:w*w},random),image=ctx.createImageData(w,w),at=(x,y)=>raw[((y+w)%w)*w+(x+w)%w];
  for(let y=0;y<w;y++)for(let x=0;x<w;x++){const v=255*(.4*at(x,y)+.15*(at(x-1,y)+at(x+1,y)+at(x,y-1)+at(x,y+1)));image.data.set([v,v,v,255],(y*w+x)*4);}
  ctx.putImageData(image,0,0);return canvas;
};
// One tile's worth of seams and pits, repeated: 87 dots an inch. The soft line under the thin one is what is left of the grid from far away.
const seams=cached(()=>tiled(painted(2048,2048,(ctx,w)=>{
  ctx.fillStyle='#fff';ctx.fillRect(0,0,w,w);ctx.globalAlpha=.3;ctx.globalCompositeOperation='multiply';ctx.fillStyle=ctx.createPattern(pits(),'repeat');ctx.fillRect(0,0,w,w);ctx.globalCompositeOperation='source-over';
  ctx.setTransform(w/PITCH,0,0,-w/PITCH,0,w);ctx.lineJoin='round';ctx.strokeStyle='#000';ctx.beginPath();
  for(const n of [0,PITCH])for(const from of [-PITCH,0,PITCH])for(const line of [along(from,n),up(n,from)])line.forEach((p,i)=>ctx[i?'lineTo':'moveTo'](...p));
  for(const [width,alpha] of [[.34,.03],[.25,.04],[.17,.05],[.1,.09],[.045,.62]]){ctx.lineWidth=width;ctx.globalAlpha=alpha;ctx.stroke();}
})));
// How much of the hall's light reaches each place on the foam: less beside the wall, the hive's feet and the flowers.
const occlusion=cached(()=>{
  const n=512,data=new Uint8Array(n*n*4).fill(255),light=new Float32Array(n*n).fill(1),f=hive.frame,k=SIZE/n;
  const rect=(x0,y0,x1,y1)=>(x,y)=>Math.hypot(Math.max(x0-x,x-x1,0),Math.max(y0-y,y-y1,0)),shade=(distance,strength,reach,[x0,y0,x1,y1])=>{
    const from=v=>Math.max(0,Math.floor((v-reach*5)/k)),to=v=>Math.min(n,Math.ceil((v+reach*5)/k));
    for(let j=from(y0);j<to(y1);j++)for(let i=from(x0);i<to(x1);i++)light[j*n+i]*=1-strength*Math.exp(-distance((i+.5)*k,(j+.5)*k)/reach);
  };
  for(const s of [-1,1]){
    const a=C+s*f.footBar.outerX,b=a-s*f.footBar.flange,bar=[Math.min(a,b),C-f.depth/2,Math.max(a,b),C+f.depth/2];shade(rect(...bar),.5,.9,bar);shade(rect(...bar),.12,4,bar);
    for(const t of [-1,1]){const x=C+s*f.leg.bottom[0],y=C+t*f.leg.bottom[1],[w,d]=f.foot.size,foot=[x-w/2,y-d/2,x+w/2,y+d/2];shade(rect(...foot),.3,1.6,foot);}
  }
  const r=Math.max(...flower.bottom.outline.map(([u,v])=>Math.hypot(u,v)));
  for(const {at:[x,y]} of flowers){const round=(px,py)=>Math.max(0,Math.hypot(px-x,py-y)-r),area=[x-r,y-r,x+r,y+r];shade(round,.5,.8,area);shade(round,.14,3.5,area);}
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=(i+.5)*k,y=(j+.5)*k,dx=Math.min(x-IN.x0,IN.x1-x),dy=Math.min(y-IN.y0,IN.y1-y);let v=1;
    if(dx>-.3&&dy>-.3)v=light[j*n+i]*[dx,dy].reduce((all,d)=>all*(1-.34*Math.exp(-Math.max(0,d)/.9)-.12*Math.exp(-Math.max(0,d)/5)),1);
    data[(j*n+i)*4]=255*v;
  }
  const t=new THREE.DataTexture(data,n,n);t.magFilter=t.minFilter=THREE.LinearFilter;t.channel=1;t.needsUpdate=true;return t;
});

// ---- Wall ----
// One side of the wall, as the audience sees it: s along x, u outward from the inner face, z up. The other three are quarter turns of it.
const turned=[0,1,2,3].map(n=>mm(C,C,0).multiply(new THREE.Matrix4().makeRotationZ(n*Math.PI/2)).multiply(mm(-C,-C,0)));
const outline=points=>new THREE.Shape(points.map(p=>new THREE.Vector2(...p)));
const ends=[OUT.x0+wall.corner.size,...wall.joints,OUT.x1-wall.corner.size],top=wall.top,base=wall.base;
const sections=[0,1,2].map(i=>[ends[i]+(i?GAP/2:0),ends[i+1]-(i<2?GAP/2:0)]);
const levels=[t=>top-t,t=>base+t]; // the bottom rail is the top one upside down
const spot=(radius,s,z,color)=>dye(new THREE.CircleGeometry(radius,10).applyMatrix4(mm(s,IN.y0-DRILLED.line,z)),color);
// A flower's own clip holds the wall together at its joint, in place of the two pins on the top rail.
const clipped=(turn,s)=>{const p=new THREE.Vector3(s,IN.y0,0).applyMatrix4(turn);return flowers.some(({at:[x,y]})=>Math.hypot(x-p.x,y-p.y)<4);};
function buildWall(solid,black,metal,clear){
  const {from,to,floor:deep}=CHANNEL,c=.07,profile=[[c,0],[RAIL-c,0],[RAIL,c],[RAIL,from],[deep,from],[deep,to],[RAIL,to],[RAIL,1-c/2],[RAIL-c/2,1],[0,1],[0,c]];
  const across=new THREE.Matrix4().makeBasis(new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1),new THREE.Vector3(1,0,0)); // shape (-u, z) swept along s
  const sheet=wall.panel,light=seen('#c9ccce',.55),grey=seen(wall.corner.color,.42),black0=wall.rail.color;
  for(const turn of turned){
    const put=(mat,g,color)=>solid.add(mat,color?dye(g,color):g,turn);
    levels.forEach((z,low)=>{
      for(const [a,b] of sections)put(black,new THREE.ExtrudeGeometry(outline(profile.map(([u,t])=>[-u,z(t*wall.rail.height)])),{depth:b-a,bevelEnabled:false}).applyMatrix4(across).applyMatrix4(mm(a,IN.y0,0)),black0);
      const face=z(low?wall.rail.height:0)+.012;
      for(const joint of wall.joints){
        const zs=[z(from+.03),z(to-.03)].sort((a,b)=>a-b);put(metal,box(joint-LINK/2,IN.y0-RAIL+.04,zs[0],joint+LINK/2,IN.y0-deep,zs[1]),light);
        for(const s of [-1,1]){
          put(black,spot(DRILLED.hole,joint+s*DRILLED.joint,face),'#050505');
          if(low||!clipped(turn,joint)){const x=joint+s*PIN,y=IN.y0-DRILLED.line,h=face+.3;
            put(metal,new THREE.CylinderGeometry(.075,.075,.5,8).rotateX(Math.PI/2).applyMatrix4(mm(x,y,face+.15)),light);
            put(metal,new THREE.TorusGeometry(.4,.035,5,18).rotateX(Math.PI/2).rotateZ(s*.35).applyMatrix4(mm(x,y,h+.38)),light);}
        }
      }
      for(const s of [-1,1]){const end=s<0?ends[0]:ends[3];
        for(const d of DRILLED.holes)put(black,spot(DRILLED.hole,end-s*d,face),'#050505');
        for(const d of DRILLED.screws)put(metal,new THREE.CylinderGeometry(.11,.14,.06,10).rotateX(Math.PI/2).applyMatrix4(mm(end-s*d,IN.y0-DRILLED.line,face+.01)),'#3c3e40');}
      // The hinge: two leaves that meet on the diagonal and turn on a screw just inside the corner.
      const e=wall.corner.size,low0=z(low?.06:.94),leaf=[[e,.02],[.2,.02],[.1,.1],[.2,.18],[.86,.84],[1,1],[e,1]];
      const slab=(points,z0,h)=>new THREE.ExtrudeGeometry(outline(points),{depth:h-.04,bevelThickness:.02,bevelSize:.02,bevelOffset:-.02,bevelSegments:1,curveSegments:8}).applyMatrix4(mm(OUT.x0,OUT.y0,z0+.02));
      put(metal,slab(leaf.map(([a,b])=>[a,b-.012]),low0,.88),grey);put(metal,slab(leaf.map(([a,b])=>[b-.012,a]).reverse(),low0,.85),grey);
      const post=(r,h,color)=>put(metal,new THREE.CylinderGeometry(r,r,h,18).rotateX(Math.PI/2).applyMatrix4(mm(OUT.x0+PIVOT,OUT.y0+PIVOT,low0+h/2)),color);
      post(.29,.9,grey);post(.16,.94,'#3c3e40');
    });
    // Clear sheets, a little inside the middle of the rails. Their sawn ends catch the light.
    const y=IN.y0-SHEET,z0=base+wall.rail.height*.9,z1=top-wall.rail.height*.9,meet=OUT.x0+RAIL-SHEET+.06;
    [[meet,sections[0][1]],sections[1],[sections[2][0],SIZE-meet]].forEach(([a,b])=>{
      clear.add(clearSheet(),dye(box(a+.05,y-sheet.thickness/2,z0,b-.05,y+sheet.thickness/2,z1),seen(sheet.color,.28),sheet.opacity*.17),turn);
      for(const s of [a,b-.05])clear.add(clearSheet(),dye(box(s,y-sheet.thickness/2,z0,s+.05,y+sheet.thickness/2,z1),seen('#ffffff',.13),.8),turn);
    });
  }
}
// Clear plastic: nearly nothing face on, and at a glancing angle a soft reflection of the grey floor and the hall.
const clearSheet=cached(()=>{
  const m=material({vertexColors:true,transparent:true,depthWrite:false,roughness:.12,envMapIntensity:.9});
  m.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>','diffuseColor.a=min(.8,diffuseColor.a+.45*pow(1.-abs(dot(normal,normalize(vViewPosition))),3.));\n#include <opaque_fragment>');};
  return m;
});

// ---- Under and around the field ----
// Darkness that fades outward from a rectangle's edge, as [distance, opacity] steps.
function halo(r,steps){
  const position=[],color=[],loop=d=>[[r.x1,r.y0,-1],[r.x1,r.y1,0],[r.x0,r.y1,1],[r.x0,r.y0,2]].flatMap(([x,y,q])=>[0,1,2,3,4].map(i=>{const a=(q+i/4)*Math.PI/2;return [x+d*Math.cos(a),y+d*Math.sin(a)];}));
  for(let n=1;n<steps.length;n++){const [a,b]=[steps[n-1],steps[n]],p=loop(a[0]),q=loop(b[0]);
    p.forEach((_,i)=>{const k=(i+1)%p.length;for(const [v,o] of [[p[i],a[1]],[q[i],b[1]],[q[k],b[1]],[p[i],a[1]],[q[k],b[1]],[p[k],a[1]]]){position.push(...v,0);color.push(0,0,0,o);}});}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(position,3));g.setAttribute('color',new THREE.Float32BufferAttribute(color,4));return g;
}
export function buildGround(){
  const group=new THREE.Group(),outside=new THREE.Group(),add=(parent,geometry,mat,order=0)=>{const m=new THREE.Mesh(geometry,mat);m.receiveShadow=true;m.renderOrder=order;parent.add(m);};
  // The floor fills most of the picture, so it gets the cheapest material that takes shadows. Darker than foam under a hall's lamps, so a route on it is easy to see.
  add(group,floor(),matte({color:seen(tiles.color,.36),vertexColors:true,map:seams(),aoMap:occlusion()}));

  // Tape: cloth lying on the foam. The offset keeps it on top of the floor from any distance.
  const cloth=matte({vertexColors:true,aoMap:occlusion(),polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4}),strips=batch(),areas=batch();
  const lay=(to,r,z,color)=>to.add(cloth,dye(box(r.x0+.008,r.y0+.008,z,r.x1-.008,r.y1-.008,z+.02),color));
  for(const a of ['red','blue']){
    const color=seen(tape.color[a],.62),g=zones.garden[a].rect,middle=(g.y0+g.y1)/2;
    for(const r of [...zones.loading[a].strips,{...g,y1:middle},{...g,y0:middle}])lay(strips,r,0,color);for(const r of zones.area[a].strips)lay(areas,r,base,color);
  }
  for(const [to,parent] of [[strips,group],[areas,outside]]){to.into(parent,{cast:false});onField(parent.children.at(-1).geometry);}

  const solid=batch(),clear=batch(),trays=batch(),black=material({vertexColors:true,roughness:.42,metalness:.25}),metal=material({vertexColors:true,roughness:.38,metalness:.55,envMapIntensity:.8}),card=matte({color:elementTray.color});
  buildWall(solid,black,metal,clear);
  // Dark under the foam: what shows down the notches by the wall, and the field's underside.
  const under=new THREE.Mesh(box(OUT.x0+.2,OUT.y0+.2,base+.01,OUT.x1-.2,OUT.y1-.2,base+.04),new THREE.MeshBasicMaterial({color:'#0b0b0b'}));under.renderOrder=1;group.add(under);
  for(const a of ['red','blue']){const {x0,y0,x1,y1}=elementTray.rect[a],h=elementTray.height,t=.07;
    trays.add(card,box(x0,y0,base,x1,y1,base+.1));
    // Each side is folded over: two layers, the inner one a little lower.
    for(const [d,z] of [[0,h],[t,h-.12]])for(const r of [[x0+d,y0+d,x1-d,y0+d+t],[x0+d,y1-d-t,x1-d,y1-d],[x0+d,y0+d,x0+d+t,y1-d],[x1-d-t,y0+d,x1-d,y1-d]])trays.add(card,box(r[0],r[1],base,r[2],r[3],base+z));}
  solid.into(group);trays.into(outside);clear.into(group,{cast:false,receive:false});

  // No venue floor: only the shadows on it, so the page's own background shows.
  // The sun stands towards the audience and the blue side (ui/sim-3d.js), so they fall the other way: 27 in of height reaches 14 in past the far wall.
  const caught=batch(),catcher=new THREE.ShadowMaterial({opacity:.2,depthWrite:false}),blue=elementTray.rect.blue;
  for(const [x0,y0,x1,y1] of [[OUT.x0-12,OUT.y0,OUT.x1,OUT.y1+14],[OUT.x1,blue.y0,blue.x1,blue.y1+3]])caught.add(catcher,new THREE.PlaneGeometry(x1-x0,y1-y0),mm((x0+x1)/2,(y0+y1)/2,base-.03));
  caught.into(outside,{cast:false});outside.children.at(-1).renderOrder=-2;
  const soft=batch(),dark=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false});
  soft.add(dark,halo(OUT,[[-.4,.5],[0,.42],[.8,.24],[2,.12],[4.5,.045],[9,0]]),mm(0,0,base-.02));for(const a of ['red','blue'])soft.add(dark,halo(elementTray.rect[a],[[-.3,.35],[0,.35],[.6,.16],[1.6,.05],[3.5,0]]),mm(0,0,base-.02));
  soft.into(outside,{cast:false,receive:false});outside.children.at(-1).renderOrder=-1;
  // What lies outside the walls is on layer 1: ui/sim-3d.js leaves it out of Run & review 2D, where the axis labels are.
  for(const m of outside.children)m.layers.set(1);group.add(outside);
  return {group};
}
