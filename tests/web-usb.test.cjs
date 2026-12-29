'use strict';
require('./no-robot.cjs');
// web/usb.js against a fake Tango and fake navigator.usb/locks: nothing here reaches a real Control Hub.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const deps=path.resolve(__dirname,'../.cache/simulation-deps/node_modules');
const available=fs.existsSync(path.join(deps,'esbuild'))&&fs.existsSync(path.join(deps,'@yume-chan/adb'));
const usbTest=(name,fn)=>test(name,{skip:available?false:'Build simulation dependencies first.'},fn);
const wire=path.resolve(__dirname,'../ui/ftc/robot-wire.js');

let code;
function bundle(){
  const fake={name:'fake-tango',setup(b){
    b.onResolve({filter:/^@yume-chan\//},a=>({path:a.path,namespace:'tango'}));
    b.onLoad({filter:/.*/,namespace:'tango'},a=>({contents:a.path.endsWith('credential-web')?'module.exports=__tango.AdbWebCredentialStore':'module.exports=__tango',loader:'js'}));
    // As tools/web.cjs: robot-config.js is a page global, and usb.js never uses it.
    b.onResolve({filter:/\/robot-config\.js$/},()=>({path:'rc',namespace:'page'}));
    b.onLoad({filter:/.*/,namespace:'page'},()=>({contents:'module.exports={}',loader:'js'}));
    // Until ui/ftc/robot-wire.js lands, a stand-in with the plan's httpRequest/httpParse/frame/unframe.
    if(!fs.existsSync(wire))b.onResolve({filter:/robot-wire\.js$/},()=>({path:'wire',namespace:'wire'}));
    b.onLoad({filter:/.*/,namespace:'wire'},()=>({loader:'js',contents:`const e=new TextEncoder(),d=new TextDecoder();
      module.exports={httpRequest:(m,p,b)=>e.encode(m+' '+p+' HTTP/1.1\\r\\nConnection: close\\r\\n\\r\\n'+(b||'')),
        httpParse(bytes){const t=d.decode(bytes),i=t.indexOf('\\r\\n\\r\\n');return {status:+/^HTTP\\/\\S+ (\\d+)/.exec(t)[1],text:t.slice(i+4)};},
        frame:p=>{const o=new Uint8Array(p.length+2);o[0]=p.length>>8;o[1]=p.length&255;o.set(p,2);return o;},
        unframe(b){const ps=[];let i=0;while(i+2<=b.length){const n=b[i]<<8|b[i+1];if(i+2+n>b.length)break;ps.push(b.subarray(i+2,i+2+n));i+=2+n;}return [ps,b.slice(i)];}};`}));
  }};
  return code??=require(path.join(deps,"esbuild")).build({entryPoints:[require.resolve('../web/usb.js')],bundle:true,write:false,format:'iife',
    globalName:'api',platform:'browser',target:'es2022',loader:{'.dex':'binary'},plugins:[fake]}).then(r=>r.outputFiles[0].text);
}

const UDP='  1: 0100007F:4E34 00000000:0000 07\n  2: 2B00A8C0:5194 00000000:0000 07\n',TCP_RELAY='  0: 0100007F:5195 00000000:0000 0A 0\n';
async function world({udp=UDP,tcp='',busy=false,relaySays='ready\n',devices,fast=1,userAgent,locks,BroadcastChannel}={}){
  const log=[],wire=[],sockets=[],stream=chunks=>new ReadableStream({start(c){for(const x of chunks)c.enqueue(x);if(chunks.close!==false)c.close();}});
  let held=false,lockOk=true;const listeners={},page={};
  const raw={productName:'Control Hub v1.0',vendorId:0x2207,productId:0x0011,async close(){w.open++;log.push('raw.close');},async reset(){log.push('reset');w.stuck=0;},
    // The hub's end of the cable. toHub, fromHub: the packet number each way that the hub is at; this computer starts at 0 at every open,
    // and a packet with the other number is taken off the cable and dropped. left: what the hub still has to say, and until it has been
    // read it takes nothing in. A whole hello is answered with one that repeats the size it asked for.
    configuration:{interfaces:[{interfaceNumber:0,alternate:{interfaceClass:255,interfaceSubclass:66,endpoints:[{direction:'out',endpointNumber:4},{direction:'in',endpointNumber:5}]}}]},
    async open(){wire.push('open');w.out=w.in=0;},async claimInterface(n){if(w.busy)throw new DOMException('Unable to claim interface.','NetworkError');if(w.claimError)throw w.claimError();wire.push('claim '+n);},
    // Closing the cable ends what waits on it, as in Chrome.
    async wait(){const open=w.open;await new Promise(r=>setTimeout(r,1));if(open!==w.open)throw new DOMException('The transfer was cancelled.','AbortError');},
    async transferOut(n,b){assert.equal(n,4);while(w.stuck||w.left.length)await raw.wait();if(w.wireError)throw w.wireError();
      const same=w.out===w.toHub;w.out^=1;if(!same)return void wire.push('lost '+b.byteLength);
      w.toHub^=1;wire.push('out '+b.byteLength);if(!b.byteLength)return;
      if(b.byteLength===24)w.head=new DataView(b.slice(0));else if(w.head){w.left.push(w.head,new DataView(new ArrayBuffer(0)),new DataView(new ArrayBuffer(118)));w.head=null;}else throw Error('half a hello');},
    async transferIn(n){assert.equal(n,5);for(;;){while(w.stuck||!w.left.length)await raw.wait();
      const data=w.left.shift(),same=w.in===w.fromHub;w.fromHub^=1;if(!same)continue;w.in^=1;wire.push('in '+data.byteLength);return {data};}}};
  const hub={serial:'HUB1',raw,async connect(){log.push('connect');return {};}};
  const phone={serial:'PHONE',raw:{productName:'Pixel 8',vendorId:0x18d1,productId:1},async connect(){log.push('connect phone');}};
  const adb={
    subprocess:{noneProtocol:{async spawnWaitText(cmd){if(w.shellWait)await w.shellWait;if(w.shellError)throw w.shellError();log.push('sh '+cmd.split(' ')[0]+(cmd.includes('/udp')?' udp':cmd.includes('/tcp')?' tcp':''));return cmd.includes('/udp')?w.udp:cmd.includes('/tcp')?w.tcp:w.says?.[cmd.split(' ')[0]]??'';},
      async spawn(cmd){log.push('spawn '+cmd);if(w.deaf==='spawn')return new Promise(()=>{});const out=new TextEncoder().encode(w.relaySays),chunks=[out];if(w.relaySays.includes('ready'))chunks.close=false;
        let end;const exited=new Promise(r=>{end=r;});return {output:stream(chunks),exited,kill(){log.push('kill relay');end();}};}}},
    async sync(){return {async write({filename,file}){const r=file.getReader();let n=0;for(;;){const {done,value}=await r.read();if(done)break;n+=value.length;}log.push(`push ${filename} ${n>0}`);},async dispose(){}};},
    async rm(p){log.push('rm '+p);},
    async createSocket(address){log.push('socket '+address);if(w.deaf===address)return new Promise(()=>{});if(w.refused?.includes(address))throw Error('Socket open failed');if(w.slowSocket&&address==='tcp:20885')await new Promise(r=>setTimeout(r,w.slowSocket));const written=[];let push;
      const readable=address==='tcp:8080'?stream([new TextEncoder().encode('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}')]):new ReadableStream({start(c){push=c;}});
      const s={address,written,push:b=>push.enqueue(b),end:()=>push.close(),readable,writable:new WritableStream({write(b){written.push(b);}}),async close(){log.push('close '+address);}};sockets.push(s);return s;},
    async close(){log.push('adb.close');if(w.hang)return new Promise(()=>{});}};
  let lost;adb.disconnected=new Promise(r=>{lost=r;});
  const w={log,wire,left:[],toHub:0,fromHub:0,open:0,sockets,udp,tcp,busy,relaySays,raw,devices,get held(){return held;},otherTab(){lockOk=false;},
    unplug(){listeners.disconnect?.({device:raw});},plug(){listeners.connect?.({device:raw});},lose(){lost();},
    // The page's own events (beforeunload, pagehide); returns whether the Leave site prompt was asked for.
    leave(name='beforeunload'){let asked=false;page[name]?.({preventDefault(){asked=true;}});return asked;}};
  // fast shortens every timer in usb.js, for the timeouts.
  const context={BroadcastChannel,console,DOMException,addEventListener:(n,fn)=>{page[n]=fn;},setTimeout:(f,ms)=>setTimeout(f,ms/fast),clearTimeout,TextEncoder,TextDecoder,ReadableStream,WritableStream,atob,Uint8Array,
    navigator:{userAgent,usb:{addEventListener:(n,fn)=>{listeners[n]=fn;}},
      locks:locks||{request(name,opts,cb){assert.equal(name,'torque-usb');assert.equal(opts.ifAvailable,true);
        if(held||!lockOk)return Promise.resolve(cb(null));held=true;return Promise.resolve(cb({name})).finally(()=>{held=false;});}}},
    __tango:{Adb:class {constructor(){return adb;}},AdbDaemonTransport:{authenticate:async()=>{log.push('hello');if(w.helloError)throw w.helloError();if(w.stuck)return new Promise(()=>{});return {close(){}};}},
      AdbWebCredentialStore:class {},
      AdbDaemonWebUsbDeviceManager:{BROWSER:{getDevices:async()=>w.devices??[phone,hub],requestDevice:async o=>{w.asked=o;return hub;}}}}};
  w.usb=vm.runInNewContext(await bundle()+';api',context).TorqueUsb;
  return w;
}
const tick=()=>new Promise(r=>setTimeout(r,10)),plain=v=>JSON.parse(JSON.stringify(v));

usbTest('devices() lists Control Hubs only and never opens one',async()=>{
  const w=await world();
  assert.deepEqual(JSON.parse(JSON.stringify(await w.usb.devices())),[{serial:'HUB1',name:'Control Hub v1.0'}]);
  assert.deepEqual(w.log,[]);assert.equal(w.held,false);
  assert.equal(await w.usb.choose(),'HUB1');assert.deepEqual(w.log,[]);
  assert.deepEqual(plain(w.asked),{filters:[{vendorId:0x2207,productId:0x0011}]},'the picker lists Control Hubs only');
});

usbTest('a command the cable is pulled under fails as disconnected, not as finished with no words',async()=>{
  for(const how of ['unplug','lose']){const w=await world(),hub=await w.usb.open('HUB1');let end;w.shellWait=new Promise(r=>{end=r;});
    const run=assert.rejects(hub.shell('pm install -r -g x'),e=>e.code==='disconnected',how);await tick();w[how]();await tick();end();
    await run;}
});
usbTest('a socket the hub never answers as the cable is pulled ends what waits on it, and the hub opens again',async()=>{
  // Tango leaves createSocket() waiting for ever when the link ends under it.
  for(const [deaf,ask] of [['shell',h=>h.shell('ls')],['shell',h=>h.robocol()],['spawn',h=>h.robocol()],['tcp:8080',h=>h.http('GET','/js/rcInfo.json')]])for(const how of ['unplug','lose']){
    const w=await world(),hub=await w.usb.open('HUB1');if(deaf==='shell')w.shellWait=new Promise(()=>{});else w.deaf=deaf;
    const run=ask(hub).then(()=>'answered',e=>e.code);await tick();w[how]();
    assert.equal(await Promise.race([run,new Promise(r=>setTimeout(r,1000,'still waiting'))]),'disconnected',deaf+' '+how);
    if(how==='unplug'){w.shellWait=w.deaf=null;assert.equal(await (await w.usb.open('HUB1')).shell('ls'),'');}}
});
usbTest('a second Control Hub opened while the first still opens waits for it, whether or not the first opens',async()=>{
  for(const fails of [false,true]){const w=await world(),hub=(serial,raw)=>({serial,raw:{...w.raw,...raw},async connect(){w.log.push('connect '+serial);return {};}});
    w.devices=[hub('HUB1',fails?{async open(){throw new DOMException('Access denied.','NetworkError');}}:{}),hub('HUB2')];
    const first=w.usb.open('HUB1').then(c=>c.serial,e=>e.code),second=w.usb.open('HUB2');
    assert.equal(await first,fails?'busy':'HUB1');assert.equal((await second).serial,'HUB2');assert.equal(w.usb.current().serial,'HUB2');}
});

usbTest('http opens one tcp:8080 socket per request and parses the reply',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1');
  assert.equal(hub.kind,'usb');assert.equal(hub.id,'usb:HUB1');assert.equal(w.held,true);
  assert.equal(await w.usb.open('HUB1'),hub,'a second press shares the open hub');
  for(let i=0;i<2;i++){const {status,text}=await hub.http('GET','/js/rcInfo.json');assert.deepEqual({status,text},{status:200,text:'{}'});}
  assert.equal(hub.host,'usb','robot-wire.js names the link by carrier.host');
  assert.deepEqual(w.log.filter(l=>l.includes('8080')),['socket tcp:8080','close tcp:8080','socket tcp:8080','close tcp:8080']);
  assert.match(new TextDecoder().decode(w.sockets[0].written[0]),/^GET \/js\/rcInfo\.json HTTP\/1\.1/);
});

usbTest('robocol() pushes the relay, waits for ready, deletes it, and callers share one start',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1');w.log.length=0;
  const [a,b]=await Promise.all([hub.robocol(),hub.robocol()]);
  const start=w.log.filter(l=>!l.startsWith('socket'));
  assert.deepEqual(start,['sh cat udp','sh cat tcp','push /data/local/tmp/deck-usb-relay.dex true',
    'spawn CLASSPATH=/data/local/tmp/deck-usb-relay.dex app_process /system/bin DeckUsbRelay','rm /data/local/tmp/deck-usb-relay.dex']);
  assert.equal(w.log.filter(l=>l==='socket tcp:20885').length,2);
  const got=[];a.onPacket(p=>got.push([...p]));a.send(new Uint8Array([7,8,9]));await tick();
  const sock=w.sockets.find(s=>s.address==='tcp:20885');
  assert.deepEqual([...sock.written[0]],[0,3,7,8,9]);
  sock.push(new Uint8Array([0,2,1,2,0]));sock.push(new Uint8Array([1,5]));await tick();
  assert.deepEqual(got,[[1,2],[5]]);
  await b.close();await hub.close();
  assert.ok(w.log.includes('kill relay'),'closing the hub ends the relay');assert.equal(w.held,false);
});

