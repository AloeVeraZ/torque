'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),F=require('../ui/field-last-season.js');
const near=(a,b,tol,what)=>assert.ok(Math.abs(a-b)<=tol,`${what}: ${a} is not within ${tol} of ${b}`);
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const swap=s=>s.replace(/red|blue/,c=>c==='red'?'blue':'red');
// One line per outline, whatever its first corner or direction.
const key=(tag,points)=>`${tag} ${points.map(p=>p.map(v=>v.toFixed(2)).join()).sort().join(' ')}`;

test('last season stands inside the field, except the OBELISK outside the far wall',()=>{
  const inside=([x,y])=>x>=0&&x<=144&&y>=0&&y<=144;
  for(const s of F.shapes())for(const p of [...s.areas||[],...s.lines||[]].flat())assert.ok(inside(p),`${s.role} at ${p}`);
  const [obelisk,...rest]=F.solids();
  assert.ok(obelisk.points.every(([,y])=>y>144));assert.equal(obelisk.z[1]-obelisk.z[0],23);near(dist(...obelisk.points),11,.01,'OBELISK face');
  for(const s of rest){assert.ok(s.points.every(inside),JSON.stringify(s));assert.ok(s.z[0]>=0&&s.z[1]>s.z[0]&&s.z[1]<=53.75);}
});
test('the alliances are a mirror image with their colors swapped',()=>{
  const rows=(flip,color)=>F.shapes().flatMap(s=>[...s.areas||[],...s.lines||[]].map(p=>key(color(s.role),flip(p)))).sort();
  assert.deepEqual(rows(F.mirror,swap),rows(p=>p,c=>c));
  const {red,blue}=F.goal.colors,other=c=>c===red?blue:c===blue?red:c,solids=(flip,color)=>F.solids().map(s=>key(color(s.color)+s.z,flip(s.points))).sort();
  assert.deepEqual(solids(F.mirror,other),solids(p=>p,c=>c));
});
test('GOALS stand where the simulator has them and the published sizes hold',()=>{
  const face=c=>F.solids().filter(s=>s.color===F.goal.colors[c]).flatMap(s=>s.points);
  assert.ok(face('red').every(([x])=>x>100)&&face('blue').every(([x])=>x<44));
  const [corner,b,c]=F.goal.opening,front=dist(b,c);near(front,26.5,.01,'opening width');
  near(Math.abs((c[0]-b[0])*(corner[1]-b[1])-(c[1]-b[1])*(corner[0]-b[0]))/front,18.3,.01,'opening depth');near(F.goal.top,54,.5,'GOAL height');
  near(dist(F.goal.outline[1],F.goal.outline[2]),27,1,'GOAL front');near(dist(F.depot.outline[1],F.depot.outline[2]),30,.01,'DEPOT');
  const size=r=>[r.x1-r.x0,r.y1-r.y0].map(v=>+v.toFixed(3)),z=F.zones;
  assert.deepEqual([z.loading,z.base,z.tunnel,z.gate].map(size),[[23,23],[18,18],[6.125,46.5],[10,2.75]]);
});
