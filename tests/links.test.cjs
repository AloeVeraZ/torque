'use strict';
// Calibrate → Electronics (ui/sim-links.js): devices from any robot's configuration and Torque Debug, what follows a move,
// whether it matches the configuration, game pieces, judging a check, what is checked off, the chassis, and that links
// survive the calibration's sanitize. Nothing here reads Simulate.
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../ui/sim-links.js'),T=require('../ui/sim-tune.js');

// A drivetrain-only robot as Setup reads it from a Control Hub: four motors and the hub's IMU, nothing else.
const READOUT=[{name:'leftFront',kind:'motor',tag:'goBILDA5202SeriesMotor',hub:'control',port:0},{name:'leftBack',kind:'motor',hub:'control',port:1},
  {name:'rightFront',kind:'motor',hub:'control',port:2},{name:'rightBack',kind:'motor',hub:'control',port:3},{name:'imu',kind:'imu',hub:'control',bus:0}];
const still={'m:leftFront:pos':0,'m:leftBack:pos':0,'m:rightFront:pos':0,'m:rightBack:pos':0,'i:imu:yaw':179.5};

test('guided electronics separates live sensors, configured actuator ports and absent readings',()=>{
  const manifest={motors:['leftFront'],i2c:[{n:'imu',k:'imu'}]};
  const names=READOUT.filter(x=>x.kind==='motor').map(x=>x.name);
  const evidence={manifest,frame:{on:[1],i:[{v:{yaw:0}}]},values:{'i:imu:yaw':0}};
  assert.equal(L.electronicsReadings(READOUT,null),null);
  assert.deepEqual(L.electronicsReadings(READOUT,evidence),{configured:names.slice(0,1),read:['imu'],pending:names.slice(1)});
  evidence.frame.on[0]=0;
  assert.deepEqual(L.electronicsReadings(READOUT,evidence).pending,[...names.slice(1),'imu']);
});

test('a drivetrain read from the hub gives its motors, their encoders and the IMU, and nothing of Lunala',()=>{
  const d=L.devices(READOUT,null);
  assert.deepEqual(d.actuators.map(a=>a.name),['leftFront','leftBack','rightFront','rightBack']);
  assert.deepEqual(d.sensors.map(s=>s.key),['m:leftFront:pos','m:leftBack:pos','m:rightFront:pos','m:rightBack:pos','i:imu:yaw']);
  assert.ok(!d.sensors.some(s=>/intake|shooter|turret|pinpoint/i.test(s.key)));});

test('Torque Debug adds what the configuration did not list, and each name is kept once',()=>{
  const d=L.devices(READOUT,{motors:['leftFront','par'],servos:['claw'],crservos:['spin'],analog:[{n:'clawPot'}],touch:['home'],digital:['beam'],i2c:[{n:'pinpoint',k:'pinpoint'},{n:'imu',k:'imu'}]});
  assert.deepEqual(d.actuators.map(a=>`${a.name}:${a.kind}`),['leftFront:motor','par:motor','spin:crservo','claw:servo','leftBack:motor','rightFront:motor','rightBack:motor']);
  for(const k of ['m:par:pos','a:clawPot','d:home','d:beam','i:pinpoint:ex','i:pinpoint:ey','i:pinpoint:h','i:imu:yaw'])assert.ok(d.sensors.some(s=>s.key===k),k);
  assert.equal(d.sensors.filter(s=>s.key==='i:imu:yaw').length,1);
  assert.equal(L.wordsOf(d.sensors.find(s=>s.key==='d:home'),-1),'is pressed');});

test('what followed a move, and whether it matches the configuration',()=>{
  const d=L.devices(READOUT,null),before=[still,{...still,'m:leftFront:pos':1}];
  const seen=L.changes(d,before,[{...still,'m:leftFront:pos':120,'i:imu:yaw':175}]);
  assert.deepEqual(seen.map(x=>[x.key,x.dir]),[['m:leftFront:pos',1],['i:imu:yaw',-1]],'its encoder up, and the heading through 180° down by 4.5°');
  const c={name:'leftFront',kind:'motor',dir:1};
  assert.equal(L.configured(c,'m:leftFront:pos'),'own');assert.equal(L.configured(c,'m:leftBack:pos'),'other','another port’s encoder');
  assert.equal(L.configured(c,'i:imu:yaw'),null,'a configuration says nothing about what an IMU is on');assert.equal(L.configured({name:'claw',kind:'servo',dir:1},'a:clawPot'),null);
  assert.deepEqual(L.changes(d,before,[{...still,'m:leftFront:pos':3}]),[],'under the noise floor');});

test('a game piece: the cause of a sensor nothing turns',()=>{
  const d=L.devices([{name:'beam',kind:'digital'}],null),link={causes:[{name:L.PIECE,kind:'piece',dir:1}],effect:{key:'d:beam',dir:-1}};
  assert.equal(L.sentence(link,d),'If a game piece goes in, then beam · digital goes LOW.');assert.deepEqual(L.missing(link,d),[]);
  assert.equal(L.judge(link,d,[{'d:beam':1}],[{'d:beam':1},{'d:beam':0}]).state,'pass');
  const r=L.judge(link,d,[{'d:beam':1}],[{'d:beam':1}]);assert.equal(r.state,'none');assert.match(L.resultText(r,link,d),/Put the game piece/);
  });

