'use strict';
// A static site. The local server has no API or access to USB, projects or robot networks.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),ui=path.join(root,'ui'),web=path.join(root,'web');
const deps=path.join(root,'.cache/simulation-deps/node_modules');
const out=path.join(root,'dist/web/torque');
const read=file=>fs.readFileSync(file,'utf8');
const hash=data=>crypto.createHash('sha256').update(data).digest('base64');
function index(scripts){
  // Keep the app inert until the compatibility check passes. Preserve the renderer's script order.
  const sources=[];
  const html=read(path.join(ui,'index.html')).replace(/<script src="([^"]+)"><\/script>/g,(_,file)=>{sources.push(file);return '';});
  sources.splice(sources.indexOf('app.js'),0,...scripts);
  for(const src of sources)if(!fs.existsSync(path.join(out,src)))throw Error('Missing web asset '+src);
  const body=html.indexOf('<body');
  const content=html.slice(html.indexOf('>',body)+1,html.indexOf('</body>'));
  return html.slice(0,body).replace("connect-src 'self'","connect-src 'self' http:").replace("frame-src http://127.0.0.1:*","frame-src 'none'").replace('</head>',
    '<meta name="referrer" content="no-referrer"><link rel="stylesheet" href="web.css"><link rel="stylesheet" href="mobile-setup.css"><link rel="stylesheet" href="restart.css"></head>')+
    '<body class="driver-station">'+read(path.join(web,'welcome.html'))+
    '<template id="application">'+content+'</template>'+
    '<script src="boot.js" data-scripts="'+sources.join(' ')+'"></script></body></html>';
}
async function build(){
  if(!fs.existsSync(path.join(ui,'vendor/three-view.js')))throw Error('Build simulation dependencies first. See docs/WEB.md.');
  fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'../.nojekyll'),'');
  const copy=(from,to)=>fs.cpSync(from,path.join(out,to),{recursive:true});
  // Never include private CAD, robot data, local caches, Electron preload scripts or Node modules.
  for(const f of fs.readdirSync(ui))if(/\.(js|css)$/.test(f)||/^icon\.(svg|png)$/.test(f))copy(path.join(ui,f),f);
  for(const f of ['ftc/robot-config.js','ftc/mech-photos.js','ftc/device-art.js','ftc/pinout.js','ftc/usb-kinds.js','ftc/inspection.js','fonts','assets/calibrate','assets/mechanisms','assets/motionmodule',
    'assets/robots/components/motionmodule.glb.gz','vendor/three-view.js','vendor/planning.js'])copy(path.join(ui,f),f);
  for(const f of fs.readdirSync(path.join(ui,'vendor/licenses')))if(!f.includes('CAD-NOTICES'))copy(path.join(ui,'vendor/licenses',f),'vendor/licenses/'+f);
  for(const f of ['docs/THEMES.md','docs/FFLATE-LICENSE.txt','THIRD-PARTY-NOTICES.md','LICENSE'])copy(path.join(root,f),path.basename(f).replace(/\.md$/,'.txt'));
  copy(path.join(deps,'three/examples/jsm/libs/fflate.module.js'),'vendor/fflate.module.js');
  copy(path.join(root,'sim-runtime/occt'),'occt');
  for(const f of ['boot.js','web.css','mobile-setup.css','restart.css','hub.js'])copy(path.join(web,f),f);
  const scripts=['hub.js','physics.js','servos.js','camera.js','motion-module.js','runtime.js'];
  await require('./web-physics.cjs').build(out);
  await require('./web-servos.cjs').build(out);
  await require('./web-camera.cjs').build(out);
  await require('./web-motion-module.cjs').build(out);
  const esbuild=require(path.join(deps,'esbuild'));
  await esbuild.build({entryPoints:['startup.js','runtime.js','cad-worker.js'].map(f=>path.join(web,f)),outdir:out,
    bundle:true,format:'iife',target:'es2022',external:['node:fs'],define:{TORQUE_VERSION:JSON.stringify(require('../package.json').version)}});
  fs.writeFileSync(path.join(out,'index.html'),index(scripts));
  const files=fs.readdirSync(out,{recursive:true}).sort().filter(f=>fs.statSync(path.join(out,f)).isFile());
  // GitHub Pages sites often check text in with LF endings. Normalize bundled
  // text before hashing so checkout cannot invalidate offline installation.
  for(const file of files){
    if(!/\.(?:js|css|html|txt|svg|json)$|LICENSE$/.test(file))continue;
    const dest=path.join(out,file),source=read(dest);
    if(source.includes('\r\n'))fs.writeFileSync(dest,source.replaceAll('\r\n','\n'));
  }
  const manifest=Object.fromEntries(files.map(f=>[f.replaceAll('\\','/'),'sha256-'+hash(fs.readFileSync(path.join(out,f)))]));
  // The website can change between desktop version bumps. Stamp the page with
  // its own asset revision so offline tabs never guess from the live site.
  // An old unmarked HTML file used the plain manifest digest. Give stamped
  // builds their own cache space and include changes to the worker itself.
  const worker=read(path.join(web,'sw.js')).replaceAll('\r\n','\n');
  const revision=hash('torque-web-v2\n'+worker+'\n'+JSON.stringify(manifest)),shell=path.join(out,'index.html');
  const page=read(shell).replace('<body ',`<body data-torque-build="${revision}" `);
  fs.writeFileSync(shell,page);
  manifest['index.html']='sha256-'+hash(page);
  // Network-only recovery page. A stale app worker must never intercept it.
  for(const f of ['refresh.html','refresh.js'])copy(path.join(web,f),f);
  fs.writeFileSync(path.join(out,'sw.js'),'const assets='+JSON.stringify(manifest)+',version='+JSON.stringify(revision)+';\n'+worker);
  return out;
}
// This module stays in the checkout. Never copy the personal CAD into the
// public build, the offline manifest, the local download or the guest server.
function kitPhotos(){
  // Only these product photos, copied into the local checkout. No profile access.
  const photos={};
  for(const tag of ['#ControlHub','goBILDAPinpoint','goBILDAOdometryPod',...['96','104','140'].map(mm=>'mech:wheel:gb-mecanum-'+mm)]){
    for(const [ext,type] of [['jpg','jpeg'],['webp','webp'],['png','png'],['avif','avif']]){
      const file=path.join(root,'.cache','strafer-photos',tag.replace(/[^\w.-]+/g,'_')+'.'+ext);
      try{
        const stat=fs.lstatSync(file,{throwIfNoEntry:false});
        if(!stat?.isFile()||stat.size>1024*1024||fs.realpathSync(file)!==file)continue;
        photos[tag]='data:image/'+type+';base64,'+fs.readFileSync(file).toString('base64');
        break;
      }catch{ /* The built-in drawing remains available. */ }
    }
  }
  return JSON.stringify(photos);
}
function desktopAsset(req,res){
  // Advertise the optional kit without requesting a nonexistent file on
  // ordinary static servers. The site itself is identical in both cases.
  const probe=req.method==='HEAD'&&req.url==='/torque/';
  const photos=req.url==='/torque/assets/robots/strafer-photos.json';
  if(!probe&&!photos&&req.url!=='/torque/assets/robots/strafer.glb.gz')return false;
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  const headers=req.headers,origin='http://'+headers.host;
  if(!['GET','HEAD'].includes(req.method)||headers['sec-fetch-site']!=='same-origin'||
     headers['sec-fetch-mode']!=='same-origin'||(headers.origin!==undefined&&headers.origin!==origin)||
     (headers.referer!==undefined&&!headers.referer.startsWith(origin+'/'))){
    if(probe)return false;
    res.writeHead(403);res.end();return true;
  }
  const model=path.join(ui,'assets/robots/strafer.glb.gz');
  let stat;
  try{
    if(fs.realpathSync(model)===model)stat=fs.lstatSync(model);
  }catch{ /* The local kit is optional and may be missing or unreadable. */ }
  if(probe){
    if(stat?.isFile())res.setHeader('X-Torque-Kit','strafer');
    return false;
  }
  if(!stat?.isFile()){
    res.writeHead(404);res.end();return true;
  }
  if(photos){
    res.writeHead(200,{'Content-Type':'application/json','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:kitPhotos());return true;
  }
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':stat.size,'X-Content-Type-Options':'nosniff'});
  if(req.method==='HEAD')res.end();
  else{
    const stream=fs.createReadStream(model,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW});
    res.once('close',()=>stream.destroy());
    stream.on('error',()=>res.destroy()).pipe(res);
  }
  return true;
}
function serve(directory=out,port=8787,{desktopKit=false}={}){
  return require('../src/local-web.cjs').serve(directory,port,{localAsset:desktopKit?desktopAsset:undefined});
}
module.exports={build,serve};
if(require.main===module)build().then(async directory=>{
  if(process.argv.includes('--build'))return console.log(directory);
  await require('./package-web.cjs').packageWeb();
  const server=serve(directory,Number(process.env.PORT||8787),{desktopKit:true});
  server.on('listening',()=>console.log('Torque → http://127.0.0.1:'+server.address().port+'/torque/'));
}).catch(error=>{console.error(error);process.exitCode=1;});
