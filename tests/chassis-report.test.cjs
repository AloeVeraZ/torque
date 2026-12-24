const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
// The end of Chassis tuning: a missed row's words, the one-page report and the values for a team's own code.
const CT=require('../ui/chassis-tune.js'),K=require('../ui/sim-chassis-cal.js'),C=require('../ui/sim-config.js'),H=require('../ui/calibration-history.js');
const names={frontLeft:'left_front',frontRight:'right_front',backLeft:'left_back',backRight:'right_back'};
const comp={kS:{left_front:0,right_front:0,left_back:0,right_back:.2},balance:{left_front:.795,right_front:.782,left_back:1,right_back:.75}};
const missed={rounds:[{power:.75,worst:15.7,ok:false},{power:.75,worst:37.6,ok:false}],best:null,issue:'Turn tuning missed at 75% twice, so no power was kept.'};
const kept={rounds:[{power:.75,worst:1.2,ok:true,slowFrom:80},{power:.8,worst:1.6,ok:true,slowFrom:85},{power:.85,worst:3.1,ok:false}],best:{power:.8,slowFrom:85,worst:1.6},issue:'Turn tuning missed at 85% twice, so Torque kept 80%.'};
const motors={left_front:{breakaway:.2},right_front:{breakaway:.2},left_back:{breakaway:.2},right_back:{breakaway:.4}};
const health={score:44,grade:'poor',reasons:['The back right wheel needs 40 % to start turning, 2.0 times what the others need. Something there rubs or binds.']};
const rows=(turn,extra={})=>[
  {id:'checks',label:'IMU at rest',state:'done',run:{still:{rate:.01,sd:.02}}},
  {id:'wheels',label:'Motor and encoder response',state:'done',run:{motors,comp}},
  {id:'hub',label:'Drive directions',state:'done',run:{roles:names,summary:{wheels:Object.entries(names).map(([key,name])=>({key,name,reversed:/left/.test(name)}))}}},
  {id:'moves',label:'Forward, reverse, and sideways motion',state:'done',run:{straight:[{label:'Forward',dYaw:5.8},{label:'Backward',dYaw:-4.9}]}},
  {id:'turn',label:'Turn tuning',state:turn.issue?'incomplete':'done',issue:turn.issue,run:{turn}},
  {id:'xy',label:'Drive encoder speed and balance',state:'done',run:{motors,comp,motion:{unit:'ticks',forward:[{power:.3,ticks:621},{power:.45,ticks:984}],strafe:[{power:.3,ticks:611},{power:.45,ticks:898}]}}},
  {id:'results',label:'Results',state:'incomplete',run:{health},...extra}];
const reload=list=>list.map(r=>({...r,run:JSON.parse(JSON.stringify(H.readings(r.id,r.run)))}));

