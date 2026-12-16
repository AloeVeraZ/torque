'use strict';
// A miniature source checkout and synthetic bytes, then the real build if one is present.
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

test('the kit is an ordinary site file; only a checkout serves its product photos',async t=>{
  const {root,directory}=fixture(t);
  const {serve}=require(path.join(root,'tools/web.cjs'));
  const basic=await client(t,serve(directory,0));
  const local=await client(t,serve(directory,0,{desktopKit:true}));
  // No probe header and no route of its own: the build folder decides.
  for(const server of [basic,local]){
    assert.equal((await server('/torque/','HEAD')).headers['x-torque-kit'],undefined);
    assert.equal((await server()).status,404);
  }
  fs.mkdirSync(path.join(directory,'assets/robots'),{recursive:true});
  fs.writeFileSync(path.join(directory,'assets/robots/strafer.glb.gz'),bytes);
  const response=await local(modelPath,'GET',{});
  assert.equal(response.status,200);
  assert.deepEqual(response.body,bytes);
  assert.equal(response.headers['content-encoding'],undefined);
  const photos='/torque/assets/robots/strafer-photos.json';
  const cache=path.join(root,'.cache/strafer-photos');
  fs.mkdirSync(cache,{recursive:true});
  fs.writeFileSync(path.join(cache,'_ControlHub.webp'),bytes);
  fs.writeFileSync(path.join(cache,'student.jpg'),bytes);
  assert.equal((await basic(photos)).status,404);
  for(const fields of [{},{...headers,Host:'example.invalid'},{...headers,Origin:'https://example.invalid'},{...headers,Referer:'https://example.invalid/'},
    {...headers,'Sec-Fetch-Site':'cross-site'},{...headers,'Sec-Fetch-Mode':'no-cors'}]){
    assert.equal((await local(photos,'GET',fields)).status,403);
  }
  assert.equal((await local(photos,'POST')).status,403);
  const served=await local(photos);
  assert.equal(served.headers['cache-control'],'no-store');
  assert.deepEqual(JSON.parse(served.body),{'#ControlHub':'data:image/webp;base64,'+bytes.toString('base64')});
});

test('start.cjs serves photos only from a checkout',async t=>{
  const previous=process.env.PORT;
  process.env.PORT='0';
  t.after(()=>{if(previous===undefined)delete process.env.PORT;else process.env.PORT=previous;});
  for(const checkout of [true,false]){
    const {root}=fixture(t,checkout);
    fs.mkdirSync(path.join(root,'.cache/strafer-photos'),{recursive:true});
    const {launch}=require(path.join(root,'start.cjs'));
    const local=await client(t,await launch(['--no-updates'],path.join(root,'state')));
    assert.equal((await local('/torque/assets/robots/strafer-photos.json')).status,checkout?200:404);
  }
});

// The real build, when one is present (CI tests after npm run package:web).
const site=path.join(__dirname,'../dist/web/torque');
test('the website build ships the verified kit, its notice and no photos',{skip:!fs.existsSync(path.join(site,'sw.js'))&&'no web build'},()=>{
  const real=fs.readFileSync(path.join(__dirname,'../ui/assets/robots/strafer.glb.gz'));
  const {createHash}=require('node:crypto'),sha=createHash('sha256').update(real);
  const hex=sha.copy().digest('hex'),base64=sha.digest('base64');
  assert.ok(JSON.parse(fs.readFileSync(path.join(__dirname,'../ui/assets/robots/catalog.json'),'utf8')).strafer.assetSha256.includes(hex));
  assert.deepEqual(fs.readFileSync(path.join(site,'assets/robots/strafer.glb.gz')),real);
  const worker=fs.readFileSync(path.join(site,'sw.js'),'utf8');
  const assets=JSON.parse(worker.slice('const assets='.length,worker.indexOf(',version=')));
  assert.equal(assets['assets/robots/strafer.glb.gz'],'sha256-'+base64);
  assert.ok(assets['vendor/licenses/ROBOT-CAD-NOTICES.md']);
  assert.ok(!Object.keys(assets).some(name=>/FIELD-CAD-NOTICES|strafer-photos|swechanum|decode|\.deck\.gz$/.test(name)));
  const local=path.join(site,'local-manifest.json');
  if(fs.existsSync(local))assert.equal(JSON.parse(fs.readFileSync(local,'utf8')).files['assets/robots/strafer.glb.gz'],hex);
});
