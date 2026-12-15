'use strict';
// Loaded only by the desktop test harness, before the network and robot clients.
// Do not discover a real robot if the computer joins its hotspot mid-test.
const net=require('node:net'),dgram=require('node:dgram'),os=require('node:os');
function local(host){
  return host==='localhost'||host==='::1'||host==='[::1]'||
    typeof host==='string'&&net.isIPv4(host)&&host.startsWith('127.');
}
function check(host){
  if(!local(host))throw Object.assign(Error('Test connections are restricted to loopback.'),{code:'EACCES'});
}
function blocked(url){
  const u=new URL(url);
  return ['http:','https:','ws:','wss:'].includes(u.protocol)&&!local(u.hostname);
}
function install(app){
  os.networkInterfaces=()=>({});
  const tcp=net.Socket.prototype,udp=dgram.Socket.prototype;
  const connect=tcp.connect,send=udp.send,connectDatagram=udp.connect;
  tcp.connect=function(...args){
    const [first,second]=(Array.isArray(args[0])?args[0]:args);
    if(typeof first==='object'&&!first.path)check(first.host??'localhost');
    if(typeof first==='number'||typeof first==='string')check(typeof second==='string'?second:'localhost');
    return connect.apply(this,args);
  };
  udp.connect=function(port,address,...args){
    if(typeof address==='string')check(address);
    return connectDatagram.call(this,port,address,...args);
  };
  udp.send=function(...args){
    // send(message, [offset, length,] port, address, [callback])
    const address=typeof args[2]==='number'?args[4]:args[2];
    if(typeof address==='string')check(address);
    return send.apply(this,args);
  };
  app.on('session-created',session=>session.webRequest.onBeforeRequest((details,cb)=>cb({cancel:blocked(details.url)})));
}
// Keep the product listing, async download and disk cache paths under test
// without requesting makers' websites or following redirects off loopback.
const photoOptions={fetch:async(_url,{headers})=>{
  if(headers.Accept==='text/html')return new Response('<meta property="og:image" content="https://fixture.invalid/item.avif">');
  const file=require('node:path').join(__dirname,'../ui/assets/mechanisms/am-cog-drive.avif');
  return new Response(await require('node:fs/promises').readFile(file),{headers:{'Content-Type':'image/avif'}});
}};
module.exports={install,local,blocked,photoOptions};
