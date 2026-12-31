'use strict';
require('./no-robot.cjs');
// web/station.js and web/station-host.js with fake carriers, a fake frame and a fake page: nothing here reaches a robot.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const source=fs.readFileSync(path.join(root,'web/station.js'),'utf8').replace("import Wire from '../ui/ftc/robot-wire.js';",'const Wire=globalThis.__wire;');
const load=()=>import('data:text/javascript,'+encodeURIComponent(source+'\n//'+Math.random()));
const tick=ms=>new Promise(r=>setTimeout(r,ms));

function link(){const l={sent:[],heard:new Set(),closes:new Set(),closed:0,
  send:b=>l.sent.push(b),onPacket(fn){l.heard.add(fn);return()=>l.heard.delete(fn);},onClose(fn){l.closes.add(fn);},
  async close(){l.closed++;},end(){for(const fn of [...l.closes])fn();},hear(b){for(const fn of [...l.heard])fn(b);}};return l;}
function carrier(kind='wifi',{fail=null}={}){const c={kind,host:kind==='usb'?'usb':'10.0.0.5',id:kind==='usb'?'usb:HUB1':'wifi:10.0.0.5',serial:kind==='usb'?'HUB1':undefined,
  links:[],fail,async robocol(){if(c.fail)throw Error(c.fail);const l=link();c.links.push(l);return l;},
  async http(method,p){c.asked=(c.asked||[]).concat(method+' '+p);return {status:200,text:''};}};return c;}
function world(){
  const log=[],events={},docEvents={};
  const frameWindow={focus(){},location:{reload(){log.push('reload');}},deckShutdown(){log.push('shutdown');}};
  const doc={hidden:false,querySelector:()=>null,fullscreenElement:null,baseURI:'https://example.test/torque/',exitFullscreen:async()=>{log.push('exit fullscreen');doc.fullscreenElement=null;},
    addEventListener:(t,fn)=>{docEvents[t]=fn;},
    createElement(){const f={attrs:{},hidden:false,contentWindow:frameWindow,setAttribute(k,v){f.attrs[k]=v;},addEventListener(t,fn){f['on'+t]=fn;},
      focus(){log.push('focus');},remove(){log.push('removed');f.gone=true;}};return f;}};
  const win={addEventListener:(t,fn)=>{events[t]=fn;}};globalThis.document=doc;globalThis.window=win;
  const leaving=[];globalThis.TorqueUsb={onLeave:fn=>{leaving.push(fn);return()=>{};}};
  const mounted=[],mount={ownerDocument:doc,append:f=>mounted.push(f)},notes=new Map();
  const w={log,doc,win,mounted,events,docEvents,frameWindow,leaving,renders:0,tabs:[],pages:[],downloads:[],carriers:[],
    env:{mount:()=>mount,render:()=>w.renders++,navigate:p=>w.pages.push(p),openTab:a=>w.tabs.push(a),download:(n,c)=>{w.downloads.push([n,c]);return n;},
      notes:{get:(r,n)=>notes.get(r+'\n'+n)||null,set:(r,n,v)=>notes.set(r+'\n'+n,v)},hardware:{model:'Web browser',platform:'web'},
      carrier:async()=>{const c=w.next();w.carriers.push(c);return c;}}};
  w.next=()=>{throw Error('Plug in the Control Hub with USB-C.');};
  globalThis.__wire={rcInfo:async c=>c.info??null,rcHubs:async c=>c.info?.revHubNamesAndVersions||[]};
  return w;
}

test('Opening over Wi-Fi joins the link, mounts the frame and goes from loading to connected',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  const r=await s.open(c,{name:'1234-RC',url:'http://10.0.0.5/',kind:'ftc'});
  assert.deepEqual(r,{opened:true,kind:'ftc'});assert.equal(c.links.length,1);
  const f=w.mounted[0];assert.equal(f.src,'ftc/index.html');assert.equal(f.attrs.allow,'gamepad; fullscreen');assert.equal(f.title,'FTC Driver Station');
  assert.equal(s.state().loading,true);assert.equal(f.hidden,true,'hidden while it loads');
  f.onload();assert.equal(s.state().loading,false);assert.equal(f.hidden,false);assert.ok(w.log.includes('focus'));
  assert.deepEqual(s.state(),{url:'http://10.0.0.5/',title:'1234-RC',kind:'ftc',loading:false,error:'',robot:{name:'1234-RC',url:'http://10.0.0.5/',kind:'ftc'}});
  assert.deepEqual(s.current(),{id:'wifi:10.0.0.5',host:'10.0.0.5',serial:undefined,name:'1234-RC'});
});

test('a station that finishes opening under a menu leaves focus in the menu',async()=>{
  const w=world(),{station}=await load(),s=station(w.env);
  await s.open(carrier('usb'),{name:'Hub',url:'http://usb.control-hub/',kind:'ftc'});
  let menu=true;
  w.doc.querySelector=selector=>menu&&selector.includes('#menu:not([hidden])')?{}:null;
  w.mounted[0].onload();
  w.docEvents.visibilitychange();
  s.pageChanged('drive');
  assert.ok(!w.log.includes('focus'));
  menu=false;s.focus();
  assert.ok(w.log.includes('focus'));
});

