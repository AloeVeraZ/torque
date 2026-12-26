// Hives: which pieces lie in a cell, when their weight tips it, how it swings, and its points. Plain data in world.biobuzz.
import {SIM_DT} from './drive.js';
import {cell,pivotOf,tilt,START} from './field.js';

// What tips a hive, in pollens: 3 nectar with 3 pollen (7.96) or 8 pollen do, 7 pollen or 3 nectar with 2 pollen (6.96) do
// not (docs/SIMULATION.md). Pieces are shells of one thickness, so they weigh by their surface.
const LIMIT=7.5,weight=b=>(b.r/1.4)**2;
const LIES=12;                    // ticks a piece must be in a cell before its weight counts
const SWING=3.2;                  // seconds to swing over under 8 pollens, quicker under more. Nobody publishes it: est
const TIP_POINTS=20;              // manual table 10-2

const fresh=a=>({up:START[a],angle:tilt(START[a]),tipping:0,contents:[],tips:0,since:{},swing:null});
export function start(physics){
  const hives={red:fresh('red'),blue:fresh('blue')};if(physics==='2d')for(const h of Object.values(hives))delete h.angle;
  return {physics,hives,points:{red:0,blue:0}};
}
// shortcut: a flat world only shows its hives, they never tip; old tests load it, the app does not.
export const trayAngle=h=>h.angle??tilt(h.up);
export function swing(world){
  if(world.biobuzz.physics!=='3d')return;
  for(const [a,h] of Object.entries(world.biobuzz.hives)){const s=h.swing;if(!s)continue;
    s.t+=SIM_DT;const k=Math.min(1,s.t/s.of),from=tilt(h.up);h.angle=from*Math.cos(Math.PI*k);
    if(k===1){h.up=h.up==='south'?'north':'south';h.angle=tilt(h.up);h.swing=null;h.tips++;world.biobuzz.points[a]+=TIP_POINTS;}}
}
// The cell of this hive a piece is in, or null: its middle, turned into the level tray's frame.
export function cellOf(a,h,b){
  const [x,y,z]=pivotOf(a),angle=trayAngle(h),c=Math.cos(angle),s=Math.sin(angle),dy=b.pos.y-y,dz=b.z+b.r-z,along=dy*c+dz*s,up=dz*c-dy*s-cell.floor;
  return Math.abs(b.pos.x-x)<cell.half&&Math.abs(along)>cell.back&&Math.abs(along)<cell.end&&up>0&&up<cell.height?along<0?'south':'north':null;
}
// The two edges a piece flies between into the raised cell at a spot, [y,z] low then high, or null when none is there.
export function mouth(world,{x,y}){
  for(const [a,h] of Object.entries(world.biobuzz?.hives||{})){const [px,py,pz]=pivotOf(a),angle=trayAngle(h),c=Math.cos(angle),s=Math.sin(angle),way=h.up==='south'?-1:1;
    if(h.swing||Math.abs(x-px)>cell.half||Math.abs(y-py-way*(cell.back+cell.end)/2*c)>cell.end/2)continue;
    return [0,cell.height].map(up=>[py+way*cell.end*c-(cell.floor+up)*s,pz+way*cell.end*s+(cell.floor+up)*c]);}
  return null;
}
export function weigh(world){
  for(const [a,h] of Object.entries(world.biobuzz.hives)){
    const since={},contents=[];let load=0;
    for(const b of world.balls){if(b.state.kind==='held'||b.state.kind==='stock')continue;const at=cellOf(a,h,b);if(!at)continue;
      contents.push(b.id);since[b.id]=h.since[b.id]??world.tick;if(at===h.up&&world.tick-since[b.id]>=LIES)load+=weight(b);}
    h.contents=contents;h.since=since;
    if(!h.swing&&load>=LIMIT)h.swing={t:0,of:Math.min(SWING,SWING*8/load)};
  }
}
