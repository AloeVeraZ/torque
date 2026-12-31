'use strict';
// File System Access API doubles only. No persistent files, grants or browser profile.
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
let openFolder,findRecovery,FILE;
test.before(async()=>{
  ({openFolder,findRecovery,FILE}=await import('../web/folder.js'));
});

const PROJECT='deck-simulation-project-v2',LIBRARY='torque-web:robots',CAMERA='torque-camera';
const robot={id:'practice',name:'Practice τ',url:'http://example.invalid:8080/',ssid:'practice',controllerCount:2};
const library={version:2,robots:[robot],lastId:robot.id};
const seed=values=>({getItem:key=>Object.hasOwn(values,key)?JSON.stringify(values[key]):null});
const modelName=bytes=>createHash('sha256').update(bytes).digest('hex').slice(0,32)+'.glb';
const bytes=text=>new TextEncoder().encode(text);

function file(contents=''){
  return {
    contents,commits:0,aborts:0,
    async isSameEntry(other){return this===other;},
    async getFile(){return new Blob([this.contents]);},
    async createWritable({mode}){
      assert.equal(mode,'exclusive');
      if(this.readOnly)throw new DOMException('Read only','NotAllowedError');
      if(this.locked)throw new DOMException('Busy','NoModificationAllowedError');
      this.locked=true;
      let pending;
      return {
        write:async data=>{pending=data;await this.duringWrite?.();},
        close:async()=>{this.contents=pending;this.commits++;this.locked=false;},
        abort:async()=>{this.aborts++;this.locked=false;}
      };
    }
  };
}
function directory(name='Robot'){
  const entries=new Map();
  function lookup(key,create,make){
    if(!entries.has(key)){
      if(!create)throw new DOMException('Missing','NotFoundError');
      entries.set(key,make());
    }
    return entries.get(key);
  }
  return {
    name,entries,keys:()=>entries.keys(),
    async removeEntry(key){entries.delete(key);},
    async getFileHandle(key,{create=false}={}){
      if(this.revoked)throw new DOMException('Permission revoked','NotAllowedError');
      return lookup(key,create,()=>file());
    },
    async getDirectoryHandle(key,{create=false}={}){return lookup(key,create,()=>directory(key));}
  };
}

test('create, autosave, reopen and remove settings without modifying unrelated files',async()=>{
  const dir=directory(),states=[];
  dir.entries.set('notes.txt',file('team notes'));
  const folder=await openFolder(dir,{create:true,onState:s=>states.push(s)});
  assert.equal(FILE,'Torque.json');
  const handle=dir.entries.get(FILE);
  assert.equal(handle.contents,folder.snapshot());
  folder.storage.setItem(LIBRARY,JSON.stringify(library));
  folder.storage.setItem(CAMERA,'{"gain":70}');
  assert.ok(folder.dirty);
  await folder.flush();
  assert.equal(states.at(-1).dirty,false);
  assert.equal(states.at(-1).name,dir.name);
  const reopened=await openFolder(dir,{create:true,seed:seed({[CAMERA]:{gain:999}})});
  assert.equal(reopened.id,folder.id);
  assert.equal(reopened.storage.getItem(CAMERA),'{"gain":70}');
  assert.deepEqual(JSON.parse(reopened.storage.getItem(LIBRARY)),library);
  reopened.storage.removeItem(CAMERA);
  await reopened.flush();
  assert.equal((await openFolder(dir)).storage.getItem(CAMERA),null);
  assert.equal(dir.entries.get('notes.txt').contents,'team notes');
});

test('invalid folders are never initialized over existing content, even with create enabled',async()=>{
  const dir=directory();
  const initial=JSON.parse((await openFolder(dir,{create:true})).snapshot());
  for(const change of [
    '{broken', {torqueFolder:2}, {id:'bad'}, {robots:{...library,robots:[robot,robot]}},
    {robots:{...library,robots:[{...robot,url:'javascript:alert(1)'}]}},
    {settings:{unknown:true}}, {project:{setups:[null]}},
    {kit:{file:'../kit.glb',meta:{}}}
  ]){
    const text=typeof change==='string'?change:JSON.stringify({...initial,...change});
    const handle=file(text);
    dir.entries.set(FILE,handle);
    await assert.rejects(openFolder(dir,{create:true}),/unsupported format/);
    assert.equal(handle.commits,0);
    assert.equal(handle.contents,text);
  }
});

test('migrate library, active and saved CAD, and kit once, then reopen without browser assets',async()=>{
  const dir=directory(),active=bytes('active'),other=bytes('other');
  const kit={bytes:bytes('glTF strafer kit'),meta:{name:'Strafer'}};
  const model={id:modelName(active)},second={id:modelName(other)};
  const project={version:2,robot:{},setupId:'A',model,setups:[
    {id:'A',data:{model}},{id:'B',data:{model:second}}
  ]};
  const assets=new Map([['model:'+model.id,active],['model:'+second.id,other],['kit:strafer',kit]]);
  const lookups=[];
  await openFolder(dir,{create:true,seed:seed({[PROJECT]:project,[LIBRARY]:library,unrelated:'private'}),
    asset:async key=>{lookups.push(key);return assets.get(key);}});
  assert.deepEqual(lookups.sort(),[...assets.keys()].sort());
  const folder=await openFolder(dir);
  assert.ok(folder.hasKit);
  assert.deepEqual(JSON.parse(folder.storage.getItem(PROJECT)),project);
  assert.deepEqual(JSON.parse(folder.storage.getItem(LIBRARY)),library);
  assert.doesNotMatch(folder.snapshot(),/private/);
  for(const [key,data] of assets)assert.deepEqual(await folder.getAsset(key),data);
  const models=dir.entries.get('Torque models').entries;
  assert.equal(models.size,3);
  await folder.putAsset('model:'+model.id,active);
  assert.equal(models.get(model.id).commits,1);
  await assert.rejects(folder.putAsset('model:'+model.id,other),/changed/);
  models.get(second.id).contents=active;
  await assert.rejects(openFolder(dir),/CAD file changed/);
  models.delete(second.id);
  await assert.rejects(openFolder(dir),/CAD file is missing/);
});

