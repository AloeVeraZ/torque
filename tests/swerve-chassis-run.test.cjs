'use strict';
// The swerve Chassis tuning run's pure parts (ui/swerve-chassis-run.js): which rows a swerve gets, what blocks a row, the
// stand-in pairing against the simulated pods (crossed encoders found and fixed), the simulated link's watchdog, the end
// pop-up's problems and name, and the Results lines.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const C=require('../ui/sim-config.js'),H=require('../ui/sim-hardware.js');Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H});
globalThis.DeckWiring=require('../ui/sim-wiring.js');globalThis.DeckChassisCal=require('../ui/sim-chassis-cal.js');
const P=require('../ui/swerve-pairing.js'),R=require('../ui/swerve-chassis-run.js'),fx=require('./fixtures/lunala-kiwi-swerve.json');
const lunala=()=>({controller:'ftc',robot:JSON.parse(JSON.stringify(fx.robot)),sensors:{localization:'encoders'},calibration:{},mechanisms:{enabled:false}});
const diff=(enc)=>{const robot=C.robot({drivetrain:'diffSwerve'},'ftc');if(enc)robot.wiring={...robot.wiring,sensors:['frontLeft','frontRight','backLeft','backRight'].map((k,i)=>({id:'e'+i,model:'rev-through-bore-abs',for:'robot.'+k,use:'position',hub:'control',port:i,name:k+'Enc'}))};return {controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{},mechanisms:{enabled:false}};};

test('Lunala: three coaxial modules, each with its servo and encoder',()=>{const f=R.feedback(lunala());
  assert.equal(f.family,'swerve');assert.equal(f.outputEncoder,true);
  assert.deepEqual(f.modules.map(m=>[m.key,m.drive.name,m.steer.name,m.steer.kind,m.encoder.name]),[['front','frontPod','frontPodS','crservo','frontPodE'],['backLeft','leftPod','leftPodS','crservo','leftPodE'],['backRight','rightPod','rightPodS','crservo','rightPodE']]);
  assert.equal(R.feedback({robot:{drivetrain:'mecanum'}}),null);});

test('rows: every swerve key gets its rows in order; a step that cannot apply says why',()=>{
  // Continuous servos with encoders: the wheels are pointed straight once, first, and Torque measures the rest.
  assert.deepEqual(R.rowsFor(R.feedback(lunala())).map(r=>r.id),['straight','pair','order','tune','verify','wheels','together','speed','results']);
  assert.ok(R.rowsFor(R.feedback(lunala())).every(r=>!r.skip));
  const d=R.rowsFor(R.feedback(diff(false)));assert.deepEqual(d.map(r=>r.id),['straight','directions','tune','wheels','together','speed','results']);
  assert.ok(!d.find(r=>r.id==='tune').skip&&!d.find(r=>r.id==='together').skip,'a differential swerve tunes its steering and drives its wheels together');
  assert.equal(R.rowsFor(R.feedback(diff(true)))[0].id,'pair');
  for(const key of ['coaxSwerve','kiwiSwerve','coaxSwerve2','diffSwerve','diffSwerve3','diffSwerve2','swerve','swerve3','swerve2']){const p={controller:'ftc',robot:C.robot({drivetrain:key},'ftc'),sensors:{},calibration:{}};const rows=R.rowsFor(R.feedback(p));
    assert.ok(rows.length>=6,key);assert.equal(rows.at(-1).id,'results');assert.ok(['straight','pair'].includes(rows[0].id),key);}
  // Position servos (no encoder): nothing to pair, no loop to tune.
  const pos=lunala();pos.robot.wiring.sensors=[];for(const k of ['steerFront','steerBackLeft','steerBackRight'])pos.robot.wiring.devices['robot.'+k].model='axon-max';
  const f=R.feedback(pos);assert.equal(f.outputEncoder,false);const rows=R.rowsFor(f);assert.equal(rows[0].id,'straight');
  if(f.modules[0].steer.kind==='servo')assert.match(rows.find(r=>r.id==='tune').skip,/no steering loop/);});

test('blocked: a row waits for the rows it needs, and nothing steers when no encoder was found',()=>{
  // A robot without encoders has no Find each module's encoder row (ids): its rows wait only for the ones it has.
  const bare=['straight','directions','tune','wheels','together','speed','results'],all=['pair',...bare];
  assert.equal(R.blocked('straight',{},null),'');assert.match(R.blocked('directions',{straight:{state:'failed'}},null,bare),/Point the wheels straight first/);assert.match(R.blocked('directions',{},null,bare),/Point the wheels straight first/);
  assert.equal(R.blocked('together',{directions:{state:'done'},wheels:{state:'done'}},null,['straight','directions','wheels','together']),'');assert.equal(R.blocked('tune',{straight:{state:'done'},directions:{state:'done'}},null,bare),'');
  assert.equal(R.blocked('directions',{straight:{state:'done'}},[{key:'a'}],bare),'');assert.match(R.blocked('directions',{straight:{state:'done'}},[],bare),/could not find any module’s encoder/);
  assert.match(R.blocked('together',{directions:{state:'done'},wheels:{state:'stopped'}},null,bare),/Wheel directions first/);
  // With encoders, every step that holds a module with the hub's steering loop waits for pairing, which measures the loop's sign.
  for(const id of ['directions','tune','together'])assert.match(R.blocked(id,{straight:{state:'done'},directions:{state:'done'},wheels:{state:'done'}},null,all),/Find each module’s encoder first/,id);
  assert.equal(R.blocked('directions',{pair:{state:'done'},straight:{state:'done'}},null,all),'');
  assert.equal(R.blocked('wheels',{straight:{state:'done'}},null,all),'','spinning the wheels needs no steering loop');
  // A differential swerve without encoders drives its wheels together only once its steering is tuned (it turns by its motor counts).
  const together=R.rowsFor(R.feedback(diff(false))).find(r=>r.id==='together'),withEnc=R.rowsFor(R.feedback(diff(true))).find(r=>r.id==='together');
  assert.ok(together.needs.includes('tune')&&!withEnc.needs.includes('tune'));
  assert.match(R.blocked('together',{straight:{state:'done'},directions:{state:'done'},wheels:{state:'done'},tune:{state:'failed'}},null,bare,together.needs),/Tune the steering first/);});

const fastSleep=link=>async ms=>{for(let t=0;t<ms;t+=20)link.step(.02);};
const SENSE={front:1,backLeft:1,backRight:1};
async function pairSim(opts){const f=R.feedback(lunala()),sim=P.simPods(f.modules,{sense:SENSE,...opts}),link=R.simLink(sim,f,{auto:false});
  const got=await R.measurePairing(link,f.modules,P,{sleep:fastSleep(link)});return {f,got};}

test('pairing against the simulated pods: correct wiring finds every encoder and no problem',async()=>{const {got}=await pairSim({});
  assert.deepEqual(Object.fromEntries(Object.entries(got.pairs).map(([k,v])=>[k,v.encoder])),{front:'frontPodE',backLeft:'leftPodE',backRight:'rightPodE'});
  assert.equal(got.result.problems.length,0);assert.ok(Object.values(got.pairs).every(p=>p.sure&&p.g===1));});

test('pairing finds crossed encoders and which way each servo moves its encoder',async()=>{const {f,got}=await pairSim({cross:[['front','backRight']],sense:{...SENSE,backLeft:-1}});
  assert.equal(got.pairs.front.encoder,'rightPodE');assert.equal(got.pairs.backRight.encoder,'frontPodE');assert.equal(got.pairs.backLeft.encoder,'leftPodE');assert.equal(got.pairs.backLeft.g,-1);assert.equal(got.pairs.front.g,1);
  assert.equal(got.result.problems.length,1);assert.equal(got.result.problems[0].kind,'swapped');assert.match(got.result.problems[0].text,/front and back right modules are swapped/);
  assert.equal(R.configProblems(f,{problems:got.result.problems},[]).length,1);
  assert.equal(R.pairingApi().configName('swerve',new Date(2026,11,12),[]),'Swerve Chassis 12-12-26');assert.equal(R.DATE(new Date(2027,0,5)),'01-05-27');});

