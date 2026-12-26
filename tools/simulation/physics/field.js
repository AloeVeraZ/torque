// What stands on each game's field and where its pieces start, worked out from the sizes in ui/field-biobuzz.js (which holds
// their sources) and ui/field-last-season.js. Plain numbers: contact.js makes them solid, src/sim-engine.cjs shows them.
// Those files measure from the field's corner; everything here is from its middle.
import FIELD from '../../../ui/field-biobuzz.js';
import LAST from '../../../ui/field-last-season.js';

const C=FIELD.SIZE/2,ALLIANCES=['red','blue'];
const {frame,panel,tray}=FIELD.hive,F=FIELD.flower;
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
// The outline round a set of points, counterclockwise.
function outline(points){
  const sorted=[...points].sort((a,b)=>a[0]-b[0]||a[1]-b[1]),half=list=>{const out=[];for(const p of list){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=1e-9)out.pop();out.push(p);}out.pop();return out;};
  return [...half(sorted),...half(sorted.reverse())];
}
const prism=(points,z0,z1)=>points.flatMap(([x,y])=>[x,y,z0,x,y,z1]);
const block=(x0,x1,y0,y1,z0,z1)=>prism([[x0,y0],[x1,y0],[x1,y1],[x0,y1]],z0,z1);
const square=(x,y,half)=>[[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half]];
// Drawn in the y-z plane and pulled along x.
const along=(points,x0,x1)=>points.flatMap(([y,z])=>[x0,y,z,x1,y,z]);
const round=([x,y,r],n=8)=>Array.from({length:n},(_,i)=>{const a=(i+.5)*2*Math.PI/n;return [x+r*Math.cos(a),y+r*Math.sin(a)];});

// ---- hives ----
const leg=frame.leg,half=frame.tube/2,FOUR=[[-1,-1],[-1,1],[1,-1],[1,1]];
const legAt=(sx,sy,z)=>{const k=Math.min(1,Math.max(0,(z-leg.bottom[2])/(leg.top[2]-leg.bottom[2])));return square(sx*(leg.bottom[0]+k*(leg.top[0]-leg.bottom[0])),sy*(leg.bottom[1]+k*(leg.top[1]-leg.bottom[1])),half);};
const LEAN=(leg.bottom[0]-leg.top[0])/(leg.top[2]-leg.bottom[2]); // the bar's upright leans in with the legs
const bar=frame.footBar,side=a=>a==='red'?-1:1,barEnd=frame.depth/2;
const facing=(s,x)=>s<0?[-x[1],-x[0]]:x;
function hiveFrame(){
  const out=[],add=(name,points)=>out.push({name:'hive_'+name,kind:'hive',points});
  for(const a of ALLIANCES){const s=side(a),x=bar.outerX,lean=bar.upright*LEAN;
    // Only the upright stops a robot: the flange is a tenth of an inch of metal lying on the tile, and wheels roll over it.
    add(a+'_foot_bar',[-barEnd,barEnd].flatMap(y=>[[x,0],[x-bar.thickness,0],[x-lean,bar.upright],[x-lean-bar.thickness,bar.upright]].flatMap(([x,z])=>[s*x,y,z])));
    const p=FIELD.hive.pivot[a][0]-C,{apex}=frame;
    for(const [name,x] of [['outer',apex.outer],['inner',apex.inner.top]]){const [x0,x1]=facing(s,x);add(`${a}_apex_${name}`,along(apex.outline,p+x0,p+x1));}}
  for(const [sx,sy] of FOUR){const at=`${sx<0?'red':'blue'}_${sy<0?'audience':'scoring'}`,[w,d,h]=frame.foot.size,[x,y]=leg.bottom;
    add(at+'_leg',[leg.bottom[2],leg.top[2]].flatMap(z=>legAt(sx,sy,z).flatMap(p=>[...p,z])));
    add(at+'_foot',block(sx*x-w/2,sx*x+w/2,sy*y-d/2,sy*y+d/2,0,h));}
  const bar2=frame.crossbar;add('crossbar',block(-bar2.length/2,bar2.length/2,-bar2.size/2,bar2.size/2,bar2.z-bar2.size/2,bar2.z+bar2.size/2));
  for(const s of [-1,1])add(`panel_${s<0?'audience':'scoring'}`,['bottom','top'].flatMap(e=>[0,panel.thickness].flatMap(t=>[-1,1].flatMap(x=>[x*panel.halfWidth[e],s*(panel.offset[e]+t),panel.z[e]]))));
  return out;
}
// One tray, level, its pivot at 0. A cell is a shell between its inner and outer outline: floor, two sides, two roof halves and a back.
function trayParts(){
  const out=[],{inner,outer,back,end,floor,arm,baseTube}=tray,add=(name,points)=>out.push({name,points});
  for(const s of [-1,1]){const cell=s<0?'south':'north',ys=facing(s,[back,end]),at=([x,h])=>[x,floor+h];
    ['floor','side_a','roof_a','roof_b','side_b'].forEach((name,i)=>{const j=(i+1)%5;add(`${cell}_${name}`,ys.flatMap(y=>[inner[i],inner[j],outer[j],outer[i]].flatMap(p=>{const [x,z]=at(p);return [x,y,z];})));});
    add(cell+'_back',facing(s,[back-tray.rim,back]).flatMap(y=>outer.flatMap(p=>{const [x,z]=at(p);return [x,y,z];})));
    const w=arm.innerGap/2+arm.thickness,o=arm.outline,part=(name,...i)=>add(`${cell}_${name}`,along(i.map(i=>[s*o[i][0],o[i][1]]),-w,w));
    part('arm_middle',0,1,6,7,8,9);part('arm_slope',1,2,5,6);part('arm_end',2,3,4,5);
    const [y0,y1]=facing(s,[end-baseTube.length,end]),z=floor+baseTube.h;add(cell+'_tube',block(-baseTube.size/2,baseTube.size/2,y0,y1,z-baseTube.size/2,z+baseTube.size/2));}
  return out;
}
export const TRAY=trayParts();
export const pivotOf=a=>{const [x,y,z]=FIELD.hive.pivot[a];return [x-C,y-C,z];};
export const cell={back:tray.back,end:tray.end,floor:tray.floor,half:tray.opening.width/2,height:tray.opening.height};
export const tilt=FIELD.tilt,START=FIELD.hive.start;

