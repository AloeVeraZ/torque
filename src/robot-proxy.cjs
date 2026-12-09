'use strict';
// A streaming, single-target loopback bridge. The robot serves every byte of UI.
// Loopback is a secure context for Chromium's Gamepad API even for HTTP robots.
const http=require('node:http'),https=require('node:https'),net=require('node:net'),tls=require('node:tls');
const {normalizeUrl}=require('./library.cjs');
const HOP=new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade']);
const listen=(server,port)=>new Promise((ok,fail)=>{const bad=e=>{server.off('listening',good);fail(e);},good=()=>{server.off('error',bad);ok();};server.once('error',bad);server.once('listening',good);server.listen(port,'127.0.0.1');});
class RobotProxy {
  // wsPort: the robot's WebSocket port, for pages that open theirs one port above the page's own, as an FTC Robot Controller's
  // do (8080 and 8081). The bridge then holds two ports in a row, P for the pages and P+1 for their WebSocket.
  constructor(url,{wsPort=0}={}){this.target=new URL(normalizeUrl(url));this.wsPort=wsPort;this.sockets=new Set();this.upstreams=new Set();this.server=http.createServer((req,res)=>this.forward(req,res));
    const track=s=>{this.sockets.add(s);s.on('close',()=>this.sockets.delete(s));};this.server.on('connection',track);this.server.on('upgrade',(req,s,head)=>this.upgrade(req,s,head));
    if(wsPort){this.ws=http.createServer((_q,res)=>{res.writeHead(426);res.end();});this.ws.on('connection',track);this.ws.on('upgrade',(req,s,head)=>this.upgrade(req,s,head,wsPort));}
  }
  async start(){
    for(let tries=0;;tries++){await listen(this.server,0);const port=this.server.address().port;if(!this.ws)break;
      try{await listen(this.ws,port+1);break;}catch(e){await new Promise(r=>this.server.close(r));if(tries>=20)throw e;}}
    this.origin=`http://127.0.0.1:${this.server.address().port}`;return this.origin+this.target.pathname+this.target.search+this.target.hash;}
  headers(input,port){const headers={};for(const [k,v]of Object.entries(input)){if(!HOP.has(k.toLowerCase()))headers[k]=v;}headers.host=port?`${this.target.hostname}:${port}`:this.target.host;
    if(headers.origin===this.origin)headers.origin=this.target.origin;
    if(headers.referer?.startsWith(this.origin+'/'))headers.referer=this.target.origin+headers.referer.slice(this.origin.length);
    return headers;
  }
  allowed(req,port){return req.headers.host===(port?`127.0.0.1:${this.server.address().port+1}`:this.origin.slice(7))&&(!req.headers.origin||req.headers.origin===this.origin)&&req.url.startsWith('/')&&!req.url.startsWith('//');}
  forward(req,res){
    if(!this.allowed(req)){res.writeHead(403);res.end('Robot bridge rejected this request.');return;}
    const client=this.target.protocol==='https:'?https:http;
    const upstream=client.request({protocol:this.target.protocol,hostname:this.target.hostname,port:this.target.port||undefined,path:req.url,method:req.method,headers:this.headers(req.headers)},reply=>{
      const headers={};for(const [k,v]of Object.entries(reply.headers))if(!HOP.has(k.toLowerCase()))headers[k]=v;
      if(headers.location){try{const u=new URL(headers.location,this.target);if(u.origin===this.target.origin)headers.location=this.origin+u.pathname+u.search+u.hash;}catch{}}
      if(headers['set-cookie'])headers['set-cookie']=headers['set-cookie'].map(c=>c.replace(/;\s*Domain=[^;]+/ig,''));
      res.writeHead(reply.statusCode,headers);reply.pipe(res);
    });
    this.upstreams.add(upstream);upstream.on('close',()=>this.upstreams.delete(upstream));
    upstream.setTimeout(15000,()=>upstream.destroy(Error('Robot did not respond.')));
    upstream.on('error',e=>{if(!res.headersSent)res.writeHead(502,{'Content-Type':'text/plain'});res.end(`Robot connection failed: ${e.message}`);});
    res.on('close',()=>upstream.destroy());req.pipe(upstream);
  }
  upgrade(req,socket,head,wsPort=0){
    if(!this.allowed(req,wsPort)){socket.destroy();return;}
    const secure=this.target.protocol==='https:',port=wsPort||Number(this.target.port||(secure?443:80));
    const upstream=secure?tls.connect({host:this.target.hostname,port,servername:this.target.hostname}):net.connect({host:this.target.hostname,port});
    this.sockets.add(upstream);upstream.on('close',()=>this.sockets.delete(upstream));
    upstream.once(secure?'secureConnect':'connect',()=>{
      const headers={...this.headers(req.headers,wsPort),connection:'Upgrade',upgrade:req.headers.upgrade||'websocket'};
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headers).map(([k,v])=>`${k}: ${v}`).join('\r\n')}\r\n\r\n`);if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy());
  }
  async close(){for(const u of this.upstreams)u.destroy();for(const s of this.sockets)s.destroy();
    await Promise.all([this.server,this.ws].filter(s=>s?.listening).map(s=>new Promise(r=>s.close(r))));}
}
module.exports={RobotProxy};
