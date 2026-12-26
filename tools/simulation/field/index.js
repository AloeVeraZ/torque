// Torque's own 3D field: inches, z up, centred on the field. ui/sim-field-art.js and ui/sim-3d.js call these.
// Every part is modelled from the numbers in ui/field-biobuzz.js, in that file's coordinates (origin at the field's corner).
import * as THREE from 'three';
import FIELD from '../../../ui/field-biobuzz.js';
import {buildGround} from './ground.js';
import {buildHive} from './hive.js';
import {buildFlowers} from './flower.js';
import {buildPieces} from './pieces.js';
const centred=parts=>{const group=new THREE.Group(),inner=new THREE.Group();inner.position.set(-FIELD.SIZE/2,-FIELD.SIZE/2,0);inner.add(...parts);group.add(inner);return group;};
export function buildBiobuzzField(){
  const hive=buildHive();return {group:centred([buildGround().group,hive.group,buildFlowers().group]),trays:hive.trays};
}
export function updateBiobuzzField(handles,world){for(const a of ['red','blue'])handles.trays[a].rotation.x=hiveTiltAngle(world,a);}
export function buildBiobuzzElements(){const pieces=buildPieces();return {group:centred([pieces.group]),pieces};}
export function updateBiobuzzElements(elements,world){elements.pieces.update(world);}
// Radians about +x: the south cell up is -30 degrees, the north cell up +30. The physics gives the angle once it runs; before that,
// and in flat physics, `tipping` counts down what is left of a tip (60 degrees is 4) while `up` still names the old side.
export function hiveTiltAngle(world,alliance){
  const h=world?.biobuzz?.hives?.[alliance];if(!h)return FIELD.tilt(FIELD.hive.start[alliance]);
  return Number.isFinite(h.angle)?h.angle:FIELD.tilt(h.up)*(h.tipping>0?h.tipping/2-1:1);
}
// ui/simulation.js checks for this name before it asks for the 2D field; nothing is drawn here.
export function drawDsimField(){}
