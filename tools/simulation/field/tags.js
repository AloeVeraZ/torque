// The four AprilTag cluster stickers under the HIVE's cells. The codes are the official 36h11 table (BSD, notice in
// ui/field-camera-36h11.js). cells(id) is the tag as printed: row 0 at the top, column 0 on the left, 1 = white.
import * as THREE from 'three';
import FIELD from '../../../ui/field-biobuzz.js';
import CODES from '../../../ui/field-camera-36h11.js';
import TAGS from '../../../ui/field-camera-tags.js';
import {material,painted} from './kit.js';
const {size,sticker,holes,clusters,colors,offsets}=FIELD.tags,{width:W,height:H,band}=sticker;
const PPI=96,GAP=.25,ROW=H+GAP,TALL=ROW*clusters.length; // a cell is a whole 39 dots; white between the stickers, so far away none bleeds into the next
const NOTCH=.3,SKIN=.012;                                // est, M Fig 9-15: the notch clears the 0.5 hole; SKIN keeps front and back apart
const left=c=>c.tags.slice().sort((a,b)=>c.top*(b.x-a.x)); // as read from below: with the top of the tag away from you, +x is on the left on the north side
function atlas(){
  return painted(W*PPI,TALL*PPI,(ctx,w,h)=>{
    ctx.fillStyle=colors.white;ctx.fillRect(0,0,w,h);ctx.textAlign='center';ctx.textBaseline='middle';
    clusters.forEach((c,row)=>{
      const y0=row*ROW,mid=y0+sticker.aboveCenter,cell=size/8*PPI,text=(s,x,y,px)=>{ctx.fillStyle=colors.black;ctx.font=`bold ${px*PPI}px Arial, sans-serif`;ctx.fillText(s,x*PPI,y*PPI);};
      ctx.fillStyle=colors[c.alliance];ctx.fillRect(0,(y0+H-band)*PPI,w,band*PPI);
      left(c).forEach(({id},i)=>{
        const g=TAGS.cells(id,CODES),x0=(W/2+offsets[i]-size/2)*PPI,z0=(mid-size/2)*PPI;
        ctx.fillStyle=colors.black;ctx.fillRect(x0,z0,size*PPI,size*PPI);ctx.fillStyle=colors.white;
        for(let r=0;r<8;r++)for(let k=0;k<8;k++)if(g[(r+1)*10+k+1])ctx.fillRect(x0+k*cell,z0+r*cell,cell,cell);
        text('ID: '+id,W/2+offsets[i],y0+H-band/2,.13);
      });
      // Between the first two tags on 30 and 38, the last two on 34 and 42 (ART).
      const at=W/2+([30,38].includes(left(c)[0].id)?-1:1)*(offsets[2]+offsets[3])/2,side=c.side==='north'?'SCORING':'AUDIENCE';
      text(`${c.alliance.toUpperCase()} ${side}`,at,y0+H-band*.68,.13);text('Tag family: 36h11',at,y0+H-band*.32,.13);
    });
  });
}
function outline(){
  const s=new THREE.Shape(),r=sticker.radius,x=W/2,y0=-sticker.belowCenter,y1=sticker.aboveCenter,n=NOTCH;
  s.moveTo(-x+r,y0);for(const h of [-holes.x,holes.x]){s.lineTo(h-n,y0);s.absarc(h,y0,n,Math.PI,0,true);}
  s.lineTo(x-r,y0);s.absarc(x-r,y0+r,r,-Math.PI/2,0);s.lineTo(x,y1-r);s.absarc(x-r,y1-r,r,0,Math.PI/2);
  s.lineTo(-x+r,y1);s.absarc(-x+r,y1-r,r,Math.PI/2,Math.PI);s.lineTo(-x,y0+r);s.absarc(-x+r,y0+r,r,Math.PI,Math.PI*1.5);return s;
}
let texture=null;
export const tagMaterial=()=>material({color:'#b4b4b4',map:texture??=atlas(),roughness:.55});
// Both faces of one alliance's two stickers as [geometry, matrix], in the tray's level frame, `below` under the inner floor.
export function tagStickers(alliance,below){
  return clusters.flatMap((c,row)=>{
    if(c.alliance!==alliance)return [];
    const front=new THREE.ShapeGeometry(outline(),6),back=front.clone(),p=front.attributes.position,uv=front.attributes.uv;
    for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)/W+.5,1-(row*ROW+sticker.aboveCenter-p.getY(i))/TALL);
    for(let i=0;i<p.count;i++)back.attributes.uv.setXY(i,.5,1-(row*ROW+sticker.aboveCenter)/TALL); // the white between the middle two tags
    const z=FIELD.hive.tray.floor+FIELD.tags.h-below,y=c.tags[0].y,t=c.top,V=THREE.Vector3;
    const face=(right,normal,at)=>new THREE.Matrix4().makeBasis(new V(right,0,0),new V(0,t,0),new V(0,0,normal)).setPosition(0,y,at);
    return [[front,face(-t,-1,z-SKIN)],[back,face(t,1,z)]]; // turned, never mirrored: right x up = outwards
  });
}
