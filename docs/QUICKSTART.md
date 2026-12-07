# Install and use Torque 2

Download the **Main** installer directly from the [GitHub README](../README.md#%EF%B8%8F-download),
or paste one line into a terminal:

- Steam Deck / Linux and Mac: `curl -fsSL https://raw.githubusercontent.com/AloeVeraZ/Torque-RobotController/main/install.sh | bash`
- Windows (PowerShell): `irm https://raw.githubusercontent.com/AloeVeraZ/Torque-RobotController/main/install.ps1 | iex`

The sections below describe the downloadable packages and manual setup.
All initial installs use the latest stable Main release. After installing, open
**⋮ → Updates → Testing** and accept the experimental warning to change channels.
Return to **Main** from that same menu. Saved robots and Wi-Fi settings are kept.
These commands contain no version number and continue to work for future stable
releases. Close the app before running an installer again; saved data is kept separately.

## Steam Deck LCD / OLED and Linux x64

1. Download `DeckDriverStation-2.4.2-SteamDeck.run` onto the Deck.
2. In Desktop Mode, open a terminal in your Downloads folder.
3. Run `bash DeckDriverStation-2.4.2-SteamDeck.run`. It verifies its payload and creates desktop and application-menu shortcuts. The tar archive remains available for portable use.
4. Launch **Torque**. To use Gaming Mode, add it through Steam's
   **Games → Add a Non-Steam Game**. If needed, browse to
   `~/.local/share/deck-driver-station/launch.sh`.
5. Select a **Gamepad** template with both sticks set to joysticks and leave Proton disabled.
   Use the screen to navigate. In Testing 2.4.10+, tapping a text field opens the app's
   touch keyboard; **Steam + X** remains available for the system keyboard.

The app runs natively without root or changes to SteamOS's read-only system.
The LCD and OLED Decks both have 1280×800 built-in screens; the app also resizes
for docked displays and display scaling. The installer includes its own runtime.

### Desktop shortcut: sticks scroll or move the mouse

Keep Steam running. Hold the Deck's **☰ Menu** button until Gamepad Mode appears,
then press **A**. Click **Controller 1** in this app to see its live test screen.
Left X/Y should follow the left stick; Right X/Y should follow the right stick.
If the default desktop layout was customized, restore it in Steam's Controller →
Desktop Layout settings, or launch this app through Steam with a Gamepad layout.
The app cannot turn mouse/scroll events back into the original joystick positions.

## Windows

Download and double-click **DeckDriverStation-2.4.2-Windows-Setup.exe**.
It installs per-user with no administrator account, a robot icon, desktop and Start
menu shortcuts, and an entry in Installed apps. For a silent terminal install, run
`.\DeckDriverStation-2.4.2-Windows-Setup.exe /S`. The portable ZIP also includes
**DeckDriverStation.exe** and **Install-Windows.cmd**.
Keep the complete `app` and `runtime` folders together. No administrator account
or separate Node installation is required. Unsigned personal software may be
subject to your Windows application policies.

## Mac

Use the **arm64** build for Apple Silicon. Open the downloaded ZIP to get
**Torque.app**, then open Torque. The first time it runs from Downloads it moves
itself to Applications and opens again from there.

This is a personal build, not Apple-notarized. The first time, macOS says it could
not check Torque: choose **Done**, then **System Settings → Privacy & Security →
Open Anyway**. Torque does not turn off Gatekeeper or change any security settings.
Local-network access may require macOS's normal permission prompt.

## Daily workflow

**Wi-Fi button in the bar → Drive → Add a robot.** It starts on **FTC Control Hub**:
press **Open on Wi-Fi**, or **Open on USB** with the hub's USB-C cable plugged in, and the
[FTC Driver Station](FTC.md) opens. For any other robot pick **Other robot**, then enter an
IP such as `192.168.4.1`, a hostname such as `pushbot.local`, or a full URL including a
port or path, and press **Open robot**. An FTC Control Hub opened there is still
recognized; any other address opens the robot's website. Names can be left blank; desktop builds take the
robot website's title after it opens. A name you type always overrides that title.

The app caches the robot name, final address, associated Wi-Fi, and last-opened
time. Saved entries can be searched, edited, deleted, and opened. Entries on the
current network appear first, and Settings shows them as a grid of cards under the
connection steps; the grid wraps into rows and scrolls when it fills. Robots on different hotspots can share the same
`192.168.4.1` address without overwriting one another.

In desktop Settings, open the Wi-Fi dropdown, select a nearby network, and press
**Connect**. Saved credentials are tried first; enter a password if requested.
The dropdown closes after connecting. The robot form associates its address with
the current network automatically; there is no editable associated-SSID field.

On desktop, **Open** first tries OS-saved credentials when a network switch is
needed. If a password is needed, the app prompts for it and then opens the robot.
Linux uses NetworkManager, Windows uses saved WLAN profiles, and macOS uses the
system network service. Enterprise Wi-Fi or restrictive system permissions may
require **System Wi-Fi settings**. macOS scan APIs and Windows SSID visibility
vary with OS permissions. On Windows the app asks for a fresh scan each time the
list opens, so it takes a few seconds; Windows 11 may require Location access for
desktop apps before it reveals nearby networks.

For website authentication, ordinary login forms appear within the robot page.
HTTP authentication challenges open a username/password prompt. Robot passwords
are not saved in the address list. The browser's robot-specific cookie storage
can retain website sessions; HTTP authentication may ask again after reopening.

### One robot: Setup, Calibrate and Simulate

Everything about a robot is kept together, in one robot (and one file): what Setup says it is, what Calibrate measured on the real robot, and every route planned for it in Simulate. The **robot bar** at the top of Setup and Calibrate picks the robot, with **New**, **Open file…** and **Save file…**; right-click a robot to clone, rename or delete it. Simulate shows the same robot as a chip beside the field. Each thing is entered once and used everywhere: Simulate drives the robot Setup describes, the robot's configuration is built from its Setup, and the autonomous and TeleOp code Torque writes use what Calibrate measured (which way each drive motor turns, encoder ticks an inch, heading and odometry scales, the hub's mounting, the driving style).

