'use strict';
// Generated Java files ({path: source}) compiled against the SDK stand-ins, as the robot's own compiler would.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
module.exports=files=>{
  const runtime=path.join(__dirname,'../../sim-runtime'),javac=path.join(runtime,'java/bin',process.platform==='win32'?'javac.exe':'javac');
  if(!fs.existsSync(javac))return;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deck-java-'));
  try{const list=Object.entries(files).map(([rel,src])=>{const f=path.join(dir,'src',rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,src);return f;});
    const r=spawnSync(javac,['-encoding','UTF-8','-cp',path.join(runtime,'driver/classes'),'-d',path.join(dir,'out'),...list],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
};
