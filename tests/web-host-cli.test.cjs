'use strict';
const {env}=require('./no-robot.cjs');
const {certificate}=require('./fixtures/remote-tls.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const http=require('node:http'),https=require('node:https'),readline=require('node:readline');
const cli=require.resolve('../tools/host-robot.cjs');
const ip='127.0.0.1';

async function fixture(t){
  const tls=certificate();
  t.after(tls.cleanup);
  let hits=0;
  const robot=http.createServer((_req,res)=>{hits++;res.end('Local test page');});
  robot.listen(0,ip);
  await once(robot,'listening');
  t.after(()=>robot.close());
  const base={origin:'https://127.0.0.1:0',listen:ip,port:'0',
    robot:'http://127.0.0.1:'+robot.address().port,cert:tls.certPath,key:tls.keyPath};
  function run(overrides={}){
    const flags=Object.entries({...base,...overrides}).filter(([,v])=>v!==null).flatMap(([k,v])=>['--'+k,v]);
    const child=spawn(process.execPath,[cli,...flags],{env:env(),stdio:'pipe'});
    const closed=once(child,'close');
    t.after(async()=>{
      if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
      await closed;
    });
    const lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
    let stderr='';
    child.stderr.setEncoding('utf8').on('data',s=>stderr+=s);
    async function line(pattern){
      for(;;){
        const {value,done}=await lines.next();
        assert.ok(!done,'CLI closed before '+pattern+' '+stderr);
        const match=value.match(pattern);
        if(match)return match;
      }
    }
    return {child,closed,line,stderr:()=>stderr};
  }
  return {tls,run,hits:()=>hits};
}

test('CLI refuses invalid local configuration and missing or invalid TLS material',{timeout:15000},async t=>{
  const {run,tls,hits}=await fixture(t);
  for(const [overrides,message] of [
    [{listen:'127.0.0.2'},/only allow loopback/i],
    [{port:'65536'},/listening port/i],
    [{cert:null},/--cert/],
    [{cert:tls.certPath+'.absent'},/ENOENT/],
    [{cert:tls.keyPath},/PEM|certificate|no start line/i]
  ]){
    const app=run(overrides);
    app.child.stdin.end();
    assert.deepEqual(await app.closed,[1,null]);
    assert.match(app.stderr(),message);
  }
  assert.equal(hits(),0);
});

test('CLI requires approval, revokes on Enter and closes the listener on EOF',{timeout:15000},async t=>{
  const {tls,run,hits}=await fixture(t);
  const {child,closed,line,stderr}=run();
  const [,origin]=await line(/Guest page (https:\/\/127\.0\.0\.1:\d+)\/_torque\//);
  assert.ok(Number(new URL(origin).port)>0);
  await line(/Type invite/);
  let cookie;
  function request(path,body){
    const headers={Origin:origin};
    if(cookie)headers.Cookie=cookie;
    const data=body&&JSON.stringify(body);
    if(data){
      headers['Content-Type']='application/json';
      headers['Content-Length']=Buffer.byteLength(data);
    }
    return new Promise((resolve,reject)=>{
      const req=https.request(origin+path,{ca:tls.cert,headers,agent:false,method:data?'POST':'GET'},async res=>{
        let text='';
        try{for await(const chunk of res)text+=chunk;}catch(error){return reject(error);}
        if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];
        resolve({status:res.statusCode,text});
      });
      req.on('error',reject);req.end(data);
    });
  }
  const type=command=>child.stdin.write(command+'\n');
  type('invite');
  const [invite]=await line(/^(?:[a-f\d]{4}-){7}[a-f\d]{4}$/);
  const join=await request('/_torque/join',{code:invite.replaceAll('-','')});
  assert.equal(join.status,202);
  const {state,number}=JSON.parse(join.text);
  assert.equal(state,'waiting');assert.match(number,/^\d{6}$/);
  await line(/Request from 127\.0\.0\.1/);
  type('approve '+(number==='000000'?'000001':'000000'));
  await line(/No matching request/);
  assert.equal((await request('/')).status,303);assert.equal(hits(),0);
  type('approve '+number);
  await line(/Approved for/);
  assert.deepEqual(await request('/'),{status:200,text:'Local test page'});
  type('');
  await line(/Access revoked/);
  assert.equal((await request('/')).status,303);assert.equal(hits(),1);
  child.stdin.end();
  assert.deepEqual(await closed,[0,null]);
  assert.equal(stderr(),'');
  await assert.rejects(request('/_torque/'),{code:'ECONNREFUSED'});
});
