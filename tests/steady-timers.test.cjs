'use strict';
// ui/steady-timers.js: in a hidden tab whose own timers are asleep, the worker's ticks set the page's timers off on time, once each.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('while a run goes on in a hidden tab, the worker keeps every timer on time; otherwise the browser does',()=>{
  let now=0,run=true,worker,hide;const asleep=new Map(),posted=[],hits=[];let id=0;
  const sleep=fn=>{asleep.set(++id,fn);return id;},wake=i=>asleep.delete(i);
  const document={hidden:false,addEventListener:(_t,fn)=>{hide=fn;}};
  const w={document,performance:{now:()=>now},setTimeout:sleep,setInterval:sleep,clearTimeout:wake,clearInterval:wake,reportError:e=>{throw e;},
    Worker:function(){worker=this;this.postMessage=m=>posted.push(m);},deckRun:()=>run};
  w.window=w;vm.runInNewContext(fs.readFileSync(require.resolve('../ui/steady-timers.js'),'utf8'),w);
  const beat=w.setInterval(x=>hits.push(x+now),100,'beat '),gone=w.setTimeout(()=>hits.push('never'),50);w.setTimeout(()=>hits.push('once '+now),130);w.clearTimeout(gone);
  const ticks=n=>{for(let i=0;i<n;i++){now+=20;worker.onmessage();}};
  ticks(20);assert.deepEqual(hits,[],'shown: only the browser’s timers');now=0;
  document.hidden=true;hide();assert.deepEqual(posted,[true]);ticks(16);
  assert.deepEqual(hits,['beat 100','once 140','beat 200','beat 300']);
  asleep.get(beat)();assert.equal(hits.length,4,'the slowed browser’s own turn is not a second one');
  w.clearInterval(beat);ticks(10);assert.equal(hits.length,4);
  run=false;ticks(251);assert.deepEqual(posted,[true,false],'over: the worker rests');
});
