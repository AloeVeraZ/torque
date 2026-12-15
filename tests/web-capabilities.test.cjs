'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../web/capabilities.js'), 'utf8').replaceAll('export function ', 'function ');

function browser() {
  const calls = [];
  const record = () => calls.push('requested');
  const element = () => ({dataset:{},children:[],append(...nodes){this.children.push(...nodes);}});
  const env = {
    isSecureContext:true, window:{showDirectoryPicker:record}, document:{createElement:element},
    navigator:{hid:{requestDevice:record},usb:{requestDevice:record},serial:{requestPort:record},
      mediaDevices:{getUserMedia:record,enumerateDevices:record},getGamepads:record,permissions:{query:record}}
  };
  vm.runInNewContext(source, env);
  return {env,calls,parent:element()};
}

test('Settings checks each browser feature without touching any devices or requesting access', () => {
  const {env,calls,parent} = browser();
  env.setupCapabilities(parent);
  const [note,list] = parent.children;
  assert.match(note.textContent,/unverified/);
  const rows = list.children.filter(node => node.dataset.capability);
  assert.deepEqual(rows.map(node => node.dataset.capability), ['usb','hid','serial','camera','gamepad','folder']);
  assert.ok(rows.every(node => node.dataset.status === 'available'));
  assert.deepEqual(calls,[]);
});

test('policy, missing methods, denied getters and insecure contexts are distinct', () => {
  const {env,calls} = browser();
  env.document.featurePolicy = {features:()=>['usb','camera'],allowsFeature:key=>key==='usb'};
  env.navigator.serial = {};
  delete env.window.showDirectoryPicker;
  Object.defineProperty(env.navigator,'usb',{get(){throw Error('blocked');}});
  assert.equal(env.capability('camera').status,'blocked');
  assert.equal(env.capability('hid').status,'available');
  assert.equal(env.capability('serial').status,'missing');
  assert.equal(env.capability('usb').status,'blocked');
  assert.equal(env.capability('folder').status,'missing');
  env.isSecureContext = false;
  assert.equal(env.capability('gamepad').status,'insecure');
  assert.deepEqual(calls,[]);
});

test('an iPad requesting the desktop site gets accurate USB guidance without opening a picker', () => {
  const {env,calls}=browser();
  Object.assign(env.navigator,{platform:'MacIntel',maxTouchPoints:5,usb:undefined,hid:undefined,serial:undefined});
  for(const key of ['usb','hid','serial']){
    assert.equal(env.capability(key).status,'missing');
    assert.match(env.capability(key).message,/iPhone and iPad/);
  }
  assert.equal(env.capability('camera').available,true);
  assert.deepEqual(calls,[]);
});
