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

// A temporary session's own settings for this device (controller profiles, hubs seen): a folder keeps them in this
// browser, as every linked folder does. With all=true the robots come too, for a browser's own library.
// A full browser can stop it part-way: what it wrote is put back as it was, so a retry finds the store unchanged.
export function keepTemporary(storage,store,all=false){
  const before=new Map();
  try{
    for(const key of storage.keys())if(all||!KEYS.includes(key)){
      before.set(key,store.getItem(key));
      store.setItem(key,storage.getItem(key));
    }
  }catch(e){
    for(const [key,value] of before){
      // Removing first frees the room the original needs.
      try{store.removeItem(key);if(value!==null)store.setItem(key,value);}catch{ /* nothing more to free */ }
    }
    throw e;
  }
}
