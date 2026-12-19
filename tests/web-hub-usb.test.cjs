'use strict';
require('./no-robot.cjs');
// web/hub-usb.js reads what is on the Control Hub's USB ports over the website's cable, with the desktop's answers, and follows the open hub by
// reading again on a timer. Driven here with a fake carrier whose shell answers by the command.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const R=require('../ui/ftc/hub-usb-read.js');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
const bundle=()=>code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/hub-usb.js')],bundle:true,write:false,format:'iife',
  globalName:'hubUsb',platform:'browser',target:'es2022'}).then(r=>r.outputFiles[0].text);
// A fresh module on this process's own timers, with a page that can be hidden.
async function load(){const vm=require('node:vm'),ctx={console,setTimeout,clearTimeout,document:{hidden:false}};
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.hubUsb=hubUsb;',ctx);return ctx;}
const hubTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),plain=x=>JSON.parse(JSON.stringify(x)); // the module's arrays are from its own realm

const SERIAL='24677c4269e7e709';
const REAL=`1-1|a108|2240|ef|0090|480|1|2|HHYL|UVC Camera|Ucamera001|200mA|c0|0|0e/01/00/uvcvideo,0e/02/00/uvcvideo,
usb1|1d6b|0002|09|0310|480|1|1|Linux 3.10.245 xhci-hcd|xHCI Host Controller|xhci-hcd.0.auto|0mA|e0|1|
`,CAMERA2='1-1.2|046d|0825|ef|0010|480|1|3|||X|500mA|80|0|0e/01/00/uvcvideo,\n';
const IP_ETH='3: wlan0    inet 192.168.43.1/24 brd 192.168.43.255 scope global wlan0\n7: eth0    inet 172.29.0.23/24 brd 172.29.0.255 scope global eth0\n';
const STATUS='{"fps":90,"name":"limelight"}',HTTP=body=>`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${body}`;
const DROPS='[  208.008349] usb 3-1.4: USB disconnect, device number 4\n';
// A cable's carrier: its shell answers by the command, and remembers each one.
function cable({answer}={}){const cmds=[],c={kind:'usb',serial:SERIAL,usb:REAL,cmds,shell:async cmd=>{cmds.push(cmd);
  if(answer)return answer(cmd);if(cmd===R.READ)return c.usb;if(cmd.startsWith('ip '))return IP_ETH;if(cmd.startsWith('xxd '))return '1201\n0002\n';
  if(cmd.startsWith('dmesg'))return DROPS;if(cmd.includes('toybox nc'))return HTTP(STATUS);return '';}};return c;}
// Every follower stops after its test, passed or not, so a failure cannot leave a timer running.
const made=[];test.afterEach(()=>{for(const a of made.splice(0))a.follow(null);});
function actions(ctx,{c=cable(),opened=c,every=20}={}){const heard=[],asked=[];let holds=0;
  const a=ctx.hubUsb.hubUsbActions({carrier:async s=>{asked.push(s);return c;},open:()=>opened,hold:async t=>{holds++;return t();},emit:l=>heard.push(l),every});made.push(a);
  return {a,c,heard,asked,holds:()=>holds};}

