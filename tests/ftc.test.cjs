'use strict';
const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../ui/ftc/robocol.js');const {SimController}=require('../tools/ftc-sim.cjs');const {FtcSocket,probeFtc}=require('../src/ftc.cjs');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=3000){const end=Date.now()+ms;while(Date.now()<end){if(fn())return;await wait(10);}assert.fail('condition was not met in time');}
// Driver Station and simulated robot connected through memory, with optional packet loss.
function pair(options={},drop=()=>false){let ds;const sim=new SimController({...options,send:b=>{if(!drop('rc',b))setImmediate(()=>ds.receive(b));}});ds=new R.DriverStation({send:b=>{if(!drop('ds',b))setImmediate(()=>sim.receive(b));}});sim.start();return {ds,sim,stop(){ds.stop();sim.stop();}};}

test('wire layouts match the Robocol formats used by FTC SDK 11',()=>{
  const d=R.encodePeerDiscovery({seq:0x1234,version:124,peerType:1,month:9,year:2025,major:11,minor:0});
  assert.deepEqual([...d],[3,0,10,124,1,0x12,0x34,9,0x07,0xe9,11,0,0]);
  const h=R.encodeHeartbeat({seq:7,timestamp:5n,robotState:2,t0:1,t1:2,t2:3,timeZone:'UTC'});
  assert.equal(h.length,5+8+1+24+1+3);assert.deepEqual([...h.subarray(0,5)],[1,0,h.length-5,0,7]);
  const g=R.encodeGamepad({seq:9,id:3,user:1,timestamp:10,left_stick_y:-1,a:true,right_bumper:true,start:true,gamepadType:R.GamepadType.XBOX_360});
  assert.equal(g.length,65);assert.equal(g[5],5);
  const buttons=new DataView(g.buffer).getInt32(5+1+4+8+24);assert.equal(buttons,0x100|0x8|0x1);assert.equal(g[5+1+4+8+24+4],1);assert.equal(g[5+1+4+8+24+5],2);
  const back=R.decode(g);assert.equal(back.left_stick_y,-1);assert.equal(back.a,true);assert.equal(back.b,false);assert.equal(back.user,1);
  const ack=R.decode(R.encodeCommand({seq:2,timestamp:99n,acknowledged:true,name:'CMD_INIT_OP_MODE',extra:'ignored'}));
  assert.deepEqual([ack.name,ack.acknowledged,ack.extra,ack.timestamp],['CMD_INIT_OP_MODE',true,'',99n]);
  const t=R.decode(R.encodeTelemetry({tag:'',robotState:1,strings:[['\0ƀ','Heading : 90']],numbers:[['speed',0.5]]}));
  assert.deepEqual([t.robotState,t.strings,t.numbers],[1,[['\0ƀ','Heading : 90']],[['speed',0.5]]]);
});

// FTC SDK 12.0's SoftwareVersionWarningSource reads only the first discovery: the Driver Station is obsolete when its
// build month is before August of the current season, or its FTC season (starting in September) is before the robot's.
test('the first discovery passes an SDK 12.0 Robot Controller\'s obsolete-app check',()=>{
  const sent=[];const ds=new R.DriverStation({send:b=>sent.push(b)});ds.start();ds.stop();
  const p=R.decode(sent[0]),season=(y,m)=>m>=9?y:y-1,obsolete=(y,m,nowY,nowM)=>y*12+m<(nowM>=10?nowY:nowY-1)*12+8;
  assert.deepEqual([p.version,p.major,p.minor,p.year,p.month],[124,12,0,2026,9]);
  assert.equal(obsolete(p.year,p.month,2026,10),false);assert.equal(season(p.year,p.month),season(2026,9));
});

