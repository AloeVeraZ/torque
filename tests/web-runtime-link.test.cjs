'use strict';
require('./no-robot.cjs');
// web/runtime.js's robotLink against fake carriers and a recording robot-wire.js: nothing here reaches a robot.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const deps=path.resolve(__dirname,'../.cache/simulation-deps/node_modules');
const linkTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);

let code;
function bundle(){
  // Every import of runtime.js but robot-addresses and sim-geometry is a stand-in read from the test's globals.
  const stubs={'./resume.js':'export const createResume=()=>({navigate(){},mount(){}});','./robot-names.js':'export const askSetupName=0,nameKey=0,nameProblem=0;',
    './network.js':'export const setupNetwork=()=>{};','./hub-reset-view.js':'export const setupHubReset=o=>{globalThis.__reset=o;};','./hub-wifi-view.js':'export const setupHubWifi=o=>{globalThis.__hubWifi=o;};','./controllers.js':'export const controllers=o=>{globalThis.__controllers=o;return {station:{input:()=>({}),onInput:()=>()=>{},key(){},release(){},capture(){},block(){globalThis.__log.push("block");}},controllerInfo:1};};',
    './screen.js':'export const setupBrowserUI=o=>{globalThis.__ui=o;},inspectUSB=()=>{globalThis.__log.push("inspect");return null;},offline={},programmerButton=()=>{},'+
      'connectUSB=()=>{globalThis.__log.push("connectUSB");},usbPending=()=>!!globalThis.__pending;',
    './own.js':['debugCurrent','debugIdle','send','runDebug','debugGuard','usbCrashes','debugName','debugSource','buildProblem',
      'servoTestName','servoTestSource','servoTestCurrent','servoPlanText','servoPlan','runServoTest','switchOff'].map(n=>`export const ${n}=(...a)=>globalThis.__own.${n}(...a);`).join('')+
      'export const DEBUG_FILE="TorqueDebug.java",RETIRED_FILES=[],SERVO_TEST_FILE="TorqueServoTest.java";',
    './usb.js':'export const TorqueUsb=globalThis.__usb;','./rc-update.js':'export const update=(c,o)=>globalThis.__update(c,o);','./driver-hub.js':'export const driverHub={};','./wifi-link.js':'export const idle=async()=>globalThis.__idle,putWifiLink=(c,o)=>globalThis.__put?globalThis.__put(c,o):Promise.resolve(false);','./wifi.js':'export const TorqueWifi=globalThis.__wifi;',
    '../ui/ftc/robot-wire.js':'export default globalThis.__wire;','../ui/ftc/robot-config.js':'export default globalThis.DeckRobotConfig;'};
  const plugin={name:'stubs',setup(b){
    // robot-wire.js is stood in for wherever it is imported (web/station.js too); the rest only from runtime.js.
    b.onResolve({filter:/.*/},a=>stubs[a.path]&&(a.importer.endsWith('runtime.js')||a.path==='../ui/ftc/robot-wire.js')?{path:a.path,namespace:'stub'}:undefined);
    b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'js'}));
  }};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/runtime.js')],bundle:true,write:false,format:'iife',
    platform:'browser',target:'es2022',loader:{'.java':'text'},define:{TORQUE_VERSION:'"test"'},plugins:[plugin]}).then(r=>r.outputFiles[0].text);
}

const UP='  2: 2B00A8C0:5194 00000000:0000 07\n',XML='<Robot type="FirstInspires-FTC"><LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173" port="0" /></Robot>';
// A Driver Station link that answers nothing: enough for web/link.js and web/station.js.
const fakeLink=()=>({send(){},onPacket:()=>()=>{},onClose(){},async close(){}});
// Every world stops following the hub's USB ports after its test, so no read timer outlives it.
const worlds=[];test.afterEach(async()=>{for(const w of worlds.splice(0))await w.link('usb-watch',{on:false}).catch(()=>{});});
async function world({BroadcastChannel,hubs=[{serial:'HUB1'}],saved=[],ping=()=>({robot:false,helper:false}),udp=UP,grace,first='Arm.xml\nOld.xml\nnotes.txt\n',tab=new Map(),deafTo=()=>false}={}){
  const log=[],store=new Map(),files={'/sdcard/FIRST/':first};
  const usb={kind:'usb',host:'usb',id:'usb:HUB1',serial:'HUB1',robocol:async()=>{log.push('robocol usb');return fakeLink();},
    async shell(cmd){log.push('sh '+cmd);if(cmd.includes('/proc/net/udp'))return w.udp;if(cmd.startsWith('am start')){w.udp=UP;return '';}
      if(cmd.startsWith('ls'))return files['/sdcard/FIRST/'];const cat=/^cat '([^']+)'/.exec(cmd);if(cat)return cat[1].endsWith('.xml')?XML:'';
      if(cmd.startsWith('ip neigh'))return w.neigh??'';if(cmd.startsWith('if [ -f'))return w.tuningFile??'missing\n';if(cmd.startsWith('mv -f'))return 'moved\n';return '';},
    async http(method,p){log.push('http '+p);return p==='/js/rcInfo.json'?{status:200,text:JSON.stringify({activeConfigName:'Arm',deviceName:'1234-RC'})}:{status:200,text:"allHardwareIdentifiers = ['armAsDcMotor']"};},
    async push(p,bytes){log.push('push '+p.replace(/\.[0-9a-f-]{36}\.tmp$/,'.tmp'));w.pushed=new TextDecoder().decode(bytes);}};
  const wifiOf=host=>({kind:'wifi',host,id:'wifi:'+host,robocol:async()=>{log.push('robocol '+host);const no=deafTo(host);if(no?.message)throw no;if(w.unreachable||no)throw Error('Torque could not reach the robot at '+host+'.');return fakeLink();},
    http:async()=>({status:404,text:''})});
  const record=name=>async(c,...args)=>{log.push(`${name} ${c.kind}:${c.host}`);if(w.restarted?.[name]>0){w.restarted[name]--;throw Object.assign(Error('restarted'),{code:'USB_RELAY_RESTARTED'});}if(w.fails?.[name])throw Error(w.fails[name]);return w.answers[name]??{name,args};};
  const wire={};for(const n of ['readConfigurations','connectionCheck','scanDevices','writeConfiguration','activateConfiguration','deleteConfiguration','rcHubs'])wire[n]=record(n);
  wire.rcInfo=async c=>{const r=await c.http('GET','/js/rcInfo.json');return r.status===200?JSON.parse(r.text):null;};wire.blocksHardware=js=>/armAsDcMotor/.test(js)?[{name:'arm'}]:[];
  const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  storage.setItem('torque-web:robots',JSON.stringify({version:2,lastId:null,robots:saved}));
  const mount={append:f=>{log.push('frame');w.frames.push(f);}},listeners={};
  const document={hidden:false,fullscreenElement:null,baseURI:'https://torque.test/',addEventListener(){},
    querySelector:q=>q==='#robot-mount'?mount:q==='dialog[open]'?(w.dialogOpen?{}:null):null,
    createElement:()=>({setAttribute(){},addEventListener(t,fn){this['on'+t]=fn;},remove(){},contentWindow:{}})};
  // grace: the Servo Test's 30 s before its switch-off, shortened.
  const context={BroadcastChannel,console,setTimeout:grace===undefined?setTimeout:(f,ms)=>setTimeout(f,ms===30000?grace:ms),clearTimeout,queueMicrotask,TextEncoder,TextDecoder,URL,crypto:globalThis.crypto,localStorage:storage,sessionStorage:{getItem:k=>tab.get(k)??null,setItem:(k,v)=>tab.set(k,String(v)),removeItem:k=>tab.delete(k)},screen:{},devicePixelRatio:1,
    document,TorquePhysics:{practiceInput(){}},addEventListener:(t,fn)=>{listeners[t]=fn;},__log:log,
    toast:text=>w.toasts.push(text),open:(url,target)=>{log.push(`tab ${url} ${target}`);const tab={opener:'me'};w.tabs.push(tab);return tab;},
    TorqueStorageUI:null,__own:{servoTestName:()=>'Torque_Servo',servoTestSource:()=>'servo',servoTestCurrent:async()=>true,servoPlanText:()=>'',
      servoPlan:async(c,plan)=>{log.push('plan '+c.kind);},switchOff:async()=>({changed:false}),
      runServoTest:(c,o)=>{let end;const t={o,halts:0,halt(){t.halts++;},stop:why=>{t.stopped??=why??'stopped';end(why??'stopped');},ended:new Promise(r=>{end=r;})};log.push('servo '+c.kind);w.servos.push(t);return t;},debugCurrent:async()=>({current:true}),debugIdle:async()=>true,usbCrashes:async()=>null,debugGuard:async()=>{},
      debugName:()=>'Torque_Debug',debugSource:()=>'source',buildProblem:()=>'',send:async()=>{log.push('install');await w.installing;return {built:true};},runDebug:(c,o)=>{let end;const d={o,halts:0,halt(){d.halts++;},camera:()=>true,send:()=>true,stop:why=>end(why),abandon(){},ended:new Promise(r=>{end=r;})};w.sessions.push(d);return d;}},
    DeckRobotConfig:require('../ui/ftc/robot-config.js'),DeckTune:require('../ui/sim-tune.js'),DeckCalibrationHistory:require('../ui/calibration-history.js'),
    __wire:wire,
    __usb:{supported:true,devices:async()=>{log.push('devices');return w.hubs;},open:async serial=>{log.push('open '+serial);return usb;},choose:async()=>{log.push('choose');return w.picked??null;},
      current:()=>w.current?{...usb,serial:w.current,id:'usb:'+w.current}:null,close:()=>{log.push('close');return !!w.current;},onYield:fn=>{w.yieldUsb=fn;},onChange:fn=>{w.usbChange=fn;},onLeave:fn=>{w.leavers.push(fn);}},
    __wifi:{open:host=>{log.push('wifi '+host);return wifiOf(host);},ping:async host=>{log.push('ping '+host);return w.ping(host);},missing:host=>'missing helper at '+host,outdated:()=>'older link',linkVersion:4}};
  context.window=context;
  const w={leavers:[],log,hubs,udp,answers:{},usb,store,ping,frames:[],tabs:[],toasts:[],sessions:[],servos:[],listeners,pushed:[],debugEvents:[],servoEvents:[]};worlds.push(w);
  vm.runInNewContext(await bundle(),context);
  w.link=context.deck.robotLink;w.deck=context.deck;w.context=context;
  context.deck.onUsbWatch(s=>w.pushed.push(s));context.deck.onRobotDebug(e=>w.debugEvents.push(e));context.deck.onRobotServo(e=>w.servoEvents.push(e));
  // The page starting up: web/screen.js is given the robot it opens hubs in.
  context.TorqueStorageUI={mount:()=>null};context.deck.webReady();w.robot=context.__ui.robot;
  return w;
}
// Answers come from the VM's realm, so they are compared as plain data.
const plain=v=>JSON.parse(JSON.stringify(v)),ftc=(name,url)=>({id:name,name,url,kind:'ftc'});

linkTest('detect lists a hub on the cable without opening it, else a saved robot or the hub’s own address whose Wi-Fi link answers',async()=>{
  let w=await world({saved:[ftc('Bot','http://10.0.0.5:8080')]});
  assert.deepEqual(plain(await w.link('detect')),{usb:{found:true,serial:'HUB1'},wifi:null},'found, and nothing more: the page asks to recover a hub said to be plugged in');
  assert.ok(!w.log.some(l=>/^(open|ping)/.test(l)),'no open and no ping while a hub is on the cable');
  w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:true})});
  assert.deepEqual(plain((await w.link('detect')).wifi),{ssid:'',robot:true,reachable:true,host:'10.0.0.5',name:'Bot'});
  w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:false})});
  const d=await w.link('detect');
  assert.equal(d.wifi,null);assert.equal(d.usb.message,'missing helper at 10.0.0.5');
  w=await world({hubs:[]});
  assert.match((await w.link('detect')).usb.message,/press Connect USB/,'Chrome needs the hub chosen once, in its picker');
  assert.ok(!w.log.some(l=>l.startsWith('ping')),'a browser that never had a robot is not asked about the local network');
  w.store.set('torque-web:hub-seen','true');assert.match((await w.link('detect')).usb.message,/press Connect USB/,'a paired Hub also waits for a press');
  assert.deepEqual(w.log.filter(l=>l.startsWith('ping')).sort(),['ping 192.168.43.1','ping 192.168.49.1'],'once a hub was here, where a Control Hub or a Robot Controller phone puts itself');
});

linkTest('A hub plugged in while a calibration runs opens no station, and a press says to cancel it first',async()=>{
  const w=await world();w.context.deckRun=()=>true;
  await w.robot.show(w.usb,{pressed:false});await assert.rejects(w.robot.show(w.usb,{pressed:true}),/Calibration is running on the robot\. Press the spacebar to cancel it first\./);
  assert.equal(w.frames.length,0);w.context.deckRun=()=>false;await w.robot.show(w.usb,{pressed:true});assert.equal(w.frames.length,1,'and it opens once the run has ended');
});

