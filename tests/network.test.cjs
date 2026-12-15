'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {Network,WifiScanHelper,mergeNetworks,splitEscaped}=require('../src/network.cjs');const {PassThrough}=require('node:stream');const {EventEmitter}=require('node:events');
// A Windows scan helper that cannot start (powershell.exe missing), so a scan takes the one-off wifi-scan.ps1 path.
const noSpawn=()=>{throw Error('spawn powershell.exe ENOENT');};
// A stand-in for the kept-alive PowerShell: answer(line) gets each line Torque writes and returns the helper's reply lines.
function fakeHelper(answer,{ready=true}={}){
  const spawned=[];const spawner=(file,args,options)=>{const child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.kill=()=>{child.killed=true;setImmediate(()=>child.emit('exit',null));};
    spawned.push({file,args,options,child});if(ready)setImmediate(()=>child.stdout.write('ready\r\n'));
    let text='';child.stdin.on('data',d=>{text+=d;let at;while((at=text.indexOf('\n'))>=0){const line=text.slice(0,at);text=text.slice(at+1);for(const out of answer(line,child)||[])child.stdout.write(out+'\r\n');}});return child;};
  return {spawner,spawned};
}
test('NetworkManager escaped SSIDs containing colons and backslashes parse correctly',()=>{assert.deepEqual(splitEscaped('*:Robot\\: Deck:90:WPA2'),['*','Robot: Deck','90','WPA2']);assert.deepEqual(splitEscaped('x:Robot\\\\WiFi:y'),['x','Robot\\WiFi','y']);});
test('SteamOS status reads the active SSID rather than assuming the connection label',async()=>{
  const runner=async(_file,args)=>({stdout:args.includes('DEVICE,TYPE,STATE,CONNECTION')?'wlan0:wifi:connected:Friendly label':args.includes('GENERAL.CON-UUID')?'saved-id':'Robot: WiFi'});const n=new Network({platform:'linux',runner});assert.equal((await n.status()).ssid,'Robot: WiFi');
});
test('a saved SteamOS network opens without asking for a password again',async()=>{
  let connected=false;const calls=[];const runner=async(_f,args)=>{calls.push(args);const s=args.join(' ');if(s.includes('DEVICE,TYPE'))return {stdout:`wlan0:wifi:${connected?'connected':'disconnected'}:--`};if(s.includes('GENERAL.CON-UUID'))return {stdout:'id-1'};if(s.includes('UUID,TYPE,NAME'))return {stdout:'id-1:wifi:Custom label'};if(s.includes('802-11-wireless.ssid'))return {stdout:'Robot'};if(s.includes('connection up'))connected=true;return {stdout:''};};
  const n=new Network({platform:'linux',runner});assert.equal((await n.join('Robot')).ssid,'Robot');assert.ok(calls.some(a=>a.includes('up')));assert.ok(!calls.some(a=>a.includes('add')));
});
test('Linux joins an open network through NetworkManager and hands credentials to the system',async()=>{
  for(const security of ['','WPA2','802.1X']){
    const calls=[];let up=false;
    const n=new Network({platform:'linux',runner:async(_file,args)=>{calls.push(args);const cmd=args.join(' ');
      if(cmd.includes('DEVICE,TYPE'))return {stdout:`wlan0:wifi:${up?'connected':'disconnected'}:--`};
      if(cmd.includes('IN-USE,SSID'))return {stdout:':Robot:90:'+security};
      if(cmd.includes('GENERAL.CON-UUID'))return {stdout:'u1'};
      if(cmd.includes('802-11-wireless.ssid'))return {stdout:'Robot'};
      if(cmd.includes('device wifi connect'))up=true;return {stdout:''};}});
    if(security)await assert.rejects(n.join('Robot'),e=>e.code==='SYSTEM_WIFI');
    else assert.equal((await n.join('Robot')).ssid,'Robot');
    assert.equal(calls.some(a=>a.includes('connect')),!security);
    assert.ok(!calls.some(a=>a.includes('add')||a.includes('passwd-file')));
  }
});
test('Windows scan lists SSIDs once and keeps strongest access point',async()=>{const n=new Network({platform:'win32',spawner:noSpawn,runner:async()=>({stdout:'SSID 1 : Robot\n    Signal : 95%\n    Authentication : WPA2-Personal\nSSID 2 : Robot\n    Signal : 40%\nSSID 3 : Home\n    Signal : 60%'})});assert.deepEqual((await n.scan()).map(r=>r.ssid),['Robot','Home']);});
test('Windows hands a network without a native profile to the system',async()=>{
  const calls=[];const n=new Network({platform:'win32',runner:async(_file,args)=>{calls.push(args);return {stdout:args.includes('interfaces')?'    Name : Wi-Fi':''};}});
  await assert.rejects(n.join('OpenRobot'),e=>e.code==='SYSTEM_WIFI');assert.ok(!calls.some(a=>a.includes('connect')||a.includes('add')));
});
test('Windows uses the interface state when an SSID is redacted, blank or stale',async()=>{
  const n=new Network({platform:'win32'});let reported='';
  n.run=async()=>`    Name : Wi-Fi\r\n    State : connected\r\n    SSID : ${reported}\r\n    BSSID : 00:11:22:33:44:55\r\n    Signal : 82%\r\n`;
  for(const name of ['','<redacted>']){reported=name;const s=await n.status();assert.equal(s.connected,true);assert.equal(s.ssid,'');assert.equal(s.nameHidden,true);assert.equal(s.bars,4);}
  n.run=async()=>`    Name : Wi-Fi\n    State : disconnected\n    SSID : Old name\n\n    Name : Wi-Fi 2\n    State : connected\n    SSID : Robot\n`;
  assert.equal((await n.status()).device,'Wi-Fi 2');assert.equal((await n.status()).ssid,'Robot');
});
test('Windows asks for a fresh Wi-Fi scan so networks other than the connected one appear',async()=>{
  let netsh=0,rescans=0;const lists=['SSID 1 : Home\n    Signal : 99%','SSID 1 : Home\n    Signal : 99%\nSSID 2 : 1234-RC\n    Signal : 70%\n    Authentication : WPA2-Personal'];
  const n=new Network({platform:'win32',spawner:noSpawn,sleep:async()=>{},runner:async(file,args)=>{if(file==='powershell.exe'){assert.ok(args.at(-1).endsWith('wifi-scan.ps1'));rescans++;return {stdout:'1'};}netsh++;return {stdout:lists[Math.min(netsh-1,1)]};}});
  assert.deepEqual((await n.scan()).map(r=>r.ssid),['Home','1234-RC']);assert.equal(rescans,1);
});
test('Windows location privacy blocks are explained instead of showing an empty list',async()=>{
  const n=new Network({platform:'win32',spawner:noSpawn,sleep:async()=>{},runner:async file=>({stdout:file==='powershell.exe'?'0':'Network shell commands need location permission to access WLAN information.'})});
  await assert.rejects(n.scan(),/Location/);
});
test('hotspot context reads Wi-Fi gateway and prefix without external internet probes on SteamOS',async()=>{const calls=[],n=new Network({platform:'linux',runner:async(file,args)=>{calls.push([file,args]);const s=args.join(' ');return {stdout:s.includes('DEVICE,TYPE')?'wlan0:wifi:connected:Robot':s.includes('GENERAL.CON-UUID')?'id':s.includes('802-11-wireless.ssid')?'Robot':s.includes('IP4.GATEWAY')?'10.42.3.1':s.includes('IP4.ADDRESS')?'10.42.3.2/24':s.includes('IP4-CONNECTIVITY')?'3 (limited)':''};}});const c=await n.context();assert.equal(c.gateway,'10.42.3.1');assert.equal(c.prefix,24);assert.equal(c.internet,'limited');assert.ok(calls.every(([f])=>f==='nmcli'));});
test('Windows hotspot context queries only the connected Wi-Fi adapter',async()=>{const n=new Network({platform:'win32',runner:async(file,args)=>{if(file==='netsh')return {stdout:'    Name : Wi-Fi\n    SSID : Robot'};assert.deepEqual(args.slice(-2),['-Device','Wi-Fi']);return {stdout:JSON.stringify({address:'192.168.4.2',gateway:'192.168.4.1',prefix:24,internet:'limited'})};}});assert.equal((await n.context()).device,'Wi-Fi');assert.equal((await n.context()).gateway,'192.168.4.1');});
test('Apple Silicon hotspot context uses the Wi-Fi DHCP router and reports unknown internet honestly',async()=>{const n=new Network({platform:'darwin',runner:async(file,args)=>({stdout:args.includes('-listallhardwareports')?'Hardware Port: Wi-Fi\nDevice: en0':args.includes('-getairportnetwork')?'Current Wi-Fi Network: Robot':args.includes('getifaddr')?'192.168.4.2':args.includes('router')?'192.168.4.1':args.includes('subnet_mask')?'255.255.255.0':''})});const c=await n.context();assert.equal(c.prefix,24);assert.equal(c.gateway,'192.168.4.1');assert.equal(c.internet,'unknown');});

