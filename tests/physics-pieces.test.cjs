'use strict';
// Torque's own BIOBUZZ pieces: what tips a hive, what an intake takes, and that a throw reaches the raised cell.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const FIELD=require('../ui/field-biobuzz.js'),host=path.join(__dirname,'../sim-runtime/torque-physics.cjs'),options={skip:!fs.existsSync(host)&&'the simulator physics is not built'};
let D;test.before(async()=>{if(options.skip)return;D=require(host);await D.init();});
const SPEC={drivetrain:'mecanum',length:17,width:17,heightIn:14,massLb:24,driveRpm:312,ballStorage:8,deckCaps:{pollen:4,nectar:4},deckShooterPieces:['both'],deckLaunch:[[0,0]]},TURN=Math.PI/180,DT=1/60;
const box=(more={})=>({front:{reach:5,width:15,height:5,...more}});
function world({x=72,y:py=20,degrees=0}={},spec={}){const w=D.createWorld({game:'biobuzz',alliance:'red',spec:{...SPEC,...spec}});Object.assign(w.robots[0],{pos:{x:x-72,y:py-72},heading:degrees*TURN});w.robots[0].hopper.length=0;for(const b of w.balls)if(b.state.kind==='held')b.state={kind:'stock',alliance:'red'};return w;}
const spare=(w,color)=>w.balls.find(b=>b.color===color&&b.state.kind==='stock');
function put(w,color,x,y,z=0){const b=spare(w,color)||w.balls.find(b=>b.color===color&&b.state.kind==='ground'&&!b.used);b.used=true;b.pos={x:x-72,y:y-72};b.vel={x:0,y:0};b.z=z;b.vz=0;b.state={kind:z?'flight':'ground'};return b;}
const run=(w,ticks,input={},each)=>{for(let i=0;i<ticks;i++){D.step(w,input);each?.(i);}};
// Drops pieces one by one into red's raised (south) cell.
function fill(w,colors){for(const [i,c] of colors.entries()){const b=put(w,c,54+(i%4)*3.5,60.5,54);b.vel={x:0,y:20};run(w,12);}run(w,60);}

