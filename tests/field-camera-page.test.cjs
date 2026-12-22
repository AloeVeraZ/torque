'use strict';
// Calibrate → Field camera's page logic (ui/sim-field-camera.js): what is saved, where the pictures go, the recording kept
// small, the simulated robot's loop, when a recording starts and stops, and the two simulated cameras end to end through the
// real synth → detect → calibrate (roles found) → red's left told by the tinted picture's colours → robot pose.
const test=require('node:test'),assert=require('node:assert/strict');
globalThis.DeckFieldTags=require('../ui/field-camera-tags.js');globalThis.DeckFieldSolve=require('../ui/field-camera-solve.js');globalThis.DeckFieldTrack=require('../ui/field-camera-track.js');
const F=require('../ui/sim-field-camera.js'),S=globalThis.DeckFieldSolve,TG=globalThis.DeckFieldTags,Tune=require('../ui/sim-tune.js');

test('settings: defaults, older saves, and what cannot be used is put right',()=>{
  const d=F.settings(null);
  assert.equal(d.source.kind,'sim');assert.equal(d.source.placement,'middle');assert.equal(d.source.quality,'good');assert.equal(d.source.mirrored,false);
  assert.equal(d.tags.sizeMm,64);assert.equal(d.tags.fit,'walls');assert.deepEqual(d.tags.corners,{ids:null,turns:null,how:null});assert.equal(d.tags.robot.id,null,'the robot’s tag is found, not set');
  assert.deepEqual(d.make,{robot:0,corners:[1,2,3,4]});assert.equal(d.camera,null);assert.deepEqual(d.setup,{printed:null,kind:'two',fieldOk:false,robotSet:false});
  const odd=F.settings({source:{kind:'usb',placement:'up',quality:'8k'},tags:{sizeMm:5000,fit:'ceiling',corners:{ids:[1,1,2,3],turns:[0,0,0,0]},robot:{id:'7',dx:99,yaw:270}},make:{corners:[600,'2',2,'x']},cameraHeight:-4});
  assert.equal(odd.source.kind,'sim');assert.equal(odd.source.placement,'middle');assert.equal(odd.source.quality,'good');
  assert.deepEqual([odd.tags.sizeMm,odd.tags.fit,odd.tags.corners.ids],[300,'walls',null],'repeated corner ids are dropped');
  assert.deepEqual([odd.tags.robot.id,odd.tags.robot.dx,odd.tags.robot.yaw],[7,30,-90]);assert.deepEqual(odd.make.corners,[1,2,3,4],'fewer than four corner pieces: the usual ones');assert.equal(odd.cameraHeight,null);
  // A corner numbering that uses the robot's id is dropped; a good one keeps its turns and how red's left was told.
  assert.equal(F.settings({tags:{corners:{ids:[0,1,2,3]},robot:{id:0}}}).tags.corners.ids,null);
  assert.deepEqual(F.settings({tags:{corners:{ids:[3,1,4,2],turns:[1,3,0,2],how:'colour'}}}).tags.corners,{ids:[3,1,4,2],turns:[1,3,0,2],how:'colour'});
  // The team's set-up before Tag setup (robot 0, corners found): kept, and counted as printed once it has a camera.
  const was=F.settings({tags:{corners:{ids:[3,1,4,2],turns:[1,3,0,2]},robot:{id:0,dx:1}},camera:{cam:{R:[[1,0,0],[0,1,0],[0,0,1]],t:[0,0,0],f:600}}});
  assert.deepEqual([was.tags.robot.id,was.tags.corners.ids,was.tags.corners.how,was.setup.printed],[0,[3,1,4,2],null,true]);
  assert.equal(F.settings({setup:{printed:false,kind:'one'}}).setup.kind,'one');
  // Saves from before Field setup and Robot setup that found the field count as checked and measured; a new one waits for the
  // team, and a check with no corners found does not stand.
  assert.deepEqual([was.setup.fieldOk,was.setup.robotSet],[true,true]);
  assert.deepEqual(F.settings({setup:{fieldOk:true,robotSet:true}}).setup,{printed:null,kind:'two',fieldOk:false,robotSet:true});
  assert.deepEqual((({fieldOk,robotSet})=>[fieldOk,robotSet])(F.settings({setup:{fieldOk:false,robotSet:false},tags:{corners:{ids:[3,1,4,2],turns:[1,3,0,2]},robot:{id:0}},camera:{cam:{R:[[1,0,0],[0,1,0],[0,0,1]],t:[0,0,0],f:600}}}).setup),[false,false]);
  // The older layout (tags 30–33 in inches) starts again, its camera with it.
  const older=F.settings({tags:{corners:[{id:30,size:6},{id:31,size:6},{id:32,size:6},{id:33,size:6}],robot:{id:34,size:6}},camera:{cam:{R:[[1,0,0],[0,1,0],[0,0,1]],t:[0,0,0],f:600}}});
  assert.equal(older.tags.robot.id,null);assert.equal(older.camera,null);assert.equal(older.setup.printed,null);
  // The robot tag's height is the robot's: Setup's, or typed here when Setup has none.
  const L=F.layoutOf(d,17);assert.equal(L.robot.height,17);assert.ok(Math.abs(L.robot.size-51.2/25.4)<1e-9);
  // The simulated field is the made pieces whatever has been found: robot 0, corners 3, 1, 4, 2 from red's left.
  const sim=F.simLayout(F.settings({tags:{robot:{id:4}}}),12);assert.equal(sim.robot.id,0);assert.deepEqual(sim.corners.map(c=>c.id),[3,1,4,2]);
  assert.deepEqual(F.robotSize(d,{length:18,width:17,heightIn:15}),{length:18,width:17,height:15,missing:[]});
  const typed=F.settings({robotSize:{height:11}});assert.deepEqual(F.robotSize(typed,{length:18}),{length:18,width:18,height:11,missing:['width','height']});
});