**Setup** is the robot as Torque and its configuration see it, in four steps: **1 Robot** (the control system, FTC Control Hub or another robot, chosen here once; then a preset robot or your own CAD, its size and weight), **2 Mechanisms** (what the robot has and where each part sits: the chassis and its wheels, where the Control Hub sits and which way it faces, how it knows where it is, and everything that moves; a Starter Mecanum shows **Chassis** here), **3 Hubs** and **4 Configure**. At the right of those steps are the tools: the **Axon Programmer**, the **SWYFT Programmer**, **Servo Test** and **Debug**, Torque Debug's live readings, for when something needs a look. With no Control Hub connected it opens on Robot; with one, on Hubs. **3 Hubs** checks the connection over USB-C or Wi-Fi, and shows what is connected in two columns: on the left the Control Hub this computer is connected to, then every Expansion Hub and Servo Hub on the RS485 cable; on the right the USB devices, webcams and the rest, each saying whether it is in the configuration. Over USB-C it follows what you plug in by itself; over Wi-Fi, press **Scan**. **Available configurations** starts with this robot's own configuration, **From Setup**: built from Setup's parts, names, ports and hubs, so nothing is typed twice. **Put on the robot** sends it to the robot connected now, and **Save as file** keeps it as the FTC SDK's own XML. Then come the ones on the robot, to edit, activate, delete, save as a file or make new. **Put a file on the robot…** puts a configuration file on it. Both ask first, and the configuration becomes the robot's active one (the Robot Controller app restarts).

**No robot yet? It is simulated.** With no Control Hub connected, a **Simulated robot** banner sits under Calibrate's steps, and the robot's hubs and configuration come from its Setup. **+** and **−** on the Hubs cards add or take away Expansion Hubs and Servo Hubs on its wiring (one Control Hub, always). **Edit** opens its configuration in Configure, and Save puts the changes back into Setup (names, ports and hubs); **Fill Setup from a file…** reads a configuration file into Setup. Setup → Debug and Calibrate show this robot's devices but move nothing. Plug the Control Hub in later and press **Put on the robot**, or save the configuration as a file and put that on with **Put a file on the robot…**.

**2 Configure** edits one, port by port on each hub, with only the parts a Control Hub allows. It is where every part is plugged in and named: on each port, **Robot uses it as** picks which of Setup's parts it is (a drive motor, an odometry pod, the Pinpoint, a sensor), a motor's **Encoder cable plugged in** says whether its encoder is connected, and **It reads** says when an odometry pod is on that encoder input instead. It works the same with no robot connected. The hubs and the USB devices are on the right. **Auto-configure** does it in one press: every webcam plugged in, a Limelight that answers, the hubs on the cable and the Control Hub's own IMU go into the active configuration, the robot restarts to use it, and you land on **Calibrate → Camera**. If everything is already there it writes nothing and takes you to Camera anyway. If you have unsaved changes it asks once whether they go too, and they are never lost. A HuskyLens works on an I2C port, not USB, so it cannot be added from USB: its row says so and takes you to the I2C bus with it ready to pick. **Save** does the same for what is plugged in, along with your changes. **Calibrate** works on the real robot, and is already running when you get there. Over USB-C this needs ADB, which the REV Hardware Client installs. At an event, turn on **Competition mode** in the three-dot menu: [the FTC rules](COMPETITION-RULES.md) only allow streaming over Wi-Fi through the FTC Driver Station app.