test('edits queued during a pending write persist the newest revision without overlapping streams',async()=>{
  const dir=directory(),folder=await openFolder(dir,{create:true});
  const handle=dir.entries.get(FILE);
  let once=true;
  handle.duringWrite=()=>{
    if(!once)return;
    once=false;
    folder.storage.setItem(CAMERA,'{"gain":2}');
    folder.storage.setItem(CAMERA,'{"gain":3}');
  };
  folder.storage.setItem(CAMERA,'{"gain":1}');
  await Promise.all([folder.flush(),folder.flush()]);
  assert.equal(handle.commits,3);
  assert.equal(folder.dirty,false);
  assert.equal(JSON.parse(handle.contents).settings[CAMERA].gain,3);
});

test('another tab or a replacement file cannot be overwritten by a stale session',async()=>{
  const dir=directory(),first=await openFolder(dir,{create:true}),second=await openFolder(dir);
  first.storage.setItem(CAMERA,'{"gain":1}');
  await first.flush();
  second.storage.setItem(CAMERA,'{"gain":2}');
  await assert.rejects(second.flush(),{name:'TorqueFolderChanged',message:/^Another Torque tab or program changed this robot folder/});
  assert.ok(second.dirty);
  assert.equal(JSON.parse(second.snapshot()).settings[CAMERA].gain,2);
  assert.equal(dir.entries.get(FILE).contents,first.snapshot());
  const replacement=file(first.snapshot());
  dir.entries.set(FILE,replacement);
  first.storage.removeItem(CAMERA);
  await assert.rejects(first.flush(),{name:'TorqueFolderChanged'});
  assert.equal(replacement.commits,0);
});

test('a conflict discovered before close aborts the staged write and preserves external data',async()=>{
  const dir=directory(),folder=await openFolder(dir,{create:true});
  const handle=dir.entries.get(FILE);
  handle.duringWrite=()=>{handle.contents='external edit';};
  folder.storage.setItem(CAMERA,'{}');
  await assert.rejects(folder.flush(),{name:'TorqueFolderChanged'});
  assert.equal(handle.aborts,1);
  assert.equal(handle.contents,'external edit');
  assert.equal(folder.dirty,true);
});

test('missing folder state is never recreated silently and revoked or read-only writes remain retryable',async()=>{
  const dir=directory(),states=[];
  await assert.rejects(openFolder(dir),/Torque.json is missing/);
  assert.equal(dir.entries.size,0);
  const folder=await openFolder(dir,{create:true,onState:s=>states.push(s)});
  const handle=dir.entries.get(FILE),original=handle.contents;
  handle.readOnly=true;
  folder.storage.setItem(CAMERA,'{}');
  await assert.rejects(folder.flush(),{name:'NotAllowedError'});
  assert.ok(states.at(-1).dirty&&states.at(-1).error);
  assert.equal(handle.contents,original);
  handle.readOnly=false;
  dir.revoked=true;
  await assert.rejects(openFolder(dir,{create:true}),{name:'NotAllowedError'});
  await assert.rejects(folder.flush(),{name:'NotAllowedError'});
  dir.revoked=false;
  await folder.flush();
  assert.equal(folder.dirty,false);
  assert.equal(handle.contents,folder.snapshot());
  dir.entries.delete(FILE);
  folder.storage.removeItem(CAMERA);
  await assert.rejects(folder.flush(),{name:'NotFoundError'});
  assert.ok(!dir.entries.has(FILE));
  // The drive comes back with the same file on it: trying again saves the edit.
  dir.entries.set(FILE,handle);
  await folder.flush();
  assert.equal(folder.dirty,false);
  assert.equal(JSON.parse(handle.contents).settings[CAMERA],undefined);
});

test('a missing model in a new setup cannot replace the last readable project',async()=>{
  const dir=directory(),folder=await openFolder(dir,{create:true});
  const handle=dir.entries.get(FILE),before=handle.contents;
  const data=bytes('new model'),model={id:modelName(data)};
  const project={version:2,robot:{},setupId:'A',setups:[{id:'B',data:{model}}]};
  folder.storage.setItem(PROJECT,JSON.stringify(project));
  await assert.rejects(folder.flush(),/missing|CAD|model/i);
  assert.ok(folder.dirty);
  assert.equal(handle.contents,before);
  assert.equal((await openFolder(dir)).storage.getItem(PROJECT),null);
  await folder.putAsset('model:'+model.id,data);
  await folder.flush();
  assert.deepEqual(JSON.parse((await openFolder(dir)).storage.getItem(PROJECT)),project);
});

test('invalid kit metadata cannot create an unreadable Torque.json during migration',async()=>{
  const dir=directory();
  const asset=async key=>key==='kit:strafer'?{bytes:bytes('glTF invalid kit'),meta:null}:null;
  await assert.rejects(openFolder(dir,{create:true,asset}),/kit|format|metadata/i);
  assert.ok(!dir.entries.has(FILE));
});

