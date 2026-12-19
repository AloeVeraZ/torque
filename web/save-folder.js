// Moving what a session holds into storage that lasts, from inside the app (the folder prompt in web/startup.js).
// Nothing here ever writes over robots that are already kept somewhere.
import {openFolder,FILE,KEYS,PROJECT,OLD,LIBRARY} from './folder.js';

// A folder holds Torque robots when it has Torque.json, or an autosave Torque would offer to recover.
export async function holdsRobots(dir){
  for(const name of [FILE,'Torque autosave.json']){
    try{await dir.getFileHandle(name);return true;}
    catch(e){if(e.name!=='NotFoundError')throw e;}
  }
  return false;
}

// This browser's own library has robots (web/runtime.js and ui/simulation.js write these keys).
export function browserHoldsRobots(store){
  if(store.getItem(PROJECT)!==null||store.getItem(OLD)!==null)return true;
  try{return JSON.parse(store.getItem(LIBRARY))?.robots?.length>0;}catch{return true;}
}

// A new robot folder seeded from the session's store and files. Returns null, writing nothing, when the folder already
// holds robots: openFolder would open those as they are and leave the session's behind. 'ours' when it holds them
// because this page already carried the session there (carried), and a later step failed: it only needs linking.
export async function carryToFolder(dir,{seed,asset},carried=null){
  if(await holdsRobots(dir))return carried&&await dir.isSameEntry(carried)?'ours':null;
  return openFolder(dir,{create:true,seed,asset});
}

// What a temporary session holds beside its robots, against what this browser already keeps under the same key
// (web/controllers.js, web/debug.js, web/runtime.js write these). Every folder and the browser library share them.
// Maps of one entry per hub, robot or controller: both kept, the session's entry winning.
const MERGE=['torque-web:configuration-notes','torque-web:debug-crashes','torque-web:zones'];
// A hub this session saw has been seen on this device.
const SESSION_WINS=['torque-web:hub-seen'];
// Anything else the browser already has (controller order, keybinds, the keyboard's slot) stays the browser's.
function kept(key,session,browser,all){
  if(browser===null||SESSION_WINS.includes(key)||all&&KEYS.includes(key))return session;
  if(!MERGE.includes(key))return null;
  try{
    const a=JSON.parse(browser),b=JSON.parse(session);
    if([a,b].every(v=>v&&typeof v==='object'&&!Array.isArray(v)))return JSON.stringify({...a,...b});
  }catch{ /* an unreadable map stays as the browser has it */ }
  return null;
}

// A temporary session's own settings for this device (controller profiles, hubs seen): a folder keeps them in this
// browser, as every linked folder does. With all=true the robots come too, for a browser's own library.
// A full browser can stop it part-way: everything it wrote is taken out before the originals go back, so they have
// the room they had, and a retry finds the store unchanged.
export function keepTemporary(storage,store,all=false){
  const before=new Map();
  try{
    for(const key of storage.keys()){
      if(!all&&KEYS.includes(key))continue;
      const browser=store.getItem(key),value=kept(key,storage.getItem(key),browser,all);
      if(value===null||value===browser)continue;
      store.setItem(key,value);
      // Recorded once written: a write that failed changed nothing.
      before.set(key,browser);
    }
  }catch(e){
    for(const key of before.keys())store.removeItem(key);
    const lost=[];
    for(const [key,value] of before){
      if(value===null)continue;
      try{store.setItem(key,value);}catch{lost.push(key);}
    }
    if(lost.length)throw Error('This browser’s storage is full, and Torque couldn’t put back '+lost.join(', ')+'. Free some space, then try again.',{cause:e});
    throw e;
  }
}
