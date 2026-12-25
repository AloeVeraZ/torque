// Torque's own 3D field: inches, Z up, centred on the field. ui/sim-field-art.js and ui/sim-3d.js call these.
import * as THREE from 'three';
export function buildBiobuzzField(quality){return {group:new THREE.Group()};}
export function updateBiobuzzField(handles,world){}
export function buildBiobuzzElements(kind){return {group:new THREE.Group()};}
export function updateBiobuzzElements(elements,world){}
// Radians about +x: the south cell up is negative, the north cell up positive.
export function hiveTiltAngle(world,alliance){return world?.biobuzz?.hives?.[alliance]?.up==='south'?-Math.PI/6:Math.PI/6;}
// ui/simulation.js checks for this name before it asks for the 2D field; nothing is drawn here.
export function drawDsimField(){}
