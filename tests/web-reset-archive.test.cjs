'use strict';
// The mock handles are in-memory only. Never open a student's actual robot folder.
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const hash=data=>createHash('sha256').update(data).digest('hex');
let archiveFolder;
test.before(async()=>{
  ({archiveFolder}=await import('../web/reset-archive.js'));
});

function directory(){
  const nodes=new Map();
  function get(name,kind,create){
    if(!nodes.has(name)){
      if(!create)throw new DOMException('Missing','NotFoundError');
      nodes.set(name,kind==='directory'?directory():{
        kind:'file',contents:new Blob(),
        async getFile(){return this.contents;},
        async isSameEntry(other){return this===other;},
        async createWritable(){
          let data;
          return {
            write:async bytes=>{data=bytes;},
            close:async()=>{this.contents=new Blob([data]);},
            abort:async()=>{}
          };
        }
      });
    }
    if(nodes.get(name).kind!==kind)throw new DOMException('Wrong kind','TypeMismatchError');
    return nodes.get(name);
  }
  return {
    kind:'directory',nodes,keys:()=>nodes.keys(),
    async isSameEntry(other){return this===other;},
    async getDirectoryHandle(name,{create=false}={}){return get(name,'directory',create);},
    async getFileHandle(name,{create=false}={}){return get(name,'file',create);},
    async removeEntry(name,opts){
      assert.ok(!opts?.recursive);
      if(nodes.get(name).nodes?.size)throw new DOMException('Not empty','InvalidModificationError');
      nodes.delete(name);
    },
    child(name){return get(name,'directory',true);},
    put(name,data){get(name,'file',true).contents=new Blob([data]);},
    async read(name){return get(name,'file',false).contents.text();}
  };
}

const now=new Date(2026,11,15,9,7,6),stamp='2026-12-15 09-07-06';
function team(){
  const root=directory(),name='Practice robot',id='club';
  const robot=JSON.stringify({deckSimulation:2,torqueOwner:id,setupId:'42',setupName:name});
  const doc={id,torqueFolder:1,robotFolders:[{name,id:'42',hash:hash(robot)}]};
  const text=JSON.stringify(doc,null,2);
  const model=Buffer.from([255,0,1,188]),file=hash(model).slice(0,32)+'.glb';
  root.put('Torque.json',text);
  root.put('Torque autosave.json',JSON.stringify({torqueAutosave:1,workspace:doc,hash:hash(text)}));
  root.child(name).put('Robot.json',robot);
  root.child('Torque models').put(file,model);
  return {root,name,robot,doc,text,file,model};
}

test('verified reset moves the entire workspace and keeps previous backups and unrelated files',async()=>{
  const {root,name,robot,doc,text,file,model}=team();
  root.child('reset').child(stamp).put('Torque.json','previous');
  root.child('notes').put('Robot.json','unrelated');
  root.put('lesson.txt','keep');
  const {path}=await archiveFolder(root,doc,now);
  assert.equal(path,'reset/'+stamp+' (2)');
  assert.deepEqual([...root.keys()].sort(),['lesson.txt','notes','reset']);
  assert.equal(await root.child('notes').read('Robot.json'),'unrelated');
  assert.equal(await root.read('lesson.txt'),'keep');
  assert.equal(await root.child('reset').child(stamp).read('Torque.json'),'previous');
  const backup=root.child('reset').child(stamp+' (2)');
  assert.equal(await backup.read('Torque.json'),text);
  assert.deepEqual(JSON.parse(await backup.read('Torque autosave.json')).workspace,doc);
  assert.equal(await backup.child(name).read('Robot.json'),robot);
  const bytes=await (await backup.child('Torque models').getFileHandle(file)).getFile();
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()),model);
});

test('leaves unrelated files within owned directories alone',async()=>{
  const {root,name,doc}=team();
  root.child(name).put('notes.txt','keep');
  root.child('Torque models').put('model.glb','other file');
  await archiveFolder(root,doc,now);
  assert.deepEqual([...root.child(name).keys()],['notes.txt']);
  assert.deepEqual([...root.child('Torque models').keys()],['model.glb']);
});

test('the empty files a cut-off write leaves do not stop the reset, and stay where they are',async()=>{
  const {root,doc}=team(),empty='0'.repeat(32)+'.glb';
  root.child('Torque models').put(empty,'');
  root.put('Torque autosave.json','');
  await archiveFolder(root,doc,now);
  assert.deepEqual([...root.child('Torque models').keys()],[empty]);
  assert.ok(root.nodes.has('Torque autosave.json'));
  assert.ok(!root.nodes.has('Torque.json'));
});

