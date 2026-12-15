'use strict';
// Calibrate → Field camera geometry (ui/field-camera-solve.js): the camera found from the four corner tags, and the robot
// found from its tag, on synthetic pictures made with the same camera model plus 0.3 px noise. The first half keeps the
// older checks on 6 in tags laid on the floor (ids 30–33, robot 34); the second half is the team's real set-up: 64 mm tags in
// corner pieces on the wall tops, ids not known until the team says which tag is at red's left. The last part finds the roles
// with none known (any of tags 0 to 4 on the robot, the corners in any order, game tags, the robot out of view), recovers the
// robot's centre from its tag's Left and Forward, and tells red's side from blue's by the picture's colour.
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../ui/field-camera-solve.js');

function rng(seed){let a=seed>>>0;const u=()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};
  return ()=>{const a1=Math.max(u(),1e-12),a2=u();return Math.sqrt(-2*Math.log(a1))*Math.cos(2*Math.PI*a2);};}
const W=1280,H=720,NOISE=.3;
// A detection the way a real detector would give it: dropped when any corner falls outside the picture, or (minPx) when the
// tag is too small for the reader.
function detectIn(cam,pose,id,g,{minPx=0}={}){
  const w=cam.width||W,h=cam.height||H,c=S.tagCorners(pose).map(X=>S.project(cam,X));
  if(c.some(p=>!p||p[0]<0||p[1]<0||p[0]>w||p[1]>h))return null;
  if(minPx&&S.tagPx(c)<minPx)return null;
  const corners=c.map(p=>[p[0]+NOISE*g(),p[1]+NOISE*g()]);
  return {id,corners,center:[corners.reduce((s,p)=>s+p[0],0)/4,corners.reduce((s,p)=>s+p[1],0)/4]};
}
const detect=(cam,pose,id,g)=>detectIn(cam,pose,id,g);
function frames(cam,lay,robot,g,n=12,skip=[],opts){
  return [...Array(n)].map(()=>{
    const out=lay.corners.filter(c=>!skip.includes(c.id)).map(c=>detectIn(cam,c,c.id,g,opts));
    if(robot)out.push(detectIn(cam,S.tagFromRobot(robot,lay.robot),lay.robot.id,g,opts));
    return out.filter(Boolean);
  });
}
// The older layout: 6 in tags flat on the floor 6 in from both walls.
const OLD=(size=6)=>[[6,6],[138,6],[138,138],[6,138]].map(([x,y],i)=>({id:30+i,x,y,z:0,yaw:0,size}));
const LAY=S.layout({corners:OLD(),robot:{id:34,size:6,height:14,dx:-2,dy:1.5,yaw:90}});
const CAMS={
  a:S.lookAt({position:[72,72,120],target:[72,72,0],f:600,width:W,height:H}),
  b:S.lookAt({position:[72,-60,90],target:[72,50,0],f:850,width:W,height:H}),
  c:S.lookAt({position:[72,-60,90],target:[72,50,0],f:1000,width:W,height:H,k1:-.25,k2:.05}),
};
const allInFrame=cam=>LAY.corners.every(c=>S.tagCorners(c).every(X=>{const p=S.project(cam,X);return p&&p[0]>=0&&p[1]>=0&&p[0]<=W&&p[1]<=H;}));
const wrap=d=>((d%360)+540)%360-180;

// Robot poses at many points over the field; returns the worst errors. One frame's heading on a 6 in tag
// 20–30 px across has about 0.4° of noise, so the 1° check averages five frames (a sixth of a second
// of a still robot); the one-frame worst is printed alongside.
function sweep(truth,found,g,{perPoint=1,lay=LAY,step=15,headings=[0,37,-120]}={}){
  let worst={xy:0,heading:0,n:0};
  for(let x=12;x<=132;x+=step)for(let y=12;y<=132;y+=step)for(const heading of headings){
    const pose={x,y,heading},tag=S.tagFromRobot(pose,lay.robot);
    const dets=[...Array(perPoint)].map(()=>detect(truth,tag,lay.robot.id,g)).filter(Boolean);
    if(dets.length<perPoint)continue;
    const det={id:lay.robot.id,corners:[0,1,2,3].map(i=>[0,1].map(k=>dets.reduce((s,d)=>s+d.corners[i][k],0)/dets.length))};
    const r=S.robotPose(det,found,lay);
    worst.xy=Math.max(worst.xy,Math.hypot(r.x-x,r.y-y));worst.heading=Math.max(worst.heading,Math.abs(wrap(r.heading-heading)));worst.n++;
  }
  return worst;
}

test('layout with corner objects: the older 6 in floor tags still place where they say',()=>{
  const L=S.layout({corners:OLD()});
  assert.deepEqual(L.field,{w:144,h:144});
  assert.deepEqual(L.corners.map(c=>[c.id,c.x,c.y,c.z,c.size]),[[30,6,6,0,6],[31,138,6,0,6],[32,138,138,0,6],[33,6,138,0,6]]);
});

