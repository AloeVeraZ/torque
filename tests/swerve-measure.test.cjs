'use strict';
require('./no-robot.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const C=require('../ui/sim-config.js'),W=require('../ui/sim-wiring.js'),T=require('../ui/sim-chassis-teleop.js'),M=require('../ui/swerve-measure.js');
const layouts=['coaxSwerve2','kiwiSwerve','coaxSwerve','diffSwerve2','diffSwerve3','diffSwerve','swerve2','swerve3','swerve'];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b);
const map=(modules,f)=>Object.fromEntries(modules.map((m,i)=>[m.key,f(m,i)]));
function chassis(drivetrain){
  const robot=C.robot({drivetrain},'ftc');
  return {modules:W.swerveFeedback({robot}).modules,positions:C.moduleLayout(robot),centre:C.turnCentre(robot)};
}
const motor=(m,x)=>({['m:'+m.drive.name+':pos']:x});
const pair=(m,x,y)=>({...motor(m,x),['m:'+m.second.name+':pos']:y});

// Use the simulator's drive mixer to produce the wheel directions, then
// read the movement back from the encoder deltas and measured angles.
for(const key of layouts)test(key+' measures translation and rotation, even with flipped modules',()=>{
  const {modules,positions,centre}=chassis(key);
  const pods=positions.map(p=>({x:p.x-centre.x,y:p.y-centre.y})),radius=Math.max(...pods.map(p=>Math.hypot(p.x,p.y)));
  for(const [forward,left,turn] of [[.3,0,0],[-.3,0,0],[0,.2,0],[0,-.2,0],[0,0,.25],[0,0,-.25],[.2,-.1,.2]]){
    const cmd={forward,left,turn},target=pods.map(()=>0);
    const initial=T.swerveDrive(pods,pods.map((_,i)=>i%2?0:180),target,cmd);
    const angles=initial.map(({target,flipped})=>target+(flipped?180:0));
    const wheels=T.swerveDrive(pods,angles,target,cmd);
    const inPerTick=map(modules,(_,i)=>(1+i)*.01),ticks=map(modules,(m,i)=>wheels[i].power*10/inPerTick[m.key]);
    const heading=turn*10/radius*180/Math.PI;
    const data={modules,positions,centre,ticks,angles:map(modules,(_,i)=>angles[i]),inPerTick};
    for(const out of [M.estimate(data),M.estimate({...data,heading})]){
      assert.ok(out.ok,out.problem);assert.equal(out.unit,'in');near(out.forward,forward*10);near(out.left,left*10);
      near(out.turn,heading);near(out.wheelTurn,heading);near(out.spread,0);
    }
  }
});

test('a centroid offset and a disagreement with the IMU are visible independently',()=>{
  const {modules}=chassis('coaxSwerve2'),positions={left:{x:5,y:9},right:{x:5,y:-3}};
  const row={modules,positions,centre:{x:5,y:3},angles:{left:0,right:0},ticks:{left:-100,right:100},inPerTick:.01};
  const r=M.estimate({...row,heading:0});near(r.left,0);near(r.forward,0);near(r.turn,0);
  near(r.wheelTurn,180/Math.PI/6);near(r.spread,1);assert.equal(r.source,'drive-encoders-imu');
  const bare=M.estimate({...row,inPerTick:null});assert.equal(bare.unit,'ticks');assert.equal(bare.turn,null);
  assert.equal(bare.wheelTurn,null);assert.equal(bare.source,'drive-encoders');
  for(const change of [{positions:{}},{positions:{left:{x:1,y:1},right:{x:1,y:1}}},{angles:{left:0}},{heading:NaN},
    {ticks:{left:12,right:NaN}},{inPerTick:-1},{inPerTick:{left:.1}},{modules:[modules[0],modules[0]]}]){
    assert.equal(M.estimate({...row,...change}).ok,false,JSON.stringify(change));
  }
});

test('a differential drive count removes steering and obeys both motor signs, even at rollover',()=>{
  const m=chassis('diffSwerve2').modules[0];
  for(const diffSteer of [-1,1])for(const diffDrive of [-1,1])for(const reversed of [-1,1]){
    const sign=M.driveSign(m,{diffSteer,diffDrive,diffTune:{tickSign:reversed*diffSteer}});
    const [a,b]=T.diffPowers({diffSteer,diffDrive},.1,.35);
    near(M.driveTicks(m,pair(m,Math.round(1000*reversed*a),Math.round(1000*reversed*b)),sign),350);
  }
  assert.equal(M.driveSign(m,{diffSteer:1,diffDrive:1}),null);
  assert.equal(M.driveTicks(m,pair(m,1,2),null),null);
  assert.equal(M.driveTicks(m,motor(m,50)),null);
  assert.equal(M.driveTicks(m,pair(m,-2147483640,14),1,pair(m,2147483640,18)),10);
  const start=pair(m,10,80);
  assert.equal(M.standTicks(m,pair(m,110,-20),1,start),100);
  assert.equal(M.standTicks(m,pair(m,-90,180),1,start),-100);
  for(const [a,b] of [[100,0],[0,-100],[100,-1],[100,-8],[1,-100],[100,100],[-100,-90]]){
    assert.equal(M.standTicks(m,pair(m,a+10,b+80),1,start),null);
    near(M.driveTicks(m,pair(m,a+10,b+80),1,start),(a-b)/2);
  }
  const p=chassis('coaxSwerve2').modules[1];
  assert.equal(M.driveSign(p,{enc:-1},true),1);
  assert.equal(M.driveSign(p,{enc:0}),null);
  assert.equal(M.driveTicks(p,motor(p,-11),-1),11);
  assert.equal(M.driveTicks(p,{},1),null);
});

