'use strict';
// MotionModule (a Raspberry Pi robot controller, github.com/AloeVeraZ/MotionModule) as Torque's live link, in the main process
// (the page's CSP keeps it off other hosts). Everything goes over MotionModule's own HTTP API on port 80:
//   GET  /healthz, /api/status, /api/programs, /api/hardware-file, /api/drive/controls, / (the page that holds the token)
//   POST /api/stop (no token), /api/drive/control, /api/motors/test, /api/servos/set, /api/servos/release,
//        /api/programs/select, /api/projects/deploy (each with the X-MotionModule-Token header)
// The token is made new each time MotionModule's service starts, so it is read again after a 403 or a restart.
//
// runDebug(host, ...) is the same thing to the rest of Torque as src/robot-link.cjs runDebug is for a Control Hub: a manifest,
// then frames 25 times a second in Torque Debug's shape, and Torque Debug's command lines (M, S, E, X, P). MotionModule has no
// encoders and no current sensing, so a motor's pos, vel and amps are null and its read count never goes up: Setup's motor
// check (ui/motor-check.js) answers Couldn't tell. The built-in IMU is an I2C device named imu, read as Torque Debug reads a
// Control Hub's: yaw left positive in degrees, wx/wy/wz in degrees a second, gx/gy/gz its acceleration in g.
//
// Safety: every power is limited to 100 % (and to MotionModule's own 50 % when its bench test has to be used instead of
// Torque's program); POST /api/stop goes on every way a run ends (stopped, lost, time, a failed command), and when /api/status
// stops answering for a second the run ends as lost, with a stop; MotionModule's own watchdog (500 ms) stops the motors if
// Torque goes quiet, so held powers are sent again every 100 ms; and nothing is sent unless a page asked for it.
//
// Test runs (DECK_HEADLESS=1, or DECK_NO_MOTIONMODULE=1 from tests/no-robot.cjs) reach only this computer's own addresses.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net'),dns=require('node:dns'),http=require('node:http');

// ---- requests: node:http rather than fetch
// fetch (undici) sets each socket's type of service before every request. When MotionModule restarts (a deploy, a program
// switch) the connections it kept open are reset, and on macOS setting that on a reset socket fails with EINVAL, thrown where
// nothing can catch it: Electron then stops the whole app behind a "JavaScript error in the main process" box. node:http sets
// nothing on its sockets, so a reset connection is only a request that failed, which the client already handles. Each client
// keeps its connections open (agent) so the 25-a-second status poll costs no new connection each time. Same answer as fetch
// for what the client reads: {ok, status, text(), arrayBuffer()}; a timeout rejects with the signal's TimeoutError, anything
// else with .cause.code. A FormData body is encoded as fetch would (multipart, with its boundary).
async function httpFetch(url,{method='GET',headers={},body,signal,agent=false}={}){
  let data=body,head={...headers};if(body instanceof FormData){const enc=new Response(body);data=Buffer.from(await enc.arrayBuffer());head['Content-Type']=enc.headers.get('content-type');}
  if(typeof data==='string')data=Buffer.from(data,'utf8');if(data)head['Content-Length']=String(data.length);
  return new Promise((resolve,reject)=>{if(signal?.aborted)return reject(signal.reason);
    const req=http.request(url,{method,headers:head,agent},res=>{const parts=[];res.on('data',c=>parts.push(c));res.on('error',reject);
      res.on('end',()=>{signal?.removeEventListener('abort',stop);const buf=Buffer.concat(parts);resolve({ok:res.statusCode>=200&&res.statusCode<300,status:res.statusCode,text:async()=>buf.toString('utf8'),arrayBuffer:async()=>buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length)});});});
    const stop=()=>{req.destroy();reject(signal.reason);};signal?.addEventListener('abort',stop,{once:true});
    req.on('error',e=>{signal?.removeEventListener('abort',stop);if(signal?.aborted)return reject(signal.reason);const err=Error(e.message);err.cause=e;reject(err);});
    req.end(data);});}

const MAX_POWER=1,TEST_POWER=0.5,OWN_NAME='Torque',OWN_ID='teleop/Torque';
const DEFAULT_HOSTS=['motionmodule.local','10.42.0.1'];
// MotionModule's own Wi-Fi when it finds no other (its README): Drive → Connect a MotionModule joins it on the desktop.
const HOTSPOT={ssid:'MotionModule',password:'motionrobot',address:'10.42.0.1'};
// A real timer: it keeps Node running while Torque waits (an unref'd one let a script exit part way through a restart).
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const finite=v=>typeof v==='number'&&Number.isFinite(v);