linkTest('each Robocol action goes to the carrier its host names',async()=>{
  const w=await world();w.answers.connectionCheck=[];
  for(const [action,fn] of [['read-all','readConfigurations'],['check','connectionCheck'],['activate','activateConfiguration'],['delete-config','deleteConfiguration'],['configure','writeConfiguration']]){
    for(const host of ['usb','10.0.0.5']){
      w.log.length=0;await w.link(action,{host,name:'Arm',xml:XML});
      assert.ok(w.log.includes(`${fn} ${host==='usb'?'usb:usb':'wifi:10.0.0.5'}`),`${action} over ${host}: ${w.log}`);
    }
  }
  w.log.length=0;await w.link('activate',{host:'usb',name:'Arm',noStart:true});
  assert.ok(!w.log.some(l=>l.startsWith('sh am start')),'nobody pressed, so the Robot Controller is not started');
  w.udp='';w.log.length=0;
  await assert.rejects(w.link('scan',{host:'usb',noStart:true}),{message:'The Robot Controller app on this Control Hub is not answering. Press Scan to start it, or restart the robot.'});
  assert.ok(!w.log.some(l=>l.startsWith('sh am start')||l.startsWith('scanDevices')||l.startsWith('rcHubs')),'and the task does not run on a hub whose app is down');
  w.udp=UP;
  w.restarted={connectionCheck:1};w.log.length=0;
  await w.link('check',{host:'usb'});
  assert.equal(w.log.filter(l=>l.startsWith('connectionCheck')).length,2,'one more try after the relay restarted');
  w.restarted={connectionCheck:2};
  assert.deepEqual(plain(await w.link('check',{host:'usb'})),[{name:'Control Hub on USB-C',ok:true,detail:'HUB1'},{name:'Talk to the robot',ok:false,detail:'restarted'}]);
});

linkTest('a robot held by another Driver Station names who is on its Wi-Fi, over the cable only',async()=>{
  const w=await world(),held='Another Driver Station is connected to this robot.';w.fails={connectionCheck:held};
  w.neigh='192.168.43.4 lladdr aa:bb:cc:dd:ee:ff REACHABLE\n192.168.43.9 lladdr 11:22:33:44:55:66 STALE\n';
  const said=plain(await w.link('check',{host:'usb'})).at(-1);
  assert.match(said.detail,/a device on the robot’s own Wi-Fi \(192\.168\.43\.4\), most likely a Driver Hub that is switched on\. Turn it off/,'only a device it is talking to now');
  w.neigh='';assert.equal(plain(await w.link('check',{host:'usb'})).at(-1).detail,held,'nobody found: the robot’s own words');
  w.neigh='192.168.43.4 lladdr aa:bb:cc:dd:ee:ff REACHABLE\n';w.log.length=0;
  assert.equal(plain(await w.link('check',{host:'10.0.0.5'})).at(-1).detail,held,'over Wi-Fi the hub is not asked');assert.ok(!w.log.some(l=>l.startsWith('sh ip neigh')));
});

linkTest('take-back is only for a press over the cable, and nothing else ever restarts the robot’s app',async()=>{
  const w=await world(),held='Another Driver Station is connected to this robot.',am=()=>w.log.filter(l=>l.startsWith('sh am '));
  let hooks=null;w.context.__wire.session=async(c,task)=>{hooks=c.hooks;await c.hooks.priority.take();return task({});};
  w.fails={connectionCheck:held,scanDevices:held};await w.link('check',{host:'usb'});await assert.rejects(w.link('scan',{host:'usb'}),{message:held});
  await assert.rejects(w.link('take-back',{host:'usb',noStart:true}),/USB-C cable, then press Take the robot back/);
  await assert.rejects(w.link('take-back',{host:'10.0.0.5'}),/USB-C cable, then press Take the robot back/);
  assert.deepEqual([am().length,hooks],[0,null]);
  assert.equal(await w.link('take-back',{host:'usb',serial:'HUB1'}),true);assert.equal(am().length,1);assert.equal(w.usb.hooks,undefined,'nothing is left on the hub’s carrier');
});

linkTest('take-back is refused for another hub and during a send, waits for a Torque Debug install, and leaving Setup lets the robot go',async()=>{
  const w=await world(),am=()=>w.log.filter(l=>l.startsWith('sh am ')),press=(serial='HUB1')=>w.link('take-back',{host:'usb',serial});
  // The kept station runs on intervals, and a session here opens a link as the real one does.
  Object.assign(w.context,{setInterval,clearInterval});let sent=0,open=0;
  w.usb.robocol=async()=>{open++;return {send(){sent++;},onPacket:()=>()=>{},onClose(){},async close(){open--;}};};
  w.context.__wire.session=async(c,task)=>{const link=await c.robocol();try{await c.hooks.priority.take();return await task({});}finally{await link.close();}};
  w.current='HUB1';await w.deck.page('setup');
  await assert.rejects(press('HUB2'),/choose the Control Hub/);
  let finish;const installer=w.context.__own.send;w.context.__own.send=()=>new Promise(r=>{finish=r;});
  const sending=w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}});await settle();
  assert.equal(w.yieldUsb(),false,'an upload cannot be interrupted');
  await assert.rejects(press(),{message:'The robot is busy. Wait for the current operation to finish.'});finish({});await sending;
  assert.equal(w.yieldUsb(),true,'the previous upload has released the cable');
  assert.equal(am().length,0);w.context.__own.send=installer;
  let checked;w.context.__wire.connectionCheck=()=>new Promise(r=>{checked=r;});const check=w.link('check',{host:'usb'});await settle();
  await assert.rejects(press(),{message:'The robot is busy. Wait for the current operation to finish.'});checked([]);await check;
  assert.equal(am().length,0);
  let built;w.installing=new Promise(r=>{built=r;});const install=w.link('debug-install',{host:'usb'});await settle();
  const taking=press();await settle();assert.equal(am().length,0,'the app is not stopped in the middle of a build');
  built();await install;await taking;assert.equal(am().length,1);
  const wait=()=>new Promise(r=>setTimeout(r,200)),before=sent;await wait();assert.equal(open,1);assert.ok(sent>before,'the kept station is asking');
  await w.link('usb-watch',{on:false});await settle();const after=sent;await wait();assert.deepEqual([open,sent],[0,after],'and it has let go');
});

linkTest('scan shows the hubs the robot has open first, then each answer',async()=>{
  const w=await world(),seen=[];w.deck.onRobotScan(p=>seen.push(p));
  w.answers.rcHubs=[{parentSerial:'(embedded)',moduleAddress:173,name:'Control Hub'}];
  await w.link('scan',{host:'10.0.0.5'});
  assert.equal(seen.length,1);assert.equal(seen[0].portals[0].serial,'(embedded)');
  assert.ok(w.log.includes('scanDevices wifi:10.0.0.5'));
});

test('the tuning file is read with a command a Control Hub has: its head takes no -c',()=>{
  for(const f of ['../web/runtime.js','../src/robot-link.cjs'])assert.match(fs.readFileSync(path.join(__dirname,f),'utf8'),/if \[ -f \$\{file\} \]; then dd if=\$\{file\} bs=4096 count=/,f);
});

linkTest('read-usb reads the files with their notes, the active one from the robot’s web server',async()=>{
  const w=await world(),r=await w.link('read-usb');
  assert.deepEqual(plain([r.source,r.serial,r.configurations,r.active.name,r.active.guessed,r.deviceName]),['usb','HUB1',['Arm','Old'],'Arm',null,'1234-RC']);
  assert.deepEqual(plain(r.blocks),[{name:'arm'}]);
  assert.ok(w.log.includes("sh cat '/sdcard/FIRST/Arm.xml'"));assert.ok(!w.log.some(l=>l.includes('notes.txt')));
  // An apostrophe in the name reaches the robot's shell as one.
  const odd=await world({first:"Rob's Bot.xml\n"});await odd.link('read-usb');assert.ok(odd.log.includes(`sh cat '/sdcard/FIRST/Rob'\\''s Bot.xml'`));
});

linkTest('the active configuration is read however many newer files there are, and a save says what it started from',async()=>{
  const w=await world({first:Array.from({length:25},(_,i)=>`New${i}.xml\n`).join('')+'Arm.xml\n'}),r=await w.link('read-usb');
  assert.equal(r.active.name,'Arm');assert.equal(r.active.guessed,undefined);assert.equal(r.configurations.length,21);
  const sent=async o=>plain((await w.link('configure',{host:'usb',name:'Arm',xml:XML,replace:true,...o})).args[0]);
  assert.equal((await sent({base:XML})).base,XML);assert.equal((await sent({base:null})).base,null);assert.equal('base' in await sent({}),false);
  assert.deepEqual((await sent({base:[null,XML],active:'Old'})),{name:'Arm',xml:XML,replace:true,base:[null,XML],active:'Old'});
});

linkTest('rc-start starts the Robot Controller app only when it is not listening',async()=>{
  const w=await world({udp:''});
  assert.equal(await w.link('hub-rc-up'),false);
  assert.equal(await w.link('rc-start',{host:'usb'}),true);
  assert.equal(w.log.filter(l=>l.startsWith('sh am start')).length,1);
  w.log.length=0;await w.link('rc-start',{host:'usb'});
  assert.ok(!w.log.some(l=>l.startsWith('sh am start')));
});

linkTest('tuning sync checks the active configuration and stages its write',async()=>{
  const w=await world(),config='Arm-'+require('../ui/sim-tune.js').hash(XML),t={host:'usb',serial:'HUB1',setupId:'s1',config};
  assert.deepEqual(plain(await w.link('tuning-read',t)),{record:null});
  const run={id:'r',at:'2026-12-01T00:00:00.000Z',source:'control-hub',session:'x',checks:[]};
  await assert.rejects(w.link('tuning-write',{...t,record:{config,runs:[{...run,source:'simulation'}]}}),/Only measured Control Hub runs/);
  await assert.rejects(w.link('tuning-read',{...t,serial:'OTHER'}),/belong to Control Hub OTHER, and a different Control Hub is plugged in/);
  await assert.rejects(w.link('tuning-read',{...t,config:'Arm-0'}),/active configuration changed/);
  assert.ok(!w.log.some(l=>l.startsWith('push')),'nothing written on a refused sync');
  await w.link('tuning-write',{...t,record:{config,runs:[run]}});
  const writes=w.log.filter(l=>/^(push|sh (mkdir|mv))/.test(l)),file=writes[0].slice('sh mkdir -p '.length);
  assert.match(writes[1],/^push \/sdcard\/FIRST\/settings\/torque\/tuning\/[0-9a-f]{64}\.json\.tmp$/);
  assert.match(writes[2],/^sh mv -f \S+\.tmp \S+\.json && echo moved$/);assert.equal(file,'/sdcard/FIRST/settings/torque/tuning');
  assert.deepEqual(JSON.parse(w.pushed).record.runs.map(r=>r.id),['r']);
});

linkTest('what the website does not do yet says so, and cleanup calls stay quiet',async()=>{
  const w=await world();
  for(const [a,d] of [['debug-mm-spin',{}],['debug-start',{host:'mm:10.0.0.7'}],['read-all',{host:'mm:10.0.0.7'}]])
    await assert.rejects(w.link(a,d),{message:'The website doesn’t connect to this controller. Use the Torque app on a computer.'});
  assert.equal(await w.link('servo-test-stop'),true);assert.equal(await w.link('servo-test-set',{us:1500}),false);
  await assert.rejects(w.link('usb-dashboard'),/Join the robot’s Wi-Fi, press Connect over Wi-Fi in Drive, then open Program & Manage from the Driver Station’s menu\./);
  assert.equal(await w.link('debug-stop',{}),true);assert.equal(await w.link('debug-camera',{on:true}),false);
  assert.deepEqual(plain(await w.link('usb-recover')),{did:null});
  assert.ok(!w.log.some(l=>l.startsWith('open')),'none of these opened the hub');
  w.log.length=0;await w.link('usb-watch',{on:true});assert.ok(!w.log.includes('close'),'turning the watch on keeps the hub');
});

linkTest('USB work goes to the hub Connect USB opened, the one named, or the only one plugged in',async()=>{
  const w=await world({hubs:[{serial:'HUB1'},{serial:'HUB2'}]});
  await assert.rejects(w.link('read-usb'),{message:'Press Connect USB and choose the Control Hub.'});
  await assert.rejects(w.link('configure',{host:'usb',name:'Arm',xml:XML}),/choose the Control Hub/);
  assert.ok(!w.log.some(l=>l.startsWith('open')||l.startsWith('writeConfiguration')),'nothing opened or written on a hub nobody chose');
  w.log.length=0;await w.link('rc-start',{host:'usb',serial:'HUB2'});assert.ok(w.log.includes('open HUB2'));
  w.current='HUB2';w.log.length=0;await w.link('activate',{host:'usb',name:'Arm'});
  assert.ok(w.log.includes('open HUB2'));assert.ok(!w.log.includes('devices'));
  await assert.rejects(w.link('read-usb',{serial:'HUB1'}),/choose the Control Hub/,'another hub than the open one is refused');
  assert.equal((await w.link('detect')).usb.serial,'HUB2','detect names the open hub');
  w.hubs=[{serial:'HUB1'}];w.current=null;w.log.length=0;await w.link('read-usb');assert.ok(w.log.includes('open HUB1'));
});

linkTest('leaving Setup, Calibrate and Export lets go of the hub, and usb-recover closes it',async()=>{
  const w=await world();w.current='HUB1';
  await w.link('usb-watch',{on:false});assert.deepEqual(w.log.filter(l=>l==='close'),['close']);
  assert.deepEqual(plain(await w.link('usb-recover')),{did:'closed'});
});

linkTest('leaving Setup while the Wi-Fi link goes on lets go of the hub only once it is done',async()=>{
  const w=await world();let done;w.context.__put=()=>new Promise(r=>{done=r;});
  w.current='HUB1';await w.deck.page('setup');await w.link('read-usb');
  await w.link('usb-watch',{on:false});
  assert.ok(!w.log.includes('close'),'held while the install runs');
  done(false);await new Promise(r=>setTimeout(r,0));
  assert.ok(w.log.includes('close'),'and let go after');
});

linkTest('coming back to Setup while the Wi-Fi link goes on keeps the hub',async()=>{
  const w=await world();let done;w.context.__put=()=>new Promise(r=>{done=r;});
  w.current='HUB1';await w.link('read-usb');
  await w.link('usb-watch',{on:false});await w.link('usb-watch',{on:true});
  done(false);await new Promise(r=>setTimeout(r,0));
  assert.ok(!w.log.includes('close'));
});

