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
  // Something else answers the same route with torque:0: the robot is there, the link is not.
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
test('ping never says the link is missing because the first answer came too late (Allow pressed a moment after Chrome asked)',async()=>{
  const W=await load(),late=()=>Object.assign(Error('signal timed out'),{name:'TimeoutError'});let n=0;
  fake(u=>{if(u.pathname!=='/torque/ping')return reply(0);if(n++)return reply(200,'{"torque":5}');throw late();});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:true,version:5},'asked once more');
  fake(u=>{if(u.pathname!=='/torque/ping')return reply(0);throw late();});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:false,helper:false,version:0},'late twice is no answer, not a missing link');
});

// Chrome blocks a fetch whose named address space doesn't match: this computer is 'loopback', a hub on the network 'local'.
test('a link older than this website says to plug in once, since only the cable updates it',async()=>{
  const {LINK_VERSION,TorqueWifi:W}=await import('../web/wifi.js');
  assert.equal(LINK_VERSION,Number(/\{\\"torque\\":(\d+)\}/.exec(require('node:fs').readFileSync(require.resolve('../src/onbot/TorqueLink.java'),'utf8'))[1]),'the version TorqueLink.java answers');
  assert.equal(W.outdated(),"Torque's Wi-Fi link on this robot is older than this website, and it can lose the robot during a long tuning. To update it, plug the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on.");
});
test('a robot on this computer is asked as loopback, one on the network as local',async()=>{
  const W=await load(),spaces={};
  globalThis.fetch=async(url,init={})=>{spaces[new URL(url).hostname]=init.targetAddressSpace;return reply(200,'{"torque":1}');};
  for(const host of ['127.0.0.1','localhost','192.168.43.1','10.0.0.5'])await W.ping(host);
  assert.deepEqual(spaces,{'127.0.0.1':'loopback','localhost':'loopback','192.168.43.1':'local','10.0.0.5':'local'});
  await W.open('127.0.0.1').http('GET','/js/rcInfo.json');
  assert.equal(spaces['127.0.0.1'],'loopback');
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
  await assert.rejects(c.robocol(),/Wi-Fi link isn't on this robot yet\. Plug the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on\./);
  fake(()=>reply(409));
  await assert.rejects(c.robocol(),e=>e.code==='held'&&/Another Driver Station/.test(e.message));
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.robocol(),e=>e.code==='lost'&&/could not reach the robot/.test(e.message));
});
test('a robot at an address a router gave it is not said to have its own Wi-Fi to join, and may have moved',async()=>{
  const W=await load();fake(()=>{throw new TypeError('Failed to fetch');});
  const said=await W.open('10.0.0.60').robocol().catch(e=>e.message);
  assert.match(said,/^Torque could not reach the robot at 10\.0\.0\.60\. .*same Wi-Fi.*allow Torque to find devices.*new address.*Setup → Connect → Set up Hub Wi-Fi/);assert.doesNotMatch(said,/join the robot/i);
  assert.equal(await W.lost('10.0.0.60'),said);assert.equal(await W.blocked(),'');
});
test('Robocol cut off by a robot that went away never passes on the browser’s own error words',async()=>{
  const W=await load();let n=0;
  fake(()=>{if(++n===1)return reply(200,new Uint8Array());throw Object.assign(Error('signal timed out'),{name:'TimeoutError'});});
  const link=await W.open('192.168.43.1').robocol();
  assert.equal(await new Promise(r=>link.onClose(r)),undefined,'ui/ftc/robot-wire.js then says its own sentence');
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
  await assert.rejects(c.robocol(),/join the robot's Wi-Fi, and allow Torque to find devices on this network if your browser asks/);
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
  const W=await load(),c=W.open('192.168.43.1'),bodies=[],beside=[],ids=new Set();let polls=0,inFlight=0,most=0,writing=0,mostWrites=0,gone=false;const starts=[];
  fake(async(u,init)=>{
    assert.equal(u.pathname,'/torque/debug');assert.equal(init.method,'POST');ids.add(u.searchParams.get('s')+' '+u.searchParams.get('c'));
    // A poll beside a write carries a heartbeat (version 3): it is still a poll, not a write. This test never writes a lone P,
    // so a lone P is always that poll, even one landing between two writes.
    const text=new TextDecoder().decode(init.body);if(text==='P\n'){beside.push(text);return reply(200,new Uint8Array());}
    if(init.body.length){writing++;mostWrites=Math.max(mostWrites,writing);bodies.push(text);await wait(20);writing--;return reply(200,new Uint8Array());}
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
  assert.equal(await link.write(new TextEncoder().encode('U 1\n')),true);
  link.write(new TextEncoder().encode('A 1\n'));link.write(new TextEncoder().encode('P\n'));
  await wait(5);assert.ok(bodies.length>=1&&Date.now()-at<40,'a write goes out without waiting for the held poll');
  await wait(200);
  assert.deepEqual(bodies,['U 1\n','A 1\nP\n'],'one write at a time; what waited goes together, in order');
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
  const old=/^Error: Torque's Wi-Fi link on this robot is older than this website\. Plug the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on\.$/;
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
  // A failed poll is tried again after 150, 300 and 600 ms (inside the helper's 3 s hold); the fourth failure in a row closes it.
  let n=0;fake(u=>u.pathname==='/torque/ping'?reply(200,'{"torque":5}'):++n===1?reply(200,new Uint8Array()):reply(500));
  const link=await c.tcp(20886);let ended=0;link.onClose(()=>ended++);
  await wait(700);assert.equal(ended,0,'a short drop does not end the link');
  await wait(900);assert.equal(ended,1,'four failed requests in a row close it');assert.equal(n,5);
});

test('each Torque Debug link is a new, higher connection number',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),seen=[];
  fake(u=>{if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');seen.push([u.searchParams.get('s'),Number(u.searchParams.get('c'))]);return reply(200,new Uint8Array());});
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
  await assert.rejects(c.http('GET','/hardware'),e=>e.code==='timeout'&&/^Torque could not reach the robot at 192\.168\.43\.1\. Check that the robot is switched on, join the robot's Wi-Fi/.test(e.message));
  await assert.rejects(c.robocol(),/could not reach the robot at 192\.168\.43\.1/);
  await assert.rejects(c.tcp(20886),/could not reach the robot at 192\.168\.43\.1/);
});

// Every post after the first hangs until aborted: one poll, then a send, stay out, as on a slow robot.
const hanging=()=>{let n=0;return fake((u,init)=>n++===0?reply(200,new Uint8Array()):new Promise((_,no)=>init.signal?.addEventListener('abort',()=>no(init.signal.reason))));};
const bodies=(calls,from=0)=>calls.slice(from).map(x=>[...(x.init.body||[])]);
test('a large command sent again while it is still out reaches the helper, each POST no longer than it takes',async t=>{
  const W=await fresh(),sizes=[];
  fake(async(u,init)=>{const n=init.body?.length||0;sizes.push({n,keepalive:init.keepalive});await wait(30);
    return n>65536?reply(400,'Too long.'):reply(200,new Uint8Array());});
  const link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());await wait(5);
  // A saved configuration (up to 60000 bytes of XML) the robot is slow to answer: Robocol sends it again every 200 ms.
  const big=new Uint8Array(40000).fill(7);
  link.send(big);await wait(5);link.send(big);link.send(big);
  await wait(200);
  const sent=sizes.filter(x=>x.n>0);
  assert.ok(sent.every(x=>x.n<=65536),`each POST fits the helper: ${sent.map(x=>x.n)}`);
  assert.equal(sent.filter(x=>x.n===40002).length,3,'every copy arrives');
  assert.ok(sent.every(x=>!x.keepalive),'a large body never takes a STOP’s keepalive room');
});

test('a STOP written while a send is still out leaves at once, with keepalive, when the page goes away',async t=>{
  const page={};setGlobal(t,'addEventListener',(n,fn)=>{page[n]=fn;});const W=await fresh(),calls=hanging();
  const link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());await wait(5);
  link.send(Uint8Array.from([1]));link.send(Uint8Array.from([2]));const n=calls.length;
  page.pagehide();link.send(Uint8Array.from([3]));
  assert.deepEqual(bodies(calls,n),[[0,1,2],[0,1,3]],'what waited behind the send, then what came after, each posted at once');
  assert.ok(calls.slice(n).every(x=>x.init.keepalive===true&&!x.init.signal),'with keepalive, and nothing that closing the link aborts');
  page.pageshow();const debugCalls=hanging(),debug=await W.open('192.168.43.1').tcp(20886);t.after(()=>debug.close());await wait(60);
  debug.write(new TextEncoder().encode('P\n'));await wait(1);page.pagehide();const m=debugCalls.length;debug.write(new TextEncoder().encode('X\n'));
  assert.deepEqual(bodies(debugCalls,m).map(b=>String.fromCharCode(...b)),['X\n'],'Torque Debug\'s X too, even with a write still out');
  assert.equal(debugCalls.at(-1).init.keepalive,true);
  page.pageshow();debug.write(new TextEncoder().encode('Y\n'));assert.equal(debugCalls.length,m+1,'a page shown again from the back-forward cache sends as before');
});

test('closing a link waits for its STOP to be answered (1 s at most) before it aborts what is out',async t=>{
  const W=await fresh();let n=0;const seen=[];
  fake((u,init)=>{if(n++===0)return reply(200,new Uint8Array());
    if(!init.body?.length)return new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(init.signal.reason)));
    return wait(100).then(()=>{seen.push(init.signal.aborted);return reply(200,new Uint8Array());});});
  const link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());await wait(5);
  link.send(Uint8Array.from([9]));const began=Date.now();await link.close();
  assert.deepEqual(seen,[false],'the STOP\'s post was not aborted by the close');assert.ok(Date.now()-began<1100);
  n=0;seen.length=0;const debug=await W.open('192.168.43.1').tcp(20886);await wait(5);
  debug.write(new TextEncoder().encode('X\n'));await debug.close();assert.deepEqual(seen,[false],'nor Torque Debug\'s X');
  // A robot that never answers holds the close 1 s at most.
  n=0;fake((u,init)=>n++===0?reply(200,new Uint8Array()):new Promise((_,no)=>init.signal.addEventListener('abort',()=>no(init.signal.reason))));
  const stuck=await W.open('192.168.43.1').robocol();stuck.send(Uint8Array.from([9]));const t0=Date.now();await stuck.close();assert.ok(Date.now()-t0<1300);
});