test('judging a check: right way, backwards, a swapped cable, and staying the same',()=>{
  const d=L.devices(READOUT,null),before=[still],link={causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'m:leftFront:pos',dir:1}};
  assert.equal(L.judge(link,d,before,[{...still,'m:leftFront:pos':120}]).state,'pass');
  const back=L.judge(link,d,before,[{...still,'m:leftFront:pos':-120}]);assert.equal(back.state,'backwards');assert.match(L.resultText(back,link,d),/opposite of what the link says/);
  const r=L.judge(link,d,before,[{...still,'m:leftBack:pos':90}]);assert.equal(r.state,'other');assert.match(L.resultText(r,link,d),/leftBack · encoder did/);
  const spin={causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'i:imu:yaw',dir:0}};
  assert.equal(L.judge(spin,d,[still],[{...still,'i:imu:yaw':179.9}]).state,'pass');assert.equal(L.judge(spin,d,[still],[{...still,'i:imu:yaw':170}]).state,'moved');
  assert.equal(L.judge({...link,effect:{key:'a:gone',dir:1}},d,before,before).unread,true);});

test('checked off: a motor once it moves a sensor or is said to move none, a sensor once something moves it',()=>{
  const d=L.devices(READOUT,null),ok={state:'pass'};
  const links=[{id:'a',causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'m:leftFront:pos',dir:1},result:ok},{id:'b',causes:[{name:'leftBack',kind:'motor',dir:1}],effect:{key:'i:imu:yaw',dir:-1},result:{state:'backwards'}}];
  const p=L.progress(links,d,{none:['rightBack']});
  assert.deepEqual(p.acts.filter(a=>a.done).map(a=>a.name),['leftFront','rightBack'],'a backwards link checks nothing off');
  assert.deepEqual(p.sens.filter(s=>s.done).map(s=>s.key),['m:leftFront:pos']);assert.equal(p.done,3);assert.equal(p.total,9);});

test('a link to a device the robot no longer has is marked',()=>{
  const d=L.devices(READOUT,null),links=[{id:'a',causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'i:imu:yaw',dir:1}},{id:'b',causes:[{name:'lift',kind:'motor',dir:1}],effect:{key:'m:leftBack:pos',dir:1}}];
  assert.deepEqual(L.missing(links[1],d),['lift']);assert.deepEqual(L.missing(links[0],d),[]);});

test('the chassis: each wheel guessed from the configuration’s names, and its links planned',()=>{
  const d=L.devices(READOUT,null),c=L.guessChassis('mecanum',d);
  assert.deepEqual(Object.fromEntries(Object.entries(c.slots).map(([k,s])=>[k,s.motor])),{frontLeft:'leftFront',frontRight:'rightFront',backLeft:'leftBack',backRight:'rightBack'});
  const planned=L.chassisLinks(c,d,n=>n==='rightBack'?false:undefined);assert.deepEqual(planned.map(l=>l.effect.key),['m:leftFront:pos','m:rightFront:pos','m:leftBack:pos'],'no encoder, no link');assert.ok(planned.every(l=>l.planned));
  // A three-pod swerve whose pods are named front, right and left: drive motor, steering servo and its analog encoder.
  const q=L.devices([{name:'frontPod',kind:'motor',hub:'control',port:0},{name:'rightPod',kind:'motor',hub:'control',port:1},{name:'leftPod',kind:'motor',hub:'control',port:2},{name:'frontPodS',kind:'crservo',hub:'control',port:0},{name:'rightPodS',kind:'crservo',hub:'control',port:1},{name:'leftPodS',kind:'crservo',hub:'control',port:2},{name:'frontPodE',kind:'analog',hub:'control',port:0},{name:'rightPodE',kind:'analog',hub:'control',port:1},{name:'leftPodE',kind:'analog',hub:'control',port:2}],null),k=L.guessChassis('kiwiSwerve',q);
  assert.deepEqual(k.slots,{front:{motor:'frontPod',servo:'frontPodS',encoder:'frontPodE'},backLeft:{motor:'leftPod',servo:'leftPodS',encoder:'leftPodE'},backRight:{motor:'rightPod',servo:'rightPodS',encoder:'rightPodE'}},'by Simulate’s keys');
  assert.deepEqual(L.simDevices(k),{front:'frontPod',steerFront:'frontPodS',backLeft:'leftPod',steerBackLeft:'leftPodS',backRight:'rightPod',steerBackRight:'rightPodS'},'what Simulate gets');
  const ql=L.chassisLinks(k,q);assert.deepEqual(ql.map(l=>`${l.causes[0].name}>${l.effect.key}`),['frontPod>m:frontPod:pos','frontPodS>a:frontPodE','leftPod>m:leftPod:pos','leftPodS>a:leftPodE','rightPod>m:rightPod:pos','rightPodS>a:rightPodE']);
  const once=L.plan([],ql);assert.equal(L.plan(once,ql).length,6,'planned once');
  assert.deepEqual(L.wordsIn('front_left-Drive2'),['2','front','left']);assert.deepEqual(L.slotsOf('tank2').map(s=>s.key),['left','right']);});

