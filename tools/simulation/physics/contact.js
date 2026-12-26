// What touches what: the only file that uses Rapier. A world's solids are made at its first step, follow the world's plain
// fields, and are made again when its no-go zones change.
import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import ClipperLib from 'clipper-lib';
import {Earcut} from 'three/src/extras/Earcut.js';
import {SIM_DT,STEPS,wrap} from './drive.js';
import {trayAngle} from './hive.js';

export const GRAVITY=386.09;
const CLEARANCE=.5,EDGE=.03;      // the robot's underside above the tiles (est) and how round its edges are
const WALL=10,HIGH=100,FAR=1000;  // how thick an empty field's walls are, how high no-go zones, how far the floor goes on outside
const THIN=1;                     // a game's wall: pieces fly over it
// In: how far off a contact is seen. A robot about to hit something needs AHEAD, or it dips in. Else NEAR: the solver bounces
// a piece as soon as it sees the contact, so with more a ball turns back in front of a cell it would have flown into.
const AHEAD=3,NEAR=.1;
const SLIDE=.2;                   // friction of a robot along a wall (est)
// Pieces are hollow polyethylene balls, .08 in thick (est) at .034 lb per cubic inch, so they weigh by their surface. The
// solver gets HEAVIER times that: caught between a robot and a wall, a piece far lighter than the robot is pressed flat.
const HEAVIER=4,ballMass=r=>4*Math.PI*r*r*.08*.034*HEAVIER;
const BALL={bounce:.55,off:.25,friction:.5,rolling:26}; // est; bounce on the foam tiles, off everything else (thin sheet that gives); rolling: in/s² a ball loses on the tiles

const ROBOT=1,PIECE=2,OTHER=4,groups=(is,meets)=>is<<16|meets;
const ROUNDS=2;                   // solver rounds a tick

const live=new WeakMap();
export const init=()=>RAPIER.init();
export function dispose(world){live.get(world)?.solver.free();live.delete(world);}

// The robot as boxes in its own frame: the chassis and, unless it came from CAD, the intakes that stick out of it.
export function robotBoxes(spec){
  const x=spec.length/2,y=spec.width/2,top=spec.heightIn,out=[{x0:-x,x1:x,y0:-y,y1:y,top}];if(spec.deckBodyOnly)return out;
  for(const [edge,{reach,width,height}] of Object.entries(spec.deckIntakeBoxes||(spec.deckIntakeReach?{front:{reach:spec.deckIntakeReach,width:spec.width,height:top}}:{}))){
    if(!(reach>0))continue;const w=width/2;
    out.push({top:height,...{front:{x0:x,x1:x+reach,y0:-w,y1:w},back:{x0:-x-reach,x1:-x,y0:-w,y1:w},left:{x0:-w,x1:w,y0:y,y1:y+reach},right:{x0:-w,x1:w,y0:-y-reach,y1:-y}}[edge]});}
  return out;
}
const spin=spec=>spec.massLb*(spec.length**2+spec.width**2)/12; // how hard it is to turn, as in reference-drive.ts
const box=(x0,x1,y0,y1,z0,z1)=>RAPIER.ColliderDesc.cuboid((x1-x0)/2,(y1-y0)/2,(z1-z0)/2).setTranslation((x0+x1)/2,(y0+y1)/2,(z0+z1)/2);
const convex=points=>{const c=RAPIER.ColliderDesc.convexHull(new Float32Array(points));if(!c)throw Error('A solid of the field is flat.');return c;};
const turned=(angle,axis)=>({x:0,y:0,z:0,w:Math.cos(angle/2),[axis]:Math.sin(angle/2)});

// No-go zones as convex outlines. Those that touch become one first, and only one with a dent is cut, into triangles that
// share its corners: where two solids meet along a straight side, a robot sliding by would catch on the second.
function prisms(zones){
  const SCALE=1e4,{Clipper,ClipType,PolyType,PolyFillType}=ClipperLib,clip=new Clipper(),paths=[];
  const path=z=>{const p=[];for(let i=0;i<z.length;i+=2)p.push({X:Math.round(z[i]*SCALE),Y:Math.round(z[i+1]*SCALE)});return Clipper.Orientation(p)?p:p.reverse();};
  clip.AddPaths(zones.map(path),PolyType.ptSubject,true);clip.Execute(ClipType.ctUnion,paths,PolyFillType.pftNonZero,PolyFillType.pftNonZero);
  // shortcut: zones that close a ring stay as they were drawn, seams and all; cut the hole out if anyone drives inside one.
  return (paths.every(p=>Clipper.Orientation(p))?paths:zones.map(path)).flatMap(p=>{
    const flat=p.flatMap(q=>[q.X/SCALE,q.Y/SCALE]);
    if(p.every((a,i)=>{const b=p[(i+1)%p.length],c=p[(i+2)%p.length];return (b.X-a.X)*(c.Y-b.Y)>=(b.Y-a.Y)*(c.X-b.X);}))return [flat];
    const at=Earcut.triangulate(flat),out=[];for(let i=0;i<at.length;i+=3)out.push(at.slice(i,i+3).flatMap(k=>flat.slice(2*k,2*k+2)));return out;});
}