// ---- flowers ----
const ringOutline=outline(F.bottom.outline.flatMap(p=>round(p)));
// A ring with a round hole, cut into wedges at its own corners and at least every 30 degrees.
function ring({hole,z:[z0,z1]}){
  const angles=[...new Set([...ringOutline.map(([u,v])=>Math.atan2(v,u)),...Array.from({length:12},(_,i)=>(i-6)*Math.PI/6)].map(a=>+a.toFixed(4)))].sort((a,b)=>a-b).filter((a,i,all)=>!i||a-all[i-1]>.02);
  const out=a=>{const d=[Math.cos(a),Math.sin(a)];let far=Infinity;ringOutline.forEach((p,i)=>{const q=ringOutline[(i+1)%ringOutline.length],n=[q[1]-p[1],p[0]-q[0]],along=d[0]*n[0]+d[1]*n[1];if(along>1e-9)far=Math.min(far,(p[0]*n[0]+p[1]*n[1])/along);});return d.map(v=>v*far);};
  return angles.map((a,i)=>{const b=angles[(i+1)%angles.length]+(i+1===angles.length?2*Math.PI:0),r=hole/2/Math.cos((b-a)/2);return prism([out(a),out(b),[r*Math.cos(b),r*Math.sin(b)],[r*Math.cos(a),r*Math.sin(a)]],z0,z1);});
}
function flowerParts(){
  const out=[],add=(name,...solids)=>solids.forEach(points=>out.push({name,points})),{uprights:post,backstop,wallBracket:clip}=F;
  add('bottom_ring',...ring(F.bottom));add('middle_ring',...ring(F.middle));add('top_ring',...ring(F.top));
  add('pipe',...F.pipes.at.map(([u,v])=>prism(round([u,v,F.pipes.diameter/2]),...F.pipes.z)));
  const h=post.size/Math.SQRT2;
  add('upright',...post.at.map(([u,v])=>{const turn=Math.sign(v)*-post.turn*Math.PI/180;return prism([0,1,2,3].map(i=>{const a=turn+Math.PI/4+i*Math.PI/2;return [u+h*Math.cos(a),v+h*Math.sin(a)];}),...post.z);}));
  add('backstop',...backstop.path.slice(1).map((b,i)=>{const a=backstop.path[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]),n=[(a[1]-b[1])/d*backstop.width/2,(b[0]-a[0])/d*backstop.width/2];
    return prism([[a[0]+n[0],a[1]+n[1]],[a[0]-n[0],a[1]-n[1]],[b[0]-n[0],b[1]-n[1]],[b[0]+n[0],b[1]+n[1]]],...backstop.z);}));
  add('bracket',block(...clip.u,-clip.width/2,clip.width/2,clip.z,clip.z+clip.thickness));
  return out;
}
const PARTS=flowerParts();
const onField=(i,points)=>{const out=[];for(let k=0;k<points.length;k+=3){const [x,y,z]=FIELD.flowerToField(i,points.slice(k,k+3));out.push(x-C,y-C,z);}return out;};
export const flowers=FIELD.flowers.map((f,i)=>({x:f.at[0]-C,y:f.at[1]-C,into:f.into,front:Math.max(...ringOutline.map(p=>p[0])),inside:F.top.hole/2,top:F.height}));
const FLOWERS=FIELD.flowers.flatMap((_,i)=>PARTS.map(p=>({name:`flower_${i}_${p.name}`,kind:'flower',points:onField(i,p.points)})));

