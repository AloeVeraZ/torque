'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),sync=require('../ui/hub-tuning-sync.js'),history=require('../ui/calibration-history.js');
const time=n=>new Date(1700000000000+n).toISOString(),progress=(id,n)=>({at:time(n),options:{},rows:{[id]:{updatedAt:time(n),state:'done',run:{}}}});
test('merges independent rows without replacing a newer repair and deduplicates runs',()=>{
  const r={id:'general',source:'control-hub',at:time(2)},a={config:'a',runs:[r],progress:progress('checks',3)},b={config:'a',runs:[r],progress:progress('wheels',2)};
  b.progress.rows.checks={updatedAt:time(1),state:'stopped'};
  const v=sync.merge(a,b,history);assert.deepEqual(v.progress.rows.checks,a.progress.rows.checks);
  assert.deepEqual(v.progress.rows.wheels,b.progress.rows.wheels);assert.deepEqual(v.runs,[r]);
});
test('a pull completing after a hub swap cannot write or restore into the new session',async()=>{
  let serial='ONE',finish,restores=0;const values=new Map(),calls=[];
  const tick=sync.create({target:()=>({serial,config:'cfg',setupId:'same',connection:serial}),busy:()=>false,
    storage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},history,
    restore:()=>restores++,status(){},transfer:(action,t)=>{calls.push([action,t.serial]);return new Promise(r=>finish=r);}});
  const old=tick({progress:progress('checks',1)});serial='TWO';await tick();finish({record:null});await old;
  const next=tick();finish({record:null});await next;assert.deepEqual(calls,[['tuning-read','ONE'],['tuning-read','TWO']]);assert.equal(restores,0);assert.equal(values.size,1);
});

test('a failed write stays queued, and a newer checkpoint survives an in-flight write',async()=>{
  const t={serial:'ONE',setupId:'kit',config:'cfg',connection:1};
  const values=new Map(),status=[],writes=[];
  const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let remote=null,attempt=0,writing,finish;
  const started=new Promise(resolve=>{writing=resolve;});
  const tick=sync.create({target:()=>t,busy:()=>false,history,storage,restore(){},status:text=>status.push(text),
    transfer:async(action,data)=>{
      if(action==='tuning-read')return {record:remote};
      attempt++;
      if(attempt===1)throw Error('Cable disconnected.');
      if(attempt===2){writing();await new Promise(resolve=>{finish=resolve;});}
      remote=data.record;writes.push(remote);return {record:remote};
    }});
  await tick({progress:progress('checks',1)});
  assert.match(status.at(-1),/will retry.*Cable disconnected/);
  assert.equal(values.size,1);
  const saving=tick({progress:progress('wheels',2)});
  await started;
  await tick({progress:progress('turn',3)});
  finish();await saving;
  assert.equal(values.size,1);
  await tick();
  assert.equal(values.size,0);
  assert.deepEqual(Object.keys(writes[0].progress.rows),['checks','wheels']);
  assert.deepEqual(Object.keys(remote.progress.rows),['checks','wheels','turn']);
});