test('a STOP queued behind a send that is still out after 1 s still leaves when the link closes',async t=>{
  const W=await fresh(),calls=hanging(),link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());await wait(5);
  link.send(Uint8Array.from([1]));link.send(Uint8Array.from([2]));const n=calls.length;
  await link.close();
  assert.deepEqual(bodies(calls,n),[[0,1,2]],'the STOP is posted, not dropped with the post that never answered');
  const again=hanging(),debug=await W.open('192.168.43.1').tcp(20886);t.after(()=>debug.close());await wait(5);
  debug.write(new TextEncoder().encode('P\n'));await wait(1);debug.write(new TextEncoder().encode('X\n'));const m=again.length;
  await debug.close();
  assert.deepEqual(bodies(again,m).filter(b=>b.length).map(b=>String.fromCharCode(...b)),['X\n'],'Torque Debug\'s X too (beside its polls)');
});

test('closing Torque Debug posts its X after a write still going out, and still posts it when that write hangs past 1 s',async t=>{
  const W=await fresh();let n=0,answer=null,pOut=false;const order=[];
  fake((u,init)=>{if(n++===0)return reply(200,new Uint8Array());const text=String.fromCharCode(...(init.body||[]));
    if(!text)return new Promise((_,no)=>init.signal?.addEventListener('abort',()=>no(init.signal.reason)));
    // A version 3 link's poll carries the heartbeat while a write is out: a P beside the P still out is that poll, not a write.
    if(text==='P\n'&&pOut)return reply(200,new Uint8Array());
    order.push('start '+text);
    if(text==='P\n'){pOut=true;return new Promise((ok,no)=>{answer=()=>{pOut=false;order.push('end '+text);ok(reply(200,new Uint8Array()));};init.signal?.addEventListener('abort',()=>no(init.signal.reason));});}
    return reply(200,new Uint8Array());});
  const debug=await W.open('192.168.43.1').tcp(20886);t.after(()=>debug.close());await wait(5);
  debug.write(new TextEncoder().encode('P\n'));await wait(1);debug.write(new TextEncoder().encode('X\n'));
  const closing=debug.close();await wait(50);assert.deepEqual(order,['start P\n'],'X waits while P is still going out');
  answer();await closing;assert.deepEqual(order,['start P\n','end P\n','start X\n'],'then X, after it');
  n=0;order.length=0;pOut=false;const hung=await W.open('192.168.43.1').tcp(20886);t.after(()=>hung.close());await wait(5);
  hung.write(new TextEncoder().encode('P\n'));await wait(1);hung.write(new TextEncoder().encode('X\n'));
  const began=Date.now();await hung.close();
  // close() sends X once the 1 s is up, and again after the hung write lets go, so the hub hears X after that write too.
  assert.equal(order[0],'start P\n');assert.ok(order.length>1&&order.slice(1).every(s=>s==='start X\n'),'a write that never answers holds X 1 s at most, and nothing but X follows it: '+JSON.stringify(order));
  assert.ok(Date.now()-began<1300);
});