const settle=async()=>{for(let i=0;i<40;i++)await new Promise(r=>setImmediate(r));};
const stateOf=async w=>plain((await w.deck.bootstrap()).state);

linkTest('a robot whose Wi-Fi link is older than this website says to plug in once, once a visit',async()=>{
  const w=await world({hubs:[],ping:()=>({robot:true,helper:true,version:3})});
  await w.link('read-all',{host:'10.0.0.5'});await w.link('read-all',{host:'10.0.0.5'});await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(plain(w.toasts),['older link']);assert.ok(w.log.includes('readConfigurations wifi:10.0.0.5'),'it still reads');
  w.ping=()=>({robot:true,helper:true,version:6});await w.link('read-all',{host:'10.0.0.6'});await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(plain(w.toasts),['older link'],'a current link says nothing');
});
linkTest('Drive’s robot is the one Setup and Calibrate use: reaching a robot another way says to close it in Drive',async()=>{
  const w=await world({hubs:[],ping:()=>({robot:true,helper:true})});
  await w.deck.open({url:'10.0.0.5',kind:'ftc',name:'Bot'});
  assert.equal((await w.link('detect')).wifi?.drive,undefined,'a station still loading is not a robot that answers');
  w.frames[0].onload();
  await assert.rejects(w.link('read-all',{host:'usb'}),{message:'Close the robot in Drive to use the USB cable here: Drive is connected to the robot over Wi-Fi, and Setup and Calibrate use that connection. Or unplug the cable to keep working over Wi-Fi.'});
  await assert.rejects(w.link('read-all',{host:'10.0.0.6'}),{message:'Close the robot in Drive to reach 10.0.0.6: Drive is connected to Bot, and Setup and Calibrate use that connection.'});
  await w.link('read-all',{host:'10.0.0.5'});assert.ok(w.log.includes('readConfigurations wifi:10.0.0.5'));
  assert.deepEqual(plain((await w.link('detect')).wifi),{ssid:'',robot:true,reachable:true,host:'10.0.0.5',name:'Bot',drive:true});
  assert.equal(w.log.filter(l=>l==='wifi 10.0.0.5').length,1,'one carrier for the robot, whoever asks');
  await w.deck.close();w.hubs=[{serial:'HUB1'}];
  await w.robot.show(w.usb,{pressed:true});
  await assert.rejects(w.link('read-all',{host:'10.0.0.5'}),{message:'Close the robot in Drive to use its Wi-Fi here: Drive is connected to the robot over the USB cable, and Setup and Calibrate use that connection.'});
});

linkTest('an FTC robot opens in Drive’s Driver Station, never a tab; a robot’s own web page opens in a tab at its address',async()=>{
  let w=await world({hubs:[],ping:()=>({robot:true,helper:true})});
  await w.deck.page('setup');await w.deck.open({url:'10.0.0.5',kind:'ftc',name:'Bot'});
  let st=await stateOf(w);
  assert.deepEqual([st.page,st.kind,st.error,st.title],['drive','ftc','','Bot']);assert.equal(w.frames.length,1);assert.equal(w.tabs.length,0);
  w=await world({hubs:[],ping:()=>({robot:true,helper:false})});
  await w.deck.open({url:'10.0.0.5',kind:'ftc'});st=await stateOf(w);
  assert.equal(st.error,'missing helper at 10.0.0.5','the robot answers without Torque’s Wi-Fi link');
  assert.equal(w.frames.length,0);assert.equal(w.tabs.length,0);assert.ok(!w.log.includes('robocol 10.0.0.5'));
  w=await world({hubs:[]});w.unreachable=true;
  await w.deck.open({url:'10.0.0.5',kind:'ftc'});st=await stateOf(w);
  assert.equal(st.error,'Torque could not reach the robot at 10.0.0.5.','nothing answers: the link’s own reason');assert.equal(w.tabs.length,0);
  await w.deck.open({url:'http://10.0.0.9/',kind:'auto'});
  assert.ok(w.log.includes('tab http://10.0.0.9/ _blank'));assert.equal(w.tabs[0].opener,null);assert.ok(!w.log.some(l=>l.includes('about:blank')));
  await w.deck.open({url:'http://usb.control-hub/',kind:'ftc'});assert.ok(w.log.includes('inspect'),'Try again on the USB robot is Connect USB');
});

linkTest('a cable alone never opens Drive, and a USB press opens it from Setup',async()=>{
  let w=await world();
  await w.deck.page('setup');await w.robot.show(w.usb,{pressed:false});
  assert.equal(w.frames.length,0,'not on Drive');assert.equal(w.robot.auto(),false);
  await w.robot.show(w.usb,{pressed:true});let st=await stateOf(w);
  assert.deepEqual([st.page,st.title,st.url],['drive','Control Hub (USB)','http://usb.control-hub/']);assert.equal(w.robot.auto(),false,'no hub is connected by itself under an open station');
  await settle();assert.ok(w.log.some(l=>l.startsWith('sh cat /proc/net/udp')),'the Robot Controller app is checked and started if need be');
  await w.robot.show(w.usb,{pressed:false});await w.robot.show(w.usb,{pressed:true});assert.equal(w.frames.length,1,'already open on this hub');
  await w.deck.close();await w.robot.show(w.usb,{pressed:false});assert.equal(w.frames.length,1,'the student closed it');
  w.usbChange({why:'plugged'});await w.robot.show(w.usb,{pressed:false});assert.equal(w.frames.length,1,'plugging it in again leaves it closed');
  w=await world();await w.robot.show(w.usb,{pressed:false});assert.equal(w.frames.length,0,'on Drive, by itself');
});

linkTest('Drive waits for a press even with a paired cable or a reachable saved Wi-Fi robot',async()=>{
  for(const current of ['HUB1',null]){
    const w=await world({hubs:current?[{serial:current}]:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:true})});
    w.current=current;
    await w.deck.page('setup');await w.deck.page('drive');await w.link('detect');await settle();
    assert.equal(w.frames.length,0);assert.ok(!w.log.includes('connectUSB'));
    await w.deck.open({url:'192.168.43.1',kind:'ftc'});
    assert.equal(new URL((await stateOf(w)).url).hostname,'192.168.43.1');
    await w.deck.close();await w.link('detect');await settle();assert.equal(w.frames.length,1);
  }
});

linkTest('the hub is let go only when no page wants it, no work holds it, Drive isn’t on it and no connect waits',async()=>{
  const w=await world();w.current='HUB1';
  await w.robot.show(w.usb,{pressed:true});await settle();
  w.log.length=0;await w.link('usb-watch',{on:false});assert.ok(!w.log.includes('close'),'Drive’s station is on it');
  assert.deepEqual(plain(await w.link('usb-recover')),{did:null});
  await w.deck.close();assert.ok(w.log.includes('close'),'closed in Drive, and no page wants it');
  w.log.length=0;w.context.__pending=true;await w.link('usb-watch',{on:false});assert.ok(!w.log.includes('close'),'a connect or its dialog waits');
  w.context.__pending=false;await w.link('usb-watch',{on:false});assert.ok(w.log.includes('close'));
  w.log.length=0;await w.link('usb-watch',{on:true});await w.robot.show(w.usb,{pressed:false});await w.deck.page('setup');assert.ok(!w.log.includes('close'),'a page wants it');
});

linkTest('the pages hear a hub plugged in and unplugged, with detect’s status and no desktop-only fields',async()=>{
  const w=await world({hubs:[]});
  w.hubs=[{serial:'HUB1'}];w.usbChange({why:'plugged'});await settle();
  const bare=s=>{const {seq,at,...rest}=plain(s);assert.equal(typeof seq,'number');assert.equal(typeof at,'number');return rest;};
  assert.deepEqual(bare(w.pushed[0]),{why:'+',usb:true,hub:{serial:'HUB1',state:'device'},status:{found:true,serial:'HUB1'},drop:null});
  w.hubs=[];w.usbChange({why:'unplugged'});await settle();
  assert.deepEqual(bare(w.pushed[1]),{why:'-',usb:true,hub:null,status:{found:false,message:'Plug in the Control Hub with USB-C, or join its Wi-Fi. For the cable, press Connect USB.'},drop:'unplugged'});
  w.usbChange({why:'unplugged'});w.usbChange({why:'opened'});w.usbChange({why:'dropped'});await settle();
  assert.equal(w.pushed.length,3,'opened and dropped push nothing');assert.equal(w.pushed[2].drop,null,'a hub nobody was told about leaving is no drop');
  assert.ok(w.pushed[2].seq>w.pushed[1].seq);
  w.hubs=[{serial:'HUB1'}];
  for(const on of [true,false])assert.deepEqual(bare(await w.link('usb-watch',{on})),{usb:true,hub:{serial:'HUB1',state:'device'},status:{found:true,serial:'HUB1'},drop:null});
  assert.equal(await w.link('usb-watch',{shown:3,at:1}),undefined);
});

linkTest('what detect says about the cable that changes reaches the pages too, since they keep the last pushed status',async()=>{
  const w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:false})});
  await w.deck.page('setup');const d=await w.link('detect');await settle();
  assert.equal(w.pushed.at(-1).status.message,'missing helper at 10.0.0.5');assert.equal(d.usb.message,'missing helper at 10.0.0.5');
  const n=w.pushed.length;await w.link('detect');await settle();assert.equal(w.pushed.length,n,'nothing new, nothing pushed');
  w.hubs=[{serial:'HUB1'}];await w.link('detect');await settle();
  assert.deepEqual(plain(w.pushed.at(-1).hub),{serial:'HUB1',state:'device'},'a hub listed without a plug event');
  w.hubs=[];await w.link('usb-watch',{on:false});await w.link('detect');await settle();
  assert.equal(w.pushed.at(-1).drop,'unplugged','a poll between the unplug and its push does not hide the drop');
  w.usbChange({why:'unplugged'});await settle();assert.equal(w.pushed.at(-1).drop,null,'and it is said once');
});

linkTest('a failed Wi-Fi connection waits for an explicit USB press',async()=>{
  const w=await world({hubs:[],ping:()=>({robot:true,helper:false})});
  await w.deck.open({url:'10.0.0.5',kind:'ftc'});assert.equal((await stateOf(w)).error,'missing helper at 10.0.0.5');
  assert.equal(w.robot.auto(),false,'no automatic switch');
  w.hubs=[{serial:'HUB1'}];await w.link('read-all',{host:'usb'});assert.ok(w.log.includes('readConfigurations usb:usb'),'Setup is not told to close it in Drive');
  await w.robot.show(w.usb,{pressed:false});
  assert.match((await stateOf(w)).error,/missing helper/);await w.robot.show(w.usb,{pressed:true});
  const st=await stateOf(w);assert.deepEqual([st.title,st.error],['Control Hub (USB)','']);
});

linkTest('the cable pulled while Drive is on it: Drive goes on over the same robot’s Wi-Fi, on the page that shows, and sends it nothing',async()=>{
  const w=await world({ping:()=>({robot:true,helper:true}),saved:[ftc('Bot','http://10.0.0.5/')]}),info={deviceName:'1234-RC',networkName:'1234-RC',passphrase:'password1'};w.current='HUB1';
  let pass='password1',closed=0;w.context.__wire.rcInfo=async c=>c.kind==='usb'?info:{...info,passphrase:c.host==='10.0.0.5'?pass:'another robot'};
  w.usb.robocol=async()=>{if(!w.current)throw Error('no cable');return {...fakeLink(),onClose:fn=>{w.cableEnds=fn;}};};
  // The Wi-Fi link, which can be lost: its end is kept, and no new one comes up while it is down.
  let down=false,wifiEnds;const wifiOpen=w.context.__wifi.open;w.context.__wifi.open=host=>{const c=wifiOpen(host),join=c.robocol;return {...c,robocol:async()=>{if(down)throw Error('gone');return {...await join(),onClose:fn=>{wifiEnds=fn;}};}};};
  w.context.document.getElementById=id=>id==='hub-dropped'?{close:()=>{closed++;}}:null;
  await w.robot.show(w.usb,{pressed:true});await settle();await w.deck.page('setup');
  const pull=()=>{w.hubs=[];w.current=null;w.cableEnds();w.usbChange({why:'dropped'});w.usbChange({why:'unplugged'});},at=Date.now();
  const until=async(title,what)=>{for(let i=0;i<120&&(await stateOf(w)).title!==title;i++)await new Promise(r=>setTimeout(r,100));assert.equal((await stateOf(w)).title,title,what);};
  pull();await new Promise(r=>setTimeout(r,2000));assert.equal((await stateOf(w)).title,'Control Hub (USB)','not before the robot has stopped its op mode');
  assert.equal((await stateOf(w)).linked,false,'so Drive does not claim it is still connected');
  await until('Bot');
  const st=await stateOf(w);assert.deepEqual([st.title,st.page,st.error,st.linked],['Bot','setup','',true]);assert.ok(Date.now()-at>=2990);
  assert.ok(!w.log.includes('robocol 192.168.43.1'),'a different robot at that address is left alone');
  assert.deepEqual(plain(w.toasts),['The cable was unplugged. Looking for the robot over Wi-Fi.','Connected over Wi-Fi.']);
  assert.ok(w.log.includes('block'),'held gamepad buttons wait to be let go');assert.equal(closed,1,'Setup’s disconnected dialog closes');
  // The cable back while Wi-Fi works: it stays. Then the Wi-Fi goes: the cable takes its place, without changing the page.
  w.hubs=[{serial:'HUB1'}];w.usbChange({why:'plugged'});await w.robot.show(w.usb,{pressed:false});assert.equal((await stateOf(w)).title,'Bot');
  await w.robot.show(w.usb,{instead:true});assert.equal((await stateOf(w)).title,'Bot','a Wi-Fi link that came back while the hub was opening is kept');
  down=true;const lost=Date.now();wifiEnds();await until('Control Hub (USB)','the cable takes the place of the lost Wi-Fi');
  assert.ok(Date.now()-lost>=2990,'after the robot has stopped its op mode');assert.equal((await stateOf(w)).page,'setup');
  // The other order: the Wi-Fi is lost first, and the cable comes back later.
  down=false;w.current='HUB1';await settle();pull();await until('Bot');
  down=true;wifiEnds();await new Promise(r=>setTimeout(r,4000));assert.equal((await stateOf(w)).title,'Bot','no cable yet');
  w.hubs=[{serial:'HUB1'}];w.usbChange({why:'plugged'});await until('Control Hub (USB)');
  // Closed after a pull and opened again by a press: it could be another robot at that address, so its cable never takes over.
  down=false;w.current='HUB1';await settle();pull();await until('Bot');await w.deck.close();await w.deck.open({id:'Bot'});await settle();
  w.hubs=[{serial:'HUB1'}];down=true;wifiEnds();await new Promise(r=>setTimeout(r,5500));assert.equal((await stateOf(w)).title,'Bot');
  await w.deck.close();
});

