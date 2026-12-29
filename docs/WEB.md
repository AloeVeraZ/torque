# Torque in a browser

[Open Torque](https://aloeveraz.github.io/torque/) in a current Chromium browser on
desktop or Android, or in Safari on iPhone or iPad. The [local preview](http://127.0.0.1:8787/torque/)
is available on a computer running [Torque Local](#optional-download).
Desktop Safari and Firefox open Torque too, without USB, robot Wi-Fi or folder links, and say so where those are used. Hardware features
depend on browser capabilities, drivers and school policy.

## First start and offline use

1. Open Torque while connected to its site. The browser begins downloading the app, including its physics and CAD workers, immediately. There is no installer or account.
2. Select **Create robot folder** and choose where to put **Torque - Web App**. You can change the name before creating it. Or select **Choose robot folder** to open an existing library. Allow read and write access when prompted. Torque remembers the folder. Browsers without folder access can [save in the browser](#on-a-phone-or-tablet).
3. Wait for **Ready offline**, then bookmark the full address ending in `/torque/`. Reopen it in the same browser profile when working on the robot's Wi-Fi. Chrome may need renewed permission. Select **Open** beside your folder name to grant it again.

**Opt out** starts a temporary session. Changes disappear when you reload or close the tab. File saving is disabled. Choose a storage location from Drive to keep your work before leaving.

The website checks for new builds at startup, when the browser reconnects or comes back into view and every five minutes while open. Nothing changes while you work: the chip icon in the bar beside Light or dark is green and named **Up to date** (press it to check now), and once a new build is downloaded it turns red with a dot, is named **Update** and Torque says once that a new version is ready. Press it to reload Torque on the new build. Every open Torque tab saves and reloads itself. In an **Opt out** session Torque asks first, because reloading discards the session; a tab in such a session that another tab updated keeps its **Update** button until you press it. With no other Torque tab open, reloading the page or opening Torque again also starts on the downloaded build. If you still see an old version, close the other Torque tabs and open [Refresh Torque](https://aloeveraz.github.io/torque/refresh.html) in the remaining tab while online. This updates the app without resetting your data.

On each launch Torque checks the list of cached files and requests missing ones with SHA-256 integrity checks. If offline setup fails, reconnect to the internet with Torque open and it tries again. The old service worker stays active if a download fails.

### On a phone or tablet

In Safari on iPhone or iPad and other browsers without a [folder picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker), **Create library** makes a library inside this browser. **Choose robot folder** lets you select a robot’s `Robot.json` from Files to import a copy. Both choices save edits in this browser profile. The original file stays unchanged.

Choose **Setup → Save file…** after important edits to keep a backup in Files. Use **Setup → Open file…** to restore it. A factory reset, clearing site data or [browser storage eviction](https://webkit.org/blog/14403/updates-to-storage-policy/) can erase browser-only projects. Avoid private tabs for work you want to keep.

### Restart or change folders

To switch folders and keep your library where it is, use **Drive → folder name → Change robot folder**, or **Change robot folder** in the three-dot menu.

To start fresh, first download any browser-only robots you want to keep with **Setup → Save file…**. Close other Torque tabs. Open **⋮** and choose **Restart**, or use **Settings → About → Factory reset**. Choose **Cancel** to keep working or **OK** to reset.

- **Linked folder** — Torque finishes saving, copies its files into a dated folder such as `reset/2026-12-15 09-07-06/` and checks the copies before removing the originals. Other files and previous backups stay in place. If a file has changed, access is denied or space runs out, check the error before retrying.
- **Browser data** — Torque deletes browser-only robots, CAD, routes, preferences, saved addresses, the staged update file and the remembered folder for this site, including earlier sessions. Downloads and the cached offline app stay on the device. A browser-only library has no folder archive.
- **After the reset** — The first screen shows where Torque put the backup. Choose the original folder to start fresh. To resume the previous session, use **Choose robot folder** and select the dated folder inside `reset`. To leave the backup untouched, copy the dated folder to a new location and open that copy.

## Robot folders

- **Share one robot** — Each robot has a folder named after it, such as `Practice robot/Robot.json`. Send that folder or its `Robot.json`. The recipient can use **Setup → Open file…** to import the robot with its routes, settings and available CAD. When a teammate sends a changed copy back, open it with **Setup → Open file…** too. Don't put it in the robot's folder: Torque never writes over a `Robot.json` it didn't save, so it would stop saving until you move that file out and press **Try again**. Keep private models within your team. Use a unique name for each new robot. If a folder with that name already exists, choose another name.
- Keep the whole folder together, including **Torque autosave.json**, when moving devices. **Torque.json** holds the working library, including appearance, controller mappings, saved addresses, robot settings and routes. **Torque models** holds imported CAD, fonts and themes. The browser remembers the folder permission, the offline app and browser-specific state such as an update package. An existing browser library stays separate. Leave **Copy this browser’s robots into a new folder** selected to bring it along when creating a workspace.
- Each robot has **Setup**, **Calibrate**, **Autonomous**, **TeleOp** and **Videos** subfolders. Their JSON summaries are generated automatically. Use Torque to edit the robot.
- **Setup → Save file…** writes a dated project copy under **Setup**. In **Export**, choose the robot and route, then press **Save to a file**. Torque writes the generated program and its companion files together in a dated folder under **Autonomous** or **TeleOp**. A new save keeps earlier copies. Folder names use UTC and the source filenames keep their Java class names. Sending code also saves a local copy before transmission. If saving fails, Torque cancels the send.
- On Drive, select the folder name for **Change robot folder**. Wait for **Saved** before closing. A missing folder stops startup until you choose storage. If you disconnect the drive during a session, reconnect it and press **Try again**. If another tab or program changed the folder, choose **Download changes** before **Reload** to keep the current tab’s recovery snapshot. Keep the original folder and its models with that snapshot.
- Clearing site data can remove browser-only robots, saved permissions and the offline cache. It leaves the chosen folder on disk. Reconnect to the site and choose that folder again. A cloud-synced folder may be copied by the computer's own sync service. Use a local folder to keep data on this device.

## After a crash

Open the same bookmark in the same browser profile. Grant folder access again if asked. A completed save opens normally. If a save stopped between writing **Torque autosave.json** and replacing **Torque.json**, check the time shown and choose **Recover changes** or **Keep saved version**. If the main file was damaged, **Restore autosave** preserves its original bytes in a separate file. Missing or modified CAD must be restored separately. Keep a backup on a different device in case the drive itself fails.

Torque remembers the last screen separately for each folder. A crashed session can reopen to the previous page. After an ordinary reload, use **Continue in Setup**, **Continue in Simulate** or the corresponding button on Drive. Torque restores safe parts of the interface such as the planning view. It never resumes a robot session or presses START. Uncommitted typing, running video edits and changes that never reached an autosave can be lost. Browser-only storage does not get a folder recovery file.

## What works in a browser

| View | Browser workflow |
| --- | --- |
| Drive | Save robot addresses, reopen recent pages, connect a Control Hub over USB and open the robot console. Use **Manage robots** for saved addresses and **⋮ → Keep screen awake** to change the screen timeout preference. Chrome prevents Torque from reading another site's connection status. |
| Setup | Edit chassis geometry, wiring and configurations. Import models including STEP, load or save FTC XML, and edit a local MotionModule `hardware.py` file. With a Control Hub connected, read, write and activate its configurations. See [Starter Mecanum CAD](#starter-mecanum-cad) for the demo's model. |
| Calibrate | Practice with the simulated robot, inspect controller input and, with a Control Hub connected over USB or Wi-Fi, tune the real robot. |
| Simulate | Plan and run routes, practice with a keyboard or gamepad, review results and edit run videos. The worker runs Torque's physics, Rapier and Torque's built-in route follower. Run & review → Code shows the exported autonomous with the running line highlighted. This build has no runtime for arbitrary Java or Python. |
| Export | Save paths, robot configurations, code and logs locally, and send an autonomous or TeleOp to a Control Hub over USB or Wi-Fi. |
| Settings | Connect a Control Hub to Wi-Fi and customize controller preferences, colours, themes and fonts. Bug reports open a filled-in GitHub issue. |

## Chassis setup

Import your CAD in **Setup → Robot**. In **Mechanisms → Chassis**, choose
**Mecanum** or **Swerve** under **Drivetrain**. For the Starter demo, select
**Change drivetrain in a copy** first. Use **+ Add to Chassis** for boards
and odometry. Tune the drivetrain in **Calibrate → Robot → Chassis tuning**.

Use **+ Add mechanism** for everything else that moves: an intake, a lift, an
arm, a claw or a shooter. On the Starter demo it makes a copy first and adds
to that. Assign each mechanism's motors and servos to hubs and ports in
**Setup → Hubs** and **Setup → Configure**; no Control Hub is needed for that.

## Starter Mecanum CAD

The built-in **Starter Mecanum demo** refreshes with each website build, including its setup, calibration and simulation examples. Routes you added to the demo stay with it. If you changed or calibrated the demo itself, the next build keeps it as your own robot, **Starter Mecanum (yours)**, with its measurements, calibration, routes and Control Hub, and puts a new demo beside it. With 20 robots there is no room for both, so the demo then stays as you left it. Student robots, imports and clones keep their own settings and routes.

Open **Setup → Robot** and select **Starter Mecanum demo**. For an editable copy,
right-click the robot name, choose **Clone**, and press Enter. In **Mechanisms → Chassis**,
drag to orbit the model. The Home button under the view cube brings back the front and
top view. **Robot tools** opens Debug, the two programmers and Servo Test.

The demo's 3D model comes with the site, so there is nothing to import. It loads by itself
whether you choose **Opt out**, keep robots in the browser or link a robot folder, and clones
of the demo keep it. The model is about 35 MB. Torque saves it with the rest of the app, so
**Ready offline** appears only once the model is saved too. Until then you can keep working:
Setup shows **Loading the Starter Mecanum model…** and the robot uses its measurements. If the
download is interrupted, reconnect and reopen Torque to finish it. A device without enough
memory for the model keeps the measurements.

**Save file…** on the demo or a clone includes the model, which makes the file about 119 MiB.
The [asset notes](../ui/assets/robots/NOTICES.md) describe the source assembly and its
attribution. Setup → Mechanisms shows product photos of the Control Hub, Pinpoint, pods and
wheels; they ship with the site in `ui/assets/mechanisms/` ([photo notes](../ui/assets/mechanisms/NOTICES.md)).
**Import CAD…** stays for a team's own robot.

## Connecting a Control Hub

**USB.** Plug the Control Hub into the computer with USB-C. The first time, Chrome has to be told
which device Torque may use, and its picker opens only on a press: the first button you press that
needs the robot opens it (or press **Connect USB** in Drive or under the connection button in the
bar), and you choose the Control Hub. [Chrome WebUSB](https://developer.chrome.com/docs/capabilities/usb)
remembers that once per site. From then on Torque connects by itself on every page whenever the Hub is
plugged in, and keeps it until you unplug it or close the tab. One Torque tab can hold the Hub at a time.

**Pulling the cable.** With the robot open in Drive over USB, Torque looks for that same robot over
Wi-Fi and carries on there, at once when this computer is already on its network and otherwise as soon as
it joins. It takes a few seconds on purpose: the robot stops its op mode when the cable goes, and Torque
never starts one again by itself. It counts as the same robot only when its Wi-Fi name and password match
what it said over the cable. If that Wi-Fi is lost later and the cable is back in, Drive goes back to the
cable.

**The Wi-Fi link goes on by itself.** The first time Setup reads a Hub over USB, Torque puts its Wi-Fi
link (`TorqueLink.java`) on it through OnBot Java, builds it and restarts the Robot Controller app, then
says so. It waits while an op mode is running or a build is going, never adds it while the team's own
code fails to build or it has saved code it hasn't built yet, and takes it off again if the build fails,
so the team's op modes stay. When an op mode, unbuilt code or code that doesn't build holds it back,
Torque says so once and what to do.

The link answers only Torque's own pages: `https://aloeveraz.github.io` (every GitHub Pages site of that
account shares this origin) and the local copy at `http://127.0.0.1:8787` or `http://localhost:8787`.
Anything on the robot's Wi-Fi could already reach the Robot Controller's own pages; the link adds no more
than that. To take it off, delete `TorqueLink.java` in OnBot Java and build.

Over the cable the website talks to the Hub the way Android Debug Bridge (ADB) does, and it
changes things on the robot:

- It reads the Hub's configurations and what is plugged into it, and in Setup it writes,
  activates and deletes configurations. Saving or activating a configuration restarts the
  Robot Controller app. If the app isn't running, Torque can start it.
- It copies a small relay to a temporary file on the Hub, starts it and deletes the file once
  the relay is running. The relay stops when the Hub is unplugged or the tab closes. Torque's
  Driver Station link runs through it, and a Driver Station on the robot's Wi-Fi has to wait
  while the cable has the robot.
- If another Driver Station has the robot (most often a Driver Hub left switched on), Setup →
  Hubs offers **Take the robot back**. Only when you press it, Torque restarts the Robot
  Controller app, which stops the op mode running on the robot, even if someone is driving it.
  Torque then stays connected between its own tasks until it lets go of the Hub, so unplug the
  USB-C cable to hand the robot back. It also lets go by itself if an op mode is running, or the
  robot does not say that none is.
- Torque keeps the robot's tuning checks in `/sdcard/FIRST/settings/torque/tuning` on the Hub.
- The browser makes an ADB key and keeps it in this site's storage, so the Hub knows it next
  time. Clearing site data removes the key. A Hub may ask to trust the browser the first time.

If another program holds the cable (desktop Torque, REV Hardware Client, Android Studio or an
ADB server), Torque says so. Quit those programs or run `adb kill-server`, then press
**Connect USB** again. **Release the Hub from ADB** explains how to release one device from a
computer running libusb ADB. See [the USB troubleshooting notes](WEB-PORT-ISSUES.md#when-the-hub-is-busy).

**Updating the Robot Controller app.** With the robot open in Drive over the USB cable, open the Driver
Station's menu → **Update Robot Controller**. A website cannot fetch FIRST's release file itself, so press
**Download FtcRobotController-release.apk from FIRST**, then **Choose the downloaded file**. Torque checks its
checksum before anything goes to the robot, installs it, and restarts the app. Over Wi-Fi it asks for the cable.

**Inspecting a Driver Hub.** With a robot open in Drive, plug the Driver Hub into the computer, open the
Driver Station's menu → **Self Inspect** → **Inspect Driver Station** and press **Choose Driver Hub**. The first
time, the Driver Hub's screen asks about USB debugging: tick **Always allow from this computer**, then tap
**Allow**. Torque only reads it.

Windows may need WinUSB and Linux may need
device access rules. See [Chrome's platform notes](https://developer.chrome.com/docs/capabilities/build-for-webusb).

**Wi-Fi.** You can save an optional Wi-Fi name when editing a robot in **Drive → Manage robots**. Use the bar’s Wi-Fi menu to copy the name and open the matching robot page after joining that network in the computer’s settings. A tab has no
network picker for nearby SSIDs. The [Network Information API](https://developer.mozilla.org/en-US/docs/Web/API/NetworkInformation/type)
reports connection types. **Drive → Program & Manage** opens the
[REV Robot Controller Console](https://docs.revrobotics.com/duo-control/menu/control-hub-gs/connect-to-the-control-hub-robot-control-console)
in a separate tab (`http://192.168.43.1:8080/` on the robot’s own Wi-Fi). Other robot websites open in their own tabs too.

Setup and Calibrate use a robot over Wi-Fi through Torque's Wi-Fi link in its Robot Controller
app, which goes on by itself the first time the Hub is connected over USB (see above). Join the
robot's Wi-Fi and Torque finds it by itself: it looks at the robots you saved and at the addresses a
Control Hub (192.168.43.1) and a Robot Controller phone (192.168.49.1) give themselves. Chrome asks to allow Torque to find devices on your local network
the first time; allow it, or change it later in the site settings.
[Local Network Access](https://developer.chrome.com/blog/local-network-access) and the target's
cross-origin permissions can also restrict camera or other requests from an HTTPS site.

**What the cable and Wi-Fi can do.** Live tuning, **Setup → Debug** and sending code to the robot work
over either. **Setup → Servo Test** and reading the devices on the Hub’s own USB ports need the USB-C
cable. **Program & Manage** opens over the robot’s Wi-Fi. **Drive** has Torque’s FTC Driver Station. With a
MotionModule, save the code and upload it from the MotionModule’s own web controls. For supervised
TeleOp practice by an invited driver, see the [optional local driver host](REMOTE-ACCESS.md).

## Putting a robot on your Wi-Fi

**Set up Wi-Fi over USB-C** under **Control Hub tools** in **Drive** or **Setup → Connect** puts a Control Hub on a Wi-Fi you already have, so this computer keeps its internet while
you work on the robot. It is for practice away from events only: at an event the robot's own Wi-Fi is the only one allowed (rule R704). Plug the Hub
in with USB-C, type the Wi-Fi's name and password, and Torque shows the robot's address. Anyone on that Wi-Fi can drive the robot,
change its code and read the robot's own Wi-Fi password, so use one that only your team uses. A REV Driver Hub cannot connect while
the robot is there.

The first time, Torque puts a helper (`TorqueWifi.java`) in OnBot Java, builds it and restarts the Robot Controller app. From then
on the robot looks for your Wi-Fi as soon as its Robot Controller app starts, and joins it. If it does not find it, or anything goes
wrong, it uses its own Wi-Fi. The Hub's own system turns that one on first, so it can show for a short while after power-on. The Hub keeps the Wi-Fi's password in Android's saved networks and a note of its name
in `/sdcard/FIRST/settings/torque/wifi.properties`. Torque itself does not keep the password. Connecting to another Wi-Fi makes the robot forget the old one first, even if the new one does not work.

When the robot is on its own Wi-Fi because yours was not there, it looks for yours again by itself: after a minute, then after twice
as long each time, up to ten minutes. Its own Wi-Fi is off for about twenty seconds then, so it does not look while any device is on
it, nor for ten minutes after a Driver Station was. The robot also keeps its address: when the router gives it another one, it takes
the old one back if no other device answers at it. Only the router can promise an address, so reserve it there if it must never change.

A robot with an older helper shows **Update Wi-Fi helper** in the same section while it is on your Wi-Fi. On its own Wi-Fi, **Join now**
updates the helper too. Both need the cable, not the password.

**To go back**, plug the cable in and press **Go back to the robot's own Wi-Fi** in the same section. It takes the Wi-Fi out of the
Hub, removes the note and takes the helper off, and says so if any of that could not be done. Do this before you leave for an event, then switch the robot off and on and check that your Driver Station connects to it.

## Updates, backup and recovery

In the three-dot menu, choose **Back up team files**. This creates a ZIP of selected local files or a folder, with a limit of 1,000 entries and 32 MiB of uncompressed content. Use **Open ZIP** to verify checksums and download a selected file or ZIP copy. For large CAD, copy the robot folder using the system file manager.

**Control Hub updates** in the same menu keeps one selected ZIP, APK, BIN or IMG file up to 512 MiB in private browser storage. You can compare it with a SHA-256 checksum from the publisher and download it when offline. Retain the original. This check cannot establish compatibility. No update is installed automatically.

Expand **How to update your Hub** for instructions. FIRST documents the Hub console's
Manage workflow for [Control Hub OS](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/controlhub_os/Updating-the-Control-Hub-OS.html),
[Hub firmware](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/hub_firmware/Updating-Hub-Firmware.html)
and the [Robot Controller app](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html).
Download the correct package while online. Hub OS and firmware updates run in the Hub’s console and
can restart it, and Torque never starts those. The Robot Controller app can also be updated from
**Drive**: see **Updating the Robot Controller app** above.

The [REV backup and restore workflow](https://docs.revrobotics.com/rev-hardware-client/duo/control-hub/restore)
includes files from the Hub such as robot code and configuration. A Torque project or
exported XML file cannot restore that entire collection. Full Hub backup, restore and
recovery of a Hub that cannot boot are unavailable in this preview.

### Control Hub factory reset

**⋮ → Control Hub factory reset** requests an Android factory data reset on a REV Control Hub v1.0 over USB-C. This erases the Hub’s user data including configurations, programs, installed apps and saved networks. The installed OS and firmware versions stay in place. Back up Hub files with the [REV Hardware Client](https://docs.revrobotics.com/rev-hardware-client/duo/control-hub) first. Torque’s local projects stay on your computer.

1. Stop the robot, close it in Drive and disconnect other Driver Stations. Keep battery power connected.
2. Select **Choose Control Hub** and check the serial number against the intended device.
3. Acknowledge the warning and press **Start 10-second countdown**. Choose **Cancel** during the countdown to stop it.
4. Keep the Hub powered while it restarts. Reconnect and check the Hub before using it. You may need to reinstall the [Robot Controller app](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html) and restore your configuration.

Torque checks the English Android 7.1 Settings screens. If a screen is unfamiliar or locked, Torque stops. A sent request does not verify that Android finished erasing the Hub. To remove only a home network, use **Disconnect Hub from Wi-Fi** instead.

## Other hardware

**Settings → About → Device support** checks which features Chrome exposes to Torque, including policy restrictions when visible. The list does not request a device or verify its connection.

The Axon and SWYFT screens use [WebHID](https://developer.chrome.com/docs/capabilities/hid)
and [Web Serial](https://developer.chrome.com/docs/capabilities/serial) respectively.
Connection requires an explicit selection. These paths have been exercised with simulated
devices only. A browser can suspend or close a tab, so a software stop cannot be guaranteed.
Axon firmware changes and recovery are unavailable. **Setup → Servo Test** moves a servo from the Control Hub over the USB-C cable.
Field camera tools support a local webcam with permission, a manually entered local Pi
address with CORS, and downloads for printable tags and the Pi camera software.

## Optional download

[Download Torque Local](https://aloeveraz.github.io/torque/Torque-Local.zip) from **Settings → About** on the deployed site. Extract it and run `node start.cjs` with Node.js 24 or newer. This opens a static server on loopback. The ZIP includes all browser assets and needs no npm install. From a fresh source checkout the same command prepares missing public assets using Git and npm. Use `node start.cjs --updates` to opt in to automatic website updates. See [Torque Local and invited drivers](REMOTE-ACCESS.md) for the separate, optional HTTPS listener.

## Build and preview

Developers need Git, a recent Node.js (22 or newer) and npm. The first command fetches
the pinned simulator source and dependencies and builds public assets without a JDK.
Run it on a fresh checkout or when simulator dependencies change.

```sh
npm run prepare:web
npm start
```

Open [the local preview](http://127.0.0.1:8787/torque/). The preview server only serves
static files on loopback. It has no device API. The Electron entry point remains available
as `npm run start:desktop` with the desktop dependencies installed.

`npm run build:web` generates `dist/web/torque/`. Building locally never publishes
anything. Preserve the generated bytes and relative paths, including `sw.js` and the
WebAssembly files. The service worker verifies SHA-256 hashes before activating an offline
copy. On the public site its scope is limited to `/torque/`. Other pages on the same
origin share browser storage and permissions, so that origin must be trusted.

## Publishing from main

Push web changes to `main` in [AloeVeraZ/torque](https://github.com/AloeVeraZ/torque). The [website workflow](https://github.com/AloeVeraZ/torque/actions/workflows/web.yml) builds the public assets and local download, runs the web checks and deploys through GitHub Pages. The deployment uses the contents of `dist/web/torque/` as the site root. GitHub supplies the `/torque/` prefix from the project name, so `index.html` opens directly at [aloeveraz.github.io/torque/](https://aloeveraz.github.io/torque/).

For initial setup, select **GitHub Actions** under **Settings → Pages → Build and deployment → Source** in this repository. The [Pages workflow](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) uses that repository’s built-in permissions. The same repository hosts [desktop releases](https://github.com/AloeVeraZ/torque/releases). Website deployment runs independently of [desktop publishing](UPDATES.md#publishing-later).

For a local packaging check, run `npm run package:web` after preparing the build. It creates `dist/web/torque/Torque-Local.zip` and `local-manifest.json`. Both stay out of the offline cache so ordinary users never download the launcher. The site’s HTTPS origin is the trust source for local updates. Hashes detect incomplete and mixed downloads.

## Checks

Run `npm run test:web` on a prepared checkout. It builds and packages once, then runs the web unit suites and browser walkthroughs with two workers, isolated profiles and temporary folders. Results and logs are under `test-results/web/`. The runner ignores the hosted-site flag. Driver tests use loopback TLS and simulated robot packets. They never need a real robot.

The browser tests require installed Chrome, OpenSSL for the temporary test certificate, the repository’s Electron dependency and a matching Playwright Core with Chromium, Firefox and WebKit. Set `DECK_PLAYWRIGHT` to that module or prepare the local test cache.

```sh
npm install --prefix .cache/web-tests --no-save playwright-core@1.65.1
node .cache/web-tests/node_modules/playwright-core/cli.js install chromium firefox webkit
npm run test:web
```

See [web port issues](WEB-PORT-ISSUES.md) for remaining restrictions, device coverage and the earlier desktop test incident.
