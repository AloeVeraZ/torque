'use strict';
// Static browser files on the loopback interface only. The guest port is a
// separate server and has no access to these files or this origin.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const mime={zip:'application/zip',html:'text/html',js:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg',webp:'image/webp',avif:'image/avif',webm:'video/webm',woff2:'font/woff2',wasm:'application/wasm',md:'text/plain'};
function serve(source,port=8787,{localAsset}={}){
  return http.createServer((req,res)=>{
    if(req.headers.host!=='127.0.0.1:'+req.socket.localPort&&req.headers.host!=='localhost:'+req.socket.localPort){
      res.writeHead(403);return res.end();
    }
    if(localAsset?.(req,res))return;
    const directory=typeof source==='function'?source():source;
    let url;
    try{url=new URL(req.url,'http://127.0.0.1');}
    catch{res.writeHead(400);return res.end();}
    if(['/', '/torque'].includes(url.pathname)){res.writeHead(302,{location:'/torque/'});return res.end();}
    const file=url.pathname.slice('/torque/'.length)||'index.html';
    const dest=path.resolve(directory,file);
    if(!['GET','HEAD'].includes(req.method)||!url.pathname.startsWith('/torque/')||!dest.startsWith(directory+path.sep)||!fs.statSync(dest,{throwIfNoEntry:false})?.isFile()||
      !fs.realpathSync(dest).startsWith(fs.realpathSync(directory)+path.sep)){
      res.writeHead(404);return res.end();
    }
    res.writeHead(200,{'Content-Type':mime[file.split('.').pop()]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    fs.createReadStream(dest).on('error',()=>res.destroy()).pipe(res);
  }).listen(port,'127.0.0.1');
}
module.exports={serve};
