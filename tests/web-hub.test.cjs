'use strict';
require('./no-robot.cjs');
// tests/fixtures/web-hub.cjs: the real TorqueLink.java over real HTTP in front of the simulators, driven by the website's own
// Wi-Fi code (web/wifi.js, web/own.js, ui/ftc/robot-wire.js) as a browser on the local copy (Origin http://127.0.0.1:8787) would.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules'),javac=path.join(__dirname,'../sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac');
const ORIGIN='http://127.0.0.1:8787',wait=ms=>new Promise(r=>setTimeout(r,ms));
const skip=!fs.existsSync(javac)?'the simulator’s JDK (sim-runtime/java) is not built here':!fs.existsSync(path.join(deps,'esbuild'))?'Build simulation dependencies first (esbuild).':false;
const freePort=()=>new Promise((ok,fail)=>{const s=net.createServer();s.once('error',fail);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>ok(p));});});

// The website's modules in one bundle, with fetch given in: it rewrites the robot's port 8080 to the fixture's and sends the page's Origin.
async function website(hubUrl){
  const entry=`export {TorqueWifi} from '../web/wifi.js';export {debugCurrent,debugName} from '../web/own.js';export {station} from '../web/station.js';import Wire from '../ui/ftc/robot-wire.js';export {Wire};`;
  // robot-config.js reaches for the simulator's hardware list only to name a model, inside a try: left out here (it pulls the whole app in).
  const noHardware={name:'no-hardware',setup(b){b.onResolve({filter:/sim-hardware\.js$/},()=>({path:'none',namespace:'none'}));b.onLoad({filter:/.*/,namespace:'none'},()=>({contents:'module.exports=null',loader:'js'}));}};
  const code=(await require(path.join(deps,'esbuild')).build({stdin:{contents:entry,resolveDir:__dirname,loader:'js'},bundle:true,write:false,format:'iife',globalName:'web',platform:'browser',target:'es2022',loader:{'.java':'text'},plugins:[noHardware],logLevel:'silent'})).outputFiles[0].text;
  const fetch=(url,init={})=>globalThis.fetch(String(url).replace('http://127.0.0.1:8080',hubUrl),{...init,headers:{...init.headers,Origin:ORIGIN}});
  return new Function('fetch',code+';return web;')(fetch);
}