linkTest('Torque Debug runs through web/debug.js: its events reach the page, it holds off other work, and a hub leaving ends it',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');
  assert.equal(await w.link('debug-start',{host:'usb',session:'s1'}),true);
  w.sessions[0].o.onFrame({v:1});assert.deepEqual(plain(w.debugEvents),[{frame:{v:1},session:'s1'}]);
  await w.link('debug-claim',{session:'s1'});
  await assert.rejects(w.link('read-all',{host:'usb'}),/Torque Debug is busy with a test in Calibrate/);
  w.usbChange({why:'unplugged'});assert.deepEqual(plain(w.debugEvents.at(-1)),{ended:'lost',session:'s1'});
  await settle();
  assert.equal(await w.link('debug-start',{host:'10.0.0.5',session:'s2'}),true);
  w.usbChange({why:'dropped'});assert.equal(w.debugEvents.length,2,'a session over Wi-Fi carries on');
});

linkTest('the Wi-Fi link install and Torque Debug never overlap',async()=>{
  const w=await world();let done;w.context.__put=(c,o)=>{w.log.push('put');w.putOptions=o;return new Promise(r=>{done=r;});};
  w.current='HUB1';await w.deck.page('setup');await w.link('read-usb');
  let answered=false;const asked=w.link('debug-current',{host:'usb'}).then(()=>{answered=true;});
  await settle();assert.equal(answered,false,'Torque Debug waits for the link');
  w.putOptions.onWrite();assert.deepEqual(w.toasts,['Torque is putting its Wi-Fi link on this robot. This takes about a minute, and the Robot Controller app restarts at the end.']);
  done(true);await asked;assert.match(w.toasts[1],/^Torque put its Wi-Fi link on this robot/);
  let finish;w.installing=new Promise(r=>{finish=r;});w.log.length=0;
  const install=w.link('debug-install',{host:'usb'});await settle();
  const read=w.link('read-usb');await settle();
  assert.ok(w.log.includes('install'));assert.ok(!w.log.includes('put')&&!w.log.some(l=>l.startsWith('sh ls')),'a read waits for the install');
  finish();await install;await read;assert.ok(w.log.includes('put'),'then the link may go on');
});

linkTest('Done in the Connect USB dialog goes to Drive even when Drive’s station is already on that hub',async()=>{
  const w=await world();await w.robot.show(w.usb,{pressed:true});
  await w.deck.page('setup');await w.robot.show(w.usb,{pressed:true});
  assert.equal((await stateOf(w)).page,'drive');assert.equal(w.frames.length,1,'the same station, not a second one');
});

linkTest('only a press opens Chrome’s USB picker, and a hub named is never swapped for another',async()=>{
  const w=await world({hubs:[]});
  await w.robot.show(w.usb,{pressed:false});await w.link('scan',{host:'usb',noStart:true}).catch(()=>{});
  await w.link('debug-current',{host:'usb',noStart:true}).catch(()=>{});
  assert.ok(!w.log.includes('choose'),'background work never opens the picker');
  await assert.rejects(w.link('read-usb'),/press Connect USB/);assert.ok(w.log.includes('choose'),'a read someone pressed for does');
  w.hubs=[{serial:'HUB2'}];w.log.length=0;
  await assert.rejects(w.link('read-all',{host:'usb',serial:'HUB1',noStart:true}),{message:'Press Connect USB and choose the Control Hub.'});
  assert.ok(!w.log.some(l=>l.startsWith('open')),'hub A’s work never goes to hub B, the only one plugged in');
  w.hubs=[];await assert.rejects(w.link('read-all',{host:'usb',serial:'HUB1',noStart:true}),/press Connect USB|Torque connects by itself/i);
  w.picked='HUB2';w.hubs=[];w.log.length=0;
  await assert.rejects(w.link('read-all',{host:'usb',serial:'HUB1'}),/choose the Control Hub/,'a different hub picked for a named one is refused');
  assert.ok(!w.log.some(l=>l.startsWith('open')));
});

linkTest('send writes through web/own.js on the hub Export showed, one at a time, and after the Wi-Fi link is on',async()=>{
  const w=await world(),progress=[];w.deck.onRobotLink(p=>progress.push(p));let gate=null;
  w.context.__own.send=async(c,files,o)=>{w.log.push('send '+c.serial+' '+Object.keys(files));o.onProgress('uploading','A.java');w.sendOptions=o;if(gate)await gate;return {built:true,log:'',errors:[],written:['A.java'],kept:[],backups:[],fixed:[]};};
  await assert.rejects(w.link('send',{host:'usb',files:{'A.java':'x'}}),{message:'Reconnect the Control Hub before sending.'});
  w.current='HUB2';await assert.rejects(w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}}),/choose the Control Hub/);
  w.current='HUB1';
  assert.deepEqual(plain(await w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'},keep:['B.java']})),{built:true,log:'',errors:[],written:['A.java'],kept:[],backups:[],fixed:[]});
  assert.ok(w.log.includes('send HUB1 A.java'));assert.deepEqual(plain(progress),[{stage:'uploading',file:'A.java'}]);assert.deepEqual(plain(w.sendOptions.keep),['B.java']);
  // No IndexedDB in this test's window: a copy that can't be kept stops the write.
  await assert.rejects(w.sendOptions.backup('Team.java','old'),/couldn’t keep a copy of your Team\.java in this browser, so it didn’t write over it/);
  let open;gate=new Promise(r=>{open=r;});const first=w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}});
  await assert.rejects(w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}}),{message:'The robot is busy. Wait for the current operation to finish.'});
  open();await first;
  let done;w.context.__put=()=>new Promise(r=>{done=r;});await w.link('read-usb');await settle();
  assert.equal(w.pushed.at(-1).linking,true,'the pages hear the link is going on');
  gate=null;w.log.length=0;let sent=false;const later=w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}}).then(()=>{sent=true;});
  const configured=w.link('configure',{host:'usb',name:'Arm',xml:XML});
  await settle();assert.equal(sent,false,'a send waits for the link to go on');assert.ok(!w.log.some(l=>l.startsWith('writeConfiguration')),'and so does configure');
  done(false);await later;await configured;await settle();assert.equal(w.pushed.at(-1).linking,undefined,'and hear when it is done');
});

linkTest('a team file’s copy is kept by robot and name, once while it stays the same',async()=>{
  const w=await world(),db=new Map(),key=k=>k.join('\u0000');
  w.context.IDBKeyRange={bound:lo=>({lo:key(lo),hi:key(lo)+'\u0000\uffff'})};
  let opens=0,last;
  w.context.indexedDB={open(){opens++;const r={result:last={transaction(){const tx={objectStore:()=>({
      openCursor(range){const c={};queueMicrotask(()=>{const k=[...db.keys()].filter(k=>k>range.lo&&k<range.hi).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).at(-1);c.result=k?{value:db.get(k)}:null;c.onsuccess();queueMicrotask(()=>tx.oncomplete());});return c;},
      put(v,k){db.set(key(k),v);}})};return tx;}}};queueMicrotask(()=>r.onsuccess());return r;}};
  w.context.__own.send=async(c,files,o)=>{await o.backup('Team.java','v1');await o.backup('Team.java','v1');await o.backup('Team.java','v2');return {built:true};};
  await w.link('send',{host:'10.0.0.5',files:{'Team.java':'new'}});
  assert.deepEqual([...db.values()],['v1','v2']);assert.ok([...db.keys()].every(k=>k.startsWith('10.0.0.5\u0000Team.java\u0000')));
  assert.equal(opens,1);last.onclose?.();await w.link('send',{host:'10.0.0.5',files:{'Team.java':'new'}});assert.equal(opens,2,'a database the browser closed is opened again, so the next write can keep its copy');
});

linkTest('select remembers the op mode Export sent, robots answers names and hosts, and hosts are one key',async()=>{
  const w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080'),{id:'w',name:'Page',url:'http://10.0.0.9/',kind:'auto'}],ping:()=>({robot:true,helper:true})});
  await assert.rejects(w.link('select',{host:'10.0.0.5'}),{message:'No op mode to select.'});
  assert.equal(await w.link('select',{host:'10.0.0.5',opMode:'Auto'}),true);
  assert.deepEqual(plain(await w.link('robots')),[{name:'Bot',host:'10.0.0.5'}]);
  await w.link('read-all',{host:' 10.0.0.5:8080 '});await w.link('read-all',{host:'10.0.0.5'});
  assert.equal(w.log.filter(l=>l==='wifi 10.0.0.5').length,1,'one carrier whatever way the address is written');
  await assert.rejects(w.link('read-all',{host:'10.0.0.5/x?y'}),{message:'Enter the robot address, such as 192.168.43.1.'});
});

