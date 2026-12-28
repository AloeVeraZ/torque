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
  return {data,keys:()=>data.keys(),getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,String(value)),removeItem:key=>data.delete(key)};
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

test('a temporary session adds to this browser’s settings, and brings everything to an empty browser library',()=>{
  const notes=v=>JSON.stringify(v);
  const session=store({'torque-web:configuration-notes':notes({'hub B\ncfg':{m:1},'hub A\ncfg':{m:3}}),
    'torque-web:debug-crashes':notes({B:'t2'}),'torque-web:zones':notes({pad2:0.2}),'torque-web:hub-seen':'true',
    'torque-web:profiles':'{"a":1}','torque-web:keyboard':'2','torque-web:preferred':'["s"]','torque-web:new-thing':'1',
    'torque-web:robots':'{"robots":[1]}','deck-simulation-project-v2':'{"p":1}','torque-camera':'{}'});
  const device=store({'torque-web:configuration-notes':notes({'hub A\ncfg':{m:2},'hub C\ncfg':{m:9}}),
    'torque-web:debug-crashes':notes({A:'t1'}),'torque-web:zones':'not a map','torque-web:hub-seen':'false',
    'torque-web:profiles':'old','torque-web:keyboard':'0','torque-web:preferred':'["b"]'});
  save.keepTemporary(session,device);
  assert.deepEqual(Object.fromEntries(device.data),{
    // Maps keep every robot's entries; the session's entry wins where both have one.
    'torque-web:configuration-notes':notes({'hub A\ncfg':{m:3},'hub C\ncfg':{m:9},'hub B\ncfg':{m:1}}),
    'torque-web:debug-crashes':notes({A:'t1',B:'t2'}),'torque-web:zones':'not a map','torque-web:hub-seen':'true',
    // The browser's own choices stay; what it never had arrives.
    'torque-web:profiles':'old','torque-web:keyboard':'0','torque-web:preferred':'["b"]','torque-web:new-thing':'1'});
  const library=store();
  save.keepTemporary(session,library,true);
  assert.deepEqual(Object.fromEntries(library.data),Object.fromEntries(session.data));
});

test('a rollback in a full browser takes the new keys out first, so a larger original fits back',()=>{
  // A quota in characters, as localStorage counts.
  function quota(values,room){
    const s=store(values),used=()=>[...s.data].reduce((n,[k,v])=>n+k.length+v.length,0),set=s.setItem;
    s.setItem=(k,v)=>{const old=s.data.get(k);set(k,v);if(used()>room){if(old===undefined)s.data.delete(k);else s.data.set(k,old);
      throw new DOMException('Full','QuotaExceededError');}};
    return s;
  }
  const big=JSON.stringify({['hub A\ncfg']:'x'.repeat(100)});
  const session=store({'torque-web:configuration-notes':'{}','torque-web:a':'y'.repeat(90),'torque-web:b':'z'.repeat(90)});
  const browser=quota({'torque-web:configuration-notes':big},big.length+160);
  assert.throws(()=>save.keepTemporary(session,browser),{name:'QuotaExceededError'});
  assert.deepEqual(Object.fromEntries(browser.data),{'torque-web:configuration-notes':big});
  // A browser library (all): a robots key whose session copy is smaller is written first, so its original only fits back once
  // every key written after it has gone too.
  const K='torque-debug-devices',large='x'.repeat(100);
  const library=quota({[K]:large},K.length+large.length+95);
  assert.throws(()=>save.keepTemporary(store({[K]:'s','torque-web:a':'y'.repeat(90),'torque-web:b':'z'.repeat(150)}),library,true),{name:'QuotaExceededError'});
  assert.deepEqual(Object.fromEntries(library.data),{[K]:large},'the original is back, whole');
  // A write that fails changes nothing, so the original stays.
  const tight=store({'torque-web:hub-seen':'false'});
  tight.setItem=()=>{throw new DOMException('Full','QuotaExceededError');};
  assert.throws(()=>save.keepTemporary(store({'torque-web:hub-seen':'true'}),tight),{name:'QuotaExceededError'});
  assert.equal(tight.getItem('torque-web:hub-seen'),'false');
  // An original that no longer fits back is never dropped without saying so.
  const shrinking=store({'torque-web:hub-seen':'false'}),set=shrinking.setItem;
  let writes=0;
  shrinking.setItem=(k,v)=>{if(++writes>1)throw new DOMException('Full','QuotaExceededError');set(k,v);};
  assert.throws(()=>save.keepTemporary(store({'torque-web:hub-seen':'true','torque-web:x':'1'}),shrinking),
    /couldn’t put back torque-web:hub-seen/);
});

