'use strict';
// No browser or device access. Only the USB descriptors and replies below exist in the VM.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../web/hub.js'), 'utf8');

function fake() {
  const writes = [], calls = [];
  const {reads, reply} = require('./fixtures/adb-replies.cjs').replies();
  const alternate = {alternateSetting: 0, interfaceClass: 255, interfaceSubclass: 66, interfaceProtocol: 1,
    endpoints: ['in','out'].map((direction,i) => ({direction, type: 'bulk', endpointNumber: i+3, packetSize: 64}))};
  const device = {
    vendorId: 0x2207, productId: 0x0011, serialNumber: 'test', productName: 'Control Hub v1.0',
    configuration: {interfaces: [{interfaceNumber: 2, alternate, alternates: [alternate]}]},
    async open() { calls.push('open'); this.opened = true; },
    async close() { calls.push('close'); this.opened = false; },
    async claimInterface(n) { calls.push('claim'+n); },
    async releaseInterface(n) { calls.push('release'+n); },
    async transferOut(n, data) {
      assert.equal(n, 4);
      writes.push(Buffer.from(data));
      return {status: 'ok', bytesWritten: data.length};
    },
    async transferIn(n, size) {
      assert.equal(n, 3);
      const bytes = reads.shift();
      assert.equal(bytes.length, size);
      return {status: 'ok', data: new DataView(bytes.buffer, bytes.byteOffset, bytes.length)};
    }
  };
  const usb = Object.assign(new EventTarget(), {
    async requestDevice({filters}) {
      assert.deepEqual({...filters[0]}, {classCode: 255, subclassCode: 66, protocolCode: 1});
      return device;
    },
    async getDevices() { return [device, {configurations: []}]; }
  });
  let expire;
  const context = {window: {}, navigator: {usb}, TextEncoder, TextDecoder, setTimeout: (fn,ms) => { if(ms===8000)expire=fn;else queueMicrotask(fn); }, clearTimeout() {}};
  vm.runInNewContext(source, context);
  return {hub: context.window.TorqueHub, device, usb, writes, reads, calls, reply, timeout: () => expire()};
}

test('USB discovery only describes previously allowed ADB devices', async () => {
  const {hub, usb, device, calls} = fake();
  const found = await hub.devices();
  assert.equal(found.length, 1);
  assert.equal(found[0].name, 'Control Hub v1.0');
  const seen = [];
  const stop = hub.watch((type, d) => seen.push([type, d.serial]));
  const fire = type => usb.dispatchEvent(Object.assign(new Event(type), {device}));
  fire('connect');
  fire('disconnect');
  stop();
  fire('connect');
  assert.deepEqual(seen, [['connect','test'],['disconnect','test']]);
  assert.deepEqual(calls, []);
});

test('one fixed read-only ADB request, split output and graceful close', async () => {
  const {hub, writes, reply, calls} = fake();
  reply('CNXN', 0x01000000, 4096, 'device::\0');
  reply('OKAY', 7, 1);
  reply('WRTE', 7, 1, 'Control Hub\r\nREV\r\n1.1.');
  reply('WRTE', 7, 1, '6\r\n7.1.2\r\n    versionName=12.0\r\n');
  reply('CLSE', 7, 1);
  assert.deepEqual({...await hub.choose()}, {name:'Control Hub v1.0', serial:'test', vendorId:0x2207, productId:0x0011,
    model:'Control Hub', product:'REV', os:'1.1.6', android:'7.1.2', rc:'12.0'});
  assert.deepEqual(writes.map(b => b.toString('ascii',0,4)), ['CNXN','host','OPEN','shel','','OKAY','OKAY','CLSE']);
  assert.equal(writes[3].toString(), 'shell:getprop ro.product.model; getprop ro.product.name; getprop ro.controlhub.os.version; getprop ro.build.version.release; dumpsys package com.qualcomm.ftcrobotcontroller | grep versionName\0');
  assert.deepEqual(calls, ['open','claim2','release2','close']);
});

test('authorization stops before opening a stream or sending a key', async () => {
  const {hub, reply, writes, calls} = fake();
  reply('AUTH', 1, 0, 'challenge');
  await assert.rejects(hub.choose(), e => e.code === 'auth' && e.device.name === 'Control Hub v1.0');
  assert.equal(writes.length, 2);
  assert.deepEqual(calls.slice(-2), ['release2','close']);
});