test('macOS uses reported SSIDs only and keeps robot subnet routing separate from identity',async()=>{
  const mac=(reported,ip,here,linked='active')=>new Network({platform:'darwin',interfaces:()=>({en0:[{family:'IPv4',internal:false,address:ip}]}),runner:async(f,a)=>({stdout:
    a[0]==='-listallhardwareports'?'Hardware Port: Wi-Fi\nDevice: en0\n':f==='/usr/bin/osascript'?JSON.stringify(here):f==='/sbin/ifconfig'?'status: '+linked:reported})});
  const hidden='You are not associated with an AirPort network.';
  const actual=await mac(hidden,'192.168.43.5',{rssi:-52,channel:40,name:'Home'}).status();
  assert.equal(actual.ssid,'Home');assert.equal(actual.bars,4);assert.equal(actual.nameHidden,undefined);
  const unknown=await mac(hidden,'192.168.43.5',{rssi:-78,channel:11,name:''}).status();
  assert.equal(unknown.ssid,'');assert.equal(unknown.nameHidden,true);assert.equal(unknown.robotHost,'192.168.43.1');
  const off=await mac(hidden,'192.168.43.5',{},'inactive').status();
  assert.equal(off.connected,false);assert.equal(off.robotHost,undefined,'an old address is not a Wi-Fi association');
  const win=new Network({platform:'win32',runner:async()=>({stdout:'    Name : Wi-Fi\n    SSID : Home\n    Signal : 62%'})});
  assert.equal((await win.status()).bars,3);
});
// macOS 14.4 and later hide the network's name from every command unless the app asking may use Location Services. The Torque
// Wi-Fi app (src/mac-wifi) may, once the user allows it; it is started through open and writes what it saw to the file it is given.
test('macOS names the network through the Torque Wi-Fi app, and says why when it cannot',async()=>{
  const fs=require('node:fs');
  const mac=helper=>{const calls=[];const net=new Network({platform:'darwin',macHelper:'/Apps/TorqueWiFi.app',interfaces:()=>({en0:[{family:'IPv4',internal:false,address:'192.168.1.20'}]}),runner:async(f,a,o)=>{calls.push({f,a,timeout:o.timeout});
    if(f==='/usr/bin/open'){if(helper)fs.writeFileSync(a.at(-1),JSON.stringify(helper));return {stdout:''};}
    return {stdout:a[0]==='-listallhardwareports'?'Hardware Port: Wi-Fi\nDevice: en0\n':a[0]==='-getairportnetwork'?'You are not associated with an AirPort network.':f==='/usr/bin/osascript'?'{"rssi":-60,"channel":6,"name":""}':f==='/usr/sbin/ipconfig'?'  LinkStatusActive : TRUE\n  SSID : <redacted>':''};}});return {net,calls};};
  const allowed=mac({location:'allowed',ssid:'Home',rssi:-50,channel:36,device:'en0'}),named=await allowed.net.status();
  assert.equal(named.ssid,'Home');assert.equal(named.connected,true);assert.equal(named.bars,4);assert.equal(named.nameHidden,undefined);assert.equal(named.location,undefined);
  const open=allowed.calls.find(c=>c.f==='/usr/bin/open');assert.deepEqual(open.a.slice(0,5),['-W','-g','-n','/Apps/TorqueWiFi.app','--args']);assert.ok(!open.a.includes('--ask'),'a status read never asks');
  assert.ok(!allowed.calls.some(c=>c.f==='/usr/bin/osascript'||c.a[0]==='-getairportnetwork'),'nothing else is asked once the app has named it');
  assert.ok(!fs.existsSync(open.a.at(-1)),'its file is removed');
  for(const location of ['ask','denied','off']){const hidden=await mac({location,rssi:-50,channel:36,device:'en0'}).net.status();
    assert.equal(hidden.nameHidden,true);assert.equal(hidden.ssid,'');assert.equal(hidden.location,location,'the reason the name is hidden');assert.equal(hidden.bars,3,'the signal from the system');}
  const gone=await mac(null).net.status();assert.equal(gone.nameHidden,true);assert.equal(gone.location,undefined,'an app that says nothing gives no reason');
  const other=await mac({location:'allowed',ssid:'Elsewhere',device:'en1'}).net.status();assert.equal(other.ssid,'','another Wi-Fi device’s network is not this one’s');
  const ask=mac({location:'allowed',ssid:'Home',device:'en0'});assert.equal((await ask.net.macWifi({ask:true})).location,'allowed');
  const asked=ask.calls.find(c=>c.f==='/usr/bin/open');assert.ok(asked.a.includes('--ask'));assert.ok(asked.timeout>=120000,'the user has time to answer');
  assert.equal(await new Network({platform:'darwin',runner:async()=>({stdout:''})}).macWifi(),null,'a test runner never starts the real app');
  // A read that leaves the name out keeps the one just seen while this computer's address holds; a new address is a new network.
  let said={location:'allowed',ssid:'Home',device:'en0'},ip='192.168.1.20';
  const steady=new Network({platform:'darwin',macHelper:'/Apps/TorqueWiFi.app',interfaces:()=>({en0:[{family:'IPv4',internal:false,address:ip}]}),runner:async(f,a)=>{
    if(f==='/usr/bin/open'){fs.writeFileSync(a.at(-1),JSON.stringify(said));return {stdout:''};}
    return {stdout:a[0]==='-listallhardwareports'?'Hardware Port: Wi-Fi\nDevice: en0\n':f==='/usr/bin/osascript'?'{"rssi":-60,"channel":6,"name":""}':f==='/usr/sbin/ipconfig'?'  LinkStatusActive : TRUE':''};}});
  assert.equal((await steady.status()).ssid,'Home');
  said={location:'allowed',device:'en0'};const kept=await steady.status();assert.equal(kept.ssid,'Home');assert.equal(kept.nameHidden,undefined);
  ip='10.0.0.7';const moved=await steady.status();assert.equal(moved.ssid,'');assert.equal(moved.nameHidden,true,'another address is not the network named before');
});
test('macOS reports the Wi-Fi link when the SSID command fails and no signal is published',async()=>{
  let link='TRUE';
  const n=new Network({platform:'darwin',interfaces:()=>({}),runner:async(file,args)=>{
    if(args.includes('-listallhardwareports'))return {stdout:'Hardware Port: Wi-Fi\nDevice: en0'};
    if(file==='/usr/sbin/ipconfig'){assert.deepEqual(args,['getsummary','en0']);return {stdout:'  LinkStatusActive : '+link+'\n  SSID : <redacted>'};}
    throw Error('Unavailable');
  }});
  const on=await n.status();assert.equal(on.connected,true);assert.equal(on.nameHidden,true);
  link='FALSE';assert.equal((await n.status()).connected,false);
});
test('the cached list comes from the system without a scan on each platform',async()=>{
  const calls=[];const mac=new Network({platform:'darwin',runner:async(file,args,o)=>{calls.push({file,args,timeout:o.timeout});return {stdout:JSON.stringify([{ssid:'Home',signal:-40,security:'Secured'},{ssid:'Home',signal:-70,security:'Secured'},{ssid:'Robot',signal:-60,security:''}])};}});
  assert.deepEqual((await mac.scan({cached:true})).map(n=>[n.ssid,n.signal]),[['Home',-40],['Robot',-60]]);
  assert.equal(calls[0].file,'/usr/bin/osascript');assert.match(calls[0].args.at(-1),/cachedScanResults/);assert.doesNotMatch(calls[0].args.at(-1),/scanForNetworks/);assert.ok(calls[0].timeout<=3000);
  const win=new Network({platform:'win32',spawner:()=>assert.fail('the cached list must not start a scan'),runner:async(file,args)=>{assert.equal(file,'netsh');assert.deepEqual(args,['wlan','show','networks','mode=bssid']);return {stdout:'SSID 1 : Home\n    Signal : 90%\nSSID 2 : 1234-RC\n    Signal : 60%'};}});
  assert.deepEqual((await win.scan({cached:true})).map(n=>n.ssid),['Home','1234-RC']);
  const linux=new Network({platform:'linux',runner:async(file,args,o)=>{assert.equal(file,'nmcli');assert.equal(args.at(-1),'no');assert.ok(o.timeout<=3000);return {stdout:'*:Home:90:WPA2\n:Robot\\: 1:70:WPA2'};}});
  assert.deepEqual((await linux.scan({cached:true})).map(n=>[n.ssid,n.active]),[['Home',true],['Robot: 1',false]]);
});
test('a fresh scan already running is shared, never started twice',async()=>{
  let scans=0,finish;const n=new Network({platform:'darwin',runner:async()=>{scans++;await new Promise(r=>finish=r);return {stdout:'[{"ssid":"Home","signal":-40}]'};}});
  const a=n.scan(),b=n.scan();await new Promise(r=>setImmediate(r));finish();assert.equal(await a,await b);assert.equal(scans,1);
  const c=n.scan();await new Promise(r=>setImmediate(r));finish();await c;assert.equal(scans,2,'a later scan runs again');
});
test('a new scan keeps the rows where they were: connected first, then by bars, a small change in signal moves nothing',()=>{
  let list=mergeNetworks([],[{ssid:'A',signal:-60},{ssid:'B',signal:-58},{ssid:'Home',signal:-70},{ssid:'Far',signal:-85}],{connected:'Home'});
  assert.deepEqual(list.map(n=>n.ssid),['Home','B','A','Far']);assert.equal(list[0].active,true);assert.equal(list[1].active,false);
  // A and B swap signal by a few dBm within the same bars: no row moves.
  list=mergeNetworks(list,[{ssid:'A',signal:-57},{ssid:'B',signal:-62},{ssid:'Home',signal:-71},{ssid:'Far',signal:-84}],{connected:'Home'});assert.deepEqual(list.map(n=>n.ssid),['Home','B','A','Far']);
  // Far comes much closer (more bars): it moves up. A new network goes in by its bars, after the rows already there with the same bars.
  list=mergeNetworks(list,[{ssid:'A',signal:-57},{ssid:'B',signal:-62},{ssid:'Home',signal:-71},{ssid:'Far',signal:-45},{ssid:'New',signal:-56}],{connected:'Home'});assert.deepEqual(list.map(n=>n.ssid),['Home','Far','B','A','New']);
  // The fresh scan decides what is listed: a network it did not see is gone; the connected one stays even when the scan missed it.
  list=mergeNetworks(list,[{ssid:'A',signal:-57}],{connected:'Home'});assert.deepEqual(list.map(n=>n.ssid),['Home','A']);
  // Percent (Windows, Linux) works the same way.
  assert.deepEqual(mergeNetworks([{ssid:'Y'},{ssid:'X'}],[{ssid:'X',signal:80},{ssid:'Y',signal:76}]).map(n=>n.ssid),['Y','X']);
  assert.deepEqual(mergeNetworks([],[]),[]);
  // A reading taken while the scan runs adds and updates rows but takes none away.
  const during=mergeNetworks([{ssid:'Home',signal:-30},{ssid:'Lab',signal:-60}],[{ssid:'Home',signal:-31},{ssid:'Shop',signal:-80}],{connected:'Home',partial:true});
  assert.deepEqual(during.map(n=>[n.ssid,n.signal]),[['Home',-31],['Lab',-60],['Shop',-80]]);
});
test('Windows keeps one scan helper running: one PowerShell, the type compiled once, each reading of netsh passed on',async()=>{
  const {spawner,spawned}=fakeHelper(line=>{const m=line.match(/^scan (\d+)$/);return m?[`${m[1]} 1`]:[];});let reads=0;const progress=[];
  const lists=['SSID 1 : Home\n    Signal : 99%','SSID 1 : Home\n    Signal : 99%\nSSID 2 : 1234-RC\n    Signal : 70%','SSID 1 : Home\n    Signal : 99%\nSSID 2 : 1234-RC\n    Signal : 70%\nSSID 3 : Lab\n    Signal : 40%'];
  const n=new Network({platform:'win32',spawner,sleep:async()=>{},runner:async file=>{assert.equal(file,'netsh','no one-off PowerShell while the helper works');return {stdout:lists[Math.min(reads++,2)]};}});
  assert.deepEqual((await n.scan({onProgress:l=>progress.push(l.map(r=>r.ssid))})).map(r=>r.ssid),['Home','1234-RC','Lab']);
  assert.deepEqual(progress[0],['Home']);assert.deepEqual(progress[1],['Home','1234-RC']);
  await n.scan();assert.equal(spawned.length,1,'the second scan reuses the helper');
  assert.equal(spawned[0].file,'powershell.exe');assert.ok(spawned[0].args.includes('-Serve'));assert.ok(spawned[0].args.some(a=>a.endsWith('wifi-scan.ps1')));assert.equal(spawned[0].options.windowsHide,true);
  n.stop();assert.equal(spawned[0].child.killed,true,'the helper ends when the app quits');
});
test('the scan helper ignores a late answer, and a helper that dies or cannot start falls back to the one-off script',async()=>{
  // A late answer to an earlier request is not taken as the answer to this one.
  const h=new WifiScanHelper(fakeHelper(line=>line==='scan 1'?['7 1','1 2']:[]).spawner);assert.equal(await h.scan(),2);h.stop();
  // The helper exits: this scan runs wifi-scan.ps1 on its own.
  let oneOff=0;const dies=fakeHelper((_l,child)=>{setImmediate(()=>child.emit('exit',1));return [];});
  const n=new Network({platform:'win32',spawner:dies.spawner,sleep:async()=>{},runner:async(file,args)=>{if(file==='powershell.exe'){assert.ok(!args.includes('-Serve'));oneOff++;return {stdout:'1'};}return {stdout:'SSID 1 : Home\n    Signal : 99%'};}});
  assert.deepEqual((await n.scan()).map(r=>r.ssid),['Home']);assert.equal(oneOff,1);
  // After two failures the helper is no longer started.
  await n.scan();assert.equal(oneOff,2);await n.scan();assert.equal(oneOff,3);assert.equal(dies.spawned.length,2);
  // PowerShell missing altogether.
  const missing=new Network({platform:'win32',spawner:noSpawn,sleep:async()=>{},runner:async file=>({stdout:file==='powershell.exe'?'1':'SSID 1 : Home'})});assert.deepEqual((await missing.scan()).map(r=>r.ssid),['Home']);
});
test('a scan helper that stops answering is ended after its time limit',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const fake=fakeHelper(()=>[]);const h=new WifiScanHelper(fake.spawner);
  const pending=assert.rejects(h.scan(),/did not answer/);t.mock.timers.tick(20000);await pending;assert.equal(fake.spawned[0].child.killed,true);
});
test('a macOS scan passes on the system list as it fills, until the scan itself answers',async()=>{
  let finish;const progress=[];const n=new Network({platform:'darwin',sleep:()=>new Promise(r=>setImmediate(r)),runner:async(_f,args)=>{if(/cachedScanResults/.test(args.at(-1)))return {stdout:'[{"ssid":"Home","signal":-40}]'};await new Promise(r=>finish=r);return {stdout:'[{"ssid":"Home","signal":-40},{"ssid":"Lab","signal":-70}]'};}});
  const scan=n.scan({onProgress:l=>progress.push(l.length)});for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));
  assert.ok(progress.length>=1&&progress.every(c=>c===1));finish();assert.equal((await scan).length,2);const seen=progress.length;
  for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));assert.equal(progress.length,seen,'nothing is passed on after the scan answers');
});

