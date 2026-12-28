import {capability} from './capabilities.js';
import {permissionDialog} from './device-permissions.js';
import {zipSync, strToU8} from 'fflate';
import {addressSpace} from './address-space.js';
import {checkPrint, parseAddress, MjpegSplitter} from '../src/field-camera.cjs';
import {makeFiles as print} from '../ui/field-camera-print.js';
import server from '../examples/field-camera-pi/server.py';
import install from '../examples/field-camera-pi/install.sh';
import readme from '../examples/field-camera-pi/README.md';

async function zip(folder, files) {
  const entries = Object.create(null);
  for (const {name,data} of files) {
    const bytes = typeof data === 'string' ? strToU8(data) : data;
    const mode = name === 'install.sh' ? 0o100755 : 0o100644;
    entries[folder + '/' + name] = [bytes,{os:3,attrs:mode << 16}];
  }
  if(window.TorqueWorkspace||window.TorqueTemporary)return window.TorqueFiles.saveAttachment(folder+'.zip',zipSync(entries),'Calibrate');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([zipSync(entries)],{type:'application/zip'}));
  a.download = folder + '.zip';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),60000);
  return a.download;
}
async function savePiFiles() {
  return zip('field-camera-pi',[
    {name:'README.md',data:readme}, {name:'install.sh',data:install}, {name:'server.py',data:server}
  ]);
}
async function makeFiles(input) {
  const made = print(checkPrint(input));
  return {folder:await zip(made.folder,made.files),files:made.files.map(f => f.name),plates:made.plates,oversize:made.oversize};
}

// No discovery or proxy. The browser mediates direct access to the Pi address
// supplied by the user. Keep requests on the selected camera, even on redirects.
function camera(address) {
  const {host,port,text} = parseAddress(address);
  const url = new URL('http://' + host + ':' + port);
  const local = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(host) && /^\d+(\.\d+){3}$/.test(host);
  if (url.hostname !== host || !(local || host.endsWith('.local') || !host.includes('.')))
    throw Error('Use the Pi’s local network address, for example raspberrypi.local or 192.168.1.20.');
  return {host,origin:url.origin,address:text};
}
async function request(pi, path, signal, body) {
  try {
    return await fetch(pi.origin + path,{
      signal,targetAddressSpace:addressSpace(pi.host),credentials:'omit',redirect:'error',cache:'no-store',mode:'cors',referrerPolicy:'no-referrer',
      ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
    });
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw Error('Torque could not reach ' + pi.address + '. Check the Pi’s address, Wi-Fi and local network permission in your browser.');
  }
}
async function info(pi, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(Error('The Pi took too long to answer.')),body ? 8000 : 5000);
  try {
    const res = await request(pi,body ? '/settings' : '/status.json',controller.signal,body);
    if (!res.ok) throw Error('The Pi answered with error ' + res.status + '.');
    const reader = res.body.getReader(), bytes = new Uint8Array(65536);
    let n = 0;
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      if (n + value.length > bytes.length) throw Error('The Pi sent too much data.');
      bytes.set(value,n);
      n += value.length;
    }
    let s;
    try { s = JSON.parse(new TextDecoder().decode(bytes.subarray(0,n))); } catch {}
    if (s?.app !== 'torque-field-camera') throw Error('That address did not return a Torque field camera.');
    return {address:pi.address,version:String(s.version ?? ''),camera:String(s.camera ?? ''),width:Number(s.width)||0,
      height:Number(s.height)||0,fps:Number(s.fps)||0,ok:!!s.ok,error:String(s.error || '')};
  } finally { clearTimeout(timer); controller.abort(); }
}

// Projects may include a saved Pi address. Only a user submitting the camera
// form can initiate a connection, even when a project asks to reconnect.
let submission, approved, reconnect;
document.addEventListener('submit', event => {
  if (!event.isTrusted || !navigator.userActivation.isActive || !event.target.matches('[data-fc-piform]')) return;
  submission = event.target.querySelector('[data-fc-pi]')?.value.trim();
  setTimeout(() => { submission = null; }, 0);
}, true);
async function piStatus(address) {
  if (submission !== address && reconnect !== address) throw Error('Check the Pi address and press Connect.');
  submission = reconnect = approved = null;
  const pi = camera(address), result = await info(pi);
  approved = pi.address;
  return result;
}
const listeners = new Set();
let stream, seq = 0;
function send(frame) { for (const fn of listeners) fn(frame); }
function pump(current) {
  if (current !== stream || current.waiting || !current.latest) return;
  const frame = current.latest;
  current.latest = null;
  current.waiting = true;
  send(frame);
}
async function piAck() {
  if (!stream) return;
  stream.waiting = false;
  pump(stream);
}
async function piStop() {
  approved = null;
  const old = stream;
  stream = null;
  if (old) {
    clearTimeout(old.timer);
    old.controller.abort();
  }
}
function watch(current,ms) {
  clearTimeout(current.timer);
  current.timer = setTimeout(() => current.controller.abort(Error('The Pi stopped sending pictures.')),ms);
}
async function receive(current, reader) {
  const split = new MjpegSplitter(bytes => {
    current.latest = {bytes,receivedAt:Date.now(),seq:++seq};
    pump(current);
  });
  try {
    while (current === stream) {
      watch(current,10000);
      const {done,value} = await reader.read();
      if (current !== stream) return;
      if (done) throw Error('The Pi stopped sending pictures.');
      split.push(value);
    }
  } catch (error) {
    if (stream !== current) return;
    const message = current.controller.signal.reason?.message || error.message;
    void piStop();
    send({ended:true,error:message});
  }
}
async function piStart(address) {
  const pi = camera(address);
  if (approved !== pi.address) throw Error('Check the Pi address and press Connect.');
  void piStop();
  const current = stream = {controller:new AbortController(),address:pi.address};
  watch(current,5000);
  try {
    const res = await request(pi,'/stream.mjpg',current.controller.signal);
    if (current !== stream) throw Error('Camera connection cancelled.');
    if (!res.ok || !/multipart\/x-mixed-replace/i.test(res.headers.get('Content-Type') || ''))
      throw Error('The Pi did not send a video stream.');
    void receive(current,res.body.getReader());
    return {address:pi.address};
  } catch (error) {
    if (current === stream) void piStop();
    throw error;
  }
}
async function piSettings(address,{width,height,fps}) {
  const pi = camera(address);
  if (stream?.address !== pi.address) throw Error('Connect to the camera before changing its settings.');
  for (const [value,min,max] of [[width,160,4096],[height,120,2160],[fps,1,60]]) {
    if (!Number.isInteger(value) || value < min || value > max) throw Error('Choose a supported picture size and frame rate.');
  }
  const current = stream;
  const result = await info(pi,{width,height,fps});
  if (current === stream) {
    reconnect = pi.address;
    setTimeout(() => { reconnect = null; }, 0);
  }
  return result;
}
window.TorqueCamera = {
  // The renderer calls getUserMedia itself, which requests camera permission.
  cameraAccess:async () => capability('camera').available ? 'granted' : 'denied',
  cameraPermissionHelp:retry=>permissionDialog('camera',retry),
  manualPi:true, piStatus, piStart, piStop, piAck, piSettings,
  onPiFrame(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  makeFiles, savePiFiles
};
