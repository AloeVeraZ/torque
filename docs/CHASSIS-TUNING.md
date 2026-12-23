# Chassis tuning in Torque

In Calibrate → Robot, Automatic tuning contains Chassis tuning. Manual tuning has its own Chassis tuning button, Mechanisms and Onboard camera. Field places Setup under Manual tuning. The simulation and autonomous settings appear below the automatic checks. The screen reference is [Good UI vs vibe-coded UI](../ui/ui-good-vs-vibe-coded.md).

## Chassis tuning → Run All

This section is a mecanum robot's run. A swerve's steps are under [Swerve chassis tuning](#swerve-chassis-tuning).

Run All takes one exclusive calibration session. Selecting a file or opening the screen cannot start it. A hardware run requires the selected setup, fresh Torque Debug frames, four distinct configured motors, a heading sensor and the required helper capabilities. The initial floor clearance is 4 ft × 4 ft. A later inline pause asks for 3 ft clear on every side for the extra floor checks. Continue rechecks the session. The run goes on while you look at another page of Torque, another tab or another program, and a line across the top of every page says so. Space, Cancel or Stop, lost readings, a changed target or closing the tab ends it, with one exception. Space works only while Torque's tab is in front, so keep a hand near the robot's power switch when it is not. If the connection to a real robot drops during turn tuning, Torque waits up to two and a half minutes for it, up to three times, and the robot starts turning again by itself when it comes back, so stay clear until the run ends. After a second drop at the same power, Torque checks the last power that landed once more and keeps it if it lands. A Run All that a dropped connection did end offers **Continue Run All** and **Start Run All over**, and nothing moves until you press one. When a dropped Run All is continued, a finished turn is kept, unless the wheels now need clearly different power (more than 5 points) than when it was tuned: then Torque tunes the turn again. A disconnected robot cannot acknowledge a stop command.

The first seven rows reuse the chassis routines. Their original entry was **Chassis tuning**. The remaining diagnostics came from **Individual hardware tests**. All rows below are software-judged, subject to the limits in the last column. A skipped capability has no passing measurement. Click a finished row for evidence.

| Order and original check | Prerequisite | What counts as a result |
| --- | --- | --- |
| 1 · IMU at rest | Stationary chassis, live heading | At least five samples over the existing 1.2 s window, standard deviation at most 1° and absolute drift at most 2°/s. |
| 2 · Motor and encoder response | Steady heading and current telemetry | Each drive port must supply current evidence. Assigned drive encoders must identify their own port, count at least 20 ticks and show comparable reverse travel. Pod and absent encoder roles retain their existing limits. The power ladder stops on sufficient evidence or a fault. A wheel that needs at least 20 points more power than the others passes, and its row names the motor, its port and the power it needs. |
| 3 · Which motor is on each wheel | Motor response and the four drive channels | Pair and direction measurements must resolve one layout and its verification moves. If a direction needs observation, Torque stops and points to Manual tuning → Chassis tuning → Guided drive. |
| 4 · Drive directions and IMU orientation | Verified motors, measured layout when available | Repeated turns must agree with the axis, signs and drive pattern. A wiring change that requires confirmation must be checked in Guided drive. |
| 5 · Forward, reverse, and sideways motion | Directions | Opposite moves must satisfy the existing yaw and translation checks. These do not certify a distance. |
| 6 · Drive encoder speed and balance | Directions and four observed drive encoders | Record forward and sideways speeds and balance. Skip when four channels are unavailable. It comes before the turn, which uses the balance. |
| 7 · Turn tuning | Directions and usable heading | A profile must meet the tuning tolerance. On supported hubs both signed target turns must settle. On a real robot the powers go from 75% to 100%, 5% at a time. Below 100%, on the way up each power makes a quick check of 4 turns, which never keeps a power by itself. The power kept has landed every turn of a full check: 12 turns at 100% or at a missed power tried again, 20 when it is checked again because the power above it missed. A try ends at its first miss. Every wheel gets what the checks before it measured, as in the exported code: the extra power it needs to start turning (check 2) and its balance (check 6). When a motor trips the current limit at one power, Torque names the motor, checks the last power that landed again and keeps it if it lands. When that happens while a power is being checked again, it goes on to the next good power under it. A second trip ends the check, and so does a first one with no lower power landed. Trying one more power later saves the wheels' extra power it was tuned with, together with the turn. |
| Installed sensor readings | Devices in Setup, Configure or the live manifest | Read each supported device once. A missing or stale reading is reported against the device. Other independent sensors can still report. |
| Position sensor | Configured goBILDA Pinpoint, OTOS or tracking wheels | Observe the existing chassis turns and forward, reverse, left and right moves. Require fresh samples, signed responses and counts from the assigned pods. Heading-only setups omit travel. A missing device, wrong bus or inconsistent reading leaves the other results intact. |
| IMU noise and drift | Stationary hub | Separate three-second heading recording. Check sample sufficiency, noise and drift using the IMU rules. |
| Drive power response | Verified drivetrain, floor confirmation | Forward and reverse response at 20%, 30% and 40%, then the existing escalation if needed. Missing or one-sided movement fails. |
| Drive wheel balance | Verified drivetrain and drive counters | Opposing pulses starting at 25%. Check the assigned channels and report the spread. There is no new spread threshold. |
| Turn response | Verified drivetrain and heading | Opposing open-loop pulses must each produce a clear heading change of at least 2°. |
| Relative turns to a target | Relative turn support | Reuse the signed 45° pair from turn tuning when present. An automatic retry uses 45°. A guided retry accepts 20–90°. Both turns must settle. |
| Odometry straight-line estimate | Live XY source or measured drive scale | A bounded 25% pulse must return an uninterrupted finite pose with forward movement greater than cross-line travel. Report along-line, cross-line and heading error. A completed estimate does not prove the endpoint. |
| Results | End of the sequence | One summary, with row-level evidence and reasons for failures, cancellations, blocks and skips. No additional motion. |

The checks keep their original deadlines and pulse limits in `ui/imu-drive-cal.js`, `ui/robot-hardware-tests.js` and `ui/chassis-odometry.js`. A recoverable drivetrain fault permits independent readings only. Core calibration still commits at its existing acceptance boundary before the extra tests. Completed measurements survive a later cancellation. Rechecking a saved measurement never enables motion.

### Installed sensor checks

| Former Individual hardware tests selection | Automatic observation | Further operator work |
| --- | --- | --- |
| External IMU | Fresh axes, at most 1.5° variation and 5°/s peak at rest | Check mounting and turn sign by hand. |
| Pinpoint | Fresh heading and READY status | Measure pod travel and heading against marks. |
| OTOS | Fresh pose and heading | Verify scale and mount. |
| OctoQuad | Firmware and eight channel counts | Confirm driver, pod roles and scale in Quickstart. |
| Webcam | Live streaming, positive frame rate and advancing frames. Restore the previous camera. | Measure the lens and camera pose separately. |
| Limelight | USB scan and a running pipeline with positive frame rate | Verify pipeline calibration separately. |

The active localizer has its own row. Its readings are excluded from the passive device list. A configured but inactive sensor can supply a status check. A sensor missing from Setup, Configure and all live readings cannot be identified. Offline mode permits saved evidence review or explicit simulation. Simulation can rehearse observer questions and preview devices. It skips physical sensor verification. MotionModule has no Control Hub current or drive encoder stream.

## Swerve: Chassis tuning

On a swerve robot (any swerve drivetrain, FTC Control Hub), Automatic tuning → Chassis tuning is its own run (`ui/swerve-chassis-run.js`). Run Chassis Tuning goes through these rows in order and stops only where a person must act. Each row also has its own Run. Stop sends `X` at once. Every `C` and `M` power is sent again every 100 ms while it lasts, because Torque Debug drops a power after 300 ms.

A swerve whose modules all have a continuous steering servo and an encoder has a shorter run, with two things to do. First the student points every wheel straight ahead by hand and presses Set straight. Torque then finds each module’s encoder and tunes the steering by itself, turns every wheel 45° to the left and rolls it slowly forward, and asks once whether every wheel pointed to the front left and rolled that way. A wheel that did not is marked, corrected and shown again. Wheels together then checks the four moves from the encoders and the motors’ counts, with nothing to answer. The servos are woken before they are measured: a continuous servo ignores its power for about 0.7 s after its signal starts. The table below is the run of every other swerve.

| Row | Applies to | What happens | Record |
| --- | --- | --- | --- |
| Find each module’s encoder | Modules with an output-shaft encoder | Torque turns each module a little, one at a time, and pairs each encoder with the module that moved it (`DeckSwervePairing`). Problems are kept for the end. A module whose encoder is not found is left out of the steps that steer it. | `calibration.chassis.pairing` |
| Point the wheels straight | Every swerve | The student turns every wheel straight ahead by hand and presses Set straight. Position servos start at their middle and are nudged straight with Left and Right. A differential module without an encoder keeps its motors’ counts until the robot is turned off. | `steer.zero`, `steer.straight` |
| Steering directions | Every swerve | Every module turns a quarter turn left. The student answers once for all of them, or marks the ones that turned right. Torque corrects those and asks again. | `pods[module].sense`, `servoSense`, `diffSteer` |
| Tune the steering | Continuous servos with encoders; differential modules | Continuous servos: the existing steering tuner on the robot, every module, taking turns. On the simulated robot a short tune of its own measures the simulated pods. Differential modules: with an encoder, short pulses of common power (at most 0.3, sent again every 100 ms) measure how far the motors count as the module turns; without one, the student turns each module one full turn to the left by hand and presses Done. Then gentle steps to 30° and 90° each way with Torque’s own loop pick numbers that settle without bouncing. A step that does not settle within 3 s stops every motor and the row fails with the reason. Skipped with a reason for position servos and steering motors. | `pods[module].pid` (with `sim:true` from the simulated robot), `pods[module].diffTune` |
| Wheel directions | Every swerve | With the modules straight, every wheel spins slowly forward. The student answers once, or marks the ones that rolled backward. | `pods[module].drive`, `enc`, the motor’s direction in Setup |
| Wheels together | Every swerve | The existing four together moves, each confirmed by the student. A differential module is held at the move’s angle by Torque’s own loop, both motors sent again every 50 ms, with a drive share of 0.3 for about a second. Without its tune it steers gently, at most 0.2. | `moves` |
| Results | Every run | What was measured, in sentences. If the configuration was wrong, a pop-up offers to put a corrected configuration on the robot, named `<type> Chassis MM-DD-YY`, as a new file that becomes active. The old one stays. | `swerveRun` |

With no robot connected the run drives simulated pods and keeps what it measures in the simulated robot’s own calibration, never the real robot’s. The simulated pods’ speeds are a model, not a measurement. Manual tuning → Chassis tuning holds the per-step chassis page for a swerve whose modules a continuous servo or a motor steers, one step at a time. That page has no steps for a differential module or a position servo, so for a swerve with either, Manual tuning → Chassis tuning shows the run's own rows instead, each with its own Run button. Calibrate → Mechanisms then shows only the mechanisms.

A tune measured on the simulated robot is marked `sim: true`. Export never uses it for the real robot: a differential swerve's export asks for Tune the steering on the robot, and a coaxial module's TeleOp and constants get the gentle numbers of a module not tuned yet.

If a step finds that the robot's configuration does not match the robot (for example two encoders are on each other's ports), Torque asks at the end: "Torque found an error with your configuration. Do you allow it to make its own?" If you allow it, Torque writes a new configuration to the Control Hub, named for the drivetrain and the date with dashes, for example "Swerve Chassis 12-12-26", and keeps every other device as it was.

