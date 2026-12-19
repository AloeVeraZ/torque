'use strict';
// The website's ftcHost (src/ftc-preload.cjs on the desktop): the Driver Station page in Drive's frame reaches the robot through the
// page around it (web/station.js, window.TorqueStation). Everything that crosses is copied into this page's own objects, so the page's
// checks (instanceof Uint8Array and the like) hold. Opened by itself there is no station, and nothing is set up.
(()=>{
  let api=null;try{api=window.parent!==window&&window.parent.TorqueStation?.connect(window);}catch{}
  if(!api)return;
  const own=v=>{if(v===null||typeof v!=='object')return v;try{return structuredClone(v);}catch{return v;}};
  const fail=e=>Error(e?.message||String(e));
  const ask=name=>(...args)=>new Promise((done,no)=>{try{Promise.resolve(api[name](...args)).then(v=>done(own(v)),e=>no(fail(e)));}catch(e){no(fail(e));}});
  const tell=name=>(...args)=>{try{api[name](...args);}catch{}};
  const listen=name=>fn=>api[name](v=>fn(own(v)));
  const host={};
  for(const name of Object.keys(api))host[name]=/^on[A-Z]/.test(name)?listen(name):['send','connected','menuOpen','useConfiguration'].includes(name)?tell(name):ask(name);
  // can MOVE THE ROBOT: the packets the station sends and hears, each a copy in the receiving page's own Uint8Array.
  host.onPacket=fn=>api.onPacket(bytes=>fn(new Uint8Array(bytes)));
  window.ftcHost=Object.freeze(host);
})();
