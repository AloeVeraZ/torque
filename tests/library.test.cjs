'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const fs=require('node:fs'),path=require('node:path'),os=require('node:os');const {Library,normalizeUrl}=require('../src/library.cjs');
function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deck-library-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return path.join(dir,'robots.json');}
test('saved robots default to one controller and remember an explicit second controller',t=>{
 const file=setup(t),lib=new Library(file),p=lib.upsert({url:'robot.local'});assert.equal(p.controllerCount,1);
 lib.upsert({...p,controllerCount:2});assert.equal(new Library(file).get(p.id).controllerCount,2);assert.equal(lib.upsert({id:p.id,url:p.url}).controllerCount,2);
 for(const count of [0,3,'bad'])assert.throws(()=>lib.upsert({...p,controllerCount:count}));
 const old=JSON.parse(fs.readFileSync(file));delete old.robots[0].controllerCount;fs.writeFileSync(file,JSON.stringify(old));assert.equal(new Library(file).get(p.id).controllerCount,1);
});
test('IP, hostname, port, path, and query normalize; non-web URLs and credentials are refused',()=>{
  assert.equal(normalizeUrl('192.168.4.1'),'http://192.168.4.1/');assert.equal(normalizeUrl('robot.local:8080/drive?mode=teleop'),'http://robot.local:8080/drive?mode=teleop');
  for(const s of ['file:///etc/passwd','javascript:alert(1)','http://user:secret@robot.local',''])assert.throws(()=>normalizeUrl(s));
  // A slip says what to type, and is never quietly turned into another address.
  for(const s of ['999.1.1.1','192.168.1.300','192.168.43.1:99999','192.168.1','http://192.168.1:8080/x','192.168.043.1','1234','hello world'])assert.throws(()=>normalizeUrl(s),{message:'Enter the robot address, such as 192.168.43.1.'},s);
  for(const s of ['http://192.168.43.1/','http://10.0.0.5:8080/a?b=1#c','http://[::1]:8080/','http://usb.control-hub/','http://bot.local/'])assert.equal(normalizeUrl(s),s,'a saved address still opens');
});
test('a robot persists with network association, inferred title, and last-used address',t=>{
  const file=setup(t),lib=new Library(file);const p=lib.upsert({url:'robot.local',ssid:'Robot WiFi'},{opened:true,title:'My robot dashboard'});const copy=new Library(file);assert.equal(copy.get(p.id).name,'My robot dashboard');assert.equal(copy.get(p.id).ssid,'Robot WiFi');assert.equal(copy.data.lastId,p.id);assert.ok(copy.get(p.id).lastOpened>0);
});
test('only a confirmed connection sets recency, and saving or attempting again preserves it',t=>{
  const file=setup(t),lib=new Library(file),robot=lib.upsert({url:'robot.local'},{opened:true});
  assert.equal(robot.lastConnectedAt,undefined);
  const connected=lib.upsert(robot,{connected:true});
  assert.ok(connected.lastConnectedAt>0);
  lib.upsert({...connected,name:'Renamed',lastConnectedAt:1},{opened:true});
  assert.equal(new Library(file).get(robot.id).lastConnectedAt,connected.lastConnectedAt);
});
test('two robots on different hotspots may share the same IP without colliding',t=>{
  const lib=new Library(setup(t));const a=lib.upsert({url:'192.168.4.1',ssid:'Robot A'}),b=lib.upsert({url:'192.168.4.1',ssid:'Robot B'});assert.notEqual(a.id,b.id);assert.equal(lib.list('Robot B')[0].id,b.id);lib.upsert({url:'192.168.4.1',ssid:'Robot A'});assert.equal(lib.list().length,2);
});
test('explicit names survive later page titles; names and addresses can be edited or removed',t=>{
  const lib=new Library(setup(t)),p=lib.upsert({name:'PushBot',url:'pushbot.local',ssid:'Pushbot'});lib.updateTitle(p.id,'Login');assert.equal(lib.get(p.id).name,'PushBot');lib.upsert({id:p.id,name:'Workshop bot',url:'192.168.1.99',ssid:'Home'});assert.equal(lib.get(p.id).url,'http://192.168.1.99/');lib.remove(p.id);assert.equal(lib.list().length,0);
});
test('passwords are not saved as robot data',t=>{
  const file=setup(t),lib=new Library(file);lib.upsert({name:'Robot',ssid:'Home',url:'robot.local',password:'do-not-store-this'});assert.ok(!fs.readFileSync(file,'utf8').includes('do-not-store-this'));
});
test('version-one custom profiles migrate into generic saved websites',t=>{
  const file=setup(t);fs.writeFileSync(file,JSON.stringify({addresses:{pushbot:['http://pushbot.local']},custom:[{name:'Custom',ssid:'Home',addresses:['robot.local:8080']},{name:'Short',addresses:['192.168.1']},{name:'Slip',addresses:['999.1.1.1']}]}));const lib=new Library(file);assert.deepEqual(lib.list().map(r=>r.name),['Custom','PushBot','Short']);assert.equal(lib.list()[2].url,'http://192.168.0.1/');assert.ok(lib.list().some(r=>r.name==='Custom'));assert.equal(JSON.parse(fs.readFileSync(file)).version,2);
});
test('a typed name overrides the website title on every reopen; clearing it returns to the title',t=>{
  const lib=new Library(setup(t)),auto=lib.upsert({url:'robot.local',ssid:'Home'},{opened:true,title:'Dashboard v1'});
  assert.equal(lib.upsert({...auto},{opened:true,title:'Dashboard v2'}).name,'Dashboard v2');
  const named=lib.upsert({id:auto.id,url:'robot.local',name:'Big Zippy',ssid:'Home'});assert.equal(named.autoName,false);
  assert.equal(lib.upsert({...named},{opened:true,title:'Dashboard v3'}).name,'Big Zippy');
  const again=lib.upsert({url:'robot.local',name:'',ssid:'Home'},{opened:true,title:'Dashboard v3'});assert.deepEqual([again.id,again.name,again.autoName],[named.id,'Big Zippy',false],'its address typed with no name keeps the one it has');lib.updateTitle(named.id,'Login');assert.equal(lib.get(named.id).name,'Big Zippy');
  assert.equal(lib.upsert({id:named.id,url:'robot.local',name:'',ssid:'Home'},{opened:true,title:'Dashboard v4'}).name,'Dashboard v4');
});
test('the robot type is remembered for its address and reset when the address changes',t=>{
  const lib=new Library(setup(t)),p=lib.upsert({url:'192.168.43.1',ssid:'1234-RC',kind:'ftc'});assert.equal(lib.upsert({id:p.id,url:'192.168.43.1',ssid:'1234-RC'}).kind,'ftc');
  assert.equal(lib.upsert({id:p.id,url:'192.168.4.1',ssid:'1234-RC'}).kind,undefined);assert.equal(lib.upsert({url:'robot.local',kind:'bogus'}).kind,undefined);
});
test('an emptied name is cleared, and a robot named by its address takes the new address',t=>{
  const lib=new Library(setup(t)),p=lib.upsert({url:'192.168.43.1',name:'Zippy',ssid:'9999-RC'});
  assert.equal(lib.upsert({id:p.id,url:p.url,ssid:p.ssid,name:''}).name,'9999-RC');
  const bare=lib.upsert({url:'10.0.0.5'});assert.equal(lib.upsert({...bare,url:'10.0.0.7'}).name,'10.0.0.7');
  const rc=lib.upsert({url:'192.168.43.1',ssid:'1234-RC'});
  assert.equal(lib.upsert({...rc,name:'',url:'10.0.0.7',ssid:'Home'}).name,'1234-RC','another network renames nothing');
  assert.equal(lib.upsert({...rc,ssid:'Home'}).name,'1234-RC');
  const home=lib.upsert({url:'10.0.0.20'});assert.equal(lib.upsert({...home,ssid:'Home'}).name,'10.0.0.20');
  const titled=lib.upsert({url:'robot.local'},{title:'Dashboard'});
  assert.equal(lib.upsert({...titled,url:'10.0.0.8'}).name,'Dashboard','a page’s own name moves with it');
  assert.equal(lib.upsert({id:titled.id,url:'10.0.0.8',name:''}).name,'Dashboard','and saving it with the name empty keeps it');
  const named=lib.upsert({url:'10.0.0.9',name:'Kept'});assert.equal(lib.upsert({id:named.id,url:named.url}).name,'Kept','a caller that says nothing about the name clears nothing');
});
test('a long host name or address never makes a robot the folder would refuse',t=>{
  const lib=new Library(setup(t));assert.ok(lib.upsert({url:'a'.repeat(60)+'.'+'b'.repeat(46)}).name.length<=90);
  assert.throws(()=>normalizeUrl('http://a/'+'é'.repeat(700)),{message:'Enter the robot IP address or URL.'});
});
test('a caller that names a robot by its id and says nothing about the name leaves it the student’s own',t=>{
  const lib=new Library(setup(t)),p=lib.upsert({url:'robot.local',name:'Mine'});
  const again=lib.upsert({id:p.id,url:p.url},{opened:true,title:'Dashboard'});assert.deepEqual([again.name,again.autoName],['Mine',false]);
  assert.equal(lib.updateTitle(p.id,'Login').name,'Mine');
});
