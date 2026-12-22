# Torque and the FTC rules

Torque is for the bench and the pits. At inspection and in matches a team uses the FTC Driver Station app on a Driver Hub or Android device, and nothing in Torque replaces that.

This comes from the [2026-27 BIOBUZZ Competition Manual](https://ftc-resources.firstinspires.org/ftc/game/manual), version TU14 (Team Updates 00 to 14), the [Inspection Checklist](https://ftc-resources.firstinspires.org/ftc/archive/2027/event/inspection-check) and the public [Q&A board](https://game-qa.firstinspires.org/boards/2027/FTC/QA). Every manual rule on this page was checked against TU14. The Q&A answers were not checked again with it. Check the manual again when a Team Update comes out: referees and inspectors have the final say (section 1.7.4). Items marked *reading* are our reading of a rule that does not name the situation, and have not been asked on the Q&A board.

## No competition mode

Torque had a Competition mode that held back Wi-Fi driving and streaming on the day of an event. It is gone: teams do not drive with Torque at an event at all, so the switch only suggested otherwise. On the day, close Torque before you queue, and use your Driver Hub for inspection and matches.

## Each feature

| Torque feature | Where it is allowed | Rule | What Torque does |
|---|---|---|---|
| Drive | Off-venue. In the pits over USB (*reading*). Never in a match or at inspection | R901, R902, R704.D, I301 | Drive says it is for practice. Not used at the event |
| Live debug and Camera streaming | Off-venue. In the pits over USB (*reading*) | R704.D, Q&A QA26 | Not used at the event |
| Saving configurations, putting code on the robot, ADB | The pits, by USB. No rule bans them, and the manual expects programming laptops | R704.C, T405.E | USB first everywhere |
| Torque Debug left on the robot | Allowed. Custom code is fine, and nothing covers a program that is left listed. Torque switches it off (`@Disabled`, so no Driver Station lists it) once you leave Setup, Calibrate and Simulate | R304, I303.D | Do not run it at an event: while it runs it listens on the hub's Wi-Fi as well as USB, streams, and moves things on command (and holds one empty servo port at 1500 µs to keep servo power on) |
| Servo Test | The pits, by USB | R704.D (Wi-Fi only) | USB only. Its own op mode (TorqueServoTest.java, not Torque Debug) plays the pulse from Torque's slider (0-2500 µs, written over USB) on servo port 0, and turns the port off on STOP or when Torque goes quiet for 3 s. It opens no network port and streams nothing. While it is in use it shows in the op mode list as Torque_<day>_ServoTest, and Torque switches it off (`@Disabled`) once you leave Setup |
| USB takeover and holding the robot | Off-venue | R901, I301 | Not used at the event |
| Settings → Connect a robot to Wi-Fi | Away from events only, for practice. The manual does not speak about practice away from events. At an event the robot talks only to its Driver Station, over the Robot Controller's own Wi-Fi, a team may not set up Wi-Fi in the venue (a phone hotspot counts), and the Driver Station may remember only the robot's Wi-Fi | R704.A, R704.B, E301, R711.D | Puts a small file (TorqueWifi.java) on the Control Hub that joins it to a Wi-Fi the team names, such as a home router or a phone hotspot, and falls back to the robot's own Wi-Fi when that one is not there. The page says it is for practice only and to go back to the robot's own Wi-Fi before an event, and, once the plugged-in hub has passed the cable test, shows **Go back to the robot’s own Wi-Fi** if it has a Wi-Fi saved or Torque’s helper on it. Before you leave for an event, press it, switch the robot off and on, and check that the Driver Station connects |
| Torque's Wi-Fi link left on the robot (TorqueLink.java) | Not used at an event | R704.B, R704.D | Lets the Torque website reach the robot over the robot's own Wi-Fi. The website puts it on when a Control Hub that lacks it is connected over USB. It answers only Torque's own pages. Torque does not switch it off or take it off for an event (it takes it off only when it does not build). To take it off, delete `TorqueLink.java` in OnBot Java and build, after the last time you connect the hub to the Torque website over USB, because the website can put it back |
| Auto-configure and Save | Anywhere they are used | R701.C, R702 | Configure warns on a second Expansion Hub. A Limelight's USB row says a 3G is prohibited |
| Motors and servos on a robot | At most 8 of each, added up over every configuration used at an event | R503 | Configure warns above 8 in the configuration it shows. It cannot add up the others for you |
| Sensors on I2C and analog | There is no list of allowed sensors. They must be powered by the hub, keep stock firmware, and stay off USB | R607, R613, R702, R707, Q&A QA22, QA25 | See [I2C devices](I2C-DEVICES.md) |
| Lasers | Part of a sensor, rated Class 1 (or Exempt under IEC 62471), and not visible. We have not checked the AndyMark TOF's class | R710 | Check its data sheet |
| HuskyLens | I2C only. A straight REV cable can damage it, and a HuskyLens 2 must have its Wi-Fi off | Q&A QA26 | Its USB row says so |
| Blinkin and LED stick | Flashing above 5 Hz on the robot invites scrutiny, and a bright light that flashes faster than about 5 times a second may not be brought to an event | R202.J, E108.G | Debug's switch only turns them on and off |
| SPARK Mini | Allowed, 2 motors each, on main battery power | R505, R608 | None |
| Servos | At 6 V, at most 8 W and 4 A, or 1 A for a linear servo. Lowering limits in software does not make a servo legal | R502, R504.C | Applies to the Axon programmer too |
| A Bluetooth game controller on a laptop | Not in the venue | E301, Q&A QA16 | Use a wired one |
| Sounds | Quiet, in the pits (*reading*) | R202.B, E111 | Not used at the event |
| Generated autonomous and TeleOp code | Allowed | R304, G304.H, G305 | Not yet checked against G304.H's no motion after init rule |

**Worth asking.** No Q&A answers whether a USB-tethered tool that is not the Driver Station may be used in the pits. A Lead Coach can ask on the Q&A board. Until then, the pits row above is our reading, and what is sure is off-venue use.
