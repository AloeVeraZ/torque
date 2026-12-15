'use strict';
// Exercise the packager on a disposable project. No build, app or network.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {packageWeb,runtimeFiles}=require('../tools/package-web.cjs');
const library=path.resolve(__dirname,'../.cache/simulation-deps/node_modules/three/examples/jsm/libs/fflate.module.js');
const skip=fs.existsSync(library)?false:'Prepare the web build dependencies first.';
const site='dist/web/torque/',base='Torque-Local/';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'torque-package-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  function write(name,data=name){
    const file=path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
  }
  for(const name of [...runtimeFiles,'ui/fonts/inter.woff2','ui/fonts/OFL-Inter.txt'])write(name);
  for(const name of ['src/main.cjs','src/private.cjs','tools/secret.key','web/remote/test.pem',
    'ui/fonts/notes.txt','ui/ftc/private.js','.env','dist/web/other.txt'])write(name);
  write(site+'sw.js','/* offline */\r\n');
  write(site+'index.html','<h1>Torque</h1>');
  write(site+'assets/test.bin',Buffer.from([0,128,255,10,0]));
  return {root,write,read:name=>fs.readFileSync(path.join(root,name))};
}

test('local package hashes exact public bytes and carries only the standalone runtime',{skip},async t=>{
  const {root,read}=fixture(t);
  const {unzipSync}=await import(pathToFileURL(library));
  const {archive,manifest,bytes,revision}=await packageWeb(root);
  assert.equal(archive,path.join(root,site,'Torque-Local.zip'));
  assert.equal(manifest,path.join(root,site,'local-manifest.json'));
  const zip=fs.readFileSync(archive);
  assert.equal(bytes,zip.length);
  const entries=unzipSync(zip);
  const names=['assets/test.bin','index.html','sw.js'];
  const files=Object.fromEntries(names.map(name=>[name,hash(read(site+name))]));
  assert.equal(revision,hash(JSON.stringify(files)));
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest,'utf8')),{version:1,revision,files});
  const expected=[...runtimeFiles,'ui/fonts/inter.woff2','ui/fonts/OFL-Inter.txt',
    ...names.map(name=>site+name),site+'local-manifest.json'];
  assert.deepEqual(Object.keys(entries).sort(),[...expected,'README.txt'].map(name=>base+name).sort());
  for(const name of expected)assert.deepEqual(Buffer.from(entries[base+name]),read(name));
  for(const name of ['start.cjs','src/local-web.cjs','src/local-updates.cjs','src/remote-drive.cjs',
    'ui/ftc/robocol.js','web/remote/drive.js','web/remote/join.html','docs/REMOTE-ACCESS.md','LICENSE'])
    assert.ok(entries[base+name],name);
  const help=Buffer.from(entries[base+'README.txt']).toString();
  for(const words of ['Node.js 24','node start.cjs --updates','node start.cjs --no-updates',
    'node start.cjs --help','https://aloeveraz.github.io/torque/','docs/REMOTE-ACCESS.md'])assert.ok(help.includes(words));
});

test('repeat packaging excludes previous outputs and keeps runtime edits out of the web revision',{skip},async t=>{
  const {root,write}=fixture(t);
  const first=await packageWeb(root);
  const zip=fs.readFileSync(first.archive);
  assert.deepEqual(await packageWeb(root),first);
  assert.deepEqual(fs.readFileSync(first.archive),zip);
  write('start.cjs','new local launcher');
  assert.equal((await packageWeb(root)).revision,first.revision);
  assert.notDeepEqual(fs.readFileSync(first.archive),zip);
  write(site+'sw.js','/* offline */\n');
  assert.notEqual((await packageWeb(root)).revision,first.revision);
});

test('incomplete build or missing runtime fails before either output is written',{skip},async t=>{
  const {root,write}=fixture(t);
  fs.unlinkSync(path.join(root,site,'sw.js'));
  await assert.rejects(packageWeb(root),/Build the web/);
  write(site+'sw.js');
  fs.unlinkSync(path.join(root,'src/local-web.cjs'));
  await assert.rejects(packageWeb(root),/local-web\.cjs/);
  for(const name of ['Torque-Local.zip','local-manifest.json'])assert.equal(fs.existsSync(path.join(root,site,name)),false);
});

test('rejects links from the public tree or runtime to private files',{skip:skip||process.platform==='win32'},async t=>{
  const {root}=fixture(t);
  const secret=path.join(root,'.env');
  const publicLink=path.join(root,site,'local-manifest.json');
  fs.symlinkSync(secret,publicLink);
  await assert.rejects(packageWeb(root),/Unexpected web build entry/);
  assert.equal(fs.readFileSync(secret,'utf8'),'.env');
  fs.unlinkSync(publicLink);
  const runtimeLink=path.join(root,'start.cjs');
  fs.unlinkSync(runtimeLink);fs.symlinkSync(secret,runtimeLink);
  await assert.rejects(packageWeb(root),/regular file/);
});