test('desktop keeps both pictures to the right and compact space scrolls in one column',()=>{
  for(const [W,H,aspect,mode] of [[1232,467,16/9,'row'],[1872,799,16/9,'row'],[976,267,16/9,'row'],
    [1000,1400,16/9,'stack'],[700,400,4/3,'stack'],[1232,519,3/4,'row']]){
    const f=F.fit(W,H,{aspect});
    assert.equal(f.mode,mode,`${W} × ${H}: ${JSON.stringify(f)}`);
    const across=f.mode==='row'?f.paneW+f.field+f.camW+32:f.paneW+Math.max(f.field,f.camW)+16;
    const down=f.mode==='row'?Math.max(f.field,f.camH):f.field+f.camH+12;
    assert.equal(across,W,'fills the available width');
    assert.ok(down<=H,'fits under the navigation');
    assert.ok(f.paneW>=300,'the pane keeps its reading width');
    assert.ok(Math.abs(f.camW/f.camH-aspect)<.02);
  }
  for(const [W,H] of [[600,950],[1100,240],[700,400]])assert.deepEqual(F.fit(W,H),{mode:'single'});
});

test('the words: corners as the drivers see them, the roles, and tags too small',()=>{
  assert.equal(F.numberWords([3,1,4,2]),'Tag 3 is at red’s left, 1 at red’s right, 4 at blue’s left and 2 at blue’s right.');
  assert.equal(F.robotWords(0),'Tag 0 is on the robot.');assert.equal(F.robotWords(null),'Torque has not found the robot’s tag yet.');
  const sq=(id,u,v,s=20)=>({id,corners:[[u-s,v+s],[u+s,v+s],[u+s,v-s],[u-s,v-s]]});
  const ring=[sq(3,100,600),sq(1,1100,600),sq(4,1000,100),sq(2,200,100)];
  assert.equal(F.rolesWords([...ring,sq(0,600,350)]),'Torque sees tag 0 on the robot and tags 1, 2, 3 and 4 round the field.');
  assert.equal(F.rolesWords(ring),'Torque sees tags 1, 2, 3 and 4 round the field and no tag on the robot.');
  assert.match(F.rolesWords([...ring,sq(0,600,350),sq(9,400,300)]),/inside it, so it cannot tell yet which is on the robot\.$/);
  assert.equal(F.rolesWords([sq(3,1,1)]),'Torque sees one tag (3). It needs four round the field and one on the robot.');
  assert.equal(F.sizeWords([{id:null,px:10,robot:true}],64,14).slice(0,45),'The robot’s tag is only 10 pixels across in t');
  assert.equal(F.sizeWords([{id:3,px:10}],64,14),'Tag 3 is only 10 pixels across in the picture. Torque needs about 14 to read it reliably. Hang the camera lower, use a higher resolution, or print bigger tags: at this camera’s resolution, tags of at least 90 mm will read.');
  assert.match(F.sizeWords([{id:3,px:12},{id:0,px:13,robot:true}],64,14),/^Tags 3 and 0 are only 12 to 13 pixels across/);
  assert.match(F.noTagWords(1280,720),/^Torque cannot read any tags in this picture\. .*at 1280 × 720.*at least 95 mm\./);
  for(const t of [F.numberWords([1,2,3,4]),F.sizeWords([{id:1,px:5}],64,24),F.noTagWords(640,480),F.rolesWords(ring)])assert.doesNotMatch(t,/—/,'no em dashes');
});

