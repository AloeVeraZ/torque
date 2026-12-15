'use strict';
// Check the exact tree GitHub Pages will upload. No second checkout or credentials.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const required=['index.html','sw.js','Torque-Local.zip','local-manifest.json'];
const hash=data=>createHash('sha256').update(data).digest('hex');

function validateSite(source){
  let build=source;
  for(const part of ['dist','web','torque']){
    build=path.join(build,part);
    if(!fs.lstatSync(build).isDirectory())throw Error('Expected a directory without symlinks: '+build);
  }
  const assets=new Map();
  let bytes=0;
  function inspect(dir,prefix=''){
    for(const name of fs.readdirSync(dir)){
      if(name.startsWith('.'))throw Error('Unexpected hidden entry: '+name);
      const file=path.join(dir,name),stat=fs.lstatSync(file);
      if(stat.isDirectory()){inspect(file,prefix+name+'/');continue;}
      if(!stat.isFile()||stat.nlink!==1)throw Error('Refusing a link or special file: '+file);
      if(stat.size>=100*1024*1024)throw Error('File must be under 100 MiB: '+file);
      bytes+=stat.size;
      if(bytes>=1_000_000_000)throw Error('Torque directory must be under 1 GB.');
      assets.set(prefix+name,file);
    }
  }
  inspect(build);
  for(const name of required){
    if(!assets.has(name)||!fs.statSync(assets.get(name)).size)throw Error('Missing or empty public file: '+name);
  }
  // Only the local installer and its manifest live outside the verified file list.
  const manifest=JSON.parse(fs.readFileSync(assets.get('local-manifest.json'),'utf8'));
  assets.delete('Torque-Local.zip');
  assets.delete('local-manifest.json');
  if(manifest.version!==1||!manifest.files||hash(JSON.stringify(manifest.files))!==manifest.revision||
     Object.keys(manifest.files).length!==assets.size)throw Error('Invalid or incomplete public manifest.');
  for(const [name,file] of assets){
    if(manifest.files[name]!==hash(fs.readFileSync(file)))throw Error('Public file differs from manifest: '+name);
  }
  return manifest.revision;
}
module.exports={validateSite};
if(require.main===module)console.log('Verified Torque Pages build '+validateSite(path.resolve(__dirname,'..')));
