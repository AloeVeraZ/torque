'use strict';
// Reproducible local build of the simulator. Inputs are tools/simulation and the pinned, git-ignored dependency
// folders under .cache (see fetch.cjs); outputs are git-ignored:
//   ui/vendor/        browser bundles and license notices
//   sim-runtime/      Torque's own physics (tools/simulation/physics), compiled Deck controller, Java runtime
// Usage: node tools/simulation/build.cjs [--skip-java] [--public] [--view]
// --view: only the browser bundles in ui/vendor (3D view and route planning).
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.join(__dirname,'../..'),cache=path.join(root,'.cache'),deps=path.join(cache,'simulation-deps/node_modules'),runtime=path.join(cache,'simulation-runtime');
// Must match tools/simulation/deps-package.json (installed into .cache/simulation-deps).
const versions={esbuild:'0.25.12','@dimforge/rapier3d-deterministic-compat':'0.20.0',three:'0.186.0','clipper-lib':'6.4.2',dijkstrajs:'1.0.3','occt-import-js':'0.0.23'};
const vendor=path.join(root,'ui/vendor'),out=path.join(root,'sim-runtime'),skipJava=process.argv.includes('--skip-java'),viewOnly=process.argv.includes('--view');
// --public: a build for redistribution. The CAD notices are left out; tools/package.py leaves out the CAD itself.
const publicBuild=process.argv.includes('--public');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function check(){
  for(const [name,version] of Object.entries(versions)){const actual=JSON.parse(fs.readFileSync(path.join(deps,name,'package.json'),'utf8')).version;if(actual!==version)throw Error(`${name} ${actual} installed; expected ${version}.`);}
  const robots=JSON.parse(fs.readFileSync(path.join(root,'ui/assets/robots/catalog.json'),'utf8'));for(const id of Object.keys(robots))if(fs.existsSync(path.join(root,'ui/assets/robots',id+'.glb.gz'))&&![robots[id].assetSha256].flat().includes(sha(path.join(root,'ui/assets/robots',id+'.glb.gz'))))throw Error(`Bundled ${id} CAD differs from its prepared hash.`);
}
function copy(from,to){fs.mkdirSync(path.dirname(to),{recursive:true});fs.cpSync(from,to,{recursive:true});}
async function views(){
  const esbuild=require(path.join(deps,'esbuild')),common={bundle:true,logLevel:'warning',nodePaths:[deps],legalComments:'eof',target:'es2022',minify:true};
  await esbuild.build({...common,entryPoints:[path.join(__dirname,'planning-entry.js')],format:'iife',globalName:'DeckPlanningLibs',platform:'browser',outfile:path.join(vendor,'planning.js')});
  await esbuild.build({...common,entryPoints:[path.join(__dirname,'planning-entry.js')],format:'cjs',platform:'node',outfile:path.join(vendor,'planning.cjs')});
  await esbuild.build({...common,entryPoints:[path.join(__dirname,'view-entry.js')],format:'iife',globalName:'DeckThree',platform:'browser',outfile:path.join(vendor,'three-view.js')});
}
function assets(){
  const occt=path.join(deps,'occt-import-js/dist');for(const file of ['occt-import-js.js','occt-import-js.wasm'])copy(path.join(occt,file),path.join(out,'occt',file));
  const licenses=path.join(vendor,'licenses');fs.rmSync(licenses,{recursive:true,force:true});fs.mkdirSync(licenses,{recursive:true});
  const notices={'PEDRO-LICENSE':path.join(root,'docs/PEDRO-ADAPTER-LICENSE.txt'),
    'OCCT-IMPORT-JS-LICENSE':path.join(deps,'occt-import-js/dist/license.occt-import-js.txt'),'OPENCASCADE-LICENSE':path.join(deps,'occt-import-js/dist/license.occt.txt'),'THREE-LICENSE':path.join(deps,'three/LICENSE'),
    'RAPIER3D-LICENSE':path.join(deps,'@dimforge/rapier3d-deterministic-compat/LICENSE'),'DIJKSTRAJS-LICENSE':path.join(deps,'dijkstrajs/LICENSE.md')};
  for(const [name,file] of Object.entries(notices)){if(!fs.existsSync(file))throw Error('Missing license file '+file);fs.copyFileSync(file,path.join(licenses,name));}
  // The CAD notices describe CAD that only personal local builds include.
  for(const [from,name] of [['ui/assets/robots/NOTICES.md','ROBOT-CAD-NOTICES.md'],['ui/assets/fields/NOTICES.md','FIELD-CAD-NOTICES.md']]){
    if(publicBuild)fs.rmSync(path.join(licenses,name),{force:true});else fs.copyFileSync(path.join(root,from),path.join(licenses,name));}
  // Clipper ships its terms in a source header, not a file.
  const clipper=fs.readFileSync(path.join(deps,'clipper-lib/clipper.js'),'utf8'),header=clipper.slice(0,clipper.indexOf('*/')+2);
  if(!/Boost Software License/.test(header))throw Error('Clipper license header not found.');fs.writeFileSync(path.join(licenses,'CLIPPER-NOTICE.txt'),header+'\n\nBoost Software License 1.0: https://www.boost.org/LICENSE_1_0.txt\n');
}
function java(){
  // A macOS JDK keeps its tools under Contents/Home.
  const top=fs.readdirSync(path.join(runtime,'jdk')).map(d=>path.join(runtime,'jdk',d))[0],jdk=fs.existsSync(path.join(top,'Contents/Home'))?path.join(top,'Contents/Home'):top,javac=path.join(jdk,'bin',process.platform==='win32'?'javac.exe':'javac');
  const build=path.join(cache,'simulation-build'),src=path.join(build,'src'),classes=path.join(out,'driver/classes');
  // Retire the old generated follower directory before packaging an updated build.
  const retired=path.resolve(out,'pedro');if(path.dirname(retired)!==path.resolve(out))throw Error('Invalid retired runtime path.');
  fs.rmSync(retired,{recursive:true,force:true});
  fs.rmSync(build,{recursive:true,force:true});fs.rmSync(classes,{recursive:true,force:true});fs.mkdirSync(src,{recursive:true});
  copy(path.join(__dirname,'java'),src);
  const files=walk(src).filter(f=>f.endsWith('.java')),list=path.join(build,'sources.txt');fs.writeFileSync(list,files.map(f=>'"'+f.replace(/\\/g,'/')+'"').join('\n'));
  fs.mkdirSync(classes,{recursive:true});
  execFileSync(javac,['--release','17','-encoding','UTF-8','-nowarn','-cp',path.join(runtime,'gson.jar'),'-d',classes,'@'+list],{stdio:'inherit'});
  fs.copyFileSync(path.join(runtime,'gson.jar'),path.join(out,'driver/gson.jar'));
  fs.writeFileSync(path.join(out,'driver/GSON-NOTICE.txt'),'Gson 2.11.0 (com.google.code.gson:gson), Apache License 2.0. Copyright 2008 Google Inc.\nhttps://www.apache.org/licenses/LICENSE-2.0\n');
  // This machine's reduced runtime (tools/simulation/fetch.cjs builds one per platform; releases ship
  // them beside the app instead, see tools/package.py).
  const hostRuntime=[path.join(runtime,`java-${process.platform}-${process.arch}`),path.join(runtime,'java')].find(d=>fs.existsSync(d));
  fs.rmSync(path.join(out,'java'),{recursive:true,force:true});copy(hostRuntime,path.join(out,'java'));
  return 0;
}
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);}
(async()=>{
  check();fs.mkdirSync(vendor,{recursive:true});
  for(const stale of ['dsim','dsim-view.js','models'])fs.rmSync(path.join(vendor,stale),{recursive:true,force:true});
  await views();if(viewOnly)return console.log('View build complete. The website and the app also need the full build: node tools/simulation/build.cjs');
  fs.mkdirSync(out,{recursive:true});
  const followerSource=fs.readFileSync(path.join(__dirname,'java/deck/pathing/DeckFollower.java'),'utf8');fs.writeFileSync(path.join(root,'ui/sim-follower-source.js'),'(function(r){const s='+JSON.stringify(followerSource)+';if(typeof module===\"object\"&&module.exports)module.exports=s;else r.DeckFollowerSource=s;})(globalThis);\n');
  await require('./physics.cjs').build();
  fs.rmSync(path.join(out,'dsim-host.cjs'),{force:true});
  assets();await require('./react.cjs')();const clockReads=skipJava?null:java();
  const files=[...walk(vendor),...walk(path.join(root,'ui/assets/robots')).filter(f=>!f.endsWith('.glb')),...walk(path.join(root,'ui/assets/fields')),...['torque-physics.cjs','occt/occt-import-js.js','occt/occt-import-js.wasm'].map(f=>path.join(out,f))].filter(f=>!f.includes(path.sep+'licenses'+path.sep));
  let previous=null;try{previous=JSON.parse(fs.readFileSync(path.join(out,'manifest.json'),'utf8')).java;}catch{}
  const manifest={upstream:{},versions,java:skipJava?previous:{runtime:fs.readFileSync(path.join(out,'java/release'),'utf8').match(/JAVA_VERSION="([^"]+)"/)[1],gson:'2.11.0',controller:'deck',clock:'injected simulation clock'},
    outputs:Object.fromEntries(files.map(f=>[path.relative(root,f).replace(/\\/g,'/'),sha(f)]))};
  fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,1));
  console.log('Simulation build complete:',Object.keys(manifest.outputs).length,'outputs.');
})().catch(e=>{console.error(e.message||e);process.exitCode=1;});
