// The HIVE Structure: frame, panels and two tipping trays. Every size comes from ui/field-biobuzz.js; what it does not give is
// in E below, measured in the picture named (est). IG = Initial Field Element Assembly Guide, EG = Event Field Setup Guide.
import * as THREE from 'three';
import FIELD from '../../../ui/field-biobuzz.js';
import {material,batch,painted} from './kit.js';
import {tagMaterial,tagStickers} from './tags.js';
const E={
  clearance:.12,                       // calc: the arm's plates end at 0.58 from the HIVE's centre line, the apex plate is published nowhere and drawn at 0.5
  bolt:{r:.16,h:.13},nut:{r:.19,h:.16}, // 10-32 socket head and nylock nut, IG 7.3
  flange:{from:.05,to:.12},tooth:{wide:.98,tip:.62,out:.44,end:.17}, // IG 6.7: inner wall behind the skin and the leaning teeth outside it
  tie:{width:.11,thick:.05},           // IG 6.7
  lap:.35,                             // M Fig 9-9: how far floor and roof sheets pass the churro
  wing:{at:[23.15,16.5]},              // EG 9.2: wing nut on each foot bar, over the strip's bolt
  body:.06,                            // by eye, against M Fig 9-7: the module's 0.16 is one sheet's look, and up to six lie behind each other
  wall:.09                             // IG 7.5: wall of the square tubes
};
const V=THREE.Vector3,C=FIELD.SIZE/2,{frame,panel,tray,pivot}=FIELD.hive,X=new V(1,0,0),Y=new V(0,1,0),Z=new V(0,0,1);
const at=(x,y,z)=>new THREE.Matrix4().makeTranslation(x,y,z);
const basis=(x,y,z,[px,py,pz])=>new THREE.Matrix4().makeBasis(x,y,z).setPosition(px,py,pz);
const alongX=(x,y=0,z=0)=>basis(Y,Z,X,[x,y,z]);                // a drawing in (y, z), pushed out along +x
const alongY=(x,y,z)=>basis(X,Z,new V(0,-1,0),[x,y,z]);        // a drawing in (x, z), pushed out along -y
const shape=pts=>new THREE.Shape(pts.map(p=>new THREE.Vector2(...p)));
const mirror=pts=>[...pts,...pts.slice().reverse().filter(p=>p[0]).map(([a,b])=>[-a,b])];
const push=(s,depth,bevel=0)=>{const g=new THREE.ExtrudeGeometry(s,{depth:depth-2*bevel,curveSegments:4,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelOffset:-bevel,bevelSegments:1});return bevel?g.translate(0,0,bevel):g;};
const square=(w,h=w,r=.07)=>{const s=new THREE.Shape(),x=w/2,y=h/2;s.moveTo(-x+r,-y);s.lineTo(x-r,-y);s.lineTo(x,-y+r);s.lineTo(x,y-r);s.lineTo(x-r,y);s.lineTo(-x+r,y);s.lineTo(-x,y-r);s.lineTo(-x,-y+r);s.closePath();return s;};
const box=(x,y,z,bevel=.04)=>push(square(x,y,Math.max(bevel,.01)),z,bevel).translate(0,0,-z/2);
// From a to b, with the drawing's own x as near to `side` as it goes.
function along(a,b,side=X){const z=b.clone().sub(a).normalize(),y=z.clone().cross(side).normalize();return basis(y.clone().cross(z),y,z,a.toArray());}
const pegGeometry=new Map();
// A round (or six-sided) peg standing on `p`, pointing along `d`.
function peg(p,d,r,h,sides=10){
  if(!pegGeometry.has(sides))pegGeometry.set(sides,new THREE.CylinderGeometry(1,1,1,sides).translate(0,.5,0));
  return [pegGeometry.get(sides),new THREE.Matrix4().compose(new V(...p),new THREE.Quaternion().setFromUnitVectors(Y,new V(...d).normalize()),new V(r,h,r))];
}
// Rings of points joined into a solid with flat faces; the ends are closed.
function loft(rings){
  const out=[],tri=(a,b,c)=>out.push(...a,...b,...c),n=rings[0].length;
  for(let k=0;k+1<rings.length;k++)for(let i=0;i<n;i++){const j=(i+1)%n,[a,b,c,d]=[rings[k][i],rings[k][j],rings[k+1][j],rings[k+1][i]];tri(a,b,c);tri(a,c,d);}
  const first=rings[0],last=rings.at(-1);for(let i=1;i+1<n;i++){tri(first[0],first[i+1],first[i]);tri(last[0],last[i],last[i+1]);}
  let volume=0;const o=first[0],s=(i,k)=>out[i+k]-o[k];for(let i=0;i<out.length;i+=9)volume+=new V(s(i,0),s(i,1),s(i,2)).dot(new V(s(i+3,0),s(i+3,1),s(i+3,2)).cross(new V(s(i+6,0),s(i+6,1),s(i+6,2))));
  if(volume<0)for(let i=0;i<out.length;i+=9)for(let k=0;k<3;k++)[out[i+3+k],out[i+6+k]]=[out[i+6+k],out[i+3+k]];
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(out,3));g.computeVertexNormals();return g;
}
const rect=(x0,x1,y0,y1,z,r=.08)=>[[x0+r,y0,z],[x1-r,y0,z],[x1,y0+r,z],[x1,y1-r,z],[x1-r,y1,z],[x0+r,y1,z],[x0,y1-r,z],[x0,y0+r,z]];
function wingNut(b,mat,p,d,r=.2){ // hub and two raised wings
  const [g,m]=peg(p,d,r,.22,8),w=box(r*1.5,r*2,.07,.02);b.add(mat,g,m);
  const turn=new THREE.Quaternion().setFromUnitVectors(Y,new V(...d).normalize());
  for(const s of [-1,1])b.add(mat,w,new THREE.Matrix4().compose(new V(...p),turn,new V(1,1,1)).multiply(at(s*r*1.35,.3,0)).multiply(new THREE.Matrix4().makeRotationZ(-s*.45)));
}

