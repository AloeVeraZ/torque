// The root workspace keeps the crash recovery journal. Each robot also has a
// standalone Setup file, including its CAD, so a team can share just one robot.
import {nameKey,nameProblem} from './robot-names.js';

const STARTER='preset:startermecanum', STARTER_NAME='Starter Mecanum demo';
const FILE='Robot.json';
const isDemo=s=>s.id===STARTER;
const validName=(s,saved)=>isDemo(s)&&s.name===STARTER_NAME||!nameProblem(s.name,saved);
const collision=name=>`“${name}” is already in this folder. Choose a different robot name.`;
// outside: only this robot's own file is held back, and every other robot is still saved (plan, and flush in web/folder.js).
const external=name=>Object.assign(Error(`The file “${name}/Robot.json” was changed outside Torque. Move it out of the “${name}” folder, then press Try again. To use that copy too, open it with Setup → Open file….`),{outside:true});
const hashOk=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);

export function checkFolders(list){
  if(list===undefined)return [];
  const names=new Set(),ids=new Set();
  if(!Array.isArray(list))throw Error('The robot folder list is damaged.');
  for(const s of list){
    if(!s||typeof s.id!=='string'||!s.id||!validName(s,true)||!hashOk(s.hash)||
      names.has(nameKey(s.name))||ids.has(s.id)||
      (s.sections!==undefined&&(!s.sections||Object.keys(sections).some(key=>!hashOk(s.sections[key]))||('portable' in s.sections&&!hashOk(s.sections.portable)))))throw Error('The robot folder list is damaged.');
    names.add(nameKey(s.name));ids.add(s.id);
  }
  return list;
}

