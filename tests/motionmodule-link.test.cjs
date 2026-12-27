'use strict';
// MotionModule's live link (src/motionmodule-link.cjs) against a fake MotionModule held in memory: /api/status mapped to
// Torque Debug's manifest and frames (from a real /api/status, tests/fixtures/motionmodule-status.json), the token read again
// after a 403, Torque Debug's lines turned into MotionModule commands and sent again under its watchdog, and a stop on every way
// a run ends. No request leaves this process.
const {test}=require('node:test'),assert=require('node:assert/strict');
const MM=require('../src/motionmodule-link.cjs');
const STATUS=require('./fixtures/motionmodule-status.json');
const delay=ms=>new Promise(r=>setTimeout(r,ms));

// MotionModule's README: its fallback hotspot, which Drive → Connect a MotionModule joins on the desktop.
test('the MotionModule hotspot is the one its README names',()=>assert.deepEqual(MM.HOTSPOT,{ssid:'MotionModule',password:'motionrobot',address:'10.42.0.1'}));

// A MotionModule: its token, its motors, and every request it was sent.
function fakeModule({programs={active:'teleop/Mecanum',list:['teleop/Mecanum','autonomous/Autonomous Driver']},available=true}={}){
  const mm={token:'t1',requests:[],motors:{},stops:0,down:false,status:500,controls:[],programs,hardware:'HARDWARE = {}\n',deploys:[],selects:[],fail:null};
  mm.fetch=async(url,{method='GET',headers={},body}={})=>{const u=new URL(url),route=u.pathname+u.search;
    let json=null;if(typeof body==='string')json=JSON.parse(body);mm.requests.push({method,route,token:headers['X-MotionModule-Token'],json,form:body instanceof FormData?body:null,down:mm.down});
    if(mm.down||Date.now()<(mm.downUntil||0))throw Object.assign(Error('connect ECONNREFUSED'),{cause:{code:'ECONNREFUSED'}});
    const out=(status,data)=>new Response(typeof data==='string'?data:JSON.stringify(data),{status});
    if(mm.fail&&mm.fail(route))return out(400,{ok:false,error:'refused'});
    if(route==='/')return out(200,`<script>const dashboardToken = "${mm.token}";</script>`);
    if(route==='/healthz')return out(200,{ok:true});
    if(route==='/api/status'){const s=structuredClone(STATUS);for(const [ch,v] of Object.entries(mm.motors))s.robot.motors[ch]=v;return out(200,s);}
    if(route==='/api/stop'){mm.stops++;mm.motors={};return out(200,{ok:true});}
    if(route.startsWith('/api/programs?')){const mode=u.searchParams.get('mode');return out(200,{ok:true,available,loading:false,active:mm.programs.active,programs:mm.programs.list.filter(id=>id.startsWith(mode+'/')).map(id=>({id}))});}
    if(route==='/api/hardware-file')return out(200,mm.hardware);
    if(route==='/api/drive/controls')return out(200,{ok:true,controls:mm.controls});
    if(method==='POST'&&headers['X-MotionModule-Token']!==mm.token)return out(403,{ok:false,error:'Invalid dashboard session'});
    if(route==='/api/drive/control'){if(mm.slow)await delay(mm.slow);const ch=+json.name.slice(1);mm.motors[ch]=json.value;return out(200,{ok:true,result:{ok:true}});}
    if(route==='/api/motors/test'){if(Math.abs(json.power)>0.5)return out(400,{ok:false,error:'limited to 50%'});mm.motors[json.channel]=json.power;return out(200,{ok:true});}
    if(route==='/api/programs/select'){mm.selects.push(json.program);mm.programs.active=json.program;return out(200,{ok:true,program:json.program});}
    if(route==='/api/projects/deploy'){const paths=body.getAll('paths'),name=body.get('project_name'),robot=await body.getAll('files')[paths.indexOf(`${name}/robot.py`)].text();
      const id=`${/PROGRAM_MODE = "autonomous"/.test(robot)?'autonomous':'teleop'}/${name}`;mm.deploys.push({name,paths,robot});if(!mm.programs.list.includes(id))mm.programs.list.push(id);mm.programs.active=id;
      // The service restarts with a new token.
      mm.token='t'+(mm.deploys.length+1);if(mm.restartMs)mm.downUntil=Date.now()+mm.restartMs;if(id==='teleop/Torque')mm.controls=[{name:'m1',detail:'torque:'+/TORQUE_STAMP = "([^"]+)"/.exec(robot)[1]}];return out(202,{ok:true,restarting:true});}
    return out(404,{ok:false,error:'not found'});};
  return mm;}

test('/api/status becomes Torque Debug’s manifest and frame', ()=>{
  const m=MM.manifestOf(STATUS.robot);
  assert.deepEqual(m.motors,['front_left','rear_left','front_right','rear_right','driver_3a','driver_3b','driver_4a','driver_4b']);
  assert.equal(m.mm.motors.front_right,3);assert.equal(m.servos.length,16);assert.equal(m.servos[2],'servo_2');assert.deepEqual(m.mm.servos.servo_10,[0,10]);
  assert.deepEqual(m.i2c,[{n:'imu',k:'imu'}]);
  const robot=structuredClone(STATUS.robot);robot.motors['3']=0.4;const f=MM.frameOf(robot,m,1234);
  assert.equal(f.t,1234);assert.deepEqual(f.m[2],[null,null,0.4,null,0,0],'no encoder, no current, and a read count that never goes up');
  assert.equal(f.i[0].v.yaw,STATUS.robot.imu.yaw);assert.equal(f.i[0].v.wz,STATUS.robot.imu.rate);assert.equal(f.i[0].v.wx,STATUS.robot.imu.gyro_dps[0]);assert.deepEqual(f.on,[1]);
  robot.imu.connected=false;assert.equal(MM.frameOf(robot,m,0).i[0].v,null);assert.deepEqual(MM.frameOf(robot,m,0).on,[0]);});

test('Torque Debug’s lines are read as it reads them', ()=>{
  assert.deepEqual(MM.parseLine('M\tfront_left\t0.300'),{k:'M',name:'front_left',value:0.3});
  assert.deepEqual(MM.parseLine('M front_left -0.2'),{k:'M',name:'front_left',value:-0.2});
  assert.deepEqual(MM.parseLine('X'),{k:'X'});assert.equal(MM.parseLine('M\tfront_left\tNaN'),null);assert.equal(MM.parseLine('M\ta\t1\nX'),null);
  assert.equal(MM.parseLine('U\t1').unsupported,true);});

test('test runs never reach a real MotionModule', ()=>{const was=process.env.DECK_NO_MOTIONMODULE;process.env.DECK_NO_MOTIONMODULE='1';
  try{assert.throws(()=>MM.checkHost('motionmodule.local'),/never reach/);assert.throws(()=>MM.checkHost('10.42.0.1'),/never reach/);assert.equal(MM.checkHost('127.0.0.2:5000'),'127.0.0.2:5000');}
  finally{if(was===undefined)delete process.env.DECK_NO_MOTIONMODULE;else process.env.DECK_NO_MOTIONMODULE=was;}});

test('an explicit address only checks that MotionModule',async()=>{
  const tried=[];
  const fetch=async url=>{tried.push(new URL(url).host);return new Response('{}',{status:404});};
  assert.equal(await MM.find({address:'127.0.0.8',saved:'127.0.0.9',fetch}),null);
  assert.deepEqual(tried,['127.0.0.8']);});

test('a command after a restart reads the new token once and goes through', async()=>{const mm=fakeModule(),c=MM.client('127.0.0.9',{fetch:mm.fetch});
  await c.post('/api/drive/control',{name:'m1',value:0.2});mm.token='t9';await c.post('/api/drive/control',{name:'m1',value:0.3});
  const tries=mm.requests.filter(r=>r.route==='/api/drive/control');assert.deepEqual(tries.map(r=>r.token),['t1','t1','t9']);assert.equal(mm.motors[1],0.3);
  assert.equal(mm.requests.filter(r=>r.route==='/').length,2,'the page is read for the token once at first and once after the 403');});

test('M goes through Torque’s program at up to 100 %, is sent again under the watchdog, and X stops at once', async()=>{const mm=fakeModule();
  const frames=[];let manifest=null;const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,mode:'own',pollMs:10,holdMs:50,onManifest:m=>manifest=m,onFrame:f=>frames.push(f)});
  while(!manifest)await delay(5);
  assert.equal(run.send('M\tfront_right\t1'),true);assert.equal(run.send('M\tnobody\t0.2'),false,'a motor it does not have');
  await delay(30);assert.equal(mm.motors[3],1,'limited to 100 %');
  const sent=()=>mm.requests.filter(r=>r.route==='/api/drive/control'&&r.json.name==='m3').length,before=sent();await delay(260);
  assert.ok(sent()-before>=3,`held power sent again every 50 ms (${sent()-before} in 260 ms)`);
  assert.ok(frames.some(f=>f.m[2][2]===1),'frames show the power');
  const stops=mm.stops;assert.equal(run.send('X'),true);await delay(30);assert.equal(mm.stops,stops+1);
  const after=sent();await delay(150);assert.equal(sent(),after,'nothing held after X, so nothing is sent again');
  run.stop();assert.equal(await run.ended,'stopped');assert.equal(mm.stops,stops+2,'a stop when the run ends');});