test('a hive tips at the weights the notes give, scores 20 and empties its cell',options,()=>{
  const P='yellow',N='red',times=[];
  // Three nectar lie in it from the start.
  for(const [more,tips] of [[[P,P],0],[[P,P,P],1],[[N],0],[[N,N],1],[[P,P,P,P,P],1]]){const w=world();fill(w,more);const h=w.biobuzz.hives.red;let t=0;while(h.swing&&t<300){run(w,1);t++;}run(w,300);
    assert.equal(h.tips,tips,`3 nectar and ${more.join()}`);assert.equal(h.up,tips?'north':'south');assert.equal(w.biobuzz.points.red,20*tips);if(tips)times.push(t*DT);
    if(tips)assert.ok(h.contents.length<=1,'the pieces slid out: '+h.contents.length);else assert.equal(h.contents.length,3+more.length);assert.equal(w.biobuzz.hives.blue.tips,0);D.dispose(w);}
  assert.ok(Math.max(...times)<3.3,times.join());
  for(const n of [7,8]){const w=world();for(const b of w.balls)if(b.state.el==='hive:red'){b.state={kind:'stock',alliance:'red'};b.used=true;}fill(w,Array(n).fill(P));run(w,300);assert.equal(w.biobuzz.hives.red.tips,n===8?1:0,n+' pollen');D.dispose(w);}
});
test('an intake takes what touches it, where it is, as much as fits, and only while it runs',options,()=>{
  const at=(x,y,spec,intake=true,color='yellow',input={})=>{const w=world({x:72,y:20},{deckIntakeBoxes:box(),...spec}),b=put(w,color,x,y);run(w,40,{intake,...input});const got=b.state.kind==='held';D.dispose(w);return got;};
  assert.ok(at(72+8.5+5+1.4,20));assert.ok(at(72+8.5+5+1.4,26),'near the end of the mouth');assert.ok(!at(72+8.5+5+1.4,30),'past its end');
  assert.ok(at(72+8.5+5+.3,20+7.5+1.4),'a ball grazing the roller end touches the intake');
  assert.ok(!at(72+8.5+5+1.4,20+7.5+1.4),'a ball diagonally beyond the end is out of reach');
  assert.ok(!at(72+8.5+5+1.4,20,{},false),'intake off');assert.ok(!at(72-8.5-1.5,20),'at the back');assert.ok(!at(72+8.5+5+3,20),'not touching');
  assert.ok(at(72+8.5+5+1.8,20,{},true,'red'),'nectar too');assert.ok(!at(72+8.5+5+1.8,20,{deckIntakeBoxes:box({height:3})},true,'red'),'too low for nectar');assert.ok(!at(72+8.5+5+1.4,20,{deckIntakeBoxes:box({off:true})}));
  const w=world({x:60,y:20},{deckIntakeBoxes:box()});for(let i=0;i<6;i++)put(w,'yellow',90+i*3,20);const r=w.robots[0];run(w,120,{intake:true,forward:.3});
  assert.equal(r.hopper.join(),'yellow,yellow,yellow,yellow','four pollen fit');assert.deepEqual(w.balls.filter(b=>b.state.kind==='held').map(b=>b.state.slot).sort(),[0,1,2,3]);D.dispose(w);
});
test('a ramp takes a flower’s pollen from the bottom, one after another; a sweeper takes none and nothing takes nectar there',options,()=>{
  const f=FIELD.flowers[0].at,reach=5,take=(kind,change=()=>{})=>{const w=world({x:f[0]+8.5+reach+1,y:f[1],degrees:180},{deckIntakeBoxes:box({flower:kind!=='sweeper'}),bbMech:{intake:{kind}}}),r=w.robots[0];Object.assign(r,{bbRampOut:kind==='ramp',bbRampAt:0});change(w,r);const seen=[];
    run(w,120,{intake:true},()=>{if(r.hopper.length!==seen.length)seen.push(w.tick);});const left=w.balls.filter(b=>b.state.el==='flower:0');D.dispose(w);return {n:seen.length,seen,left};};
  const got=take('ramp');assert.equal(got.n,4);assert.ok(got.seen.every((t,i)=>!i||t-got.seen[i-1]>=10),'one at a time: '+got.seen);assert.equal(got.left.length,0);
  assert.equal(take('siderollers').n,4);assert.equal(take('sweeper').n,0);assert.equal(take('ramp',(w,r)=>{r.bbRampOut=false;}).n,0,'the ramp is up');
  assert.equal(take('ramp',(w,r)=>{r.bbRampAt=99;}).n,0,'the ramp is still on its way');
  assert.equal(take('ramp',w=>{for(const b of w.balls)if(b.state.el==='flower:0')b.color='red';}).n,0,'nectar stays');
});
test('a throw reaches the raised cell from all over in front of it, one at a time, oldest first',options,()=>{
  const south={x:59.25-72,y:72-15.519*Math.cos(Math.PI/6)-72};
  for(const [x,y] of [[24,30],[59,34],[24,38],[90,30],[60,12],[110,20],[30,44]]){
    const w=world({x,y}),r=w.robots[0],h=w.biobuzz.hives.red;for(const b of w.balls)if(b.state.el==='hive:red')b.state={kind:'stock',alliance:'red'};
    const mine=[0,1,2,3].map(slot=>{const b=spare(w,'yellow');b.state={kind:'held',robot:0,slot};r.hopper.push('yellow');return b;});
    r.turretHeading=Math.atan2(south.y-r.pos.y,south.x-r.pos.x);const order=[];run(w,240,{fire:true,target:south},()=>{for(const b of mine)if(b.state.kind!=='held'&&!order.includes(b.id))order.push(b.id);});
    assert.deepEqual(order,mine.map(b=>b.id));assert.equal(h.contents.length,4,`from ${x}, ${y}`);assert.equal(r.hopper.length,0);D.dispose(w);}
  // Rolling toward the target, the speed is still the one solved for it; what the robot moves sideways goes along with the piece.
  const toward=forward=>{const w=world({x:20,y:20}),r=w.robots[0],b=spare(w,'yellow');run(w,60,{forward});b.state={kind:'held',robot:0,slot:0};r.hopper.push('yellow');r.turretHeading=0;D.step(w,{fire:true,forward,target:{x:r.pos.x+40,y:r.pos.y}});const u=b.vel.x;D.dispose(w);return u;};
  assert.ok(Math.abs(toward(.4)-toward(0))<1.5,`${toward(.4)} ${toward(0)}`);
  const go=forward=>{const w=world({x:20,y:20}),r=w.robots[0],b=spare(w,'yellow');run(w,60,{forward});b.state={kind:'held',robot:0,slot:0};r.hopper.push('yellow');r.turretHeading=Math.PI/2;const v=r.vel.x;D.step(w,{fire:true,forward,target:{x:r.pos.x,y:r.pos.y+40}});const u=b.vel.x;D.dispose(w);return [u,v];};
  const [still]=go(0),[u,v]=go(.6);assert.ok(Math.abs(still)<.01&&v>20&&Math.abs(u-v)<1,`${u} ${v}`);
});
test('a piece that leaves the field comes back in at the nearest wall, and parked ones stay parked',options,()=>{
  const w=world(),b=put(w,'yellow',72,130,20),parked=put(w,'yellow',72,72);Object.assign(parked,{pos:{x:-500,y:-500},state:{kind:'flight'}});b.vel={x:0,y:120};b.vz=60;run(w,240);
  assert.equal(b.state.kind,'ground');assert.ok(b.pos.y<71&&b.pos.y>40,String(b.pos.y));assert.ok(parked.pos.x<-400&&Number.isFinite(parked.z));D.dispose(w);
});
test('the automatic turret leads while strafing at half power, but an explicit angle stays under driver control',options,async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs');
  const e=new SimEngine({now:()=>0,emit(){}});
  await e.load({field:'biobuzz',alliance:'red',robot:{drivetrain:'mecanum',length:17,width:17,heightIn:12,massLb:23.5,driveRpm:312,intakeIn:0},
    start:{x:30,y:20,heading:90},mechanisms:{enabled:true,preload:{pollen:4}},sensors:{localization:'fused'}});
  try{
    const across={forward:0,strafe:-.5,turn:0};
    e.mechCmd={aim:true,turretDeg:12};
    for(let i=0;i<12;i++)e.tick({forward:0,strafe:0,turn:0});
    assert.equal(e.mech.aim(0),12);
    e.mechCmd={spin:true,aim:true,feed:true};
    for(let i=0;i<240;i++)e.tick(across);
    assert.equal(e.mechanismState().launched,4);
    assert.equal(e.mechanismState().landed,4);
  }finally{D.dispose(e.world);}
});