test('a duplicated tab, which copies the station name, is refused while another tab is connected to that robot',async t=>{
  // A Web Lock as the browser keeps it: let go only once the holder's promise has settled, a moment later.
  const held=new Set(),asked=[];
  const locks={request(name,opts,cb){asked.push([name,opts.ifAvailable]);if(held.has(name))return Promise.resolve(cb(null));held.add(name);
    return Promise.resolve(cb({name})).then(()=>wait(1)).then(()=>{held.delete(name);});}};
  setGlobal(t,'navigator',{locks});const W=await fresh(),calls=fake(async()=>{await wait(1);return reply(200,new Uint8Array());}),c=W.open('192.168.43.1');
  held.add('torque-wifi:192.168.43.1');
  await assert.rejects(c.robocol(),{message:'Another Torque tab is connected to this robot. Close that tab, then try again.'});
  await assert.rejects(c.tcp(20886),{message:'Another Torque tab is connected to this robot. Close that tab, then try again.'});
  assert.equal(calls.length,0,'nothing reaches the robot');assert.equal(W.otherTab,'Another Torque tab is connected to this robot. Close that tab, then try again.');
  held.delete('torque-wifi:192.168.43.1');
  const link=await c.robocol(),debug=await c.tcp(20886);assert.ok(held.has('torque-wifi:192.168.43.1'),'this tab holds it while its links are open');
  await link.close();assert.ok(held.has('torque-wifi:192.168.43.1'),'one link still open keeps it');
  await debug.close();await (await c.robocol()).close();
  assert.deepEqual(asked[0],['torque-wifi:192.168.43.1',true]);
  await wait(5);assert.equal(held.size,0,'let go once the last link closes, and the same tab opens again at once');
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
  assert.equal(W.missing(),"Torque's Wi-Fi link isn't on this robot yet. Open Torque in Chrome, Edge or Opera on a computer. There, plug the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on.");
  globalThis.TorqueUsb={supported:true};
  assert.equal(W.missing(),"Torque's Wi-Fi link isn't on this robot yet. Plug the Control Hub in with USB-C, open Setup, and leave the cable in until Torque says the link is on.");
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

test('a lost heartbeat does not end Torque Debug’s link, as while the robot tunes its turns; four in a row with no answer at all do, and a lost STOP does at once',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),enc=s=>new TextEncoder().encode(s),sent=[];let lose=0,silent=false,lostStop=false;
  fake(async(u,init)=>{if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');
    const body=new TextDecoder().decode(init.body||new Uint8Array());
    if(silent)throw new TypeError('Failed to fetch');
    if(!body){await wait(20);return reply(200,new Uint8Array());}
    sent.push(body);if(lose>0){lose--;throw new TypeError('Failed to fetch');}if(lostStop&&/X/.test(body))throw new TypeError('Failed to fetch');return reply(200,new Uint8Array());});
  const link=await c.tcp(20886);let ended=0;link.onClose(()=>ended++);
  for(let i=0;i<3;i++){lose=1;await link.write(enc('P\n'));await wait(60);}
  assert.equal(ended,0,'one lost at a time');const n=sent.length;await link.write(enc('P\n'));await wait(10);assert.equal(sent.length,n+1,'and the next one still goes');
  // A STOP that is lost ends it, so no heartbeat keeps the motors on after it.
  lostStop=true;await link.write(enc('X\n'));await wait(10);assert.equal(ended,1);assert.equal(await link.write(enc('P\n')),false);lostStop=false;
  const gone=await c.tcp(20886);let over=0;gone.onClose(()=>over++);silent=true;
  for(let i=0;i<4;i++){await gone.write(enc('P\n'));await wait(5);}
  assert.equal(over,1,'nothing answers: the link ends');
});
test('as the page goes, Torque Debug’s X lands after a motor power still out: it goes at once and once more after that write',async t=>{
  const page={};setGlobal(t,'addEventListener',(n,fn)=>{page[n]=fn;});const W=await fresh();let n=0,answer=null;const order=[];
  fake((u,init)=>{if(n++===0)return reply(200,new Uint8Array());const text=String.fromCharCode(...(init.body||[]));
    if(!text)return new Promise((_,no)=>init.signal?.addEventListener('abort',()=>no(init.signal.reason)));
    order.push(text);
    if(text.startsWith('M'))return new Promise(ok=>{answer=()=>{order.push('answered');ok(reply(200,new Uint8Array()));};});
    return reply(200,new Uint8Array());});
  const debug=await W.open('192.168.43.1').tcp(20886);t.after(()=>{page.pageshow?.();return debug.close();});await wait(5);
  debug.write(new TextEncoder().encode('M\tlf\t0.500\n'));await wait(1);
  page.pagehide();debug.write(new TextEncoder().encode('X\n'));
  assert.deepEqual(order,['M\tlf\t0.500\n','X\n'],'X leaves at once, beside the write still out');
  answer();await wait(5);
  assert.deepEqual(order,['M\tlf\t0.500\n','X\n','answered','X\n'],'and once more after it, so X is the last thing the hub hears');
});

