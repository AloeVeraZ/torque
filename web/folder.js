// The chosen directory is authoritative. Only the directory grant is remembered
// by the browser. The renderer needs synchronous reads during its first draw.
import {checkFolders,robotFolders,nestedFolder} from './robot-folders.js';
export const FILE='Torque.json';
export const PROJECT='deck-simulation-project-v2', OLD='deck-simulation-project-v1', LIBRARY='torque-web:robots';
// These settings include plain strings (e.g. sent-code fingerprints). Copy
// only Torque's own keys from a session, never the rest of a browser origin.
const RAW=['torque-folded-cards','torque-reliable-closed',...[
  'profiles','keyboard','preferred','zones','debug-crashes','debug-failed','configuration-notes',
  'hub-seen','hub-wifi-robots','sent-code'].map(name=>'torque-web:'+name)];
const rawKey=key=>RAW.includes(key)||/^torque-(?:auto-sent-v1|teleop-sent-v1|hub-checks):/.test(key);
export const KEYS=[PROJECT,OLD,LIBRARY,'deck-simulation-start-v1','torque-debug-devices','torque-debug-checks',
  'torque-debug-sensing','torque-debug-found','torque-camera','torque-cad-sensors-found',
  'torque-web:preferences','torque-web:appearance','torque-web:exports'];
const DEMO='preset:startermecanum';
const MAX=32*1024*1024,MAX_CAD=150*1024*1024;
const MODEL=/^[0-9a-f]{32}\.glb$/;
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const error=()=>Error('Torque.json is incomplete or has an unsupported format. Choose another folder or restore a saved copy.');
const conflict=()=>Error('Torque.json changed outside this tab. Download your changes before reopening the folder.');
function checkRobots(lib){
  if(!record(lib)||lib.version!==2||!Array.isArray(lib.robots))throw error();
  const ids=new Set();
  for(const r of lib.robots){
    if(!record(r)||typeof r.name!=='string'||!r.name||typeof r.id!=='string'||!r.id||ids.has(r.id)||
       typeof r.url!=='string'||typeof r.ssid!=='string'||r.name.length>90||r.url.length>2048||
       ![1,2].includes(r.controllerCount))throw error();
    let u;
    try{u=new URL(r.url);}catch{throw error();}
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw error();
    ids.add(r.id);
  }
}
function modelNames(project){
  const names=new Set();
  if(project!=null){
    if(!record(project)||!Array.isArray(project.setups)||typeof project.setupId!=='string'||!record(project.robot))throw error();
    for(const setup of project.setups)if(!record(setup)||typeof setup.id!=='string'||!record(setup.data))throw error();
    // The website replaces only the reserved demo on startup. Missing files
    // belonging to an obsolete demo must not lock out a student's library.
    for(const {id,data:p} of [{id:project.setupId,data:project},...project.setups]){
      if(id===DEMO)continue;
      if(!p.model)continue;
      if(typeof p.model.id!=='string'||!MODEL.test(p.model.id))throw error();
      names.add(p.model.id);
    }
  }
  return names;
}
// Where a student is in a robot, not what the robot is: the open Setup step, list entry, path and view, and what opening a page marks.
const LOOKS=Object.fromEntries(['setupStep','setupFocus','setupDone','controllerSet','garageTile','railFolded','view','link','active'].map(k=>[k,undefined]));
// Opening a page makes empty places for measurements, and an empty one holds none.
const filled=v=>{
  if(!record(v))return v;
  const kept=Object.entries(v).map(([k,x])=>[k,filled(x)]).filter(([,x])=>x!==undefined);
  return kept.length?Object.fromEntries(kept):undefined;
};
// A layout's route is planned from its pins and planned again when it is missing: opening Simulate stores one, and no work is lost with it.
const bare=p=>p?.setups?.length?p.setups.map(s=>({...s,data:{...s.data,...LOOKS,calibration:filled(s.data.calibration),
  layouts:s.data.layouts?.map(l=>({...l,route:undefined}))}})):p;
