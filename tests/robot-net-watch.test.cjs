'use strict';
// Which robot networks the computer is on, by its own addresses (src/robot-net-watch.cjs): a Control Hub hands out
// 192.168.43.x and a Robot Controller phone 192.168.49.x, on whatever adapter joined it, one or several at once.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {robotNets,RobotNetWatch}=require('../src/robot-net-watch.cjs');
const v4=address=>({address,family:'IPv4',internal:false}),v6=address=>({address,family:'IPv6',internal:false}),lo={lo0:[{address:'127.0.0.1',family:'IPv4',internal:true}]};

test('a robot network is known by the computer’s own address on it, on any adapter, one or several at once',()=>{
  assert.deepEqual(robotNets({...lo,en0:[v6('fe80::1'),v4('192.168.1.22')]}),[],'home Wi-Fi only');
  assert.deepEqual(robotNets({...lo,en0:[v4('192.168.43.23')]}),[{host:'192.168.43.1',iface:'en0',address:'192.168.43.23',kind:'hub'}],'a Control Hub’s Wi-Fi');
  assert.deepEqual(robotNets({en7:[v4('10.0.0.5')],en0:[v4('192.168.43.23')]}).map(n=>n.host),['192.168.43.1'],'the hub’s Wi-Fi with Ethernet beside it');
  assert.deepEqual(robotNets({wlan0:[v4('192.168.49.150')]}),[{host:'192.168.49.1',iface:'wlan0',address:'192.168.49.150',kind:'phone'}],'a Robot Controller phone (Wi-Fi Direct)');
  assert.deepEqual(robotNets({'Wi-Fi':[v4('192.168.43.30')],'Wi-Fi 2':[v4('192.168.49.12')]}).map(n=>[n.iface,n.kind]),[['Wi-Fi','hub'],['Wi-Fi 2','phone']],'two adapters, each on a robot');
  assert.deepEqual(robotNets({en0:[v4('192.168.43.1')]}),[],'this computer handing out the addresses itself is not on a robot');
  assert.deepEqual(robotNets({en0:[{address:'192.168.43.9',family:4,internal:false}]}).length,1,'older Node’s numeric family');
  assert.deepEqual(robotNets(null),[]);});

test('the watch tells each change once and writes it to its log',()=>{
  const log=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'net-watch-')),'wifi-watch.log');let now={en0:[v4('192.168.1.22')]};const seen=[];
  const w=new RobotNetWatch({interfaces:()=>now,onChange:(nets,was)=>seen.push([nets.map(n=>n.host),was.map(n=>n.host)]),logFile:log,now:()=>Date.UTC(2026,10,29,18,0,0)});
  w.check();assert.deepEqual(seen,[],'nothing changes while on home Wi-Fi');
  now={en0:[v4('192.168.43.23')]};w.check();w.check();assert.deepEqual(seen,[[['192.168.43.1'],[]]],'joining a hub’s Wi-Fi is told once');
  now={en0:[v4('192.168.1.22')]};w.check();assert.deepEqual(seen[1],[[],['192.168.43.1']],'and leaving it');
  assert.match(fs.readFileSync(log,'utf8'),/^2026-11-29T18:00:00.000Z on hub 192.168.43.1 via en0 \(192.168.43.23\)\n2026-11-29T18:00:00.000Z on no robot network\n$/);
  w.log('x'.repeat(250000));assert.ok(fs.statSync(log).size<=200000,'the log stays small');});