// The hub stops every output when it hears nothing for 300 ms (TorqueDebug.java WATCHDOG_MS). Writes go one at a time, so over a slow
// Wi-Fi request a heartbeat queued behind it would arrive late; a helper of version 4 takes it in its own request instead.
async function beatGaps(version){
  const W=await load(),c=W.open('192.168.43.1'),beats=[],dec=new TextDecoder();
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,JSON.stringify({torque:version}));
    const body=dec.decode(init.body||new Uint8Array());
    if(!body){await wait(200);return reply(200,new Uint8Array());}
    if(/(^|\n)P\n/.test(body))beats.push(performance.now());
    await wait(/(^|\n)M /.test(body)?350:30);return reply(200,new Uint8Array());
  });
  const link=await c.tcp(20886),enc=s=>new TextEncoder().encode(s);await wait(20);
  const beat=setInterval(()=>link.write(enc('P\n')),100);
  await wait(250);link.write(enc('M frontLeft 0.3\n'));await wait(900);clearInterval(beat);
  await link.close();
  return Math.max(...beats.slice(1).map((t,i)=>t-beats[i]));
}
test('a heartbeat never waits behind a slow write: on version 4 in its own request, on version 3 carried by the poll',async()=>{
  const v4=await beatGaps(4);assert.ok(v4<300,'largest gap between heartbeats on version 4: '+v4.toFixed(0)+' ms');
  const v3=await beatGaps(3);assert.ok(v3<300,'largest gap between heartbeats on version 3: '+v3.toFixed(0)+' ms');
});