test('only a name that says a wheel, or a number for each wheel, is guessed as one: never a shooter, a lift or a name Torque can’t read',()=>{
  const wheels=(...names)=>Object.values(L.guessChassis('mecanum',L.devices(names.map((name,port)=>({name,kind:'motor',hub:'control',port})),null)).slots).map(s=>s.motor);
  const jobs=['shooter','indexer','turret','intake'],none=['','','',''];
  assert.deepEqual(wheels('frontleft','backleft','frontright','backright'),['frontleft','frontright','backleft','backright'],'not the port order');
  assert.deepEqual(wheels(...jobs,'FLMotor','BLMotor','FRMotor','BRMotor'),['FLMotor','FRMotor','BLMotor','BRMotor']);
  assert.deepEqual(wheels(...jobs,'m2','m0','m3','m1'),none,'numbered motors beside any other: the student picks');
  assert.deepEqual(wheels('4','2','1','3'),['1','2','3','4']);assert.deepEqual(wheels('m2','m0','m3','m1'),['m0','m1','m2','m3']);
  // A lone letter is a side, and so is a corner run together with its motor. Numbered motors beside any other may be the mechanisms.
  const nums=['m1','m2','m3','m4'];assert.deepEqual(wheels(...nums,'wheelone','wheeltwo','wheelthree','wheelfour'),none);
  for(const four of [['flmotor','frmotor','blmotor','brmotor'],['motorfl','motorfr','motorbl','motorbr'],['lfdrive','rfdrive','lbdrive','rbdrive'],['wheelfl','wheelfr','wheelrl','wheelrr'],['FLMTR','FRMTR','BLMTR','BRMTR'],['fl_mtr','fr_mtr','bl_mtr','br_mtr'],['front_l','front_r','back_l','back_r'],['frontL','frontR','rearL','rearR'],['fLeft','fRight','bLeft','bRight'],['leftF','rightF','leftR','rightR'],['f_l','f_r','b_l','b_r']])
    assert.deepEqual(wheels(...nums,...[...four].reverse()),four);
  for(const other of [['leftLift','rightLift'],['leftMotor','rightMotor'],['左前','右前','左后','右后'],['frontLeftNeo','frontRightNeo','backLeftNeo','backRightNeo']])assert.deepEqual(wheels(...nums,...other),none);
  assert.deepEqual(Object.values(L.guessChassis('tank2',L.devices(['motor1','motor2','driveR','driveL'].map((name,port)=>({name,kind:'motor',hub:'control',port})),null)).slots).map(s=>s.motor),['driveL','driveR']);
  // Every drivetrain's own names, in any order, come back on their own wheels.
  const H=require('../ui/sim-hardware.js');
  for(const type of Object.keys(H.DRIVE_SLOTS)){const slots=L.slotsOf(type),on=(kind,names)=>names.reverse().map((name,port)=>({name,kind,hub:'control',port})),steered=slots.filter(s=>s.steer);
    const got=L.guessChassis(type,L.devices([...on('motor',slots.map(s=>s.key)),...on('crservo',steered.map(s=>s.steerKey)),...on('analog',steered.map(s=>s.key+'Enc'))],null)).slots;
    for(const s of slots)assert.deepEqual([got[s.key].motor,got[s.key].servo||'',got[s.key].encoder||''],[s.key,s.steer?s.steerKey:'',s.steer?s.key+'Enc':''],type+' '+s.key);}
  assert.deepEqual(wheels(...jobs),none);assert.deepEqual(wheels(...jobs,'左前','右前','左后','右后'),none);
  assert.deepEqual(wheels('m0','m1','m2','m3','m4'),none,'which four?');assert.deepEqual(wheels('m1','m2','drive1','drive2'),none);
  assert.deepEqual(wheels('shooter1','shooter2','intake1','intake2'),none);});

test('a planned link passes on any change and learns which way; Debug’s finds come in once',()=>{
  const d=L.devices(READOUT,null),link={causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'m:leftFront:pos',dir:1},planned:true};
  const r=L.judge(link,d,[still],[{...still,'m:leftFront:pos':-80}]);assert.equal(r.state,'pass');assert.equal(r.dir,-1);
  assert.equal(L.judge(link,d,[still],[still]).state,'none');
  const found=[{name:'leftFront',kind:'motor',key:'m:leftFront:pos',dir:1},{name:'leftBack',kind:'motor',key:'i:imu:yaw',dir:0},{name:'gone',kind:'motor',key:'m:gone:pos',dir:1}];
  const a=L.fromDebug([],found,d);assert.equal(a.added,2);assert.equal(a.links[0].result.state,'pass');assert.equal(a.links[1].planned,true,'which way is not known');
  assert.equal(L.fromDebug(a.links,found,d).added,0,'nothing twice');});

test('a motor Configure says has no encoder is done once seen to turn',()=>{
  const d=L.devices(READOUT,null),enc=n=>n==='rightBack'?false:undefined;
  assert.equal(L.progress([],d,{},enc).acts.find(a=>a.name==='rightBack').done,false);
  const p=L.progress([],d,{spins:['rightBack']},enc);assert.equal(p.acts.find(a=>a.name==='rightBack').done,true);assert.equal(p.acts.find(a=>a.name==='rightBack').noEncoder,true);
  assert.equal(L.progress([{causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'m:leftFront:pos',dir:1},planned:true,result:{state:'pass'}}],d).acts[0].done,false,'a planned link checks nothing off');});

test('links and the electronics record are kept with the setup through the calibration sanitize; broken ones are dropped',()=>{
  const good={id:'a',causes:[{name:'leftFront',kind:'motor',dir:1}],effect:{key:'m:leftFront:pos',dir:1},result:{state:'pass',text:'ok',at:'2026-11-04T00:00:00.000Z',others:['m:leftBack:pos']}};
  const piece={id:'p',causes:[{name:'game piece',kind:'piece',dir:1}],effect:{key:'d:beam',dir:-1}};
  const c=T.sanitize({mechs:{},electronics:{zeroedAt:'2026-11-04T00:00:00.000Z',none:['rightBack']},links:[good,piece,{id:'b',causes:[{name:'x',kind:'laser',dir:1}],effect:{key:'k',dir:1}},{id:'c',causes:[],effect:{key:'k',dir:2}}]});
  assert.deepEqual(c.links,[good,piece]);assert.deepEqual(c.electronics.none,['rightBack']);assert.equal(T.sanitize({mechs:{}}).links,undefined);});