test('station connects, lists op modes, and runs INIT, START, and STOP through the robot',async t=>{
  const {ds,sim,stop}=pair();t.after(stop);ds.start();
  await until(()=>ds.state.connection==='connected'&&ds.state.opModes.length===4&&ds.state.activeConfig);
  assert.equal(ds.state.activeConfig.name,'competition');assert.ok(!ds.state.opModes.some(m=>m.flavor==='SYSTEM'));
  await until(()=>ds.state.ping!==null&&ds.state.battery?.volts===12.84);
  ds.initOpMode('Field Centric TeleOp');await until(()=>ds.state.opModeState==='init');assert.equal(sim.opMode,'Field Centric TeleOp');
  ds.setGamepad(1,{id:7,timestamp:Date.now(),gamepadType:R.GamepadType.XBOX_360,left_stick_y:-0.75,a:true});
  await until(()=>sim.gamepads[1]?.left_stick_y===-0.75&&sim.gamepads[1].a);
  ds.startOpMode('Field Centric TeleOp');await until(()=>ds.state.opModeState==='running'&&ds.state.robotState==='RUNNING');
  await until(()=>ds.state.telemetry.lines.includes('Gamepad 1 left_stick_y : -0.75'));
  ds.setGamepad(1,null);await until(()=>sim.gamepads[1]?.id===-2&&!sim.gamepads[1].a);
  ds.stopOpMode();await until(()=>ds.state.opModeState==='stopped'&&sim.opState==='stopped');
});

test('commands are retried until acknowledged and executed once',async t=>{
  let dropped=0;const {ds,sim,stop}=pair({},(from,b)=>from==='ds'&&b[0]===R.Msg.COMMAND&&R.decode(b).name==='CMD_INIT_OP_MODE'&&dropped<2&&++dropped>0);t.after(stop);ds.start();
  await until(()=>ds.state.connection==='connected');ds.initOpMode('Red Auto');
  await until(()=>ds.state.opModeState==='init',4000);assert.equal(dropped,2);assert.equal(sim.commands.filter(c=>c.name==='CMD_INIT_OP_MODE').length,1);
  await until(()=>!ds.pending.some(c=>c.name==='CMD_INIT_OP_MODE'));
});

test('autonomous with autoTransition reports its end, and lost robots return to searching',async t=>{
  let cut=false;const {ds,sim,stop}=pair({},()=>cut);t.after(stop);ds.start();const ended=[];ds.on('op-mode-ended',m=>ended.push(m));
  await until(()=>ds.state.opModes.length===4);ds.startOpMode('Blue Auto');await until(()=>ds.state.opModeState==='running');
  ds.stopOpMode();await until(()=>ended.length===1);assert.equal(ended[0].autoTransition,'Field Centric TeleOp');
  cut=true;await until(()=>ds.state.connection==='searching',3500);assert.equal(ds.state.robotState,'UNKNOWN');
  cut=false;await until(()=>ds.state.connection==='connected',3000);
});

// The cable comes out, the driver presses START in the two seconds before the screen says so, and half a minute later the cable goes
// back in. The robot must not start then: what was asked before the link dropped is never asked again.
test('a START pressed as the link drops is not sent to the robot when it comes back',()=>{
  let now=1000,link=true;const sent=[],failed=[];
  const ds=new R.DriverStation({send:b=>{if(link)sent.push(R.decode(b));},monotonic:()=>now,clock:()=>now});ds.on('command-failed',c=>failed.push(c));
  const discovery=()=>ds.receive(R.encodePeerDiscovery({seq:1,peerType:R.PeerType.PEER})),ack=()=>{for(const c of [...ds.pending])if(!c.acknowledged)ds.receive(R.encodeCommand({...c,acknowledged:true}));};
  ds.update({connection:'searching'});discovery();ack();assert.equal(ds.connected(),true);assert.equal(ds.pending.length,0);
  link=false;now+=1500;ds.tick();assert.equal(ds.connected(),true,'the screen still says connected');
  const start=ds.startOpMode('Red Auto');assert.equal(ds.state.pendingAction,'start');
  for(let i=0;i<20;i++){now+=40;ds.tick();}
  assert.equal(ds.state.connection,'searching');assert.deepEqual(ds.pending,[],'nothing is kept for later');assert.deepEqual(failed,[start]);assert.equal(start.failed,true);assert.equal(ds.state.pendingAction,null);
  // Asked while there is no robot: not kept either, and it says so.
  const restart=ds.restartRobot(),init=ds.initOpMode('Red Auto');assert.equal(restart.failed,true);assert.equal(init.failed,true);assert.deepEqual(ds.pending,[]);assert.equal(ds.state.pendingAction,null);
  now+=30000;link=true;sent.length=0;discovery();for(let i=0;i<30;i++){now+=40;ds.tick();}
  assert.equal(ds.connected(),true);
  assert.deepEqual(sent.filter(p=>p.type===R.Msg.COMMAND&&!p.acknowledged).map(p=>p.name).filter((n,i,a)=>a.indexOf(n)===i).sort(),['CMD_REQUEST_ACTIVE_CONFIG','CMD_REQUEST_OP_MODE_LIST'],'only what a station asks on connecting');
});
test('a robot that drops as START is pressed stays stopped when it is back; so does one asked to save or restart',async t=>{
  let cut=false;const {ds,sim,stop}=pair({},()=>cut);t.after(stop);ds.start();
  await until(()=>ds.state.opModes.length===4);const before=sim.commands.length;
  cut=true;await wait(400);ds.startOpMode('Red Auto');ds.command('CMD_SAVE_CONFIGURATION','{"name":"ghost"};<Robot type="FirstInspires-FTC" />');ds.restartRobot();
  await until(()=>ds.state.connection==='searching',3500);
  cut=false;await until(()=>ds.state.connection==='connected'&&ds.state.opModes.length===4,3000);await wait(700);
  assert.equal(sim.opState,'stopped');assert.equal(sim.opMode,R.STOP_OP_MODE);assert.equal(sim.restarts,0);assert.ok(!sim.configurations.some(c=>c.name==='ghost'));
  assert.deepEqual(sim.commands.slice(before).map(c=>c.name).filter(n=>!/^CMD_REQUEST_/.test(n)),[]);
});

