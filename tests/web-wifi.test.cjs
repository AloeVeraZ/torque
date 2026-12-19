'use strict';
require('./no-robot.cjs');
// No network: globalThis.fetch is a fake that answers from the routes below; nothing leaves this process.
const test=require('node:test'),assert=require('node:assert/strict');
const load=()=>import('../web/wifi.js').then(m=>m.TorqueWifi);
const frame=p=>Uint8Array.from([p.length>>8,p.length&255,...p]);
const reply=(status,body='')=>({ok:status>=200&&status<300,status,text:async()=>String(body),json:async()=>JSON.parse(String(body)),arrayBuffer:async()=>(body instanceof Uint8Array?body:new Uint8Array()).buffer});
function fake(route){const calls=[];globalThis.fetch=async(url,init={})=>{calls.push({url,init});assert.equal(init.targetAddressSpace,'local');return route(new URL(url),init);};return calls;}

test('ping tells the helper, a robot without it, and nothing apart',async()=>{
  const W=await load();
  fake(u=>{assert.equal(u.host,'192.168.43.1:8080');return reply(200,'{"torque":1}');});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:true,version:1});
  // TorqueLinkProbe answers the same route with torque:0: the robot is there, the link is not.
  fake(()=>reply(200,'{"torque":0}'));
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false,version:0});
  fake(()=>reply(200,'{"torque":3}'));
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:true,version:3});
  fake(()=>reply(200,'ok'));
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false,version:0});
  const calls=fake((u,init)=>{if(u.pathname==='/torque/ping')throw new TypeError('CORS');assert.equal(init.mode,'no-cors');return reply(0);});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false,version:0});
  assert.deepEqual(calls.map(c=>new URL(c.url).pathname),['/torque/ping','/js/rcInfo.json']);
  fake(()=>{throw new TypeError('Failed to fetch');});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:false,helper:false,version:0});
  await assert.rejects(W.ping('evil.com/x?'),/Enter the robot address/);
});

test('http goes through /torque/rc as a simple request',async()=>{
  const W=await load(),c=W.open('192.168.43.1');
  assert.equal(c.kind,'wifi');assert.equal(c.id,'wifi:192.168.43.1');
  const calls=fake(()=>reply(200,'{"a":1}'));
  assert.deepEqual(await c.http('GET','/js/rcInfo.json'),{status:200,text:'{"a":1}'});
  await c.http('POST','/java/file/save?f=/src/A.java','data=x%20y');
  const u=new URL(calls[1].url);
  assert.equal(u.pathname,'/torque/rc');assert.equal(u.searchParams.get('path'),'/java/file/save?f=/src/A.java');
  assert.equal(calls[1].init.method,'POST');assert.equal(calls[1].init.body,'data=x%20y');
  assert.deepEqual(calls[1].init.headers,{'Content-Type':'application/x-www-form-urlencoded'});
  assert.equal(calls[0].init.headers,undefined);
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.http('GET','/hardware'),/could not reach the robot at 192.168.43.1/);
});

test('Robocol long-polls framed packets both ways and stops on close',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),bodies=[];let polls=0,ids=new Set();
  fake(async(u,init)=>{
    assert.equal(u.pathname,'/torque/robocol');assert.equal(init.method,'POST');assert.equal(init.headers,undefined);
    ids.add(u.searchParams.get('s'));bodies.push([...init.body]);const n=++polls;
    await new Promise(r=>setTimeout(r,5));
    if(init.signal.aborted)throw Object.assign(Error('aborted'),{name:'AbortError'});
    return reply(200,n===2?Uint8Array.from([...frame([1,2]),...frame([3])]):new Uint8Array());
  });
  const link=await c.robocol(),got=[];
  const off=link.onPacket(p=>got.push([...p]));
  link.send(Uint8Array.from([9,8,7]));link.send(Uint8Array.from([6]));
  await new Promise(r=>setTimeout(r,40));
  assert.deepEqual(got,[[1,2],[3]]);
  assert.equal(ids.size,1);
  assert.deepEqual(bodies.flat(),[...frame([9,8,7]),...frame([6])],"each send goes out once, framed, in order");
  off();await link.close();const after=polls;
  await new Promise(r=>setTimeout(r,30));
  assert.ok(polls<=after+1,'no polls after close');
  link.send(Uint8Array.from([1]));
  let ended=0;link.onClose(()=>ended++);assert.equal(ended,1,'onClose runs at once on a closed link');
  // The helper holds one station and refuses a new name for 3 s: the next action's session must come back as the same one.
  const again=await W.open('192.168.43.1').robocol();await again.close();
  assert.equal(ids.size,1,'one station name for this robot across sessions');
});

