# Set up a Mecanum robot

Choose **Setup → New robot**. Import a CAD assembly or enter the chassis dimensions. Check any measurements Torque fills in against the assembled robot. CAD describes geometry. A device name in an assembly does not establish a Hub port, direction, or safe mechanical stop.

## Choose mechanisms

**Setup → Mechanisms → Add mechanism** follows [Game Manual 0’s common mechanisms](https://gm0.org/en/latest/docs/common-mechanisms/index.html). Search works across categories. Pick a manufacturer to see its kits. **Details** on a design shows its sources and assumptions. Selecting a drivetrain configures the existing chassis. Torque currently supports Mecanum only.

| Category | What to check after adding a part |
| --- | --- |
| Drivetrain | Check diameter, wheel positions, gearing and output RPM. A [REV Mecanum kit](https://www.revrobotics.com/rev-45-2470/) can have different cartridge stacks. SWYFT wheel RPM is estimated from the listed linear speed. |
| Lifts and slides | Check travel, spool or pinion diameter, direction, encoder counts and home switch. The [Viper two-stage slide](https://www.gobilda.com/2-stage-viper-slide-kit-belt-driven-336mm-slides/) and [servo rack](https://www.gobilda.com/servo-driven-gear-rack-kit-5kg-thrust-290mm-sec-single-gear-rack/) have different travel and drive presets. |
| Arms and linkages | Check parent joints, limits and gear ratios. A shoulder and wrist have independent outputs. Verify clearance through the entire range. |
| Intakes and claws | Choose motor or continuous servo for a roller. Position servos accept target positions. Paired claws have separate names and directions. Verify the second servo before attaching the linkage. |
| Transfers | Passive guides have no motor. Verify each powered roller, gate or conveyor in the device list. |
| Turrets | Check reduction, home, rotation limits and wire clearance. |
| Dead wheels and sensors | Select the installed localizer. Enter measured offsets and mounting orientation. Pinpoint pod connections and direct Hub encoder inputs use different ports. |
| Scoring and hang | Check load, travel, power and current limits on the assembled robot. |

Use **Change name and positions → Power transmission** to add stages after the selected motor’s output. A belt, chain or pair of gears uses the driving and driven tooth counts. A spool or pinion uses its effective diameter. A screw uses travel per revolution. Check the resulting encoder counts before powering the mechanism.

## Connect, tune and test

1. Read the Control Hub in **Setup → Hubs**. Confirm any passive servo power modules. A scan cannot see a power injector that has no data connection.
2. In **Configure**, compare actual names, types and ports against the plan. A planned port does not confirm a wire is plugged in.
3. Run [chassis tuning](CHASSIS-TUNING.md) in a clear practice area. Use **Manual tuning → Mechanisms** for the other outputs. Calibrate against physical references before trusting distances and home positions.
4. In **Simulate**, place endpoints and review motion in 2D or 3D. The no-CAD model represents the chassis footprint. Simulation cannot verify wiring, traction, real clearances or sensor drift.
5. Review any omitted actions in **Export**. Native autonomous supports checked single-actuator position moves, complete presets made from supported moves, and short stationary steps with one calibrated independent intake motor. Other actions require team code. Test on a stand before floor trials. A positional servo without feedback relies on the operator to check home.

Use the desktop tools in practice. Disconnect the computer before a match. Check the [current FIRST manual](https://ftc-resources.firstinspires.org/ftc/game) and team updates, including R301 on purchased mechanisms and the electrical and software rules. A product listing, preset, build or passing simulation does not establish inspection eligibility.
