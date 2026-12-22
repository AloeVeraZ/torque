'use strict';
// The local server only serves the site/ subtree. Neither update metadata nor
// downloaded JavaScript is loaded as code by this Node process.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const origin='https://aloeveraz.github.io/torque/';
const manifestName='local-manifest.json';
const MiB=1024*1024, maxManifest=256*1024, maxFile=48*MiB, maxSite=96*MiB;
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const isHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function check(ok,message='The Torque update manifest is invalid.'){
  if(!ok)throw Error(message);
}

function safeAsset(name){
  const parts=name.split('/');
  if(name.length>200||parts.length>10||parts.some(part=>
    !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)||part.endsWith('.')||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)))return false;
  return name==='LICENSE'||/^vendor\/licenses\/[A-Z0-9-]+-(LICENSE|NOTICE)$/.test(name)||
    name.toLowerCase()!==manifestName&&/\.(?:html|js|css|json|svg|png|jpg|webp|webm|avif|woff2|txt|md|wasm|glb|glb\.gz)$/.test(name);
}

function parseManifest(buffer){
  const text=buffer.toString('utf8');
  let data;
  try{data=JSON.parse(text);}catch{throw Error('Torque could not read the update manifest.');}
  check(data?.version===1&&isHash(data.revision)&&data.files&&typeof data.files==='object'&&!Array.isArray(data.files));
  const {files,revision}=data, names=Object.keys(files);
  // JSON.parse keeps only the last duplicate. The schema has exactly three
  // outer keys and one string value per asset, so count the source keys too.
  check(Object.keys(data).length===3&&(text.match(/"(?:[^"\\]|\\.)*"\s*:/g)||[]).length===3+names.length);
  check(names.length<=512&&Object.hasOwn(files,'index.html')&&Object.hasOwn(files,'sw.js'));
  check(hash(JSON.stringify(files))===revision);
  const seen=new Set();
  for(const name of names){
    const key=name.toLowerCase();
    check(safeAsset(name)&&!seen.has(key)&&isHash(files[name]));
    seen.add(key);
  }
  return data;
}

async function fetchBytes(fetchImpl,name,limit,signal){
  const url=origin+name;
  const response=await fetchImpl(url,{redirect:'error',cache:'no-store',credentials:'omit',signal});
  check(response.status===200&&!response.redirected&&(!response.url||response.url===url)&&response.body,
    'Torque could not download '+name+'. Check your connection and try again.');
  const sizeError='This Torque update is too large.';
  check(!(Number(response.headers.get('content-length'))>limit),sizeError);
  const chunks=[];
  let length=0;
  for await(const chunk of response.body){
    length+=chunk.byteLength;
    check(length<=limit,sizeError);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}

function read(file,limit){
  const stat=fs.lstatSync(file);
  check(stat.isFile()&&stat.size<=limit);
  return fs.readFileSync(file);
}

function verify(directory,id){
  check(typeof id==='string'&&/^release-[a-zA-Z0-9]{6}$/.test(id));
  const install=path.join(directory,id),root=path.join(install,'site');
  check(fs.lstatSync(install).isDirectory()&&fs.lstatSync(root).isDirectory());
  const {files,revision}=parseManifest(read(path.join(install,'manifest.json'),maxManifest));
  let count=0,remaining=maxSite;
  const expectedDirs=new Set();
  for(const file of Object.keys(files)){
    for(let dir=path.posix.dirname(file);dir!=='.';dir=path.posix.dirname(dir))expectedDirs.add(dir);
  }
  // Never serve an extra file, a symlink, or a partially written installation.
  function walk(prefix){
    for(const entry of fs.readdirSync(path.join(root,prefix),{withFileTypes:true})){
      const name=prefix+entry.name;
      if(entry.isDirectory()){
        check(expectedDirs.has(name));
        walk(name+'/');
      }else{
        check(entry.isFile()&&Object.hasOwn(files,name));
        const bytes=read(path.join(root,name),Math.min(maxFile,remaining));
        check(hash(bytes)===files[name],'The Torque update failed verification.');
        count++;remaining-=bytes.length;
      }
    }
  }
  walk('');
  check(count===Object.keys(files).length);
  return {id,root,revision};
}

function installed(directory){
  if(!path.isAbsolute(directory))return null;
  try{
    check(fs.lstatSync(directory).isDirectory());
    const pointer=JSON.parse(read(path.join(directory,'current.json'),1024));
    for(const id of [pointer.active,pointer.previous]){
      try{return verify(directory,id);}catch{ /* Fall back to the last verified release. */ }
    }
  }catch{ /* No valid installation. The caller can use its bundled copy. */ }
  return null;
}
function current(directory){return installed(directory)?.root??null;}

async function update(directory,{fetchImpl=globalThis.fetch}={}){
  check(path.isAbsolute(directory),'Torque needs an absolute update directory.');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  check(fs.lstatSync(directory).isDirectory(),'Torque needs a local update directory.');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),180000);
  let stage;
  try{
    const download=(name,limit)=>fetchBytes(fetchImpl,name,limit,controller.signal);
    const bytes=await download(manifestName,maxManifest);
    const {files,revision}=parseManifest(bytes);
    const old=installed(directory);
    if(old?.revision===revision)return old.root;
    stage=fs.mkdtempSync(path.join(directory,'release-'));
    const id=path.basename(stage),root=path.join(stage,'site');
    fs.writeFileSync(path.join(stage,'manifest.json'),bytes,{flag:'wx',mode:0o600});
    let remaining=maxSite;
    const queue=Object.keys(files);
    async function worker(){
      while(queue.length&&!controller.signal.aborted){
        const name=queue.shift();
        const data=await download(name,Math.min(maxFile,remaining));
        remaining-=data.length;
        check(remaining>=0,'This Torque update is too large.');
        check(hash(data)===files[name],'The Torque update failed verification for '+name+'.');
        const file=path.join(root,name);
        fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
        fs.writeFileSync(file,data,{flag:'wx',mode:0o600});
      }
    }
    const workers=Array.from({length:6},worker);
    try{await Promise.all(workers);}catch(error){
      controller.abort();await Promise.allSettled(workers);throw error;
    }
    controller.signal.throwIfAborted();
    verify(directory,id);
    // Only the pointer changes in place. An open server may still be serving
    // the old site, even after the next launch starts using this release.
    const pointer=path.join(stage,'current.tmp');
    fs.writeFileSync(pointer,JSON.stringify({active:id,previous:old?.id??null}),{flag:'wx',mode:0o600});
    fs.renameSync(pointer,path.join(directory,'current.json'));
    stage=null;
    // Releases before the previous one are never used again. A new one may be another
    // start's download, and one that can't be deleted now goes at the next update.
    for(const name of fs.readdirSync(directory))if(/^release-[a-zA-Z0-9]{6}$/.test(name)&&name!==id&&name!==old?.id)
      try{const dir=path.join(directory,name);if(Date.now()-fs.lstatSync(dir).mtimeMs>600000)fs.rmSync(dir,{recursive:true,force:true});}catch{}
    return root;
  }finally{
    controller.abort();clearTimeout(timer);
    if(stage)fs.rmSync(stage,{recursive:true,force:true});
  }
}
module.exports={current,update};
