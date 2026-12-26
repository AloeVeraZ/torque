'use strict';
require('./no-robot.cjs');
// ui/ftc/robot-wire.js on a fake carrier: a simulated Control Hub over an in-memory link and a scripted web server, so no
// socket, ADB or real robot is ever touched.
const {test}=require('node:test'),assert=require('node:assert/strict');
const W=require('../ui/ftc/robot-wire.js'),{SimController,CONFIG_XML}=require('../tools/ftc-sim.cjs');
const enc=s=>new TextEncoder().encode(s),join=(...a)=>{const out=new Uint8Array(a.reduce((n,x)=>n+x.length,0));let o=0;for(const x of a){out.set(x,o);o+=x.length;}return out;};

// sim: the simulated hub's options. lose(packet, from): true drops a decoded packet on its way ('ds' to the robot, 'rc' back).
function carrier(kind='wifi',{info={deviceName:'1234-RC',revHubNamesAndVersions:[]},sim:options={},lose=()=>false}={}){
  // One simulated hub for every link, so what a session saves is there for the next.
  const R=require('../ui/ftc/robocol.js'),seen={opened:0,closed:0,http:[],links:[]},listeners=new Set(),sim=new SimController({...options,send:bytes=>{if(!lose(R.decode(bytes),'rc'))setImmediate(()=>{for(const fn of [...listeners])fn(bytes);});}}).start();
  return {seen,sim,kind,host:kind==='usb'?'usb':'192.168.43.1',stop:()=>sim.stop(),
    http:async(method,path)=>{seen.http.push(method+' '+path);return path==='/js/rcInfo.json'?{status:200,text:JSON.stringify(info)}:{status:404,text:''};},
    robocol:async()=>{seen.opened++;const mine=new Set(),ends=new Set();let closed=false;
      const link={send:bytes=>{if(!closed&&!lose(R.decode(bytes),'ds'))setImmediate(()=>sim.receive(bytes));},onPacket(fn){const f=b=>{if(!closed)fn(b);};listeners.add(f);mine.add(f);return()=>{listeners.delete(f);mine.delete(f);};},
        onClose(fn){ends.add(fn);},end(why){if(closed)return;closed=true;for(const f of mine)listeners.delete(f);for(const fn of ends)fn(why);},
        async close(){if(!closed)seen.closed++;link.end();}};seen.links.push(link);return link;}};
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

const {RobotConfig:C}={RobotConfig:require('../ui/ftc/robot-config.js')};
const command=(p,name)=>p.type===4&&!p.acknowledged&&p.name===name;

// Over Wi-Fi a 47 KB save can go missing a few times while the robot's other packets still come. Before, the station gave up
// after about 2.2 s whatever the wait, and the student read "The robot did not take CMD_SAVE_CONFIGURATION.".
test('a save the robot takes only after 3 s is still saved',async t=>{
  let first=0;const c=carrier('wifi',{lose:(p,from)=>from==='ds'&&command(p,'CMD_SAVE_CONFIGURATION')&&Date.now()-(first||=Date.now())<3000});t.after(()=>c.stop());
  assert.deepEqual(await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{restart:false}),{name:'spare',devices:10,restarted:false});
  assert.ok(c.sim.configurations.some(x=>x.name==='spare'));
});

test('a save, activation or delete the robot never answers says so in plain words',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='ds'&&/^CMD_(SAVE|ACTIVATE|DELETE)_CONFIGURATION$/.test(p.name)&&!p.acknowledged});t.after(()=>c.stop());
  const plain=e=>!/CMD_|Configure Robot/.test(e.message);
  await assert.rejects(W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{timeout:1500,restart:false}),e=>plain(e)&&/did not answer while saving “spare”\. Your changes are still here\. Check that the robot is on and connected, then try again\./.test(e.message));
  await assert.rejects(W.activateConfiguration(c,'competition',{timeout:1500}),e=>plain(e)&&/making “competition” active/.test(e.message));
  await assert.rejects(W.deleteConfiguration(c,'competition',{timeout:1500}),e=>plain(e)&&/deleting “competition”/.test(e.message));
});