test('A Wi-Fi robot that does not answer shows the error, with no frame',async()=>{
  const w=world(),{station}=await load(),s=station(w.env);
  const r=await s.open(carrier('wifi',{fail:'No FTC robot answered at 10.0.0.5.'}),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});
  assert.deepEqual(r,{opened:false,error:'No FTC robot answered at 10.0.0.5.'});assert.equal(s.state().error,'No FTC robot answered at 10.0.0.5.');assert.equal(w.mounted.length,0);
});

test('The frame\'s ftcHost: the desktop\'s answers, in the desktop\'s shape',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  await s.open(c,{name:'1234-RC',url:'http://10.0.0.5/',kind:'ftc'});
  assert.equal(w.win.TorqueStation.connect({}),null,'only the station\'s own frame connects');
  const api=w.win.TorqueStation.connect(w.frameWindow),info=api.info();
  assert.equal(info.host,'10.0.0.5');assert.equal(info.controllerCount,2);assert.equal(info.name,'1234-RC');assert.equal(info.theme,'system');
  const heard=[];api.onPacket(b=>heard.push(b));c.links[0].hear(new Uint8Array([1,2]));assert.deepEqual([...heard[0]],[1,2]);
  api.send(new Uint8Array([9]));assert.deepEqual([...c.links[0].sent[0]],[9]);
  await api.programAndManage();assert.deepEqual(w.tabs,['http://10.0.0.5:8080/']);
  assert.equal(api.updateRobotController,undefined,'ds.js hides Update Robot Controller when the host has none');
  const picks=[];s.onStationTheme(p=>picks.push(p));await api.pickTheme({kind:'theme',id:'dev'});assert.deepEqual(picks,[{kind:'theme',id:'dev'}]);
  await assert.rejects(api.pickTheme({kind:'x',id:'dev'}),/Unknown theme or colour/);
  const configs=[];s.onRobotConfig(x=>configs.push(x));api.useConfiguration({name:'Arm',xml:'<Robot/>'});assert.deepEqual(configs,[{name:'Arm',xml:'<Robot/>'}]);
  await api.wiringNotes({robot:'1234-RC',name:'Arm',notes:{m:1}});assert.deepEqual(await api.wiringNotes({robot:'1234-RC',name:'Arm'}),{m:1});
  assert.equal(await api.saveFile({name:'a/b',kind:'svg',data:'<svg/>'}),'a b.svg');
  await api.openSettings();assert.deepEqual(w.pages,['connect']);
  c.info={deviceName:'1234-RC',passphrase:'secret',isREVControlHub:true};const rc=await api.rcInfo();assert.equal(rc.passphrase,undefined);assert.equal(rc.usb,false);
  w.mounted[0].onload();const looks=[],themes=[];api.onLook(l=>looks.push(l));api.onTheme(t=>themes.push(t));s.look({theme:{id:'dev'}});s.theme('dark');s.theme('nope');
  assert.deepEqual(looks,[{theme:{id:'dev'}}]);assert.deepEqual(themes,['dark']);
  const active=[];api.onActive(a=>active.push(a));await tick(0);s.pageChanged('settings');s.pageChanged('drive');assert.deepEqual(active.slice(-3),[true,false,true]);
  s.pageChanged('calibrate',true);assert.ok(!w.log.includes('shutdown'),'Torque Debug is not Drive’s to stop');s.pageChanged('settings');
  s.pageChanged('setup');assert.ok(w.log.includes('shutdown'),'Setup stops what Drive was running');
});

test('Over the cable: Program & Manage opens on the robot\'s Wi-Fi when it answers, else says to join it, and the hub\'s name is read once the link is up',async()=>{
  const w=world(),{station}=await load();let reach=null;const s=station({...w.env,reach:async()=>reach}),c=carrier('usb');c.info={deviceName:'1234-RC'};w.next=()=>c;
  await s.open(c,{name:'Control Hub (USB)',url:'http://usb.control-hub/',kind:'ftc'});
  const api=w.win.TorqueStation.connect(w.frameWindow),names=[];api.onRobotName(n=>names.push(n));
  await tick(20);assert.equal(c.links.length,1);assert.deepEqual(names,['1234-RC']);assert.equal(api.info().host,'usb');assert.equal(api.info().ssid,'1234-RC');
  await assert.rejects(api.programAndManage(),/^Error: Program & Manage opens over the robot’s Wi-Fi\. Join the robot’s Wi-Fi, then open Program & Manage again\.$/);
  reach='192.168.43.1';await api.programAndManage();assert.deepEqual(w.tabs,['http://192.168.43.1:8080/']);
});