usbTest('push sends a file in 64 KB pieces and says how much has gone',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),sent=[];await hub.push('/data/local/tmp/app',new Uint8Array(150000),n=>sent.push(n));
  assert.deepEqual(sent,[65536,131072,150000]);assert.ok(w.log.includes('push /data/local/tmp/app true'));
});

usbTest('a relay already on the hub is reused, and a stopped Robot Controller is reported without writing',async()=>{
  let w=await world({tcp:TCP_RELAY}),hub=await w.usb.open('HUB1');await hub.robocol();
  assert.ok(!w.log.some(l=>/^(push|spawn|rm)/.test(l)));
  w=await world({udp:'  1: 0100007F:5194 00000000:0000 07\n'});hub=await w.usb.open('HUB1');
  await assert.rejects(hub.robocol(),/Robot Controller app isn't running/);
  // No app at all (an update cut between the removal and the install), once Android has started.
  w=await world({udp:''});hub=await w.usb.open('HUB1');w.says={getprop:'1\n'};
  await assert.rejects(hub.robocol(),e=>e.code==='rc'&&e.message==='This Control Hub has no Robot Controller app. Open Drive, open the Driver Station’s menu and press Update Robot Controller.');
  w.says={getprop:'1\n',pm:'package:/data/app/base.apk\n'};await assert.rejects(hub.robocol(),/Robot Controller app isn't running/);
  w.says={};await assert.rejects(hub.robocol(),/Robot Controller app isn't running/);
  assert.ok(!w.log.some(l=>/^(push|spawn)/.test(l)));
});

usbTest('a relay that will not start is killed and its file still deleted',async()=>{
  const w=await world({relaySays:'Exception in thread main\n'}),hub=await w.usb.open('HUB1');
  await assert.rejects(hub.robocol(),/couldn't run Torque's USB relay\. Exception/);
  assert.deepEqual(w.log.slice(-2),['kill relay','rm /data/local/tmp/deck-usb-relay.dex']);
});

usbTest('a busy cable names the programs to quit and lets go of the lock',async()=>{
  const w=await world({busy:true});
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='busy'&&/desktop Torque, REV Hardware Client and Android Studio, run adb kill-server/.test(e.message));
  assert.equal(w.held,false);assert.ok(w.log.includes('raw.close'));
  w.busy=false;assert.equal((await w.usb.open('HUB1')).serial,'HUB1');
});

usbTest('a click during a passive open retries a busy interface before the first USB transfer',async()=>{
  const w=await world({fast:20});
  const claim=w.raw.claimInterface;
  let clicked,attempts=0;
  w.raw.claimInterface=async n=>{
    assert.ok(w.held,'the tab keeps its lock');
    assert.equal(w.open,attempts,'the last handle has been closed');
    if(!attempts)clicked=w.usb.open('HUB1',true);
    if(++attempts<=2)throw new DOMException('Busy',attempts===1?'NetworkError':'SecurityError');
    await claim(n);
  };
  const passive=w.usb.open('HUB1'),hub=await passive;
  assert.equal(clicked,passive);
  assert.equal(hub.serial,'HUB1');
  assert.deepEqual(w.wire.slice(0,4),['open','open','open','claim 0']);
  assert.deepEqual(w.log,['raw.close','raw.close','connect','hello']);
  await hub.close();
});

usbTest('only explicit opens retry, within a budget, and a permanent busy never sends a packet',async()=>{
  const w=await world({busy:true,fast:50});
  await assert.rejects(w.usb.open('HUB1'),{code:'busy'});
  assert.deepEqual(w.wire,['open']);
  w.wire.length=0;
  await assert.rejects(w.usb.open('HUB1',true),{code:'busy'});
  assert.ok(w.wire.length>1&&w.wire.length<=11);
  assert.ok(w.wire.every(event=>event==='open'));
  assert.equal(w.held,false);
});

usbTest('a busy retry stops if the selected device goes away or the page starts leaving',async()=>{
  for(const reason of ['disconnected','leaving']){
    const w=await world({busy:true,fast:10});
    const open=w.usb.open('HUB1',true);
    await tick();
    if(reason==='disconnected')w.devices=[];else void w.usb.release();
    await assert.rejects(open,{code:reason});
    assert.deepEqual(w.wire,['open']);
    assert.equal(w.held,false);
  }
});

usbTest('an error after claiming USB does not replay the handshake even on a click',async()=>{
  const w=await world({fast:10});
  w.helloError=()=>new DOMException('Access denied','NetworkError');
  await assert.rejects(w.usb.open('HUB1',true),{code:'usb'});
  assert.deepEqual(w.log,['connect','hello','raw.close']);
  assert.equal(w.held,false);
});

usbTest('another tab holding the hub is refused before the cable is touched',async()=>{
  const w=await world();w.otherTab();
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='tab'&&/Another Torque tab/.test(e.message));
  assert.deepEqual(w.log,[]);
});

usbTest('unplugging drops the hub, the relay and the lock',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1');await hub.robocol();
  w.unplug();await tick();
  assert.ok(w.log.includes('kill relay'));assert.ok(w.log.includes('adb.close'));assert.equal(w.held,false);
  await assert.rejects(hub.http('GET','/js/rcInfo.json'),e=>e.code==='disconnected');
  assert.notEqual(await w.usb.open('HUB1'),hub,'plugging back in starts clean');
});

