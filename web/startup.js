import {preferences} from './preferences.js';
import './files.js';
import {accessHelp,folderHint,plainError} from './file-access.js';
window.TorqueAccessHelp=accessHelp;
window.TorquePlainError=plainError;
import {nameKey,nameProblem} from './robot-names.js';
import {startStorage,setupRestart,onlyTab} from './restart.js';
import {strafer} from '../ui/assets/robots/catalog.json';
import {openFolder,findRecovery,sameRobots} from './folder.js';
import {offline} from './offline.js';
import {holdsRobots,browserHoldsRobots,carryToFolder,keepTemporary} from './save-folder.js';

// The catalog's hashes check the kit model the site ships (assets/robots/strafer.glb.gz).
window.TorqueStrafer=strafer;

const $=s=>document.querySelector(s);
const permission={mode:'readwrite'};
const switching='torque-pick-another-folder';
const supported=typeof window.showDirectoryPicker==='function';
const title=$('#web-title'),note=$('#web-note');
// closed: the words of the save error the student closed. The same error stays closed until a save works or the storage label is pressed.
let current=null, lastState, db, projectFailure=null, initialProject=null, closed='';
async function remembered(value,key='active'){
  db??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('torque-folders',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('choices');
    // Opened again by the next call after a failed open, or once Chrome closes it.
    request.onerror=()=>{db=undefined;reject(request.error);};
    request.onsuccess=()=>{request.result.onclose=()=>{db=undefined;};resolve(request.result);};
  });
  const database=await db;
  return new Promise((resolve,reject)=>{
    const tx=database.transaction('choices',value?'readwrite':'readonly'),store=tx.objectStore('choices');
    const r=value?store.put(value,key):store.get(key);
    tx.oncomplete=()=>resolve(r.result);
    tx.onabort=()=>reject(tx.error);
  });
}
function message(e){
  if(['SecurityError','NotAllowedError'].includes(e.name))return 'Allow read and write access to your robot folder, or choose another folder.';
  if(e.name==='NotFoundError')return 'The robot folder is missing. Reconnect the drive or choose the folder again.';
  if(e.name==='QuotaExceededError')return 'There is not enough space to save robot data. Free some space and try again.';
  return plainError(e,'Torque could not read the robot folder.');
}
// The simulator attempts its first save before mount(). Keep a failed write visible
// across views, even when the simulator's own save status is off screen.
function projectError(failure){
  // Another tab's save stops this one until it reloads, whatever saves after it. A folder says its own errors, all but a project Torque cannot read.
  if(current&&failure?.original==null||(!failure&&!projectFailure)||projectFailure?.error.name==='TorqueOtherTab')return;
  projectFailure=failure;
  display();
}
function display(state=lastState){
  lastState=state;
  const label=$('#web-storage-label'), alert=$('#web-save-error');
  if(!label)return;
  const status=state?.error||projectFailure?'Changes not saved':state?.dirty?'Saving…':'Saved';
  label.textContent=state?status+' · '+state.name:projectFailure?'Changes not saved':'Browser storage';
  label.setAttribute('aria-label',label.title+'. '+label.textContent);
  $('#web-storage-description').textContent=state?'Torque reads and saves robots in '+state.name+' / Torque.json. Keep Torque autosave.json and the Torque models folder with it.':'Your robots are saved in this browser on this device. Clearing site data can remove them.';
  if(window.TorqueTemporary){
    label.textContent='Temporary session';
    label.setAttribute('aria-label','Temporary session. Changes won’t be saved.');
    $('#web-storage-description').textContent='Reloading or closing this tab will discard your robots. Download a copy with Save file… before leaving.';
  }
  const failing=!!state?.error||!!projectFailure;
  if(projectFailure){
    const damaged=projectFailure.original!=null;
    const why=projectFailure.error.name==='QuotaExceededError'?'Browser storage is full. Free space and try again.':
      projectFailure.error.name==='TorqueOtherTab'?'Another Torque tab changed the robots saved in this browser, so this tab stopped saving to keep them. Reload this tab to see them.':
      'Torque couldn’t save your changes in this browser. Check site storage and try again.';
    alert.querySelector('p').textContent=damaged?
      'Torque couldn’t read your saved project. The original is unchanged. Autosave is off. Use Save file… to keep your current robot before closing Torque.':
      why+' Use Save file… to keep a copy of your current robot.';
    $('#web-save-copy').textContent='Save file…';
    $('#web-save-retry').hidden=damaged;
    $('#web-save-retry').textContent=projectFailure.error.name==='TorqueOtherTab'?'Reload':'Try again';
    $('#web-save-original').hidden=!damaged;
  }
  if(state?.error){
    // Another tab's save stops this one until it reloads: trying again can never work.
    const stuck=state.error.name==='TorqueFolderChanged',all=stuck&&!!current?.otherEdits;
    alert.querySelector('p').textContent=state.error.name==='NotFoundError'?'Torque.json or the robot folder is missing. Reconnect the drive or put Torque.json back, then press Try again.':
      message(state.error)+(all?' Download changes keeps every robot in this tab in one file.':'');
    $('#web-save-copy').textContent=stuck?'Save file…':'Download changes';
    $('#web-save-retry').textContent=stuck?'Reload':'Try again';
    $('#web-save-original').hidden=!all;
    $('#web-save-original').textContent='Download changes';
    const toast=$('#toast');
    if(toast?.textContent==='Robot address saved on this device.')toast.hidden=true;
  }
  if(!failing)closed='';
  alert.hidden=!failing||alert.querySelector('p').textContent===closed;
  // web/offline.js reads this, as a closed error still means changes that are not saved.
  alert.toggleAttribute('data-unsaved',failing);
  // No dialog here: a save can fail by itself while the robot moves, and a dialog would cover Stop.
  const sim=$('#sim-saved');
  if(sim&&state&&sim.dataset.folder!==undefined)sim.textContent=status+' · '+state.name;
}
// The start screen and the folder prompt inside the app (setupFolderPrompt) say and do the same things.
const intro=supported?'Create a folder on this device or choose an existing one. Torque saves each robot, its CAD and its routes together.':
  'This browser can’t link a folder directly. Create a library in this browser or choose a robot’s Robot.json from Files to import a copy. Use Save file… for backups.';
