'use strict';
// Swerve pairing (ui/swerve-pairing.js): Torque turns each module a little, sees which absolute encoder moved with it, says
// what in the robot's configuration disagrees and writes the smallest correction, named '<type> Chassis MM-DD-YY'.
// Everything here runs on simulated pods (simPods), which keep Torque Debug's 300 ms watchdog.
const {test}=require('node:test'),assert=require('node:assert/strict'),P=require('../ui/swerve-pairing.js'),RC=require('../ui/ftc/robot-config.js');
const LUNALA=require('./fixtures/lunala-kiwi-swerve.json');

const PODS={front:['Front','frontPod',0],backLeft:['Back left','leftPod',2],backRight:['Back right','rightPod',1],frontLeft:['Front left','flPod',0],frontRight:['Front right','frPod',1],left:['Left','leftPod',0],right:['Right','rightPod',1]};
const coax=(keys,{kind='crservo',model='analog-absolute',voltage=3.3,range}={})=>keys.map((key,i)=>{const [name,n,port]=PODS[key];
  return {key,name,drive:{key,name:n},steer:{key:'steer'+key[0].toUpperCase()+key.slice(1),name:n+'S',kind,...(range?{range}:{})},encoder:{model,name:n+'E',hub:'control',port:keys.length===4?i:port,voltage}};});
const diff=keys=>keys.map((key,i)=>{const [name,n]=PODS[key];return {key,name,drive:{key,name:n+'A'},second:{key:key+'B',name:n+'B'},encoder:{model:'rev-through-bore-abs',name:n+'E',hub:'control',port:i,voltage:3.3}};});
const KIWI=coax(['front','backLeft','backRight']);
// Lunala's configuration as Configure Robot saves it, with a wrist encoder on analog port 3 that is no module's.
const XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<Robot type="FirstInspires-FTC">
    <LynxUsbDevice name="Control Hub Portal" serialNumber="(embedded)" parentModuleAddress="173">
        <LynxModule name="Control Hub" port="173">
            <goBILDA5202SeriesMotor name="frontPod" port="0" />
            <goBILDA5202SeriesMotor name="rightPod" port="1" />
            <goBILDA5202SeriesMotor name="leftPod" port="2" />
            <ContinuousRotationServo name="frontPodS" port="0" />
            <ContinuousRotationServo name="rightPodS" port="1" />
            <ContinuousRotationServo name="leftPodS" port="2" />
            <AnalogInput name="frontPodE" port="0" />
            <AnalogInput name="rightPodE" port="1" />
            <AnalogInput name="leftPodE" port="2" />
            <ControlHubImuBHI260AP name="imu" port="0" bus="0" />
        </LynxModule>
    </LynxUsbDevice>