test('a browser on the local copy reaches the simulated hub through the real TorqueLink: ping, rc, Robocol and Torque Debug',{skip,timeout:60000},async t=>{
  const {startWebHub}=require('./fixtures/web-hub.cjs'),hub=await startWebHub({port:await freePort()});t.after(()=>hub.close());
  const ask=(p,init={})=>fetch(hub.url+p,{...init,headers:{Origin:ORIGIN,...init.headers}});

  // Make two real requests on one socket. The second must not inherit the first origin.
  const http=require('node:http'),agent=new http.Agent({keepAlive:true,maxSockets:1});
  t.after(()=>agent.destroy());
  const post=origin=>new Promise((resolve,reject)=>{
    const req=http.request(hub.url+'/torque/robocol',{agent,method:'POST',headers:{origin}},res=>{
      res.resume();res.on('end',()=>resolve([req.reusedSocket,res.statusCode,res.headers.connection]));
    });
    req.on('error',reject);req.end('body');
  });
  // Missing station ID is checked after the body has been consumed.
  assert.deepEqual(await post(ORIGIN),[false,400,'keep-alive']);
  assert.deepEqual(await post('https://example.com'),[true,403,'close']);
  let r=await ask('/torque/ping');
  assert.equal(r.status,200);assert.equal(await r.text(),'{"torque":6}');assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);
  r=await fetch(hub.url+'/torque/rc?path=%2Fjs%2FrcInfo.json');
  assert.equal(r.status,403,'no Origin: refused');assert.equal(r.headers.get('access-control-allow-origin'),null);
  r=await ask('/torque/rc?path=%2Fjs%2FrcInfo.json');
  assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN);const info=await r.json();
  assert.deepEqual([info.deviceName,info.isREVControlHub,info.activeConfigName],['9999-C-RC',true,'competition']);
  assert.equal(info.passphrase,hub.passphrase,'the link passes rcInfo as the Robot Controller gives it, Wi-Fi password and all');
  r=await fetch(hub.url+'/torque/nothing');assert.equal(r.status,404);assert.equal(r.headers.get('access-control-allow-origin'),null,'an unknown page: 404 with no CORS, as the RC');
  r=await ask('/torque/robocol?s=x',{method:'OPTIONS'});assert.equal(r.status,204,'a preflight reaches the helper');

  const web=await website(hub.url),c=web.TorqueWifi.open('127.0.0.1'),name=web.debugName();
  assert.deepEqual(await web.debugCurrent(c),{current:true,opMode:name},'today’s Torque Debug is on and built, as the website checks it');

  await web.Wire.session(c,async({ds,until})=>{
    await until(s=>s.opModes.some(m=>m.name===name),8000,'Torque Debug is not in the op mode list');
    assert.ok(ds.state.opModes.some(m=>m.name==='Field Centric TeleOp'),'the simulator’s own op modes are listed too');
    ds.initOpMode(name);await until(s=>s.activeOpMode===name&&s.opModeState==='init',5000,'INIT did not take');
    ds.startOpMode(name);await until(s=>s.activeOpMode===name&&s.opModeState==='running',5000,'START did not take');

    const link=await c.tcp(20886);let text='',ended=false;link.onData(b=>text+=new TextDecoder().decode(b));link.onClose(()=>ended=true);
    const beat=setInterval(()=>link.write(new TextEncoder().encode('P\n')),100);
    try{for(let i=0;i<50&&(text.split('\n').length<5||!hub.debug.commands.includes('P'));i++)await wait(100);}finally{clearInterval(beat);}
    const lines=text.split('\n').filter(Boolean).map(l=>JSON.parse(l));
    assert.equal(lines[0].deck,'debug','the manifest comes first');assert.ok(lines[0].motors.includes('front_left'));
    assert.ok(lines.slice(1).filter(l=>typeof l.t==='number').length>=3,'at least three readings: '+lines.length);
    assert.ok(hub.debug.commands.includes('P'),'the heartbeats reached Torque Debug');

    ds.stopOpMode();await until(s=>s.opModeState==='stopped',5000,'STOP did not take');
    for(let i=0;i<40&&!ended;i++)await wait(100);
    assert.ok(ended,'the debug link ends once the op mode stops');
  },{timeout:8000});

  // OnBot Java's writes through /torque/rc, as web/own.js puts Torque Debug on again: save, read back, build, delete.
  const form=v=>encodeURIComponent(v).replace(/[!'()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16));
  const probe='@TeleOp(name = "Probe")\npublic class Probe extends LinearOpMode { /* 1+1 = 2, 100% sure, café */ }\n';
  assert.equal((await c.http('POST','/java/file/save?f=/src/Probe.java','data='+form(probe))).status,200);
  assert.deepEqual(await c.http('GET','/java/file/get?f=/src/Probe.java'),{status:200,text:probe},'read back byte for byte');
  assert.equal((await c.http('GET','/java/build/start')).status,200);
  for(let i=0;i<30&&!JSON.parse((await c.http('GET','/java/build/status')).text).completed;i++)await wait(100);
  assert.match((await c.http('GET','/java/build/log')).text,/Build SUCCEEDED/);
  assert.ok(hub.robot.sim.opModes.some(m=>m.name==='Probe')&&hub.robot.sim.opModes.some(m=>m.name===name),'a build lists what OnBot Java holds');
  assert.equal((await c.http('POST','/java/file/delete','delete='+form(JSON.stringify(['/src/Probe.java'])))).status,200);
  assert.equal((await c.http('GET','/java/file/get?f=/src/Probe.java')).status,404,'deleted');
  // Settings → Robot Controller: the Wi-Fi settings pass through the link as Manage sends them.
  assert.equal((await c.http('POST','/changeNetworkSettings','name=9999-C-RC&password=torque%2012&channelName=auto')).status,200);
  assert.deepEqual(hub.network,[{name:'9999-C-RC',password:'torque 12',channelName:'auto'}]);

  // Every route's reply names the page's origin, a refusal too (no station named, so none is taken over).
  for(const route of ['/torque/robocol','/torque/debug']){r=await ask(route,{method:'POST',body:''});
    assert.equal(r.status,400,route);assert.equal(r.headers.get('access-control-allow-origin'),ORIGIN,route);}

  // Drive's Driver Station asks rcInfo through web/station.js, which never hands the robot's Wi-Fi password to the page.
  const doc={hidden:false,addEventListener(){},createElement:()=>({setAttribute(){},addEventListener(){},focus(){},remove(){},contentWindow:frameWindow})},frameWindow={focus(){}};
  Object.assign(globalThis,{document:doc,window:{addEventListener(){}}});t.after(()=>{delete globalThis.document;delete globalThis.window;});
  const s=web.station({mount:()=>({ownerDocument:doc,append(){}}),render(){},navigate(){},notes:{get:()=>null,set(){}},hardware:{}});
  try{assert.equal((await s.open(c,{name:'9999-C-RC',url:'http://127.0.0.1/',kind:'ftc'})).opened,true);
    const shown=await window.TorqueStation.connect(frameWindow).rcInfo();
    assert.equal(shown.deviceName,'9999-C-RC');assert.ok(!('passphrase' in shown),'no Wi-Fi password');assert.ok(!JSON.stringify(shown).includes(hub.passphrase));}
  finally{await s.close();}
});