test('a missed row says where, why and what was kept',()=>{
  const w=(id,run,issue)=>CT.missWords({id,run,issue});
  assert.equal(w('turn',{turn:kept}),'failed at 85%: stopped 3.1° off, kept 80%');
  assert.equal(w('turn',{turn:missed}),'failed at 75%: stopped 37.6° off, kept nothing');
  assert.equal(w('turn',{turn:{...kept,issue:'The connection to the robot dropped twice at 85%, so Torque checked 80% again and kept it.'}}),'stopped at 85%: the connection dropped twice, kept 80%');
  assert.equal(w('turn',{turn:{best:{power:.8},relative:{problem:'The 45° check of Turn tuning missed at 45% twice.'}}}),'failed at the 45° check, kept 80%');
  assert.equal(w('turn',{turn:{...kept,unsaved:true,issue:'100% landed. Nothing is saved until the sample moves pass and Run All is pressed again.'}}),'not saved, because the moves before it missed');
  assert.equal(w('turn',{turn:{best:{power:.95},rounds:[{power:1,worst:4.2,ok:false},{power:1,worst:1,ok:true},{power:1,worst:3.4,ok:false}],issue:'Turn tuning landed 100% only on its second try and missed it once more, so Torque kept 95%.'}}),'failed at 100%: stopped 3.4° off, kept 95%','not the 45° check');
  assert.equal(w('turn',{turn:{best:null,rounds:[{power:.75,worst:37.6,ok:false}],issue:'Turn tuning missed at 75% twice, so Torque tried 70%.',problem:'At every power, a turn went the wrong way, so Torque kept none of them. The drive motors may be on the wrong wheels.'}}),'failed: at every power, a turn went the wrong way, so Torque kept none of them','not how far off it was');
  assert.equal(w('xy',{motion:{issue:'Drive forward missed at 45% twice, so no power was kept. Slide right missed at 45% twice, so Torque kept 30%.'}}),'failed at 45%: drive forward missed twice, kept nothing','not what the other move kept');
  assert.equal(w('moves',{},'Forward, reverse, and sideways motion missed at 25% twice. The robot turned 15.2° while it drove forward. Check it.'),'failed at 25%: the robot turned 15.2° while it drove forward');
  assert.equal(w('checks',{},'The IMU drifts 2.5° a second. Keep it still.'),'failed: the IMU drifts 2.5° a second');
  assert.equal(w('hub',{},'Not saved, because the sample moves missed. Fix those.'),'not saved, because the sample moves missed');
});
test('Motor and encoder response names a wheel that needs far more power than the others, by its motor and port',()=>{
  const {motorHealth}=require('../ui/imu-drive-cal.js'),run=back=>motorHealth([['frontLeft',.2],['frontRight',.2],['backLeft',back],['backRight',.3]].map(([name,breakaway],port)=>({name,label:name,breakaway,current:{result:'on'},port:'Control Hub port '+port})));
  assert.equal(CT.stiffWords(run(1)),'passed, but backLeft (Control Hub port 2) needs 100% to turn');
  assert.equal(CT.stiffWords(run(.3)),'','one step more is no stuck wheel');assert.equal(CT.stiffWords(undefined),'');
});
test('a check that kept a power below the most there is passed there, and says what to try next',()=>{
  const h=(id,run)=>CT.higher({id,run});
  assert.deepEqual(h('turn',{turn:kept}),{kept:.8,next:.85});assert.equal(CT.higherWords(h('turn',{turn:kept})),'passed at 80%, could be higher');
  assert.deepEqual(h('turn',{turn:{best:{power:.95},issue:'x'}}),{kept:.95,next:1});
  assert.equal(h('turn',{turn:{best:{power:1},repeats:3}}),null,'100% is the most there is');
  assert.equal(h('turn',{turn:missed}),null);assert.equal(h('turn',{turn:{...kept,unsaved:true}}),null);
  assert.equal(h('turn',{turn:{best:{power:.75},repeats:1}}),null,'the simulated robot tunes at one power');
  const mo=(issue,forward=[{power:.3}],strafe=[{power:.3},{power:.45}])=>h('xy',{motion:{issue,forward,strafe}});
  assert.deepEqual(mo('Drive forward missed at 45% twice, so Torque kept 30%.'),{kept:.3,next:.45});
  assert.equal(mo('Drive forward missed at 30% twice, so Torque kept 45%.',[{power:.45}]),null,'the lower speed is the one that missed');
  assert.equal(mo('Drive forward missed at 45% twice, so no power was kept.',[]),null);assert.equal(mo(undefined),null);
});
test('the report describes the robot after a full pass, a miss that kept a power and one that kept none, before and after a reload',()=>{
  for(const back of [x=>x,reload]){
    const none=CT.reportHtml(back(rows(missed)),{robot:'Test <bot>',date:'22 December 2026'});
    assert.match(none,/Test &lt;bot&gt; chassis tuning/);assert.match(none,/rated 44 out of 100 \(poor\)/);assert.match(none,/<li>The back right wheel needs 40% to start/);
    assert.match(none,/<td>Back right<\/td><td>right_back<\/td><td>–<\/td><td>FORWARD<\/td><td>40%<\/td><td>20%<\/td><td>75%<\/td>/);
    assert.match(none,/5\.8° left/);assert.match(none,/4\.9° right/);assert.match(none,/984 ticks\/s/);assert.match(none,/No turn power was kept/);
    assert.match(none,/Turn tuning: failed at 75%: stopped 37\.6° off, kept nothing\./);
    const some=CT.reportHtml(back(rows(kept)));assert.match(some,/Turn at up to 80% power and start slowing 85° before the angle\. At that power it stopped within 1\.6°\./);assert.match(some,/kept 80%/);
    const full=CT.reportHtml(back(rows({...kept,issue:''},{state:'done'})));assert.doesNotMatch(full,/Run these again|failed/);
    for(const html of [none,some,full])assert.doesNotMatch(html,/NaN|undefined|null/);}
});
test('a run that measured little says so, and nothing never measured is shown as zero',()=>{
  const html=CT.reportHtml(reload([{id:'wheels',label:'Motor and encoder response',state:'failed',issue:'The motor on port 2 did not move.',run:{motors:{a:{breakaway:NaN}},roles:{frontLeft:'a'}}},{id:'results',label:'Results',state:'incomplete',run:{}}]));
  assert.match(html,/not rated, because the run stopped early/);assert.match(html,/<td>a<\/td><td>–<\/td><td>not measured<\/td><td>not measured<\/td>/);assert.match(html,/failed: the motor on port 2 did not move\./);assert.doesNotMatch(html,/0%/);
});
test('the values file has Chassis tuning’s numbers with their day, leaves out what was never kept, and builds',t=>{
  const robot=C.robot({drivetrain:'mecanum',devices:Object.fromEntries(Object.entries(names).map(([k,name])=>[k,{name}]))},'ftc'),ch=K.chassisOf({robot,sensors:{localization:'encoders'}},C);
  const wheels=Object.fromEntries(Object.entries(names).map(([k,name])=>[k,{name}])),at='2026-12-22T18:00:00Z';
  const rec={comp:{...comp,at},pods:{frontLeft:{enc:-1}},byGeneral:{evidence:{wheels}}},turned={...rec,turnTune:{standard:{top:.8,least:.09,slowFrom:85,brake:.0015,done:2,at}}};
  const code=K.codeOf({ch,rec:turned}),none=K.codeOf({ch,rec});
  assert.match(code,/RIGHT_BACK_START_POWER = 0\.2;/);assert.match(code,/LEFT_FRONT_BALANCE = 0\.795;/);assert.match(code,/LEFT_BACK_BALANCE = 1\.0;/);assert.match(code,/TURN_TOP_POWER = 0\.8;/);assert.match(code,/Chassis tuning \(2026-12-22\)/);
  assert.match(code,/LEFT_FRONT_REVERSED = (true|false);\n/);assert.match(code,/LEFT_FRONT_ENCODER_SIGN = -1;\n/);
  assert.doesNotMatch(none,/TURN_/);assert.doesNotMatch(K.codeOf({ch,rec:{}}),/_BALANCE|TURN_/);
  const javac=path.join(__dirname,'../sim-runtime/java/bin',process.platform==='win32'?'javac.exe':'javac');if(!fs.existsSync(javac))return t.diagnostic('the simulator’s JDK is not built here: not compiled');
  for(const src of [code,none]){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-values-'));
    try{fs.writeFileSync(path.join(dir,'TorqueCalibration.java'),src);execFileSync(javac,['-nowarn','-proc:none','-d',path.join(dir,'out'),path.join(dir,'TorqueCalibration.java')],{stdio:'pipe'});}
    catch(e){assert.fail('it does not compile:\n'+String(e.stderr||e.message).slice(0,1500));}finally{fs.rmSync(dir,{recursive:true,force:true});}}
});

test('every turn power is listed once, by its last try, with the ideal one marked',()=>{
  const rounds=[{power:.75,ok:true,worst:1.2,slowFrom:80,brake:.0012,rate:290},{power:.8,ok:true,worst:1},{power:.85,ok:false,worst:3},{power:.8,ok:false,worst:9,try:'checked again'}];
  const list=CT.turnPowers({rounds,best:rounds[0]});
  assert.deepEqual(list.map(r=>[r.power,r.ok,r.ideal]),[[.75,true,true],[.8,false,false],[.85,false,false]]);
  assert.deepEqual(CT.turnRow(list[0],'–'),['75%','Ideal','80°','0.0012','290°/s','1.2°']);
  assert.ok(!CT.turnPowers({rounds,best:rounds[0],unsaved:true}).some(r=>r.ideal),'a power that was not kept is not the ideal one');
  assert.deepEqual(CT.turnPowers(undefined),[]);
  assert.equal(CT.turnRow({power:.8,ok:false,worst:0},'–').at(-1),'–','a turn that went the wrong way was never 0° off');
});