function encode(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  const chunks=[];
  for(let i=0;i<bytes.length;i+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return chunks.join('');
}

async function optional(dir,name,kind='file'){
  try{return kind==='file'?await dir.getFileHandle(name):await dir.getDirectoryHandle(name);}
  catch(e){if(e.name==='NotFoundError')return null;throw e;}
}
// Creating a handle precedes the first successful close. A crash in between
// leaves an empty file even when the journal already contains its final hash.
const populated=async handle=>handle&&(await handle.getFile()).size>0;

// Keep derived files small and readable. The portable Robot.json still holds
// the complete robot, including CAD. Never read a mirror back as app state.
const sections={Setup:'Setup.json',Calibrate:'Calibration.json',Autonomous:'Routes.json',TeleOp:'Controls.json',Videos:'Practice.json'};
const receipt='Torque export.json';
const stampPattern=/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z(?: \(\d+\))?$/;
const safeFile=name=>typeof name==='string'&&name.length<=200&&name.trim()===name&&!!name&&
  !/^[.~]|[~.]$|[<>:"/\\|?*\x00-\x1f\x7f\ud800-\udfff]|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/iu.test(name.normalize('NFKC'))&&nameKey(name)!==nameKey(receipt);
const outside=path=>Object.assign(Error('“'+path+'” changed outside Torque. Move it aside and try again.'),{outside:true});
const portable={category:'Calibrate',key:'portable',name:'Calibration.torquecal'};
function sectionList(row){
  const list=Object.entries(sections).map(([category,name])=>({category,name}));
  if(row.sections?.portable)list.push(portable);
  return list;
}
function sectionFiles(robot){
  const {torqueOwner,setupId,setupName,robotPreset,model,mechanisms,kinematics,sensors,controller,
    calibration,tuning,timing,orientations,imuSource,practice,layouts,program}=robot;
  const data={
    Setup:{controller,robotPreset,robot:robot.robot,model,mechanisms,kinematics,sensors,imuSource,orientations},
    Calibrate:{calibration,tuning,timing},
    Autonomous:{layouts:layouts?.map(({route,tested,...layout})=>layout),program},
    TeleOp:{drivetrain:robot.robot?.drivetrain,mechanisms,kinematics,controls:calibration?.teleop},
    Videos:{practice}
  };
  const files=Object.entries(data).map(([category,values])=>({category,name:sections[category],
    body:JSON.stringify({torqueOwner,setupId,setupName,torqueSection:category,...values},null,2)}));
  if(robot.controller==='ftc'&&robot.robot&&globalThis.DeckCalibrationFile){
    const report=globalThis.DeckCalibrationFile.create(robot);
    files.push({...portable,body:JSON.stringify(report,null,2)});
  }
  return files;
}

export async function nestedFolder(dir){
  if(await optional(dir,FILE))return true;
  for(const name of [receipt,...Object.values(sections)]){
    const handle=await optional(dir,name);
    if(!handle)continue;
    const file=await handle.getFile();
    if(file.size>32*1024*1024)continue;
    const text=await file.text();
    try{
      const data=JSON.parse(text);
      if(data?.torqueOwner&&data.setupId&&Object.hasOwn(sections,data.torqueSection))return true;
    }catch{ /* Not a file written by Torque. */ }
  }
  return false;
}

async function fileHash(file){
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}

// Read only our timestamped bundles. Never infer ownership from a filename:
// a student can put their own notes, Java or footage beside any export.
export async function* savedBundles(sub,row,owner){
  for(const category of Object.keys(sections)){
    const parent=await optional(sub,category,'dir');
    if(!parent)continue;
    for await(const stamp of parent.keys()){
      if(!stampPattern.test(stamp))continue;
      const dir=await optional(parent,stamp,'dir').catch(e=>{if(e.name!=='TypeMismatchError')throw e;});
      if(!dir)continue;
      const files=await readBundle(dir,row,owner,category);
      if(files)yield {category,stamp,parent,dir,files};
    }
  }
}

async function readBundle(dir,row,owner,category){
  const handle=await optional(dir,receipt);
  if(!handle)return;
  const file=await handle.getFile();
  if(file.size>1024*1024)return;
  let data;
  const text=await file.text();
  try{data=JSON.parse(text);}catch{return;}
  if(data?.torqueOwner!==owner||data.setupId!==row.id||data.torqueSection!==category||
     !Array.isArray(data.files)||!data.files.length||!data.files.every(item=>safeFile(item?.name)&&hashOk(item.hash)))return;
  return [...data.files,{name:receipt,hash:await fileHash(file)}];
}

async function matches(dir,files){
  for(const {name,hash} of files){
    const handle=await optional(dir,name);
    if(!handle||await fileHash(await handle.getFile())!==hash)return false;
  }
  return true;
}

export {sections};

export async function robotFolders(dir,owner,initial,{readModel,write,digest}){
  let names=new Map(),last=new Map(initial.map(s=>[s.id,s]));
  // made: folders this session created for a save that has not finished yet.
  const written=new Map(),made=new Map();
  async function refreshNames(){
    const next=new Map();
    // Only read top-level names here. Other directories can contain unrelated files.
    for await(const name of dir.keys())next.set(nameKey(name),name);
    names=next;
  }
  await refreshNames();
  function problem(name,id){
    const key=nameKey(name),prev=last.get(id);
    if(names.has(key)&&!(id&&written.get(key)?.id===id)&&(!prev||nameKey(prev.name)!==key))return collision(name);
    return '';
  }
  async function verifyFile(handle,row,alternate){
    const file=await handle.getFile();
    if(file.size>400*1024*1024)throw external(row.name);
    const body=await file.text();
    const hash=await digest(body);
    if(hash!==row.hash&&hash!==alternate?.hash)throw external(row.name);
    // A hand-edited manifest must never authorize deleting an unrelated file.
    let data;
    try{data=JSON.parse(body);}catch{throw external(row.name);}
    if(data?.deckSimulation!==2||data.torqueOwner!==owner||data.setupId!==row.id)throw external(row.name);
    return hash;
  }
  async function preflight(row,old){
    const key=nameKey(row.name);
    const prior=written.get(key)||old;
    const sub=await optional(dir,row.name,'dir');
    if(!sub)return;
    if(!prior||prior.id!==row.id)throw Error(collision(row.name));
    const file=await optional(sub,FILE);
    if(file){
      // Empty is a save that stopped halfway, even before a reload: there is nothing in it to protect.
      if(!(await file.getFile()).size)return;
      return verifyFile(file,row,prior);
    }
  }
  async function mirror(row,body,old,verify){
    const key=nameKey(row.name);
    const hash=await preflight(row,old);
    if(hash===row.hash)return;
    await verify();
    // A failed first write may leave the folder and an empty file. Remember our reservation so
    // a retry in this tab doesn't mistake them for a clash.
    if(!hash)written.set(key,row);
    if(!await optional(dir,row.name,'dir'))made.set(key,row.name);
    const sub=await dir.getDirectoryHandle(row.name,{create:true});
    const target=await sub.getFileHandle(FILE,{create:true});
    await write(target,body,async()=>{
      await verify();
      if(hash)await verifyFile(target,{...row,hash});
      else if((await target.getFile()).size)throw external(row.name);
    });
    written.set(key,row);
    names.set(key,row.name);
  }
  async function checkSection(handle,row,section,old){
    if(!handle)return null;
    const file=await handle.getFile();
    if(!file.size)return null;
    const {category,name}=section;
    const fail=()=>outside([row.name,category,name].join('/'));
    if(file.size>32*1024*1024)throw fail();
    const text=await file.text(),hash=await digest(text);
    if(![row,old,written.get(nameKey(row.name))].some(r=>r?.sections?.[section.key||category]===hash))throw fail();
    const data=JSON.parse(text);
    if(section.key==='portable'&&data.format==='Torque calibration')return hash;
    if(data.torqueOwner!==owner||data.setupId!==row.id||data.torqueSection!==category)throw fail();
    return hash;
  }
  async function planSections(row,old,files,verify,recovering){
    const sub=await optional(dir,row.name,'dir'),jobs=[];
    for(const section of files){
      const {category,name,body,key=category}=section;
      const parent=sub&&await optional(sub,category,'dir');
      const handle=parent&&await optional(parent,name);
      if(!recovering&&row.sections[key]===old?.sections?.[key]&&await populated(handle))continue;
      const hash=await checkSection(handle,row,section,old);
      if(hash===row.sections[key])continue;
      jobs.push(async()=>{
        await verify();
        const robot=await dir.getDirectoryHandle(row.name);
        const folder=await robot.getDirectoryHandle(category,{create:true});
        const target=await folder.getFileHandle(name,{create:true});
        await write(target,body,async()=>{
          await verify();
          if(await checkSection(target,row,section,old)!==hash)throw outside([row.name,category,name].join('/'));
        });
      });
    }
    return jobs;
  }
  async function removeEmpty(parent,name,folder){
    for await(const _ of folder.keys())return;
    await parent.removeEntry(name);
  }
  // Bundle receipts bind the exact bytes to a workspace and robot. A rename
  // copies these first, and retires only still-identical files after commit.
  async function renameBundles(from,to,verify){
    const source=await optional(dir,from.name,'dir');
    if(!source)return;
    const dest=await dir.getDirectoryHandle(to.name);
    for await(const {category,stamp,dir:origin,files} of savedBundles(source,from,owner)){
      // User-edited exports stay where the team saved them.
      if(!await matches(origin,files))continue;
      const parent=await dest.getDirectoryHandle(category);
      const next=await parent.getDirectoryHandle(stamp,{create:true});
      for(const {name,hash} of files){
        const path=[from.name,category,stamp,name].join('/');
        const file=await (await origin.getFileHandle(name)).getFile();
        if(await fileHash(file)!==hash)throw outside(path);
        const handle=await next.getFileHandle(name,{create:true});
        const previous=await handle.getFile();
        if(!previous.size)await write(handle,file,async()=>{
          await verify();
          if((await handle.getFile()).size)throw outside(path);
        });
        if(await fileHash(await handle.getFile())!==hash)throw outside(path);
      }
    }
  }
  async function retireBundles(sub,from,to,verify){
    const dest=await dir.getDirectoryHandle(to.name);
    for await(const {category,stamp,parent,dir:origin,files} of savedBundles(sub,from,owner)){
      const next=await optional(await dest.getDirectoryHandle(category),stamp,'dir');
      if(!next||!await matches(origin,files)||!await matches(next,files))continue;
      for(const {name,hash} of files){
        await verify();
        if(await fileHash(await (await next.getFileHandle(name)).getFile())!==hash||
           await fileHash(await (await origin.getFileHandle(name)).getFile())!==hash)throw outside([from.name,category,stamp,name].join('/'));
        await origin.removeEntry(name);
      }
      await removeEmpty(parent,stamp,origin);
    }
  }
  // A remembered export can be followed only if every original file is
  // still under the same robot. Never take a directory path from the manifest.
  async function artifactPath({robotId,path}){
    const row=last.get(robotId);
    if(!row||typeof path!=='string')return null;
    const [robot,category,stamp,name,...tail]=path.split('/');
    if(tail.length||!validName({id:robotId,name:robot},true)||!Object.hasOwn(sections,category)||!stampPattern.test(stamp)||!safeFile(name))return null;
    try{
      // Only the verified row supplies the current folder name after a rename.
      const sub=await dir.getDirectoryHandle(row.name),parent=await sub.getDirectoryHandle(category);
      const folder=await parent.getDirectoryHandle(stamp);
      const files=await readBundle(folder,row,owner,category);
      if(files?.[0].name!==name||!await matches(folder,files))return null;
      return [row.name,category,stamp,name].join('/');
    }catch(e){
      if(e.name==='NotFoundError'||e.name==='TypeMismatchError')return null;
      throw e;
    }
  }
  async function hasArtifact(request){
    return typeof request.path==='string'&&await artifactPath(request)===request.path;
  }
  async function saveArtifact({robotId,category,name,bytes,files=[]},verify){
    const row=last.get(robotId);
    if(!row)throw Error('Save your robot before exporting files.');
    if(!Object.hasOwn(sections,category)||!Array.isArray(files))throw Error('Unknown robot folder.');
    const list=bytes==null?files:[{name,bytes},...files.filter(item=>item.name!==name)];
    if(!list.length||list.length>1024||new Set(list.map(item=>safeFile(item?.name)&&nameKey(item.name))).size!==list.length||
       list.some(item=>!safeFile(item?.name)||!(typeof item.bytes==='string'||item.bytes instanceof Uint8Array||item.bytes instanceof Blob)))
      throw Error('Choose valid, unique filenames without folders.');
    const sub=await dir.getDirectoryHandle(row.name);
    await verifyFile(await sub.getFileHandle(FILE),row);
    const parent=await sub.getDirectoryHandle(category);
    const when=new Date().toISOString().replaceAll(':','-');
    let stamp=when;
    for(let i=2;await optional(parent,stamp,'dir');i++)stamp=when+' ('+i+')';
    const folder=await parent.getDirectoryHandle(stamp,{create:true});
    async function create(filename,data){
      const path=[row.name,category,stamp,filename].join('/');
      if(await optional(folder,filename))throw outside(path);
      const target=await folder.getFileHandle(filename,{create:true});
      await write(target,data,async()=>{
        await verify();
        if((await target.getFile()).size)throw outside(path);
      });
      return await target.getFile();
    }
    const writtenFiles=[];
    for(const item of list){
      const file=await create(item.name,item.bytes);
      writtenFiles.push({name:item.name,hash:await fileHash(file)});
    }
    await create(receipt,JSON.stringify({torqueOwner:owner,setupId:robotId,torqueSection:category,files:writtenFiles},null,2));
    return {name:list[0].name,path:[row.name,category,stamp,list[0].name].join('/')};
  }
  // Retire the old copy only after a successful rename or explicit deletion.
  // An unrelated file beside the robot is never swept up in a recursive delete.
  async function retire(old,verify,renamed){
    const sub=await optional(dir,old.name,'dir');
    if(!sub)return;
    const file=await optional(sub,FILE);
    if(!file)return;
    if((await file.getFile()).size)await verifyFile(file,old);
    await verify();
    if(renamed)await retireBundles(sub,old,renamed,verify);
    if(old.sections)for(const {category,name,key} of sectionList(old)){
      const folder=await optional(sub,category,'dir');
      if(!folder)continue;
      const target=await optional(folder,name);
      if(target){
        await verify();
        try{await checkSection(target,old,{category,name,key});}
        catch(e){if(e.outside)continue;throw e;}
        await folder.removeEntry(name);
      }
      await removeEmpty(sub,category,folder);
    }
    await verify();
    if((await file.getFile()).size)await verifyFile(file,old);
    await sub.removeEntry(FILE);
    for await(const _ of sub.keys())return;
    try{await dir.removeEntry(old.name);names.delete(nameKey(old.name));}
    catch(e){if(!['InvalidModificationError','NotFoundError'].includes(e.name))throw e;}
  }
  // A folder made under a name that was then changed goes, but only while it holds nothing.
  async function discard(name){
    const sub=await optional(dir,name,'dir');
    if(!sub)return;
    let file=null;
    for await(const entry of sub.keys()){
      if(entry!==FILE)return;
      file=await sub.getFileHandle(FILE);
      if((await file.getFile()).size)return;
    }
    if(file)await sub.removeEntry(FILE);
    await dir.removeEntry(name);names.delete(nameKey(name));
  }
  async function plan(doc,verify,recovering=false){
    const setups=[...doc.project?.setups||[]],entries=[],jobs=[],taken=new Set();
    const active=doc.project;
    if(active?.setupId&&!setups.some(s=>s.id===active.setupId)){
      setups.push({id:active.setupId,name:active.setupName,data:active});
    }
    let held=null;
    const desired=new Map(doc.robotFolders?.map(s=>[s.id,s]));
    const devices={};
    for(const [key,value] of Object.entries(doc.settings)){
      if(key==='torque-camera'||key.startsWith('torque-debug-'))devices[key]=JSON.stringify(value);
    }
    for(const setup of setups){
      const {id,data}=setup;
      const old=last.get(id);
      const label=isDemo(setup)?STARTER_NAME:setup.name||data.setupName;
      if(!label||!id)continue;
      // Preserve legacy names in the project. Only disambiguate their on-disk
      // representation, never claim an existing unowned directory.
      const target=recovering&&desired.get(id);
      if(recovering&&!target)continue;
      // A change of capitals alone keeps the folder: Windows and macOS see the same name.
      let name=target?target.name:old&&(old.label===label||nameKey(old.name)===nameKey(label))?old.name:label;
      if(!target&&(!old||name!==old.name)){
        const invalid=!validName({id,name});
        const base=invalid?'Robot':name;
        if(invalid||taken.has(nameKey(name))||problem(name,id)){
          if(old||doc.robotFolders?.length)throw Error(invalid?`“${name}” can’t be a folder name. ${nameProblem(name)}`:collision(name));
          name=base;
          for(let i=2;taken.has(nameKey(name))||problem(name,id);i++)name=base.slice(0,34).replace(/[\ud800-\udbff]$/,'')+' '+i;
        }
      }
      if(taken.has(nameKey(name)))throw Error(collision(name));
      taken.add(nameKey(name));
      const robot={...data,setupId:id,setupName:label,deckSimulation:2,torqueOwner:owner,deviceSettings:devices};
      delete robot.setups;delete robot.modelData;delete robot.kitCad;
      const kit=!data.model&&data.robot?.appearance==='strafer'?doc.kit:null;
      const source=await digest(JSON.stringify([robot,kit,name]));
      if(!recovering&&old?.sections&&old.source===source&&names.has(nameKey(name))){
        const sub=await optional(dir,name,'dir');
        if(sub&&await populated(await optional(sub,FILE))){
          let complete=!!old.sections.portable||robot.controller!=='ftc'||!globalThis.DeckCalibrationFile;
          for(const {category,name:file} of sectionList(old)){
            const folder=await optional(sub,category,'dir');
            if(!folder||!await populated(await optional(folder,file))){complete=false;break;}
          }
          if(complete){entries.push(old);continue;}
        }
      }
      // Torque.json was saved with this robot's file held back (below): its row is of an older version, so there is nothing to put back.
      if(target?.source&&target.source!==source){entries.push(target);continue;}
      if(data.model)robot.modelData=encode(await readModel(dir,data.model.id));
      if(kit)robot.kitCad={id:'strafer',meta:kit.meta,data:encode(await readModel(dir,kit.file))};
      const body=JSON.stringify(robot);
      const row={id,name,label,source,hash:await digest(body)};
      if(target&&target.hash!==row.hash)throw external(name);
      const files=target&&!target.sections?[]:sectionFiles(robot);
      if(files.length){
        row.sections={};
        for(const {category,body,key=category} of files)row.sections[key]=await digest(body);
      }
      const prior=old?.name===name?old:target||null;
      // Detect an external edit before staging a recovery record.
      try{
        const hash=await preflight(row,prior);
        const sectionsToWrite=await planSections(row,prior,files,verify,recovering);
        if(hash!==row.hash)jobs.push(()=>mirror(row,body,prior,verify));
        jobs.push(...sectionsToWrite);
        if(old&&old.name!==row.name)jobs.push(()=>renameBundles(old,row,verify));
      }
      catch(e){
        if(!e.outside||recovering||prior!==old)throw e;
        // Someone else's copy is never written over. Torque.json keeps this robot's changes, and its old row makes the next save look again.
        held??=e;entries.push(old);continue;
      }
      entries.push(row);
    }
    checkFolders(entries);
    const removed=[];
    for(const row of last.values())if(!taken.has(nameKey(row.name))){
      // The robot was deleted or renamed here, and its file is someone else's copy by now: it stays where it is.
      try{await preflight(row,row);removed.push(row);}catch(e){if(!e.outside)throw e;}
    }
    return {entries,held,needsWrite:jobs.length>0,
      async writeFiles(){for(const job of jobs)await job();},
      async finish(){
        last=new Map(entries.map(s=>[s.id,s]));written.clear();
        // Only tidying: a folder that can't be removed stays, and the save still counts.
        for(const [key,name] of made)if(!taken.has(key))await discard(name).catch(()=>{});
        made.clear();
        for(const row of removed)await retire(row,verify,last.get(row.id));
      }};
  }
  // The rows another tab saved, after it wrote the same robots (flush in web/folder.js).
  const adopt=rows=>{last=new Map(rows.map(s=>[s.id,s]));written.clear();};
  return {refreshNames,problem,plan,adopt,saveArtifact,hasArtifact,artifactPath};
}
