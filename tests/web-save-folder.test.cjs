'use strict';
// The folder prompt's storage moves (web/save-folder.js) and the place it hands on (web/resume.js), with doubles only.
const test=require('node:test');
const assert=require('node:assert/strict');
let save,createResume;
test.before(async()=>{
  save=await import('../web/save-folder.js');
  ({createResume}=await import('../web/resume.js'));
});

const missing=()=>new DOMException('Missing','NotFoundError');
function folder(names=[],{fail}={}){
  const asked=[];
  return {asked,name:'Team',async getFileHandle(name,options){
    asked.push([name,options]);
    if(fail)throw fail;
    if(options?.create)throw Error('The prompt must not write here.');
    if(!names.includes(name))throw missing();
    return {name};
  }};
}
function store(values={}){
  const data=new Map(Object.entries(values));
  return {data,keys:()=>data.keys(),getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value))};
}

test('a folder holds robots when it has Torque.json or an autosave to recover',async()=>{
  assert.equal(await save.holdsRobots(folder(['Torque.json'])),true);
  assert.equal(await save.holdsRobots(folder(['Torque autosave.json'])),true);
  assert.equal(await save.holdsRobots(folder(['Robot.json','notes.txt'])),false);
  const denied=new DOMException('Denied','NotAllowedError');
  await assert.rejects(save.holdsRobots(folder([],{fail:denied})),denied);
});

test('a folder that holds robots is never written to and the session is left as it was',async()=>{
  const dir=folder(['Torque.json']),seed=store({'deck-simulation-project-v2':'{}'});
  let assets=0;
  assert.equal(await save.carryToFolder(dir,{seed,asset:()=>{assets++;}}),null);
  assert.ok(dir.asked.every(([,options])=>!options?.create));
  assert.equal(assets,0);
  assert.equal(seed.getItem('deck-simulation-project-v2'),'{}');
});

test('this browser holds robots when it has a project or saved robot addresses',()=>{
  assert.equal(save.browserHoldsRobots(store()),false);
  assert.equal(save.browserHoldsRobots(store({'torque-web:robots':'{"version":2,"robots":[],"lastId":null}'})),false);
  assert.equal(save.browserHoldsRobots(store({'torque-web:robots':'{"version":2,"robots":[{"id":"a"}]}'})),true);
  assert.equal(save.browserHoldsRobots(store({'deck-simulation-project-v2':'{}'})),true);
  assert.equal(save.browserHoldsRobots(store({'deck-simulation-project-v1':'{}'})),true);
  // An unreadable library is someone's robots too.
  assert.equal(save.browserHoldsRobots(store({'torque-web:robots':'{'})),true);
});

test('a temporary session keeps its device settings for a folder, and everything for a browser library',()=>{
  const session=store({'torque-web:profiles':'{"a":1}','torque-web:hub-seen':'[]','torque-web:robots':'{"robots":[1]}',
    'deck-simulation-project-v2':'{"p":1}','torque-camera':'{}'});
  const device=store({'torque-web:profiles':'old'});
  save.keepTemporary(session,device);
  assert.deepEqual(Object.fromEntries(device.data),{'torque-web:profiles':'{"a":1}','torque-web:hub-seen':'[]'});
  const library=store();
  save.keepTemporary(session,library,true);
  assert.deepEqual(Object.fromEntries(library.data),Object.fromEntries(session.data));
});

test('the place moves to the storage Torque reopens in, with an owner no tab holds',()=>{
  const local=store();
  global.window={};global.localStorage=local;
  global.document={querySelector:()=>({before(){}}),createElement:()=>({}),addEventListener(){}};
  global.addEventListener=()=>{};
  try{
    // A temporary session never saved its place, so it is read from the view when it moves.
    window.TorqueTemporary={};
    const resume=createResume(null);
    resume.attach({capture:page=>({flowStep:page==='setup'?'robot':undefined,setupFocus:'x'})});
    resume.navigate('setup');
    resume.carry('1234');
    const record=JSON.parse(local.getItem('torque-web:resume:1234'));
    assert.equal(record.page,'setup');assert.equal(record.open,true);assert.equal(record.flowStep,'robot');
    assert.match(record.owner,/^[0-9a-f-]{36}$/);
    assert.equal(local.getItem('torque-web:resume:browser'),null,'A temporary session keeps no record of its own.');
    resume.navigate('drive');resume.carry(null);
    assert.equal(JSON.parse(local.getItem('torque-web:resume:browser')).open,false);
  }finally{delete global.window;delete global.localStorage;delete global.document;delete global.addEventListener;}
});

// Real folder writes, as tests/web-folder.test.cjs fakes them. readOnly names a file the folder refuses to write.
function disk(name,readOnly=''){
  const entries=new Map();
  const file=()=>({contents:'',async isSameEntry(o){return this===o;},async getFile(){return new Blob([this.contents]);},
    async createWritable(){
      if(this.readOnly)throw new DOMException('Read only','NotAllowedError');
      let pending;return {write:async d=>{pending=d;},close:async()=>{this.contents=pending;},abort:async()=>{}};
    }});
  const dir={name,entries,keys:()=>entries.keys(),async isSameEntry(o){return this===o;},
    async getFileHandle(key,{create=false}={}){
      if(!entries.has(key)){if(!create)throw missing();entries.set(key,Object.assign(file(),{readOnly:key===readOnly}));}
      return entries.get(key);
    },
    async getDirectoryHandle(key,{create=false}={}){
      if(!entries.has(key)){if(!create)throw missing();entries.set(key,disk(key));}
      return entries.get(key);
    }};
  return dir;
}

test('a folder move that stops part-way is linked on the retry, never called someone else’s',async()=>{
  const seed=store({'torque-web:robots':JSON.stringify({version:2,robots:[],lastId:null}),'deck-simulation-start-v1':'{"x":1}'});
  // Torque.json can't be written: the autosave holding the session is already there.
  const dir=disk('Team','Torque.json');
  await assert.rejects(save.carryToFolder(dir,{seed,asset:async()=>null}),{name:'NotAllowedError'});
  const autosave=JSON.parse(await (await dir.entries.get('Torque autosave.json').getFile()).text());
  assert.deepEqual(autosave.workspace.settings,{'deck-simulation-start-v1':{x:1}});
  // The page remembers it carried there, so the retry links it (the start screen then offers the autosave).
  assert.equal(await save.carryToFolder(dir,{seed,asset:async()=>null},dir),'ours');
  // Another page, or another folder it carried to, still sees robots that are not this session's.
  assert.equal(await save.carryToFolder(dir,{seed,asset:async()=>null}),null);
  assert.equal(await save.carryToFolder(dir,{seed,asset:async()=>null},disk('Other')),null);
});

test('a browser move that stops part-way puts this browser back as it was',()=>{
  const session=store({'torque-web:profiles':'new','torque-web:robots':'{"robots":[1]}','deck-simulation-project-v2':'{"p":1}'});
  const full=store({'torque-web:profiles':'old'});
  // Room for two entries: the third write fails.
  full.removeItem=key=>full.data.delete(key);
  const set=full.setItem;
  full.setItem=(key,value)=>{if(!full.data.has(key)&&full.data.size>=2)throw new DOMException('Full','QuotaExceededError');set(key,value);};
  assert.throws(()=>save.keepTemporary(session,full,true),{name:'QuotaExceededError'});
  assert.deepEqual(Object.fromEntries(full.data),{'torque-web:profiles':'old'});
  assert.equal(save.browserHoldsRobots(full),false,'so the retry is not told this browser has robots');
});