test('corner order follows the printed tag: counter-clockwise on the floor, clockwise on the picture',()=>{
  const c=S.tagCorners({x:10,y:20,z:0,yaw:0,size:6});
  assert.deepEqual(c[0],[7,17,0]);assert.deepEqual(c[2],[13,23,0]);
  const area=p=>p.reduce((s,a,i)=>{const b=p[(i+1)%4];return s+a[0]*b[1]-b[0]*a[1];},0)/2;
  assert.ok(area(c)>0,'counter-clockwise in field x,y');
  const uv=c.map(X=>S.project(CAMS.a,X));
  assert.ok(area(uv)<0,'clockwise in u,v with v down');
  assert.ok(uv[0][1]>uv[3][1],'corner 0 lower on the picture than corner 3');
});

test('robot tag yaw: heading 0 with yaw 0 puts the tag\'s printed up along +X',()=>{
  const r={size:6,height:10,dx:0,dy:0,yaw:0},tag=S.tagFromRobot({x:50,y:50,heading:0},r),c=S.tagCorners(tag);
  const up=[c[3][0]-c[0][0],c[3][1]-c[0][1]];
  assert.ok(up[0]>5.9&&Math.abs(up[1])<1e-9);
  const back=S.robotFromTag(tag,r);assert.ok(Math.abs(back.heading)<1e-9);
  const r2={size:6,height:10,dx:3,dy:-2,yaw:90},p={x:40,y:70,heading:30},b2=S.robotFromTag(S.tagFromRobot(p,r2),r2);
  assert.ok(Math.abs(b2.x-40)<1e-9&&Math.abs(b2.y-70)<1e-9&&Math.abs(b2.heading-30)<1e-9);
});

test('project, ray and onPlane agree, distortion included',()=>{
  for(const cam of Object.values(CAMS))for(const X of [[10,10,0],[100,40,12],[70,130,0]]){
    const uv=S.project(cam,X),p=S.onPlane(cam,uv,X[2]);
    assert.ok(Math.hypot(p[0]-X[0],p[1]-X[1])<1e-6);
  }
  assert.equal(S.project(CAMS.a,[72,72,130]),null,'behind the camera');
  const d=S.describe(CAMS.b);
  assert.ok(Math.abs(d.position[1]+60)<1e-9&&Math.abs(d.position[2]-90)<1e-9);
  assert.ok(Math.abs(d.headingDeg-90)<1e-6,'points along +Y');
  assert.ok(Math.abs(d.aim[1]-50)<1e-6);
  assert.ok(S.describe(CAMS.a).tiltDeg<1e-6);
});

test('every test camera sees all four floor tags',()=>{for(const [k,cam] of Object.entries(CAMS))assert.ok(allInFrame(cam),k);});

for(const key of ['b','c']){
  test(`camera (${key}): floor tags alone find the camera and the robot within 0.5 in and 1°`,t=>{
    const g=rng(key==='b'?11:12),truth=CAMS[key];
    const r=S.calibrate(frames(truth,LAY,null,g),LAY,{width:W,height:H});
    assert.ok(r.ok,r.problems.join(' '));
    const C=r.camera;
    t.diagnostic(`f ${C.f.toFixed(1)} (true ${truth.f}), k1 ${C.k1.toFixed(3)}, k2 ${C.k2.toFixed(3)}, position ${C.position.map(x=>x.toFixed(2)).join(', ')}, rms ${r.rmsPx.toFixed(3)} px, floor ${r.fieldErrIn.toFixed(3)} in, σ pose ${C.sigma.poseIn.toFixed(3)} in`);
    assert.ok(Math.abs(C.f/truth.f-1)<.03);
    assert.ok(Math.hypot(...C.position.map((x,i)=>x-truth.position[i]))<3);
    const one=sweep(truth,C,g),w=sweep(truth,C,g,{perPoint:5});
    t.diagnostic(`robot over ${w.n} poses: worst ${w.xy.toFixed(3)} in, ${w.heading.toFixed(3)}° (5 frames); one frame ${one.xy.toFixed(3)} in, ${one.heading.toFixed(3)}°`);
    assert.ok(w.n>100);
    assert.ok(w.xy<.5,`position ${w.xy}`);
    assert.ok(w.heading<1,`heading ${w.heading}`);
  });
}

test('camera (a), straight down: floor tags alone give ok:false and say what to do',()=>{
  const g=rng(21),r=S.calibrate(frames(CAMS.a,LAY,null,g),LAY,{width:W,height:H});
  assert.equal(r.ok,false);
  assert.ok(r.problems.some(p=>/straight down/.test(p)&&/robot/.test(p)&&/height/.test(p)),r.problems.join(' '));
});