hubTest('each action answers as the desktop does, from the cable\'s shell',async()=>{
  const ctx=await load(),{a,c,asked,holds}=actions(ctx);
  for(const x of ['hub-usb','hub-usb-camera','hub-usb-drops','limelight'])assert.equal(a.handles(x),true);assert.equal(a.handles('read-usb'),false);
  const list=await a.run('hub-usb',{});assert.equal(list.serial,SERIAL);assert.deepEqual(plain(list.devices.map(d=>d.path)),['1-1','usb1']);assert.deepEqual(plain(list.addresses.map(x=>x.iface)),['eth0']);
  assert.deepEqual(plain(await a.run('hub-usb-camera',{path:'1-1'})),{hex:'12010002'});assert.ok(c.cmds.includes('xxd -p /sys/bus/usb/devices/1-1/descriptors 2>/dev/null'));
  assert.deepEqual(plain((await a.run('hub-usb-drops')).map(d=>[d.path,d.kind])),[['3-1.4','disconnect']]);
  const ll=await a.run('limelight',{});assert.equal(ll.address,'172.29.0.1');assert.equal(ll.status.fps,90);
  c.cmds.length=0;const got=await a.run('limelight',{path:'/cal-stats'});assert.equal(got.ok,true);assert.equal(c.cmds[1],"printf 'GET /cal-stats HTTP/1.0\\r\\n\\r\\n' | toybox nc -w 2 -q 3 172.29.0.1 5807");
  assert.equal(asked.length,5);assert.equal(holds(),5,'every read is held');
});
hubTest('a refused device path or Limelight address never reaches the shell',async()=>{
  const ctx=await load(),{a,c}=actions(ctx);
  for(const p of ['1-1;reboot','../../etc','',undefined])await assert.rejects(a.run('hub-usb-camera',{path:p}),/not a USB device/);
  await assert.rejects(a.run('limelight',{path:"/x'; reboot #"}),/not a Limelight/);
  assert.deepEqual(c.cmds.filter(x=>!x.startsWith('ip ')),[]);
});
hubTest('no cable, or a hub that stops answering',async()=>{
  const ctx=await load();
  await assert.rejects(actions(ctx,{c:{kind:'wifi',serial:SERIAL}}).a.run('hub-usb',{}),{message:'Plug in the Control Hub with USB-C to see what is on its USB ports.'});
  await assert.rejects(actions(ctx,{c:null}).a.run('hub-usb-drops'),/Plug in the Control Hub/);
  // The Limelight read has a 6 s timeout of its own and says so in its answer; a plain read waits 10 s, so this one is cut short by hand.
  const stuck=cable({answer:()=>new Promise(()=>{})}),t0=Date.now(),{a}=actions(ctx,{c:stuck});
  const orig=ctx.setTimeout;ctx.setTimeout=(f,ms)=>orig(f,Math.min(ms,30));
  try{await assert.rejects(a.run('hub-usb-drops'),{message:'The Control Hub did not answer.'});}finally{ctx.setTimeout=orig;}assert.ok(Date.now()-t0<1000);
});
hubTest('the follower reads the open hub, tells once for the same list and again for a changed one, and never opens a hub',async()=>{
  const ctx=await load(),{a,c,heard,asked}=actions(ctx);
  assert.equal(a.latest(),null);a.follow(SERIAL);await sleep(80);
  assert.equal(heard.length,1);assert.equal(heard[0].serial,SERIAL);assert.ok(c.cmds.filter(x=>x===R.READ).length>=2,'it kept reading');
  c.usb=REAL+CAMERA2;await sleep(60);assert.equal(heard.length,2);assert.deepEqual(plain(heard[1].devices.map(d=>d.path)),['1-1','usb1','1-1.2']);
  assert.deepEqual(plain(a.latest().devices),plain(heard[1].devices));
  // A page asking for the list gets the followed one without reading again.
  const before=c.cmds.length;assert.equal(await a.run('hub-usb',{}),a.latest());assert.equal(c.cmds.length,before);
  a.follow(SERIAL);assert.notEqual(a.latest(),null,'the same serial again changes nothing');
  assert.equal(asked.length,1,'only the page\'s question asked for a carrier');
  a.follow(null);assert.equal(a.latest(),null);const n=c.cmds.length;await sleep(60);assert.equal(c.cmds.length,n,'nothing read after follow(null)');
});
hubTest('a read that lands after follow(null) counts for nothing',async()=>{
  const ctx=await load();let release;const c=cable({answer:cmd=>cmd===R.READ?new Promise(r=>{release=()=>r(REAL);}):''}),{a,heard}=actions(ctx,{c});
  a.follow(SERIAL);await sleep(10);assert.ok(release,'a read started');a.follow(null);release();await sleep(40);
  assert.equal(heard.length,0);assert.equal(a.latest(),null);
});
hubTest('a camera that left mid-read: the shell\'s error text is never taken for its descriptors',async()=>{
  const ctx=await load(),{a}=actions(ctx,{c:cable({answer:cmd=>cmd.startsWith('xxd ')?'xxd: /sys/bus/usb/devices/1-1/descriptors: No such file or directory\n':''})});
  await assert.rejects(a.run('hub-usb-camera',{path:'1-1'}),/left the hub/);
});
hubTest('a hub whose shell hangs: no new read starts while the one that timed out still runs',async()=>{
  const ctx=await load();let release,hung=true;const c=cable({answer:cmd=>cmd===R.READ?hung?new Promise(r=>{release=()=>r(REAL);}):REAL:''}),{a,heard}=actions(ctx,{c,every:5});
  const orig=ctx.setTimeout;ctx.setTimeout=(f,ms)=>orig(f,Math.min(ms,10));
  try{a.follow(SERIAL);await sleep(120);assert.equal(c.cmds.filter(x=>x===R.READ).length,1,'one shell on the hub, not one each tick');
    hung=false;release();await sleep(60);assert.ok(c.cmds.filter(x=>x===R.READ).length>=2,'reads again once it ends');assert.equal(heard.length,1);}
  finally{ctx.setTimeout=orig;}
});
hubTest('a hidden page, another hub open, or a failed read: no read and nothing heard, and it tries again',async()=>{
  const ctx=await load();ctx.document.hidden=true;const {a,c,heard}=actions(ctx);a.follow(SERIAL);await sleep(60);assert.equal(c.cmds.length,0);
  ctx.document.hidden=false;await sleep(60);assert.equal(heard.length,1);a.follow(null);
  const other=actions(ctx,{opened:{...cable(),serial:'other'}});other.a.follow(SERIAL);await sleep(60);assert.equal(other.c.cmds.length,0);other.a.follow(null);
  let fail=true;const flaky=cable({answer:cmd=>{if(fail)throw Error('gone');return cmd===R.READ?REAL:'';}}),f=actions(ctx,{c:flaky});
  f.a.follow(SERIAL);await sleep(60);assert.equal(f.heard.length,0);fail=false;await sleep(60);assert.equal(f.heard.length,1);f.a.follow(null);
});