// The view's lights are strong and its tone curve pales what they hit: paint this share of a colour and it reads as that colour.
const shade=(color,share)=>new THREE.Color(color).multiplyScalar(share);
// ---- Materials: a set for each build, since a view may dispose of its own ----
function materials(){
  // Clear sheet: see-through face on, bright where it turns away or mirrors a lamp. Vertex alpha is how much of the sheet you see.
  const clear=material({color:shade(tray.skins.color,.24),vertexColors:true,transparent:true,depthWrite:false,side:THREE.DoubleSide,roughness:.1,metalness:0,envMapIntensity:.9});
  clear.forceSinglePass=true;
  clear.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),4.);
    diffuseColor.a=clamp(diffuseColor.a+.3*rim+.7*max(0.,max(totalSpecular.r,max(totalSpecular.g,totalSpecular.b))-.08),0.,.85);
    #include <opaque_fragment>`);};
  return {
    metal:material({color:shade(frame.colors.metal,.42),metalness:.6,roughness:.34,envMapIntensity:.7}),
    black:material({color:frame.colors.plastic,roughness:.5}),
    panel:material({color:shade('#ffffff',.42),map:honeycomb.texture??=honeycomb(),roughness:.42}),
    red:material({color:shade(tray.colors.red,.42),roughness:.42}),blue:material({color:shade(tray.colors.blue,.5),roughness:.42}),
    clear,tags:tagMaterial()
  };
}
// The side panels' print, with no words or marks: bold cells at the ends, a thin patterned edge, pale cells in the middle.
const PLAIN=.4;                                                  // inches of bare white above the print, for the back and the edges
function honeycomb(){
  const w=2*panel.halfWidth.bottom,h=panel.height+PLAIN,ppi=64;
  return painted(w*ppi,h*ppi,(ctx,cw,ch)=>{
    ctx.scale(ppi,ppi);ctx.fillStyle='#e9e9e4';ctx.fillRect(0,0,w,h);
    const [bright,gold,pale]=panel.colors.hex,across=panel.hexAcross,R=across/Math.sqrt(3),bottom=h;
    const cells=(fill,line,width)=>{for(let c=-1;c*1.5*R<w+R;c++)for(let r=-1;r*across<h+across;r++){
      const x=w/2+(c-Math.round(w/2/1.5/R))*1.5*R,y=PLAIN+r*across+(c&1?across/2:0);ctx.beginPath();
      for(let k=0;k<6;k++)ctx.lineTo(x+R*Math.cos(k*Math.PI/3),y+R*Math.sin(k*Math.PI/3));ctx.closePath();
      ctx.fillStyle=fill(c,r);ctx.fill();ctx.strokeStyle=line;ctx.lineWidth=width;ctx.stroke();}};
    const inside=draw=>{ctx.save();ctx.beginPath();ctx.rect(0,PLAIN,w,panel.height);ctx.clip();draw();ctx.restore();};
    inside(()=>cells((c,r)=>(((c*3+r*2)%5)+5)%5<2?gold:bright,panel.colors.line,.14));
    // The pale middle follows the panel's own sloping ends.
    const slope=(panel.halfWidth.bottom-panel.halfWidth.top)/panel.height,b=panel.border,e=panel.ends,top=PLAIN+b,low=bottom-b;
    ctx.beginPath();ctx.moveTo(e,low);ctx.lineTo(w-e,low);ctx.lineTo(w-e-slope*(panel.height-2*b),top);ctx.lineTo(e+slope*(panel.height-2*b),top);ctx.closePath();
    ctx.save();ctx.clip();cells((c,r)=>(((c*5+r*7+(c>>1))%6)+6)%6===0?'#f2e25a':(((c*5+r*7+(c>>1))%6)+6)%6===3?'#e6d888':pale,'#c9b65e',.05);ctx.restore();
    ctx.strokeStyle=panel.colors.line;ctx.lineWidth=.07;ctx.stroke();
  });
}