// Without the folder picker the button makes a library in this browser, and says so.
const createLabel=supported?'Create robot folder':'Create library';
// A cancel, or Chrome's block on Documents itself, resolves to null.
const pickFolder=()=>window.showDirectoryPicker({mode:'readwrite',id:'torque-robots',startIn:'documents'}).catch(e=>{if(e.name==='AbortError')return null;throw e;});
// Create robot folder: a name, then a place for it. Resolves to the new folder, or null if the student cancels.
const create=$('#web-create'),createName=$('#web-create-name'),createError=$('#web-create-error'),createOk=$('#web-create-confirm');
let created=null;
function askNewFolder(){
  createError.hidden=true;
  create.showModal();createName.select();
  return new Promise(resolve=>{created=resolve;});
}
create.onclose=()=>{created?.(null);created=null;};
create.querySelector('button.secondary').onclick=()=>create.close();
create.onsubmit=async event=>{
  event.preventDefault();
  const name=createName.value.trim(),problem=nameProblem(name);
  if(problem){createError.textContent=problem;createError.hidden=false;return;}
  if(createOk.disabled)return;
  createOk.disabled=true;
  try{
    createError.hidden=true;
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
    const done=created;created=null;
    create.close();
    done(dir);
  }catch(e){
    // A cancel leaves the dialog open with folderHint above the button.
    if(e.name==='AbortError')return;
    // A folder the browser can't write in gives raw browser text otherwise.
    const blocked=['NoModificationAllowedError','InvalidModificationError','TypeMismatchError'].includes(e.name);
    createError.textContent=blocked?'Torque couldn’t make a folder there. Choose a different place, such as a folder inside Documents.':message(e);
    createError.hidden=false;
    if(!blocked)accessHelp(e,{folder:true,retry:()=>createOk.click()});
  }finally{createOk.disabled=false;}
};
function downloadCopy(text,name){
  const a=document.createElement('a');
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  a.href=url;a.download=name;a.hidden=true;document.body.append(a);
  a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
// A save this page refused (ui/simulation.js saveNow): moving or reloading now would lose the last edit.
const unsaved=()=>Error('Torque couldn’t save your last change, so it didn’t move your robots. Use Save file… to keep a copy of your robot, then try again.');
// The start screen's question inside the app, wherever a student would otherwise lose work: the bar's Save to a folder
// (no folder yet), the three-dot menu's Change robot folder (a folder linked), and a temporary session's warnings
// (window.TorqueSavePrompt). Without a folder, what the session holds moves into the one chosen before Torque reopens there.
function setupFolderPrompt(){
  const temporary=window.TorqueTemporary,linked=!!current;
  // A browser library without the folder picker has nowhere better to go.
  if(!supported&&!temporary)return;
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="web-save-folder" class="web-utility" aria-labelledby="web-save-folder-title" aria-describedby="web-save-folder-text web-save-folder-next">
      <h2 id="web-save-folder-title"></h2>
      <p id="web-save-folder-text"></p>
      <p id="web-save-folder-next" class="hint"></p>
      <p id="web-save-folder-error" role="alert" hidden></p>
      <p id="web-save-folder-status" role="status" hidden></p>
      <div class="button-row">
        <button type="button" class="primary" id="web-save-folder-create">${createLabel}</button>
        <button type="button" class="secondary" id="web-save-folder-pick">Choose robot folder</button>
        <button type="button" class="secondary" id="web-save-folder-copy" hidden>Save file…</button>
        <button type="button" class="secondary" id="web-save-folder-open" hidden></button>
        <button type="button" class="text-button" id="web-save-folder-later">Not now</button>
      </div>
    </dialog>`);
  const dialog=$('#web-save-folder'),buttons=[...dialog.querySelectorAll('button')];
  const [createButton,pick,copy,open,later]=buttons;
  const error=$('#web-save-folder-error'),status=$('#web-save-folder-status');
  const held=temporary?'this session’s robots':'the robots in this browser';
  let answer=null,asked=false,leaving=false,target=null;
  function ask(){
    target=null;
    $('#web-save-folder-title').textContent='Where should Torque save your robots?';
    $('#web-save-folder-text').textContent=supported?intro:'This browser can’t link a folder directly. Create a library in this browser to keep your robots on this device. Use Save file… for backups.';
    $('#web-save-folder-next').textContent=linked?'Switching folders reopens Torque. Changes stay in the current folder.':
      supported?'Torque copies the robots you have now into the folder and reopens on this page.':
      'Torque keeps the robots you have now in this browser and reopens on this page.';
    createButton.hidden=false;pick.hidden=!supported;copy.hidden=open.hidden=true;
    pick.textContent='Choose robot folder';pick.className='secondary';
    error.hidden=status.hidden=true;
  }
  // The chosen place already keeps Torque robots: never write over them or drop the session's without saying so.
  function taken(dir){
    target=dir;
    const name=dir?'“'+dir.name+'”':'This browser';
    $('#web-save-folder-title').textContent=dir?'This folder already has Torque robots':'This browser already has Torque robots';
    $('#web-save-folder-text').textContent=name+' already keeps another set of Torque robots, so Torque won’t copy '+held+' into it.'+
      (dir?' Choose another folder, or open this one as it is.':'');
    $('#web-save-folder-next').textContent=temporary?'If you open it, this session’s robots are gone. Keep the robot you’re editing with Save file… first.':
      'If you open it, the robots in this browser stay here.';
    createButton.hidden=true;pick.hidden=!dir;copy.hidden=!temporary;open.hidden=false;
    pick.textContent='Choose another folder';pick.className='primary';
    open.textContent=dir?'Open '+dir.name:'Open this browser’s robots';
    // After busy() gives the buttons back.
    setTimeout(()=>(dir?pick:open).focus());
  }
  async function leave(){
    leaving=true;
    status.textContent='Reopening Torque…';status.hidden=false;
    await window.TorqueLeaving?.();
    await window.TorqueUsb?.release();
    offline.reloadInto();
  }
  async function busy(task){
    for(const b of buttons)b.disabled=true;
    error.hidden=true;
    // Torque can't reopen while the robot is being written: said before anything is copied or remembered.
    try{const why=window.TorqueWriting?.();if(why)throw Error(why);await task();}
    catch(e){
      error.textContent=message(e);error.hidden=false;leaving=false;status.hidden=true;
      accessHelp(e,{folder:true});
    }finally{if(!leaving)for(const b of buttons)b.disabled=false;}
  }
  // What this page already moved: a retry after a later step failed links it instead of calling it someone else's.
  let carried=null,carriedId=null,kept=false;
  // The robots are kept: link them first, then carry what else this page holds. One of those can fail in a full
  // browser; say which before reopening, never silently.
  async function finish(choice,id){
    await remembered(choice);
    const lost=[];
    if(temporary&&choice.dir)try{keepTemporary(temporary.storage,localStorage);}catch{lost.push('this session’s controller and hub settings');}
    if(id!==undefined)try{window.deck.resume.carry(id);}catch{lost.push('the page you were on');}
    if(id)try{await window.TorqueBrowserAsset.carry(id);}catch{lost.push('your route export links');}
    if(!lost.length)return leave();
    target=choice.dir||null;
    error.textContent='Your robots are saved. Torque couldn’t keep '+lost.join(', ')+' in this browser.';error.hidden=false;
    createButton.hidden=pick.hidden=copy.hidden=true;open.hidden=false;open.textContent='Reopen Torque';
    setTimeout(()=>open.focus());
  }
  async function use(dir){
    if(linked){
      if(await dir.isSameEntry(current.dir))return dialog.close();
      await current.flush();
      // A new folder starts its own library. One with robots, or an autosave to recover, opens as the start screen opens it.
      if(!await holdsRobots(dir))await openFolder(dir,{create:true});
      await remembered({dir});
      return leave();
    }
    await onlyTab();
    if(window.TorqueSaveNow?.()===false)throw unsaved();
    // A move that stopped part-way may have left its autosave there: the start screen offers to restore it.
    let folder;
    try{folder=await carryToFolder(dir,{seed:temporary?.storage||localStorage,asset:window.TorqueBrowserAsset},carried);}
    catch(e){
      // This page's own only once Torque wrote there; a failure before any write leaves it as it was.
      if(await holdsRobots(dir).catch(()=>false)){carried=dir;carriedId=undefined;}
      throw e;
    }
    if(folder==='ours')return finish({dir},carriedId);
    if(!folder)return taken(dir);
    carried=dir;carriedId=folder.id;
    return finish({dir},folder.id);
  }
  async function useBrowser(){
    await onlyTab();
    if(!kept){
      if(browserHoldsRobots(localStorage))return taken(null);
      if(window.TorqueSaveNow?.()===false)throw unsaved();
      await window.TorqueBrowserAsset.keep();
      keepTemporary(temporary.storage,localStorage,true);
      kept=true;
    }
    return finish({browser:true},null);
  }
  createButton.onclick=()=>{
    if(!supported)return busy(useBrowser);
    void askNewFolder().then(dir=>dir&&busy(()=>use(dir)));
  };
  // The picker opens first, while the press still lets it.
  pick.onclick=()=>busy(async()=>{const dir=await pickFolder();if(dir)await use(dir);});
  copy.onclick=()=>$('#sim-save').click();
  open.onclick=()=>busy(async()=>{
    await remembered(target?{dir:target}:{browser:true});
    await leave();
  });
  later.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(leaving)e.preventDefault();};
  dialog.onclose=()=>{answer?.('later');answer=null;};
  // Resolves 'later' when the student closes it. once: only if no warning has asked yet this session.
  window.TorqueSavePrompt=({once=false}={})=>{
    if(dialog.open||once&&asked)return Promise.resolve('later');
    asked=true;
    if(!$('#menu').hidden)$('#more').click();
    ask();
    dialog.showModal();
    return new Promise(resolve=>{answer=resolve;});
  };
  const glyph='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#glyph-folder-open"/></svg>';
  if(linked){
    const item=document.createElement('button');
    item.type='button';item.id='menu-folder';item.setAttribute('role','menuitem');item.setAttribute('aria-haspopup','dialog');
    item.innerHTML=glyph+'Change robot folder';
    item.onclick=()=>void window.TorqueSavePrompt();
    $('#menu-restart').before(item);
  }else{
    const tab=document.createElement('button');
    tab.type='button';tab.id='web-save-folder-tab';tab.className='tab';tab.setAttribute('aria-haspopup','dialog');
    tab.title='Save to a folder';
    tab.innerHTML=glyph+'<span>Save to a folder</span>';
    tab.onclick=()=>void window.TorqueSavePrompt();
    $('#export-tab').after(tab);
  }
}
let mountPreferences;
function mount(){
  mountPreferences?.();
  setupRestart();
  const canChange=supported||!!current;
  const heading=canChange?'Robot folder':'Robot storage';
  const storage=document.createElement('button');
  storage.id='web-storage-label';storage.type='button';storage.title=heading;
  storage.setAttribute('aria-haspopup','dialog');
  if(window.TorqueTemporary){
    storage.setAttribute('role','menuitem');
    $('#menu-library').after(storage);
  }else{
    storage.className='text-button';
    $('#welcome').append(storage);
  }
  document.body.insertAdjacentHTML('beforeend',`
    <dialog id="web-folder-info" aria-labelledby="web-folder-title"><h2 id="web-folder-title">${heading}</h2>
      <p id="web-storage-description"></p>
      <p class="hint">${window.TorqueTemporary?'':canChange?'Switching folders reopens Torque. Changes stay in the current folder.':'In Setup, choose Save file… to download a backup or Open file… to restore one.'}</p>
      <div class="button-row"><button type="button" class="primary" id="web-folder-change" ${canChange?'':'hidden'}>Change robot folder</button>
        <button type="button" class="${canChange?'secondary':'primary'}" id="web-folder-done">Done</button></div>
    </dialog>
    <section id="web-save-error" class="notice" role="alert" hidden>
      <p></p><div class="button-row"><button class="secondary" id="web-save-copy">Download changes</button>
      <button class="secondary" id="web-save-original" hidden>Download original</button>
      <button class="primary" id="web-save-retry">Try again</button>
      <button class="text-button" id="web-save-close">Close</button></div>
    </section>`);
  $('#web-save-close').onclick=()=>{closed=$('#web-save-error p').textContent;display();};
  // It brings back a save error that was closed, with its buttons.
  storage.onclick=()=>{if(!$('#menu').hidden)$('#more').click();closed='';display();$('#web-folder-info').showModal();};
  $('#web-folder-done').onclick=()=>$('#web-folder-info').close();
  $('#web-folder-change').onclick=async()=>{
    $('#web-folder-info').close();
    // The same question as the menu's Change robot folder; a browser without the picker goes back to the start screen.
    if(window.TorqueSavePrompt)return void window.TorqueSavePrompt();
    try{
      await current?.flush();
      // First, as it refuses while the robot is being written.
      await window.TorqueLeaving?.();
      sessionStorage.setItem(switching,'1');
      await window.TorqueUsb?.release();
      location.reload();
    }catch(e){if(!lastState?.error)window.toast?.(message(e));}
  };
  const stuck=()=>lastState?.error?.name==='TorqueFolderChanged',downloadAll=()=>downloadCopy(current.snapshot(true),'Torque recovery.json');
  $('#web-save-copy').onclick=()=>lastState?.error&&!stuck()?downloadAll():$('#sim-save').click();
  $('#web-save-original').onclick=()=>current?downloadAll():downloadCopy(projectFailure.original,'Torque original.json');
  $('#web-save-retry').onclick=async()=>{
    if(stuck())return location.reload();
    if(projectFailure?.error.name==='TorqueOtherTab'){window.TorqueReloading=true;return location.reload();}
    if(!current)return projectFailure?.retry();
    try{
      if(current.dir.requestPermission)await current.dir.requestPermission(permission);
      await current.flush();
    }catch(e){display({...lastState,error:e});}
  };
  window.addEventListener('beforeunload',event=>{
    // A typed box or Setup's autosave timer still holds the last edit: saving it now marks a linked folder dirty while it writes.
    // A refused save (another tab's newer save, full storage) asks too, so the student can stay and keep the edit.
    const saved=window.TorqueSaveNow?.();
    // A temporary session keeps nothing, unless Torque reloads it after asking (web/offline.js, web/restart.js, the save note's Reload).
    if(!window.TorqueReloading&&(saved===false||window.TorqueTemporary)||current?.dirty){event.preventDefault();event.returnValue=true;}
  });
  setupFolderPrompt();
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
    description.textContent=intro+' Opt out for a temporary session.';
    note.textContent=detail;
    controls.hidden=false;
    choose.hidden=!supported;
    open.hidden=supported;
    resume.hidden=!choice?.dir;
    local.className=choice?.dir?'secondary':'primary';
    local.textContent=createLabel;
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
      // A cancel returns to the screen with folderHint.
      const dir=await pickFolder();
      return dir?load(dir,true):false;
    },()=>choose.click());
    resume.onclick=()=>act(async()=>{
      if(await choice.dir.requestPermission(permission)!=='granted')throw new DOMException('Permission needed','NotAllowedError');
      return load(choice.dir,false);
    },()=>resume.click());
    async function useBrowser(){
      if(!choice?.browser)await remembered({browser:true});
    }
    local.onclick=()=>{
      if(!supported)return act(useBrowser);
      void askNewFolder().then(dir=>dir&&act(()=>load(dir,true),()=>choose.click()));
    };
    const warning=$('#web-opt-warning');
    $('#web-opt-out').onclick=()=>warning.showModal();
    $('#web-opt-confirm').onclick=()=>{
      warning.close();
      return act(async()=>{
        const data=new Map();
        window.TorqueTemporary={files:new Map(),storage:{
          keys:()=>data.keys(),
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
window.TorqueStorageUI={mount,display,projectError,sameRobots};
window.TorqueStart=async()=>{
  await start();
  try{mountPreferences=await preferences(value=>remembered(value,'preferences'));}
  catch{/* Preference storage must never prevent a project from opening. */}
};
