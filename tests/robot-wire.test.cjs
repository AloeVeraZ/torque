'use strict';
require('./no-robot.cjs');
// ui/ftc/robot-wire.js on a fake carrier: a simulated Control Hub over an in-memory link and a scripted web server, so no
// socket, ADB or real robot is ever touched.
const {test}=require('node:test'),assert=require('node:assert/strict');
const W=require('../ui/ftc/robot-wire.js'),{SimController,CONFIG_XML}=require('../tools/ftc-sim.cjs');
const enc=s=>new TextEncoder().encode(s),join=(...a)=>{const out=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let o=0;for(const x of a){out.set(x,o);o+=x.length;}return out;};

function carrier(kind='wifi',{info={deviceName:'1234-RC',revHubNamesAndVersions:[]}}={}){
  // One simulated hub for every link, so what a session saves is there for the next.
  const seen={opened:0,closed:0,http:[]},listeners=new Set(),sim=new SimController({send:bytes=>setImmediate(()=>{for(const fn of [...listeners])fn(bytes);})}).start();
  return {seen,kind,host:kind==='usb'?'usb':'192.168.43.1',stop:()=>sim.stop(),
    http:async(method,path)=>{seen.http.push(method+' '+path);return path==='/js/rcInfo.json'?{status:200,text:JSON.stringify(info)}:{status:404,text:''};},
    robocol:async()=>{seen.opened++;const mine=new Set();let closed=false;
      return {send:bytes=>{if(!closed)setImmediate(()=>sim.receive(bytes));},onPacket(fn){const f=b=>{if(!closed)fn(b);};listeners.add(f);mine.add(f);return()=>{listeners.delete(f);mine.delete(f);};},
        async close(){closed=true;seen.closed++;for(const f of mine)listeners.delete(f);}};}};
}

test('reads, saves and deletes configurations over a carrier, and closes only the link it opened',async t=>{
  const c=carrier();t.after(()=>c.stop());
  const all=await W.readConfigurations(c);
  assert.deepEqual(all.configurations,['competition']);assert.equal(all.files.competition,CONFIG_XML);assert.equal(all.deviceName,'1234-RC');assert.equal(all.host,'192.168.43.1');
  assert.deepEqual(await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{restart:false}),{name:'spare',devices:10,restarted:false});
  await assert.rejects(W.writeConfiguration(c,{name:'Spare',xml:CONFIG_XML},{restart:false}),/already has a configuration named “Spare”/);
  assert.deepEqual(await W.deleteConfiguration(c,'spare'),{name:'spare'});
  const steps=await W.connectionCheck(c);assert.equal(steps[1].ok,true);assert.equal(steps[2].ok,false,'no hubs in rcInfo');
  assert.equal(c.seen.opened,c.seen.closed);
});

test('over USB the configuration read never asks the web server for the robot name',async t=>{
  const c=carrier('usb');t.after(()=>c.stop());
  const all=await W.readConfigurations(c);assert.equal(all.deviceName,undefined);assert.deepEqual(c.seen.http,[]);
});

test('rcInfo is null when the web server fails or answers something else',async()=>{
  assert.equal(await W.rcInfo({http:async()=>{throw Error('gone');}}),null);
  assert.equal(await W.rcInfo({http:async()=>({status:500,text:'{}'})}),null);
  assert.deepEqual(await W.rcHubs({http:async()=>({status:200,text:'{"revHubNamesAndVersions":[{"name":"x"}]}'})}),[{name:'x'}]);
});

test('HTTP over a stream: the desktop request, plain, chunked, and cut-off replies',()=>{
  const req=new TextDecoder().decode(W.httpRequest('POST','/java/file/save?f=/src/A.java','data=é'));
  assert.match(req,/^POST \/java\/file\/save\?f=\/src\/A\.java HTTP\/1\.1\r\n/);assert.match(req,/Connection: close\r\n/);assert.match(req,/User-Agent: Deck Driver Station\r\n/);
  assert.match(req,/Content-Length: 7\r\n\r\ndata=é$/,'the length counts bytes');
  assert.doesNotMatch(new TextDecoder().decode(W.httpRequest('GET','/js/rcInfo.json')),/Content-/);
  assert.deepEqual(W.httpParse(enc('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi')).text,'hi');
  assert.equal(W.httpParse(enc('HTTP/1.0 404 Not Found\r\n\r\nFile Not Found!')).status,404,'no length: to the end of the stream');
  const e=enc('é');assert.equal(W.httpParse(join(enc('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n'),e.subarray(0,1),enc('\r\n1;x=y\r\n'),e.subarray(1),enc('\r\n0\r\n\r\n'))).text,'é','a character split across chunks');
  for(const bad of ['HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhi','HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhel','HTTP/1.1 200 OK\r\nContent-Le','garbage\r\n\r\n'])
    assert.throws(()=>W.httpParse(enc(bad)),e=>e.code==='ECONNRESET'&&/stopped answering part way/.test(e.message),bad);
});

test('Robocol frames: 2-byte length, split across reads, and too big refused',()=>{
  const [packets,rest]=W.unframe(join(W.frame(new Uint8Array([7,8,9])),W.frame(new Uint8Array(300).fill(1)),new Uint8Array([0,2,5])));
  assert.deepEqual(packets.map(p=>p.length),[3,300]);assert.deepEqual([...packets[0]],[7,8,9]);assert.deepEqual([...rest],[0,2,5]);
  assert.throws(()=>W.frame(new Uint8Array(65536)),RangeError);
});
