'use strict';
// The swerve Chassis tuning run's pure parts (ui/swerve-chassis-run.js): which rows a swerve gets, what blocks a row, the
// stand-in pairing against the simulated pods (crossed encoders found and fixed), the simulated link's watchdog, the end
// pop-up's problems and name, and the Results lines.
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../ui/sim-config.js'),H=require('../ui/sim-hardware.js');Object.assign(globalThis,{DeckSimConfig:C,DeckHardware:H});
globalThis.DeckWiring=require('../ui/sim-wiring.js');globalThis.DeckChassisCal=require('../ui/sim-chassis-cal.js');
const R=require('../ui/swerve-chassis-run.js'),fx=require('./fixtures/lunala-kiwi-swerve.json');
const lunala=()=>({controller:'ftc',robot:JSON.parse(JSON.stringify(fx.robot)),sensors:{localization:'encoders'},calibration:{},mechanisms:{enabled:false}});
const diff=(enc)=>{const robot=C.robot({drivetrain:'diffSwerve'},'ftc');if(enc)robot.wiring={...robot.wiring,sensors:['frontLeft','frontRight','backLeft','backRight'].map((k,i)=>({id:'e'+i,model:'rev-through-bore-abs',for:'robot.'+k,use:'position',hub:'control',port:i,name:k+'Enc'}))};return {controller:'ftc',robot,sensors:{localization:'encoders'},calibration:{},mechanisms:{enabled:false}};};

test('Lunala: three coaxial modules, each with its servo and encoder',()=>{const f=R.feedback(lunala());
  assert.equal(f.family,'swerve');assert.equal(f.outputEncoder,true);
  assert.deepEqual(f.modules.map(m=>[m.key,m.drive.name,m.steer.name,m.steer.kind,m.encoder.name]),[['front','frontPod','frontPodS','crservo','frontPodE'],['backLeft','leftPod','leftPodS','crservo','leftPodE'],['backRight','rightPod','rightPodS','crservo','rightPodE']]);
  assert.equal(R.feedback({robot:{drivetrain:'mecanum'}}),null);});

test('rows: every swerve key gets its rows in order; a step that cannot apply says why',()=>{
  assert.deepEqual(R.rowsFor(R.feedback(lunala())).map(r=>r.id),['pair','straight','directions','tune','wheels','together','results']);
  assert.ok(R.rowsFor(R.feedback(lunala())).every(r=>!r.skip));
  const d=R.rowsFor(R.feedback(diff(false)));assert.deepEqual(d.map(r=>r.id),['straight','directions','tune','wheels','together','results']);
  assert.match(d.find(r=>r.id==='tune').skip,/differential modules is not automatic yet/);
  assert.equal(R.rowsFor(R.feedback(diff(true)))[0].id,'pair');
  for(const key of ['coaxSwerve','kiwiSwerve','coaxSwerve2','diffSwerve','diffSwerve3','diffSwerve2','swerve','swerve3','swerve2']){const p={controller:'ftc',robot:C.robot({drivetrain:key},'ftc'),sensors:{},calibration:{}};const rows=R.rowsFor(R.feedback(p));
    assert.ok(rows.length>=6,key);assert.equal(rows.at(-1).id,'results');assert.ok(['straight','pair'].includes(rows[0].id),key);}
  // Position servos (no encoder): nothing to pair, no loop to tune.
  const pos=lunala();pos.robot.wiring.sensors=[];for(const k of ['steerFront','steerBackLeft','steerBackRight'])pos.robot.wiring.devices['robot.'+k].model='axon-max';
  const f=R.feedback(pos);assert.equal(f.outputEncoder,false);const rows=R.rowsFor(f);assert.equal(rows[0].id,'straight');
  if(f.modules[0].steer.kind==='servo')assert.match(rows.find(r=>r.id==='tune').skip,/no steering loop/);});

test('blocked: a row waits for the rows it needs, and nothing steers when no encoder was found',()=>{
  assert.equal(R.blocked('straight',{},null),'');assert.match(R.blocked('directions',{straight:{state:'failed'}},null),/Point the wheels straight first/);
  assert.equal(R.blocked('directions',{straight:{state:'done'}},[{key:'a'}]),'');assert.match(R.blocked('directions',{straight:{state:'done'}},[]),/could not find any module’s encoder/);
  assert.match(R.blocked('together',{directions:{state:'done'},wheels:{state:'stopped'}},null),/Wheel directions first/);});

const fastSleep=link=>async ms=>{for(let t=0;t<ms;t+=20)link.step(.02);};
async function pairSim(opts){const f=R.feedback(lunala()),P=R.FALLBACK,sim=P.simPods(f.modules,opts),link=R.simLink(sim,f,{auto:false});
  const got=await R.measurePairing(link,f.modules,P,{sleep:fastSleep(link)});return {f,got,P};}

test('pairing against the simulated pods: correct wiring finds every encoder and no problem',async()=>{const {got}=await pairSim({});
  assert.deepEqual(Object.fromEntries(Object.entries(got.pairs).map(([k,v])=>[k,v.encoder])),{front:'frontPodE',backLeft:'leftPodE',backRight:'rightPodE'});
  assert.equal(got.result.problems.length,0);assert.ok(Object.values(got.pairs).every(p=>p.sure&&p.g===1));});

