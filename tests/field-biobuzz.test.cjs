'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),B=require('../ui/field-biobuzz.js');
const near=(a,b,tol,what)=>assert.ok(Math.abs(a-b)<=tol,`${what}: ${a} is not within ${tol} of ${b}`);
const centre=r=>[(r.x0+r.x1)/2,(r.y0+r.y1)/2];
const tileOf=([x,y])=>B.tiles.columns[B.tiles.seams.filter(s=>s<x).length]+(1+B.tiles.seams.filter(s=>s<y).length);
// Highest point of a rounded corner between two edges that slope down equally.
const roundedApex=([,h,r],[x,shoulder])=>h-r*(Math.hypot(1,(h-shoulder)/x)-1);

test('the tilted tray reproduces the published HIVE heights',()=>{
  const {tray,published:p}=B.hive,z=(a,y,h)=>B.trayToField(a,[0,y,tray.floor+h])[2];
  near(tray.end,21.455,1e-9,'half length');near(2*tray.cellDepth+tray.gap,tray.length,0.02,'cells and gap');
  const apex=roundedApex(tray.inner[3],tray.inner[2]);near(apex,tray.opening.height,0.05,'opening height');
  for(const [a,out] of [['red',-1],['blue',1]]){ // out = side of the raised CELL
    near(z(a,out*tray.end,0),p.openingBottom,0.3,'bottom of opening');near(z(a,out*tray.end,apex),p.openingTop,0.3,'top of opening');
    near(z(a,-out*tray.end,tray.hub.bottom),p.bottom,0.3,'bottom of HIVE');
  }
});
test('frame, FLOWER and floor numbers close',()=>{
  const {leg}=B.hive.frame,f=B.flower;
  near(Math.hypot(...leg.top.map((v,i)=>v-leg.bottom[i])),leg.length,0.1,'leg length');
  const {halfWidth,z,offset,height}=B.hive.panel;near(Math.hypot(z.top-z.bottom,offset.top-offset.bottom),height,0.02,'panel height');assert.ok(halfWidth.top<halfWidth.bottom);
  near(f.height-f.ringToRing,f.middle.z[0],1e-9,'middle ring');near(f.bottom.z[1]+f.retrieval.height,f.middle.z[0],0.05,'retrieval opening');
  near(f.backstop.z[1]-f.height,1.25,1e-9,'backstop');near(f.spacers.z[1]-f.spacers.z[0],1,1e-9,'spacer length');near(f.spacers.z[1],f.backstop.z[0],1e-9,'spacer meets backstop');
  near(4*B.tiles.pitch+B.tiles.tab.depth+2*B.tape.width,B.tape.published.area[0],0.1,'ALLIANCE AREA width from the seams');
  const s=B.seam();near(s.at(-1)[0],B.tiles.pitch,1e-9,'seam length');
  s.forEach(([a,d],i)=>{const [a2,d2]=s[s.length-1-i];near(a+a2,B.tiles.pitch,1e-9,'seam symmetry');near(d,-d2,1e-9,'seam symmetry');});
});
test('zones sit on their tiles inside the walls, areas outside',()=>{
  const w=B.wall.inside,o=B.wall.outside,{loading,garden,area}=B.zones;
  for(const [zone,tile,size] of [[loading.red,'A5','loading'],[loading.blue,'F2','loading'],[garden.red,'A1','garden'],[garden.blue,'F6','garden']]){
    const r=zone.rect,[along,deep]=B.tape.published[size],d=[r.x1-r.x0,r.y1-r.y0].sort((a,b)=>b-a);
    assert.equal(tileOf(centre(r)),tile);assert.ok(r.x0>=w.x0-1e-9&&r.x1<=w.x1+1e-9&&r.y0>=w.y0&&r.y1<=w.y1);
    near(d[0],along,0.35,'zone width');near(d[1],deep,1e-9,'zone depth');
  }
  near(area.red.rect.x1,o.x0,1e-9,'red area');near(area.blue.rect.x0,o.x1,1e-9,'blue area');
  for(const z of [loading.red,loading.blue,area.red,area.blue])assert.ok(z.strips.every(s=>s.x0>=z.rect.x0&&s.x1<=z.rect.x1&&s.y0>=z.rect.y0&&s.y1<=z.rect.y1&&s.x1>s.x0&&s.y1>s.y0));
});
test('the field is the same after half a turn, with the colours swapped',()=>{
  const {flowers,staging:{pollen,nectar},hive}=B,same=(a,b)=>a.forEach((v,i)=>near(v,b[i],1e-9,'half turn'));
  flowers.slice(0,2).forEach((f,i)=>{same(B.opposite(f.at),flowers[i+2].at);same(f.into.map(v=>-v),flowers[i+2].into);});
  same(B.opposite(hive.pivot.red),hive.pivot.blue);near(B.tilt(hive.start.red),-B.tilt(hive.start.blue),0,'tilt');
  for(const g of [pollen.gardens,pollen.preload,nectar.area,nectar.cell.field])g.red.forEach((p,i)=>same(B.opposite(p),g.blue[i]));
});
test('staged pieces match the manual and do not overlap',()=>{
  const {pollen,nectar}=B.staging,yellow=[...pollen.flowers.flat(),...Object.values(pollen.gardens).flat(),...Object.values(pollen.preload).flat()];
  assert.equal(yellow.length,B.pieces.pollen.count);
  for(const a of ['red','blue'])assert.equal(nectar.cell.field[a].length+nectar.area[a].length,B.pieces.nectar.count[a]);
  const balls=[...yellow.map(p=>[p,1.4]),...['red','blue'].flatMap(a=>[...nectar.cell.field[a],...nectar.area[a]]).map(p=>[p,1.8])];
  balls.forEach(([p,r],i)=>balls.slice(i+1).forEach(([q,s])=>assert.ok(Math.hypot(...p.map((v,k)=>v-q[k]))>=r+s-1e-9)));
});
test('AprilTag ids 30 to 45 appear once, in the order of Figure 9-17',()=>{
  const {clusters,holes}=B.tags;
  assert.deepEqual(clusters.flatMap(c=>c.tags.map(t=>t.id)).sort((a,b)=>a-b),Array.from({length:16},(_,i)=>30+i));
  const row=side=>clusters.filter(c=>c.side===side).flatMap(c=>c.tags.map(t=>[B.hive.pivot[c.alliance][0]+t.x,t.id])).sort((a,b)=>a[0]-b[0]).map(t=>t[1]);
  assert.deepEqual(row('north'),[33,32,31,30,45,44,43,42]);assert.deepEqual(row('south'),[34,35,36,37,38,39,40,41]);
  for(const c of clusters)for(const t of c.tags){assert.equal(Math.sign(t.y),c.top);assert.ok(Math.abs(t.y)>holes.y&&Math.abs(t.y)<B.hive.tray.end);}
});
test('works as a page script, and nobody can change it',()=>{
  const page={};require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../ui/field-biobuzz.js'),'utf8'),page);
  assert.equal(page.DeckFieldBiobuzz.SIZE,144);assert.throws(()=>{'use strict';B.hive.tray.inner[0][0]=1;},TypeError);
});
