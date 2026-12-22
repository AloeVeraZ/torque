// Nothing from the app (including its hardware support) runs on the unsupported page.
(async () => {
  const title=document.querySelector('#web-title'), note=document.querySelector('#web-note');
  // Any browser with these opens Torque; what it lacks (USB, robot Wi-Fi, folders) says so where it is used.
  if(!window.WebAssembly||!window.Worker||!window.structuredClone||!window.HTMLDialogElement){
    title.textContent='Open Torque in a supported browser';
    note.textContent='Use a current browser from the list below to open Torque on this device.';
    document.querySelector('#web-browsers').hidden=false;
    return;
  }
  if(!window.isSecureContext||!['https:','http:'].includes(location.protocol)){
    title.textContent='Open Torque over HTTPS';
    note.textContent='A secure connection is needed for offline files and USB access.';
    return;
  }
  function storageFull(){
    const key='torque-check-'+crypto.randomUUID();
    try{
      localStorage.setItem(key,'1');
      localStorage.removeItem(key);
      return false;
    }catch(error){
      if(error.name==='QuotaExceededError')return true;
      throw error;
    }
  }
  let full;
  try{
    if(!window.indexedDB||!window.sessionStorage||!window.localStorage)throw Error();
    full=storageFull();
  }catch{
    title.textContent='Allow site storage for Torque';
    note.textContent='Torque needs browser storage to keep your projects and settings on this device. Allow site storage, then reload.';
    return;
  }
  const list=document.currentScript.dataset.scripts.split(' ');
  // A new version already downloaded opens now, before any of the app runs, so nothing here can be unsaved. Every open Torque tab
  // shares this lease (web/restart.js), so holding it alone means no other tab is open; the page being reloaded may take a moment
  // to let go. Only a real takeover reloads, never a failure or a wait that ran out, so a broken version can't reload for ever.
  let reloading=false;
  async function takeWaiting(){
    const workers=navigator.serviceWorker,had=!!workers?.controller;
    const waiting=async()=>{
      const found=await workers.getRegistration('./');
      return found?.scope===new URL('./',location.href).href&&found.waiting;
    };
    let asked=false;
    // Another tab that updates while this one is still opening would mix two versions here. web/offline.js listens once it runs.
    workers?.addEventListener('controllerchange',()=>{if((had||asked)&&!window.TorqueOffline){reloading=true;location.reload();}});
    if(!workers||!navigator.locks||!await waiting())return;
    await navigator.locks.request('torque-web:storage',{signal:AbortSignal.timeout(1500)},async()=>{
      const worker=await waiting();
      if(!worker)return;
      await new Promise(resolve=>{
        const {port1,port2}=new MessageChannel();
        setTimeout(resolve,5000);
        port1.onmessage=resolve;
        asked=true;
        // On success the page reloads above; the lease is held until then.
        worker.postMessage('torque-update',[port2]);
      });
    });
  }
  await takeWaiting().catch(()=>{});
  // This page can live on for a second after asking for the reload.
  if(reloading)return;
  // A page that was still loading while another tab updated has the old version's HTML and would run the new version's scripts. It
  // loads again, once for each version.
  const build=document.body.dataset.torqueBuild,mixed='torque-web:mixed';
  if(build&&navigator.serviceWorker?.controller&&sessionStorage.getItem(mixed)!==build){
    const page=await fetch('./index.html').then(r=>r.ok?r.text():'').catch(()=>'');
    if(reloading)return;
    if(page&&!page.includes(build)){
      try{sessionStorage.setItem(mixed,build);return location.reload();}catch{/* Full storage: open what is here. */}
    }
  }
  try{
    await import('./startup.js').catch(()=>{throw Error('Reconnect to the internet and reload Torque to finish opening the app.');});
    await window.TorqueStart();
    // A confirmed restart can free a full browser profile during TorqueStart.
    if(full&&!window.TorqueWorkspace&&!window.TorqueTemporary&&storageFull()){
      title.textContent='Browser storage is full';
      note.textContent='Changes may not be saved. Open your project and use Save file in Setup to keep a copy before clearing any site data.';
      const button=document.querySelector('#web-continue');
      button.hidden=false;
      button.focus();
      await new Promise(resolve=>button.onclick=resolve);
      button.hidden=true;
      title.textContent='Opening Torque…';
      note.textContent='';
    }
  }catch(error){
    title.textContent='Torque couldn’t start';
    note.textContent=error.message;
    return;
  }
  const app=document.querySelector('#application');
  document.body.append(document.importNode(app.content,true));
  app.remove();
  const welcome=document.querySelector('#web-welcome');
  document.body.classList.add('web-loading');
  let failed=false;
  const onError=()=>{failed=true;};
  window.addEventListener('error',onError);
  Promise.all(list.map(file=>new Promise((resolve,reject)=>{
    const s=document.createElement('script');s.async=false;s.src=file;
    s.onload=resolve;s.onerror=()=>reject(Error('Could not load '+file+'. Reconnect to the internet and reload Torque.'));
    document.head.append(s);
  }))).then(()=>{
    if(failed||!window.deck?.webReady)throw Error('A part of Torque failed to open. Reconnect to the internet and reload Torque.');
    window.deck.webReady();
    welcome.remove();document.body.classList.remove('web-loading');
    window.TorqueOffline?.render();
  }).catch(error=>{title.textContent='Torque couldn’t start';note.textContent=error.message;})
    .finally(()=>window.removeEventListener('error',onError));
})();
