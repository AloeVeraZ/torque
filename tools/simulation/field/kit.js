// What every part of the 3D field shares: materials that reflect a bright hall, and one mesh a material.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
let hall=null;
// A sports hall drawn in code: dark floor, light walls, rows of lamps. Only the field's materials reflect it, so the robot's look stays.
function environment(){
  if(hall)return hall;
  const w=128,h=64,data=new Float32Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const up=y/(h-1)*2-1,lamp=up>.45&&up<.8&&x%16<9,v=lamp?5:up>0?.75+.35*up:.34+.2*(1+up),i=(y*w+x)*4;
    data[i]=v;data[i+1]=v*1.01;data[i+2]=v*1.03;data[i+3]=1;
  }
  hall=new THREE.DataTexture(data,w,h,THREE.RGBAFormat,THREE.FloatType);hall.mapping=THREE.EquirectangularReflectionMapping;
  hall.magFilter=hall.minFilter=THREE.LinearFilter;hall.colorSpace=THREE.LinearSRGBColorSpace;hall.needsUpdate=true;return hall;
}
// MeshStandardMaterial options, or `physical: true` for clear sheets with a clearcoat.
export function material({physical,...options}={}){
  const m=new (physical?THREE.MeshPhysicalMaterial:THREE.MeshStandardMaterial)({envMap:environment(),envMapIntensity:.55,...options});
  m.envMapRotation.set(Math.PI/2,0,0);return m; // the picture is y up, the field z up
}
// For cloth, foam and card, which reflect nothing you would notice: half the cost of the above for each dot of the screen.
export const matte=options=>new THREE.MeshLambertMaterial(options);
// The same with the sun's highlight, for moulded plastic.
export const satin=options=>new THREE.MeshPhongMaterial({specular:'#4a4a4a',shininess:40,...options});
// Collects geometry by material and adds one merged mesh for each: add(material, geometry, matrix?), then into(group, {cast, receive}).
export function batch(){
  const parts=new Map();
  return {
    add(mat,geometry,matrix){
      const g=geometry.index?geometry.toNonIndexed():geometry.clone();if(matrix)g.applyMatrix4(matrix);
      for(const name of Object.keys(g.attributes))if(!['position','normal','uv','color'].includes(name))g.deleteAttribute(name);
      if(!g.attributes.normal)g.computeVertexNormals();
      if(!g.attributes.uv)g.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
      if(!parts.has(mat))parts.set(mat,[]);parts.get(mat).push(g);
    },
    into(group,{cast=true,receive=true}={}){
      for(const [mat,list] of parts){const mesh=new THREE.Mesh(mergeGeometries(list),mat);mesh.castShadow=cast&&!mat.transparent;mesh.receiveShadow=receive&&(!mat.transparent||!!mat.isShadowMaterial);group.add(mesh);}
      parts.clear();return group;
    }
  };
}
// A texture painted on a canvas: paint(ctx, size).
export function painted(width,height,paint,{color=true}={}){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;paint(canvas.getContext('2d'),width,height);
  const t=new THREE.CanvasTexture(canvas);if(color)t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t;
}
