'use strict';
// Calibrate → Field camera, the main process's part. The page's CSP keeps it off other hosts, so a Raspberry Pi camera
// (examples/field-camera-pi) is reached from here: its /status.json, and its /stream.mjpg split into JPEGs, of which only
// the newest is handed to the page, and only once the page has taken the last one (so nothing queues). Also the files a
// team saves: the Pi's server and the files to print the tags from (ui/field-camera-print.js). Also the Pi's picture size and
// frame rate (POST /settings).
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');

const DEFAULT_PORT=8090;
// A Pi's address as typed: a hostname or an IPv4 address, an optional port, http only, no path. → {host, port, text}.
function parseAddress(input){
  let s=String(input??'').trim();
  if(!s)throw Error('Type the Raspberry Pi’s address, for example raspberrypi.local or 192.168.1.20.');
  if(s.length>300)throw Error('That address is too long.');
  const scheme=/^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
  if(scheme){if(scheme[1].toLowerCase()!=='http')throw Error('Use the Pi’s plain address. Torque reaches it over http.');s=s.slice(scheme[0].length);}
  s=s.replace(/\/+$/,'');
  if(/[/?#@\\\s]/.test(s))throw Error('Type only the Pi’s address and port, with nothing after them.');
  const m=/^([^:]+)(?::(\d{1,5}))?$/.exec(s);if(!m)throw Error('That is not an address Torque can use.');
  const host=m[1].toLowerCase(),port=m[2]===undefined?DEFAULT_PORT:Number(m[2]);
  if(!(port>=1&&port<=65535))throw Error('The port must be a number from 1 to 65535.');
  const ipv4=/^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  if(ipv4){if(host.split('.').some(p=>Number(p)>255||(p.length>1&&p[0]==='0')))throw Error('That IP address is not valid.');}
  else{const labels=host.split('.');if(host.length>253||/^[\d.]+$/.test(host)||labels.some(l=>!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)))throw Error('That is not an address Torque can use.');}
  return {host,port,text:port===DEFAULT_PORT?host:`${host}:${port}`};
}

// Splits a multipart/x-mixed-replace MJPEG stream into JPEGs. Parts with a Content-Length are cut by it; parts without one
// are cut at the JPEG's end marker. Whatever cannot be read is skipped up to the next JPEG start, and the buffer is capped.
class MjpegSplitter{
  constructor(onFrame,{limit=8*1024*1024}={}){this.onFrame=onFrame;this.limit=limit;this.buf=Buffer.alloc(0);}
  push(chunk){
    this.buf=this.buf.length?Buffer.concat([this.buf,chunk]):Buffer.from(chunk);
    for(;;){
      const soi=this.buf.indexOf(SOI);if(soi<0){this.trim();return;}
      // The part's headers, if any, sit just before the JPEG: the last blank line before it.
      const head=this.buf.subarray(0,soi).toString('latin1'),len=/content-length:\s*(\d+)/i.exec(head.slice(head.lastIndexOf('--')>=0?head.lastIndexOf('--'):0));
      let end=-1;
      if(len){const n=Number(len[1]);if(this.buf.length<soi+n)return this.cap();end=soi+n;}
      else{const e=this.buf.indexOf(EOI,soi+2);if(e<0)return this.cap();end=e+2;}
      const jpeg=this.buf.subarray(soi,end);this.buf=this.buf.subarray(end);
      try{this.onFrame(Buffer.from(jpeg));}catch{}
    }
  }
  // Between frames only a part's headers are kept (a few kilobytes at most), so its Content-Length is still there when the JPEG starts.
  trim(){if(this.buf.length>4096)this.buf=this.buf.subarray(this.buf.length-4096);}
  // A frame still arriving: everything is kept (its headers too) unless it has grown past the limit.
  cap(){if(this.buf.length>this.limit)this.buf=Buffer.alloc(0);}
}
const SOI=Buffer.from([0xff,0xd8,0xff]),EOI=Buffer.from([0xff,0xd9]);

// GET a small JSON document with a timeout.
function getJson(host,port,file,timeout=2000){
  return new Promise((resolve,reject)=>{
    const req=http.get({host,port,path:file,timeout,headers:{Accept:'application/json'}},res=>{
      if(res.statusCode!==200){res.resume();return reject(Error(`The Pi answered with error ${res.statusCode}.`));}
      let size=0;const parts=[];res.on('data',c=>{size+=c.length;if(size>65536){req.destroy();reject(Error('The Pi sent too much.'));}else parts.push(c);});
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch{reject(Error('That is not a Torque field camera.'));}});});
    req.on('timeout',()=>req.destroy(Object.assign(Error('timeout'),{code:'ETIMEDOUT'})));
    req.on('error',e=>reject(reach(e,host)));
  });
}
const reach=(e,host)=>e.code==='ETIMEDOUT'?Error(`Torque could not reach ${host} within 2 seconds. Check that the Pi is on and on the same network as this computer.`)
  :e.code==='ENOTFOUND'?Error(`Torque could not find ${host} on this network. Check the address.`)
  :e.code==='ECONNREFUSED'?Error(`${host} is there, but nothing answers on that port. Check that the field camera service is running on the Pi.`)
  :e.message?.startsWith('The Pi')||e.message?.startsWith('That is')?e:Error(`Torque could not reach ${host}: ${e.message}`);

