'use strict';
require('./no-robot.cjs');
// web/unplug.js with a fake Driver Station, fake addresses and a clock of its own: nothing here reaches a robot.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../web/unplug.js'),'utf8').replace('export function','globalThis.unplug=function');
const LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const INFO={deviceName:'1234-RC',networkName:'1234-RC',passphrase:'password1'};

function world({robots={'192.168.43.1':INFO},own=[],all=[],hubs=[],busy=false,page='drive'}={}){
  const w={now:1000,log:[],said:[],toasts:[],opened:[],robots,hubs,page,refuse:0,linked:false,links:0,at:{id:'usb:HUB1',host:'usb',serial:'HUB1'}};
  // step: what happens as time passes.
  const context={Date:{now:()=>w.now},setTimeout:(f,ms)=>{w.now+=ms;setImmediate(()=>{w.step?.();f();});}};vm.runInNewContext(source,context);
  const drive={current:()=>w.at,linked:()=>w.linked,busy:()=>busy,waiting:t=>w.said.push(t)};
  w.out=context.unplug({drive,devices:async()=>w.hubs,saved:()=>({own,all}),page:()=>w.page,toast:t=>w.toasts.push(t),
    ping:async h=>{w.log.push('ping '+h);return {robot:!!w.robots[h],helper:!!w.robots[h]&&w.robots[h].helper!==false};},rcInfo:async h=>w.robots[h]||null,
    carrier:async h=>({robocol:async()=>{w.log.push('robocol '+h+' '+(w.now-1000));if(w.refuse-->0)throw Error('The robot is in use over its USB cable.');w.links++;w.joined?.();return {close:async()=>{w.links--;}};}}),
    open:async(c,to,said)=>{w.opened.push({...to,said});w.at={id:'wifi:'+to.host,host:to.host};return {opened:true};}});
  w.out.learn({kind:'usb',serial:'HUB1'},INFO);return w;
}
const joins=w=>w.log.filter(l=>l.startsWith('robocol'));

test('The same robot answering over Wi-Fi is opened there, 3 s after the cable at the soonest, so its op mode has stopped',async()=>{
  const w=world();await w.out.left();
  assert.deepEqual(w.opened,[{host:'192.168.43.1',name:'1234-RC',said:'Connected over Wi-Fi.'}]);
  assert.equal(w.said[0],LOOKING);assert.ok(Number(joins(w)[0].split(' ')[2])>=3000,joins(w)[0]);
  assert.equal(w.links,0,'the link it held is let go once Drive has joined it');assert.deepEqual(w.toasts,[],'on Drive the status line says it');
});
test('With an op mode on, it says the robot stopped it; off Drive a toast says each thing and the page stays',async()=>{
  const w=world({busy:true,page:'setup'});await w.out.left();
  const said='Connected over Wi-Fi. The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
  assert.equal(w.opened[0].said,said);assert.deepEqual(w.toasts,[LOOKING,said]);
});
test('The address saved for this hub comes first, then 192.168.43.1, then the other saved robots',async()=>{
  const w=world({robots:{'10.0.0.7':INFO,'192.168.43.1':INFO,'10.0.0.8':INFO},own:['10.0.0.7'],all:['10.0.0.8','10.0.0.7']});await w.out.left();
  assert.deepEqual(w.log.slice(0,3),['ping 10.0.0.7','ping 192.168.43.1','ping 10.0.0.8']);assert.equal(w.opened[0].host,'10.0.0.7');
});
test('No Wi-Fi: it stops looking after some seconds and the cable’s own waiting goes on',async()=>{
  const w=world({robots:{}});await w.out.left();
  assert.deepEqual([w.opened,joins(w)],[[],[]]);assert.deepEqual(w.said,[LOOKING,'']);assert.ok(w.now-1000<=11000);assert.equal(w.at.id,'usb:HUB1');
});
test('A different robot at that address, one without Torque’s link, or a hub that never said who it is: never opened',async()=>{
  for(const other of [{...INFO,passphrase:'password2'},{...INFO,networkName:'5678-RC'},{...INFO,passphrase:null},{...INFO,helper:false}]){
    const w=world({robots:{'192.168.43.1':other}});await w.out.left();assert.deepEqual([w.opened,joins(w)],[[],[]]);}
  const w=world();w.at={...w.at,serial:'HUB2'};await w.out.left();assert.deepEqual([w.said,w.log],[[],[]],'another hub than the one that said who it is');
});
test('The cable coming back at any moment keeps the cable',async()=>{
  let w=world();w.step=()=>{w.hubs=[{serial:'HUB1'}];};await w.out.left();
  assert.deepEqual([w.opened,joins(w)],[[],[]],'before the switch');assert.equal(w.said.at(-1),'');
  w=world();w.joined=()=>{w.hubs=[{serial:'HUB1'}];};await w.out.left();assert.deepEqual([w.opened,w.links],[[],0],'as the Wi-Fi link comes up');
  w=world();w.joined=()=>{w.linked=true;};await w.out.left();assert.deepEqual([w.opened,w.links],[[],0],'the cable’s Driver Station is linked again');
  w=world({hubs:[{serial:'HUB1'}]});await w.out.left();assert.deepEqual([w.said,w.log],[[''],[]],'another hub was unplugged');
});
test('Closing the robot meanwhile ends it, and a helper that still refuses is asked again',async()=>{
  let w=world();w.step=()=>{w.at=null;};await w.out.left();assert.deepEqual([w.opened,joins(w)],[[],[]]);
  w=world();w.refuse=2;await w.out.left();assert.equal(joins(w).length,3);assert.equal(w.opened.length,1);
  w=world();w.at={id:'wifi:10.0.0.5',host:'10.0.0.5'};await w.out.left();assert.deepEqual(w.log,[],'Drive already on Wi-Fi');
});