test('no heartbeat goes beside a STOP still out, so a stalled STOP lets the hub watchdog stop the robot',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),dec=new TextDecoder(),enc=s=>new TextEncoder().encode(s),sent=[];let release;
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');
    const body=dec.decode(init.body||new Uint8Array());
    if(!body){await wait(200);return reply(200,new Uint8Array());}
    sent.push(body);
    if(/(^|\n)X\n/.test(body))await new Promise(r=>release=r);else await wait(30);
    return reply(200,new Uint8Array());
  });
  const link=await c.tcp(20886);await wait(20);
  await link.write(enc('M frontLeft 0.3\nX\n'));await wait(5);
  for(let i=0;i<5;i++){await link.write(enc('P\n'));await wait(60);}
  assert.deepEqual(sent,['M frontLeft 0.3\nX\n'],'nothing else while the STOP is stalled');
  release();await wait(60);
  assert.equal(sent[1],'P\nP\nP\nP\nP\n','the heartbeats follow it, in the queue');
  // With an X waiting behind a slow write, no heartbeat goes ahead either.
  sent.length=0;await link.write(enc('M frontLeft 0.3\n'));await link.write(enc('X\n'));await link.write(enc('P\n'));
  assert.equal(sent.length,1);release();await wait(80);
  assert.deepEqual(sent,['M frontLeft 0.3\n','X\nP\n']);release?.();
  await link.close();
});

