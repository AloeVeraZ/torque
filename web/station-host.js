'use strict';
// The website's ftcHost (src/ftc-preload.cjs on the desktop): the Driver Station page in Drive's frame reaches the robot through the
// page around it (web/station.js, window.TorqueStation). Everything that crosses is copied into this page's own objects, so the page's
// checks (instanceof Uint8Array and the like) hold. Opened by itself there is no station, and nothing is set up.
(()=>{
  let api=null;try{api=window.parent!==window&&window.parent.TorqueStation?.connect(window);}catch{}
  if(!api)return;
  // Read the same in-memory or folder settings as Drive in the host tab.
  window.TorquePreferenceStorage=window.parent.TorquePreferenceStorage;
  const own=v=>{if(v===null||typeof v!=='object')return v;try{return structuredClone(v);}catch{return v;}};
  const fail=e=>Error(e?.message||String(e));
  const ask=name=>(...args)=>new Promise((done,no)=>{try{Promise.resolve(api[name](...args)).then(v=>done(own(v)),e=>no(fail(e)));}catch(e){no(fail(e));}});
  const tell=name=>(...args)=>{try{api[name](...args);}catch{}};
  const listen=name=>fn=>api[name](v=>fn(own(v)));
  const host={};
  // controllerInput answers at once: Drive's gamepads are read on every poll of the Driver Station, never awaited.
  for(const name of Object.keys(api))host[name]=/^on[A-Z]/.test(name)?listen(name):['send','battery','connected','menuOpen','useConfiguration','controllerKey','controllerRelease'].includes(name)?tell(name):
    name==='controllerInput'?(...args)=>own(api[name](...args)):ask(name);
  // can MOVE THE ROBOT: the packets the station sends and hears, each a copy in the receiving page's own Uint8Array.
  host.onPacket=fn=>api.onPacket(bytes=>fn(new Uint8Array(bytes)));
  window.ftcHost=Object.freeze(host);
  if(typeof api.controllerInput==='function')pads(api,own);
})();

