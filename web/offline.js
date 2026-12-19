// Register once during startup. Drive reuses this state after replacing the welcome page.
const saving='Saving Torque and the Starter Mecanum model for offline use…';
const failed='Torque couldn’t save all its offline files. Check site storage and reconnect to try again.';
let registration, starting, status='', saved=false, checking=true;
let refreshing,stale=false,updating=false,controlled=!!navigator.serviceWorker?.controller;

// Save, then reload into the build now in control. A failed save keeps this
// tab and its Update button so nothing is lost.
// Tabs share one saved copy and the last save wins. Each tab saves as its page goes away (pagehide in ui/simulation.js), not when
// reload() is called, so the order isn't ours to pick: a tab with nothing new writes nothing, and that keeps the pressed tab's edit.
async function reload(pressed=true){
  updating=true;render();
  try{
    document.activeElement?.blur?.();
    // shortcut: waits out Setup's 300 ms autosave (ui/simulation.js); expose its saveNow if that delay grows.
    if(pressed)await new Promise(resolve=>setTimeout(resolve,400));
    while(window.TorqueWorkspace?.dirty)await window.TorqueWorkspace.flush();
    // Stops Torque Debug and closes Drive's Driver Station, so the robot is stopped before the page goes.
    await window.TorqueLeaving?.();
    await window.TorqueUsb?.release();
    location.reload();
  }catch{
    stale=true;updating=false;render();
  }
}
// Every tab reloads itself once the new worker takes control, except a temporary session
// or a tab using a robot that another tab updated: it keeps its button until its student chooses.
function changed(){
  const update=controlled;
  controlled=true;
  if(!update)return;
  if((window.TorqueTemporary||window.TorqueRobotBusy?.())&&!updating){stale=true;render();}
  else void reload(updating);
}
async function update(){
  if(updating)return;
  if(window.TorqueTemporary){
    // A robot folder keeps the session first (web/startup.js); Not now leaves the warning as it was.
    if(window.TorqueSavePrompt&&await window.TorqueSavePrompt()!=='later')return;
    if(!confirm('Updating reloads Torque, and this temporary session’s robots and changes will be lost. To keep a copy, cancel and choose Setup → Save file… first.'))return;
  }
  const worker=registration?.waiting;
  if(!worker)return void reload();
  updating=true;render();
  const {port1,port2}=new MessageChannel();
  // On success controllerchange reloads every tab; a reply means it failed.
  port1.onmessage=()=>{port1.close();updating=false;render();};
  try{worker.postMessage('torque-update',[port2]);}catch{port1.onmessage();}
}

// A reload Torque starts itself (the folder prompt, web/startup.js) takes a waiting build with it, as Update does: its
// takeover reloads this tab (changed()), and a failed one reloads it here on the old build.
function reloadInto(){
  const worker=registration?.waiting;
  if(!worker||updating)return location.reload();
  updating=true;render();
  const {port1,port2}=new MessageChannel();
  port1.onmessage=()=>{port1.close();location.reload();};
  try{worker.postMessage('torque-update',[port2]);}catch{location.reload();}
}

function watch(){
  const refresh=()=>{if(navigator.onLine!==false)void check();};
  navigator.serviceWorker.addEventListener('controllerchange',changed);
  window.addEventListener('online',refresh);
  window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible')refresh();
  });
  setInterval(refresh,5*60*1000);
  if(registration.active)refresh();
}

function render(){
  for(const selector of ['#web-cache-note','#web-offline']){
    const note=document.querySelector(selector);
    if(note)note.textContent=status;
  }
  // The bar's icon (web/screen.js): green while this is the newest build, red with a dot once a newer one is fully cached.
  const button=document.querySelector('#web-update');
  if(!button)return;
  const ready=stale||!checking&&!!registration?.waiting;
  button.ariaLabel=button.title=ready?'Update':'Up to date';
  button.className=ready?'more ready':'more';
  button.disabled=updating;
  button.onclick=ready?update:()=>void check().then(result=>window.toast?.(result.message));
}
function show(message){
  status=message;
  render();
}
function report(){
  if(checking)return;
  // A newer build downloading behind a working one changes nothing on screen until it is ready.
  if(registration.installing&&!registration.active)return show(saving);
  show(saved?'Ready offline':failed);
}

// A worker can remain active after the browser evicts its cache. Ask it to
// check the actual file list on each launch, even when completely offline.
function verify(worker){
  return new Promise(resolve=>{
    const {port1,port2}=new MessageChannel();
    function done(ok){
      clearTimeout(timer);
      port1.close();
      resolve(ok);
    }
    // The 35 MB Starter Mecanum model can take minutes on a slow connection.
    const timer=setTimeout(()=>done(false),300000);
    port1.onmessage=event=>done(event.data?.ok===true);
    try{worker.postMessage('torque-check-cache',[port2]);}
    catch{done(false);}
  });
}

function activation(worker){
  if(worker.state==='activated')return Promise.resolve(true);
  return new Promise(resolve=>{
    function done(active){
      clearTimeout(timer);
      worker.removeEventListener('statechange',changed);
      resolve(active);
    }
    function changed(){
      if(worker.state==='activated'||worker.state==='redundant')done(worker.state==='activated');
    }
    const timer=setTimeout(()=>done(false),90000);
    worker.addEventListener('statechange',changed);
    changed();
  });
}

async function setup(){
  show(saving);
  try{
    if(!navigator.serviceWorker)return show('Offline storage is disabled in this browser.');
    try{
      registration=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
    }catch{
      // A failed script update can leave the previous version available offline.
      const previous=await navigator.serviceWorker.getRegistration('./');
      if(previous?.scope!==new URL('./',location.href).href)return show(failed);
      registration=previous;
    }
    function watchUpdate(){
      const update=registration.installing;
      if(!update)return;
      if(!registration.active)show(saving);
      // A slow first download can outlast the wait in setup(); check again once it is active.
      update.addEventListener('statechange',async()=>{if(update.state==='activated'&&!checking)saved=await verify(update);report();});
    }
    registration.addEventListener('updatefound',watchUpdate);
    watch();
    watchUpdate();
    const worker=registration.active||registration.installing||registration.waiting;
    saved=!!worker&&await activation(worker)&&await verify(worker);
    checking=false;
    report();
  }catch{show(failed);}
}
function start(){
  return starting??=setup();
}
async function refresh(){
  await start();
  if(!registration)return {message:status};
  try{await registration.update();}
  catch{return {message:'Reconnect to the internet to check for updates.'};}
  if(registration.active)saved=await verify(registration.active);
  report();
  if(registration.waiting)return {message:'A new version of Torque is ready. Select Update in the bar to use it.'};
  if(!saved||registration.installing)return {message:status};
  return {status:'current',message:'Torque is up to date.'};
}
function check(){
  return refreshing??=refresh().finally(()=>{refreshing=null;});
}

export const offline={start,check,render,reloadInto};