</Robot>
`;
const run=(modules,sim={},plan={},opts={})=>{const pods=P.simPods(modules,{seed:7,...sim}),pulses=P.plan(modules,plan),samples=P.runPlan(pods,pulses,opts.run);return {pulses,samples,result:P.analyze(modules,pulses,samples,opts.analyze)};};
const clean=(r,modules)=>{assert.deepEqual(r.problems,[],JSON.stringify(r.problems));for(const m of modules){assert.equal(r.pairs[m.key].encoder,m.encoder.name,m.key);assert.ok(r.pairs[m.key].sure,m.key);}};
const others=(a,b)=>{const keep=x=>RC.parse(x).devices.filter(d=>d.kind!=='analog').map(d=>JSON.stringify(d));assert.deepEqual(keep(b),keep(a),'every device that is not an analog input is kept');};

test('plan: one module at a time, out and back, small and short; a power is re-sent while it is held',()=>{
  for(const n of [2,3,4]){const keys=n===2?['left','right']:n===3?['front','backLeft','backRight']:['frontLeft','frontRight','backLeft','backRight'];
    for(const [modules,kind] of [[coax(keys),'crservo'],[coax(keys,{kind:'servo',range:300}),'servo'],[diff(keys),'dcmotor']]){
      const pl=P.plan(modules);assert.equal(pl.length,2*n,`${n} ${kind}`);assert.deepEqual(pl.map(p=>p.module),keys.flatMap(k=>[k,k]),'one module at a time');
      for(const p of pl){assert.ok(p.seconds>0&&p.seconds<=.6,'short');assert.ok(p.settle>=.3,'settles');assert.ok(p.actuators.every(a=>a.kind===kind));}
      for(let i=0;i<pl.length;i+=2){const [o,b]=[pl[i],pl[i+1]];assert.equal(o.phase,'out');assert.equal(b.phase,'back');
        if(kind==='servo'){assert.equal(o.resendMs,0,'a position is sent once');assert.equal(b.actuators[0].value,.5,'back to the middle');assert.ok(Math.abs(o.actuators[0].value-.5)>=.06&&Math.abs(o.actuators[0].value-.5)<=.1);}
        else{assert.equal(o.resendMs,100);for(const [k,a] of o.actuators.entries()){assert.ok(a.value>0&&a.value<=.35,'gentle');assert.equal(b.actuators[k].value,-a.value,'the same back');}}
        if(kind==='dcmotor'){assert.equal(o.actuators.length,2,'both motors of a differential module');assert.equal(o.actuators[0].value,o.actuators[1].value,'the same power turns the module, it does not drive the wheel');}}}}
  const cr=P.plan(KIWI)[0];assert.equal(cr.actuators[0].value,.25);assert.equal(cr.seconds,.5);
  const servo=P.plan(coax(['front'],{kind:'servo'}),{positions:{frontPodS:.97}});assert.ok(servo[0].actuators[0].value<.97,'a servo near its end steps the other way');assert.equal(servo[1].actuators[0].value,.97);
  assert.equal(P.plan(KIWI,{power:1,seconds:3})[0].actuators[0].value,.35,'never strong');assert.equal(P.plan(KIWI,{seconds:3})[0].seconds,.6,'never long');
  assert.ok(P.plan(KIWI,{rawPorts:true})[0].settle>=1,'raw port volts come about once a second');});

test('analyze: correctly wired continuous, position and differential pods pair with no problems, 2, 3 and 4 modules',()=>{
  for(const modules of [KIWI,coax(['left','right']),coax(['frontLeft','frontRight','backLeft','backRight']),coax(['front','backLeft','backRight'],{kind:'servo',range:350}),diff(['left','right']),diff(['frontLeft','frontRight','backLeft','backRight'])]){
    const {result}=run(modules);clean(result,modules);for(const m of modules)assert.ok(result.pairs[m.key].moved>=20&&result.pairs[m.key].moved<120,`${m.key} moved ${result.pairs[m.key].moved}°`);}});

test('crossed encoders are swapped, and the fix swaps their names in the configuration and nothing else',()=>{
  const {result}=run(KIWI,{cross:[['front','backLeft']]});
  assert.equal(result.pairs.front.encoder,'leftPodE');assert.equal(result.pairs.backLeft.encoder,'frontPodE');assert.equal(result.pairs.backRight.encoder,'rightPodE');
  assert.equal(result.problems.length,1);const p=result.problems[0];assert.equal(p.kind,'swapped');assert.deepEqual(p.modules.sort(),['backLeft','front']);assert.ok(p.sure);
  assert.match(p.text,/front and back left modules are swapped/);assert.doesNotMatch(p.text,/`/);
  const fx=P.fixes(KIWI,result,XML);assert.deepEqual(fx.map(f=>[f.kind,f.from,f.to,f.port]).sort(),[['rename','frontPodE','leftPodE',0],['rename','leftPodE','frontPodE',2]]);
  const xml=P.fixedConfig(XML,fx);others(XML,xml);const a=RC.parse(xml).devices.filter(d=>d.kind==='analog');
  assert.deepEqual(a.map(d=>[d.name,d.port]),[['leftPodE',0],['rightPodE',1],['frontPodE',2]]);
  assert.equal(xml.replace('name="leftPodE" port="0"','name="frontPodE" port="0"').replace('name="frontPodE" port="2"','name="leftPodE" port="2"'),XML,'only the two names changed, byte for byte');
  // A three-way rotation is a permutation too: three renames.
  const three=run(KIWI,{cross:[['front','backLeft'],['backLeft','backRight']]}).result;assert.ok(three.problems.every(p=>p.kind==='swapped'),JSON.stringify(three.problems));
  const fx3=P.fixes(KIWI,three,XML);assert.equal(fx3.length,3);const x3=P.fixedConfig(XML,fx3);others(XML,x3);
  const now=Object.fromEntries(RC.parse(x3).devices.filter(d=>d.kind==='analog').map(d=>[d.port,d.name]));for(const m of KIWI){const f=three.pairs[m.key].encoder,port=KIWI.find(x=>x.encoder.name===f).encoder.port;assert.equal(now[port],m.encoder.name,m.key);}});