test('pairing finds crossed encoders, and the fix swaps their names in a new configuration',async()=>{const {f,got,P}=await pairSim({cross:[['front','backRight']],sense:{backLeft:-1}});
  assert.equal(got.pairs.front.encoder,'rightPodE');assert.equal(got.pairs.backRight.encoder,'frontPodE');assert.equal(got.pairs.backLeft.g,-1);
  assert.equal(got.result.problems.length,2);assert.match(got.result.problems[0].text,/front module turned the encoder the configuration calls rightPodE, not frontPodE/);
  const xml='<?xml version="1.0"?><Robot type="FirstInspires-FTC"><LynxModule name="Control Hub" port="173"><AnalogInput name="frontPodE" port="0" /><AnalogInput name="rightPodE" port="1" /><AnalogInput name="leftPodE" port="2" /><Motor name="frontPod" port="0" /></LynxModule></Robot>';
  const fixes=P.fixes(f.modules,{pairs:got.pairs},xml);assert.deepEqual(fixes.map(x=>[x.from,x.to]).sort(),[['frontPodE','rightPodE'],['rightPodE','frontPodE']]);
  const out=P.fixedConfig(xml,fixes);assert.match(out,/name="rightPodE" port="0"/);assert.match(out,/name="frontPodE" port="1"/);assert.match(out,/name="leftPodE" port="2"/);assert.match(out,/name="frontPod" port="0"/);
  const probs=R.configProblems(f,{problems:got.result.problems},[]);assert.equal(probs.length,2);});

test('the configuration name: robot type, Chassis and the date with dashes, made unique',()=>{const d=new Date(2026,11,12);
  assert.equal(R.FALLBACK.configName('swerve',d,[]),'Swerve Chassis 12-12-26');assert.equal(R.FALLBACK.configName('diffSwerve',d,['x']),'Differential Swerve Chassis 12-12-26');
  assert.equal(R.FALLBACK.configName('swerve',d,['Swerve Chassis 12-12-26']),'Swerve Chassis 12-12-26 2');assert.equal(R.DATE(new Date(2027,0,5)),'01-05-27');});

test('the simulated link lets a power go after 300 ms unless it is sent again, and X stops a held loop',()=>{const f=R.feedback(lunala()),sim=R.FALLBACK.simPods(f.modules,{start:{front:0,backLeft:0,backRight:0}}),link=R.simLink(sim,f,{auto:false});
  link.send('C\tfrontPodS\t0.3');for(let i=0;i<10;i++)link.step(.02);const a=sim.angles().front;assert.ok(a>10,'it turned');for(let i=0;i<30;i++)link.step(.02);const b=sim.angles().front;for(let i=0;i<30;i++)link.step(.02);assert.ok(Math.abs(sim.angles().front-b)<1,'stopped once the power lapsed');
  const v=link.values()['a:leftPodE'],target=((v+.825)%3.3);link.send(['Q','leftPodS','ana:leftPodE','pos',target.toFixed(4),'0.3','0','0.01','0','0.03','0','0.0083','3.3','0'].join('\t'));
  for(let i=0;i<100;i++)link.step(.02);assert.ok(Math.abs(sim.angles().backLeft-90)<4,'held a quarter turn left');link.send('X');const c=sim.angles().backLeft;for(let i=0;i<20;i++)link.step(.02);assert.ok(Math.abs(sim.angles().backLeft-c)<2);
  link.end();assert.equal(link.running(),false);});

test('configuration problems name what Setup expects that the hub does not have',()=>{const f=R.feedback(lunala()),read=[{name:'frontPod'},{name:'leftPod'},{name:'rightPod'},{name:'frontPodS'},{name:'leftPodS'},{name:'rightPodS'},{name:'frontPodE'},{name:'leftPodE'}];
  const p=R.configProblems(f,null,read);assert.equal(p.length,1);assert.equal(p[0].text,'Setup calls the back right module’s encoder rightPodE, but the robot’s configuration has nothing by that name.');
  assert.equal(R.configProblems(f,null,[]).length,0);});

test('Results say what was measured, and that the simulated robot’s readings are its own',()=>{const f=R.feedback(lunala());
  const rec={pairing:{pairs:{front:{encoder:'frontPodE'},backLeft:{encoder:'leftPodE'},backRight:{encoder:null}}},steer:{zero:{frontPodE:1,leftPodE:2}},pods:{front:{sense:-1},backRight:{flippedDrive:true}}};
  const lines=R.resultLines(f,rec,{pair:{state:'done'},directions:{state:'done'},wheels:{state:'done'}},{sim:true});
  assert.match(lines[0],/simulated robot/);assert.ok(lines.includes('Each module’s encoder: Front frontPodE, Back left leftPodE.'));assert.ok(lines.includes('No encoder moved with back right.'));
  assert.ok(lines.includes('Straight ahead is set for 2 of 3 modules.'));assert.ok(lines.some(l=>/other way round on front/.test(l)));assert.ok(lines.some(l=>/reversed on back right/.test(l)));});