test('a write over 4 KB is cut only at line ends',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),dec=new TextDecoder(),bodies=[];
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');
    const body=dec.decode(init.body||new Uint8Array());
    if(!body){await wait(200);return reply(200,new Uint8Array());}
    bodies.push(body);return reply(200,new Uint8Array());
  });
  const link=await c.tcp(20886),lines=Array.from({length:400},(_,i)=>`M motor${i} 0.${i%10}\n`).join('');
  await link.write(new TextEncoder().encode(lines));await wait(50);
  assert.ok(bodies.length>1,'more than one part');
  for(const b of bodies){assert.ok(b.endsWith('\n'),'each part ends on a whole line');assert.ok(new TextEncoder().encode(b).length<=4096);}
  assert.equal(bodies.join(''),lines,'nothing lost or reordered');
  await link.close();
});

test('on a version 3 helper no poll carries a heartbeat while a STOP is out or waiting',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),dec=new TextDecoder(),enc=s=>new TextEncoder().encode(s),sent=[];let release=()=>{};
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":3}');
    const body=dec.decode(init.body||new Uint8Array());
    if(!body){await wait(30);return reply(200,new Uint8Array());}
    sent.push(body);
    if(/(^|\n)X\n/.test(body)||body.startsWith('M '))await new Promise(r=>{const was=release;release=()=>{was();r();};});else await wait(10);
    return reply(200,new Uint8Array());
  });
  const link=await c.tcp(20886);await wait(20);
  try{
    // A slow motor write: the polls carry the heartbeat meanwhile.
    await link.write(enc('M frontLeft 0.3\n'));await wait(150);
    assert.ok(sent.filter(b=>b==='P\n').length>=2,'polls carry P beside a slow write: '+JSON.stringify(sent));
    // A STOP waiting behind it: the polls go quiet.
    await link.write(enc('X\n'));const before=sent.length;await wait(200);
    assert.equal(sent.length,before,'no P while a STOP waits');
    // The motor write answers and the STOP goes out and stalls: still quiet.
    release();release=()=>{};await wait(30);assert.equal(sent.at(-1),'X\n');const at=sent.length;await wait(200);
    assert.equal(sent.length,at,'no P while a STOP is out');
  }finally{release();await link.close();}
});

