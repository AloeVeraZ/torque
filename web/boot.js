// Nothing from the app (including its hardware support) runs on the unsupported page.
(async () => {
  // Match the app's default until the chosen workspace supplies its own appearance.
  document.documentElement.dataset.theme='dark';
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
  // Every reload here goes through this, once. A new version told to take over does so only when the old worker has finished its next
  // piece of work, and Chrome stops it right then. If that work is this reload, Chrome never answers it and the tab stays stuck. So the
  // old worker first gets a message it ignores, and the takeover goes ahead of the reload.
  async function reload(){
    if(reloading)return;
    reloading=window.TorqueReloading=true;
    const workers=navigator.serviceWorker;
    for(let n=0;n<30&&(await workers?.getRegistration('./').catch(()=>{}))?.waiting;n++){
      workers.controller?.postMessage('torque-wake');
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    location.reload();
    // This page is gone in a second or two. If it is not, the reload got lost.
    setTimeout(()=>location.reload(),5000);
    setTimeout(()=>{
      title.textContent='Torque couldn’t start';
      note.textContent='Close this tab, then open Torque again.';
    },10000);
  }
  async function takeWaiting(){
    const workers=navigator.serviceWorker,had=!!workers?.controller;
    const waiting=async()=>{
      const found=await workers.getRegistration('./');
      return found?.scope===new URL('./',location.href).href&&found.waiting;
    };
    let asked=false;
    // Another tab that updates while this one is still opening would mix two versions here. web/offline.js listens once it runs.
    workers?.addEventListener('controllerchange',()=>{if((had||asked)&&!window.TorqueOffline)reload();});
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
      try{sessionStorage.setItem(mixed,build);return void reload();}catch{/* Full storage: open what is here. */}
    }
  }
  // One of Torque's own files did not arrive. That is often over by the next try, so Torque reloads once by itself: once for each
  // version, and only if this tab can remember that it did.
  function lost(file){
    const tried='torque-web:retried';
    try{
      if(build&&sessionStorage.getItem(tried)!==build){
        sessionStorage.setItem(tried,build);
        if(sessionStorage.getItem(tried)===build)reload();
      }
    }catch{/* Full storage: say it now. */}
    return Error(navigator.onLine===false?'You are offline and '+file+' is not saved on this device. Reconnect to the internet, then reload Torque.':
      file+' did not load. Check your connection and the free space on this device, then reload Torque.');
  }
  try{
    await import('./startup.js').catch(()=>{throw lost('startup.js');});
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
    if(reloading)return;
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
    s.onload=resolve;s.onerror=()=>reject(lost(file));
    document.head.append(s);
  }))).then(()=>{
    if(failed||!window.deck?.webReady)throw Error('A part of Torque failed to open. Reload Torque to try again.');
    window.deck.webReady();
    welcome.remove();document.body.classList.remove('web-loading');
    window.TorqueOffline?.render();
  }).catch(error=>{if(reloading)return;title.textContent='Torque couldn’t start';note.textContent=error.message;})
    .finally(()=>window.removeEventListener('error',onError));
})();