// ---- Frame, about the field's centre ----
function buildFrame(m){
  const b=batch(),{leg,footBar,foot,crossbar,apex}=frame,half=frame.tube/2,z0=pivot.red[2];
  const legLean=(leg.bottom[0]-leg.top[0])/(leg.top[2]-leg.bottom[2]),run=(leg.bottom[1]-leg.top[1])/(leg.top[2]-leg.bottom[2]);
  const crossG=push(square(crossbar.size),crossbar.length);b.add(m.metal,crossG,basis(Y,Z,X,[-crossbar.length/2,0,crossbar.z]));
  const legShape=square(frame.tube);
  for(const sx of [-1,1]){
    for(const sy of [-1,1]){
      const a=new V(sx*leg.bottom[0],sy*leg.bottom[1],leg.bottom[2]),t=new V(sx*leg.top[0],sy*leg.top[1],leg.top[2]),d=t.clone().sub(a).normalize();
      const on=(z)=>a.clone().addScaledVector(d,(z-a.z)/d.z),M=along(a,t,X),out=new V().setFromMatrixColumn(M,0).multiplyScalar(sx);
      b.add(m.metal,push(legShape,a.distanceTo(t)),M);
      // Foot: a sleeve round the leg that spreads into a flat sole, longer on the inside.
      const [fx,fy,fz]=foot.size,ring=(z,grow,inner)=>{const p=on(z),x=[p.x-fx/2-(sx>0?grow:0),p.x+fx/2+(sx<0?grow:0)],y=[p.y-sy*inner,p.y+sy*.62].sort((q,r)=>q-r);return rect(x[0],x[1],y[0],y[1],z,.1);};
      b.add(m.black,loft([ring(footBar.thickness,.22,fy-.62),ring(.35,.14,fy-.7),ring(.75,.02,fy-.86),ring(fz-.05,0,.68),ring(fz,-.05,.64)]));
      // Two screws through bar, foot and leg: heads outside, nuts inside.
      for(const z of [.75,1.5]){const p=on(z),o=out.clone().multiplyScalar(fx/2+.2),i=out.clone().multiplyScalar(-fx/2+.03);
        b.add(m.metal,...peg(p.clone().add(o).toArray(),out.toArray(),E.bolt.r,E.bolt.h));b.add(m.metal,...peg(p.clone().add(i).toArray(),out.clone().negate().toArray(),E.nut.r,E.nut.h,6));}
      // The strip's bolt and wing nut on the flange.
      const w=[sx*E.wing.at[0],sy*E.wing.at[1],footBar.thickness];b.add(m.metal,...peg(w,[0,0,1],.125,.5,8));wingNut(b,m.metal,w,[0,0,1]);
      // Screws of the top corner, on the inner face of each leg.
      for(const z of [40.7,40.1])b.add(m.metal,...peg(on(z).addScaledVector(out,-half).toArray(),out.clone().negate().toArray(),E.bolt.r,E.bolt.h));
    }
    // Foot bar: the upright leans with the legs and its ends follow them; the flange points inwards.
    const ends=frame.depth/2,up=footBar.upright,tilt=new V(-sx*legLean,0,1).normalize(),n=new V().crossVectors(Y,tilt);
    b.add(m.metal,push(shape([[-ends,0],[ends,0],[ends-up*run,up],[-ends+up*run,up]]),footBar.thickness,.02),basis(Y,tilt,n,[sx*footBar.outerX-(sx>0?footBar.thickness:0),0,0]));
    const f=footBar.flange,s=square(f,frame.depth,.25);b.add(m.metal,push(s,footBar.thickness,.02),at(sx*(footBar.outerX-f/2),0,0));
    // Top corner: a cap over both legs, a hollow curve down from the outer plate, and the axle holder on the crossbar.
    const px=sx*FIELD.hive.spacing/2,[,o1]=apex.outer,o0=apex.outer[0]+E.clearance,low=crossbar.z-crossbar.size/2,high=crossbar.z+crossbar.size/2,inn=apex.inner,barEnd=crossbar.length/2-FIELD.hive.spacing/2;
    const M=sx>0?at(px,0,0):new THREE.Matrix4().makeRotationZ(Math.PI).setPosition(px,0,0); // x away from the field's centre
    b.add(m.black,push(shape(apex.outline),o1-o0,.05),M.clone().multiply(alongX(o0)));
    b.add(m.black,loft([rect(barEnd-.02,o0+.05,-.93,.93,low),rect(barEnd-.02,o0+.05,-.72,.72,high-.12),rect(barEnd-.02,o0+.05,-.62,.62,high+.02)]),M);
    b.add(m.black,push(shape([[barEnd,high-.1],[o0+.02,high-.1],[o0+.02,z0-.2],[o0-.04,z0-.75],[o0-.18,z0-1.1],[.1,high+.24],[-.35,high+.07],[barEnd,high+.03]]),1.1,.03),M.clone().multiply(alongY(0,.55,0)));
    b.add(m.black,loft([rect(inn.bottom[0],inn.bottom[1],-.56,.56,inn.z[0]),rect(inn.bottom[0],inn.bottom[1],-.56,.56,inn.z[0]+.25),rect(inn.top[0],inn.top[1],-.42,.42,inn.z[1],.06),rect(inn.top[0]+.08,inn.top[1]-.04,-.25,.25,apex.outline[1][1],.05)]),M);
    // Raised cells moulded into the outer plate.
    for(const [y,z] of [[0,43.35],[-.3,42.75],[.3,42.75],[0,42.2],[-.58,42.15],[.58,42.15],[-.32,41.65],[.32,41.65]])b.add(m.black,...((g=>[g[0],M.clone().multiply(g[1])])(peg([o1-.01,y,z],[1,0,0],.25,.04,6))));
    const bolt=(p,d,r,h,k)=>{const g=peg(p,d,r,h,k);b.add(m.metal,g[0],M.clone().multiply(g[1]));};
    bolt([inn.top[0]-.12,0,z0],[1,0,0],.155,o1-inn.top[0]+.16);bolt([o1+.03,0,z0],[1,0,0],.24,.18,6);bolt([inn.top[0]-.2,0,z0],[1,0,0],.24,.2,6);
    // Spare ballast washers on the holder's screw (IG 8.11).
    const wx=-1.95;bolt([wx,0,inn.z[0]+.3],[0,0,1],.1,.85,8);bolt([wx,0,inn.z[0]+.42],[0,0,1],.27,.3,12);wingNut(b,m.metal,[M.clone().multiply(at(wx,0,0)).elements[12],0,inn.z[0]+.74],[0,0,1],.16);
  }
  // Panels.
  const {halfWidth,offset,z,thickness,radius,height}=panel,wide=2*halfWidth.bottom,round=new THREE.Shape(),pts=[[-halfWidth.bottom,0],[halfWidth.bottom,0],[halfWidth.top,height],[-halfWidth.top,height]];
  rounded(pts.map(p=>[...p,radius])).forEach((p,i)=>round[i?'lineTo':'moveTo'](p[0],p[1]));
  const g=push(round,thickness),p=g.attributes.position,nrm=g.attributes.normal,uv=g.attributes.uv;
  for(let i=0;i<p.count;i++)nrm.getZ(i)>.5?uv.setXY(i,p.getX(i)/wide+.5,p.getY(i)/(height+PLAIN)):uv.setXY(i,.5,1-PLAIN/3/(height+PLAIN));
  for(const s of [-1,1]){
    const rise=new V(0,-s*(offset.bottom-offset.top),z.top-z.bottom).normalize(),right=new V(-s,0,0),M=basis(right,rise,right.clone().cross(rise),[0,s*offset.bottom,z.bottom]);b.add(m.panel,g,M);
    for(const x of [-1,1])for(const v of [.6,height-.6]){const hw=halfWidth.bottom+(halfWidth.top-halfWidth.bottom)*v/height-.55,put=(a,r,h,n=12)=>{const q=peg([x*hw,v,a],[0,0,1],r,h,n);b.add(m.metal,q[0],M.clone().multiply(q[1]));};put(thickness,.25,.03);put(thickness+.03,E.bolt.r,E.bolt.h);}
  }
  const group=new THREE.Group();b.into(group);group.position.set(C,C,0);return group;
}