// "Robot v1.2", made on a Driver Hub, is not a name Torque gives, but Save writes over it on the robot that has it.
test('a configuration the robot already has under a Driver Hub name can be saved over',async t=>{
  const c=carrier('wifi',{sim:{configurations:[{name:'Robot v1.2',xml:CONFIG_XML}],active:'Robot v1.2'}});t.after(()=>c.stop());
  assert.deepEqual(await W.writeConfiguration(c,{name:'Robot v1.2',xml:CONFIG_XML,replace:true},{restart:false}),{name:'Robot v1.2',devices:10,restarted:false});
  await assert.rejects(W.writeConfiguration(c,{name:'Robot v1.3',xml:CONFIG_XML,replace:true},{restart:false}),/letters, digits, spaces/,'only a name the robot has');
  await assert.rejects(W.writeConfiguration(c,{name:'Robot v1.2',xml:CONFIG_XML},{restart:false}),/letters, digits, spaces/,'and only to replace it');
  await assert.rejects(W.writeConfiguration(c,{name:'a;b',xml:CONFIG_XML,replace:true},{restart:false}),/letters, digits, spaces/);
});

// base: the file the changes started from. Before, a Driver Hub's change made meanwhile, or another robot's whole file, was written over.
test('a save over a file that is not the one it started from writes nothing',async t=>{
  const theirs=CONFIG_XML.replace('name="intake"','name="intakeRenamed"'),mine=CONFIG_XML.replace('name="shooter"','name="shooterRenamed"');assert.ok(theirs!==CONFIG_XML&&mine!==CONFIG_XML);
  const c=carrier('wifi',{sim:{configurations:[{name:'robot',xml:theirs}],active:'robot'}});t.after(()=>c.stop());
  const save=(xml,base,name='robot')=>W.writeConfiguration(c,{name,xml,replace:true,base,active:'robot'},{restart:false}),has=()=>c.sim.configurations.find(x=>x.name==='robot').xml,other=/is not the one Torque read.*Nothing was written\./;
  await assert.rejects(save(mine,CONFIG_XML),other);await assert.rejects(save(mine,null),other,'nor as a new one');await assert.rejects(save(mine,CONFIG_XML,'elsewhere'),other,'nor on a robot without that file');assert.equal(has(),theirs);
  assert.equal((await save(mine,theirs.replace('Control Hub Portal','My Portal'))).devices,10,'a hub’s name alone is no difference');assert.equal(has(),mine);
  assert.equal((await save(mine,CONFIG_XML)).devices,10,'already there: the answer to the first save was lost');
  assert.equal((await save(CONFIG_XML,null,'new one')).devices,10,'a new one the robot has not got');
  const cam=s=>C.withWebcams(CONFIG_XML,[{name:'Webcam 1',serial:s}]);c.sim.configurations.find(x=>x.name==='robot').xml=cam('NEW');await assert.rejects(save(cam('OLD').replace('name="shooter"','name="s2"'),cam('OLD')),other,'another camera under the same name');
});

// The first save landed and its answer was lost; more was changed since. The robot has a file from these changes, so the next save goes through.
test('a save knows the file an unanswered save before it left on the robot',async t=>{
  const [A,B,D]=['A','B','D'].map(x=>CONFIG_XML.replace('name="shooter"',`name="shooter${x}"`));
  const c=carrier('wifi',{sim:{configurations:[{name:'robot',xml:A}],active:'robot'}});t.after(()=>c.stop());
  const save=(xml,base)=>W.writeConfiguration(c,{name:'robot',xml,replace:true,base},{restart:false}),other=/is not the one Torque read/;
  await assert.rejects(save(D,[CONFIG_XML,B]),other,'one it never sent is still another file');
  assert.equal((await save(D,[CONFIG_XML,A,B])).devices,10,'the first landed, the second never arrived');
  assert.equal((await save(A,[null,D])).devices,10,'and for a new one made from a scan');await assert.rejects(save(B,[null]),other);
});

// Which configuration is active may have changed since Setup read it, and a save makes its own active.
test('a save never takes another configuration’s place as the active one unasked',async t=>{
  const c=carrier('wifi',{sim:{configurations:[{name:'robot',xml:CONFIG_XML},{name:'second',xml:CONFIG_XML}],active:'second'}});t.after(()=>c.stop());
  const save=o=>W.writeConfiguration(c,{name:'robot',xml:CONFIG_XML,replace:true,...o},{restart:false}),now=/“second” is the robot’s active configuration now, so nothing was written/;
  await assert.rejects(save({base:CONFIG_XML}),now);await assert.rejects(save({base:CONFIG_XML,active:'robot'}),now);assert.equal(c.sim.active,'second');
  // Nor does a new one made from a scan, unless the student said so. On a robot with nothing active it goes through.
  await assert.rejects(save({name:'new',base:null}),now);assert.equal(c.sim.active,'second');assert.equal(c.sim.configurations.length,2);
  await save({name:'new',base:null,active:'second'});assert.equal(c.sim.active,'new');c.sim.active='second';
  await save({base:CONFIG_XML,active:'second'});assert.equal(c.sim.active,'robot');
  c.sim.configurations.splice(0);c.sim.active='No Config Set';await save({name:'first',base:null});assert.equal(c.sim.active,'first');
});