**Calibrate** is the real robot, measured. Its bar has two groups: on the left **Automatic calibration**, with **General chassis tuning**, which moves the robot on a 2 × 2 block of field tiles and reads its IMU and encoders to find which motor drives each wheel and which way it turns, tune its turning and score the chassis's health, and **Field camera**, which watches the robot drive from a camera over the field, and on the right **Manual calibration**, with **1 Electronics**, **2 Mechanisms** and **3 Camera**, which you check by hand. What goes to the robot, the autonomous and the TeleOp, is in Export.
**Camera** lists every camera in the active configuration or plugged into the Control Hub, and shows the picture by itself. Over Wi-Fi, the first time takes one press: **Put the camera program on the robot**. **Setup → Debug** has **Live debug**, a box for each device on the hub, with what is on the hub's USB ports under them. **Mechanisms** goes top to bottom: the Control Hub, the chassis (all wheels together, heading), then each mechanism, and ends with **Use it in your code** and **Drive it** (a TeleOp from everything checked).
**Electronics** reads the Control Hub (Set up from the Control Hub over USB-C), shows every motor, servo and
sensor with its port, explains each USB device with what the rules say about it, and runs the guided check. In **Live debug**, over USB it starts by itself. Every
port reads live. Anything that spins runs only while you hold its slider, a servo has a dial, a light has a switch, each box checks its own device with settings you can change, and STOP or Space stops everything. **Mechanisms** unlocks
once the hub is read. It lists only the mechanisms the robot has (Setup → Mechanisms, each with the motor or
servo it runs on and its feedback sensor), and walks each one through the steps its sensors allow: link each of those
parts to the configured device and port it really is, then its direction, units, zero, range, feedforward, feedback,
sensor thresholds, commit. Put the robot on blocks first.
See [CALIBRATION.md](CALIBRATION.md).

**Simulate** plans and tests a robot's autonomous routes: **1 Field** (BIOBUZZ or an empty field, the alliance, the game pieces), **2 Path planning**, **3 Run & review** and **4 Video editor**. A robot can have several routes: the **Route** chip beside the field picks one, with **+ New route**, Clone, Rename and Delete. Each route has its own field, alliance, starting pose and paths, and exports as an autonomous of its own (with its own class name). A demo robot's own route cannot be changed, but you can add routes of your own to it. See [SIMULATION.md](SIMULATION.md).

## Drive view and controllers

For an FTC robot, Drive shows the built-in [FTC Driver Station](FTC.md). Otherwise,
the page displayed is served by your robot. **Initialize, Teleop, Auto, Enable,
STOP, mechanisms, and camera controls belong to that page.** The launcher sends
none of those commands on its own. Header controls only reload, navigate back,
close the page, or open the three-dot settings menu.

Controller 1 defaults to recognized built-in handheld controls, with the first
standard gamepad as a fallback on other devices. Both slots stay visible. Click an
icon for the live test screen, then use **Assign/Reassign** to choose a pad. The test
screen stays open after assignment, and **Done** returns to Drive. A second controller
plugged in is Controller 2 for every robot, so there is nothing to choose per robot.
Choosing the other assigned pad swaps slots. The assignment
press is consumed until buttons are released and sticks centered. Manual preferences
are saved in `controller-settings.json` in the user-data directory.
Bluetooth/USB pairing is handled by the OS. Standard Gamepad API websites receive
Controller 1 at index 0 and Controller 2 at index 1. The robot must implement its own
second-operator behavior; proprietary controller APIs require a compatible integration.

Opening Settings hides the robot without disconnecting it; press Drive to return.
Changing Wi-Fi or closing the robot closes its transport (FTC robots are sent STOP).
The robot's firmware must stop stale commands when a client or network disappears.
Keep the robot's normal physical stop/power controls available.

## Saved data and updates

Use **⋮ → Updates → Check for updates**. Stable builds follow Main releases (Testing builds follow testing releases)
from GitHub. **Download and install** verifies the package, automatically installs it, and restarts
the app. Saved robot data is retained. No update is available until a
release is published. [Release setup](UPDATES.md).

Desktop settings normally live in Electron's **Torque** user-data
directory: `~/.config` on Linux, `%APPDATA%` on Windows, and
`~/Library/Application Support` on Mac. `robots.json` stores bookmarks and SSIDs,
not passwords.

Close the old app before rerunning an installer. Version-one saved custom robots
and edited addresses migrate to generic website entries. Remove the installed application
and its shortcuts to uninstall; remove the user-data directory separately if you
also want to discard the saved robot library.

## Windows: reinstalling over a sandboxed copy

If the desktop shortcut shows a blank page icon, the app was installed by a sandboxed program
(for example an AI coding app) into that program's private folder. Close Torque,
then double-click **DeckDriverStation-<version>-Windows-Setup.exe** in File Explorer. It installs
to the normal location and replaces the shortcuts; on first start the app brings over the robot
list saved by the sandboxed copy.