test('A lost link is asked for again until it answers, with the reason shown, and never by two loops',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),first=carrier('usb'),notes=[];
  await s.open(first,{name:'Hub',url:'http://usb.control-hub/',kind:'ftc'});
  const api=w.win.TorqueStation.connect(w.frameWindow);api.onLinkNote(n=>notes.push(n));
  await tick(10);assert.equal(first.links.length,1,'the carrier it was opened with is tried first');
  let asks=0;const back=carrier('usb');w.next=()=>{asks++;if(asks<2)throw Error('Plug in the Control Hub with USB-C.');return back;};
  first.links[0].end();first.links[0].end();// a second end must not start a second loop
  await tick(1000);
  assert.equal(asks,2);assert.equal(back.links.length,1);assert.deepEqual(notes,['Plug in the Control Hub with USB-C.',''],'the reason, then cleared once it is back');
  const heard=[];api.onPacket(b=>heard.push(b[0]));back.links[0].hear(new Uint8Array([7]));first.links[0].hear(new Uint8Array([8]));assert.deepEqual(heard,[7]);
  await s.close();await tick(2100);assert.equal(asks,2,'closing ends the loop');
});

test('A lost Wi-Fi robot: no answer says nothing at first, a real reason is said, and after 10 s what to do is too',async t=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier(),notes=[],now=Date.now;let ahead=0,hubs=[];Date.now=()=>now()+ahead;t.after(()=>{Date.now=now;});
  globalThis.TorqueUsb.devices=async()=>hubs;const lost=Object.assign(Error('Torque could not reach the robot at 10.0.0.5.'),{code:'lost'});let fail=lost;w.next=()=>{throw fail;};
  await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.win.TorqueStation.connect(w.frameWindow).onLinkNote(n=>notes.push(n));
  c.links[0].end();await tick(300);assert.equal(notes.at(-1),'','the page keeps "Looking for robot at"');
  fail=Object.assign(Error("Another Driver Station is using Torque's Wi-Fi link on this robot."),{code:'held'});await tick(550);
  assert.equal(notes.at(-1),"Another Driver Station is using Torque's Wi-Fi link on this robot. Disconnect it there, and Torque connects by itself.");
  let bare="Torque's Wi-Fi link isn't on this robot yet.",pings=0;w.env.missing=async()=>{pings++;return bare;};
  fail=lost;await tick(1100);assert.equal(pings,0,'not asked in the first 10 s');
  ahead=10000;await tick(2100);assert.equal(notes.at(-1),bare,'a robot answers there without the link');
  bare='';await tick(2100);assert.equal(notes.at(-1),'Looking for robot at 10.0.0.5. Check that the robot is switched on. If its address changed, press Close robot, then connect again.');
  hubs=[{serial:'HUB1'}];await tick(2100);assert.equal(notes.at(-1),'Looking for robot at 10.0.0.5. To use the USB cable instead, press Close robot, then Connect USB.');
  await s.close();
});

test('Over Wi-Fi the header takes the name of the hub that answered, and asks again after each reconnect',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier(),names=[];c.info={deviceName:'9999-C-RC'};
  await s.open(c,{name:'Comp bot',ssid:'1111-A-RC',url:'http://192.168.43.1/',kind:'ftc'});const api=w.win.TorqueStation.connect(w.frameWindow);api.onRobotName(n=>names.push(n));
  await tick(10);assert.equal(api.info().ssid,'9999-C-RC');
  const other=carrier();other.info={deviceName:'2222-B-RC'};w.next=()=>other;c.links[0].end();await tick(350);
  assert.equal(names.at(-1),'2222-B-RC');assert.equal(api.info().ssid,'2222-B-RC');await s.close();
});

test('A saved robot edited while Drive has it open keeps the edit when it reconnects',async()=>{
  const w=world(),{station}=await load();let saved={id:'r1',name:'Robto',ssid:'',url:'http://10.0.0.5/',kind:'ftc'};
  const s=station({...w.env,robots:{list:()=>[saved],find:id=>id===saved.id?saved:undefined,upsert:r=>saved={...r}}});
  await s.open(carrier(),saved);const api=w.win.TorqueStation.connect(w.frameWindow);
  saved={...saved,name:'Robot 1',ssid:'1111-A-RC'};api.connected();
  assert.equal(saved.name,'Robot 1');assert.equal(saved.ssid,'1111-A-RC');assert.equal(s.state().robot.name,'Robot 1');await s.close();
});

test('With browser storage full a robot still opens and drives, and the problem is said once',async()=>{
  const w=world(),{station}=await load(),said=[],robot={id:'r1',name:'R',url:'http://10.0.0.5/',kind:'ftc'};w.win.toast=t=>said.push(t);
  const s=station({...w.env,robots:{list:()=>[],find:()=>robot,upsert(){throw Error('There is no room to save this robot.');}}});
  assert.deepEqual(await s.open(carrier(),robot),{opened:true,kind:'ftc'});w.win.TorqueStation.connect(w.frameWindow).connected();
  assert.deepEqual(said,['There is no room to save this robot.']);assert.equal(s.linked(),true);await s.close();
});

test('Closing stops the op mode first, then lets go of the link and the frame',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.mounted[0].onload();
  const api=w.win.TorqueStation.connect(w.frameWindow);await api.closeRobot();
  assert.deepEqual(w.log.filter(x=>x!=='focus'),['shutdown','removed']);assert.equal(c.links[0].closed,1);
  assert.deepEqual(s.state(),{});assert.equal(s.isOpen(),false);assert.equal(s.current(),null);
  api.send(new Uint8Array([1]));assert.equal(c.links[0].sent.length,0,'nothing reaches the robot after closing');
});

