'use strict';
require('./no-robot.cjs');
// web/unplug.js with a fake Driver Station, fake addresses and a clock of its own: nothing here reaches a robot.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../web/unplug.js'),'utf8').replace('export function','globalThis.unplug=function');
const LOOKING='The cable was unplugged. Looking for the robot over Wi-Fi.';
const INFO={deviceName:'1234-RC',networkName:'1234-RC',passphrase:'password1'};

function world({robots={'192.168.43.1':INFO},own=[],all=[],hubs=[],busy=false,page='drive',calibrating=false}={}){
  const w={now:1000,log:[],said:[],toasts:[],opened:[],backs:[],robots,hubs,page,refuse:null,linked:false,links:0,at:{id:'usb:HUB1',host:'usb',serial:'HUB1'}};
  // step: what happens as time passes. end: an unbounded search is closed there, as by Close robot.
  w.end=120000;
  const context={Date:{now:()=>w.now},setTimeout:(f,ms)=>{w.now+=ms;setImmediate(()=>{if(w.now-1000>w.end)w.at=null;w.step?.();f();});}};vm.runInNewContext(source,context);
  const drive={current:()=>w.at,linked:()=>w.linked,busy:()=>busy,waiting:t=>{if(t!==w.said.at(-1))w.said.push(t);},
    unsaved:()=>!!w.unsaved,owed:(shown,moved)=>w.owed?`${shown?'':'Open Drive. '}Restart ${moved?'perhaps ':''}owed.`:'',close:async()=>{w.closed=(w.closed||0)+1;w.at=null;}};
  w.out=context.unplug({drive,devices:async()=>w.hubs,saved:()=>({own,all}),page:()=>w.page,calibrating:()=>calibrating,toast:t=>w.toasts.push(t),missing:h=>'No link at '+h+'.',plug:'Plug it in.',
    ping:async h=>{w.log.push('ping '+h+' '+(w.now-1000));return {robot:!!w.robots[h],helper:!!w.robots[h]&&w.robots[h].helper!==false};},rcInfo:async h=>w.robots[h]?.silent?null:w.robots[h]||null,
    carrier:async h=>({robocol:async()=>{w.log.push('robocol '+h+' '+(w.now-1000));if(w.refuse&&w.refuse.times-->0)throw Error(w.refuse.why);w.links++;w.joined?.();return {close:async()=>{w.links--;}};}}),
    open:async(c,to)=>{if(w.full)throw Error('There is no room to save this robot.');w.opened.push({...to});w.at={id:'wifi:'+to.host,host:to.host};return {opened:true};},
    back:async serial=>{w.backs.push(serial);if(w.fail&&w.fail.times-->0){if(w.fail.why)throw Error(w.fail.why);return;}w.at={id:'usb:'+serial,host:'usb',serial};}});
  w.out.learn({kind:'usb',serial:'HUB1'},INFO);return w;
}
const joins=w=>w.log.filter(l=>l.startsWith('robocol'));
const HELD='The robot is in use over its USB cable.';