// ---- where requests may go
// host or host:port. A test run reaches only loopback (127.x, ::1, localhost).
function checkHost(host){const h=String(host||'').trim();
  const m=/^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9]([A-Za-z0-9-]{0,62}\.)*[A-Za-z0-9-]{1,63})(:(\d{1,5}))?$/.exec(h);
  if(!m||m[4]&&!(+m[4]>0&&+m[4]<65536))throw Error('Enter the Controller address, such as 10.42.0.1.');
  if(testRun()&&!loopback(m[1]))throw Error('Test runs never reach a real controller.');
  return h;}
const testRun=()=>process.env.DECK_HEADLESS==='1'||process.env.DECK_NO_MOTIONMODULE==='1';
function loopback(name){const n=name.replace(/^\[|\]$/g,'');return n==='localhost'||n==='::1'||net.isIPv4(n)&&n.startsWith('127.');}

// ---- one MotionModule's HTTP API
// fetch: injectable for tests. timeout: ms a request may take before it counts as failed.
// A .local name is looked up once (mDNS can take seconds on some systems, longer than a command may) and its address used
// until a request fails; lookup: injectable for tests.
function baseAddress(host,lookup){let ip=null,ipAsk=null;
  const local=/\.local(:\d+)?$/i.test(host),port=/:(\d+)$/.exec(host)?.[1];
  return async function base(){if(!local)return `http://${host}`;if(!ip)ip=await (ipAsk||=Promise.race([lookup(host.replace(/:\d+$/,'')),delay(5000).then(()=>null)]).catch(()=>null).finally(()=>{ipAsk=null;}));
    return ip?`http://${ip}${port?':'+port:''}`:`http://${host}`;};
}
function client(host,{fetch=null,timeout=1500,lookup=name=>dns.promises.lookup(name,{family:4}).then(r=>r.address)}={}){host=checkHost(host);let token=null,tokenAsk=null,base=baseAddress(host,lookup);
  const agent=fetch?null:new http.Agent({keepAlive:true,maxSockets:6});fetch||=(url,o)=>httpFetch(url,{...o,agent});
  async function call(method,route,{body,form,auth=false,ms=timeout,text=false,raw=false,still=null}={},again=true){
    const headers={};if(body!==undefined)headers['Content-Type']='application/json';if(auth)headers['X-MotionModule-Token']=await readToken();
    let r;try{const url=await base()+route;if(still&&!still())return null;
      r=await fetch(url,{method,headers,body:form||(body!==undefined?JSON.stringify(body):undefined),signal:AbortSignal.timeout(ms)});}
    catch(e){if(e?.name!=='TimeoutError')base=baseAddress(host,lookup);const err=Error(e?.name==='TimeoutError'||e?.name==='AbortError'?`The controller did not answer ${route} in time.`:`Could not reach the controller (${e?.cause?.code||e?.message||e}).`);err.code='UNREACHABLE';throw err;}
    // A 403 on a command is an old token (the service restarted): read it once more and try again.
    if(r.status===403&&auth&&again){token=null;return call(method,route,{body,form,auth,ms,text,raw,still},false);}
    if(raw&&r.ok)return Buffer.from(await r.arrayBuffer());
    const said=await r.text();if(text&&r.ok)return said;let data=null;try{data=JSON.parse(said);}catch{}
    if(!r.ok||data?.ok===false){const err=Error(data?.error||`The controller answered ${r.status} to ${route}.`);err.status=r.status;err.code=r.status===423?'LOADING':r.status===503?'UNAVAILABLE':'REFUSED';throw err;}
    return data;}
  function readToken(){if(token)return Promise.resolve(token);return tokenAsk||=(async()=>{try{const page=await call('GET','/',{text:true});const m=/dashboardToken\s*=\s*"([^"]+)"/.exec(page);
      if(!m)throw Error('The controller’s page did not give Torque a session. Update the controller.');return token=m[1];}finally{tokenAsk=null;}})();}
  return {host,
    get:(route,o)=>call('GET',route,o),
    // A file, as bytes (GET /api/projects/download needs the token, as a command does).
    bytes:(route,o={})=>call('GET',route,{raw:true,...o}),post:(route,body,o={})=>call('POST',route,{body,auth:true,...o}),
    // POST /api/stop needs no token, so it works even when the token is stale.
    stop:(ms=1000)=>call('POST','/api/stop',{body:{},ms}),
    deploy:(form,o={})=>call('POST','/api/projects/deploy',{form,auth:true,ms:30000,...o}),
    // The address a .local name was found at, once a request has looked it up.
    address:async()=>{const b=await base();return b.replace(/^http:\/\//,'').replace(/:\d+$/,'');},
    token:()=>readToken(),forget(){token=null;}};}

// ---- finding it
// The saved address first, then motionmodule.local, then the address it has on its own hotspot. Answers with the first that
// says it is a MotionModule: {host, name, project, version}, or null.
async function find({address='',saved='',fetch=null,timeout=1200}={}){
  const hosts=address?[checkHost(address)]:new Set([saved,...DEFAULT_HOSTS].filter(Boolean));
  for(const host of hosts){
    // A look only: no connection is kept open after it.
    try{const c=client(host,{fetch:fetch||((u,o)=>httpFetch(u,o)),timeout});const h=await c.get('/healthz');if(h?.ok!==true)continue;const s=await c.get('/api/status');if(!s?.robot)continue;
      // ip: the address it answered at (a .local name looked up), for Setup's line.
      return {host,ip:await c.address().catch(()=>''),name:s.system?.hostname||'Other',project:s.system?.active_project||'',version:s.system?.version||''};}catch{}}
  return null;}

// ---- /api/status as Torque Debug's manifest and frames
// motors by channel, servos by board and channel, and the built-in IMU as an I2C device (k imu).
function manifestOf(robot,{imuName='imu',cap=MAX_POWER}={}){const r=robot||{};
  const motors=Object.entries(r.motor_names||{}).map(([ch,n])=>[+ch,String(n)]).filter(([ch])=>Number.isInteger(ch)).sort((a,b)=>a[0]-b[0]);
  const servos=Object.entries(r.servo_names||{}).map(([key,n])=>{const [b,c]=String(key).split(':').map(Number);return [b,c,String(n),key];}).filter(([b,c])=>Number.isInteger(b)&&Number.isInteger(c)).sort((x,y)=>x[0]-y[0]||x[1]-y[1]);
  return {deck:'debug',version:1,controller:'motionmodule',chassisPulseMax:cap,railKept:0,servoHubs:0,
    motors:motors.map(x=>x[1]),servos:servos.map(x=>x[2]),crservos:[],digital:[],touch:[],cameras:[],lights:[],analog:[],
    i2c:r.imu?[{n:imuName,k:'imu'}]:[],hubs:[],
    mm:{motors:Object.fromEntries(motors.map(([ch,n])=>[n,ch])),servos:Object.fromEntries(servos.map(([b,c,n])=>[n,[b,c]]))}};}
// t: ms since the run began, as Torque Debug counts it.
function frameOf(robot,manifest,t){const r=robot||{},imu=r.imu,g=Array.isArray(imu?.gyro_dps)?imu.gyro_dps:[],acc=Array.isArray(imu?.acceleration_g)?imu.acceleration_g:[],num=v=>finite(v)?v:null;
  const m=manifest.motors.map(n=>{const p=r.motors?.[manifest.mm.motors[n]];return [null,null,finite(p)?p:0,null,0,0];});
  const s=manifest.servos.map(n=>{const [b,c]=manifest.mm.servos[n],cmd=r.servo_commands?.[`${b}:${c}`],v=cmd&&finite(cmd.value)?cmd.unit==='°'||cmd.unit==='deg'||cmd.unit==='degrees'?cmd.value/180:null:null;return [v,cmd?1:0,0];});
  const i=manifest.i2c.length?[{age:0,v:imu?.connected===false?null:{yaw:num(imu?.yaw),pitch:num(imu?.pitch),roll:num(imu?.roll),wx:num(g[0]),wy:num(g[1]),wz:num(imu?.rate)??num(g[2]),gx:num(acc[0]),gy:num(acc[1]),gz:num(acc[2])}}]:[];
  return {t,loop:null,v:null,m,s,c:[],d:[],touch:[],l:[],a:[],i,on:manifest.i2c.length?[imu?.connected===false?0:1]:[]};}

// ---- a Torque Debug line, read
// M name power, S name position (0 to 1), E name 0|1, X, P. Torque Debug splits on tabs; spaces are taken too for names without them.
function parseLine(line){if(typeof line!=='string'||!line||line.length>400||/[\r\n]/.test(line))return null;const f=line.includes('\t')?line.split('\t'):line.trim().split(/\s+/);
  const k=f[0];if(k==='X'||k==='P')return {k};
  if(k==='M'||k==='S'){const v=Number(f[2]);if(f.length<3||!f[1]||!Number.isFinite(v))return null;return {k,name:f[1],value:v};}
  if(k==='E'&&f[1])return {k,name:f[1],value:f[2]==='1'?1:0};
  return {k,unsupported:true};}

// ---- the live link
// mode: 'own' (Torque's program is selected: each motor through /api/drive/control, 100 %) or 'test' (MotionModule's bench
// test, /api/motors/test, 50 %). Same answer as robot-link.cjs runDebug: {ended, send, camera, stop, abandon}, ended
// resolving with stopped | lost | time | ended, or rejecting when it could not start.
function runDebug(host,{onManifest=()=>{},onFrame=()=>{},mode='own',imuName='imu',fetch=null,pollMs=40,holdMs=100,servoHoldMs=1000,lostMs=1000,commandMs=400,limit=60*60e3,now=()=>Date.now(),c=null}={}){
  c||=client(host,{fetch});const cap=mode==='own'?MAX_POWER:TEST_POWER;
  let finish=()=>{},over=false,manifest=null,manifestKey='',wake=null,pulse=null;const held=new Map(),sent=new Map(),servos=new Map();let lastFeed=0,servoFed=0,failures=0,restop=false,busy=false;
  const done=new Promise(r=>{finish=why=>{if(over)return;over=true;pulse?.cancel();held.clear();servos.clear();wake?.();r(why);};});
  // The pump sleeps until its next beat, a new command (wake) or the end; the poll until its next beat or the end.
  const nap=ms=>Promise.race([delay(ms),done,new Promise(r=>{wake=r;})]),rest=ms=>Promise.race([delay(ms),done]);
  const motor=n=>manifest?.mm.motors[n],servo=n=>manifest?.mm.servos[n];
  async function setChannel(ch,power,still=null){const p=Math.max(-cap,Math.min(cap,power));
    if(mode==='own')return c.post('/api/drive/control',{name:`m${ch}`,value:p},{ms:commandMs,still});
    return c.post('/api/motors/test',{channel:ch,power:p,confirmed:true},{ms:commandMs,still});}
  async function setMotor(name,power){const ch=motor(name);if(ch!==undefined)await setChannel(ch,power);}
  // Spin owns its cutoff here. A suspended renderer cannot extend it. The zero goes immediately, then
  // again after any power request that was already in flight and could have arrived after the first zero.
  function spin(name,power){
    if(over||pulse||busy||restop||!manifest?.motors.includes(name)||!finite(power)||power<=0||power>.85||
      [...held.values(),...sent.values()].some(v=>v!==0))return false;
    const channel=motor(name),end=performance.now()+700;
    let wakeSpin,brake=null,inFlight=false,repeatZero=false,cancelled=false,drove=false;
    const stopped=new Promise(r=>{wakeSpin=r;});
    const still=()=>!brake&&!over&&performance.now()<end;
    const zero=()=>setChannel(channel,0).then(()=>true,()=>false);
    function cut(){if(brake)return;repeatZero=inFlight;brake=zero();wakeSpin();}
    const task={channel,cancel(){cancelled=true;cut();}};pulse=task;
    const timer=setTimeout(cut,700);
    task.done=(async()=>{
      try{while(still()){
        inFlight=true;const reply=await setChannel(channel,power,still);inFlight=false;
        if(reply!==null)drove=true;
        if(still())await Promise.race([delay(holdMs),stopped]);
      }}catch{cancelled=true;}
      finally{cut();clearTimeout(timer);}
      let ok=await brake;if(repeatZero)ok=await zero();
      if(!ok){held.clear();servos.clear();sent.clear();await c.stop().catch(()=>{});}
      pulse=null;return ok&&drove&&!cancelled;
    })();
    return task.done;
  }
  async function setServo(name,pos){const at=servo(name);if(!at)return;await c.post('/api/servos/set',{board:at[0],channel:at[1],angle:Math.max(0,Math.min(1,pos))*180,confirmed:true},{ms:commandMs});}
  // The motors: what changed goes at once; while any is held off zero, all of them again every holdMs (MotionModule's
  // watchdog stops every motor after 500 ms with nothing new). One batch at a time, so nothing overtakes a newer command.
  async function pump(){
    while(!over){
      const t=now(),changed=[...held].filter(([n,p])=>sent.get(n)!==p),moving=[...held].filter(([,p])=>p!==0),feed=moving.length&&t-lastFeed>=holdMs;
      const batch=changed.length?changed:feed?moving:[];
      const servoBatch=servos.size&&t-servoFed>=servoHoldMs?[...servos]:[];
      // X while a command was on its way: that command may land after X's stop, so the stop goes again once it has, before
      // anything sent after X.
      if(restop){restop=false;await c.stop().catch(()=>{});sent.clear();continue;}
      if(!batch.length&&!servoBatch.length){await nap(Math.min(holdMs,25));continue;}
      busy=true;
      const writes=[...batch.map(([n,p])=>setMotor(n,p)),...servoBatch.map(([n,p])=>setServo(n,p))];
      try{await Promise.all(writes);for(const [n,p] of batch)sent.set(n,p);
        if(batch.length)lastFeed=now();if(servoBatch.length)servoFed=now();failures=0;}
      catch{pulse?.cancel();held.clear();servos.clear();sent.clear();
        // Stop immediately, then stop again after any sibling command that could arrive late.
        const stop=c.stop().catch(()=>{});await Promise.allSettled(writes);await stop;
        if(writes.length>1)await c.stop().catch(()=>{});
        if(over)break;if(++failures>=3){finish('lost');break;}await nap(holdMs);}
      finally{busy=false;}}}
  async function poll(){let lastOk=now();const start=now();
    while(!over){const at=now();
      try{const s=await c.get('/api/status',{ms:Math.max(lostMs,300)});if(over)break;lastOk=now();const robot=s?.robot||{};
        const next=manifestOf(robot,{imuName,cap}),key=JSON.stringify([next.motors,next.servos,next.i2c]);
        if(key!==manifestKey){manifestKey=key;manifest=next;onManifest(next);}
        onFrame(frameOf(robot,manifest,now()-start));}
      catch{if(over)break;if(now()-lastOk>=lostMs){finish('lost');break;}}
      if(now()-start>=limit){finish('time');break;}
      await rest(Math.max(0,pollMs-(now()-at)));}}
  const ended=(async()=>{
    // First answer, or it did not start.
    let first;try{first=await c.get('/api/status',{ms:3000});}catch(e){over=true;throw Error(`The controller did not answer (${e.message})`);}
    manifest=manifestOf(first?.robot,{imuName,cap});manifestKey=JSON.stringify([manifest.motors,manifest.servos,manifest.i2c]);onManifest(manifest);
    const loops=[poll(),pump()];const why=await done;await Promise.allSettled(loops);await pulse?.done;return why;})()
    // However it ends, the robot is told to stop (POST /api/stop needs no token), and once more if the first did not answer.
    .finally(async()=>{held.clear();servos.clear();for(let i=0;i<2;i++){try{await c.stop(1000);break;}catch{}}});
  ended.catch(()=>{});
  return {ended,mode,spin,
    send(line){const cmd=parseLine(line);if(!cmd||over||!manifest)return false;
      if(cmd.k==='P')return true;
      if(cmd.k==='X'){pulse?.cancel();held.clear();servos.clear();sent.clear();if(busy)restop=true;void c.stop().catch(()=>{});wake?.();return true;}
      if(cmd.k==='M'){if(!manifest.motors.includes(cmd.name)||pulse&&cmd.value!==0)return false;
        if(pulse&&motor(cmd.name)===pulse.channel)pulse.cancel();held.set(cmd.name,Math.max(-cap,Math.min(cap,cmd.value)));wake?.();return true;}
      if(cmd.k==='S'){if(!servo(cmd.name))return false;servos.set(cmd.name,cmd.value);servoFed=0;wake?.();return true;}
      if(cmd.k==='E'){const at=servo(cmd.name);if(!at)return false;if(!cmd.value){servos.delete(cmd.name);void c.post('/api/servos/release',{board:at[0],channel:at[1]},{ms:commandMs}).catch(()=>{});}return true;}
      return false;},
    camera(){return false;},
    stop(why='stopped'){finish(why);},
    abandon(){finish('stopped');},
    held:()=>Object.fromEntries(held)};}

// ---- Torque's own program (src/onmm/torque/robot.py) on the robot
// Its stamp: the program and the hardware.py beside it. A copy whose stamp differs is put on again.
const OWN_SOURCE=path.join(__dirname,'onmm','torque','robot.py');
const hash=s=>crypto.createHash('sha256').update(String(s)).digest('hex').slice(0,12);
const ownTemplate=()=>fs.readFileSync(OWN_SOURCE,'utf8').replace(/\r\n/g,'\n');
function ownStamp(hardware,template=ownTemplate()){return `${hash(template)}-${hash(hardware||'')}`;}
function ownFiles(hardware,template=ownTemplate()){const stamp=ownStamp(hardware,template);
  const files={[`${OWN_NAME}/robot.py`]:template.replace('__TORQUE_STAMP__',stamp)};if(hardware)files[`${OWN_NAME}/hardware.py`]=hardware;
  files[`${OWN_NAME}/README.md`]=`# Torque\n\nTorque puts this program on the robot and selects it only while its Calibrate or Setup pages drive the motors. It selects your own program again 30 seconds after nothing needs it. hardware.py is a copy of your program's, so every motor keeps its name and direction. You can delete this folder; Torque puts it back when it needs it.\n`;
  return {files,stamp};}
// The deployed program's stamp, read from its controls (only while it is the selected program).
async function activeStamp(c){const r=await c.get('/api/drive/controls');const d=(r?.controls||[]).map(x=>/^torque:(\S+)/.exec(x.detail||'')?.[1]).find(Boolean);return d||null;}
async function programs(c){const [t,a]=await Promise.all([c.get('/api/programs?mode=teleop'),c.get('/api/programs?mode=autonomous')]);
  return {active:t?.active||'',available:t?.available===true,loading:!!t?.loading,list:[...(t?.programs||[]),...(a?.programs||[])].map(p=>p.id)};}
const modeOf=id=>String(id).split('/')[0]==='autonomous'?'autonomous':'teleop';
// Whether the copy on the robot is this one. record: what Torque last put there ({stamp}).
async function ownCurrent(c,record={}){const p=await programs(c);const deployed=p.list.includes(OWN_ID);if(!deployed)return {current:false,deployed,active:p.active,available:p.available};
  const template=ownTemplate();
  if(p.active===OWN_ID){const stamp=await activeStamp(c).catch(()=>null);return {current:!!stamp&&stamp.split('-')[0]===hash(template),deployed,active:p.active,available:p.available};}
  const hardware=await c.get('/api/hardware-file',{text:true}).catch(()=>'');return {current:record.stamp===ownStamp(hardware,template),deployed,active:p.active,available:p.available};}
// Waits for the service to come back after a deploy (a new token) or a program to finish loading.
// was: the token before the restart; a new one means the service has restarted. /healthz first, then the token, then the
// programs, every pause ms on a real timer, and a plain error once ms is over.
async function untilBack(c,{was='',ms=60000,pause=500}={}){const end=Date.now()+ms;
  while(Date.now()<end){await delay(pause);
    try{if((await c.get('/healthz',{ms:2000}))?.ok!==true)continue;c.forget();const t=await c.token();if(was&&t===was)continue;const p=await programs(c);if(!p.loading)return p;}catch{}}
  throw Error(`The controller did not come back within ${Math.round(ms/1000)} s after the restart. Check that it is switched on, then try again.`);}
// multipart form for /api/projects/deploy: files, paths, project_name.
// A file is text or bytes (a folder read back from the robot goes back exactly as it came).
function deployForm(name,files){const form=new FormData();for(const [p,text] of Object.entries(files)){form.append('files',new Blob([text],{type:'text/plain'}),p.split('/').pop());form.append('paths',p);}form.append('project_name',name);return form;}
// Puts teleop/Torque on the robot (MotionModule activates it and restarts its service), keeping what was selected before.
// remember(previous): called first with the team's program, so it is never lost.
// remember runs before anything is sent, so the team's program is kept even if the wait after fails. wait: ms for the restart.
async function deployOwn(c,{remember=()=>{},wait=60000}={}){const p=await programs(c);if(!p.available)throw Error('This controller cannot switch programs. Update the controller, then try again.');
  if(p.active&&p.active!==OWN_ID)await remember({program:p.active,mode:modeOf(p.active)});
  const hardware=await c.get('/api/hardware-file',{text:true});const {files,stamp}=ownFiles(hardware);const was=await c.token();
  await c.deploy(deployForm(OWN_NAME,files));const after=await untilBack(c,{was,ms:wait});
  if(after.active!==OWN_ID)throw Error('The controller did not select Torque’s program after putting it on.');return {built:true,opMode:OWN_NAME,stamp,previous:p.active!==OWN_ID?p.active:''};}
// Selects a program (no restart on the installed runtime) and waits until it has loaded.
async function select(c,id,{ms=20000}={}){if(!id)return false;const p=await programs(c);if(p.active===id&&!p.loading)return false;
  try{await c.post('/api/programs/select',{program:id,mode:modeOf(id)},{ms});}catch(e){if(e.code!=='LOADING')throw e;}
  const end=Date.now()+ms;let q=null;while(Date.now()<end){q=await programs(c).catch(()=>null);if(q&&!q.loading)break;await delay(300);}
  if(q?.active!==id)throw Error(`The controller did not select ${id}.`);return true;}
// Torque's program, selected; remember(previous) first.
async function selectOwn(c,{remember=()=>{}}={}){const p=await programs(c);if(p.active===OWN_ID)return false;if(p.active)await remember({program:p.active,mode:modeOf(p.active)});return select(c,OWN_ID);}
// The team's program back, but only if Torque's is still the one selected (they may have picked another since).
async function selectBack(c,previous){const p=await programs(c);if(p.active!==OWN_ID||!previous?.program||previous.program===OWN_ID)return {changed:false};await select(c,previous.program);return {changed:true};}

// ---- Export → Autonomous → Send to robot
// The folder MotionModule's own Driver Station runs: autonomous/<name> with the exported autonomous.py, robot_actions.py,
// a robot.py that says it is an autonomous, and the team's hardware.py so every motor keeps its name and direction.
function autoName(route){const s=String(route||'').normalize('NFKD').replace(/[^\w.-]+/g,'_').replace(/^[^A-Za-z0-9]+/,'').replace(/_+/g,'_').slice(0,64).replace(/[._-]+$/,'');
  const n=s||'Torque_route';return /^(active|Autonomous Driver|Torque)$/i.test(n)?`${n}_route`:n;}
function autoWrapper(name){return `"""${name.replace(/"""/g,'')}: an autonomous route made in Torque.

The controller loads this file from robots/autonomous/${name}. The route itself is
autonomous.py, with robot_actions.py beside it; hardware.py is a copy of the
team's own, so every motor keeps its name and direction.
"""

PROGRAM_MODE = "autonomous"
`;}
// files: {'autonomous.py': text, 'robot_actions.py': text}. mine: names Torque put there before (it replaces only those).
async function deployAutonomous(c,{route,files,mine=[],wait=60000}={}){const name=autoName(route);const p=await programs(c);if(!p.available)throw Error('This controller cannot take programs from Torque. Update the controller, then try again.');
  const id=`autonomous/${name}`;if(p.list.includes(id)&&!mine.includes(name))throw Error(`The controller already has an autonomous called “${name}” that Torque did not put there. Rename this route in Simulate, then send it again.`);
  if(!files?.['autonomous.py'])throw Error('There is no autonomous.py to send.');
  const hardware=await c.get('/api/hardware-file',{text:true});const all={[`${name}/robot.py`]:autoWrapper(name),[`${name}/hardware.py`]:hardware};
  for(const [f,text] of Object.entries(files))if(/^[\w.-]+\.(py|md|txt)$/.test(f)&&typeof text==='string')all[`${name}/${f}`]=text;
  const was=await c.token();await c.deploy(deployForm(name,all));const after=await untilBack(c,{was,ms:wait});return {name,id,active:after.active===id};}

// ---- Setup → MotionModule and Setup → Configure
// What Setup shows: the software, the program in use, the IMU, every motor channel with its GPIOs (read-only: MotionModule
// locks its wiring) and the servo boards, with hardware.py read as Torque edits it (src/motionmodule-hardware.cjs). GETs only.
const HW=require('./motionmodule-hardware.cjs');
async function info(c,previous){const [s,cfg,file,p]=await Promise.all([c.get('/api/status'),c.get('/api/config'),c.get('/api/hardware-file',{text:true}),programs(c).catch(()=>null)]);
  const robot=s?.robot||{},sys=s?.system||{},imu=robot.imu||null;let hardware=null,problem='';try{hardware=HW.parse(file);}catch(e){problem=e.message;}
  const rows=Array.isArray(cfg?.bench_motors)?cfg.bench_motors:Array.isArray(cfg?.motors)?cfg.motors:[];
  const motors=rows.map(r=>({channel:r.motor,name:r.name,inverted:!!r.inverted,forwardGpio:r.in1_bcm,reverseGpio:r.in2_bcm,driver:r.driver,output:r.output})).filter(m=>Number.isInteger(m.channel)).sort((a,b)=>a.channel-b.channel);
  const sv=cfg?.servos||{};
  const active=p?.active||sys.active_project||'',teamProgram=active===OWN_ID?(previous?.program!==OWN_ID&&p?.list.includes(previous?.program)?previous.program:''):active;
  return {version:sys.version||'',hostname:sys.hostname||'',active,torqueActive:active===OWN_ID,teamProgram,canDeploy:!!p?.available&&!p.loading,
    imu:imu?{chip:imu.chip||'',name:imu.name||'',connected:imu.connected!==false,calibrated:imu.calibrated===true,detail:imu.detail||''}:null,
    motors,servos:{enabled:sv.enabled!==false,boards:(robot.servo_boards||[]).map(b=>({index:b.index,address:b.address,available:b.available!==false,error:b.error||b.fault||''})),
      addresses:sv.addresses||[],minPulse:sv.minimum_pulse_us??null,maxPulse:sv.maximum_pulse_us??null,frequency:sv.frequency_hz??null,channels:(sv.outputs||[]).map(o=>({board:o.board,channel:o.channel,name:o.name}))},
    hardwareSource:cfg?.hardware_file?.source||'',hardwareText:typeof file==='string'?file:'',hardware:hardware&&{motors:hardware.motors,servos:hardware.servos},problem};}
// The edited hardware.py, from the one the robot uses now: for the team to deploy themselves when Torque cannot.
function hardwareEdited(file,edits){return HW.edit(file,edits);}
// Setup → Configure → Save: the team's program folder goes back on with only hardware.py changed.
// 1. Torque's own program may be the one selected (Setup → Debug selects it): the team's (previous) is selected first, so
//    what is read is the team's own folder. With none known, nothing happens and the caller offers the file instead.
// 2. GET /api/projects/download gives that folder. Every file in it has to be one deploy takes back (deployable), or nothing
//    is sent: a file left out would be lost, since a deploy replaces the folder (MotionModule keeps the old one as a backup).
// 3. hardware.py is edited as text (HW.edit: names and inverted only, GPIOs checked unchanged). A name the program's own code
//    still uses is refused: renaming it would stop the program loading.
// 4. POST /api/projects/deploy with the folder's own name, every other file byte for byte; MotionModule checks it, keeps the
//    old folder under backups, selects it and restarts. -> {program, changed, files, renamed}
async function saveHardware(c,{edits,previous,expectedProgram,expectedHardware,wait=60000,select:pick=select}={}){let p=await programs(c);
  const stale=()=>Error('The selected program or hardware.py changed. Open Setup → Other, press Check again, then review your changes in Configure.');
  const checkProgram=state=>{if(state.loading||state.active!==expectedProgram||!state.list.includes(expectedProgram))throw stale();};
  if(!p.available){const e=Error('This controller cannot take a program folder from Torque. Save hardware.py to a file instead, and put it on from the controller’s own page.');e.code='NO_DEPLOY';throw e;}
  if(p.active===OWN_ID){if(!previous?.program||previous.program===OWN_ID||!p.list.includes(previous.program)){const e=Error('Torque’s own program is selected on the controller, and Torque does not know which program is yours. Select your program on the controller’s own page, then press Save again.');e.code='NO_PROGRAM';throw e;}
    if(p.loading||previous.program!==expectedProgram||typeof expectedHardware!=='string')throw stale();
    await pick(c,previous.program);p=await programs(c);}
  if(!p.active||p.active===OWN_ID){const e=Error('The controller has no program of yours selected, so there is no folder to save hardware.py into.');e.code='NO_PROGRAM';throw e;}
  checkProgram(p);if(typeof expectedHardware!=='string')throw stale();
  const files=HW.readZip(await c.bytes('/api/projects/download',{auth:true,ms:30000})),{root,problems}=HW.deployable(files);
  if(problems.length){const e=Error(`Torque did not send ${p.active} back, because the controller would not take all of it: ${problems.join(' ')} Save hardware.py to a file instead.`);e.code='CANT_RESEND';throw e;}
  if(root!==expectedProgram.split('/')[1]||!files[`${root}/robot.py`])throw stale();
  const at=`${root}/hardware.py`,live=await c.get('/api/hardware-file',{text:true});
  const old=files[at]?new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(files[at]):live;
  // Python's hardware-file endpoint reads text with universal newlines. Edit the original ZIP bytes' line endings.
  const normalized=text=>text.replace(/\r\n?/g,'\n');
  if(normalized(old)!==normalized(expectedHardware)||normalized(live)!==normalized(expectedHardware))throw stale();
  const next=HW.edit(old,edits);
  const gone=HW.renamed(old,next),used=HW.stillUsed(files,gone.map(g=>g.old),[at]);
  if(used.length){const e=Error(`Nothing was saved. ${[...new Set(used.map(u=>u.name))].map(n=>`“${n}”`).join(' and ')} ${used.length>1?'are':'is'} still used in ${[...new Set(used.map(u=>u.file.split('/').slice(1).join('/')))].join(' and ')}, so the program would not start with the new name. Change the name in your code first, or keep the name.`);e.code='IN_USE';throw e;}
  if(next===old)return {program:p.active,changed:false,files:Object.keys(files).length,renamed:[]};
  const out={...files,[at]:Buffer.from(next,'utf8')},was=await c.token();
  checkProgram(await programs(c));
  await c.deploy(deployForm(root,out));const after=await untilBack(c,{was,ms:wait});
  if(after.active!==expectedProgram)throw Error(`The controller restarted with ${after.active||'no program'} selected. Check ${expectedProgram} on the controller’s page before driving.`);
  return {program:expectedProgram,changed:true,files:Object.keys(out).length,renamed:gone};}

module.exports={httpFetch,MAX_POWER,TEST_POWER,OWN_NAME,OWN_ID,DEFAULT_HOSTS,HOTSPOT,checkHost,baseAddress,loopback,client,find,manifestOf,frameOf,parseLine,runDebug,ownStamp,ownFiles,ownCurrent,activeStamp,programs,deployOwn,select,selectOwn,selectBack,untilBack,deployForm,autoName,autoWrapper,deployAutonomous,info,hardwareEdited,saveHardware};