test('an IMU, Pinpoint or OTOS is moved by hand: each reading before and after, and what it needs to pass',()=>{
  const v=(o)=>Object.fromEntries(Object.entries(o).map(([k,x])=>[`i:imu:${k}`,x]));
  const rest=[v({yaw:10,pitch:0,roll:0}),v({yaw:10.2,pitch:.1,roll:0}),v({yaw:9.9,pitch:0,roll:-.1})];
  const turned=L.handCheck('imu','imu',rest,[v({yaw:40,pitch:0,roll:0}),v({yaw:95,pitch:.2,roll:0})]);
  assert.equal(turned.ok,true);const yaw=turned.rows.find(r=>r.k==='yaw');assert.ok(yaw.moved);assert.equal(yaw.after,95);assert.ok(Math.abs(yaw.before-10.033)<.01);assert.equal(turned.rows.find(r=>r.k==='pitch').moved,false);
  assert.equal(L.handCheck('imu','imu',rest,rest).ok,false,'resting is not moving');
  assert.equal(L.handCheck('imu','imu',[v({yaw:178})],[v({yaw:-178})]).ok,true,'heading wraps: 178° to -178° turned 4°');
  const p=(ex,ey)=>({'i:pp:ex':ex,'i:pp:ey':ey,'i:pp:x':0,'i:pp:y':0,'i:pp:h':0});
  const onlyX=L.handCheck('pinpoint','pp',[p(0,0),p(0,0)],[p(400,0)]);assert.equal(onlyX.ok,false);assert.deepEqual(onlyX.missing,['Y pod'],'both pods must roll');
  assert.equal(L.handCheck('pinpoint','pp',[p(0,0)],[p(400,0),p(400,-250)]).ok,true);
  assert.equal(L.handCheck('imu','gone',rest,rest).unread,true);assert.equal(L.handCheck('motor','m',[],[]),null);
  assert.match(L.statusWords('FAULT_NO_PODS_DETECTED'),/X and Y ports/);assert.equal(L.statusWords('READY'),'');});
test('a skipped device, and one moved by hand, are checked off',()=>{
  const devs=L.devices([{name:'imu',kind:'imu'},{name:'lift',kind:'motor'},{name:'pp',kind:'pinpoint'}]);
  let pr=L.progress([],devs,{});assert.equal(pr.done,0);
  pr=L.progress([],devs,{skipped:['lift','pp'],moved:{imu:{ok:true}}});
  assert.ok(pr.acts.find(a=>a.name==='lift').done);assert.ok(pr.sens.filter(s=>s.name==='pp').every(s=>s.done&&s.skipped));assert.equal(pr.sens.find(s=>s.name==='imu').done,false,'the old watch while it was moved is not a turn to the left');
  assert.ok(L.progress([],devs,{moved:{pp:{ok:true}}}).sens.filter(s=>s.name==='pp').every(s=>s.done),'a Pinpoint’s pods rolled by hand still count');
  assert.equal(L.progress([],devs,{moved:{imu:{ok:false}}}).sens.find(s=>s.name==='imu').done,false,'a failed watch does not count');});

test('another robot’s picks do not stay: a swerve’s pods on a mecanum’s hub are guessed again, and its untried links go',()=>{
  // What Starter Mecanum kept after a kiwi swerve was plugged in with it open, and the mecanum's own hub read after.
  const mec=L.devices(['frontRight','frontLeft','backLeft','backRight'].map((name,port)=>({name,kind:'motor',hub:'control',port})).concat([{name:'imu',kind:'imu',hub:'control',bus:0}]),null);
  const kept={type:'mecanum',slots:{frontLeft:{motor:'frontPod'},frontRight:{motor:'rightPod'},backLeft:{motor:'leftPod'},backRight:{motor:''}}};
  assert.equal(L.staleChassis(kept,mec),true);
  const fresh=L.guessChassis('mecanum',mec);assert.equal(L.staleChassis(fresh,mec),false);assert.deepEqual(L.simDevices(fresh),{frontLeft:'frontLeft',frontRight:'frontRight',backLeft:'backLeft',backRight:'backRight'},'the names Setup takes');
  const link=(n,result)=>({id:n,causes:[{name:n,kind:'motor',dir:1}],effect:{key:`m:${n}:pos`,dir:1},...(result?{result}:{planned:true})});
  const links=[link('frontPod'),link('rightPod'),{...link('leftPod'),planned:false},link('frontLeft',{state:'pass'}),link('backRight'),link('oldLift',{state:'pass'})];
  assert.deepEqual(L.hereLinks(links,mec).map(l=>l.id),['frontLeft','backRight','oldLift'],'untried links for devices not here go; one that was tried stays');
  // A swerve's steering servo and encoder count too, and nothing read yet says nothing.
  const pods=L.devices([{name:'frontPod',kind:'motor',hub:'control',port:0},{name:'frontPodS',kind:'crservo',hub:'control',port:0},{name:'frontPodE',kind:'analog',hub:'control',port:0}],null);
  assert.equal(L.staleChassis({type:'kiwiSwerve',slots:{front:{motor:'frontPod',servo:'frontPodS',encoder:'frontPodE'}}},pods),false);
  assert.equal(L.staleChassis({type:'kiwiSwerve',slots:{front:{motor:'frontPod',servo:'frontPodS',encoder:'otherE'}}},pods),true);
  assert.equal(L.staleChassis({type:'kiwiSwerve',slots:{front:{motor:'frontPod',servo:'gone',encoder:'frontPodE'}}},pods),true);
  const none=L.devices([],null);assert.equal(L.staleChassis(kept,none),false);assert.equal(L.hereLinks(links,none).length,links.length);});