// Drive left for Setup: the station lives on under it, so an INIT or START still on its way must not reach the robot after the STOP.
test('leaving Drive stops an op mode that is still on its way, and an INIT or START the robot missed is not sent again',()=>{
  const station=()=>{
    let now=1000;const sent=[],ds=new R.DriverStation({send:b=>{const p=R.decode(b);if(p.type===R.Msg.COMMAND&&!p.acknowledged&&/_OP_MODE$/.test(p.name))sent.push(p);},monotonic:()=>now,clock:()=>now});let stamp=1n;
    const says=(name,extra)=>ds.receive(R.encodeCommand({seq:1,timestamp:stamp++,name,extra})),ack=()=>{for(const c of [...ds.pending])if(!c.acknowledged)ds.receive(R.encodeCommand({...c,acknowledged:true}));};
    ds.receive(R.encodePeerDiscovery({seq:1,peerType:R.PeerType.PEER}));ack();
    return {ds,sent,says,ack,names:()=>sent.splice(0).map(p=>p.name+' '+p.extra),run:ms=>{for(const end=now+ms;now<end;){now+=40;ds.tick();}}};
  };
  const STOPPED='CMD_INIT_OP_MODE '+R.STOP_OP_MODE,only=(names,what)=>assert.ok(names.length>=3&&names.every(n=>n===STOPPED),`${what} (${names})`);
  // INIT pressed and taken, not reported yet; then INIT the robot never heard.
  let s=station();s.ds.initOpMode('A');s.ack();s.names();s.ds.shutdown();assert.equal(new Set(s.sent.map(p=>p.timestamp)).size,1,'copies of one STOP');s.run(900);only(s.names(),'INIT taken');
  s=station();s.ds.initOpMode('A');s.names();s.ds.shutdown();s.run(900);only(s.names(),'INIT missed');
  s=station();s.says('CMD_NOTIFY_INIT_OP_MODE','A');s.ds.startOpMode('A');s.names();s.ds.shutdown();s.run(900);only(s.names(),'START missed');
  s=station();s.ds.shutdown();assert.deepEqual(s.names(),[],'nothing on, nothing sent');
  // An autonomous hands over to its TeleOp: that INIT is the action on its way, also when a second STOP is answered after the robot took it.
  s=station();s.ds.on('op-mode-ended',()=>s.ds.initOpMode('Drive'));s.says('CMD_NOTIFY_RUN_OP_MODE','Auto');s.says('CMD_NOTIFY_INIT_OP_MODE',R.STOP_OP_MODE);assert.equal(s.ds.state.pendingAction,'init');
  s.ack();s.says('CMD_NOTIFY_INIT_OP_MODE',R.STOP_OP_MODE);assert.equal(s.ds.state.asked,'Drive');
  s.names();s.ds.shutdown();s.run(900);only(s.names(),'the TeleOp’s INIT');assert.equal(s.ds.state.asked,'');
  // Reported, or the link lost: no longer asked for.
  s=station();s.ds.initOpMode('A');s.ack();s.says('CMD_NOTIFY_INIT_OP_MODE','A');assert.equal(s.ds.state.asked,'');s.ds.startOpMode('A');s.ack();assert.equal(s.ds.state.asked,'A');s.says('CMD_NOTIFY_RUN_OP_MODE','A');assert.equal(s.ds.state.asked,'');
  s=station();s.ds.initOpMode('A');s.ack();s.run(2100);assert.deepEqual([s.ds.state.connection,s.ds.state.asked],['searching','']);
  // Taken, and answered with STOP (an op mode the robot does not have): nothing is on its way any more.
  s=station();s.ds.initOpMode('Gone');s.ack();s.says('CMD_NOTIFY_INIT_OP_MODE',R.STOP_OP_MODE);assert.equal(s.ds.state.pendingAction,null);
});

