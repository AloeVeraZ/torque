'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Cal = require('../ui/pedro-calibration.js');
const Pedro = require('../ui/sim-pedro.js');
const FTC = require('../ui/sim-ftc.js');
const Planner = require('../ui/sim-planner.js');
const Tune = require('../ui/sim-tune.js');

const java = `public static ForesightConfig foresightConfig = new ForesightConfig(
            c -> {
                Controller primaryTranslationalForward = Controller.proportional(0.31234567891234);
                Controller secondaryTranslationalForward = Controller.proportional(0.11);
                Controller primaryTranslationalLateral = Controller.proportional(0.57);
                Controller secondaryTranslationalLateral = Controller.proportional(0.21);
                c.forwardTranslational.set(Controller.piecewise(secondaryTranslationalForward).put(2.5, primaryTranslationalForward));
                c.strafeTranslational.set(Controller.piecewise(secondaryTranslationalLateral).put(2.5, primaryTranslationalLateral));
                c.coast.set(Controller.proportionalFeedforward(1.23456789123E-2));
                c.brake.set(Controller.proportionalFeedforward(0.014));
                c.headingFeedback.set(Controller.proportional(4.17));
                c.headingBrakeCoefficients.set(Vector2D.cartesian(0.18, -5E-5));
                c.linearBrakeCoefficients.set(Matrix.diag(0.26, 0.22));
                c.quadraticBrakeCoefficients.set(Matrix.diag(0.002, 0.005));
                c.maxAchievableForwardVelocity.set(76.0);
                c.maxAchievableStrafeVelocity.set(59.0);
                c.naturalForwardDeceleration.set(52.34);
                c.naturalStrafeDeceleration.set(49.56);
            }
    );`;
const values = {
  forwardPrimary: 0.31234567891234, forwardSecondary: 0.11, strafePrimary: 0.57, strafeSecondary: 0.21,
  coastKV: 1.23456789123E-2, brakeKV: 0.014, headingP: 4.17, headingBrakeLinear: 0.18, headingBrakeQuadratic: -5E-5,
  linearBrakeForward: 0.26, linearBrakeStrafe: 0.22, quadraticBrakeForward: 0.002, quadraticBrakeStrafe: 0.005,
  maxForward: 76, maxStrafe: 59, forwardDeceleration: 52.34, strafeDeceleration: 49.56,
};
const dependency = 'current-config';
const complete = {java, dependency, confirmedRobotRun: true};

test('imports the ten-stage Java tab with separate axes, signed fits and both kV values', () => {
  assert.equal(Cal.stages.length, 10);
  assert.deepEqual(Cal.parse(java), values);
  assert.deepEqual(Cal.parse(java.replace(/\n/g, '\r\n')), values);
  assert.deepEqual(Cal.parse(java.replace('1.23456789123E-2', '-1E-4').replace('0.014', '0.0')), {...values, coastKV: -1E-4, brakeKV: 0});
  for (const incomplete of [
    java.replace(/c\.naturalStrafeDeceleration.*\n/, ''),
    java.replace('76.0', '0.0'),
    java.replace('0.014', 'NaN'),
    java.replace('0.21', '1e999'),
    java.replace('0.26', '0.2 6'),
    java.replace('0.26', 'getValue()'),
    java.replace('secondaryTranslationalLateral).put', 'secondaryTranslationalForward).put'),
    java + 'anything();',
  ]) assert.throws(() => Cal.parse(incomplete), /all ten/);
});

