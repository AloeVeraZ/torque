'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {headingFinish,labLines}=require('../tools/pivot-lab/compare.cjs');
function mock(change=()=>({})){
  return async(angle,top,approach,n,profile)=>({turns:[angle,-angle].map(target=>({
    target,quiet:true,stalled:false,motion:.6,off:.45,peakPower:top,speed:160,cutRate:40,release:3,
    overshoot:0,error:n===1?1:0,...change(n,target,profile)
  }))});
}
const compare=(run,minimum=.18,baseline=false)=>headingFinish({},run,null,null,minimum,baseline);
test('lab fits once, freezes offsets, caps both directions and separates baseline',async()=>{
  const r=await compare(mock(),.18,true);
  assert.equal(r.problem,'');
  assert.equal(r.rounds.length,18);
  assert.deepEqual(r.rounds.slice(0,3).map(p=>p.lab),[1,1,1]);
  const rate=await compare(mock());
  assert.equal(rate.rounds.length,15);
  for(const p of rate.rounds.slice(1)){
    assert.equal(p.leftLead,.35);
    assert.equal(p.rightLead,-.35);
    assert.equal(p.minRolling,.18);
    assert.ok(p.top<=1&&p.angle>=20&&p.angle<=90);
  }
  assert.match(labLines(rate).join(' '),/Rate 90° 100%/);
  assert.equal(rate.approach,undefined);
});
test('lab stops on invalid feedback, stall, gross error or loss of quiet',async()=>{
  await assert.rejects(compare(mock(),null),/wheel starts/);
  for(const fault of [{quiet:false},{stalled:true},{motion:NaN},{error:7},{target:0},{overshoot:8}]){
    const r=await compare(mock(()=>fault));
    assert.ok(r.problem);
    assert.equal(r.rounds.length,1);
  }
  const r=await compare(mock(n=>n===2?{error:-3.5}:{}));
  assert.ok(r.problem);
  assert.ok(r.rounds.every(p=>p.top===.6));
  await assert.rejects(compare(async()=>{throw Error('Stopped')}),/Stopped/);
});
test('validation replays frozen settings across five angles without ramping the cap',async()=>{
  const r=await headingFinish({},mock(),null,null,.18,false,true);
  assert.equal(r.rounds.length,10);
  assert.equal(new Set(r.rounds.map(p=>p.angle)).size,5);
  assert.ok(r.rounds.every(p=>!p.learn&&p.top===.6&&p.coastTime===.042&&p.leftLead===(p.angle===90?1.1:.35)&&p.rightLead===(p.angle===90?1:-.25)));
});
