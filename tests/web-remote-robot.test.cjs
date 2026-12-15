'use strict';
require('./no-robot.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),net=require('node:net');
const {once}=require('node:events');
const {createRobotProxy}=require('../src/remote-robot.cjs');

const ip='127.0.0.1',origin='https://control.invalid:8443';
async function listen(t,server){
  const sockets=new Set();
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));s.on('error',()=>{});});
  server.listen(0,ip);
  await once(server,'listening');
  t.after(()=>{for(const s of sockets)s.destroy();server.close();});
  return server.address().port;
}
async function fixture(t,handler){
  const robot=http.createServer(handler),port=await listen(t,robot);
  const target=new URL('http://'+ip+':'+port+'/');
  const proxy=createRobotProxy(target,origin);
  const bridge=http.createServer(proxy.request);
  bridge.on('upgrade',proxy.upgrade);
  const local=await listen(t,bridge);
  t.after(proxy.disconnect);
  function get(path,headers={},body){
    return new Promise((resolve,reject)=>{
      const r=http.request({host:ip,port:local,path,method:body?'POST':'GET',headers,agent:false},async res=>{
        let text='';
        try{for await(const chunk of res)text+=chunk;}catch(e){reject(e);return;}
        resolve({status:res.statusCode,headers:res.headers,text});
      });
      r.on('error',reject);r.end(body);
    });
  }
  return {robot,proxy,get,target,local};
}
const secret={
  host:'visitor.invalid',cookie:'session=private',authorization:'Bearer private',
  'proxy-authorization':'Basic private',forwarded:'for=private','x-forwarded-for':'private',
  origin,referer:origin+'/private','x-custom':'private'
};
test('fixed robot receives only the requested path, payload and allowed headers',async t=>{
  let seen;
  const {get,target}=await fixture(t,async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    seen={url:req.url,method:req.method,body,headers:req.headers};
    res.writeHead(201,{'Set-Cookie':'session=replace','Content-Type':'application/json','Cache-Control':'public',
      'Content-Security-Policy':'default-src *','Access-Control-Allow-Origin':'*','Service-Worker-Allowed':'/',
      'Refresh':'0;url=https://elsewhere.invalid','Link':'<https://elsewhere.invalid>; rel=preload',
      'Connection':'close, ETag','ETag':'private'});
    res.end('{"ok":true}');
  });
  const out=await get('/buttons?test=1',{...secret,connection:'close, accept',accept:'private','content-type':'text/plain'},'value');
  assert.equal(seen.url,'/buttons?test=1');assert.equal(seen.method,'POST');assert.equal(seen.body,'value');
  assert.equal(seen.headers.host,target.host);assert.equal(seen.headers.origin,target.origin);
  assert.equal(seen.headers['content-type'],'text/plain');assert.doesNotMatch(JSON.stringify(seen.headers),/private|visitor/);
  assert.equal(out.status,201);assert.equal(out.text,'{"ok":true}');
  for(const field of ['set-cookie','refresh','link','access-control-allow-origin','service-worker-allowed','etag'])
    assert.equal(out.headers[field],undefined);
  assert.equal(out.headers['cache-control'],'no-store');assert.equal(out.headers['x-frame-options'],'DENY');
  assert.equal(out.headers['x-content-type-options'],'nosniff');assert.equal(out.headers['referrer-policy'],'no-referrer');
  for(const part of ["worker-src 'none'","frame-ancestors 'none'","form-action 'self'","connect-src 'self' wss://control.invalid:8443"])
    assert.ok(out.headers['content-security-policy'].includes(part));
});
test('rejects foreign redirects and worker scripts, rewrites only local redirects without following',async t=>{
  let calls=0;
  const {get,target}=await fixture(t,(req,res)=>{
    calls++;
    const location={'/dir/start':'next?q=test#here','/absolute':target.origin+'/ok','/blob':'blob:'+target.origin+'/file','/away':'//elsewhere.invalid/','/wrong':'http://127.0.0.1:1/'}[req.url];
    res.writeHead(302,{location:location||'/'});res.end();
  });
  assert.equal((await get('/dir/start')).headers.location,origin+'/dir/next?q=test#here');
  assert.equal((await get('/absolute')).headers.location,origin+'/ok');
  for(const path of ['/away','/wrong','/blob']){
    const out=await get(path);assert.equal(out.status,502);assert.equal(out.headers.location,undefined);
  }
  for(const path of ['//elsewhere.invalid/','http://elsewhere.invalid/','/\\elsewhere.invalid/'])
    assert.equal((await get(path)).status,403);
  assert.equal((await get('/sw.js',{'service-worker':'script'})).status,403);
  assert.equal((await get('/sw.js',{'sec-fetch-dest':'serviceworker'})).status,403);
  assert.equal(calls,5);
});
test('disconnect interrupts streaming HTTP and can be reused after fresh approval', {timeout:5000},async t=>{
  let closed;
  const {proxy,get,local,robot}=await fixture(t,(req,res)=>{
    if(req.url!=='/stream')return res.end('back');
    closed=once(res,'close');res.write('open');
  });
  const req=http.get({host:ip,port:local,path:'/stream',agent:false});
  const [res]=await once(req,'response');
  await once(res,'data');
  const clientClosed=once(res,'aborted');
  proxy.disconnect();proxy.disconnect();
  await Promise.all([closed,clientClosed]);
  assert.equal((await get('/')).text,'back');
  await new Promise(resolve=>robot.close(resolve));
  const unavailable=await get('/');assert.equal(unavailable.status,502);
  assert.equal(unavailable.text,'Robot unavailable.');
});
const handshake='GET /socket HTTP/1.1\r\nHost: visitor.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n'+
  'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Protocol: test\r\n'+
  'Cookie: private\r\nAuthorization: private\r\nOrigin: '+origin+'\r\nReferer: '+origin+'/private\r\n\r\n';