test('Robocol says when the helper is missing or taken',async()=>{
  const W=await load(),c=W.open('192.168.43.1');
  fake(()=>reply(404));
  await assert.rejects(c.robocol(),/Wi-Fi link isn't on this robot yet\. Plug the Control Hub in with USB-C once, and Torque puts the link on it by itself/);
  fake(()=>reply(409));
  await assert.rejects(c.robocol(),/Another Driver Station/);
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.robocol(),/could not reach the robot/);
});

test('a blocked fetch says the browser is blocking only when its local network permission is denied',async t=>{
  const W=await load(),c=W.open('192.168.43.1'),had=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  t.after(()=>had?Object.defineProperty(globalThis,'navigator',had):delete globalThis.navigator);
  let state='denied',asked=[];
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{permissions:{query:async d=>{asked.push(d.name);return {state};}}}});
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.http('GET','/hardware'),/^Error: Your browser is blocking Torque from devices on this network\. Allow it in the site settings/);
  await assert.rejects(c.robocol(),/Your browser is blocking Torque/);
  assert.deepEqual(asked,['local-network-access','local-network-access']);
  state='prompt';
  await assert.rejects(c.robocol(),/Join the robot's Wi-Fi, and allow Torque to find devices on this network if your browser asks/);
  globalThis.navigator.permissions.query=async()=>{throw new TypeError('not a permission name');};
  await assert.rejects(c.http('GET','/hardware'),/could not reach the robot at 192\.168\.43\.1/);
});

test('Robocol runs onClose once when its polls give up',async()=>{
  const W=await load(),c=W.open('192.168.43.1');let n=0;
  fake(()=>++n===1?reply(200,new Uint8Array()):reply(500));
  const link=await c.robocol();let ended=0;link.onClose(()=>ended++);
  await new Promise(r=>setTimeout(r,400));
  assert.equal(ended,1);await link.close();assert.equal(ended,1,'and not again on close');
});

const wait=ms=>new Promise(r=>setTimeout(r,ms));
test('Torque Debug long-polls its bytes, writes at once in order, and closes on 410',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),bodies=[],ids=new Set();let polls=0,inFlight=0,most=0,writing=0,mostWrites=0,gone=false;const starts=[];
  fake(async(u,init)=>{
    assert.equal(u.pathname,'/torque/debug');assert.equal(init.method,'POST');ids.add(u.searchParams.get('s')+' '+u.searchParams.get('c'));
    if(init.body.length){writing++;mostWrites=Math.max(mostWrites,writing);bodies.push(new TextDecoder().decode(init.body));await wait(20);writing--;return reply(200,new Uint8Array());}
    if(gone)return reply(410,'Torque Debug ended.');
    const n=++polls;starts.push(Date.now());inFlight++;most=Math.max(most,inFlight);
    // The first poll carries the manifest; later polls are held open as the helper holds them.
    await wait(n===1?1:60);inFlight--;
    if(init.signal.aborted)throw Object.assign(Error('aborted'),{name:'AbortError'});
    return reply(200,n===1?new TextEncoder().encode('{"manifest":1}\n'):n===3?new TextEncoder().encode('{"t":1}\n'):new Uint8Array());
  });
  await assert.rejects(c.tcp(8080),/only reach Torque Debug/);
  const link=await c.tcp(20886),got=[];let ended=0;
  link.onData(b=>got.push(new TextDecoder().decode(b)));link.onClose(()=>ended++);
  assert.deepEqual(got,['{"manifest":1}\n'],'bytes that came with the opening answer reach the first listener');
  await wait(10);const at=Date.now();
  assert.equal(await link.write(new TextEncoder().encode('P\n')),true);
  link.write(new TextEncoder().encode('A 1\n'));link.write(new TextEncoder().encode('P\n'));
  await wait(5);assert.ok(bodies.length>=1&&Date.now()-at<40,'a write goes out without waiting for the held poll');
  await wait(200);
  assert.deepEqual(bodies,['P\n','A 1\nP\n'],'one write at a time; what waited goes together, in order');
  assert.equal(mostWrites,1);assert.equal(most,1,'one poll at a time');
  assert.ok(starts.slice(1).every((t,i)=>t-starts[i]>=38),'polls start at least 40 ms apart');
  assert.ok(got.includes('{"t":1}\n'));assert.equal(ids.size,1,'every request of one link carries the same station and connection number');
  gone=true;await wait(150);
  assert.equal(ended,1,'410 closes the link and onClose runs once');
  assert.equal(await link.write(new TextEncoder().encode('P\n')),false,'a closed link takes no writes');
  await link.close();assert.equal(ended,1);
});

