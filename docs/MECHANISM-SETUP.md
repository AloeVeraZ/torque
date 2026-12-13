# Set up a robot

Choose **Setup → New robot**. Import a CAD assembly or enter the chassis dimensions. Check any measurements Torque fills in against the assembled robot. CAD describes geometry. A device name in an assembly does not establish a Hub port, direction, or safe mechanical stop.

## Choose mechanisms

**Setup → Mechanisms → Add mechanism** follows [Game Manual 0’s common mechanisms](https://gm0.org/en/latest/docs/common-mechanisms/index.html). Search works across categories. Pick a manufacturer to see its kits. **Details** on a design shows its sources and assumptions. Selecting a drivetrain configures the existing chassis. Torque supports Mecanum and Swerve (see [Swerve](#swerve)).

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

## Swerve

Choose **Swerve** as the drivetrain, then the number of modules and the type.

- **Modules**: 4 (front left, front right, back left, back right), 3 (one at the front, two at the back, a kiwi swerve) or 2 (left and right, with a caster at the front and the back).
- **Coaxial**: each module has one DC motor that drives the wheel and one servo that turns the module.
- **Differential**: each module has two DC motors. Both turning the same way steer the module; turning against each other drives the wheel.
- **Encoder on the output shaft**: tick it when every module has an absolute encoder that reads where the module points. Then pick which encoder it is.

On a coaxial swerve with the box ticked, each steering servo runs in continuous mode and Torque closes the steering loop on the encoder, so a module can turn any angle. Put an Axon in continuous mode with the Axon Programmer in Setup's servo tools first. With the box unticked, each steering servo is a position servo: Torque sends it to positions, nothing measures the module, and the module turns only as far as the servo's travel. A module needs at least 180° of travel, because Torque reverses the wheel instead of turning more than a quarter turn. An Axon MAX turns about 315° from position 0 to 1 with the FTC SDK's default servo pulses.

How the encoders are wired:

- An Axon's fourth wire (its feedback wire) carries the servo output's position as a voltage. Plug it into one of the hub's analog ports. It reads the module angle when the servo turns the module one to one.
- An external absolute encoder on the module (REV Through Bore Encoder V2 absolute output, AndyMark am-5200, US Digital MA3, a Thrifty or AS5600 board) also goes to an analog port.
- In the robot configuration each one is under **Analog Input Devices** as **Analog Input**, with its own name. **Configure** shows them on the analog ports.
- The original REV Through Bore Encoder (REV-11-1271) is incremental only on FTC: it plugs into a motor port's encoder input, and the FTC control system does not read its absolute output.
- A Control Hub has 4 analog ports, one for each module of a 4-module swerve.

On a differential swerve without an output-shaft encoder, the module angle comes from its two motors' encoders, which count from where the module pointed when the robot's code started: every wheel must point straight ahead before INIT, and the Driver Station says so. Torque writes a differential swerve's TeleOp and autonomous once Calibrate → Robot → Chassis tuning has measured every module: Point the wheels straight (with encoders), Steering directions, Tune the steering and Wheel directions (see [Swerve: Chassis tuning](CHASSIS-TUNING.md#swerve-chassis-tuning)).

FTC rule R503 allows 8 motors and 8 servos this season. A 4-module coaxial swerve uses 4 motors and 4 servos. A 4-module differential swerve uses all 8 motors, so it leaves no motor for any mechanism, and every motor encoder input is taken.

## Connect, tune and test

1. Read the Control Hub in **Setup → Hubs**. Confirm any passive servo power modules. A scan cannot see a power injector that has no data connection.
2. In **Configure**, compare actual names, types and ports against the plan. A planned port does not confirm a wire is plugged in.
3. Run [chassis tuning](CHASSIS-TUNING.md) in a clear practice area (a swerve has its own steps: see [Swerve chassis tuning](CHASSIS-TUNING.md#swerve-chassis-tuning)). Use **Manual tuning → Mechanisms** for the other outputs. Calibrate against physical references before trusting distances and home positions.
4. In **Simulate**, place endpoints and review motion in 2D or 3D. The no-CAD model represents the chassis footprint. Simulation cannot verify wiring, traction, real clearances or sensor drift.
5. Review any omitted actions in **Export**. Native autonomous supports checked single-actuator position moves, complete presets made from supported moves, and short stationary steps with one calibrated independent intake motor. Other actions require team code. Test on a stand before floor trials. A positional servo without feedback relies on the operator to check home.

Use the desktop tools in practice. Disconnect the computer before a match. Check the [current FIRST manual](https://ftc-resources.firstinspires.org/ftc/game) and team updates, including R301 on purchased mechanisms and the electrical and software rules. A product listing, preset, build or passing simulation does not establish inspection eligibility.