test('an unplugged encoder is missing, a servo that does not turn is still; neither has a fix',()=>{
  const gone=run(KIWI,{unplug:['backRight']}).result;assert.deepEqual(gone.problems.map(p=>[p.kind,p.module,p.expected]),[['missing','backRight','rightPodE']]);
  assert.match(gone.problems[0].text,/reads nothing.*analog port 1 on the Control Hub/);assert.equal(gone.pairs.backRight.encoder,null);assert.deepEqual(P.fixes(KIWI,gone,XML),[]);
  const still=run(KIWI,{still:['front']}).result;assert.deepEqual(still.problems.map(p=>[p.kind,p.module]),[['still','front']]);assert.match(still.problems[0].text,/frontPodS/);assert.match(still.problems[0].text,/continuous mode/);
  assert.deepEqual(P.fixes(KIWI,still,XML),[]);});

test('an encoder on a port the configuration does not name is extra: its name moves there, or is added there',()=>{
  const {result}=run(KIWI,{ports:{backRight:3}}),p=result.problems;assert.deepEqual(p.map(x=>[x.kind,x.module,x.found]),[['extra','backRight','ap:173:3']]);assert.match(p[0].text,/analog port 3 on the Control Hub/);
  const fx=P.fixes(KIWI,result,XML);assert.deepEqual(fx.map(f=>[f.kind,f.name,f.from,f.to]),[['move','rightPodE',1,3]]);
  const xml=P.fixedConfig(XML,fx);others(XML,xml);assert.deepEqual(RC.parse(xml).devices.find(d=>d.name==='rightPodE').port,3);
  // A configuration without rightPodE: added on port 3, as Configure Robot writes it.
  const without=XML.replace(/\s*<AnalogInput name="rightPodE" port="1" \/>/,''),fx2=P.fixes(KIWI,P.analyze(KIWI,...(()=>{const r=run(KIWI,{ports:{backRight:3}},{},{analyze:{config:without}});return [r.pulses,r.samples];})(),{config:without}),without);
  assert.deepEqual(fx2.map(f=>[f.kind,f.name,f.port,f.hub]),[['add','rightPodE',3,'Control Hub']]);const x2=P.fixedConfig(without,fx2);others(without,x2);
  assert.match(x2,/<AnalogInput name="rightPodE" port="3" \/>/);assert.equal(RC.parse(x2).devices.length,RC.parse(without).devices.length+1);});

test('wrap-around: a reading sitting at 0 / 3.3 V is no move, and a move across it counts its real size',()=>{
  // Hand-made readings: frontPodE jitters across the wrap while the back left module turns; leftPodE crosses it by 0.3 V.
  const pulses=[{module:'front',actuators:[]},{module:'backLeft',actuators:[]}];
  const samples=[{before:{'a:frontPodE':1.2,'a:leftPodE':3.29},after:{'a:frontPodE':1.6,'a:leftPodE':.01},max:{'a:frontPodE':1.6,'a:leftPodE':3.3},min:{'a:frontPodE':1.2,'a:leftPodE':0}},
    {before:{'a:frontPodE':1.6,'a:leftPodE':3.2},after:{'a:frontPodE':1.61,'a:leftPodE':.2},max:{'a:frontPodE':1.61,'a:leftPodE':3.3},min:{'a:frontPodE':1.6,'a:leftPodE':0}}];
  const two=KIWI.slice(0,2),r=P.analyze(two,pulses,samples);assert.equal(r.pairs.front.encoder,'frontPodE');assert.equal(r.pairs.backLeft.encoder,'leftPodE');
  assert.ok(r.moves.front.leftPodE<5,`the jitter at the wrap read ${r.moves.front.leftPodE}°`);assert.ok(Math.abs(r.pairs.backLeft.moved-.3/3.3*360)<.5,'0.3 V across the wrap');
  // Simulated: every encoder starts within a few degrees of its wrap, the pods turning across it.
  const modules=KIWI,{result}=run(modules,{offset:{front:.001,backLeft:.999,backRight:0},start:{front:0,backLeft:0,backRight:0},noise:.006});clean(result,modules);
  for(const m of modules)for(const o of modules)if(o!==m)assert.ok((result.moves[m.key][o.encoder.name]??0)<8,`${o.encoder.name} with ${m.key}: ${result.moves[m.key][o.encoder.name]}`);});