test('Torque Debug says why it could not open, and gives up after three failures',async()=>{
  const W=await load(),c=W.open('192.168.43.1');
  fake(()=>reply(503,'Torque Debug is not running on this robot.'));
  await assert.rejects(c.tcp(20886),e=>e.code==='refused'&&e.message==='Torque Debug is not running on this robot.');
  fake(()=>reply(409,"Another Torque is reading this robot's Torque Debug. Close it there, then try again."));
  await assert.rejects(c.tcp(20886),/^Error: Another Torque is reading this robot's Torque Debug/);
  const old=/^Error: Torque's Wi-Fi link on this robot is older than this website\. Plug the Control Hub in with USB-C once, and Torque updates it by itself\.$/;
  fake(()=>reply(404));
  await assert.rejects(c.tcp(20886),e=>e.code==='old-link'&&old.test(String(e)));
  fake(u=>u.pathname==='/torque/ping'?reply(200,'{"torque":2}'):reply(400,'Too long.'));
  await assert.rejects(c.tcp(20886),e=>e.code==='old-link');
  fake(u=>u.pathname==='/torque/ping'?reply(200,'{"torque":3}'):reply(400,'Too long.'));
  await assert.rejects(c.tcp(20886),e=>!e.code&&/could not reach the robot/.test(e.message));
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.tcp(20886),/could not reach the robot at 192\.168\.43\.1/);
  // A v2 helper's RC answers the unknown route without CORS: the browser throws, and ping tells it apart.
  fake(u=>{if(u.pathname==='/torque/ping')return reply(200,'{"torque":2}');throw new TypeError('Failed to fetch');});
  await assert.rejects(c.tcp(20886),e=>e.code==='old-link');
  let n=0;fake(()=>++n===1?reply(200,new Uint8Array()):reply(500));
  const link=await c.tcp(20886);let ended=0;link.onClose(()=>ended++);
  await wait(300);assert.equal(ended,1,'three failed requests in a row close it');assert.equal(n,4);
});

test('each Torque Debug link is a new, higher connection number',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),seen=[];
  fake(u=>{seen.push([u.searchParams.get('s'),Number(u.searchParams.get('c'))]);return reply(200,new Uint8Array());});
  const one=await c.tcp(20886);await wait(100);await one.write(Uint8Array.from([80,10]));await wait(30);await one.close();
  const mine=new Set(seen.map(x=>x.join(' ')));assert.equal(mine.size,1,'polls and writes of one link share its number');
  const before=seen.length,two=await W.open('192.168.43.1').tcp(20886);await two.close();
  assert.equal(seen[before][0],seen[0][0],'the same station');assert.ok(seen[before][1]>seen[0][1],'a higher number');
});

test('a browser that cannot reach a robot over Wi-Fi from a website says so',async t=>{
  const W=await load(),had=Object.getOwnPropertyDescriptor(globalThis,'navigator'),loc=Object.getOwnPropertyDescriptor(globalThis,'location');
  t.after(()=>{had?Object.defineProperty(globalThis,'navigator',had):delete globalThis.navigator;loc?Object.defineProperty(globalThis,'location',loc):delete globalThis.location;});
  const sentence='This browser can’t reach a robot over Wi-Fi from a website. Open Torque in the latest Chrome, Edge or Opera on a computer, or in Chrome on Android.';
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{permissions:{query:async()=>{throw new TypeError('not a permission name');}}}});
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'http:'}});
  assert.equal(await W.cannot(),'','the local copy over http always can');
  Object.defineProperty(globalThis,'location',{configurable:true,value:{protocol:'https:'}});
  assert.equal(await W.cannot(),sentence);
  const c=W.open('192.168.43.1');fake(()=>{throw new TypeError('Failed to fetch');});
  for(const go of [()=>c.http('GET','/hardware'),()=>c.robocol(),()=>c.tcp(20886)])await assert.rejects(go(),e=>e.message===sentence);
});

// A fresh copy of the module: its station names and the per-protocol answer start again, as on a page reload.
let copies=0;const fresh=()=>import('../web/wifi.js?copy='+(++copies)).then(m=>m.TorqueWifi);
const setGlobal=(t,name,value)=>{const had=Object.getOwnPropertyDescriptor(globalThis,name);t.after(()=>had?Object.defineProperty(globalThis,name,had):delete globalThis[name]);Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});};