// Three seconds with no answer: the Driver Station has given the START up by then, and the robot must not hear it when the Wi-Fi is back.
test('a START or INIT that waited behind a stalled request is not sent once it ends; a STOP and the rest are',async t=>{
  const R=require('../ui/ftc/robocol.js'),W=await fresh();let n=0,stuck=[],open=false;const got=[];
  fake((u,init)=>{const packets=[];for(let i=0,b=init.body;i<b.length;){const l=b[i]<<8|b[i+1];packets.push(b.slice(i+2,i+2+l));i+=2+l;}
    if(n++===0||open){for(const p of packets){const c=R.decode(p);got.push(c.name+' '+c.extra);}
      // An empty body is a poll, which the helper holds: a STOP written meanwhile must not wait for it.
      return packets.length||n===1?reply(200,new Uint8Array()):wait(50).then(()=>reply(200,new Uint8Array()));}
    return new Promise((ok,no)=>{stuck.push(()=>no(Object.assign(Error('timed out'),{name:'TimeoutError'})));init.signal.addEventListener('abort',()=>no(init.signal.reason));});});
  const link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());await wait(5);
  const put=(name,extra,timestamp)=>link.send(R.encodeCommand({name,extra,timestamp}));
  put('CMD_RUN_OP_MODE','A',1n);put('CMD_RUN_OP_MODE','A',1n);put('CMD_INIT_OP_MODE','B',2n);await wait(600);
  open=true;for(const end of stuck.splice(0))end();await wait(5);assert.deepEqual(got,[],'nothing old is sent');
  put('CMD_INIT_OP_MODE',R.STOP_OP_MODE,3n);await wait(5);assert.deepEqual(got.splice(0),['CMD_INIT_OP_MODE '+R.STOP_OP_MODE],'and the next STOP goes at once');
  await wait(150);open=false;put('CMD_REQUEST_FRAME','',4n);await wait(100);assert.equal(stuck.length,2,'the send and the poll');put('CMD_INIT_OP_MODE',R.STOP_OP_MODE,5n);put('CMD_SAVE_CONFIGURATION','x',6n);await wait(400);put('CMD_RUN_OP_MODE','A',7n);await wait(200);
  open=true;for(const end of stuck.splice(0))end();await wait(150);
  assert.deepEqual(got,['CMD_INIT_OP_MODE '+R.STOP_OP_MODE,'CMD_SAVE_CONFIGURATION x','CMD_RUN_OP_MODE A'],'a STOP, a save, and a START still being asked');
});

test('a tab can open Torque Debug again after a copy of it did',async t=>{
  const kept=new Map();setGlobal(t,'sessionStorage',{getItem:k=>kept.get(k)??null,setItem:(k,v)=>kept.set(k,v)});
  const one=await fresh();await wait(5);const two=await fresh();let last=0;
  // As TorqueLink.java: a connection number below the last one it heard is over.
  fake(u=>{if(u.pathname!=='/torque/debug')return reply(200,'{"torque":5}');const c=Number(u.searchParams.get('c'));if(c<last)return reply(410);last=c;return reply(200,new Uint8Array());});
  for(const W of [one,two,one])await (await W.open('192.168.43.1').tcp(20886)).close();
});

test('an answer cut off halfway is said and marked as one that never came',async()=>{
  const W=await load(),c=W.open('192.168.43.1');
  for(const [name,code] of [['TypeError','lost'],['TimeoutError','timeout']]){
    fake(()=>({ok:true,status:200,text:async()=>{throw Object.assign(Error('terminated'),{name});}}));
    await assert.rejects(c.http('GET','/java/build/log'),e=>e.code===code&&/could not reach the robot/.test(e.message));}
});

test('a stalled poll and send leave room for a fresh Driver Station heartbeat before the 2 s disconnect',async t=>{
  const R=require('../ui/ftc/robocol.js'),W=await fresh(),sent=[];
  let first=true;
  fake((u,{body,signal})=>{
    if(first){first=false;return reply(200);}
    if(body.length){
      const packets=Array.from(require('../ui/ftc/robot-wire.js').unframe(body)[0],p=>R.decode(p));
      sent.push(...packets);
      if(sent.length>1)return reply(200);
    }
    return new Promise((ok,no)=>signal.addEventListener('abort',()=>no(signal.reason)));
  });
  const link=await W.open('192.168.43.1').robocol();t.after(()=>link.close());
  link.send(R.encodeHeartbeat({seq:1}));
  await wait(150);
  link.send(R.encodeHeartbeat({seq:2}));
  await wait(900);
  assert.deepEqual(sent.map(p=>p.seq),[1,2]);
});

