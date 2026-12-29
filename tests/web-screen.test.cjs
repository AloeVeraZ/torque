'use strict';
require('./no-robot.cjs');
// web/screen.js connects a student to the Control Hub on the cable: by itself when exactly one hub this site may use is plugged in,
// with the USB details dialog only when the student has to do something, and Done (or Esc) opens the hub's Driver Station in Drive.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules');
let code;
function bundle(){
  // The USB link, backups and updates are stood in for: this test never reaches a device.
  const stubs={name:'stubs',setup(b){b.onResolve({filter:/\/(usb|archive|updates)\.js$/},a=>({path:a.path,namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({loader:'js',contents:'export const TorqueUsb=globalThis.fakeUsb,setupArchive=()=>{},setupPackages=()=>{};'}));}};
  return code??=require(path.join(deps,'esbuild')).build({entryPoints:[require.resolve('../web/screen.js')],bundle:true,write:false,format:'iife',
    globalName:'screen',platform:'browser',target:'es2022',plugins:[stubs]}).then(r=>r.outputFiles[0].text);
}
const VERSIONS='Control Hub v1.0\n1.1.4\n7.1.2\nversionName=10.1\n';
// A Control Hub cable as web/usb.js gives it: opens fail with the codes in `fails`, in turn; the first read fails with `readFails`.
function fakeUsb({hubs=['A'],fails=[],readFails=[],supported=true}={}){
  const listeners=[];let cur=null;
  const usb={supported,opens:0,picks:0,
    onChange(fn){listeners.push(fn);return()=>{};},
    emit(why){for(const fn of listeners)fn({why});},
    devices:async()=>hubs.map(serial=>({serial})),
    choose:async()=>{usb.picks++;return null;},
    async open(serial){usb.opens++;const f=fails.shift();if(f)throw Object.assign(Error('raw library error'),{code:f});
      const readFail=readFails.shift();
      cur={serial,shell:async()=>{if(readFail){cur=null;throw Object.assign(Error('raw'),{code:readFail});}return VERSIONS;}};return cur;},
    current:()=>cur,
    drop(){cur=null;}};
  return usb;
}
function element(){return {hidden:false,disabled:false,textContent:'',children:[],replaceChildren(){this.children=[];},append(...n){this.children.push(...n);}};}
async function load({usb=fakeUsb(),noUsb=false,agent='Chrome',hidden=false}={}){
  const vm=require('node:vm'),timers=[],toasts=[],shown=[];
  const p=element(),dl=element(),closes=[];
  const dialog=Object.assign(element(),{open:false,querySelector:s=>s==='dl'?dl:p,showModal(){this.open=true;},
    close(){if(!this.open)return;this.open=false;for(const fn of closes)fn();},addEventListener(type,fn){if(type==='close')closes.push(fn);}});
  const ids={'#web-hub':dialog,'#web-usb-permission':element(),'#web-release':element(),'#web-retry':element(),'#web-choose':element()};
  const navigator={userAgent:agent,platform:'MacIntel',maxTouchPoints:0,...noUsb?{}:{usb:{requestDevice(){}}}};
  const ctx={console,fakeUsb:usb,navigator,isSecureContext:true,location:{host:'torque.test'},
    document:{hidden,querySelector:s=>ids[s],createElement:element,addEventListener(type,fn){if(type==='visibilitychange')ctx.shows=fn;}},
    setTimeout:(fn,ms)=>timers.push({fn,ms}),clearTimeout:()=>{timers.length=0;}};
  ctx.window=Object.assign(ctx,{toast:text=>toasts.push(text)});
  vm.createContext(ctx);vm.runInContext(await bundle()+';globalThis.screen=screen;',ctx);
  const robot={station:false,presses:[],show:(carrier,{pressed}={})=>{shown.push(carrier.serial);robot.presses.push(pressed);},auto:()=>!robot.station};
  const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
  // The 2 s retry, run now.
  const tick=async()=>{const t=timers.splice(0);for(const {fn,ms} of t){assert.equal(ms,2000);fn();}await settle();return t.length;};
  const show=async()=>{ctx.document.hidden=false;ctx.shows?.();await settle();};
  return {...ctx.screen,usb,robot,dialog,text:()=>p.textContent,ids,toasts,shown,settle,tick,timers,show};
}
const screenTest=(name,fn)=>test(name,{skip:fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.'},fn);

screenTest('one hub plugged in at startup connects without a press or a dialog, and opens in Drive',async()=>{
  const s=await load();s.watchUSB(s.robot);await s.settle();
  assert.deepEqual(s.shown,['A']);assert.deepEqual(s.toasts,['Control Hub connected over USB.']);
  assert.equal(s.dialog.open,false);assert.equal(s.usb.picks,0);
});
screenTest('no hub, two hubs, or a hub already open: nothing connects by itself, and the picker never opens',async()=>{
  for(const hubs of [[],['A','B']]){
    const s=await load({usb:fakeUsb({hubs})});s.watchUSB(s.robot);await s.settle();
    assert.equal(s.usb.opens,0);assert.equal(s.usb.picks,0);assert.equal(s.dialog.open,false);
  }
  const usb=fakeUsb();await usb.open('A');usb.opens=0;
  const s=await load({usb});s.watchUSB(s.robot);await s.settle();
  assert.equal(usb.opens,0);assert.deepEqual(s.shown,[]);
});
screenTest('while Drive has a Driver Station open, a hub plugged in is left alone; once it is closed, the runtime can ask again',async()=>{
  const s=await load({usb:fakeUsb({hubs:[]})});s.robot.station=true;s.watchUSB(s.robot);await s.settle();
  s.usb.devices=async()=>[{serial:'A'}];s.usb.emit('plugged');await s.settle();
  assert.equal(s.usb.opens,0,'not connected and announced under an open station');assert.deepEqual(s.toasts,[]);
  s.robot.station=false;await s.connectUSB();await s.settle();
  assert.deepEqual(s.shown,['A']);assert.deepEqual(s.robot.presses,[false],'it connected by itself, so nothing was pressed');
});
screenTest('a hub that dropped connects again by itself, and the runtime knows while a connect runs or waits for Done',async()=>{
  const s=await load({usb:fakeUsb({fails:['usb']})});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.timers.length,1,'a quiet retry waits');
  s.usb.emit('dropped');
  await s.tick();assert.equal(s.usb.opens,2,'a drop no longer counts as the student closing the hub');assert.deepEqual(s.shown,['A']);
  assert.equal(s.usbPending(),false);
  s.usb.drop();s.usb.devices=async()=>[{serial:'A'}];const connecting=s.inspectUSB();assert.equal(s.usbPending(),true,'a connect running');
  await connecting;assert.equal(s.usbPending(),true,'a connected hub waiting for Done');
  s.dialog.close();await s.settle();assert.equal(s.usbPending(),false);assert.deepEqual(s.robot.presses,[false,true],'Done is a press');
});
screenTest('a hub that does not answer opens the dialog by itself, and the replug connects and closes it',async()=>{
  const s=await load({usb:fakeUsb({fails:['unanswered']})});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.dialog.open,true);
  assert.match(s.text(),/Unplug the USB-C cable from the Control Hub and plug it back in\./);
  assert.doesNotMatch(s.text(),/press|raw/i,'Torque connects by itself, so nothing to press, and no library words');
  assert.equal(s.timers.length,0,'no quiet retry: the student has to replug');
  s.usb.emit('unplugged');s.usb.emit('plugged');await s.settle();
  assert.equal(s.dialog.open,false);assert.deepEqual(s.shown,['A'],'opened in Drive once');
  assert.deepEqual(s.toasts,['Control Hub connected over USB.']);
});
screenTest('another program holding the hub opens the dialog by itself; another Torque tab holding it is retried quietly',async()=>{
  let s=await load({usb:fakeUsb({fails:['busy']})});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.dialog.open,true);assert.equal(s.ids['#web-retry'].hidden,false);
  s=await load({usb:fakeUsb({fails:['tab']})});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.dialog.open,false);assert.equal(s.timers.length,1,'a quiet retry waits');
  await s.tick();assert.deepEqual(s.shown,['A'],'the other tab let go');
});
screenTest('a tab in the background never connects by itself, and connects once it shows again',async()=>{
  const s=await load({hidden:true});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.usb.opens,0);
  await s.show();assert.deepEqual(s.shown,['A']);
});
screenTest('Connect USB pressed while Torque connects by itself shows the dialog at once, and that connect reports into it',async()=>{
  let usb=fakeUsb(),go;const open=usb.open;usb.open=async serial=>{await new Promise(r=>{go=r;});return open(serial);};
  let s=await load({usb});s.watchUSB(s.robot);await s.settle();
  assert.equal(await s.inspectUSB(),null);
  assert.equal(s.dialog.open,true);assert.equal(s.text(),'Connecting…');
  go();await s.settle();
  assert.equal(s.text(),'Connected. Press Done to open the Driver Station in Drive.');assert.deepEqual(s.shown,[]);
  s.dialog.close();await s.settle();assert.deepEqual(s.shown,['A']);assert.deepEqual(s.robot.presses,[true],'Done is a press');
  // A failure that would only retry quietly shows its words and Try again in the open dialog.
  usb=fakeUsb({fails:['usb']});const open2=usb.open;usb.open=async serial=>{await new Promise(r=>{go=r;});return open2(serial);};
  s=await load({usb});s.watchUSB(s.robot);await s.settle();await s.inspectUSB();go();await s.settle();
  assert.equal(s.dialog.open,true);assert.equal(s.text(),'raw library error');assert.equal(s.ids['#web-retry'].hidden,false);
});
screenTest('a browser error never shows its own words, even with a numeric code',async()=>{
  const usb=fakeUsb({hubs:[]});usb.choose=async()=>{throw Object.assign(Error("Failed to execute 'requestDevice' on 'USB': nope"),{name:'AbortError',code:20});};
  const s=await load({usb});s.watchUSB(s.robot);await usb.open('A');await s.inspectUSB(false);
  assert.match(s.text(),/^Torque couldn’t talk to the Control Hub over USB\..*then try again\.$/);assert.equal(s.ids['#web-retry'].hidden,false);
});
screenTest('on iPhone and iPad, Connect USB says no browser there can connect to a robot',async()=>{
  const s=await load({noUsb:true,agent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',usb:fakeUsb({supported:false})});s.watchUSB(s.robot);
  await s.inspectUSB();
  assert.equal(s.text(),'iPhone and iPad can’t connect to a robot from a website, in any browser. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android.');
});
screenTest('other failures retry quietly three times, 2 s apart, then stop',async()=>{
  const s=await load({usb:fakeUsb({fails:Array(10).fill('usb')})});s.watchUSB(s.robot);await s.settle();
  while(await s.tick());
  assert.equal(s.usb.opens,4,'the first try and three retries');
  assert.equal(s.dialog.open,false);assert.deepEqual(s.shown,[]);
});
screenTest('Connect USB shows the hub, and Done (or Esc) opens it in Drive once',async()=>{
  const s=await load({usb:fakeUsb({hubs:[]})});s.watchUSB(s.robot);await s.settle();
  s.usb.devices=async()=>[{serial:'A'}];
  const carrier=await s.inspectUSB();
  assert.equal(carrier.serial,'A');assert.equal(s.dialog.open,true);
  assert.equal(s.text(),'Connected. Press Done to open the Driver Station in Drive.');
  assert.deepEqual(s.shown,[],'nothing opens until Done');
  s.dialog.close();await s.settle();
  assert.deepEqual(s.shown,['A']);
  s.dialog.showModal();s.dialog.close();await s.settle();
  assert.deepEqual(s.shown,['A'],'a dialog closed again without a connected hub opens nothing');
});
screenTest('Choose another Hub then Cancel keeps the connected hub, and Done still opens it',async()=>{
  const s=await load({usb:fakeUsb({hubs:[]})});s.watchUSB(s.robot);await s.settle();
  s.usb.devices=async()=>[{serial:'A'}];await s.inspectUSB();
  await s.inspectUSB(false);
  assert.equal(s.dialog.open,true);assert.equal(s.text(),'Connected. Press Done to open the Driver Station in Drive.');assert.deepEqual(s.shown,[],'Cancel is not Done');
  s.dialog.close();await s.settle();assert.deepEqual(s.shown,['A']);
});
screenTest('a link that drops on the first read is opened and read once more before anything is said',async()=>{
  const s=await load({usb:fakeUsb({hubs:[],readFails:['disconnected']})});s.watchUSB(s.robot);await s.settle();
  s.usb.devices=async()=>[{serial:'A'}];
  await s.inspectUSB();
  assert.equal(s.usb.opens,2);assert.match(s.text(),/^Connected\./);
});
screenTest('the hub going away while the dialog shows it connected says so, and the replug connects it again',async()=>{
  const s=await load({usb:fakeUsb({hubs:[]})});s.watchUSB(s.robot);await s.settle();
  s.usb.devices=async()=>[{serial:'A'}];
  await s.inspectUSB();
  s.usb.drop();s.usb.emit('dropped');s.usb.emit('unplugged');
  assert.equal(s.text(),'The Control Hub disconnected. Plug it back in with USB-C and press Connect USB.');
  s.usb.emit('plugged');await s.settle();
  assert.match(s.text(),/^Connected\./,'the dialog the student opened shows the hub again');
  s.dialog.close();await s.settle();assert.deepEqual(s.shown,['A']);
});
screenTest('a browser without USB says why on Connect USB, with only Done, and never connects by itself',async()=>{
  const s=await load({noUsb:true,usb:fakeUsb({supported:false})});s.watchUSB(s.robot);await s.settle();
  assert.equal(s.usb.opens,0);
  assert.equal(await s.inspectUSB(),null);
  assert.equal(s.text(),'This browser can\'t use USB devices. Open Torque in Chrome, Edge or Opera on a computer, or in Chrome on Android. Safari and Firefox can\'t connect over USB.');
  for(const id of ['#web-retry','#web-choose','#web-release','#web-usb-permission'])assert.equal(s.ids[id].hidden,true,id);
});

screenTest('web Connect USB opens Drive immediately and a passive plug leaves Drive alone',async()=>{
  const s=await load();s.robot.auto=()=>false;s.watchUSB(s.robot);await s.settle();
  assert.equal(s.usb.opens,0);assert.deepEqual(s.shown,[]);
  await s.inspectUSB(true,{driveNow:true});
  assert.deepEqual(s.robot.presses,[true]);assert.equal(s.dialog.open,false);
});