test('Leaving the page hands Drive\'s STOP to the link at once, over Wi-Fi and the cable',async()=>{
  for(const kind of ['wifi','usb']){
    const w=world(),{station}=await load(),s=station(w.env),c=carrier(kind);w.next=()=>c;
    await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});await tick(5);w.mounted[0].onload();
    // The frame's deckShutdown sends its STOP through ftcHost.send, as ui/ftc/ds.js does.
    const api=w.win.TorqueStation.connect(w.frameWindow);w.frameWindow.deckShutdown=()=>api.send(new Uint8Array([7]));
    const l=c.links.at(-1),n=l.sent.length;for(const fn of w.leaving)fn();
    assert.deepEqual(l.sent.slice(n).map(b=>[...b]),[[7]],kind+': in the same turn, before web/usb.js hushes the cable');
  }
});

test('Hiding the tab tells the station; the op mode and link carry on',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.mounted[0].onload();
  const api=w.win.TorqueStation.connect(w.frameWindow),states=[];api.onWindowState(x=>states.push(x.hidden));
  w.doc.hidden=true;w.docEvents.visibilitychange();w.doc.hidden=false;w.docEvents.visibilitychange();
  assert.deepEqual(states,[true,false]);assert.ok(!w.log.includes('shutdown'));assert.equal(c.links[0].closed,0);
  w.events.pagehide();assert.ok(w.log.includes('shutdown'),'the tab going away stops the op mode');
});

test('Space in the page around the frame is the station\'s STOP while Drive shows an op mode, whatever is open',async()=>{
  const w=world(),{station}=await load(),s=station(w.env);let busy=true,stops=0;Object.assign(w.frameWindow,{deckBusy:()=>busy,deckStop:()=>stops++});
  await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.mounted[0].onload();
  const space=(o={})=>{let kept=false;w.docEvents.keydown({code:'Space',repeat:false,target:{closest:()=>null},preventDefault:()=>{kept=true;},...o});return kept;};
  assert.equal(space(),true);assert.equal(stops,1);
  busy=false;assert.equal(space({repeat:true}),true,'held on, it presses nothing else');assert.equal(stops,1);
  assert.equal(space(),false,'nothing runs: Space is itself');assert.equal(stops,1);
  busy=true;assert.equal(space({target:{closest:()=>({})}}),false,'typing');assert.equal(space({code:'Enter'}),false);
  s.pageChanged('settings');assert.equal(space(),false,'Drive is not shown');assert.equal(stops,1);
});

test('What would be lost with the frame is asked of it, and a restart still owed is told to the next one once',async()=>{
  const w=world(),{station}=await load(),s=station(w.env);assert.deepEqual([s.unsaved(),s.owed(true)],[false,''],'nothing open');
  Object.assign(w.frameWindow,{deckUnsaved:()=>true,deckRestartOwed:(shown,moved)=>`restart ${shown}${moved?' moved':''}`});
  await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'},{ended:'Stopped.',owed:'Restart owed.'});w.mounted[0].onload();
  assert.deepEqual([s.unsaved(),s.owed(true),s.owed(false,true)],[true,'restart true','restart false moved']);
  const api=w.win.TorqueStation.connect(w.frameWindow),first=api.info(),again=api.info();
  assert.deepEqual([first.ended,first.owed,again.ended,again.owed],['Stopped. Restart owed.',true,undefined,undefined]);
});

test('Cmd lets go of the keys held in the Driver Station',()=>{
  let releases=0;const heard={},listen=(t,fn)=>{(heard[t]||=[]).push(fn);};
  const c=vm.createContext({structuredClone,navigator:{},performance,setTimeout,Event,HTMLElement:class{},document:{getElementById:()=>null,readyState:'complete',addEventListener:listen}});c.window=c;c.addEventListener=listen;
  c.parent={TorqueStation:{connect:()=>({controllerInput:()=>({count:1,slots:[null,null],pads:[null,null],keyboardKeys:['KeyW'],at:Date.now()}),onControllerInput(){},controllerKey(){},controllerRelease:()=>releases++,onPacket(){}})}};
  vm.runInContext(fs.readFileSync(path.join(root,'web/station-host.js'),'utf8'),c);
  const key=(type,k,code)=>{for(const fn of heard[type])fn({key:k,code,metaKey:k==='Meta',composedPath:()=>[],preventDefault(){},stopImmediatePropagation(){}});};
  key('keydown','w','KeyW');assert.equal(releases,0);key('keydown','Meta','MetaLeft');assert.equal(releases,1);key('keyup','Meta','MetaLeft');assert.equal(releases,1);
});

