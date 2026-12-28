import {packageSlot} from './updates.js';
import {archiveFolder} from './reset-archive.js';
import {plainError} from './file-access.js';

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
  await Promise.all(['torque-folders','torque-appearance','torque-files','torque-robot-backups'].map(dropDatabase));
  // GitHub Pages shares an origin with other applications. Keep their data,
  // along with Torque's offline application files (which contain no user data).
  if(typeof document!=='undefined')document.cookie='torquePreferences=; Max-Age=0; Path=/torque/; SameSite=Strict';
  for(const store of [localStorage,sessionStorage]){
    for(const key of Object.keys(store)){
      if(/^torque[-.:]|^deck-(simulation-|timed-drive-|ds-settings$|theme$|reduce-motion$|keep-awake$|virtual-keyboard$)/.test(key))
        store.removeItem(key);
    }
  }
}

// Close the gap between checking for open editors and moving the archive.
// Existing editors own a shared lease. New tabs need this gate to obtain one.
function gate(mode,fn){
  if(!navigator.locks)return fn();
  return navigator.locks.request('torque-web:restart-gate',{mode,ifAvailable:true},lock=>{
    if(!lock)throw Error('Torque is opening or restarting in another tab. Try again when it finishes.');
    return fn();
  });
}

export function startStorage(){
  return gate('shared',async()=>{
    const request=sessionStorage.getItem(requestKey);
    if(request==='confirmed'||request?.startsWith('confirmed:reset/')){
      // The page that asked can still be letting go of its lease. The marker stays until the data is gone, so a
      // reset that stops here (another tab open) finishes on the next reload instead of leaving the folder half moved.
      if(navigator.locks){
        await navigator.locks.request(lease,{signal:AbortSignal.timeout(5000)},()=>clearData()).catch(e=>{
          throw e.name==='TimeoutError'?Error(closeTabs):e;
        });
      }else await clearData();
      sessionStorage.removeItem(requestKey);
      if(request.startsWith('confirmed:reset/')){
        const note=document.createElement('p');
        note.id='web-reset-saved';note.setAttribute('role','status');
        note.textContent='Your previous files are in '+request.slice('confirmed:'.length)+'. Open that dated folder to restore your robots.';
        document.querySelector('#web-folder-actions').before(note);
      }
    }
    if(navigator.locks){
      const finished=new Promise(resolve=>addEventListener('pagehide',()=>resolve(),{once:true}));
      await new Promise((resolve,reject)=>{
        navigator.locks.request(lease,{mode:'shared'},()=>{resolve();return finished;}).catch(reject);
      });
      addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
    }
  });
}

// Every open Torque tab holds the lease, so one in another tab would keep saving where this one is leaving
// (also used by the folder prompt, web/startup.js).
export async function onlyTab(){
  if(navigator.locks?.query){
    const {held}=await navigator.locks.query();
    if(held.filter(l=>l.name===lease).length>1)throw Error(closeTabs);
  }
}
async function reset(workspace){
  await onlyTab();
  // Stop the robot before anything changes, so a stop that fails leaves the reset unstarted.
  await window.TorqueLeaving?.();
  // Reserve enough space for the reload marker before changing a linked folder.
  sessionStorage.setItem(requestKey,' '.repeat(96));
  const guard=event=>{event.preventDefault();event.returnValue=true;};
  addEventListener('beforeunload',guard);
  try{
    let request='confirmed';
    if(workspace){
      const {path}=await workspace.archive(archiveFolder);
      request+=':'+path;
    }
    sessionStorage.setItem(requestKey,request);
  }catch(e){
    sessionStorage.removeItem(requestKey);
    throw e;
  }finally{removeEventListener('beforeunload',guard);}
  const finished=new Promise(resolve=>addEventListener('pagehide',()=>resolve(),{once:true}));
  await window.TorqueUsb?.release();
  window.TorqueReloading=true;
  location.reload();
  return finished;
}

export function setupRestart(){
  const quit=document.querySelector('#menu-quit');
  const button=document.createElement('button');
  button.type='button';button.id='menu-restart';button.setAttribute('role','menuitem');
  button.setAttribute('aria-haspopup','dialog');
  button.innerHTML='<svg class="ui-icon" aria-hidden="true"><use href="#glyph-arrows-clockwise"/></svg>Restart';
  quit.replaceWith(button);
  const menu=document.querySelector('#menu');
  const list=document.createElement('div');
  list.className='web-menu-list';
  for(const group of menu.querySelectorAll('.menu-group')){
    if(group!==button.parentElement)list.append(group);
  }
  menu.prepend(list);
  const about=document.createElement('button');
  about.id='about-reset';about.type='button';about.className='secondary';
  about.textContent='Factory reset';about.setAttribute('aria-haspopup','dialog');
  document.querySelector('#about-credits').after(about);
  const dialog=document.createElement('dialog');
  dialog.id='web-restart';dialog.className='web-utility';
  dialog.setAttribute('aria-labelledby','web-restart-title');
  dialog.setAttribute('aria-describedby','web-restart-warning web-restart-backup');
  dialog.innerHTML=`<h2 id="web-restart-title">Factory reset Torque?</h2>
    <p id="web-restart-warning">This permanently deletes Torque’s browser data, including robots, CAD, paths and settings from all sessions. Torque will forget your folder and return to the start screen.</p>
    <p id="web-restart-backup"></p>
    <p role="status" hidden></p>
    <p role="alert" class="notice bad" hidden></p>
    <form method="dialog" class="button-row">
      <button class="secondary" autofocus>Cancel</button>
      <button type="button" class="primary" id="web-restart-ok">OK</button>
    </form>`;
  document.body.append(dialog);
  const ok=dialog.querySelector('#web-restart-ok'),error=dialog.querySelector('[role=alert]');
  const progress=dialog.querySelector('[role=status]');
  const workspace=window.TorqueWorkspace;
  dialog.querySelector('#web-restart-backup').textContent=workspace?
    'First, Torque will move its files from “'+workspace.dir.name+'” into a dated folder inside reset. Other files and previous backups stay where they are.':
    window.TorqueTemporary?'This session’s robots and changes will be lost. To keep them, cancel and choose storage first.':
    'To keep a robot, cancel and choose Save file… in Setup first. Downloads stay on your device.';
  button.onclick=about.onclick=()=>{
    if(!menu.hidden)document.querySelector('#more').click();
    error.hidden=true;
    dialog.showModal();
  };
  dialog.oncancel=e=>{if(ok.disabled)e.preventDefault();};
  ok.onclick=async()=>{
    const buttons=dialog.querySelectorAll('button');
    for(const b of buttons)b.disabled=true;
    error.hidden=true;progress.hidden=false;
    progress.textContent=workspace?'Saving and checking the backup. Keep this tab open.':'Restarting Torque…';
    try{
      await gate('exclusive',()=>reset(workspace));
    }catch(e){
      progress.hidden=true;
      error.hidden=false;
      error.textContent=e.name==='NotAllowedError'?'Allow read and write access to the folder and try again.':
        e.name==='QuotaExceededError'?'There isn’t enough space for the backup. Free some space and try again.':
        e.name==='TypeMismatchError'?'A file or folder is in the way. Check the robot folder for a file named “reset” and try again.':
        e.name==='NotFoundError'?'A robot file is missing. Restore the missing file or reopen the folder and try again.':
        plainError(e,'Torque could not restart. Check that your changes are saved and try again.');
      for(const b of buttons)b.disabled=false;
    }
  };
}
