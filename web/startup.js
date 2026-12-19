import './files.js';
import {accessHelp,folderHint} from './file-access.js';
window.TorqueAccessHelp=accessHelp;
import {nameKey,nameProblem} from './robot-names.js';
import {startStorage,setupRestart} from './restart.js';
import {strafer} from '../ui/assets/robots/catalog.json';
import {openFolder,findRecovery} from './folder.js';
import {offline} from './offline.js';

// The catalog's hashes check the kit model the site ships (assets/robots/strafer.glb.gz).
window.TorqueStrafer=strafer;

const $=s=>document.querySelector(s);
const permission={mode:'readwrite'};
const switching='torque-pick-another-folder';
const supported=typeof window.showDirectoryPicker==='function';
const title=$('#web-title'),note=$('#web-note');
let current=null, lastState, db, projectFailure=null, initialProject=null, shownError=null;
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
  if(['SecurityError','NotAllowedError'].includes(e.name))return 'Allow read and write access to your robot folder, or choose another folder.';
  if(e.name==='NotFoundError')return 'The robot folder is missing. Reconnect the drive or choose the folder again.';
  if(e.name==='QuotaExceededError')return 'There is not enough space to save robot data. Free some space and try again.';
  return e.message||'Torque could not read the robot folder.';
}
// The simulator attempts its first save before mount(). Keep a failed write visible
// across views, even when the simulator's own save status is off screen.
function projectError(failure){
  if(current||(!failure&&!projectFailure))return;
  projectFailure=failure;
  display();
}
function display(state=lastState){
  lastState=state;
  const label=$('#web-storage-label'), alert=$('#web-save-error');
  if(!label)return;
  const status=state?.error?'Changes not saved':state?.dirty?'Saving…':'Saved';
  label.textContent=state?status+' · '+state.name:projectFailure?'Changes not saved':'Browser storage';
  label.setAttribute('aria-label',label.title+'. '+label.textContent);
  $('#web-storage-description').textContent=state?'Torque reads and saves robots in '+state.name+' / Torque.json. Keep Torque autosave.json and the Torque models folder with it.':'Your robots are saved in this browser on this device. Clearing site data can remove them.';
  if(window.TorqueTemporary){
    label.textContent='Temporary session';
    label.setAttribute('aria-label','Temporary session. Changes won’t be saved.');
    $('#web-storage-description').textContent='Reloading or closing this tab will discard your robots. Download a copy with Save file… before leaving.';
  }
  alert.hidden=!state?.error&&!projectFailure;
  if(projectFailure){
    const damaged=projectFailure.original!=null;
    const why=projectFailure.error.name==='QuotaExceededError'?'Browser storage is full. Free space and try again.':'Torque couldn’t save your changes in this browser. Check site storage and try again.';
    alert.querySelector('p').textContent=damaged?
      'Torque couldn’t read your saved project. The original is unchanged. Autosave is off. Use Save file… to keep your current robot before closing Torque.':
      why+' Use Save file… to keep a copy of your current robot.';
    $('#web-save-copy').textContent='Save file…';
    $('#web-save-retry').hidden=damaged;
    $('#web-save-original').hidden=!damaged;
  }
  if(state?.error){
    alert.querySelector('p').textContent=message(state.error);
    const toast=$('#toast');
    if(toast?.textContent==='Robot address saved on this device.')toast.hidden=true;
  }
  const error=state?.error||projectFailure?.error;
  if(error&&shownError!==error.name)accessHelp(error,{folder:!!state?.error,retry:()=>$('#web-save-retry').click()});
  shownError=error?.name;
  const sim=$('#sim-saved');
  if(sim&&state&&sim.dataset.folder!==undefined)sim.textContent=status+' · '+state.name;
}
function downloadCopy(text,name){
  const a=document.createElement('a');
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  a.href=url;a.download=name;a.hidden=true;document.body.append(a);
  a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function mount(){
  setupRestart();
  const canChange=supported||!!current;
  const heading=canChange?'Robot folder':'Robot storage';
  $('#welcome').insertAdjacentHTML('beforeend',`<button type="button" class="text-button" id="web-storage-label" title="${heading}"></button>`);
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="web-folder-info" aria-labelledby="web-folder-title"><h2 id="web-folder-title">${heading}</h2>
      <p id="web-storage-description"></p>
      <p class="hint">${window.TorqueTemporary?'':canChange?'Switching folders reopens Torque. Changes stay in the current folder.':'In Setup, choose Save file… to download a backup or Open file… to restore one.'}</p>
      <div class="button-row"><button type="button" class="primary" id="web-folder-change" ${canChange?'':'hidden'}>Change folder</button>
        <button type="button" class="${canChange?'secondary':'primary'}" id="web-folder-done">Done</button></div>
    </dialog>
    <section id="web-save-error" class="notice" role="alert" hidden>
      <p></p><div class="button-row"><button class="secondary" id="web-save-copy">Download changes</button>
      <button class="secondary" id="web-save-original" hidden>Download original</button>
      <button class="primary" id="web-save-retry">Try again</button></div>
    </section>`);
  $('#web-storage-label').onclick=()=>$('#web-folder-info').showModal();
  $('#web-folder-done').onclick=()=>$('#web-folder-info').close();
  $('#web-folder-change').onclick=async()=>{
    $('#web-folder-info').close();
    try{
      await current?.flush();
      sessionStorage.setItem(switching,'1');
      await window.TorqueLeaving?.();
      await window.TorqueUsb?.release();
      location.reload();
    }catch(e){if(!lastState?.error)window.toast?.(message(e));}
  };
  $('#web-save-copy').onclick=()=>current?downloadCopy(current.snapshot(true),'Torque recovery.json'):$('#sim-save').click();
  $('#web-save-original').onclick=()=>downloadCopy(projectFailure.original,'Torque original.json');
  $('#web-save-retry').onclick=async()=>{
    if(!current)return projectFailure?.retry();
    try{
      if(current.dir.requestPermission)await current.dir.requestPermission(permission);
      await current.flush();
    }catch(e){display({...lastState,error:e});}
  };
  window.addEventListener('beforeunload',event=>{
    if(current?.dirty){event.preventDefault();event.returnValue=true;}
  });
  display();
  const file=initialProject;
  initialProject=null;
  return file;
}
async function start(){
  await startStorage();
  // Cache the app independently from the local data. Never put executable files
  // in a user directory or execute code supplied by a robot project.
  // Do not make a student wait for every offline asset to install before opening Drive.
  void offline.start();
  window.TorqueOffline=offline;
  const change=sessionStorage.getItem(switching)==='1';
  const choose=$('#web-folder-pick'),local=$('#web-browser-store'),resume=$('#web-folder-resume');
  const open=$('#web-project-pick');
  const controls=$('#web-folder-actions'),description=$('#web-folder-guide');
  const restore=$('#web-restore'),keep=$('#web-keep-original');
  let choice,pending;
  try{choice=await remembered();}catch{throw Error('Allow site storage for Torque, then reload.');}
  function prompt(detail=supported&&!pending?folderHint:''){
    title.textContent=choice?.dir?'Open your robot folder':'Where should Torque save your robots?';
    description.hidden=false;
    description.textContent=supported?
      'Create a folder on this device or choose an existing one. Torque saves each robot, its CAD and its routes together. Opt out for a temporary session.':
      'This browser can’t link a folder directly. Create a library in this browser or choose a robot’s Robot.json from Files to import a copy. Use Save file… for backups. Opt out for a temporary session.';
    note.textContent=detail;
    controls.hidden=false;
    choose.hidden=!supported;
    open.hidden=supported;
    resume.hidden=!choice?.dir;
    local.className=choice?.dir?'secondary':'primary';
    if(choice?.dir)resume.textContent='Open '+choice.dir.name;
    $('#web-folder-migration').hidden=!supported||!localStorage.getItem('deck-simulation-project-v2')&&!localStorage.getItem('torque-web:robots');
    restore.hidden=!pending;
    keep.hidden=!pending?.item.keep;
    if(pending){
      const {dir,item}=pending;
      title.textContent=item.keep?'Recover your last changes?':'Restore your robot folder?';
      description.textContent=(item.keep?'Torque stopped while saving changes to '+dir.name+'.':
        item.kind==='missing'?'Torque.json is missing from '+dir.name+'.':
        'Torque can’t read Torque.json in '+dir.name+'. If you restore it, a copy of the damaged file stays in the folder.')+
        ' The last autosave was '+new Date(item.when).toLocaleString()+'.';
      restore.textContent=item.keep?'Recover changes':'Restore autosave';
      choose.textContent='Choose another folder';
      choose.className='secondary';
      resume.hidden=true;
      $('#web-folder-migration').hidden=true;
      restore.focus();
    }else choose.textContent='Choose robot folder';
  }
  async function load(dir,create,migrate=create&&!$('#web-folder-migration').hidden&&$('#web-folder-copy').checked){
    title.textContent='Checking '+dir.name+'…';
    note.textContent='';
    pending=null;
    const item=await findRecovery(dir);
    if(item){pending={dir,create,item};return false;}
    const folder=await openFolder(dir,{create,seed:migrate?localStorage:null,asset:migrate?window.TorqueBrowserAsset:null,onState:display});
    if(create)await remembered({dir});
    current=folder;
    window.TorqueWorkspace=folder;
  }
  if(!change&&choice?.dir){
    try{
      if(await choice.dir.queryPermission(permission)==='granted'){
        if(await load(choice.dir,false)===false)prompt();
      }else prompt('Allow access to reopen '+choice.dir.name+'.');
    }catch(e){prompt(message(e));}
  }else if(change||!choice?.browser)prompt();
  if(!controls.hidden)await new Promise(resolve=>{
    async function act(fn,retry){
      controls.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{
        if(await fn()===false)return prompt();
        controls.hidden=true;
        description.hidden=true;
        $('#web-folder-migration').hidden=true;
        note.textContent='';
        resolve();
      }catch(e){
        prompt(e.name==='AbortError'?undefined:message(e));
        if(retry)accessHelp(e,{folder:true,retry});
      }finally{
        controls.querySelectorAll('button').forEach(b=>b.disabled=false);
        if(pending&&!controls.hidden)restore.focus();
      }
    }
    for(const button of [restore,keep])button.onclick=()=>act(async()=>{
      const {dir,create,item}=pending;
      try{await (button===restore?item.recover():item.keep());}
      catch(e){pending=null;throw e;}
      return load(dir,create,false);
    });
    choose.onclick=()=>act(async()=>{
      // A cancel, or Chrome's block on Documents itself, returns to the screen with folderHint.
      const dir=await window.showDirectoryPicker({mode:'readwrite',id:'torque-robots',startIn:'documents'}).catch(e=>{if(e.name==='AbortError')return null;throw e;});
      return dir?load(dir,true):false;
    },()=>choose.click());
    resume.onclick=()=>act(async()=>{
      if(await choice.dir.requestPermission(permission)!=='granted')throw new DOMException('Permission needed','NotAllowedError');
      return load(choice.dir,false);
    },()=>resume.click());
    async function useBrowser(){
      if(!choice?.browser)await remembered({browser:true});
    }
    const create=$('#web-create'),input=$('#web-create-name'),error=$('#web-create-error');
    local.onclick=()=>{
      if(!supported)return act(useBrowser);
      error.hidden=true;
      create.showModal();input.select();
    };
    create.querySelector('button.secondary').onclick=()=>create.close();
    create.onsubmit=async event=>{
      event.preventDefault();
      const name=input.value.trim(),problem=nameProblem(name);
      if(problem){error.textContent=problem;error.hidden=false;return;}
      const ok=$('#web-create-confirm');
      if(ok.disabled)return;
      ok.disabled=true;
      try{
        error.hidden=true;
        const parent=await window.showDirectoryPicker({mode:'readwrite',id:'torque-create',startIn:'documents'});
        let empty=true;
        for await(const item of parent.keys()){
          if(nameKey(item)===nameKey(name))throw Error('That name is taken. Enter a different name or choose the existing folder.');
          // A new folder can already hold the system's hidden files, such as .DS_Store.
          if(!item.startsWith('.'))empty=false;
        }
        if(!create.open)return;
        // An empty folder is the one the student just made in the picker: it becomes the robot folder.
        const dir=empty?parent:await parent.getDirectoryHandle(name,{create:true});
        create.close();
        await act(()=>load(dir,true),()=>choose.click());
      }catch(e){
        // A cancel leaves the dialog open with folderHint above the button.
        if(e.name==='AbortError')return;
        // A folder the browser can't write in gives raw browser text otherwise.
        const blocked=['NoModificationAllowedError','InvalidModificationError','TypeMismatchError'].includes(e.name);
        error.textContent=blocked?'Torque couldn’t make a folder there. Choose a different place, such as a folder inside Documents.':message(e);
        error.hidden=false;
        if(!blocked)accessHelp(e,{folder:true,retry:()=>ok.click()});
      }finally{ok.disabled=false;}
    };
    const warning=$('#web-opt-warning');
    $('#web-opt-out').onclick=()=>warning.showModal();
    $('#web-opt-confirm').onclick=()=>{
      warning.close();
      return act(async()=>{
        const data=new Map();
        window.TorqueTemporary={files:new Map(),storage:{
          getItem:key=>data.get(key)??null,
          setItem:(key,value)=>data.set(key,String(value)),
          removeItem:key=>data.delete(key)
        }};
      });
    };
    open.onclick=()=>act(async()=>{
      const file=await window.TorqueFiles.simFile('project-open');
      if(!file)return false;
      await useBrowser();
      initialProject=file;
    });
  });
  sessionStorage.removeItem(switching);
  title.textContent='Opening Torque…';
  if(!current)lastState=null;
  navigator.storage?.persist?.().catch(()=>{});
}
window.TorqueStorageUI={mount,display,projectError};
window.TorqueStart=start;
