# Calibrate: what a person does by hand

This lists every step in Calibrate → Electronics and Calibrate → Mechanisms that needs a person, for every kind of device and mechanism Torque supports. It was read from the code at commit `bf7661d` on `testing`, as committed (`git show bf7661d:<path>`), not from a working tree that other work was changing at the time. Line numbers point at that commit, so they drift as the files change.

How to read it:

- **Where** is the place on screen, named as it is shown.
- **By hand** is what the person does.
- **Robot moves itself** says whether Torque drives a motor or servo during the step. "No" means only the person moves anything.

## Summary

### Calibrate → Electronics

| # | Where | By hand | Robot moves itself |
|---|---|---|---|
| E1 | Electronics → Before you start | Put the robot on a stand with its wheels off the ground, move every arm, lift and slide back to where it starts, then press Zero the encoders. | No |
| E2 | Electronics → Setup (chassis) | Pick the drivetrain and the drive motor on each wheel. On a swerve, also pick each steering servo and steering encoder. Press Use these. | No |
| E3 | Electronics → Setup → the board | Tap a motor or servo, then tap the reading it moves, to draw each link Torque could not guess. | No |
| E4 | Electronics → a motor | Pick Direction, Speed and Burst, press Move it, and watch what moved. | Yes, one motor for the burst |
| E5 | Electronics → a motor → Which way it turns | Say Yes, forward or No, backwards. On a steered wheel, point the wheel straight ahead by hand first. | Yes (the move in E4) |
| E6 | Electronics → a motor or servo → what changed | Press Link it on each reading that really belongs to it, or It has no sensor. | No |
| E7 | Electronics → a motor with no encoder cable | Watch it turn, then press It turned. | Yes |
| E8 | Electronics → a continuous servo | Pick Direction, Speed and Burst, press Move it, then link what changed. | Yes, a wake-up pulse and a burst |
| E9 | Electronics → a servo | Tick Enabled, pick From, To and Hold, press Move it, then link what changed. | Yes, From to To and back |
| E10 | Electronics → a sensor nothing turns | Press Watch for a game piece, then put a game piece in front of the sensor (or press the switch) within 30 s. | No |
| E11 | Electronics → a planned link → Check | Press Check, or Check with a game piece and put one in. If it came out backwards, decide whether to press Match the robot. | Yes, unless it is a game-piece link |
| E12 | Electronics → IMU, or a Pinpoint the robot turns by → Turn it left by hand | In the pop-up, stand behind the robot, keep it flat on the floor, turn it about a quarter turn to your left, and press Done. Turn it again when Torque asks. | No |
| E13 | The left-turn pop-up → a turn that disagrees | When a new turn says left is the other way from the one IMU tuning ran with, press Turn it again, or Keep it if you really turned it left. | No |
| E14 | Electronics → IMU → when the turn and Setup disagree | Fix the hub's facing in Setup → Mechanisms when Torque says it is wrong, then press Turn it left again. Do the same after changing the facing for any other reason. | No |
| E15 | Electronics → Pinpoint (with pods) | Press Watch while I move it, keep the robot still a moment, then roll the X pod and the Y pod by hand, or push the robot forward and then sideways. | No |
| E16 | Electronics → OTOS | Press Watch while I move it, keep it still a moment, then slide the robot a little forward and then sideways. | No |
| E17 | Electronics → any device → Skip this check | Decide to leave a device unchecked. | No |

### Calibrate → Mechanisms

| # | Where | By hand | Robot moves itself |
|---|---|---|---|
| M1 | Mechanisms → Control Hub | Plug the Control Hub in by USB-C or join its Wi-Fi, then press Set up from the Control Hub. | No |
| M2 | Mechanisms → Chassis → A name in Setup is not on the Control Hub | Match each missing name in Electronics, or change Setup. | No |
| M3 | Mechanisms → Chassis → Point the wheels straight (swerve) | Turn each pod by hand until its wheel points straight ahead, all the same way round, then press They all point straight. | No |
| M4 | Mechanisms → Chassis → a pod → Tune the steering (swerve) | Pick Allowed past the target and Allowed short of it, press Tune it · 2 min, and keep clear. | Yes, about two minutes |
| M5 | Mechanisms → Chassis → a pod → Turn left, Turn right (swerve) | Watch the wheel and say Yes or No, it went the other way. | Yes |
| M6 | Mechanisms → Chassis → All wheels together | For each of the four moves, watch every wheel and answer Yes, all of them or No, one did not. | Yes, every drive motor for about a second |
| M7 | Mechanisms → Chassis → IMU tuning → Run test | Pick A turn has to end within, put the robot on the floor with room to spin, and press Run test. If Torque does not know which way is left yet, it opens the left-turn pop-up first (E12). | Yes, turns on the spot |
| M8 | Mechanisms → Chassis → IMU tuning → when it turned right | Read what Torque saw, then press Swap the left and right drive motors (not on a kiwi) or Turn it left again, as the advice says, and press Run test again. | No (the next Run test does) |
| M9 | Mechanisms → Chassis → IMU tuning → Check it | Watch four quarter turns, then answer Yes, left first, and it stops on target, It turned right first, or It misses or wobbles. | Yes |
| M10 | Mechanisms → Position → Push it forward | Line the back of the robot up with a tile seam, press Start, push it straight forward 48 in, and press Done. | No |
| M11 | Mechanisms → Position → Push it left | Line one side up with a seam, press Start, push it straight left 48 in without turning, and press Done. | No |
| M12 | Mechanisms → Position → Spin it in place (not OTOS) | Press Start, turn the robot on the spot counterclockwise a few whole turns, keeping its centre still, and press Done. | No |
| M13 | Mechanisms → Position → Use | Read each result and press Use to keep the correction. | No |
| M14 | Mechanisms → a mechanism → Link | Pick which device in the configuration each part is, then press These are its ports. | No |
| M15 | Mechanisms → a mechanism → Direction | Press Run it briefly and watch, then say whether that was its positive way or backwards. | Yes, a short pulse |
| M16 | Mechanisms → a mechanism → Units | Type counts a turn, ratio, units, spool size and stages. Then press Mark here, move it a distance you can measure, type how far it went, and press Check. A part with an analog sensor instead needs two known angles, typed and captured. | No |
| M17 | Mechanisms → a mechanism → Zero | Put it where zero is (on its switch, against its stop, or at its start), press Set zero here, do that three times, and press Zero is good. | No |
| M18 | Mechanisms → a mechanism → Range | Move it slowly to each end, set the low and high limits a little inside the hard stops, and press Range is right. | No (or yes, if you drive it with its slider in Debug) |
| M19 | Mechanisms → a mechanism → Feedforward | Press Run the ramp, keep clear, and press Use these. | Yes, a slow ramp both ways |
| M20 | Mechanisms → a mechanism → Feedback | Suggest or type the gains, press Run the step on the robot, read the plot, and press It settles: use these. A servo with feedback has Check arrival and It arrives instead. | Yes |
| M21 | Mechanisms → a mechanism → Thresholds | Pick the reading, press Capture without with no piece (or released), then Capture with while holding a piece there (or pressing it), and press Use this threshold. | No |
| M22 | Mechanisms → a mechanism → Save | Press Save as calibrated. | No |
| M23 | Mechanisms → Settings the simulation runs on | Type the shooter's numbers, the hood angle for each flywheel speed, the turret's limits, the transfer and feeder times, each intake's times and servo positions, and each moving part's stops and positions. | No |

