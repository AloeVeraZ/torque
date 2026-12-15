// This page is deliberately outside the app's cache manifest, including on
// older installations. Never unregister the worker or clear project storage.
const note=document.querySelector('#refresh-status'),retry=document.querySelector('#refresh-retry');
const busy='Save your work and close the other Torque tabs and windows on this site. Then try again here.';
const failed='The download could not finish. Check your connection and space on this device, then try again.';

function installed(worker){
  return new Promise((resolve,reject)=>{
    function check(){
      if(!['installed','activated','redundant'].includes(worker.state))return;
      worker.removeEventListener('statechange',check);
      if(worker.state==='redundant')reject(Error(failed));
      else resolve();
    }
    worker.addEventListener('statechange',check);
    check();
  });
}
function request(worker,action){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    function finish(result){
      clearTimeout(timer);
      port1.close();
      navigator.serviceWorker.removeEventListener('controllerchange',changed);
      if(result instanceof Error)reject(result);
      else resolve(result);
    }
    function changed(){
      if(navigator.serviceWorker.controller===worker)finish();
    }
    const timer=setTimeout(()=>finish(Error(failed)),60000);
    port1.onmessage=({data})=>{
      if(data==='busy')return finish(Error(busy));
      if(data==='ready'){
        navigator.serviceWorker.addEventListener('controllerchange',changed);
        port1.postMessage('activate');
      }else finish(data);
    };
    try{worker.postMessage(action,[port2]);}catch{finish(Error(failed));}
  });
}
async function refresh(){
  retry.hidden=true;
  note.textContent='Checking for a new version…';
  try{
    if(!navigator.serviceWorker)throw Error('Allow site storage in your browser, then try again.');
    const response=await fetch('./sw.js?check='+Date.now(),{cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error(failed);
    const expected=/,version="([^"]+)";/.exec(await response.text())?.[1];
    if(!expected)throw Error(failed);
    const reg=await navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'});
    if(!reg.installing)await reg.update();
    note.textContent='Saving the latest app for offline use…';
    if(reg.installing)await installed(reg.installing);
    const worker=reg.waiting||reg.active;
    if(!worker)throw Error(failed);
    if(worker.state==='activating')await installed(worker);
    const result=await request(worker,'torque-check-cache');
    if(!result?.ok||result.version!==expected)throw Error(failed);
    if(reg.waiting===worker)await request(worker,'torque-activate-idle');
    location.replace('./');
  }catch(error){
    note.textContent=error.name==='Error'?error.message:failed;
    retry.hidden=false;
  }
}
retry.onclick=refresh;
void refresh();