test('one turn to the left by hand: which of the hub’s axes it went about and which way, from the IMU’s own rates',()=>{
  // A quarter turn over a second, 50 readings a second, about one axis: rate in degrees a second on the hub's X, Y or Z.
  const turn=(k,rate,extra={})=>Array.from({length:51},(_,i)=>({t:i*20,v:{'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':0,'i:imu:yaw':0,[`i:imu:${k}`]:i&&i<50?rate:0,...extra}}));
  const z=L.leftTurn('hub','imu',turn('wz',90));assert.equal(z.ok,true);assert.equal(z.axis,'Z');assert.equal(z.sign,1);assert.ok(Math.abs(z.turned-88.2)<1,`${z.turned}`);
  const down=L.leftTurn('hub','imu',turn('wz',-90));assert.equal(down.sign,-1,'a hub logo down counts a left turn down');
  const y=L.leftTurn('hub','imu',turn('wy',95));assert.equal(y.axis,'Y');assert.equal(y.sign,1,'a hub standing on its USB end');
  const small=L.leftTurn('hub','imu',turn('wz',10));assert.equal(small.ok,false);assert.ok(small.turned>3&&small.turned<20);
  // No rates (an IMU that gives none): its yaw, which is the hub's Z.
  const yawOnly=Array.from({length:20},(_,i)=>({t:i*20,v:{'i:imu:yaw':S(i*-5)}}));function S(d){return ((d+180)%360+360)%360-180;}
  const r=L.leftTurn('hub','imu',yawOnly);assert.equal(r.axis,'Z');assert.equal(r.sign,-1);assert.equal(r.turned,95);
  assert.equal(L.leftTurn('hub','gone',turn('wz',90)).unread,true);
  const pin=L.leftTurn('pinpoint','pp',[{t:0,v:{'i:pp:h':170}},{t:20,v:{'i:pp:h':-100}}]);assert.deepEqual([pin.axis,pin.sign,pin.ok],['heading',1,true],'170° to -100° is 90° to the left');});

test('the left turn against Setup’s hub facing: one record, read the same way everywhere',()=>{
  assert.deepEqual(L.setupUp({hubLogo:'up',hubUsb:'forward'}),{axis:'Z',sign:1});assert.deepEqual(L.setupUp({hubLogo:'down',hubUsb:'backward'}),{axis:'Z',sign:-1});
  assert.deepEqual(L.setupUp({hubLogo:'forward',hubUsb:'up'}),{axis:'Y',sign:1});assert.deepEqual(L.setupUp({hubLogo:'left',hubUsb:'forward'}),{axis:'X',sign:1},'X = Y × Z: forward × left is up, so X points up');
  const left={name:'imu',kind:'hub',axis:'Z',sign:1,where:'Control Hub'};
  assert.equal(L.headingSign(left,{hubLogo:'up',hubUsb:'backward'}),1);assert.equal(L.headingSign(left,{hubLogo:'down',hubUsb:'forward'}),-1,'Setup has it upside down');assert.equal(L.headingSign(left,{hubLogo:'forward',hubUsb:'up'}),0,'Setup has another axis up');
  assert.equal(L.headingSign({kind:'pinpoint',axis:'heading',sign:-1},null),-1);assert.equal(L.headingSign(null,{}),null);
  assert.equal(L.liveSign(left),1);assert.equal(L.liveSign({...left,axis:'Y'}),null,'the live yaw is the hub’s Z');assert.equal(L.liveSign({...left,sign:-1}),-1);
  const w=L.leftWords(left,{hubLogo:'up',hubUsb:'forward'});assert.equal(w.said,'Torque knows which way is left on this robot. On the Control Hub, its logo faces Top, so Torque reads its Z axis, which counts a turn to the left as positive and a turn to the right as negative.');assert.equal(w.note,'');
  assert.match(L.leftWords({...left,axis:'Y'},{hubLogo:'up',hubUsb:'forward'}).note,/^Setup → Mechanisms has the hub with its logo facing Top and its USB ports facing Front, so Torque reads its Z axis, where this turn barely registered\. The hub’s facing in Setup is probably wrong: this turn says its USB ports face Top\./);
  assert.match(L.leftWords(left,{hubLogo:'down',hubUsb:'forward'}).note,/this turn says its logo faces Top\. The hub’s facing in Setup is probably upside down/);
  // Kept in calibration.electronics.left, one for each sensor, and through the calibration's sanitize.
  const cal={};L.keepLeft(cal,left);L.keepLeft(cal,{...left,sign:-1});assert.equal(cal.electronics.left.length,1);assert.equal(L.leftOf(cal,'imu').sign,-1);assert.equal(L.leftOf(cal,'other'),null);
  assert.deepEqual(T.sanitize({mechs:{},...cal}).electronics.left,[{...left,sign:-1}]);
  // The X axis says what to set: the hub stands on its side.
  assert.match(L.leftWords({...left,axis:'X'},{hubLogo:'up',hubUsb:'forward'}).note,/its logo and its USB ports both face sideways\. In Setup → Mechanisms, set its logo and its USB ports to the sides of the robot they face \(Front, Back, Left or Right\)\./);
  // An Expansion Hub's IMU: named, and never checked against Setup's facing, which is the Control Hub's.
  const ex={...left,where:'Expansion Hub 2',mount:{logo:'up',usb:'forward'}};assert.deepEqual(L.leftWords(ex,{hubLogo:'down',hubUsb:'forward'}),{said:'Torque knows which way is left on this robot. On the Expansion Hub 2, its logo faces Top, so Torque reads its Z axis, which counts a turn to the left as positive and a turn to the right as negative.',note:'',stale:false});
  assert.equal(L.headingSign(ex,{hubLogo:'down'}),null);assert.equal(L.leftOf({electronics:{left:[ex]}},'imu',{hubLogo:'down'}).stale,undefined);assert.equal(L.hubWords({hub:'expansion2'}),'Expansion Hub 2');assert.equal(L.hubWords(null),'Control Hub');
  // It checks the IMU off in Electronics; a Pinpoint only when it has no pods (otherwise its pods are its check).
  const d=L.devices(READOUT,null),pr=L.progress([],d,cal.electronics);assert.equal(pr.sens.find(s=>s.key==='i:imu:yaw').done,true);
  // One carried over from an earlier IMU tuning is not ticked: a turn by hand confirms it.
  assert.equal(L.progress([],d,{left:[{...left,from:'tuning'}]}).sens.find(s=>s.key==='i:imu:yaw').done,false);});

