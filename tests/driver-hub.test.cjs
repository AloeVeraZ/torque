'use strict';
require('./no-robot.cjs');
// A Driver Hub's inspection report: the reads both apps share (ui/ftc/driver-hub-read.js), the desktop's adb, and the website's own cable
// connection (web/driver-hub.js) against a fake Tango. Nothing here reaches a real device.
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const R=require('../ui/ftc/driver-hub-read.js'),I=require('../ui/ftc/inspection.js');
const plain=v=>JSON.parse(JSON.stringify(v)),NOW=new Date(2026,11,21);
// Android 10's own dump formats: WifiConfigManager.dump, WifiConfiguration.toString, WifiP2pGroup.toString.
const net=(id,name,{pre='',flags=''}={})=>`${pre}ID: ${id} SSID: "${name}" PROVIDER-NAME: null BSSID: null FQDN: null PRIO: 0 HIDDEN: false PMF: false\n NetworkSelectionStatus NETWORK_SELECTION_ENABLED\n${flags} KeyMgmt: WPA_PSK Protocols: WPA RSN\n`;
const wifi=(...nets)=>`Wi-Fi is enabled\nmWifiInfo SSID: 24038-RC, BSSID: 00:11:22:33:44:55, MAC: 02:00:00:00:00:00, Supplicant state: COMPLETED, RSSI: -40\nWifiConfigManager - Configured networks Begin ----\n${nets.join('\n')}WifiConfigManager - Configured networks End ----\n`;
const GOOD={mfr:'REV Robotics',mdl:'Driver Hub',os:'10',sdk:'29',dhOs:'1.2.0',dhOsNum:'21',am:'0',bt:'0',loc:'3',p2p:'24038-DS',wifi:wifi(net(0,'24038-RC',{pre:'* '})),groups:'',
  battery:'  level: 91\n  scale: 100\n',pkg:'    versionCode=62 minSdk=24\n    versionName=12.0\n',rc:''};
const key=cmd=>Object.keys(R.READ).find(k=>R.READ[k]===cmd),shell=(over={})=>async cmd=>({...GOOD,...over})[key(cmd)]+'\r\n';
const rows=async over=>I.rows(await R.readDriverHub(shell(over)),{kind:'ds',now:NOW}),row=(list,label)=>list.find(x=>x.label===label);

