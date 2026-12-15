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
