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
function browser() {
  const files = new Map(), records = new Map();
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
      const tx = {objectStore: () => ({
        put: (value,key) => ({result:records.set(key,value)}),
        delete: key => ({result:records.delete(key)}),
        get: key => ({result:records.get(key)}),
        getAllKeys: () => ({result:[...records.keys()]}),
        getKey: key => ({result:records.has(key) ? key : undefined})
      })};
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  const indexedDB = {open() {
    const request = {result:db};
    queueMicrotask(() => request.onsuccess());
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
  return {window,files,...window.TorqueFiles};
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
