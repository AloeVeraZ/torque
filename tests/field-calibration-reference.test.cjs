'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../ui/field-calibration-reference.js');
const S=require('../ui/field-camera-solve.js');
const Field=require('../ui/sim-field-camera.js');
const Tune=require('../ui/sim-tune.js');

const key='field-binding';
const known={x:60,y:72,heading:90};
const layout=S.layout({corners:[1,2,3,4],robot:{id:5}});
const cam=S.lookAt({position:[73,69,150],target:[72,72,0],f:880,width:1280,height:960});
const fixture=()=>Field.settings({
  source:{kind:'local',deviceId:'camera-physical'},
  camera:{source:'local:camera-physical',cam},
  setup:{fieldOk:true,robotSet:true},
  tags:{corners:{ids:[1,2,3,4],turns:[0,0,0,0]},robot:{id:5}},
});
const frames=[.1,.2,.35,.45].map(t=>({t,...known}));
const route={id:'route-a',version:'original'};
const wrap=degrees=>((degrees%360)+540)%360-180;
const run=[
  [0,60,72,90],[.2,60,72,90],[.4,60,72,90],
  [.6,59,75,140],[.8,56,82,-160],[1,52,84,-100],[1.2,48,84,-40],
  [1.4,48,84,20],[1.6,48,84,75],[1.8,48,84,90],[2,48,84,90],[2.2,48,84,90],
];
function recorded(rows=run){
  const fc=fixture();
  fc.knownPose=R.register(fc,key,known,frames,.5);
  fc.recording={at:new Date().toISOString(),route:route.id,seconds:rows.at(-1)[0],samples:[rows],reference:R.beginRecording(fc,key,route.version)};
  return fc;
}
test('camera reference requires fresh reads, independent known pose and a matching real optical source',()=>{
  const fc=fixture(),dets=layout.corners.map(tag=>({id:tag.id,corners:S.tagCorners(tag).map(p=>S.project(cam,p))}));
  assert.ok(R.aligned(S,cam,layout,dets.slice(0,2)));
  assert.equal(R.aligned(S,cam,layout,dets.slice(0,1)),false);
  assert.equal(R.aligned(S,cam,layout,dets.map(d=>({...d,corners:d.corners.map(([x,y])=>[x+45,y])}))),false);
  assert.throws(()=>R.register(fc,key,known,frames,1.8),/two aligned/);
  assert.throws(()=>R.register(fc,key,{...known,x:62.1},frames,.5),/disagree/);
  assert.throws(()=>R.register(fc,key,known,[...frames.slice(0,3),{t:.45,...known,y:73}],.5),/still/);
  assert.throws(()=>R.register({...fc,source:{kind:'sim'}},key,known,frames,.5),/real field camera/);
  fc.knownPose=R.register(fc,key,known,frames,.5);
  assert.equal(R.registered(fc,key),true);
  assert.equal(R.registered(fc,'new setup'),false);
  assert.equal(R.registered({...fc,source:{kind:'local',deviceId:'another camera'}},key),false);
});

test('supplies synchronized actual pose and signed forward/left displacement and unwraps a complete turn',()=>{
  const fc=Field.settings(Tune.sanitize({fieldCamera:recorded()}).fieldCamera);
  const evidence=R.endpoint(fc,key,route,2.1);
  assert.deepEqual(evidence.actual,{x:48,y:84,heading:90});
  assert.deepEqual(evidence.reference,{kind:'field-camera',dependency:key,knownPoseChecked:true,tracked:true,usedForFusion:false,synchronized:true});
  const move=R.travel(fc,key,.1,2.1);
  assert.ok(Math.abs(move.forwardIn-12)<1e-9);
  assert.ok(Math.abs(move.leftIn-12)<1e-9);
  assert.equal(move.turnDegrees,360);
  const mirror=run.map(([t,x,y,h])=>[t,120-x,y,wrap(180-h)]);
  const reversed=R.travel(recorded(mirror),key,.1,2.1);
  assert.ok(Math.abs(reversed.leftIn+12)<1e-9);
  assert.equal(reversed.turnDegrees,-360);
});

test('never extrapolates, crosses a missing interval or attaches an older route to a current endpoint',()=>{
  const fc=recorded();
  assert.equal(R.available(fc,key,route).seconds,2.2);
  assert.equal(R.available(fc,key,{...route,version:'edited'}),null);
  assert.equal(R.available(fc,'camera moved',route),null);
  assert.throws(()=>R.endpoint({...fc,recording:{...fc.recording,reference:null}},key,route,2),/Record this run/);
  assert.throws(()=>R.endpoint(fc,key,route,2.3),/covered/);
  assert.throws(()=>R.endpoint(fc,key,route,1.1),/visibly still/);
  const gaps=recorded(run.filter(([t])=>!(t>=.8&&t<=1.4)));
  assert.throws(()=>R.travel(gaps,key,.1,2.1),/lost the tag/);
});
