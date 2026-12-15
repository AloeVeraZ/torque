'use strict';
// The TLS host authenticates and approves each request before calling this bridge.
// The robot serves its own page on an isolated origin. There is no file server here.
const http=require('node:http'),https=require('node:https');
const {isIPv4}=require('node:net');
const {createHash}=require('node:crypto');
const methods=new Set(['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']);
const requestFields=['accept','accept-encoding','accept-language','content-type','content-encoding','content-length','range','if-range','if-match','if-none-match','if-modified-since','if-unmodified-since'];
const responseFields=['content-type','content-length','content-encoding','content-language','content-disposition','content-range','accept-ranges','etag','last-modified'];
function select(headers,fields){
  const skip=new Set((headers.connection||'').toLowerCase().split(',').map(s=>s.trim()));
  const result={};
  for(const key of fields)if(headers[key]!==undefined&&!skip.has(key))result[key]=headers[key];
  return result;
}
function validPath(req){
  return req.url.startsWith('/')&&!req.url.startsWith('//')&&!/[\\\s#]/.test(req.url)&&
    req.headers['service-worker']===undefined&&!['serviceworker','sharedworker','worker'].includes(req.headers['sec-fetch-dest']?.toLowerCase());
}
function createRobotProxy(target,publicOrigin){
  const robot=new URL(target),site=new URL(publicOrigin);
  if(!isIPv4(robot.hostname)||!['http:','https:'].includes(robot.protocol)||robot.href!==robot.origin+'/'||
     site.protocol!=='https:'||site.href!==site.origin+'/')throw Error('Expected a robot IPv4 origin and an HTTPS public origin.');
  const client=robot.protocol==='https:'?https:http;
  const policy={
    'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin','X-DNS-Prefetch-Control':'off',
    'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "+
      "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' wss://"+site.host+
      "; worker-src 'none'; frame-ancestors 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
  };
  const active=new Set();
  function disconnect(){for(const stop of active)stop();}
  function send(req,headers){
    headers.host=robot.host;
    if(req.headers.origin)headers.origin=robot.origin;
    // No URL resolution, redirects, environment proxy or pooled sockets.
    const upstream=client.request({hostname:robot.hostname,port:robot.port||undefined,agent:false,
      method:req.method,path:req.url,headers});
    upstream.setTimeout(30000,()=>upstream.destroy(Error('Robot timed out.')));
    return upstream;
  }
  function request(req,res){
    function reject(code){
      if(res.headersSent||res.destroyed)return res.destroy();
      res.writeHead(code,{...policy,'Content-Type':'text/plain; charset=utf-8'});
      res.end(code===502?'Robot unavailable.':'Request refused.');
    }
    if(!validPath(req)||!methods.has(req.method))return reject(403);
    const fields=select(req.headers,requestFields);
    // Node decodes incoming chunks. Generate fresh framing even for methods
    // where ClientRequest would normally assume a zero-length body.
    if(req.headers['transfer-encoding']||req.headers['content-length']&&!fields['content-length'])
      fields['transfer-encoding']='chunked';
    const upstream=send(req,fields);
    let stream;
    function stop(){
      active.delete(stop);
      upstream.destroy();
      stream?.destroy();
      res.destroy();
    }
    active.add(stop);
    req.on('error',stop);
    res.on('error',stop);
    res.once('close',()=>{
      active.delete(stop);
      upstream.destroy();
      stream?.destroy();
    });
    upstream.on('error',()=>reject(502));
    upstream.on('upgrade',(_reply,socket)=>{socket.destroy();reject(502);});
    upstream.on('response',reply=>{
      stream=reply;
      reply.on('error',()=>res.destroy());
      if(res.destroyed)return reply.destroy();
      if(reply.statusCode<200||reply.statusCode>599){
        reply.destroy();
        return reject(502);
      }
      const headers=select(reply.headers,responseFields);
      if(reply.headers.location){
        let dest;
        try{dest=new URL(reply.headers.location,new URL(req.url,robot));}catch{}
        if(!dest||dest.protocol!==robot.protocol||dest.origin!==robot.origin||dest.username||dest.password){
          reply.destroy();
          return reject(502);
        }
        headers.location=site.origin+dest.pathname+dest.search+dest.hash;
      }
      res.writeHead(reply.statusCode,{...headers,...policy});
      reply.pipe(res);
    });
    req.pipe(upstream);
  }
  function upgrade(req,socket,head){
    const h=req.headers,key=h['sec-websocket-key'];
    if(!validPath(req)||req.method!=='GET'||h.upgrade?.toLowerCase()!=='websocket'||
       h['sec-websocket-version']!=='13'||!/^[A-Za-z0-9+/]{22}==$/.test(key)||
       h['transfer-encoding']||Number(h['content-length']||0)!==0)return socket.destroy();
    // Let Node parse the response. Never tunnel an HTTP redirect, error or cookies
    // back to the browser as part of an unchecked raw handshake.
    const headers=select(h,['sec-websocket-protocol']);
    const upstream=send(req,{...headers,connection:'Upgrade',upgrade:'websocket',
      'sec-websocket-key':key,'sec-websocket-version':'13'});
    let peer;
    function stop(){
      active.delete(stop);
      upstream.destroy();
      peer?.destroy();
      socket.destroy();
    }
    active.add(stop);
    socket.on('error',stop);
    socket.once('close',stop);
    socket.once('end',stop);
    upstream.on('error',stop);
    upstream.on('response',reply=>{reply.destroy();stop();});
    upstream.on('upgrade',(reply,remote,first)=>{
      peer=remote;
      remote.on('error',stop);
      remote.once('close',stop);
      remote.once('end',stop);
      const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      const protocol=reply.headers['sec-websocket-protocol'];
      if(socket.destroyed||reply.statusCode!==101||reply.headers.upgrade?.toLowerCase()!=='websocket'||
         reply.headers['sec-websocket-accept']!==accept||reply.headers['sec-websocket-extensions']||
         (protocol&&!headers['sec-websocket-protocol']?.split(',').map(p=>p.trim()).includes(protocol)))return stop();
      remote.setTimeout(0);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'+
        'Sec-WebSocket-Accept: '+accept+'\r\n'+(protocol?'Sec-WebSocket-Protocol: '+protocol+'\r\n':'')+'\r\n');
      if(head.length)remote.write(head);
      if(first.length)socket.write(first);
      socket.pipe(remote).pipe(socket);
    });
    upstream.end();
  }
  return {request,upgrade,disconnect};
}
module.exports={createRobotProxy};