That is 17 manual steps in Electronics and 23 in Mechanisms, 40 in all. The Camera tab has 3 more (listed near the end), which are outside Electronics and Mechanisms.

## Which flow each kind of device gets

Electronics lists the motors, servos and continuous servos in the active configuration, plus every device Torque Debug gets a reading from (`devices`, `ui/sim-links.js:33`; `rows`, `ui/sim-links.js:328`). It sorts each one into a flow by its kind.

| Device | Electronics | Mechanisms |
|---|---|---|
| DC motor on a drive wheel | Motor flow (E4, E5, E6). Its answer goes to Setup and to Mechanisms. | All wheels together (M6), IMU tuning (M7 to M9) |
| DC motor on a mechanism (lift, arm, flywheel, roller…) | Motor flow (E4, E5, E6). Here forward means up for a lift, out for a slide, in for an intake. | Its mechanism's steps (M14 to M22) |
| DC motor with no encoder cable (Configure says so) | E7, It turned | Usually the blind template (see Mechanisms) |
| Positional servo (goBILDA, Axon MAX or MINI positional, Actuonix linear servo) | Servo flow (E9) | The servo-with-feedback template if it has a feedback wire, otherwise the blind template |
| Continuous servo (including Axon CR and swerve steering) | Continuous servo flow (E8) | A swerve's steering servo: M3, M4, M5. Otherwise its mechanism's steps. |
| External encoder on a motor port (REV Through Bore, quadrature) | Linked when the motor that turns it moves (E6). Torque warns when it counts on another motor's port. | Units (M16) |
| Analog absolute encoder, Axon feedback wire, REV Potentiometer | An analog reading, linked when its servo or motor moves (E6) | Units with two captured angles (M16) |
| Odometry pod on a motor port | Shown as a motor. Nothing in Electronics rolls it (see Gaps). | Position: M10, M11, M12 |
| Touch sensor, magnetic limit switch, limit switch, digital sensor | Linked when a motor moves the mechanism onto it, or with a game-piece watch (E10) | Zero on its switch (M17), Thresholds pressed and released (M21) |
| Colour sensor, distance sensor | A game-piece watch (E10) | Thresholds with and without a piece (M21) |
| Control Hub or Expansion Hub IMU | The left turn (E12, E13, E14) | How the hub is mounted is read from gravity with no step. Then IMU tuning (M7 to M9). |
| goBILDA Pinpoint with pods | E15. When the robot turns by its heading, also the left turn (E12). | Position (M10, M11, M12); IMU tuning (M7 to M9) when it gives the heading |
| goBILDA Pinpoint alone, with no pods | The left turn (E12, E13), as the robot's IMU | IMU tuning (M7 to M9) |
| SparkFun OTOS | E16 | Position (M10, M11 only) |
| Webcam, Limelight | Not in Electronics | Not in Mechanisms; see the Camera tab |
| OctoQuad, navX, LEDs | See Gaps | See Gaps |

## Electronics

### E1. Before you start: zero the encoders

- **Where:** Calibrate → Electronics, the line at the top of the page (`ui/sim-links.js:440-441`; the button is handled at `ui/sim-links.js:537`).
- **By hand:** Put the robot on a stand so its wheels are off the ground. Move every arm, lift and slide back to where it starts. Press Start live readings if they are not running, then press Zero the encoders.
- **Torque does:** It resets every motor's encoder (the `R` command in `src/onbot/TorqueDebug.java:354`). Every motor and servo check after this stays locked until it is done (`lockText`, `ui/sim-links.js:353`).
- **Robot moves itself:** No. The stand matters for every step that follows, except the left turn (E12), which is done on the floor.
- **Why by hand:** Torque cannot know where each mechanism's "start" is, and nothing on the robot can lift it off the floor.

### E2 and E3. The chassis and the board

- **Where:** Calibrate → Electronics → Setup, the first tile (`chassisHtml`, `ui/sim-links.js:408-417`; the board is `boardHtml`, `ui/sim-links.js:419-426`).
- **By hand:** Pick the Drivetrain (it is the same setting as Setup → Mechanisms). For each wheel, pick its drive motor. On a swerve, also pick its steering servo and steering encoder. Press Use these to put the planned links on the board. Add what Debug found (n) and Add the mechanisms' links (n) add more links when they show. On the board, tap a cause (a motor, a servo, or A game piece) and then the reading it moves to draw a link Torque could not guess.
- **Torque does:** It guesses the wheels from the motors' names (`guessChassis`, `ui/sim-links.js:215`) and plans the links: each drive motor's own encoder, and each steering servo to its encoder (`chassisLinks`, `ui/sim-links.js:229`). No planned link counts until it has been seen to work in E4 or E11.
- **Robot moves itself:** No.
- **Why by hand:** Configuration names do not always say which wheel a motor drives.

### E4 to E7. A motor