What Export writes from it: every swerve gets a TeleOp (Export → TeleOp) and an autonomous (Export → Autonomous). On a coaxial swerve with encoders, each module's steering loop runs on its encoder. With position servos, each servo is sent to a position worked out from its straight position and direction, inside its travel; the servo's travel and speed come from its maker, not from a measurement. On a differential swerve, both motors of each module run forward, as Chassis tuning ran them. The module's steering power (from Tune the steering: power for each degree off, the least power that turns it, the most power steering may take, and a dead band) goes on both motors, and the wheel's power on one and against the other, both scaled down together so neither is over full power. A module with an encoder reads its angle from it; one without counts its angle from its motors from where it pointed at INIT, so every wheel must point straight ahead when INIT is pressed, and the Driver Station says so. The autonomous takes how far each wheel rolled from its two motors' counts against each other, at Setup's wheel and motor: a nominal figure, not a measurement, so check a known distance on the real robot first. A differential module told to turn that does not move for a second stops the autonomous; in the TeleOp its motors go off until it is pointed somewhere else. Export says what is still missing and where to do it.


## Simulation

The saved robot carries the accepted motion and sensor readings. The simulator checks the drive and localizer configuration and ignores previews and stale measurements. It uses measured hub drift when the hub supplies heading. To estimate each axis, Torque prefers a separately measured encoder scale. Otherwise, it compares travel and encoder counts in opposite directions. Consistent ratios and repeated speed samples can reduce the modeled speed for that axis. This feeds the follower, path estimates and Optimize without rewriting pins or power limits. An onboard estimate cannot certify absolute distance.