test('a robot another station has is looked for again once it goes silent, not while it still refuses',()=>{
  let now=1000;const ds=new R.DriverStation({send:()=>{},monotonic:()=>now,clock:()=>now}),refuse=()=>ds.receive(R.encodePeerDiscovery({seq:1,peerType:R.PeerType.REJECTED}));
  for(let i=0;i<20;i++){refuse();now+=250;ds.tick();assert.equal(ds.state.connection,'rejected');}
  now+=2000;ds.tick();assert.equal(ds.state.connection,'searching');refuse();assert.equal(ds.state.connection,'rejected');
});

test('a robot with another station connected rejects this one; older robocol versions are matched',async t=>{
  const a=pair({reject:true});t.after(a.stop);a.ds.start();await until(()=>a.ds.state.connection==='rejected');
  const b=pair({version:123});t.after(b.stop);b.ds.start();await until(()=>b.ds.state.connection==='connected');assert.equal(b.ds.identity.version,123);assert.equal(b.ds.state.adaptedVersion,true);
});

test('robot camera frames, toasts, and telemetry format commands reach the station',async t=>{
  const {ds,sim,stop}=pair();t.after(stop);ds.start();const frames=[],toasts=[];ds.on('frame',f=>frames.push(f));ds.on('toast',m=>toasts.push(m.message));
  await until(()=>ds.state.connection==='connected');ds.requestFrame();await until(()=>frames.length===1);assert.deepEqual([frames[0][0],frames[0][1]],[0xff,0xd8]);
  sim.command('CMD_SET_TELEM_DISPL_FORMAT','HTML');sim.command('CMD_SHOW_TOAST',JSON.stringify({message:'Hello driver',duration:1}));
  await until(()=>ds.state.telemetry.format==='HTML'&&toasts.includes('Hello driver'));
});

test('UDP transport detects and drives a Robot Controller on port 20884',async t=>{
  let robot;try{robot=await startUdpRobot({address:'127.0.0.2'});}catch(e){t.skip('127.0.0.2 loopback is unavailable: '+e.message);return;}
  t.after(()=>robot.close());
  assert.equal((await probeFtc('127.0.0.2')).ftc,true);
  const socket=await new FtcSocket('127.0.0.2').open();t.after(()=>socket.close());
  const ds=new R.DriverStation({send:b=>socket.send(b)});socket.onPacket(b=>ds.receive(b));ds.start();t.after(()=>ds.stop());
  await until(()=>ds.state.connection==='connected'&&ds.state.opModes.length===4);ds.initOpMode('Servo Tuner');await until(()=>robot.sim.opState==='init');
  await assert.rejects(new FtcSocket('127.0.0.2').open(),/in use/);
});

test('website robots are not mistaken for FTC robots',async()=>{assert.equal((await probeFtc('127.0.0.3',{timeout:300})).ftc,false);});

test('a robot is found at the fixed FTC addresses without typing an IP',async t=>{
  const {findFtc,FTC_ADDRESSES}=require('../src/ftc.cjs');assert.deepEqual(FTC_ADDRESSES,['192.168.43.1','192.168.49.1']);
  let robot;try{robot=await startUdpRobot({address:'127.0.0.2'});}catch(e){t.skip('127.0.0.2 loopback is unavailable: '+e.message);return;}t.after(()=>robot.close());
  assert.equal(await findFtc(['127.0.0.3','127.0.0.2']),'127.0.0.2');assert.equal(await findFtc(['127.0.0.3'],{timeout:300}),null);
});

