'use strict';
// When Torque's own op modes (Torque Debug, the Servo Test) are switched off on the robot. Putting one on is asked for by the
// page that needs it (src/main.cjs). This decides when it goes off again: once nothing needs it, after a grace period, so
// leaving a page and coming back within it builds nothing. The switching off itself is src/robot-link.cjs switchOff, passed in
// as off.
//   use(kind, host)     a page is using it there now: nothing switches it off.
//   release(kind)       the work is done, has failed or stopped, or the page was left: off after the grace period.
//   connected(host)     the robot is reached again (plugged back in, opened in Drive): whatever was left on goes off, unless
//                       it is needed by then, and then once that is released. A switch-off that failed is tried again here.
//   unplugged(host)     the robot has gone: a switch-off waiting for it waits for the next connection instead.
//   idle()              resolves once no switch-off is running, for anything that writes to the robot to wait on.
// Never while it is needed (needed(kind), asked before and during the switch-off), never while anything else sends or builds
// (busy(), asked again every retry ms), and one at a time. A failure is tried again after later ms, at most tries times a
// connection; then it waits for the next one. Nothing here throws to the page.
const KINDS=Object.freeze(['debug','servo']);
class OwnSwitch{
  // The timers are wrapped because a browser refuses its own setTimeout when it is called as a method of something else.
  constructor({kinds=KINDS,needed=()=>false,busy=()=>false,off,grace=30000,retry=5000,later=60000,tries=3,setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=timer=>clearTimeout(timer),log=()=>{}}={}){
    Object.assign(this,{kinds,needed,busy,off,grace,retry,later,tries,setTimer,clearTimer,log});
    // kind -> {host, timer}: one waiting switch-off a kind. hosts: where each was last used. failures: 'kind host' -> count.
    this.waiting=new Map();this.hosts=new Map();this.failures=new Map();this.chain=Promise.resolve();this.running=0;}
  use(kind,host){this.cancel(kind);if(host)this.hosts.set(kind,host);}
  release(kind,host=this.hosts.get(kind),ms=this.grace){if(!host)return;this.cancel(kind);this.hosts.set(kind,host);
    const timer=this.setTimer(()=>{if(this.waiting.get(kind)?.timer===timer)this.waiting.delete(kind);this.fire(kind,host);},ms);timer?.unref?.();this.waiting.set(kind,{host,timer});}
  connected(host){for(const kind of this.kinds){this.failures.delete(`${kind} ${host}`);
    // Needed now: its release has to know the robot, unless it is in use on another.
    if(this.needed(kind)){if(!this.hosts.has(kind))this.hosts.set(kind,host);}else if(!this.waiting.has(kind))this.release(kind,host);}}
  unplugged(host){for(const [kind,w] of [...this.waiting])if(w.host===host)this.cancel(kind);}
  cancel(kind){const w=this.waiting.get(kind);if(w){this.clearTimer(w.timer);this.waiting.delete(kind);}}
  pending(kind){return this.waiting.has(kind);}
  idle(){return this.chain;}
  fire(kind,host){
    if(this.needed(kind))return;
    // Something else is writing to or building on the robot: wait for it.
    if(this.busy()||this.running)return this.release(kind,host,this.retry);
    this.running++;
    this.chain=this.chain.then(async()=>{
      if(this.needed(kind))return;
      try{const r=await this.off(host,kind,{still:()=>!this.needed(kind)});this.failures.delete(`${kind} ${host}`);if(r?.changed)this.log(`${kind} switched off on ${host}`);}
      // Needed again part way: not a failure. It goes off when it is released again.
      catch(e){if(this.needed(kind))return;const key=`${kind} ${host}`,n=(this.failures.get(key)||0)+1;this.failures.set(key,n);this.log(`${kind} not switched off on ${host} (${n}): ${e?.message||e}`);
        if(n<this.tries&&!this.needed(kind))this.release(kind,host,this.later);}
    }).finally(()=>{this.running--;});
  }
}
module.exports={OwnSwitch,KINDS};