usbTest('crowded() counts stations on the relay port',async()=>{
  const w=await world({tcp:'  0: 0100007F:5195 0100007F:A000 01 0\n  1: 0100007F:5195 0100007F:A001 03 0\n'}),hub=await w.usb.open('HUB1');
  assert.equal(await hub.hooks.crowded(),true);w.tcp=TCP_RELAY;assert.equal(await hub.hooks.crowded(),false);
});

usbTest('close() lets go of the hub at once when idle, and after the last Driver Station link ends when not',async()=>{
  let w=await world(),hub=await w.usb.open('HUB1');
  assert.equal(w.usb.current(),hub);
  assert.equal(w.usb.close(),true);await tick();
  assert.equal(w.held,false);assert.equal(w.usb.current(),null);assert.equal(w.usb.close(),false);
  w=await world();hub=await w.usb.open('HUB1');const link=await hub.robocol();
  w.usb.close();await hub.http('GET','/js/rcInfo.json');await tick();
  assert.equal(w.held,true,'a session on the hub is never cut off');assert.equal(w.usb.current(),hub);
  await link.close();await tick();
  assert.equal(w.held,false);assert.ok(w.log.includes('kill relay'));
  w=await world();hub=await w.usb.open('HUB1');const again=await hub.robocol();
  w.usb.close();assert.equal(await w.usb.open('HUB1'),hub,'opening it again keeps it');await again.close();await tick();
  assert.equal(w.held,true);
});