async function status(address){
  const a=parseAddress(address),s=await getJson(a.host,a.port,'/status.json');
  if(!s||s.app!=='torque-field-camera')throw Error('Something answers at that address, but it is not a Torque field camera.');
  return {address:a.text,version:String(s.version??''),camera:String(s.camera??''),width:Number(s.width)||0,height:Number(s.height)||0,fps:Number(s.fps)||0,ok:!!s.ok,error:s.error?String(s.error):''};
}

// One Pi stream at a time. send(frame) gives the page a frame; ack() says it took it.
class PiStream{
  constructor(send){this.send=send;this.req=null;this.latest=null;this.waiting=false;this.seq=0;this.epoch=0;}
  start(address){
    const a=parseAddress(address);this.stop();const epoch=++this.epoch;
    return new Promise((resolve,reject)=>{
      const req=this.req=http.get({host:a.host,port:a.port,path:'/stream.mjpg',timeout:5000},res=>{
        if(res.statusCode!==200||!/multipart/i.test(res.headers['content-type']||'')){res.resume();req.destroy();return reject(Error('The Pi did not send a video stream.'));}
        req.setTimeout(10000);const split=new MjpegSplitter(jpeg=>{if(epoch!==this.epoch)return;this.latest={seq:++this.seq,receivedAt:Date.now(),bytes:jpeg};this.pump();});
        res.on('data',c=>{if(epoch===this.epoch)split.push(c);});res.on('end',()=>{if(epoch===this.epoch)this.ended('The Pi stopped sending pictures.');});
        resolve({address:a.text});});
      req.on('timeout',()=>req.destroy(Object.assign(Error('timeout'),{code:'ETIMEDOUT'})));
      req.on('error',e=>{if(epoch!==this.epoch)return;const err=reach(e,a.host);if(this.req===req&&req.res)this.ended(err.message);reject(err);});
    });
  }
  pump(){if(this.waiting||!this.latest)return;const f=this.latest;this.latest=null;this.waiting=true;this.send(f);}
  ack(){this.waiting=false;this.pump();}
  ended(error){this.req=null;this.latest=null;this.waiting=false;this.send({ended:true,error});}
  stop(){this.epoch++;const r=this.req;this.req=null;this.latest=null;this.waiting=false;try{r?.destroy();}catch{}}
}

// The Pi's server, copied into the folder the team picks (as field-camera-pi/), install.sh still runnable.
function savePiFiles(folder){
  const src=path.join(__dirname,'..','examples','field-camera-pi');if(!fs.existsSync(src))throw Error('The Raspberry Pi files are missing from this copy of Torque.');
  const dest=path.join(folder,'field-camera-pi');fs.cpSync(src,dest,{recursive:true,force:true});
  try{fs.chmodSync(path.join(dest,'install.sh'),0o755);}catch{}
  return dest;
}

