import {appearanceKey,prepareAppearance} from './appearance.js';

// Only portable, built-in choices belong in browser mode's optional cookie
// or separately linked preferences file.
const choices={
  'torque-app-colour':['mono','torque','purple','orange'],
  'torque-app-theme':['torque','dev','first','nyc-first'],
  'torque-font':['inter','dyslexic','system'],
  'torque-sim-scene':['plain','championship','christmas','forest','space','roosevelt'],
  'deck-theme':['system','dark','light'],
  'deck-reduce-motion':['on','off'],
  'deck-keep-awake':['on','off'],
  'deck-virtual-keyboard':['on','off']
};
for(const key of ['colour','theme'])choices['torque-station-'+key]=['same',...choices['torque-app-'+key]];
// A robot folder already has an autosave, conflict detection and recovery.
// Keep its settings in that same workspace, including user-created colours,
// imported theme IDs and Driver Station choices. Never mirror them in cookies.
const preferenceKey='torque-web:preferences';
const fields=[...Object.keys(choices),'torque-looks','torque-colours','torque-app-colour-last','torque-station-colour-last',
  'torque-update-dismissed','torque.swyft.model','deck-ds-settings','torque-trip-muted','torque-trip-best'];

function folderPreferences(store){
  const settings=Object.create(null);
  let saved;
  try{saved=JSON.parse(store.getItem(preferenceKey));}catch{/* Ignore invalid settings, never borrow the browser's. */}
  for(const key of fields)if(typeof saved?.[key]==='string')settings[key]=saved[key];
  function update(key,value){
    if(!fields.includes(key)||(settings[key]??null)===value)return;
    const next={...settings};
    if(value===null)delete next[key];else next[key]=value;
    store.setItem(preferenceKey,JSON.stringify(next));
    if(value===null)delete settings[key];else settings[key]=value;
  }
  return {getItem:key=>settings[key]??null,setItem:(key,v)=>update(key,String(v)),removeItem:key=>update(key,null)};
}