function sweep(modules,weak,respond=x=>x,levels=[.25,.35,.45]){
  return levels.flatMap(power=>[1,-1].map(direction=>{
    const seconds=direction>0?.3:.25;
    const ticks=map(modules,m=>Math.round(2400*seconds*direction*(m.key===weak?respond(power,direction):power)));
    return {power,direction,ticks,seconds};
  }));
}

for(const key of layouts)test(key+' balances each weak pod without boosting it or slowing a healthy one',()=>{
  const {modules}=chassis(key);
  const clean=M.balance(modules,sweep(modules));
  assert.ok(clean.ok&&!clean.unsafe&&!clean.pending);assert.equal(clean.kept,.45);assert.equal(clean.weak,null);
  assert.deepEqual(clean.balance,map(modules,()=>1));
  for(const {key:weak} of modules)for(const limited of [false,true]){
    const respond=limited?duty=>Math.min(duty,.4):duty=>duty*.4;
    const rows=sweep(modules,weak,respond),r=M.balance(modules,rows);
    assert.equal(r.weak,weak);assert.equal(r.limited,limited);
    assert.ok(r.ok&&!r.unsafe&&!r.pending);
    assert.equal(r.kept,.45);assert.equal(r.failedPower,null);assert.ok(Math.abs(r.fraction-.4)<.005);
    assert.equal(M.balance(modules,rows.slice(0,2)).weak,null);
    for(const duty of [.25,.4,.7,1]){
      const speeds=modules.map(m=>{
        const actual=r.balance[m.key]*duty;assert.ok(actual<=duty&&actual>=.4*duty);
        return m.key===weak?respond(actual):actual;
      });
      for(const speed of speeds)assert.ok(Math.abs(speed-.4*duty)<.005);
    }
  }
});

test('already reduced drive duty is accounted for independently of measured speed',()=>{
  const {modules}=chassis('kiwiSwerve'),rows=sweep(modules,'front',p=>p*.4);
  for(const row of rows)row.sent=map(modules,m=>row.power*(m.key==='front'?.4:1));
  const r=M.balance(modules,rows);assert.ok(r.ok);assert.equal(r.weak,null);
  assert.deepEqual(r.balance,map(modules,()=>1));
});

test('a failed step keeps the last confirmed balance, a hard stop still forbids moving',()=>{
  const {modules}=chassis('diffSwerve3'),rows=sweep(modules,'front',p=>p*.4);
  const good=M.balance(modules,rows.slice(0,4));
  const pending=M.balance(modules,rows.slice(0,5));
  assert.equal(pending.pending,true);assert.equal(pending.kept,.35);assert.equal(pending.failedPower,null);
  for(const count of [NaN,0,-30,1,7,null]){
    const copy=structuredClone(rows);copy[4].ticks.backRight=count;
    const r=M.balance(modules,copy);assert.ok(r.ok&&r.unsafe&&!r.pending);
    assert.equal(r.failedPower,.45);assert.equal(r.kept,.35);assert.match(r.problem,/back right/i);
    assert.deepEqual(r.balance,good.balance);
  }
  const plateau=M.balance(modules,sweep(modules,'front',p=>Math.min(.35,p)));
  assert.ok(plateau.ok&&!plateau.unsafe);assert.equal(plateau.kept,.35);assert.equal(plateau.failedPower,.45);
  const drag=M.balance(modules,sweep(modules,'front',(p,d)=>p>.4&&d<0?.6*p:p));
  assert.ok(drag.ok&&!drag.unsafe);assert.equal(drag.kept,.35);assert.equal(drag.failedPower,.45);assert.equal(drag.weak,null);
  const silent=M.balance(modules,sweep(modules,'front',()=>0));assert.ok(silent.unsafe&&!silent.ok);
  assert.equal(silent.kept,null);assert.equal(silent.failedPower,.25);
  assert.ok(M.balance(modules,[rows[0],rows[0]]).unsafe);
  assert.ok(M.balance(modules,[...rows.slice(0,2),...rows.slice(0,2)]).unsafe);
  assert.equal(M.balance(modules,sweep(modules,'front',p=>Math.min(.55,p))).weak,null);
});
