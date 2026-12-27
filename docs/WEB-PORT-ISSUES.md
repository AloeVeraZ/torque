# Torque web port issues

[Open Torque](https://aloeveraz.github.io/torque/) in a Chromium browser on desktop or Android, or in Safari on iPhone or iPad.
Wait for **Ready offline** before joining the robot network. Bookmark the address with its
trailing slash. [The browser guide](WEB.md) covers files, offline use and supported workflows.

## Current web app

[AloeVeraZ/torque](https://github.com/AloeVeraZ/torque) publishes the website from its own `main` branch. The public address stays the same. Reopen the same bookmark with the same browser profile to keep using saved robots. The [optional local download](WEB.md#optional-download) uses a separate storage location.

### Mobile and browser storage

- On a phone, use the [HTTPS site](https://aloeveraz.github.io/torque/). A computer’s localhost address works only on that computer.
- On browsers without a folder picker, **Create library** saves a library in the browser. **Choose robot folder** imports one robot from a file. [Back up to Files](WEB.md#on-a-phone-or-tablet) before clearing site data or restarting. **Connect USB** appears only where [WebUSB](https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API) is available.
- **Opt out** starts a temporary session. Download a robot with **Setup → Save file…** before reloading or closing the tab. Temporary edits cannot be recovered after a crash.
- **⋮ → Restart** sits below **Licenses and credits**. **Settings → About → Factory reset** opens the same confirmation. Close other Torque tabs first. **OK** archives linked files in `reset/YYYY-MM-DD HH-mm-ss/`, clears Torque’s browser data from all sessions and returns to the first screen. Browser-only data has no folder backup. See [how to restore a dated folder](WEB.md#restart-or-change-folders).
- A linked folder includes a portable `Robot.json` inside each robot’s own folder. To share one robot, send its folder and open `Robot.json` with **Setup → Open file…**. If a new name is taken on disk, choose a different name. Recovery files, CAD and the library index belong together when moving the entire library.
- In Setup, the step number and name turn red together for a blocking error. Amber means you can continue, for example while a wheel still needs offsets.
- Safari in Apple's iPhone simulator reached **Ready offline**, showed the Setup warnings and returned to the first screen after **Restart**. Isolated WebKit phone and tablet profiles and a Chromium Android profile also reopened a downloaded robot offline. A physical phone, tablet and Hub still need hands-on checks.

### Browser capabilities

| Issue | Browser behavior | Remaining limits |
| --- | --- | --- |
| Installing and reopening | The app downloads to Chrome’s offline cache on first launch. Each startup checks for missing assets and repairs them when online. | Chrome can evict the cache. Existing cached files are checked for presence. SHA-256 checks run on downloads. |
| Keeping robot data on disk | Choose a folder once. Torque checks its JSON and referenced models before starting. Changes are saved there, with a recovery download on conflicts. | Chrome can require renewed permission. Without directory access, autosaves stay in the browser. Only linked folders support dated reset archives. |
| USB and programmers | **Connect USB** opens a chosen Control Hub for Setup and Calibrate, which read and write its configurations over the cable. Unplugged, busy, untrusted and policy-blocked Hubs have their own messages. Device support lists exposed browser APIs. | A tab cannot claim a USB interface held by another program, and one Torque tab holds the Hub at a time. Actual ports, drivers and school policies still vary. |
| Robot Wi-Fi | Record a network name on a saved robot. Copy the name and open that robot from the Wi-Fi menu. | Network selection remains in system settings. Torque never scans or joins a network from the tab. Setup and Calibrate over Wi-Fi need Torque's helper on the robot, which nothing installs yet. |
| Updates and recovery | Stage a selected update package offline, compare SHA-256 and download it. Create or inspect a ZIP of local team files and retrieve individual files. | These workflows never install packages, read a Hub filesystem or restore firmware. The live driving and calibration restrictions below still apply. |

## Starter Mecanum in Setup

On a new website build, Torque refreshes the built-in **Starter Mecanum demo** even when another robot is selected. Its setup, calibration and simulation examples can change. Student-created routes, clones and individual robots remain yours. A robot’s name alone never makes it the built-in demo.

### A device or file is blocked

Torque explains permission failures when you connect a Hub, programmer or camera, choose a folder, or open or save a file. **Try again** opens a new request where the browser permits it. A failed programmer transfer is never repeated automatically.

- In desktop Chrome, open **Settings → Privacy and security → Site settings → Additional permissions**, then select **USB devices**, **HID devices** or **Serial ports**. Allow sites to ask for access. Check [Chrome’s device permission guide](https://support.google.com/chrome/answer/12576972) if the chooser stays blocked.
- For a camera, check both the website permission and your system’s camera permission for the browser. If the school manages the setting, ask the administrator.
- If Torque already lists the Hub’s USB ID and reports a busy interface, release it from competing apps or tabs and reconnect it. The site cannot take control of a device held by another app or change system policy.
- For files, approve access to the selected location. If saving fails, keep Torque open and download a copy before reloading. Your browser cannot recover an unsaved temporary session after you close it.

### Chrome still shows the solid plate

If Setup lists Debug, Axon Programmer, SWYFT Programmer and Servo Test across
the top instead of a **Robot tools** button, press **Update** in the bar when it is red.
The server can be current while Chrome still runs a previous offline copy.

1. Wait for **Saved automatically** and let any folder writes finish.
2. Close the other Torque tabs. If **Restart** is
   missing or an old version persists, open [Refresh Torque](https://aloeveraz.github.io/torque/refresh.html)
   in the remaining tab while online. Refresh updates the site and keeps your
   robots. **Restart** is a factory reset.
3. Use the same Chrome profile. If asked, choose the original robot folder.
   Keep site data intact. Clearing it can remove browser-only projects.
4. In **Setup → Mechanisms → Chassis**, check for the open frame, four wheels and
   the Control Hub. If Setup says the model is still loading or isn't available yet,
   reconnect and reopen Torque. See [Starter Mecanum CAD](WEB.md#starter-mecanum-cad).

### Restoring the model

The older browser build generated a plate with two parts when the desktop kit was
absent. Cloning that plate could also move the Control Hub and Pinpoint. Torque
recognizes the generated file by its content ID. Now that the site loads the original kit itself,
it restores the assembly and corrects only the automatic locations from that plate. A team's own
CAD with the same name, typed positions, clicked placements and extra joints stay
in the project. The wheel finder also keeps one joint per drive wheel on repeated scans.

The local checkout and the installed Torque 2.4.44 app had identical Strafer files.
The uncompressed GLB has 93,431,940 bytes and SHA-256
`2d025ea0748a83205c5d6bcfb527c99665c965af5caa4886c2ef45ed9f3f15c4`.
Chrome returned that digest after import, cloning, saving and offline reopening.
The compressed kit now ships with the website, its offline cache and the local ZIP,
checked against the hashes in `ui/assets/robots/catalog.json`, so every device
[loads it by itself](WEB.md#starter-mecanum-cad). It is still kept off the guest driver port.

The browser and desktop share one mechanism editor ([chassis and mechanisms](WEB.md#chassis-setup)).
**+ Add mechanism** adds intakes, lifts, arms, claws, shooters and the rest; on the
Starter demo it first makes a copy. **Configure from CAD** finds mechanisms as well as
the chassis. The selected theme, connected
inputs and installed sensors affect the appearance. The Starter Mecanum's parts show
product photos that ship with the site (`ui/assets/mechanisms/`), on every origin and offline.

`tests/web-mechanisms-ui.cjs` adds, renames, removes and undoes mechanisms on a demo
copy in an Opt out session, adds an Expansion Hub, opens Configure and checks that a
robot folder in the browser keeps its mechanisms after a reload. A simulated three-module Swerve steering test failed once and passed on
a complete rerun. The cause of that intermittent failure is still unconfirmed.
These checks did not connect to a physical robot.

This local CAD round passed 117 focused unit checks, six browser walkthroughs
and three desktop walkthroughs. The clone walkthrough ran in both Chrome and
bundled Chromium. It held back the model while opening Mechanisms, checked that
temporary wheel markers disappeared and verified camera reset. An isolated copy
of the older Pages build also opened a private JSON export carrying the same mesh.
These checks used disposable profiles on this Mac with robot access blocked.

## Student recovery and deployment

| Situation | Tested locally | Limit |
| --- | --- | --- |
| A save is interrupted | A disposable Chrome renderer crashed after writing the recovery copy and before replacing the main file. Chrome reopened offline and recovered the student’s robot after confirmation. A second crash returned to path planning. | Only edits written to disk can be recovered. A damaged drive needs an independent backup. |
| Another tab opens | The original tab keeps its place. Changed files block stale writes. An interrupted save can be kept or discarded explicitly. | A student may need to choose which copy to keep. |
| Browser storage is full or unreadable | Torque shows a warning and offers a project download. Releasing space and retrying saved the changes. The original damaged browser project remained available for download. | Browser-only storage can be cleared by school policy. Folder mode needs an operating system grant. |
| A bad file is opened | Malformed or incomplete projects no longer create a blank robot. Version 1 import, offline edits, setup switching and restoration of a ZIP into a fresh profile passed. | Unreadable or missing CAD still needs a good copy. |
| The site changes | A two-build Chrome test kept two tabs, idle Drive included, on the old build until **Update** was pressed, then reloaded both with the last edit saved. | Versions from before the **Update** button may require closing all Torque tabs once. Check the [Pages deployment](https://github.com/AloeVeraZ/torque/actions/workflows/web.yml) if no update arrives. |
| A team downloads Torque | A test downloaded the ZIP from Settings, extracted it and launched the editor with `node start.cjs` in a clean folder. A simulated release verified opt-in, restart and opt-out. | Node.js 24 or newer is required for hosting. Only browser assets update automatically. For host changes, replace the ZIP. |
| A guest drives | A loopback HTTPS test approved a guest, ran a simulated TeleOp and stopped it on controller loss and host revocation. Tests rejected stale commands, wrong origins, expired tickets and autonomous modes. | No router, public certificate, actual internet link or physical robot was tested. Lost packets can prevent a physical stop. Read [the supervised hosting instructions](REMOTE-ACCESS.md). |

The local run passed **123 checks in 21 web and isolation unit suites, 13 browser walkthroughs and 59 related FTC, TeleOp, autonomous export and release checks**. Chrome, bundled Chromium and an embedded Chromium window ran locally. Firefox and WebKit were checked for the unsupported-browser page. Mobile identifiers, gamepads, device access and picker choices were simulated. A Chromebook-sized window was tested on macOS. Real Windows, Linux, ChromeOS, Edge, Brave and Safari installations were outside this run.

The local packaging tests used temporary files and left router settings unchanged. See [publishing from main](WEB.md#publishing-from-main) for the deployment process.

## When the Hub is busy

Chrome could see the Control Hub v1.0 (`2207:0011`) but could not claim its ADB interface.
On the Mac used for this check, a background ADB server from REV Hardware Client held that
interface. Closing a visible window can leave the service running. I released only that
device from the local ADB server and left it detached for Chrome. I did not stop the server.

1. Close other Torque tabs, desktop Torque, REV Hardware Client and Android Studio. Press
   **Connect USB** (in Drive or under the bar's connection button) and choose the Control Hub. The public site needs its own permission
   even if localhost already has access. Once a Hub is allowed, **Connect USB** opens it
   without the picker; **Choose another Hub** opens the picker again.
2. If the message says another program has the Control Hub's USB connection, run
   `adb kill-server` in a terminal, or expand **Release the Hub from ADB**.
   For an existing [ADB installation using libusb](https://android.googlesource.com/platform/packages/modules/adb/%2Bshow/refs/heads/main/docs/user/adb.1.md),
   `adb devices -l` lists each transport. Match the Hub to its current transport ID.
   Use `adb -t ID detach` with that number to release just this device. Another app may
   take it again on reconnect. Use `adb -t ID attach` to hand it back to that server.
   These optional commands run on the computer. Torque runs without a companion service.
3. Press **Try again**. Chrome can retry a claim, but cannot evict a native driver or process.
   If the picker is empty, check for a USB data cable, browser permission, device policy
   and the [platform's USB driver requirements](https://developer.chrome.com/docs/capabilities/build-for-webusb).
   A blocked permission, a disconnected cable, a Hub that doesn't trust the browser yet,
   another Torque tab and a busy interface have different messages.

An earlier build only read versions over USB. The current build connects with an ADB key it
keeps in the browser, copies a temporary relay to the Hub and deletes the file once the relay
runs, and reads and writes configurations. [What it does over USB](WEB.md#connecting-a-control-hub).
These steps run on a real Control Hub (Chrome 159 on a Mac, Control Hub OS 1.1.6, checked 2026-12-22). Windows has only been
tested with a simulated Hub. On a Mac the Hub used to stop answering after a few opens: the computer starts its USB packet count
again at every open and the Hub does not, so the first packet was dropped. Torque now brings both ends in step before it says hello
(`inStep` in `web/usb.js`). A Hub that still does not answer after a replug needs to be switched off and on.

## What still differs from desktop Torque

| Task | Current browser behavior and limits |
| --- | --- |
| Browser and OS | On desktop, use Chrome or another Chromium browser. Desktop Safari and Firefox show the compatibility page. On mobile, use Safari on iPhone or iPad, or a Chromium browser on Android. Hardware access depends on the device and browser. School policies can restrict it. |
| USB discovery | [WebUSB](https://developer.chrome.com/docs/capabilities/usb) requires permission per origin. Torque recognizes an allowed Control Hub and opens it when you press **Connect USB** or use Setup. It does not open other Android devices or bypass the Hub's authorization. Program & Manage over USB, the devices plugged into the Hub's own USB ports and sending code still need the Torque app on a computer. |
| Wi-Fi and robot pages | Join Wi-Fi in system settings. The [network information API](https://developer.mozilla.org/en-US/docs/Web/API/NetworkInformation/type) cannot enumerate nearby networks. **Program & Manage** opens the Hub console in another tab. An opened tab does not confirm a working connection. Browser [local network access](https://developer.chrome.com/blog/local-network-access), CORS, mixed content or popup policy can stop local camera and robot requests. |
| Driver Station and live calibration | FTC Robocol uses raw UDP. Chrome limits [Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets) to installed Isolated Web Apps. Over USB the website runs a temporary relay on the Hub for Setup's configuration work, as the desktop app does. Over Wi-Fi it needs Torque's Wi-Fi link on the robot, which Setup puts there over USB, and Chrome asks to allow local network access. For supervised practice the optional local host can connect to one TeleOp over the robot network. Use an official Driver Station for matches. Live tuning, Debug and sending code work over USB and Wi-Fi. Servo Test needs the cable. |
| Hub updates, backup and recovery | The three-dot menu offers **Back up team files** for local files. **Control Hub updates → How to update your Hub** links to FIRST and REV instructions for OS, firmware, the Robot Controller app and backups. The Hub's console handles OS and firmware updates, and **Update Robot Controller** in the Driver Station's menu installs the Robot Controller app over USB-C. Torque cannot flash a Hub, restore a complete backup or recover a Hub that cannot boot. A local project or FTC XML export covers only that data. [Update and backup references](WEB.md#updates-backup-and-recovery) |
| Other hardware | Axon uses [WebHID](https://developer.chrome.com/docs/capabilities/hid) and SWYFT uses [Web Serial](https://developer.chrome.com/docs/capabilities/serial). The programmer tests use simulators. Physical programmers, servos, gamepads and cameras still need verification on the target computers. A browser tab can be suspended or closed. A software stop is not guaranteed. Axon firmware recovery and Hub Servo Test are unavailable. |
| Projects and code | Offline simulation, editing and file exports run locally. The web app cannot compile and run arbitrary team Java or Python projects, deploy them to the Hub or run desktop helpers. MotionModule hardware edits are file-based. Mechanisms, hubs and the configuration are set up as on desktop. Bundled product photos work offline. The desktop's online product-photo fetcher is absent. |
| Storage and updates | In browser-only storage mode, data belongs to the site and profile. Localhost and GitHub Pages have separate storage. Other pages on the same GitHub Pages origin share origin-level permissions and storage. Save a file before clearing browser data. If a file or exported class name changed outside Torque, reopen or export it again. An older automatic export may need a fresh manual export to establish its file hash. Close all Torque tabs before reopening the updated app. |

## Desktop test incident

The initial Electron test guard disabled physical ADB and MotionModule connections but missed
FTC Wi-Fi. While the Mac was on the Hub network, desktop test copies automatically contacted
the Hub beyond the authorized USB details and versions. Local logs across 28 test profiles
recorded **13 automatic Drive opens, 22 Setup connections and 10 scan attempts**. The logs
record attempts without establishing success. I found no log confirmation of a write,
installation, restart or movement. Those logs cannot rule them out. I stopped the affected
tests and did not reconnect to the real Hub to investigate.

The desktop test harness now suppresses network discovery, blocks non-loopback TCP and UDP
connections and filters Electron requests. It disables physical programmer transports and
uses local product-photo fixtures. The guard test replaces the network calls with spies before
testing simulated Hub addresses. Subsequent test copies used the guard and loopback fixtures.
The deployed web app does not ship the desktop test runner.

## Earlier published build verification on December 14, 2026

- The earlier deployment used site commit `34a707f`. All 219 staged files matched that build. The public HTML, runtime and service worker matched the local files.
- Chrome passed the local and hosted walkthroughs. These cover unsupported browser routing with a simulated Safari identifier, updates, USB permission denial, busy-to-released retry, keyboard controls, project save and reopen, XML and STEP import, simulated calibration, a route run, video editing, path and Java export and MotionModule file edits.
- A separate Chrome restart test saved a robot, closed the full browser and reopened the bookmark offline. The robot and 218 cache entries persisted on both origins. The local test also stopped the preview server.
- `npm test` passed 1,834 of 1,838 checks with zero failures. The four skips cover private Axon firmware and key material, two Windows-only helper cases and the helper build check. All 38 browser unit tests passed.
- All 79 standalone desktop UI and integration scripts passed on guarded reruns. USB and Wi-Fi sessions used simulations or loopback. The camera test for manual approval holds the independent automatic Debug process off. Dedicated automatic Debug tests ran separately. The Save Flow test checks that the initial build only lists the program, before the automatic session starts. The mechanisms warning test enables the full mechanism fixture to exercise that deferred screen.
- Design checks passed across 80 screen and theme combinations. Layout passed 192 cases in each of the standard and OpenDyslexic runs. Window fit passed.
- The installer bootstrap and Linux updater shell fixtures passed on macOS. The Windows updater scripts return immediately on macOS. A Windows PowerShell environment, Steam Deck installer and matching pair of release and app-update packages were unavailable. No release install or hardware update was attempted.
