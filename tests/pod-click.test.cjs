'use strict';
// A pod is placed by a click anywhere on its assembly: the arm, the bracket, a spring or the wheel itself all mean that pod,
// and its place is the pod wheel's centre (DeckDiscovery.podFor).
const test=require('node:test'),assert=require('node:assert/strict');
const D=require('../ui/sim-discovery.js');
// Two pod assemblies of three parts each (wheel, arm, bracket) and a chassis of four parts, as a parts tree.
const nodes=[{name:'Robot',parent:-1},{name:'Chassis',parent:0},{name:'3110-0001-0002 X pod',parent:0},{name:'Odometry Pod Y',parent:0},{name:'Bracket',parent:2}];
const under={0:[0,1,2,3,4,5,6,7,8,9],1:[6,7,8,9],2:[0,1,2],3:[3,4,5],4:[2]};
const ctx={leaves:10,parts:{nodes,leavesUnder:n=>under[nodes.indexOf(n)]},tree:{leaf:[2,2,4,3,3,3,1,1,1,1]}};
const pods=[{center:[4,0,1],leaves:[0],name:'X wheel'},{center:[-3,2,1],leaves:[3],name:'Y wheel'}];

test('the wheel itself is its pod',()=>{assert.equal(D.podFor(ctx,0,null,pods).name,'X wheel');assert.equal(D.podFor(ctx,3,null,pods).name,'Y wheel');});
test('the arm or the bracket of a pod assembly is that pod',()=>{assert.equal(D.podFor(ctx,1,null,pods).name,'X wheel');assert.equal(D.podFor(ctx,2,null,pods).name,'X wheel','a bracket in its own sub-assembly');assert.equal(D.podFor(ctx,5,null,pods).name,'Y wheel');});
test('a part of the chassis is a pod only when the click lands right beside one',()=>{assert.equal(D.podFor(ctx,7,[20,0,0],pods),null);assert.equal(D.podFor(ctx,7,[4.5,.5,1],pods).name,'X wheel');});
test('no pods, no answer',()=>{assert.equal(D.podFor(ctx,0,null,[]),null);});