test('an AndyMark am-5200 reads 0 to about 1.056 V a turn, and pairs by the same turn',()=>{
  const modules=coax(['front','backLeft','backRight'],{model:'andymark-am5200',voltage:null}),pods=P.simPods(modules,{seed:2});
  for(const v of Object.entries(pods.values()).filter(([k])=>k.startsWith('a:')).map(([,v])=>v))assert.ok(v>=0&&v<=1.056,v);
  const {result}=run(modules);clean(result,modules);assert.ok(result.pairs.front.moved>25,'degrees, not volts');
  const crossed=run(modules,{cross:[['backLeft','backRight']]}).result;assert.deepEqual(crossed.problems.map(p=>p.kind),['swapped']);});

test('one encoder that moved with two modules is shared, unsure, and not fixed',()=>{
  const pulses=[{module:'front'},{module:'backLeft'},{module:'backRight'}],s=(f,l,r)=>({before:{'a:frontPodE':1,'a:leftPodE':2,'a:rightPodE':.5},after:{'a:frontPodE':1+f,'a:leftPodE':2+l,'a:rightPodE':.5+r}});
  const r=P.analyze(KIWI,pulses,[s(0,.4,0),s(0,.4,0),s(0,0,.4)]);const sh=r.problems.find(p=>p.kind==='shared');assert.ok(sh);assert.equal(sh.found,'leftPodE');assert.equal(sh.sure,false);
  assert.match(sh.text,/front and the back left modules/);assert.equal(r.pairs.front.sure,false);assert.deepEqual(P.fixes(KIWI,r,XML),[]);
  // A small move is unsure, and unsure pairs are not fixed.
  const small=P.analyze(KIWI,pulses,[s(0,.18,0),s(.18,0,0),s(0,0,.4)]);assert.equal(small.pairs.front.encoder,'leftPodE');assert.equal(small.pairs.front.sure,false);assert.deepEqual(P.fixes(KIWI,small,XML),[]);
  // Noise raises the bar: a channel that jitters by 0.1 V every pulse needs more than four times that.
  const noisy=P.analyze(KIWI,pulses,[s(.1,.5,.1),s(.5,.1,.1),s(.1,.1,.3)]);assert.equal(noisy.pairs.backRight.encoder,null,'0.3 V is under 4 × 0.1 V of noise');});

test('a trace of readings works as well as before/after/max/min',()=>{
  const modules=KIWI,pods=P.simPods(modules,{seed:5}),pulses=P.plan(modules),traces=pulses.map(p=>{const out=[pods.values()];let since=1e9;
    for(let t=0;t<p.seconds;t+=.02){since+=20;if(since>=p.resendMs){for(const a of p.actuators)pods.command(a.name,a.value);since=0;}pods.step(.02);out.push(pods.values());}for(let t=0;t<p.settle;t+=.02){pods.step(.02);out.push(pods.values());}return out;});
  clean(P.analyze(modules,pulses,traces),modules);});

test('simPods keeps Torque Debug’s watchdog: a power sent once lasts 0.3 s; a servo position stays',()=>{
  const pods=P.simPods(KIWI,{seed:1,start:{front:0}});pods.command('frontPodS',.5);pods.step(.25);assert.equal(pods.power('frontPodS'),.5);pods.step(.1);assert.equal(pods.power('frontPodS'),0,'gone after 0.3 s');
  pods.step(.3);const a=pods.angles().front;pods.step(.5);assert.ok(Math.abs(pods.angles().front-a)<.5,'the pod stops');
  const kept=P.simPods(KIWI,{seed:1,start:{front:0}});for(let i=0;i<10;i++){kept.send('C\tfrontPodS\t0.5');kept.step(.1);}assert.ok(kept.angles().front>4*Math.abs(pods.angles().front)/2,'re-sent every 100 ms it keeps turning');
  kept.send('X');assert.equal(kept.power('frontPodS'),0);
  // Something heard keeps one power alive only while that power is sent again.
  const quiet=P.simPods(KIWI,{seed:1});quiet.command('frontPodS',.3);for(let i=0;i<5;i++){quiet.command('leftPodS',.3);quiet.step(.1);}assert.equal(quiet.power('frontPodS'),0);assert.equal(quiet.power('leftPodS'),.3);
  const servo=coax(['front'],{kind:'servo',range:300}),sp=P.simPods(servo,{seed:1,start:{front:10}});sp.command('frontPodS',.6);sp.step(1);assert.ok(Math.abs(sp.angles().front-40)<1,'0.1 of 300° from where it was');sp.step(2);assert.ok(Math.abs(sp.angles().front-40)<1,'a position stays');
  // A plan run with each pulse sent once moves less than one held by re-sending, but still pairs at 0.5 s.
  const held=run(KIWI).result,once=run(KIWI,{},{},{run:{resend:false}}).result;assert.ok(once.pairs.front.moved<held.pairs.front.moved,'stopped by the watchdog');
  const same=(a,b)=>assert.deepEqual(a,b);same(run(KIWI).samples,run(KIWI).samples);});

