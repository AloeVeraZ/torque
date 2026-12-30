// Torque's own physics for Simulate: what src/sim-engine.cjs calls. Inches from the field's middle, x right, y away from
// the audience, z up; radians counterclockwise; seconds. A world is plain data and its fields are the truth: anyone may
// write a robot's or a piece's place and speed between ticks. contact.js keeps the solid bodies that follow them.
import {init,advance,dispose,robotBoxes} from './contact.js';
import {SIM_DT,driveParams,drive,between,wrap,podLayout} from './drive.js';
import {biobuzz,decode} from './field.js';
import {start,swing,weigh} from './hive.js';
import {takeIn,settle,BLADE} from './pieces.js';
import {shoot} from './shoot.js';
export {leadShot} from './shoot.js';

export {init,dispose,SIM_DT,driveParams,BLADE};
// How far the robot reaches from its middle, intakes included.
export function footprintExtents(spec){const b=robotBoxes(spec);return {front:Math.max(...b.map(b=>b.x1)),rear:Math.max(...b.map(b=>-b.x0)),half:Math.max(...b.flatMap(b=>[b.y1,-b.y0]))};}

// What a game adds, described in field.js: `shapes` are its solids for contact.js, `pieces` where they start. An open world has no
// walls and no solids at all, for measuring how a robot drives.
const EMPTY={shapes:undefined,field:({bounds})=>({bounds,zones:[],structures:[],flowers:[],trays:{},goals:[]})};
const GAMES={empty:EMPTY,biobuzz,decode};
const gameOf=name=>{if(!Object.hasOwn(GAMES,name))throw Error('The simulator has no field named '+name+'.');return GAMES[name];};
export const field=(game,options)=>gameOf(game).field(options);

// bounds: {halfX,halfY} inside the walls of an empty field; the games know their own. The robot starts with four pollen.
export function createWorld({game,alliance,spec,physics='3d',bounds,elements=true}){
  const g=game==='open'?null:gameOf(game),balls=elements&&g?.pieces?.(alliance)||[];
  return {game,bounds:g?.bounds??bounds,time:0,tick:0,deckPolygons:[],balls,...(game==='biobuzz'?{biobuzz:start(physics)}:{}),
    robots:[{id:0,spec,pos:{x:0,y:0},heading:0,vel:{x:0,y:0},angVel:0,z:0,hopper:balls.filter(b=>b.state.kind==='held').map(b=>b.color),turretHeading:0,moduleAngles:Array(spec.drivetrain==='swerve'?podLayout(spec).length:4).fill(0)}]};
}
// A robot set down into a wall slides straight out: left to the solver, the wall would also turn it, and a fixed shooter would miss.
function place(r,{halfX,halfY}){const c=Math.cos(r.heading),s=Math.sin(r.heading),at=robotBoxes(r.spec).flatMap(b=>[b.x0,b.x1].flatMap(x=>[b.y0,b.y1].map(y=>[x*c-y*s,x*s+y*c])));
  const inside=(v,half,k)=>{const lo=-half-Math.min(...at.map(p=>p[k])),hi=half-Math.max(...at.map(p=>p[k]));return lo>hi?v:Math.max(lo,Math.min(hi,v));};
  r.pos={x:inside(r.pos.x,halfX,0),y:inside(r.pos.y,halfY,1)};}
// input: forward, left, turn (-1 to 1), float, intake, fire, and target {x,y}, where shooters aim.
export function step(world,input){
  const r=world.robots[0],go=drive(r,input);
  if(world.game==='open'){r.pos={x:r.pos.x+between(r.vel.x,go.x)*SIM_DT,y:r.pos.y+between(r.vel.y,go.y)*SIM_DT};r.vel={x:go.x,y:go.y};r.heading=wrap(r.heading+between(r.angVel,go.angVel)*SIM_DT);r.angVel=go.angVel;}
  else{
    if(!world.tick)place(r,world.bounds);
    takeIn(world,!!input.intake);shoot(world,input);if(world.biobuzz)swing(world);
    advance(world,go,GAMES[world.game].shapes);
    settle(world);if(world.biobuzz)weigh(world);
  }
  world.tick++;world.time=world.tick*SIM_DT;
}