test('the active configuration is read wherever it is listed, asked for again once, and still listed when it cannot be read',async t=>{
  const many=Array.from({length:26},(_,i)=>({name:'old'+i,xml:CONFIG_XML})),c=carrier('wifi',{sim:{configurations:[...many,{name:'on',xml:CONFIG_XML}],active:'on'}});t.after(()=>c.stop());
  let bad=0;const sim=c.sim,handle=sim.handle.bind(sim);sim.handle=(name,extra)=>name==='CMD_REQUEST_PARTICULAR_CONFIGURATION'&&/"on"/.test(extra)&&bad-->0?sim.command(name+'_RESP',''):handle(name,extra);
  let r=await W.readConfigurations(c);assert.ok(r.files.on);assert.equal(r.configurations.length,25);
  bad=1;r=await W.readConfigurations(c);assert.ok(r.files.on,'asked again');
  bad=9;r=await W.readConfigurations(c);assert.equal(r.files.on,undefined);assert.ok(r.configurations.includes('on'));assert.equal(r.active.name,'on');
});

test('a save over a file the robot does not send back first writes nothing',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='rc'&&p.name==='CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP'});t.after(()=>c.stop());const was=c.sim.commands.length;
  await assert.rejects(W.writeConfiguration(c,{name:'competition',xml:CONFIG_XML,replace:true,base:CONFIG_XML},{timeout:1000,restart:false}),/Your changes are still here/);
  assert.ok(!c.sim.commands.slice(was).some(x=>x.name==='CMD_SAVE_CONFIGURATION'));
});

// The save is on the robot and read back; only the restart after it went unanswered. That is not a failed save.
test('a verified save whose restart is not answered is saved, and says it did not restart',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='ds'&&command(p,'CMD_RESTART_ROBOT')});t.after(()=>c.stop());
  assert.deepEqual(await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{timeout:1000}),{name:'spare',devices:10,restarted:false});
  const d=carrier();t.after(()=>d.stop());assert.deepEqual(await W.writeConfiguration(d,{name:'spare',xml:CONFIG_XML}),{name:'spare',devices:10,restarted:true});
});

// Saving over the active configuration can read back the old file for a moment; the next read has the new one.
test('a save that first reads back the old file is read again',async t=>{
  const c=carrier();t.after(()=>c.stop());const sim=c.sim,handle=sim.handle.bind(sim);let reads=0;
  sim.handle=(name,extra)=>{if(name==='CMD_REQUEST_PARTICULAR_CONFIGURATION'&&++reads===1)return sim.command(name+'_RESP',CONFIG_XML);return handle(name,extra);};
  const xml=CONFIG_XML.replace(/name="([a-z]\w*)"/i,'name="$1two"');assert.notEqual(xml,CONFIG_XML);
  assert.deepEqual(await W.writeConfiguration(c,{name:'competition',xml,replace:true},{restart:false}),{name:'competition',devices:10,restarted:false});assert.ok(reads>=2);
});

// A link that closes (the cable pulled, the relay restarted, the Wi-Fi helper's 409) ends the session at once, with why.
test('a link that closes mid-session ends it at once with the reason',async t=>{
  for(const [kind,why,want] of [['usb',undefined,/Control Hub disconnected from the USB cable/],['wifi','The USB cable has this robot. Unplug it to use Wi-Fi.',/The USB cable has this robot\. Unplug/]]){
    const c=carrier(kind,{lose:(p,from)=>from==='rc'&&p.name==='CMD_SCAN_RESP'});t.after(()=>c.stop());const began=Date.now();
    setTimeout(()=>c.seen.links[0].end(why),400);
    await assert.rejects(W.scanDevices(c,{live:[]}),want);assert.ok(Date.now()-began<3000,`at once, not after the 20 s wait (${Date.now()-began} ms)`);
  }
});

