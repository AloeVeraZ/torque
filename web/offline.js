// Register once during startup. Drive reuses this state after replacing the welcome page.
const saving='Saving Torque for offline use…';
const waiting='Update ready. Close all Torque tabs and reopen Torque.';
const failed='Torque couldn’t save all its offline files. Check site storage and reconnect to try again.';
let registration, starting, status='', saved=false, checking=true;

function render(){
  for(const selector of ['#web-cache-note','#web-offline']){
    const note=document.querySelector(selector);
    if(note)note.textContent=status;
  }
}
function show(message){
  status=message;
  render();
}
function report(){
  if(checking)return;
  if(registration.waiting)return show(waiting);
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
    const timer=setTimeout(()=>done(false),60000);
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
      update.addEventListener('statechange',report);
    }
    registration.addEventListener('updatefound',watchUpdate);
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
async function check(){
  await start();
  if(!registration)return {message:status};
  try{await registration.update();}
  catch{return {message:'Reconnect to the internet to check for updates.'};}
  if(registration.active)saved=await verify(registration.active);
  report();
  if(!saved||registration.installing||registration.waiting)return {message:status};
  return {status:'current',message:'Torque is up to date.'};
}

export const offline={start,check,render};
