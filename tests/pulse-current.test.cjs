'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const I=require('../ui/imu-drive-cal.js');
const names=['rearR','frontR','rearL','frontL'];

async function sample(slot,current,changes={}){
  let time=0,id=null,listener;
  // The live display still shows current and motion from an earlier command.
  const values=Object.fromEntries(names.flatMap(n=>[
    ['m:'+n+':pos',800],['m:'+n+':power',.4],['m:'+n+':amps',1.2]
  ]));
  const link={values:()=>values,running:()=>true,send(line){
    if(line.startsWith('A\t'))id=Number(line.split('\t')[1]);
    return true;
  }};
  const clock={now:()=>time,wait:async ms=>{
    time+=ms/1000;
    const cp={id,done:true,problem:'',samples:[[0,1,2,3,4],[.2,21,22,23,24]],current,...changes};
    listener({t:time,cp:id===null?undefined:cp},values);
  }};
  const r=I.createRun({names,link,clock,boundedPulse:true,yaw:()=>0,imuName:'imu',
    listen(fn){listener=fn;return ()=>{};},portOf:n=>'Control Hub port '+names.indexOf(n)});
  return r.sample(names.map((_,i)=>Number(i===slot)),.2,.4);
}

test('a chassis pulse ties electrical and encoder evidence to its command and motor slot',async()=>{
  for(let slot=0;slot<names.length;slot++){
    const r=await sample(slot,{index:slot,idle:.003,during:[.23,.24]});
    assert.equal(r.ok,true,r.text);
    assert.deepEqual(Object.keys(r.current),[names[slot]]);
    const c=r.current[names[slot]];
    assert.equal(c.result,'on');
    assert.deepEqual(c.idle,[.003]);assert.deepEqual(c.during,[.23,.24]);
    assert.equal(c.samples,2);
    assert.deepEqual(r.e0,[1,2,3,4]);assert.deepEqual(r.e1,[21,22,23,24]);
  }
});

test('an empty port, missing readings, and readings from another motor cannot pass',async()=>{
  const cases=[
    [undefined,'unknown'],
    [{index:1,idle:.002,during:[1,1]},'unknown'],
    [{index:0,idle:null,during:[1,1]},'unknown'],
    [{index:0,idle:.002,during:['1',null,Infinity,-1,.2]},'unknown'],
    [{index:0,idle:.002,during:[0,.003]},'off']
  ];
  for(const [evidence,result] of cases){
    const r=await sample(0,evidence);
    assert.equal(r.ok,true,r.text);
    assert.equal(r.current[names[0]].result,result);
  }
});

test('the current limit names the port that tripped even when another motor was commanded',async()=>{
  const r=await sample(2,null,{problem:'A motor exceeded the current limit.',cutIndex:0});
  assert.equal(r.ok,false);assert.match(r.text,/rearR \(Control Hub port 0\).*current limit/);
});

// Over Wi-Fi a hiccup longer than Torque Debug's 300 ms watchdog cuts a pulse with nothing wrong on the robot.
// replies: what the hub says for each A line sent, in order. -> {r, sent (A lines), run}
async function cutPulse(replies,{stopAfter=null,running=()=>true}={}){
  let time=0,id=null,listener,run;const sent=[];
  const values=Object.fromEntries(names.flatMap(n=>[['m:'+n+':pos',800],['m:'+n+':power',0],['m:'+n+':amps',0]]));
  const link={values:()=>values,running:()=>running(sent),send(line){
    if(line.startsWith('A\t')){id=Number(line.split('\t')[1]);sent.push(line);if(stopAfter===sent.length)run.stop();}
    return true;}};
  const clock={now:()=>time,wait:async ms=>{
    time+=ms/1000;const reply=replies[Math.min(sent.length,replies.length)-1]||{};
    listener({t:time,cp:id===null?undefined:{id,done:true,problem:'',samples:[[0,1,2,3,4],[.2,21,22,23,24]],current:{index:0,idle:.003,during:[.23,.24]},...reply}},values);
  }};
  run=I.createRun({names,link,clock,boundedPulse:true,yaw:()=>0,imuName:'imu',listen(fn){listener=fn;return ()=>{};},portOf:n=>'Control Hub port '+names.indexOf(n)});
  return {r:await run.sample([1,0,0,0],.2,.4),sent};
}
const WATCHDOG={problem:'Torque Debug disconnected.',samples:[[0,1,2,3,4],[.01,9,2,3,4]]};
test('a cut heard only in a frame after the pulse’s X names the motor; one there before the run does not end it',async()=>{
  for(const early of [false,true]){
    let time=0,listener,driven=false,late=false;const values=Object.fromEntries(names.flatMap(n=>[['m:'+n+':pos',800],['m:'+n+':cut',0]])),cut='m:'+names[0]+':cut';
    const link={values:()=>values,running:()=>true,send(line){if(line.startsWith('M\t'))driven=true;else if(line==='X'&&driven)late=!early;return true;}};
    const clock={now:()=>time,wait:async ms=>{time+=ms/1000;listener({t:time},{...values,[cut]:late||early&&!driven?1:0});late=false;}};
    const run=I.createRun({names,link,clock,sim:true,yaw:()=>0,imuName:'imu',listen(fn){listener=fn;return ()=>{};}}),r=await run.sample([1,0,0,0],.2,.4);
    assert.equal(r.ok,early,r.text);if(!early)assert.match(r.text,new RegExp(names[0]+'.*current limit'));
  }
});
test('a pulse cut once by Torque Debug’s watchdog with the link up is sent again and completes',async()=>{
  const {r,sent}=await cutPulse([WATCHDOG,{}]);
  assert.equal(r.ok,true,r.text);assert.equal(sent.length,2);
  assert.notEqual(sent[0].split('\t')[1],sent[1].split('\t')[1],'a new pulse id');assert.deepEqual(r.e1,[21,22,23,24]);
  assert.ok(Math.abs(r.ran-.21)<1e-9,`the return pulse covers the cut part too: ${r.ran}`);
});
test('a watchdog cut is tried three times in all, and a stalled motor, a Stop or a lost link is never retried',async()=>{
  const thrice=await cutPulse([WATCHDOG,WATCHDOG,WATCHDOG,{}]);
  assert.equal(thrice.r.ok,false);assert.equal(thrice.sent.length,3);assert.match(thrice.r.text,/Torque Debug disconnected/);
  const stalled=await cutPulse([{...WATCHDOG,problem:'A motor exceeded the current limit.',cutIndex:0},{}]);
  assert.equal(stalled.r.ok,false);assert.equal(stalled.sent.length,1);assert.match(stalled.r.text,/current limit/);
  const stalledWatchdog=await cutPulse([{...WATCHDOG,cutIndex:0},{}]);
  assert.equal(stalledWatchdog.sent.length,1,'a cut naming a motor is that motor, whatever the words');
  const stopped=await cutPulse([WATCHDOG,{}],{stopAfter:1});
  assert.equal(stopped.r.ok,false);assert.equal(stopped.sent.length,1);assert.equal(stopped.r.stopped,true);
  const lost=await cutPulse([WATCHDOG,{}],{running:sent=>sent.length<1});
  assert.equal(lost.r.ok,false);assert.equal(lost.sent.length,1,'the link dropped with the cut: not retried');
});