const BACKUP='Torque autosave.json';
async function interrupted(){
  const dir=directory(),folder=await openFolder(dir,{create:true});
  const handle=dir.entries.get(FILE),before=handle.contents;
  handle.readOnly=true;
  folder.storage.setItem(CAMERA,'{"gain":12}');
  await assert.rejects(folder.flush(),{name:'NotAllowedError'});
  handle.readOnly=false;
  assert.equal(handle.contents,before);
  const offered=await findRecovery(dir);
  assert.equal(offered.kind,'interrupted');
  assert.equal(handle.contents,before);
  return {dir,folder,handle,before,offered};
}
test('an interrupted save offers a verified recovery point and never writes before the student chooses',async()=>{
  const {dir,folder,offered}=await interrupted();
  await offered.recover();
  assert.equal((await openFolder(dir)).snapshot(),folder.snapshot());
  assert.equal(await findRecovery(dir),null);
  await assert.rejects(offered.recover(),/changed outside/);
});
test('a student can keep the original without a recurring recovery prompt',async()=>{
  const {dir,handle,before,offered}=await interrupted();
  await offered.keep();
  assert.equal(handle.contents,before);
  assert.equal(await findRecovery(dir),null);
  const next=await openFolder(dir);
  next.storage.setItem(CAMERA,'{"gain":42}');
  await next.flush();
  assert.equal(handle.contents,next.snapshot());
});
test('a second session cannot discard another tab’s unfinished save or replace edited files during recovery',async()=>{
  const {dir,handle,before,offered}=await interrupted();
  const other=await openFolder(dir);
  other.storage.setItem(CAMERA,'{}');
  await assert.rejects(other.flush(),/unfinished save/);
  handle.contents=JSON.stringify({...JSON.parse(before),settings:{[CAMERA]:{gain:8}}});
  await assert.rejects(offered.recover(),/changed outside/);
  await assert.rejects(offered.keep(),/changed outside/);
  assert.equal(await findRecovery(dir),null);
  assert.equal(JSON.parse(handle.contents).settings[CAMERA].gain,8);
});
test('a missing or broken primary can be restored while preserving the damaged bytes',async()=>{
  const {dir,handle,folder}=await interrupted();
  const broken=new Uint8Array([0xff,0x80,0x61]);
  handle.contents=broken;
  const repair=await findRecovery(dir);
  assert.equal(repair.kind,'damaged');
  assert.equal(repair.keep,null);
  await repair.recover();
  const original=Array.from(dir.entries).find(([name])=>name.startsWith('Torque damaged '))[1];
  assert.deepEqual(new Uint8Array(await (await original.getFile()).arrayBuffer()),broken);
  assert.equal(handle.contents,folder.snapshot());
  dir.entries.delete(FILE);
  const missing=await findRecovery(dir);
  assert.equal(missing.kind,'missing');
  assert.ok(!dir.entries.has(FILE));
  await missing.recover();
  assert.equal((await openFolder(dir)).snapshot(),folder.snapshot());
});
test('a damaged autosave or a foreign file can never overwrite current work',async()=>{
  const {dir,handle,offered,before}=await interrupted();
  const copy=dir.entries.get(BACKUP);
  const tampered=JSON.parse(copy.contents);
  tampered.workspace.settings[CAMERA].gain=100;
  copy.contents=JSON.stringify(tampered);
  assert.equal(await findRecovery(dir),null);
  await assert.rejects(offered.recover(),/changed outside/);
  assert.equal(handle.contents,before);
  copy.contents='team notes';
  const next=await openFolder(dir);
  next.storage.setItem(CAMERA,'{}');
  await assert.rejects(next.flush(),/safe place/);
  assert.equal(copy.contents,'team notes');
  assert.equal(handle.contents,before);
});
test('an initial browser migration has recovery even before the first edit',async()=>{
  const dir=directory();
  await openFolder(dir,{create:true,seed:seed({[LIBRARY]:library})});
  dir.entries.delete(FILE);
  await (await findRecovery(dir)).recover();
  assert.deepEqual(JSON.parse((await openFolder(dir)).storage.getItem(LIBRARY)),library);
});
test('reverting a failed edit clears the unfinished copy and newer formats are left alone',async()=>{
  const {dir,folder,handle,before}=await interrupted();
  folder.storage.removeItem(CAMERA);
  await folder.flush();
  assert.equal(await findRecovery(dir),null);
  handle.contents=JSON.stringify({...JSON.parse(before),torqueFolder:3});
  assert.equal(await findRecovery(dir),null);
});

function namedRobot(name='Comet',mass=12,model){
  const data={robot:{mass},tuning:{speed:11},layouts:[{name:'Route A'}],model};
  return JSON.stringify({...data,version:2,setupId:'robot-id',setupName:name,
    setups:[{id:'robot-id',name,data}]});
}
test('standalone robot file carries CAD, tuning and routes, and rename keeps unrelated notes',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  const modelBytes=bytes('glTF classroom CAD'),model={id:modelName(modelBytes)};
  await team.putAsset('model:'+model.id,modelBytes);
  team.storage.setItem(PROJECT,namedRobot('Comet',10,model));
  await team.flush();
  const sub=dir.entries.get('Comet');
  const portable=JSON.parse(sub.entries.get('Robot.json').contents);
  assert.equal(portable.torqueOwner,team.id);
  assert.equal(portable.setupName,'Comet');
  assert.equal(portable.deckSimulation,2);
  assert.equal(portable.tuning.speed,11);
  assert.equal(portable.layouts[0].name,'Route A');
  assert.equal(atob(portable.modelData),'glTF classroom CAD');
  assert.equal(portable.setups,undefined);
  sub.entries.set('notes',file('Keep these'));
  team.storage.setItem(PROJECT,namedRobot('Atlas',11,model));
  await team.flush();
  assert.equal(sub.entries.get('notes').contents,'Keep these');
  assert.equal(sub.entries.has('Robot.json'),false);
  assert.equal(JSON.parse(dir.entries.get('Atlas').entries.get('Robot.json').contents).robot.mass,11);
  dir.entries.get('Torque models').entries.delete(model.id);
  await assert.rejects(team.archive(()=>assert.fail('Incomplete CAD archive')),/CAD file is missing/);
});
const twoRobots=(a,b,look={})=>JSON.stringify({version:2,robot:{},setupId:'a',setups:[
  {id:'a',name:'Ada',data:{robot:{mass:a},...look}},{id:'b',name:'Bea',data:{robot:{mass:b}}}]});
