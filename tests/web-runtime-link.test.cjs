'use strict';
require('./no-robot.cjs');
// web/runtime.js's robotLink against fake carriers and a recording robot-wire.js: nothing here reaches a robot.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const deps=path.resolve(__dirname,'../.cache/simulation-deps/node_modules');
const linkTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);

let code;
function bundle(){
  // Every import of runtime.js but robot-addresses and sim-geometry is a stand-in read from the test's globals.
  const stubs={'./resume.js':'export const createResume=()=>({});','./robot-names.js':'export const askSetupName=0,nameKey=0,nameProblem=0;',
    './network.js':'export const setupNetwork=()=>{};','./controllers.js':'export const controllers=()=>({});',
    './screen.js':'export const setupBrowserUI=()=>{},inspectUSB=()=>{},offline={},programmerButton=()=>{};',
    './usb.js':'export const TorqueUsb=globalThis.__usb;','./wifi-link.js':'export const putWifiLink=c=>globalThis.__put?globalThis.__put(c):Promise.resolve(false);','./wifi.js':'export const TorqueWifi=globalThis.__wifi;',
    '../ui/ftc/robot-wire.js':'export default globalThis.__wire;','../ui/ftc/robot-config.js':'export default globalThis.DeckRobotConfig;'};
  const plugin={name:'stubs',setup(b){
    b.onResolve({filter:/.*/},a=>a.importer.endsWith('runtime.js')&&stubs[a.path]?{path:a.path,namespace:'stub'}:undefined);
    b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'js'}));
  }};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/runtime.js')],bundle:true,write:false,format:'iife',
    platform:'browser',target:'es2022',loader:{'.java':'text'},define:{TORQUE_VERSION:'"test"'},plugins:[plugin]}).then(r=>r.outputFiles[0].text);
}

const UP='  2: 2B00A8C0:5194 00000000:0000 07\n',XML='<Robot type="FirstInspires-FTC"><LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173" port="0" /></Robot>';
async function world({hubs=[{serial:'HUB1'}],saved=[],ping=()=>({robot:false,helper:false}),udp=UP}={}){
  const log=[],store=new Map(),files={'/sdcard/FIRST/':'Arm.xml\nOld.xml\nnotes.txt\n'};
  const usb={kind:'usb',host:'usb',serial:'HUB1',
    async shell(cmd){log.push('sh '+cmd);if(cmd.includes('/proc/net/udp'))return w.udp;if(cmd.startsWith('am start')){w.udp=UP;return '';}
      if(cmd.startsWith('ls'))return files['/sdcard/FIRST/'];const cat=/^cat '([^']+)'/.exec(cmd);if(cat)return cat[1].endsWith('.xml')?XML:'';
      if(cmd.startsWith('if [ -f'))return w.tuningFile??'missing\n';if(cmd.startsWith('mv -f'))return 'moved\n';return '';},
    async http(method,p){log.push('http '+p);return p==='/js/rcInfo.json'?{status:200,text:JSON.stringify({activeConfigName:'Arm',deviceName:'1234-RC'})}:{status:200,text:"allHardwareIdentifiers = ['armAsDcMotor']"};},
    async push(p,bytes){log.push('push '+p.replace(/\.[0-9a-f-]{36}\.tmp$/,'.tmp'));w.pushed=new TextDecoder().decode(bytes);}};
  const wifiOf=host=>({kind:'wifi',host,id:'wifi:'+host});
  const record=name=>async(c,...args)=>{log.push(`${name} ${c.kind}:${c.host}`);if(w.restarted?.[name]>0){w.restarted[name]--;throw Object.assign(Error('restarted'),{code:'USB_RELAY_RESTARTED'});}return w.answers[name]??{name,args};};
  const wire={};for(const n of ['readConfigurations','connectionCheck','scanDevices','writeConfiguration','activateConfiguration','deleteConfiguration','rcHubs'])wire[n]=record(n);
  wire.rcInfo=async c=>JSON.parse((await c.http('GET','/js/rcInfo.json')).text);wire.blocksHardware=js=>/armAsDcMotor/.test(js)?[{name:'arm'}]:[];
  const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  storage.setItem('torque-web:robots',JSON.stringify({version:2,lastId:null,robots:saved}));
  const context={console,setTimeout,clearTimeout,TextEncoder,TextDecoder,URL,crypto:globalThis.crypto,localStorage:storage,screen:{},devicePixelRatio:1,
    document:{addEventListener(){}},TorquePhysics:{},
    DeckRobotConfig:require('../ui/ftc/robot-config.js'),DeckTune:require('../ui/sim-tune.js'),DeckCalibrationHistory:require('../ui/calibration-history.js'),
    __wire:wire,
    __usb:{supported:true,devices:async()=>{log.push('devices');return w.hubs;},open:async serial=>{log.push('open '+serial);return usb;},
      current:()=>w.current?{serial:w.current}:null,close:()=>{log.push('close');return !!w.current;}},
    __wifi:{open:host=>{log.push('wifi '+host);return wifiOf(host);},ping:async host=>{log.push('ping '+host);return ping(host);},missing:host=>'missing helper at '+host}};
  context.window=context;
  const w={log,hubs,udp,answers:{},usb,store};
  vm.runInNewContext(await bundle(),context);
  w.link=context.deck.robotLink;w.deck=context.deck;w.context=context;
  return w;
}
// Answers come from the VM's realm, so they are compared as plain data.
const plain=v=>JSON.parse(JSON.stringify(v)),ftc=(name,url)=>({id:name,name,url,kind:'ftc'});