test('shooting and refilling part of a hopper preserves the pickup order',options,()=>{
  const w=world({x:72,y:20},{deckIntakeBoxes:box()}),r=w.robots[0],fire={fire:true,target:{x:30,y:-12}};
  try{
    const load=()=>{const b=put(w,'yellow',72+8.5+5+1.4,20);run(w,6,{intake:true});assert.equal(b.state.kind,'held');return b;};
    const first=load(),second=load(),third=load();
    D.step(w,fire);assert.equal(first.state.kind,'flight');
    const fourth=load();
    assert.deepEqual([second,third,fourth].map(b=>b.state.slot),[0,1,2]);
    D.step(w,fire);assert.equal(second.state.kind,'flight');assert.equal(third.state.kind,'held');
  }finally{D.dispose(w);}
});
test('a turret with its flywheel removed cannot launch in place of the working shooter',options,async()=>{
  const {SimEngine}=require('../src/sim-engine.cjs'),e=new SimEngine({now:()=>0,emit(){}});
  try{
    await e.load({field:'biobuzz',start:{x:30,y:20,heading:0},mechanisms:{enabled:true,preload:{pollen:1},
      shooters:[{type:'turret',flywheel:false,mount:'front'},{type:'turret',mount:'back'}]}});
    assert.equal(D.leadShot(e.world,{x:0,y:0}).i,1);
  }finally{e.dispose();}
});