test('a stalled sensor read recovers inside the chassis deadline without splicing JSON or repeating a pulse',async t=>{
  const W=await fresh(),encoder=new TextEncoder(),decoder=new TextDecoder(),commands=[];
  let polls=0,received='';
  fake((u,{body,signal})=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');
    if(body.length){commands.push(decoder.decode(body));return reply(200);}
    switch(++polls){
      case 1:return reply(200,encoder.encode('{"deck":"debug"}\n{"t":1'));
      case 3:return reply(200,encoder.encode('999}\n{"t":42,"cp":{"done":true}}\n'));
      default:return new Promise((ok,no)=>signal.addEventListener('abort',()=>no(signal.reason)));
    }
  });
  const link=await W.open('192.168.43.1').tcp(20886);t.after(()=>link.close());
  link.onData(bytes=>{received+=decoder.decode(bytes);});
  await link.write(encoder.encode('A\t1\n'));
  await wait(1250);
  const lines=received.split('\n').flatMap(s=>{try{return [JSON.parse(s)];}catch{return [];}});
  assert.deepEqual(lines,[{deck:'debug'},{t:42,cp:{done:true}}]);
  assert.deepEqual(commands,['A\t1\n']);
});

test('Debug limits extra station reads while a STOP still leaves immediately',async()=>{
  const c=(await load()).open('192.168.43.1'),reads=[],writes=[];
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":5}');
    if(u.pathname==='/torque/debug')return reply(200,Uint8Array.of(10));
    if(init.body.length)writes.push([...init.body]);
    else reads.push(performance.now());
    await wait(2);
    return reply(200);
  });
  const debug=await c.tcp(20886),station=await c.robocol();
  try{
    await wait(30);
    station.send(Uint8Array.of(4,0));
    assert.deepEqual(writes,[[0,2,4,0]]);
    await wait(140);
    assert.ok(reads.length>=3);
    assert.ok(reads[2]-reads[1]>=110);
  }finally{await station.close();await debug.close();}
});

test('three hung heartbeat requests free a slot for a fresh beat before the Hub watchdog',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),sent=[],enc=new TextEncoder();
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":6}');
    if(!init.body?.length){await wait(15);return reply(200);}
    const line=new TextDecoder().decode(init.body);
    sent.push(line);
    if(sent.length<=3)await new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('stalled')),{once:true}));
    return reply(200);
  });
  const link=await c.tcp(20886);
  try{
    await wait(20);
    for(let i=0;i<5;i++){await link.write(enc.encode('P\n'));await wait(50);}
    assert.ok(sent.length>=4);
    await link.write(enc.encode('X\n'));await wait(10);
    assert.equal(sent.at(-1),'X\n');
  }finally{await link.close();}
});

test('short heartbeat deadlines do not use up the read failure budget or mask a failed Stop',async()=>{
  const W=await load(),c=W.open('192.168.43.1'),enc=new TextEncoder();
  let polls=0,ended=false;
  fake(async(u,init)=>{
    if(u.pathname==='/torque/ping')return reply(200,'{"torque":6}');
    if(!init.body?.length){
      if(++polls===2)await wait(300);
      return reply(200);
    }
    throw Object.assign(Error('request expired'),{name:'TimeoutError'});
  });
  const link=await c.tcp(20886);
  link.onClose(()=>ended=true);
  try{
    await wait(60);
    for(let i=0;i<5;i++){await link.write(enc.encode('P\n'));await wait(10);}
    assert.equal(ended,false);
    await link.write(enc.encode('X\n'));await wait(5);
    assert.equal(ended,true);
  }finally{await link.close();}
});