test('cannot asks each name of the local network permission, and names iPhone and iPad',async t=>{
  setGlobal(t,'location',{protocol:'https:'});const asked=[];
  setGlobal(t,'navigator',{permissions:{query:async d=>{asked.push(d.name);if(d.name==='local-network-access')throw new TypeError('not a permission name');return {state:'prompt'};}}});
  assert.equal(await (await fresh()).cannot(),'','an older name that answers is enough');assert.deepEqual(asked,['local-network-access','local-network']);
  setGlobal(t,'navigator',{userAgent:'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',permissions:{query:async()=>{throw new TypeError('no');}}});
  assert.equal(await (await fresh()).cannot(),'iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.');
  setGlobal(t,'navigator',{platform:'MacIntel',maxTouchPoints:5,permissions:{query:async()=>{throw new TypeError('no');}}});
  assert.match(await (await fresh()).cannot(),/^iPhone and iPad/,'an iPad that says it is a Mac');
});

test('a network error is marked lost',async()=>{
  const W=await load(),c=W.open('192.168.43.1');fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.http('GET','/hardware'),e=>e.code==='lost');
});

test('a timeout gives the same help as a robot that did not answer, marked as a timeout',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),late=()=>{throw Object.assign(Error('timed out'),{name:'TimeoutError'});};
  fake(late);
  await assert.rejects(c.http('GET','/hardware'),e=>e.code==='timeout'&&/^Torque could not reach the robot at 192\.168\.43\.1\. Join the robot's Wi-Fi/.test(e.message));
  await assert.rejects(c.robocol(),/could not reach the robot at 192\.168\.43\.1/);
  await assert.rejects(c.tcp(20886),/could not reach the robot at 192\.168\.43\.1/);
});

test('Robocol posts with keepalive, so a STOP written as the tab closes still leaves',async()=>{
  const W=await load(),calls=fake(async()=>{await wait(5);return reply(200,new Uint8Array());});
  const link=await W.open('192.168.43.1').robocol();link.send(Uint8Array.from([1]));await wait(20);await link.close();
  assert.ok(calls.length>=2&&calls.every(x=>x.init.keepalive===true));
});

test('the station name survives a reload of the tab, and works without sessionStorage',async t=>{
  const kept=new Map();setGlobal(t,'sessionStorage',{getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v)});
  const names=async()=>{const seen=[];fake(async u=>{await wait(1);seen.push(u.searchParams.get('s')+' '+(u.searchParams.get('c')??''));return reply(200,new Uint8Array());});
    const W=await fresh(),c=W.open('192.168.43.1');await (await c.robocol()).close();await (await c.tcp(20886)).close();return seen;};
  const one=await names(),two=await names();
  assert.equal(one[0].split(' ')[0],two[0].split(' ')[0],'the same station after a reload');
  assert.ok(Number(two.at(-1).split(' ')[1])>Number(one.at(-1).split(' ')[1]),'and a higher Torque Debug connection number, which the helper takes');
  assert.equal(kept.size,1);
  setGlobal(t,'sessionStorage',{getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}});
  const three=await names();assert.ok(three[0].split(' ')[0]&&three[0].split(' ')[0]!=='null','a name of its own in memory');
});

test('without USB in this browser the link advice names a browser that has it',async t=>{
  const W=await load();
  setGlobal(t,'TorqueUsb',{supported:false});
  assert.equal(W.missing(),"Torque's Wi-Fi link isn't on this robot yet. Plug the Control Hub in with USB-C once in Torque in Chrome, Edge or Opera on a computer, and Torque puts the link on it by itself.");
  globalThis.TorqueUsb={supported:true};
  assert.equal(W.missing(),"Torque's Wi-Fi link isn't on this robot yet. Plug the Control Hub in with USB-C once, and Torque puts the link on it by itself.");
});

test('Torque Debug ends the link on the first failed write, and never posts more than the helper takes',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),sizes=[];let failWrites=false;
  fake(async(u,init)=>{if(init.body.length){sizes.push(init.body.length);if(failWrites)return reply(500);return reply(200,new Uint8Array());}await wait(30);return reply(200,new Uint8Array());});
  const link=await c.tcp(20886);let ended=0;link.onClose(()=>ended++);
  link.write(new Uint8Array(3000));link.write(new Uint8Array(3000));link.write(new Uint8Array(3000));await wait(60);
  assert.ok(sizes.every(n=>n<=4096),'every body fits the helper: '+sizes);assert.equal(sizes.reduce((a,b)=>a+b,0),9000,'and all of it went, in order');
  failWrites=true;await link.write(Uint8Array.from([88,10]));await wait(30);
  assert.equal(ended,1,'one failed write closes the link, so the page stops the robot');
  assert.equal(await link.write(Uint8Array.from([80,10])),false);
});
