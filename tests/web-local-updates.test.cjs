'use strict';
// Every request goes to an in-memory response. Install only under a temporary directory.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {current,update}=require('../src/local-updates.cjs');
const base='https://aloeveraz.github.io/torque/',manifestName='local-manifest.json';
const sha=data=>crypto.createHash('sha256').update(data).digest('hex');
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-update-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function release(version='one',extra={}){
  const data={'index.html':'<title>'+version+'</title>','sw.js':'// '+version,'nested/site.css':'body{}',...extra};
  const files=Object.fromEntries(Object.entries(data).map(([key,value])=>[key,sha(value)]));
  const manifest={version:1,revision:sha(JSON.stringify(files)),files};
  const requests=[];
  function serve(change=()=>null){
    return {fetchImpl:async(url,options)=>{
      assert.ok(url.startsWith(base));assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
      const name=url.slice(base.length);requests.push(name);
      const bytes=name===manifestName?JSON.stringify(manifest):data[name];
      assert.notEqual(bytes,undefined);
      return change(name,bytes,options)??new Response(bytes);
    }};
  }
  return {manifest,requests,serve};
}

test('verified static files only, unchanged revision skips assets, previous release is retained',async t=>{
  const dir=temp(t),one=release('one',{'vendor/licenses/DSIM-LICENSE':'text','assets/model.glb.gz':Buffer.from([0,255,123])});
  assert.equal(current(dir),null);
  const first=await update(dir,one.serve());
  assert.equal(first,current(dir));assert.equal(fs.readFileSync(path.join(first,'nested/site.css'),'utf8'),'body{}');
  assert.deepEqual(fs.readFileSync(path.join(first,'assets/model.glb.gz')),Buffer.from([0,255,123]));
  assert.ok(!fs.existsSync(path.join(first,manifestName)));
  if(process.platform!=='win32')assert.equal(fs.statSync(path.join(first,'sw.js')).mode&0o111,0);
  one.requests.length=0;
  assert.equal(await update(dir,one.serve()),first);assert.deepEqual(one.requests,[manifestName]);
  const second=await update(dir,release('two').serve());
  assert.notEqual(second,first);assert.equal(current(dir),second);
  fs.writeFileSync(path.join(second,'sw.js'),'damaged');
  assert.equal(current(dir),first);
  const repaired=await update(dir,release('two').serve());assert.equal(current(dir),repaired);
  fs.writeFileSync(path.join(repaired,'extra.js'),'unexpected');
  assert.equal(current(dir),first);
  fs.unlinkSync(path.join(first,'index.html'));
  assert.equal(current(dir),null);
});

test('failure before or during staging keeps active files intact and removes partial downloads',async t=>{
  const dir=temp(t),first=await update(dir,release().serve());
  const before=fs.readdirSync(dir).sort(),two=release('two');
  for(const change of [
    ()=>{throw Error('Offline');},
    name=>name==='sw.js'?new Response('partial',{status:206}):null,
    name=>name==='index.html'?new Response('wrong hash'):null,
    name=>name==='sw.js'?new Response('x',{headers:{'content-length':String(49*1024*1024)}}):null,
    ()=>new Response('x'.repeat(256*1024+1)),
    ()=>new Response(null,{status:302,headers:{location:'https://example.invalid/'}}),
    ()=>({status:200,redirected:true}),
    ()=>({status:200,url:'https://example.invalid/'}),
  ]){
    await assert.rejects(update(dir,two.serve(change)));
    assert.deepEqual(fs.readdirSync(dir).sort(),before);assert.equal(current(dir),first);
    assert.equal(fs.readFileSync(path.join(first,'index.html'),'utf8'),'<title>one</title>');
  }
});

test('the old site stays active throughout a pending update',async t=>{
  const dir=temp(t),first=await update(dir,release().serve());
  let resume,started;
  const pending=new Promise(resolve=>{started=resolve;});
  const writing=update(dir,release('two').serve((name,bytes)=>{
    if(name==='sw.js')return new Promise(resolve=>{resume=()=>resolve(new Response(bytes));started();});
  }));
  await pending;
  try{assert.equal(current(dir),first);}finally{resume();}
  const next=await writing;
  assert.equal(current(dir),next);
  assert.equal(fs.readFileSync(path.join(first,'index.html'),'utf8'),'<title>one</title>');
});

