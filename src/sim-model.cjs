'use strict';
// Robot CAD import for the simulator. A STEP assembly is tessellated by OpenCascade
// (occt-import-js, LGPL-2.1) and every part is merged into ONE rigid body: no joints, no
// articulation, one draw call. The model is visual; the collision footprint stays the robot
// settings the team enters.
//
// Speed: one OpenCascade read of a big assembly is single-threaded and slows down badly with size (a 150 MB
// robot took 10 minutes and still failed to mesh). The file is split into pieces of whole solids, each keeping the
// assembly structure (step-split.cjs), and the pieces are read at the same time on worker threads. A finished
// import is cached by the file's contents, so loading the same CAD again is immediate.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{Worker}=require('node:worker_threads');
const {plan}=require('./step-split.cjs'),{swapMarkers}=require('./step-hull.cjs');
// CACHE_VERSION: 4 since an assembly holding two mechanisms is split into them (groups) and a part named as its own
// instance ("Flywheel" in "Flywheel <1>") is one node of the tree, so a robot imported before is read again.
const STEP_LIMIT=200*1024*1024,TRIANGLE_LIMIT=2500000,PIECE_BYTES=2.5*1024*1024,CACHE_VERSION=4;
let compiled=null;
const wasmModule=runtimeDir=>compiled||=WebAssembly.compile(fs.readFileSync(path.join(runtimeDir,'occt','occt-import-js.wasm')));
const {merge,groups,tree,names,deflectionFor}=require('./sim-geometry.cjs');
// Reads the pieces `ids` on up to `threads` workers, each with paramsFor(id); done(id, meshes) and progress(done,total)
// after each.
async function readPieces(planned,ids,runtimeDir,paramsFor,threads,{progress,done:read}={}){
  const module=await wasmModule(runtimeDir),total=ids.length;let next=0,done=0;
  const workers=Array.from({length:Math.min(threads,total)},()=>new Worker(path.join(__dirname,'step-worker.cjs'),{workerData:{runtimeDir,module}}));
  try{
    await Promise.all(workers.map(worker=>new Promise((resolve,reject)=>{
      const send=()=>{if(next>=total)return resolve();const id=ids[next++];worker.postMessage({id,bytes:Buffer.from(planned.piece(id),'latin1'),params:paramsFor(id)});};
      worker.on('message',m=>{if(!m.ok)return reject(Error(m.error));read?.(m.id,m.meshes);progress?.(++done,total);send();});
      worker.on('error',reject);worker.on('exit',code=>{if(code)reject(Error(`The CAD reader stopped (code ${code}).`));});
      send();})));
  }finally{for(const w of workers)void w.terminate();}
}
const cacheFile=(dir,key)=>dir&&path.join(dir,`${key}.bin`);
// An import as bytes (the cache's layout; a prepared bundled robot, ui/assets/robots/*.deck.gz, is one gzipped): a JSON
// header, then the merged arrays.
function decodeImport(buf){
  const head=buf.readUInt32LE(0),meta=JSON.parse(buf.subarray(4,4+head).toString('utf8'));let at=4+head;
  const take=(Type,count)=>{const out=new Type(count);Buffer.from(out.buffer).set(buf.subarray(at,at+out.byteLength));at+=out.byteLength;return out;};
  const positions=take(Float32Array,meta.vertices*3),normals=take(Float32Array,meta.vertices*3),colors=take(Uint8Array,meta.vertices*3),index=take(Uint32Array,meta.triangles*3),part=take(Float32Array,meta.vertices);
  return {...meta.info,positions,normals,colors,index,part};
}
function encodeImport(value){
  const {positions,normals,colors,index,part,...info}=value,meta=Buffer.from(JSON.stringify({vertices:positions.length/3,triangles:index.length/3,info}),'utf8'),head=Buffer.alloc(4);head.writeUInt32LE(meta.length);
  return Buffer.concat([head,meta,...[positions,normals,colors,index,part].map(a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength))]);
}
function readCache(file){try{return decodeImport(fs.readFileSync(file));}catch{return null;}}
function writeCache(file,value){
  try{fs.mkdirSync(path.dirname(file),{recursive:true});
    // Keep the newest few imports.
    const dir=path.dirname(file),old=fs.readdirSync(dir).filter(f=>f.endsWith('.bin')).map(f=>({f,t:fs.statSync(path.join(dir,f)).mtimeMs})).sort((a,b)=>b.t-a.t).slice(5);for(const {f} of old)fs.rmSync(path.join(dir,f),{force:true});
    const tmp=file+'.tmp';fs.writeFileSync(tmp,encodeImport(value));fs.renameSync(tmp,file);}catch{}
}
// Every part is read exactly. `exactBytes` (tests) turns solids beyond that much geometry into hulls instead.
async function convertStep(file,runtimeDir,{cacheDir=null,progress=null,threads=null,pieces=null,exactBytes=Infinity}={}){
  if(typeof file!=='string'||!/\.(step|stp)$/i.test(file))throw Error('Choose a .step or .stp file.');
  const size=fs.statSync(file).size;if(size>STEP_LIMIT)throw Error(`${path.basename(file)} is larger than 200 MB.`);
  const bytes=fs.readFileSync(file),key=crypto.createHash('sha256').update(bytes).digest('hex').slice(0,32)+'-v'+CACHE_VERSION,cached=readCache(cacheFile(cacheDir,key));
  if(cached)return {...cached,name:path.basename(file),cached:true};
  progress?.({stage:'split'});
  const text=bytes.toString('latin1'),cores=threads||Math.max(1,Math.min(8,(os.availableParallelism?.()||os.cpus().length)-1));
  const planned=plan(text,pieces||(size<PIECE_BYTES?1:Math.max(cores,Math.min(64,Math.ceil(size/PIECE_BYTES)))),{exact:exactBytes});
  // The facet size is chosen while reading. Reading a piece takes as long at any facet size (OpenCascade's time goes into
  // the solids, not the triangles), so reading the robot twice to make it lighter doubled the import. From the pieces read
  // so far (triangles per byte of geometry) the whole robot's triangles are projected, and a robot heading past
  // TRIANGLE_LIMIT reads its other pieces coarser (triangles go about as facet size^-0.4 on robot parts). Pieces read
  // finer are read again only when the robot ends far over the limit.
  const count=planned.count,loads=planned.loads||new Array(count).fill(1),totalLoad=loads.reduce((a,b)=>a+b,0)||1,got=new Array(count),used=new Array(count),tris=new Array(count).fill(0);
  let deflection=deflectionFor(size),meshes,triangles,load=0;
  const paramsFor=id=>{used[id]=deflection;return {linearUnit:'inch',linearDeflectionType:'absolute_value',linearDeflection:deflection,angularDeflection:.5};};
  const read=(id,list)=>{
    // Heavy parts came back as markers: each becomes its hull where the assembly placed it.
    if(planned.shapes.length)for(const m of list){const swapped=swapMarkers(m,planned.shapes);if(swapped)Object.assign(m,swapped);}
    got[id]=list;tris[id]=list.reduce((n,m)=>n+m.index.length/3,0);
    load=0;for(let k=0;k<count;k++)if(got[k])load+=loads[k];
    const projected=()=>{let n=0;for(let k=0;k<count;k++)if(got[k])n+=tris[k]*(used[k]/deflection)**.4;return n/load*totalLoad;};
    if(load>=totalLoad*.04)while(projected()>TRIANGLE_LIMIT*.85&&deflection<.5)deflection*=1.5;};
  let ids=[...Array(count).keys()];
  for(let pass=0;pass<4&&ids.length;pass++){
    await readPieces(planned,ids,runtimeDir,paramsFor,cores,{done:read,progress:(done,total)=>progress?.({stage:'read',done,total})});
    triangles=tris.reduce((a,b)=>a+b,0);if(triangles<=TRIANGLE_LIMIT*(pass?1:1.4))break;
    if(!ids.some(id=>used[id]<deflection))deflection*=3;ids=ids.filter(id=>used[id]<deflection);
  }
  meshes=got.flat();
  if(!meshes.length)throw Error('That STEP file has no solid parts. Export it again as STEP AP214 or AP242.');
  if(!triangles)throw Error('The CAD reader found parts but could not mesh them. Export the robot as a GLB, STL or OBJ mesh instead.');
  const value={name:path.basename(file),...merge(meshes),tree:tree(meshes),groups:groups(meshes),names:names(meshes),pieces:planned.count,simplified:meshes.reduce((n,m)=>n+(m.hulls||0),0)};
  if(cacheDir)writeCache(cacheFile(cacheDir,key),value);
  return value;
}
module.exports={convertStep,merge,groups,tree,names,deflectionFor,decodeImport,encodeImport,STEP_LIMIT};