- **Where:** Calibrate → Electronics → the motor's tile (`deviceHtml`, `ui/sim-links.js:366-383`; the move is `move` and `pulse`, `ui/sim-links.js:494-501` and `472-483`).
- **By hand:**
  - E4: Pick Direction, Speed and Burst, then press Move it.
  - E5 (`dirHtml`, `ui/sim-links.js:360-364`): After it moves, answer Did the wheel roll forward? (a drive motor) or Did it go forward? (any other motor) with Yes, forward or No, backwards. For a steered wheel, point it straight ahead by hand first. For a mechanism, forward means up for a lift, out for a slide and in for an intake. The answer is kept as the motor's reversed flag and encoder sign, and goes to Setup (`ui/sim-links.js:545-546`).
  - E6 (`seenHtml`, `ui/sim-links.js:343-352`): Torque lists every reading that changed. Press Link it on the ones that are really on this motor. If nothing changed, press It has no sensor, or try more speed or a longer burst.
  - E7: If Configure says the encoder cable is not plugged in, watch the motor and press It turned (`ui/sim-links.js:347` and `372-374`).
- **Torque does:** It runs the motor at the chosen power for the chosen time, resending the power so the watchdog keeps it alive. It watches every encoder, digital, analog and I2C reading, before and during the burst. A motor's own encoder counting, or the sensor of a planned link changing, checks itself off with no tap (`ui/sim-links.js:498-499`).
- **Robot moves itself:** Yes, one motor for the burst. Above 70% speed, Torque warns you to make sure nothing can hit a hard stop (`ui/sim-links.js:374`). Torque Debug cuts a motor that stalls (`STALL_MS`, `src/onbot/TorqueDebug.java:95-97`), and stops every output if Torque goes quiet for 300 ms (`WATCHDOG_MS`, `src/onbot/TorqueDebug.java:94`).
- **Why by hand:** An encoder counts up or down, but only a person can see which way the wheel or mechanism really went.

### E8. A continuous servo

- **Where:** Calibrate → Electronics → the continuous servo's tile (`ui/sim-links.js:371-374`).
- **By hand:** Pick Direction, Speed and Burst, press Move it, and then link what changed or press It has no sensor (E6). There is no forward question for a continuous servo. Its direction is settled later in Mechanisms → Direction, or by swerve's Turn left and Turn right.
- **Torque does:** It sends a short wake-up pulse, then the burst (`ui/sim-links.js:474`).
- **Robot moves itself:** Yes.

### E9. A positional servo (Axon and linear servos too)

- **Where:** Calibrate → Electronics → the servo's tile (`ui/sim-links.js:375-377`).
- **By hand:** Tick Enabled, and the servo goes to From and holds there. Pick From, To and Hold, then press Move it. Link what changed (E6). An Axon's feedback wire is an analog reading, and you link it here.
- **Torque does:** It sends the servo from From to To and back (`ui/sim-links.js:473-481`).
- **Robot moves itself:** Yes. Ticking Enabled alone already moves the servo to From.

### E10. A sensor nothing turns

- **Where:** Calibrate → Electronics → any colour, distance, touch, digital or analog sensor that no link reaches (`ui/sim-links.js:379-380`).
- **By hand:** Press Watch for a game piece. Keep everything still while Torque takes its first reading, then put a game piece where the sensor should see it within 30 s. The words only mention a game piece, but pressing a touch or limit switch by hand during the watch works the same way. A home switch is usually linked instead by moving the motor that drives the mechanism onto it (E4).
- **Torque does:** It reads every sensor, then stops as soon as one changes, and lists what changed for you to link (E6).
- **Robot moves itself:** No.
- **Why by hand:** No motor puts a game piece in.

### E11. Checking a planned link

- **Where:** Calibrate → Electronics → Its links → Check (`linkHtml`, `ui/sim-links.js:339-342`; `check`, `ui/sim-links.js:517-524`).
- **By hand:** Press Check (or Check with a game piece and put one in). If the result is backwards, decide which is right. If the robot is right, press Match the robot. If the link is right, fix the motor's direction or its wiring.
- **Robot moves itself:** Yes, unless it is a game-piece link.

### E12. Turn the robot left by hand

- **Where:** Calibrate → Electronics → the IMU's tile, or a Pinpoint's (`leftHtml` and `handHtml`, `ui/sim-links.js:393-399`; the press, `leftMove`, `ui/sim-links.js:513-516`; the pop-up, `leftDialog`, `ui/sim-links.js:569-597`). Three devices get it:
  - The Control Hub's or an Expansion Hub's IMU. Its button is Turn it left by hand.
  - A Pinpoint alone, with no pods. It is the robot's IMU, so it gets the same button instead of a watch (`handKind`, `ui/sim-links.js:386`).
  - A Pinpoint with pods, when Setup's position sensing turns the robot by its heading. Under its pod check there is a Which way is left section with the same button (`ui/sim-links.js:399`). The pod check alone ticks this Pinpoint off, but IMU tuning asks for the turn when it has none (M7).
- **By hand:**
  1. Press Start live readings if they are not running. The button stays off until they are.
  2. Press Turn it left by hand (Turn it left again once there is a turn). A pop-up called Turn the robot to its left opens.
  3. Stand behind the robot, facing the way it faces. Keep it flat on the floor and turn it about a quarter turn to your left. The pop-up shows how far it has turned so far.
  4. Press Done (or Enter). Cancel (or Esc) closes it and keeps nothing.
- **When Torque asks again:** Done keeps nothing, and the pop-up stays open with a line that says what to do, when:
  - There is no reading from the robot yet, or none from this device. It says to wait, or to check that the device is in the active configuration.
  - The robot tipped. If another of the hub's axes turned more than half as far as the main one, it says the robot tipped and to keep it flat and turn it left again. It starts measuring again from where the robot is now.
  - The turn is too small. Under 3° it says it has hardly changed. Under 20° it says how far it has turned so far and to keep turning, about a quarter turn in all.
  - The gyro and the yaw disagree. On a hub turned about its logo axis, the turn rate and the heading both say which way it went. If they say opposite ways, Torque keeps nothing, says they disagreed, and asks for the turn again from where the robot is now.
