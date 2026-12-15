'use strict';
// The only network peers are this test's HTTPS lobby and a blank loopback robot.
require('./no-robot.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),https=require('node:https');
const {once}=require('node:events');
const {certificate}=require('./fixtures/remote-tls.cjs');
const {createHost}=require('../src/remote-host.cjs');
const ip='127.0.0.1',prefix='/_torque/';
let tls;
test.before(()=>{tls=certificate();});
test.after(()=>tls?.cleanup());

async function fixture(t){
  let clock=1000;
  const calls=[],sockets=new Set();
  const robot=http.createServer((req,res)=>{
    calls.push({method:req.method,path:req.url,headers:req.headers});
    if(req.url==='/stream')return res.write('open');
    res.end('Test robot');
  });
  robot.on('connection',socket=>{
    sockets.add(socket);
    socket.on('error',()=>{});
    socket.on('close',()=>sockets.delete(socket));
  });
  robot.on('upgrade',(req,socket)=>{
    calls.push({method:'WS',path:req.url,headers:req.headers});
    socket.on('end',()=>socket.end());
    socket.resume();
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'+
      'Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n');
  });
  robot.listen(0,ip);
  await once(robot,'listening');
  t.after(()=>{for(const socket of sockets)socket.destroy();robot.close();});
  const host=createHost({origin:'https://127.0.0.1:0',listen:ip,port:0,
    target:'http://127.0.0.1:'+robot.address().port,cert:tls.cert,key:tls.key,now:()=>clock});
  t.after(host.close);
  const origin=await host.start();
  const options={agent:false,ca:tls.cert};
  function request(path,{method='GET',cookie,body,headers={}}={}){
    const data=body&&JSON.stringify(body);
    const fields={};
    if(cookie)fields.Cookie=cookie;
    if(data){
      fields.Origin=origin;
      fields['Content-Type']='application/json';
      fields['Content-Length']=Buffer.byteLength(data);
    }
    return new Promise((resolve,reject)=>{
      const req=https.request(origin+path,{...options,method,headers:{...fields,...headers}},async res=>{
        let text='';
        try{for await(const chunk of res)text+=chunk;}catch(e){return reject(e);}
        resolve({status:res.statusCode,headers:res.headers,text});
      });
      req.on('error',reject);req.end(data);
    });
  }
  const join=code=>request(prefix+'join',{method:'POST',body:{code}});
  async function pending(){
    const code=host.issue(),reply=await join(code);
    assert.equal(reply.status,202);
    const [token]=reply.headers['set-cookie'];
    assert.match(token,/^__Host-torque=[0-9a-f]{64};/);
    for(const flag of ['Path=/','HttpOnly','Secure','SameSite=Strict'])assert.ok(token.split('; ').includes(flag));
    const {number,state}=JSON.parse(reply.text);
    assert.match(number,/^\d{6}$/);assert.equal(state,'waiting');
    return {code,number,cookie:token.split(';')[0]};
  }
  const state=async cookie=>JSON.parse((await request(prefix+'status',{cookie})).text).state;
  function socket(cookie,headers={},path='/socket'){
    const fields={Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Key':'dGhlIHNhbXBsZSBub25jZQ==',
      'Sec-WebSocket-Version':'13',...headers};
    if(cookie)fields.Cookie=cookie;
    return new Promise((resolve,reject)=>{
      const req=https.request(origin+path,{...options,headers:fields});
      req.on('upgrade',(_,peer)=>{t.after(()=>peer.destroy());peer.resume();resolve(peer);});
      req.on('response',res=>{res.resume();reject(Error('Unexpected HTTP response '+res.statusCode));});
      req.on('error',err=>err.code==='ECONNRESET'?resolve(null):reject(err));
      req.end();
    });
  }
  const stream=cookie=>once(https.get(origin+'/stream',{...options,headers:{Cookie:cookie}}),'response').then(([res])=>res);
  return {host,origin,calls,request,join,pending,state,socket,stream,advance:ms=>{clock+=ms;}};
}

test('the public lobby exposes its assets without exposing the local Torque site or robot',async t=>{
  const {request,calls,origin}=await fixture(t);
  const lobby=await request(prefix);
  assert.equal(lobby.status,200);
  assert.equal(lobby.headers['cache-control'],'no-store');
  assert.equal(lobby.headers['x-frame-options'],'DENY');
  assert.match(lobby.headers['content-security-policy'],/worker-src 'none'/);
  assert.equal((await request(prefix+'join.js')).status,200);
  assert.equal((await request('/')).headers.location,prefix);
  for(const path of ['/torque/index.html','/start.cjs','/local-manifest.json','/Torque-Local.zip','/controls'])
    assert.equal((await request(path)).status,401);
  for(const name of ['start.cjs','Torque-Local.zip','local-manifest.json','approve','revoke'])
    assert.equal((await request(prefix+name)).status,404);
  assert.equal((await request(prefix,{headers:{Host:'127.0.0.1:1'}})).status,403);
  assert.equal((await request(prefix+'join')).status,404);
  assert.equal((await request(prefix+'join',{method:'POST'})).status,403);
  assert.equal((await request(prefix+'join',{method:'POST',headers:{Origin:origin}})).status,400);
  assert.equal((await request(prefix+'join',{method:'POST',body:{code:'0'.repeat(513)}})).status,400);
  assert.deepEqual(calls,[]);
});

