'use strict';
// A browser slows a hidden tab's timers to one a second, then one a minute, and Torque Debug lets the motors go after 300 ms without
// a heartbeat. While a calibration runs on the robot (deckRun, ui/simulation.js) and the tab is hidden, this file, run again as a
// worker, ticks every 20 ms and the page's own timers go off on time from that. In a tab that shows, the browser's timers do it all.
if(typeof document==='undefined'){
  let tick=null;
  onmessage=e=>{clearInterval(tick);tick=e.data?setInterval(()=>postMessage(0),20):null;};
}else(()=>{
  const native={setTimeout,setInterval,clearTimeout,clearInterval},pending=new Map();
  let worker=null,ticking=false,quiet=0;
  function fire(id,t,args){
    if(t.every===null)pending.delete(id);else t.due=performance.now()+t.every;
    t.fn(...args);
  }
  const make=(start,repeats)=>(fn,ms,...args)=>{
    if(typeof fn!=='function')return start.call(window,fn,ms);
    const wait=Math.max(0,Number(ms)||0),t={fn,args,due:performance.now()+wait,every:repeats?Math.max(4,wait):null};
    // One the worker already set off is not due again when the slowed browser gets to it.
    const id=start.call(window,()=>{if(!ticking||performance.now()>=t.due-2)fire(id,t,args);},wait);
    pending.set(id,t);return id;
  };
  const clear=stop=>id=>{pending.delete(Number(id));stop.call(window,id);};
  window.setTimeout=make(native.setTimeout,false);window.setInterval=make(native.setInterval,true);
  window.clearTimeout=clear(native.clearTimeout);window.clearInterval=clear(native.clearInterval);
  function set(on){if(on===ticking||!worker)return;ticking=on;quiet=0;worker.postMessage(on);}
  function onTick(){
    if(!ticking)return;
    // The run's own ending still wants its timers for a moment.
    quiet=window.deckRun?.()?0:quiet+1;if(quiet>250)return set(false);
    const now=performance.now();
    for(const [id,t] of [...pending]){
      if(t.due>now||!pending.has(id))continue;
      if(t.every===null)native.clearTimeout.call(window,id);
      try{fire(id,t,t.args);}catch(e){reportError(e);}
    }
  }
  try{worker=new Worker('steady-timers.js');worker.onmessage=onTick;worker.onerror=()=>{ticking=false;worker=null;};}catch{/* Hidden tabs then run slowly, and the robot's own watchdog stops it. */}
  document.addEventListener('visibilitychange',()=>set(document.hidden&&!!window.deckRun?.()));
})();
