import {packageSlot} from './updates.js';

// Run the reset on a fresh document. The previous page can autosave on pagehide
// and holds IndexedDB handles until it unloads. No project is opened here.
const requestKey='torque-web:restart';
const lease='torque-web:storage';
const closeTabs='Close the other Torque tabs on this site, then try again.';

function dropDatabase(name){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase(name);
    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(Error(closeTabs));
  });
}

async function clearData(){
  // The staged update is the only Torque file in the origin-private filesystem.
  // Never traverse a directory granted by the user, even if it has the same name.
  // Private WebKit sessions can expose getDirectory but deny the entire
  // filesystem. They can still store projects and CAD in IndexedDB.
  const root=await navigator.storage?.getDirectory?.().catch(e=>{
    if(!['UnknownError','SecurityError','NotAllowedError'].includes(e.name))throw e;
  });
  if(root){
    try{await root.removeEntry(packageSlot);}
    catch(e){if(e.name!=='NotFoundError')throw e;}
  }
  await Promise.all(['torque-folders','torque-appearance','torque-files'].map(dropDatabase));
  // GitHub Pages shares an origin with other applications. Keep their data,
  // along with Torque's offline application files (which contain no user data).
  for(const store of [localStorage,sessionStorage]){
    for(const key of Object.keys(store)){
      if(/^torque[-.:]|^deck-(simulation-|timed-drive-|ds-settings$|theme$|reduce-motion$|keep-awake$|virtual-keyboard$)/.test(key))
        store.removeItem(key);
    }
  }
}

export async function startStorage(){
  if(sessionStorage.getItem(requestKey)==='confirmed'){
    sessionStorage.removeItem(requestKey);
    if(navigator.locks){
      await navigator.locks.request(lease,{ifAvailable:true},lock=>{
        if(!lock)throw Error(closeTabs);
        return clearData();
      });
    }else await clearData();
  }
  // An open editor in a second tab could restore the deleted project on its next save.
  if(navigator.locks){
    const finished=new Promise(resolve=>addEventListener('pagehide',()=>resolve(),{once:true}));
    void navigator.locks.request(lease,{mode:'shared'},()=>finished);
    addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  }
}

export function setupRestart(){
  const quit=document.querySelector('#menu-quit');
  const button=document.createElement('button');
  button.type='button';button.id='menu-restart';button.setAttribute('role','menuitem');
  button.setAttribute('aria-haspopup','dialog');
  button.innerHTML='<svg class="ui-icon" aria-hidden="true"><use href="#glyph-arrows-clockwise"/></svg>Restart';
  quit.replaceWith(button);
  const dialog=document.createElement('dialog');
  dialog.id='web-restart';dialog.className='web-utility';
  dialog.setAttribute('aria-labelledby','web-restart-title');
  dialog.setAttribute('aria-describedby','web-restart-warning');
  dialog.innerHTML=`<h2 id="web-restart-title">Restart Torque?</h2>
    <p id="web-restart-warning">This resets your session and permanently deletes all Torque data in this browser, including robots, CAD, paths and settings from earlier sessions. Torque will forget your folder and return to the start screen.</p>
    <p>Files in your chosen folder and downloads stay on your device. To keep a browser-only robot, cancel and choose Save file… in Setup first.</p>
    <p role="alert" hidden></p>
    <form method="dialog" class="button-row">
      <button class="secondary" autofocus>Cancel</button>
      <button type="button" class="primary" id="web-restart-ok">OK</button>
    </form>`;
  document.body.append(dialog);
  const ok=dialog.querySelector('#web-restart-ok'),error=dialog.querySelector('[role=alert]');
  button.onclick=()=>{
    if(!document.querySelector('#menu').hidden)document.querySelector('#more').click();
    error.hidden=true;
    dialog.showModal();
  };
  dialog.oncancel=e=>{if(ok.disabled)e.preventDefault();};
  ok.onclick=async()=>{
    const buttons=dialog.querySelectorAll('button');
    for(const b of buttons)b.disabled=true;
    try{
      if(navigator.locks?.query){
        const {held}=await navigator.locks.query();
        if(held.filter(l=>l.name===lease).length>1)throw Error(closeTabs);
      }
      await window.TorqueWorkspace?.flush();
      sessionStorage.setItem(requestKey,'confirmed');
      location.reload();
    }catch(e){
      error.hidden=false;
      error.textContent=e.message||'Torque could not restart. Check that your changes are saved and try again.';
      for(const b of buttons)b.disabled=false;
    }
  };
}
