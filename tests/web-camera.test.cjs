'use strict';
// All browser and network operations are simulated. Build the same camera
// bundle shipped with the site, and compare its files with the desktop output.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const print = require('../ui/field-camera-print.js');
const root = path.join(__dirname,'../.cache/simulation-deps/node_modules');
const fflate = path.join(root,'three/examples/jsm/libs/fflate.module.js');
const enabled = fs.existsSync(fflate) && fs.existsSync(path.join(root,'esbuild'));
const cameraTest = (name,fn) => test(name,{skip:enabled ? false : 'Build simulation dependencies first.'},fn);
let source, unzipSync;
test.before(async () => {
  if (!enabled) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'torque-camera-'));
  try {
    await require('../tools/web-camera.cjs').build(dir);
    source = fs.readFileSync(path.join(dir,'camera.js'),'utf8');
    ({unzipSync} = await import(require('node:url').pathToFileURL(fflate).href));
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
function browser(navigator = {userActivation:{isActive:true}}) {
  const window = {}, calls = [], downloads = [];
  let submit, input;
  const document = {
    addEventListener(type,fn) { if (type === 'submit') submit = fn; },
    createElement() { return {click() { downloads.push(this.href); }}; }
  };
  const fetch = async (url, init) => {
    calls.push({url,init});
    if (url.endsWith('/stream.mjpg')) {
      const stream = new ReadableStream({start(controller) { input = controller; }});
      return new Response(stream,{headers:{'Content-Type':'multipart/x-mixed-replace; boundary=test'}});
    }
    return Response.json({app:'torque-field-camera',width:800,height:600,ok:true});
  };
  class BrowserURL extends URL { static createObjectURL(blob) { return blob; } }
  vm.runInNewContext(source,{window,document,URL:BrowserURL,Uint8Array,TextDecoder,TextEncoder,
    Blob,fetch,AbortController,navigator,
    setTimeout:(fn,ms) => setTimeout(fn,ms).unref(),clearTimeout});
  return {
    api:window.TorqueCamera,calls,document,
    async unzip() { return unzipSync(new Uint8Array(await downloads.shift().arrayBuffer())); },
    submit(value) { submit({isTrusted:true,target:{matches:() => true,querySelector:() => ({value})}}); },
    frame(n) { input.enqueue(Uint8Array.from([255,216,255,n,255,217])); }
  };
}
cameraTest('print archive contains the desktop STEP and 3MF contents and a PNG',async () => {
  const {api,unzip} = browser();
  const request = {kind:'one-colour',sizeMm:32,tags:[{role:'robot',id:3}]};
  const {folder} = await api.makeFiles(request);
  const expected = print.makeFiles(request);
  assert.equal(folder,expected.folder + '.zip');
  const files = await unzip();
  for (const {name,data} of expected.files) {
    const actual = files[expected.folder + '/' + name];
    if (name.endsWith('.3mf')) assert.deepEqual(unzipSync(actual),unzipSync(data));
    else if (name.endsWith('.png')) {
      const raw = bytes => {
        const png = Buffer.from(bytes), start = png.indexOf('IDAT');
        return require('node:zlib').inflateSync(png.subarray(start+4,start+4+png.readUInt32BE(start-4)));
      };
      assert.deepEqual(raw(actual),raw(data));
    } else assert.deepEqual(Buffer.from(actual),data);
  }
});
cameraTest('Pi setup archive includes the shipped server and installer unchanged',async () => {
  const {api,unzip,calls} = browser();
  assert.equal(await api.savePiFiles(),'field-camera-pi.zip');
  const files = await unzip();
  for (const name of ['README.md','install.sh','server.py']) {
    const file = 'field-camera-pi/' + name;
    assert.deepEqual(Buffer.from(files[file]),fs.readFileSync(path.join(__dirname,'../examples',file)));
  }
  assert.equal(calls.length,0);
});
cameraTest('no automatic Pi connections, external addresses or redirects, and only the latest frame queues', async () => {
  const {api,submit,calls,frame} = browser(), address = 'raspberrypi.local';
  await assert.rejects(api.piStatus(address),/press Connect/);
  await assert.rejects(api.piStart(address),/press Connect/);
  submit('outside.example');
  await assert.rejects(api.piStatus('outside.example'),/local network/);
  assert.equal(calls.length,0);
  submit(address);
  const status = await api.piStatus(address);
  assert.equal(status.address,address);
  const frames = [];
  api.onPiFrame(f => frames.push(f.bytes[3]));
  await api.piStart(address);
  frame(1); frame(2); frame(3);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(frames,[1]);
  await api.piAck();
  assert.deepEqual(frames,[1,3]);
  await api.piStop();
  assert.equal(calls.length,2);
  assert.ok(calls.every(({init}) => init.redirect === 'error' && init.credentials === 'omit'));
});

cameraTest('a blocked webcam is unavailable without prompting for permission',async () => {
  const {api,document} = browser({mediaDevices:{getUserMedia:()=>assert.fail('Unexpected camera request')}});
  assert.equal(await api.cameraAccess(),'granted');
  document.featurePolicy = {allowsFeature:key=>key!=='camera'};
  assert.equal(await api.cameraAccess(),'denied');
});

// Chrome blocks an https page's plain http request to a name like "raspberrypi" unless the request says it goes to the local network.
cameraTest('every Pi request says it goes to the local network, so a plain name is not blocked as mixed content',async () => {
  for (const address of ['raspberrypi','192.168.1.20']) {
    const {api,submit,calls} = browser();
    submit(address);
    await api.piStatus(address);
    await api.piStart(address);
    await api.piStop();
    assert.deepEqual(calls.map(c => c.init.targetAddressSpace),['local','local']);
  }
});
