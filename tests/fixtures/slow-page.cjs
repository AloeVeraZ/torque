'use strict';
// A page of Torque on a slow computer, with a clock of its own so a run of minutes takes a moment: every setInterval callback comes
// `late` times its period apart, and setTimeout, performance.now and Date.now keep the page's time.
// load(file, page, module): runs ui/<file> as a page's script tag does, with those timers. until(done): lets time pass until done() is true.
const fs=require('node:fs'),path=require('node:path');
module.exports=({late=1}={})=>{let T=0,id=0;const queue=new Map(),add=x=>{queue.set(++id,x);return id;},began=Date.now();
  const clear=n=>{queue.delete(n);},page={performance:{now:()=>T},Date:class extends Date{constructor(...a){super(...(a.length?a:[began+T]));}static now(){return began+T;}},
    setTimeout:(fn,ms=0)=>add({at:T+Math.max(0,ms),fn}),setInterval:(fn,ms)=>add({at:T+ms*late,every:ms*late,fn}),clearTimeout:clear,clearInterval:clear};
  const names=Object.keys(page);
  return {now:()=>T,setInterval:page.setInterval,
    load(file,globals,document){new Function('globalThis','module','document',...names,fs.readFileSync(path.join(__dirname,'../../ui',file),'utf8'))(globals,undefined,document,...names.map(n=>page[n]));return globals;},
    async until(done,limit=3600000){let idle=0;for(;;){await new Promise(setImmediate);if(done())return T;await new Promise(setImmediate);
      let next=null;for(const [n,x] of queue)if(!next||x.at<queue.get(next).at)next=n;
      if(next===null&&++idle<20)continue;if(next===null)throw Error('The page waits for nothing, and never ends.');idle=0;const x=queue.get(next);T=Math.max(T,x.at);if(T>limit)throw Error(`Not done after ${limit/1000} s of the page's time.`);
      if(x.every)x.at=T+x.every;else queue.delete(next);x.fn();}}};};
