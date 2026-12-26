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
  assert.equal(typeof module.find,'function');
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

// Drive → Connect a MotionModule on the website: one no-cors probe per host, the first that answers wins.
function finder(answers,navigator) {
  const asked = [], window = {};
  const fetch = async (url,o) => { asked.push(url); assert.equal(o.mode,'no-cors'); assert.equal(o.targetAddressSpace,new URL(url).hostname==='127.0.0.1'?'loopback':'local'); if (!answers.includes(new URL(url).host)) throw TypeError('Failed to fetch'); return {type:'opaque'}; };
  script.runInContext(vm.createContext({window,document:{},TextDecoder,TextEncoder,fetch,AbortSignal,navigator}));
  return {find:window.TorqueMotionModule.find,asked};
}
browserTest('web MotionModule find asks motionmodule.local, then the hotspot, once each',async () => {
  let f = finder(['motionmodule.local']);
  assert.deepEqual({...await f.find()},{address:'motionmodule.local',name:'MotionModule'});
  assert.deepEqual(f.asked,['http://motionmodule.local/healthz']);
  f = finder(['10.42.0.1']);
  assert.deepEqual({...await f.find()},{address:'10.42.0.1',name:'MotionModule'});
  assert.deepEqual(f.asked,['http://motionmodule.local/healthz','http://10.42.0.1/healthz']);
  f = finder([]);
  assert.equal(await f.find(),null);
  assert.equal(f.asked.length,2);
  f = finder(['motionmodule.local']);
  assert.equal(await f.find({address:'192.168.1.50'}),null);
  assert.deepEqual(f.asked,['http://192.168.1.50/healthz']);
  // Chrome's local network permission refused: the browser is what to change, not the Wi-Fi. One that answers is still found.
  const denied = {permissions:{query:async () => ({state:'denied'})}};
  await assert.rejects(finder([],denied).find(),/Your browser is blocking Torque from devices on this network\. Allow it in the site settings/);
  assert.equal((await finder(['10.42.0.1'],denied).find()).address,'10.42.0.1');
  // A MotionModule on this computer is loopback to Chrome's Local Network Access.
  f = finder(['127.0.0.1:5000']);
  assert.deepEqual({...await f.find({address:'127.0.0.1:5000'})},{address:'127.0.0.1:5000',name:'MotionModule'});
});

browserTest('web MotionModule find says to answer the browser’s question while it is still asking',async () => {
  const state = name => ({permissions:{query:async () => ({state:name})}});
  await assert.rejects(finder([],state('prompt')).find(),/choose Allow and press Connect again\. Otherwise, turn the MotionModule on.*password motionrobot.*choose Manual/);
  await assert.rejects(finder([],state('prompt')).find({address:'192.168.1.50'}),/Otherwise, check the address and that this computer is on the MotionModule’s Wi-Fi\./);
  assert.equal(await finder([],state('granted')).find(),null);
  assert.equal((await finder(['10.42.0.1'],state('prompt')).find()).address,'10.42.0.1');
});

browserTest('web MotionModule setup names a hardware.py that is not UTF-8 in plain words',async () => {
  const window = {}, bytes = Uint8Array.from([0xFF,0xFE,0x23,0x00]);
  const document = {createElement() { return {click() { this.files = [{size:4,arrayBuffer:async () => bytes.buffer}]; this.onchange(); }}; }};
  script.runInContext(vm.createContext({window,document,TextDecoder,TextEncoder}));
  await assert.rejects(window.TorqueMotionModule.openHardware(),{message:'Choose a plain text hardware.py file saved as UTF-8.'});
});
