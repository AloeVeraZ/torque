# FTC robots (REV Control Hub / Robot Controller)

Torque includes its own FTC Driver Station. It is used only for FTC robots;
your other robots keep opening their own website.

## Setting up an FTC robot once

FTC robots make their own Wi-Fi network (named like `1234-RC`) and sit at a fixed
address on it (a robot connected to another Wi-Fi with **Settings → Connect a robot to Wi-Fi** gets that
network’s address instead): a Control Hub is `192.168.43.1`, and a Robot Controller phone using Wi-Fi
Direct is `192.168.49.1`.

1. Join the robot's Wi-Fi with the Wi-Fi button in the bar, then go to **Drive** (**Add a robot**).
2. **Robot type** starts on **FTC Control Hub**. The address is `192.168.43.1`; for a
   Robot Controller phone press **Use a different address** and enter `192.168.49.1`.
3. Press **Open on Wi-Fi**, or plug the Control Hub's USB-C into this computer and press
   **Open on USB**. Drive shows the Driver Station; the banner turns green:
   **Robot Connected**.

## After that: just join its Wi-Fi

Like the FTC Driver Station app, a saved FTC robot needs nothing else. The moment this device
joins that robot's Wi-Fi again, the app switches to Drive and connects. Because a Control Hub's
Wi-Fi comes up before its software is ready, the app keeps checking every few seconds until the
robot answers. Closing the robot stops the automatic connection until the network changes.

## How the app tells robots apart

The **Robot type** choice decides it directly. When **Other robot** is chosen and an address is opened
for the first time, the app sends an FTC
*peer discovery* message to UDP port 20884. A Robot Controller always answers it, so:

- **Answer received** → the robot is saved as **FTC** and the Driver Station opens in Drive.
- **No answer within 1.5 s** → the robot is saved as a **Website** and its own page opens.

The type is remembered with the saved address, so later opens skip the check. Editing the
address clears the remembered type and the check runs again. The FTC robot's code stays on the
robot; the op mode list, telemetry, and controls come from the robot over the network.

## The Driver Station

The screen follows the REV Driver Hub layout: dark red panels, side by side on the Deck and
desktops, stacked on narrow windows like the phone app.

| Area | What it does |
| --- | --- |
| Top bar | Driver Station name (`9999-C-DS` for robot network `9999-C-RC`), **Robot Connected** banner, Network, Ping, signal, User 1 / User 2 gamepads, Close robot, fullscreen, ⋯ menu |
| Practice Timer | 2:30 match clock with ▶: start at Autonomous (3 s lead-in), the Auto → TeleOp transition (8 s), TeleOp (2:00), or Endgame (last 30 s). Beeps mark each change. It runs independently of op modes |
| Config tile | The robot's active configuration, or `<No Config Set>` |
| ▼ Select Op Mode ▼ | Left ▼ lists Autonomous op modes, right ▼ lists TeleOp, grouped like the FTC Driver Station |
| INIT → START → STOP | The white circle walks through the op mode lifecycle; the small ■ button aborts INIT. After an op mode ends, the circle is greyed until one full second passes without a press on it, so pressing STOP again starts nothing. Picking an op mode ends that wait |
| Stopwatch and switch | Autonomous 30 s timer: on by default for Autonomous, stops the op mode after 30 s |
| DS battery | This device's battery, when it has one |
| Robot battery | Voltage now and the lowest seen (green; yellow below 12 V; red below 11 V); a phone Robot Controller's battery is also shown |
| Status | `Robot is stopped` / `Initialized …` / `Running …`, robot errors and warnings, then the op mode's telemetry (classic, monospace, and HTML formats) |
| ••• menu | Settings, Restart Robot, Program & Manage, Self Inspect, Camera Stream, Gamepad assignment, Update Robot Controller (over the USB cable), About |

- **Gamepads (Testing 2.4.5):** Controller 1 (`gamepad1`) defaults to recognized built-in
  handheld controls, or the OS's first standard gamepad. This also works on ordinary
  computers and unknown handhelds. Both header slots stay visible. Click a slot to
  test its sticks, triggers and buttons; choose **Assign/Reassign**, then press a button
  to select a pad. The test screen stays open until **Done**. Manual choices are saved.
  A second controller plugged in is Controller 2 (`gamepad2`) for every robot, so
  there is nothing to choose per robot. Choosing the other slot's pad swaps the two. Assignment presses stay
  neutral until buttons are released and sticks centered.
  Inputs are sent only while the Driver Station is visible and
  focused. Opening Settings, a dialog, or another window sends the gamepads back to rest.
  They work again once the dialog or menu closes.
