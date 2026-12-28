'use strict';
// Exercise the web file bridge without launching Torque, opening a real file
// picker or granting access to a user's files.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {webcrypto:crypto} = require('node:crypto');
const {File} = require('node:buffer');
const source = require('node:fs').readFileSync(require.resolve('../web/files.js'), 'utf8');

function fileHandle(name, text = '') {
  let version = 0;
  return {
    name,
    async isSameEntry(other) { return this === other; },
    queryPermission: async () => 'granted',
    getFile: async () => new File([text], name, {lastModified:version}),
    async createWritable() {
      let next;
      return {write: async value => { next = value; }, close: async () => { text = next; version++; }, abort:async () => {}};
    }
  };
}
// IndexedDB keeps a copy of what it is given, not the object itself.
const copy = v => v?.outputs ? {...v, outputs:v.outputs.map(o => ({...o}))} : v;
function browser() {
  const files = new Map(), records = new Map(), store = {fails:0, broken:false, opens:0};
  const folder = {
    name:'java',
    async getDirectoryHandle() { return this; },
    async getFileHandle(name, opts) {
      if (!files.has(name)) {
        if (!opts?.create) throw Object.assign(Error(),{name:'NotFoundError'});
        files.set(name,fileHandle(name));
      }
      return files.get(name);
    }
  };
  const db = {
    transaction() {
      if (store.broken) throw new DOMException('Closed','InvalidStateError');
      const tx = {objectStore: () => ({
        put: (value,key) => ({result:records.set(key,copy(value))}),
        delete: key => ({result:records.delete(key)}),
        get: key => ({result:copy(records.get(key))}),
        getAllKeys: () => ({result:[...records.keys()]}),
        getKey: key => ({result:records.has(key) ? key : undefined})
      })};
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  const indexedDB = {open() {
    store.opens++;
    const request = {result:db};
    queueMicrotask(() => {
      if (store.fails-- > 0) { request.error = new DOMException('Full','QuotaExceededError'); request.onerror(); }
      else request.onsuccess();
    });
    return request;
  }};
  const window = {
    showSaveFilePicker: ({suggestedName}) => folder.getFileHandle(suggestedName,{create:true}),
    showDirectoryPicker: async () => folder,
    DeckRobotFormats:require('../ui/sim-robot-formats.js'),
    DeckUrdf:require('../ui/sim-urdf.js'),
    DeckTestRobot:require('../ui/sim-test-robot.js'),
    TorqueModel:require('../src/sim-geometry.cjs')
  };
  vm.runInNewContext(source,{window,indexedDB,crypto,navigator:{},Uint8Array,TextEncoder,DOMException});
  return {window,files,store,db,...window.TorqueFiles};
}
test('checkpoints preserve packed CAD, serialize changes and detect external edits', async () => {
  const {simFile,files} = browser(), setupId = 'preset:example';
  const text = JSON.stringify({deckSimulation:2, modelData:'abc'});
  const saved = await simFile('project-save',{setupId,text});
  const handle = files.get(saved.name);
  const check = value => simFile('project-checkpoint',{setupId,calibration:{value},robot:{name:'one'}});
  await Promise.all([check(1),check(2)]);
  assert.deepEqual(JSON.parse(await (await handle.getFile()).text()),{
    deckSimulation:2,modelData:'abc',calibration:{value:2},robot:{name:'one'}
  });
  const stream = await handle.createWritable();
  await stream.write(text);
  await stream.close();
  await assert.rejects(check(3),/changed outside/);
  assert.equal(await (await handle.getFile()).text(),text);
});
test('Save file… suggests the robot’s own name, and a robot moved to a new setup takes its linked file along', async () => {
  const {simFile,files} = browser(), text = JSON.stringify({deckSimulation:2});
  assert.equal((await simFile('project-save',{setupId:'a',name:'Bot 1.5',text})).name,'Bot 1.5.json');
  assert.equal((await simFile('project-save',{setupId:'b',text})).name,'Torque robot.json');
  const check = setupId => simFile('project-checkpoint',{setupId,calibration:{},robot:{name:'moved'}});
  await simFile('project-move',{from:'a',to:'c'});
  assert.equal(await check('a'),null);
  assert.equal((await check('c')).name,'Bot 1.5.json');
  assert.equal(JSON.parse(await (await files.get('Bot 1.5.json').getFile()).text()).robot.name,'moved');
  await simFile('project-move',{from:'none','to':'d'});
  assert.equal(await check('d'),null);
});
test('opening a project grants checkpoint access only after a one-time token is bound', async () => {
  const {simFile,window} = browser(), setupId = 'new';
  const handle = fileHandle('test.json','{"deckSimulation":1}');
  window.showOpenFilePicker = async () => [handle];
  const {openToken} = await simFile('project-open');
  const check = () => simFile('project-checkpoint',{setupId,robot:{},calibration:{}});
  assert.equal(await check(),null);
  await simFile('project-bind',{openToken,setupId});
  await assert.rejects(simFile('project-bind',{openToken,setupId}),/again/);
  assert.equal((await check()).name,'test.json');
  const second = await simFile('project-open');
  await simFile('project-bind',{openToken:second.openToken,setupId:'other'});
  assert.equal(await check(),null);
});
test('a checkpoint that fails by itself opens no dialog over Stop; a save the student pressed does', async () => {
  const {simFile,files,window} = browser(), help = [], text = JSON.stringify({deckSimulation:2});
  window.TorqueAccessHelp = e => help.push(e.name);
  const {name} = await simFile('project-save',{setupId:'a',text}), gone = async () => { throw Object.assign(Error(),{name:'NotFoundError'}); };
  Object.assign(files.get(name),{getFile:gone,createWritable:gone});
  // Calibrate's own notice shows this message, so it is Torque's sentence and not the browser's.
  window.TorquePlainError = (await import('../web/file-access.js')).plainError;
  await assert.rejects(simFile('project-checkpoint',{setupId:'a',calibration:{},robot:{}}),{name:'NotFoundError',message:/^A file Torque needs is missing\./});
  assert.deepEqual(help,[]);
  await assert.rejects(simFile('project-save',{setupId:'a',text}),{name:'NotFoundError'});
  assert.deepEqual(help,['NotFoundError']);
});
test('cancelling a picker is distinct from a failed write', async () => {
  const {simFile,window} = browser();
  const abort = async () => { throw Object.assign(Error('aborted'),{name:'AbortError'}); };
  window.showDirectoryPicker = window.showOpenFilePicker = window.showSaveFilePicker = abort;
  assert.equal(await simFile('project-open'),null);
  assert.equal(await simFile('code-save',{text:'example'}),null);
  assert.equal(await simFile('teamcode-save',{files:{'Example.java':'example'}}),null);
  assert.equal(await simFile('export-save',{key:'a',format:'java',text:'example',keep:true}),null);
  // The page can't tell a cancel from the browser's block on Documents itself, so the toast says it conditionally.
  const toasts = [];
  window.toast = text => toasts.push(text);
  assert.equal(await simFile('teamcode-save',{files:{'Example.java':'example'}}),null);
  assert.deepEqual(toasts,['If your browser said it can’t open that folder, choose or make a folder inside it, such as Documents → Torque.']);
  window.showSaveFilePicker = async () => ({createWritable:abort});
  await assert.rejects(simFile('code-save',{text:'example'}),/aborted/);
});
test('selected meshes resolve alongside a URDF and CAD round trips by content hash', async () => {
  const {simFile,simDropPath} = browser();
  const mesh = new File(['abc'],'base.stl');
  const robot = new File(['<robot name="test"><link name="base"><visual><geometry><mesh filename="package://demo/meshes/base.stl"/></geometry></visual></link></robot>'],'robot.urdf');
  const file = simDropPath(mesh,[mesh,robot]);
  assert.ok(file.endsWith('/robot.urdf'));
  const result = await simFile('model-drop',{file});
  assert.equal(result.kind,'urdf');
  const {bytes} = result.files[0];
  assert.equal(new TextDecoder().decode(bytes),'abc');
  const {id} = await simFile('model-save',{name:'robot.glb',bytes});
  assert.equal(id,'ba7816bf8f01cfea414140de5dae2223.glb');
  assert.deepEqual((await simFile('model-read',id)).bytes,bytes);
  await assert.rejects(simFile('model-drop',{file}),/again/);
  assert.ok((await simFile('test-robot')).triangles > 0);
});
test('a kept route updates its own file without replacing student Python actions', async () => {
  const {simFile,files} = browser();
  files.set('robot_actions.py',fileHandle('robot_actions.py','student'));
  const data = {format:'motionmodule',key:'route',name:'autonomous.py',text:'first',keep:true,
    companion:{name:'robot_actions.py',text:'generated'}};
  assert.equal((await simFile('export-save',data)).created,undefined);
  assert.equal((await simFile('export-status',data)).name,data.name);
  await simFile('export-update',{...data,text:'second'});
  assert.equal(await (await files.get(data.name).getFile()).text(),'second');
  assert.equal(await (await files.get('robot_actions.py').getFile()).text(),'student');
  await simFile('export-forget',data);
  assert.equal(await simFile('export-update',data),null);
});
test('kept Java exports stop on class rename or same-size external edits', async () => {
  const {simFile,files,window} = browser();
  const handle = fileHandle('chosen.java');
  window.showSaveFilePicker = async () => handle;
  const data = {key:'route',format:'java',name:'First.java',text:'start',keep:true};
  await simFile('export-save',data);
  for (const text of ['abc','éxy']) await simFile('export-update',{...data,text});
  await assert.rejects(simFile('export-update',{...data,name:'Second.java'}),/class name changed/);
  assert.equal(await (await handle.getFile()).text(),'éxy');
  const editor = await handle.createWritable();
  await editor.write('mine');
  await editor.close();
  await assert.rejects(simFile('export-update',data),/chosen.java changed/);
  assert.equal(await (await handle.getFile()).text(),'mine');
  assert.equal(files.size,0);
});
test('a concurrent edit after preflight aborts the pending automatic write', async () => {
  const {simFile,files} = browser();
  const data = {key:'route',format:'pp',name:'Route.pp',text:'start',keep:true};
  await simFile('export-save',data);
  const handle = files.get(data.name), open = handle.createWritable;
  handle.createWritable = async () => {
    const editor = await open();
    await editor.write('editing');
    await editor.close();
    return open();
  };
  await assert.rejects(simFile('export-update',{...data,text:'next'}),/Route.pp changed/);
  assert.equal(await (await handle.getFile()).text(),'editing');
});
test('an OnBot export asks before it replaces a changed file in the folder, and No writes nothing', async () => {
  const {window,simFile,files} = browser(), asked = [], read = async name => (await files.get(name).getFile()).text();
  let answer = false;
  window.confirm = text => { asked.push(text); return answer; };
  const data = {key:'route',format:'onbot',name:'Auto.java',text:'one',keep:true,beside:[{name:'Check.java',text:'check'}]};
  await simFile('export-save',data);
  await simFile('export-save',{...data,text:'two'}); // as this route left it
  assert.equal(asked.length,0);
  files.set('Check.java',fileHandle('Check.java','the team’s work'));
  assert.equal(await simFile('export-save',{...data,text:'three'}),null);
  assert.match(asked[0],/^Replace Check\.java in this folder\?/);
  assert.deepEqual([await read('Auto.java'),await read('Check.java')],['two','the team’s work']);
  answer = true;
  await simFile('export-save',{...data,text:'three'});
  assert.deepEqual([await read('Auto.java'),await read('Check.java')],['three','check']);
});
test('kept OnBot exports check every file before replacing the main file', async () => {
  const {window,simFile,files} = browser();
  window.confirm = () => true;
  const data = {key:'route',format:'onbot',name:'FirstAuto.java',text:'start',keep:true,
    beside:[{name:'Check.java',text:'check'}]};
  await simFile('export-save',data);
  await simFile('export-update',{...data,text:'next',beside:[{name:'Check.java',text:'updated'}]});
  const first = files.get(data.name), check = files.get('Check.java');
  assert.equal(await (await check.getFile()).text(),'updated');
  await simFile('export-save',{...data,key:'another',name:'OtherAuto.java'});
  await assert.rejects(simFile('export-update',data),/Check.java changed/);
  assert.equal(await (await first.getFile()).text(),'next');
  assert.equal(await (await check.getFile()).text(),'check');
});
test('TeamCode preserves existing actions and rejects invalid package paths', async () => {
  const {simFile,files} = browser();
  files.set('Actions.java',fileHandle('Actions.java','student'));
  const result = await simFile('teamcode-save',{files:{'team/Actions.java':'generated','team/Run.java':'run'},keep:['team/Actions.java']});
  assert.equal(result.count,1);
  assert.equal(await (await files.get('Actions.java').getFile()).text(),'student');
  await assert.rejects(simFile('teamcode-save',{files:{'../Run.java':'bad'}}),/Invalid/);
});
test('TeamCode asks before it replaces a file the team changed, and No writes nothing', async () => {
  const {window,simFile,files} = browser(), asked = [], read = async name => (await files.get(name).getFile()).text();
  let answer = false;
  window.confirm = text => { asked.push(text); return answer; };
  const data = n => ({files:{'team/Actions.java':'actions'+n,'team/Run.java':'run'+n,'team/Auto.java':'auto'+n},keep:['team/Actions.java']});
  await simFile('teamcode-save',data(1));
  await simFile('teamcode-save',data(2));
  assert.equal(asked.length,0);
  files.set('Actions.java',fileHandle('Actions.java','student actions'));
  files.set('Auto.java',fileHandle('Auto.java','student auto'));
  assert.equal(await simFile('teamcode-save',data(3)),null);
  assert.deepEqual(asked,['Replace Auto.java in this folder? If someone on your team changed it, that work is lost.']);
  assert.deepEqual([await read('Actions.java'),await read('Run.java'),await read('Auto.java')],['student actions','run2','student auto']);
  answer = true;
  await simFile('teamcode-save',data(3));
  assert.deepEqual([await read('Actions.java'),await read('Run.java'),await read('Auto.java')],['student actions','run3','auto3']);
});
test('TeamCode asks before one route’s export replaces the files another route’s autonomous uses, and names both', async () => {
  const {window,simFile,files} = browser(), asked = [], read = async name => (await files.get(name).getFile()).text();
  let answer = false;
  window.DeckSimFtc = require('../ui/sim-ftc.js');
  window.confirm = text => { asked.push(text); return answer; };
  const data = (route,cls,n) => ({files:{'team/RouteActions.java':`/**\n * Action slots for "${route}", generated by Torque. ${n}\n */`,[`team/${cls}Auto.java`]:cls+n}});
  await simFile('teamcode-save',data('Red','Red',1));
  await simFile('teamcode-save',data('Red','Red',2));
  assert.deepEqual(asked,[]);
  assert.equal(await simFile('teamcode-save',data('Blue','Blue',1)),null);
  assert.equal(asked.length,1);assert.match(asked[0],/route “Red”.*“Blue”/s);
  assert.match(await read('RouteActions.java'),/"Red".* 2/);assert.equal(files.has('BlueAuto.java'),false);
  answer = true;
  await simFile('teamcode-save',data('Blue','Blue',1));
  assert.match(await read('RouteActions.java'),/"Blue"/);assert.equal(asked.length,2);
});
test('TeamCode still exports when the browser storage is unavailable, and asks instead of guessing', async () => {
  const {window,simFile,files,store} = browser(), asked = [];
  store.broken = true;
  window.confirm = text => { asked.push(text); return true; };
  await simFile('teamcode-save',{files:{'team/Run.java':'one'}});
  await simFile('teamcode-save',{files:{'team/Run.java':'two'}});
  assert.equal(asked.length,1);
  assert.equal(await (await files.get('Run.java').getFile()).text(),'two');
});
test('an automatic export that could not write its second file updates both at the next change', async () => {
  const {window,simFile,files} = browser(), read = async name => (await files.get(name).getFile()).text();
  window.confirm = () => true;
  const data = text => ({key:'route',format:'onbot',name:'Auto.java',text,keep:true,beside:[{name:'Check.java',text:'check '+text}]});
  await simFile('export-save',data('one'));
  const check = files.get('Check.java'), open = check.createWritable;
  check.createWritable = async () => { check.createWritable = open; throw new DOMException('Busy','NoModificationAllowedError'); };
  await assert.rejects(simFile('export-update',data('two')),{name:'NoModificationAllowedError'});
  await simFile('export-update',data('three'));
  assert.deepEqual([await read('Auto.java'),await read('Check.java')],['three','check three']);
});
test('an automatic export asks for the file again after a reload, and a refusal opens no dialog', async () => {
  const {window,simFile,files} = browser(), help = [], data = text => ({key:'route',format:'pp',name:'Route.pp',text,keep:true});
  window.TorqueAccessHelp = e => help.push(e.name);
  window.TorquePlainError = (await import('../web/file-access.js')).plainError;
  await simFile('export-save',data('one'));
  const handle = files.get('Route.pp'), getFile = handle.getFile;
  let granted = false, answer = 'denied';
  handle.queryPermission = async () => granted ? 'granted' : 'prompt';
  handle.requestPermission = async () => { granted = answer === 'granted'; return answer; };
  handle.getFile = async () => { if (!granted) throw new DOMException('The request is not allowed','NotAllowedError'); return getFile(); };
  await assert.rejects(simFile('export-update',data('two')),{name:'NotAllowedError',message:/^Allow Torque /});
  assert.deepEqual(help,[]);
  answer = 'granted';
  await simFile('export-update',data('two'));
  assert.equal(await (await handle.getFile()).text(),'two');
});
test('file storage that failed to open, or that the browser closed, is opened again', async () => {
  const {simFile,store,db} = browser(), id = '0'.repeat(32)+'.glb';
  store.fails = 1;
  await assert.rejects(simFile('model-read',id),{name:'QuotaExceededError'});
  assert.equal(await simFile('model-read',id),null);
  db.onclose?.();
  assert.equal(await simFile('model-read',id),null);
  assert.equal(store.opens,3);
});
test('browser glTF assets stay embedded, including nested image and buffer requests', async () => {
  const code = require('node:fs').readFileSync(require.resolve('../ui/sim-robot-model.js'),'utf8');
  const context = {
    deck:{web:true},location:{origin:'https://example.test'},TextDecoder,
    DeckThree:{
      THREE:{LoadingManager:class { setURLModifier(fn) { this.resolveURL = fn; } }},
      GLTFLoader:class {
        constructor(manager) { this.manager = manager; }
        setMeshoptDecoder() {}
        parse(buffer,path,done) {
          const geometry = this.manager.resolveURL(new TextDecoder().decode(buffer));
          done({scene:{traverse(fn) { fn({isMesh:true,geometry}); }}});
        }
      }
    }
  };
  vm.runInNewContext(code,context);
  const parse = url => context.DeckRobotModel.fromGlb(new TextEncoder().encode(url));
  for (const url of ['http://camera.local/status.json','textures/a.png','data:text/html;base64,AA==','blob:https://elsewhere.test/a'])
    await assert.rejects(parse(url),/embedded/);
  for (const url of ['data:application/octet-stream;base64,AA==','data:image/png;base64,AA==','blob:https://example.test/a'])
    assert.equal(await parse(url),url);
  // A damaged file, or a glTF with no scene in it, says what to do and not what the loader stumbled on.
  for (const parseFile of [() => { throw RangeError('Offset is outside the bounds of the DataView'); },(buffer,path,done) => done({})]) {
    context.DeckThree.GLTFLoader.prototype.parse = parseFile;
    await assert.rejects(parse('x'),/^Error: Torque could not read that file\. .*Export it again from your CAD as STEP or GLB\.$/);
  }
});
test('retiring stubs a second time keeps the older RobotActions.java.bak too', async () => {
  const {window,simFile,files} = browser(), read = async name => (await files.get(name).getFile()).text();
  window.DeckSimFtc = {retireStubs:text => ({removed:['lift'], text:text+' retired'})};
  files.set('RobotActions.java',fileHandle('RobotActions.java','first'));
  const data = {files:{'team/RobotActions.java':'generated'},keep:['team/RobotActions.java'],retire:{'team/RobotActions.java':['lift']}};
  await simFile('teamcode-save',data);
  await simFile('teamcode-save',data);
  assert.deepEqual([await read('RobotActions.java.bak'),await read('RobotActions.java.bak2')],['first retired','first']);
});
function failsOnce(files,name) {
  const handle = files.get(name) || fileHandle(name), open = handle.createWritable;
  handle.createWritable = async () => { handle.createWritable = open; throw Error('Full'); };
  files.set(name,handle);
}
test('an incomplete export to a second folder leaves automatic updates pointing at the first',async()=>{
  const a=browser(),b=browser(),data=n=>({key:'route',format:'onbot',name:'Auto.java',text:'auto'+n,keep:true,beside:[{name:'Check.java',text:'check'+n}]});
  await a.simFile('export-save',data(1));
  a.window.showDirectoryPicker=b.window.showDirectoryPicker;
  failsOnce(b.files,'Check.java');
  await assert.rejects(a.simFile('export-save',data(2)),/Full/);
  await a.simFile('export-update',data(3));
  const read=async f=>(await f.getFile()).text();
  assert.equal(await read(a.files.get('Auto.java')),'auto3');
  assert.equal(await read(a.files.get('Check.java')),'check3');
  assert.equal(await read(b.files.get('Auto.java')),'auto2');
});
test('an export whose second file failed is not asked about its own files the next time', async () => {
  const {window,simFile,files} = browser(), asked = [], read = async name => (await files.get(name).getFile()).text();
  window.confirm = text => { asked.push(text); return false; };
  const data = n => ({key:'route',format:'onbot',name:'Auto.java',text:'auto'+n,keep:true,beside:[{name:'Check.java',text:'check'+n}]});
  failsOnce(files,'Check.java');
  await assert.rejects(simFile('export-save',data(1)),/Full/);
  const pending = await simFile('export-status',{key:'route'});
  assert.equal(pending.name,'Auto.java');
  assert.equal(pending.incomplete,true);
  assert.equal(await simFile('export-update',data(2)),null);
  assert.ok(await simFile('export-save',data(2)));
  assert.equal((await simFile('export-status',{key:'route'})).incomplete,undefined);
  failsOnce(files,'Check.java');
  await assert.rejects(simFile('export-save',data(3)),/Full/);
  assert.ok(await simFile('export-save',data(4)));
  failsOnce(files,'Check.java');
  await assert.rejects(simFile('export-save',data(5)),/Full/);
  await simFile('export-update',data(6));
  assert.deepEqual([asked,await read('Auto.java'),await read('Check.java')],[[],'auto6','check6']);
});
test('a TeamCode file left empty by a failed write is not asked about', async () => {
  const {window,simFile,files} = browser(), asked = [];
  window.confirm = text => { asked.push(text); return false; };
  const data = {files:{'team/Run.java':'run','team/Auto.java':'auto'}};
  failsOnce(files,'Auto.java');
  await assert.rejects(simFile('teamcode-save',data),/Full/);
  assert.ok(await simFile('teamcode-save',data));
  assert.deepEqual(asked,[]);
});
test('no confirm box stops the page while a calibration runs', async () => {
  const {window,simFile,files} = browser(), asked = [];
  window.confirm = text => { asked.push(text); return true; };
  window.deckRun = () => true;
  files.set('Auto.java',fileHandle('Auto.java','the team’s work'));
  await assert.rejects(simFile('export-save',{key:'route',format:'onbot',name:'Auto.java',text:'one',beside:[{name:'Check.java',text:'check'}]}),/Cancel the calibration/);
  await assert.rejects(simFile('teamcode-save',{files:{'team/Auto.java':'auto'}}),/Cancel the calibration/);
  assert.deepEqual([asked,await (await files.get('Auto.java').getFile()).text()],[[],'the team’s work']);
});
test('a companion file or kept actions file left empty by a failed write is written the next time', async () => {
  const {window,simFile,files} = browser(), asked = [], read = async name => (await files.get(name).getFile()).text();
  window.confirm = text => { asked.push(text); return false; };
  const data = n => ({key:'route',format:'motionmodule',name:'auto.json',text:'auto'+n,keep:true,companion:{name:'robot_actions.py',text:'actions'}});
  failsOnce(files,'robot_actions.py');
  await assert.rejects(simFile('export-save',data(1)),/Full/);
  assert.ok(await simFile('export-save',data(2)));
  const team = {files:{'team/RobotActions.java':'stubs'},keep:['team/RobotActions.java']};
  failsOnce(files,'RobotActions.java');
  await assert.rejects(simFile('teamcode-save',team),/Full/);
  await simFile('teamcode-save',team);
  assert.deepEqual([asked,await read('robot_actions.py'),await read('RobotActions.java')],[[],'actions','stubs']);
});
test('manual folder exports stop when an editor saves after checking the folder', async () => {
  for (const [action, data] of [
    ['teamcode-save',{files:{'team/Run.java':'next'}}],
    ['export-save',{format:'onbot',key:'auto',name:'Run.java',text:'next',beside:[{name:'Check.java',text:'check'}]}]
  ]) {
    for (const start of ['', 'mine']) {
      const {simFile,window,files} = browser(), target = fileHandle('Run.java',start), open = target.createWritable;
      window.confirm = () => true;
      files.set(target.name,target);
      target.createWritable = async () => {
        const editor = await open();
        await editor.write('edit');
        await editor.close();
        return open();
      };
      await assert.rejects(simFile(action,data),/Run.java changed/);
      assert.equal(await (await target.getFile()).text(),'edit');
      assert.equal(files.has('Check.java'),false);
    }
  }
});
test('a TeamCode export into a second folder asks even when its contents match the first folder', async () => {
  const a = browser(), b = browser();
  await a.simFile('teamcode-save',{files:{'team/Run.java':'one'}});
  b.files.set('Run.java',fileHandle('Run.java','one'));
  a.window.showDirectoryPicker = b.window.showDirectoryPicker;
  a.window.confirm = () => false;
  assert.equal(await a.simFile('teamcode-save',{files:{'team/Run.java':'two'}}),null);
  assert.equal(await (await b.files.get('Run.java').getFile()).text(),'one');
});

test('folder exports follow one robot, avoid duplicate revisions and never reuse a picker',async()=>{
  const {window,simFile,store,files}=browser(),written=[],values=new Map();
  let prefix='Team',missing=false;
  window.TorqueWorkspace={
    storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)},flush:async()=>{},
    async saveArtifact(o){written.push(o);return {path:[prefix,o.category,written.length,o.name].join('/')};},
    async artifactPath({path}){return missing?null:prefix+path.slice(path.indexOf('/'));}
  };
  const job={setupId:'r1',key:'route',format:'onbot',name:'Red.java',text:'class Red {}',keep:true,beside:[{name:'Check.java',text:'class Check {}'}]};
  const first=await simFile('export-save',job);
  assert.equal(first.name,'Team/Autonomous/1/Red.java');
  assert.equal(written[0].files[0].bytes,job.beside[0].text);
  assert.equal(await simFile('export-status',{...job,setupId:'r2'}),null);
  prefix='Renamed';
  assert.equal((await simFile('export-status',job)).name,'Renamed/Autonomous/1/Red.java');
  assert.equal((await simFile('export-update',job)).name,'Renamed/Autonomous/1/Red.java');
  assert.equal(written.length,1);
  missing=true;
  await simFile('export-update',job);missing=false;
  assert.equal(written.length,2);
  await simFile('export-update',{...job,text:'class Red { int n; }'});
  assert.equal(written.length,3);
  await simFile('export-forget',job);
  assert.equal(await simFile('export-update',job),null);
  assert.equal(await simFile('code-save',{setupId:'r2',category:'TeleOp',name:'Drive.java',text:'class Drive {}'}),'Renamed/TeleOp/4/Drive.java');
  assert.equal(written[3].robotId,'r2');assert.equal(store.opens,0);assert.equal(files.size,0);
});

test('opting out blocks durable copies even for file tools called directly',async()=>{
  const {window,simFile,saveAttachment,files,store}=browser();
  window.TorqueTemporary={files:new Map()};
  for(const action of ['project-save','code-save','config-save','robot-save','video-save','log-save','export-save','teamcode-save'])
    await assert.rejects(simFile(action,{}),/temporary session/);
  await assert.rejects(saveAttachment('settings.json','{}'),/temporary session/);
  assert.equal(files.size,0);assert.equal(store.opens,0);
});