test('same-port WebSocket strips credentials, relays buffered frames and closes both ends', {timeout:5000},async t=>{
  const {local,target,robot,proxy}=await fixture(t);
  let seen,closed;
  const frame=Buffer.from([0x81,0x81,1,2,3,4,64]),answer=Buffer.from([0x81,1,65]);
  robot.on('upgrade',(req,socket,head)=>{
    seen=req.headers;
    closed=once(socket,'close');
    socket.write(Buffer.concat([Buffer.from('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'+
      'Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\nSec-WebSocket-Protocol: test\r\nSet-Cookie: private\r\n\r\n'),answer]));
    let bytes=head;
    const echo=data=>{
      bytes=Buffer.concat([bytes,data]);
      if(bytes.length>=frame.length){assert.deepEqual(bytes,frame);socket.write(answer);bytes=Buffer.alloc(0);}
    };
    socket.on('data',echo);echo(Buffer.alloc(0));
    socket.on('end',()=>socket.end());
  });
  const socket=net.connect(local,ip);
  t.after(()=>socket.destroy());
  socket.write(Buffer.concat([Buffer.from(handshake),frame]));
  let bytes=Buffer.alloc(0);
  while(!bytes.subarray(-6).equals(Buffer.concat([answer,answer]))){
    const [data]=await once(socket,'data');bytes=Buffer.concat([bytes,data]);
  }
  assert.match(bytes.toString(),/101 Switching Protocols/);
  assert.match(bytes.toString(),/Sec-WebSocket-Protocol: test/);
  assert.doesNotMatch(bytes.toString(),/private|set-cookie/i);
  assert.equal(seen.host,target.host);assert.equal(seen.origin,target.origin);
  assert.doesNotMatch(JSON.stringify(seen),/private|visitor/);
  const clientClosed=once(socket,'close');
  proxy.disconnect();
  await Promise.all([clientClosed,closed]);
});
test('rejects an upstream WebSocket redirect before exposing any bytes', {timeout:5000},async t=>{
  const {local,robot}=await fixture(t);
  robot.on('upgrade',(_,socket)=>socket.end('HTTP/1.1 302 Found\r\nLocation: https://elsewhere.invalid\r\nContent-Length: 0\r\n\r\n'));
  const socket=net.connect(local,ip);
  t.after(()=>socket.destroy());
  socket.write(handshake);
  let text='';socket.on('data',chunk=>text+=chunk);
  await once(socket,'close');assert.equal(text,'');
});
test('disconnect also stops requests and upgrades that have not received a response',{timeout:5000},async t=>{
  const {local,robot,proxy}=await fixture(t);
  const pending=once(robot,'request'),upgrading=once(robot,'upgrade');
  const req=http.get({host:ip,port:local,path:'/wait',agent:false});
  const failed=once(req,'error');
  const socket=net.connect(local,ip);
  t.after(()=>socket.destroy());
  const closed=once(socket,'close');
  socket.write(handshake);
  const [[,response],[,peer]]=await Promise.all([pending,upgrading]);
  peer.on('end',()=>peer.end());peer.resume();
  const httpClosed=once(response,'close'),upgradeClosed=once(peer,'close');
  proxy.disconnect();
  await Promise.all([failed,closed,httpClosed,upgradeClosed]);
});
