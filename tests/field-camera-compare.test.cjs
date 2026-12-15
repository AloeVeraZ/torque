'use strict';
// Calibrate → Field camera's comparison with Simulate's plan (DeckFieldTrack.routeCompare) on the kind of route Simulate
// plans: legs that go out and back along one line, and turns whose rate tapers off as they settle. A run that matches the
// plan, seen through a camera's noise, has nothing to report.
const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../ui/field-camera-track.js');
// A planned route at 30 Hz: forward 20 → 80 in along x = 24, a 180° turn whose rate tapers off, back to 40, then up to 100.
function plan(){
  const out=[];let t=0,x=24,y=20,h=90;const put=()=>out.push({t:+t.toFixed(4),x,y,heading:h});
  const drive=(to,v=50)=>{const d=to-y,s=Math.sign(d),L=Math.abs(d),acc=120;let done=0,speed=0;while(done<L-1e-6){const stop=speed*speed/(2*acc);speed=done+stop>=L?Math.max(4,speed-acc/30):Math.min(v,speed+acc/30);const step=Math.min(L-done,speed/30);done+=step;y+=s*step;t+=1/30;put();}};
  const turn=(by)=>{const target=h+by;while(Math.abs(target-h)>.05){const left=target-h,rate=Math.min(90,Math.max(1.5,Math.abs(left)*1.6));h+=Math.sign(left)*Math.min(Math.abs(left),rate/30);t+=1/30;put();}};
  const rest=s=>{for(let i=0;i<s*30;i++){t+=1/30;put();}};
  put();rest(.3);drive(80);rest(.5);turn(180);rest(.5);drive(40);drive(100);rest(2);
  return out;
}
const noisy=(p,{pos=.08,deg=.3,hz=14,seed=7}={})=>{let s=seed;const r=()=>{s=(s*16807)%2147483647;return s/2147483647-.5;};const out=[];
  for(let t=0;t<=p.at(-1).t;t+=1/hz){let i=p.findIndex(q=>q.t>=t);if(i<1)i=Math.max(1,i<0?p.length-1:1);const a=p[i-1],b=p[i],k=b.t>a.t?Math.min(1,Math.max(0,(t-a.t)/(b.t-a.t))):0;
    out.push({t:t+3,x:a.x+(b.x-a.x)*k+r()*2*pos,y:a.y+(b.y-a.y)*k+r()*2*pos,heading:a.heading+(b.heading-a.heading)*k+r()*2*deg});}return out;};
test('a run that matches an out-and-back plan, through camera noise, reports nothing',()=>{
  const p=plan();
  for(const seed of [1,7,42]){const res=T.routeCompare(p,noisy(p,{seed}));assert.deepEqual(res.findings.map(f=>f.text),[],`seed ${seed}`);}
});
test('a planned turn that tapers off is not an overshoot when the run does the same',()=>{
  const p=plan(),res=T.routeCompare(p,p);
  assert.deepEqual(res.findings.map(f=>f.text),[]);
  assert.ok(res.phases.filter(ph=>ph.kind==='turn').every(ph=>ph.overshootDeg<1),'no overshoot past where the plan settled');
});
test('a real overshoot is still found',()=>{
  const p=plan(),a=p.map(q=>({...q}));const end=a.findIndex(q=>q.heading>=269.9);
  for(let i=end;i<a.length&&i<end+90;i++)a[i].heading+=Math.sin(Math.min(1,(i-end)/20)*Math.PI/2)*12*(i<end+60?1:Math.max(0,1-(i-end-60)/30));
  const res=T.routeCompare(p,a);assert.ok(res.findings.some(f=>f.kind==='overshoots'&&/turned/.test(f.text)),res.findings.map(f=>f.text).join(' / ')||'none');
});
