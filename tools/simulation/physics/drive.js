// One tick of a drivetrain: motor power in, the speed the wheels give the robot out. No walls here (contact.js).
// Inches, seconds, radians; robot frame: x forward, y left, turning counterclockwise.
import {referenceDrive} from '../reference-drive.ts';

export const SIM_DT=1/60;
// The push of a tick is spread over the solver's STEPS small steps (contact.js), so in it the robot covers the ground of its
// new speed plus LAG of what it lost.
export const STEPS=16,LAG=(STEPS-1)/(2*STEPS);
export const between=(was,now)=>now+(was-now)*LAG;
// Measured on a real mecanum robot: braking from speed v takes l*v + q*v*v, floating motors slow it by `coast` in/s².
const FORWARD={l:.1323,q:.0015},SIDE={l:.0502,q:.0023},TURN={l:.0855,q:.0038},COAST=83.6,SIDE_COAST=68.8;
const GRIP=.8*386.09; // tile friction .8, reference-drive.ts's estimate
const LEAST_POWER=.04; // the same robot does not start to move below about 4% power
const FASTEST=300; // in/s, more than any robot needs and less than contact.js can still stop at a wall
const STEER=10.5; // rad/s, how fast a swerve module turns: a servo of .1 s per 60 degrees (est)
// speed: the robot's top speed over its wheels' (loaded, .9 of free, in reference-drive.ts). Mecanum .95 gives the 91.8 in/s
// at 500 rpm of the saved setups; the other losses are est. radius: how far from the middle a wheel at top speed turns the robot.
const DRIVES={
  mecanum:{speed:.95,strafe:.8,force:1,radius:(x,y)=>x+y,side:SIDE,sideCoast:SIDE_COAST},
  // Wheels at 45 degrees: the robot goes √2 faster than they do, with √2 less force and grip.
  xdrive:{speed:.95*Math.SQRT2,strafe:1,force:Math.SQRT1_2,radius:(x,y)=>Math.SQRT2*Math.hypot(x,y),side:FORWARD,sideCoast:COAST},
  // Three wheels at 120 degrees, one across the back: straight ahead only the front two drive, 30 degrees off their own way,
  // so the robot goes 1/cos 30 faster than they do; sideways the back wheel sets the speed. Force: two of three, at cos 30.
  kiwi:{speed:.95/Math.cos(Math.PI/6),strafe:Math.cos(Math.PI/6),force:Math.cos(Math.PI/6)*2/3,radius:(x,y)=>(x+y)/2/Math.cos(Math.PI/6),side:FORWARD,sideCoast:COAST},
  swerve:{speed:.95,strafe:1,force:1,radius:Math.hypot,side:FORWARD,sideCoast:COAST},
  // Turning drags the wheels sideways: as if they were 1.7 times as far apart (est), and with no power that drag stops the
  // turn. Sideways only the tires' grip counts.
  tank:{speed:1,strafe:0,force:1,radius:(x,y)=>1.7*y,side:{l:0,q:1/(2*GRIP)},sideCoast:GRIP,scrub:true}
};
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
// Where the wheels are from the middle: 2 in inside the frame, as moduleLayout in ui/sim-config.js puts them.
const wheels=spec=>[Math.max(1,spec.length/2-2),Math.max(1,spec.width/2-2)];
const kind=spec=>DRIVES[spec.drivetrain==='xdrive'&&spec.deckDriveMotors===3?'kiwi':spec.drivetrain]||DRIVES.mecanum;