test('the simulated link lets a power go after 300 ms unless it is sent again, and X stops a held loop, and a wheel counts as it rolls',()=>{const f=R.feedback(lunala()),sim=P.simPods(f.modules,{start:{front:0,backLeft:0,backRight:0},sense:SENSE,noise:0}),link=R.simLink(sim,f,{auto:false});
  link.send('C\tfrontPodS\t0.3');for(let i=0;i<10;i++)link.step(.02);const a=sim.angles().front;assert.ok(a>5,'it turned');for(let i=0;i<30;i++)link.step(.02);const b=sim.angles().front;for(let i=0;i<30;i++)link.step(.02);assert.ok(Math.abs(sim.angles().front-b)<1,'stopped once the power lapsed');
  const v=link.values()['a:leftPodE'],target=((v+.825)%3.3),a0=sim.angles().backLeft;link.send(['Q','leftPodS','ana:leftPodE','pos',target.toFixed(4),'0.3','0','0.01','0','0.03','0','0.0083','3.3','0'].join('\t'));
  for(let i=0;i<100;i++)link.step(.02);assert.ok(Math.abs(sim.angles().backLeft-a0-90)<4,'held a quarter turn left');link.send('X');const c=sim.angles().backLeft;for(let i=0;i<20;i++)link.step(.02);assert.ok(Math.abs(sim.angles().backLeft-c)<2);
  link.send('M\tfrontPod\t0.3');for(let i=0;i<10;i++)link.step(.02);assert.ok(link.values()['m:frontPod:pos']>100);
  link.end();assert.equal(link.running(),false);});

test('configuration problems name what Setup expects that the hub does not have',()=>{const f=R.feedback(lunala()),read=[{name:'frontPod'},{name:'leftPod'},{name:'rightPod'},{name:'frontPodS'},{name:'leftPodS'},{name:'rightPodS'},{name:'frontPodE'},{name:'leftPodE'}];
  const p=R.configProblems(f,null,read);assert.equal(p.length,1);assert.equal(p[0].text,'Setup calls the back right module’s encoder rightPodE, but the robot’s configuration has nothing by that name.');
  assert.equal(R.configProblems(f,null,[]).length,0);});

test('Results say what was measured, and that the simulated robot’s readings are its own',()=>{const f=R.feedback(lunala());
  const rec={pairing:{pairs:{front:{encoder:'frontPodE'},backLeft:{encoder:'leftPodE'},backRight:{encoder:null}}},steer:{zero:{frontPodE:1,leftPodE:2}},pods:{front:{sense:-1},backRight:{flippedDrive:true}}};
  const lines=R.resultLines(f,rec,{pair:{state:'done'},directions:{state:'done'},wheels:{state:'done'}},{sim:true});
  assert.match(lines[0],/simulated robot/);assert.ok(lines.includes('Each module’s encoder: Front frontPodE, Back left leftPodE.'));assert.ok(lines.includes('No encoder moved with back right.'));
  assert.ok(lines.includes('Straight ahead is set for 2 of 3 modules.'));assert.ok(lines.some(l=>/other way round on front/.test(l)));assert.ok(lines.some(l=>/reversed on back right/.test(l)));});

test('the constants class writes each position servo’s straight position and which way it turns',()=>{const K=require('../ui/sim-chassis-cal.js'),pos=lunala();pos.robot.wiring.sensors=[];for(const k of ['steerFront','steerBackLeft','steerBackRight'])pos.robot.wiring.devices['robot.'+k].model='axon-max';
  const ch=K.chassisOf(pos,C),servos=R.feedback(pos).modules.map(m=>({key:m.key,servo:m.steer.name,range:m.steer.range}));assert.deepEqual(servos.map(x=>x.range),[315,315,315],'an Axon MAX turns 315° with the hub’s 600–2400 µs');
  const code=K.codeOf({ch,rec:{steer:{straight:{frontPodS:.4875,leftPodS:.51}},pods:{front:{servoSense:-1},backLeft:{servoSense:1}}},steer:[],servos});
  assert.match(code,/public static final double FRONT_POD_S_STRAIGHT = 0\.4875;/);assert.match(code,/public static final int FRONT_POD_S_SERVO_SENSE = -1;/);
  assert.match(code,/public static final double LEFT_POD_S_STRAIGHT = 0\.5100;/);assert.match(code,/public static final int LEFT_POD_S_SERVO_SENSE = 1;/);
  assert.match(code,/RIGHT_POD_S_STRAIGHT = 0\.5; \/\/ not set: Point the wheels straight sets it/);assert.match(code,/RIGHT_POD_S_SERVO_SENSE = 1; \/\/ not checked yet/);
  assert.match(code,/FRONT_POD_S_TRAVEL_DEGREES = 315\.0;/);assert.match(code,/SERVO_SENSE \* \(position - STRAIGHT\) \* TRAVEL_DEGREES/);
  // Lunala (continuous servos with encoders) gets none of these.
  assert.doesNotMatch(K.codeOf({ch:K.chassisOf(lunala(),C),rec:{},steer:[],servos:[]}),/_STRAIGHT|SERVO_SENSE/);});