linkTest('a browser that can’t reach a robot at all says so, with the iPhone and iPad sentence there',async()=>{
  const w=await world({hubs:[]});w.context.__usb.supported=false;w.context.__wifi.cannot=async()=>'no';
  let d=await w.link('detect');assert.equal(d.usb.unsupported,true);assert.match(d.usb.message,/^This browser can’t connect to a robot\./);
  w.context.navigator={userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'};
  d=await w.link('detect');assert.equal(d.usb.message,'iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.');
  assert.equal(w.pushed.at(-1).status.unsupported,true);
});

linkTest('check over the cable puts the hub first and tries once more when the robot was not up yet',async()=>{
  const w=await world();let tries=0;w.context.__wire.connectionCheck=async()=>{if(!tries++)throw Error('Robot offline');return [{name:'Talk to the robot',ok:true}];};
  assert.deepEqual(plain(await w.link('check',{host:'usb'})),[{name:'Control Hub on USB-C',ok:true,detail:'HUB1'},{name:'Talk to the robot',ok:true}]);assert.equal(tries,2);
});

linkTest('every listener hears, and leaving the page stops what drives the robot within a few seconds',async()=>{
  const w=await world(),a=[],b=[];w.deck.onUsbWatch(s=>a.push(s));const off=w.deck.onUsbWatch(s=>b.push(s));
  w.usbChange({why:'plugged'});await settle();assert.equal(a.length,1);assert.equal(b.length,1);off();
  w.usbChange({why:'unplugged'});await settle();assert.equal(a.length,2);assert.equal(b.length,1);
  w.hubs=[{serial:'HUB1'}];w.current='HUB1';assert.equal(w.context.TorqueRobotBusy(),false);
  await w.robot.show(w.usb,{pressed:true});assert.equal(w.context.TorqueRobotBusy(),true,'a Driver Station is open');
  await w.deck.page('setup');await w.link('debug-start',{host:'usb',session:'s'});
  const s=w.sessions[0],stop=s.stop;s.stop=why=>{w.stoppedWhy=why;stop(why);};
  await w.context.TorqueLeaving();
  assert.equal(w.stoppedWhy,'stopped','Torque Debug ended');assert.equal((await stateOf(w)).kind,undefined,'Drive’s Driver Station closed');
  s.stop=()=>{};await w.deck.page('calibrate');await w.link('debug-start',{host:'usb',session:'t'});
  const began=Date.now();await w.context.TorqueLeaving();assert.ok(Date.now()-began<3500,'a robot that never answers does not hold the page');
});

linkTest('Configure Robot in Setup opens the hub on the cable as a press does, even after the student closed it',async()=>{
  const w=await world();await w.robot.show(w.usb,{pressed:true});await w.deck.close();
  await w.deck.page('setup');w.log.length=0;const r=await w.deck.configureRobot();
  assert.equal(r?.opened,true);assert.equal((await stateOf(w)).page,'drive');assert.equal(w.frames.length,2);
  await settle();assert.ok(w.log.some(l=>l.startsWith('sh cat /proc/net/udp')),'the Robot Controller app is checked and started if need be');
});

linkTest('tuning sync reaches the hub it names when another is plugged in too',async()=>{
  const w=await world({hubs:[{serial:'HUB2'},{serial:'HUB1'}]}),config='Arm-'+require('../ui/sim-tune.js').hash(XML);
  assert.deepEqual(plain(await w.link('tuning-read',{host:'usb',serial:'HUB1',setupId:'s1',config})),{record:null});assert.ok(w.log.includes('open HUB1'));
});

const SERVO={host:'usb',hub:0,port:1,enable:true,steps:[{us:1500,ms:500}]};
linkTest('the hub’s own USB ports are read over the cable, while Torque Debug runs too, and never open the picker',async()=>{
  const w=await world();w.current='HUB1';
  const shell=w.usb.shell;w.usb.shell=async cmd=>cmd.startsWith('ip ')?'7: eth0    inet 172.29.0.23/24 brd 172.29.0.255 scope global eth0\n':cmd.startsWith('xxd ')?shell(cmd).then(()=>'12010002ef020140\n'):shell(cmd);
  await w.deck.page('setup');await w.link('debug-start',{host:'usb',session:'s'});
  const list=await w.link('hub-usb',{});assert.equal(list.serial,'HUB1');assert.deepEqual(plain(list.addresses.map(a=>a.address)),['172.29.0.23']);
  assert.deepEqual(plain(await w.link('hub-usb-drops')),[]);assert.deepEqual(plain(await w.link('hub-usb-camera',{path:'1-1'})),{hex:'12010002ef020140'});
  assert.deepEqual(plain(await w.link('limelight',{})),{iface:'eth0',hubAddress:'172.29.0.23',address:'172.29.0.1',scanKey:'EthernetOverUsb:eth0:172.29.0.23',status:null});
  assert.ok(w.log.some(l=>l.startsWith('sh xxd -p /sys/bus/usb/devices/1-1/'))&&w.log.some(l=>l.startsWith('sh dmesg')));
  assert.ok(w.sessions.length===1&&!w.debugEvents.some(e=>'ended' in e),'Torque Debug carried on');
  w.current=null;w.hubs=[];w.log.length=0;
  await assert.rejects(w.link('hub-usb',{}),/press Connect USB/);assert.ok(!w.log.includes('choose'),'no picker');
});

linkTest('the hub status carries what is on its USB ports, followed only while a page wants the hub',async()=>{
  const w=await world();w.current='HUB1';let reads=0;
  w.usb.shell=async cmd=>{if(cmd.startsWith('ip '))reads++;return '';};
  await w.link('usb-watch',{on:true});
  for(let i=0;i<50&&!w.pushed.some(s=>s.why==='hub-usb');i++)await new Promise(r=>setTimeout(r,5));
  const pushed=w.pushed.find(s=>s.why==='hub-usb');assert.equal(pushed.hubUsb.serial,'HUB1');assert.deepEqual(plain(pushed.hub),{serial:'HUB1',state:'device'});
  assert.equal((await w.link('usb-watch',{on:true})).hubUsb.serial,'HUB1','the usb-watch answer carries it, as the desktop’s does');
  const off=await w.link('usb-watch',{on:false});assert.equal(off.hubUsb,undefined,'not followed once no page wants the hub');
  const n=reads;await new Promise(r=>setTimeout(r,50));assert.equal(reads,n,'and no more reads');
});

linkTest('a hub first read off Setup stays open for the Servo Test’s switch-off, once a connection',async()=>{
  const w=await world();w.current='HUB1';
  await w.link('read-usb');await w.link('usb-watch',{on:false});
  assert.ok(!w.log.includes('close'),'its switch-off waits 30 s and needs the hub open');
});

linkTest('the Servo Test runs over the cable from Setup, and the robot’s other work waits or refuses while it runs',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');
  assert.equal(await w.link('servo-test-start',{...SERVO,host:null}),true,'no host is the cable');
  assert.ok(w.log.includes('plan usb')&&w.log.includes('servo usb'));assert.deepEqual(plain(w.servoEvents.map(e=>e.stage)),['connecting','plan','starting']);
  assert.equal(w.context.TorqueRobotBusy(),true,'a Servo Test is robot work');
  await assert.rejects(w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}}),{message:'The robot is busy. Wait for the current operation to finish.'});
  await assert.rejects(w.link('debug-start',{host:'usb',session:'s'}),{message:'The Servo Test is using the robot. Torque Debug starts again once it stops.'});
  assert.equal(w.sessions.length,0);
  await assert.rejects(w.link('servo-test-start',{...SERVO,host:'10.0.0.5'}),/USB cable only/);
  w.usbChange({why:'unplugged'});await settle();
  assert.equal(w.servos[0].stopped,'lost');assert.deepEqual(plain(w.servoEvents.at(-1)),{ended:'lost'},'a hub unplugged ends it');
  assert.equal(w.context.TorqueRobotBusy(),false);
});

linkTest('leaving Setup or the page ends the Servo Test',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');
  await w.link('servo-test-start',SERVO);await w.deck.page('drive');await settle();
  assert.deepEqual(plain(w.servoEvents.at(-1)),{ended:'stopped'});
  await w.deck.page('setup');await w.link('servo-test-start',SERVO);
  await w.context.TorqueLeaving();assert.deepEqual(plain(w.servoEvents.at(-1)),{ended:'stopped'});assert.equal(w.context.TorqueRobotBusy(),false);
});

linkTest('the page going away halts Torque Debug and the Servo Test in the same turn, before web/usb.js hushes the cable',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');
  await w.link('debug-start',{host:'usb',session:'s'});const d=w.sessions[0];
  for(const fn of w.leavers)fn();// web/usb.js's pagehide: its leavers, then at once the hush
  assert.equal(d.halts,1,'Torque Debug’s X and STOP are handed over now, not from a finally a microtask later');
  await settle();await w.link('servo-test-start',SERVO);const t=w.servos[0];
  for(const fn of w.leavers)fn();assert.equal(t.halts,1,'and the Servo Test’s STOP');assert.equal(t.stopped,'stopped');
});

linkTest('a Stop pressed while the Servo Test waits to start cancels that start',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');
  const started=w.link('servo-test-start',SERVO);await w.link('servo-test-stop');
  await assert.rejects(started,{message:'The servo port is off.'});assert.equal(w.servos.length,0,'no servo moves later');
});

linkTest('the Servo Test refuses while Torque Debug installs, and Pedro AutoTune while the Servo Test runs',async()=>{
  const w=await world();w.current='HUB1';await w.deck.page('setup');let built;w.installing=new Promise(r=>{built=r;});
  const install=w.link('debug-install',{host:'usb'});await settle();
  await assert.rejects(w.link('servo-test-start',SERVO),{message:'The robot is busy. Wait for the current operation to finish.'});assert.equal(w.servos.length,0);
  built();await install;
  await w.link('servo-test-start',SERVO);
  await assert.rejects(w.link('debug-stop',{confirm:true}),{message:'Stop the other robot work before opening Pedro AutoTune.'});
});

linkTest('detect asks the local network permission by either of its names, through the Wi-Fi carrier',async()=>{
  const w=await world({hubs:[]});w.context.__wifi.permission=async()=>({state:'granted'});
  await w.link('detect');assert.ok(w.log.includes('ping 192.168.43.1'),'a granted permission lets it look where a Control Hub puts itself');
});
linkTest('Connect over Wi-Fi in Setup says when the browser is what refuses, and only when a press found no robot',async()=>{
  const w=await world({hubs:[]});w.context.__wifi.blocked=async()=>'blocked here';
  const d=await w.link('detect',{look:true});assert.equal(d.missing,'blocked here');assert.notEqual(d.usb.message,'blocked here','the cable’s words stay its own');
  assert.equal((await w.link('detect')).missing,undefined,'not for a look nobody pressed for');
  w.ping=()=>({robot:true,helper:false});assert.match((await w.link('detect',{look:true})).missing,/^missing helper at/);
  w.ping=()=>({robot:false,helper:false});w.context.__wifi.blocked=async()=>'';w.context.__wifi.permission=async()=>({state:'prompt'});
  assert.match((await w.link('detect',{look:true})).missing,/^Torque found no robot over Wi-Fi\. If your browser asks .*, press Allow\..*then press Connect over Wi-Fi again\.$/,'its question may still be on screen');
});