test('a command still on its way when X comes is stopped again before anything after X', async()=>{const mm=fakeModule();let manifest=null;
  const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,pollMs:10,onManifest:m=>manifest=m});while(!manifest)await delay(5);
  mm.slow=80;run.send('M\tfront_left\t0.3');await delay(10);run.send('X');run.send('M\trear_left\t0.2');await delay(300);
  assert.equal(mm.motors[1]??0,0,'the late front_left command was stopped');assert.equal(mm.motors[2],0.2,'what came after X still goes');run.stop();await run.ended;});

test('Spin stops its own channel at 700 ms without a renderer stop and leaves the other controls alone',{timeout:3000},async t=>{
  const mm=fakeModule();let ready;const connected=new Promise(r=>{ready=r;});
  const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,onManifest:ready});t.after(async()=>{run.stop();await run.ended;});await connected;
  assert.equal(run.spin('constructor',0.3),false);assert.equal(run.spin('front_left',NaN),false);
  assert.equal(run.spin('front_left',0.86),false);
  run.send('M\trear_left\t0.2');assert.equal(run.spin('front_left',0.4),false);
  run.send('M\trear_left\t0');await delay(30);
  const since=performance.now(),spin=run.spin('front_left',0.4);assert.equal(run.spin('rear_left',0.4),false);
  assert.equal(run.send('M\tfront_left\t0.7'),false);assert.equal(run.send('M\trear_left\t0.7'),false);
  await delay(120);assert.equal(mm.motors[1],0.4);
  assert.equal(await spin,true);assert.ok(performance.now()-since>=650&&performance.now()-since<1300,'the main process cut the 700 ms pulse');assert.equal(mm.motors[1],0);assert.equal(mm.stops,0,'a normal pulse releases only its own channel');
  const drives=()=>mm.requests.filter(r=>r.route==='/api/drive/control'&&r.json.name==='m1').map(r=>r.json.value);
  const powers=drives();assert.ok(powers.filter(p=>p===0.4).length>=2);assert.equal(powers.at(-1),0);
  await delay(150);assert.deepEqual(drives(),powers,'no more positive commands after expiry');
});