test('camera (a), straight down: the robot tag in view pins the height',t=>{
  const g=rng(22),truth=CAMS.a;
  const r=S.calibrate(frames(truth,LAY,{x:50,y:80,heading:20},g,40),LAY,{width:W,height:H});
  assert.ok(r.ok,r.problems.join(' '));
  t.diagnostic(`height ${r.camera.position[2].toFixed(2)} in (true 120), f ${r.camera.f.toFixed(1)} (true 600), σ height ${r.camera.sigma.heightIn.toFixed(2)} in, σ pose ${r.camera.sigma.poseIn.toFixed(3)} in`);
  const one=sweep(truth,r.camera,g),w=sweep(truth,r.camera,g,{perPoint:5});
  t.diagnostic(`robot over ${w.n} poses: worst ${w.xy.toFixed(3)} in, ${w.heading.toFixed(3)}° (5 frames); one frame ${one.xy.toFixed(3)} in, ${one.heading.toFixed(3)}°`);
  assert.ok(w.n>100);
  assert.ok(w.xy<.5,`position ${w.xy}`);
  assert.ok(w.heading<1,`heading ${w.heading}`);
  assert.ok(Math.abs(r.camera.robot.x-50)<.5&&Math.abs(r.camera.robot.y-80)<.5,'the robot pose found in the bundle');
});

test('camera (a), straight down: a typed camera height pins it too',t=>{
  const g=rng(23),truth=CAMS.a;
  const r=S.calibrate(frames(truth,LAY,null,g),LAY,{width:W,height:H},{cameraHeight:120});
  assert.ok(r.ok,r.problems.join(' '));
  t.diagnostic(`f ${r.camera.f.toFixed(1)} (true 600)`);
  const one=sweep(truth,r.camera,g),w=sweep(truth,r.camera,g,{perPoint:5});
  t.diagnostic(`robot over ${w.n} poses: worst ${w.xy.toFixed(3)} in, ${w.heading.toFixed(3)}° (5 frames); one frame ${one.xy.toFixed(3)} in, ${one.heading.toFixed(3)}°`);
  assert.ok(w.xy<.5&&w.heading<1);
});

test('a missing corner tag is named by its corner',()=>{
  const g=rng(31),r=S.calibrate(frames(CAMS.b,LAY,null,g,12,[32]),LAY,{width:W,height:H});
  assert.equal(r.seen[32],false);assert.equal(r.seen[30],true);
  assert.ok(r.problems.some(p=>/top-right corner \(tag 32\)/.test(p)),r.problems.join(' '));
  const two=S.calibrate(frames(CAMS.b,LAY,null,g,12,[31,32]),LAY,{width:W,height:H});
  assert.equal(two.ok,false);
  assert.ok(two.problems.some(p=>/bottom-right corner \(tag 31\) and the tag in the top-right corner \(tag 32\)/.test(p)),two.problems.join(' '));
});

test('a robot that moves while measuring is left out',()=>{
  const g=rng(41),fr=frames(CAMS.b,LAY,null,g);
  fr.forEach((f,i)=>f.push(detect(CAMS.b,S.tagFromRobot({x:40+i*2,y:60,heading:0},LAY.robot),34,g)));
  const r=S.calibrate(fr,LAY,{width:W,height:H});
  assert.ok(r.ok);assert.ok(r.problems.some(p=>/robot moved/.test(p)));
});

test('precision: inches per pixel grows with distance from the camera',()=>{
  const near=S.precision(CAMS.b,LAY,[72,10]),far=S.precision(CAMS.b,LAY,[72,134]);
  assert.ok(near>0&&far>near*2,`${near} ${far}`);
  const down=S.precision(CAMS.a,LAY,[72,72]);assert.ok(Math.abs(down-(120-14)/600)<.01);
});