test('Configure Robot and Self Inspect from the Driver Station: delete a configuration, read the inspection report',async t=>{
  const {ds,sim,stop}=pair({configurations:[{name:'competition',xml:'<Robot type="FirstInspires-FTC" />'},{name:'practice',xml:'<Robot type="FirstInspires-FTC" />'}]});t.after(stop);ds.start();
  const answers=[];ds.on('command',c=>answers.push(c));
  await until(()=>ds.state.connection==='connected'&&ds.state.activeConfig?.name==='competition');
  ds.command('CMD_DELETE_CONFIGURATION',JSON.stringify({name:'practice',resourceId:0,location:'LOCAL_STORAGE',isDirty:false}));
  await until(()=>sim.configurations.length===1);assert.equal(ds.state.activeConfig.name,'competition');
  // Deleting the active one leaves the robot with none.
  ds.command('CMD_DELETE_CONFIGURATION',JSON.stringify({name:'competition',resourceId:0,location:'LOCAL_STORAGE',isDirty:false}));
  await until(()=>ds.state.activeConfig?.name==='No Config Set');assert.equal(sim.configurations.length,0);
  ds.command('CMD_REQUEST_INSPECTION_REPORT');await until(()=>answers.some(c=>c.name==='CMD_REQUEST_INSPECTION_REPORT_RESP'));
  const report=JSON.parse(answers.find(c=>c.name==='CMD_REQUEST_INSPECTION_REPORT_RESP').extra);assert.equal(report.name,'9999-C-RC');assert.equal(report.bt,false);assert.equal(report.chOs,'1.1.6');
});

// Drive's screen (ui/ftc/ds.js) on a stand-in page and session. sent: every INIT, START and STOP it asks of the robot.
async function screen(info={}){
  const vm=require('node:vm'),{EventEmitter}=require('node:events'),fs=require('node:fs');
  const els=new Map(),anything=()=>new Proxy(function(){},{get:(o,k)=>k==='then'?undefined:k===Symbol.toPrimitive?()=>'':k===Symbol.iterator?[][Symbol.iterator]:k in o?o[k]:(o[k]=anything()),set:(o,k,v)=>{o[k]=v;return true;},apply:()=>anything(),construct:()=>anything()});
  const el=s=>{if(!els.has(s))els.set(s,anything());return els.get(s);},events={},keys={},inits=[],sent=[];
  class Session extends EventEmitter{constructor(){super();this.state=Object.assign(anything(),{connection:'connected',opModeState:'stopped',pendingAction:null,asked:'',opModes:[{name:'Auto',flavor:'AUTONOMOUS'},{name:'Drive',flavor:'TELEOP'}]});}
    initOpMode(n){inits.push(n);sent.push('INIT '+n);}startOpMode(n){sent.push('START '+n);}stopOpMode(){sent.push('STOP');}restartRobot(){sent.push('RESTART');}shutdown(){}start(){}requestAbout(){}}
  let session;const window={Robocol:{STOP_OP_MODE:'$Stop$Robot$',DriverStation:class{constructor(){return session=new Session();}}},
    DeckTorqueOwn:{kind:()=>'',listed:m=>m||[]},DeckDsPages:{init(){},open:()=>false},ftcHost:{info:async()=>({name:'R',host:'192.168.43.1',...info}),send(){},onPacket(){}},
    addEventListener:(e,fn)=>{events[e]=fn;}};
  const g={window,document:{querySelector:el,createElement:anything,createElementNS:anything,createTextNode:anything,addEventListener:(e,fn)=>{(keys[e]||=[]).push(fn);},documentElement:anything(),body:anything(),fonts:anything(),hasFocus:()=>false,hidden:false},
    navigator:{getGamepads:()=>[]},localStorage:{getItem:()=>null,setItem(){}},setTimeout,clearTimeout,setInterval:()=>0,clearInterval(){},requestAnimationFrame:()=>0,console};
  g.DeckTorqueOwn=window.DeckTorqueOwn;g.addEventListener=window.addEventListener;Object.assign(window,{document:g.document,navigator:g.navigator});
  // Any other browser name the screen reaches for is a stand-in that does nothing.
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/ftc/ds.js'),'utf8'),new Proxy(g,{get:(o,k)=>k in o?o[k]:k in globalThis?globalThis[k]:(o[k]=anything()),has:()=>true}));await wait(20);
  // What the robot says, and a key press on an element: on, a selector it is inside of. True when the page kept the key to itself.
  const says=state=>{Object.assign(session.state,state);session.emit('state',session.state);};
  const press=(key,{on='',repeat=false}={})=>{let kept=false;for(const fn of keys.keydown)fn({key,code:key===' '?'Space':key,repeat,target:{closest:s=>on&&s.split(',').includes(on)||null},preventDefault:()=>{kept=true;},stopPropagation(){}});return kept;};
  return {el,events,inits,sent,session,window,says,press};
}