Only a separate reference can support a physical scale change. The matching drive reference must still agree with the new wheel assignments. The operator chooses whether to apply the proposed setting.

## Manual tuning → Chassis tuning

These optional controls need a real measurement, an observation or a handoff to another program. Select Guided drive to check wheel directions or test the motors on a stand. The stand check always runs last and requires explicit confirmation. Onboard camera has its own tab for the lens and mounting measurements.

| Former entry | Destination and setup | Trigger, judgment and record |
| --- | --- | --- |
| Motor response and encoder ports on a stand | Guided drive, current-capable helper, wheels raised, explicit confirmation | Isolate each motor without floor back-driving. Require current and matching encoder evidence in both directions. No floor command follows. |
| Individual → Hub mounting and turn sign | Verify a turn by hand, flat robot and live IMU | Start recording, turn left about 90° by hand and press Finish the turn within 20 s. Compare the detected axis and sign with Setup. The recording is saved. |
| Chassis → unresolved wheel directions | Guided drive → direction prompt | Approve floor clearance and watch from behind. The shared chassis runner asks only for unresolved observations. Replay a move if needed. Acceptance still requires the sensor checks. |
| Individual → Odometry heading | Measure absolute distance and angle, live heading | Check stationarity and enter a signed marked turn. Allowed error is the larger of 5° and 8%. |
| Individual → Odometry travel | Measure absolute distance and angle, live XY source | Measure at least 6 in in both directions on both axes. Check sign, counts, straightness and error within the larger of 1 in and 8%. Review suggested settings and explicitly apply or keep readings only. |
| Advanced → Drive encoder travel | Floor measurements and external tuners, four verified drive channels | Trigger each signed move and enter the distance. Save both axes only with both directions, at least 1 in and 20 ticks per trial and scale agreement within 10% of the axis mean. |
| Advanced → Two dead wheels and IMU / Three dead wheels | Floor measurements and external tuners, respectively two or three distinct live pod inputs | Release Debug, run the matching Quickstart tuner, inspect axes and confirm the generated localizer result for the same hardware before import. |
| Advanced → Pinpoint with pods / OTOS | Floor measurements and external tuners, live pose plus both pod counts for Pinpoint | Use the matching tuner and confirm the measured localizer settings before import. |
| Advanced → Pinpoint heading | Floor measurements and external tuners → Electronics, live heading | Turn against a known reference and check sign and drift. Heading alone cannot establish XY travel. |
| Advanced → OctoQuad MK2 | Floor measurements and external tuners, compatible driver and two distinct assigned channels | Use OctoQuadTuner. Verify channels, signs, scale and centered rotation, then keep the generated configuration in TeamCode. |
| Advanced → Pedro Mecanum | Floor measurements and external tuners, four live motors | Hand off to AutoTune, complete the drivetrain tuner, confirm hardware and import the generated result. |
| Advanced → Pedro Foresight | Floor measurements and external tuners, matching drive and measured localizer | Complete all ten external steps. Confirm and import the matching result. |
| Advanced → Pedro Tests | Floor measurements and external tuners, configured position source and route | Run externally. Record endpoint evidence and scoring separately using marks or a registered camera. Missing evidence stays unknown. |
| Electronics and Mechanisms | Setup → Configure and Setup → Debug | Check port assignments and wiring here. Chassis tuning now handles direction, wheel response and turn tuning. |
| Field camera / onboard vision | Field and Onboard camera | Register the field and robot tag or lens and camera mounting, then validate pose against an independent reference. These separate workspaces require operator setup and are outside the chassis run. |