usbTest('an ADB link that ends drops the hub, and a hub gone while opening is let go',async()=>{
  let w=await world();const hub=await w.usb.open('HUB1');
  w.lose();await tick();
  assert.equal(w.held,false);assert.equal(w.usb.current(),null);
  await assert.rejects(hub.shell('true'),e=>e.code==='disconnected');
  w=await world();w.devices=[];
  // getDevices is asked twice: once to find the hub, then again before keeping it.
  let n=0;const list=w.devices;Object.defineProperty(w,'devices',{get:()=>n++?list:undefined});
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='disconnected');
  assert.equal(w.held,false);assert.ok(w.log.includes('adb.close'));assert.equal(w.usb.current(),null);
});

usbTest('a relay socket that arrives after its timeout is closed',async()=>{
  const w=await world({fast:100}),hub=await w.usb.open('HUB1');w.slowSocket=100;
  await assert.rejects(hub.robocol(),/didn't take the connection/);
  await new Promise(r=>setTimeout(r,150));
  assert.ok(w.log.includes('close tcp:20885'));
});

usbTest('a close that hangs on a gone hub still lets go of the lock',async()=>{
  const w=await world({fast:100});await w.usb.open('HUB1');w.hang=true;
  w.unplug();await tick();
  assert.equal(w.held,false);
  await new Promise(r=>setTimeout(r,30));assert.ok(w.log.includes('raw.close'),'the next close still runs after a second');
});
usbTest('a let-go asked for while the hub opens is cancelled by a later open of it',async()=>{
  const w=await world();
  const first=w.usb.open('HUB1');     // Connect USB on Drive
  assert.equal(w.usb.close(),true);   // a watch tick off the robot pages while it opens
  const c=await w.usb.open('HUB1');   // Setup's read shares the open after coming back
  await first;
  assert.equal(await c.shell('ls'),'');assert.equal(await c.shell('getprop'),'','still open for Setup');
});
usbTest('a let-go asked for while the hub opens happens once it has opened',async()=>{
  const w=await world();const opened=w.usb.open('HUB1');assert.equal(w.usb.close(),true);const c=await opened;
  await assert.rejects(c.shell('ls'),e=>e.code==='disconnected');
});
usbTest('a hub at either packet number, with nothing or with an old answer still to say, is let in at the first try',async()=>{
  for(const toHub of [0,1])for(const fromHub of [0,1])for(const old of [false,true]){
    const w=await world(),was=new DataView(new ArrayBuffer(24));was.setUint32(0,0x4e584e43,true);was.setUint32(8,3,true);
    Object.assign(w,{toHub,fromHub,left:old?[new DataView(new ArrayBuffer(118)),was,new DataView(new ArrayBuffer(118))]:[]});
    await w.usb.open('HUB1');const at=JSON.stringify({toHub,fromHub,old});
    assert.deepEqual(w.log.filter(l=>/connect|hello|close|reset/.test(l)),['connect','hello'],at);assert.equal(w.left.length,0,at);
    assert.deepEqual([w.out,w.in],[w.toHub,w.fromHub],at+': in step for what comes next');
  }
});
usbTest('a hub left waiting on half a packet is reset and let in',async()=>{
  const w=await world({fast:20});w.stuck=1;
  const c=await w.usb.open('HUB1');assert.deepEqual(w.log.filter(l=>/hello|reset/.test(l)),['reset','hello']);
  assert.equal(await c.shell('ls'),'');
});
usbTest('a hub that still doesn’t answer after the reset says to plug it in again, without permission steps',async()=>{
  const w=await world({fast:200});w.stuck=1;w.raw.reset=async()=>{w.log.push('reset');};
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='unanswered'&&/Unplug the USB-C cable/.test(e.message));
  assert.equal(w.held,false,'lets go of the hub');
});
usbTest('where Chrome can’t reset a hub (Windows), a stuck hub says to plug it in again without a long wait',async()=>{
  const w=await world({fast:200});w.stuck=1;w.raw.reset=async()=>{w.log.push('reset');throw Object.assign(Error('reset'),{name:'NetworkError'});};
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='unanswered'&&!/reset/.test(e.message)&&/Unplug the USB-C cable/.test(e.message));
});
usbTest('letting go before a reload waits for work on the hub, then closes it',async()=>{
  const w=await world();const c=await w.usb.open('HUB1');let done=false;
  const work=c.shell('ls').then(()=>{done=true;});await w.usb.release();assert.ok(done,'the read finished first');assert.equal(w.held,false);await work;
});
usbTest('a read during the let-go doesn’t keep the hub',async()=>{
  const w=await world();const c=await w.usb.open('HUB1');const work=c.shell('ls');const going=w.usb.release(2000);
  await w.usb.open('HUB1');await work;await going;assert.equal(w.held,false);
});
usbTest('no new open while Torque lets go to reload',async()=>{
  const w=await world();await w.usb.open('HUB1');await w.usb.release(2000);
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='leaving');assert.equal(w.held,false);
});