// An autonomous that ends goes on to its TeleOp only when the student ran it. A stop Torque sent as Drive is left or the page goes
// away INITs nothing on a robot nobody is watching.
test('an autonomous Torque stopped as Drive was left does not INIT its TeleOp',async()=>{
  const {el,events,inits,session,window}=await screen();
  const ended=()=>session.emit('op-mode-ended',{name:'Auto',autoTransition:'Drive'});
  ended();assert.deepEqual(inits,['Drive'],'the student’s autonomous goes on to its TeleOp');
  window.deckShutdown();ended();assert.deepEqual(inits,['Drive'],'nothing is INITed after Drive is left');
  el('#main-action').onclick();assert.deepEqual(inits,['Drive','Drive'],'the student pressed INIT');ended();assert.equal(inits.length,3,'a press of INIT allows it again');
  events.pagehide();ended();assert.equal(inits.length,3,'nothing is INITed as the page goes away');
  // The robot gone: the greyed op mode controls say why (ui/pointer.js shows it), not "Complete the current step".
  const ids=['#auto-list','#teleop-list','#opmode-name','#main-action'],reasons=()=>ids.map(id=>el(id).dataset.disabledReason);
  session.state.connection='searching';session.emit('state',session.state);await wait(20);
  assert.equal(el('#main-action').disabled,true);
  assert.deepEqual(reasons(),ids.map(()=>'The robot is not connected. Wait for Robot Connected, then try again.'));
  session.state.connection='rejected';session.emit('state',session.state);await wait(20);
  assert.match(el('#main-action').dataset.disabledReason,/Another Driver Station is connected/);
  session.state.connection='connected';session.emit('state',session.state);await wait(20);
  assert.deepEqual(reasons(),ids.map(()=>''));
});