test('the prompt refuses while another Torque tab holds storage open',async()=>{
  const {onlyTab}=await import('../web/restart.js');
  const held=[];
  const saved=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{query:async()=>({held})}}});
  try{
    held.push({name:'torque-web:storage'},{name:'torque-folder-write'});
    await onlyTab();
    held.push({name:'torque-web:storage'});
    await assert.rejects(onlyTab(),/Close the other Torque tabs/);
  }finally{if(saved)Object.defineProperty(globalThis,'navigator',saved);else delete globalThis.navigator;}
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


test('a browser error reaches the student as a plain sentence, never Chrome’s own text',async()=>{
  const {plainError}=await import('../web/file-access.js');
  const chrome=name=>new DOMException("Failed to execute 'createWritable' on 'FileSystemFileHandle': The object can not be modified.",name);
  assert.match(plainError(chrome('NoModificationAllowedError'),'x'),/^Another program, such as OneDrive or antivirus, is holding the file\./);
  assert.equal(plainError(chrome('InvalidModificationError'),'x'),plainError(chrome('NoModificationAllowedError'),'x'));
  assert.match(plainError(chrome('NotAllowedError'),'x'),/^Allow Torque to use the folder/);
  assert.equal(plainError(chrome('AbortError'),'Torque couldn’t save.'),'Torque couldn’t save.');
  assert.equal(plainError(TypeError('x is undefined'),'Torque couldn’t save.'),'Torque couldn’t save.');
  assert.equal(plainError(Error('Torque.json changed outside this tab.'),'x'),'Torque.json changed outside this tab.');
  assert.equal(plainError(Object.assign(Error('Another tab.'),{name:'TorqueFolderChanged'}),'x'),'Another tab.');
});

test('a folder owns its settings, controller data and appearance files before the UI starts',async()=>{
  const {preferences,preferenceSeed}=await import('../web/preferences.js');
  const {appearanceItem}=await import('../web/appearance.js');
  const {openFolder}=await import('../web/folder.js');
  const browser=store({'torque-app-colour':'purple','deck-theme':'light','torque-web:keyboard':'2'});
  const session=store({'torque-app-colour':'orange','deck-theme':'dark','torque-web:keyboard':'1','torque-sim-scene':'forest'});
  const dir=disk('Team');
  const font={name:'Trial',data:Uint8Array.of(7,6,5),variable:false};
  global.window={TorqueTemporary:{storage:session},localStorage:browser};
  const mount=async folder=>{
    global.window={TorqueWorkspace:folder,localStorage:browser};
    await preferences(()=>assert.fail('A folder cannot link a separate preferences file'));
    return window.TorquePreferenceStorage;
  };
  try{
    await preferences(()=>assert.fail('A temporary session cannot link a preferences file'));
    assert.equal(window.TorquePreferenceStorage,session);
    const imported=await appearanceItem('fonts','save',font);
    session.setItem('torque-font',imported.id);
    const a=await openFolder(dir,{create:true,seed:preferenceSeed(session)});
    const prefs=await mount(a);
    assert.equal(prefs.getItem('torque-app-colour'),'orange');
    assert.equal(prefs.getItem('torque-font'),imported.id);
    assert.equal(a.storage.getItem('torque-web:keyboard'),'1');
    assert.deepEqual(await appearanceItem('fonts','list'),[imported]);
    prefs.setItem('torque-sim-scene','space');
    a.storage.setItem('torque-web:keyboard','3');
    await a.flush();
    assert.equal(JSON.parse(a.snapshot()).settings['torque-web:preferences']['torque-sim-scene'],'space');
    assert.equal(browser.getItem('torque-web:keyboard'),'2');
    assert.equal(browser.getItem('torque-sim-scene'),null);
    assert.equal(session.getItem('torque-sim-scene'),'forest');
    const blank=await openFolder(disk('Other'),{create:true});
    assert.equal((await mount(blank)).getItem('torque-app-colour'),null);
    assert.equal(blank.storage.getItem('torque-web:keyboard'),null);
    assert.deepEqual(await appearanceItem('fonts','list'),[]);
    const reopened=await openFolder(dir,{create:true,seed:{getItem:()=>assert.fail(),prepareAppearance:()=>assert.fail()}});
    assert.equal((await mount(reopened)).getItem('torque-sim-scene'),'space');
    assert.equal(reopened.storage.getItem('torque-web:keyboard'),'3');
    assert.deepEqual(await appearanceItem('fonts','list'),[imported]);
    await appearanceItem('fonts','remove',imported.id);
    await reopened.flush();
    assert.deepEqual(await appearanceItem('fonts','list'),[]);
  }finally{delete global.window;}
});
