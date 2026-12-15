'use strict';
// Torque's own tool op modes: the Drive tab lists none of them, matched by exact name only (ui/ftc/torque-own.js), and the
// files earlier versions wrote are cleared from the robot by exact path and only while they carry Torque's marks
// (src/robot-link.cjs RETIRED_FILES, used by send() when Torque Debug goes on).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Own=require('../ui/ftc/torque-own.js'),L=require('../src/robot-link.cjs');

test('Drive hides exactly the tool op modes Torque ever put on a robot',()=>{
  for(const name of ['Torque_2026-12-01_Debug','Torque_2026-12-01_ServoTest','TorqueDebug','TorqueDebug-14.05-11-29-26','$Torque$Debug$14.05-11-29-26$','$Torque$Debug$','$Torque$ServoTest$','Deck Debug','TorqueServoTest','Torque IMU turn test','Torque IMU tuning','Torque IMU tuning (aggressive)'])
    assert.ok(Own.kind(name),`${name} is hidden`);
  assert.equal(Own.kind('TorqueDebug-14.05-11-29-26'),'debug');assert.equal(Own.kind('Torque_2026-12-01_Debug'),'debug');assert.equal(Own.kind('Torque_2026-12-01_ServoTest'),'servo');assert.equal(Own.kind('Torque IMU tuning (aggressive)'),'tune');assert.equal(Own.kind('Torque IMU turn test'),'turn');
  // The team's own exports, many in group "Torque" and named after Torque, always show; so do look-alikes of the tools.
  for(const name of ['Torque_TeleOp','Torque_2026-12-01_Debug2','Torque_2026-12-1_Debug','Torque_2026-12-01_Auto','My Torque_2026-12-01_Debug','Torque TeleOp','Torque Chassis','Planned route (Torque)','Planned route check (Torque)','BIOBUZZ red auto (Pedro)','TorqueDebugHelper','TorqueDebug copy','TorqueDebug-old','My TorqueDebug','Torque IMU tuning 2','torque imu turn test','TorqueServoTest2','$Torque$Other$','$Torque$Debug$x$','$Stop$Robot$','',undefined,null,42])
    assert.equal(Own.kind(name),'',`${String(name)} shows`);
  const list=[{name:'TorqueDebug-01.02-03-04-05',flavor:'TELEOP'},{name:'Torque TeleOp',flavor:'TELEOP'},{name:'Torque IMU tuning',flavor:'AUTONOMOUS'},{name:'Red auto (Torque)',flavor:'AUTONOMOUS'},null];
  assert.deepEqual(Own.listed(list).map(m=>m.name),['Torque TeleOp','Red auto (Torque)']);assert.deepEqual(Own.listed(undefined),[]);
});

// What each tool file looked like on a robot: the lines Torque wrote (checked against git's c18cef9, 48666a9, f74f6fe and 4678801).
const WROTE='// Written by Torque (Calibrate), 2026-11-01, from the "Robot" configuration.';
const OLD={
  'org/firstinspires/ftc/teamcode/DeckDebug.java':'package org.firstinspires.ftc.teamcode;\n\n@TeleOp(name = "Deck Debug", group = "Deck")\npublic class DeckDebug extends LinearOpMode {\n}\n',
  'org/firstinspires/ftc/teamcode/TorqueTurnTest.java':`import x;\n\n${WROTE}\n@Autonomous(name = "Torque IMU turn test", group = "Torque")\npublic class TorqueTurnTest extends LinearOpMode {\n}\n`,
  'TorqueTurnTune.java':`import x;\n\n${WROTE}\n@Autonomous(name = "Torque IMU tuning", group = "Torque")\npublic class TorqueTurnTune extends LinearOpMode {\n}\n`,
  'TorqueImuTune.java':`import x;\r\n\r\n${WROTE}\r\n@TeleOp(name = "Torque IMU tuning", group = "Torque")\r\npublic class TorqueImuTune extends LinearOpMode {\r\n}\r\n`,
  'TorqueImuTuneHard.java':`${WROTE}\n@TeleOp(name = "Torque IMU tuning (aggressive)", group = "Torque")\npublic class TorqueImuTuneHard extends LinearOpMode {\n}\n`,
  'TorqueTurnResult.java':'// Written on the robot by Torque IMU tuning. Torque reads it back: Calibrate, Mechanisms, IMU tuning.\npublic final class TorqueTurnResult {\n    public static final String JSON = "{}";\n}\n'};
// The team's own files with the same paths and names: each lacks one of Torque's marks.
const THEIRS={
  'org/firstinspires/ftc/teamcode/DeckDebug.java':'@TeleOp(name = "Deck Debug", group = "Team")\npublic class DeckDebug extends LinearOpMode {}\n',
  'org/firstinspires/ftc/teamcode/TorqueTurnTest.java':'@Autonomous(name = "Torque IMU turn test", group = "Torque")\npublic class TorqueTurnTest extends LinearOpMode {}\n',
  'TorqueTurnTune.java':`${WROTE}\n@Autonomous(name = "Our turn tune", group = "Torque")\npublic class TorqueTurnTune extends LinearOpMode {}\n`,
  'TorqueImuTune.java':`${WROTE}\n@TeleOp(name = "Torque IMU tuning", group = "Team")\npublic class TorqueImuTune extends LinearOpMode {}\n`,
  'TorqueImuTuneHard.java':`${WROTE}\n@TeleOp(name = "Torque IMU tuning (aggressive)", group = "Torque")\npublic class OurHardTune extends LinearOpMode {}\n`,
  'TorqueTurnResult.java':'public final class TorqueTurnResult { /* ours */ }\n'};
