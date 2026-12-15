'use strict';
// Calibrate → Field camera analysis (ui/field-camera-track.js): chassis numbers and route checks from the
// robot's tracked pose, on synthetic motion with known speeds, camera noise, jitter and dropped frames.
const test=require('node:test'),assert=require('node:assert/strict');
const K=require('../ui/field-camera-track.js');
const D2R=Math.PI/180;

function rng(seed){let a=seed>>>0;const u=()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};
  return {u,g:()=>{const a1=Math.max(u(),1e-12),a2=u();return Math.sqrt(-2*Math.log(a1))*Math.cos(2*Math.PI*a2);}};}
const near=(a,b,tol,msg)=>assert.ok(Math.abs(a/b-1)<=tol,`${msg}: ${a} vs ${b}`);

// Powered speed-up at `accel` to `top`, power cut at `cut`, then coasting at `decel` (a positive number) to rest.
function motion({top,accel,cut,decel,lead=.3,tail=.6}){
  return t=>{
    if(t<lead)return {q:0,v:0};
    const u=t-lead,tr=top/accel,uc=cut-lead;
    const pos=x=>x<tr?.5*accel*x*x:.5*accel*tr*tr+top*(x-tr),vel=x=>Math.min(top,accel*x);
    if(u<=uc)return {q:pos(u),v:vel(u)};
    const v0=vel(uc),q0=pos(uc),dt=Math.min(u-uc,v0/decel);
    return {q:q0+v0*dt-.5*decel*dt*dt,v:v0-decel*dt};
  };
}
// Camera samples at ~30 Hz with timing jitter, 4 % dropped frames, 0.1 in and 0.3° of noise.
function sample(fn,duration,seed,{hz=30,pos=.1,deg=.3}={}){
  const {u,g}=rng(seed),out=[];
  for(let t=0;t<=duration;t+=1/hz){const tt=t+(u()-.5)*.006;if(u()<.04)continue;const p=fn(tt);out.push({t:tt,x:p.x+pos*g(),y:p.y+pos*g(),heading:p.heading+deg*g()});}
  return out;
}
const C={top:50,accel:120,decel:40,cut:1.8};
const truth={coastIn:C.top**2/(2*C.decel),timeTo90:.9*C.top/C.accel};

test('smooth: velocity, acceleration and robot-frame speeds of a steady curve',()=>{
  const s=K.smooth(sample(t=>({x:10+20*t,y:30+5*t*t,heading:30}),2,1),{window:.8});
  const m=s[Math.floor(s.length/2)];
  near(m.vx,20,.05,'vx');near(m.vy,10*m.t,.05,'vy');
  const mid=s.slice(s.length>>2,(3*s.length)>>2);near(mid.reduce((a,p)=>a+p.ay,0)/mid.length,10,.15,'mean ay');
  const c=Math.cos(m.heading*D2R),sn=Math.sin(m.heading*D2R);
  assert.ok(Math.abs(m.forward-(m.vx*c+m.vy*sn))<1e-9&&Math.abs(m.left-(-m.vx*sn+m.vy*c))<1e-9);
  const w=K.smooth([{t:0,x:0,y:0,heading:170},{t:.1,x:0,y:0,heading:-175},{t:.2,x:0,y:0,heading:-160},{t:.3,x:0,y:0,heading:-145},{t:.4,x:0,y:0,heading:-130}]);
  assert.ok(Math.abs(w.at(-1).heading-230)<2,'heading unwrapped across ±180');
  assert.ok(Math.abs(w[2].turnRate-150)<10);
});

for(const [name,axis,sign,heading] of [['forward',  'forward',1,30],['strafe right','strafe',-1,-70]]){
  test(`straightRun ${name}: top speed, acceleration and coasting within 5 %`,t=>{
    const M=motion(C),h=heading*D2R,dir=axis==='forward'?[Math.cos(h),Math.sin(h)]:[-Math.sin(h)*sign,Math.cos(h)*sign];
    const s=sample(tt=>{const {q}=M(tt);return {x:40+dir[0]*q,y:60+dir[1]*q,heading};},C.cut+2,7);
    const r=K.straightRun(s,{power:.8,axis,sign,cutAt:C.cut});
    t.diagnostic(`top ${r.topSpeed.toFixed(2)}, accel ${r.accel.toFixed(1)}, to 90 % ${r.timeTo90.toFixed(3)} s, coast ${r.coastIn.toFixed(2)} in, decel ${r.coastDecel.toFixed(1)}`);
    assert.ok(r.ok,r.problems.join(' '));assert.equal(r.movedCommandedWay,true);
    near(r.topSpeed,C.top,.05,'top speed');near(r.accel,C.accel,.05,'accel');near(r.timeTo90,truth.timeTo90,.05,'time to 90 %');
    near(r.coastIn,truth.coastIn,.05,'coast');near(r.coastDecel,-C.decel,.05,'coast decel');
    assert.ok(Math.abs(r.sideDriftPerIn)<.02&&Math.abs(r.headingDriftDeg)<1.5);
  });
}