test('station-host.js builds ftcHost with this page\'s own bytes, and does nothing opened by itself',()=>{
  const code=fs.readFileSync(path.join(root,'web/station-host.js'),'utf8');
  const alone=vm.createContext({structuredClone});alone.window=alone;vm.runInContext(code,alone);assert.equal(alone.ftcHost,undefined);
  const sent=[];let packet;
  const api={info:async()=>({name:'R',data:new Uint8Array([1])}),send:b=>sent.push(b),onPacket:fn=>{packet=fn;return()=>{};},onLook:fn=>{fn({a:1});return()=>{};},
    rcHubs:async()=>{throw Error('No FTC robot is open.');}};
  const frame=vm.createContext({});frame.window=frame;frame.window.parent={TorqueStation:{connect:()=>api}};
  vm.runInContext('globalThis.structuredClone=v=>JSON.parse(JSON.stringify(v))',frame);// shortcut: this context has no structuredClone of its own
  vm.runInContext(code,frame);
  const host=frame.ftcHost,FrameU8=vm.runInContext('Uint8Array',frame);
  assert.ok(Object.isFrozen(host));
  const got=[];host.onPacket(b=>got.push(b));packet(new Uint8Array([5,6]));assert.ok(got[0] instanceof FrameU8);assert.deepEqual([...got[0]],[5,6]);
  host.send(new FrameU8([3]));assert.equal(sent.length,1);
  return host.rcHubs().then(()=>assert.fail(),e=>assert.match(e.message,/No FTC robot is open/));
});

test('The website build ships the Driver Station with host.js first, and lets the page frame its own files',{skip:fs.existsSync(path.join(root,'dist/web/torque/ftc/index.html'))?false:'Run npm run build:web first.'},()=>{
  const html=fs.readFileSync(path.join(root,'dist/web/torque/ftc/index.html'),'utf8'),scripts=[...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(scripts[0],'host.js');assert.ok(scripts.includes('ds.js'));assert.match(html,/script-src 'self';/);
  for(const f of scripts.concat([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m=>m[1])))assert.ok(fs.existsSync(path.join(root,'dist/web/torque/ftc',f)),f);
  const main=fs.readFileSync(path.join(root,'dist/web/torque/index.html'),'utf8');assert.match(main,/frame-src 'self'/);assert.doesNotMatch(main,/frame-src 'none'/);
  assert.match(fs.readFileSync(path.join(root,'dist/web/torque/sw.js'),'utf8'),/"ftc\/index.html":"sha256-/);
});

test('A robot that must answer first (ready) shows why it can\'t open, with no link and no frame',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  const r=await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'},{ready:async()=>{throw Error('Torque\'s Wi-Fi link isn\'t on this robot yet.');}});
  assert.deepEqual(r,{opened:false,error:'Torque\'s Wi-Fi link isn\'t on this robot yet.'});assert.equal(s.state().error,'Torque\'s Wi-Fi link isn\'t on this robot yet.');
  assert.equal(c.links.length,0);assert.equal(w.mounted.length,0);
  let asked=false;assert.deepEqual(await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'},{ready:async()=>{asked=true;}}),{opened:true,kind:'ftc'});
  assert.ok(asked);assert.equal(c.links.length,1);
});

test('Closing the robot in the Driver Station\'s own bar tells the runtime the student closed it',async()=>{
  const w=world(),{station}=await load();let dismissed=0;const s=station({...w.env,dismissed:()=>{dismissed++;w.log.push('dismissed');}});
  await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});
  await w.win.TorqueStation.connect(w.frameWindow).closeRobot();assert.equal(dismissed,1);
  assert.ok(w.log.indexOf('dismissed')<w.log.indexOf('removed'),'said before the close, so a look that finishes meanwhile cannot reopen it');
  await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});await s.close();assert.equal(dismissed,1,'closing from the runtime is not the bar');
});

test('A station opened while an old one still waits to relink gets its own link',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),a=carrier();
  await s.open(a,{name:'A',url:'http://10.0.0.5/',kind:'ftc'});a.links[0].end();// A's relink now waits 250 ms
  await s.close();const b=carrier('usb');await s.open(b,{name:'B',url:'http://usb.control-hub/',kind:'ftc'});
  await tick(20);assert.equal(b.links.length,1);
  const api=w.win.TorqueStation.connect(w.mounted.at(-1).contentWindow);api.send(new Uint8Array([4]));assert.deepEqual([...b.links[0].sent[0]],[4]);
});

test('A close that finishes late leaves a newer station alone',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),a=carrier();
  await s.open(a,{name:'A',url:'http://10.0.0.5/',kind:'ftc'});a.links[0].close=async()=>{await tick(50);a.links[0].closed++;};
  // B opens while A's link is still closing, after A let go of its frame
  const closing=s.close(),b=carrier();await tick(90);await s.open(b,{name:'B',url:'http://10.0.0.6/',kind:'ftc'});await closing;await tick(80);
  assert.equal(s.isOpen(),true);assert.equal(s.state().title,'B');assert.equal(a.links[0].closed,1);
  const api=w.win.TorqueStation.connect(w.mounted.at(-1).contentWindow);api.send(new Uint8Array([2]));assert.equal(b.links[0].sent.length,1);
});

test('Leaving Drive leaves the station\'s full screen',async()=>{
  const w=world(),{station}=await load(),s=station(w.env);
  await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.doc.fullscreenElement=w.mounted[0];
  s.pageChanged('settings');assert.ok(w.log.includes('exit fullscreen'));assert.equal(w.doc.fullscreenElement,null);
});

