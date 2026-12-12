'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');

function atomicWrite(file,bytes,mode,beforeRename){
  const temporary=path.join(path.dirname(file),'.torque-'+crypto.randomUUID()+'.tmp');
  try{fs.writeFileSync(temporary,bytes,{flag:'wx',mode,flush:true});beforeRename?.();fs.renameSync(temporary,file);}
  finally{fs.rmSync(temporary,{force:true});}
}
function stamp(file){const {mtimeMs,size,ino}=fs.statSync(file);return {mtimeMs,size,ino};}
function matches(a,b){return a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ino===b.ino;}

// A project can include hundreds of MB of CAD. Repack it off the Electron main thread while Debug is reading the hub.
if(!isMainThread&&workerData?.task==='checkpoint'){
  const {file,expected,calibration,robot}=workerData;
  try{
    const changed='The robot file changed outside this session. Open it again or use Save file to keep a separate copy.';
    const check=()=>{if(!matches(expected,stamp(file)))throw Error(changed);};check();
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(![1,2].includes(data.deckSimulation))throw Error('Open a Torque setup file or use Save file first.');
    data.calibration=calibration;data.robot=robot;
    const bytes=JSON.stringify(data);
    atomicWrite(file,bytes,fs.statSync(file).mode,check);
    parentPort.postMessage({stamp:stamp(file)});
  }catch(e){parentPort.postMessage({error:e.message});}
}
class ProjectCheckpoints{
  constructor(dataDir){
    this.registry=path.join(dataDir,'simulation','checkpoint-files.json');this.pending=new Map();
    try{this.bindings=new Map(JSON.parse(fs.readFileSync(this.registry,'utf8')));}catch{this.bindings=new Map();}
  }
  persist(){fs.mkdirSync(path.dirname(this.registry),{recursive:true});atomicWrite(this.registry,JSON.stringify([...this.bindings]));}
  bind(id,file,expected){
    if(expected&&!matches(expected,stamp(file)))throw Error('The robot file changed while opening. Open it again.');
    if(typeof id!=='string'||!/^[\w:-]{1,80}$/.test(id))return;
    for(const [key,entry] of this.bindings)if(entry.file===file||key===id)this.bindings.delete(key);
    this.bindings.set(id,{file,stamp:stamp(file)});this.persist();
  }
  enqueue(file,operation){
    const write=(this.pending.get(file)||Promise.resolve()).catch(()=>{}).then(operation);
    this.pending.set(file,write);
    const clear=()=>{if(this.pending.get(file)===write)this.pending.delete(file);};
    write.then(clear,clear);return write;
  }
  async flush(){
    while(this.pending.size)await Promise.allSettled([...this.pending.values()]);
  }
  save(id,file,bytes){
    return this.enqueue(file,()=>{atomicWrite(file,bytes,fs.existsSync(file)?fs.statSync(file).mode:undefined);this.bind(id,file);});
  }
  write({setupId,calibration,robot}){
    const entry=this.bindings.get(setupId);if(!entry)return null;
    if(!calibration||typeof calibration!=='object'||!robot||typeof robot!=='object')throw Error('Missing robot checkpoint.');
    return this.enqueue(entry.file,async()=>{
      if(this.bindings.get(setupId)!==entry)return null;
      const worker=new Worker(__filename,{workerData:{task:'checkpoint',file:entry.file,expected:entry.stamp,calibration,robot}});
      const result=await new Promise((resolve,reject)=>{
        worker.once('message',resolve);worker.once('error',reject);
        worker.once('exit',code=>reject(Error('The robot file writer exited ('+code+').')));
      });
      if(result.error)throw Error(result.error);
      entry.stamp=result.stamp;this.persist();return {name:path.basename(entry.file)};
    });
  }
}
module.exports={ProjectCheckpoints,stamp};