function robot(files){const now={...files},removed=[];
  return {now,removed,client:{host:'192.168.43.1',available:async()=>({completed:true,successful:true,startTimestamp:1}),read:async f=>Object.hasOwn(now,f)?now[f]:null,remove:async f=>{removed.push(f);delete now[f];},save:async(f,t)=>{now[f]=t;},build:async()=>({built:true,log:'',errors:[]})}};}

test('retired files are matched by their exact path and every mark',()=>{
  assert.deepEqual(L.RETIRED_FILES.map(e=>e.file).sort(),Object.keys(OLD).sort());
  for(const e of L.RETIRED_FILES){assert.ok(L.retiredOwn(e,OLD[e.file]),`${e.file} is Torque's`);assert.ok(!L.retiredOwn(e,THEIRS[e.file]),`${e.file} of the team's is theirs`);assert.ok(!L.retiredOwn(e,null));assert.ok(!e.file.includes('*'));}
  assert.ok(Object.isFrozen(L.RETIRED_FILES));
});

test('putting Torque Debug on clears Torque\'s old tool files and keeps the team\'s',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-retired-'));
  try{
    // Torque's own copies at their exact paths, the team's at the same names elsewhere, and a team file of each name.
    const elsewhere=Object.fromEntries(Object.entries(OLD).map(([f,t])=>[`org/firstinspires/ftc/teamcode/team/${path.basename(f)}`,t]));
    const r1=robot({...OLD,...elsewhere,'TeamAuto.java':'class TeamAuto {}'}),out=await L.send('192.168.43.1',{[L.DEBUG_FILE]:L.debugSource()},{retired:L.RETIRED_FILES,client:r1.client,backupDir:dir});
    assert.deepEqual(r1.removed.sort(),Object.keys(OLD).sort());assert.deepEqual(out.cleared.sort(),Object.keys(OLD).sort());
    for(const f of [...Object.keys(elsewhere),'TeamAuto.java',L.DEBUG_FILE])assert.ok(Object.hasOwn(r1.now,f),`${f} stays`);
    assert.equal(out.backups.length,Object.keys(OLD).length,'a copy of each is kept on this computer first');
    const r2=robot({...THEIRS}),out2=await L.send('192.168.43.1',{[L.DEBUG_FILE]:L.debugSource()},{retired:L.RETIRED_FILES,client:r2.client,backupDir:dir});
    assert.deepEqual(r2.removed,[]);assert.equal(out2.cleared,undefined);for(const f of Object.keys(THEIRS))assert.equal(r2.now[f],THEIRS[f],`the team's ${f} is untouched`);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a robot that still has an old tool file needs Torque Debug put on again, asked once a robot',async()=>{
  const mine={[L.DEBUG_FILE]:L.debugSource()};
  L.retiredSeen.clear();assert.deepEqual(await L.debugCurrent('h',{client:robot(mine).client}),{current:true,opMode:L.debugName()});
  L.retiredSeen.clear();const old=robot({...mine,'TorqueImuTune.java':OLD['TorqueImuTune.java']});assert.equal((await L.debugCurrent('h',{client:old.client})).current,false);
  // Asked once: after the install that clears them (or could not), a recheck does not ask again, so nothing installs over and over.
  assert.equal((await L.debugCurrent('h',{client:old.client})).current,true,'not asked again this run');
  L.retiredSeen.clear();assert.equal((await L.debugCurrent('h',{client:robot({...mine,...THEIRS}).client})).current,true,'the team\'s look-alikes do not count');
});

test('an old tool file that cannot be read or deleted is left, the install goes on, and no second copy of it is kept',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-retired-'));
  try{const r=robot({...OLD}),read=r.client.read,remove=r.client.remove;
    r.client.read=async f=>{if(f==='TorqueTurnTune.java')throw Error('ECONNRESET');return read(f);};
    r.client.remove=async f=>{if(f==='TorqueImuTune.java')throw Error('The robot did not delete TorqueImuTune.java (HTTP 500).');return remove(f);};
    const out=await L.send('192.168.43.1',{[L.DEBUG_FILE]:L.debugSource()},{retired:L.RETIRED_FILES,client:r.client,backupDir:dir});
    assert.equal(out.built,true,'it still builds');assert.deepEqual(out.uncleared.sort(),['TorqueImuTune.java','TorqueTurnTune.java']);assert.ok(Object.hasOwn(r.now,'TorqueImuTune.java')&&Object.hasOwn(r.now,'TorqueTurnTune.java'));
    assert.equal(out.cleared.length,Object.keys(OLD).length-2);
    const kept=()=>fs.readdirSync(path.join(dir,'192.168.43.1')).filter(f=>f.endsWith('-TorqueImuTune.java')).length;assert.equal(kept(),1);
    const again=await L.send('192.168.43.1',{[L.DEBUG_FILE]:L.debugSource()},{retired:L.RETIRED_FILES,client:r.client,backupDir:dir});
    assert.deepEqual(again.uncleared.sort(),['TorqueImuTune.java','TorqueTurnTune.java']);assert.equal(kept(),1,'the same copy is not kept twice');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('an install stops between steps once it is no longer wanted',async()=>{
  const r=robot({}),steps=[];let wanted=true;const save=r.client.save,build=r.client.build;r.client.save=async(f,t)=>{steps.push('save');wanted=false;return save(f,t);};r.client.build=async()=>{steps.push('build');return build();};
  await assert.rejects(L.send('h',{'A.java':'class A {}','B.java':'class B {}'},{client:r.client,still:()=>wanted}),/left this page/);assert.deepEqual(steps,['save'],'no second file, no build');
});