test('the left turn is measured from the turn alone: the gyro’s offset at rest, gaps filled from the yaw, one axis, and a yaw that agrees',()=>{
  // Readings every 20 ms: still for `rest` ms, then a turn of `rate` °/s for `ms` ms, then still for `after` ms. bias on every rate; yaw follows the true turn.
  function run({rate=90,ms=1000,rest=1000,after=0,bias={},axis='wz',also={},gap=null,yawWay=1}){const out=[];let yaw=0;
    for(let t=0;t<=rest+ms+after;t+=20){const on=t>rest&&t<=rest+ms,v={'i:imu:wx':bias.wx||0,'i:imu:wy':bias.wy||0,'i:imu:wz':bias.wz||0};
      if(on){v[`i:imu:${axis}`]+=rate;for(const [k,r] of Object.entries(also))v[`i:imu:${k}`]+=r;if(axis==='wz')yaw+=yawWay*rate*.02;}
      v['i:imu:yaw']=((yaw+180)%360+360)%360-180;if(gap&&t>gap[0]&&t<gap[1])continue;out.push({t,v});}return out;}
  const near=(a,b,tol,what)=>assert.ok(Math.abs(a-b)<=tol,`${what}: ${a} ≈ ${b}`);
  near(L.leftTurn('hub','imu',run({})).turned,90,2,'a plain quarter turn');
  // Drift: a gyro that reads 0.5°/s at rest, left a minute before and after, adds nothing; with no turn at all it is no turn.
  const drift=L.leftTurn('hub','imu',run({rest:60000,after:60000,bias:{wz:.5}}));assert.equal(drift.ok,true);near(drift.turned,90,2,'offset taken off, waiting not added');
  const idle=L.leftTurn('hub','imu',run({rate:0,rest:120000,bias:{wz:.5}}));assert.equal(idle.ok,false);assert.equal(idle.turned,0,'0.5°/s for two minutes is not a turn');
  // A 600 ms gap in the middle of the turn: filled from the yaw.
  near(L.leftTurn('hub','imu',run({gap:[1200,1800]})).turned,90,3,'a gap filled from the yaw');
  // Most of the turn inside a gap (the rate before and after it is slow): only the yaw saw it.
  {const out=[];let yaw=0;const at=(t,rate)=>out.push({t,v:{'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':rate,'i:imu:yaw':yaw}});
    for(let t=0;t<=1000;t+=20)at(t,0);for(let t=1020;t<=1100;t+=20){yaw+=30*.02;at(t,30);}yaw+=60;for(let t=1700;t<=1800;t+=20){yaw+=30*.02;at(t,30);}for(let t=1820;t<=2400;t+=20)at(t,0);
    near(L.leftTurn('hub','imu',out).turned,66,3,'the gap from the yaw, not a guess from the rates either side');}
  // Slow turns: 2°/s and 4°/s, under the 5°/s a turn starts at, read from the yaw; a slow start and end are kept.
  near(L.leftTurn('hub','imu',run({rate:2,ms:45000})).turned,90,2,'2°/s');near(L.leftTurn('hub','imu',run({rate:4,ms:22500})).turned,90,2,'4°/s');
  {const out=[];let yaw=0;for(let t=0;t<=6000;t+=20){const r=t<1000||t>5000?0:t<2000?(t-1000)/1000*4:t<4000?60:(5000-t)/1000*4;yaw+=r*.02;out.push({t,v:{'i:imu:wx':0,'i:imu:wy':0,'i:imu:wz':r,'i:imu:yaw':yaw}});}
    near(L.leftTurn('hub','imu',out).turned,124,1.5,'4°/s for a second at each end, 60°/s between: the slow ends count');}
  // Lifted or tipped while it turned: the axis it turned about most is the one, however much the others turned.
  const tip=L.leftTurn('hub','imu',run({rate:45,axis:'wx',also:{wz:28}}));assert.equal(tip.ok,true);assert.equal(tip.axis,'X');assert.equal(tip.sign,1);assert.equal(tip.unclear,undefined);
  // A real quarter turn held 30° off level (about X): Z sees cos 30° of it, X sin 30°; Z is the axis, left as positive, and it counts.
  {const c=Math.cos(Math.PI/6),sn=Math.sin(Math.PI/6),lift=L.leftTurn('hub','imu',run({rate:90*c,also:{wx:90*sn,wy:-12}}));assert.equal(lift.ok,true);assert.equal(lift.axis,'Z');assert.equal(lift.sign,1);near(lift.turned,90*c,2,'its own share of the turn');assert.ok(lift.turned>=L.LEFT_MIN);
    const right=L.leftTurn('hub','imu',run({rate:-90*c,also:{wx:-90*sn,wy:10}}));assert.equal(right.axis,'Z');assert.equal(right.sign,-1,'the other way round, the other sign');}
  // A near tie (the next axis within a tenth of the first) says nothing for sure: not kept.
  const tie=L.leftTurn('hub','imu',run({rate:60,also:{wx:57}}));assert.equal(tie.ok,false);assert.equal(tie.unclear,true);
  assert.equal(L.leftTurn('hub','imu',run({rate:60,also:{wx:50}})).ok,true,'a sixth apart is clear enough');
  // A Pinpoint has one heading: it is read as before, whatever else is in the readings.
  assert.deepEqual((r=>[r.axis,r.sign,r.ok,r.unclear])(L.leftTurn('pinpoint','pp',[{t:0,v:{'i:pp:h':0,'i:pp:wx':80,'i:pp:wz':79}},{t:20,v:{'i:pp:h':-60,'i:pp:wx':80,'i:pp:wz':79}}])),['heading',-1,true,undefined]);
  assert.equal(L.leftTurn('hub','imu',run({rate:90,axis:'wx',also:{wz:20}})).ok,true,'a little wobble on another axis is fine');
  // The rate says left, the yaw says right: not kept.
  const odd=L.leftTurn('hub','imu',run({yawWay:-1}));assert.equal(odd.ok,false);assert.equal(odd.disagree,true);});