test('a recording is kept small and survives the saved project’s clean-up',()=>{
  const run=Array.from({length:30*60},(_,i)=>({t:i/60,x:10+i*.05,y:20,heading:i*.1}));
  const kept=F.decimate(run);assert.ok(kept.length<=151&&kept.length>=140,`${kept.length} samples`);
  const packed=F.pack(kept);assert.ok(packed.every(c=>c.length<=64));
  const saved=Tune.sanitize({mechs:{},fieldCamera:{recording:{at:'now',route:'r1',seconds:30,samples:packed}}});
  const back=F.unpack(saved.fieldCamera.recording.samples);assert.equal(back.length,kept.length);
  assert.ok(Math.abs(back.at(-1).x-kept.at(-1).x)<.01);
  assert.ok(F.decimate(Array.from({length:10000},(_,i)=>({t:i,x:0,y:0,heading:0}))).length<=600);
});

test('the simulated robot: still at the start, the run, still at the end, again',()=>{
  const trace=[{t:5,x:0,y:0,heading:0},{t:7,x:20,y:0,heading:90}],start={x:1,y:2,heading:3};
  assert.deepEqual(F.simPose(null,start,10),start);
  assert.deepEqual(F.simPose(trace,start,1),{x:0,y:0,heading:0});
  const mid=F.simPose(trace,start,3);assert.ok(Math.abs(mid.x-10)<1e-9&&Math.abs(mid.heading-45)<1e-9);
  assert.deepEqual(F.simPose(trace,start,5),{x:20,y:0,heading:90});
  assert.deepEqual(F.simPose(trace,start,7+1),{x:0,y:0,heading:0},'the loop is 2 + 2 + 3 s');
});

test('recording starts when the robot moves and stops 2 s after it is still',()=>{
  const r=F.recorder(),ev=[];let t=0;const at=(x,h=0)=>{ev.push([t,r.push({t,x,y:0,heading:h})]);t+=1/15;};
  for(let i=0;i<15;i++)at(10);assert.ok(!r.on);
  for(let i=0;i<30;i++)at(10+i*.8);assert.ok(r.on);
  while(t<6)at(34);assert.ok(!r.on);
  const started=ev.find(e=>e[1]==='started')[0],stopped=ev.find(e=>e[1]==='stopped')[0];
  assert.ok(started>1&&started<1.5,`started at ${started}`);assert.ok(stopped>4.9&&stopped<5.5,`stopped at ${stopped}`);
  const run=r.take();assert.ok(run[0].t<started&&run.at(-1).t<stopped-1.5);
  // Turning on the spot counts as moving; Start and Stop take over.
  const q=F.recorder();t=0;for(let i=0;i<20;i++){q.push({t,x:0,y:0,heading:i*3});t+=1/15;}assert.ok(q.on);
  const m=F.recorder();m.start(0);for(let i=0;i<100;i++)m.push({t:i/15,x:0,y:0,heading:0});assert.ok(m.on,'manual keeps going');assert.ok(m.stop());assert.ok(!m.on);
});