- **Torque does:** It takes the gyro's offset from the readings at rest before the turn, and adds up only the turn itself, so waiting before or after adds nothing (`leftTurn`, `ui/sim-links.js:116-151`). It fills a gap in the readings from the yaw. Torque Debug reads a hub's IMU as if it lay logo up and USB forward (`src/onbot/TorqueDebug.java:224-227`), so Torque finds which of the hub's own axes points up through the robot from the turn, and which way that axis counts a turn to the left. It keeps that in one record, which IMU tuning, the live heading, Spin it in place and the exported code all read (`leftOf` and `keepLeft`, `ui/sim-links.js:171-175`). The tile then says Torque knows which way is left, which axis it reads, and which way that counts a left and a right turn (`leftWords`, `ui/sim-links.js:188-197`).
- **A robot tuned before this step existed:** Torque carries over which way is left from its earlier IMU tuning (`leftFor` and `leftSync`, `ui/sim-chassis-cal.js:30-36` and `90-94`). The tile says so, and the IMU is not ticked off until you turn it left by hand to confirm (`turnedLeft`, `ui/sim-links.js:262`).
- **Robot moves itself:** No. The person turns it.
- **Why by hand:** Nothing on the robot can turn it a known way before the heading is trusted, and driving it would mix up a motor mistake with an IMU mistake.

### E13. A second turn that disagrees

- **Where:** The left-turn pop-up, from Electronics (E12) or from IMU tuning (M7, M8) (`ui/sim-links.js:588-592`; the test, `leftFlips`, `ui/sim-links.js:178-179`).
- **When:** IMU tuning has already landed with the turn you made before, and the new turn says the heading counts left the other way.
- **By hand:** The pop-up says this turn disagrees with the one Torque tuned with, and shows three buttons. If you really turned it to your left, press Keep it, then press Run test again in Calibrate → Mechanisms → IMU tuning. If not, press Turn it again and make the turn again in the same pop-up. Cancel keeps nothing.
- **Torque does:** On Keep it, it keeps the new turn and marks IMU tuning as changed (`leftChanged`, `ui/sim-links.js:182`). IMU tuning's check no longer counts, and Check it and the IMU turn test in Calibrate → Mechanisms wait until Run test has run again (M7).
- **Robot moves itself:** No.

### E14. When the turn and Setup's hub facing disagree

- **Where:** Calibrate → Electronics → IMU, under the turn's result, and Calibrate → Mechanisms → IMU tuning (`leftWords`, `ui/sim-links.js:188-197`; `staleIn`, `ui/sim-links.js:157-163`).
- **By hand:**
  - The turn says Setup's facing is wrong. If Setup → Mechanisms has a different hub axis pointing up than the turn found, the note says the hub's facing in Setup is probably wrong and what the turn says it is. Change it on the Control Hub card in Setup → Mechanisms. If Setup has the hub upside down, the note says so, and until you change it Torque counts the heading the other way round.
  - The record is out of date. A turn keeps Setup's facing of the Control Hub from when it was made. When that facing changes in Setup → Mechanisms, for any reason including the fix above, the tile says the facing changed since you turned the robot left. Press Turn it left again and repeat E12.
- **Torque does:** An out-of-date record counts as no turn at all. The IMU is no longer ticked off, nothing is worked out from it, and IMU tuning asks for the turn before Run test goes on (M7). While Setup has another axis pointing up, Run test waits until the facing in Setup matches the turn (`FACING`, `ui/sim-chassis-cal.js:730-733`).
- **Robot moves itself:** No.

### E15 and E16. Pinpoint and OTOS

- **Where:** Calibrate → Electronics → the Pinpoint or OTOS tile (`HAND_SAY`, `ui/sim-links.js:387-388`; `podsHtml`, `ui/sim-links.js:400-403`; `handMove`, `ui/sim-links.js:504-511`; what must change, `BY_HAND`, `ui/sim-links.js:97-99`).
- **By hand:**
  - E15, Pinpoint with pods: Press Watch while I move it and keep the robot still a moment. Then roll the X (forward) pod and the Y (sideways) pod by hand, or push the robot forward and then sideways. Both pods must count.
  - E16, OTOS: Press Watch while I move it, keep it still, then slide the robot a little forward and then sideways. Any of X, Y or heading changing passes.
- **Torque does:** It reads at rest, watches for up to 30 s, and stops one second after what it needs has changed. It shows each reading before and after, and turns the Pinpoint's own status into words (`PINPOINT_STATUS`, `ui/sim-links.js:111`).
- **Robot moves itself:** No.
- **Why by hand:** Nothing on the robot turns a pod or slides the OTOS over the floor while it sits on a stand.

### E17. Skip this check

- **Where:** Calibrate → Electronics → any device's header (`ui/sim-links.js:369`).
- **By hand:** Decide to leave a device unchecked. It then counts as done.

## Mechanisms: the robot and the chassis

The list on the left runs in order: Control Hub, the chassis steps, Position, each mechanism, Simulation settings, then Use it (`mechParts`, `ui/simulation.js:4745-4760`). The chassis steps unlock one at a time (`states`, `ui/sim-chassis-cal.js:412-415`).

What a chassis gets depends on its drivetrain (`DRIVE_SLOTS`, `ui/sim-hardware.js:221-224`):

- **Mecanum, X-drive, tank (2 or 4 motors), kiwi:** All wheels together (M6), then IMU tuning (M7 to M9). The drive motors' directions come from Electronics (E5). A tank turns left and right instead of sliding (`togetherMoves`, `ui/sim-chassis-cal.js:67-72`).
- **Swerve (2, 3 or 4 modules, steered by continuous servos or by motors):** Point the wheels straight (M3), then each pod (M4, M5), then All wheels together (M6). These get no IMU tuning (see Gaps). A pod a motor steers has no Tune the steering: Torque's tuner drives continuous servos only, so the pod is ready once it turned left and right, and the TeleOp gives it the gentle starting numbers.
- **Differential swerve (2, 3 or 4 modules):** No module steps and no IMU tuning (see Gaps).

### M1. Control Hub

- **Where:** Calibrate → Mechanisms → Control Hub (`ui/simulation.js:389`; the comparison table, `hubCompareHtml`, `ui/simulation.js:4583-4592`).
- **By hand:** Plug the Control Hub into the computer with a USB-C cable, or join its Wi-Fi. Press Set up from the Control Hub. If parts are missing, add them in Setup → Configure or take them out of Setup → Mechanisms.
- **Robot moves itself:** No.

### M2. A name in Setup is not on the Control Hub

- **Where:** Calibrate → Mechanisms → Chassis, shown only when names are missing (`bGone`, `ui/sim-chassis-cal.js:427`).
- **By hand:** Press Match them in Electronics and pick the real devices there, or Change it in Setup.
- **Robot moves itself:** No.