test('a hub’s left turn goes out of date when Setup’s facing of the hub changes, and nothing is worked out from it',()=>{
  const left={name:'imu',kind:'hub',axis:'Z',sign:1,where:'Control Hub',mount:{logo:'up',usb:'backward'}},cal={electronics:{left:[left]}};
  const same={hubLogo:'up',hubUsb:'backward'},flipped={hubLogo:'down',hubUsb:'backward'};
  assert.equal(L.leftOf(cal,'imu',same).stale,undefined);assert.equal(L.headingSign(L.leftOf(cal,'imu',same),same),1);
  const old=L.leftOf(cal,'imu',flipped);assert.equal(old.stale,true);assert.equal(L.headingSign(old,flipped),null,'no sign from it');assert.equal(L.liveSign(old),null);
  assert.deepEqual(L.leftWords(old,flipped),{said:'The Control Hub’s facing in Setup → Mechanisms changed since you turned the robot left. Turn it left again.',note:'',stale:true},'no advice about the facing from it');
  const d=L.devices(READOUT,null);assert.equal(L.progress([],d,cal.electronics,undefined,same).sens.find(s=>s.key==='i:imu:yaw').done,true);
  assert.equal(L.progress([],d,cal.electronics,undefined,flipped).sens.find(s=>s.key==='i:imu:yaw').done,false,'not ticked once it is out of date');
  // Made again, the stale mark is not kept.
  const c2={};L.keepLeft(c2,{...old,mount:{logo:'down',usb:'backward'}});assert.equal('stale' in c2.electronics.left[0],false);
  // A Pinpoint's, or one with no facing kept, never goes out of date.
  assert.equal(L.leftOf({electronics:{left:[{name:'pp',kind:'pinpoint',axis:'heading',sign:1}]}},'pp',flipped).stale,undefined);});

test('a second left turn that says the heading counts the other way, on a tuned robot, is asked about before it is kept, and un-ticks the check',()=>{
  const mount={hubLogo:'up',hubUsb:'forward'},old={name:'imu',kind:'hub',axis:'Z',sign:1,where:'Control Hub',mount:{logo:'up',usb:'forward'}};
  const cal={electronics:{left:[old]},chassis:{turnTune:{v2:true,standard:{top:.9,at:'2026-11-24'},checked:{at:'x',which:'standard'}}}};
  assert.equal(L.leftFlips(cal,{...old,sign:-1},mount),true,'the other way: asked first');assert.equal(L.leftFlips(cal,{...old},mount),false,'the same way: kept as it is');
  assert.equal(L.leftFlips({...cal,chassis:{}},{...old,sign:-1},mount),false,'not tuned yet: nothing to flip');
  assert.equal(L.leftFlips({...cal,chassis:{turnTune:{standard:{at:'x',none:true}}}},{...old,sign:-1},mount),false,'a tuning that found no good power is not one Torque tuned with');
  assert.equal(L.leftFlips(cal,{...old,axis:'Y'},mount),false,'about another axis: the facing note says so instead');
  L.keepLeft(cal,{...old,sign:-1});L.leftChanged(cal);const t=cal.chassis.turnTune;assert.equal(t.checked,undefined);assert.ok(t.leftChanged.at);assert.equal(t.standard.top,.9,'the tuning’s numbers stay');
  assert.equal(require('../ui/sim-chassis-cal.js').imuDone(cal.chassis),false,'IMU tuning is not done until it runs again');});

