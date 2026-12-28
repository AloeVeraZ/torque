// Directory moves are unavailable on some File System Access implementations.
// Copy and verify a self-contained workspace before removing any live file.
import {sections,savedBundles} from './robot-folders.js';
const primary='Torque.json', autosave='Torque autosave.json', models='Torque models';
const changed=()=>Error('A file changed while Torque was preparing the backup. Reopen the folder and try again.');
const optional=promise=>promise.catch(e=>{if(e.name!=='NotFoundError')throw e;});

async function digest(file){
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}

async function destination(dir,now){
  const pad=n=>String(n).padStart(2,'0');
  const date=[now.getFullYear(),pad(now.getMonth()+1),pad(now.getDate())].join('-');
  const time=[now.getHours(),now.getMinutes(),now.getSeconds()].map(pad).join('-');
  const reset=await dir.getDirectoryHandle('reset',{create:true});
  const used=new Set();
  for await(const key of reset.keys())used.add(key);
  const stamp=date+' '+time;
  let name=stamp;
  for(let i=2;used.has(name);i++)name=stamp+' ('+i+')';
  return {target:await reset.getDirectoryHandle(name,{create:true}),path:'reset/'+name};
}

// The user may have selected a folder that also holds unrelated schoolwork.
// Only touch the files owned by this workspace. Never recursively remove a directory.
async function collect(dir,root){
  const files=[],subdirs=new Map();
  async function add(parent,name,folder=''){
    const handle=await parent.getFileHandle(name);
    const source=await handle.getFile();
    // Apply the same bounds as the workspace reader before loading a file
    // that may have been replaced on disk since Torque opened the folder.
    const maxMiB=folder.split('/').length===3?2048:name==='Robot.json'?400:folder===models?150:32;
    if(source.size>maxMiB*1024*1024+(name===autosave?1024:0))throw changed();
    const hash=await digest(source);
    files.push({parent,folder,name,handle,source,hash});
    return {source,hash};
  }
  for(const robot of root.robotFolders||[]){
    const {name,id,hash}=robot;
    if(!name||/^(?:\.{1,2}|reset|Torque models)$/i.test(name)||/[\\/]/.test(name)||subdirs.has(name))throw changed();
    const subdir=await dir.getDirectoryHandle(name);
    const project=await add(subdir,'Robot.json',name);
    if(project.hash!==hash)throw changed();
    const data=JSON.parse(await project.source.text());
    if(data.deckSimulation!==2||data.torqueOwner!==root.id||data.setupId!==id)throw changed();
    subdirs.set(name,subdir);
    if(!robot.sections)continue;
    for(const [category,filename] of Object.entries(sections)){
      const parent=await subdir.getDirectoryHandle(category);
      const folder=name+'/'+category;
      const section=await add(parent,filename,folder);
      if(section.hash!==robot.sections[category])throw changed();
      const info=JSON.parse(await section.source.text());
      if(info.torqueOwner!==root.id||info.setupId!==id||info.torqueSection!==category)throw changed();
      subdirs.set(folder,parent);
    }
    for await(const bundle of savedBundles(subdir,robot,root.id)){
      const path=[name,bundle.category,bundle.stamp].join('/');
      for(const entry of bundle.files){
        const item=await add(bundle.dir,entry.name,path);
        if(item.hash!==entry.hash)throw changed();
      }
      subdirs.set(path,bundle.dir);
    }
  }
  const catalog=await optional(dir.getDirectoryHandle(models));
  if(catalog){
    for await(const name of catalog.keys()){
      if(!/^[a-f0-9]{32}\.(?:glb|font|theme)$/.test(name))continue;
      // An import that was cut off leaves an empty file: there is nothing to keep.
      if(!(await (await catalog.getFileHandle(name)).getFile()).size)continue;
      const model=await add(catalog,name,models);
      if(model.hash.slice(0,32)!==name.slice(0,32))throw changed();
      subdirs.set(models,catalog);
    }
  }
  const staged=await optional(dir.getFileHandle(autosave));
  if(staged&&(await staged.getFile()).size){
    const {source}=await add(dir,autosave);
    const record=JSON.parse(await source.text());
    if(record.torqueAutosave!==1||record.workspace?.id!==root.id||
      record.hash!==await digest(new Blob([JSON.stringify(record.workspace,null,2)])))throw changed();
  }
  // Publish the primary last so an incomplete copy cannot open as a fresh workspace.
  const {source}=await add(dir,primary);
  if(JSON.stringify(JSON.parse(await source.text()))!==JSON.stringify(root))throw changed();
  return {files,subdirs};
}

async function copy(dir,item,source){
  let parent=dir;
  if(item.folder)for(const part of item.folder.split('/'))parent=await parent.getDirectoryHandle(part,{create:true});
  if(await optional(parent.getFileHandle(item.name)))throw changed();
  const file=await parent.getFileHandle(item.name,{create:true});
  const writer=await file.createWritable({mode:'exclusive'});
  try{
    await writer.write(source);
    if((await file.getFile()).size)throw changed();
    await writer.close();
  }catch(e){
    await writer.abort().catch(()=>{});
    throw e;
  }
  if(await digest(await file.getFile())!==item.hash)throw changed();
  return file;
}

async function verify(item){
  const current=await item.parent.getFileHandle(item.name);
  const file=await current.getFile();
  if(!await current.isSameEntry(item.handle)||file.size!==item.source.size||await digest(file)!==item.hash)throw changed();
}

export async function archiveFolder(dir,root,now=new Date()){
  const {files,subdirs}=await collect(dir,root);
  const {target,path}=await destination(dir,now);
  for(const item of files)item.backup=await copy(target,item,item.source);
  // Detect changes to a file already copied while another was being written.
  for(const item of files)await verify(item);
  const removed=[];
  try{
    for(const item of files){
      await verify(item);
      if(await digest(await item.backup.getFile())!==item.hash)throw changed();
      await item.parent.removeEntry(item.name);
      removed.push(item);
    }
  }catch(e){
    // A locked or replaced file must not strand the rest of the active library.
    // Never overwrite a replacement made by someone else during rollback.
    for(const item of removed){
      try{await copy(dir,item,await item.backup.getFile());}catch{/* The verified archive remains available. */}
    }
    throw Error('Torque could not finish the reset. Your backup is in '+path+'. '+e.message);
  }
  for(const [folder,handle] of [...subdirs].reverse()){
    const parts=folder.split('/'),name=parts.pop(),parent=parts.length?subdirs.get(parts.join('/')):dir;
    // removeEntry without recursive:true refuses any remaining files, including
    // new files added between the copy and the cleanup.
    try{
      if(await (await parent.getDirectoryHandle(name)).isSameEntry(handle))await parent.removeEntry(name);
    }catch{/* Keep nonempty directories and their unrelated files in place. */}
  }
  return {path};
}