const LOST=/^The Control Hub's USB link dropped\. Torque connects again by itself\. If it doesn't, unplug the USB-C cable from the Control Hub and plug it back in\.$/;
usbTest('tcp() carries data both ways and says when it ends',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),link=await hub.tcp(20886);
  const sock=w.sockets.find(s=>s.address==='tcp:20886'),got=[];link.onData(b=>got.push([...b]));
  assert.equal(await link.write(new Uint8Array([1,2])),true);assert.deepEqual([...sock.written[0]],[1,2]);
  sock.push(new Uint8Array([3]));await tick();assert.deepEqual(got,[[3]]);
  let ends=0;link.onClose(()=>ends++);sock.end();await tick();assert.equal(ends,1);
  link.onClose(()=>ends++);assert.equal(ends,2,'a late listener runs at once');
  const again=await hub.tcp(20886);let shut=0;again.onClose(()=>shut++);await again.close();assert.equal(shut,1);
  w.usb.close();await tick();assert.equal(w.held,false,'links that ended no longer keep the hub');
});
usbTest('tcp() on a port nobody listens on is refused, plainly',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1');w.refused=['tcp:20886'];
  await assert.rejects(hub.tcp(20886),e=>e.code==='refused'&&e.message==='Nothing is listening on the robot\'s port 20886.');
  assert.equal(w.usb.current(),hub,'the hub stays open');
});
usbTest('robocol() links say when they end',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),link=await hub.robocol();let ends=0;link.onClose(()=>ends++);
  w.sockets.find(s=>s.address==='tcp:20885').end();await tick();assert.equal(ends,1);
  const b=await hub.robocol();b.onClose(()=>ends++);await b.close();assert.equal(ends,2);
});
usbTest('onChange tells of plugs, unplugs, opens and drops, and a throwing listener harms nothing',async()=>{
  const w=await world(),seen=[];w.usb.onChange(()=>{throw Error('listener');});const off=w.usb.onChange(e=>seen.push(e.why));
  w.plug();await w.usb.open('HUB1');w.unplug();await tick();
  assert.deepEqual(seen,['plugged','opened','dropped','unplugged']);
  await w.usb.open('HUB1');w.usb.close();assert.deepEqual(seen.slice(-2),['opened','dropped']);
  off();w.plug();assert.equal(seen.length,6);
});
usbTest('a USB transfer error mid-call drops the hub with plain words',async()=>{
  let w=await world(),hub=await w.usb.open('HUB1');
  w.shellError=()=>new DOMException("Failed to execute 'transferOut' on 'USBDevice': A transfer error has occurred.",'NetworkError');
  await assert.rejects(hub.shell('ls'),e=>e.code==='disconnected'&&LOST.test(e.message));
  await tick();assert.equal(w.held,false);assert.equal(w.usb.current(),null);assert.ok(w.log.includes('adb.close'));
  // A plain error followed by the ADB link ending is a drop too; one with the hub still there is passed on as it is.
  w=await world();hub=await w.usb.open('HUB1');w.shellError=()=>{setTimeout(()=>w.lose(),5);return Error('stream closed');};
  await assert.rejects(hub.shell('ls'),e=>e.code==='disconnected'&&LOST.test(e.message));
  w=await world();hub=await w.usb.open('HUB1');w.shellError=()=>Error('plain');
  await assert.rejects(hub.shell('ls'),e=>!e.code&&e.message==='plain');assert.equal(w.usb.current(),hub);
});
usbTest('leaving asks first only while work runs, and stops new packets on open links for a moment',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),link=await hub.robocol(),debug=await hub.tcp(20886);
  assert.equal(w.leave(),false,'an idle open link never asks');
  let go;w.shellWait=new Promise(r=>{go=r;});const work=hub.shell('ls');await tick();
  assert.equal(w.leave(),true,'a running read asks');go();await work;w.shellWait=null;assert.equal(w.leave(),false);
  const sock=w.sockets.find(s=>s.address==='tcp:20885'),n=sock.written.length;w.leave('pagehide');
  link.send(new Uint8Array([1]));assert.equal(await debug.write(new Uint8Array([1])),false);await tick();assert.equal(sock.written.length,n);
});
usbTest('Chrome’s own words never reach a student when the hello fails, and only Torque’s word codes pass',async()=>{
  const w=await world(),transfer=()=>new DOMException("Failed to execute 'transferOut' on 'USBDevice': A transfer error has occurred.",'NetworkError');
  for(const at of ['helloError','wireError']){Object.assign(w,{helloError:null,wireError:null,[at]:transfer});
    await assert.rejects(w.usb.open('HUB1'),e=>e.code==='usb'&&/^Torque couldn't open the Control Hub over USB\./.test(e.message)&&/then try again\.$/.test(e.message),at);
    assert.equal(w.held,false);}
});
usbTest('Access denied from Chrome when another program holds the hub (Windows) is the busy message, not a permission problem',async()=>{
  for(const name of ['SecurityError','NetworkError']){
    const w=await world();w.claimError=()=>new DOMException('Access denied.',name);
    await assert.rejects(w.usb.open('HUB1'),e=>e.code==='busy'&&/run adb kill-server in a terminal, then try again\.$/.test(e.message),name);
    assert.equal(w.held,false);
  }
});
usbTest('on Windows a refused claim also names the missing USB driver, as a busy hub does elsewhere',async()=>{
  const userAgent='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
  for(const name of ['SecurityError','NetworkError']){
    const w=await world({userAgent});w.claimError=()=>new DOMException('Access denied.',name);
    await assert.rejects(w.usb.open('HUB1'),e=>e.code==='busy'&&/^Windows won’t let Chrome use the Control Hub\./.test(e.message)&&/adb kill-server/.test(e.message)&&/restart this computer instead.*SDK Manager \(Google USB Driver\).*and try again\.$/.test(e.message),name);
    assert.equal(w.held,false);
  }
  const w=await world({userAgent,busy:true});
  await assert.rejects(w.usb.open('HUB1'),e=>e.code==='busy'&&/Google USB Driver/.test(e.message));
});
usbTest('a hub that is really gone says to plug it back in; a link that dropped with the hub there says Torque connects again',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1');w.devices=[];
  w.shellError=()=>new DOMException("Failed to execute 'transferIn' on 'USBDevice': The device was disconnected.",'NotFoundError');
  await assert.rejects(hub.shell('ls'),e=>e.code==='disconnected'&&e.message==='The Control Hub disconnected. Plug it back in with USB-C, then try again.');
});
usbTest('functions registered with onLeave send on pagehide before the hush',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),link=await hub.robocol();
  const off=w.usb.onLeave(()=>link.send(new Uint8Array([9])));w.usb.onLeave(()=>{throw Error('listener');});
  const sock=w.sockets.find(s=>s.address==='tcp:20885'),n=sock.written.length;
  w.leave('pagehide');link.send(new Uint8Array([1]));await tick();
  assert.deepEqual(sock.written.slice(n).map(b=>[...b]),[[0,1,9]],'the STOP goes out, and a later send is hushed');
  off();
});
usbTest('Stay on the Leave site prompt stops nothing and hushes nothing',async()=>{
  const w=await world(),hub=await w.usb.open('HUB1'),link=await hub.robocol();let left=0;w.usb.onLeave(()=>left++);
  let go;w.shellWait=new Promise(r=>{go=r;});const work=hub.shell('ls');await tick();
  const sock=w.sockets.find(s=>s.address==='tcp:20885'),n=sock.written.length;
  assert.equal(w.leave('beforeunload'),true,'a running read asks first');
  link.send(new Uint8Array([5]));await tick();
  assert.equal(left,0,'nothing is stopped while the person may still choose Stay');
  assert.deepEqual(sock.written.slice(n).map(b=>[...b]),[[0,1,5]],'and the link carries on sending');
  go();await work;
});

usbTest('three tabs share the cable on request, never during work or a live session',async()=>{
  const tabs=[];let held=false;
  class Channel{
    constructor(){tabs.push(this);}
    postMessage(data){for(const tab of tabs)if(tab!==this)tab.onmessage({data});}
  }
  const locks={async request(name,opts,cb){if(held)return cb(null);held=true;try{return await cb({name});}finally{held=false;}}};
  const tab=()=>world({locks,BroadcastChannel:Channel,fast:20});
  const a=await tab(),b=await tab(),c=await tab();
  let working=true;a.usb.onYield(()=>!working);b.usb.onYield(()=>true);
  const hub=await a.usb.open('HUB1');
  await assert.rejects(b.usb.open('HUB1',true),{code:'tab'});
  assert.equal(a.usb.current(),hub);
  working=false;
  await assert.rejects(c.usb.open('HUB1'),{code:'tab'});
  const link=await hub.tcp(20886);
  await assert.rejects(c.usb.open('HUB1',true),{code:'tab'});
  await link.close();
  await b.usb.open('HUB1',true);assert.equal(a.usb.current(),null);
  await c.usb.open('HUB1',true);assert.equal(b.usb.current(),null);
  assert.equal(c.usb.current().serial,'HUB1');c.usb.close();
});
