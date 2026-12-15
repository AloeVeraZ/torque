'use strict';
// Run after tools/web.cjs --build. The installer and its manifest stay outside
// the service worker cache and are never included in their own file list.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const source=path.resolve(__dirname,'..');
const library=path.join(source,'.cache/simulation-deps/node_modules/three/examples/jsm/libs/fflate.module.js');
const site='dist/web/torque/',archiveName='Torque-Local.zip',manifestName='local-manifest.json';
const runtimeFiles=Object.freeze([
  'start.cjs','tools/host-robot.cjs','src/remote-host.cjs','src/remote-robot.cjs','src/local-updates.cjs',
  'src/local-web.cjs','src/remote-drive.cjs','src/ftc.cjs','ui/ftc/robocol.js','ui/ftc/torque-own.js',
  'web/remote/join.html','web/remote/join.css','web/remote/join.js',
  'web/remote/drive.html','web/remote/drive.css','web/remote/drive.js',
  'ui/tokens.css','ui/base.css','ui/icon.svg',
  'docs/REMOTE-ACCESS.md','docs/WEB.md','LICENSE','THIRD-PARTY-NOTICES.md'
]);
const readme=`Torque Local

Extract the whole Torque-Local folder. Install Node.js 24 or newer, then open
a terminal in the extracted folder and run

    node start.cjs

Open the local address printed in the terminal. Keep the terminal open while
using Torque. Press Ctrl+C to stop it.

To opt in to web updates from https://aloeveraz.github.io/torque/ run
    node start.cjs --updates
To opt out run
    node start.cjs --no-updates
For all options run
    node start.cjs --help

See docs/WEB.md for local use. Read docs/REMOTE-ACCESS.md before sharing
access to a robot.
`;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function publicFiles(directory,prefix=''){
  const files=[];
  for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    const name=prefix+entry.name;
    if(entry.name.includes('\\'))throw Error('Invalid web build path: '+name);
    if(entry.isDirectory())files.push(...publicFiles(path.join(directory,entry.name),name+'/'));
    else if(!entry.isFile())throw Error('Unexpected web build entry: '+name);
    else if(name!==archiveName&&name!==manifestName)files.push(name);
  }
  return files;
}
async function packageWeb(root=source){
  const realRoot=fs.realpathSync(root);
  const directory=path.join(root,site);
  const names=publicFiles(directory).sort();
  if(!names.includes('index.html')||!names.includes('sw.js'))throw Error('Build the web site before packaging it.');
  const {zipSync}=await import(pathToFileURL(library));
  const entries=Object.create(null),files=Object.create(null);
  function read(name){
    const file=path.join(root,name);
    if(name.includes('\\')||fs.realpathSync(file)!==path.join(realRoot,name)||!fs.lstatSync(file).isFile())
      throw Error('Expected a regular file: '+name);
    const bytes=fs.readFileSync(file);
    entries['Torque-Local/'+name]=bytes;
    return bytes;
  }
  for(const name of names)files[name]=hash(read(site+name));
  const revision=hash(JSON.stringify(files));
  const data=Buffer.from(JSON.stringify({version:1,revision,files})+'\n');
  entries['Torque-Local/'+site+manifestName]=data;
  for(const name of runtimeFiles)read(name);
  for(const font of fs.readdirSync(path.join(root,'ui/fonts')).sort()){
    if(/\.woff2$|^OFL-.*\.txt$/.test(font))read('ui/fonts/'+font);
  }
  entries['Torque-Local/README.txt']=Buffer.from(readme);
  // Fix ZIP timestamps so an unchanged checkout produces the same download.
  const zip=zipSync(entries,{mtime:new Date(2000,0,1)});
  if(zip.length>100*1024*1024)throw Error('Torque-Local.zip exceeds the 100 MiB Pages limit.');
  const archive=path.join(directory,archiveName),manifest=path.join(directory,manifestName);
  fs.writeFileSync(archive,zip);
  fs.writeFileSync(manifest,data);
  return {revision,bytes:zip.length,archive,manifest};
}
module.exports={packageWeb,runtimeFiles};
if(require.main===module)packageWeb().then(({archive,bytes,revision})=>{
  console.log(archive+' ('+(bytes/1024/1024).toFixed(2)+' MiB)\nWeb revision '+revision);
}).catch(error=>{console.error(error.message);process.exitCode=1;});