const FRAME=hiveFrame(),xy=([x,y])=>({x,y});
// What a robot this tall can touch, seen from above: the planner keeps routes out of it. The whole foot bar counts, flange
// too; a leg counts as the shadow of its leaning part up to the robot's height.
function zones(heightIn){
  const bars=ALLIANCES.map(a=>({x:side(a)*(bar.outerX-bar.flange/2),y:0,width:bar.flange,height:frame.depth,angle:0}));
  const legs=FOUR.map(([sx,sy])=>({points:outline([leg.bottom[2],heightIn].flatMap(z=>legAt(sx,sy,z))).map(xy)}));
  return [...bars,...legs,...FIELD.flowers.map((_,i)=>({points:ringOutline.map(([u,v])=>{const [x,y]=FIELD.flowerToField(i,[u,v]);return {x:x-C,y:y-C};})}))];
}
// contact.js lets solids overlap by .01 in, so its walls stand that much in front of the drawn ones.
const WALL={halfX:C-FIELD.wall.inside.x0-.01,halfY:C-FIELD.wall.inside.y0-.01};
export const biobuzz={
  bounds:WALL,
  shapes:{wall:FIELD.wall.top,solids:FRAME.map(s=>s.points),forPieces:FLOWERS.map(s=>s.points),
    forRobot:FIELD.flowers.map((_,i)=>onField(i,prism(ringOutline,0,F.height))),trays:ALLIANCES.map(alliance=>({alliance,pivot:pivotOf(alliance),hulls:TRAY.map(p=>p.points)}))},
  field:({heightIn})=>({bounds:WALL,zones:zones(heightIn),
    structures:[...FRAME,...FLOWERS,...ALLIANCES.flatMap(alliance=>TRAY.map(p=>{const points=[];for(let k=0;k<p.points.length;k+=3){const [x,y,z]=FIELD.trayToField(alliance,p.points.slice(k,k+3));points.push(x-C,y-C,z);}return {name:`${alliance} ${p.name}`,kind:'tray',alliance,points};}))],
    flowers:flowers.map(({x,y},i)=>({name:'F'+(i+1),rings:[F.bottom,F.middle,F.top].map(r=>({z:r.z,hole:r.hole/2,x,y}))})),
    trays:Object.fromEntries(ALLIANCES.map(a=>[a,{pivot:pivotOf(a),reference:tilt(START[a])}])),goals:[]}),
  // Every piece where the manual puts it (FIELD.staging gives centres). Three robots are missing: their pollen lies on the
  // floor at the loading zones, against the wall, the other alliance's two lines as one.
  pieces(alliance){
    const {pollen,nectar}=FIELD.staging,out=[],put=(at,color,state)=>{const r=(color==='yellow'?FIELD.pieces.pollen:FIELD.pieces.nectar).diameter/2;out.push({id:out.length+1,color,r,pos:{x:at[0]-C,y:at[1]-C},vel:{x:0,y:0},z:at[2]-r,vz:0,state});};
    pollen.flowers.forEach((list,i)=>list.forEach((p,slot)=>put(p,'yellow',{kind:'element',el:'flower:'+i,slot})));
    for(const a of ALLIANCES)for(const p of pollen.gardens[a])put(p,'yellow',{kind:'ground'});
    const d=FIELD.pieces.pollen.diameter,W=FIELD.wall.inside;
    for(let slot=0;slot<4;slot++)put([C,C,d/2],'yellow',{kind:'held',robot:0,slot});
    for(const a of ALLIANCES){const zone=FIELD.zones.loading[a].rect,n=a===alliance?4:8;for(let i=0;i<n;i++)put([a==='red'?W.x0+d/2:W.x1-d/2,(zone.y0+zone.y1)/2+(i-(n-1)/2)*d,d/2],'yellow',{kind:'ground'});}
    for(const a of ALLIANCES)nectar.cell.field[a].forEach((p,slot)=>put(p,a,{kind:'element',el:'hive:'+a,slot}));
    for(const a of ALLIANCES)for(const p of nectar.area[a])put(p,a,{kind:'stock',alliance:a});
    return out;}
};