test('straightRun and turnRun: a first-order rise (a motor at constant power) gives the 10–90 % mean',t=>{
  const V=50,tau=.15,lead=.3,cut=1.8,decel=40,vc=V*(1-Math.exp(-(cut-lead)/tau));
  const q=tt=>{if(tt<lead)return 0;const u=Math.min(tt,cut)-lead;let d=V*(u-tau*(1-Math.exp(-u/tau)));if(tt>cut){const dt=Math.min(tt-cut,vc/decel);d+=vc*dt-.5*decel*dt*dt;}return d;};
  const want={accel:.8*V/(tau*Math.log(9)),timeTo90:tau*Math.log(10)};
  const r=K.straightRun(sample(tt=>({x:30+q(tt),y:50,heading:0}),cut+2,31),{cutAt:cut});
  t.diagnostic(`drive: accel ${r.accel.toFixed(1)} (want ${want.accel.toFixed(1)}), to 90 % ${r.timeTo90.toFixed(3)} s (want ${want.timeTo90.toFixed(3)})`);
  near(r.accel,want.accel,.05,'accel');near(r.timeTo90,want.timeTo90,.05,'time to 90 %');near(r.topSpeed,V,.05,'top');
  const W=240,qa=tt=>q(tt)*W/V;
  const tr=K.turnRun(sample(tt=>({x:72,y:72,heading:qa(tt)}),cut+2,32),{cutAt:cut});
  t.diagnostic(`turn: ang accel ${tr.angAccelDegS2.toFixed(0)} (want ${(want.accel*W/V).toFixed(0)})`);
  near(tr.angAccelDegS2,want.accel*W/V,.05,'angular accel');
});

test('straightRun: a robot that drives backwards when told forwards is flagged',()=>{
  const M=motion(C),s=sample(tt=>({x:100-M(tt).q,y:70,heading:0}),C.cut+2,8);
  const r=K.straightRun(s,{axis:'forward',sign:1,cutAt:C.cut});
  assert.equal(r.ok,false);assert.equal(r.movedCommandedWay,false);
  assert.ok(r.problems.some(p=>/drove backwards when it was told to drive forwards/.test(p)),r.problems.join(' '));
  near(r.topSpeed,C.top,.05,'still measured');
});

test('straightRun: a strafe that goes forwards is flagged, and side drift is measured',()=>{
  const M=motion(C),s=sample(tt=>({x:20+M(tt).q,y:70,heading:0}),C.cut+2,9);
  const r=K.straightRun(s,{axis:'strafe',sign:1,cutAt:C.cut});
  assert.equal(r.movedCommandedWay,false);assert.ok(r.problems.some(p=>/when it was told to strafe left/.test(p)));
  const d=sample(tt=>{const q=M(tt).q;return {x:20+q,y:70+q*.08,heading:0};},C.cut+2,10);
  const r2=K.straightRun(d,{cutAt:C.cut});
  assert.ok(Math.abs(r2.sideDriftPerIn-.08)<.01,`${r2.sideDriftPerIn}`);assert.ok(r2.problems.some(p=>/drifted .* to the left/.test(p)));
});

test('turnRun: rate, angular acceleration and coasting within 5 %, IMU scale and sign',t=>{
  const T={top:240,accel:600,decel:600,cut:1.5},M=motion(T),h0=40;
  const s=sample(tt=>({x:72,y:72,heading:h0-M(tt).q}),T.cut+1.5,11);
  const {g}=rng(12),imu=[];for(let tt=0;tt<=T.cut+1.5;tt+=.02)imu.push({t:tt,yawDeg:(((-(h0-M(tt).q)/1.04+17+.05*g())%360)+540)%360-180});
  const r=K.turnRun(s,{power:.6,sign:-1,cutAt:T.cut,imu});
  t.diagnostic(`rate ${r.rateDegS.toFixed(1)}, ang accel ${r.angAccelDegS2.toFixed(0)}, coast ${r.coastDeg.toFixed(2)}°, imu ${r.imuScale.toFixed(4)} × ${r.imuSign}`);
  assert.ok(r.ok,r.problems.join(' '));assert.equal(r.direction,'clockwise');
  near(r.rateDegS,T.top,.05,'rate');near(r.angAccelDegS2,T.accel,.05,'angular accel');near(r.coastDeg,T.top**2/(2*T.decel),.05,'coast');
  near(r.imuScale,1.04,.01,'imu scale');assert.equal(r.imuSign,-1);
  assert.ok(r.problems.some(p=>/opposite way/.test(p)));
  const wrong=K.turnRun(s,{sign:1,cutAt:T.cut});assert.equal(wrong.wrongWay,true);assert.ok(wrong.problems.some(p=>/turned clockwise when it was told to turn counter-clockwise/.test(p)));
});