// The simulated cameras through the real reader and solver, with the walls and arms drawn, no role known: Find the field finds
// which tag is where, the tinted picture (as the page shows it) tells red from blue, and the robot is tracked from its tag,
// which sits 3 in left of and 2 in behind its centre.
function frame(cam,st,pose,seed=1){const lay=F.simLayout(st,12),tags=[...lay.corners.map(c=>({id:c.id,corners:S.tagCorners(c)})),{id:lay.robot.id,corners:S.tagCorners(S.tagFromRobot(pose,lay.robot))}];
  const g=TG.synth({width:cam.width,height:cam.height,project:(x,y,z)=>S.project(cam,[x,y,z]),tags,shapes:F.simShapes(lay),background:'field',noise:2,blur:.6,gradient:.12,seed});
  return {g,dets:TG.detect(g,cam.width,cam.height,{decimate:'auto'})};}
// The grey picture as RGBA with the page's tint (F.tintSim's colours, multiplied) over the red and blue strips.
function tinted(g,cam){const w=cam.width,h=cam.height,data=new Uint8ClampedArray(w*h*4),red=[255,186,180],blue=[182,204,255];
  for(let v=0;v<h;v++)for(let u=0;u<w;u++){const i=v*w+u,k=i*4;data[k]=data[k+1]=data[k+2]=g[i];data[k+3]=255;}
  // Each pixel whose floor point lies in a strip, from the camera's own rays.
  for(let v=0;v<h;v+=1)for(let u=0;u<w;u+=1){const p=S.onPlane(cam,[u,v],0);if(!p||p[0]<0||p[0]>144)continue;const c=p[1]>=0&&p[1]<=14?red:p[1]>=130&&p[1]<=144?blue:null;
    if(c){const k=(v*w+u)*4;for(let j=0;j<3;j++)data[k+j]=data[k+j]*c[j]/255;}}
  return {data,width:w,height:h};}
const simCam=(placement,quality)=>{const p=F.SIM[placement],q=F.QUALITY[quality];return S.lookAt({position:p.position,target:p.target,f:p.f*q.width/1280,width:q.width,height:q.height,k1:p.k1});};
for(const [placement,quality] of [['middle','good'],['side','good'],['middle','ordinary']])test(`simulated camera ${placement}, ${quality}: finds which tag is where, red's left by colour, and tracks the robot within 1 in`,t=>{
  const cam=simCam(placement,quality),st=F.settings({source:{placement,quality},tags:{robot:{dx:-2,dy:3}}}),truth=F.simLayout(st,12);
  const still={x:40,y:30,heading:90},shots=[1,2,3].map(s=>frame(cam,st,still,s)),frames=shots.map(x=>x.dets);
  assert.ok(frames.every(f=>f.length===5),`all 5 tags seen: ${frames.map(f=>f.map(d=>d.id))}`);
  const first=S.calibrate(frames,F.layoutOf(st,12,true),{width:cam.width,height:cam.height});assert.ok(first.ok,first.problems.join(' '));assert.equal(first.corners.known,false);
  assert.equal(first.roles.robot,0,'the tag inside the others is the robot’s');
  // Red from blue by the tinted picture; a grey one is unsure, so the page would ask for the press.
  const side=S.allianceSide(first.camera,tinted(shots[0].g,cam));assert.ok(side.sure,JSON.stringify(side));
  const grey={data:new Uint8ClampedArray(cam.width*cam.height*4).map((_,i)=>i%4===3?255:shots[0].g[i>>2]),width:cam.width,height:cam.height};
  assert.equal(S.allianceSide(first.camera,grey).side,null,'a grey picture is unsure');
  const lab=S.relabel(first.corners,first.corners.ids[side.side]);assert.deepEqual(lab.ids,truth.corners.map(c=>c.id));
  st.tags.robot.id=first.roles.robot;st.tags.corners={ids:lab.ids,turns:lab.turns};const lay=F.layoutOf(st,12),c=S.calibrate(frames,lay,{width:cam.width,height:cam.height});assert.ok(c.ok,c.problems.join(' '));
  const q=F.quality(c.camera,lay,c.fieldErrIn);assert.ok(q.within<1,q.text);assert.match(q.text,/^Torque places the robot to within about [\d.]+ in\.$/);
  assert.match(F.cameraWords(c.camera),/^The camera is \d+ in above the floor/);
  for(const pose of [{x:72,y:72,heading:0},{x:110,y:100,heading:-135},{x:30,y:115,heading:45}]){
    const d=frame(cam,st,pose,9).dets.find(x=>x.id===lay.robot.id);assert.ok(d,`robot tag seen at ${JSON.stringify(pose)}`);
    const got=S.robotPose(d,c.camera,lay);assert.ok(Math.hypot(got.x-pose.x,got.y-pose.y)<1,`${JSON.stringify(pose)} → ${got.x},${got.y}`);}
  const small=F.sizesAfterFind(c.camera,lay);t.diagnostic(`tags too small: ${small.map(s=>`${s.id} ${s.px.toFixed(1)} px`).join(', ')||'none'}; colour scores ${side.scores.map(x=>x.toFixed(2))}`);
  if(quality==='ordinary')assert.ok(small.length&&F.sizeWords(small,64,S.minPx(cam.width,cam.height)).includes('pixels across'),'an ordinary camera is told its tags are small');
});
test('simulated camera, poor: no tags read, and the plain warning instead of an answer',()=>{
  const cam=simCam('middle','poor'),st=F.settings({source:{quality:'poor'}}),frames=[1,2].map(s=>frame(cam,st,{x:40,y:30,heading:90},s).dets);
  const c=S.calibrate(frames,F.layoutOf(st,12),{width:cam.width,height:cam.height});
  assert.equal(c.ok,false);assert.equal(c.camera,null);
  assert.ok(frames.every(f=>f.length<4),'it cannot read the corner tags');
  assert.match(F.noTagWords(cam.width,cam.height),/tags need to be at least \d+ mm/);
});