// Called only for migration. openFolder consults the seed only on creation.
// A temporary session is an independent source, even on a shared computer.
export function preferenceSeed(source){
  let appearance=null,previous={};
  // The cookie can outlive the old localStorage preference keys.
  try{
    if(source===window.localStorage){
      const raw=document.cookie.split('; ').find(v=>v.startsWith(cookie));
      if(raw)previous=clean(JSON.parse(decodeURIComponent(raw.slice(cookie.length))));
    }
  }catch{/* Cookie access may be blocked. */}
  return {
    keys:()=>typeof source.keys==='function'?source.keys():Object.keys(source),
    async prepareAppearance(dir){appearance=await prepareAppearance(dir,source);},
    getItem(key){
      if(key===appearanceKey)return appearance;
      if(key!==preferenceKey)return source.getItem(key);
      const settings={};
      for(const field of fields){
        const value=source.getItem(field)??previous[field];
        if(value!=null)settings[field]=value;
      }
      return Object.keys(settings).length?JSON.stringify(settings):null;
    }
  };
}
const fileName='Torque preferences.json',cookie='torquePreferences=';
function clean(source){
  return Object.fromEntries(Object.entries(choices).filter(([k,values])=>values.includes(source?.[k])).map(([k])=>[k,source[k]]));
}
function current(){
  return clean(Object.fromEntries(Object.keys(choices).map(k=>[k,localStorage.getItem(k)])));
}
function restore(values,overwrite){
  const checked=clean(values);
  // Restored theme IDs already use separate colour and theme fields.
  if(checked['torque-app-theme']&&!localStorage.getItem('torque-looks'))localStorage.setItem('torque-looks','3');
  for(const [key,value] of Object.entries(checked)){
    if(overwrite||localStorage.getItem(key)===null)localStorage.setItem(key,value);
  }
}
function saveCookie(data){
  try{
    document.cookie=cookie+encodeURIComponent(JSON.stringify(data))+'; Path=/torque/; SameSite=Strict; Max-Age=31536000'+(location.protocol==='https:'?'; Secure':'');
  }catch{/* Local preferences still work when cookies are blocked. */}
}
async function contents(handle){
  const file=await handle.getFile();
  if(file.size>4096)throw Error('Unexpected preference file');
  return file.text();
}
export async function preferences(remember){
  // TorqueStart awaits this before boot.js loads theme.js, motion.js or the UI.
  if(window.TorqueTemporary||window.TorqueWorkspace){
    window.TorquePreferenceStorage=window.TorqueTemporary?.storage||folderPreferences(window.TorqueWorkspace.storage);
    return;
  }
  let handle,previous,status,disconnect,paused=false,pending=Promise.resolve();
  const report=text=>{if(status)status.textContent=text;};
  function pause(){
    paused=true;
    report('Folder updates paused. Check access and reopen Torque to load the folder’s settings. Your choices are saved in this browser.');
  }
  try{
    const raw=document.cookie.split('; ').find(v=>v.startsWith(cookie));
    if(raw&&!localStorage.getItem('torque-looks'))restore(JSON.parse(decodeURIComponent(raw.slice(cookie.length))),false);
  }catch{/* Ignore missing or damaged cookies. */}
  async function write(data){
    if(!handle||paused)return;
    const next=JSON.stringify({torquePreferences:1,settings:data},null,2);
    if(next===previous)return;
    const target=handle,stream=await target.createWritable();
    try{
      if(await contents(target)!==previous||target!==handle)throw Error('Preferences changed elsewhere');
      await stream.write(next);
      await stream.close();
      previous=next;
      report('Preferences saved to '+fileName+'.');
    }catch(e){await stream.abort().catch(()=>{});throw e;}
  }
  try{
    const saved=await remember();
    if(saved?.dir){
      handle=await saved.dir.getFileHandle(fileName);
      previous=await contents(handle);
      const file=JSON.parse(previous);
      if(file?.torquePreferences!==1||!file.settings||typeof file.settings!=='object'||Array.isArray(file.settings))throw Error();
      restore(file.settings,true);
    }
  }catch{pause();}
  let last=JSON.stringify(current());
  function changed(){
    const data=current(),now=JSON.stringify(data);
    if(now===last)return;
    last=now;
    saveCookie(data);
    if(handle&&!paused)pending=pending.then(()=>write(data)).catch(pause);
  }
  window.TorquePreferenceChanged=key=>{if(Object.hasOwn(choices,key))changed();};
  window.addEventListener('torque-sim-scene',changed);
  return function mount(){
    const panel=document.querySelector('#sim-scenes').closest('section');
    panel.insertAdjacentHTML('afterend',`<section class="settings-group" data-settings-panel="appearance" aria-labelledby="preferences-title">
      <div class="settings-group-head"><h2 id="preferences-title">Remember preferences</h2>
      <p>Torque remembers built-in colours, themes, text and device options in this browser using site storage and a cookie.</p></div>
      <div class="settings-group-body"><p class="hint" role="status" id="preferences-status"></p>
      <div class="button-row"><button type="button" class="secondary" id="preferences-link">Choose preferences folder…</button>
      <button type="button" class="secondary" id="preferences-unlink">Disconnect folder</button></div></div></section>`);
    const section=panel.nextElementSibling;
    section.hidden=panel.hidden;
    status=section.querySelector('#preferences-status');
    const link=section.querySelector('#preferences-link');
    disconnect=section.querySelector('#preferences-unlink');
    function show(){
      disconnect.hidden=!handle&&!paused;
      link.hidden=!window.showDirectoryPicker||!disconnect.hidden;
      if(paused)return pause();
      report(handle?'Using '+fileName+'. Changes from other devices load when Torque reopens.':
        link.hidden?'Folder sharing needs a browser with folder access.':'Choose a personal folder in Google Drive for desktop or another synced folder. Open the same folder on each device. Robot projects stay separate.');
    }
    show();
    disconnect.onclick=async()=>{
      disconnect.disabled=true;
      try{await pending;await remember({dir:null});handle=null;paused=false;show();}
      catch{report('Could not disconnect the folder. Try again.');}
      finally{disconnect.disabled=false;}
    };
    link.onclick=async()=>{
      link.disabled=true;
      try{
        const dir=await window.showDirectoryPicker({mode:'readwrite',id:'torque-preferences'});
        let target;
        try{target=await dir.getFileHandle(fileName);}
        catch(e){if(e.name!=='NotFoundError')throw e;}
        if(target){
          const data=JSON.parse(await contents(target));
          if(data?.torquePreferences!==1||!data.settings||typeof data.settings!=='object'||Array.isArray(data.settings))throw Error();
          await remember({dir});
          link.hidden=true;disconnect.hidden=false;
          report('Folder linked. Reopen Torque to load these preferences and start saving changes.');
        }else{
          handle=await dir.getFileHandle(fileName,{create:true});
          previous='';
          await write(current());
          await remember({dir});
          show();
        }
      }catch(e){
        handle=null;
        if(e.name!=='AbortError')report('Could not link the folder. Check write access or choose a folder without an existing '+fileName+'.');
      }finally{link.disabled=false;}
    };
  };
}