const essence=text=>{const d=JSON.parse(text);return JSON.stringify(d.torqueFolder?{...d,project:bare(d.project),robotFolders:0}:bare(d));};
// Whether two saved projects, or two Torque.json files, hold the same robots: a tab that only looked around changed nothing.
export function sameRobots(a,b){
  try{return essence(a)===essence(b);}catch{return false;}
}
function unpack(text){
  let data;
  try{data=JSON.parse(text);}catch{throw error();}
  if(!record(data)||data.torqueFolder!==1||!/^([a-f0-9-]{36})$/.test(data.id)||!record(data.settings)||
     !Object.hasOwn(data,'project')||!record(data.robots))throw error();
  checkRobots(data.robots);
  modelNames(data.project);
  if(data.kit&&(!MODEL.test(data.kit.file)||!record(data.kit.meta)))throw error();
  const values=new Map([[LIBRARY,JSON.stringify(data.robots)]]);
  if(data.project)values.set(PROJECT,JSON.stringify(data.project));
  for(const [key,value] of Object.entries(data.settings)){
    if(!KEYS.includes(key)||key===PROJECT||key===LIBRARY)throw error();
    values.set(key,JSON.stringify(value));
  }
  if(data.raw!==undefined){
    if(!record(data.raw))throw error();
    for(const [key,value] of Object.entries(data.raw)){
      if(!rawKey(key)||typeof value!=='string'||values.has(key))throw error();
      values.set(key,value);
    }
  }
  return {id:data.id,kit:data.kit||null,values,folders:checkFolders(data.robotFolders)};
}
export async function optional(dir,name){
  try{return await dir.getFileHandle(name);}
  catch(e){if(e.name==='NotFoundError')return null;throw e;}
}
async function textOf(handle){
  const f=await handle.getFile();
  if(f.size>MAX)throw Error('Torque.json exceeds 32 MiB. Keep CAD in the Torque models folder.');
  return f.text();
}
export async function write(handle,data,verify){
  const file=await handle.createWritable({mode:'exclusive'});
  try{await file.write(data);await verify();await file.close();}
  catch(e){await file.abort().catch(()=>{});throw e;}
}
async function modelId(bytes){
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return Array.from(digest.subarray(0,16),v=>v.toString(16).padStart(2,'0')).join('')+'.glb';
}
async function readModel(dir,name){
  if(!MODEL.test(name))throw error();
  let file;
  try{file=await (await (await dir.getDirectoryHandle('Torque models')).getFileHandle(name)).getFile();}
  catch(e){if(e.name!=='NotFoundError')throw e;throw Error('A CAD file is missing. Restore Torque models next to Torque.json.');}
  if(file.size>MAX_CAD)throw Error('A robot model exceeds 150 MiB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(await modelId(bytes)!==name)throw Error('A CAD file changed. Restore the original in Torque models.');
  return bytes;
}
async function addModel(dir,bytes,expected){
  if(!(bytes instanceof Uint8Array)||bytes.length>MAX_CAD)throw Error('The saved CAD is missing or too large.');
  const name=await modelId(bytes);
  if(expected&&expected!==name)throw Error('A robot model has changed. Reimport the original file.');
  const models=await dir.getDirectoryHandle('Torque models',{create:true});
  const existing=await optional(models,name);
  if(existing&&(await existing.getFile()).size){await readModel(dir,name);return name;}
  const handle=await models.getFileHandle(name,{create:true});
  await write(handle,bytes,async()=>{if((await handle.getFile()).size)throw conflict();});
  return name;
}
function withLock(task){
  return globalThis.navigator?.locks?.request ? navigator.locks.request('torque-folder-write',task):task();
}
// Write one complete recovery point in the selected folder before replacing
// the primary file. Both the record and the version it was based on are pinned.
const BACKUP='Torque autosave.json';
export async function digest(text){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
async function recoveryRecord(dir){
  const file=await optional(dir,BACKUP);
  if(!file)return null;
  const f=await file.getFile();
  if(!f.size)return {file,raw:''}; // interrupted before the first close
  if(f.size>MAX+1024)return null;
  const raw=await f.text();
  try{
    const data=JSON.parse(raw);
    if(data.torqueAutosave!==1||!Number.isSafeInteger(data.when)||typeof data.base!=='string')return null;
    const text=JSON.stringify(data.workspace,null,2);
    if(await digest(text)!==data.hash)return null;
    const {id}=unpack(text);
    return {file,raw,id,text,base:data.base,when:data.when,hash:data.hash};
  }catch{return null;}
}
async function checkpoint(dir,id,base,next,verify,prior){
  const entry=await recoveryRecord(dir);
  const baseHash=await digest(base),hash=await digest(next);
  if((!entry&&await optional(dir,BACKUP))||(entry?.id&&entry.id!==id))
    throw Error('Keep the file named Torque autosave.json in a safe place and move it out of this folder before retrying.');
  if(entry?.hash===hash&&entry.base===baseHash)return hash;
  if(entry?.base===baseHash&&entry.hash!==baseHash&&entry.hash!==prior)
    throw Error('Another tab left an unfinished save. Download your changes and reopen the folder to recover it.');
  const file=entry?.file||await dir.getFileHandle(BACKUP,{create:true});
  const record={torqueAutosave:1,when:Date.now(),base:baseHash,hash,workspace:JSON.parse(next)};
  await write(file,JSON.stringify(record),async()=>{
    if(await (await file.getFile()).text()!==(entry?.raw||''))throw conflict();
    await verify();
  });
  return hash;
}
async function validateAssets(dir,values,kit,checked=new Set()){
  for(const name of modelNames(JSON.parse(values.get(PROJECT)||'null'))){
    if(!checked.has(name)){await readModel(dir,name);checked.add(name);}
  }
  if(kit&&!checked.has(kit.file)){await readModel(dir,kit.file);checked.add(kit.file);}
}
// Wait for an ordinary save in a different tab before offering recovery.
export function findRecovery(dir){return withLock(()=>inspectRecovery(dir));}
async function inspectRecovery(dir){
  const entry=await recoveryRecord(dir);
  if(!entry?.hash)return null;
  const handle=await optional(dir,FILE);
  const before=handle?await textOf(handle):null;
  if(before===entry.text)return null;
  let primary;
  try{if(before!==null)primary=unpack(before);}catch{ /* keep broken bytes before repair */ }
  // An independently edited, readable project always wins over a stale copy.
  if(primary&&(primary.id!==entry.id||entry.base!==await digest(before)))return null;
  if(!primary&&before){
    // A newer file format or a different project is not a failed write.
    let data;
    try{data=JSON.parse(before);}catch{ /* unreadable primary */ }
    if(data&&((data.id&&data.id!==entry.id)||(data.torqueFolder&&data.torqueFolder!==1)))return null;
  }
  const parsed=unpack(entry.text);
  await validateAssets(dir,parsed.values,parsed.kit);
  async function verifyOriginal(){
    const now=await optional(dir,FILE);
    if(!handle?now:(!now||!await handle.isSameEntry(now)||await textOf(now)!==before))throw conflict();
    if((await recoveryRecord(dir))?.raw!==entry.raw)throw conflict();
  }
  // A power loss can split the journal, the shareable files and the primary.
  // Reconcile the user's chosen revision before publishing that revision.
  async function restoreCopies(text,other){
    const doc=JSON.parse(text);
    if(!doc.robotFolders?.length&&!other?.length)return;
    const copies=await robotFolders(dir,doc.id,other||[],{readModel,write,digest});
    const plan=await copies.plan(doc,verifyOriginal,true);
    await plan.writeFiles();
    await plan.finish();
  }
  return {
    when:entry.when,kind:primary?'interrupted':handle?'damaged':'missing',
    recover:()=>withLock(async()=>{
      await verifyOriginal();
      if(!primary&&handle){
        // Preserve the exact original, even if it was not valid UTF-8.
        const name='Torque damaged '+crypto.randomUUID()+'.json';
        const copy=await dir.getFileHandle(name,{create:true});
        await write(copy,await handle.getFile(),async()=>{
          if((await copy.getFile()).size)throw conflict();
          await verifyOriginal();
        });
      }
      await verifyOriginal();
      await restoreCopies(entry.text,primary?.folders);
      const main=handle||await dir.getFileHandle(FILE,{create:true});
      await write(main,entry.text,async()=>{
        if(handle)await verifyOriginal();
        else if((await main.getFile()).size||(await recoveryRecord(dir))?.raw!==entry.raw)throw conflict();
      });
    }),
    // Discarding an interrupted edit is explicit. Replace just our own staged
    // snapshot with the still-valid primary so it cannot resurface later.
    keep:primary?()=>withLock(async()=>{
      await verifyOriginal();
      await restoreCopies(before,parsed.folders);
      const workspace=JSON.parse(before);
      const hash=await digest(JSON.stringify(workspace,null,2));
      await write(entry.file,JSON.stringify({torqueAutosave:1,when:Date.now(),base:hash,hash,workspace}),verifyOriginal);
    }):null
  };
}

export async function openFolder(dir,{create=false,seed,asset,onState=()=>{}}={}){
  let expected,handle,id,kit,values,folders=[],archiving=false,lostModel=null;
  const checked=new Set();
  await withLock(async()=>{
    handle=await optional(dir,FILE);
    if(handle){
      expected=await textOf(handle);
      ({id,kit,values,folders}=unpack(expected));
      // Verify only referenced files. Never enumerate an arbitrary directory.
      await validateAssets(dir,values,kit,checked);
      // The demo's own CAD may be gone (modelNames): ui/simulation.js refreshStarter must know before it keeps a changed demo.
      const p=JSON.parse(values.get(PROJECT)||'null'),demo=p?.setupId===DEMO?p:p?.setups.find(s=>s.id===DEMO)?.data;
      // A browser error (a drive that is busy) does not mean the file is gone.
      if(demo?.model)await readModel(dir,demo.model.id).catch(e=>{if(e.name==='Error')lostModel=demo.model.id;});
      return;
    }
    if(create&&await nestedFolder(dir))throw Error('This folder contains one robot. Choose its parent folder or use Setup → Open file… to import Robot.json.');
    if(!create)throw Error('Torque.json is missing. Restore it or choose a different robot folder.');
    id=crypto.randomUUID();kit=null;values=new Map();
    await seed?.prepareAppearance?.(dir);
    const keys=new Set([...KEYS,...RAW]);
    for(const key of seed?.keys?.()||[])if(rawKey(key))keys.add(key);
    if(seed)for(const key of keys){
      const raw=seed.getItem(key);
      if(raw!=null)values.set(key,raw);
    }
    if(!values.has(LIBRARY))values.set(LIBRARY,'{"version":2,"robots":[],"lastId":null}');
    unpack(snapshot());
    for(const name of modelNames(JSON.parse(values.get(PROJECT)||'null')))
      await addModel(dir,await asset('model:'+name),name);
    const savedKit=asset&&await asset('kit:strafer');
    if(savedKit){
      if(!record(savedKit.meta))throw error();
      kit={file:await addModel(dir,savedKit.bytes),meta:savedKit.meta};
    }
    expected=snapshot();
    unpack(expected);
    const absent=async()=>{if(await optional(dir,FILE))throw conflict();};
    await absent();
    await checkpoint(dir,id,'',expected,absent);
    await absent();
    handle=await dir.getFileHandle(FILE,{create:true});
    await write(handle,expected,async()=>{if((await handle.getFile()).size)throw conflict();});
  });
  const copies=await robotFolders(dir,id,folders,{readModel,write,digest});
  function snapshot(recovery=false,robotFolders=folders){
    const settings={},raw={};
    for(const [key,value] of values){
      if(rawKey(key))raw[key]=value;
      else if(key!==LIBRARY&&key!==PROJECT)settings[key]=JSON.parse(value);
    }
    const text=JSON.stringify({torqueFolder:1,id,robots:JSON.parse(values.get(LIBRARY)),
      project:JSON.parse(values.get(PROJECT)||'null'),settings,raw:Object.keys(raw).length?raw:undefined,kit,robotFolders},null,2);
    if(!recovery&&new Blob([text]).size>MAX)throw Error('Torque.json exceeds 32 MiB. Save a separate project file.');
    return text;
  }
  let changed=0,saved=0,tried=0,running,failed,prior;
  function report(){onState({name:dir.name,dirty:changed!==saved,error:failed});}
  async function verify(){
    const current=await optional(dir,FILE);
    // A folder on a drive that was unplugged comes back, so a retry can still save. One that changed never matches again.
    if(!current)throw new DOMException('Torque.json is missing.','NotFoundError');
    if(!await handle.isSameEntry(current)||await textOf(current)!==expected)
      throw Object.assign(Error('Another Torque tab or program changed this robot folder, so this tab stopped saving. Download your changes before reloading.'),{name:'TorqueFolderChanged'});
  }
  function flush(){
    if(running)return running;
    if(changed===saved)return Promise.resolve();
    // A robot's file changed outside Torque stays said while the other robots go on being saved.
    if(!failed?.outside)failed=null;
    report();
    running=withLock(async()=>{
      while(changed!==saved){
        const revision=tried=changed;
        let next=snapshot();
        const parsed=unpack(next);
        await validateAssets(dir,parsed.values,parsed.kit,checked);
        try{await verify();}
        catch(e){
          if(e.name!=='TorqueFolderChanged'||prior||!await handle.isSameEntry(await optional(dir,FILE)))throw e;
          const now=await textOf(handle);
          // Another tab only looked around (the Setup step it opened): go on from what it wrote.
          if(sameRobots(now,expected)){folders=unpack(now).folders;expected=now;copies.adopt(folders);next=snapshot();}
          // This tab only looked around: the other tab's change stays, and there is nothing here to lose.
          else if(sameRobots(next,expected)){saved=revision;continue;}
          else throw e;
        }
        const doc=JSON.parse(next);
        const plan=await copies.plan(doc,verify);
        next=JSON.stringify({...doc,robotFolders:plan.entries},null,2);
        if(new Blob([next]).size>MAX)throw Error('Torque.json exceeds 32 MiB. Save a separate project file.');
        if(expected!==next||prior||plan.needsWrite){
          prior=await checkpoint(dir,id,expected,next,verify,prior);
          await plan.writeFiles();
          if(expected!==next)await write(handle,next,verify);
          expected=next;prior=null;folders=plan.entries;
          await plan.finish();
        }
        if(!plan.held)saved=revision;
        else if(changed===revision)throw plan.held;
      }
    }).then(()=>{failed=null;},e=>{failed=e;throw e;}).finally(()=>{
      running=null;report();
      if(failed?failed.outside&&changed!==tried:changed!==saved)void flush().catch(()=>{});
    });
    return running;
  }
  function edited(){
    changed++;
    if(!failed||failed.outside)void flush().catch(()=>{});
    else report();
  }
  let firstProject=true;
  const storage={
    keys:()=>values.keys(),
    getItem:key=>values.get(key)??null,
    setItem(key,raw){
      if(archiving)return;
      if(!KEYS.includes(key)&&!rawKey(key))return;
      // Materialize legacy workspaces when the renderer first exports its
      // refreshed project, even if the rest of Torque.json was already current.
      const first=key===PROJECT&&firstProject;
      if(first)firstProject=false;
      if(values.get(key)===raw&&!first)return;
      if(!rawKey(key))JSON.parse(raw);
      values.set(key,raw);edited();
    },
    removeItem(key){
      if(archiving)return;
      if(values.delete(key))edited();
    }
  };
  report();
  return {id,dir,lostModel,storage,snapshot,flush,get dirty(){return saved!==changed;},
    // Whether this tab holds changes that Save file…, which keeps only the open robot, would leave out.
    get otherEdits(){
      const was=JSON.parse(expected),now=JSON.parse(values.get(PROJECT)||'null'),same=new Set((was.project?.setups||[]).map(s=>JSON.stringify(s)));
      return JSON.stringify(was.robots)!==JSON.stringify(JSON.parse(values.get(LIBRARY)))||
        (now?.setups||[]).some(s=>s.id!==now.setupId&&!same.has(JSON.stringify(s)));
    },
    nameProblem:copies.problem,refreshNames:copies.refreshNames,
    hasArtifact:copies.hasArtifact,artifactPath:copies.artifactPath,
    async saveArtifact(request){
      // Materialize a legacy/seeded project even if no fields were edited.
      if(archiving)throw conflict();
      if(firstProject&&values.has(PROJECT))storage.setItem(PROJECT,values.get(PROJECT));
      await flush();
      return withLock(async()=>{
        if(archiving||changed!==saved)throw conflict();
        await verify();
        return copies.saveArtifact(request,verify);
      });
    },
    async archive(callback){
      await flush();
      return withLock(async()=>{
        if(archiving||changed!==saved)throw conflict();
        await verify();
        archiving=true;
        try{
          await validateAssets(dir,values,kit);
          return await callback(dir,JSON.parse(expected));
        }
        catch(e){archiving=false;throw e;}
      });
    },
    get hasKit(){return !!kit;},
    async getAsset(key){
      if(key==='kit:strafer')return kit?{meta:kit.meta,bytes:await readModel(dir,kit.file)}:null;
      if(!key.startsWith('model:'))throw error();
      return readModel(dir,key.slice(6));
    },
    async putAsset(key,data){
      if(archiving)throw conflict();
      if(key==='kit:strafer'){
        kit={file:await addModel(dir,data.bytes),meta:data.meta};
        edited();await flush();
      }else if(key.startsWith('model:'))await addModel(dir,data,key.slice(6));
      else throw error();
    }};
}
