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
      names.has(nameKey(s.name))||ids.has(s.id))throw Error('The robot folder list is damaged.');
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
  // Retire the old copy only after a successful rename or explicit deletion.
  // An unrelated file beside the robot is never swept up in a recursive delete.
  async function retire(old,verify){
    const sub=await optional(dir,old.name,'dir');
    if(!sub)return;
    const file=await optional(sub,FILE);
    if(!file)return;
    if((await file.getFile()).size)await verifyFile(file,old);
    await verify();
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
    const setups=doc.project?.setups||[],entries=[],jobs=[],taken=new Set();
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
      if(!recovering&&old?.source===source&&names.has(nameKey(name))){
        const sub=await optional(dir,name,'dir');
        if(sub&&await optional(sub,FILE)){entries.push(old);continue;}
      }
      // Torque.json was saved with this robot's file held back (below): its row is of an older version, so there is nothing to put back.
      if(target?.source&&target.source!==source){entries.push(target);continue;}
      if(data.model)robot.modelData=encode(await readModel(dir,data.model.id));
      if(kit)robot.kitCad={id:'strafer',meta:kit.meta,data:encode(await readModel(dir,kit.file))};
      const body=JSON.stringify(robot);
      const row={id,name,label,source,hash:await digest(body)};
      if(target&&target.hash!==row.hash)throw external(name);
      const prior=old?.name===name?old:target||null;
      // Detect an external edit before staging a recovery record.
      try{if(await preflight(row,prior)!==row.hash)jobs.push(()=>mirror(row,body,prior,verify));}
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
        for(const row of removed)await retire(row,verify);
      }};
  }
  // The rows another tab saved, after it wrote the same robots (flush in web/folder.js).
  const adopt=rows=>{last=new Map(rows.map(s=>[s.id,s]));written.clear();};
  return {refreshNames,problem,plan,adopt};
}