test('a legal Driver Hub passes: its versions, battery, Wi-Fi and remembered networks',async()=>{
  const list=await rows();assert.equal(I.passes(list),true,JSON.stringify(list.filter(x=>x.mark==='bad')));
  for(const [label,value] of [['Driver Hub OS Version','1.2.0'],['Battery Level','91%'],['Wi-Fi Enabled','Yes'],['Standard Wi-Fi Connected','Yes'],['Driver Station Name','24038-DS'],['Robot Controller Name','24038-RC'],['Remembered Wi-Fi networks','24038-RC'],['Driver Station','12.0.0']])assert.equal(row(list,label).value,value,label);
});
test('every read only reads',()=>{for(const cmd of Object.values(R.READ))assert.match(cmd,/^(getprop|settings get|dumpsys|pm list) [^>;]*( 2>\/dev\/null \| sed -n [^>]*)?$/);});
test('any remembered network but the robot\'s fails, by name, with the rule',async()=>{
  const list=await rows({wifi:wifi(net(0,'24038-RC',{pre:'* '}),net(1,'School, "Guest"',{pre:'- DSBLE '}),net(2,'Passing by',{flags:' trusted ephemeral\n'})),groups:'mGroupsnetwork: DIRECT-ab-1111-RC\n'}),r=row(list,'Remembered Wi-Fi networks');
  assert.equal(r.value,'24038-RC\nSchool, "Guest"\nDIRECT-ab-1111-RC');assert.equal(r.mark,'bad');assert.match(r.fix,/forget every saved network.*R711\.D/);
  // Joined to a network that is no robot's: being connected does not make it the robot's.
  const home=await rows({wifi:wifi(net(0,'Home')).replace('SSID: 24038-RC,','SSID: Home,')});assert.equal(row(home,'Remembered Wi-Fi networks').mark,'bad');
  // Not connected: the team's own robot is still its robot, another team's is not.
  const off=n=>rows({wifi:wifi(net(0,n)).replace('COMPLETED','DISCONNECTED')});
  assert.equal(row(await off('24038-RC'),'Remembered Wi-Fi networks').mark,'ok');assert.equal(row(await off('1111-RC'),'Remembered Wi-Fi networks').mark,'bad');
  assert.equal(row(await rows({wifi:wifi()}),'Remembered Wi-Fi networks').value,'None');
});
test('a list that was not there is said, never passed; a report without the reading has no row',async()=>{
  const r=row(await rows({wifi:'Wi-Fi is enabled\n'}),'Remembered Wi-Fi networks');assert.equal(r.value,'Could not be read');assert.equal(r.mark,'warn');
  assert.equal(row(I.rows({name:'24038-DS'},{kind:'ds'}),'Remembered Wi-Fi networks'),undefined);
  assert.match(r.fix,/could not check this.*only your robot’s network is saved.*R711\.D/);
});
test('a network line Torque cannot read is never an empty list, even with the word ephemeral in it',()=>{
  const list=body=>R.rememberedNetworks(`Configured networks Begin ----\n${body}Configured networks End ----\n`);
  assert.equal(list('ID: 0 SSID: "24038-RC"\nID: 1 SSID: "School Guest"\n'),null);assert.equal(list('netId=1 ssid=Guest\n trusted ephemeral\n'),null);
  assert.equal(list(net(0,'24038-RC')+'ID: 1 SSID: "Guest"\n'),null);
  assert.deepEqual(list(''),[]);assert.deepEqual(list(net(0,'Passing by',{flags:' ephemeral\n'})),[]);
});
test('a Driver Hub on no Wi-Fi is told to join the robot, not to rename it',async()=>{
  const r=row(await rows({wifi:'Wi-Fi is disabled\n'}),'Robot Controller Name');assert.equal(r.value,'Not connected');assert.match(r.fix,/^Turn the robot on and connect/);assert.doesNotMatch(r.fix,/Rename/);
});
test('no Driver Station app fails inspection and says to install it',async()=>{
  const r=row(await rows({pkg:'Unable to find package: com.qualcomm.ftcdriverstation'}),'Driver Station');
  assert.equal(r.value,'Not installed');assert.equal(r.mark,'bad');assert.match(r.fix,/app is missing\. Install it/);
});
test('the desktop reads the same report through adb, a command that fails counting as empty',async()=>{
  const {inspectDriverHub}=require('../src/robot-link.cjs'),asked=[];
  const run=(file,args,opts,done)=>{asked.push(args);if(args[0]==='devices')return done(null,'List of devices attached\n4315Q2U9R9 device product:PX30_RDS model:Driver_Hub\n','');
    const k=key(args[3]);k==='rc'?done(Error('exit 1'),'',''):done(null,GOOD[k]+'\n','');};
  const got=await inspectDriverHub({run});assert.equal(got.serial,'4315Q2U9R9');assert.deepEqual(got.report,await R.readDriverHub(shell()));
});

// ---- the website's cable
const deps=path.resolve(__dirname,'../.cache/simulation-deps/node_modules'),available=fs.existsSync(path.join(deps,'esbuild'));
const webTest=(name,fn)=>test(name,{skip:available?false:'Build simulation dependencies first.'},fn);
let code;const bundle=()=>code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/driver-hub.js')],bundle:true,write:false,format:'iife',globalName:'api',platform:'browser',target:'es2022',
  plugins:[{name:'fake-tango',setup(b){b.onResolve({filter:/^@yume-chan\//},a=>({path:a.path,namespace:'tango'}));
    b.onLoad({filter:/.*/,namespace:'tango'},a=>({contents:a.path.endsWith('credential-web')?'module.exports=__tango.Store':'module.exports=__tango',loader:'js'}));}}]}).then(r=>r.outputFiles[0].text);