test('cancel, blocked permission, busy interface and bad checksums fail closed', async () => {
  const {hub, usb, device, reply, reads, calls, writes} = fake();
  const request = usb.requestDevice;
  usb.requestDevice = async () => { throw new DOMException('', 'NotFoundError'); };
  await assert.rejects(hub.choose(), {code:'cancelled'});
  usb.requestDevice = async () => { throw new DOMException('', 'SecurityError'); };
  await assert.rejects(hub.choose(), {code:'blocked'});
  assert.deepEqual(calls, []);
  usb.requestDevice = request;
  const claim = device.claimInterface;
  device.claimInterface = async () => { throw new DOMException('', 'NetworkError'); };
  await assert.rejects(hub.choose(), {code:'busy'});
  assert.deepEqual(calls, ['open','close']);
  device.claimInterface = claim;
  reply('CNXN', 0x01000000, 4096, 'device::');
  reads[1][0] ^= 1;
  await assert.rejects(hub.choose(), {code:'protocol'});
  assert.equal(writes.length, 2);
  assert.deepEqual(calls.slice(-2), ['release2','close']);
});

test('timeout closes USB to abort an outstanding read', async () => {
  const {hub, device, calls, timeout} = fake();
  device.transferIn = () => new Promise(() => setImmediate(timeout));
  await assert.rejects(hub.choose(), {code:'timeout'});
  assert.equal(calls.at(-1), 'close');
  assert.equal(device.opened, false);
});

test('an unrelated Android selection is not opened or queried', async () => {
  const {hub,device,calls,writes}=fake();
  device.productName='';
  await assert.rejects(hub.choose(),{code:'unsupported'});
  assert.equal((await hub.devices()).length,0);
  device.productName='Android phone';device.vendorId=1;device.productId=2;
  await assert.rejects(hub.choose(),{code:'unsupported'});
  assert.deepEqual(calls,[]);assert.deepEqual(writes,[]);
});

test('a single granted Hub is reused on click and a transient claim recovers before sending the query',async()=>{
  const {hub,usb,device,reply,calls,writes}=fake();
  usb.requestDevice=()=>assert.fail('Already permitted');
  let n=0;
  device.claimInterface=async()=>{if(!n++)throw new DOMException('busy','NetworkError');};
  reply('CNXN',0x01000000,4096,'device::');
  reply('OKAY',2,1);
  reply('WRTE',2,1,'Control Hub\nREV\n1.1.6\n7.1.2\nversionName=12.0\n');
  reply('CLSE',2,1);
  assert.equal((await hub.choose({reuse:true})).rc,'12.0');
  assert.equal(n,2);
  assert.equal(writes.filter(b=>b.toString().startsWith('shell:')).length,1);
  assert.deepEqual(calls,['open','release2','close']);
});

test('an open failure cannot close a different USB owner or be mistaken for ADB contention',async()=>{
  const {hub,device,calls}=fake();
  device.open=async()=>{device.opened=true;throw new DOMException('failed','NetworkError');};
  await assert.rejects(hub.choose(),{code:'open'});
  await assert.rejects(hub.choose(),{code:'active'});
  assert.deepEqual(calls,[]);
});

test('two simultaneous checks do not race to open or release the interface',async()=>{
  const {hub,device,calls,reply}=fake();
  let release;
  device.open=()=>new Promise(r=>{release=()=>{device.opened=true;r();};});
  reply('AUTH',1,0,'challenge');
  const first=hub.choose();
  await new Promise(resolve=>setImmediate(resolve));
  await assert.rejects(hub.choose(),{code:'active'});
  assert.deepEqual(calls,[]);
  release();await assert.rejects(first,{code:'auth'});
  assert.deepEqual(calls,['claim2','release2','close']);
});

test('retry never silently switches to another Hub or guesses between duplicate serials', async () => {
  const {hub, usb, device, calls} = fake();
  const [expected] = await hub.devices();
  let prompts = 0;
  usb.requestDevice = async () => {
    prompts++;
    throw new DOMException('', 'NotFoundError');
  };
  usb.getDevices = async () => [{...device, serialNumber:'other'}];
  await assert.rejects(hub.choose({reuse:true, expected}), {code:'cancelled'});
  usb.getDevices = async () => [{...device}, {...device}];
  await assert.rejects(hub.choose({reuse:true, expected}), {code:'cancelled'});
  await assert.rejects(hub.choose({reuse:true}), {code:'cancelled'});
  assert.equal(prompts, 3);
  assert.deepEqual(calls, []);
});

test('retry recognizes a unique replugged Hub in a list and requires identity when no serial is available', async () => {
  const {hub, usb, device, reply} = fake();
  const [expected] = await hub.devices();
  const other = {...device, serialNumber:''};
  const replugged = {...device};
  usb.getDevices = async () => [other, replugged];
  usb.requestDevice = async () => { throw new DOMException('', 'NotFoundError'); };
  reply('AUTH', 1, 0, 'challenge');
  await assert.rejects(hub.choose({reuse:true, expected}), e => e.code === 'auth' && e.device.serial === 'test');
  const [anonymous] = await hub.devices();
  reply('AUTH', 1, 0, 'challenge');
  await assert.rejects(hub.choose({reuse:true, expected:anonymous}), e => e.code === 'auth' && !e.device.serial);
  usb.getDevices = async () => [{...other}];
  await assert.rejects(hub.choose({reuse:true, expected:anonymous}), {code:'cancelled'});
});