test('end to end: rendered pictures → tag detector → calibrate → robotPose, tilted barrel-lens camera',t=>{
  // 8 in floor tags: from this camera a 6 in tag at the far wall is about 26×13 px, 1.6 px per code cell,
  // which is below what the detector can read (it finds only the two near tags).
  const Tags=require('../ui/field-camera-tags.js'),cam=CAMS.c,project=(x,y,z)=>S.project(cam,[x,y,z]);
  const L8=S.layout({corners:OLD(8),robot:LAY.robot});
  const floor=L8.corners.map(c=>({id:c.id,corners:S.tagCorners(c)}));
  const picture=(extra,seed)=>Tags.detect(Tags.synth({width:W,height:H,project,tags:[...floor,...extra],background:'field',noise:2,blur:.7,seed}),W,H,{ids:[30,31,32,33,34]});
  const cal=[1,2,3].map(seed=>picture([],seed));
  cal.forEach(f=>assert.deepEqual(f.map(d=>d.id).sort(),[30,31,32,33]));
  const r=S.calibrate(cal,L8,{width:W,height:H});
  assert.ok(r.ok,r.problems.join(' '));
  t.diagnostic(`f ${r.camera.f.toFixed(1)} (true 1000), k1 ${r.camera.k1.toFixed(3)}, rms ${r.camera&&r.rmsPx.toFixed(3)} px`);
  let worst=0,worstH=0;
  [{x:30,y:30,heading:0},{x:72,y:72,heading:45},{x:115,y:40,heading:-90},{x:40,y:110,heading:160},{x:110,y:115,heading:30}].forEach((pose,i)=>{
    const tag=S.tagFromRobot(pose,LAY.robot),det=picture([{id:34,corners:S.tagCorners(tag)}],10+i).find(d=>d.id===34);
    assert.ok(det,`robot tag seen at ${pose.x}, ${pose.y}`);
    const p=S.robotPose(det,r.camera,L8);
    worst=Math.max(worst,Math.hypot(p.x-pose.x,p.y-pose.y));worstH=Math.max(worstH,Math.abs(wrap(p.heading-pose.heading)));
  });
  t.diagnostic(`robot: worst ${worst.toFixed(3)} in, ${worstH.toFixed(2)}°`);
  assert.ok(worst<1,`position ${worst}`);
});

// ---------------------------------------------------------------- the team's set-up
const MM=1/25.4,near=(a,b,e=1e-6)=>Math.abs(a-b)<e;
test('defaults: robot tag 0 with a 51.2 mm black square, corner ids not known yet, corner pieces on the wall tops',()=>{
  const L=S.layout();
  assert.equal(L.fit,'walls');assert.equal(L.tagMm,64);
  assert.equal(L.robot.id,0);assert.ok(near(L.robot.size,51.2*MM));
  assert.deepEqual(L.corners.map(c=>c.id),[null,null,null,null]);
  assert.ok(L.corners.every(c=>near(c.size,51.2*MM)&&near(c.z,12+6*MM)),'the tags face up at the wall top plus the 6 mm piece');
  // The tag hangs over the corner, outside the field: 32 mm out from both walls.
  const o=32*MM;assert.deepEqual(L.corners.map(c=>[c.x,c.y].map(v=>+v.toFixed(6))),[[-o,-o],[144+o,-o],[144+o,144+o],[-o,144+o]].map(p=>p.map(v=>+v.toFixed(6))));
  // Flat on the floor: inside the corner, touching both walls, 6 mm up.
  const F=S.layout({fit:'floor'});
  assert.ok(F.corners.every(c=>near(c.z,6*MM)));assert.ok(near(F.corners[0].x,o)&&near(F.corners[0].y,o)&&near(F.corners[2].x,144-o));
  // A bigger tag moves its middle out with it.
  assert.ok(near(S.layout({tagMm:100}).corners[0].x,-50*MM));
});

test('corner pieces: the arms lie along the two wall tops, the tag outside the corner',()=>{
  const f={w:144,h:144};
  for(let i=0;i<4;i++){
    const p=S.cornerPiece(f,'walls',64,i),C=[[0,0],[144,0],[144,144],[0,144]][i];
    const inside=([x,y])=>x>1e-9&&x<144-1e-9&&y>1e-9&&y<144-1e-9;
    assert.ok(![...p.armA,...p.armB,...p.tag].some(inside),`corner ${i}: nothing of the piece over the playing area`);
    // P, where the arms meet, on the field's inner corner; each arm 88 mm long from it.
    const P=p.armA[0];assert.ok(near(P[0],C[0])&&near(P[1],C[1]),`corner ${i}: P on the corner`);
    const len=a=>Math.hypot(a[1][0]-a[0][0],a[1][1]-a[0][1]);assert.ok(near(len(p.armA),88*MM)&&near(len([p.armB[1],p.armB[2]]),25*MM));
  }
  const fl=S.cornerPiece(f,'floor',64,0);
  assert.ok(fl.tag.every(([x,y])=>x>=-1e-9&&y>=-1e-9&&x<=64*MM+1e-9&&y<=64*MM+1e-9),'the floor tag sits in the corner');
});

test('relabel: the tag at red\'s left goes to the bottom-left, the rest follow round',()=>{
  assert.deepEqual(S.relabel({ids:[1,4,2,3],turns:[3,0,2,1],known:false},3),{ids:[3,1,4,2],turns:[1,3,0,2],known:true});
  assert.deepEqual(S.relabel({ids:[1,4,2,3],turns:[0,0,0,0]},1).ids,[1,4,2,3]);
  assert.equal(S.relabel({ids:[1,4,2,3],turns:[0,0,0,0]},7),null);
});

