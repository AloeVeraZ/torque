import './files.js';
import {openFolder} from './folder.js';
import {offline} from './offline.js';

const $=s=>document.querySelector(s);
const permission={mode:'readwrite'};
const switching='torque-pick-another-folder';
const title=$('#web-title'),note=$('#web-note');
let current=null, lastState, db;
async function remembered(value){
  db??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('torque-folders',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('choices');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
  const database=await db;
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('choices',value?'readwrite':'readonly'),store=tx.objectStore('choices');
    const r=value?store.put(value,'active'):store.get('active');
    tx.oncomplete=()=>resolve(r.result);
    tx.onabort=()=>reject(tx.error);
  });
}
function message(e){
  if(['SecurityError','NotAllowedError'].includes(e.name))return 'Allow read and write access to your robot folder in Chrome, or choose another folder.';
  if(e.name==='NotFoundError')return 'The robot folder is missing. Reconnect the drive or choose the folder again.';
  if(e.name==='QuotaExceededError')return 'There is not enough space to save robot data. Free some space and try again.';
  return e.message||'Torque could not read the robot folder.';
}
function display(state=lastState){
  lastState=state;
  const label=$('#web-storage-label'), alert=$('#web-save-error');
  if(!label)return;
  const status=state?.error?'Changes not saved':state?.dirty?'Saving…':'Saved';
  label.textContent=state?status+' · '+state.name:'Browser storage';
  label.setAttribute('aria-label','Robot folder. '+label.textContent);
  $('#web-storage-description').textContent=state?'Torque reads and saves robots in '+state.name+' / Torque.json. Keep the Torque models folder with this file.':'Your robots are stored in this browser profile. Clearing site data can remove them.';
  alert.hidden=!state?.error;
  if(state?.error){
    alert.querySelector('p').textContent=message(state.error);
    const toast=$('#toast');
    if(toast?.textContent==='Robot address saved on this device.')toast.hidden=true;
  }
  const sim=$('#sim-saved');
  if(sim&&state&&sim.dataset.folder!==undefined)sim.textContent=status+' · '+state.name;
}
function downloadCopy(){
  const a=document.createElement('a');
  const url=URL.createObjectURL(new Blob([current.snapshot(true)],{type:'application/json'}));
  a.href=url;a.download='Torque recovery.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function mount(){
  $('#welcome').insertAdjacentHTML('beforeend','<button type="button" class="text-button" id="web-storage-label" title="Robot folder"></button>');
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="web-folder-info" aria-labelledby="web-folder-title"><h2 id="web-folder-title">Robot folder</h2>
      <p id="web-storage-description"></p>
      <p class="hint">Switching folders reopens Torque. Changes stay in the current folder.</p>
      <div class="button-row"><button type="button" class="primary" id="web-folder-change">Change folder</button>
        <button type="button" class="secondary" id="web-folder-done">Done</button></div>
    </dialog>
    <section id="web-save-error" class="notice" role="alert" hidden>
      <p></p><div class="button-row"><button class="secondary" id="web-save-copy">Download changes</button>
      <button class="primary" id="web-save-retry">Try again</button></div>
    </section>`);
  $('#web-storage-label').onclick=()=>$('#web-folder-info').showModal();
  $('#web-folder-done').onclick=()=>$('#web-folder-info').close();
  $('#web-folder-change').onclick=async()=>{
    $('#web-folder-info').close();
    try{
      await current?.flush();
      sessionStorage.setItem(switching,'1');
      location.reload();
    }catch(e){if(!lastState?.error)window.toast?.(message(e));}
  };
  $('#web-save-copy').onclick=downloadCopy;
  $('#web-save-retry').onclick=async()=>{
    try{
      if(current.dir.requestPermission)await current.dir.requestPermission(permission);
      await current.flush();
    }catch(e){display({...lastState,error:e});}
  };
  window.addEventListener('beforeunload',event=>{
    if(current?.dirty){event.preventDefault();event.returnValue=true;}
  });
  display();
}
async function start(){
  // Cache the app independently from the local data. Never put executable files
  // in a user directory or execute code supplied by a robot project.
  const ready=offline.start();
  window.TorqueOffline=offline;
  const change=sessionStorage.getItem(switching)==='1';
  const choose=$('#web-folder-pick'),local=$('#web-browser-store'),resume=$('#web-folder-resume');
  const controls=$('#web-folder-actions'),description=$('#web-folder-guide');
  const supported=typeof window.showDirectoryPicker==='function';
  let choice;
  try{choice=await remembered();}catch{throw Error('Allow Torque to remember your folder in Chrome site storage, then reload.');}
  function prompt(detail=''){
    title.textContent=choice?.dir?'Open your robot folder':'Where should Torque save your robots?';
    description.hidden=false;
    description.textContent=supported?'Choose a dedicated folder on this computer. Torque opens an existing Torque.json or creates one for your saved robots, setups and routes. Your data stays on this device.':'Folder access is unavailable here. Use browser storage and keep a separate copy with Save file in Setup.';
    note.textContent=detail;
    controls.hidden=false;
    choose.hidden=!supported;
    resume.hidden=!choice?.dir;
    choose.className=choice?.dir?'secondary':'primary';
    if(choice?.dir)resume.textContent='Open '+choice.dir.name;
    local.textContent=choice?.dir?'Open separate browser storage':'Use browser storage';
    local.className=supported?'secondary':'primary';
    $('#web-folder-migration').hidden=!supported||!localStorage.getItem('deck-simulation-project-v2')&&!localStorage.getItem('torque-web:robots');
  }
  async function load(dir,create){
    title.textContent='Checking '+dir.name+'…';
    note.textContent='';
    const migrate=create&&!$('#web-folder-migration').hidden&&$('#web-folder-copy').checked;
    const folder=await openFolder(dir,{create,seed:migrate?localStorage:null,asset:migrate?window.TorqueBrowserAsset:null,onState:display});
    if(create)await remembered({dir});
    current=folder;
    window.TorqueWorkspace=folder;
  }
  if(!change&&choice?.dir){
    try{
      if(await choice.dir.queryPermission(permission)==='granted')await load(choice.dir,false);
      else prompt('Chrome needs permission to reopen '+choice.dir.name+'.');
    }catch(e){prompt(message(e));}
  }else if(change||!choice?.browser)prompt();
  if(!controls.hidden)await new Promise(resolve=>{
    async function act(fn){
      controls.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{
        await fn();
        controls.hidden=true;
        description.hidden=true;
        $('#web-folder-migration').hidden=true;
        note.textContent='';
        resolve();
      }catch(e){
        prompt(e.name==='AbortError'?'':message(e));
        controls.querySelectorAll('button').forEach(b=>b.disabled=false);
      }
    }
    choose.onclick=()=>act(async()=>{
      const dir=await window.showDirectoryPicker({mode:'readwrite',id:'torque-robots'});
      await load(dir,true);
    });
    resume.onclick=()=>act(async()=>{
      if(await choice.dir.requestPermission(permission)!=='granted')throw new DOMException('Permission needed','NotAllowedError');
      await load(choice.dir,false);
    });
    local.onclick=()=>act(async()=>{
      if(!choice?.browser)await remembered({browser:true});
    });
  });
  sessionStorage.removeItem(switching);
  title.textContent='Opening Torque…';
  if(!current)lastState=null;
  // The app may work online even if a managed profile cannot cache it.
  await ready;
  navigator.storage?.persist?.().catch(()=>{});
}
window.TorqueStorageUI={mount,display};
window.TorqueStart=start;