const masses=dir=>JSON.parse(dir.entries.get(FILE).contents).project.setups.map(s=>s.data.robot.mass);
const mirrored=(dir,name)=>JSON.parse(dir.entries.get(name).entries.get('Robot.json').contents).robot.mass;
test('a robot whose file was changed outside does not stop the others from being saved',async()=>{
  const dir=directory(),states=[],team=await openFolder(dir,{create:true,onState:s=>states.push(s)});
  team.storage.setItem(PROJECT,twoRobots(1,1));await team.flush();
  const copy=dir.entries.get('Ada').entries.get('Robot.json');copy.contents='A teammate’s copy';
  team.storage.setItem(PROJECT,twoRobots(2,1));await assert.rejects(team.flush(),/“Ada\/Robot\.json” was changed outside/);
  // The next edit saves by itself, and what is said about Ada never goes away meanwhile.
  const from=states.length;
  team.storage.setItem(PROJECT,twoRobots(2,5));await assert.rejects(team.flush(),/“Ada\/Robot\.json”/);
  assert.ok(states.slice(from).every(s=>s.dirty&&s.error));
  assert.deepEqual([masses(dir),mirrored(dir,'Bea'),copy.contents],[[2,5],5,'A teammate’s copy']);
  // Nothing is lost by a reload before the file is moved, and it is still said at the next edit.
  const next=await openFolder(dir);assert.deepEqual(JSON.parse(next.storage.getItem(PROJECT)).setups.map(s=>s.data.robot.mass),[2,5]);
  next.storage.setItem(PROJECT,twoRobots(3,5));await assert.rejects(next.flush(),/“Ada\/Robot\.json”/);
  dir.entries.get('Ada').entries.delete('Robot.json');await next.flush();
  assert.deepEqual([masses(dir),mirrored(dir,'Ada'),next.dirty],[[3,5],3,false]);
  // Deleting a robot whose file is someone else's by now leaves that file alone and saves the rest.
  dir.entries.get('Ada').entries.get('Robot.json').contents='A teammate’s copy';
  next.storage.setItem(PROJECT,JSON.stringify({version:2,robot:{},setupId:'b',setups:[{id:'b',name:'Bea',data:{robot:{mass:6}}}]}));await next.flush();
  assert.deepEqual([masses(dir),mirrored(dir,'Bea'),dir.entries.get('Ada').entries.get('Robot.json').contents],[[6],6,'A teammate’s copy']);
});
test('a crash while one robot’s file is held back can still be recovered or undone',async()=>{
  for(const action of ['recover','keep']){
    const dir=directory(),team=await openFolder(dir,{create:true});
    team.storage.setItem(PROJECT,twoRobots(1,1));await team.flush();
    const copy=dir.entries.get('Ada').entries.get('Robot.json');copy.contents='A teammate’s copy';
    team.storage.setItem(PROJECT,twoRobots(2,1));await assert.rejects(team.flush(),/“Ada\/Robot\.json”/);
    dir.entries.get(FILE).readOnly=true;
    team.storage.setItem(PROJECT,twoRobots(2,7));await assert.rejects(team.flush(),{name:'NotAllowedError'});
    dir.entries.get(FILE).readOnly=false;
    await (await findRecovery(dir))[action]();
    const mass=action==='recover'?7:1;
    assert.deepEqual([masses(dir),mirrored(dir,'Bea'),copy.contents],[[2,mass],mass,'A teammate’s copy']);
    assert.equal(await findRecovery(dir),null);
  }
});
test('a tab that only looked around stops no other tab, and is not stopped itself',async()=>{
  const dir=directory(),a=await openFolder(dir,{create:true});
  a.storage.setItem(PROJECT,twoRobots(1,1));await a.flush();
  const b=await openFolder(dir);
  b.storage.setItem(PROJECT,twoRobots(1,1,{setupStep:'mechanisms',controllerSet:true,calibration:{electronics:{}}}));await b.flush();
  a.storage.setItem(PROJECT,twoRobots(2,1));await a.flush();
  assert.deepEqual([masses(dir),mirrored(dir,'Ada')],[[2,1],2]);
  b.storage.setItem(PROJECT,twoRobots(1,1,{setupStep:'robot'}));await b.flush();
  assert.deepEqual([masses(dir),b.dirty],[[2,1],false]);
  // Nor is the route Simulate plans as it opens, but a pin is a change.
  const {sameRobots}=await import('../web/folder.js'),planned=(route,x=1)=>twoRobots(1,1,{layouts:[{id:'f',pins:[{x,y:1}],route}]});
  assert.equal(sameRobots(planned(null),planned({segments:[]})),true);assert.equal(sameRobots(planned(null),planned(null,2)),false);
  a.storage.setItem(PROJECT,twoRobots(3,1));await a.flush();
  // A measurement is no look.
  b.storage.setItem(PROJECT,twoRobots(1,1,{calibration:{electronics:{imu:1}}}));await assert.rejects(b.flush(),{name:'TorqueFolderChanged'});
  assert.deepEqual(masses(dir),[3,1]);
});
test('an outside edit is said before a portable copy is overwritten',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  team.storage.setItem(PROJECT,namedRobot());await team.flush();
  const copy=dir.entries.get('Comet').entries.get('Robot.json');
  copy.contents='Another team member’s copy';
  team.storage.setItem(PROJECT,namedRobot('Comet',20));
  await assert.rejects(team.flush(),/“Comet\/Robot\.json” was changed outside Torque\. Move it out of the “Comet” folder, then press Try again/);
  assert.equal(copy.contents,'Another team member’s copy');
  assert.equal(JSON.parse(dir.entries.get(FILE).contents).project.robot.mass,20,'Torque.json keeps the change');
  assert.equal(await findRecovery(dir),null);
  // What the message says works.
  dir.entries.get('Comet').entries.delete('Robot.json');
  await team.flush();
  assert.equal(JSON.parse(dir.entries.get('Comet').entries.get('Robot.json').contents).robot.mass,20);
});
test('a robot can change its capitals, but never take another folder’s name',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  dir.entries.set('Atlas',directory('Atlas'));
  team.storage.setItem(PROJECT,namedRobot('Bot'));await team.flush();
  await team.refreshNames();
  assert.equal(team.nameProblem('BOT','robot-id'),'');
  assert.match(team.nameProblem('BOT','other-id'),/already in this folder/);
  assert.match(team.nameProblem('ATLAS','robot-id'),/already in this folder/);
  team.storage.setItem(PROJECT,namedRobot('BOT',14));await team.flush();
  assert.ok(!dir.entries.has('BOT'));
  const copy=JSON.parse(dir.entries.get('Bot').entries.get('Robot.json').contents);
  assert.equal(copy.setupName,'BOT');assert.equal(copy.robot.mass,14);
  team.storage.setItem(PROJECT,namedRobot('BOT',15));await team.flush();
  assert.equal(JSON.parse(dir.entries.get('Bot').entries.get('Robot.json').contents).robot.mass,15);
  assert.equal((await openFolder(dir)).nameProblem('bot','robot-id'),'');
});
test('a stuck tab knows when Save file…, which keeps only the open robot, would leave changes out',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  const both=twoRobots;
  team.storage.setItem(PROJECT,both(1,1));await team.flush();
  const other=await openFolder(dir);other.storage.setItem(CAMERA,'{"gain":1}');await other.flush();
  team.storage.setItem(PROJECT,both(2,1));await assert.rejects(team.flush(),{name:'TorqueFolderChanged'});
  assert.equal(team.otherEdits,false);
  team.storage.setItem(PROJECT,both(2,2));
  assert.equal(team.otherEdits,true);
  team.storage.setItem(PROJECT,both(2,1));team.storage.setItem(LIBRARY,JSON.stringify(library));
  assert.equal(team.otherEdits,true);
});
test('recovery reconciles a portable file on either side of an interrupted save',async()=>{
  for(const stop of ['primary','portable']){
    for(const action of ['recover','keep']){
      const dir=directory(),team=await openFolder(dir,{create:true});
      team.storage.setItem(PROJECT,namedRobot());await team.flush();
      const copy=dir.entries.get('Comet').entries.get('Robot.json');
      const handle=stop==='primary'?dir.entries.get(FILE):copy;
      handle.readOnly=true;
      team.storage.setItem(PROJECT,namedRobot('Comet',19));
      await assert.rejects(team.flush(),{name:'NotAllowedError'});
      handle.readOnly=false;
      const recovery=await findRecovery(dir);
      await recovery[action]();
      const mass=action==='recover'?19:12;
      assert.equal(JSON.parse(copy.contents).robot.mass,mass);
      assert.equal(JSON.parse(dir.entries.get(FILE).contents).project.robot.mass,mass);
      assert.equal(await findRecovery(dir),null);
    }
  }
});
test('choosing a shared robot folder does not create a nested workspace',async()=>{
  const dir=directory();
  dir.entries.set('Robot.json',file('Existing robot'));
  await assert.rejects(openFolder(dir,{create:true}),/one robot/);
  assert.deepEqual([...dir.entries.keys()],['Robot.json']);
});
const rows=dir=>JSON.parse(dir.entries.get(FILE).contents).robotFolders.map(r=>r.name);
const folders=dir=>[...dir.entries].filter(([,v])=>v.entries&&v!==dir.entries.get('Torque models')).map(([k])=>k);
const onlyAda=JSON.stringify({version:2,robot:{},setupId:'a',setups:[{id:'a',name:'Ada',data:{robot:{mass:1}}}]});
test('a short lock on Torque.json while a robot is added or renamed does not stop the folder from saving',async()=>{
  for(const [before,after,names] of [
    [onlyAda,twoRobots(1,2),['Ada','Bea']],
    [namedRobot('Ada'),namedRobot('Bob'),['Bob']],
    [null,namedRobot('Ada'),['Ada']]
  ]){
    const dir=directory(),team=await openFolder(dir,{create:true});
    if(before){team.storage.setItem(PROJECT,before);await team.flush();}
    dir.entries.get(FILE).readOnly=true;
    team.storage.setItem(PROJECT,after);
    await assert.rejects(team.flush(),{name:'NotAllowedError'});
    // The name prompt has no id: the folder just made is still taken.
    await team.refreshNames();
    assert.match(team.nameProblem(names.at(-1)),/already in this folder/);
    dir.entries.get(FILE).readOnly=false;
    await team.flush();
    assert.deepEqual(rows(dir),names);
    assert.deepEqual(folders(dir),names);
  }
});
// Stop the next new robot folder's save at the chosen file, before its first close.
function stopAt(dir,name,path='Robot.json'){
  const get=dir.getDirectoryHandle.bind(dir);
  dir.getDirectoryHandle=async(key,options)=>{
    const made=key===name&&!dir.entries.has(key)&&options?.create,sub=await get(key,options);
    if(made){
      const parts=path.split('/'),file=parts.pop();
      let folder=sub;
      for(const part of parts)folder=await folder.getDirectoryHandle(part,{create:true});
      const handle=await folder.getFileHandle(file,{create:true});handle.readOnly=true;
    }
    return sub;
  };
}
test('a robot folder made only halfway can be recovered or undone',async()=>{
  for(const [action,notes] of [['recover',false],['keep',false],['keep',true]]){
    const dir=directory(),team=await openFolder(dir,{create:true});
    team.storage.setItem(PROJECT,onlyAda);await team.flush();
    stopAt(dir,'Bea');
    team.storage.setItem(PROJECT,twoRobots(1,2));
    await assert.rejects(team.flush(),{name:'NotAllowedError'});
    const sub=dir.entries.get('Bea');
    sub.entries.get('Robot.json').readOnly=false;
    if(notes)sub.entries.set('notes',file('Keep these'));
    await (await findRecovery(dir))[action]();
    if(action==='recover'){
      assert.equal(JSON.parse(sub.entries.get('Robot.json').contents).robot.mass,2);
      assert.deepEqual(rows(await openFolder(dir).then(()=>dir)),['Ada','Bea']);
    }else if(notes)assert.deepEqual([...sub.entries.keys()],['notes']);
    else assert.ok(!dir.entries.has('Bea'));
  }
});
test('a CAD import that was cut off can be tried again',async()=>{
  const dir=directory(),folder=await openFolder(dir,{create:true}),data=bytes('glTF cut off'),name=modelName(data);
  const models=await dir.getDirectoryHandle('Torque models',{create:true});
  const handle=await models.getFileHandle(name,{create:true});
  const open=handle.createWritable;
  handle.createWritable=async()=>{handle.createWritable=open;throw new DOMException('Full','QuotaExceededError');};
  await assert.rejects(folder.putAsset('model:'+name,data),{name:'QuotaExceededError'});
  await folder.putAsset('model:'+name,data);
  assert.deepEqual(await folder.getAsset('model:'+name),data);
});
test('a folder saved with a name Chrome now refuses still opens, and a new robot by that name gets another folder',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  team.storage.setItem(PROJECT,namedRobot('~Bot'));await team.flush();
  assert.deepEqual(rows(dir),['Robot']);
  const doc=JSON.parse(dir.entries.get(FILE).contents);
  doc.robotFolders[0].name='~Bot';
  dir.entries.get(FILE).contents=JSON.stringify(doc);
  await openFolder(dir);
  const other=directory(),two=await openFolder(other,{create:true});
  two.storage.setItem(PROJECT,namedRobot('Ada'));await two.flush();
  two.storage.setItem(PROJECT,namedRobot('~Ada'));
  await assert.rejects(two.flush(),/“~Ada” can’t be a folder name\. Avoid a ~/);
});
test('a long name with an emoji near the cut can still be copied beside a folder of that name',async()=>{
  const dir=directory(),name='A'.repeat(33)+'🤖bot';
  dir.entries.set(name,directory(name));
  const team=await openFolder(dir,{create:true});
  team.storage.setItem(PROJECT,namedRobot(name));
  await team.flush();
  assert.deepEqual(rows(dir),['A'.repeat(33)+' 2']);
});
test('the start screen’s folder memory is opened again after it failed or the browser closed it',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../web/startup.js'),'utf8');
  const code=source.slice(source.indexOf('async function remembered'),source.indexOf('function message(e)'));
  let opens=0;
  const db={transaction(){const tx={objectStore:()=>({get:()=>({result:'folder'})})};queueMicrotask(()=>tx.oncomplete());return tx;}};
  const indexedDB={open(){
    const request={result:db},first=!opens++;
    queueMicrotask(()=>{if(first){request.error=Error('Full');request.onerror();}else request.onsuccess();});
    return request;
  }};
  const remembered=new Function('indexedDB','let db;'+code+'return remembered;')(indexedDB);
  await assert.rejects(remembered(),/Full/);
  assert.equal(await remembered(),'folder');
  db.onclose?.();
  assert.equal(await remembered(),'folder');
  assert.equal(opens,3);
});
test('a robot renamed before its first folder could be saved leaves no empty folder behind',async()=>{
  for(const [before,after,names,note] of [[onlyAda,twoRobots(1,2),['Ada','Cy'],false],[namedRobot('Ada'),namedRobot('Bea'),['Cy'],false],[onlyAda,twoRobots(1,2),['Ada','Cy'],true]]){
    const dir=directory(),team=await openFolder(dir,{create:true});
    team.storage.setItem(PROJECT,before);await team.flush();
    stopAt(dir,'Bea');
    team.storage.setItem(PROJECT,after);
    await assert.rejects(team.flush(),{name:'NotAllowedError'});
    if(note)dir.entries.get('Bea').entries.set('notes',file('Keep these'));
    team.storage.setItem(PROJECT,after.replaceAll('"Bea"','"Cy"'));
    await team.flush();
    assert.deepEqual(rows(dir),names);
    if(note)assert.deepEqual([...dir.entries.get('Bea').entries.keys()],['Robot.json','notes']);
    else{assert.deepEqual(folders(dir),names);await team.refreshNames();assert.equal(team.nameProblem('Bea'),'');}
  }
});

