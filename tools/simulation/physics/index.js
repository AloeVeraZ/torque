// Torque's own physics for Simulate: what src/sim-engine.cjs calls. Inches from the field's middle, x right, y away from
// the audience, z up; radians counterclockwise; seconds. A world is plain data and its fields are the truth: anyone may
// write a robot's or a piece's place and speed between ticks. contact.js keeps the solid bodies that follow them.
import {init,advance,dispose,robotBoxes} from './contact.js';
import {SIM_DT,driveParams,drive,between,wrap} from './drive.js';

export {init,dispose,SIM_DT,driveParams};
// How far the robot reaches from its middle, intakes included.
export function footprintExtents(spec){const b=robotBoxes(spec);return {front:Math.max(...b.map(b=>b.x1)),rear:Math.max(...b.map(b=>-b.x0)),half:Math.max(...b.flatMap(b=>[b.y1,-b.y0]))};}

// What a game adds: field.js describes biobuzz and decode, `shapes` are its solids for contact.js. An open world has no
// walls and no solids at all, for measuring how a robot drives.
const EMPTY={shapes:undefined,field:({bounds})=>({bounds,zones:[],structures:[],flowers:[],trays:{},goals:[]})};
const GAMES={empty:EMPTY};
const gameOf=name=>{if(!Object.hasOwn(GAMES,name))throw Error('The simulator has no field named '+name+' yet.');return GAMES[name];};
export const field=(game,options)=>gameOf(game).field(options);

// bounds: {halfX,halfY} inside the walls.
export function createWorld({game,spec,bounds}){
  if(game!=='open')gameOf(game);
  return {game,bounds,time:0,tick:0,deckPolygons:[],balls:[],
    robots:[{id:0,spec,pos:{x:0,y:0},heading:0,vel:{x:0,y:0},angVel:0,z:0,hopper:[],turretHeading:0,moduleAngles:[0,0,0,0]}]};
}
export function step(world,input){
  const r=world.robots[0],go=drive(r,input);
  if(world.game==='open'){r.pos={x:r.pos.x+between(r.vel.x,go.x)*SIM_DT,y:r.pos.y+between(r.vel.y,go.y)*SIM_DT};r.vel={x:go.x,y:go.y};r.heading=wrap(r.heading+between(r.angVel,go.angVel)*SIM_DT);r.angVel=go.angVel;}
  else advance(world,go,gameOf(world.game).shapes);
  world.tick++;world.time=world.tick*SIM_DT;
}