### M3. Point the wheels straight (swerve)

- **Where:** Calibrate → Mechanisms → Chassis → Point the wheels straight (`bSteer`, `ui/sim-chassis-cal.js:465-467`; it is saved at `ui/sim-chassis-cal.js:800-801`).
- **By hand:** Turn each pod by hand until its wheel points straight ahead, all the same way round (gears on the same side), then press They all point straight.
- **Torque does:** It keeps each absolute encoder's voltage as that pod's zero.
- **Robot moves itself:** No.
- **Why by hand:** An absolute encoder's zero depends on how it was mounted, and only a person can see that a wheel is truly straight.

### M4 and M5. Each swerve pod

- **Where:** Calibrate → Mechanisms → Chassis → the pod's step (`bPod` and `check`, `ui/sim-chassis-cal.js:443` and `429-435`; the tune, `tune` and `tuneBody`, `ui/sim-chassis-cal.js:553-673`; the answers, `answer`, `ui/sim-chassis-cal.js:776-780`).
- **By hand:**
  - M4: Pick Allowed past the target and Allowed short of it, press Tune it · 2 min, and keep clear.
  - M5: Press Turn it left, look at the wheel, and answer Yes, left or No, it went right. Then do the same with Turn it right. On No, Torque swaps that pod's directions, and you check again.
  - The pod's drive motor is checked in Electronics (E5). A button sends you there.
- **Torque does:** M4 measures the pod's friction and speed both ways, then snaps it to 90°, 45° and 30° each way, faster each time, and keeps the fastest gains that land and hold. It stops by itself if the live readings stop for 3 s.
- **Robot moves itself:** Yes. The step says to put the robot on a stand so its wheels are off the ground (`ui/sim-chassis-cal.js:442`).
- **Why by hand (M5):** The encoder says the wheel reached a quarter turn. Only a person can see whether that was to the robot's left.

### M6. All wheels together

- **Where:** Calibrate → Mechanisms → Chassis → All wheels together (`ui/sim-chassis-cal.js:445-453`; the move, `goMove`, `ui/sim-chassis-cal.js:686-690`; the answer, `answerMove`, `ui/sim-chassis-cal.js:691`).
- **By hand:** For each of Drive forward, Drive backward, Slide left or Turn left, and Slide right or Turn right, press the button, watch every wheel, and answer Yes, all of them or No, one did not. On No, recheck that motor in Electronics. This step stays locked until every drive motor's direction is answered in Electronics.
- **Torque does:** It drives every wheel at a third of its power for about a second. On a swerve, it first points every pod the way it goes.
- **Robot moves itself:** Yes. Keep it on the stand.

### M7. IMU tuning → Run test

- **Where:** Calibrate → Mechanisms → Chassis → IMU tuning (`bImu`, `ui/sim-chassis-cal.js:496-501`; the press, `runTest`, `tuneOrHold` and `askLeft`, `ui/sim-chassis-cal.js:727-742`; the run, `runTurn`, `ui/sim-chassis-cal.js:720-724`; the result, `takeTurnResult`, `ui/sim-chassis-cal.js:696-704`; on the robot, `tune`, `src/onbot/TorqueDebug.java:1219-1289`).
- **By hand:** Pick A turn has to end within. Put the robot on the floor with room to spin, and press Run test (Run test again once there is a tuning). That is the only hand step, unless Torque needs the left turn first.
- **When Torque needs the turn first:** If there is no left turn for the heading sensor, or it is out of date (E14), the step says so, and Run test opens the same pop-up as Electronics (E12, and E13 if it disagrees). The step shows Turn the robot to its left by hand, as the pop-up says, with a Cancel button. Once you press Done and the turn is kept, the tuning starts by itself. If the turn says Setup has another of the hub's axes pointing up, Run test waits until you fix the facing in Setup → Mechanisms (E14).
- **Torque does:**
  - If live readings are not running, it starts them and waits. If it cannot reach the robot, it says to check that it is on and connected, then press Run test again.
  - Torque Debug first turns the robot at 30% to see which way the heading counts, then finds the least power that turns it.
  - It then tries powers from 100% down to 50%, 5% at a time. At each power it makes three rounds of four quarter turns (left, back, right, back), and keeps the first power that ends every turn within A turn has to end within. The step shows each power's row as it goes.
  - Inside the tuning, a turn that heads the wrong way only fails that power (the runaway stop, below). If every power had one, it keeps none and says the drive motors may be on the wrong wheels, or the IMU or Pinpoint may count a turn the other way from your turn by hand (`src/onbot/TorqueDebug.java:1285-1287`).
  - A new tuning clears the old check, so Check it (M9) has to be answered again. It also clears a hold from E13.
- **The runaway stop:** In Torque Debug, a turn stops when the heading moves more than 20° away from where it started, the opposite way from the target, before it has got halfway there, on two readings in a row. One bad reading never trips it, and an overshoot never does (`turnTo`, `src/onbot/TorqueDebug.java:1135-1161`). In Check it (M9) and in the IMU turn test in Calibrate → Mechanisms, this stops the whole run and says the robot turned away from where it was asked to go (`RUNAWAY`, `src/onbot/TorqueDebug.java:1067`). Torque then shows the turned-right advice (M8) (`endTurn`, `ui/sim-chassis-cal.js:743-745`).
- **Robot moves itself:** Yes, it spins on the spot on the floor. The robot needs room to turn, and the person keeps clear. Stop ends it.
- **Applies to:** Robots whose heading comes from the Control Hub's IMU (drive encoders, odometry pods, IMU only) or from a Pinpoint (`imuTuned`, `ui/sim-chassis-cal.js:95-100`), and only those with no steering encoders (`ui/sim-chassis-cal.js:414`).

### M8. IMU tuning → when it turned right