test('the tag size that would read: the pixels a tag needs at the farthest tag, in 5 mm steps',()=>{
  assert.equal(S.minPx(1920,1080),14);assert.equal(S.minPx(3840,2160),24);
  assert.equal(S.sizeFor(15,64,20),90);// 64 × 20/15 = 85.3
  assert.equal(S.sizeFor(10,64),90);// 64 × 14/10 = 89.6
  assert.equal(S.sizeFor(20,64,24),80);assert.equal(S.sizeFor(40,64,24),40);
  assert.equal(S.sizeForPicture(1280,720),95);// 720 px over 146 in of field and walls: 72 mm of black
});

// The team's corner pieces as a camera would find them: ids 3, 1, 4, 2 from red's left, each turned in its piece.
const TRUTH={ids:[3,1,4,2],turns:[1,3,0,2]};
const ROBOT={id:0,height:12,dx:-2,dy:1.5,yaw:90};
const teamLayout=(fit='walls')=>S.layout({fit,corners:TRUTH.ids,turns:TRUTH.turns,robot:ROBOT});
// Two places a camera might hang, each with the same view at three resolutions.
const PLACES={
  high:{position:[72,56,160],target:[72,66,0],f:640},
  side:{position:[72,-16,180],target:[72,66,0],f:930,k1:-.1},
};
const camAt=(p,width)=>S.lookAt({position:p.position,target:p.target,f:p.f*width/1280,width,height:width*9/16,k1:p.k1||0});
// The reader reads a tag down to about 10 px across in these clean pictures; Torque asks for 20 to be sure on a real camera.
const READ_PX=10;
// Find the field the way the page does: once with the ids not known, then again after the team presses red's left.
function findWithPress(cam,truth,g,{fit='walls',robot={x:50,y:80,heading:20},transform=f=>f}={}){
  const fr=transform(frames(cam,truth,robot,g,10,[],{minPx:READ_PX})),first=S.calibrate(fr,S.layout({fit,robot:ROBOT}),{width:cam.width,height:cam.height});
  if(!first.ok)return {first};
  const lab=S.relabel(first.corners,truth.corners[0].id),lay=S.layout({fit,corners:lab.ids,turns:lab.turns,robot:ROBOT});
  return {first,lab,lay,second:S.calibrate(fr,lay,{width:cam.width,height:cam.height})};
}

for(const [place,p] of Object.entries(PLACES))for(const width of [3840,1920,1280]){
  test(`${place} camera at ${width} wide: finds the field with any corner order and tracks the robot within 1 in, or says the tags are too small`,t=>{
    const g=rng(width+place.length),cam=camAt(p,width),truth=teamLayout(),sizes=S.tagSizes(cam,truth);
    const smallest=Math.min(...sizes.corners.map(c=>c.px),sizes.robot);
    const {first,lab,lay,second}=findWithPress(cam,truth,g);
    t.diagnostic(`smallest tag ${smallest.toFixed(1)} px; first find ${first.ok?'ok':first.problems.join(' ')}`);
    if(smallest<READ_PX){
      // Some tags cannot be read: no answer, and the size that would read.
      assert.equal(first.ok,false,'no answer from tags it cannot read');
      if(first.tooSmall)assert.ok(first.tooSmall.sizeMm>64);
      assert.ok(S.sizeFor(smallest,64)>64);
      return;
    }
    assert.ok(first.ok,first.problems.join(' '));assert.equal(first.corners.known,false);
    // The provisional order is the true one turned round the field.
    const k=first.corners.ids.indexOf(3);assert.deepEqual([0,1,2,3].map(i=>first.corners.ids[(i+k)%4]),TRUTH.ids);
    assert.deepEqual(lab,{...TRUTH,known:true});
    assert.ok(second.ok,second.problems.join(' '));
    const need=S.minPx(width,width*9/16);
    if(smallest<need){assert.ok(second.tooSmall,`tags under ${need} px are named`);assert.ok(second.tooSmall.sizeMm>64);}
    else assert.equal(second.tooSmall,null);
    // Small tags looking almost straight down leave the height a little loose; the robot's place is what matters.
    const C=second.camera;assert.ok(Math.hypot(...C.position.map((x,i)=>x-cam.position[i]))<(smallest<need?6:3),`camera at ${C.position.map(v=>v.toFixed(1))}`);
    const w=sweep(cam,C,g,{lay,perPoint:3,step:30,headings:[0,135]});
    t.diagnostic(`camera ${C.position.map(v=>v.toFixed(1)).join(', ')}, robot over ${w.n} poses: worst ${w.xy.toFixed(3)} in, ${w.heading.toFixed(2)}°`);
    assert.ok(w.n>=20);assert.ok(w.xy<1,`position ${w.xy}`);assert.ok(w.heading<2,`heading ${w.heading}`);
  });
}

