'use strict';
const TAGS=require('../../../ui/field-camera-tags.js'),CODES=require('../../../ui/field-camera-36h11.js');
// Each sticker has an 8 by 8 tag. The surrounding white margin belongs to the atlas.
module.exports=function drawTag(ctx,id,x,y,cell,colors){
  const g=TAGS.cells(id,CODES);
  ctx.fillStyle=colors.black;
  ctx.fillRect(x,y,8*cell,8*cell);
  ctx.fillStyle=colors.white;
  for(let r=0;r<8;r++)for(let k=0;k<8;k++)if(g[(r+1)*10+k+1])ctx.fillRect(x+k*cell,y+r*cell,cell,cell);
};