// Older callers provide no layout. A malformed or overlapping layout falls
// back to the regular arrangement for the same number of modules.
export function podLayout(spec){
  const at=spec.moduleLayout,n=Array.isArray(at)?at.length:0;
  let valid=n>=2&&n<=4;
  for(let i=0;valid&&i<n;i++){
    const p=at[i],radius=Math.hypot(p?.x,p?.y);
    valid=Number.isFinite(p?.x)&&Number.isFinite(p?.y)&&radius>=.1&&Number.isFinite(n*radius*radius);
    for(let j=0;valid&&j<i;j++)valid=Math.hypot(p.x-at[j].x,p.y-at[j].y)>=.1;
  }
  if(valid)return at;
  const [x,y]=wheels(spec);
  if(n===2)return [{x:0,y},{x:0,y:-y}];
  if(n===3)return [{x,y:0},{x:-x,y},{x:-x,y:-y}];
  return [{x,y},{x,y:-y},{x:-x,y},{x:-x,y:-y}];
}
function reference(spec){
  // The outermost wheel reaches its speed limit first in a pure turn.
  const d=kind(spec),radius=spec.drivetrain==='swerve'?Math.max(...podLayout(spec).map(p=>Math.hypot(p.x,p.y))):d.radius(...wheels(spec));
  const p={speedMult:d.speed,strafeMult:d.strafe,accelMult:1.12*d.force,turnMult:Math.hypot(spec.length,spec.width)/2/radius};
  return referenceDrive(spec,p,spec.driveRpm);
}
export function driveParams(spec){const {maxSpeed,strafeMult,maxTurn,turnAccel,accel}=reference(spec);return {maxSpeed:Math.min(maxSpeed,FASTEST),strafeMult,maxTurn,turnAccel,accel};}
// What the motors could do with endless grip: the same drive on a robot far too heavy to slip.
const HEAVY=1e6,stallAccel=spec=>reference({...spec,massLb:HEAVY}).accel*HEAVY/spec.massLb;

// u is how far the speed is from where it is going; both answers are for the end of a tick. The distance of a whole stop
// adds up to l*v + q*v*v exactly.
const slow=(u,{l,q})=>{const v=Math.abs(u),c=v*(l-LAG*SIM_DT+q*v),b=l+(1-LAG)*SIM_DT;return c>0?Math.sign(u)*2*c/(b+Math.sqrt(b*b+4*q*c)):0;};
// Speeding up: the motors' force falls as they near top speed, and is never more than the tiles hold.
const gain=(u,l,accel)=>{const v=Math.abs(u);return Math.sign(u)*Math.max(v-accel*SIM_DT,v*l/(l+SIM_DT));};
function axis(v,target,a,float){
  if(!target&&float)v=slow(v,a.coast);
  else v=target-(target*v>=0&&Math.abs(target)>Math.abs(v)?gain(target-v,a.top/a.stall,a.accel):slow(target-v,a.brake));
  return !target&&Math.abs(v)<a.still?0:v;
}

// The speed a swerve's modules ask for: each turns toward its own way, the short way round, and pulls only along where it points.
function steer(r,want,top){
  const at=podLayout(r.spec),n=at.length,go=at.map(({x,y})=>[want[0]-want[2]*y,want[1]+want[2]*x]);
  const over=Math.max(1,...go.map(g=>Math.hypot(...g)/top));
  // Least-squares fit of wheel velocities to (vx - omega*y, vy + omega*x).
  // The centroid can differ from the turn centre, e.g. on a default triangle.
  const cx=at.reduce((s,m)=>s+m.x,0)/n,cy=at.reduce((s,m)=>s+m.y,0)/n;
  let sx=0,sy=0,cross=0,spread=0;
  r.moduleAngles=go.map((g,i)=>{
    const x=at[i].x-cx,y=at[i].y-cy;spread+=x*x+y*y;
    let angle=r.moduleAngles[i]??0,speed=Math.hypot(...g)/over;if(speed<1e-3)return angle;
    let off=wrap(Math.atan2(g[1],g[0])-angle);if(Math.abs(off)>Math.PI/2){off=wrap(off+Math.PI);speed=-speed;}
    const step=(r.spec.driveScale?.steer?.[i]??STEER)*SIM_DT;
    const turn=clamp(off,-step,step);angle=wrap(angle+turn);speed*=Math.cos(off-turn);
    const vx=speed*Math.cos(angle),vy=speed*Math.sin(angle);
    sx+=vx;sy+=vy;cross+=x*vy-y*vx;return angle;});
  const omega=spread>1e-8?cross/spread:0;
  return [sx/n+omega*cy,sy/n-omega*cx,omega];
}

