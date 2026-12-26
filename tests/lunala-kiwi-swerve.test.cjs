'use strict';
// Lunala, the team's Kiwi swerve (3 modules, 1 motor and 1 servo each), saved as drivetrain 'kiwiSwerve' with its
// modules placed, its pods zeroed and tuned in Calibrate: it is now Swerve with 3 modules and servo steering, and
// everything Torque works out from it is what it was before swerve became one family (tests/fixtures/lunala-derive.cjs,
// against tests/fixtures/lunala-kiwi-swerve.json from commit 12029f9).
// Only the autonomous fingerprint was refreshed for the shared route and position checks, and the Pedro fingerprint for its
// checklist, which now names the drivetrain in words ("not on swerve robots") instead of its key.
// The TeleOp and the autonomous were refreshed once more for each pod’s place: where Setup has it, from the point the robot
// turns about, no longer the corners of the frame; and again for the heading added up turn by turn (the TeleOp) and steering
// that goes on as a pod's angle passes 180 (both). The Pedro fingerprint once more for its check, which moves no servo after
// STOP. Everything else retains the original baseline.
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{execFileSync}=require('node:child_process');
const C=require('../ui/sim-config.js');

test('a saved Kiwi swerve is Swerve with 3 modules and servo steering, and keeps its key',()=>{
  assert.deepEqual(C.familyOf('kiwiSwerve'),{family:'swerve',modules:3,steering:'servo'});assert.equal(C.keyOf('swerve',{modules:3,steering:'servo'}),'kiwiSwerve');
  assert.equal(C.robot({drivetrain:'kiwiSwerve'},'ftc').drivetrain,'kiwiSwerve');
  assert.deepEqual(C.modulesOf('kiwiSwerve').map(m=>[m.key,m.name,m.steer]),[['front','Front','steerFront'],['backLeft','Back left','steerBackLeft'],['backRight','Back right','steerBackRight']]);});

test('everything worked out from Lunala is as it was: wheels, names, turn centre, Setup rows, Calibrate, TeleOp and exports',()=>{
  // Its own process: the derivation sets the browser globals Calibrate's page reads.
  const now=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,'fixtures/lunala-derive.cjs'),path.join(__dirname,'..')],{encoding:'utf8',maxBuffer:64<<20}));
  const was=require('./fixtures/lunala-kiwi-swerve.json');
  assert.ok(/CRServo\.class/.test(was.teleop)&&was.teleopInput.pods.length===3,'the fixture is a 3-pod servo swerve');
  for(const k of Object.keys(was))assert.deepEqual(now[k],was[k],k+' is unchanged');assert.deepEqual(Object.keys(now).sort(),Object.keys(was).sort());});
