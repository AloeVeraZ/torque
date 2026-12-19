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
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:true});
  // TorqueLinkProbe answers the same route with torque:0: the robot is there, the link is not.
  fake(()=>reply(200,'{"torque":0}'));
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false});
  fake(()=>reply(200,'ok'));
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false});
  const calls=fake((u,init)=>{if(u.pathname==='/torque/ping')throw new TypeError('CORS');assert.equal(init.mode,'no-cors');return reply(0);});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:true,helper:false});
  assert.deepEqual(calls.map(c=>new URL(c.url).pathname),['/torque/ping','/js/rcInfo.json']);
  fake(()=>{throw new TypeError('Failed to fetch');});
  assert.deepEqual(await W.ping('192.168.43.1'),{robot:false,helper:false});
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

test('a blocked fetch names Chrome only when its local network permission is denied',async t=>{
  const W=await load(),c=W.open('192.168.43.1'),had=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  t.after(()=>had?Object.defineProperty(globalThis,'navigator',had):delete globalThis.navigator);
  let state='denied',asked=[];
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{permissions:{query:async d=>{asked.push(d.name);return {state};}}}});
  fake(()=>{throw new TypeError('Failed to fetch');});
  await assert.rejects(c.http('GET','/hardware'),/^Error: Chrome is blocking Torque from devices on this network\. Allow it in the site settings/);
  await assert.rejects(c.robocol(),/Chrome is blocking Torque/);
  assert.deepEqual(asked,['local-network-access','local-network-access']);
  state='prompt';
  await assert.rejects(c.robocol(),/Join the robot's Wi-Fi, and allow Torque to find devices on this network if Chrome asks/);
  globalThis.navigator.permissions.query=async()=>{throw new TypeError('not a permission name');};
  await assert.rejects(c.http('GET','/hardware'),/could not reach the robot at 192\.168\.43\.1/);
});