function axes(spec,p){
  const d=kind(spec),stall=stallAccel(spec),spin=p.turnAccel/p.accel,ways=[[FORWARD,COAST],[d.side,d.sideCoast]];
  const drag=d.scrub&&GRIP*wheels(spec)[0]*12/(spec.length**2+spec.width**2);
  // Floating turns have no measured curve. Keep the measured low-speed braking term and
  // estimate the extra coasting distance from wheel drag so FLOAT cannot out-brake BRAKE.
  // A tank scrubs its tires in both modes. Straight and sideways coast were measured separately.
  const brake=drag?{l:0,q:1/(2*drag)}:TURN;
  const coast=drag?brake:{l:TURN.l,q:Math.max(TURN.q,1/(2*COAST*spin))};
  return [...ways.map(([brake,a])=>({top:p.maxSpeed,stall,accel:Math.min(p.accel,1/(2*brake.q)),brake,coast:{l:0,q:1/(2*a)},still:.05})),
    {top:p.maxTurn,stall:stall*spin,accel:p.turnAccel,brake,coast,still:.005}];
}
// Anchor each axis at the last verified rate. Interpolate back to the
// nominal full-power endpoint instead of extrapolating a short floor run.
function response(u,point){
  if(!point)return u;
  const {power,value}=point,x=Math.abs(u);
  return Math.sign(u)*(x<=power?value*x/power:value+(1-value)*(x-power)/(1-power));
}
// input: forward, left, turn (-1 to 1) and float. Returns the speed the drivetrain gives the robot this tick, field frame.
// spec.driveScale: what is left of the forward and sideways speed on a robot whose own speeds were measured.
export function drive(r,{forward=0,left=0,turn=0,float=false}){
  const spec=r.spec,p=driveParams(spec),limits=axes(spec,p),tank=p.strafeMult===0,h=r.heading,c=Math.cos(h),s=Math.sin(h);if(tank)left=0;
  const now=[r.vel.x*c+r.vel.y*s,r.vel.y*c-r.vel.x*s,r.angVel];
  if(Math.abs(forward)+Math.abs(left)+Math.abs(turn)<LEAST_POWER&&now.every((v,i)=>Math.abs(v)<limits[i].still))forward=left=turn=0;
  if(tank){const a=clamp(forward-turn,-1,1),b=clamp(forward+turn,-1,1);forward=(a+b)/2;turn=(b-a)/2;}
  else if(spec.drivetrain!=='swerve'){const over=Math.max(1,Math.abs(forward)+Math.abs(left)+Math.abs(turn));forward/=over;left/=over;turn/=over;}
  const points=spec.driveScale?.points;
  if(points){
    forward=response(forward,points.forward);
    left=response(left,points.left);
    turn=response(turn,points.turn);
  }
  let want=[forward*p.maxSpeed*(spec.driveScale?.forward??1),left*p.maxSpeed*p.strafeMult*(spec.driveScale?.left??1),turn*p.maxTurn];
  // The wheels run at the matched speed after steering and normalizing
  // mixed commands. The steering actuators still turn at their own speed.
  if(spec.drivetrain==='swerve')want=steer(r,want,p.maxSpeed).map(v=>v*(spec.driveScale?.swerve??1));
  const [vx,vy,angVel]=now.map((v,i)=>axis(v,want[i],limits[i],float));
  const mid=h+between(r.angVel,angVel)*SIM_DT/2,mc=Math.cos(mid),ms=Math.sin(mid);
  return {x:vx*mc-vy*ms,y:vx*ms+vy*mc,angVel};
}