test('a moved camera shows in where the corner tags land; covered ones say nothing',()=>{
  const st=F.settings({tags:{corners:{ids:[3,1,4,2],turns:[1,3,0,2]},robot:{id:0}}}),lay=F.layoutOf(st,12),was=simCam('middle','good');
  const seen=(cam,ids)=>lay.corners.filter(c=>ids.includes(c.id)).map(c=>({id:c.id,corners:S.tagCorners(c).map(p=>S.project(cam,p))}));
  assert.ok(F.cornersOff(was,lay,seen(was,[3,1,4,2]))<.1);assert.ok(F.cornersOff(was,lay,seen(was,[4]))<.1);
  assert.equal(F.cornersOff(was,lay,[]),null);
  const moved=S.lookAt({position:[60,48,160],target:[84,78,0],f:was.f,width:was.width,height:was.height,k1:0});
  for(const ids of [[3,1,4,2],[3,1],[2]])assert.ok(F.cornersOff(was,lay,seen(moved,ids))>3,`tags ${ids}`);
});

test('the roof mount, measured footprint and four surveyed corners survive project reload',()=>{
  const T=require('../ui/sim-tune.js'),base=F.settings({tags:{corners:{ids:[1,2,3,4],turns:[0,0,0,0]},robot:{id:5}}});
  Object.assign(base.tags.robot,{height:16,sizeMm:80,dx:2.5,dy:-3,yaw:28});
  base.robotSize.footprint={length:20,width:17};
  base.tags.corners.survey=F.layoutOf(base,12).corners.map(c=>({x:c.x+.4,y:c.y-.2,z:1,yaw:c.yaw+2}));
  const saved=F.settings(T.sanitize({fieldCamera:base}).fieldCamera),l=F.layoutOf(saved,12);
  assert.deepEqual(saved.robotSize.footprint,{length:20,width:17});
  assert.deepEqual([l.robot.height,l.robot.dx,l.robot.dy,l.robot.yaw],[16,2.5,-3,28]);
  assert.ok(Math.abs(l.robot.size-64/25.4)<1e-9);
  l.corners.forEach((c,i)=>{const m=base.tags.corners.survey[i];assert.ok(Math.abs(c.x-m.x)<.0001);assert.equal(c.yaw,m.yaw);});
});