test('wall-top heights: the camera comes out at its real height, and a floor guess for wall-top pieces does not fit',()=>{
  const g=rng(77),cam=camAt(PLACES.side,3840),truth=teamLayout('walls');
  const {second}=findWithPress(cam,truth,g);assert.ok(second.ok);
  assert.ok(Math.abs(second.camera.position[2]-180)<1,`height ${second.camera.position[2]}`);
  const wrong=findWithPress(cam,truth,rng(78),{fit:'floor'}).second;
  assert.ok(!wrong?.ok||Math.abs(wrong.camera.position[2]-180)>5,'floor pieces put the camera somewhere else');
});

test('flat on the floor: found the same way',()=>{
  const g=rng(79),cam=camAt(PLACES.side,3840),truth=teamLayout('floor');
  const {lab,lay,second}=findWithPress(cam,truth,g,{fit:'floor'});assert.deepEqual(lab.ids,TRUTH.ids);assert.ok(second.ok,second.problems.join(' '));
  const w=sweep(cam,second.camera,g,{lay,step:30,headings:[0]});assert.ok(w.xy<1,`position ${w.xy}`);
});

test('a mirrored picture is noticed, said, and still finds the field and the robot',()=>{
  const g=rng(81),cam=camAt(PLACES.high,3840),truth=teamLayout(),flip=f=>S.mirror(f,3840);
  assert.equal(S.looksMirrored(flip(frames(cam,truth,null,g,2))),true);assert.equal(S.looksMirrored(frames(cam,truth,null,g,2)),false);
  const {first,lab,second}=findWithPress(cam,truth,g,{transform:flip});
  assert.ok(first.ok,first.problems.join(' '));assert.equal(first.mirrored,true);
  assert.deepEqual(lab.ids,TRUTH.ids,'the order round the field is not flipped');
  assert.ok(second.ok&&second.camera.mirrored);
  const pose={x:100,y:40,heading:-60},det=S.mirror([[detect(cam,S.tagFromRobot(pose,truth.robot),0,g)]],3840)[0][0];
  const got=S.robotPose(det,second.camera,truth);assert.ok(Math.hypot(got.x-pose.x,got.y-pose.y)<1&&Math.abs(wrap(got.heading-pose.heading))<2,JSON.stringify(got));
});

test('robot tag offsets: forward, left and turned are all taken into account',()=>{
  const g=rng(91),cam=camAt(PLACES.high,3840);
  for(const robot of [{dx:5,dy:0,yaw:0},{dx:0,dy:-4,yaw:0},{dx:3,dy:2,yaw:-90},{dx:-6,dy:3,yaw:180}]){
    const R={...ROBOT,...robot},lay=S.layout({corners:TRUTH.ids,turns:TRUTH.turns,robot:R});
    const r=S.calibrate(frames(cam,lay,null,g,6),lay,{width:3840,height:2160});assert.ok(r.ok,r.problems.join(' '));
    for(const pose of [{x:30,y:40,heading:0},{x:100,y:110,heading:120}]){
      const d=detect(cam,S.tagFromRobot(pose,lay.robot),0,g),got=S.robotPose(d,r.camera,lay);
      assert.ok(Math.hypot(got.x-pose.x,got.y-pose.y)<1&&Math.abs(wrap(got.heading-pose.heading))<2,`${JSON.stringify(robot)}: ${JSON.stringify(got)} vs ${JSON.stringify(pose)}`);
    }
  }
});

test('game tags in view: the four outside tags are the corners',()=>{
  const g=rng(95),cam=camAt(PLACES.high,3840),truth=teamLayout(),size=51.2*MM;
  const game=[{id:20,x:72,y:30,z:0,yaw:15,size},{id:24,x:40,y:100,z:0,yaw:-70,size}];
  const fr=frames(cam,truth,null,g,6).map(f=>[...f,...game.map(t=>detect(cam,t,t.id,g))]);
  const r=S.calibrate(fr,S.layout({robot:ROBOT}),{width:3840,height:2160});
  assert.ok(r.ok,r.problems.join(' '));assert.deepEqual([...r.corners.ids].sort(),[1,2,3,4]);
});

test('the first find needs all four corner tags; once known, three are enough',()=>{
  const g=rng(97),cam=camAt(PLACES.side,3840),truth=teamLayout();
  const three=frames(cam,truth,null,g,6,[4]);
  const r=S.calibrate(three,S.layout({robot:ROBOT}),{width:3840,height:2160});
  assert.equal(r.ok,false);assert.ok(r.problems.some(p=>/all four corner tags/.test(p)),r.problems.join(' '));
  const known=S.calibrate(three,truth,{width:3840,height:2160});assert.ok(known.ok,known.problems.join(' '));
  assert.ok(known.problems.some(p=>/top-right corner \(tag 4\)/.test(p)),'the missing one is named');
});

