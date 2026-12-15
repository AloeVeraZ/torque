'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {validateSite}=require('../tools/publish-web.cjs');
const hash=data=>createHash('sha256').update(data).digest('hex');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'torque-publish-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const build=path.join(root,'dist/web/torque');
  fs.mkdirSync(path.join(build,'fonts'),{recursive:true});
  const files={};
  for(const name of ['index.html','sw.js','fonts/example.woff2']){
    const data='public '+name+'\r\n';
    fs.writeFileSync(path.join(build,name),data);
    files[name]=hash(data);
  }
  const revision=hash(JSON.stringify(files));
  fs.writeFileSync(path.join(build,'local-manifest.json'),JSON.stringify({version:1,files,revision}));
  fs.writeFileSync(path.join(build,'Torque-Local.zip'),'download');
  return {root,build,revision};
}

test('main publishes the public build as the root of the torque Pages project',()=>{
  const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/web.yml'),'utf8');
  assert.match(workflow,/github\.repository == 'AloeVeraZ\/torque'/);
  assert.match(workflow,/github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow,/node tools\/publish-web\.cjs[\s\S]+actions\/upload-pages-artifact@\S+\s+with:\s+path: dist\/web\/torque\s/);
  assert.match(workflow,/needs: build[\s\S]+pages: write[\s\S]+id-token: write[\s\S]+actions\/deploy-pages@/);
  assert.match(workflow,/git\/ref\/heads\/main[\s\S]+if: steps\.source\.outputs\.current == 'true'/);
  assert.doesNotMatch(workflow,/repository:|secrets\.|git push|\.github\.io/i);
});

test('verifies exact asset bytes and leaves unrelated files outside the build',t=>{
  const {root,build,revision}=fixture(t);
  fs.writeFileSync(path.join(root,'dist/web/private'),'private');
  assert.equal(validateSite(root),revision);
  fs.writeFileSync(path.join(build,'index.html'),'public index.html\n');
  assert.throws(()=>validateSite(root),/differs from manifest: index.html/);
});

test('rejects unlisted files, hidden files, oversize assets and missing local downloads',t=>{
  const {root,build}=fixture(t);
  const unlisted=path.join(build,'fonts/unlisted.txt');
  fs.writeFileSync(unlisted,'unexpected');
  assert.throws(()=>validateSite(root),/manifest/);
  fs.unlinkSync(unlisted);
  const bad=path.join(build,'fonts/.env');
  fs.writeFileSync(bad,'private');
  assert.throws(()=>validateSite(root),/hidden/);
  fs.unlinkSync(bad);
  const zip=path.join(build,'Torque-Local.zip');
  fs.truncateSync(zip,100*1024*1024);
  assert.throws(()=>validateSite(root),/100 MiB/);
  fs.unlinkSync(zip);
  assert.throws(()=>validateSite(root),/Torque-Local.zip/);
});

test('rejects directory symlinks and hard-linked files before upload',t=>{
  const {root,build}=fixture(t);
  const link=path.join(build,'nested');
  fs.symlinkSync(root,link,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>validateSite(root),/link/);
  fs.unlinkSync(link);
  fs.linkSync(path.join(build,'index.html'),path.join(root,'outside'));
  assert.throws(()=>validateSite(root),/link/);
});