Settings, code export, Setup’s Find wheels shortcut, mechanism setup and the wheel preview retain their existing roles. External handoffs require the operator to stop the external tuner before returning control to Torque.

## Where readings are saved

Torque keeps checkpoints and run history with the robot on this computer. With a verified USB Control Hub and active configuration, it also syncs the measured history and checkpoints under `/sdcard/FIRST/settings/torque/tuning/`. A different hub, robot, or active XML file has a different record. Reopening a saved robot preserves the shared record. Cloning a robot gives the copy a separate record. Restoring a record allows inspection without starting a move or applying new settings. Simulated checks stay local. A Wi-Fi-only run does not sync its history there. During turn tuning on a real robot, Torque Debug does keep that run’s progress in `turn-progress.json` in the same folder, over USB or Wi-Fi, and Torque removes it once the result is saved.

The [FTC SDK](https://javadoc.io/static/org.firstinspires.ftc/RobotCore/9.2.0/org/firstinspires/ftc/robotcore/internal/system/AppUtil.html) provides a settings directory for team data. Use Torque for practice outside competition. See [BIOBUZZ rule R704](https://ftc-resources.firstinspires.org/ftc/archive/2027/game/cm-html/BIOBUZZ%20Competition%20Manual%20-%20TU13.htm) for network and streaming restrictions. Disconnect the laptop before a match.

## Verification boundary

Use the guarded Electron fixtures in `tests/chassis-run-all-ui.cjs`, `tests/chassis-pinpoint-ui.cjs`, `tests/field-camera-imu-ui.cjs`, `tests/chassis-motor-fault-ui.cjs`, `tests/calibration-line-ui.cjs` and `tests/chassis-file-progress-ui.cjs`. The combined-run fixture supplies deterministic core measurements and pulse samples through a mock hub. The separate simulator exercises the motion model. No physical bench validation is implied.