// ---------------------------------------------------------------- which tag is where, found
// Any of the five tags may be the robot's, the others on the corners in any order: Find the field starts knowing none of it.
const UNKNOWN=over=>S.layout({...over,robot:{...ROBOT,id:null,...(over?.robot||{})}});
const PERMS=(a=>{const out=[];const go=(rest,acc)=>{if(!rest.length)return out.push(acc);rest.forEach((x,i)=>go([...rest.slice(0,i),...rest.slice(i+1)],[...acc,x]));};go(a,[]);return out;});
test('roles: whichever of tags 0 to 4 is on the robot, in any corner order, the robot and the corners are found',()=>{
  const g=rng(101),cam=camAt(PLACES.side,1920);let n=0;
  for(let robot=0;robot<5;robot++){
    const corners=[0,1,2,3,4].filter(i=>i!==robot),orders=PERMS(corners);
    for(const order of [orders[0],orders[7],orders[13],orders[23]]){
      const truth=S.layout({corners:order,turns:[(robot+1)%4,2,0,3],robot:{...ROBOT,id:robot}}),fr=frames(cam,truth,{x:30+robot*20,y:40+robot*15,heading:robot*50},g,3);
      const c=S.calibrate(fr,UNKNOWN(),{width:1920,height:1080});
      assert.ok(c.ok,`robot ${robot}, corners ${order}: ${c.problems.join(' ')}`);
      assert.equal(c.roles.robot,robot);assert.deepEqual([...c.roles.corners].sort(),[...corners].sort());
      // The order round the field is the true one, turned: the right red's left puts every id in place.
      const lab=S.relabel(c.corners,order[0]);assert.deepEqual(lab.ids,order,`corners ${order}`);n++;
    }
  }
  assert.equal(n,20);
});

test('roles: findRoles alone takes the outermost four as the corners and the one inside as the robot’s',()=>{
  const cam=camAt(PLACES.high,1920),truth=teamLayout(),g=rng(102);
  const one=frames(cam,truth,{x:120,y:20,heading:45},g,1)[0];
  const r=S.findRoles(one);assert.equal(r.robot,0);assert.deepEqual([...r.corners].sort(),[1,2,3,4]);assert.deepEqual(r.inside,[0]);
  const four=S.findRoles(one.filter(d=>d.id!==0));assert.equal(four.robot,null);assert.deepEqual(four.inside,[]);assert.equal(four.corners.length,4);
  assert.equal(S.findRoles(one.slice(0,3)).corners,null,'three tags are not enough');
});

test('roles: more than five tags, game tags on the floor inside the field are told from the robot’s by its height',()=>{
  const g=rng(103),cam=camAt(PLACES.side,3840),truth=teamLayout(),size=51.2*MM;
  const game=[{id:20,x:72,y:30,z:0,yaw:15,size},{id:24,x:40,y:100,z:0,yaw:-70,size}];
  const fr=frames(cam,truth,{x:100,y:90,heading:-30},g,6).map(f=>[...f,...game.map(t=>detect(cam,t,t.id,g))]);
  const c=S.calibrate(fr,UNKNOWN(),{width:3840,height:2160});
  assert.ok(c.ok,c.problems.join(' '));assert.equal(c.roles.robot,0);assert.deepEqual([...c.roles.corners].sort(),[1,2,3,4]);
  const lab=S.relabel(c.corners,3),R=S.relabel({ids:c.corners.ids,turns:c.corners.turns},3);assert.deepEqual(lab.ids,TRUTH.ids);
  const found=S.calibrate(fr,S.layout({corners:R.ids,turns:R.turns,robot:ROBOT}),{width:3840,height:2160});
  assert.ok(Math.hypot(found.camera.robot.x-100,found.camera.robot.y-90)<1,`the robot is where its tag says: ${JSON.stringify(found.camera.robot)}`);
});

test('roles: with the robot out of view, the four tags are the corners and the robot is said to be missing',()=>{
  const g=rng(104),cam=camAt(PLACES.side,3840),truth=teamLayout();
  const c=S.calibrate(frames(cam,truth,null,g,6),UNKNOWN(),{width:3840,height:2160});
  assert.ok(c.ok,c.problems.join(' '));assert.equal(c.roles.robot,null);assert.deepEqual([...c.roles.corners].sort(),[1,2,3,4]);
  // Only a floor tag inside: it is not taken for the robot's, and that is said.
  const size=51.2*MM,floor={id:9,x:60,y:60,z:0,yaw:0,size},fr=frames(cam,truth,null,g,6).map(f=>[...f,detect(cam,floor,9,g)]);
  const d=S.calibrate(fr,UNKNOWN(),{width:3840,height:2160});
  assert.equal(d.roles.robot,null);assert.ok(d.problems.some(p=>/tag 9 inside the field, but not at the robot’s height/.test(p)),d.problems.join(' '));
});

