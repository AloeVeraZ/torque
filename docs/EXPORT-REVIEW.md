# Autonomous export review

A clean simulation tells you the simulated route finished. It cannot establish which devices are installed on a robot. Only **Send to robot** opens the review. Torque first asks the selected Hub for its configuration. If the connection fails, the page reports the error and nothing is sent. Once the Hub answers, Torque compares the program, Setup and saved real-robot checks. Saving or copying code skips the review. A warning lets you continue, cancel, or open the relevant screen. Opening another screen cancels the export.

## What Torque can check

| Finding | What it means | Suggested action |
| --- | --- | --- |
| Yellow path | The planner could not verify clearance for the whole robot, including a turn or the start of a leg. This does not establish a collision. | Inspect the numbered path in Run & review. Check the chassis dimensions, field elements, heading and clearance in Path planning. |
| Run warning or failure | The last simulation reported an issue. | Review the run and its recorded contact or position errors. |
| Missing or mistyped odometry device | The configured Pinpoint, OTOS or tracking wheel name and type do not match the Hub configuration available to Torque. | Check Setup → Configure against the Hub. If the hardware is absent, remove it and choose the drive encoders and IMU when available. |
| Pinpoint did not respond | Calibrate has negative sensor evidence. | Check the sensor cable, name and I²C bus before repeating the check. |
| Different odometry source | The straight-line test used a different position source from the one selected now. | Verify which device is installed and rerun the odometry check with that choice. |
| Unverified odometry | No matching result is available. A missing test does not prove a missing device. | Check the installed hardware and measure it in Calibrate. |
| Unverified configuration | The Hub responded but the active configuration could not be confirmed. | Select the correct configuration in Setup. |
| Other device names | The active Hub configuration and Setup disagree about a name, device type or duplicate. | Match the named entries in Setup → Configure. |
| Drive encoder did not count | A motor moved without the expected encoder response. | Check its cable and port, then repeat Motor and encoder response. |
| Incomplete checks | Saved checks are failed, stopped, incomplete or blocked. | Review the listed checks and first recorded reason in Calibrate. |
| Straight-line fallback | The test kept a successful lower power after another reading missed tolerance. | Review the retained value and repeat after checking for slip or drag. |
| Default turns | Export has no applicable measured turn profile. | Use defaults or measure this chassis in Turn tuning. |
| Route actions | The route includes actions. | Check their timing and hardware in Run & review. |
| Omitted or unfinished actions | The generator left actions out or needs custom RobotActions code. | Check mechanism assignments and implement missing actions before relying on them. |
| Mechanism initialization | Generated code controls mechanisms that require a starting pose and confirmation. | Follow the named home-position and INIT instructions in the review. |

## Limits

The report uses the freshly requested Hub configuration and saved calibration. It cannot see unplugged cables directly, detect every physical obstruction, or certify motion on the floor. A saved readout can be older than the current wiring. Verify changes on the intended robot.

Warnings do not silently rewrite the route, switch sensors or invent measurements. An explicit export can include a yellow path. Automatic background updates to linked files still wait for a clear plan. A missing route, incompatible generator, disconnected or busy robot, changed target, or failed build can still prevent a send.