test('pressing STOP again, or holding Space, never INITs or STARTs; STOP itself is never held back',async()=>{
  const {el,sent,session,window,says,press}=await screen(),click=()=>el('#main-action').onclick(),now=Date.now;let at=now();Date.now=()=>at;
  try{
    session.emit('op-mode-ended',{name:'Auto',autoTransition:'Drive'});sent.length=0;// Drive is picked
    says({activeOpMode:'Drive',opModeState:'init'});click();assert.deepEqual(sent,['START Drive'],'going from INIT to running is no end');
    says({opModeState:'running'});click();click();assert.deepEqual(sent.splice(0),['START Drive','STOP','STOP'],'each STOP is sent');
    says({activeOpMode:'$Stop$Robot$',opModeState:'stopped'});
    // Presses 0.4 s, then 1.9 s apart: each begins the two seconds again, and the button is greyed, not disabled, so that it hears them.
    for(let i=0;i<10;i++){at+=i<5?400:1900;click();}assert.deepEqual(sent,[]);
    const go=el('#main-action'),greyed={};go.setAttribute=(k,v)=>{greyed[k]=v;};says({});await wait(20);
    assert.deepEqual([greyed['aria-disabled'],go.disabled,go.dataset.disabledReason],['true',false,'Wait two seconds, then press INIT.']);
    at+=2000;says({});await wait(20);assert.deepEqual([greyed['aria-disabled'],go.dataset.disabledReason],['false','']);
    // The autonomous's TeleOp was INITed meanwhile: START is held back too, and Space stops it.
    says({activeOpMode:'Drive',opModeState:'running'});says({activeOpMode:'Drive',opModeState:'init'});for(let i=0;i<4;i++){at+=1900;click();}assert.deepEqual(sent,[]);
    assert.equal(press(' ',{on:'#main-action'}),true);assert.deepEqual(sent.splice(0),['STOP']);
    says({activeOpMode:'$Stop$Robot$',opModeState:'stopped'});
    // Space held on, or pressed on the round button: kept from it, whenever.
    at+=5000;assert.equal(press(' ',{on:'#dialog-ok',repeat:true}),true,'held after its STOP, it presses no other button either');
    assert.equal(press(' ',{on:'#main-action'}),true);assert.equal(press(' ',{on:'#auto-list'}),false,'a fresh Space presses other buttons as always');
    assert.equal(press('Enter',{on:'#main-action',repeat:true}),true);assert.equal(press('Enter',{on:'#main-action'}),false);
    click();assert.deepEqual(sent,['INIT Drive'],'after the rest, INIT is INIT');
    // On its way: Space takes it back.
    says({pendingAction:'init'});press(' ');assert.equal(sent.at(-1),'STOP');
    // Taken by the robot, and a second STOP answered since: it is still on its way.
    sent.length=0;says({pendingAction:null,asked:'Drive'});assert.equal(window.deckBusy(),true);press(' ');assert.deepEqual(sent.splice(0),['STOP']);says({asked:''});assert.equal(window.deckBusy(),false);
    // The link lost under a running op mode for longer than the rest, with presses the button cannot hear: the rest begins once the robot is back.
    const link=up=>{says(up?{connection:'connected'}:{connection:'searching',activeOpMode:'$Stop$Robot$',opModeState:'stopped'});session.emit(up?'connected':'disconnected');};
    // One press comes as the link drops, before the button is drawn disabled.
    says({activeOpMode:'Drive',opModeState:'running'});link(false);click();at+=5000;link(true);for(let i=0;i<4;i++){at+=600;click();}assert.deepEqual(sent,[]);
    at+=2000;click();assert.deepEqual(sent.splice(0),['INIT Drive']);
    link(false);at+=5000;link(true);click();assert.deepEqual(sent,['INIT Drive'],'nothing was on, nothing waits');
  }finally{Date.now=now;}
});

test('Restart Robot INITs no TeleOp after the autonomous it ended, and a STOP pressed after it still says when it failed',async()=>{
  const {el,inits,sent,session,says}=await screen(),failed=()=>session.emit('command-failed',{name:'CMD_INIT_OP_MODE',extra:'$Stop$Robot$'}),said=()=>el('#ds-toast').textContent;
  says({activeOpMode:'Auto',opModeState:'running'});el('#menu-restart').onclick();assert.deepEqual(sent,['RESTART']);
  session.emit('op-mode-ended',{name:'Auto',autoTransition:'Drive'});assert.deepEqual(inits,[]);
  el('#main-action').onclick();failed();assert.match(said(),/^The robot did not confirm STOP\. Press STOP again\./);
  // The link lost with a STOP on its way, in the order the session says it.
  says({connection:'searching',opModeState:'stopped'});failed();session.emit('disconnected');
  assert.match(said(),/^The robot did not confirm STOP\. It stops by itself about 2 seconds after it loses the connection\./);
});

test('a restart the robot never took is said over the lost link’s own words, but never over a lost STOP',async()=>{
  const owed='The robot still needs a restart.';
  for(const stopFirst of [false,true]){
    const {el,session,says,window}=await screen(),said=()=>el('#ds-toast').textContent,restart={name:'CMD_RESTART_ROBOT',extra:''};let sent;
    session.restartRobot=()=>restart;window.DeckDsPages.restarted=c=>{sent=c;};window.DeckDsPages.notRestarted=c=>c===sent?owed:'';
    says({activeOpMode:'Auto',opModeState:'running'});el('#menu-restart').onclick();assert.equal(sent,restart);assert.equal(said(),'Restarting Robot');
    if(stopFirst)el('#main-action').onclick();
    says({connection:'searching',opModeState:'stopped'});if(stopFirst)session.emit('command-failed',{name:'CMD_INIT_OP_MODE',extra:'$Stop$Robot$'});
    session.emit('command-failed',{name:'CMD_REQUEST_FRAME',extra:''});session.emit('command-failed',restart);session.emit('disconnected');
    assert.match(said(),stopFirst?/^The robot did not confirm STOP\./:/^The robot still needs a restart\.$/);
  }
});