const entryAt=(dir,path)=>path.split('/').reduce((parent,name)=>parent?.entries.get(name),dir);
const readAt=async(dir,path)=>(await entryAt(dir,path).getFile()).text();
test('a folder keeps appearance, device preferences and raw robot keys separate from the browser',async()=>{
  const dir=directory(),inputs=new Map([
    ['torque-web:profiles','raw controller profile'],['torque-auto-sent-v1:42','not JSON'],
    ['torque-teleop-sent-v1:test','0x03'],['torque-hub-checks:A','{}'],['torque-web:preferences','{"deck-theme":"dark"}'],
    ['torque-folded-cards','false'],['unrelated','private']
  ]);
  let prepared=0;
  const seed={getItem:key=>inputs.get(key)??null,keys:()=>inputs.keys(),async prepareAppearance(target){
    assert.equal(dir,target);prepared++;inputs.set('torque-web:appearance','{"themes":[]}');
  }};
  const first=await openFolder(dir,{create:true,seed});
  first.storage.setItem('torque-reliable-closed','yes');
  first.storage.setItem('torque-web:exports','{"path":"Route.java"}');
  first.storage.setItem('unrelated','private');
  await first.flush();
  const second=await openFolder(dir,{create:true,seed});
  assert.equal(prepared,1);
  assert.equal(second.storage.getItem('unrelated'),null);
  assert.doesNotMatch(second.snapshot(),/private/);
  inputs.delete('unrelated');
  for(const [key,value] of inputs)assert.equal(second.storage.getItem(key),value);
  assert.equal(second.storage.getItem('torque-reliable-closed'),'yes');
  assert.equal(second.storage.getItem('torque-web:exports'),'{"path":"Route.java"}');
  second.storage.removeItem('torque-auto-sent-v1:42');
  await second.flush();
  assert.equal((await openFolder(dir)).storage.getItem('torque-auto-sent-v1:42'),null);
});
test('a fresh Starter, seeded or active only, gets the same section files and export folders as other robots',async()=>{
  const dir=directory(),id='preset:startermecanum',name='Starter Mecanum demo';
  const data={robot:{drivetrain:'mecanum'},tuning:{speed:11},calibration:{teleop:{a:'claw'}},layouts:[{name:'Route A',pins:[{x:1,y:2}]}]};
  const project={...data,setupId:id,setupName:name,setups:[]};
  const team=await openFolder(dir,{create:true,seed:seed({[PROJECT]:project})});
  const result=await team.saveArtifact({robotId:id,category:'Videos',name:'Practice.webm',bytes:new Uint8Array([0,65,255])});
  assert.equal(result.name,'Practice.webm');
  assert.match(result.path,/^Starter Mecanum demo\/Videos\/\d{4}-.*Z\/Practice.webm$/);
  assert.deepEqual(new Uint8Array(await (await entryAt(dir,result.path).getFile()).arrayBuffer()),new Uint8Array([0,65,255]));
  const sub=dir.entries.get(name);
  assert.equal(JSON.parse(await readAt(sub,'Setup/Setup.json')).robot.drivetrain,'mecanum');
  assert.equal(JSON.parse(await readAt(sub,'Calibrate/Calibration.json')).tuning.speed,11);
  assert.equal(JSON.parse(await readAt(sub,'TeleOp/Controls.json')).controls.a,'claw');
  assert.equal(JSON.parse(await readAt(sub,'Autonomous/Routes.json')).layouts[0].pins.length,1);
  for(const key of ['Setup','Calibrate','Autonomous','TeleOp','Videos',result.path.split('/').slice(1,3).join('/')]){
    const folder=entryAt(sub,key);
    await assert.rejects(openFolder(folder,{create:true}),/one robot/);
    assert.ok(!folder.entries.has(FILE));
  }
  dir.entries.delete(name);
  const next=await openFolder(dir);
  next.storage.setItem(PROJECT,JSON.stringify(project));await next.flush();
  assert.equal(JSON.parse(await readAt(dir,name+'/Setup/Setup.json')).setupId,id);
  dir.entries.delete(FILE);
  await assert.rejects(next.saveArtifact({robotId:id,category:'Setup',name:'Copy.json',bytes:'{}'}),{name:'NotFoundError'});
  assert.ok(!dir.entries.has(FILE));
});
test('recovery fills a section interrupted before its first close on creation and rename',async()=>{
  for(const rename of [false,true]){
    const dir=directory(),team=await openFolder(dir,{create:true});
    if(rename){team.storage.setItem(PROJECT,namedRobot('Before'));await team.flush();}
    stopAt(dir,'Comet','Setup/Setup.json');
    team.storage.setItem(PROJECT,namedRobot());
    await assert.rejects(team.flush(),{name:'NotAllowedError'});
    const setup=entryAt(dir,'Comet/Setup/Setup.json');
    assert.equal(setup.contents,'');
    setup.readOnly=false;
    const recovery=await findRecovery(dir);
    await recovery.recover();
    assert.equal(JSON.parse(setup.contents).robot.mass,12);
    assert.equal(await findRecovery(dir),null);
    assert.deepEqual(folders(dir),['Comet']);
    // Reopen and save with the same project and a zero-byte section left by
    // an earlier version. Neither shortcut should count it as complete.
    setup.contents='';
    const next=await openFolder(dir);
    next.storage.setItem(PROJECT,namedRobot());await next.flush();
    assert.equal(JSON.parse(setup.contents).robot.mass,12);
  }
});
test('a teammate’s edit to a staged section survives recovery',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  stopAt(dir,'Comet','Setup/Setup.json');
  team.storage.setItem(PROJECT,namedRobot());
  await assert.rejects(team.flush(),{name:'NotAllowedError'});
  const setup=entryAt(dir,'Comet/Setup/Setup.json');
  setup.readOnly=false;setup.contents='team version';
  await assert.rejects((await findRecovery(dir)).recover(),/Setup\/Setup.json.*outside Torque/);
  assert.equal(setup.contents,'team version');
});
test('section files track edits, survive a failed save and never overwrite a teammate’s changes',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  team.storage.setItem(PROJECT,namedRobot());await team.flush();
  const setup=entryAt(dir,'Comet/Setup/Setup.json'),cal=entryAt(dir,'Comet/Calibrate/Calibration.json');
  setup.readOnly=true;
  team.storage.setItem(PROJECT,namedRobot('Comet',44));await assert.rejects(team.flush(),{name:'NotAllowedError'});
  setup.readOnly=false;
  await (await findRecovery(dir)).recover();
  assert.equal(JSON.parse(setup.contents).robot.mass,44);
  assert.equal(cal.commits,1);
  const next=await openFolder(dir);
  setup.contents='team version';
  next.storage.setItem(PROJECT,namedRobot('Comet',77));
  await assert.rejects(next.flush(),/Setup\/Setup.json.*outside Torque/);
  assert.equal(setup.contents,'team version');
  assert.equal(JSON.parse(dir.entries.get(FILE).contents).project.robot.mass,77);
  entryAt(dir,'Comet/Setup').entries.delete('Setup.json');await next.flush();
  assert.equal(JSON.parse(await readAt(dir,'Comet/Setup/Setup.json')).robot.mass,77);
});
test('timestamped Java and companions move together on rename without changing class names or unrelated files',async()=>{
  const dir=directory(),team=await openFolder(dir,{create:true});
  team.storage.setItem(PROJECT,namedRobot());
  const args={robotId:'robot-id',category:'Autonomous',name:'Auto.java',bytes:'class Auto {}',files:[{name:'Helper.java',bytes:'class Helper {}'}]};
  const first=await team.saveArtifact(args),second=await team.saveArtifact(args);
  assert.notEqual(first.path,second.path);
  assert.match(first.path,/^Comet\/Autonomous\/.*\/Auto.java$/);
  assert.equal(await team.hasArtifact({...args,path:first.path}),true);
  assert.equal(await readAt(dir,first.path),args.bytes);
  const helper=first.path.replace('Auto.java','Helper.java');
  assert.equal(await readAt(dir,helper),args.files[0].bytes);
  entryAt(dir,'Comet/Autonomous').entries.set('notes',file('Keep me'));
  team.storage.setItem(PROJECT,namedRobot('Atlas'));await team.flush();
  assert.equal(await readAt(dir,helper.replace('Comet','Atlas')),args.files[0].bytes);
  assert.equal(await readAt(dir,second.path.replace('Comet','Atlas')),args.bytes);
  assert.equal(await readAt(dir,'Comet/Autonomous/notes'),'Keep me');
  assert.equal(entryAt(dir,first.path),undefined);
  assert.equal(await team.hasArtifact({...args,path:first.path}),false);
  const moved=first.path.replace('Comet','Atlas');
  assert.equal(await team.hasArtifact({...args,path:moved}),true);
  const reopened=await openFolder(dir);
  assert.equal(await reopened.artifactPath({...args,path:first.path}),moved);
  assert.equal(await reopened.artifactPath({...args,path:moved}),moved);
  assert.equal(await reopened.artifactPath({...args,path:first.path.replace('Comet','..')}),null);
  assert.equal(await reopened.artifactPath({...args,path:helper}),null);
  entryAt(dir,helper.replace('Comet','Atlas')).contents='edited helper';
  assert.equal(await team.hasArtifact({...args,path:moved}),false);
  assert.equal(await reopened.artifactPath({...args,path:first.path}),null);
  for(const invalid of [{robotId:'missing'},{category:'../Setup'},{name:'../x'},{name:'a\\x'},{name:'Torque export.json'},{files:[{name:'AUTO.java',bytes:args.bytes}]}]){
    await assert.rejects(team.saveArtifact({...args,...invalid}));
  }
});

