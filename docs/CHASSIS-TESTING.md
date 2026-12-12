# Chassis testing in Torque

This map covers the Mecanum workflow in Calibrate → Robot. It traces the controls from local testing revision `77dc045`. The screen reference is [Good UI vs vibe-coded UI](../ui/ui-good-vs-vibe-coded.md).

## Chassis Testing → Run All

Run All takes one exclusive calibration session. Selecting a file, opening the screen or reconnecting cannot start or resume it. A hardware run requires the selected setup, fresh Torque Debug frames, four distinct configured motors, a heading sensor and the required helper capabilities. The initial floor clearance is 4 ft × 4 ft. A later inline pause asks for 3 ft clear on every side for the extra floor checks. The final powered check requires a stable stand. Continue rechecks the session. Stop, lost readings, a changed target or leaving the active view ends the run. A disconnected robot cannot acknowledge a stop command.

The first seven rows reuse the chassis routines. Their original entry was **Chassis tuning**. The remaining diagnostics came from **Individual hardware tests**. All rows below are software-judged, subject to the limits in the last column. A skipped capability has no passing measurement. Click a finished row for evidence.

| Order and original check | Prerequisite | What counts as a result |
| --- | --- | --- |
| 1 · IMU at rest | Stationary chassis, live heading | At least five samples over the existing 1.2 s window, standard deviation at most 1° and absolute drift at most 2°/s. |
| 2 · Motor and encoder response | Steady heading and current telemetry | Each drive port must supply current evidence. Assigned drive encoders must identify their own port, count at least 20 ticks and show comparable reverse travel. Pod and absent encoder roles retain their existing limits. The power ladder stops on sufficient evidence or a fault. |
| 3 · Which motor is on each wheel | Motor response and the four drive channels | Pair and direction measurements must resolve one layout and its verification moves. Ambiguity that requires an observer blocks the live automatic run. |
| 4 · Drive directions and IMU orientation | Verified motors, measured layout when available | Repeated turns must agree with the axis, signs and drive pattern. A changed wiring assignment still needs confirmation before acceptance. |
| 5 · Forward, reverse, and sideways motion | Directions | Opposite moves must satisfy the existing yaw and translation checks. These do not certify a distance. |
| 6 · Turn tuning | Directions and usable heading | A profile must meet the tuning tolerance. On supported hubs both signed target turns must settle. |
| 7 · Drive encoder speed and balance | Directions and four observed drive encoders | Record forward and sideways speeds and balance. Skip when four channels are unavailable. |
| Installed sensor readings | Selected installed devices, fresh frames and appropriate driver | Test each selected device once. A missing or stale reading is reported against the device. Other independent sensors can still report. |
| IMU noise and drift | Stationary hub | Separate three-second heading recording. Check sample sufficiency, noise and drift using the IMU rules. |
| Drive power response | Verified drivetrain, floor confirmation | Forward and reverse response at 20%, 30% and 40%, then the existing escalation if needed. Missing or one-sided movement fails. |
| Drive wheel balance | Verified drivetrain and drive counters | Opposing pulses starting at 25%. Check the assigned channels and report the spread. There is no new spread threshold. |
| Turn response | Verified drivetrain and heading | Opposing open-loop pulses must each produce a clear heading change of at least 2°. |
| Relative turns to a target | Relative turn support | Reuse the signed 45° pair from turn tuning when present. A separate run accepts 20–90°. Both turns must settle. |
| Odometry straight-line estimate | Live XY source or measured drive scale | A bounded 25% pulse must return an uninterrupted finite pose. Report along-line, cross-line and heading error. A completed estimate does not prove the endpoint. |
| Motor response and encoder ports on a stand | Current-capable helper, wheels raised, explicit confirmation | Isolate each motor without floor back-driving. Require current and matching encoder evidence in both directions. No floor command follows. |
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

The selected localizer uses its own measurement procedure. The device list excludes duplicate internal or active localizer readings. Offline mode permits saved evidence review or explicit simulation. Simulation runs the seven core checks, can rehearse observer questions and previews installed devices without claiming physical readings. Hardware-only tests require a live hub. MotionModule has no Control Hub current or drive encoder stream.

## Manual Testing

