'use strict';
// The browser bundle gets fake WebHID and Web Serial objects backed by Torque's
// protocol fixtures. No browser launches, network, OS device lists or native helpers.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const {build} = require('../tools/web-servos.cjs');
const {SimLink: Axon} = require('./fixtures/axon-sim.cjs');
const {SimLink: Swyft} = require('./fixtures/swyft-sim.cjs');
const A = require('../src/axon-servo.cjs');
let script;
const enabled=fs.existsSync(path.resolve(__dirname,'../.cache/simulation-deps/node_modules/esbuild'));
const browserTest=(name,fn)=>test(name,{skip:enabled?false:'Build simulation dependencies first.'},fn);
test.before(async () => {
  if(!enabled)return;
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'torque-servos-'));
  try {
    await build(dir);
    script = new vm.Script(fs.readFileSync(path.join(dir,'servos.js'),'utf8'));
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
});

function hidDevice(sim) {
  return Object.assign(new EventTarget(), {
    vendorId: sim.family === 'v1' ? A.VID_V1 : A.VID_V2, productId: A.PID, productName:'Test Axon',
    async open() { this.opened = true; },
    async close() { this.opened = false; },
    async sendReport(id, bytes) {
      assert.equal(id, 4);
      assert.equal(bytes.length, 63);
      await sim.write(Buffer.from([id, ...bytes]));
      const reply = await sim.read();
      const data = new DataView(reply.buffer, reply.byteOffset + 1, 63);
      this.dispatchEvent(Object.assign(new Event('inputreport'), {reportId:id, data}));
    }
  });
}

function serialPort(sim) {
  return {
    getInfo: () => ({usbVendorId:0x10C4, usbProductId:0xEA60}),
    async open(options) {
      this.options = {...options};
      this.readable = new ReadableStream({
        start: controller => {
          this.unplug = error => controller.error(error || new Error('USB removed'));
          sim.push = bytes => {
            controller.enqueue(bytes.subarray(0, 7));
            controller.enqueue(bytes.subarray(7));
          };
        }
      });
      this.writable = new WritableStream({write: data => sim.write(data)});
    },
    async close() {
      assert.equal(this.readable.locked, false);
      assert.equal(this.writable.locked, false);
      await sim.close();
    }
  };
}