- **Where:** Calibrate → Mechanisms → Chassis → IMU tuning, under the result (`rightText` and `rightSaid`, `ui/sim-chassis-cal.js:484-495`; the swap, `swapSides`, `ui/sim-chassis-cal.js:759`; `canSwap`, `ui/sim-chassis-cal.js:82-85`).
- **When:** Asked to turn left, the robot turned right. Torque sees this three ways: the tuning's first turn counted backwards, the runaway stop ended a check or turn test, or you answered It turned right first in Check it (M9).
- **By hand:** Read what Torque saw and what may cause it, then do what the step says:
  - When the tuning or a runaway saw it, the drive motors may be swapped in Setup → Configure, the turn by hand may have gone to the right, or the hub may have been turned round on the robot since. If the motors are swapped, press Swap the left and right drive motors, then press Run test again. Pressing the swap a second time puts them back. If the turn by hand went the wrong way, press Turn it left again.
  - When the check landed every turn but went right first, both the record of which way is left and the drive motors are the wrong way round. Press Turn it left again, then Swap the left and right drive motors, then Run test again.
  - On a kiwi (and any drivetrain where a drive motor has no partner on the other side), there is no swap button. The step says to check which motor is on each wheel in Calibrate → Electronics instead.
- **Torque does:** It changes nothing by itself. The swap is your choice, and Torque says which motors it swapped in Setup → Configure. Until Run test runs again and turns left, Check it is held. Its place says Check it waits until the robot turns left when asked, and the IMU turn test in Calibrate → Mechanisms waits too (`held`, `ui/sim-chassis-cal.js:716-719`).
- **Robot moves itself:** No. The next Run test does.

### M9. IMU tuning → Check it

- **Where:** Calibrate → Mechanisms → Chassis → IMU tuning → Check it (`checkBody`, `ui/sim-chassis-cal.js:477-478`; the answers, `answerCheck` and `mirrored`, `ui/sim-chassis-cal.js:757` and `764-766`; on the robot, `check`, `src/onbot/TorqueDebug.java:1178-1195`). It shows once a tuning has landed.
- **By hand:** Press Check it · 4 quarter turns. Watch the robot turn left, back, right and back with the numbers your code will use. Its first turn should be to its left, counterclockwise seen from above. Then answer:
  - Yes, left first, and it stops on target. The step is done.
  - It turned right first. Torque shows the turned-right advice (M8).
  - It misses or wobbles. Torque says to run the tuning again and check it again, and to allow a degree or two more first if it never stops on target.
- **Robot moves itself:** Yes. The runaway stop ends the check early if a turn heads the wrong way.
- **Why by hand:** The IMU reads its own turns. Only a person can see whether the robot really faces the way the heading says.

### M10 to M13. Position (odometry pods, Pinpoint, OTOS)

- **Where:** Calibrate → Mechanisms → Position (`STEPS`, `ui/sim-sensor-cal.js:116-120`; `paint`, `ui/sim-sensor-cal.js:157`; the maths, `finish` and `use`, `ui/sim-sensor-cal.js:77-101`). It shows only for two pods, three pods, a Pinpoint with pods or an OTOS. Drive encoders and IMU-only robots get a line saying there is nothing to calibrate.
- **By hand:**
  - M10, Push it forward: Line the back of the robot up with a tile seam, press Start, push it straight forward 48 in (two tiles), and press Done.
  - M11, Push it left: Line one side up with a tile seam, press Start, push it straight left 48 in without turning, and press Done.
  - M12, Spin it in place (pods and Pinpoint, not OTOS): Press Start, turn it on the spot counterclockwise a few whole turns (5 is plenty), keeping its centre where it was, and press Done. The page says to do IMU tuning first, because the spin uses the heading. Torque reads the heading the way the left turn (E12) says, so a left turn counts up (`headingOf` and `begin`, `ui/sim-sensor-cal.js:35-38` and `62-63`).
  - M13: Read each result and press Use to keep it.
- **Torque does:** It works out which way each pod counts and its scale, the OTOS's linear scalar, and where each pod sits from the turn centre.
- **Robot moves itself:** No. The robot is on the floor and the person pushes it.
- **Why by hand:** The known distance is the tiles. Driving the robot would bring in wheel slip, which is what is being measured against.

### No manual step: the hub's mounting and drift

While live readings run with the robot sitting still, Torque reads how each hub is mounted from gravity (`mountStart`, `ui/sim-sensor-cal.js:141-151`, started at `ui/sim-sensor-cal.js:160`). It also measures heading drift over 30 s in which the robot is not turned (`driftWatch`, `ui/sim-sensor-cal.js:71-75`). Neither has a button, and neither is shown at `bf7661d` (see Gaps).

## Mechanisms: each mechanism