All entries here require a deliberate action, observation, independent reference or operator handoff. A disabled procedure states the unmet requirement. Manual Testing opens the existing specialized editors where they own settings or equipment-specific controls.

| Former entry | Destination and setup | Trigger, judgment and record |
| --- | --- | --- |
| Individual → Hub mounting and turn sign | Manual Testing, flat robot and live IMU | Start recording, turn left about 90° by hand and press Finish the turn within 20 s. Compare the detected axis and sign with Setup. The recording is saved. |
| Chassis → unresolved wheel directions | Manual Testing → Verify wheel directions | Approve floor clearance and watch from behind. The shared chassis runner asks only for unresolved observations. Replay a move if needed. Acceptance still requires the sensor checks. |
| Individual → Odometry heading | Manual Testing → Marked odometry, live heading | Check stationarity and enter a signed marked turn. Allowed error is the larger of 5° and 8%. |
| Individual → Odometry travel | Manual Testing → Marked odometry, live XY source | Measure at least 6 in in both directions on both axes. Check sign, counts, straightness and error within the larger of 1 in and 8%. Review suggested settings and explicitly apply or keep readings only. |
| Advanced → Drive encoder travel | Measured procedures, four verified drive channels | Trigger each signed move and enter the distance. Save both axes only with both directions, at least 1 in and 20 ticks per trial and scale agreement within 10% of the axis mean. |
| Advanced → Two dead wheels and IMU / Three dead wheels | Measured procedures, respectively two or three distinct live pod inputs | Release Debug, run the matching Quickstart tuner, inspect axes and confirm the generated localizer result for the same hardware before import. |
| Advanced → Pinpoint with pods / OTOS | Measured procedures, live pose plus both pod counts for Pinpoint | Use the matching tuner and confirm the measured localizer settings before import. |
| Advanced → Pinpoint heading | Measured procedures → Electronics, live heading | Turn against a known reference and check sign and drift. Heading alone cannot establish XY travel. |
| Advanced → OctoQuad MK2 | Measured procedures, compatible driver and two distinct assigned channels | Use OctoQuadTuner. Verify channels, signs, scale and centered rotation, then keep the generated configuration in TeamCode. |
| Advanced → Pedro Mecanum | Measured procedures, four live motors | Hand off to AutoTune, complete the drivetrain tuner, confirm hardware and import the generated result. |
| Advanced → Pedro Foresight | Measured procedures, matching drive and measured localizer | Complete all ten external steps. Confirm and import the matching result. |
| Advanced → Pedro Tests | Measured procedures, configured position source and route | Run externally. Record endpoint evidence and scoring separately using marks or a registered camera. Missing evidence stays unknown. |
| Electronics and Mechanisms → motors, wheels and chassis | Manual Testing links to the applicable Mechanisms steps. Individual wiring remains in Electronics. | Check motor direction individually. On a stand compare each commanded wheel pattern to what turns and record Yes or No. Correct mismatches in Electronics. |
| Mechanisms → position map, heading and pods | Chassis checks in Mechanisms | Set zero and compare actual coordinates. Use marked wall turns, 48 in pushes or centered spins for scale and offsets. Review before pressing Use. Passive drift and gravity readings remain in the sensor editor. |
| Mechanisms → IMU tuning and IMU turn test | Chassis checks in Mechanisms | The standard automatic tuning job is already in step 6. Custom tuning and profile choices stay in the editor. Watch the six target headings and record whether each was reached. |
| Field camera / onboard vision | Field and Onboard camera | Register the field and robot tag or lens and camera mounting, then validate pose against an independent reference. These separate workspaces require operator setup and are outside the chassis run. |

Settings, code export, Setup’s Find wheels shortcut, mechanism setup and the wheel preview retain their existing roles. External handoffs require the operator to stop the external tuner before returning control to Torque.

## Verification boundary

Use the guarded Electron fixtures in `tests/chassis-run-all-ui.cjs`, `tests/field-camera-imu-ui.cjs`, `tests/chassis-motor-fault-ui.cjs`, `tests/calibration-line-ui.cjs` and `tests/chassis-file-progress-ui.cjs`. The combined-run fixture supplies deterministic core measurements and pulse samples through a mock hub. The separate simulator exercises the motion model. No physical bench validation is implied.