// shortcut: last season, which the app no longer offers, is only solid goals and ramps and its loose pieces, no scoring;
// old tests load it. Take it out with them.
const L=LAST.SIZE/2,lastOnes=[['blue',p=>p],['red',LAST.mirror]],ramp=LAST.ramp.rect,corner=([x,y])=>({x:x-L,y:y-L});
export const decode={
  bounds:{halfX:L,halfY:L},
  shapes:{wall:LAST.wall.height,solids:LAST.solids().slice(1).map(s=>prism(s.points.map(([x,y])=>[x-L,y-L]),...s.z)).concat(lastOnes.map(([,place])=>prism(outline(place(LAST.goal.outline)).map(([x,y])=>[x-L,y-L]),0,LAST.goal.archway[0])))},
  field:()=>({bounds:decode.bounds,structures:[],flowers:[],trays:{},
    zones:[...lastOnes.map(([a])=>({x:(a==='blue'?1:-1)*((ramp.x0+ramp.x1)/2-L),y:(ramp.y0+ramp.y1)/2-L,width:ramp.x1-ramp.x0,height:ramp.y1-ramp.y0,angle:0})),
      ...lastOnes.map(([a,place])=>({id:'goal-'+a,points:place(LAST.goal.outline).map(corner)}))],
    goals:lastOnes.map(([alliance,place])=>{const xs=place([[ramp.x0,0],[ramp.x1,0]]).map(p=>p[0]-L).sort((a,b)=>a-b);return {alliance,triangle:place(LAST.goal.outline).map(corner),openingZ:LAST.goal.height,classifier:{x0:xs[0],x1:xs[1],y0:ramp.y0-L,y1:ramp.y1-L,height:LAST.ramp.rail[0]}};})}),
  // Three on each spike mark and three in each loading zone's corner.
  pieces(){const d=LAST.artifact.diameter,out=[],colors=['purple','green','purple'];
    for(const [,place] of lastOnes)for(const row of [...LAST.spikes.map(s=>[(s.x0+s.x1)/2-d,(s.y0+s.y1)/2]),[d/2,d/2]])place([0,1,2].map(i=>[row[0]+i*d,row[1]])).forEach(([x,y],i)=>out.push({id:out.length+1,color:colors[i],r:d/2,pos:{x:x-L,y:y-L},vel:{x:0,y:0},z:0,vz:0,state:{kind:'ground'}}));
    return out;}
};
