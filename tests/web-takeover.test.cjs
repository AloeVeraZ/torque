'use strict';
require('./no-robot.cjs');
// web/takeover.js against the simulator's Robot Controller (tools/ftc-sim.cjs) on a made-up cable, with a made-up Driver Hub that takes
// the robot whenever nobody has talked to it for two seconds, as a real Control Hub lets it. No real robot is reached.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {SimController}=require('../tools/ftc-sim.cjs');
const deps=path.join(__dirname,'../.cache/simulation-deps/node_modules'),skip=fs.existsSync(path.join(deps,'esbuild'))?false:'Build simulation dependencies first.';
let code;
async function load(){
  code??=require(path.join(deps,'esbuild')).build({stdin:{contents:"export * from './web/takeover.js';export {default as Wire} from './ui/ftc/robot-wire.js';export {restartApp} from './web/wifi-link.js';",resolveDir:path.join(__dirname,'..')},
    bundle:true,write:false,format:'cjs',platform:'browser',target:'es2022',loader:{'.java':'text'},
    // As tools/web.cjs: robot-config.js is a page global.
    plugins:[{name:'page',setup(b){b.onResolve({filter:/\/robot-config\.js$/},()=>({path:'rc',namespace:'page'}));b.onLoad({filter:/.*/,namespace:'page'},()=>({contents:'module.exports={}'}));}}]});
  const m={exports:{}};new Function('module','exports',(await code).outputFiles[0].text)(m,m.exports);return m.exports;
}
const wait=ms=>new Promise(r=>setTimeout(r,ms)),REFUSED=/Another Driver Station is connected/;
// left: what the Driver Hub does as the app comes back ('waits', 'first': it is quicker than Torque, 'asks': every 250 ms, the first 125 ms after).
// starts: whether the app does. down: how long it takes. mute: the robot never says what runs (the simulator alone doesn't; a real one does).
function robot(t,{held=true,left='waits',starts=true,takes=300,mute=false}={}){
  const log=[],fns=new Set(),ends=new Set();let links=0,down=false,due=false,last=Date.now();
  const sim=new SimController({reject:held,send:b=>setImmediate(()=>{for(const fn of [...fns])fn(b);})}).start();
  const handle=sim.handle.bind(sim);
  if(!mute)sim.handle=(name,extra)=>name==='CMD_REQUEST_UI_STATE'?sim.command(sim.opState==='running'?'CMD_NOTIFY_RUN_OP_MODE':'CMD_NOTIFY_INIT_OP_MODE',sim.opMode):handle(name,extra);
  const hubAsks=()=>{if(!sim.peer)sim.reject=true;},up=()=>{down=false;last=Date.now();sim.reject=left==='first';
    if(left==='asks')r.asking=setTimeout(()=>{hubAsks();r.asking=setInterval(hubAsks,250);},125);};
  t.after(()=>clearInterval(r.asking));
  const hub=setInterval(()=>{if(!down&&hub.on&&Date.now()-last>2000)sim.reject=true;},50);hub.on=held;
  t.after(()=>{clearInterval(hub);sim.stop();});
  const c={kind:'usb',host:'usb',id:'usb:HUB1',serial:'HUB1',hooks:{},
    async shell(cmd){log.push(cmd);if(r.refuse)throw Error('The Control Hub disconnected.');
      if(cmd.startsWith('am force-stop')){down=true;sim.setOpMode('$Stop$Robot$','stopped',true);sim.peer=false;if(starts)setTimeout(()=>{if(left==='asks')due=true;else up();},takes);}return '';},
    async robocol(){links++;const mine=new Set(),closed=new Set();let open=true;
      const end=()=>{if(!open)return;open=false;for(const fn of mine)fns.delete(fn);for(const fn of closed)fn();};ends.add(end);
      // 'asks' comes up as Torque has just asked, so that whoever asks sooner after it wins, never chance.
      return {send(b){if(!open)return;if(down){if(due&&b[0]===3){due=false;up();}return;}last=Date.now();sim.receive(b);},onPacket(fn){mine.add(fn);fns.add(fn);return()=>fns.delete(fn);},onClose(fn){closed.add(fn);},async close(){end();}};}};
  const r={c,sim,log,hub,get links(){return links;},get open(){return fns.size;},cut(){for(const end of [...ends])end();},up:async()=>!down};
  return r;
}
const am=r=>r.log.filter(l=>l.startsWith('am ')),station=async ds=>ds.ds.state.connection;

