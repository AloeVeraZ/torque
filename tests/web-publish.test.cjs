'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {copySite,stage}=require('../tools/publish-web.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'torque-publish-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source=path.join(root,'source'),website=path.join(root,'website');
  const build=path.join(source,'dist/web/torque'),target=path.join(website,'torque');
  fs.mkdirSync(path.join(build,'fonts'),{recursive:true});
  fs.mkdirSync(website);
  for(const file of ['index.html','sw.js','Torque-Local.zip','local-manifest.json','fonts/example.woff2'])
    fs.writeFileSync(path.join(build,file),'public '+file+'\r\n');
  return {root,source,website,build,target};
}

test('replaces only the Torque subtree, preserving website configuration and exact build bytes',t=>{
  const {source,website,target,build}=fixture(t);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target,'obsolete'),'old');
  fs.writeFileSync(path.join(website,'.gitattributes'),'* text=auto\n');
  fs.writeFileSync(path.join(website,'index.html'),'home');
  fs.writeFileSync(path.join(source,'dist/web/private'),'private');
  copySite(source,website);
  assert.equal(fs.readFileSync(path.join(website,'index.html'),'utf8'),'home');
  assert.equal(fs.readFileSync(path.join(website,'.gitattributes'),'utf8'),'* text=auto\n');
  assert.equal(fs.existsSync(path.join(target,'obsolete')),false);
  assert.equal(fs.existsSync(path.join(target,'private')),false);
  for(const file of ['index.html','fonts/example.woff2','Torque-Local.zip'])
    assert.deepEqual(fs.readFileSync(path.join(target,file)),fs.readFileSync(path.join(build,file)));
});

test('validates the entire build before removing old assets',t=>{
  const {source,website,target,build}=fixture(t);
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(target,'index.html'),'old');
  const bad=path.join(build,'fonts/.env');
  fs.writeFileSync(bad,'private');
  assert.throws(()=>copySite(source,website),/hidden/);
  fs.unlinkSync(bad);
  const zip=path.join(build,'Torque-Local.zip');
  fs.truncateSync(zip,100*1024*1024);
  assert.throws(()=>copySite(source,website),/100 MiB/);
  fs.unlinkSync(zip);
  assert.throws(()=>copySite(source,website),/Torque-Local.zip/);
  assert.equal(fs.readFileSync(path.join(target,'index.html'),'utf8'),'old');
});

test('rejects symlinks in either tree and a linked destination',t=>{
  const {source,website,target,build,root}=fixture(t);
  const outside=path.join(root,'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside,'keep'),'other');
  const link=file=>fs.symlinkSync(outside,file,process.platform==='win32'?'junction':'dir');
  link(target);
  assert.throws(()=>copySite(source,website),/symlink/);
  fs.unlinkSync(target);
  fs.mkdirSync(target);
  link(path.join(target,'nested'));
  assert.throws(()=>copySite(source,website),/symlink/);
  fs.unlinkSync(path.join(target,'nested'));
  link(path.join(build,'nested'));
  assert.throws(()=>copySite(source,website),/symlink/);
  assert.equal(fs.readFileSync(path.join(outside,'keep'),'utf8'),'other');
});

test('stages generated files byte-for-byte and refuses unrelated local changes',t=>{
  const {source,website,build}=fixture(t);
  const git=(...args)=>execFileSync('git',args,{cwd:website,encoding:'utf8'});
  git('init','-q');
  git('config','core.autocrlf','true');
  fs.writeFileSync(path.join(website,'.git/info/exclude'),'*.zip\n');
  fs.writeFileSync(path.join(website,'CNAME'),'example.test');
  assert.throws(()=>stage(source,website),/clean/);
  fs.unlinkSync(path.join(website,'CNAME'));
  stage(source,website);
  assert.ok(git('ls-files').trim().split('\n').every(name=>name.startsWith('torque/')));
  for(const file of ['index.html','Torque-Local.zip','local-manifest.json','fonts/example.woff2'])
    assert.equal(git('show',':torque/'+file),fs.readFileSync(path.join(build,file),'utf8'));
});
