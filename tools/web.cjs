'use strict';
// A static site. The local server has no API or access to USB, projects or robot networks.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), http=require('node:http');
const root=path.resolve(__dirname,'..'),ui=path.join(root,'ui'),web=path.join(root,'web');
const deps=path.join(root,'.cache/simulation-deps/node_modules');
const out=path.join(root,'dist/web/torque');
const read=file=>fs.readFileSync(file,'utf8');
const hash=data=>crypto.createHash('sha256').update(data).digest('base64');
const mime={html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp',avif:'image/avif',webm:'video/webm',woff2:'font/woff2',wasm:'application/wasm',md:'text/plain'};
function index(scripts){
  // Keep the app inert until the compatibility check passes. Preserve the renderer's script order.
  const sources=[];
  const html=read(path.join(ui,'index.html')).replace(/<script src="([^"]+)"><\/script>/g,(_,file)=>{sources.push(file);return '';});
  sources.splice(sources.indexOf('app.js'),0,...scripts);
  for(const src of sources)if(!fs.existsSync(path.join(out,src)))throw Error('Missing web asset '+src);
  const body=html.indexOf('<body');
  const content=html.slice(html.indexOf('>',body)+1,html.indexOf('</body>'));
  return html.slice(0,body).replace("connect-src 'self'","connect-src 'self' http:").replace("frame-src http://127.0.0.1:*","frame-src 'none'").replace('</head>',
    '<meta name="referrer" content="no-referrer"><link rel="stylesheet" href="web.css"></head>')+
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
  for(const f of ['boot.js','web.css','hub.js','files.js'])copy(path.join(web,f),f);
  const scripts=['hub.js','files.js','physics.js','servos.js','camera.js','motion-module.js','runtime.js'];
  await require('./web-physics.cjs').build(out);
  await require('./web-servos.cjs').build(out);
  await require('./web-camera.cjs').build(out);
  await require('./web-motion-module.cjs').build(out);
  const esbuild=require(path.join(deps,'esbuild'));
  await esbuild.build({entryPoints:['runtime.js','cad-worker.js'].map(f=>path.join(web,f)),outdir:out,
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
  fs.writeFileSync(path.join(out,'sw.js'),'const assets='+JSON.stringify(manifest)+',version='+JSON.stringify(hash(JSON.stringify(manifest)))+';\n'+read(path.join(web,'sw.js')));
  return out;
}
function serve(directory=out,port=8787){
  return http.createServer((req,res)=>{
    let url;
    try{url=new URL(req.url,'http://127.0.0.1');}
    catch{res.writeHead(400);return res.end();}
    if(['/', '/torque'].includes(url.pathname)){res.writeHead(302,{location:'/torque/'});return res.end();}
    const file=url.pathname.slice('/torque/'.length)||'index.html';
    const dest=path.resolve(directory,file);
    if(!['GET','HEAD'].includes(req.method)||!url.pathname.startsWith('/torque/')||!dest.startsWith(directory+path.sep)||!fs.statSync(dest,{throwIfNoEntry:false})?.isFile()){
      res.writeHead(404);return res.end();
    }
    res.writeHead(200,{'Content-Type':mime[file.split('.').pop()]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    fs.createReadStream(dest).on('error',()=>res.destroy()).pipe(res);
  }).listen(port,'127.0.0.1');
}
module.exports={build,serve};
if(require.main===module)build().then(directory=>{
  if(process.argv.includes('--build'))return console.log(directory);
  const server=serve(directory,Number(process.env.PORT||8787));
  server.on('listening',()=>console.log('Torque → http://127.0.0.1:'+server.address().port+'/torque/'));
}).catch(error=>{console.error(error);process.exitCode=1;});