// What answers over Wi-Fi: the hosts named have Torque's link.
const answers=(...hosts)=>host=>({robot:hosts.includes(host),helper:hosts.includes(host)}),looks=async(w,n=1)=>{for(let i=0;i<n;i++){await w.link('detect');await settle();}};
// A robot that doesn't answer fails its link, as web/wifi.js does.
const deaf=w=>{const open=w.context.__wifi.open;w.context.__wifi.open=host=>({...open(host),robocol:async()=>{if(!w.ping(host).helper)throw Error('Torque could not reach the robot at '+host+'.');return fakeLink();}});return w;};
const savedOf=w=>JSON.parse(w.store.get('torque-web:robots')).robots;
linkTest('a robot asked for by name that does not answer keeps its error, and only that robot opens by itself',async()=>{
  const A=ftc('Bot A','http://10.0.0.5/'),B=ftc('Bot B','http://10.0.0.6/');
  for(const ask of [{id:'Bot B'},{url:'10.0.0.6',kind:'ftc'}]){
    const w=deaf(await world({hubs:[],saved:[{...A,lastOpened:9},B],ping:answers('10.0.0.5')}));
    await w.deck.open(ask);await looks(w,4);let st=await stateOf(w);
    assert.deepEqual([st.title,st.error,st.any,w.frames.length],['Bot B','Torque could not reach the robot at 10.0.0.6.',false,0]);
    await w.deck.open({id:'Bot B'});await looks(w,2);assert.equal(w.frames.length,0,'Try again asks for the same robot');
    w.ping=answers('10.0.0.5','10.0.0.6');await looks(w);st=await stateOf(w);
    assert.deepEqual([st.title,st.error],['Bot B',''],'it opens once it answers, though another answers too');
    await w.deck.close();w.ping=answers();await looks(w,3);w.ping=answers('10.0.0.5');await looks(w);
    assert.equal((await stateOf(w)).title,'','closed, the asking is over');await w.deck.close();
  }
});
linkTest('Connect over Wi-Fi opens the saved robot that answers, and pressed too early it still lets that robot open by itself',async()=>{
  const usb={...ftc('Control Hub (USB)','http://usb.control-hub/'),lastOpened:99},home={...ftc('Home','http://10.0.0.5:8080/'),lastOpened:5},old={...ftc('Old','http://10.0.0.6/'),lastOpened:7},press=w=>w.deck.open({any:true});
  let w=deaf(await world({hubs:[],saved:[usb,home,old],ping:answers('10.0.0.5')}));
  await press(w);assert.equal((await stateOf(w)).title,'Home');assert.equal(savedOf(w).length,3,'nothing is saved for an address nobody answered at');await w.deck.close();
  w=deaf(await world({hubs:[],saved:[usb,home,old],ping:answers()}));
  await press(w);let st=await stateOf(w);assert.deepEqual([st.title,st.error,st.any],['Old','Torque could not reach the robot at 10.0.0.6.',true],'the Wi-Fi robot opened last says why, never the one on the cable');
  await press(w);await looks(w);assert.equal(w.frames.length,0);
  w.ping=answers('10.0.0.5');await looks(w);st=await stateOf(w);assert.deepEqual([st.title,st.error],['Home','']);await w.deck.close();
  w=deaf(await world({hubs:[],ping:answers()}));await press(w);assert.equal((await stateOf(w)).error,'Torque could not reach the robot at 192.168.43.1.','with no robot saved');
  w=await world({hubs:[],saved:[home],ping:host=>({robot:host==='192.168.43.1',helper:false})});await press(w);assert.equal((await stateOf(w)).error,'missing helper at 192.168.43.1');
});
linkTest('plugging in during a Wi-Fi attempt never switches to USB',async()=>{
  const asked=w=>w.log.filter(l=>l==='connectUSB').length;
  // Plugged in as the addresses are asked, or as the link is: hold is what waits meanwhile.
  for(const [what,when,open] of [['ping','ping'],['link','link'],['screen.js opened it meanwhile','ping',true],['cancelled','link']]){
    const w=await world({hubs:[],ping:()=>({})});let go;const hold=new Promise(r=>{go=r;});if(when==='ping')w.ping=()=>hold.then(()=>({}));
    const wifi=w.context.__wifi.open;w.context.__wifi.open=host=>({...wifi(host),robocol:async()=>{await hold;throw Error('Torque could not reach the robot at '+host+'.');}});
    const press=w.deck.open({any:true});await settle();w.hubs=[{serial:'HUB1'}];if(open)w.current='HUB1';w.usbChange({why:'plugged'});assert.equal(asked(w),0);
    if(what==='cancelled'){w.deck.cancelOpen();await w.deck.close();}go();await press;await settle();
    assert.deepEqual([asked(w),w.frames.length,(await stateOf(w)).title],what==='cancelled'?[0,0,'']:[0,0,'192.168.43.1'],what);await w.deck.close();
  }
  const w=deaf(await world({ping:answers()}));w.usbChange({why:'plugged'});await w.deck.open({any:true});await settle();
  assert.equal(asked(w),0);assert.match((await stateOf(w)).error,/could not reach/);
});
linkTest('from the cable to Wi-Fi in one press: Torque lets go of its own cable first, then asks while the hub’s relay is still ending',async()=>{
  const USB='The robot is in use over its USB cable.',OTHER='Another Driver Station is using Torque\'s Wi-Fi link on this robot.';
  for(const [why,error,tries] of [[USB,'',3],[OTHER,OTHER,1]]){
    const w=await world({saved:[ftc('Bot','http://10.0.0.5/')],ping:answers('10.0.0.5')});w.current='HUB1';let left=2;const seen=[];
    w.context.__usb.close=()=>{w.current=null;return true;};
    const wifi=w.context.__wifi.open;w.context.__wifi.open=host=>({...wifi(host),robocol:async()=>{seen.push(w.current);if(left-->0)throw Object.assign(Error(why),{code:'held'});return fakeLink();}});
    await w.robot.show(w.usb,{pressed:true});await settle();await w.link('usb-watch',{on:false});assert.equal(w.current,'HUB1');
    await w.deck.open({any:true});const st=await stateOf(w);assert.deepEqual([st.title,st.error,seen],['Bot',error,Array(tries).fill(null)]);await w.deck.close();
  }
});
linkTest('at the address every Control Hub shares, the hub’s own Wi-Fi name says which saved robot it is',async()=>{
  const at='http://192.168.43.1/',A={...ftc('Robot A',at),ssid:'111-A-RC',autoName:false,lastOpened:9},B={...ftc('Robot B',at),ssid:'222-B-RC',autoName:false},C={...ftc('Robot C',at),ssid:'',autoName:false};
  for(const [saved,name,title,count] of [[[A,B],'222-B-RC','Robot B',2],[[A,B],'333-C-RC','333-C-RC',3],[[A,C],'333-C-RC','Robot C',2],[[A,B],null,'Robot A',2],[[C],'333-C-RC','Robot C',1]])
    for(const how of ['address','press']){
      const w=await world({hubs:[],saved,ping:answers('192.168.43.1')});w.context.__wire.rcInfo=async()=>name&&{networkName:name,deviceName:name};
      await w.deck.open(how==='press'?{any:true}:{url:at,kind:'ftc'});
      assert.deepEqual([(await stateOf(w)).title,savedOf(w).length],[title,count],`${how}: ${saved.map(r=>r.name)} on ${name}`);await w.deck.close();
    }
  // The student leaves Drive while the hub is asked: they are not pulled back.
  const w=await world({hubs:[],saved:[A,B],ping:answers('192.168.43.1')});let said;w.context.__wire.rcInfo=()=>new Promise(r=>{said=r;});
  await w.link('detect');await settle();await w.deck.page('setup');assert.equal(said,undefined);await settle();assert.deepEqual([(await stateOf(w)).page,w.frames.length],['setup',0]);
});
linkTest('a robot asked for by name does not open as another that answers at the address they share, until it answers itself',async()=>{
  const at='http://192.168.43.1/',A={...ftc('Robot A',at),ssid:'111-A-RC',autoName:false,lastOpened:9},B={...ftc('Robot B',at),ssid:'222-B-RC',autoName:false};
  for(const [saved,ask,opens] of [[[A,B],{id:'Robot A'},false],[[A],{id:'Robot A'},false],[[A,B],{url:'192.168.43.1',name:'Robot A',kind:'ftc'},false],[[A,B],{url:'192.168.43.1',name:'',kind:'ftc'},true]]){
    const w=deaf(await world({hubs:[],saved,ping:answers()}));let name=null;w.context.__wire.rcInfo=async()=>name&&{networkName:name};
    await w.deck.open(ask);w.ping=answers('192.168.43.1');name='222-B-RC';await looks(w,2);let st=await stateOf(w);
    assert.deepEqual([st.title,!!st.error,w.frames.length],opens?['Robot B',false,1]:['Robot A',true,0],JSON.stringify(ask));
    if(!opens){name='111-A-RC';await looks(w);st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length],['Robot A','',1]);}
    assert.equal(savedOf(w).length,saved.length);await w.deck.close();
  }
});
linkTest('a saved robot asked for while another answers at the address they share is not opened, says so, and Connect over Wi-Fi opens the other one',async()=>{
  const at='http://192.168.43.1/',A={...ftc('Robot A',at),ssid:'111-A-RC',autoName:false},B={...ftc('Robot B',at),ssid:'222-B-RC',autoName:false},bare={...ftc('Robot C',at),ssid:'',autoName:false};
  const why='Another robot, 222-B-RC, answers at 192.168.43.1. Join 111-A-RC in this computer’s Wi-Fi settings, then press Try again. To drive 222-B-RC instead, press Connection settings, then Connect over Wi-Fi.';
  for(const [saved,ask,opens,then] of [[[A,B],{id:'Robot A'},'','Robot B'],[[A],{id:'Robot A'},'','222-B-RC'],[[A,B],{url:'192.168.43.1',name:'Robot A',kind:'ftc'},'','Robot B'],
    // The Wi-Fi name typed is that robot too, also with a named robot without one at the address, and as another kind of robot.
    [[A,bare],{url:'192.168.43.1',name:'111-A-RC',kind:'ftc'},'','Robot C'],[[A,bare],{url:'192.168.43.1',name:'111-A-RC',kind:'auto'},'','Robot C'],
    [[A,B],{id:'Robot B'},'Robot B'],[[A,bare],{id:'Robot C'},'Robot C']]){
    const w=await world({hubs:[],saved,ping:answers('192.168.43.1')});let asked=0,name='222-B-RC';w.context.__wire.rcInfo=async()=>{asked++;return name&&{networkName:name};};
    await w.deck.open(ask);await settle();let st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length],[opens||'Robot A',opens?'':why,opens?1:0],JSON.stringify(ask));assert.equal(asked,1,'the hub is asked once');
    if(!opens){await w.deck.open({any:true});st=await stateOf(w);assert.deepEqual([st.title,st.error],[then,'']);
      name=null;await w.deck.open({id:'Robot A'});st=await stateOf(w);assert.deepEqual([st.title,st.error],['Robot A',''],'a hub that does not say opens as before');}
    await w.deck.close();
  }
  // On a home network a hub keeps the name of its own Wi-Fi, so it says nothing about which robot was asked for.
  const w=await world({hubs:[],saved:[{...A,url:'http://10.0.0.5/',ssid:'Home'}],ping:answers('10.0.0.5')});w.context.__wire.rcInfo=async()=>({networkName:'222-B-RC'});
  await w.deck.open({id:'Robot A'});assert.equal((await stateOf(w)).error,'');await w.deck.close();
});
linkTest('a typed name never renames a saved robot when the hub does not say which robot it is',async()=>{
  const A={...ftc('111-A-RC','http://192.168.43.1/'),ssid:'111-A-RC',autoName:true},names=w=>savedOf(w).map(r=>[r.name,r.ssid]).sort(),both=[['111-A-RC','111-A-RC'],['Robot B','']];
  for(const hosts of [[],['192.168.43.1']]){
    const w=deaf(await world({hubs:[],saved:[A],ping:answers(...hosts)})),ask={url:'192.168.43.1',name:'Robot B',kind:'ftc'};let name=null;w.context.__wire.rcInfo=async()=>name&&{networkName:name};
    await w.deck.open({...ask,name:'111-A-RC'});assert.equal(savedOf(w).length,1,'a name already saved opens that robot');
    await w.deck.open(ask);assert.deepEqual(names(w),both);
    w.ping=answers('192.168.43.1');name='222-B-RC';await looks(w);assert.equal((await stateOf(w)).title,'Robot B');assert.deepEqual(names(w),both);await w.deck.close();
  }
});
linkTest('a new robot never takes the place of one the student named, and typing a saved robot’s address opens that robot',async()=>{
  const A={...ftc('Robot A','http://192.168.43.1/'),ssid:'',autoName:false},home={...ftc('Home','http://10.0.0.5:8080/'),ssid:'Home',autoName:true};
  const w=await world({hubs:[],saved:[A,home],ping:answers('192.168.43.1','10.0.0.5')});
  await assert.rejects(w.deck.save({url:'192.168.43.1',name:'Robot B',kind:'ftc',ssid:''}),{message:'Robot A is already saved at this address. To keep both robots, enter the Wi-Fi name of this one.'});
  await assert.rejects(w.deck.open({url:'192.168.43.1',name:'Robot B',kind:'ftc'}),{message:'Robot A is already saved at this address. To keep both robots, add this one in Drive → Manage robots with its Wi-Fi name.'});
  assert.deepEqual(savedOf(w).map(r=>r.name),['Robot A','Home']);assert.equal(w.frames.length,0);
  await w.deck.save({url:'192.168.43.1',name:'Robot B',kind:'ftc',ssid:'222-B-RC'});assert.equal(savedOf(w).length,3);
  await w.deck.open({url:'10.0.0.5',name:'',kind:'ftc'});assert.equal((await stateOf(w)).title,'Home');
  await w.deck.open({url:'10.0.0.5',name:'Practice bot',kind:'ftc'});assert.equal((await stateOf(w)).title,'Practice bot');
  await assert.rejects(w.deck.open({url:'10.0.0.5',name:'Other',kind:'ftc'}),{message:'Practice bot is already saved at this address. Leave the name empty to open it, or change its name in Drive → Manage robots.'});
  assert.equal(savedOf(w).length,3,'one robot at its address');await w.deck.close();
});
linkTest('a cancelled or older press never opens its robot over a newer one',async()=>{
  const A={...ftc('Robot A','http://192.168.43.1/'),ssid:'111-A-RC',autoName:false},B=ftc('Robot B','http://10.0.0.5/');
  // The hub, or an Other robot's first ping, answers only when said() is called.
  for(const cancel of [true,false])for(const ask of [{url:'192.168.43.1',kind:'ftc'},{url:'192.168.43.1',kind:'auto'},{url:'10.0.0.99',kind:'auto'},{any:true}]){
    const w=await world({hubs:[],saved:[A,B],ping:answers('192.168.43.1','10.0.0.5')}),said=[];w.context.__wire.rcInfo=()=>new Promise(r=>said.push(()=>r(null)));
    const ping=w.ping;w.ping=host=>host==='10.0.0.99'?new Promise(r=>said.push(()=>r({}))):ask.any&&host==='10.0.0.5'?{}:ping(host);
    const old=w.deck.open(ask);await settle();assert.equal(said.length,1);
    if(cancel){w.deck.cancelOpen();await looks(w);assert.equal(w.frames.length,0,'a cancelled robot that answers does not open by itself');}
    await w.deck.open({id:'Robot B'});said.forEach(f=>f());assert.deepEqual(plain(await old),{opened:false});
    assert.deepEqual([(await stateOf(w)).title,w.frames.length,w.tabs.length,savedOf(w).length],['Robot B',1,0,2],JSON.stringify([cancel,ask]));
    // Cancel leaves a robot that is already open, and stops one that waits for the open robot to close.
    w.deck.cancelOpen();assert.equal((await stateOf(w)).title,'Robot B');
    const next=w.deck.open({url:'10.0.0.7',kind:'ftc'});await settle();assert.equal((await stateOf(w)).title,'Robot B','still closing');w.deck.cancelOpen();
    assert.deepEqual(plain(await next),{opened:false});assert.equal((await stateOf(w)).url,'');assert.equal(savedOf(w).length,2);
  }
});
linkTest('an address with its own port, or a page’s, opens that page though the hub has Torque’s Wi-Fi link',async()=>{
  const w=await world({hubs:[],ping:()=>({robot:true,helper:true})});
  await w.deck.open({url:'192.168.43.1:8001',kind:'auto'});await w.deck.open({url:'192.168.43.1:8080/dash',kind:'ftc'});
  assert.deepEqual(w.log.filter(l=>l.startsWith('tab ')),['tab http://192.168.43.1:8001/ _blank','tab http://192.168.43.1:8080/dash _blank']);assert.equal(w.frames.length,0);
  await w.deck.open({url:'192.168.43.1',kind:'auto'});assert.equal(w.frames.length,1,'the bare address is still Drive’s');
});
linkTest('Connect over Wi-Fi in Setup asks over Wi-Fi with the cable in, and changes nothing else',async()=>{
  const w=await world({saved:[ftc('Bot','http://10.0.0.5/')],ping:answers('10.0.0.5')}),d=plain(await w.link('detect',{look:true}));await settle();
  assert.deepEqual(d,{usb:{found:true,serial:'HUB1'},wifi:{ssid:'',robot:true,reachable:true,host:'10.0.0.5',name:'Bot'}});assert.equal(w.frames.length,0,'Drive opens nothing');
  w.ping=()=>({robot:true,helper:false});assert.equal((await w.link('detect',{look:true})).missing,'missing helper at 10.0.0.5');
  w.hubs=[];w.log.length=0;assert.notEqual((await w.link('usb-watch',{on:true})).status.message,'missing helper at 10.0.0.5','and it is not kept as the cable’s words');
});
linkTest('deleting the robot Drive could not reach clears its error; one that is open stays',async()=>{
  const w=deaf(await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5/')],ping:answers()}));
  await w.deck.open({id:'Bot'});assert.ok((await stateOf(w)).error);await w.deck.remove('Bot');assert.deepEqual([(await stateOf(w)).error,(await stateOf(w)).url],['','']);
  await w.deck.save({url:'10.0.0.5',name:'Bot',kind:'ftc'});w.ping=answers('10.0.0.5');const id=savedOf(w)[0].id;await w.deck.open({id});await w.deck.remove(id);assert.equal(w.frames.length,1);assert.equal((await stateOf(w)).title,'Bot');
});
linkTest('a Drive station that lost its robot’s Wi-Fi leaves the cable to Setup and to Connect a robot to Wi-Fi',async()=>{
  const w=await world({hubs:[],ping:answers('10.0.0.5')});let ends,gone=false;const open=w.context.__wifi.open;
  w.context.__wifi.open=host=>({...open(host),robocol:async()=>{if(gone)throw Error('gone');return {...fakeLink(),onClose:fn=>{ends=fn;}};}});
  await w.deck.open({url:'10.0.0.5',kind:'ftc',name:'Bot'});assert.equal(w.context.__hubWifi.overWifi(),true,'still loading');w.frames[0].onload();
  w.hubs=[{serial:'HUB1'}];assert.equal(w.context.__hubWifi.overWifi(),true);await assert.rejects(w.link('read-all',{host:'usb'}),/^Error: Close the robot in Drive to use the USB cable here/);
  gone=true;ends();assert.equal(w.context.__hubWifi.overWifi(),false);
  await w.link('read-all',{host:'usb'});assert.ok(w.log.includes('readConfigurations usb:usb'));await w.deck.close();
});
linkTest('Torque refuses to reload while the robot is being written, and stops nothing',async()=>{
  const w=await world(),busy={message:'Torque is still working on the robot. Wait until it finishes, then try again.'};w.current='HUB1';await w.robot.show(w.usb,{pressed:true});
  assert.equal(w.context.TorqueWriting(),'');let end;w.context.__update=()=>new Promise(r=>{end=r;});
  const job=w.context.TorqueStation.connect(w.frames[0].contentWindow).updateRobotController({},()=>{});while(!end)await new Promise(r=>setTimeout(r,5));
  await assert.rejects(w.context.TorqueLeaving(),{message:'The Robot Controller update is still running. Leave the USB cable plugged in until Torque says it is done.'});
  assert.equal((await stateOf(w)).title,'Control Hub (USB)','Drive stays open');end({upToDate:true});await job;assert.equal(w.context.TorqueWriting(),'');
  let sent;w.context.__own.send=()=>new Promise(r=>{sent=r;});const sending=w.link('send',{host:'usb',serial:'HUB1',files:{'A.java':'x'}});while(!sent)await new Promise(r=>setTimeout(r,5));
  await assert.rejects(w.context.TorqueLeaving(),busy);sent({});await sending;
  let done;const change=w.context.__hubWifi.alone(()=>new Promise(r=>{done=r;}),'HUB1');while(!done)await new Promise(r=>setTimeout(r,5));
  await assert.rejects(w.context.TorqueLeaving(),busy);done();await change;await w.context.TorqueLeaving();
  // Torque's Wi-Fi link going on, then Torque Debug being installed. A session that only runs holds nothing up, and Close robot never waits.
  let put;w.context.__put=()=>new Promise(r=>{put=r;});await w.robot.show(w.usb,{pressed:true});await w.deck.page('setup');await w.link('read-usb');
  await assert.rejects(w.context.TorqueLeaving(),busy);await w.deck.close();assert.equal((await stateOf(w)).url,'');put(false);await settle();assert.equal(w.context.TorqueWriting(),'');
  let built;w.context.__own.send=()=>new Promise(r=>{built=r;});const install=w.link('debug-install',{host:'usb'});await settle();
  await assert.rejects(w.context.TorqueLeaving(),busy);built({built:true});await install;assert.equal(w.context.TorqueWriting(),'');
  await w.link('debug-start',{host:'usb',session:'s'});assert.equal(w.context.TorqueWriting(),'');await w.context.TorqueLeaving();assert.equal(w.debugEvents.at(-1).ended,'stopped');
});
linkTest('Close robot says when the robot still has to restart for its configuration',async()=>{
  const said='The robot still needs a restart. Open Drive, then choose Restart Robot in the three-dot menu.';
  for(const close of [w=>w.deck.close(),w=>w.context.TorqueStation.connect(w.frames[0].contentWindow).closeRobot()]){
    const w=await world();await w.robot.show(w.usb,{pressed:true});w.frames[0].contentWindow.deckRestartOwed=shown=>shown?'':said;await close(w);assert.deepEqual(plain(w.toasts),[said]);}
});

linkTest('Settings → Controllers reaches Drive’s Driver Station, live only while Drive shows an open robot',async()=>{
  const w=await world(),o=w.context.__controllers;
  assert.equal(w.deck.controllerInfo,1);assert.equal(w.deck.station,undefined,'the station’s half goes to Drive, not the pages');
  assert.equal(o.robot(),false,'Drive with nothing open');
  await w.robot.show(w.usb,{pressed:true});assert.equal(o.robot(),true);
  await w.deck.page('setup');assert.equal(o.robot(),false,'off Drive');
});
linkTest('Update Robot Controller takes the hub Drive has on the cable, and everything else keeps off the robot until it ends',async()=>{
  const ui=w=>w.context.TorqueStation.connect(w.frames[0].contentWindow),busy={message:'The robot is busy. Wait for the current operation to finish.'};
  let w=await world({hubs:[],ping:()=>({robot:true,helper:true})});await w.deck.open({url:'10.0.0.5',kind:'ftc',name:'Bot'});
  await assert.rejects(ui(w).updateRobotController(),{message:'Plug the Control Hub in with USB-C to update it.'});
  w.hubs=[{serial:'HUB1'}];await assert.rejects(ui(w).updateRobotController(),/over Wi-Fi.*Press Close robot, then Connect USB/);
  w=await world();await w.robot.show(w.usb,{pressed:true});const api=ui(w),ran=[];let end;w.answers.connectionCheck=[];
  w.context.__update=(c,o)=>new Promise(r=>{ran.push([c.serial,o.replace,o.serial,typeof o.up,typeof o.start]);end=r;});
  const job=api.updateRobotController({replace:'yes',serial:'HUB1'},()=>{});while(!end)await new Promise(r=>setTimeout(r,5));
  assert.deepEqual(plain(ran),[['HUB1',false,'HUB1','function','function']],'only a real yes replaces the app');
  for(const action of ['read-all','configure','activate','rc-start'])await assert.rejects(w.link(action,{host:'usb',name:'Arm',xml:XML}),busy,action);
  assert.equal(plain(await w.link('check',{host:'usb'})).at(-1).detail,busy.message);
  assert.ok(!w.log.some(l=>/^(readConfigurations|writeConfiguration|activateConfiguration|connectionCheck) /.test(l)));
  await assert.rejects(api.updateRobotController(),busy);await assert.rejects(w.robot.show(w.usb,{pressed:true}),busy);
  assert.equal(w.context.TorqueRobotBusy(),true,'Torque does not reload itself under it');
  end({upToDate:true});await job;await w.link('check',{host:'usb'});
});
linkTest('Close robot during an update says it is still running, and then how it ended; a hub gone before the file asks for the cable',async()=>{
  const ui=w=>w.context.TorqueStation.connect(w.frames.at(-1).contentWindow),still='The Robot Controller update is still running. Leave the USB cable plugged in until Torque says it is done.';
  for(const [close,answer,end] of [[w=>w.deck.close(),{installed:true,versionName:'13.0'},'Robot Controller 13.0 is installed.'],[w=>ui(w).closeRobot(),{needsFile:true},'The Robot Controller app was not updated. Open the robot in Drive and press Update Robot Controller again.']]){
    const w=await world();await w.robot.show(w.usb,{pressed:true});let done;w.context.__update=()=>new Promise(r=>{done=r;});
    const job=ui(w).updateRobotController({},()=>{});while(!done)await new Promise(r=>setTimeout(r,5));
    await close(w);assert.equal(w.toasts.at(-1),still);done(answer);await job;assert.equal(w.toasts.at(-1),end);}
  const w=await world();await w.robot.show(w.usb,{pressed:true});w.hubs=[];w.context.__update=async()=>{throw Error('reached the hub');};
  await assert.rejects(ui(w).updateRobotController({serial:'HUB1',file:{}},()=>{}),{message:'Plug the Control Hub in with USB-C, then press Update Robot Controller again.'});
});

linkTest('finishing Wi-Fi setup never opens USB Drive',async()=>{
  const w=await world();w.current='HUB1';let end;const job=w.context.__hubWifi.alone(()=>new Promise(r=>{end=r;}),'HUB1');
  while(!end)await new Promise(r=>setTimeout(r,5));await w.deck.page('drive');await settle();assert.equal(w.frames.length,0,'the robot is its own for now');
  end();await job;await settle();assert.equal(w.frames.length,0);
});
linkTest('a Wi-Fi change waits for a Servo Test switch-off on its way, and no switch-off starts beside it',async()=>{
  const w=await world({grace:0});w.current='HUB1';const offs=[];let off;w.context.__own.switchOff=()=>{offs.push(1);return new Promise(r=>{off=r;});};
  await w.link('read-usb');while(!off)await new Promise(r=>setTimeout(r,5));
  let ran=false;const job=w.context.__hubWifi.alone(async()=>{ran=true;},'HUB1');await settle();assert.equal(ran,false,'the switch-off writes and builds: it ends first');
  off({changed:false});await job;assert.equal(ran,true);
  let end;const next=w.context.__hubWifi.alone(()=>new Promise(r=>{end=r;}),'HUB1');while(!end)await new Promise(r=>setTimeout(r,5));
  const before=offs.length;await w.link('read-usb').catch(()=>{});w.usbChange({why:'plugged'});await new Promise(r=>setTimeout(r,30));assert.equal(offs.length,before);end();await next;
});
linkTest('a bug report says how a robot is connected, and never which robot',async()=>{
  const w=await world();Object.assign(w.context,{URLSearchParams,navigator:{userAgent:'Test'}});
  const robot=async()=>{w.tabs.length=0;w.log.length=0;await w.deck.bugReport({title:'t',body:'b'});
    const address=w.log.find(l=>l.startsWith('tab ')).split(' ')[1];assert.doesNotMatch(address,/HUB1|10\.0\.0\.5|Bot/);return /Robot: (.+)$/.exec(new URL(address).searchParams.get('body'))[1];};
  assert.equal(await robot(),'none open in Drive or over USB');
  w.current='HUB1';assert.equal(await robot(),'connected over USB');
  w.current=null;await w.deck.open({url:'10.0.0.5',kind:'ftc',name:'Bot'});assert.equal(await robot(),'connected over Wi-Fi');
});

// tab: the tab's own sessionStorage, which a reload keeps. A hub (another robot) is on the cable throughout.
const A=ftc('Bot A','http://10.0.0.5/'),arrive=async w=>{await settle();await w.robot.show(w.usb,{pressed:false});await w.deck.page('setup');await w.deck.page('drive');await settle();};
const asksCable=w=>w.robot.auto()||w.log.includes('connectUSB');
const onWifi=async(tab,options={})=>{const w=await world({tab,saved:[A],ping:answers('10.0.0.5'),...options});await w.deck.open({id:'Bot A'});assert.equal((await stateOf(w)).title,'Bot A');return w;};
linkTest('a reload opens the Wi-Fi robot this tab had again, though another hub is on the cable',async()=>{
  const tab=new Map();let w=await onWifi(tab);await w.context.TorqueLeaving();
  for(let i=0;i<2;i++){w=await world({tab,saved:[A],ping:answers('10.0.0.5')});await arrive(w);
    const st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length,asksCable(w)],['Bot A','',1,false]);assert.ok(!w.log.includes('robocol usb'));}
  // One that is not in this browser's saved robots any more, as when another tab's save won.
  w=await world({tab,ping:answers('10.0.0.5')});await arrive(w);assert.equal((await stateOf(w)).url,'http://10.0.0.5/');assert.equal(w.frames.length,1);
  // A page restored on Calibrate meanwhile keeps showing.
  w=await world({tab,saved:[A],ping:answers('10.0.0.5')});await w.deck.page('calibrate');await settle();const st=await stateOf(w);assert.deepEqual([st.page,st.title,w.frames.length],['calibrate','Bot A',1]);
});
linkTest('after a reload the tab’s Wi-Fi robot that does not answer keeps its error, and only Connect USB opens the hub on the cable',async()=>{
  const tab=new Map();await onWifi(tab);
  const w=await world({tab,saved:[A],ping:answers(),deafTo:()=>true});await arrive(w);await looks(w,4);
  let st=await stateOf(w);assert.deepEqual([st.title,st.error,st.any,w.frames.length,asksCable(w)],['Bot A','Torque could not reach the robot at 10.0.0.5.',false,0,false]);
  w.usbChange({why:'plugged'});await w.deck.open({id:'Bot A'});await arrive(w);assert.deepEqual([w.frames.length,asksCable(w)],[0,false],'nor after Try again, or the hub coming back on the cable');
  await assert.rejects(w.link('check',{host:'usb'}).then(r=>{const bad=r.find(x=>!x.ok);if(bad)throw Error(bad.detail);}),/was connected to a robot over Wi-Fi/,'Setup and Calibrate keep off the cable’s robot too');
  await w.robot.show(w.usb,{pressed:true});await settle();st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length],['Control Hub (USB)','',1]);
  await w.link('scan',{host:'usb'});
  const next=await world({tab,saved:[A],ping:answers('10.0.0.5')});assert.equal(next.robot.auto(),false);await arrive(next);assert.equal(next.frames.length,0);
});
linkTest('Connect over USB in Setup chooses the cable’s robot after a reload too; Setup’s own reads do not',async()=>{
  const tab=new Map();await onWifi(tab);const w=await world({tab,saved:[A],ping:answers(),deafTo:()=>true});await settle();await w.deck.page('setup');
  // Torque's Wi-Fi link writes and restarts the robot's app, so the cable's robot gets it only once it is the tab's.
  let puts=0;w.context.__put=async()=>{puts++;return false;};
  for(const data of [undefined,{auto:true}]){await w.link('read-usb',data);await settle();}assert.equal(puts,0,'a read by itself writes nothing on the cable');await assert.rejects(w.link('scan',{host:'usb'}),/was connected to a robot over Wi-Fi/);
  await w.link('read-usb',{host:'usb'});await settle();assert.equal(puts,1);await w.link('scan',{host:'usb'});assert.ok(w.log.includes('scanDevices usb:usb'));assert.equal(w.robot.auto(),false);
});
linkTest('Connect USB pressed while the tab’s Wi-Fi robot is still asked for opens the cable’s, and stays',async()=>{
  const tab=new Map();await onWifi(tab);let go;const hold=new Promise(r=>{go=r;});
  const w=await world({tab,saved:[A],ping:()=>hold.then(()=>({robot:true,helper:true}))});await settle();
  await w.robot.show(w.usb,{pressed:true});go();await settle();const st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length],['Control Hub (USB)','',1]);
});
linkTest('a new tab, a closed or deleted robot, and a robot on the cable wait for Connect USB on reload',async()=>{
  const cases={'new tab':async()=>{},closed:async tab=>{await (await onWifi(tab)).deck.close();},
    'closed in the station':async tab=>{const w=await onWifi(tab);const f=w.frames[0];await w.context.TorqueStation.connect(f.contentWindow).closeRobot();},
    cable:async tab=>{const w=await onWifi(tab);await w.robot.show(w.usb,{pressed:true});},
    deleted:async tab=>{await onWifi(tab);const w=await world({tab,saved:[A],deafTo:()=>true});await settle();await w.deck.remove('Bot A');assert.equal(w.robot.auto(),false);},
    unreadable:async tab=>{tab.set('torque-web:tab-robot','{');}};
  for(const [what,before] of Object.entries(cases)){
    const tab=new Map();await before(tab);const w=await world({tab,saved:[A],ping:answers('10.0.0.5')});await settle();
    assert.deepEqual([w.robot.auto(),w.frames.length],[false,0],what);await w.robot.show(w.usb,{pressed:true});assert.equal((await stateOf(w)).title,'Control Hub (USB)',what);
  }
});
linkTest('a duplicated tab leaves the robot to the tab that has it, says so, and opens nothing else',async()=>{
  // As web/wifi.js's claim() refuses it.
  const said='Another Torque tab is connected to this robot. Close that tab, then try again.',tab=new Map();await onWifi(tab);
  const w=await world({tab:new Map(tab),saved:[A],ping:answers('10.0.0.5'),deafTo:()=>Object.assign(Error(said),{code:'tab'})});w.context.__wifi.otherTab=said;
  await arrive(w);await looks(w,2);const st=await stateOf(w);assert.deepEqual([st.title,st.error,w.frames.length,asksCable(w)],['Bot A',said,0,false]);
});