test('Over Wi-Fi a request that timed out or lost the network counts as taken only once the robot has gone or has the new name',async t=>{
  const real=globalThis.setTimeout;globalThis.setTimeout=(f,ms,...a)=>real(f,ms===3000?1:ms,...a);t.after(()=>{globalThis.setTimeout=real;});// the 3 s wait, at once
  const w=world(),{station}=await load(),saved=[{id:'r1',name:'Old',ssid:'Old'}],ups=[];
  const robots={list:()=>saved,find:()=>null,upsert:(r)=>{ups.push(r);return r;}};
  const s=station({...w.env,robots}),c=carrier(),before={networkName:'Old',isREVControlHub:true};c.info=before;
  await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});const api=w.win.TorqueStation.connect(w.frameWindow);ups.length=0;
  // Asked again after the failed request, the robot answers as given (null: nothing answered).
  const after=(code,then)=>{c.info=before;c.http=async()=>{c.info=then;throw Object.assign(Error(code),{code});};};
  c.http=async()=>{throw Error('fetch failed');};
  await assert.rejects(api.rcNetwork({name:'New'}),/Torque could not send the Wi-Fi settings/);assert.equal(ups.length,0);
  for(const code of ['timeout','lost']){
    after(code,{...before});
    await assert.rejects(api.rcNetwork({name:'New'}),{message:'The robot still has its old Wi-Fi name, so it did not take the new settings. Try again.'},code+': still under its old name');
    assert.equal(ups.length,0,'no saved robot moves');
    after(code,null);
    assert.deepEqual(await api.rcNetwork({name:'New'}),{name:'New',renamed:true,newPassword:false});assert.equal(ups[0].ssid,'New',code+': gone, so taken');ups.length=0;
    after(code,{...before,networkName:'New'});
    assert.deepEqual(await api.rcNetwork({name:'New'}),{name:'New',renamed:true,newPassword:false});assert.equal(ups[0].ssid,'New',code+': under the new name');ups.length=0;
  }
  c.info=before;
  c.http=async()=>{throw Object.assign(Error('x'),{code:'other'});};
  await assert.rejects(api.rcNetwork({name:'New'}),/Torque could not send the Wi-Fi settings/);
  c.kind='usb';c.http=async()=>{throw Object.assign(Error('offline'),{code:'lost'});};
  await assert.rejects(api.rcNetwork({name:'New'}),/Torque could not send the Wi-Fi settings/);
});

test('info gives the op mode Export just sent; a relink while the Robot Controller app starts says so; leaving the page stops the op mode first',async()=>{
  const w=world(),{station}=await load(),notes=[];const s=station({...w.env,selected:h=>h==='usb'?'Auto':null});
  let started;const starting=new Promise(r=>{started=r;}),c=carrier('usb',{fail:'The Robot Controller app is not running. Restart the robot.'});
  w.next=()=>c;await s.open(c,{name:'Hub',url:'http://usb.control-hub/',kind:'ftc'},{starting});
  const api=w.win.TorqueStation.connect(w.frameWindow);api.onLinkNote(n=>notes.push(n));
  assert.equal(api.info().select,'Auto');
  await tick(300);assert.deepEqual([...new Set(notes)],['Starting the Robot Controller app on the robot…']);
  started();await tick(0);notes.length=0;await tick(600);assert.match(notes.at(-1),/Restart the robot/);
  assert.equal(w.leaving.length,1);w.leaving[0]();assert.ok(!w.log.includes('shutdown'),'no link, nothing to stop');
  c.fail=null;await tick(2100);w.leaving[0]();assert.ok(w.log.includes('shutdown'),'the cable\'s leave sends STOP');
  await s.close();
});

test('Open robot in the Wi-Fi menu opens an FTC robot in Drive, and says why when it can\'t',async()=>{
  const code=fs.readFileSync(path.join(root,'web/network.js'),'utf8').replace('export function','function'),els=new Map();
  const find=id=>{if(!els.has(id))els.set(id,{parentElement:{},insertAdjacentHTML(){},focus(){},replaceChildren(...o){this.options=o;this.value=o[0]?.value;}});return els.get(id);};
  let refresh,answer;const context={URL,document:{getElementById:find},navigator:{},Option:class{constructor(t,v){this.value=v;}},MutationObserver:class{constructor(fn){refresh=fn;}observe(){}}};
  vm.runInNewContext(code,context);
  context.setupNetwork({robots:{list:()=>[{id:'r',name:'R',ssid:'R',url:'http://192.168.43.1/',kind:'ftc'}]},open:async()=>answer});
  find('wifi-popover').hidden=false;refresh();const status=find('wifi-scan-message');
  answer={opened:true,kind:'ftc'};await find('web-network-open').onclick();assert.equal(status.textContent,'Opening the Driver Station in Drive.');
  answer={opened:false,error:'No FTC robot answered at 192.168.43.1.'};await find('web-network-open').onclick();assert.equal(status.textContent,'No FTC robot answered at 192.168.43.1.');
});