linkTest('detect lists a hub on the cable without opening it, else a saved robot or the hub’s own address whose Wi-Fi link answers',async()=>{
  let w=await world({saved:[ftc('Bot','http://10.0.0.5:8080')]});
  assert.deepEqual(plain(await w.link('detect')),{usb:{found:true,serial:'HUB1',plugged:true,state:'device'},wifi:null});
  assert.deepEqual(w.log,['devices'],'no open and no ping while a hub is on the cable');
  w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:true})});
  assert.deepEqual(plain((await w.link('detect')).wifi),{ssid:'',robot:true,reachable:true,host:'10.0.0.5',name:'Bot'});
  w=await world({hubs:[],saved:[ftc('Bot','http://10.0.0.5:8080')],ping:()=>({robot:true,helper:false})});
  const d=await w.link('detect');
  assert.equal(d.wifi,null);assert.equal(d.usb.message,'missing helper at 10.0.0.5');
  w=await world({hubs:[]});
  assert.match((await w.link('detect')).usb.message,/press Connect USB/,'Chrome needs the hub chosen once, in its picker');
  assert.ok(!w.log.some(l=>l.startsWith('ping')),'a browser that never had a robot is not asked about the local network');
  w.store.set('torque-web:hub-seen','true');assert.match((await w.link('detect')).usb.message,/Torque connects by itself/,'and after that it connects by itself');
  assert.deepEqual(w.log.filter(l=>l.startsWith('ping')).sort(),['ping 192.168.43.1','ping 192.168.49.1'],'once a hub was here, where a Control Hub or a Robot Controller phone puts itself');
});

linkTest('each Robocol action goes to the carrier its host names',async()=>{
  const w=await world();
  for(const [action,fn] of [['read-all','readConfigurations'],['check','connectionCheck'],['activate','activateConfiguration'],['delete-config','deleteConfiguration'],['configure','writeConfiguration']]){
    for(const host of ['usb','10.0.0.5']){
      w.log.length=0;await w.link(action,{host,name:'Arm',xml:XML});
      assert.ok(w.log.includes(`${fn} ${host==='usb'?'usb:usb':'wifi:10.0.0.5'}`),`${action} over ${host}: ${w.log}`);
    }
  }
  w.log.length=0;await w.link('activate',{host:'usb',name:'Arm',noStart:true});
  assert.ok(!w.log.some(l=>l.includes('/proc/net/udp')),'nobody pressed, so the Robot Controller is not started');
  w.answers.connectionCheck=undefined;w.restarted={connectionCheck:1};w.log.length=0;
  await w.link('check',{host:'usb'});
  assert.equal(w.log.filter(l=>l.startsWith('connectionCheck')).length,2,'one more try after the relay restarted');
  w.restarted={connectionCheck:2};
  assert.deepEqual(plain(await w.link('check',{host:'usb'})),[{name:'Talk to the robot',ok:false,detail:'restarted'}]);
});

linkTest('scan shows the hubs the robot has open first, then each answer',async()=>{
  const w=await world(),seen=[];w.deck.onRobotScan(p=>seen.push(p));
  w.answers.rcHubs=[{parentSerial:'(embedded)',moduleAddress:173,name:'Control Hub'}];
  await w.link('scan',{host:'10.0.0.5'});
  assert.equal(seen.length,1);assert.equal(seen[0].portals[0].serial,'(embedded)');
  assert.ok(w.log.includes('scanDevices wifi:10.0.0.5'));
});

linkTest('read-usb reads the files with their notes, the active one from the robot’s web server',async()=>{
  const w=await world(),r=await w.link('read-usb');
  assert.deepEqual(plain([r.source,r.serial,r.configurations,r.active.name,r.active.guessed,r.deviceName]),['usb','HUB1',['Arm','Old'],'Arm',null,'1234-RC']);
  assert.deepEqual(plain(r.blocks),[{name:'arm'}]);
  assert.ok(w.log.includes("sh cat '/sdcard/FIRST/Arm.xml'"));assert.ok(!w.log.some(l=>l.includes('notes.txt')));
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
  for(const a of ['debug-start','debug-install','debug-current','servo-test-start','servo-test-hubs'])
    await assert.rejects(w.link(a,{host:'usb'}),{message:'Live tuning and Servo Test need the Torque app on a computer for now.'});
  await assert.rejects(w.link('usb-dashboard'),/Program & Manage opens over the robot’s Wi-Fi/);
  await assert.rejects(w.link('send',{host:'usb'}),/can’t send code/);
  for(const a of ['hub-usb','hub-usb-drops','limelight'])await assert.rejects(w.link(a,{}),/Control Hub’s own USB ports/);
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
  await w.link('usb-watch',{on:false});assert.deepEqual(w.log,['close']);
  assert.deepEqual(plain(await w.link('usb-recover')),{did:'closed'});
});

linkTest('leaving Setup while the Wi-Fi link goes on lets go of the hub only once it is done',async()=>{
  const w=await world();let done;w.context.__put=()=>new Promise(r=>{done=r;});
  w.current='HUB1';await w.link('read-usb');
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