test('STOP cancels Spin, even with a late power write or a slow token lookup',{timeout:3000},async t=>{
  const mm=fakeModule();let notifyPower,gatePower,gateToken;
  const started=new Promise(r=>{notifyPower=r;}),late=new Promise(r=>{gatePower=r;});
  const token=new Promise(r=>{gateToken=r;});let slowToken=true;
  const fetch=async(url,o)=>{
    const route=new URL(url).pathname;
    if(route==='/'&&slowToken)await token;
    if(route==='/api/drive/control'&&JSON.parse(o.body).value>0){notifyPower();await late;}
    return mm.fetch(url,o);
  };
  let ready;const connected=new Promise(r=>{ready=r;}),run=MM.runDebug('127.0.0.9',{fetch,onManifest:ready});
  t.after(async()=>{gateToken();gatePower();run.stop();await run.ended;});await connected;
  const blocked=run.spin('front_left',0.3);run.send('X');gateToken();slowToken=false;
  assert.equal(await blocked,false);assert.ok(!mm.requests.some(r=>r.route==='/api/drive/control'&&r.json.value>0),'no power posted after token lookup');
  const spin=run.spin('front_left',0.3);await started;run.send('X');await delay(10);
  assert.equal(mm.motors[1]??0,0);gatePower();assert.equal(await spin,false);
  assert.equal(mm.motors[1]??0,0,'a stale power write is followed by another zero');
});