test('folder autosaves a portable calibration beside the full private calibration and respects outside edits',async t=>{
  globalThis.DeckCalibrationFile=require('../ui/calibration-file.js');
  t.after(()=>{delete globalThis.DeckCalibrationFile;});
  const dir=directory(),team=await openFolder(dir,{create:true});
  const save=async top=>{
    const p=JSON.parse(namedRobot());
    const data={controller:'ftc',robot:{drivetrain:'mecanum'},calibration:{hub:{serial:'private'},chassis:{turnTune:{standard:{at:'2026-12-31',top,least:.08,brake:.002,slowFrom:45,done:2}}}}};
    Object.assign(p,data);Object.assign(p.setups[0].data,data);
    team.storage.setItem(PROJECT,JSON.stringify(p));await team.flush();
  };
  const path='Comet/Calibrate/Calibration.torquecal';
  await save(.45);
  assert.equal(JSON.parse(await readAt(dir,path)).settings.turn.top,.45);
  await save(.75);
  const text=await readAt(dir,path);
  assert.doesNotMatch(text,/private/);
  assert.equal(JSON.parse(text).settings.turn.top,.75);
  const writer=await entryAt(dir,path).createWritable({mode:'exclusive'});await writer.write('outside');await writer.close();
  await assert.rejects(save(.8));
  assert.equal(await readAt(dir,path),'outside');
});