function browser(t, {hid, port} = {}) {
  const window = new EventTarget(), document = new EventTarget();
  const navigator = {
    hid: Object.assign(new EventTarget(), {requestDevice: async () => hid ? [hid] : []}),
    serial: {requestPort: async () => port}
  };
  window.confirm = () => true;
  script.runInNewContext({window, navigator, document, structuredClone, setTimeout, clearTimeout});
  const api = window.TorqueServos;
  t.after(async () => { await api.axon('stop'); await api.swyft('stop'); });
  return {...api, window, document, navigator};
}
async function until(check, ms = 3000) {
  const deadline = Date.now() + ms;
  while (!await check()) {
    if (Date.now() > deadline) throw Error('Timed out waiting for simulated USB.');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

browserTest('offline previews, explicit selection and no firmware commands', async t => {
  const hid = hidDevice(new Axon('v2','servo','MAXMK2')), port = serialPort(new Swyft());
  const {axon, swyft, window} = browser(t, {hid, port});
  assert.equal((await axon('start'))[0].programmer.ready, false);
  assert.equal((await swyft('start')).programmer.ready, false);
  for (const m of A.MODELS) {
    const preview = await axon('preview', {code:m.code, mode:'servo'});
    assert.deepEqual(preview.values, A.schemaFor(m.family,'servo').decode(A.factoryBlock(m,'servo')));
  }
  window.confirm = () => false;
  assert.equal(await axon('connect'), false);
  assert.equal(await swyft('connect'), false);
  assert.equal(hid.opened, undefined);
  assert.equal(port.options, undefined);
  for (const action of ['flash','choose-firmware','import-keys','download','software-open']) await assert.rejects(axon(action), /firmware/);
});

for (const family of ['v1','v2']) browserTest('Axon ' + family + ' reads, confirms changes and closes HID', async t => {
  const sim = new Axon(family,'servo',family === 'v1' ? 'SA81BHMW' : 'MAXMK2', {powerOn:family === 'v1'});
  const hid = hidDevice(sim);
  const {axon, onAxon, window} = browser(t, {hid});
  let last;
  onAxon(state => { last = state; });
  assert.equal(await axon('connect'), true);
  await until(() => last?.settings);
  assert.equal(last.servo.family, family);
  assert.equal(sim.writeFrames, 0);
  window.confirm = () => false;
  // By its name the page knows a choice from a problem.
  await assert.rejects(axon('write', {changes:{pwm:170}}), {name:'AbortError', message:/Cancelled/});
  await assert.rejects(axon('defaults'), /Cancelled/);
  await assert.rejects(axon('test'), /Cancelled/);
  assert.equal(sim.writeFrames, 0);
  assert.ok(!sim.pulses?.some(Boolean));
  window.confirm = () => true;
  const result = await axon('write', {changes:{pwm:170}});
  assert.ok(result.ok, result.message);
  assert.equal(result.confirmed[0].now, 170);
  assert.equal(sim.writeFrames, family === 'v1' ? 2 : 1);
  assert.equal(sim.flashedBytes, 0);
  await axon('disconnect');
  assert.equal(hid.opened, false);
  assert.equal(last.programmer.ready, false);
});

browserTest('Axon stops an approved continuous rotation test when hidden', async t => {
  const sim = new Axon('v2','cr','MAXMK2');
  const {axon, document, window} = browser(t, {hid:hidDevice(sim)});
  await axon('connect');
  await until(async () => (await axon('state')).settings);
  window.confirm = () => false;
  await assert.rejects(axon('drive', {speed:.4}), /Cancelled/);
  assert.equal(sim.out, 0);
  window.confirm = () => true;
  await axon('drive', {speed:.4});
  await until(() => sim.out > 1500);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await until(async () => !(await axon('state')).busy);
  assert.equal(sim.out, 0);
});

browserTest('SWYFT reassembles serial replies, skips echo, verifies writes, releases locks', async t => {
  const sim = new Swyft(), port = serialPort(sim);
  const {swyft, onSwyft, window} = browser(t, {port});
  let last;
  onSwyft(state => { last = state; });
  assert.equal(await swyft('connect'), true);
  await until(() => last?.servo.present);
  assert.deepEqual(port.options, {baudRate:115200, dataBits:8, parity:'none', stopBits:2, flowControl:'none'});
  assert.equal(last.servo.settings.reverse, false);
  window.confirm = () => false;
  await assert.rejects(swyft('write', {changes:{reverse:true}}), /Cancelled/);
  assert.equal(sim.writes.length, 0);
  window.confirm = () => true;
  const result = await swyft('write', {changes:{reverse:true}});
  assert.ok(result.ok, result.message);
  assert.equal(sim.writes.length, 1);
  assert.equal(last.servo.settings.reverse, true);
  await swyft('stop');
  assert.equal(sim.closed, true);
});

browserTest('no USB after a picker outlives the page or returns an unexpected port', async t => {
  const hid = hidDevice(new Axon('v2','servo','MAXMK2')), port = serialPort(new Swyft());
  const {axon, swyft} = browser(t, {hid, port});
  const selecting = axon('connect');
  await axon('stop');
  assert.equal(await selecting, false);
  assert.equal(hid.opened, undefined);
  port.getInfo = () => ({usbVendorId:0x10C4, usbProductId:12});
  await assert.rejects(swyft('connect'), /Choose/);
  assert.equal(port.options, undefined);
});

browserTest('a failed Axon handshake releases HID and never reopens it automatically', async t => {
  const hid = hidDevice(new Axon('v2','servo','MAXMK2'));
  let opens = 0;
  hid.open = async () => { opens++; hid.opened = true; };
  hid.sendReport = async () => { throw Error('USB removed'); };
  const {axon, connected} = browser(t, {hid});
  await axon('connect');
  await until(() => hid.opened === false);
  const {programmer} = await axon('state');
  assert.deepEqual([programmer.ready, programmer.handshakeFailed, programmer.error], [false, true, null]);
  assert.equal(connected('axon'), false);
  await axon('stop');
  assert.equal((await axon('state')).programmer.handshakeFailed, false);
  assert.equal(opens, 1);
});

browserTest('HID unplug stops motion and a fresh selection waits for the previous handle', async t => {
  const sim = new Axon('v2','cr','MAXMK2'), hid = hidDevice(sim);
  let opens = 0;
  hid.open = async () => {
    assert.ok(!hid.opened);
    opens++;
    hid.opened = true;
  };
  const {axon, connected, navigator, window} = browser(t, {hid});
  await axon('connect');
  await until(async () => (await axon('state')).settings);
  await axon('drive', {speed:.4});
  await until(() => sim.out > 1500);
  navigator.hid.dispatchEvent(Object.assign(new Event('disconnect'), {device:hid}));
  await until(() => !connected('axon'));
  assert.match((await axon('state')).programmer.error, /while the servo moved.*more current.*Connect programmer.*powered USB hub/);
  assert.equal(opens, 1);
  await axon('connect');
  await until(async () => (await axon('state')).settings);
  // Lost at rest, after a test that ended: the cable, not the servo's current.
  navigator.hid.dispatchEvent(Object.assign(new Event('disconnect'), {device:hid}));
  await until(() => !connected('axon'));
  assert.match((await axon('state')).programmer.error, /^The USB connection ended/);
  opens = 1;
  await axon('connect');
  await until(async () => (await axon('state')).settings);
  assert.equal(opens, 2);
  assert.equal(sim.out, 0);
  window.confirm = () => false;
  await assert.rejects(axon('drive', {speed:.4}), /Cancelled/);
});

browserTest('serial read failure releases both locks before an explicit reconnect', async t => {
  const sim = new Swyft(), port = serialPort(sim), replacement = serialPort(new Swyft());
  const {swyft, connected, navigator} = browser(t, {port});
  await swyft('connect');
  await until(async () => (await swyft('state')).servo.present);
  port.unplug();
  await until(() => !connected('swyft'));
  assert.equal((await swyft('state')).programmer.ready, false);
  navigator.serial.requestPort = async () => replacement;
  await swyft('connect');
  assert.equal(sim.closed, true);
  await until(async () => (await swyft('state')).servo.present);
  assert.equal(connected('swyft'), true);
});

browserTest('a denied HID picker and a busy serial port leave both programmers disconnected', async t => {
  const port = serialPort(new Swyft());
  const {axon, swyft, navigator} = browser(t, {port});
  navigator.hid.requestDevice = async () => { throw new DOMException('Blocked','SecurityError'); };
  port.open = async () => { throw new DOMException('Busy','NetworkError'); };
  await assert.rejects(axon('connect'), /Allow USB access/);
  await assert.rejects(swyft('connect'), /Close other apps/);
  for (const call of [axon, swyft]) assert.equal((await call('state')).programmer.ready, false);
});

browserTest('site policy prevents HID and serial pickers, even with both APIs present', async t => {
  const {axon,swyft,document,navigator} = browser(t);
  document.permissionsPolicy = {allowsFeature:() => false};
  navigator.hid.requestDevice = navigator.serial.requestPort = () => assert.fail('Unexpected picker');
  for (const call of [axon,swyft]) await assert.rejects(call('connect'), /doesn’t let it use this/);
});

browserTest('picker cancellation is quiet, while a lost handle or a blocked port explains the next step', async t => {
  const port = serialPort(new Swyft());
  const {swyft,navigator} = browser(t,{port});
  const request = navigator.serial.requestPort;
  navigator.serial.requestPort = async () => { throw new DOMException('Cancelled','NotFoundError'); };
  assert.equal(await swyft('connect'),false);
  navigator.serial.requestPort = request;
  for (const [name,pattern] of [['NotFoundError',/disconnected/],['NotAllowedError',/serial port access/],['NetworkError',/CP210x/]]) {
    navigator.platform = 'Win32';
    port.open = async () => { throw new DOMException('Failed',name); };
    await assert.rejects(swyft('connect'),pattern);
  }
  port.open = async () => {};
  let closed = false;
  port.close = async () => { closed = true; };
  await assert.rejects(swyft('connect'),/serial port closed/);
  assert.ok(closed);
});

browserTest('a Stop as a position test finishes a hold ends the test and keeps the programmer', async t => {
  const sim = new Axon('v2','servo','MAXMK2'), hid = hidDevice(sim);
  const {axon} = browser(t, {hid});
  await axon('connect');
  await until(async () => (await axon('state')).settings);
  const report = hid.sendReport.bind(hid);
  let began = 0, stopped = false;
  // The Stop lands on the last reading of the first hold: its answer comes after the hold has ended.
  hid.sendReport = async (id, bytes) => {
    if (sim.out && !began) began = Date.now();
    if (!stopped && bytes[0] === 0xAF && began && Date.now() - began > 150) {
      stopped = true;
      await axon('test-stop');
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    return report(id, bytes);
  };
  const result = await axon('test', {steps:[{position:.5, hold:.2}, {position:.75, hold:.2}]});
  assert.match(result.message, /^Stopped\./);
  assert.ok(stopped && hid.opened);
  assert.equal(sim.out, 0);
  assert.ok((await axon('state')).programmer.ready);
});

browserTest('hiding the tab while Identify moves a V1 servo says so, not that the cable failed', async t => {
  // A V1 servo on the V2 programmer: only its bootloader answers there.
  const sim = new Axon('v1','cr','SA81BHMW',{modelB:1, bootOnly:true}), hid = hidDevice(sim);
  hid.vendorId = A.VID_V2;
  const {axon, document, connected} = browser(t, {hid});
  await axon('connect');
  await until(async () => (await axon('state')).servo.viaBoot, 10000);
  const identifying = axon('identify').catch(() => {});
  await until(() => sim.out > 0);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await identifying;
  await until(() => !connected('axon'));
  assert.equal((await axon('state')).programmer.error, 'Torque stopped Identify because its tab was hidden. Press Connect programmer, then Identify again.');
  assert.equal(sim.out, 0);
});

browserTest('a SWYFT framing error reads on from the port’s new stream', async t => {
  const sim = new Swyft(), port = serialPort(sim);
  const {swyft, connected} = browser(t, {port});
  await swyft('connect');
  await until(async () => (await swyft('state')).servo.present);
  const fail = port.unplug;
  // The Web Serial spec: after a framing, parity, break or overrun error the port has a new readable stream.
  port.readable = new ReadableStream({start: controller => {
    port.unplug = error => controller.error(error || new Error('USB removed'));
    sim.push = bytes => controller.enqueue(bytes);
  }});
  fail(Object.assign(new Error('Framing'), {name:'FramingError'}));
  assert.ok((await swyft('read')).ok);
  assert.equal(connected('swyft'), true);
  await swyft('stop');
  assert.equal(sim.closed, true);
});