test('rejects unsafe names, host programs, aliases and duplicate JSON keys before fetching assets',async t=>{
  const dir=temp(t);
  for(const name of ['../escape.js','/root.js','bad\\name.js','//example.invalid/a.js','bad/./x.js','bad//x.js',
    'a%2fb.js','a.js?x=1','a.js#x','C:/name.js','NUL.js','a./b.js','a:stream.js','INDEX.html','SW.js',
    'start.cjs','setup.sh','update.ps1','install.exe','package.zip','local-manifest.json','nested/SITE.css']){
    const bad=release('one',{[name]:'bad'});
    await assert.rejects(update(dir,bad.serve()),/manifest/,name);
    assert.deepEqual(bad.requests,[manifestName]);
  }
  const source=release(),valid=JSON.stringify(source.manifest);
  const oversized=release('one',Object.fromEntries(Array.from({length:510},(_,i)=>[i+'.js',''])));
  await assert.rejects(update(dir,oversized.serve()),/manifest/);
  assert.deepEqual(oversized.requests,[manifestName]);
  for(const text of ['{',valid.replace('"version":1','"version":2'),valid.replace(source.manifest.revision,'0'.repeat(64)),
    valid.replace('"files":','"files":{},"files":'),valid.replace('"sw.js":','"sw.js":"wrong","sw.js":')]){
    await assert.rejects(update(dir,source.serve(()=>new Response(text))),/manifest/);
  }
  assert.deepEqual(fs.readdirSync(dir),[]);
});

test('an installed asset cannot point outside its verified tree', {skip:process.platform==='win32'},async t=>{
  const dir=temp(t),root=await update(dir,release().serve());
  const file=path.join(root,'sw.js'),outside=path.join(dir,'outside.js');
  fs.renameSync(file,outside);fs.symlinkSync(outside,file);
  assert.equal(current(dir),null);
  assert.equal(fs.readFileSync(outside,'utf8'),'// one');
});

test('one-command launch persists opt-in and opting out keeps the installed browser version',async t=>{
  require('./no-robot.cjs');
  const {launch}=require('../start.cjs');
  const dir=temp(t),published=release('published'),later=release('later');
  const port=process.env.PORT;
  process.env.PORT='0';
  t.after(()=>{if(port===undefined)delete process.env.PORT;else process.env.PORT=port;});
  async function check(args,release,version){
    const server=await launch(args,dir,release.serve());
    try{
      const url='http://127.0.0.1:'+server.address().port+'/torque/';
      for(let n=0;n<50;n++){
        if((await (await fetch(url)).text())==='<title>'+version+'</title>')return;
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.fail('The installed version did not load from loopback.');
    }finally{server.close();server.closeAllConnections();}
  }
  await check(['--updates'],published,'published');
  await check([],later,'later');
  published.requests.length=0;
  await check(['--no-updates'],published,'later');
  await check([],published,'later');
  assert.equal(published.requests.length,0);
});

test('every file name and size of a built site is one the local copy takes',{skip:fs.existsSync(path.join(__dirname,'../dist/web/torque',manifestName))?false:'Run npm run package:web first.'},async t=>{
  const site=path.join(__dirname,'../dist/web/torque'),dir=temp(t);
  const root=await update(dir,{fetchImpl:async url=>new Response(fs.readFileSync(path.join(site,url.slice(base.length))))});
  assert.equal(current(dir),root);
});

test('releases before the previous one are deleted',async t=>{
  const dir=temp(t),roots=[],hour=new Date(Date.now()-3600000);
  for(const v of ['one','two','three']){roots.push(await update(dir,release(v).serve()));fs.utimesSync(path.dirname(roots.at(-1)),hour,hour);}
  assert.deepEqual(roots.map(r=>fs.existsSync(r)),[false,true,true]);assert.equal(current(dir),roots[2]);
});
