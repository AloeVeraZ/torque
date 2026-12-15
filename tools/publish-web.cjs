'use strict';
// Mirror the prepared build into the dedicated directory of a clean sibling
// checkout. The workflow owns the credentials, commit and push.
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const required=['index.html','sw.js','Torque-Local.zip','local-manifest.json'];
// Override website-wide normalization, including LFS filters. The service
// worker and the download manifest both authenticate the exact build bytes.
const attributes='* -text !eol -filter -ident -working-tree-encoding\n';

function directory(file){
  if(!fs.lstatSync(file).isDirectory())throw Error('Expected a directory without symlinks: '+file);
}
function inspect(dir,build,totals){
  directory(dir);
  for(const name of fs.readdirSync(dir)){
    if(/^\.git$/i.test(name)||build&&name.startsWith('.'))throw Error('Unexpected hidden entry: '+name);
    const file=path.join(dir,name),stat=fs.lstatSync(file);
    if(stat.isDirectory())inspect(file,build,totals);
    else if(!stat.isFile())throw Error('Refusing a symlink or special file: '+file);
    else if(build){
      if(stat.size>=100*1024*1024)throw Error('File must be under 100 MiB: '+file);
      totals.bytes+=stat.size;
    }
  }
}
function copySite(source,website){
  directory(source);
  directory(website);
  if(path.dirname(source)!==path.dirname(website)||source===website)throw Error('Expected separate sibling checkouts.');
  let build=source;
  for(const part of ['dist','web','torque']){
    build=path.join(build,part);
    directory(build);
  }
  const target=path.join(website,'torque');
  const totals={bytes:Buffer.byteLength(attributes)};
  inspect(build,true,totals);
  if(totals.bytes>=1_000_000_000)throw Error('Torque directory must be under 1 GB.');
  for(const file of required){
    const stat=fs.lstatSync(path.join(build,file),{throwIfNoEntry:false});
    if(!stat?.isFile()||!stat.size)throw Error('Missing or empty public file: '+file);
  }
  if(fs.lstatSync(target,{throwIfNoEntry:false})){
    inspect(target,false);
    fs.rmSync(target,{recursive:true});
  }
  fs.cpSync(build,target,{recursive:true});
  fs.writeFileSync(path.join(target,'.gitattributes'),attributes);
}
function stage(source,website){
  directory(path.join(website,'.git'));
  const git=(...args)=>execFileSync('git',args,{cwd:website,encoding:'utf8'});
  if(git('status','--porcelain','--ignored','--untracked-files=all'))throw Error('Website checkout must be clean.');
  copySite(source,website);
  // Include deletions and generated files even if a site-wide rule ignores them.
  git('add','-f','-A','--','torque');
}
module.exports={copySite,stage};
if(require.main===module){
  const source=path.resolve(__dirname,'..');
  const website=path.resolve(source,'../website');
  if(process.cwd()!==website)throw Error('Run from the dedicated website checkout.');
  stage(source,website);
}