test('The same robot answering over Wi-Fi is opened there, 3 s after the cable at the soonest, so its op mode has stopped',async()=>{
  const w=world();await w.out.left();
  assert.deepEqual(w.opened,[{host:'192.168.43.1',name:'1234-RC',network:'1234-RC',carried:'Connected over Wi-Fi.',ended:'',owed:''}]);
  assert.equal(w.said[0],LOOKING);assert.ok(Number(joins(w)[0].split(' ')[2])>=3000,joins(w)[0]);
  assert.equal(w.links,0,'the link it held is let go once Drive has joined it');assert.deepEqual(w.toasts,[],'on Drive the status line says it');
});
test('With an op mode on, it says the robot stopped it; off Drive a toast says each thing and the page stays',async()=>{
  const own=world({busy:true,page:'calibrate'});await own.out.left();assert.equal(own.opened[0].ended,'','Torque’s own op mode there is not one to INIT again');
  const cal=world({busy:true,calibrating:true});await cal.out.left();assert.equal(cal.opened[0].ended,'','nor is a calibration’s, going on behind Drive');
  const w=world({busy:true,page:'connect'});await w.out.left();
  const ended='The robot stopped its op mode when the cable was unplugged. To run it again, choose it and press INIT.';
  assert.equal(w.opened[0].ended,ended);assert.deepEqual(w.toasts,[LOOKING,'Connected over Wi-Fi. '+ended]);
});
test('The address saved for this hub comes first, then 192.168.43.1, then the other saved robots',async()=>{
  const w=world({robots:{'10.0.0.7':INFO,'192.168.43.1':INFO,'10.0.0.8':INFO},own:['10.0.0.7'],all:['10.0.0.8','10.0.0.7']});await w.out.left();
  assert.deepEqual(w.log.slice(0,3).map(l=>l.split(' ')[1]),['10.0.0.7','192.168.43.1','10.0.0.8']);assert.equal(w.opened[0].host,'10.0.0.7');
});
test('Wi-Fi joined a minute later still connects: it looks often for 10 s, then every 3 s, as long as the station waits',async()=>{
  const w=world({robots:{}});w.step=()=>{if(w.now-1000>=60000)w.robots['192.168.43.1']=INFO;};await w.out.left();
  assert.equal(w.opened.length,1);assert.ok(w.now-1000>=60000&&w.now-1000<=64000,String(w.now));
  const at=w.log.filter(l=>l.startsWith('ping')).map(l=>Number(l.split(' ')[2]));
  assert.equal(at[1]-at[0],500);assert.equal(at.at(-1)-at.at(-2),3000);
  assert.deepEqual(w.said,[LOOKING,''],'the cable’s own words again after 10 s');
});
test('Off Drive a search that finds nothing says so once, in the waiting line’s words',async()=>{
  const w=world({robots:{},page:'calibrate'});await w.out.left();assert.deepEqual(w.toasts,[LOOKING,'Plug it in.']);assert.deepEqual([w.opened,joins(w)],[[],[]]);
});
test('A reason it can name is what the waiting line says, and another robot is never opened',async()=>{
  const different='A different robot answers over Wi-Fi at 192.168.43.1. Join this robot’s Wi-Fi, or plug its cable back in.';
  for(const [other,why] of [[{...INFO,passphrase:'password2'},different],[{...INFO,networkName:'5678-RC'},different],[{...INFO,helper:false},'No link at 192.168.43.1.'],
    // Its answer not read, or without a password to compare: nothing is claimed about which robot it is.
    [{...INFO,passphrase:null},''],[{...INFO,silent:true},'']]){
    const w=world({robots:{'192.168.43.1':other}});w.end=20000;await w.out.left();
    assert.deepEqual([w.opened,joins(w)],[[],[]]);assert.deepEqual(w.said,why?[LOOKING,why,'']:[LOOKING,''],JSON.stringify(other));
  }
  let w=world({robots:{'10.0.0.9':{...INFO,passphrase:'password2'}},all:['10.0.0.9']});w.end=20000;await w.out.left();
  assert.deepEqual(w.said,[LOOKING,''],'another saved robot at its own address is no reason');
  w=world({page:'connect'});w.end=20000;w.refuse={times:99,why:HELD};await w.out.left();
  const held=HELD+' Disconnect it there, and Torque connects by itself.';
  assert.deepEqual([w.opened,w.said,w.toasts],[[],[LOOKING,held,''],[LOOKING,held]],'not before 10 s: the helper refuses while the cable’s relay ends');
});
test('A hub that never said who it is: its station is closed after 3 s, so Drive connects as it does with nothing open',async()=>{
  let w=world();w.at={...w.at,serial:'HUB2'};w.owed=true;await w.out.left();
  assert.deepEqual([w.closed,w.now,w.said,w.log,w.toasts],[1,4000,[],[],['Open Drive. Restart owed.']],'another hub than the one that said who it is');
  w=world();w.at={...w.at,serial:'HUB2'};w.step=()=>{w.hubs=[{serial:'HUB2'}];};await w.out.left();assert.equal(w.closed,undefined,'a loose plug');
  w=world();w.at={...w.at,serial:'HUB2'};w.step=()=>{w.linked=true;};await w.out.left();assert.equal(w.closed,undefined,'linked again');
  w=world();w.at={...w.at,serial:'HUB2'};w.unsaved=true;w.step=()=>{if(w.now>20000)w.unsaved=false;};await w.out.left();
  assert.equal(w.closed,1);assert.ok(w.now>20000,'changes nobody saved are never closed');assert.equal(w.toasts.length,1);
});
test('Changes nobody saved hold the switch, both ways, until they are given up; a restart still owed goes along',async()=>{
  const on='Your configuration changes are not saved. Plug the cable back in to save them, or press Cancel in Configure Robot to carry on over Wi-Fi.';
  let w=world();w.unsaved=w.owed=true;w.step=()=>{if(w.now-1000>=30000)w.unsaved=false;};await w.out.left();
  assert.deepEqual(w.toasts,[on],'once');assert.ok(w.now-1000>=30000);assert.equal(w.opened.length,1);assert.equal(w.opened[0].owed,'Restart perhaps owed.');
  w=world();w.unsaved=true;w.step=()=>{if(w.now-1000>=30000)w.hubs=[{serial:'HUB1'}];};await w.out.left();assert.deepEqual([w.opened,joins(w)],[[],[]],'the cable came back: nothing was lost');
  // Begun as the Wi-Fi link came up: that link is let go, and it goes on waiting.
  w=world();w.joined=()=>{w.unsaved=w.links<2&&w.log.filter(l=>l.startsWith('robocol')).length===1;};w.end=20000;await w.out.left();assert.deepEqual([w.opened,w.links,w.toasts],[[],0,[on]]);
  w=world({page:'setup'});w.owed=true;await w.out.left();assert.equal(w.toasts.at(-1),'Connected over Wi-Fi. Open Drive. Restart perhaps owed.');
  w.hubs=[{serial:'HUB1'}];w.unsaved=true;w.toasts=[];await w.out.lost(3000);await w.out.lost(9000);
  assert.deepEqual([w.backs,w.toasts],[[],['Your configuration changes are not saved. Connect this computer to the robot’s Wi-Fi again to save them, or open Drive and press Cancel in Configure Robot to carry on over the cable.']]);
  w.unsaved=false;await w.out.lost(12000);assert.deepEqual(w.backs,['HUB1']);
});
test('A robot lost over Wi-Fi for 10 s is looked for at its other addresses, and only one known to be the same is opened',async()=>{
  const air=(o={})=>{const w=world({robots:{},...o});w.at={id:'wifi:10.0.0.10',host:'10.0.0.10'};return w;},HOME={kind:'wifi',id:'wifi:10.0.0.10'};
  let w=air({all:['10.0.0.10','10.0.0.12']});w.out.learn(HOME,INFO);w.robots['192.168.43.1']=INFO;
  await w.out.lost(9999);assert.deepEqual(w.log,[],'not yet');
  await Promise.all([w.out.lost(10001),w.out.lost(10001)]);assert.deepEqual(w.opened.map(o=>[o.host,o.carried,o.ended]),[['192.168.43.1','Connected over Wi-Fi.','']]);
  assert.deepEqual(w.log.filter(l=>l.startsWith('ping')).map(l=>l.split(' ')[1]),['192.168.43.1','192.168.49.1','10.0.0.12'],'never the one it is on, one look at a time');assert.equal(w.links,0);
  w=air({all:['10.0.0.12']});w.out.learn(HOME,INFO);w.robots={'10.0.0.12':INFO,'192.168.43.1':{...INFO,passphrase:'password2'}};await w.out.lost(12000);assert.equal(w.opened[0].host,'10.0.0.12','not the other robot');
  // Not known which robot it was: only said, and not said once it is gone again.
  for(const info of [null,{...INFO,passphrase:null}]){w=air();w.out.learn(HOME,INFO);w.out.learn(HOME,info);w.robots['192.168.43.1']=INFO;await w.out.lost(12000);
    assert.deepEqual([w.opened,joins(w),w.said],[[],[],['A robot answers at 192.168.43.1. If it is yours, press Close robot, then Connect over Wi-Fi.']]);
    w.robots={};await w.out.lost(14000);assert.equal(w.said.at(-1),'');}
  w=air();w.out.learn(HOME,INFO);w.robots['192.168.43.1']=INFO;w.unsaved=true;await w.out.lost(12000);await w.out.lost(14000);
  assert.deepEqual([w.opened,w.toasts],[[],['Your configuration changes are not saved. The robot answers at 192.168.43.1 now. To connect to it there, press Cancel in Configure Robot.']]);
  w.unsaved=false;w.refuse={times:1,why:'Another Driver Station is using Torque\'s Wi-Fi link on this robot.'};await w.out.lost(16000);
  assert.deepEqual([w.opened,w.said.at(-1)],[[],"Another Driver Station is using Torque's Wi-Fi link on this robot. Disconnect it there, and Torque connects by itself."]);
  await w.out.lost(18000);assert.equal(w.opened.length,1);
});
test('The cable coming back at any moment keeps the cable',async()=>{
  let w=world();w.step=()=>{w.hubs=[{serial:'HUB1'}];};await w.out.left();
  assert.deepEqual([w.opened,joins(w)],[[],[]],'before the switch');assert.equal(w.said.at(-1),'');
  w=world();w.joined=()=>{w.hubs=[{serial:'HUB1'}];};await w.out.left();assert.deepEqual([w.opened,w.links],[[],0],'as the Wi-Fi link comes up');
  w=world();w.joined=()=>{w.linked=true;};await w.out.left();assert.deepEqual([w.opened,w.links],[[],0],'the cable’s Driver Station is linked again');
  w=world({hubs:[{serial:'HUB1'}]});await w.out.left();assert.deepEqual([w.said,w.log],[[''],[]],'another hub was unplugged');
});
test('Closing the robot meanwhile ends it, a helper that still refuses is asked again, and a robot that can’t be saved is said',async()=>{
  let w=world();w.step=()=>{w.at=null;};await w.out.left();assert.deepEqual([w.opened,joins(w)],[[],[]]);
  w=world();w.refuse={times:2,why:HELD};await w.out.left();assert.equal(joins(w).length,3);assert.equal(w.opened.length,1);
  w=world();w.at={id:'wifi:10.0.0.5',host:'10.0.0.5'};await w.out.left();assert.deepEqual(w.log,[],'Drive already on Wi-Fi');
  w=world();w.full=true;await w.out.left();assert.deepEqual(w.toasts,['There is no room to save this robot.']);
});
test('The carried station that lost its Wi-Fi gives way to its own cable, once the robot has stopped its op mode',async()=>{
  const w=world();await w.out.lost(9000);assert.deepEqual(w.backs,[],'nothing was carried');
  await w.out.left();w.hubs=[{serial:'HUB1'}];
  w.linked=true;await w.out.lost(9000);assert.deepEqual(w.backs,[],'it stays while Wi-Fi works');
  w.linked=false;await w.out.lost(2999);assert.deepEqual(w.backs,[],'the robot may still be running its op mode');
  w.hubs=[{serial:'HUB2'}];await w.out.lost(9000);assert.deepEqual(w.backs,[],'another hub’s cable is not it');
  w.hubs=[{serial:'HUB1'}];const at=w.at;w.at={id:'wifi:10.0.0.5'};await w.out.lost(9000);assert.deepEqual(w.backs,[],'another robot was opened');
  w.at=at;await Promise.all([w.out.lost(3000),w.out.lost(3000)]);await w.out.lost(9000);assert.deepEqual(w.backs,['HUB1'],'once');
});
test('Another robot at the address every Control Hub shares never gives way to the cable of the one carried there before',async()=>{
  const AT={kind:'wifi',id:'wifi:192.168.43.1'},B={...INFO,networkName:'5678-RC',passphrase:'password2'};
  for(const [what,then,backs] of [['the same robot, heard again',w=>w.out.learn(AT,INFO),['HUB1']],['one that did not say who it is',w=>w.out.learn(AT,null),['HUB1']],
    ['another one answers the same station',w=>w.out.learn(AT,B),[]],['closed, and another opened before it said its name',w=>w.out.forget(),[]]]){
    const w=world();await w.out.left();assert.equal(w.at.id,AT.id);then(w);w.robots={};w.hubs=[{serial:'HUB1'}];await w.out.lost(3100);assert.deepEqual(w.backs,backs,what);
  }
});
test('A cable that can’t take over yet is tried again, and why is said once a loss',async()=>{
  const w=world();await w.out.left();w.hubs=[{serial:'HUB1'}];
  w.fail={times:2,why:'The hub is not up yet.'};await w.out.lost(9000);await w.out.lost(11000);assert.deepEqual(w.toasts,['The hub is not up yet.']);
  w.fail={times:1,why:'The hub is not up yet.'};await w.out.lost(250);await w.out.lost(9000);assert.equal(w.toasts.length,2,'a later loss says it again');
  w.fail={times:1,why:'The hub is not up yet.'};await w.out.lost(5000);assert.equal(w.toasts.length,3,'also one first heard of after 3 s');
  w.fail={times:1};await w.out.lost(9000);await w.out.lost(9000);await w.out.lost(9000);
  assert.equal(w.backs.length,6,'a try that opened nothing is made again, and none after the switch');assert.equal(w.at.host,'usb');
});
