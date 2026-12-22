'use strict';
require('./no-robot.cjs');
// web/link.js against fake carriers: one real Driver Station link per robot, shared by every user.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
// A module read as text has no folder: the page's bundle gives it robocol.js, so here a global does.
const Robocol=globalThis.Robocol=require('../ui/ftc/robocol.js');
const load=()=>import('data:text/javascript,'+encodeURIComponent(fs.readFileSync(path.join(__dirname,'../web/link.js'),'utf8').replace(/^import Robocol .*$/m,'')+'\n//'+Math.random()));

function carrier(id='usb:HUB1',{fail=null,wait=null}={}){
  const c={id,kind:'usb',host:'usb',opens:0,links:[],fail,
    async robocol(){c.opens++;if(wait)await wait;if(c.fail)throw Error(c.fail);
      const l={sent:[],heard:new Set(),closes:new Set(),closed:0,
        send:b=>l.sent.push(b),onPacket(fn){l.heard.add(fn);return()=>l.heard.delete(fn);},onClose(fn){l.closes.add(fn);},
        async close(){l.closed++;l.end();},end(){const fns=[...l.closes];l.closes.clear();for(const fn of fns)fn();},hear(b){for(const fn of [...l.heard])fn(b);}};
      c.links.push(l);return l;}};
  return c;
}

test('Users of one robot share one real link, and it closes when the last lets go',async()=>{
  const {shared}=await load(),c=carrier(),a=await shared(c).robocol(),b=await shared(c).robocol();
  assert.equal(c.opens,1);
  const heard=[];a.onPacket(p=>heard.push(['a',p]));const offB=b.onPacket(p=>heard.push(['b',p]));
  c.links[0].hear(1);offB();c.links[0].hear(2);
  assert.deepEqual(heard,[['a',1],['b',1],['a',2]]);
  a.send('x');b.send('y');assert.deepEqual(c.links[0].sent,['x','y']);
  await a.close();assert.equal(c.links[0].closed,0);assert.equal(c.links[0].heard.size,1,'a let go of its listeners: only the link itself still listens');
  a.send('z');assert.deepEqual(c.links[0].sent,['x','y'],'a closed user sends nothing');
  await b.close();assert.equal(c.links[0].closed,1);
  await shared(c).robocol();assert.equal(c.opens,2,'the next user opens a fresh link');
});

test('A link that ends by itself tells every user and is forgotten',async()=>{
  const {shared}=await load(),c=carrier(),a=await shared(c).robocol(),b=await shared(c).robocol(),told=[];
  a.onClose(()=>told.push('a'));b.onClose(()=>told.push('b'));
  c.links[0].end();assert.deepEqual(told,['a','b']);
  let late=0;a.onClose(()=>late++);assert.equal(late,1,'onClose after the end runs at once');
  await shared(c).robocol();assert.equal(c.opens,2);
});

test('Two users joining at once share one open; a failed open rejects both and leaves nothing',async()=>{
  const {shared}=await load();let go;const c=carrier('wifi:10.0.0.5',{wait:new Promise(r=>go=r)});
  const both=Promise.all([shared(c).robocol(),shared(c).robocol()]);go();await both;assert.equal(c.opens,1);
  const bad=carrier('usb:HUB2',{fail:'No hub'});
  const r=await Promise.allSettled([shared(bad).robocol(),shared(bad).robocol()]);
  assert.deepEqual(r.map(x=>x.status),['rejected','rejected']);assert.equal(bad.opens,1);
  bad.fail=null;await shared(bad).robocol();assert.equal(bad.opens,2,'nothing was left behind: the same carrier opens again');
});

test('A carrier that differs from the one the link was opened with (the hub replugged) gets a fresh link',async()=>{
  const {shared}=await load(),old=carrier('usb:HUB1'),now=carrier('usb:HUB1');
  await shared(old).robocol();await shared(now).robocol();
  assert.equal(old.opens,1);assert.equal(now.opens,1);
});

test('A new link for a robot waits for its last one to finish closing',async()=>{
  const {shared}=await load(),c=carrier();let release;const a=await shared(c).robocol();
  c.links[0].close=()=>new Promise(r=>{release=()=>{c.links[0].end();r();};});
  const closing=a.close();const next=shared(c).robocol();await new Promise(r=>setTimeout(r,10));
  assert.equal(c.opens,1,'not opened while the old one closes');release();await closing;await next;assert.equal(c.opens,2);
});

// The robot names its op mode once, as a station connects, and can't be asked again (seen on a Control Hub, SDK 12).
const said=(name,extra)=>Robocol.encodeCommand({name,extra,timestamp:1n,seq:1,acknowledged:false}),peer=Robocol.encodePeerDiscovery({seq:1,version:Robocol.VERSION,peerType:Robocol.PeerType.PEER,month:9,year:2025,major:12,minor:0});
test('A user who joins later hears the op mode the robot named before, after the robot has answered it',async()=>{
  const {shared}=await load(),c=carrier();await shared(c).robocol();
  c.links[0].hear(said('CMD_NOTIFY_INIT_OP_MODE','TeamAuto'));const run=said('CMD_NOTIFY_RUN_OP_MODE','TeamAuto');c.links[0].hear(run);
  const heard=[];(await shared(c).robocol()).onPacket(b=>heard.push(b));
  assert.deepEqual(heard,[]);c.links[0].hear(peer);c.links[0].hear(peer);assert.deepEqual(heard,[peer,run,peer],'the last it named, once');
});
test('A link opened again before the robot missed the last one keeps the op mode; one opened later does not',async t=>{
  const {shared}=await load(),c=carrier(),run=said('CMD_NOTIFY_RUN_OP_MODE','TeamAuto');
  const a=await shared(c).robocol();c.links[0].hear(run);await a.close();
  const b=await shared(c).robocol(),heard=[];b.onPacket(p=>heard.push(p));c.links[1].hear(peer);assert.deepEqual(heard,[peer,run]);
  await b.close();const now=Date.now;t.after(()=>{Date.now=now;});Date.now=()=>now()+3000;
  const later=[];(await shared(c).robocol()).onPacket(p=>later.push(p));c.links[2].hear(peer);assert.deepEqual(later,[peer]);
});