linkTest('Close robot, or deleting it, ends an attempt still looking for the robot',async()=>{
  const ways={'Close robot':w=>w.deck.close(),'Close robot in the station':w=>w.context.TorqueStation.connect(w.frames[0].contentWindow).closeRobot(),'deleted':w=>w.deck.remove('Bot A')};
  for(const [how,close] of Object.entries(ways)){
    // The station's own button is only there with a station up: the first robot opens then, and fails otherwise.
    const up=how==='Close robot in the station',w=await world({hubs:[],saved:[A]});w.unreachable=!up;w.ping=answers('10.0.0.5');await w.deck.open({any:true});const frames=w.frames.length;assert.equal((await stateOf(w)).title,'Bot A',how);
    let go;const gate=new Promise(r=>{go=r;});w.unreachable=false;w.ping=()=>gate;
    const press=w.deck.open({any:true});await settle();await close(w);go({robot:true,helper:true});
    assert.deepEqual([plain(await press),w.frames.length,(await stateOf(w)).title],[{opened:false},frames,''],how);
  }
});
linkTest('a save files its notes under the robot it was read from, whatever is read meanwhile',async()=>{
  const RC=require('../ui/ftc/robot-config.js'),noted=gear=>RC.withNotes(XML,{arm:{gear}}),w=await world();
  const read=async name=>{w.answers.readConfigurations={...(name?{deviceName:name}:{}),files:{}};await w.link('read-all',{host:'usb'});};
  const kept=()=>Object.fromEntries(Object.entries(JSON.parse(w.store.get('torque-web:configuration-notes'))).map(([k,v])=>[k,v.arm.gear]));
  await read('A-RC');await w.link('configure',{host:'usb',name:'Arm',xml:noted('A gear')});
  await read('');await w.link('configure',{host:'usb',name:'Arm',xml:noted('B gear')});
  assert.deepEqual(kept(),{'A-RC\nArm':'A gear'},'a robot that has not said its name takes no other robot’s place');
  await read('A-RC');let done;w.context.__wire.writeConfiguration=()=>new Promise(r=>{done=r;});
  const saving=w.link('configure',{host:'usb',name:'Arm',xml:noted('A again')});await settle();await read('B-RC');done({});await saving;
  assert.deepEqual(kept(),{'A-RC\nArm':'A again'});
});
linkTest('themes and fonts open the browser’s storage again after it failed or closed',async()=>{
  const w=await world();let opens=0,fail=true,database;
  w.context.indexedDB={open(){opens++;const r={};queueMicrotask(()=>{if(fail){r.error=Error('disk busy');return r.onerror();}
    r.result=database={transaction(){const tx={objectStore:()=>({getAll(){const q={result:[]};queueMicrotask(()=>tx.oncomplete());return q;}})};return tx;}};r.onsuccess();});return r;}};
  await assert.rejects(w.deck.fonts('list'),/disk busy/);fail=false;assert.deepEqual(plain(await w.deck.fonts('list')),[]);assert.equal(opens,2);
  database.onclose?.();await w.deck.themes('list');assert.equal(opens,3,'a database the browser closed is opened again');
});
linkTest('one damaged saved robot does not stop the website, and the others stay',async()=>{
  const w=await world({saved:[null,{},{id:'x',url:'http://10.0.0.6/'},A]});
  assert.deepEqual((await stateOf(w)).robots.map(r=>r.name),['10.0.0.6','Bot A']);
});
linkTest('a failed write restores only readable saved robots',async()=>{
  const w=await world({saved:[null,{},{id:'x',url:'http://10.0.0.6/'},A]});
  const store=w.context.localStorage,write=store.setItem;
  store.setItem=(key,value)=>{
    if(key==='torque-web:robots')throw Object.assign(Error('quota'),{name:'QuotaExceededError'});
    write(key,value);
  };
  await assert.rejects(w.deck.save({url:'10.0.0.2',name:'Mine',kind:'ftc'}),/no room/);
  assert.deepEqual((await stateOf(w)).robots.map(r=>r.name),['10.0.0.6','Bot A']);
});
linkTest('Keep the screen awake turned off and on quickly holds what the box says',async()=>{
  const w=await world(),asked=[],locks=[];let freed;
  w.context.navigator={wakeLock:{request:()=>new Promise(r=>asked.push(r))}};
  const grant=async()=>{for(const r of asked.splice(0)){const lock={released:false,async release(){await freed;this.released=true;}};locks.push(lock);r(lock);}await settle();},held=()=>locks.filter(l=>!l.released).length;
  const calls=[true,false,true].map(on=>w.deck.keepAwake(on));await grant();await Promise.all(calls);assert.equal(held(),1,'on holds one');
  await w.deck.keepAwake(false);assert.equal(held(),0,'off releases every one');
  const on=w.deck.keepAwake(true);await grant();await on;
  let free;freed=new Promise(r=>{free=r;});const off=w.deck.keepAwake(false),again=w.deck.keepAwake(true);await settle();await grant();free();await Promise.all([off,again]);
  assert.equal(held(),1,'turned on again while the old one was still being released');
});

