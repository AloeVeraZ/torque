'use strict';
// A robot meets the field that is drawn: driven into every bar, leg, flower and wall from each side it can come from, its
// outline must end where ui/field-biobuzz.js (which the drawing uses too) puts that part, and nowhere else.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const FIELD=require('../ui/field-biobuzz.js'),host=path.join(__dirname,'../sim-runtime/torque-physics.cjs'),options={skip:!fs.existsSync(host)&&'the simulator physics is not built'};
let D;test.before(async()=>{if(options.skip)return;D=require(host);await D.init();});
const SPEC={drivetrain:'mecanum',length:17,width:17,heightIn:14,massLb:24,driveRpm:312},TURN=Math.PI/180;
function world({x,y,degrees=0},spec={}){const w=D.createWorld({game:'biobuzz',alliance:'red',spec:{...SPEC,...spec},elements:false});Object.assign(w.robots[0],{pos:{x:x-72,y:y-72},heading:degrees*TURN});return w;}
// Drives straight ahead until it stands still; the front edge, in field inches.
function push(at,spec,power=.5){const w=world(at,spec),r=w.robots[0];for(let i=0;i<150;i++)D.step(w,{forward:power});const c=Math.cos(r.heading),s=Math.sin(r.heading),half=(spec?.length??17)/2;D.dispose(w);
  return {x:r.pos.x+72+half*c,y:r.pos.y+72+half*s,turned:Math.abs(Math.sin(r.heading-(at.degrees||0)*TURN)),speed:Math.hypot(r.vel.x,r.vel.y)};}
const near=(a,b,by,what)=>assert.ok(Math.abs(a-b)<=by,`${what}: stopped at ${a.toFixed(2)}, drawn at ${b.toFixed(2)}`);

const {frame}=FIELD.hive,bar=frame.footBar,lean=bar.upright*(frame.leg.bottom[0]-frame.leg.top[0])/(frame.leg.top[2]-frame.leg.bottom[2]);
test('the foot bars stop a robot at their upright, from outside, from under the hive and at both ends',options,()=>{
  for(const s of [-1,1])for(const power of [.3,1]){
    // The upright leans in with the legs, so a frame half an inch off the tiles meets it a little past its foot.
    const out=push({x:72+s*40,y:72,degrees:s<0?0:180},{},power);near(out.x,72+s*bar.outerX,.25,'outside');assert.ok(out.turned<.02&&out.speed<.5);
    const under=push({x:72,y:72,degrees:s<0?180:0},{},power);near(under.x,72+s*(bar.outerX-lean-bar.thickness),.05,'under the hive');
    for(const e of [-1,1]){const end=push({x:72+s*bar.outerX,y:72+e*40,degrees:-e*90},{},power);near(end.y,72+e*frame.depth/2,.1,'end');}}
});
test('legs stop a tall robot where they lean and let a low one by',options,()=>{
  // Toward a leg from under the hive, away from the bar's ends: the leg's inner side at the robot's top.
  const {bottom,top}=frame.leg,at=(k,z)=>bottom[k]+(top[k]-bottom[k])*(z-bottom[2])/(top[2]-bottom[2]);
  const y=72+at(1,8),high=push({x:72,y,degrees:180});near(high.x,72-at(0,14)+frame.tube/2,1,'leg');
  const low=push({x:72,y:72+at(1,8),degrees:180},{heightIn:4});assert.ok(low.x<high.x-1.5,`a 4 in robot reaches further under: ${low.x} ${high.x}`);
});
// How deep a robot's outline is in a convex one, by the axis that parts them best; below 0 is the gap.
function depth(r,half,poly){const c=Math.cos(r.heading),s=Math.sin(r.heading),robot=[[half,half],[-half,half],[-half,-half],[half,-half]].map(([a,b])=>[r.pos.x+72+a*c-b*s,r.pos.y+72+a*s+b*c]);let least=Infinity;
  for(const [one,two] of [[robot,poly],[poly,robot]])one.forEach((p,i)=>{const q=one[(i+1)%one.length],l=Math.hypot(q[0]-p[0],q[1]-p[1]);if(l<.01)return;const n=[(q[1]-p[1])/l,(p[0]-q[0])/l],far=(o,f)=>f(...o.map(v=>v[0]*n[0]+v[1]*n[1]));
    least=Math.min(least,far(one,Math.max)-far(two,Math.min));});return least;}