test('the autonomous Torque just sent has its 30 s stop on, and the stopwatch changes nothing while it runs',async()=>{
  const {el,session,says}=await screen({select:'Auto'});
  says({});await wait(20);assert.equal(el('#timer-switch').checked,true);
  says({activeOpMode:'Auto',opModeState:'running'});await wait(20);el('#timer').onclick();await wait(20);assert.equal(el('#timer-switch').checked,true);
  says({activeOpMode:'$Stop$Robot$',opModeState:'stopped'});await wait(20);el('#timer').onclick();await wait(20);assert.equal(el('#timer-switch').checked,false);
  says({activeOpMode:'Auto',opModeState:'running'});await wait(20);el('#timer').onclick();await wait(20);assert.equal(el('#timer-switch').checked,false,'no countdown started, so it stays off');
});

// A configuration command waits as long as its caller does: the robot is still there (its packets come) but has not taken the save.
// An op mode command, and any command asked without a window, gives up after ten more tries, 200 ms apart, as before.
test('a configuration command is sent for its whole window; op mode commands still give up after about 2 s',()=>{
  let now=0;const ds=new R.DriverStation({send:()=>{},monotonic:()=>now,clock:()=>now}),failed=[];ds.on('command-failed',c=>failed.push(c.name));
  const alive=()=>ds.receive(R.encodePeerDiscovery({seq:1,peerType:R.PeerType.PEER}));alive();ds.pending=[];
  const save=ds.command('CMD_SAVE_CONFIGURATION','x',{retryMs:8000}),plain=ds.command('CMD_REQUEST_ABOUT_INFO'),init=ds.command('CMD_INIT_OP_MODE','Red Auto',{retryMs:8000}),restart=ds.restartRobot({retryMs:8000});
  const run=ms=>{for(const end=now+ms;now<end;){now+=40;alive();ds.tick();}};
  run(2600);assert.deepEqual(failed,['CMD_REQUEST_ABOUT_INFO','CMD_INIT_OP_MODE'],'the plain command and the op mode command, whatever window was asked');
  run(2400);assert.equal(save.failed,undefined,'still sent at 5 s');assert.equal(restart.failed,undefined);assert.ok(save.attempts>20,`sent ${save.attempts} times`);
  run(3400);assert.equal(save.failed,true,'gone after its 8 s');assert.equal(restart.failed,true);assert.equal(plain.failed,true);assert.equal(init.failed,true);
  // The link dropping still fails one inside its window at once.
  const late=ds.command('CMD_DELETE_CONFIGURATION','y',{retryMs:60000});run(200);now+=2100;ds.tick();assert.equal(late.failed,true);assert.equal(ds.state.connection,'searching');
});

// START, then STOP before the robot took the START: the START copy must not be sent again after the STOP, or a lost first copy
// over Wi-Fi starts the op mode after the student stopped it.
test('a START not yet acknowledged is not sent again after STOP',()=>{
  const out=[];let mono=0;
  const ds=new R.DriverStation({send:b=>{const p=R.decode(b);if(p.type===R.Msg.COMMAND)out.push(p.name+' '+p.extra);},monotonic:()=>mono});
  ds.receive(R.encodePeerDiscovery({}));assert.equal(ds.state.connection,'connected');out.length=0;
  const start=ds.startOpMode('TeamAuto');mono+=50;const init=ds.initOpMode('Other');mono+=50;ds.stopOpMode();
  assert.equal(start.failed,true);assert.equal(init.failed,true);assert.equal(ds.state.pendingAction,'stop');
  const stop=ds.pending.find(c=>c.extra===R.STOP_OP_MODE);ds.receive(R.encodeCommand({timestamp:stop.timestamp,acknowledged:true,name:stop.name}));
  out.length=0;for(let i=0;i<10;i++){mono+=250;ds.flush(mono);}
  assert.ok(!out.some(x=>x.startsWith('CMD_RUN_OP_MODE')||x==='CMD_INIT_OP_MODE Other'),`sent after the acknowledged STOP: ${out}`);
});