- **Auto-transition:** when an Autonomous op mode with `autoTransition` stops, its TeleOp is
  selected and initialized automatically.
- **Program & Manage** opens the Robot Controller's own web page (port 8080) above the Driver
  Station; **← Driver Station** in the toolbar returns. The robot connection stays up.
- **Space** stops an initialized or running op mode, also while a menu or a message box is open. It never
  presses INIT or START. A message box over the station has a STOP button of its own while an op mode is on.
  When the keyboard is your controller, Space is button A there, so it does not stop the robot: click STOP
  with the mouse. If you take Space off every control in **Change keybinds**, it stops the robot again.
- Rumble, robot toasts, dialogs, crash stack traces, progress, text-to-speech, and camera
  frames from the robot are shown or played.

## Safety behavior

- Closing the robot, switching Wi-Fi, or quitting sends STOP before the connection closes.
  The robot also stops on its own when it hears nothing for 2 seconds.
- Settings hides the Driver Station without disconnecting, so a running op mode keeps running
  with gamepads at rest. Use STOP first if the robot should not move.
- If another Driver Station is already connected, the robot refuses this one and the screen
  says so; nothing is sent to the robot. On the website with the USB cable in, **Setup → Hubs** offers
  **Take the robot back**. Only when you press it, Torque restarts the Robot Controller app, which stops
  the running op mode and disconnects the other Driver Station.

## Compatibility and limits

- Speaks Robocol, the FTC SDK network protocol, version 124 (SDK 10.x–11.x). Robots on other
  recent SDK versions are matched automatically; versions before 121 are refused.
- One Driver Station app per computer: the protocol requires UDP port 20884. Close other FTC
  Driver Station apps or emulators first. Windows may ask to allow the app on private networks.
- This is an independent implementation written from the published FTC SDK sources. It is not
  the REV Driver Hub software and is not certified for FIRST competitions; event rules may
  require an official Driver Station.
- Not implemented: editing a robot configuration device by device, Wi-Fi channel/password
  changes, firmware updates, match logging, and gamepad LED effects. Setup → Hubs →
  **Put on the robot** saves the configuration Setup wires on the robot and makes it active.

## Sending an autonomous from the simulator

Export → Autonomous → **Send to robot** puts an OnBot Java autonomous and its
check TeleOp on a Control Hub, over its USB cable or its Wi-Fi. Torque finds the robot by itself, as
Setup does: a hub on USB, or a robot network this computer is on (Drive's robot first, when Drive has
one open over Wi-Fi). The line at the top of Export says which, or that no robot is connected. Setup
reads the robot's configurations with the same commands the FTC Driver Station uses
(`CMD_REQUEST_CONFIGURATIONS`, `CMD_REQUEST_PARTICULAR_CONFIGURATION`), and Export → Autonomous says
which device names the code uses that the active one lacks. Setup → Hubs → **Put on the robot**
saves Setup's configuration (`CMD_SAVE_CONFIGURATION`, then `CMD_RESTART_ROBOT`). Send to robot
uploads and builds the files with the hub's own OnBot Java server on port 8080, and over Wi-Fi Drive
selects the new autonomous the next time the robot is opened. It never starts the autonomous.

**Calibrate** (its own header tab, after Setup) has the **Guided check**,
a list of what the check measures for the setup, the on-robot checklist, and gamepad stick
calibration. The guided check runs the check TeleOp: INIT and START as a Driver Station,
each question shown with buttons that press gamepad 1 on the robot (Controller 1 answers too), STOP
or Space to stop. With odometry pods, a Pinpoint or an OTOS, its last steps are on the floor: two
pushes by hand and one turn on the spot find which way each pod counts and where each one sits.
The answers are put into the setup. A robot connected in Drive stays connected in Setup and
Calibrate: they talk to it over Drive's connection, so the robot sees one Driver Station. See
[the simulator guide](SIMULATION.md#send-to-robot).

`node tools/ftc-sim.cjs 127.0.0.2 --onbot` also serves a simulated OnBot Java on port 8080, with a
robot configuration (or none, with `--empty`), a hub scan, and a stand-in for the check TeleOp,
for trying it all without a robot.

## Testing without a robot

```bash
node tools/ftc-sim.cjs 127.0.0.2
```

This runs a simulated Control Hub on `127.0.0.2`. Open that address in the app or the browser
preview. `node --test tests/ftc.test.cjs` covers the protocol, and `node tests/ftc-app.cjs`
drives the desktop app against the simulator.
