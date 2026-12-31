'use strict';
// A static site. The local server has no API or access to USB, projects or robot networks.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),ui=path.join(root,'ui'),web=path.join(root,'web');
const deps=path.join(root,'.cache/simulation-deps/node_modules');
const webOut=path.join(root,'dist/web/torque');
const read=file=>fs.readFileSync(file,'utf8');
const hash=data=>crypto.createHash('sha256').update(data).digest('base64');
function index(scripts,out){
  // Keep the app inert until the compatibility check passes. Preserve the renderer's script order.
  const sources=[];
  const html=read(path.join(ui,'index.html')).replace(/<script src="([^"]+)"><\/script>/g,(_,file)=>{sources.push(file);return '';});
  sources.splice(sources.indexOf('app.js'),0,...scripts);
  for(const src of sources)if(!fs.existsSync(path.join(out,src)))throw Error('Missing web asset '+src);
  const body=html.indexOf('<body');
  const content=html.slice(html.indexOf('>',body)+1,html.indexOf('</body>'));
  return html.slice(0,body).replace("connect-src 'self'","connect-src 'self' http: https://api.github.com").replace("frame-src http://127.0.0.1:*","frame-src 'self'").replace('</head>',
    '<meta name="referrer" content="no-referrer"><link rel="stylesheet" href="web.css"><link rel="stylesheet" href="mobile-setup.css"><link rel="stylesheet" href="restart.css"></head>')+
    '<body class="driver-station">'+read(path.join(web,'welcome.html'))+
    '<template id="application">'+content+'</template>'+
    '<script src="boot.js" data-scripts="'+sources.join(' ')+'"></script></body></html>';
}
// Drive's Driver Station page as the desktop has it, with its ftcHost (web/station-host.js) loaded before anything else on it.
function driverStation(out){
  const html=read(path.join(ui,'ftc/index.html')),first=html.indexOf('<script ');
  if(first<0||!html.includes("script-src 'self'"))throw Error('ui/ftc/index.html changed: check its scripts and CSP for the website.');
  for(const [,file] of html.matchAll(/(?:src|href)="([^"#][^"]*)"/g))if(!fs.existsSync(path.join(out,'ftc',file)))throw Error('Missing web asset ftc/'+file);
  return html.slice(0,first)+'<script src="host.js"></script>'+html.slice(first);
}
// ui/ftc/robot-config.js is already on the page as DeckRobotConfig; bundling it again would pull in its Node-only CAD readers.
const pageGlobals={name:'page-globals',setup(b){b.onResolve({filter:/\/robot-config\.js$/},()=>({path:'DeckRobotConfig',namespace:'page'}));
  b.onLoad({filter:/.*/,namespace:'page'},a=>({contents:`module.exports=globalThis.${a.path}`,loader:'js'}));}};
async function build({pivotLab=false}={}){
  const out=pivotLab?path.join(root,'dist/pivot-lab/torque'):webOut;
  if(!['vendor/three-view.js','vendor/licenses'].every(f=>fs.existsSync(path.join(ui,f))))throw Error('Build simulation dependencies first. See docs/WEB.md.');
  fs.rmSync(out,{recursive:true,force:true});fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'../.nojekyll'),'');
  const copy=(from,to)=>fs.cpSync(from,path.join(out,to),{recursive:true});
  // Never include private CAD, robot data, local caches, Electron preload scripts or Node modules.
  // The website bundles the Starter Mecanum kit and Kiwi V2 (ui/assets/robots/NOTICES.md).
  for(const f of fs.readdirSync(ui))if(/\.(js|css)$/.test(f)||/^icon\.(svg|png)$/.test(f))copy(path.join(ui,f),f);
  for(const f of ['ftc/ds.css','ftc/robocol.js','ftc/pages.js','ftc/trip-run.js','ftc/torque-own.js','ftc/ds.js','ftc/robot-config.js','ftc/mech-photos.js','ftc/device-art.js','ftc/pinout.js','ftc/usb-kinds.js','ftc/inspection.js','fonts','assets/navigation','assets/calibrate','assets/mechanisms','assets/scenes','assets/motionmodule',
    'assets/robots/components/motionmodule.glb.gz','assets/robots/strafer.glb.gz','assets/robots/kiwi.glb.gz','assets/robots/demon.glb.gz','assets/robots/coax.glb.gz','assets/robots/diffy.glb.gz','vendor/react.js','vendor/three-view.js','vendor/planning.js'])copy(path.join(ui,f),f);
  for(const f of fs.readdirSync(path.join(ui,'vendor/licenses')))if(!f.includes('CAD-NOTICES'))copy(path.join(ui,'vendor/licenses',f),'vendor/licenses/'+f);
  copy(path.join(ui,'assets/robots/NOTICES.md'),'vendor/licenses/ROBOT-CAD-NOTICES.md');
  copy(path.join(ui,'assets/fields/NOTICES.md'),'vendor/licenses/FIELD-CAD-NOTICES.md');
  for(const f of ['docs/THEMES.md','docs/FFLATE-LICENSE.txt','THIRD-PARTY-NOTICES.md','LICENSE'])copy(path.join(root,f),path.basename(f).replace(/\.md$/,'.txt'));
  copy(path.join(deps,'three/examples/jsm/libs/fflate.module.js'),'vendor/fflate.module.js');
  copy(path.join(deps,'@yume-chan/adb/LICENSE'),'vendor/licenses/TANGO-LICENSE'); // web/usb.js bundles Tango into runtime.js
  copy(path.join(root,'sim-runtime/occt'),'occt');
  for(const f of ['boot.js','web.css','mobile-setup.css','restart.css'])copy(path.join(web,f),f);
  // The folder chooser paints before the app loads its theme and saved preferences.
  const themes=require('../ui/themes.js'),mono=themes.find(themes.COLOURS,'mono');
  fs.appendFileSync(path.join(out,'web.css'),themes.css(mono).replaceAll(':root',':root:has(#web-welcome)'));
  copy(path.join(web,'station-host.js'),'ftc/host.js');fs.writeFileSync(path.join(out,'ftc/index.html'),driverStation(out));
  const scripts=['physics.js','servos.js','camera.js','motion-module.js','runtime.js'];
  await require('./web-physics.cjs').build(out);
  await require('./web-servos.cjs').build(out);
  await require('./web-camera.cjs').build(out);
  await require('./web-motion-module.cjs').build(out);
  const esbuild=require(path.join(deps,'esbuild'));
  await esbuild.build({entryPoints:['startup.js','runtime.js','cad-worker.js'].map(f=>path.join(web,f)),outdir:out,
    bundle:true,format:'iife',target:'es2022',external:['node:fs'],nodePaths:[deps],loader:{'.dex':'binary','.java':'text'},plugins:[pageGlobals],define:{TORQUE_VERSION:JSON.stringify(require('../package.json').version)}});
  fs.writeFileSync(path.join(out,'index.html'),index(scripts,out));
  if(pivotLab)require('./pivot-lab/build.cjs')(out,pivotLab==='validate');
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
function serve(directory=webOut,port=8787){
  return require('../src/local-web.cjs').serve(directory,port);
}
module.exports={build,serve};
if(require.main===module)build().then(async directory=>{
  if(process.argv.includes('--build'))return console.log(directory);
  await require('./package-web.cjs').packageWeb();
  const server=serve(directory,Number(process.env.PORT||8787));
  server.on('listening',()=>console.log('Torque → http://127.0.0.1:'+server.address().port+'/torque/'));
}).catch(error=>{console.error(error);process.exitCode=1;});