// ---- Outlines ----
// [x, h, corner radius] counterclockwise to points [x, h, normal x, normal h]; the corners are true arcs, so a sheet bends smoothly.
function rounded(pts,step=9,corners=null){
  const out=[];pts.forEach(([x,h,r],i)=>{
    const a=pts.at(i-1),c=pts[(i+1)%pts.length],u=new THREE.Vector2(x-a[0],h-a[1]).normalize(),v=new THREE.Vector2(c[0]-x,c[1]-h).normalize();
    const turn=Math.acos(u.dot(v)),d=r*Math.tan(turn/2),start=Math.atan2(-u.x,u.y),cx=x-u.x*d-r*u.y,cy=h-u.y*d+r*u.x,n=Math.ceil(turn*180/Math.PI/step),arc=[];
    for(let k=0;k<=n;k++){const t=start+turn*k/n,nx=Math.cos(t),ny=Math.sin(t);arc.push([cx+nx*r,cy+ny*r,nx,ny]);}
    out.push(...arc);corners?.push(arc);
  });return out;
}
// Carries a section [w out of the outline, y] along a path. Smooth along the path, a clean edge at every point of the section.
function sweep(path,section,{closed=false,alpha}={}){
  const pos=[],nor=[],col=[],n=path.length,put=(p,[w,y],[a,b])=>{pos.push(p[0]+p[2]*w,y,p[1]+p[3]*w);nor.push(p[2]*a,b,p[3]*a);if(alpha!==undefined)col.push(1,1,1,alpha);};
  for(let j=0;j+1<section.length;j++){
    const s=section[j],e=section[j+1],l=Math.hypot(e[0]-s[0],e[1]-s[1]),k=[-(e[1]-s[1])/l,(e[0]-s[0])/l];
    for(let i=0;i<(closed?n:n-1);i++){const p=path[i],q=path[(i+1)%n];put(p,s,k);put(q,s,k);put(q,e,k);put(p,s,k);put(q,e,k);put(p,e,k);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));if(col.length)g.setAttribute('color',new THREE.Float32BufferAttribute(col,4));return g;
}
const mix=(p,q,t)=>p.map((v,i)=>v+(q[i]-v)*t);