test('never removes an empty unowned folder or overwrites an existing reset file',async()=>{
  const {root,doc}=team();
  const empty=root.child('Torque models');
  empty.nodes.clear();
  root.put('reset','unrelated');
  await assert.rejects(archiveFolder(root,doc,now));
  assert.equal(await root.read('reset'),'unrelated');
  assert.ok(root.nodes.has('Torque.json'));
  root.nodes.delete('reset');
  await archiveFolder(root,doc,now);
  assert.equal(root.nodes.get('Torque models'),empty);
});

test('refuses changed, missing, or foreign robot data',async()=>{
  for(const change of [
    ({root})=>root.put('Torque.json','{"id":"other"}'),
    ({root,name})=>root.child(name).put('Robot.json','{}'),
    ({root,name})=>root.child(name).nodes.delete('Robot.json'),
    ({root})=>root.put('Torque autosave.json','{"torqueAutosave":1}'),
    ({root,file})=>root.child('Torque models').put(file,'changed'),
    ({doc})=>{doc.robotFolders[0].name='../private';},
    ({doc})=>{doc.robotFolders[0].name='reset';},
    ({root,doc,name})=>{
      const body=JSON.stringify({deckSimulation:2,torqueOwner:'other',setupId:'42'});
      root.child(name).put('Robot.json',body);
      doc.robotFolders[0].hash=hash(body);
      root.put('Torque.json',JSON.stringify(doc));
    }
  ]){
    const data=team();
    change(data);
    await assert.rejects(archiveFolder(data.root,data.doc,now));
    assert.ok(data.root.nodes.has('Torque.json'));
    assert.ok(!data.root.nodes.has('reset'));
  }
});

test('no live file is removed when writing or verifying the archive fails',async()=>{
  for(const failure of ['denied','damaged','replaced']){
    const {root,doc,name,robot,text}=team();
    const reset=root.child('reset');
    const open=reset.getDirectoryHandle;
    reset.getDirectoryHandle=async(...args)=>{
      const target=await open(...args);
      const file=target.getFileHandle;
      target.getFileHandle=async(key,options)=>{
        const handle=await file(key,options);
        if(key==='Torque.json'&&options?.create){
          if(failure==='denied')throw new DOMException('No space','QuotaExceededError');
          if(failure==='replaced')root.child(name).put('Robot.json','new');
          if(failure==='damaged')handle.createWritable=async()=>({async write(){},async close(){}});
        }
        return handle;
      };
      return target;
    };
    await assert.rejects(archiveFolder(root,doc,now));
    assert.equal(await root.read('Torque.json'),text);
    assert.equal(await root.child(name).read('Robot.json'),failure==='replaced'?'new':robot);
  }
});

test('failed cleanup restores removed files and keeps the verified archive',async()=>{
  const {root,doc,name,robot,text,file}=team();
  root.removeEntry=async()=>{throw Error('Locked');};
  await assert.rejects(archiveFolder(root,doc,now),/backup is in reset/);
  for(const folder of [root,root.child('reset').child(stamp)]){
    assert.equal(await folder.read('Torque.json'),text);
    assert.equal(await folder.child(name).read('Robot.json'),robot);
    assert.ok(folder.child('Torque models').nodes.has(file));
  }
});

test('nested mirrors, export companions and custom fonts and themes are part of the verified backup',async()=>{
  const {openFolder,PROJECT}=await import('../web/folder.js');
  const root=directory(),folder=await openFolder(root,{create:true});
  const data={robot:{mass:12}},name='Luna';
  folder.storage.setItem(PROJECT,JSON.stringify({...data,setupId:'a',setupName:name,setups:[{id:'a',name,data}]}));
  const {path}=await folder.saveArtifact({robotId:'a',category:'Autonomous',name:'Auto.java',bytes:'class Auto {}',
    files:[{name:'Helper.java',bytes:'class Helper {}'}]});
  const version=path.split('/')[2];
  const model=root.child('Torque models');
  for(const ext of ['font','theme'])model.put(hash(ext).slice(0,32)+'.'+ext,ext);
  root.child(name).child('Autonomous').child(version).put('notes.txt','Keep me');
  await folder.archive((dir,doc)=>archiveFolder(dir,doc,now));
  const backup=root.child('reset').child(stamp),robot=backup.child(name);
  assert.equal(JSON.parse(await robot.child('Setup').read('Setup.json')).robot.mass,12);
  assert.equal(await robot.child('Autonomous').child(version).read('Helper.java'),'class Helper {}');
  assert.equal(await robot.child('Autonomous').child(version).read('Auto.java'),'class Auto {}');
  assert.deepEqual([...root.child(name).child('Autonomous').child(version).keys()],['notes.txt']);
  for(const ext of ['font','theme'])assert.equal(await backup.child('Torque models').read(hash(ext).slice(0,32)+'.'+ext),ext);
  assert.equal((await openFolder(backup)).id,folder.id);
});