// shapes: {wall: how high, solids:[[x,y,z, x,y,z ...]], trays:[{alliance,pivot:[x,y,z],hulls:[[x,y,z ...]]}]}. Each list of points is one
// convex solid, forPieces and forRobot only for those: a robot pressed on a flower's thin rings would be pushed up, not back,
// so it meets a plain post of the same outline. A tray's are in its own frame, level, and it turns about x by the angle of its hive.
function build(world,{wall=0,solids=[],forPieces=[],forRobot=[],trays=[]}={}){
  const solver=new RAPIER.World({x:0,y:0,z:-GRAVITY}),p=solver.integrationParameters,{halfX:X,halfY:Y}=world.bounds,r=world.robots[0],{spec}=r;
  // In inches: how deep solids may overlap.
  // The stiffer contacts (30 is Rapier's own) and small steps keep a piece round while a robot presses on it.
  p.lengthUnit=39.37;p.normalizedAllowedLinearError=.01/39.37;p.contact_natural_frequency=120;
  p.dt=SIM_DT/ROUNDS;p.numSolverIterations=STEPS/ROUNDS;
  const fixed=c=>solver.createCollider(c.setFriction(BALL.friction).setRestitution(BALL.off)),T=wall?THIN:WALL;
  fixed(box(-FAR,FAR,-FAR,FAR,-WALL,0)).setRestitution(BALL.bounce);
  for(const [x0,x1,y0,y1] of [[-X-T,-X,-Y-T,Y+T],[X,X+T,-Y-T,Y+T],[-X,X,-Y-T,-Y],[-X,X,Y,Y+T]])fixed(box(x0,x1,y0,y1,0,wall||HIGH));
  for(const p of prisms(world.deckPolygons)){const points=[];for(let i=0;i<p.length;i+=2)points.push(p[i],p[i+1],0,p[i],p[i+1],HIGH);fixed(convex(points));}
  for(const s of solids)fixed(convex(s));
  for(const s of forPieces)fixed(convex(s)).setCollisionGroups(groups(OTHER,PIECE));
  for(const s of forRobot)fixed(convex(s)).setCollisionGroups(groups(OTHER,ROBOT));
  const hives=trays.map(({alliance,pivot,hulls})=>{const angle=trayAngle(world.biobuzz.hives[alliance]),body=solver.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(...pivot).setRotation(turned(angle,'x')));
    for(const h of hulls)solver.createCollider(convex(h).setFriction(BALL.friction).setRestitution(BALL.off),body);return {alliance,body,angle};});
  // It slides on the tiles at one height and only turns about z. The drivetrain sets its speed, so it weighs what it does in a push.
  const robot=solver.createRigidBody(RAPIER.RigidBodyDesc.dynamic().enabledTranslations(true,true,false).enabledRotations(false,false,true).setCanSleep(false)
    .setAdditionalMassProperties(spec.massLb,{x:0,y:0,z:0},{x:1,y:1,z:spin(spec)},turned(0,'z')));
  for(const b of robotBoxes(spec))solver.createCollider(RAPIER.ColliderDesc.roundCuboid((b.x1-b.x0)/2-EDGE,(b.y1-b.y0)/2-EDGE,(b.top-CLEARANCE)/2-EDGE,EDGE)
    .setTranslation((b.x0+b.x1)/2,(b.y0+b.y1)/2,(b.top+CLEARANCE)/2).setDensity(0).setFriction(SLIDE).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min).setCollisionGroups(groups(ROBOT,0xffff)),robot);
  const made={solver,robot,hives,balls:new Map(),polygons:world.deckPolygons};live.set(world,made);return made;
}