linkTest('a robot added after another tab saved robots is said to be unsaved, not saved',async()=>{
  const w=await world(),warned=[];w.context.TorqueStorageUI.projectError=f=>warned.push(f.error.name);
  w.store.set('torque-web:robots',JSON.stringify({version:2,lastId:null,robots:[ftc('Other','http://10.0.0.1')]}));
  assert.deepEqual(plain(await w.deck.save({url:'10.0.0.2',name:'Mine',kind:'ftc'})),{unsaved:true});
  assert.deepEqual([warned,savedOf(w).map(r=>r.name)],[['TorqueOtherTab'],['Other']]);
});

linkTest('a background read of the cable’s hub leaves its Servo Test alone while the tab belongs to a Wi-Fi robot',async()=>{
  for(const [mine,offs] of [[false,1],[true,0]]){
    const tab=new Map(mine?[['torque-web:tab-robot',JSON.stringify({id:'a',url:'http://10.0.0.5/',ssid:'',name:'Bot'})]]:[]),w=await world({grace:1,tab,deafTo:()=>true});let n=0;
    w.context.__own.switchOff=async()=>{n++;return {changed:false};};w.current='HUB1';
    await w.link('read-usb',{serial:'HUB1'});await new Promise(r=>setTimeout(r,30));
    assert.equal(n,offs);
  }
});

linkTest('Setup checks only the requested Wi-Fi address until another search',async()=>{
  const w=await world({hubs:[],saved:[ftc('Other','http://10.0.0.5/')],ping:()=>({robot:true,helper:true})});
  await w.deck.connectAddress('10.0.0.6');
  assert.equal((await w.link('detect')).wifi.host,'10.0.0.6');
  w.ping=host=>({robot:true,helper:host==='10.0.0.5'});
  assert.equal((await w.link('detect')).wifi,null);
  assert.equal((await w.link('detect',{look:true})).wifi.host,'10.0.0.5');
});

linkTest('a robot overwrite requires a recoverable folder backup or an explicit choice to save',async()=>{
  const w=await world(),artifacts=[];
  const send=()=>w.link('send',{host:'10.0.0.5',files:{'Team.java':'new'}});
  w.store.set('deck-simulation-project-v2',JSON.stringify({setupId:'my-robot'}));
  w.context.TorqueWorkspace={saveArtifact:async data=>{artifacts.push(plain(data));return {path:'saved'};}};
  let writes=0;
  w.context.__own.send=async(c,files,o)=>{await o.backup('Team.java','original\n');writes++;return {built:true};};
  await send();
  const [backup]=artifacts;
  assert.equal(backup.robotId,'my-robot');
  assert.equal(backup.category,'Setup');
  assert.equal(backup.bytes,'original\n');
  assert.deepEqual(JSON.parse(backup.files[0].bytes),{robot:'10.0.0.5',name:'Team.java',original:backup.name});
  assert.equal(await w.deck.themes('export-colour',{name:'Trial',text:'{}'}),'saved');
  assert.equal(artifacts[1].name,'Trial.torque-colour.json');
  w.context.TorqueWorkspace.saveArtifact=async()=>{throw Error('disk full');};
  await assert.rejects(send(),/before overwriting.*disk full/);
  w.context.TorqueWorkspace=null;
  w.context.TorqueTemporary={};
  await assert.rejects(send(),/save a backup/);
  await assert.rejects(w.deck.themes('export-colour',{name:'Trial',text:'{}'}),/Saving is off/);
  assert.equal(writes,1);
});

linkTest('a factory reset keeps one USB Hub and blocks concurrent robot work until it ends',async()=>{
  const w=await world({udp:'sl local_address rem_address\n'+UP}),{withHub}=w.context.__reset;
  await withHub('HUB1',async(c,stopped)=>{
    assert.equal(c,w.usb);assert.equal(w.yieldUsb(),false);
    assert.match(w.context.TorqueWriting(),/factory reset/);
    await assert.rejects(w.link('read-usb'),/busy/);
    await assert.rejects(withHub('HUB1',async()=>assert.fail()),/busy/);
    await assert.rejects(w.context.__hubWifi.cable(async()=>assert.fail(),'HUB1',true),/busy/);
    w.context.__idle=false;await assert.rejects(stopped(),/op mode/);
    w.context.__idle=true;await stopped();
    w.udp='';await assert.rejects(stopped(),/cannot verify/);
  });
  assert.equal(w.context.TorqueWriting(),'');
  assert.equal(w.yieldUsb(),true);
  assert.equal(w.log.includes('choose'),false);
  await assert.rejects(withHub('OTHER',async()=>assert.fail()),/choose/i);
});
linkTest('Drive and an active calibration keep the Hub out of the reset flow',async()=>{
  const w=await world();w.current='HUB1';
  const request=()=>w.context.__reset.withHub('HUB1',async()=>assert.fail('opened the reset flow'));
  await w.robot.show(w.usb,{pressed:true});await assert.rejects(request(),/Close robot/);await w.deck.close();
  await w.deck.page('setup');await w.link('debug-start',{host:'usb',session:'tuning'});
  await assert.rejects(request(),/busy/);
  w.usbChange({why:'unplugged'});
});

linkTest('only an explicit Wi-Fi connection moves the same idle robot between tabs',async t=>{
  const channels=[];
  class Channel extends BroadcastChannel{constructor(name){super(name);channels.push(this);}}
  t.after(()=>channels.forEach(c=>c.close()));
  const host='10.0.0.5',input={url:host,kind:'ftc'},opts={BroadcastChannel:Channel,hubs:[],ping:()=>({robot:true,helper:true})};
  const old=await world(opts);
  await old.deck.open(input);old.frames[0].onload();
  const frame=old.frames[0].contentWindow;
  let closed=false,busy=true,dirty=false;
  Object.assign(frame,{deckShutdown(){closed=true;},deckWifiIdle:()=>true,deckBusy:()=>busy,deckUnsaved:()=>dirty});
  const tab=Object.assign(Error('another tab'),{code:'tab'});
  let cooling=true;
  const next=await world({...opts,deafTo:h=>h!==host?false:!closed?tab:cooling?(cooling=false,Object.assign(Error('Another Driver Station is using the link'),{code:'held'})):false});
  for(let n=0;n<28;n++)await world(opts);
  await next.deck.open({url:'10.0.0.7',kind:'ftc'});assert.equal(closed,false);
  assert.equal((await next.deck.open(input)).opened,false);assert.equal(closed,false,'driving');
  busy=false;dirty=true;
  assert.equal((await next.deck.open(input)).opened,false);assert.equal(closed,false,'unsaved changes');
  dirty=false;frame.deckWifiIdle=()=>false;
  assert.equal((await next.deck.open(input)).opened,false);assert.equal(closed,false,'configuration in progress');
  frame.deckWifiIdle=()=>true;
  for(const [action,api,key] of [['check',old.context.__wire,'connectionCheck'],['send',old.context.__own,'send']]){
    let finish;api[key]=()=>new Promise(resolve=>{finish=resolve;});
    const work=old.link(action,{host,files:{'A.java':'x'}});await settle();
    assert.equal(typeof finish,'function',action);
    assert.equal((await next.deck.open(input)).opened,false);assert.equal(closed,false,action);
    finish(action==='check'?[]:{});await work;
  }
  assert.equal((await next.deck.open(input)).opened,true);
  assert.ok(closed&&!cooling);
  assert.equal((await stateOf(old)).url,'');
  await old.link('detect');assert.equal(old.frames.length,1,'no automatic reclaim');
  await next.deck.close();
});