test('simPods: Torque Debug keys, raw ports, deterministic with a seed',()=>{
  const v=P.simPods(KIWI,{seed:4}).values();assert.deepEqual(Object.keys(v).sort(),['a:frontPodE','a:leftPodE','a:rightPodE','ap:173:0','ap:173:1','ap:173:2','ap:173:3']);
  assert.equal(v['a:leftPodE'],v['ap:173:2']);assert.ok(v['ap:173:3']<.002,'an empty port reads about 0 V');assert.deepEqual(P.simPods(KIWI,{seed:4}).values(),P.simPods(KIWI,{seed:4}).values());
  assert.notDeepEqual(P.simPods(KIWI,{seed:4}).values(),P.simPods(KIWI,{seed:5}).values());
  const moved=P.simPods(KIWI,{seed:4,ports:{front:3}}).values();assert.ok(moved['a:frontPodE']<.002,'its configured port is empty');assert.ok(moved['ap:173:3']>.002);
  const d=diff(['left','right']),dp=P.simPods(d,{seed:1,start:{left:0,right:0}});for(let i=0;i<5;i++){dp.command('leftPodA',.3);dp.command('leftPodB',-.3);dp.step(.1);}assert.ok(Math.abs(dp.angles().left)<1,'opposite powers drive the wheel, the module does not turn');
  for(let i=0;i<5;i++){dp.command('leftPodA',.3);dp.command('leftPodB',.3);dp.step(.1);}assert.ok(dp.angles().left>20,'the same power turns it');});

test('configName: the robot type, Chassis and the local date with dashes, unique against the robot’s names',()=>{
  const day=new Date(2026,11,12,23,30);assert.equal(P.configName('swerve',day),'Swerve Chassis 12-12-26');assert.equal(P.configName('diffSwerve',day),'Differential Swerve Chassis 12-12-26');
  assert.equal(P.configName('mecanum',new Date(2027,0,5)),'Mecanum Chassis 01-05-27');for(const k of ['kiwiSwerve','coaxSwerve2','coaxSwerve'])assert.equal(P.configName(k,day),'Swerve Chassis 12-12-26',k);
  assert.equal(P.configName('diffSwerve3',day),'Differential Swerve Chassis 12-12-26');
  assert.equal(P.configName('swerve',day,['competition','swerve chassis 12-12-26']),'Swerve Chassis 12-12-26 2');assert.equal(P.configName('swerve',day,['Swerve Chassis 12-12-26','Swerve Chassis 12-12-26 2']),'Swerve Chassis 12-12-26 3');
  assert.equal(P.configName('swerve',day,[{name:'Swerve Chassis 12-12-26'}]),'Swerve Chassis 12-12-26 2','the robot’s configuration list as it comes');
  for(const n of ['Swerve Chassis 12-12-26','Differential Swerve Chassis 12-12-26 2']){assert.ok(RC.validName(n),n);assert.ok(RC.canSend(n));assert.doesNotMatch(n,/[\/;]/);}});

test('Lunala (kiwi swerve, Axon continuous servos, analog absolute encoders) pairs cleanly from its own wiring',()=>{
  const modules=P.modulesOf({robot:LUNALA.robot});assert.deepEqual(modules.map(m=>[m.key,m.steer.name,m.steer.kind,m.encoder.name,m.encoder.port]),[['front','frontPodS','crservo','frontPodE',0],['backLeft','leftPodS','crservo','leftPodE',2],['backRight','rightPodS','crservo','rightPodE',1]]);
  const {result}=run(modules,{},{},{analyze:{config:XML}});clean(result,modules);assert.deepEqual(P.fixes(modules,result,XML),[]);
  const crossed=run(modules,{cross:[['backLeft','backRight']]},{},{analyze:{config:XML}}).result;assert.equal(crossed.problems[0].kind,'swapped');
  const xml=P.fixedConfig(XML,P.fixes(modules,crossed,XML));assert.deepEqual(RC.parse(xml).devices.filter(d=>d.kind==='analog').map(d=>[d.name,d.port]),[['frontPodE',0],['leftPodE',1],['rightPodE',2]]);});