test('Setup has a second step, Links, only for what there is to link beyond the drivetrain',()=>{
  const d=L.devices(READOUT,null),chassis=L.guessChassis('mecanum',d);
  assert.equal(L.needsLinks(chassis,d),false,'four drive motors, their own encoders and the IMU: Wheels is all of Setup');
  assert.equal(L.needsLinks(chassis,L.devices([...READOUT,{name:'pinpoint',kind:'pinpoint',hub:'control',bus:1},{name:'otos',kind:'otos',hub:'control',bus:2}],null)),false,'a Pinpoint and an OTOS are turned by hand');
  assert.equal(L.needsLinks(chassis,L.devices([...READOUT,{name:'claw',kind:'servo',hub:'control',port:0}],null)),true,'a servo that steers no wheel');
  assert.equal(L.needsLinks(chassis,L.devices([...READOUT,{name:'beam',kind:'digital',hub:'control',port:0}],null)),true,'a sensor');
  assert.equal(L.needsLinks(chassis,L.devices([...READOUT,{name:'lift',kind:'motor',hub:'control',port:4}],null)),true,'a motor that drives no wheel');
  assert.equal(L.needsLinks({...chassis,slots:{...chassis.slots,backRight:{motor:''}}},d),true,'a drive motor no wheel has is linked by hand');
  // A swerve module's steering servo and its encoder are the drivetrain's.
  const sw=L.devices([...READOUT,...['frontLeft','frontRight','backLeft','backRight'].flatMap((k,i)=>[{name:`${k}Steer`,kind:'crservo',hub:'control',port:i},{name:`${k}Enc`,kind:'analog',hub:'control',port:i}])],null);
  const swc=L.guessChassis('swerve',sw);assert.deepEqual(Object.values(swc.slots).map(s=>[s.servo,s.encoder]),[['frontLeftSteer','frontLeftEnc'],['frontRightSteer','frontRightEnc'],['backLeftSteer','backLeftEnc'],['backRightSteer','backRightEnc']]);
  assert.equal(L.needsLinks(swc,sw),false);});

test('each heading sensor is named in the list by where it is',()=>{
  assert.equal(L.imuTitle({name:'imu',kind:'imu',hub:'control'}),'Control Hub IMU');
  assert.equal(L.imuTitle({name:'imu2',kind:'imu',hub:'expansion'}),'Expansion Hub IMU');
  assert.equal(L.imuTitle({name:'imu3',kind:'imu',hub:'expansion2'}),'Expansion Hub 2 IMU');
  assert.equal(L.imuTitle({hub:'expansion2'}),'Expansion Hub 2 IMU','one the scan found and the configuration does not name');
  assert.equal(L.imuTitle({name:'pp',kind:'pinpoint',hub:'control',bus:1}),'Pinpoint');});

test('a wheel set to Not on this robot reaches Simulate only when asked to clear it',()=>{
  const c={type:'swerve',slots:{frontLeft:{motor:'fl',servo:''},frontRight:{motor:'fr',servo:'frS'},backLeft:{motor:''},backRight:{motor:'br',servo:'brS'}}};
  assert.deepEqual(L.simDevices(c),{frontLeft:'fl',frontRight:'fr',steerFrontRight:'frS',backRight:'br',steerBackRight:'brS'});
  assert.deepEqual(L.simDevices(c,{clear:true}),{frontLeft:'fl',steerFrontLeft:'',frontRight:'fr',steerFrontRight:'frS',backLeft:'',steerBackLeft:'',backRight:'br',steerBackRight:'brS'});});

test('the encoder cable answer: what Torque keeps until Configure saves comes first, then the robot’s note, then Setup',()=>{
  const W=require('../ui/sim-wiring.js'),st={rows:[{role:'drive',name:'rightBack',key:'robot.backRight'}],wiring:{sensors:[]},project:{sensors:{localization:'gyro'}}};
  assert.equal(W.encoderCable(st,'rightBack',{}),false,'Setup: no encoder written down');
  assert.equal(W.encoderCable(st,'rightBack',{rightBack:{encoder:true}}),true,'the robot’s note');
  assert.equal(W.encoderCable(st,'rightBack',{rightBack:{encoder:true}},{rightBack:false}),false,'kept in Torque, not yet saved on the robot');
  assert.equal(W.encoderCable(st,'rightBack',{rightBack:{encoder:false}},{other:true}),false);});
test('the left turn pop-up keeps a turn however long the robot then stands still, and still reads one made after a long wait',()=>{
  // A page just big enough for the pop-up: its parts are found by their attribute, and the clock is the test's.
  const parts={},part=q=>parts[q]??={textContent:'',innerHTML:'',focus(){}},doc=globalThis.document,links=globalThis.DeckLinks,clock=performance.now;let ms=1;
  const dlg={setAttribute(){},querySelector:part,addEventListener(){},append(){},showModal(){},close(){},remove(){}};
  globalThis.document={createElement:()=>dlg,body:{append(){}},querySelectorAll:()=>[],addEventListener(){}};globalThis.DeckLinks=L;performance.now=()=>ms;
  try{require('../ui/sim-imu-left.js');
    for(const [kind,read] of [['hub',(yaw,rate)=>({'i:x:wz':rate,'i:x:yaw':yaw})],['hub',(yaw,rate)=>({'i:x:wy':rate,'i:x:yaw':0})],['pinpoint',(yaw,rate)=>({'i:x:h':yaw+(ms%40?.02:-.02)})]])
      // Still, turned, still again (seconds), then a second quarter turn at the end where `more` says so.
      for(const [before,after,more] of [[2,70,false],[58,5,false],[2,70,true]]){let frame,kept=null,yaw=0;
        const box=globalThis.DeckImuLeft.leftDialog({kind,name:'x',listen:fn=>{frame=fn;return ()=>{};},done:r=>{kept=r;}});
        const run=(s,rate)=>{for(let k=0;k<s*50;k++){ms+=20;yaw+=rate*.02;frame({t:ms},read(((yaw+180)%360+360)%360-180,rate));if(k===70)frame({t:ms-60},read(0,0));}};
        run(before,0);run(3,30);run(after,0);if(more){run(2,30);run(1,0);}
        const want=more?150:90;assert.ok(Math.abs(part('[data-left-turned]').textContent-want)<3,`${kind} ${before} s, ${after} s: ${part('[data-left-turned]').textContent}`);
        box.done();assert.ok(Math.abs(kept?.turned-want)<3,part('[data-left-said]').textContent);assert.equal(kept.sign,1);}
  }finally{globalThis.document=doc;globalThis.DeckLinks=links;performance.now=clock;}
});
