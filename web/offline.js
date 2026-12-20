// Register once during startup. Drive reuses this state after replacing the welcome page.
const saving='Saving Torque and the Starter Mecanum model for offline use…';
const failed='Torque couldn’t save all its offline files. Check site storage and reconnect to try again.';
let registration, starting, status='', saved=false, checking=true;
let refreshing,stale=false,updating=false,controlled=!!navigator.serviceWorker?.controller;

// Save, then reload into the build now in control. A failed save keeps this
// tab and its Update button so nothing is lost.
// Tabs share one saved copy. Each tab saves its last edit here: a tab with nothing new writes nothing, and one that would write
// over another tab's newer save in browser storage stops instead (ui/simulation.js).
async function reload(){
  updating=true;render();
  try{
    // Commits a typed box and Setup's 300 ms autosave (ui/simulation.js), so the flush below takes them. A refused save
    // keeps this tab and its note about saving, as a failed flush does.
    if(window.TorqueSaveNow?.()===false)throw Error('Not saved');
    while(window.TorqueWorkspace?.dirty)await window.TorqueWorkspace.flush();
    // Stops Torque Debug and closes Drive's Driver Station, so the robot is stopped before the page goes.
    await window.TorqueLeaving?.();
    await window.TorqueUsb?.release();
    go();
  }catch{
    stale=true;updating=false;render();
  }
}
// Every tab reloads itself once the new worker takes control, except a temporary session, a tab using a robot
// or one with unsaved changes when another tab updated: it keeps its button until its student chooses.
// A page loaded without a worker (Ctrl+Shift+R) that asked for the takeover still reloads on it.
function changed(){
  const update=controlled;
  controlled=true;
  if(!update&&!updating)return;
  clearTimeout(takeover);
  // A tab whose changes aren't saved (its save error shows, web/startup.js) keeps them until its student chooses too.
  const unsaved=document.querySelector('#web-save-error')?.hidden===false;
  if((window.TorqueTemporary||window.TorqueRobotBusy?.()||unsaved)&&!updating){stale=true;render();}
  else void reload();
}
// Torque's own reload: the student already chose it, so a temporary session doesn't ask again (web/startup.js).
function go(){
  window.TorqueReloading=true;
  location.reload();
}
// A takeover sends no reply when it works. If it never reaches this tab, reload after 60 s as web/refresh.js waits: through
// reload(), which saves and stops the robot first, and never while a robot is driven or Torque Debug runs.
let takeover;
function late(){
  if(!window.TorqueRobotBusy?.())return void reload();
  stale=true;updating=false;render();
  window.toast?.('A new version of Torque is ready. Stop the robot, then select Update in the bar to use it.');
}
function ask(worker,failed){
  updating=true;render();
  const {port1,port2}=new MessageChannel();
  takeover=setTimeout(late,60000);
  port1.onmessage=()=>{clearTimeout(takeover);port1.close();failed();};
  try{worker.postMessage('torque-update',[port2]);}catch{port1.onmessage();}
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
  // On success controllerchange reloads every tab; a reply means it failed.
  ask(worker,()=>{updating=false;render();});
}

// A reload Torque starts itself (the folder prompt, web/startup.js) takes a waiting build with it, as Update does: its
// takeover reloads this tab (changed()), and a failed one reloads it here on the old build.
function reloadInto(){
  const worker=registration?.waiting;
  if(!worker||updating)return go();
  ask(worker,go);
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