test('the bench test is limited to 50 %', async()=>{const mm=fakeModule();let manifest=null;const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,mode:'test',pollMs:10,onManifest:m=>manifest=m});
  while(!manifest)await delay(5);assert.equal(manifest.chassisPulseMax,.5);run.send('M\tfront_left\t-0.9');await delay(30);
  const r=mm.requests.find(x=>x.route==='/api/motors/test');assert.deepEqual(r.json,{channel:1,power:-0.5,confirmed:true});run.stop();await run.ended;});

test('a MotionModule that stops answering ends the run as lost, with a stop sent', async()=>{const mm=fakeModule();let manifest=null;
  const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,pollMs:10,lostMs:120,onManifest:m=>manifest=m});while(!manifest)await delay(5);
  run.send('M\tfront_left\t0.3');await delay(30);mm.down=true;assert.equal(await run.ended,'lost');
  await delay(20);assert.ok(mm.requests.some(r=>r.route==='/api/stop'&&r.down),'a stop was tried, though it did not answer');});

test('a refused command stops everything and lets go of what was held', async()=>{const mm=fakeModule();let manifest=null;
  const run=MM.runDebug('127.0.0.9',{fetch:mm.fetch,pollMs:10,holdMs:40,onManifest:m=>manifest=m});while(!manifest)await delay(5);
  mm.fail=route=>route==='/api/drive/control';run.send('M\tfront_left\t0.3');await delay(60);assert.ok(mm.stops>=1);assert.deepEqual(run.held(),{});
  run.stop();await run.ended;});

test('a failed drive batch stops immediately and again after a slower motor write',{timeout:3000},async t=>{
  const mm=fakeModule();let release,firstStop,finalStop,ready;
  const gate=new Promise(r=>{release=r;}),stopped=new Promise(r=>{firstStop=r;}),stoppedAgain=new Promise(r=>{finalStop=r;}),connected=new Promise(r=>{ready=r;});
  const fetch=async(url,options)=>{
    const route=new URL(url).pathname;
    if(route==='/api/drive/control'){
      const {name,value}=JSON.parse(options.body);
      if(name==='m1'&&value)return new Response('',{status:400});
      if(name==='m2'&&value)await gate;
    }
    const response=await mm.fetch(url,options);
    if(route==='/api/stop')(mm.stops===1?firstStop:finalStop)();
    return response;
  };
  const run=MM.runDebug('127.0.0.9',{fetch,onManifest:ready});
  t.after(async()=>{release();run.stop();await run.ended;});await connected;
  run.send('M\tfront_left\t0.3');run.send('M\trear_left\t0.3');
  await stopped;
  assert.equal(run.spin('front_left',0.2),false,'no new Spin while the old power request can still arrive');
  release();await stoppedAgain;
  assert.equal(mm.motors[2]??0,0);assert.deepEqual(run.held(),{});
});

test('a run that cannot reach the MotionModule rejects', async()=>{const mm=fakeModule();mm.down=true;await assert.rejects(MM.runDebug('127.0.0.9',{fetch:mm.fetch}).ended,/did not answer/);});

test('Torque’s program goes on with the team’s hardware.py, remembers their program, and gives it back', async()=>{const mm=fakeModule(),c=MM.client('127.0.0.9',{fetch:mm.fetch});
  assert.equal((await MM.ownCurrent(c,{})).current,false);let previous=null;
  const r=await MM.deployOwn(c,{remember:p=>previous=p});assert.deepEqual(previous,{program:'teleop/Mecanum',mode:'teleop'});
  const d=mm.deploys[0];assert.equal(d.name,'Torque');assert.deepEqual(d.paths.sort(),['Torque/README.md','Torque/hardware.py','Torque/robot.py']);assert.match(d.robot,new RegExp(`TORQUE_STAMP = "${r.stamp}"`));
  assert.equal(mm.programs.active,'teleop/Torque');assert.equal((await MM.ownCurrent(c,{stamp:r.stamp})).current,true,'the selected copy says its stamp');
  assert.deepEqual(await MM.selectBack(c,previous),{changed:true});assert.equal(mm.programs.active,'teleop/Mecanum');
  assert.equal((await MM.ownCurrent(c,{stamp:r.stamp})).current,true,'the same hardware.py: the copy on the robot is current');
  mm.hardware='HARDWARE = {"changed": 1}\n';assert.equal((await MM.ownCurrent(c,{stamp:r.stamp})).current,false,'the team changed hardware.py: put it on again');
  // Selected again later, then the team picks their own: Torque leaves it alone.
  await MM.selectOwn(c,{remember:p=>previous=p});assert.equal(mm.programs.active,'teleop/Torque');mm.programs.active='autonomous/Autonomous Driver';
  assert.deepEqual(await MM.selectBack(c,previous),{changed:false});assert.equal(mm.programs.active,'autonomous/Autonomous Driver');});