// ---- One cell, h up from its inner floor, y from the pivot out to the open mouth ----
// Returns [material name, geometry, matrix] parts; both cells of both trays use the same ones.
let cellParts=null;
function cell(){
  if(cellParts)return cellParts;
  const parts=[],add=(name,g,M)=>parts.push([name,g,M]),{rim,rib,hub,churro,end,back,baseTube}=tray,corners=[],path=rounded(tray.inner,9,corners);
  // A rib with its face at y = 0 and its teeth towards -y.
  const ribs=[],R=(g,M)=>ribs.push([g,M]),P=rib.plate,b=.05;
  R(sweep(path,[[0,-P],[0,-b],[b,0]]  ,{closed:true}));R(sweep(path,[[rim-b,0],[rim,-b],[rim,-P],[0,-P]],{closed:true}));
  const face=new THREE.Shape(),hole=new THREE.Path(),W=(p,w)=>[p[0]+p[2]*w,p[1]+p[3]*w];
  path.forEach((p,i)=>{face[i?'lineTo':'moveTo'](...W(p,rim-b));hole[i?'lineTo':'moveTo'](...W(p,b));});face.holes.push(hole);
  const pierce=(s,x,h)=>{const q=new THREE.Path();q.absarc(x,h,.1,0,Math.PI*2);s.holes.push(q);};
  const holes=tray.tieHoles.flatMap(([x,h])=>x?[[x,h],[-x,h]]:[[x,h]]);
  for(const [x,h] of holes)if(h>-.4)pierce(face,x,h);
  R(new THREE.ShapeGeometry(face,3),basis(new V(-1,0,0),Z,Y,[0,0,0])); // looks out along +y; the outline is the same both ways round
  for(const [x,h] of holes){const g=new THREE.CylinderGeometry(.1,.1,h>-.4?P:.3,8,1,true);g.scale(-1,1,1);R(g,at(x,-(h>-.4?P:.3)/2,h));}
  // Web under the rim, with the tube's holder behind it.
  const web=shape([[-hub.wide,-rim+.1],[-hub.wide,-rim],[-hub.narrow,hub.bottom],[hub.narrow,hub.bottom],[hub.wide,-rim],[hub.wide,-rim+.1]]);
  for(const [x,h] of holes)if(h<-.4)pierce(web,x,h);
  R(push(web,P),alongY(0,-.002,0));
  R(box(hub.block[0],hub.block[1]-.1,-.08-hub.bottom,.05),at(0,-hub.block[1]/2-.05,(hub.bottom-.08)/2));
  // Inner wall behind the skin, and the leaning teeth outside it.
  const F=E.flange,T=E.tooth,D=rib.depth;R(sweep(path,[[F.from,-P],[F.from,-D],[F.to,-D],[F.to,-P]].reverse(),{closed:true}));
  const closed=[...path,path[0]],lengths=[0];for(let i=1;i<closed.length;i++)lengths.push(lengths[i-1]+Math.hypot(closed[i][0]-closed[i-1][0],closed[i][1]-closed[i-1][1]));
  const total=lengths.at(-1),onPath=s=>{s=(s+total)%total;let i=1;while(lengths[i]<s)i++;return mix(closed[i-1],closed[i],(s-lengths[i-1])/(lengths[i]-lengths[i-1]||1));},count=Math.round(total/rib.toothPitch);
  for(let k=0;k<count;k++){
    const s=(k+.5)*total/count,c=onPath(s);if(c[1]<.01&&Math.abs(c[0])<hub.block[0]/2+T.wide/2)continue;                     // the holder stands there
    const q=(u,w,y)=>{const p=onPath(s+u);return [p[0]+p[2]*w,y,p[1]+p[3]*w];},a=T.wide/2,t=T.tip/2;
    R(loft([[q(-a,F.to,-P),q(a,F.to,-P),q(a,T.out,-P),q(-a,T.out,-P)],[q(-t,F.to,-D),q(t,F.to,-D),q(t,T.end,-D),q(-t,T.end,-D)]]));
  }
  // Pockets of the two churros.
  for(const s of [-1,1])R(...peg([s*churro.x,-.02,churro.h],[0,-1,0],.31,P+.1,14));
  const mouth=at(0,end,0),rear=new THREE.Matrix4().makeRotationZ(Math.PI).setPosition(0,back,0);
  for(const [g,M] of ribs)for(const A of [mouth,rear])add('colour',g,M?A.clone().multiply(M):A);
  for(const A of [mouth,rear])for(const s of [-1,1]){const g=peg([s*churro.x,-.03,churro.h],[0,1,0],.17,.1);add('metal',g[0],A.clone().multiply(g[1]));}
  // Churros: fluted rods with three ties each.
  const star=new THREE.Shape();for(let k=0;k<12;k++){const r=k%2?churro.across*.4:churro.across*.56,t=k*Math.PI/6;star[k?'lineTo':'moveTo'](r*Math.cos(t),r*Math.sin(t));}star.closePath();
  const rod=push(star,end-back-.6),loop=new THREE.TorusGeometry(.33,.045,5,12);
  for(const s of [-1,1]){add('metal',rod,alongY(s*churro.x,end-.3,churro.h));for(const d of churro.ties){const M=basis(X,Z,new V(0,-1,0),[s*(churro.x+.03),end-d,churro.h]);add('colour',loop,M);add('colour',box(.16,.14,.14,.02),at(s*(churro.x-.33),end-d,churro.h-.1));}}
  // Ties that hold the back sheet (every hole of the rear rib) and the roof (the top hole of the mouth rib).
  const nearest=(x,h)=>{let best=null,d=1e9;for(let s=0;s<total;s+=.05){const p=onPath(s),e=Math.hypot(p[0]+p[2]*rim/2-x,p[1]+p[3]*rim/2-h);if(e<d){d=e;best=p;}}return best;};
  const tie=(x,h,A)=>{
    const p=nearest(x,h),n=new V(p[2],0,p[3]),side=new V(0,1,0).cross(n),{width:w,thick:t}=E.tie,out=rim+(h<-.4?.32:0),o=(a,y)=>[p[0]+p[2]*a,y,p[1]+p[3]*a],put=(g,q)=>add('colour',g,A.clone().multiply(basis(side,Y,n,q)));
    put(box(w,t,out-.15,.015),o((out+.2)/2,t/2+.03));put(box(w,P+.2,t,.015),o(out+t/2,-P/2+.05));put(box(.2,.16,.17,.03),o(out+.03,-P-.1));
  };
  for(const [x,h] of holes)if(h>-.4)tie(-x,h,rear);tie(0,tray.tieHoles[7][1],mouth);
  // Base tube with its black plug, the four screws of the holders and the balancing washers.
  const {size,h:th,length}=baseTube,hollow=square(size);hollow.holes.push(new THREE.Path(square(size-2*E.wall).getPoints()));
  add('metal',push(hollow,length-.02),alongY(0,end-.02,th));add('black',box(size-.02,size-.02,.1,.03),basis(X,Z,new V(0,-1,0),[0,end,th]));
  const wide=hub.block[0]/2;for(const y of [end-1.15,end-1.65,back+1.15,back+1.65]){const tune=y===end-1.15;
    add('metal',...peg([-wide,y,th],[-1,0,0],E.bolt.r,E.bolt.h));if(!tune)add('metal',...peg([wide-.02,y,th],[1,0,0],E.nut.r,E.nut.h,6));
    else{add('metal',...peg([wide,y,th],[1,0,0],.1,.75,8));add('metal',...peg([wide,y,th],[1,0,0],.26,.3,14));wingNut({add:(_,g,M)=>add('metal',g,M)},0,[wide+.32,y,th],[1,0,0],.16);}}
  // Clear sheets: single faces with their cut edges drawn as brighter strips.
  const o=E.body,mid=.02,y0=back+.3,y1=end-.3,[c0,c1,c2,c3,c4]=corners,halfArc=Math.floor(c2.length/2),edge=.6;
  const run=(pts,w)=>{
    add('clear',sweep(pts,[[w,y0],[w,y1]],{alpha:o}));
    for(const [p,q] of [[pts[0],pts[1]],[pts.at(-1),pts.at(-2)]])add('clear',sweep([p,mix(p,q,.05/Math.hypot(q[0]-p[0],q[1]-p[1]))],[[w+.004,y0],[w+.004,y1]],{alpha:edge}));
  };
  const lap=(p,up)=>[p[0]+E.lap*p[3]*-up,p[1]+E.lap*p[2]*up,p[2],p[3]];
  run([...c4.slice(halfArc-1),...c0,...c1,...c2.slice(0,halfArc+2)],mid);
  run([lap(c2[0],-1),...c2,...c3,...c4,lap(c4.at(-1),1)],mid+.035);
  // Cut edges against the ribs: a thin glint where the sheet leaves the groove.
  for(const y of [y0+P-.3+.02,y1-P+.3-.02])add('clear',sweep(path,[[mid+.006,y-.02],[mid+.006,y+.02]],{closed:true,alpha:.3}));
  const sheet=new THREE.Shape();path.forEach((p,i)=>sheet[i?'lineTo':'moveTo'](...W(p,rim-.06)));const bg=new THREE.ShapeGeometry(sheet);
  bg.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(bg.attributes.position.count*4).map((_,i)=>i%4===3?o:1),4));
  add('clear',bg,basis(X,Z,new V(0,-1,0),[0,back-.03,0]));add('clear',sweep(path,[[rim-.1,back-.034],[rim-.06,back-.034]],{closed:true,alpha:edge}));
  // Reference holes in the floor.
  for(const s of [-1,1]){const ring=new THREE.RingGeometry(FIELD.tags.holes.diameter/2-.03,FIELD.tags.holes.diameter/2+.02,20);ring.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(ring.attributes.position.count*4).map((_,i)=>i%4===3?.7:1),4));add('clear',ring,at(s*FIELD.tags.holes.x,FIELD.tags.holes.y,-mid+.006));}
  return cellParts=parts;
}