Each mechanism from Setup → Mechanisms gets a row of steps, called gates in the code. Each gate opens once the one before it passes (`calGates`, `ui/simulation.js:4897-4914`; each gate's panel, `calPanel`, `ui/simulation.js:4916-4964`). The list comes from the game's shooters and intakes, plus every moving part in the robot's model that has an actuator (`calMechList`, `ui/simulation.js:4860-4872`).

Which gates a mechanism gets follows its template. The template is picked from the mechanism's type, then changed by what its wiring can measure (`TEMPLATES`, `TYPE_TEMPLATE` and `templateOf`, `ui/sim-tune.js:47-73`). For example, a lift with no encoder becomes blind, and a claw servo with a feedback wire becomes servo-with-feedback. A mechanism that has sensors but nothing measuring its motion becomes threshold sensing (`ui/simulation.js:4863`).

| Template | Types (from `ui/sim-mechanism-types.js`) | Manual gates |
|---|---|---|
| Gravity-loaded position | Lift, scissor lift, lead screw, rack and pinion, double reverse four-bar, arm, pivoting slide, elbow, four-bar, virtual four-bar, transfer arm, catapult, hang hook, winch, tape measure, forks, stilts, righting arm, capping arm, pivoting shooter, your own pivot | Link, Direction, Units, Zero, Range, Feedforward (with gravity), Feedback, Save |
| Free or wrapping position | Linear slide, turret, spindexer, Geneva indexer, swerve steering (as a part), base or waist, SCARA joint, gantry, delta arm, your own slide | The same as gravity-loaded, with a friction-only Feedforward |
| Velocity | Flywheel, roller intake, roller claw, conveyor, feeder wheels, spinner, spindle, propeller, your own spinner | Link, Direction, Units, Feedforward (five speeds), Feedback, Save |
| Servo with feedback | Claw, parallel gripper, drop-down intake, wrist, wrist roll, differential wrist, kicker, gate, linkage extension, hood, mini turret, neck, finger, fold-out arm, Stewart leg | Link, Direction, Units, Zero, Range, Feedback (Check arrival), Save |
| Blind actuator | Bucket, spring launcher, brake or ratchet, retracting odometry, hip, knee, ankle, car-like steering, piston, suction gripper, goal grabber, hopper, diverter, ramp, knocker arm, sweeper arm, pole guide, dropper, button pusher, shifter, drop-down wheels | Link, Direction ("you are the sensor"), Range, Save |
| Threshold sensing | Passive gripper, and any mechanism with sensors but no feedback | Link, Thresholds, Save |
| Drivetrain and localization | Drive wheel, odometry pod, camera pan or tilt | Link, Direction ("The guided check passed"), Save |

Thresholds (M21) is added to any template whose mechanism has a piece or home sensor, or a colour, distance, touch, limit or magnetic sensor (`calDeps`, `ui/simulation.js:4874-4875`). Pneumatics, propellers and suction are marked not FTC-legal and are for simulation only (`ILLEGAL`, `ui/sim-tune.js:65`).

The mechanism library (`ui/sim-mech-library-data.js`) only supplies starting numbers for these types, marked as estimates. It adds no Calibrate step of its own.

### M14. Link

- **Where:** Calibrate → Mechanisms → the mechanism → Link (`ui/simulation.js:4920-4923`).
- **By hand:** For each part Setup lists, pick the device in the robot's configuration that it is, then press These are its ports. If the device is not there, use Change what it runs on in Setup or Add a device in Configure.
- **Robot moves itself:** No.

### M15. Direction

- **Where:** Calibrate → Mechanisms → the mechanism → Direction (`ui/simulation.js:4924-4928`; the pulse, `ui/simulation.js:5018`; the answer, `ui/simulation.js:5019`).
- **By hand:** Press Run it briefly and watch (or Move it a little and watch for a servo), then answer That's its positive way (up, spinning to shoot or take in, or out, open or left, by template) or That was backwards. A blind actuator has no sensor, so you are the sensor. For the drivetrain-and-localization template, you press The guided check passed.
- **Torque does:** It runs a motor or continuous servo at 25% power for 0.4 s, or moves a servo to 0.6, and watches every input. It picks the reading that moved most as this mechanism's sensor.
- **Robot moves itself:** Yes, a short pulse. It needs live readings and asks for the robot on a stand (`calNeedLive`, `ui/simulation.js:4896`).

### M16. Units

- **Where:** Calibrate → Mechanisms → the mechanism → Units (`ui/simulation.js:4929-4936`; the actions, `ui/simulation.js:5020-5025`).
- **By hand:**
  - With an encoder: Check or type Counts a sensor turn and Sensor turns per mechanism turn. Pick Degrees or Millimetres. For millimetres, type the spool or pulley diameter and the cascade stages. To check it, press Mark here, move the mechanism a distance you can measure, type It really moved, and press Check. If it is more than 2% off, Use the measured ratio corrects it.
  - With an analog sensor (absolute encoder, Axon feedback, potentiometer): Move it to a known angle, type it as First angle, and press Capture the first. Do the same for Second angle, well apart from the first.
  - Press Use these units.
- **Robot moves itself:** No. The person moves it, by hand or with its slider in Setup → Debug.
- **Why by hand:** Gear ratios, spool sizes and true angles are on the robot, not in the configuration.

### M17. Zero

- **Where:** Calibrate → Mechanisms → the mechanism → Zero (`ui/simulation.js:4937-4939` and `5026`).
- **By hand:** Put the mechanism where zero is: on its home switch, where its absolute sensor should read 0, or where it starts (or gently against its stop). Press Set zero here, do it three times to show it repeats, then press Zero is good.
- **Robot moves itself:** No.

### M18. Range

- **Where:** Calibrate → Mechanisms → the mechanism → Range (`ui/simulation.js:4940-4942` and `5027`).
- **By hand:** Move it slowly to each end, by hand or by holding its slider in Setup → Debug. Press Set low limit here and Set high limit here a little inside each hard stop, then press Range is right.
- **Robot moves itself:** Only if you drive it from Debug.
- **Why by hand:** Running into a hard stop to find it can break the mechanism.

### M19. Feedforward

- **Where:** Calibrate → Mechanisms → the mechanism → Feedforward (`ui/simulation.js:4943-4946`; `calRamp`, `ui/simulation.js:4981-4995`).
- **By hand:** Press Run the ramp, keep clear, and press Use these when the fit is good (R² of 0.95 or better).
- **Torque does:** For a velocity mechanism, it runs at five powers from 20% to 80% and fits kS and kV. For a position mechanism, it raises the power 1% at a time until the mechanism moves up, then lowers it until it moves down, and works out kG and kS. It stops at the Range limits.
- **Robot moves itself:** Yes, up to 80% power. Keep hands clear.

### M20. Feedback

- **Where:** Calibrate → Mechanisms → the mechanism → Feedback (`ui/simulation.js:4947-4952`; `calStep`, `ui/simulation.js:4997-5005`; arrival, `ui/simulation.js:5031-5032`).
- **By hand:**
  - Motor: Press Suggest gains or type kP, kI, kD (and kF, kS and kG where shown), the tolerance and the step's from and to. Press Run the step on the robot, compare the robot's line with the simulated one on the plot, and press It settles: use these.
  - Servo with feedback: Type the tolerance, press Check arrival, and press It arrives.
- **Torque does:** Torque Debug runs its own loop to the target and records 3 s of readings. For a servo, it sends it to 0.3 and to 0.7 and checks that its feedback holds still at each.
- **Robot moves itself:** Yes.

### M21. Thresholds

- **Where:** Calibrate → Mechanisms → the mechanism → Thresholds (`ui/simulation.js:4953-4956` and `5035-5036`).
- **By hand:** Pick the Reading. Press Capture without with no piece there (or the switch released), then Capture with while holding a piece where it belongs (or the switch pressed). Each capture takes one second. If the two groups do not overlap, press Use this threshold. If they overlap, move the sensor closer or change its gain.
- **Robot moves itself:** No.
- **Why by hand:** Someone has to put the game piece in.

### M22. Save

- **Where:** Calibrate → Mechanisms → the mechanism → Save (`ui/simulation.js:4957-4961` and `5037`).
- **By hand:** Press Save as calibrated. Show the constants file gives the Java to copy. Torque records the battery voltage and the date.
- **Robot moves itself:** No.

### M23. Settings the simulation runs on

- **Where:** Calibrate → Mechanisms → Simulation settings (`calMechanisms`, `ui/simulation.js:4713-4739`).
- **By hand:** These are typed numbers, and nothing measures them for you:
  - Shooter: Target speed, Encoder ticks a turn, Spin-up time, At speed within, Speed lost each shot, Hood angle. Also the Hood angle by flywheel speed points: an RPM, a hood angle and a servo position each, found by taking test shots (`ui/simulation.js:4720-4727`).
  - Turret: Turn speed, Furthest right, Furthest left, and ticks a degree or the servo's centre and travel (`ui/simulation.js:4729`).
  - Transfer and feeder: Intake to shooter, Next piece up, Feeder power, Push time, and each servo feeder's feed and rest positions (`ui/simulation.js:4731`).
  - Each intake: Roller power, and for a ramp or kicker, its times and servo positions down and up (`ui/simulation.js:4732`).
  - Moving parts: Low stop, High stop, Speed and each named position (`ui/simulation.js:4737`).
- **Robot moves itself:** No.

## Nearby: Calibrate → Camera

Cameras are not in Electronics or Mechanisms. They have their own tab, and the USB devices list is in Setup → Debug (`ui/simulation.js:386`, `4891`). For reference, these are its by-hand steps:

| Where | By hand | Robot moves itself |
|---|---|---|
| Camera → Find the best settings (`ui/sim-camera.js:341`, `332-336`) | Hold an AprilTag where the robot will see it before pressing. | No (only the camera's settings change) |
| Camera → Measure this lens (`ui/sim-camera.js:343-346`) | Hold one full-size tag flat and square to the camera, measure from the lens to the tag with a tape measure, type the distance, press Measure and hold still. | No |
| Camera → Limelight (`LIME_STEPS`, `ui/sim-camera.js:132`) | Calibrate it in the Limelight's own web page: print a ChArUco board, take 25 to 50 snapshots, aim for under 1 pixel of error, then plug it back into the blue port. | No |

The USB devices list in Setup → Debug numbers what a student has to do for each device, such as moving it to the blue port (`steps`, `ui/sim-usb-devices.js:26`).

## Gaps

These are kinds that Calibrate offers no step for, or places where the code says something is not built. They were read from the code, not tried on a robot.

1. **Differential swerve has no module steps.** Torque cannot write its TeleOp yet, because each module's angle from its two motors is not built (`ui/sim-chassis-teleop.js:409`). It gets no Point the wheels straight and no pod steps, and it is not offered IMU tuning, which would turn it with the mecanum mix, not how a differential module turns.
2. **No swerve gets IMU tuning.** The step is left out for every swerve and differential swerve, so their turning in autonomous is never tuned on the robot (`ui/sim-chassis-cal.js:414` and `817`).
3. **An OTOS's heading is never calibrated.** IMU tuning and the left turn only cover a hub IMU or a Pinpoint (`imuTuned`, `ui/sim-chassis-cal.js:95-100`). The Spin it off a wall step that would set the OTOS's angular scalar exists, but its section is not drawn (`STEPS.turns`, `ui/sim-sensor-cal.js:117`; left out at `ui/sim-sensor-cal.js:164`).
4. **A hub mounting that gravity cannot decide has nowhere to show.** The buttons to pick it, and the drift result, are in the heading section, which is not drawn (`mountHtml`, `ui/sim-sensor-cal.js:152-156`; left out at `ui/sim-sensor-cal.js:164`). The left turn (E14) now catches a wrong facing in Setup, but not a tilted hub.
5. **How far it rolls and Where it is on the field are built but not offered.** Their steps exist (`bRoll`, `ui/sim-chassis-cal.js:504`; `b3`, `ui/sim-chassis-cal.js:455`), but `states` never lists them (`ui/sim-chassis-cal.js:412-415`). Drive-encoder robots therefore keep the motor's and wheel's nominal ticks an inch.
6. **Odometry pods on motor ports get no check in Electronics.** A pod on a motor port shows as a motor, and Move it does nothing a pod can feel (`BY_HAND`, `ui/sim-links.js:97-99`). Pods are only checked later, in Mechanisms → Position.
7. **OctoQuad readings never arrive.** Electronics expects eight encoder readings from an OctoQuad (`I2C.octoquad`, `ui/sim-links.js:29`), but Torque Debug files it as "other" with no readings (`src/onbot/TorqueDebug.java:235`). Its check cannot pass, so you can only skip it.
8. **navX and other I2C gyros are not read.** Torque Debug reads only devices of the SDK's `IMU` class as an IMU (`src/onbot/TorqueDebug.java:224`), and anything else on I2C becomes "other" (`src/onbot/TorqueDebug.java:235`). It gets no left turn and no IMU tuning.
9. **LEDs have no Calibrate step.** Torque Debug finds LEDs, Blinkins and SparkFun LED sticks and can switch them on and off (`src/onbot/TorqueDebug.java:222-223`, `236` and `355`). Electronics does not list them, because they have no reading and are not motors or servos (`rows`, `ui/sim-links.js:328-329`).
10. **An Expansion Hub's IMU turn does not set the heading.** Setup has a facing only for the Control Hub, so a left turn on an Expansion Hub's IMU is kept but never checked against Setup, and the code's heading still goes by Setup's reversed setting (`ownHub` and `headingSign`, `ui/sim-links.js:162` and `167`).
11. **A blind actuator's Range step looks like it cannot pass.** Set low limit here and Set high limit here read the mechanism's sensor and do nothing when it has none, so a servo with no feedback never gets its limits (`ui/simulation.js:5027`; `calUnitsNow`, `ui/simulation.js:4894`; `calKey`, `ui/simulation.js:4877`).
12. **The drivetrain-and-localization template is a press, not a check.** Its Direction step only has The guided check passed (`ui/simulation.js:4925-4927`). A camera pan or tilt gets this template too, and so has no Units, Zero or Range.
13. **The game's shooters and intakes only exist for BIOBUZZ.** They become mechanisms only when the game's mechanisms are on (`m.enabled`, `ui/simulation.js:4864-4868`). Other moving parts need a motor or servo in Setup first, and a part without one is only named in a note (`ui/simulation.js:4905-4906`).
14. **Pneumatics, propellers and suction are simulation only.** They are not FTC-legal, so their steps are for the simulator (`ILLEGAL`, `ui/sim-tune.js:65`).