test('With Settings → Controllers (env.pads), Drive\'s gamepad buttons assign a controller and the frame reads its gamepads at once',async()=>{
  const w=world(),{station}=await load(),calls=[];let tell;
  const pads={input:()=>({count:2,at:1}),onInput:fn=>{tell=fn;return()=>{};},key:e=>calls.push(['key',e.code]),release:()=>calls.push(['release']),capture:n=>{calls.push(['capture',n]);return {capture:{slot:n}};}};
  const s=station({...w.env,pads});await s.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});
  const api=w.win.TorqueStation.connect(w.frameWindow),heard=[];api.onControllerInput(c=>heard.push(c));
  assert.deepEqual(await api.controllerCapture(2),{capture:{slot:2}});assert.deepEqual(api.controllerInput(),{count:2,at:1});
  tell({count:1});assert.deepEqual(heard,[{count:1}]);
  api.controllerKey({type:'keydown',code:'KeyW'});api.controllerRelease();
  await s.close();assert.deepEqual(calls,[['capture',2],['key','KeyW'],['release'],['release']],'closing lets go of keys held in the frame');
  const t=world(),old=station(t.env);await old.open(carrier(),{name:'R',url:'http://10.0.0.5/',kind:'ftc'});const a=t.win.TorqueStation.connect(t.frameWindow);
  assert.equal(a.controllerInput,undefined,'without env.pads, as before');await assert.rejects(a.controllerCapture(1),/^Error: In the browser, User 1 is the first gamepad/);
});

// web/station-host.js's gamepads in a fake frame: can MOVE THE ROBOT, so a doubt is no gamepads.
function padFrame(api,byId=()=>null){
  const code=fs.readFileSync(path.join(root,'web/station-host.js'),'utf8'),on={},docOn={};
  const ctx=vm.createContext({setTimeout,performance:{now:()=>0}});ctx.window=ctx;
  vm.runInContext('globalThis.structuredClone=v=>JSON.parse(JSON.stringify(v));class HTMLElement{matches(){return false;}}class HTMLInputElement extends HTMLElement{}globalThis.HTMLElement=HTMLElement;globalThis.HTMLInputElement=HTMLInputElement;globalThis.Event=class{constructor(t){this.type=t;}}',ctx);
  const browserPads=()=>['browser pad'];
  Object.assign(ctx,{parent:{TorqueStation:{connect:()=>api}},navigator:{getGamepads:browserPads},document:{getElementById:byId,readyState:'complete',addEventListener:(t,fn)=>{docOn[t]=fn;}},
    addEventListener:(t,fn)=>{(on[t]||(on[t]=[])).push(fn);},dispatchEvent(){}});
  vm.runInContext(code,ctx);
  const key=(type,code,target={})=>{let prevented=false;for(const fn of on[type]||[])fn({code,key:'',ctrlKey:false,metaKey:false,altKey:false,isComposing:false,repeat:false,composedPath:()=>[target],preventDefault(){prevented=true;},stopImmediatePropagation(){}});return prevented;};
  return {ctx,on,docOn,key,browserPads,input:()=>new ctx.HTMLInputElement()};
}
test('station-host.js gives the Driver Station the pads Torque picked, none from a stale config, and passes on the keys it swallows',()=>{
  const config={count:2,slots:[{id:'Pad A',index:3,mapping:'standard'},null],paused:false,keyboardKeys:['KeyW'],at:Date.now(),
    pads:[{id:'Pad A',index:0,mapping:'standard',connected:true,axes:[0,-.5,0,0],buttons:[{value:1,pressed:true,touched:true}]},null]};
  const keys=[];let released=0,tell;
  const f=padFrame({controllerInput:()=>config,onControllerInput:fn=>{tell=fn;return()=>{};},controllerKey:e=>keys.push([e.type,e.code]),controllerRelease:()=>released++});
  let p=f.ctx.navigator.getGamepads();assert.equal(p.length,4);assert.equal(p[1],null);
  assert.equal(p[0].id,'Pad A');assert.equal(p[0].index,0);assert.equal(p[0].axes[1],-.5);assert.equal(p[0].buttons[0].pressed,true);
  assert.equal(f.ctx.__deckControllerInput.state().count,2);assert.equal(typeof tell,'function');
  config.pads[0].axes[1]=.25;assert.equal(f.ctx.navigator.getGamepads()[0].axes[1],.25,'every read asks for the latest');
  config.at=Date.now()-600;p=f.ctx.navigator.getGamepads();assert.ok(p.every(x=>x===null),'the page around stopped polling: no gamepads');
  config.at=Date.now();assert.equal(f.key('keydown','KeyW'),true);assert.deepEqual(keys,[['keydown','KeyW']]);
  assert.equal(f.key('keydown','KeyQ'),false,'a key the controller does not use is left alone');
  assert.equal(f.key('keydown','KeyW',f.input()),false,'typed into a text field');assert.deepEqual(keys.length,1);
  f.key('keyup','KeyW',f.input());assert.deepEqual(keys.at(-1),['keyup','KeyW'],'a key coming up always lets go');
  for(const fn of f.on.blur)fn();f.docOn.visibilitychange();assert.equal(released,2);
});
test('station-host.js leaves the browser\'s gamepads alone without controllerInput, or when setting up throws',()=>{
  const plain=padFrame({});assert.equal(plain.ctx.navigator.getGamepads,plain.browserPads);assert.equal(plain.ctx.__deckControllerInput,undefined);
  const broken=padFrame({controllerInput:()=>({at:Date.now()}),onControllerInput:()=>{throw Error('no');}});
  assert.equal(broken.ctx.navigator.getGamepads,broken.browserPads);assert.equal(broken.ctx.__deckControllerInput,undefined);
  const keys=[],late=padFrame({controllerInput:()=>({at:Date.now(),keyboardKeys:['KeyW']}),onControllerInput:()=>{throw Error('late');},controllerKey:e=>keys.push(e)});
  assert.equal(late.ctx.navigator.getGamepads,late.browserPads,'a throw after getGamepads was replaced puts the browser\'s back');assert.equal(late.ctx.__deckControllerInput,undefined);
  assert.equal(late.key('keydown','KeyW'),false);assert.equal(keys.length,0,'and its key listeners do nothing');
});