// The robot saved it and made it active, but its answer to the save never came within the wait: read back, that is a save.
// The same silence over a file that did not change is still not called saved.
test('a save whose answer is lost but that the robot has is saved; one it does not have still fails',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='rc'&&p.acknowledged&&p.name==='CMD_SAVE_CONFIGURATION'});t.after(()=>c.stop());
  assert.deepEqual(await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{timeout:1500,restart:false}),{name:'spare',devices:10,restarted:false});
  const xml=CONFIG_XML.replace(/name="([a-z]\w*)"/i,'name="$1two"');
  assert.deepEqual(await W.writeConfiguration(c,{name:'competition',xml,replace:true},{timeout:1500,restart:false}),{name:'competition',devices:10,restarted:false});
  const d=carrier('wifi',{lose:(p,from)=>from==='ds'&&command(p,'CMD_SAVE_CONFIGURATION')});t.after(()=>d.stop());
  await assert.rejects(W.writeConfiguration(d,{name:'competition',xml:CONFIG_XML,replace:true},{timeout:1500,restart:false}),/did not answer while saving “competition”\. Your changes are still here/);
});

test('a request the robot never answers is said in plain words, with the command kept for logs',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='rc'&&p.name==='CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP'});t.after(()=>c.stop());
  await W.session(c,async({ask})=>{await assert.rejects(ask('CMD_REQUEST_PARTICULAR_CONFIGURATION',JSON.stringify({name:'competition'}),500),e=>e.command==='CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP'&&/^The robot did not answer while Torque read the configuration “competition”\. Check that the robot is on/.test(e.message)&&!/CMD_/.test(e.message));});
});

// Over Wi-Fi the helper runs inside the Robot Controller app, so the restart after a save closes the link. A save already read back is
// saved: that close is the restart, not a failure. The same for activate.
test('a link that closes as the robot restarts after a verified save or activation is not an error',async t=>{
  let c;c=carrier('wifi',{lose:(p,from)=>{if(from==='ds'&&command(p,'CMD_RESTART_ROBOT'))setTimeout(()=>c.seen.links.at(-1).end('The Wi-Fi link closed.'));return false;}});t.after(()=>c.stop());
  const out=await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML});assert.equal(out.name,'spare');assert.equal(typeof out.restarted,'boolean');
  const on=await W.activateConfiguration(c,'competition');assert.equal(on.name,'competition');assert.equal(typeof on.restarted,'boolean');
});

// The read of the file as it was went unanswered and so did the save: the robot's old file, alike in names and ports, must not pass for it.
test('a lost save over a file Torque could not read first stays unsaved',async t=>{
  // Every copy of the robot's answer to that first read is lost (the robot sends it again until taken), up to the save.
  let saving=false;const c=carrier('wifi',{lose:(p,from)=>{if(from==='ds'&&command(p,'CMD_SAVE_CONFIGURATION')){saving=true;return true;}return from==='rc'&&p.name==='CMD_REQUEST_PARTICULAR_CONFIGURATION_RESP'&&!saving;}});t.after(()=>c.stop());
  await assert.rejects(W.writeConfiguration(c,{name:'competition',xml:CONFIG_XML,replace:true},{timeout:1500,restart:false}),/did not answer while saving “competition”/);
});

// A restart is not sent again for the whole wait: a second copy after the robot came back could restart it twice.
test('the restart after a save is tried for about 2 s only',async t=>{
  const c=carrier('wifi',{lose:(p,from)=>from==='rc'&&p.acknowledged&&p.name==='CMD_RESTART_ROBOT'});t.after(()=>c.stop());
  const began=Date.now();assert.equal((await W.writeConfiguration(c,{name:'spare',xml:CONFIG_XML},{timeout:8000})).restarted,false);
  assert.ok(Date.now()-began<5000,`given up after ${Date.now()-began} ms`);
});

test('a configuration built into the robot app is read and made active by its own entry',async t=>{
  const c=carrier('wifi',{sim:{configurations:[{name:'kit',xml:CONFIG_XML},{name:'other',xml:CONFIG_XML}],active:'other'}});t.after(()=>c.stop());
  const own={name:'kit',resourceId:2131689472,location:'RESOURCE',isDirty:false},plain=c.sim.configFile.bind(c.sim),asked=[],handle=c.sim.handle.bind(c.sim);
  c.sim.configFile=name=>name==='kit'?own:plain(name);c.sim.handle=(name,extra)=>{if(/^CMD_(REQUEST_PARTICULAR|ACTIVATE)_CONFIGURATION$/.test(name))asked.push([name,JSON.parse(extra)]);return handle(name,extra);};
  await W.readConfigurations(c);await W.activateConfiguration(c,'kit',{restart:false});
  const kit=asked.filter(([,f])=>f.name==='kit');assert.deepEqual(kit.map(([n])=>n),['CMD_REQUEST_PARTICULAR_CONFIGURATION','CMD_ACTIVATE_CONFIGURATION']);
  for(const [,f] of kit)assert.deepEqual(f,own);
});