test('stale descriptors do not hide a valid Hub and alternate selection precedes any transfer', async () => {
  const {hub, device, usb, calls, reply} = fake();
  const stale = {...device, get configuration() { throw new DOMException('', 'NotFoundError'); }};
  const bad = {...device, configuration:{interfaces:[{alternates:[{...device.configuration.interfaces[0].alternate, endpoints:[]}]}]}};
  usb.getDevices = async () => [stale, bad, device];
  const config = device.configuration;
  const iface = config.interfaces[0];
  iface.alternate = {alternateSetting:0};
  iface.alternates[0].alternateSetting = 1;
  config.configurationValue = 2;
  device.configuration = null;
  device.configurations = [{interfaces:[null]}, config];
  device.selectConfiguration = async n => { calls.push('config'+n); device.configuration = config; };
  device.selectAlternateInterface = async (n, value) => calls.push('alt'+n+'.'+value);
  assert.equal((await hub.devices()).length, 1);
  reply('AUTH', 1, 0, 'challenge');
  await assert.rejects(hub.choose({reuse:true}), {code:'auth'});
  assert.deepEqual(calls, ['open','config2','claim2','alt2.1','release2','close']);
  let event;
  const stop = hub.watch(type => { event = type; });
  usb.dispatchEvent(Object.assign(new Event('disconnect'), {device:stale}));
  stop();
  assert.equal(event, 'disconnect');
});

test('enumeration denied by policy never shows a chooser or opens a device', async () => {
  const {hub, usb, calls} = fake();
  let prompts = 0;
  usb.getDevices = async () => { throw new DOMException('', 'SecurityError'); };
  usb.requestDevice = async () => { prompts++; };
  await assert.rejects(hub.choose({reuse:true}), {code:'blocked'});
  assert.equal(prompts, 0);
  assert.deepEqual(calls, []);
  const window = {};
  vm.runInNewContext(source, {window, TextEncoder, navigator:{get usb(){throw new DOMException('', 'SecurityError');}}});
  assert.equal(window.TorqueHub.supported, false);
  await assert.rejects(window.TorqueHub.choose(), {code:'blocked'});
});

test('a timed out transfer cannot write to or close a later session on the same handle', async () => {
  const {hub, device, calls, timeout, writes, reply} = fake();
  const transfer = device.transferIn.bind(device);
  reply('CNXN', 0x01000000, 4096, 'device::');
  let late;
  device.transferIn = async (n, size) => {
    const header = await transfer(n, size);
    return new Promise(resolve => { late = () => resolve(header); setImmediate(timeout); });
  };
  await assert.rejects(hub.choose(), {code:'timeout'});
  const before = writes.length;
  device.transferIn = async (n, size) => {
    late();
    await new Promise(resolve => setImmediate(resolve));
    return transfer(n, size);
  };
  await transfer(3, 8); // discard old hello body
  reply('AUTH', 1, 0, 'challenge');
  await assert.rejects(hub.choose(), {code:'auth'});
  assert.deepEqual(writes.slice(before).map(b => b.toString('ascii',0,4)), ['CNXN','host']);
  assert.deepEqual(calls, ['open','claim2','close','open','claim2','release2','close']);
});

test('unplug during claim interrupts only that device and late success cannot start a query', async () => {
  const {hub, device, usb, calls, writes} = fake();
  let claim;
  device.claimInterface = () => new Promise(resolve => { claim = resolve; });
  const pending = hub.choose();
  await new Promise(resolve => setImmediate(resolve));
  const unplug = d => usb.dispatchEvent(Object.assign(new Event('disconnect'), {device:d}));
  unplug({...device});
  assert.deepEqual(calls, ['open']);
  unplug(device);
  await assert.rejects(pending, {code:'disconnected'});
  claim();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['open','close']);
  assert.deepEqual(writes, []);
});

test('a late open after timeout closes without claiming the Hub', async () => {
  const {hub, device, timeout, calls, writes} = fake();
  let finish;
  device.open = () => new Promise(resolve => {
    finish = () => { device.opened = true; resolve(); };
    setImmediate(timeout);
  });
  await assert.rejects(hub.choose(), {code:'timeout'});
  await assert.rejects(hub.choose(), {code:'active'});
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['close']);
  assert.deepEqual(writes, []);
});
