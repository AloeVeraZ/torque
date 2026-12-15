'use strict';
// Use a miniature source checkout and synthetic bytes. Never copy the personal CAD.
require('./no-robot.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const http=require('node:http'),{once}=require('node:events');
const modelPath='/torque/assets/robots/strafer.glb.gz';
const headers={'Sec-Fetch-Site':'same-origin','Sec-Fetch-Mode':'same-origin'};
const bytes=Buffer.from([31,139,8,0,0,32,255]);

function fixture(t,checkout=true){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'torque-kit-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  for(const name of ['src/local-web.cjs','src/local-updates.cjs','start.cjs',...(checkout?['tools/web.cjs']:[])]){
    fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
    fs.copyFileSync(path.join(__dirname,'..',name),path.join(root,name));
  }
  const directory=path.join(root,'dist/web/torque');
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,'index.html'),'public');
  const model=path.join(root,'ui/assets/robots/strafer.glb.gz');
  fs.mkdirSync(path.dirname(model),{recursive:true});
  fs.writeFileSync(model,bytes);
  fs.writeFileSync(path.join(path.dirname(model),'catalog.json'),'private');
  return {root,directory,model};
}

async function client(t,server){
  t.after(()=>{server.close();server.closeAllConnections();});
  if(!server.listening)await once(server,'listening');
  const {address,port}=server.address();
  assert.equal(address,'127.0.0.1');
  return (url=modelPath,method='GET',fields=headers)=>new Promise((resolve,reject)=>{
    const req=http.request({host:address,port,path:url,method,headers:fields,agent:false},async res=>{
      const chunks=[];
      try{for await(const chunk of res)chunks.push(chunk);}catch(e){return reject(e);}
      resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)});
    });
    req.on('error',reject);req.end();
  });
}

test('only an opted-in checkout serves the exact same-origin kit request',async t=>{
  const {root,directory}=fixture(t);
  const {serve}=require(path.join(root,'tools/web.cjs'));
  const basic=await client(t,serve(directory,0));
  assert.equal((await basic()).status,404);
  assert.equal((await basic('/torque/','HEAD')).headers['x-torque-kit'],undefined);
  const local=await client(t,serve(directory,0,{desktopKit:true}));
  assert.equal((await local('/torque/','HEAD')).headers['x-torque-kit'],'strafer');
  const photos='/torque/assets/robots/strafer-photos.json';
  const cache=path.join(root,'.cache/strafer-photos');
  fs.mkdirSync(cache,{recursive:true});
  fs.writeFileSync(path.join(cache,'_ControlHub.webp'),bytes);
  fs.writeFileSync(path.join(cache,'student.jpg'),bytes);
  assert.equal((await basic(photos)).status,404);
  assert.equal((await local(photos,'GET',{})).status,403);
  assert.deepEqual(JSON.parse((await local(photos)).body),{'#ControlHub':'data:image/webp;base64,'+bytes.toString('base64')});
  const response=await local();
  assert.equal(response.status,200);
  assert.deepEqual(response.body,bytes);
  assert.equal(response.headers['cache-control'],'no-store');
  assert.equal(response.headers['cross-origin-resource-policy'],'same-origin');
  assert.equal(response.headers['access-control-allow-origin'],undefined);
  assert.equal(response.headers['content-encoding'],undefined);
  const head=await local(modelPath,'HEAD');
  assert.equal(head.status,200);assert.equal(head.body.length,0);
  assert.equal(Number(head.headers['content-length']),bytes.length);
  assert.equal((await local('/torque/','GET',{})).body.toString(),'public');
  for(const fields of [{},{...headers,Host:'example.invalid'},{...headers,Origin:'https://example.invalid'},{...headers,Referer:'https://example.invalid/'},
    {...headers,'Sec-Fetch-Site':'cross-site'},{...headers,'Sec-Fetch-Site':'same-site'},
    {...headers,'Sec-Fetch-Mode':'navigate'},{...headers,'Sec-Fetch-Mode':'no-cors'}]){
    assert.equal((await local(modelPath,'GET',fields)).status,403);
  }
  assert.equal((await local(modelPath,'POST')).status,403);
  for(const url of [modelPath+'?copy',modelPath.replace('/robots/','/other/../robots/'),
    '/torque/assets/robots/catalog.json','/torque/../ui/assets/robots/strafer.glb.gz',
    '/torque/assets/robots/%2e%2e/robots/strafer.glb.gz','/torque/assets/robots/other.glb.gz'])
    assert.equal((await local(url)).status,404,url);
  assert.deepEqual(fs.readdirSync(directory),['index.html']);
});

test('missing models and symlinks never serve a substitute',{skip:process.platform==='win32'},async t=>{
  const {root,directory,model}=fixture(t);
  const local=await client(t,require(path.join(root,'tools/web.cjs')).serve(directory,0,{desktopKit:true}));
  fs.unlinkSync(model);
  assert.equal((await local()).status,404);
  fs.symlinkSync(path.join(directory,'index.html'),model);
  assert.equal((await local()).status,404);
  const folder=path.dirname(model),other=path.join(root,'outside');
  fs.renameSync(folder,other);
  fs.unlinkSync(path.join(other,path.basename(model)));
  fs.writeFileSync(path.join(other,path.basename(model)),'outside');
  fs.symlinkSync(other,folder);
  assert.equal((await local()).status,404);
});

test('start.cjs enables the kit in a checkout and leaves portable downloads isolated',async t=>{
  const previous=process.env.PORT;
  process.env.PORT='0';
  t.after(()=>{if(previous===undefined)delete process.env.PORT;else process.env.PORT=previous;});
  for(const checkout of [true,false]){
    const {root}=fixture(t,checkout);
    const {launch}=require(path.join(root,'start.cjs'));
    const local=await client(t,await launch(['--no-updates'],path.join(root,'state')));
    assert.equal((await local()).status,checkout?200:404);
  }
});