// A route: drive +X 48 in, stop, turn 90° counter-clockwise, stop, drive +Y 36 in.
function trapezoid(D,V,a){const tr=V/a;if(D<V*tr){const tt=Math.sqrt(D/a);return {T:2*tt,s:t=>t<tt?.5*a*t*t:D-.5*a*(2*tt-t)**2};}
  const tc=(D-V*tr)/V;return {T:2*tr+tc,s:t=>t<tr?.5*a*t*t:t<tr+tc?.5*a*tr*tr+V*(t-tr):D-.5*a*(2*tr+tc-t)**2};}
function route({speed=1,turnSign=1,drift=0,turnRate=1}={}){
  const legs=[];let x=24,y=24,h=0;
  const drive=(dx,dy,D)=>{const P=trapezoid(D,40*speed,80),sx=x,sy=y,hh=h;legs.push({T:P.T,f:t=>{const s=P.s(Math.min(t,P.T)),k=s/D;return {x:sx+dx*s-dy*drift*k,y:sy+dy*s+dx*drift*k,heading:hh};}});x+=dx*D-dy*drift;y+=dy*D+dx*drift;};
  const turn=deg=>{const P=trapezoid(Math.abs(deg),150*turnRate,600),h0=h,sg=Math.sign(deg),px=x,py=y;legs.push({T:P.T,f:t=>({x:px,y:py,heading:h0+sg*P.s(Math.min(t,P.T))})});h+=deg;};
  const wait=T=>{const p={x,y,heading:h};legs.push({T,f:()=>({...p})});};
  wait(.5);drive(1,0,48);wait(.4);turn(90*turnSign);wait(.4);
  const c=Math.cos(h*D2R),s=Math.sin(h*D2R);drive(c,s,36);wait(.8);
  const total=legs.reduce((a,l)=>a+l.T,0);
  return {total,at:t=>{for(const l of legs){if(t<=l.T)return l.f(t);t-=l.T;}const l=legs.at(-1);return l.f(l.T);}};
}
const planned=(()=>{const R=route(),out=[];for(let t=0;t<=R.total;t+=.02)out.push({t:t+3,...R.at(t)});return out;})();
const run=(opts,seed)=>{const R=route(opts);return sample(R.at,R.total,seed);};
const kinds=r=>r.findings.map(f=>f.kind);

test('routeCompare: the plan against itself plus camera noise finds nothing',()=>{
  const r=K.routeCompare(planned,run({},21));
  assert.deepEqual(kinds(r),[],JSON.stringify(r.findings));
  assert.deepEqual(r.phases.map(p=>p.kind),['straight','turn','straight']);
  assert.ok(r.endError.in<1&&r.maxDeviation.in<1);
});

test('routeCompare: a turn made the wrong way',()=>{
  const r=K.routeCompare(planned,run({turnSign:-1},22));
  assert.ok(kinds(r).includes('turns-wrong-way'),JSON.stringify(kinds(r)));
  const f=r.findings.find(f=>f.kind==='turns-wrong-way');
  assert.ok(Math.abs(f.at.x-72)<3&&Math.abs(f.at.y-24)<3);assert.equal(f.suggest.what,'heading');
  assert.ok(/turned clockwise when Simulate planned a 90° turn counter-clockwise/.test(f.text),f.text);
  assert.ok(r.phases[1].wrongWay);
});

test('routeCompare: a robot at 70 % speed',()=>{
  const r=K.routeCompare(planned,run({speed:.7},23));
  const slow=r.findings.filter(f=>f.kind==='too-slow');
  assert.equal(slow.length,2,JSON.stringify(kinds(r)));
  slow.forEach(f=>{near(f.size,.7,.05,'speed ratio');near(f.suggest.factor,1/.7,.05,'factor');assert.equal(f.suggest.what,'drive speed');});
  assert.ok(!kinds(r).includes('ends-off')&&!kinds(r).includes('turns-wrong-way'),JSON.stringify(kinds(r)));
  assert.ok(r.phases[0].lagS>.2,'behind the plan in time');
});

test('routeCompare: a sideways drift',()=>{
  const r=K.routeCompare(planned,run({drift:4},24));
  const d=r.findings.filter(f=>f.kind==='drifts');
  assert.ok(d.length>=1,JSON.stringify(kinds(r)));
  near(d[0].size,4,.15,'drift');assert.ok(/to the left/.test(d[0].text));
  assert.ok(Math.abs(r.phases[0].lateralIn-4)<.6);
});

test('routeCompare: slow turns',()=>{
  const r=K.routeCompare(planned,run({turnRate:.6},25));
  const f=r.findings.find(f=>f.kind==='turns-slowly');assert.ok(f,JSON.stringify(kinds(r)));near(f.suggest.factor,1/.6,.08,'turn factor');
});