// tap: null when the Driver Hub knows this computer, else the promise of its answer on the screen. fast shortens the timeouts.
async function world({devices,granted=true,picks,tap=null,silent=false,busy=null,over={},shellError=null,cut=null,locked=false,fast=1,usb=true}={}){
  const log=[];class DeviceBusyError extends Error {}
  const device=(name,vendorId,productId,serial)=>({serial,raw:{productName:name,vendorId,productId,async close(){log.push('raw.close '+serial);}},async connect(){log.push('connect '+serial);if(busy)throw busy==='busy'?new DeviceBusyError():new DOMException('Access denied.',busy);return {};}});
  const dh=device('Driver Hub',0x2207,0x17,'DH1'),ch=device('Control Hub v1.0',0x2207,0x11,'CH1'),phone=device('Pixel 8',0x18d1,1,'PHONE');
  const list=devices?.({dh,ch,phone,device})??(granted?[ch,phone,dh]:[ch]);
  const w={log,dh,ch,phone,asked:null};
  const manager={getDevices:async()=>list,requestDevice:async o=>{w.asked=o;if(picks==='blocked')throw new DOMException('no','SecurityError');return picks?.({dh,ch,phone,device});}};
  const auth=async({authenticators})=>{log.push('hello');if(silent)return new Promise(()=>{});
    if(tap){for await(const packet of authenticators[1]({},async()=>({})))assert.equal(packet,'key');await tap;}return {close(){}};};
  const context={console,DOMException,TextEncoder,setTimeout:(f,ms)=>setTimeout(f,ms/fast),clearTimeout,
    navigator:{userAgent:'Chrome',...(usb?{usb:{requestDevice(){}}}:{}),locks:{request:async(name,o,fn)=>{assert.equal(name,'torque-driver-hub','never the Control Hub\'s lock');return fn(locked?null:{name});}}},
    __tango:{Adb:class {subprocess={noneProtocol:{spawnWaitText:async sent=>{if(shellError)throw shellError;assert.ok(sent.endsWith('; echo torque-ok'),sent);const cmd=sent.slice(0,-'; echo torque-ok'.length);
      // cut: what had arrived of a command when the cable came out; Tango ends its stream as if it were whole.
      return cut&&key(cmd) in cut?cut[key(cmd)]:await shell(over)(cmd)+'torque-ok\n';}}};async close(){log.push('adb.close');}},
      AdbSignatureAuthenticator:'signature',AdbPublicKeyAuthenticator:async function*(){yield 'key';},AdbDaemonTransport:{authenticate:auth},Store:class {},
      AdbDaemonWebUsbDevice:{DeviceBusyError},AdbDaemonWebUsbDeviceManager:{BROWSER:usb?manager:undefined}}};
  w.hub=vm.runInNewContext(await bundle()+';api',context).driverHub;return w;}
const tick=()=>new Promise(r=>setTimeout(r,20)),none=()=>{};