test('robot tag Left and Forward: the robot’s centre comes back within 1 in with roles found',()=>{
  const g=rng(105),cam=camAt(PLACES.side,3840);
  for(const [left,forward] of [[0,0],[3,0],[0,-4],[-5,6]]){
    const R={...ROBOT,yaw:0,dy:left,dx:forward},truth=S.layout({corners:TRUTH.ids,turns:TRUTH.turns,robot:R});
    const c=S.calibrate(frames(cam,truth,{x:60,y:70,heading:10},g,6),S.layout({robot:{...R,id:null}}),{width:3840,height:2160});
    assert.ok(c.ok,c.problems.join(' '));assert.equal(c.roles.robot,0);
    const lab=S.relabel(c.corners,3),lay=S.layout({corners:lab.ids,turns:lab.turns,robot:R}),found=S.calibrate(frames(cam,truth,null,g,6),lay,{width:3840,height:2160});
    for(const pose of [{x:30,y:40,heading:0},{x:100,y:110,heading:120},{x:72,y:72,heading:-90}]){
      assert.ok(found.ok,found.problems.join(" "));const got=S.robotPose(detect(cam,S.tagFromRobot(pose,truth.robot),0,g),found.camera,lay);
      assert.ok(Math.hypot(got.x-pose.x,got.y-pose.y)<1,`left ${left}, forward ${forward}: ${JSON.stringify(got)} vs ${JSON.stringify(pose)}`);
    }
  }
  // Left is the robot's left as seen from behind: a robot heading +Y (up the field) has its left towards −X.
  const tag=S.tagFromRobot({x:50,y:50,heading:90},{...ROBOT,dx:0,dy:3});assert.ok(near(tag.x,47,1e-9)&&near(tag.y,50,1e-9));
});

// Red against blue: a picture made from the camera's own rays, the floor grey with a light red strip along red's side and a
// light blue one along blue's, as the page tints the simulated picture and as alliance tape and parts show on a real field.
function picture(cam,{red=true,blue=true,tint=1}={}){const w=cam.width,h=cam.height,data=new Uint8ClampedArray(w*h*4);
  for(let v=0;v<h;v++)for(let u=0;u<w;u++){const k=(v*w+u)*4,p=S.onPlane(cam,[u,v],0);let c=[130,130,130];
    if(p&&p[0]>=0&&p[0]<=144){if(red&&p[1]>=0&&p[1]<=14)c=[130,130-50*tint,130-55*tint];else if(blue&&p[1]>=130&&p[1]<=144)c=[130-40*tint,130-25*tint,130];}
    data[k]=c[0];data[k+1]=c[1];data[k+2]=c[2];data[k+3]=255;}
  return {data,width:w,height:h};}
test('red’s left by colour: the red side is found in every corner order, and unsure without clear colour',()=>{
  const g=rng(106),cam=camAt(PLACES.side,1280),pic=picture(cam);
  for(const order of [[3,1,4,2],[1,4,2,3],[4,2,3,1],[2,3,1,4]]){
    const truth=S.layout({corners:order,turns:TRUTH.turns,robot:ROBOT}),c=S.calibrate(frames(cam,truth,{x:72,y:72,heading:0},g,4),UNKNOWN(),{width:1280,height:720});
    assert.ok(c.ok,c.problems.join(' '));const a=S.allianceSide(c.camera,pic);
    assert.ok(a.sure,JSON.stringify(a));assert.deepEqual(S.relabel(c.corners,c.corners.ids[a.side]).ids,order,`order ${order}: scores ${a.scores.map(x=>x.toFixed(2))}`);
  }
  const truth=teamLayout(),c=S.calibrate(frames(cam,truth,{x:72,y:72,heading:0},g,4),UNKNOWN(),{width:1280,height:720});
  assert.equal(S.allianceSide(c.camera,picture(cam,{red:false,blue:false})).side,null,'grey: the press is asked for');
  assert.equal(S.allianceSide(c.camera,picture(cam,{blue:false})).side,null,'red with no blue opposite: unsure');
  assert.equal(S.allianceSide(c.camera,picture(cam,{tint:.05})).side,null,'too faint: unsure');
  assert.equal(S.allianceSide(c.camera,null).side,null,'no picture: unsure');
  // A mirrored camera's picture, read turned back.
  const m=S.calibrate(frames(cam,truth,{x:72,y:72,heading:0},g,4).map(f=>S.mirror([f],1280)[0]),UNKNOWN(),{width:1280,height:720});
  assert.ok(m.ok&&m.camera.mirrored);const flip={...pic,data:new Uint8ClampedArray(pic.data.length)};
  for(let v=0;v<720;v++)for(let u=0;u<1280;u++){const a=(v*1280+u)*4,b=(v*1280+1279-u)*4;for(let j=0;j<4;j++)flip.data[b+j]=pic.data[a+j];}
  const am=S.allianceSide(m.camera,flip);assert.ok(am.sure);assert.deepEqual(S.relabel(m.corners,m.corners.ids[am.side]).ids,TRUTH.ids);
});
