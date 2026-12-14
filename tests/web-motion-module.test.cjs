'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const {build} = require('../tools/web-motion-module.cjs');
const hardware = require('../src/motionmodule-hardware.cjs');
const source = fs.readFileSync(path.join(__dirname,'fixtures/motionmodule/hardware.py'),'utf8');
const setup = fs.readFileSync(require.resolve('../ui/sim-mm-setup.js'),'utf8');
let script;
const enabled=fs.existsSync(path.resolve(__dirname,'../.cache/simulation-deps/node_modules/esbuild'));
const browserTest=(name,fn)=>test(name,{skip:enabled?false:'Build simulation dependencies first.'},fn);
test.before(async () => {
  if(!enabled)return;
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'torque-motion-'));
  try {
    await build(dir);
    script = new vm.Script(fs.readFileSync(path.join(dir,'motion-module.js'),'utf8'));
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

function browser() {
  const window = {}, saves = [], tabs = [], roles = [];
  const document = {createElement() { return {click() {
    this.files = [{name:'hardware.py',size:source.length,arrayBuffer:async () => new TextEncoder().encode(source).buffer}];
    this.onchange();
  }}; }};
  const context = vm.createContext({window,document,TextDecoder,TextEncoder});
  script.runInContext(context);
  vm.runInContext(setup,context);
  function panel() {
    const listeners = {};
    return {
      addEventListener(type,fn) { listeners[type] = fn; },
      querySelector() { return {}; },querySelectorAll() { return []; },
      contains() { return false; },replaceChildren() {},
      click(button) { return listeners.click({target:{closest:sel => sel === '[data-mm-' + button + ']'}}); },
      edit(dataset,value) { listeners.input({target:{dataset,value}}); },
      reverse(channel,checked) { listeners.change({target:{dataset:{mmInverted:channel},checked}}); },
      submit(value) { return listeners.submit({preventDefault() {},target:{querySelector:() => ({value})}}); }
    };
  }
  let id = 'one';
  const hubs = panel(), config = panel(), module = window.TorqueMotionModule;
  const editor = context.DeckMmSetup.create({hubs,config,setupId:() => id,
    api:{motionModule:module,openExternal:address => tabs.push(address),
      simFile(action,data) { assert.equal(action,'code-save'); saves.push(data); return data.name; }},
    conn:() => null,wheels:() => [],roles:() => ({}),renamed:list => roles.push(...list)});
  editor.paint();
  return {editor,hubs,config,module,saves,tabs,roles,switchSetup(next) { id=next; editor.paint(); }};
}

browserTest('web MotionModule setup stays offline and opens a separate dashboard only on submit',async () => {
  const {editor,hubs,config,module,tabs} = browser();
  await editor.refresh();
  assert.equal(module.find,undefined);
  assert.equal(editor.discoveryVersion(),null);
  assert.equal(tabs.length,0);
  assert.match(hubs.innerHTML,/Open dashboard/);
  assert.doesNotMatch(hubs.innerHTML,/data-mm-find/);
  assert.match(config.innerHTML,/Open hardware.py/);
  await hubs.submit('motionmodule.local');
  assert.deepEqual(tabs,['motionmodule.local']);
});

browserTest('local editing preserves wiring, validates names and keeps setup drafts independent',async () => {
  const {config,editor,saves,switchSetup,roles} = browser();
  await config.click('import');
  assert.match(config.innerHTML,/front_left/);
  assert.doesNotMatch(config.innerHTML,/data-mm-save/);
  config.edit({mmName:'1'},'front_right');
  await config.click('file');
  assert.equal(saves.length,0);
  assert.match(config.innerHTML,/both called/);
  config.edit({mmName:'1'},'left_wheel');
  config.reverse('1',true);
  config.edit({mmServoName:'0'},'arm');
  switchSetup('two');
  assert.equal(editor.info(),null);
  switchSetup('one');
  assert.match(config.innerHTML,/left_wheel/);
  await config.click('file');
  assert.equal(saves.length,1);
  assert.equal(saves[0].name,'hardware.py');
  assert.equal(saves[0].text,hardware.edit(source,{motors:{1:{name:'left_wheel',inverted:true}},servos:{0:{name:'arm'}}}));
  assert.equal(editor.edited(),false);
  assert.equal(roles[0].old,'front_left');
  assert.equal(roles[0].now,'left_wheel');
});