// The files a team prints its tags from (ui/field-camera-print.js), written into a folder of their own inside the folder
// the team picks. input: {kind: 'two-colour'|'one-colour', sizeMm, tags: [{id, role: 'corner'|'robot'}]}. chooseFolder()
// shows the folder picker and resolves to a path, or null when cancelled. → {folder, files (names), plates, oversize} or null.
function checkPrint(input){
  const Print=require('../ui/field-camera-print.js'),L=Print.LIMITS,o=input&&typeof input==='object'?input:{};
  if(o.kind!=='two-colour'&&o.kind!=='one-colour')throw Error('Choose two colours or one colour.');
  const size=o.sizeMm===undefined?L.defaultSize:o.sizeMm;
  if(typeof size!=='number'||!Number.isFinite(size)||size<L.minSize||size>L.maxSize)throw Error(`The tag size must be from ${L.minSize} to ${L.maxSize} mm.`);
  if(!Array.isArray(o.tags)||!o.tags.length)throw Error('Choose at least one tag to print.');
  if(o.tags.length>L.maxTags)throw Error(`Torque makes at most ${L.maxTags} tags at a time.`);
  const tags=o.tags.map(t=>{
    if(!t||typeof t!=='object'||!Number.isInteger(t.id)||t.id<0||t.id>L.maxId)throw Error(`Tag numbers go from 0 to ${L.maxId}.`);
    if(t.role!=='corner'&&t.role!=='robot')throw Error('Each tag is either a corner or the robot.');
    return {id:t.id,role:t.role};});
  return {kind:o.kind,sizeMm:size,tags};
}
async function makeFiles(input,{chooseFolder}){
  const request=checkPrint(input),Print=require('../ui/field-camera-print.js');
  const base=await chooseFolder();if(!base)return null;
  const made=Print.makeFiles(request),folder=path.join(base,made.folder);
  fs.mkdirSync(folder,{recursive:true});
  for(const f of made.files)fs.writeFileSync(path.join(folder,f.name),f.data);
  return {folder,files:made.files.map(f=>f.name),plates:made.plates,oversize:made.oversize};
}

// A Pi camera's picture size and frame rate: POST /settings, then its new status. The Pi reopens its camera before it
// answers (up to 5 s), so the answer may take that long; reaching it uses the same address rules and messages as status().
async function piSettings(input){
  const o=input&&typeof input==='object'?input:{},a=parseAddress(o.address);
  const whole=(v,lo,hi,what)=>{if(!Number.isInteger(v)||v<lo||v>hi)throw Error(`The ${what} must be a whole number from ${lo} to ${hi}.`);return v;};
  const body=JSON.stringify({width:whole(o.width,160,4096,'width'),height:whole(o.height,120,2160,'height'),fps:whole(o.fps,1,60,'frame rate')});
  return new Promise((resolve,reject)=>{
    let connected=false;
    const req=http.request({host:a.host,port:a.port,path:'/settings',method:'POST',agent:false,timeout:2000,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),Accept:'application/json'}},res=>{
      let size=0;const parts=[];
      res.on('data',c=>{size+=c.length;if(size>65536){req.destroy();reject(Error('The Pi sent too much.'));}else parts.push(c);});
      res.on('end',()=>{let s=null;try{s=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{}
        if(res.statusCode!==200)return reject(Error(s?.error?`The Pi did not take those settings: ${s.error}`:`The Pi answered with error ${res.statusCode}.`));
        if(!s||s.app!=='torque-field-camera')return reject(Error('Something answers at that address, but it is not a Torque field camera.'));
        resolve({address:a.text,version:String(s.version??''),camera:String(s.camera??''),width:Number(s.width)||0,height:Number(s.height)||0,fps:Number(s.fps)||0,ok:!!s.ok,error:s.error?String(s.error):''});});});
    // 2 s to connect, as status(); once connected, the Pi may take up to 5 s to reopen its camera. A socket of its own
    // (agent: false), so the longer wait starts when this one connects.
    req.on('socket',sock=>sock.once('connect',()=>{connected=true;req.setTimeout(8000);}));
    req.on('timeout',()=>req.destroy(Object.assign(Error('timeout'),{code:connected?'ESLOW':'ETIMEDOUT'})));
    req.on('error',e=>reject(e.code==='ESLOW'?Error(`${a.host} took the settings but did not answer within 8 seconds. Check the camera on the Pi.`):reach(e,a.host)));
    req.end(body);
  });
}

module.exports={DEFAULT_PORT,parseAddress,MjpegSplitter,getJson,status,piSettings,PiStream,savePiFiles,checkPrint,makeFiles};