test('fixedConfig refuses what it cannot do, in words',()=>{
  assert.throws(()=>P.fixedConfig(XML,[{kind:'rename',from:'nope',to:'x',address:173,port:0}]),/no analog input named nope/);
  assert.equal(P.fixedConfig(XML,[]),XML);});

test('the virtual Control Hub’s swerve pods pair over Torque Debug’s real protocol, crossed encoders and all',async t=>{
  const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs'),L=require('../src/robot-link.cjs'),{startDebugServer}=require('../tools/ftc-sim.cjs');
  const address='127.0.0.12';let robot;try{robot=await startUdpRobot({address,isolateStation:true});}catch(e){t.skip('loopback unavailable: '+e.message);return;}t.after(()=>robot.close());
  robot.sim.opModes=[...robot.sim.opModes,{flavor:'TELEOP',group:'Torque',name:'TorqueDebug-18.30-12-12-26',source:'ONBOTJAVA'}];
  const debug=await startDebugServer({address:robot.tcpAddress,sim:robot.sim,xml:XML,port:20896,swerve:{modules:KIWI,cross:[['front','backRight']],seed:3}});t.after(()=>debug.close());
  assert.deepEqual(debug.manifest.crservos,['frontPodS','rightPodS','leftPodS']);assert.deepEqual(debug.manifest.analog.map(a=>a.n),['frontPodE','rightPodE','leftPodE']);
  let manifest=null,frames=0,taps=[];const d=L.runDebug(address,{onManifest:x=>{manifest=x;},onFrame:f=>{frames++;const v={};manifest?.analog?.forEach((a,i)=>{v['a:'+a.n]=f.a?.[i];});
    for(const h of f.b||[])(h.a||[]).forEach((x,p)=>{v[`ap:${h.h}:${p}`]=x;});v.c=f.c;for(const fn of taps)fn(v);},connect:{host:robot.tcpAddress,port:20896}});
  const sleep=ms=>new Promise(r=>setTimeout(r,ms)),until=async(test,what)=>{for(const end=Date.now()+10000;Date.now()<end;await sleep(50))if(test())return;assert.fail('timed out: '+what);};
  try{await until(()=>manifest&&frames>2,'readings');
    // A power sent once stops after the watchdog's 300 ms.
    let last=null;taps=[v=>{last=v;}];assert.ok(d.send('C\tfrontPodS\t0.3'));await until(()=>last?.c?.[0]===.3,'the power took');await sleep(600);assert.equal(last.c[0],0,'the watchdog stopped it');
    const pulses=P.plan(KIWI),samples=[];
    for(const p of pulses){const s=P.sampler();taps=[v=>s.add(v)];const t0=Date.now();
      while(Date.now()-t0<p.seconds*1000){for(const a of p.actuators)d.send(`${a.kind==='crservo'?'C':a.kind==='servo'?'S':'M'}\t${a.name}\t${a.value}`);await sleep(p.resendMs||100);}
      for(const a of p.actuators)if(a.kind!=='servo')d.send(`${a.kind==='crservo'?'C':'M'}\t${a.name}\t0`);await sleep(p.settle*1000);samples.push(s.result());}
    taps=[];const r=P.analyze(KIWI,pulses,samples,{config:XML});
    assert.equal(r.pairs.front.encoder,'rightPodE');assert.equal(r.pairs.backRight.encoder,'frontPodE');assert.equal(r.pairs.backLeft.encoder,'leftPodE');
    assert.deepEqual(r.problems.map(p=>p.kind),['swapped']);const xml=P.fixedConfig(XML,P.fixes(KIWI,r,XML));
    assert.deepEqual(RC.parse(xml).devices.filter(x=>x.kind==='analog').map(x=>[x.name,x.port]),[['rightPodE',0],['frontPodE',1],['leftPodE',2]]);}
  finally{d.stop();await d.ended.catch(()=>{});}});