test('profile persistence keeps the previous complete run, precision and source', () => {
  const chassis = {};
  assert.throws(() => Cal.accept(chassis, {...complete, simulated: true}), /Confirm/);
  assert.throws(() => Cal.accept(chassis, {...complete, confirmedRobotRun: false}), /Confirm/);
  assert.deepEqual(chassis, {});
  const accepted = Cal.accept(chassis, complete);
  assert.throws(() => Cal.accept(chassis, {...complete, java: java.slice(0, -18)}), /all ten/);
  assert.equal(chassis.foresight.current, accepted);
  const updated = Cal.accept(chassis, {...complete, java: java.replace('76.0', '79.4')});
  const stored = Tune.sanitize(JSON.parse(JSON.stringify({chassis}))).chassis;
  assert.equal(stored.foresight.current.source, 'pedro-autotune');
  assert.deepEqual(stored.foresight.current, updated);
  assert.deepEqual(stored.foresight.previous, accepted);
  assert.equal(Cal.measured(stored, 'changed-config'), null);
  assert.equal(Cal.measured(stored, dependency).maxForward, 79.4);
  assert.ok(Cal.undo(stored));
  assert.deepEqual(Cal.measured(stored, dependency), values);
  stored.foresight.current.completed = 9;
  assert.equal(Cal.measured(stored, dependency), null);
  assert.deepEqual(Tune.sanitize({chassis: stored}).chassis, {});
});

test('handoff requires an XY localizer, reachable-address input and confirmed Debug release', async () => {
  let releases = 0;
  const opts = {host: '192.168.43.1', dependency, hasLocalizer: true, release: async () => {releases++; return true;}};
  await assert.rejects(Cal.begin({...opts, hasLocalizer: false}), /forward travel/);
  await assert.rejects(Cal.begin({...opts, host: 'usb'}), /Wi-Fi/);
  await assert.rejects(Cal.begin({...opts, host: 'bad@example.com'}), /Wi-Fi/);
  assert.equal(releases, 0);
  await assert.rejects(Cal.begin({...opts, release: async () => false}), /confirm/);
  let current = true;
  await assert.rejects(Cal.begin({...opts, still: () => current, release: async () => {current = false; return true;}}), /confirm/);
  assert.deepEqual(await Cal.begin(opts), {url: 'http://192.168.43.1:10158/', dependency});
  assert.equal(releases, 1);
});

test('TeamCode export uses full-precision measured Foresight and leaves the team factory and actions alone', () => {
  const chassis = {};
  Cal.accept(chassis, complete);
  const start = {x: 24, y: 24, heading: 0};
  const layout = {name: 'Test', field: 'empty', fieldName: 'Empty field', width: 144, height: 144, start};
  const route = Planner.plan({start, zones: [], pins: [{x: 60, y: 24}], style: 'sharp', clearance: 2}, {front: 8.5, rear: 8.5, half: 8.5});
  const robot = {drivetrain: 'mecanum', length: 17, width: 17, driveRpm: 500};
  const measuredTuning = Cal.measured(chassis, dependency);
  const result = Pedro.files({route, layout, robot, hardware: FTC.hardware(robot, 'optical'), tuning: null, measuredTuning});
  const starter = result.files['org/firstinspires/ftc/teamcode/pedro/DeckStarterConstants.java'];
  assert.match(starter, /Foresight measurements from the robot/);
  assert.match(starter, /forwardTranslational\.set\(Controller\.piecewise\(Controller\.proportional\(0\.11\)\)\.put\(2\.5, Controller\.proportional\(0\.31234567891234\)\)\)/);
  assert.match(starter, /strafeTranslational\.set\(Controller\.piecewise\(Controller\.proportional\(0\.21\)\)\.put\(2\.5, Controller\.proportional\(0\.57\)\)\)/);
  assert.match(starter, /coast\.set\(Controller\.proportionalFeedforward\(0\.0123456789123\)\)/);
  assert.match(starter, /brake\.set\(Controller\.proportionalFeedforward\(0\.014\)\)/);
  assert.match(starter, /Matrix\.diag\(0\.26, 0\.22\)/);
  assert.match(starter, /Matrix\.diag\(0\.002, 0\.005\)/);
  assert.match(starter, /naturalForwardDeceleration\.set\(52\.34\)/);
  assert.match(starter, /naturalStrafeDeceleration\.set\(49\.56\)/);
  assert.ok(result.keep.some(path => path.endsWith('/RobotActions.java')));
  assert.ok(!Object.keys(result.files).some(path => path.endsWith('/Constants.java') || path.endsWith('/Tuning.java')));
});