// The game Drive shows with no robot on the line (ui/ftc/ds.js #waiting-game) hears the keys the keyboard controller otherwise takes.
test('station-host.js leaves the keys to the waiting game while it shows, and still passes on a key coming up',()=>{
  const keys=[],box={hidden:false};
  const f=padFrame({controllerInput:()=>({count:1,slots:[null,null],pads:[null,null],keyboardKeys:['Space','KeyW'],at:Date.now()}),onControllerInput(){},controllerKey:e=>keys.push([e.type,e.code]),controllerRelease(){}},
    id=>id==='waiting-game'?box:null);
  assert.equal(f.key('keydown','Space'),false,'the game gets it');assert.deepEqual(keys,[]);
  assert.equal(f.key('keyup','Space'),false);assert.deepEqual(keys,[['keyup','Space']]);
  box.hidden=true;assert.equal(f.key('keydown','Space'),true,'the robot is back: the key is the controller\'s again');assert.deepEqual(keys.at(-1),['keydown','Space']);
});

test('Closing a full screen station stops the op mode at once, not after the browser has left full screen',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  await s.open(c,{name:'R',url:'http://10.0.0.5/',kind:'ftc'});w.mounted[0].onload();w.doc.fullscreenElement=w.mounted[0];
  let left;w.doc.exitFullscreen=()=>new Promise(r=>{left=r;});
  const closing=s.close();assert.ok(w.log.includes('shutdown'),'in the same turn');
  await tick(150);assert.equal(c.links[0].closed,1,'the link does not wait for the screen');left();await closing;
});

test('Two connections asked for while the old station closes leave one station, the one asked for last',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),x=carrier(),u=carrier(),b=carrier();
  const open=(c,name)=>s.open(c,{name,url:'http://10.0.0.5/',kind:'ftc'});
  await open(x,'X');x.links[0].close=async()=>{await tick(300);};
  const first=open(u,'U');await tick(150);const second=open(b,'B');
  assert.deepEqual([await first,await second],[{opened:false},{opened:true,kind:'ftc'}]);
  assert.equal(w.mounted.filter(f=>!f.gone).length,1);assert.equal(s.state().title,'B');assert.equal(u.links.length,0);
  await s.close();assert.equal(w.mounted.filter(f=>!f.gone).length,0);
});

test('Renaming the robot with browser storage full still says the robot took the name, and why the list could not keep it',async()=>{
  const w=world(),{station}=await load(),said=[],saved={id:'r1',name:'R',ssid:'1111-A-RC',url:'http://10.0.0.5/',kind:'ftc'};w.win.toast=t=>said.push(t);
  const s=station({...w.env,robots:{list:()=>[saved],find:()=>saved,upsert:r=>{if(r.ssid!=='1111-A-RC')throw Error('There is no room to save this robot.');return saved;}}});
  const c=carrier();c.info={deviceName:'1111-A-RC',isREVControlHub:true};
  await s.open(c,saved);const api=w.win.TorqueStation.connect(w.frameWindow),names=[];api.onRobotName(n=>names.push(n));
  assert.deepEqual(await api.rcNetwork({name:'2222-B-RC'}),{name:'2222-B-RC',renamed:true,newPassword:false});
  assert.deepEqual(said,['There is no room to save this robot.']);assert.equal(names.at(-1),'2222-B-RC');await s.close();
});

test('Calibrate sees current voltage and the lowest sample only for this connection',async()=>{
  const w=world(),{station}=await load(),s=station(w.env),c=carrier();
  await s.open(c,{name:'1234-RC',url:'http://10.0.0.5/',kind:'ftc'});
  const api=w.win.TorqueStation.connect(w.frameWindow);
  assert.equal(s.battery(),null);
  api.battery(12.81);api.battery(10.95);api.battery(12.35);
  assert.equal(s.battery().volts,12.35);
  assert.equal(s.battery().low,10.95);
  api.battery(null);assert.equal(s.battery(),null);
  api.battery(12.47);assert.equal(s.battery().low,12.47);
  await s.close();assert.equal(s.battery(),null);
});
