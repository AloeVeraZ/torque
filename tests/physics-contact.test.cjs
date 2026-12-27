'use strict';
// What the simulated robot runs into on an empty field: walls, no-go zones and loose pieces (tools/simulation/physics/contact.js).
const {test,before}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const bundle=path.join(__dirname,'../sim-runtime/torque-physics.cjs'),options={skip:fs.existsSync(bundle)?false:'run node tools/simulation/physics.cjs first'};
const D=options.skip?null:require(bundle);before(()=>D?.init());
const SPEC={length:17,width:17,heightIn:12,massLb:23.5,driveRpm:312,deckWheelMm:104,deckDriveMotors:4,drivetrain:'mecanum'},HALF=72;
const piece=(id,x,y,more={})=>({id,color:'yellow',r:1.4,pos:{x,y},z:0,vel:{x:0,y:0},vz:0,state:{kind:'ground'},...more});
function world({spec={},x=0,y=0,degrees=0,balls=[],zones=[]}={}){const w=D.createWorld({game:'empty',spec:{...SPEC,...spec},bounds:{halfX:HALF,halfY:HALF}});
  Object.assign(w.robots[0],{pos:{x,y},heading:degrees*Math.PI/180});w.balls=balls;w.deckPolygons=zones;return w;}
// How far the robot's outline is from the nearest wall; below 0 it is in it.
function gap(w){const r=w.robots[0],f=D.footprintExtents(r.spec),c=Math.cos(r.heading),s=Math.sin(r.heading);
  return Math.min(...[[f.front,f.half],[f.front,-f.half],[-f.rear,f.half],[-f.rear,-f.half]].flatMap(([a,b])=>[HALF-Math.abs(r.pos.x+a*c-b*s),HALF-Math.abs(r.pos.y+a*s+b*c)]));}
const run=(w,input,ticks,each)=>{for(let i=0;i<ticks;i++){D.step(w,input);each?.(w.robots[0],i);}return w.robots[0];};