webTest('the Driver Hub this site may use is read and let go; the Control Hub is never touched',async()=>{
  const w=await world(),got=await w.hub.read(none);assert.equal(got.found,true);assert.equal(got.serial,'DH1');assert.deepEqual(plain(got.report),plain(await R.readDriverHub(shell())));
  assert.deepEqual(w.log,['connect DH1','hello','adb.close','raw.close DH1']);
});
webTest('none allowed yet: nothing is opened, and the picker lists by the ADB interface without the Control Hub',async()=>{
  const w=await world({granted:false,picks:d=>d.dh});assert.deepEqual(plain(await w.hub.read(none)),{found:false});assert.deepEqual(w.log,[]);
  assert.equal((await w.hub.choose(none)).found,true);assert.deepEqual(plain(w.asked),{exclusionFilters:[{vendorId:0x2207,productId:0x11}]});
});
webTest('not authorised yet: it says to tap Allow, waits, and a second press joins the same wait',async()=>{
  let allow;const w=await world({tap:new Promise(r=>{allow=r;})}),a=[],b=[],first=w.hub.read(t=>a.push(t));await tick();
  assert.equal(a.length,1);assert.match(a[0],/tick Always allow from this computer, then tap Allow/);
  const second=w.hub.read(t=>b.push(t));await tick();assert.deepEqual(b,a);
  allow();assert.equal((await first).found,true);assert.equal((await second).found,true);assert.equal(w.log.filter(l=>l==='hello').length,1);
  assert.equal(a.at(-1),'Reading the Driver Hub…','the words about tapping Allow go once it is tapped');
});
webTest('never allowed, never answering, busy, another tab, a cable pulled: each says what to do and lets go',async()=>{
  for(const [options,words] of [[{tap:new Promise(()=>{}),fast:2000},/hasn’t allowed this computer/],[{silent:true,fast:200},/didn’t answer over USB/],[{busy:'busy'},/Another program is using/],[{busy:'SecurityError'},/Another program is using/],
    [{shellError:Error('Socket open failed')},/^The Driver Hub didn’t answer over USB/],[{cut:{rc:''}},/^The Driver Hub didn’t answer over USB/],[{cut:{pkg:'    versionCode=62\n',wifi:'Wi-Fi is enabled.\n'}},/^The Driver Hub didn’t answer over USB/],[{locked:true},/Another Torque tab/]]){
    const w=await world(options),got=await w.hub.read(none);assert.equal(got.found,false);assert.match(got.problem,words);if(!options.locked)assert.ok(w.log.includes('raw.close DH1'),String(words));}
});
webTest('a claim that never answers ends, and a second Driver Hub does not join the first one’s read',async()=>{
  let w=await world({fast:200});w.dh.connect=()=>new Promise(()=>{});assert.match((await w.hub.read(none)).problem,/didn’t answer over USB/);assert.ok(w.log.includes('raw.close DH1'));
  let allow;w=await world({tap:new Promise(r=>{allow=r;}),picks:d=>d.device('Driver Hub',0x2207,0x17,'DH2')});const first=w.hub.read(none);await tick();
  assert.deepEqual(plain(await w.hub.choose(none)),{found:false,problem:'Torque is still reading another Driver Hub. Wait for it to finish, then press Refresh.'});
  allow();assert.equal((await first).serial,'DH1');
});
webTest('a device that is not a Driver Hub gets a plain sentence: a phone is never opened, a look-alike is let go',async()=>{
  let w=await world({granted:false,picks:d=>d.phone}),got=await w.hub.choose(none);assert.match(got.problem,/^“Pixel 8” isn’t a REV Driver Hub\. /);assert.deepEqual(w.log,[]);
  w=await world({over:{mdl:'rk3326',dhOs:''}});got=await w.hub.read(none);assert.match(got.problem,/^“rk3326” isn’t a REV Driver Hub/);assert.ok(w.log.includes('raw.close DH1'));
});
webTest('USB blocked for the site, and a browser without USB',async()=>{
  assert.match((await (await world({picks:'blocked'})).hub.choose(none)).problem,/allow USB devices for this site/);
  assert.match((await (await world({usb:false})).hub.read(none)).noUsb,/Google Chrome or Microsoft Edge/);
});
test('Drive\'s Driver Station passes both presses on, and the words it waits with',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../web/station.js'),'utf8').replace("import Wire from '../ui/ftc/robot-wire.js';",'const Wire={rcInfo:async()=>null};');
  const frameWindow={},doc={addEventListener(){},createElement:()=>({setAttribute(){},addEventListener(){},contentWindow:frameWindow})};globalThis.document=doc;globalThis.window={addEventListener(){}};
  const {station}=await import('data:text/javascript,'+encodeURIComponent(source)),asked=[],driverHub={read:async n=>{asked.push('read');n('wait');return {found:false};},choose:async()=>{asked.push('choose');return {found:true};}};
  const s=station({driverHub,render(){},mount:()=>({append(){}})});await s.open({kind:'wifi',host:'10.0.0.5',id:'w',robocol:async()=>({onPacket(){},onClose(){},async close(){}})},{name:'R',url:'http://10.0.0.5/'});
  const api=globalThis.window.TorqueStation.connect(frameWindow),heard=[];api.onDriverHubNote(t=>heard.push(t));
  assert.deepEqual(await api.inspectDriverHub(),{found:false});assert.deepEqual(await api.chooseDriverHub(),{found:true});assert.deepEqual(asked,['read','choose']);assert.deepEqual(heard,['wait']);
});