test('only the approved visitor and same-origin requests reach the robot',async t=>{
  const {host,request,pending,state,calls,origin}=await fixture(t);
  const {cookie,number,code}=await pending();
  assert.equal(await state(cookie),'waiting');
  assert.equal((await request('/controls',{cookie})).status,401);
  assert.equal((await request(prefix+'approve',{method:'POST',cookie,body:{number}})).status,404);
  assert.throws(()=>host.issue());
  assert.ok(host.approve(number));
  assert.equal(await state(cookie),'active');
  for(const token of [undefined,code,'__Host-torque='+code,cookie+'; '+cookie])
    assert.equal((await request('/controls',{cookie:token})).status,401);
  for(const headers of [{Host:'127.0.0.1:1'},{Origin:'https://other.invalid'},{'Sec-Fetch-Site':'cross-site'},
    {'Sec-Fetch-Site':'same-site'},{'Service-Worker':'script'}])
    assert.equal((await request('/controls',{cookie,headers})).status,403);
  const outside={'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate'};
  assert.equal((await request('/',{cookie,headers:outside})).headers.location,prefix);
  assert.equal((await request(prefix,{cookie,headers:outside})).status,200);
  assert.equal((await request('/controls',{method:'POST',cookie})).status,403);
  assert.equal((await request('/controls',{method:'POST',cookie,headers:{Origin:origin,'Sec-Fetch-Site':'cross-site'}})).status,403);
  assert.equal((await request(prefix+'start.cjs',{cookie})).status,404);
  assert.deepEqual(calls,[]);
  assert.equal((await request('/',{cookie})).text,'Test robot');
  assert.equal((await request('/controls',{cookie,method:'POST',body:{test:true}})).text,'Test robot');
  assert.deepEqual(calls.map(c=>c.method),['GET','POST']);
  assert.ok(calls.every(c=>!c.headers.cookie));
  const leave=await request(prefix+'leave',{method:'POST',cookie,body:{}});
  assert.equal(leave.status,200);
  assert.match(leave.headers['set-cookie'][0],/Max-Age=0/);
  assert.equal(await state(cookie),'expired');
  assert.equal((await request('/controls',{cookie})).status,401);
});

test('invites are single-use and each phase expires on the host clock',async t=>{
  const {host,join,pending,state,advance}=await fixture(t);
  const expired=host.issue();
  advance(120000);assert.equal((await join(expired)).status,401);
  const waiting=await pending();
  assert.equal((await join(waiting.code)).status,409);
  advance(120000);
  assert.equal(host.approve(waiting.number),false);
  assert.equal(await state(waiting.cookie),'expired');
  assert.equal((await join(waiting.code)).status,401);
  const active=await pending();
  assert.ok(host.approve(active.number));assert.equal(host.approve(active.number),false);
  advance(299999);assert.equal(await state(active.cookie),'active');
  advance(1);assert.equal(await state(active.cookie),'expired');
  assert.equal((await join(active.code)).status,401);
});

test('failed joins are throttled until the next minute',async t=>{
  const {host,join,advance}=await fixture(t);
  const code=host.issue();
  for(let i=0;i<10;i++)assert.equal((await join('wrong')).status,401);
  assert.equal((await join(code)).status,429);
  advance(60000);assert.equal((await join(code)).status,202);
});

test('WebSocket upgrades require approval, the session cookie, host and exact origin',{timeout:10000},async t=>{
  const {host,origin,pending,socket,calls}=await fixture(t);
  const headers={Origin:origin};
  assert.equal(await socket(null,headers),null);
  const {cookie,number}=await pending();
  assert.equal(await socket(cookie,headers),null);
  assert.ok(host.approve(number));
  for(const fields of [{},{Origin:'https://other.invalid'},{Origin:origin,Host:'127.0.0.1:1'},
    {Origin:origin,'Sec-Fetch-Site':'cross-site'}])assert.equal(await socket(cookie,fields),null);
  assert.equal(await socket(null,headers),null);
  assert.equal(await socket(cookie,headers,prefix+'join'),null);
  assert.deepEqual(calls,[]);
  const peer=await socket(cookie,headers);
  assert.ok(peer);assert.equal(calls.length,1);
  assert.equal(calls[0].headers.cookie,undefined);
  const ended=once(peer,'close');
  host.revoke();
  await ended;
  assert.equal(await socket(cookie,headers),null);
  assert.equal(calls.length,1);
});

test('host clock expires a live HTTP response and WebSocket without any new request',{timeout:10000},async t=>{
  const {host,origin,pending,socket,stream,advance}=await fixture(t);
  const {cookie,number}=await pending();
  assert.ok(host.approve(number));
  const peer=await socket(cookie,{Origin:origin});
  const response=await stream(cookie);
  await once(response,'data');
  const ended=Promise.all([once(response,'aborted'),once(peer,'close')]);
  advance(300000);
  await ended;
  assert.equal(response.complete,false);
});
