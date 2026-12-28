// Keep imported assets out of every Torque.json autosave. The folder's
// manifest names immutable files in the same hash catalogue as the CAD.
import {optional,write} from './folder.js';

export const appearanceKey='torque-web:appearance';
const types={fonts:{ext:'.font',max:10000000},themes:{ext:'.theme',max:32*1024*1024}};

let db;
async function browserAppearance(store,action,data){
  db??=new Promise((resolve,reject)=>{
    const r=indexedDB.open('torque-appearance',1);
    r.onupgradeneeded=()=>{for(const s of ['themes','fonts'])r.result.createObjectStore(s,{keyPath:'id'});};
    r.onsuccess=()=>{r.result.onclose=()=>{db=null;};resolve(r.result);};r.onerror=()=>reject(r.error);
  });
  const database=await db.catch(e=>{db=null;throw e;});
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(store,action==='list'?'readonly':'readwrite'),items=tx.objectStore(store);
    const value=data;
    const req=action==='list'?items.getAll():action==='remove'?items.delete(data):items.put(value);
    tx.oncomplete=()=>resolve(action==='save'?value:req.result);
    tx.onabort=()=>reject(tx.error);
  });
}
function memory(temporary,store,action,data){
  const items=(temporary.appearance??={fonts:new Map(),themes:new Map()})[store];
  if(action==='list')return Array.from(items.values(),item=>structuredClone(item));
  if(action==='remove')return items.delete(data);
  items.set(data.id,structuredClone(data));
  return data;
}

async function fileName(store,bytes){
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(hash.slice(0,16),n=>n.toString(16).padStart(2,'0')).join('')+types[store].ext;
}
async function readFile(dir,store,name){
  const {ext,max}=types[store];
  if(typeof name!=='string'||!name.endsWith(ext)||!/^[a-f0-9]{32}$/.test(name.slice(0,-ext.length)))throw Error('Invalid appearance file.');
  const folder=await dir.getDirectoryHandle('Torque models');
  const file=await (await folder.getFileHandle(name)).getFile();
  if(!file.size||file.size>max)throw Error('Invalid appearance file size.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(await fileName(store,bytes)!==name)throw Error('A font or theme changed outside Torque.');
  return bytes;
}
async function saveFile(dir,store,item){
  const bytes=store==='fonts'?item.data:new TextEncoder().encode(JSON.stringify(item));
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>types[store].max)throw Error('Invalid appearance file size.');
  const file=await fileName(store,bytes),folder=await dir.getDirectoryHandle('Torque models',{create:true});
  const prior=await optional(folder,file);
  if(prior&&(await prior.getFile()).size)await readFile(dir,store,file);
  else{
    const handle=await folder.getFileHandle(file,{create:true});
    await write(handle,bytes,async()=>{if((await handle.getFile()).size)throw Error('Another tab added this file. Try again.');});
  }
  return store==='fonts'?{id:item.id,name:item.name,variable:!!item.variable,file}:{id:item.id,file};
}
async function listFiles(dir,store,entries){
  const items=[];
  for(const entry of entries){
    try{
      if(store==='fonts'){
        if(!/^font-[a-f0-9-]{36}$/.test(entry.id)||typeof entry.name!=='string'||entry.name.length>40)continue;
        const data=await readFile(dir,store,entry.file);
        items.push({id:entry.id,name:entry.name,data,variable:!!entry.variable});
      }else{
        const item=JSON.parse(new TextDecoder().decode(await readFile(dir,store,entry.file)));
        if(item.id===entry.id&&window.DeckThemes.valid(item))items.push(item);
      }
    }catch{/* A missing font or damaged theme should not hide the rest of the library. */}
  }
  return items;
}

export async function appearanceItem(store,action,data){
  if(action==='save'&&store==='fonts')data={...data,id:'font-'+crypto.randomUUID()};
  const workspace=window.TorqueWorkspace;
  if(window.TorqueTemporary)return memory(window.TorqueTemporary,store,action,data);
  if(!workspace)return browserAppearance(store,action,data);
  const {dir,storage}=workspace;
  const saved=action==='save'?await saveFile(dir,store,data):null;
  // Re-read after the asynchronous file write so concurrent imports both survive.
  const index=JSON.parse(storage.getItem(appearanceKey)||'{}');
  const entries=index[store]||[];
  if(action==='list')return listFiles(dir,store,entries);
  index[store]=entries.filter(entry=>entry.id!==(saved?.id||data));
  if(saved)index[store].push(saved);
  // Other entries and the recovery point can still reference the same file.
  storage.setItem(appearanceKey,JSON.stringify(index));
  return data;
}

// Only openFolder's new-folder branch invokes this. Existing folders never
// inherit imported files from another workspace or this browser's profile.
export async function prepareAppearance(dir,source){
  const temporary=globalThis.window?.TorqueTemporary;
  if(source!==(temporary?.storage||globalThis.window?.localStorage))return null;
  if(!temporary&&globalThis.indexedDB?.databases&&!(await indexedDB.databases()).some(d=>d.name==='torque-appearance'))return null;
  const index={};
  for(const store of Object.keys(types)){
    const items=temporary?memory(temporary,store,'list'):await browserAppearance(store,'list');
    if(items.length){
      index[store]=[];
      for(const item of items)index[store].push(await saveFile(dir,store,item));
    }
  }
  return Object.keys(index).length?JSON.stringify(index):null;
}

// The user explicitly chose to retain a session on a browser without a
// directory picker. Preserve IDs referenced by the session’s preferences.
export async function keepAppearance(){
  const imported=window.TorqueTemporary?.appearance;
  if(!imported)return;
  for(const store of Object.keys(types)){
    for(const item of imported[store].values())await browserAppearance(store,'save',item);
  }
}