// can MOVE THE ROBOT: the robot page's half of src/controller-preload.cjs (its executeInMainWorld function, shell and fixtures false),
// so the Driver Station's User 1 and User 2 are the ones Settings → Controllers picked. Keep the two alike. Only on the website:
// (a) a swallowed controller key also goes to api.controllerKey, as the page around the frame never sees keys pressed in it, and blur
// and visibilitychange let go of every key; (b) a config over 500 ms old means that page stopped polling, so there are no gamepads;
// (c) if anything here throws, navigator.getGamepads stays the browser's own and Drive works as before; (d) Cmd lets go of every key;
// (e) while the waiting game shows, no key is swallowed.
function pads(api,own){
  const rest={count:1,slots:[null,null],pads:[null,null],paused:true,keyboardKeys:[]};
  const fresh=()=>{try{const next=own(api.controllerInput());if(next&&typeof next==='object')config=next;}catch{}return config;};
  const live=()=>Date.now()-config.at<=500;
  // done: set up to the end. Until then a listener added on the way does nothing, so a throw leaves the page as it was.
  let config=rest,done=false;const own0=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  try{
    fresh();
    const original=navigator.getGamepads?.bind(navigator)||(()=>[]),listeners=new Set();
    let previous=[null,null],cache=[null,null],ready=document.readyState==='complete',timestamp=performance.now();
    const editable=target=>target instanceof HTMLElement&&(target.isContentEditable||target.matches('textarea,select,[role="textbox"]')||target instanceof HTMLInputElement&&!['checkbox','radio','button','submit','reset','image','hidden'].includes(target.type));
    const getRaw=()=>{try{return Array.from(original()||[]);}catch{return [];}};
    const identity=slot=>{const p=config.pads?.[slot],source=config.slots?.[slot];return p&&source?JSON.stringify([p.id,source.index,p.mapping,p.axes.length,p.buttons.length]):'';};
    function gamepad(slot){
      const owner=identity(slot);if(!owner)return null;if(cache[slot]?.owner===owner)return cache[slot].pad;
      const initial=config.pads[slot],data=()=>live()&&identity(slot)===owner?config.pads[slot]:null;
      const axes=Array.from({length:initial.axes.length},()=>0);axes.forEach((_,i)=>Object.defineProperty(axes,i,{get:()=>data()?.axes[i]||0,enumerable:true}));Object.freeze(axes);
      const buttons=Object.freeze(initial.buttons.map((_,i)=>Object.freeze({get value(){return data()?.buttons[i]?.value||0;},get pressed(){return !!data()?.buttons[i]?.pressed;},get touched(){return !!data()?.buttons[i]?.touched;}})));
      const native=()=>{const source=config.slots?.[slot];return data()&&getRaw().find(p=>p?.id===source.id&&p.index===source.index);};
      const pad=Object.freeze({id:initial.id,index:slot,mapping:initial.mapping,get connected(){return !!data();},get timestamp(){return timestamp;},axes,buttons,touches:Object.freeze([]),get vibrationActuator(){return native()?.vibrationActuator||null;},get hapticActuators(){return native()?.hapticActuators||Object.freeze([]);}});
      cache[slot]={owner,pad};return pad;
    }
    // The page around the frame tells only of changes, so every read asks it for the config with its latest at.
    const projected=()=>{fresh();return live()?[gamepad(0),gamepad(1),null,null]:[null,null,null,null];};
    function events(){if(!ready)return;const current=projected();for(let slot=0;slot<2;slot++){const p=current[slot],old=previous[slot],source=identity(slot);if(old?.source!==source||old?.id!==p?.id){if(old){const event=new Event('gamepaddisconnected');Object.defineProperty(event,'gamepad',{value:old.pad});window.dispatchEvent(event);}if(p){const event=new Event('gamepadconnected');Object.defineProperty(event,'gamepad',{value:p});window.dispatchEvent(event);}}previous[slot]=p?{id:p.id,source,pad:p}:null;}}
    Object.defineProperty(navigator,'getGamepads',{value:projected,configurable:true});
    window.__deckControllerInput=Object.freeze({state:fresh,onState:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}});
    for(const type of ['keydown','keyup'])window.addEventListener(type,event=>{
      const code=event.code||(/^[a-z]$/i.test(event.key||'')?'Key'+event.key.toUpperCase():/^[0-9]$/.test(event.key||'')?'Digit'+event.key:({' ':'Space',Shift:'ShiftLeft','`':'Backquote'}[event.key]||event.key));
      // macOS sends no key-up for a key let go while Cmd is down, so Cmd lets go of them all: a held W would drive on.
      if(event.key==='Meta'&&type==='keydown'){release();return;}
      if(!done||!config.keyboardKeys?.includes(code))return;
      const pass=()=>{try{api.controllerKey({type,code,key:event.key,ctrl:event.ctrlKey,meta:event.metaKey,alt:event.altKey,repeat:event.repeat});}catch{}};
      // A key coming up can only let go, so it is passed on even where it is not swallowed.
      if(type==='keyup')pass();
      // With no robot on the line the waiting game is up (ui/ftc/ds.js), and the keys are the page's: Space plays.
      if(document.getElementById('waiting-game')?.hidden===false)return;
      if(event.ctrlKey||event.metaKey||event.altKey||event.isComposing)return;
      if(event.composedPath().some(editable))return;
      event.preventDefault();event.stopImmediatePropagation();if(type==='keydown')pass();
    },true);
    const release=()=>{if(done)try{api.controllerRelease();}catch{}};
    window.addEventListener('blur',release);document.addEventListener('visibilitychange',release);
    for(const name of ['gamepadconnected','gamepaddisconnected'])window.addEventListener(name,event=>{if(done&&event.isTrusted)event.stopImmediatePropagation();},true);
    // Dispatch after the page's load handlers have installed their listeners.
    if(!ready)window.addEventListener('load',()=>setTimeout(()=>{ready=true;if(done)events();},0),{once:true});else setTimeout(()=>{if(done)events();},0);
    api.onControllerInput(next=>{if(!done)return;next=own(next);if(next&&typeof next==='object')config=next;timestamp=performance.now();events();for(const fn of listeners)try{fn(config);}catch{}});
    done=true;
  }catch{try{if(own0)Object.defineProperty(navigator,'getGamepads',own0);else delete navigator.getGamepads;delete window.__deckControllerInput;}catch{}}
}
