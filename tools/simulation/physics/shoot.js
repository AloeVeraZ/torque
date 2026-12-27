// Launching: the least-speed throw that passes through the aimed cell's middle without touching the edges of its mouth, from
// the turret's pivot, along the way the shooter points. The hood's angle and the flywheel's speed do not change it (src/sim-engine.cjs only draws them).
import {SIM_DT,STEPS} from './drive.js';
import {GRAVITY} from './contact.js';
import {mouth} from './hive.js';

const AIM=59;                     // height of a raised cell's middle straight above the spot shooters aim at (15.5 in along a 30 degree arm)
const GAP=1/13;                   // seconds between launches, the most docs/SIMULATION.md gives a shooter
const isNectar=c=>c==='red'||c==='blue',fits=(want,c)=>want==='both'||want===(isNectar(c)?'nectar':'pollen');

// The climb (radians) of that throw: d away, h up, r the piece. Steeper than the least-speed one only as far as the mouth asks.
function climb(d,h,r,edges){
  const least=Math.PI/4+Math.atan2(h,d)/2;if(!edges)return least;
  const clears=pitch=>{const t=Math.tan(pitch),k=(d*t-h)/d/d;return edges.every(([s,z])=>{for(let i=20;i<=40;i++){const at=d*i/40;if(Math.hypot(at-s,at*t-k*at*at-z)<r+.5)return false;}return true;});};
  for(let pitch=least;pitch<1.5;pitch+=.01)if(clears(pitch))return pitch;
  return least;
}
function solution(world,target){
  const r=world.robots[0],{spec}=r;if(!target||!r.hopper.length)return;
  // The oldest piece that one of the shooters takes.
  const next=(spec.deckShooterPieces||[]).map((want,i)=>({i,at:r.hopper.findIndex(c=>fits(want,c))})).filter(s=>s.at>=0).sort((a,b)=>a.at-b.at)[0];if(!next)return;
  const ball=world.balls.find(b=>b.state.kind==='held'&&b.state.slot===next.at);if(!ball)return;
  const c=Math.cos(r.heading),s=Math.sin(r.heading),[ox,oy]=spec.deckLaunch[next.i],dx=ox*c-oy*s,dy=ox*s+oy*c,x=r.pos.x+dx,y=r.pos.y+dy,z=spec.heightIn+ball.r+.1;
  const off=target.y-y,d=Math.max(1,Math.hypot(target.x-x,off)),h=AIM-z;
  // Seen from the side, along the throw: how far off and how high above the launch each edge is.
  const edges=Math.abs(off)>d/4?mouth(world,target)?.map(([ey,ez])=>[d*(ey-y)/off,ez-z]):null;
  const pitch=climb(d,h,ball.r,edges),v=Math.sqrt(GRAVITY/2/(d*Math.tan(pitch)-h))*d/Math.cos(pitch);
  return {next,ball,x,y,z,along:v*Math.cos(pitch),up:v*Math.sin(pitch),vx:r.vel.x-r.angVel*dy,vy:r.vel.y+r.angVel*dx};
}

// Subtract the moving pivot's velocity from the required ground velocity. The model turns the
// turret toward this bearing at its configured speed, respecting its stops, before firing.
export function leadShot(world,target){
  const shot=solution(world,target);if(!shot)return;
  const {next,x,y,along,vx,vy}=shot,bearing=Math.atan2(target.y-y,target.x-x);
  const ux=along*Math.cos(bearing)-vx,uy=along*Math.sin(bearing)-vy;
  return {i:next.i,heading:Math.atan2(uy,ux),speed:Math.hypot(ux,uy)};
}

export function shoot(world,{fire,target,lead}){
  const r=world.robots[0];if(!fire||world.time-(r.lastFireAt??-1)<GAP-1e-9)return;
  const shot=solution(world,target);if(!shot)return;
  const {next,ball,x,y,z,along,up,vx,vy}=shot;
  r.hopper.splice(next.at,1);r.lastFireAt=world.time;
  // The next intake appends at hopper.length. Close the gap before a new piece
  // can claim a slot still occupied by an older one.
  for(const b of world.balls)if(b.state.kind==='held'&&b.state.slot>next.at)b.state.slot--;
  const way=next.i?r.bbTurret2Heading:r.turretHeading,wx=Math.cos(way),wy=Math.sin(way);
  // Manual and fixed shooters compensate only along their barrel. Either way use the actual
  // barrel direction, so a turret that cannot reach the requested bearing still misses.
  const speed=lead?.i===next.i?lead.speed:along-vx*wx-vy*wy;
  ball.pos={x,y};ball.z=z-ball.r;ball.vel={x:speed*wx+vx,y:speed*wy+vy};
  // In each small step of the solver gravity acts before the movement, so half a step of it is given back.
  ball.vz=up+GRAVITY*SIM_DT/STEPS/2;ball.state={kind:'flight'};
}