test('saved networks are read by name on each platform, with names that hold spaces and colons',async()=>{
  const mac=new Network({platform:'darwin',runner:async(_f,a)=>({stdout:a[0]==='-listallhardwareports'?'Hardware Port: Wi-Fi\nDevice: en1\n':(assert.deepEqual(a,['-listpreferredwirelessnetworks','en1']),'Preferred networks on en1:\n\tHome Wi-Fi\n\tFTC: 1234\n\n')})});
  assert.deepEqual(await mac.saved(),['Home Wi-Fi','FTC: 1234']);
  const win=new Network({platform:'win32',runner:async(_f,a)=>({stdout:a.includes('profiles')?'Profiles on interface Wi-Fi:\n\n    All User Profile     : Home Wi-Fi\n    User Profile         : Robot: 2\n':a.includes('name=Robot: 2')?'    SSID name              : "FTC-Robot"':'    SSID name              : "Home Wi-Fi"'})});
  assert.deepEqual(await win.saved(),['Home Wi-Fi','FTC-Robot']);
  const lin=new Network({platform:'linux',runner:async(_f,a)=>({stdout:a.includes('UUID,TYPE,NAME')?'u1:802-11-wireless:Friendly\\: label\nu2:ethernet:Wired\nu3:wifi:Deck Robot X':a.includes('u1')?'Robot\\: One':'X'})});
  assert.deepEqual(await lin.saved(),['Robot: One','X']);
  assert.deepEqual(await new Network({platform:'darwin',runner:async()=>{throw Error('no');}}).saved(),[],'a system that cannot say gives none');
});
test('saved names are kept for a while rather than read on every call',async()=>{
  let n=0;const net=new Network({platform:'darwin',runner:async(_f,a)=>{n++;return {stdout:a[0]==='-listallhardwareports'?'Hardware Port: Wi-Fi\nDevice: en0\n':'Preferred networks on en0:\n\tHome'};}});
  await net.saved();const first=n;await net.saved();assert.equal(n,first);
});
test('macOS checks the actual network after joining a saved profile or an open network',async()=>{
  const mk=(saved,open,result,redacted=false)=>{
    const calls=[];let joined=false;const net=new Network({platform:'darwin',sleep:async()=>{},interfaces:()=>({}),runner:async(f,a)=>{calls.push(a);
      if(a[0]==='-listallhardwareports')return {stdout:'Hardware Port: Wi-Fi\nDevice: en0'};
      if(a[0]==='-listpreferredwirelessnetworks')return {stdout:'Preferred networks on en0:\n'+(saved?'\tRobot':'')};
      if(a[0]==='-getairportnetwork')return {stdout:joined&&!redacted?'Current Wi-Fi Network: Robot':'Not associated'};
      if(a[0]==='-setairportnetwork'){joined=true;return {stdout:result};}
      if(a.includes('JavaScript')&&a.some(s=>s.includes('cachedScanResults')))return {stdout:JSON.stringify([{ssid:'Robot',signal:-50,security:open?'':'Secured'}])};
      if(f==='/usr/bin/osascript')return {stdout:JSON.stringify({channel:joined?36:0,rssi:joined?-40:0,name:''})};
      return {stdout:'status: inactive'};}});
    return {net,calls};};
  for(const saved of [false,true]){const {net,calls}=mk(saved,!saved,'');assert.equal((await net.join('Robot')).ssid,'Robot');assert.deepEqual(calls.find(a=>a.includes('-setairportnetwork')),['-setairportnetwork','en0','Robot']);}
  const unknown=mk(false,false,'');await assert.rejects(unknown.net.join('Robot'),e=>e.code==='SYSTEM_WIFI');assert.ok(!unknown.calls.some(a=>a.includes('-setairportnetwork')));
  // The name stays hidden and the computer never gets an address on the network: not joined.
  const redacted=mk(true,false,'',true);await assert.rejects(redacted.net.join('Robot'),e=>e.code==='SYSTEM_WIFI');assert.equal((await redacted.net.status()).ssid,'');
  await assert.rejects(mk(true,false,'Failed to join network Robot.').net.join('Robot'),e=>e.code==='SYSTEM_WIFI');
  await assert.rejects(mk(true,false,'Could not find network Robot.').net.join('Robot'),e=>e.code==='JOIN_FAILED');
});
// A Mac whose system keeps network names to itself (no Location access): Wi-Fi linked, the name <redacted>, the address from ip.
const hiddenMac=({ip,robotName,onJoin=()=>{}})=>new Network({platform:'darwin',sleep:async()=>{},robotName,interfaces:()=>({en0:ip()?[{family:'IPv4',internal:false,address:ip()}]:[]}),runner:async(f,a)=>{
  if(a[0]==='-listallhardwareports')return {stdout:'Hardware Port: Wi-Fi\nDevice: en0'};
  if(a[0]==='-listpreferredwirelessnetworks')return {stdout:'Preferred networks on en0:\n\tRobot\n\tHome'};
  if(a[0]==='-getairportnetwork')return {stdout:'You are not associated with an AirPort network.'};
  if(a[0]==='-setairportnetwork'){onJoin(a[2]);return {stdout:''};}
  if(f==='/usr/bin/osascript')return {stdout:JSON.stringify({channel:36,rssi:-40,name:''})};
  if(f==='/usr/sbin/ipconfig')return {stdout:'  LinkStatusActive : TRUE\n  SSID : <redacted>'};
  return {stdout:''};}});