// ---- What joins the two cells: bearing plates, axle bearings, spacers and dampers ----
function buildArm(b,m){
  const {arm,damper}=tray,g=arm.innerGap/2,s=shape(mirror(arm.outline).filter((p,i,a)=>!i||Math.hypot(p[0]-a[i-1][0],p[1]-a[i-1][1])>.01)),add=(mat,q)=>b.add(mat,q[0],q[1]);
  for(const x of [-g-arm.thickness,g])b.add(m.metal,push(s,arm.thickness,.015),alongX(x));
  for(const k of [-1,1]){
    add(m.metal,peg([k*(g-.1),0,0],[k,0,0],arm.bearing,.1+arm.thickness+.03,18));add(m.black,peg([k*(g+arm.thickness),0,0],[k,0,0],arm.bearing*.72,.04,16));
  }
  for(const [y,z] of arm.holes)for(const k of y?[-1,1]:[]){
    const x=g+arm.thickness;add(m.metal,peg([-x,k*y,z],[-1,0,0],E.bolt.r,E.bolt.h));add(m.metal,peg([x,k*y,z],[1,0,0],E.nut.r,E.nut.h,6));
    for(const [sx,r] of [[-1,E.bolt.r],[1,E.nut.r]])add(m.black,peg([sx*x,k*y,z],[sx,0,0],r+.05,.012,12)); // dark rim and socket: a steel head on a steel plate does not show without them
    add(m.black,peg([-x-E.bolt.h,k*y,z],[-1,0,0],.085,.006,6));
    if(y===arm.holes[1][0])add(m.metal,peg([-g,k*y,z],[1,0,0],.19,2*g));
  }
  const {center:[cy,cz],direction:[dy,dz],holder,rod}=damper;
  for(const k of [-1,1]){
    const p=t=>[0,k*(cy+dy*t),cz+dz*t],d=[0,k*dy,dz],n=new V(...d).normalize();
    add(m.black,peg(p(holder.from),d,holder.radius,holder.to-holder.from,14));add(m.black,peg(p(holder.from+.12),d,holder.radius+.09,.2,6));add(m.black,peg(p(holder.to-.32),d,holder.radius+.09,.2,6));
    b.add(m.black,box(2*g-.02,1.05,.85,.08),basis(X,n.clone().cross(X),n,p(0)));add(m.metal,peg(p(holder.to-.1),d,rod.radius,rod.to-holder.to+.1,12));
  }
}
function buildTray(alliance,m){
  const b=batch(),named={colour:m[alliance],metal:m.metal,black:m.black,clear:m.clear},group=new THREE.Group(),lift=at(0,0,tray.floor);
  for(const turn of [0,Math.PI]){const A=new THREE.Matrix4().makeRotationZ(turn).multiply(lift);for(const [name,g,M] of cell())b.add(named[name],g,M?A.clone().multiply(M):A);}
  buildArm(b,m);for(const [g,M] of tagStickers(alliance,.05))b.add(m.tags,g,M);
  return b.into(group);
}
export function buildHive(){
  const m=materials(),group=new THREE.Group(),trays={};group.add(buildFrame(m));
  for(const a of ['red','blue']){const t=trays[a]=buildTray(a,m);t.position.set(...pivot[a]);t.rotation.x=FIELD.tilt(FIELD.hive.start[a]);group.add(t);}
  return {group,trays};
}