test('a press takes the robot from the other Driver Station, stops the app once, and keeps the robot between sessions',{skip},async t=>{
  const {shared,takeBack,letRobotGo,Wire}=await load(),r=robot(t),c=shared(r.c);t.after(letRobotGo);
  await assert.rejects(Wire.session(c,station),REFUSED);await wait(50);
  assert.deepEqual(r.log,[],'nothing is sent to the app without the press');
  await takeBack(c,r.up);
  assert.deepEqual(r.log,['am force-stop com.qualcomm.ftcrobotcontroller; am start -n com.qualcomm.ftcrobotcontroller/org.firstinspires.ftc.robotcontroller.internal.PermissionValidatorWrapper']);
  await wait(3000);assert.equal(await Wire.session(c,station),'connected','three seconds later the Driver Hub still has not got it back');
  assert.ok(r.sim.commands.every(x=>!/_OP_MODE$/.test(x.name)),'and nothing it sent starts or stops an op mode');
  // Let go: the Driver Hub has it again, and the next session is refused without taking anything.
  letRobotGo();await wait(2600);await assert.rejects(Wire.session(shared(r.c),station),REFUSED);assert.equal(am(r).length,1,'one press, one takeover');
});

test('a robot the Driver Hub has already left is not restarted',{skip},async t=>{
  const {shared,takeBack,letRobotGo}=await load(),r=robot(t,{held:false});t.after(letRobotGo);
  await takeBack(shared(r.c),r.up);assert.deepEqual(r.log,[]);
});

test('the kept station steps aside for others on the cable and never keeps an op mode running',{skip},async t=>{
  const {shared,takeBack,letRobotGo,Wire}=await load(),r=robot(t),c=shared(r.c);t.after(letRobotGo);
  await takeBack(c,r.up);await wait(1200);r.hub.on=false;
  assert.equal(r.open,1,'the robot answered that nothing runs: kept');
  await Wire.session(c,async({ds,sent})=>{await sent(ds.initOpMode('Left behind'));await sent(ds.startOpMode('Left behind'));});
  assert.equal(r.sim.opState,'running');await wait(1000);assert.equal(r.open,0,'let go within a second');
  await wait(3500);assert.equal(r.sim.opState,'stopped','with its own station gone, the robot stops it by itself');
});

test('a robot that does not say what runs is let go',{skip},async t=>{
  const {shared,takeBack,letRobotGo}=await load(),r=robot(t,{mute:true});t.after(letRobotGo);
  await takeBack(shared(r.c),r.up);await wait(300);assert.equal(r.open,1);
  await wait(1000);assert.equal(r.open,0);
});

test('an app restart while the robot is kept ends with Torque holding it, though the Driver Hub asks too',{skip},async t=>{
  const {shared,takeBack,letRobotGo,Wire,restartApp}=await load(),r=robot(t,{left:'asks',takes:2500}),c=shared(r.c);t.after(letRobotGo);
  // The takeover itself first, before this Driver Hub starts asking.
  await takeBack(c,r.up);clearInterval(r.asking);await wait(300);
  // As Torque's Wi-Fi link going on does; the app is down longer than the two seconds after which the station knows.
  await restartApp(r.c);await wait(3500);
  assert.equal(r.sim.reject,false,'the Driver Hub did not get it');assert.equal(await Wire.session(c,station),'connected');
});

test('what went wrong is said: the other station was first, the app stayed down, the cable was pulled, the hub refused',{skip},async t=>{
  // The 75 s wait, shortened.
  const real=globalThis.setTimeout;t.mock.method(globalThis,'setTimeout',(f,ms,...a)=>real(f,ms===75000?1500:ms,...a));
  const {shared,takeBack,letRobotGo}=await load();t.after(letRobotGo);
  let r=robot(t,{left:'first'});await assert.rejects(takeBack(shared(r.c),r.up),/got the robot first again\. Turn off the Driver Hub/);assert.equal(am(r).length,1);
  r=robot(t,{starts:false});await assert.rejects(takeBack(shared(r.c),r.up),/has not started again\. Turn the robot off and on/);
  r=robot(t,{starts:false});real(()=>r.cut(),400);const began=Date.now();await assert.rejects(takeBack(shared(r.c),r.up),/disconnected from the USB cable/);assert.ok(Date.now()-began<1400,'at once');
  r=robot(t);r.refuse=true;await assert.rejects(takeBack(shared(r.c),r.up),/The Control Hub disconnected/);
});