test('a Mac that hides network names counts a join once the link is up on a new address, and keeps the name while that address holds',async()=>{
  let ip='192.168.1.20',joined=false;
  const net=hiddenMac({ip:()=>ip,onJoin:()=>{joined=true;ip='';}});net.sleep=async()=>{if(joined)ip='192.168.43.5';};
  assert.equal((await net.status()).nameHidden,true);
  const result=await net.join('Robot');assert.equal(result.ssid,'Robot');assert.equal(result.nameHidden,undefined);assert.equal(result.robotHost,'192.168.43.1');
  const after=await net.status();assert.equal(after.ssid,'Robot');assert.equal(after.nameHidden,undefined);
  assert.equal((await net.join('Robot')).ssid,'Robot','already there: nothing to do');
  ip='192.168.43.9';const moved=await net.status();assert.equal(moved.ssid,'');assert.equal(moved.nameHidden,true,'another address is not known to be that network');
  ip='192.168.43.5';assert.equal((await net.status()).ssid,'','and the name, once let go, is not taken back');
  // Already on a network with the same address: networksetup has joined when it returns, so the link up for 2 s is enough.
  let polls=0;const same=hiddenMac({ip:()=>'192.168.1.20'});same.sleep=async()=>{polls++;};
  assert.equal((await same.join('Home')).ssid,'Home');assert.ok(polls>=4);
});
test('Windows that hides network names counts a join once the link has dropped and come back, never on the old link alone',async()=>{
  const mk=(states)=>{let i=-1,asked=false;const n=new Network({platform:'win32',sleep:async()=>{if(asked)i=Math.min(i+1,states.length-1);},interfaces:()=>({'Wi-Fi':[{family:'IPv4',internal:false,address:'192.168.43.5'}]}),runner:async(_f,a)=>{const s=a.join(' ');
    if(s==='wlan show profiles')return {stdout:'    All User Profile     : Robot'};if(s.startsWith('wlan show profile'))return {stdout:'    SSID name              : "Robot"'};
    if(a[1]==='connect'){asked=true;return {stdout:'Connection request was completed successfully.'};}
    return {stdout:`    Name : Wi-Fi\n    State : ${i<0?'connected':states[i]}\n    SSID : \n    Signal : 80%`};}});return n;};
  assert.equal((await mk(['disconnected','connected']).join('Robot')).ssid,'Robot');
  await assert.rejects(mk(['connected']).join('Robot'),e=>e.code==='SYSTEM_WIFI');
});
test('a robot network whose name the system hides is named by its robot, asked once and kept while the robot is quiet',async t=>{
  t.mock.timers.enable({apis:['Date'],now:1000});
  let asked=0,answer='1234-RC';const net=hiddenMac({ip:()=>'192.168.43.5',robotName:async host=>{asked++;assert.equal(host,'192.168.43.1');if(!answer)throw Error('no answer');return answer;}});
  const s=await net.status();assert.equal(s.ssid,'1234-RC');assert.equal(s.nameHidden,undefined);assert.equal(s.robotHost,'192.168.43.1');
  await net.status();assert.equal(asked,1,'not asked on every look');
  answer='';t.mock.timers.tick(31000);assert.equal((await net.status()).ssid,'1234-RC');await new Promise(r=>setImmediate(r));
  assert.equal(asked,2,'asked again after 30 s');assert.equal((await net.status()).ssid,'1234-RC','a robot that stops answering keeps its name');
  const quiet=hiddenMac({ip:()=>'192.168.43.5',robotName:async()=>''});const q=await quiet.status();assert.equal(q.ssid,'');assert.equal(q.nameHidden,true);
  const home=hiddenMac({ip:()=>'192.168.1.20',robotName:async()=>assert.fail('only a robot network is asked')});assert.equal((await home.status()).nameHidden,true);
});
test('Windows joins a saved profile by its own name with no password',async()=>{
  const calls=[];let connected=false;const n=new Network({platform:'win32',runner:async(_f,a)=>{calls.push(a);const s=a.join(' ');
    if(s==='wlan show profiles')return {stdout:'    All User Profile     : Robot profile'};if(s.startsWith('wlan show profile'))return {stdout:'    SSID name              : "Robot"'};
    if(s.includes('show networks'))return {stdout:'SSID 1 : Robot\n    Authentication : WPA2-Personal'};if(a[1]==='connect'){connected=true;return {stdout:'Connection request was completed successfully.'};}
    return {stdout:connected?'    Name : Wi-Fi\n    SSID : Robot':'    Name : Wi-Fi'};}});
  assert.equal((await n.join('Robot')).ssid,'Robot');assert.deepEqual(calls.find(a=>a[1]==='connect'),['wlan','connect','name=Robot profile','ssid=Robot','interface=Wi-Fi']);assert.ok(!calls.some(a=>a[1]==='add'));
  const other=new Network({platform:'win32',runner:async(_f,a)=>({stdout:a.join(' ').includes('show networks')?'SSID 1 : New\n    Authentication : WPA2-Personal':'    Name : Wi-Fi'})});
  await assert.rejects(other.join('New'),e=>e.code==='SYSTEM_WIFI');
});
test('a robot network this computer has not saved joins with the password its robot gave; a saved one keeps the system\'s own',async()=>{
  const fs=require('node:fs');
  // macOS: the password goes to networksetup only for a network it has not saved, and only a WPA2 passphrase is used.
  const mac=saved=>{const calls=[];let joined=false;const net=new Network({platform:'darwin',sleep:async()=>{},interfaces:()=>({}),runner:async(f,a)=>{calls.push(a);
    if(a[0]==='-listallhardwareports')return {stdout:'Hardware Port: Wi-Fi\nDevice: en0'};
    if(a[0]==='-listpreferredwirelessnetworks')return {stdout:'Preferred networks on en0:\n'+(saved?'\tFTC-zWL4':'')};
    if(a[0]==='-getairportnetwork')return {stdout:joined?'Current Wi-Fi Network: FTC-zWL4':'Not associated'};
    if(a[0]==='-setairportnetwork'){joined=true;return {stdout:''};}
    if(a.includes('JavaScript')&&a.some(t=>t.includes('cachedScanResults')))return {stdout:JSON.stringify([{ssid:'FTC-zWL4',signal:-50,security:'Secured'}])};
    if(f==='/usr/bin/osascript')return {stdout:JSON.stringify({channel:joined?36:0,rssi:joined?-40:0,name:''})};
    return {stdout:'status: inactive'};}});return {net,calls};};
  let m=mac(false);assert.equal((await m.net.join('FTC-zWL4',{password:'password1'})).ssid,'FTC-zWL4');assert.deepEqual(m.calls.find(a=>a[0]==='-setairportnetwork'),['-setairportnetwork','en0','FTC-zWL4','password1']);
  m=mac(true);await m.net.join('FTC-zWL4',{password:'password1'});assert.deepEqual(m.calls.find(a=>a[0]==='-setairportnetwork'),['-setairportnetwork','en0','FTC-zWL4']);
  m=mac(false);await assert.rejects(m.net.join('FTC-zWL4',{password:'short'}),e=>e.code==='SYSTEM_WIFI');assert.ok(!m.calls.some(a=>a[0]==='-setairportnetwork'));
  // Windows: a profile joined only when asked, its name and password written as text, its file gone once it is added.
  const calls=[];let xml='',file='',connected=false;const win=new Network({platform:'win32',runner:async(_f,a)=>{calls.push(a);const s=a.join(' ');
    if(a[1]==='add'){file=a[3].slice('filename='.length);xml=fs.readFileSync(file,'utf8');return {stdout:'Profile Team <1> is added on interface Wi-Fi.'};}
    if(a[1]==='connect'){connected=true;return {stdout:'Connection request was completed successfully.'};}
    if(s==='wlan show profiles')return {stdout:''};
    return {stdout:connected?'    Name : Wi-Fi\n    SSID : Team <1>':'    Name : Wi-Fi'};}});
  assert.equal((await win.join('Team <1>',{password:'a&b"c<d>e'})).ssid,'Team <1>');
  assert.equal(calls.find(a=>a[1]==='add').at(-1),'user=current');assert.equal(fs.existsSync(file),false);
  assert.match(xml,/<name>Team &#60;1&#62;<\/name>/);assert.match(xml,/<keyMaterial>a&#38;b&#34;c&#60;d&#62;e<\/keyMaterial>/);assert.match(xml,/<connectionMode>manual<\/connectionMode>/);
  assert.deepEqual(calls.find(a=>a[1]==='connect'),['wlan','connect','name=Team <1>','ssid=Team <1>','interface=Wi-Fi']);
  // Linux: NetworkManager is given it with the network.
  const lin=[];let up=false;const linux=new Network({platform:'linux',runner:async(_f,a)=>{lin.push(a);const cmd=a.join(' ');
    if(cmd.includes('DEVICE,TYPE'))return {stdout:`wlan0:wifi:${up?'connected':'disconnected'}:--`};if(cmd.includes('IN-USE,SSID'))return {stdout:':Robot:90:WPA2'};
    if(cmd.includes('GENERAL.CON-UUID'))return {stdout:'u1'};if(cmd.includes('802-11-wireless.ssid'))return {stdout:'Robot'};if(cmd.includes('device wifi connect'))up=true;return {stdout:''};}});
  assert.equal((await linux.join('Robot',{password:'password1'})).ssid,'Robot');
  assert.deepEqual(lin.find(a=>a.includes('connect')),['--wait','30','device','wifi','connect','Robot','password','password1','ifname','wlan0']);
});
test('Linux distinguishes an out-of-reach profile from credentials required by the system',async()=>{
  const mk=err=>new Network({platform:'linux',runner:async(_f,a)=>{const s=a.join(' ');if(s.includes('DEVICE,TYPE'))return {stdout:'wlan0:wifi:disconnected:--'};if(s.includes('UUID,TYPE,NAME'))return {stdout:'u1:802-11-wireless:Robot'};if(s.includes('802-11-wireless.ssid'))return {stdout:'Robot'};if(a.includes('up')){throw Object.assign(Error('Command failed'),{stderr:err});}return {stdout:''};}});
  await assert.rejects(mk('Error: Connection activation failed: Secrets were required, but not provided').join('Robot'),e=>e.code==='SYSTEM_WIFI');
  await assert.rejects(mk('Error: Connection activation failed: No suitable device').join('Robot'),e=>e.code==='JOIN_FAILED');
  await assert.rejects(mk('Error: Timeout expired (30 seconds)').join('Robot'),e=>e.code==='JOIN_FAILED');
});
test('the list marks networks saved on this computer, with the connected one still first',()=>{
  const rows=mergeNetworks([],[{ssid:'Home',signal:90,security:'WPA2'},{ssid:'Cafe',signal:50,security:''}],{connected:'Cafe'});assert.equal(rows[0].ssid,'Cafe');
  const saved=new Set(['Home']);assert.deepEqual(rows.map(n=>({...n,saved:saved.has(n.ssid)})).map(n=>[n.ssid,n.saved]),[['Cafe',false],['Home',true]]);
});

test('disconnect removes only the live association on the expected adapter and confirms OS state',async()=>{
  for(const [platform,command] of [['linux','device disconnect'],['win32','wlan disconnect'],['darwin','disassociate']]){
    const calls=[];let ssid='Robot';
    const n=new Network({platform,sleep:async()=>{},runner:async(file,args)=>{calls.push([file,args]);ssid='';return {stdout:''};}});
    n.status=async()=>({available:true,device:'wifi1',native:true,connected:!!ssid,ssid});
    await assert.rejects(n.disconnect('Other'),e=>e.code==='NETWORK_CHANGED');assert.equal(calls.length,0);
    const after=await n.disconnect('Robot');assert.equal(after.connected,false);
    assert.equal(calls.length,1);assert.ok(calls[0][1].join(' ').includes(command));assert.ok(calls[0][1].join(' ').includes('wifi1'));
    assert.equal((await n.disconnect('Robot')).connected,false);assert.equal(calls.length,1,'already disconnected is a no-op');
    assert.deepEqual(mergeNetworks([],[{ssid:'Robot',active:true,signal:50}],{connected:''}).map(r=>r.active),[false]);
  }
});
test('Wi-Fi changes are exclusive and an unverified disconnect does not report success',async()=>{
  const n=new Network({platform:'linux',sleep:async()=>{},runner:async()=>({stdout:''})});
  n.status=async()=>({available:true,device:'wlan0',native:true,connected:true,ssid:'Robot'});
  const pending=n.disconnect('Robot');await assert.rejects(n.join('Other'),/already in progress/);
  await assert.rejects(pending,e=>e.code==='SYSTEM_WIFI');
  n.status=async()=>({available:true,device:'wlan0',native:true,connected:true,nameHidden:true,ssid:''});
  await assert.rejects(n.disconnect('Robot'),e=>e.code==='SYSTEM_WIFI');assert.equal(n.busy,false);
});
test('a hidden Wi-Fi name can be disconnected only from the selected active adapter',async()=>{
  const target={device:'en3',ssid:''},hidden={available:true,native:true,connected:true,device:'en3',nameHidden:true,ssid:''};
  let current={...hidden},requests=0,changed=false;
  const n=new Network({platform:'darwin',sleep:async()=>{current={...hidden,connected:false,nameHidden:false};},runner:async(_f,args)=>{
    requests++;assert.deepEqual(args.slice(-2),['en3','']);changed=true;return {stdout:''};}});
  n.status=async device=>{if(changed&&current.connected)assert.equal(device,'en3');return current;};
  await assert.rejects(n.disconnect({...target,device:'en4'}),e=>e.code==='NETWORK_CHANGED');
  current={...hidden,ssid:'Another network',nameHidden:false};await assert.rejects(n.disconnect(target),e=>e.code==='NETWORK_CHANGED');
  current={...hidden,connected:false};await assert.rejects(n.disconnect(target),e=>e.code==='NETWORK_CHANGED');
  current={...hidden};assert.equal((await n.disconnect(target)).connected,false);assert.equal(requests,1);
});