test('Export’s autonomous goes on as its own folder, never over one Torque did not put there', async()=>{const mm=fakeModule(),c=MM.client('127.0.0.9',{fetch:mm.fetch});
  assert.equal(MM.autoName('Left side: park!'),'Left_side_park');assert.equal(MM.autoName('Torque'),'Torque_route');assert.equal(MM.autoName('   '),'Torque_route');
  const files={'autonomous.py':'def create_autonomous(module, drive):\n    pass\n','robot_actions.py':'# actions\n','../evil.sh':'x'};
  const r=await MM.deployAutonomous(c,{route:'Left side',files});assert.deepEqual(r,{name:'Left_side',id:'autonomous/Left_side',active:true});
  const d=mm.deploys[0];assert.deepEqual(d.paths.sort(),['Left_side/autonomous.py','Left_side/hardware.py','Left_side/robot.py','Left_side/robot_actions.py']);assert.match(d.robot,/PROGRAM_MODE = "autonomous"/);
  mm.programs.list.push('autonomous/Theirs');await assert.rejects(MM.deployAutonomous(c,{route:'Theirs',files}),/did not put there/);
  await MM.deployAutonomous(c,{route:'Left side',files,mine:['Left_side']});assert.equal(mm.deploys.length,2,'its own folder is replaced');});

test('a .local name is looked up once and its address used', async()=>{
  let looks=0;
  const base=MM.baseAddress('robot.local:8888',async name=>{assert.equal(name,'robot.local');looks++;return '127.0.0.7';});
  assert.deepEqual(await Promise.all([base(),base()]),['http://127.0.0.7:8888','http://127.0.0.7:8888']);
  assert.equal(await base(),'http://127.0.0.7:8888');assert.equal(looks,1);
});

// The live robot: the service was down for a while after the deploy, and Node exited in the middle of the wait (the wait's
// timers kept nothing alive). Each runs in a child process, so an exit part way shows as the child ending without its line.
const {execFileSync}=require('node:child_process');
const child=code=>execFileSync(process.execPath,['-e',code],{cwd:require('node:path').join(__dirname,'..'),encoding:'utf8',timeout:30000});
const FAKE=`const MM=require('./src/motionmodule-link.cjs');${fakeModule.toString()};const delay=ms=>new Promise(r=>setTimeout(r,ms));const STATUS=require('./tests/fixtures/motionmodule-status.json');`;
test('a slow restart after the deploy is waited out, and the team’s program is kept before it', ()=>{
  const out=child(FAKE+`(async()=>{const mm=fakeModule();mm.restartMs=2500;const c=MM.client('127.0.0.9',{fetch:mm.fetch});const seen=[];
    const r=await MM.deployOwn(c,{remember:p=>{seen.push(p.program+' before deploy '+mm.deploys.length);}});console.log(seen.join()+'|'+r.opMode+'|'+mm.programs.active);})();`);
  assert.equal(out.trim(),'teleop/Mecanum before deploy 0|Torque|teleop/Torque');});
test('a MotionModule that never comes back gives a plain error, after the team’s program was kept', ()=>{
  const out=child(FAKE+`(async()=>{const mm=fakeModule();mm.restartMs=1e9;const c=MM.client('127.0.0.9',{fetch:mm.fetch});let kept='';
    try{await MM.untilBack(c,{was:'t1',ms:1500,pause:200});}catch(e){console.log('wait: '+e.message);}
    try{await MM.deployOwn(c,{remember:p=>kept=p.program,wait:1500});}catch(e){console.log(kept+': '+e.message);}})();`);
  assert.match(out,/^wait: The controller did not come back/m);assert.match(out,/^teleop\/Mecanum: The controller did not come back/m);});