// Lunala's configuration as Configure Robot saves it.
const LUNALA_XML=`<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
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
test('the run’s pairing sequence over Torque Debug’s real protocol: powers sent again in time, crossed encoders found, the fix made',async t=>{
  const {startUdpRobot}=require('./fixtures/robocol-loopback.cjs'),L=require('../src/robot-link.cjs'),{startDebugServer}=require('../tools/ftc-sim.cjs'),RC=require('../ui/ftc/robot-config.js');
  const address='127.0.0.13';let robot;try{robot=await startUdpRobot({address,isolateStation:true});}catch(e){t.skip('loopback unavailable: '+e.message);return;}t.after(()=>robot.close());
  robot.sim.opModes=[...robot.sim.opModes,{flavor:'TELEOP',group:'Torque',name:'TorqueDebug-18.30-12-12-26',source:'ONBOTJAVA'}];
  const f=R.feedback(lunala());
  const debug=await startDebugServer({address:robot.tcpAddress,sim:robot.sim,xml:LUNALA_XML,port:20897,swerve:{modules:f.modules,cross:[['front','backRight']],seed:5}});t.after(()=>debug.close());
  // The link the run drives on a robot: what liveDebug gives it (send, values, listen, latest).
  let manifest=null,frames=0,values={},frame=null;const taps=new Set();
  const d=L.runDebug(address,{onManifest:x=>{manifest=x;},onFrame:fr=>{frames++;frame=fr;const v={};manifest?.analog?.forEach((a,i)=>{v['a:'+a.n]=fr.a?.[i];});values=v;for(const fn of taps)fn(fr,v);},connect:{host:robot.tcpAddress,port:20897}});
  const link={send:line=>d.send(line),values:()=>values,latest:()=>({frame}),listen:fn=>{taps.add(fn);return ()=>taps.delete(fn);}};
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  try{for(const end=Date.now()+10000;Date.now()<end&&!(manifest&&frames>2);)await sleep(50);assert.ok(frames>2,'readings');
    const got=await R.measurePairing(link,f.modules,P,{config:LUNALA_XML,rawPorts:false});
    assert.equal(got.pairs.front.encoder,'rightPodE');assert.equal(got.pairs.backRight.encoder,'frontPodE');assert.equal(got.pairs.backLeft.encoder,'leftPodE');
    assert.deepEqual(got.result.problems.map(p=>p.kind),['swapped']);
    // Every power the pulses sent was sent again within the watchdog's 300 ms, and the run ended on X.
    await sleep(300);const sent=debug.commands.filter(l=>l!=='P');assert.equal(sent.at(-1),'X');assert.ok(sent.filter(l=>/^C\tfrontPodS\t0\.25/.test(l)).length>=4,'a pulse’s power is sent again while it lasts');
    const xml=P.fixedConfig(LUNALA_XML,P.fixes(f.modules,got.result,LUNALA_XML));
    assert.deepEqual(RC.parse(xml).devices.filter(x=>x.kind==='analog').map(x=>[x.name,x.port]),[['rightPodE',0],['frontPodE',1],['leftPodE',2]]);}
  finally{d.stop();await d.ended.catch(()=>{});}});

test('a differential module’s motor powers: steering share and drive share, scaled down together (contract 9)',()=>{
  assert.deepEqual(R.diffPowers({diffSteer:1,diffDrive:1},.2,0),[.2,.2],'steering alone: both motors the same way');
  assert.deepEqual(R.diffPowers({diffSteer:1,diffDrive:1},0,.3),[.3,-.3],'driving alone: the motors opposite ways');
  assert.deepEqual(R.diffPowers({diffSteer:-1,diffDrive:1},.2,.3).map(x=>+x.toFixed(3)),[.1,-.5],'diffSteer turns the steering share round');
  assert.deepEqual(R.diffPowers({diffSteer:1,diffDrive:-1},.2,.3).map(x=>+x.toFixed(3)),[-.1,.5],'diffDrive turns the drive share round');
  const [a,b]=R.diffPowers({},.3,.9);assert.equal(+b.toFixed(3),-.6/1.2);assert.equal(+a.toFixed(3),1,'neither motor over 1, and their ratio kept');
  assert.deepEqual(R.diffPowers(undefined,.1,0),[.1,.1],'no record yet: +1 both ways');});

test('back to straight after the quarter turn: the power turns a differential module back, whichever way it was sent and its reading runs',()=>{
  // c: which way the module's reading goes for positive power on both motors (the robot's own wiring and gearing). The quarter
  // turn sent power of sign way (its diffSteer then, -1 once a student has marked it as turning right) and saw moved = way·c.
  for(const c of [1,-1])for(const way of [1,-1])for(const left of [.8,-.8]){const p=R.backPower(left,{encoder:true,moved:way*c,way});
    assert.equal(Math.sign(p*c),Math.sign(left),`reading ${c}, sent ${way}, still to go ${left}: power ${p} turns it the wrong way`);assert.equal(Math.abs(p),.15);}
  // Without an encoder: the common count follows the motors' own power, whatever the steering sign.
  for(const way of [1,-1])for(const left of [40,-40])assert.equal(Math.sign(R.backPower(left,{way})),Math.sign(left));
  assert.equal(R.backPower(0,{encoder:true,moved:1,way:-1}),0,'nothing left to go: no power');
  // The run turns each module back with the sign it sent it round with, which it keeps from the quarter turn.
  const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'../ui/swerve-chassis-run.js'),'utf8');
  assert.match(src,/run\.diffWay=Object\.fromEntries\(diffs\.map\(m=>\[m\.key,\(rec\(\)\.pods\?\.\[m\.key\]\?\.diffSteer===-1\?-1:1\)\*Math\.sign\(deg\|\|1\)\]\)\)/);
  assert.match(src,/backPower\(left,\{encoder:enc,moved:run\.diffSign\?\.\[m\.key\]\|\|1,way:run\.diffWay\?\.\[m\.key\]\|\|1\}\)/);
});

test('ticksPerDeg and tickSign from pulses of common power, a full turn by hand, and the angle from the counts',()=>{
  assert.deepEqual(R.diffTicks([{deg:20,ticks:200},{deg:-21,ticks:-205},{deg:19,ticks:192}]),{ticksPerDeg:9.956,tickSign:1,spread:1.04});
  assert.equal(R.diffTicks([{deg:20,ticks:-200},{deg:-20,ticks:200}]).tickSign,-1,'counts falling as it turns left');
  assert.equal(R.diffTicks([{deg:20,ticks:200},{deg:-20,ticks:-200},{deg:1,ticks:-50}]).ticksPerDeg,10,'a pulse that hardly turned it says nothing');
  assert.equal(R.diffTicks([{deg:20,ticks:200},{deg:-20,ticks:210}]),null,'pulses that disagree on the way round');
  assert.equal(R.diffTicks([{deg:20,ticks:200}]),null,'one pulse is not enough');
  assert.deepEqual(R.handTicks(1000,4600),{ticksPerDeg:10,tickSign:1});assert.deepEqual(R.handTicks(0,-1800),{ticksPerDeg:5,tickSign:-1});assert.equal(R.handTicks(0,12),null,'it hardly counted');
  assert.equal(R.diffAngle(1450,1000,{ticksPerDeg:10,tickSign:1}),45);assert.equal(R.diffAngle(1450,1000,{ticksPerDeg:5,tickSign:-1}),-90);
  assert.equal(R.commonOf({drive:{name:'a'},second:{name:'b'}},{'m:a:pos':300,'m:b:pos':100}),200);});

test('Torque’s own steering loop for a differential module: proportional with the starting power, nothing inside the tolerance, capped',()=>{
  const g={kP:.005,kS:.06,maxPower:.3,tolDeg:2};
  assert.equal(R.diffShare(1.5,g),0);assert.equal(R.diffShare(-2,g),0);assert.equal(+R.diffShare(10,g).toFixed(3),.11);assert.equal(+R.diffShare(-10,g).toFixed(3),-.11);
  assert.equal(R.diffShare(200,g),.3);assert.equal(R.diffShare(-200,g),-.3);assert.equal(R.diffShare(NaN,g),0);
  assert.ok(R.DIFF_GENTLE.maxPower<=.2,'untuned modules steer gently');assert.ok(R.DIFF_MAX<=.3);});

test('choosing the differential gains: settled is kept; bouncing, slow and stalled each change the right number',()=>{
  const g={kP:.006,kS:.07,maxPower:.3,tolDeg:2},ok={overshoot:1.2,crossings:1,settle:.6,held:.5},bounce={overshoot:12,crossings:4,settle:null,held:0},slow={overshoot:0,crossings:0,settle:2.2,held:.4},stall={overshoot:0,crossings:0,settle:null,held:0};
  assert.deepEqual(R.diffVerdict([ok,ok,ok,ok],g),{verdict:'ok',next:null});
  const b=R.diffVerdict([ok,bounce],g);assert.equal(b.verdict,'bounce');assert.ok(b.next.kP<g.kP&&b.next.kS===g.kS);
  const s=R.diffVerdict([ok,slow],g);assert.equal(s.verdict,'slow');assert.ok(s.next.kP>g.kP);
  const t=R.diffVerdict([stall,ok],g);assert.equal(t.verdict,'stall');assert.ok(t.next.kS>g.kS&&t.next.kS<=.25);
  assert.equal(R.diffVerdict([],g).verdict,'stall');});
test('the search for the power that starts a pod: turned only on the second try at the most power, never, and Stop during a try',async()=>{
  const K=require('../ui/sim-chassis-cal.js'),top=K.STARTS.at(-1);
  const pod=async(turns,alive=()=>true)=>{const tried=[];const got=await K.startSearch(async u=>{tried.push(u);return {t:turns(u,tried)?1:0};},.5,()=>alive(tried));return {got,tried};};
  const late=await pod((u,tried)=>u===top&&tried.filter(x=>x===top).length===2);assert.deepEqual(late.got,{u:top,dir:1});assert.deepEqual(late.tried.slice(-2),[top,top]);assert.equal(late.tried.length,K.STARTS.length+1,'under 100% there is no once more');
  const never=await pod(()=>false);assert.deepEqual(never.got,{u:0,dir:0});assert.equal(never.tried.filter(x=>x===top).length,2);
  const stop=await pod(()=>false,tried=>tried.length<3);assert.equal(stop.got,null);assert.equal(stop.tried.length,3,'nothing after Stop');
  const mods=[{key:'a'},{key:'b'}],run=async(turns,stopped=()=>false)=>{const tried=[];const left=await R.diffStarts(mods,async(still,u)=>{tried.push([u,still.map(m=>m.key).join('')]);return still.filter(m=>turns(m.key,u,tried));},()=>stopped(tried));return {left:left.map(m=>m.key),tried};};
  const second=await run((k,u,tried)=>u===R.DIFF_MAX&&tried.filter(x=>x[0]===u).length===2);assert.deepEqual(second.left,[]);assert.deepEqual(second.tried.slice(-2),[[R.DIFF_MAX,'ab'],[R.DIFF_MAX,'ab']]);
  const stuck=await run(k=>k==='a');assert.deepEqual(stuck.left,['b']);assert.deepEqual(stuck.tried.slice(-2),[[R.DIFF_MAX,'b'],[R.DIFF_MAX,'b']]);
  const halted=await run(()=>false,tried=>tried.length>=2);assert.equal(halted.tried.length,2,'nothing after Stop');});

test('opened on the simulated robot, the page asks for Torque Debug once the real one connects, and lets go when it closes',()=>{
  const box={dataset:{},innerHTML:'',addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]},asked=[];let sim=true;
  // As a page loads it, without module.
  const page={DeckSimConfig:C,DeckHardware:H,DeckWiring,DeckChassisCal,DeckSwervePairing:P,DeckSwerveChecks:require('../ui/swerve-checks.js'),DeckSwerveMeasure:require('../ui/swerve-measure.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js')};new Function('globalThis','module','document','setInterval','clearInterval',fs.readFileSync(require.resolve('../ui/swerve-chassis-run.js'),'utf8'))(page,undefined,{activeElement:null},()=>0,()=>{});
  const run=page.DeckSwerveRun.create({box,host:{project:lunala,sim:()=>sim,debug:()=>null,needDebug:on=>asked.push(on)}});
  run.shown(true);assert.equal(asked.at(-1),false);sim=false;run.paint();assert.equal(asked.at(-1),true);run.shown(false);assert.equal(asked.at(-1),false);});

test('pairing wakes servos that sleep for 0.7 s after their signal starts, as the real ones do',async()=>{const cross=[['front','backLeft']];
  const {got}=await pairSim({wake:.7,cross,sense:{front:-1,backLeft:-1,backRight:-1}});
  assert.deepEqual(Object.fromEntries(Object.entries(got.pairs).map(([k,v])=>[k,[v.encoder,v.g]])),{front:['leftPodE',-1],backLeft:['frontPodE',-1],backRight:['rightPodE',-1]});
  // The simulation really sleeps: the same pulses with no waking miss the encoders.
  const f=R.feedback(lunala()),pods=P.simPods(f.modules,{wake:.7}),pulses=P.plan(f.modules).filter(p=>p.phase==='out'),asleep=P.analyze(f.modules,pulses,P.runPlan(pods,pulses));
  assert.ok(Object.values(asleep.pairs).every(p=>!p.encoder));});

test('which way a servo moves its encoder comes from the pulse that moved it, not from a slept-through one’s noise',()=>{const f=R.feedback(lunala()),front=[f.modules[0]],pulses=P.plan(front),k='a:frontPodE';
  const got=R.withSigns({pairs:{front:{encoder:'frontPodE',moved:90,sure:true}}},pulses,[{before:{[k]:1},after:{[k]:1.004},reach:{[k]:.004}},{before:{[k]:1},after:{[k]:1.8},reach:{[k]:.8}}],front);
  assert.equal(got.front.g,-1);});

test('straight is read from settled wheels, and never from an encoder with no power',()=>{const encs=[{name:'a',voltage:3.3},{name:'b',voltage:3.3},{name:'c',voltage:3.3},{name:'d',voltage:3.3}];
  const frames=[0,1,2,3].map(i=>({'a:a':i%2?.004:3.298,'a:b':.0005,'a:c':1+i*.1,'a:d':1.5}));const got=R.straightZeros(encs,frames);
  assert.ok(Math.abs(got.zero.a-.001)<.001,'across 0 V');assert.deepEqual(got.dead,['b']);assert.deepEqual(got.moving,['c']);assert.equal(got.zero.d,1.5);assert.ok(!('b' in got.zero)&&!('c' in got.zero));});

test('a whole run on a robot whose readings come late never says a motor that turned did not, and still finds one that did not',{timeout:20000},async()=>{
  // The robot is the simulated pods behind Torque Debug's lines, on a clock of its own; the page gets every reading `lag` ms late.
  const go=async(lag,dead='')=>{let T=0,real;const past=[],project=lunala();
    const later=(fn,ms=0)=>{for(let k=0;k<Math.max(1,Math.round(ms/20));k++){T+=20;if(real){real.step(.02);past.push([T,real.values()]);if(past.length>100)past.shift();}}setImmediate(fn);};
    const page={DeckSimConfig:C,DeckHardware:H,DeckWiring,DeckChassisCal,DeckSwervePairing:P,DeckSwerveChecks:require('../ui/swerve-checks.js'),DeckSwerveMeasure:require('../ui/swerve-measure.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js')};
    new Function('globalThis','module','document','setInterval','clearInterval','setTimeout','performance',fs.readFileSync(require.resolve('../ui/swerve-chassis-run.js'),'utf8'))(page,undefined,{activeElement:null},()=>0,()=>{},later,{now:()=>T});
    const f=R.feedback(project);real=R.simLink(P.simPods(f.modules,{sense:SENSE,wake:.7}),f,{auto:false});
    const values=()=>{const v={...(past.findLast(([t])=>t<=T-lag)?.[1]||real.values())};if(dead)v[`m:${dead}:pos`]=0;return v;},link={...real,values,latest:()=>({values:values()}),listen:fn=>real.listen(x=>fn(x,values()))};
    const box={dataset:{},innerHTML:'',addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]};
    const run=page.DeckSwerveRun.create({box,host:{project:()=>project,sim:()=>false,debug:()=>link,save(){},setWheel(){},tune:async keys=>Object.fromEntries(keys.map(k=>[k,{ok:true,text:''}]))}});
    let done=false;run.start().then(()=>{done=true;});while(!done){await new Promise(setImmediate);if(run.state().asking)run.respond('yes');}
    return run.state().states;};
  for(const lag of [0,300,500])for(const [id,x] of Object.entries(await go(lag)))assert.equal(x.state,'done',`${lag} ms late, ${id}: ${x.text}`);
  const dead=R.feedback(lunala()).modules[1];for(const lag of [0,500])assert.match((await go(lag,dead.drive.name)).together.text,new RegExp(`the motor of ${dead.name} counted no turn`,'i'));});

// A run on the simulated robot, on a page whose timers come late. Its clock is the robot's own, so it only takes longer.
const slowPage=require('./fixtures/slow-page.cjs'),LATE=5;
const simRun=(project,late)=>{const page=slowPage({late}),globals={DeckSimConfig:C,DeckHardware:H,DeckWiring,DeckChassisCal,DeckSwervePairing:P,DeckSwerveChecks:require('../ui/swerve-checks.js'),DeckSwerveMeasure:require('../ui/swerve-measure.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js')},box={dataset:{},innerHTML:'',addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]};
  page.load('swerve-chassis-run.js',globals,{activeElement:null});let sim=true;
  const run=globals.DeckSwerveRun.create({box,host:{project:()=>project,sim:()=>sim,debug:()=>null,save(){},tune:async()=>({})}});
  return {page,run,real:()=>{sim=false;},async go(){let done=false;run.start().then(()=>{done=true;});const ms=await page.until(()=>{if(run.state().asking)run.respond(run.state().asking.kind==='mark'?[]:true);return done;});return {ms,states:run.state().states,chassis:project.calibration.chassis};}};};
const diffSwerve=enc=>{const r=C.robot({drivetrain:'diffSwerve',hubs:{expansion:true}},'ftc');if(enc)r.wiring={...r.wiring,sensors:['frontLeft','frontRight','backLeft','backRight'].map((k,i)=>({id:'e'+i,model:'rev-through-bore-abs',for:'robot.'+k,use:'position',hub:'control',port:i,name:k+'Enc'}))};return {controller:'ftc',robot:r,calibration:{}};};
for(const key of ['coaxSwerve2','kiwiSwerve','coaxSwerve'])
test(key+' simulated stand checks with the measured steering controller',async()=>{
  const p={controller:'ftc',robot:C.robot({drivetrain:key},'ftc'),calibration:{}};
  p.robot.wiring=DeckWiring.setSwerveFeedback(p,{on:true});
  const {states}=await simRun(p,1).go();
  allDone(states);
  assert.equal(states.speed.state,'done');
});

test('a whole simulated run on a slow computer passes every step and saves the same numbers, only later',{timeout:60000},async()=>{
  for(const [name,make] of [['Lunala',lunala],['differential',()=>diffSwerve(false)],['differential with encoders',()=>diffSwerve(true)]]){
    const [on,slow]=[await simRun(make(),1).go(),await simRun(make(),LATE).go()],kept=x=>JSON.parse(JSON.stringify(x.chassis,(k,v)=>k==='at'?undefined:v));
    if(process.env.SHOW)console.log(name,on.ms/1000,slow.ms/1000);
    for(const got of [on,slow])for(const [id,x] of Object.entries(got.states))assert.ok(['done','skipped'].includes(x.state),`${name}, ${id}: ${x.text}`);
    assert.deepEqual(kept(slow).pods,kept(on).pods,name);}
});
test('Stop, the robot’s connection and leaving for another robot each end a simulated run, whatever wait it is in',{timeout:60000},async()=>{
  const TOP={stop:r=>r.run.stop(),connected:r=>r.real(),reset:r=>r.run.reset()};
  for(const [name,end] of Object.entries(TOP))for(const at of [300,4000,9000,16000]){const r=simRun(lunala(),LATE);let done=false;r.run.start().then(()=>{done=true;});
    const answer=()=>{if(r.run.state().asking)r.run.respond(true);return done;};await r.page.until(()=>answer()||r.page.now()>=at);assert.equal(done,false);
    const t=r.page.now();end(r);await r.page.until(()=>done,t+8000);assert.equal(r.run.state().running,false,name);assert.ok(Object.values(r.run.state().states).every(x=>x.state!=='now'),name);}
});

// A run on a robot: the simulated pods behind Torque Debug's lines, on the page's own clock. h is what the page has: the open project, the
// simulated robot's calibration, whether no robot is connected (sim), whether Torque Debug answers (on), which robot it is (target) and a cut motor.
const TU=require('../ui/sim-tune.js'),copy=x=>JSON.parse(JSON.stringify(x)),yes=a=>a.kind==='mark'?[]:true;
const hostRun=(project,{pods={},load,tune=async keys=>Object.fromEntries(keys.map(k=>[k,{ok:true,text:''}])),sim=false}={})=>{const page=slowPage(),f=R.feedback(project),sent=[],asked=[],shows=[],h={project,sample:{},sim,on:true,target:'A',cut:'',tuneStops:0};
  const plant=P.simPods(f.modules,{sense:Object.fromEntries(f.modules.map(m=>[m.key,1])),wake:.7,...pods});
  if(load){
    const original=plant.send;
    plant.send=line=>{
      const [cmd,name,power]=line.split('\t');
      if(cmd!=='C')return original(line);
      const key=f.modules.find(m=>m.steer.name===name).key;
      return original([cmd,name,load(key,+power,plant.angles()[key])].join('\t'));
    };
  }
  const robot=R.simLink(plant,f,{auto:false});page.setInterval(()=>robot.step(.02),20);
  const el=()=>({dataset:{},innerHTML:'',addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[]}),box=el(),dialog={...el(),open:false,showModal(){this.open=true;},close(){this.open=false;}},preview={...el(),set innerHTML(x){shows.push(x);},get innerHTML(){return shows.at(-1)||'';}};
  const debug={...robot,send:l=>{sent.push(l);return robot.send(l);},running:()=>h.on,cutSince:(t,names)=>names.includes(h.cut)?`“${h.cut}” drew too much current.`:''};
  const globals={DeckSimConfig:C,DeckHardware:H,DeckWiring,DeckChassisCal,DeckSwervePairing:P,DeckSwerveChecks:require('../ui/swerve-checks.js'),DeckSwerveMeasure:require('../ui/swerve-measure.js'),DeckChassisTeleop:require('../ui/sim-chassis-teleop.js')};page.load('swerve-chassis-run.js',globals,{activeElement:null});
  Object.assign(globals,{DeckLinks:require('../ui/sim-links.js'),DeckRobotHardwareTests:require('../ui/robot-hardware-tests.js'),
    DeckImuDriveCal:require('../ui/imu-drive-cal.js'),DeckChassisTune:require('../ui/chassis-tune.js')});
  h.debug=debug;
  const save=()=>{if(!h.sim)h.project.calibration=TU.sanitize(h.project.calibration);};
  const run=globals.DeckSwerveRun.create({box,preview,dialog,host:{project:()=>h.sim?{...h.project,calibration:h.sample}:h.project,realProject:()=>h.project,sim:()=>h.sim,target:()=>h.target,debug:()=>debug,save,tune,stopTune(){h.tuneStops++;},config:()=>({name:'Lunala',xml:LUNALA_XML,names:['Lunala']}),blocked:()=>h.blocked||'',
    // As wheelChecked in ui/simulation.js: a new record for the wheel, and the moves to check again.
    setWheel(key,{reversed,enc}){const p=h.project;p.robot.devices={...p.robot.devices,[key]:{...p.robot.devices?.[key],reversed}};const ch=p.calibration.chassis;ch.pods={...ch.pods,[key]:{...ch.pods?.[key],drive:true,...(enc?{enc}:{})}};delete ch.moves;save();}}});
  run.shown(true);let done=true;
  const me={page,run,h,sent,asked,shows,box,dialog,robot,chassis:()=>(h.sim?h.sample:h.project.calibration).chassis,start(only){done=false;run.start(only).then(()=>{done=true;});},
    // Answers the questions until the run ends, or until one with this id.
    async to(id,answer=yes){await page.until(()=>{const a=run.state().asking;if(a?.id===id&&id)return true;if(a){asked.push(a.id);run.respond(answer(a));}return done;},page.now()+900000);return run.state().states;},
    async go(only,answer){me.start(only);return me.to('',answer);},ends:(ms=1000)=>page.until(()=>done,page.now()+ms),pass:async ms=>{const t=page.now()+ms;await page.until(()=>page.now()>=t,t+100);}};
  return me;};
const moving=lines=>lines.filter(l=>/^Q\t/.test(l)||/^[MC]\t/.test(l)&&+l.split('\t')[2]!==0);
const allDone=(states,name='')=>{for(const [id,x] of Object.entries(states))assert.ok(['done','skipped'].includes(x.state),`${name} ${id}: ${x.state} ${x.text}`);};
const servoLunala=()=>{const p=lunala();p.robot.wiring.sensors=[];for(const k of ['steerFront','steerBackLeft','steerBackRight'])p.robot.wiring.devices['robot.'+k].model='axon-max';return p;};

test('a robot lost while a question waits ends the run, and nothing moves after it comes back',async()=>{const r=hostRun(lunala());r.start();await r.to('look');
  r.h.on=false;await r.ends();assert.equal(r.run.state().running,false);assert.equal(r.run.state().asking,null);assert.match(r.run.state().states.wheels.text,/stopped sending readings/);assert.ok(r.h.tuneStops>0);
  const n=r.sent.length;r.h.on=true;r.run.respond(true);await r.pass(5000);assert.deepEqual(moving(r.sent.slice(n)),[]);});

test('another robot opened during a run ends it and gets nothing of it',async()=>{const r=hostRun(lunala()),a=r.h.project,b={...lunala(),setupId:'b'},was=copy(b.robot.devices);r.start();await r.to('look');
  r.h.project=b;r.h.target='B';const n=r.sent.length;r.run.respond(false);await r.ends();assert.equal(r.run.state().running,false);assert.deepEqual(moving(r.sent.slice(n)),[]);
  assert.deepEqual(b.robot.devices,was);assert.deepEqual(b.calibration.chassis?.pods??{},{});assert.equal(b.calibration.chassis?.swerveRun,undefined);assert.equal(a.calibration.chassis.swerveRun.rows.straight.state,'done');
  assert.match(r.box.innerHTML,/The robot changed or reconnected during the run, so Torque stopped it\./);});

test('the same robot connected anew, or unplugged, ends the run and keeps what it had measured',async()=>{for(const end of [h=>{h.target='A again';},h=>{h.sim=true;h.on=false;h.target='none';}]){const r=hostRun(lunala());r.h.project.setupId='lunala';r.start();await r.to('look');
  end(r.h);r.run.respond(true);await r.ends();const rows=r.h.project.calibration.chassis.swerveRun.rows;assert.equal(rows.pair.state,'done');assert.equal(rows.wheels.state,'stopped');assert.equal(r.h.project.calibration.chassis.swerveRun.sim,false);assert.equal(r.h.sample.chassis?.swerveRun,undefined);assert.match(r.box.innerHTML,/data-swr-said/);}});

test('a robot that is no swerve opened during a simulated run ends it, whatever it waits for',async()=>{for(const id of ['straight','look']){const r=hostRun(lunala(),{sim:true});r.start();await r.to(id);
  r.h.project={setupId:'b',controller:'ftc',robot:C.robot({drivetrain:'mecanum'},'ftc'),calibration:{}};r.h.sample={};r.h.target='B';await r.ends();assert.equal(r.run.state().running,false,id);assert.equal(r.h.sample.chassis?.swerveRun,undefined);}});

test('Setup changed during a run on a robot keeps the rest of what the run measures',async()=>{const r=hostRun(lunala());r.start();await r.to('look');r.h.project=copy(r.h.project);allDone(await r.to());
  const ch=r.chassis();for(const id of ['straight','pair','tune','wheels','together'])assert.equal(ch.swerveRun.rows[id]?.state,'done',id);assert.ok(ch.moves.right);});

test('every move checked together is kept, on each kind of swerve',{timeout:60000},async()=>{for(const [name,p] of [['measured',lunala()],['position servos',servoLunala()],['differential',diffSwerve(true)]]){const r=hostRun(p);allDone(await r.go(),name);
  assert.deepEqual(r.chassis().moves,{forward:true,back:true,left:true,right:true},name);}});

test('the look at the wheels sets a module’s checked turns on the record that is kept, and takes them back when it was wrong',async()=>{const r=hostRun(lunala());r.start();await r.to('look');
  Object.assign(r.chassis().pods.front??={},{left:true,right:true});r.run.respond(false);await r.to('directions');r.run.respond(['front']);await r.to('look');
  const was=r.chassis().pods.front;assert.equal(was.sense,-1);assert.deepEqual([was.left,was.right],[undefined,undefined]);
  r.run.respond(false);await r.to('directions');r.run.respond(['front']);await r.to('look');allDone(await r.to());const now=r.chassis().pods;for(const k of ['front','backLeft','backRight'])assert.deepEqual([now[k].left,now[k].right],[true,true],k);});

test('a steering motor the hub cut fails the step it happened in, and is let run again',async()=>{const p=lunala();for(const k of ['steerFront','steerBackLeft','steerBackRight'])p.robot.wiring.devices['robot.'+k].model='gobilda-5201';
  assert.equal(R.feedback(p).modules[0].steer.kind,'dcmotor');const r=hostRun(p);r.start();await r.to('directions');r.h.cut='frontPodS';await r.pass(300);const n=r.sent.length;r.h.cut='';const st=await r.to();
  assert.equal(st.directions.state,'failed');assert.match(st.directions.text,/“frontPodS” drew too much current/);assert.ok(r.sent.slice(0,n).includes('M\tfrontPodS\t0'));});

test('a differential module too slow for its quarter turn still teaches which way its encoder counts, and turns back',async()=>{const p=diffSwerve(true),keys=R.feedback(p).modules.map(m=>m.key),r=hostRun(p,{pods:{sense:Object.fromEntries(keys.map(k=>[k,-1])),motorTop:300}});
  r.start();await r.to('straight');const at=r.robot.angles();r.run.respond(true);await r.to('wheels');const back=r.robot.angles();allDone(await r.to());
  for(const k of keys){assert.equal(r.chassis().pods[k].sense,-1,k);assert.ok(Math.abs(back[k]-at[k])<15,`${k} is back at straight: ${(back[k]-at[k]).toFixed(1)}°`);}});

test('a tune made while the servo turned the other way is dropped when its encoder is found again',async()=>{const p=lunala();p.calibration={chassis:{pods:{front:{pid:{g:-1}},backLeft:{pid:{g:1}}}}};
  const r=hostRun(p,{tune:async keys=>Object.fromEntries(keys.map(k=>[k,{ok:false,text:'It did not settle.'}]))}),st=await r.go();assert.equal(st.wheels.state,'blocked',st.wheels.text);assert.equal(r.chassis().pods.front.pid,undefined);assert.deepEqual(r.chassis().pods.backLeft.pid,{g:1});
  r.chassis().pods.front.pid={g:-1};r.chassis().swerveRun.rows.tune={state:'done'};const again=await r.go('pair');assert.equal(again.pair.state,'done');assert.equal(again.tune,undefined,'not tuned any more');});

test('Run again on a step of a differential swerve without encoders asks for straight first, and passes',{timeout:60000},async()=>{const r=hostRun(diffSwerve(false),{sim:true});allDone(await r.go());
  for(const id of ['directions','together']){r.asked.length=0;allDone(await r.go(id),id);assert.equal(r.asked[0],'straight');}
  r.asked.length=0;await r.go('wheels');assert.ok(!r.asked.includes('straight'));});

test('a problem with the configuration is told after Find each module’s encoder alone, and on coming back to the page',async()=>{const cross={pods:{cross:[['front','backRight']]}};
  const one=hostRun(lunala(),cross);await one.go('pair');assert.match(one.run.state().popup?.problems[0]||'',/front and back right modules are swapped/);assert.ok(one.dialog.open);
  const away=hostRun(lunala(),cross);away.start();await away.to('look');away.run.shown(false);await away.to();assert.equal(away.dialog.open,false,'not over another page');away.run.shown(true);assert.ok(away.run.state().popup&&away.dialog.open);
  const other=hostRun(lunala(),cross);other.start();await other.to('look');other.run.shown(false);await other.to();other.h.target='B';other.run.shown(true);assert.equal(other.run.state().popup,null,'not on another robot');});

test('the configuration pop-up offers only what Torque can change',async()=>{const front={front:{hub:'expansion',port:1}};
  const none=hostRun(lunala(),{pods:{ports:front}});await none.go('pair');const said=none.run.state().popup.problems.join(' ');assert.match(said,/plugged into analog port 1 on the Expansion Hub 2/);assert.doesNotMatch(said,/Torque can/);assert.match(none.dialog.innerHTML,/Torque cannot fix these by itself/);
  const some=hostRun(lunala(),{pods:{cross:[['backLeft','backRight']]}});await some.go('pair');assert.match(some.run.state().popup.problems[0],/are swapped.*Torque can rename.*run this again\.$/,'the whole sentence, though a saved one is cut');assert.match(some.dialog.innerHTML,/Do you allow it to make its own/);});

test('Results call a differential module’s steering corrected only when it was',()=>{const f=R.feedback(diff(true)),said=pods=>R.resultLines(f,{pods},{directions:{state:'done'}}).join(' ');
  assert.match(said({frontLeft:{sense:-1,diffSteer:1}}),/Every module turns left when it is told to/);assert.match(said({frontLeft:{sense:1,diffSteer:-1}}),/other way round on front left/);});

test('the arrows on the simulated robot show the way each wheel rolls now, a motor Setup reverses too',async()=>{const p=lunala();assert.equal(p.robot.devices.backRight.reversed,true);const r=hostRun(p,{sim:true});allDone(await r.go());
  const ways=[];for(const svg of r.shows){const a=[...svg.matchAll(/d="M0 (-?)26[^"]*" class="swr-roll"/g)].map(m=>m[1]?'forward':'back');if(a.length===3&&ways.at(-1)!==a.join())ways.push(a.join());}
  const all=x=>[x,x,x].join();assert.deepEqual(ways,Array.from({length:5},()=>[all('forward'),all('back')]).flat(),'direction checks followed by three forward and reverse speed pairs');
  assert.equal(r.chassis().pods.backRight.enc,1,'a reversed motor still counts up with its own power');});

test('Run stand checks never starts over a check still on in Manual tuning, and can be pressed again once that is over',async()=>{
  const r=hostRun(lunala()),off=()=>[/ disabled[^>]*>Run stand checks</.test(r.box.innerHTML),/<button[^>]*data-swr-rerun="pair"[^>]* disabled/.test(r.box.innerHTML)];
  r.h.blocked='A check is on.';await r.pass(200);assert.deepEqual(off(),[true,true]);
  for(const only of [undefined,'pair']){r.start(only);await r.pass(200);assert.equal(r.run.state().running,false);assert.deepEqual(r.sent,[]);assert.match(r.box.innerHTML,/data-swr-said>A check is on\.</);}
  r.h.blocked='';await r.pass(200);assert.deepEqual(off(),[false,false]);allDone(await r.go());});
test('swerve requires a connection and waits for other checks',()=>{
  const page=fs.readFileSync(require.resolve('../ui/simulation.js'),'utf8'),code=/hasManual:\(\)=>swervePerStep\(\),blocked:(\(\)=>.*?)\}\}\):null;/.exec(page)[1];
  const held=(calLease,run,busy,sim,links=false)=>new Function('calLease','swerveRun','chassisCal','swerveSim','linksCal','return ('+code+')()')(calLease,{running:()=>run},{busy:()=>busy},()=>sim,{busy:()=>links});
  assert.match(held(()=>{},false,false,false),/^Another check is using the robot\./);assert.match(held(null,false,true,false),/Manual tuning → Chassis tuning/);assert.match(held(null,false,false,false,true),/^Another check is using the robot\./);
  assert.match(held(null,false,true,true),/Connect the robot/);
  for(const x of [[null,false,false,false],[null,true,true,false]])assert.equal(held(...x),'');});

test('the stand result gates floor motion, requires clearance, and never survives a pod count change',async()=>{
  const p=lunala(),r=hostRun(p);
  await r.go('floor');assert.equal(moving(r.sent).length,0);
  allDone(await r.go());
  const saved=r.chassis().swerveBalance;
  assert.ok(saved?.at&&saved.hardware);assert.equal(saved.kept,.45);
  const before=moving(r.sent).length;
  r.start('floor');await r.to('floor');assert.equal(r.run.state().asking?.id,'floor');
  r.run.respond(false);await r.ends();assert.equal(moving(r.sent).length,before);
  r.start('floor');await r.to('floor');r.run.shown(false);await r.ends();
  assert.equal(moving(r.sent).length,before,'leaving cancels pending floor motion');
  r.run.shown(true);r.start('floor');await r.to('floor');
  r.h.project.robot=C.robot({drivetrain:'coaxSwerve2'},'ftc');await r.ends();
  assert.equal(moving(r.sent).length,before);assert.deepEqual(r.run.state().states,{});
});

test('Run All waits on the stand and a rejected pod prevents further moves',async()=>{
  const r=hostRun(lunala());
  r.start('all');await r.to('stand');
  assert.equal(moving(r.sent).length,0);
  r.run.respond(false);await r.ends();
  assert.equal(moving(r.sent).length,0);
  assert.equal(r.chassis().swerveRun,undefined);
  r.start('all');await r.to('order');
  assert.equal(r.sent.at(-1),'X');
  const before=moving(r.sent).length;
  r.run.respond(false);const st=await r.to();
  assert.equal(st.order.state,'failed');
  for(const id of ['wheels','tune','together','speed','forward'])assert.equal(st[id].state,'blocked',id);
  assert.equal(moving(r.sent).length,before);
  assert.ok(!r.asked.includes('floor'));
});

test('a new straight reference requires another pod check before driving',async()=>{
  const r=hostRun(lunala());allDone(await r.go());
  const st=await r.go('straight');
  assert.equal(st.pair.state,'done');
  for(const id of ['order','wheels','together','speed'])assert.equal(st[id],undefined,id);
});

test('a live-style robot with no IMU cannot start a swerve floor move',async()=>{
  const r=hostRun(lunala());allDone(await r.go());r.sent.length=0;
  const st=await r.go('floor');
  assert.equal(st.still.state,'failed',JSON.stringify(st.still));assert.match(st.still.text,/IMU/);
  for(const id of ['forward','left','turn'])assert.equal(st[id].state,'blocked');
  assert.equal(moving(r.sent).length,0);
});

for(const key of ['coaxSwerve2','kiwiSwerve','coaxSwerve','diffSwerve2','diffSwerve3','diffSwerve'])
test(key+' floor session reads simulated Debug frames and retains its stand balance',async()=>{
  const p=key==='kiwiSwerve'?lunala():{controller:'ftc',robot:C.robot({drivetrain:key},'ftc'),sensors:{localization:'encoders'},calibration:{}};
  if(key!=='kiwiSwerve')p.robot.wiring=DeckWiring.setSwerveFeedback(p,{on:true});
  const start=Object.fromEntries(C.modulesOf(key).map(m=>[m.key,0])),r=hostRun(p,{pods:{start}});
  r.start('all');
  allDone(await r.to('floor'));
  assert.equal(r.run.state().asking?.id,'floor');
  assert.equal(r.asked[0],'stand');
  if(!key.startsWith('diff'))assert.deepEqual(r.asked,['stand','straight',...C.modulesOf(key).map(()=>'order'),'drives',...C.modulesOf(key).map(()=>'drivePod'),'look']);
  const fb=R.feedback(p),M=require('../ui/swerve-measure.js'),scale=1/DeckChassisCal.chassisOf(p,C).driveTicksPerIn;
  const saved=copy(r.chassis().swerveBalance),name=DeckChassisCal.chassisOf(p,C).imu;
  const manifest={i2c:[{n:name,k:'imu',h:173,b:0}]},debug=r.h.debug;
  let v0=debug.values(),yaw=3;
  debug.latest=()=>({manifest});
  debug.listen=fn=>r.robot.listen((f,v)=>{
    const angles=r.robot.angles();
    const ticks=Object.fromEntries(fb.modules.map(m=>[m.key,M.driveTicks(m,v,M.driveSign(m,r.chassis().pods[m.key],p.robot.devices?.[m.key]?.reversed),v0)]));
    v0=v;
    yaw+=M.estimate({modules:fb.modules,positions:C.moduleLayout(p.robot),centre:C.turnCentre(p.robot),angles,ticks,inPerTick:scale}).wheelTurn;
    fn({...f,on:[1]},{...v,['i:'+name+':yaw']:yaw,['i:'+name+':age']:0});
  });
  r.run.respond(true);
  const st=await r.to();
  for(const id of ['still','forward','left','turn'])assert.equal(st[id].state,'done',id+' '+JSON.stringify(st[id]));
  assert.equal(st.forward.readings[0].legs.length,2);
  assert.equal(st.turn.readings[0].legs.length,2);
  assert.deepEqual(r.chassis().swerveBalance,saved);
  const motion=r.chassis().swerveMotion;
  for(const id of ['forward','left','turn']){
    assert.equal(motion?.[id]?.power,.35,st[id].text);
    assert.equal(motion[id].power,st[id].kept);
  }
  const turn=copy(st.turn);
  const one=await r.go('left');assert.equal(one.left.state,'done');
  assert.deepEqual(one.turn,turn,'a sideways retry does not change the turn readings');
  assert.equal(r.sent.at(-1),'X');
});

test('straight reference uses matched Axon names and ignores unavailable starter names',()=>{
  const mods=['front','backLeft','backRight'].map(key=>({key,encoder:{name:key+'Position',voltage:3.3}}));
  const enc=R.steeringInputs(mods,{backLeft:{encoder:'leftPodE'},backRight:{encoder:'rightPodE'}});
  const got=R.straightZeros(enc,Array(12).fill({'a:frontPosition':1.1,'a:leftPodE':2.3,'a:rightPodE':.8}));
  assert.deepEqual(got.zero,{frontPosition:1.1,leftPodE:2.3,rightPodE:.8});
  assert.deepEqual(got.dead,[]);
});

test('Kiwi individual encoder pairing sends steering and stop only, even with sleeping sensors',async()=>{
  const r=hostRun(lunala(),{pods:{wake:.7}});
  const states=await r.go('pair');
  assert.equal(states.pair.state,'done');
  assert.deepEqual(new Set(r.sent.filter(l=>l.startsWith('C\t')).map(l=>l.split('\t')[1])),new Set(['frontPodS','leftPodS','rightPodS']));
  assert.ok(r.sent.every(l=>l==='X'||l.startsWith('C\t')));
  assert.equal(r.sent.at(-1),'X');
});

test('every Kiwi steering check precedes the first drive prompt, and declining it cannot pulse any wheel',async()=>{
  const r=hostRun(lunala());
  r.start('all');const st=await r.to('drives');
  assert.equal(r.run.state().asking.id,'drives');
  for(const id of ['straight','pair','order','tune','verify'])assert.equal(st[id].state,'done',id);
  assert.ok(r.sent.some(x=>x.startsWith('Q\t')));
  assert.equal(r.sent.at(-1),'X');
  r.run.respond(false);await r.ends();
  assert.equal(r.sent.some(x=>x.startsWith('M\t')),false);
  assert.equal(r.chassis().swerveRun.rows.wheels.state,'stopped');
});

test('no fresh feedback during steering accuracy prevents all drive checks',async()=>{
  const r=hostRun(lunala(),{tune:async keys=>{
    r.h.debug.listen=()=>()=>{};
    return Object.fromEntries(keys.map(k=>[k,{ok:true}]));
  }});
  const st=await r.go('all');
  assert.equal(st.verify.state,'failed');
  assert.equal(st.wheels.state,'blocked');
  assert.ok(!r.asked.includes('drives'));
  assert.ok(!r.sent.some(x=>x.startsWith('M\t')));
});

test('Run steering only uses a fixed servo-only list and cannot start on differential pods',async()=>{
  for(const key of ['coaxSwerve2','kiwiSwerve','coaxSwerve']){
    const p={controller:'ftc',robot:C.robot({drivetrain:key},'ftc'),calibration:{}};
    p.robot.wiring=DeckWiring.setSwerveFeedback(p,{on:true});
    const r=hostRun(p),st=await r.go('steering');
    assert.equal(st.verify.state,'done',st.verify.text);
    assert.equal(st.wheels,undefined);
    assert.ok(r.sent.every(line=>/^(C\t|Q\t|X$)/.test(line)));
    assert.equal(r.sent.at(-1),'X');
  }
  const d=hostRun(diffSwerve(true));
  await d.go('steering');
  assert.deepEqual(d.sent,[]);
});

test('Confirm pod positions wakes one servo at a time, crosses encoder zero and adapts to friction',async()=>{
  const r=hostRun(lunala(),{pods:{deadband:.14,top:540,offset:{front:.99},start:{front:0},sense:{front:-1,backLeft:1,backRight:-1}}});
  await r.go('straight');await r.go('pair');r.sent.length=0;
  const st=await r.go('order');
  assert.equal(st.order.state,'done',st.order.text);
  assert.equal(r.asked.filter(k=>k==='order').length,3);
  const loops=r.sent.filter(l=>l.startsWith('Q\t')).map(l=>l.split('\t'));
  assert.ok(loops.some(q=>Math.abs(+q[9])>.11));
  assert.ok(loops.every(q=>Math.abs(+q[9])+Math.abs(+q[5])*+q[12]/2<.251));
  assert.ok(r.sent.every(l=>/^(Q\t|C\t|X$)/.test(l)));
  assert.equal(r.sent.at(-1),'X');
});

test('Confirm pod positions never accepts a frozen, missing or unpowered encoder',async()=>{
  for(const mode of ['frozen','missing','unpowered','replay']){
    const r=hostRun(lunala());
    await r.go('straight');await r.go('pair');r.sent.length=0;
    const debug=r.h.debug;
    debug.listen=fn=>r.robot.listen((f,v)=>{
      if(mode==='frozen')return fn({t:1},v);
      if(mode==='missing')delete v['a:frontPodE'];
      if(mode==='unpowered')v['a:frontPodE']=0;
      if(mode==='replay'&&r.sent.some(l=>l.startsWith('Q\t')))return;
      fn(f,v);
    });
    const st=await r.go('order');
    assert.equal(st.order.state,'failed',mode);
    assert.match(st.order.text,/frontPodE/);
    assert.ok(!r.asked.includes('order'));
    assert.equal(r.sent.filter(l=>l.startsWith('Q\t')).length,mode==='replay'?1:0);
    assert.equal(r.sent.at(-1),'X');
  }
});

// Each servo on the same chassis has its own friction. One catches over part
// of its travel, and the stiffest one needs more power in one direction.
test('Confirm pod positions handles mixed friction and uneven resistance per pod',async()=>{
  for(const seed of [1,2,3,4,5]){
    const start={front:0,backLeft:0,backRight:0};
    const load=(key,p,a)=>{
      const friction=key==='front'?.02:key==='backLeft'?(p>0?.15:.13):Math.abs(a)<12?.16:.075;
      return Math.sign(p)*Math.max(0,Math.abs(p)-friction)/(1-friction);
    };
    const r=hostRun(lunala(),{pods:{seed,start,top:490,lag:.06,deadband:0,noise:.004},load});
    await r.go('straight');await r.go('pair');r.sent.length=0;
    const st=await r.go('order');
    assert.equal(st.order.state,'done','seed '+seed+' '+st.order.text);
    const levels=name=>r.sent.filter(x=>x.startsWith('Q\t'+name+'\t')).map(x=>Math.abs(+x.split('\t')[9]));
    assert.equal(Math.max(...levels('frontPodS')),.11);
    assert.ok(Math.max(...levels('leftPodS'))>.11);
    assert.ok(Math.max(...levels('rightPodS'))>.11);
    assert.ok(Object.values(r.robot.angles()).every(a=>Math.abs(a)<10));
    assert.ok(!r.sent.some(l=>l.startsWith('M\t')));
  }
});

test('a pod that jams after pairing gets no pass and no drive commands',async()=>{
  let jam=false;
  const r=hostRun(lunala(),{load:(key,p)=>jam&&key==='backLeft'?0:p});
  r.start('all');await r.to('order');
  jam=true;r.run.respond(true);
  const st=await r.to();
  assert.equal(st.order.state,'failed');
  assert.match(st.order.text,/Back left.*leftPodS.*leftPodE/);
  assert.equal(st.wheels.state,'blocked');
  assert.ok(!r.sent.some(l=>l.startsWith('M\t')));
  assert.equal(r.sent.at(-1),'X');
});