test('a robot stops at the wall and never inside it: square on, at an angle and in a corner',options,()=>{
  for(const spec of [{},{massLb:5},{massLb:100},{driveRpm:1000,massLb:9},{drivetrain:'tank'},{drivetrain:'swerve'},{deckIntakeReach:3}])
    for(const at of [{x:0},{x:.31},{x:.77},{x:30,degrees:30},{x:30,degrees:70},{x:30,y:30,degrees:45},{x:30,y:36,degrees:40}]){
      const w=world({spec,...at});let deepest=1;const r=run(w,{forward:1},150,()=>{deepest=Math.min(deepest,gap(w));});
      const what=JSON.stringify([spec,at]);assert.ok(deepest>-.05,`${what} went ${deepest} in`);assert.ok(gap(w)<.05,`${what} stopped ${gap(w)} short`);assert.ok(Math.hypot(r.vel.x,r.vel.y)<.01);run(w,{},30);assert.ok(Math.abs(gap(w))<.05);D.dispose(w);}
});
test('a robot meeting a wall at an angle turns square to it',options,()=>{const w=world({x:30,degrees:30}),r=run(w,{forward:1},180);assert.ok(Math.abs(r.heading)<.001,String(r.heading));D.dispose(w);});
test('zones that touch are one wall: a robot slides along them without catching where they meet',options,()=>{
  const slide=zones=>{const w=world({x:11.4,y:-45,degrees:90,zones});let slowest=Infinity;const r=run(w,{forward:.7,left:-.3},120,(r,i)=>{if(i>40)slowest=Math.min(slowest,r.vel.y);});assert.ok(r.pos.y>25);assert.ok(r.pos.x+8.5<20.05);D.dispose(w);return slowest;};
  const one=slide([[20,-60,40,-60,40,60,20,60]]);
  for(const zones of [[[20,-60,40,-60,40,3,20,3],[20,3,40,3,40,60,20,60]],[[20,-60,40,-60,40,3,20,3],[20,3,60,3,60,60,20,60]],[[20,-60,40,-60,40,60],[40,60,20,60,20,-60]]])assert.ok(Math.abs(slide(zones)-one)<1,`${slide(zones)} in/s, one zone ${one}`);
});
test('a zone with a dent keeps its dent, and changing the zones counts at once',options,()=>{
  const U=[20,-40,60,-40,60,40,20,40,20,20,45,20,45,-20,20,-20],w=world({zones:[U]}),r=run(w,{forward:.5},180);assert.ok(Math.abs(r.pos.x+8.5-45)<.05,'into the dent: '+r.pos.x);
  Object.assign(r,{pos:{x:0,y:0},vel:{x:0,y:0}});w.deckPolygons=[[20,-10,30,-10,30,10,20,10]];run(w,{forward:.5},120);assert.ok(Math.abs(r.pos.x+8.5-20)<.05);
  w.deckPolygons=[];run(w,{forward:.5},60);assert.ok(r.pos.x>30);D.dispose(w);
});
test('a piece caught against the wall keeps the robot its own width away',options,()=>{
  for(const [massLb,r,power] of [[5,1.4,1],[23.5,1.4,.3],[23.5,1.8,.3],[23.5,1.4,1],[42,1.4,.3]]){const w=world({spec:{massLb},x:30,balls:[piece(0,HALF-r,0,{r})]});run(w,{forward:power},240);
    const held=gap(w);assert.ok(Math.abs(held-2*r)<.2,`${massLb} lb at ${power}: ${held}`);assert.ok(Math.abs(w.balls[0].pos.y)<.5,'not squeezed out');D.dispose(w);}
});
test('a robot pushes a loose piece along and is hardly slowed by it',options,()=>{
  const w=world({x:-40,balls:[piece(0,-20,0)]}),r=run(w,{forward:.5},90);assert.ok(w.balls[0].pos.x>r.pos.x+8.5);assert.ok(w.balls[0].pos.x>5);assert.ok(r.vel.x>.45*D.driveParams(SPEC).maxSpeed);D.dispose(w);
});
test('pieces rest where they are, roll to a stop and bounce',options,()=>{
  const w=world({x:-50,balls:[piece(0,0,0),piece(1,0,20,{vel:{x:40,y:0}}),piece(2,0,40,{z:24,state:{kind:'flight'}})]});let top=0,down=false;
  run(w,{},300,()=>{const b=w.balls[2];if(b.z<.5)down=true;if(down)top=Math.max(top,b.z);});
  assert.ok(Math.hypot(w.balls[0].pos.x,w.balls[0].pos.y)<.01);assert.ok(w.balls[1].pos.x>10&&w.balls[1].pos.x<40,'rolled '+w.balls[1].pos.x);assert.ok(Math.hypot(w.balls[1].vel.x,w.balls[1].vel.y)<.01);assert.ok(top>5&&top<9,'bounced to '+top);D.dispose(w);
});
test('the plain fields are the truth: whoever writes a robot or a piece between ticks is obeyed',options,()=>{
  const w=world({balls:[piece(0,30,30)]});run(w,{},5);const r=w.robots[0];r.pos={x:-30,y:12};r.heading=1;r.vel={x:20,y:0};Object.assign(w.balls[0],{pos:{x:-60,y:-60},z:8,vel:{x:30,y:0}});
  D.step(w,{float:true});assert.ok(Math.abs(r.pos.x+30)<.5&&Math.abs(r.pos.y-12)<.1);assert.ok(Math.abs(r.heading-1)<.01);assert.ok(r.vel.x>15);assert.ok(Math.abs(w.balls[0].pos.x+59.5)<.1);
  w.balls=[];D.step(w,{});assert.deepEqual(w.balls,[]);w.balls=[piece(7,10,10)];D.step(w,{});assert.ok(Math.abs(w.balls[0].pos.x-10)<.01);D.dispose(w);
});
test('intake boxes stick out of the robot, unless its shape comes from CAD',options,()=>{
  const box={reach:3,width:8,height:5},spec={...SPEC,length:15,width:16};
  assert.deepEqual(D.footprintExtents(spec),{front:7.5,rear:7.5,half:8});assert.deepEqual(D.footprintExtents({...spec,deckIntakeReach:3}),{front:10.5,rear:7.5,half:8});
  assert.deepEqual(D.footprintExtents({...spec,deckIntakeBoxes:{back:box,left:box}}),{front:7.5,rear:10.5,half:11});assert.deepEqual(D.footprintExtents({...spec,deckBodyOnly:true,deckIntakeBoxes:{front:box}}),{front:7.5,rear:7.5,half:8});
});
test('worlds can be put away at any time, twice, and used again',options,()=>{
  const fresh=world();D.dispose(fresh);const w=world();run(w,{forward:1},3);D.dispose(w);D.dispose(w);const x=w.robots[0].pos.x;run(w,{forward:1},3);assert.ok(w.robots[0].pos.x>x);D.dispose(w);
  assert.throws(()=>D.createWorld({game:'nowhere',spec:SPEC}),/no field named nowhere/);
});
test('a robot set down partly in a wall slides out without turning',options,()=>{for(const at of [{x:68,y:-60,degrees:150},{x:-70,degrees:20},{y:71,degrees:90}]){
  const w=world(at),r=run(w,{},30);assert.ok(Math.abs(r.heading-at.degrees*Math.PI/180)<.01,`${JSON.stringify(at)} turned to ${r.heading*180/Math.PI}`);assert.ok(Math.abs(gap(w))<.05,`${gap(w)} in from the wall`);D.dispose(w);}});