const vector=(x,y,z)=>({x,y,z}),same=(a,b)=>!!a&&a.every((v,i)=>v===b[i]);
// A body is moved only where the plain fields no longer say what was last written there.
const loose=b=>['ground','flight','element'].includes(b.state?.kind);
function follow(made,world){
  const seen=new Set();
  for(const b of world.balls){if(!loose(b))continue;seen.add(b.id);let e=made.balls.get(b.id);
    if(!e){const body=made.solver.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true));
      made.solver.createCollider(RAPIER.ColliderDesc.ball(b.r).setCollisionGroups(groups(PIECE,0xffff)).setMass(ballMass(b.r)).setFriction(BALL.friction).setRestitution(BALL.off).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max),body);
      made.balls.set(b.id,e={body});}
    const at=[b.pos.x,b.pos.y,b.z],go=[b.vel.x,b.vel.y,b.vz];
    if(!same(e.at,at))e.body.setTranslation(vector(at[0],at[1],at[2]+b.r),true);
    if(!same(e.go,go))e.body.setLinvel(vector(...go),true);
    // On the tiles a ball rolls to a stop.
    const v=Math.hypot(go[0],go[1]);if(v&&b.z<.1&&Math.abs(b.vz)<1){const k=Math.max(0,1-BALL.rolling*SIM_DT/v),w=e.body.angvel();e.body.setLinvel(vector(go[0]*k,go[1]*k,go[2]),true);e.body.setAngvel(vector(w.x*k,w.y*k,w.z*k),true);}}
  for(const [id,e] of made.balls)if(!seen.has(id)){made.solver.removeRigidBody(e.body);made.balls.delete(id);}
}

// Whether the robot is moving and something that cannot give way is within its next few ticks.
function closing(made,r){
  const v=Math.hypot(r.vel.x,r.vel.y);if(v<10)return false;const reach=Math.max(0,...robotBoxes(r.spec).flatMap(b=>[b.x1-r.spec.length/2,b.y1-r.spec.width/2,-b.x0-r.spec.length/2,-b.y0-r.spec.width/2]))+AHEAD+v*SIM_DT,h=r.spec.heightIn/2;
  let hit=false;made.solver.intersectionsWithShape({x:r.pos.x,y:r.pos.y,z:h+CLEARANCE},turned(r.heading,'z'),new RAPIER.Cuboid(r.spec.length/2+reach,r.spec.width/2+reach,h),()=>!(hit=true),RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);return hit;
}
// One tick. go: the speed the drivetrain gives the robot; what it runs into takes the rest.
export function advance(world,go,shapes){
  let made=live.get(world);if(made?.polygons!==world.deckPolygons){dispose(world);made=build(world,shapes);}
  const r=world.robots[0],at=[r.pos.x,r.pos.y,r.heading];
  if(!same(made.at,at)){made.robot.setTranslation(vector(at[0],at[1],0),true);made.robot.setRotation(turned(at[2],'z'),true);}
  made.robot.setLinvel(vector(r.vel.x,r.vel.y,0),true);made.robot.setAngvel(vector(0,0,r.angVel),true);
  const push=r.spec.massLb/SIM_DT;made.robot.resetForces(true);made.robot.resetTorques(true);
  made.robot.addForce(vector((go.x-r.vel.x)*push,(go.y-r.vel.y)*push,0),true);made.robot.addTorque(vector(0,0,(go.angVel-r.angVel)*spin(r.spec)/SIM_DT),true);
  follow(made,world);made.solver.integrationParameters.normalizedPredictionDistance=(closing(made,r)?AHEAD:NEAR)/39.37;
  for(let i=1;i<=ROUNDS;i++){
    // A tray turns evenly over the rounds; all of it in the first would throw its pieces.
    for(const h of made.hives){const angle=trayAngle(world.biobuzz.hives[h.alliance]);if(h.angle===angle)continue; // turning it, even by nothing, wakes its pieces
      h.angle+=(angle-h.angle)/(ROUNDS-i+1);h.body.setNextKinematicRotation(turned(h.angle,'x'));}
    made.solver.step();
  }
  const p=made.robot.translation(),v=made.robot.linvel(),q=made.robot.rotation();
  r.pos={x:p.x,y:p.y};r.vel={x:v.x,y:v.y};r.heading=wrap(2*Math.atan2(q.z,q.w));r.angVel=made.robot.angvel().z;made.at=[r.pos.x,r.pos.y,r.heading];
  for(const b of world.balls){const e=made.balls.get(b.id);if(!e)continue;const p=e.body.translation(),v=e.body.linvel();
    b.pos={x:p.x,y:p.y};b.z=p.z-b.r;b.vel={x:v.x,y:v.y};b.vz=v.z;e.at=[p.x,p.y,b.z];e.go=[v.x,v.y,v.z];}
}