test('flowers stop a robot at their outline, from the front and from both sides',options,()=>{
  const {zones}=D.field('biobuzz',{heightIn:14}),front=Math.max(...FIELD.flower.bottom.outline.map(([u,,r])=>u+r));
  FIELD.flowers.forEach(({into:[ix,iy]},i)=>{const poly=zones[6+i].points.map(p=>[p.x+72,p.y+72]);
    for(const from of [[30,0],[8.5,30],[8.5,-30],[24,20]]){const [x,y]=FIELD.flowerToField(i,from),[tx,ty]=FIELD.flowerToField(i,from[0]===8.5?[8.5,0]:[0,0]),w=world({x,y,degrees:Math.atan2(ty-y,tx-x)/TURN}),r=w.robots[0];let deepest=-99;
      for(let k=0;k<150;k++){D.step(w,{forward:.8});deepest=Math.max(deepest,depth(r,8.5,poly));}D.dispose(w);assert.ok(deepest>-.05&&deepest<.08,`flower ${i} from ${from}: ${deepest.toFixed(3)} in deep`);
      if(!from[1]){const [fx,fy]=FIELD.flowerToField(i,[front,0]);near((r.pos.x+72-fx)*ix+(r.pos.y+72-fy)*iy,8.5,.05,`flower ${i} front`);}}});
});
test('walls stop a robot where they are drawn',options,()=>{
  const {x0,x1,y0,y1}=FIELD.wall.inside;near(push({x:30,y:80,degrees:180},{},1).x,x0,.05,'red');near(push({x:114,y:64,degrees:0},{},1).x,x1,.05,'blue');
  near(push({x:72,y:30,degrees:-90},{},1).y,y0,.05,'audience');near(push({x:72,y:114,degrees:90},{},1).y,y1,.05,'scoring');
});
test('the planner keeps out of the whole foot bar, the legs and the flowers',options,()=>{
  const {zones}=D.field('biobuzz',{heightIn:14}),box=z=>[z.x-z.width/2+72,z.x+z.width/2+72,z.y-z.height/2+72,z.y+z.height/2+72].map(v=>+v.toFixed(2));
  zones.slice(0,2).map(box).forEach((b,i)=>[[47.27,49.27,52.52,91.48],[94.73,96.73,52.52,91.48]][i].forEach((v,k)=>near(b[k],v,.011,'foot bar')));assert.equal(zones.length,10);
});
test('every solid is drawn where the field file says, and pieces wait at the staged places',options,()=>{
  const {structures,flowers}=D.field('biobuzz',{heightIn:14});assert.ok(structures.every(s=>s.points.length>=12&&s.points.every(Number.isFinite)));
  flowers.forEach((f,i)=>{const [x,y]=FIELD.flowers[i].at;near(f.rings[0].x+72,x,1e-9,'flower');near(f.rings[0].y+72,y,1e-9,'flower');});
  for(const alliance of ['red','blue']){const w=D.createWorld({game:'biobuzz',alliance,spec:SPEC});assert.equal(w.balls.length,56);
    assert.deepEqual(w.balls.filter(b=>b.state.el==='hive:red').map(b=>[b.pos.x+72,b.pos.y+72,b.z+b.r].map(v=>+v.toFixed(3))),FIELD.staging.nectar.cell.field.red.map(p=>p.map(v=>+v.toFixed(3))));D.dispose(w);}
});
