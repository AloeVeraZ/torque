// Pieces: what state each is in, and how intakes take them. r is the robot, b a piece.
import {SIM_DT} from './drive.js';
import {flowers} from './field.js';
import {cellOf} from './hive.js';

const TOUCH=.15;                  // in: how close counts as touching an intake
const GRAB=.5;                   // fraction of the radius allowed beyond a flower intake or CAD column (est)
const QUICK=2,SLOW=4;             // ticks to swallow a piece in the middle of a mouth, and at its very ends: a roller's surface at 90 or 40 in/s over a pollen (est)
const PULL=15;                    // ticks to pull a pollen out of a flower (est)
export const BLADE=3.5;           // in: how far a ramp or side rollers reach past the robot, from a flower's front edge (2.8 from its middle) to half a pollen's radius past its middle
const isNectar=c=>c==='red'||c==='blue';

// A point in the robot's frame.
export const inRobot=(r,x,y)=>{const c=Math.cos(r.heading),s=Math.sin(r.heading),dx=x-r.pos.x,dy=y-r.pos.y;return [dx*c+dy*s,dy*c-dx*s];};
// How far a point lies beyond the outer face of an edge's intake, and how far off the middle of that edge.
const beyond=(spec,edge,reach,[x,y])=>edge==='front'?[x-spec.length/2-reach,y]:edge==='back'?[-x-spec.length/2-reach,y]:edge==='left'?[y-spec.width/2-reach,x]:[-y-spec.width/2-reach,x];
function fromColumn({a,b},[x,y],z){const d=b.map((v,i)=>v-a[i]),p=[x,y,z],k=Math.max(0,Math.min(1,d.reduce((s,v,i)=>s+v*(p[i]-a[i]),0)/(d.reduce((s,v)=>s+v*v,0)||1)));return Math.hypot(...p.map((v,i)=>v-a[i]-k*d[i]));}
const room=(r,color)=>{const {deckCaps:caps,ballStorage}=r.spec,nectar=isNectar(color),n=r.hopper.filter(c=>isNectar(c)===nectar).length;return r.hopper.length<ballStorage&&(!caps||n<(nectar?caps.nectar:caps.pollen));};

// Reaching into a flower takes side rollers, or a ramp that is down and has settled.
function reaches(world,r){const kind=r.spec.bbMech?.intake?.kind;return kind==='siderollers'||kind==='ramp'&&!!r.bbRampOut&&!r.bbRampBlocked&&world.time>=r.bbRampAt;}
// A ramp that comes down against a wall has no room: it folds back, and reaches nothing until it is sent down again.
function foldRamp(world,r){
  if(!r.bbRampOut||r.bbRampBlocked||r.rampSettled===r.bbRampAt||world.time<r.bbRampAt)return;r.rampSettled=r.bbRampAt;
  const {spec}=r,c=Math.cos(r.heading),s=Math.sin(r.heading);
  for(const [edge,box] of Object.entries(spec.deckIntakeBoxes||{})){if(!box.flower)continue;const out=box.reach+BLADE,[x,y]=edge==='front'||edge==='back'?[(edge==='front'?1:-1)*(spec.length/2+out),0]:[0,(edge==='left'?1:-1)*(spec.width/2+out)];
    if(Math.abs(r.pos.x+x*c-y*s)>world.bounds.halfX||Math.abs(r.pos.y+x*s+y*c)>world.bounds.halfY)r.bbRampBlocked=true;}
}
export function takeIn(world,on){
  const r=world.robots[0],{spec}=r,was=r.taking||{};r.taking={};foldRamp(world,r);if(!on||!spec.deckIntakeBoxes)return;
  const pull=reaches(world,r);
  for(const b of world.balls){
    const inFlower=b.state.kind==='element'&&b.state.el.startsWith('flower:');if(!inFlower&&b.state.kind!=='ground'||!room(r,b.color))continue;
    const at=inRobot(r,b.pos.x,b.pos.y);let need=Infinity;
    for(const [edge,box] of Object.entries(spec.deckIntakeBoxes)){
      const [out,aside]=beyond(spec,edge,box.reach,at),half=box.width/2;
      if(box.off||out<(was[b.id]?-b.r:0)||2*b.r>box.height)continue;
      // As a turning robot brushes a loose ball, the ball can touch the very end
      // of a roller. Measure to the nearest point on its face, including both ends.
      const radial=!inFlower&&!box.column;
      const off=Math.abs(aside)/(half+(radial?b.r+TOUCH:GRAB*b.r));
      if(off>1)continue;
      if(inFlower){const f=flowers[+b.state.el.slice(7)];if(pull&&box.flower&&b.state.slot===0&&b.color==='yellow'&&out<=f.front+.5)need=Math.min(need,PULL);continue;}
      const near=box.column?fromColumn(box.column,at,b.z+b.r)<=b.r+box.column.r+TOUCH:Math.hypot(out,Math.max(0,Math.abs(aside)-half))<=b.r+TOUCH;
      if(near)need=Math.min(need,QUICK+(SLOW-QUICK)*Math.max(0,off-.7)/.3);
    }
    if(need===Infinity)continue;const n=(was[b.id]||0)+1;if(n<need){r.taking[b.id]=n;continue;}
    b.state={kind:'held',robot:r.id,slot:r.hopper.length};r.hopper.push(b.color);
  }
}
// After a tick: held pieces ride along, a piece that landed outside goes back in at the nearest place (manual 10.8.2), and
// every loose one is named after where it lies.
export function settle(world){
  const r=world.robots[0],{halfX:X,halfY:Y}=world.bounds,stacks=new Map();
  for(const b of world.balls){const was=b.state;if(was.kind==='stock')continue;
    if(was.kind==='held'){b.pos={...r.pos};b.vel={x:0,y:0};b.z=0;b.vz=0;continue;}
    const x=Math.abs(b.pos.x)-X,y=Math.abs(b.pos.y)-Y;
    if((x>0||y>0)&&b.z<1&&x<150&&y<150){b.pos={x:Math.max(b.r-X,Math.min(X-b.r,b.pos.x)),y:Math.max(b.r-Y,Math.min(Y-b.r,b.pos.y))};b.vel={x:0,y:0};b.z=0;b.vz=0;}
    let el=null;
    if(world.biobuzz){
      for(const [a,h] of Object.entries(world.biobuzz.hives))if(cellOf(a,h,b))el='hive:'+a;
      if(!el){const i=flowers.findIndex(f=>b.z<f.top&&Math.hypot(b.pos.x-f.x,b.pos.y-f.y)<f.inside);if(i>=0)el='flower:'+i;}}
    if(el){if(!stacks.has(el))stacks.set(el,[]);stacks.get(el).push(b);}
    else{const kind=b.z<.6?'ground':'flight';if(was.kind!==kind)b.state={kind};}
  }
  // In a flower the lowest is 0; in a hive they keep the order they came in.
  for(const [el,list] of stacks){if(el[0]==='f')list.sort((a,b)=>a.z-b.z||a.id-b.id);list.forEach((b,slot)=>{if(b.state.el!==el||b.state.slot!==slot)b.state={kind:'element',el,slot};});}
}
