// Register once during startup. Drive reuses this state after replacing the welcome page.
const saving='Saving Torque and the Starter Mecanum model for offline use…';
const waiting='Update ready. Close other Torque tabs, then apply the update or leave Drive idle for a few seconds.';
const failed='Torque couldn’t save all its offline files. Check site storage and reconnect to try again.';
let registration, starting, status='', saved=false, checking=true;
let lastInput=Date.now(),pending,notified,applying=false,refreshing;

function idle(manual=false){
  if(window.TorqueTemporary||document.visibilityState!=='visible'||!document.hasFocus()||
     !manual&&Date.now()-lastInput<5000||window.TorqueWorkspace?.dirty||
     document.querySelector('dialog[open],#web-save-error:not([hidden]),input:focus,textarea:focus,select:focus,[contenteditable]:focus'))return false;
  // A picker, recovery prompt or temporary session must never be interrupted.
  if(document.querySelector('#web-welcome'))return !!document.querySelector('#web-folder-actions:not([hidden])')&&
    !document.querySelector('#web-folder-actions button:disabled,#web-restore:not([hidden])');
  return document.querySelector('#connect-view:not([hidden])')&&document.querySelector('#web-storage-label')&&
    !document.querySelector('#menu:not([hidden]),#wifi-popover:not([hidden]),#web-choose:disabled');
}

// Ask only the waiting worker. It checks the cache and counts the in-scope
// clients, then asks this tab one last time before replacing the controller.
function tryUpdate(manual=false){
  const worker=registration.waiting;
  if(!worker||applying)return;
  if(!idle(manual)){
    if(notified!==worker&&window.toast&&!document.querySelector('#web-welcome')){
      notified=worker;
      window.toast(window.TorqueTemporary?'Update ready. Download your work before reopening Torque.':'Update ready. Finish your work and open Drive to apply it.');
    }
    return;
  }
  applying=true;
  const {port1,port2}=new MessageChannel();
  let accepted=false;
  function finish(){
    clearTimeout(timeout);
    port1.close();
    navigator.serviceWorker.removeEventListener('controllerchange',changed);
    if(accepted)document.body.inert=false;
    applying=false;
  }
  function changed(){
    const reload=accepted&&navigator.serviceWorker.controller===worker&&idle(manual);
    finish();
    if(reload)location.reload();
  }
  const timeout=setTimeout(finish,10000);
  navigator.serviceWorker.addEventListener('controllerchange',changed);
  port1.onmessage=({data})=>{
    if(data!=='ready'||registration.waiting!==worker||!idle(manual)||document.body.inert)return finish();
    accepted=true;
    // Avoid accepting new input in the short interval between the handshake
    // and controllerchange. Failure or a timeout releases the controls.
    document.body.inert=true;
    port1.postMessage('activate');
  };
  try{worker.postMessage('torque-activate-idle',[port2]);}catch{finish();}
}

function watch(){
  const refresh=()=>{if(navigator.onLine!==false)void check();};
  const activity=()=>{lastInput=Date.now();};
  for(const event of ['pointerdown','keydown','input','wheel'])document.addEventListener(event,activity,true);
  window.addEventListener('online',refresh);
  window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
  document.addEventListener('visibilitychange',()=>{
    activity();
    if(document.visibilityState==='visible')refresh();
  });
  setInterval(refresh,5*60*1000);
  if(registration.active)refresh();
}

function render(){
  for(const selector of ['#web-cache-note','#web-offline']){
    const note=document.querySelector(selector);
    if(!note)continue;
    note.textContent=status;
    if(status!==waiting||!note.append)continue;
    if(window.TorqueTemporary){
      note.textContent='Update ready. Download your work before reopening Torque.';
      continue;
    }
    const button=document.createElement('button');
    button.type='button';
    button.className='text-button';
    button.textContent='Apply update';
    button.onclick=()=>tryUpdate(true);
    note.append(' ',button);
  }
}
function show(message){
  status=message;
  render();
}
function report(){
  if(checking)return;
  clearInterval(pending);
  if(registration.waiting){
    pending=setInterval(tryUpdate,3000);
    return show(waiting);
  }
  if(registration.installing)return show(saving);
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
      show(saving);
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
  if(!saved||registration.installing||registration.waiting)return {message:status};
  return {status:'current',message:'Torque is up to date.'};
}
function check(){
  return refreshing??=refresh().finally(()=>{refreshing=null;});
}

export const offline={start,check,render};
