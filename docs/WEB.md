# Torque in a browser

Open [Torque](https://aloeveraz.github.io/torque/) in a current desktop version of Chrome on Windows, macOS, Linux or ChromeOS.
Other desktop Chromium browsers such as Edge and Brave can load it. Available hardware
features depend on browser settings, drivers and school policy. Safari, Firefox and mobile
browsers get a page listing supported browsers before the app starts.

## Going offline

1. Open the site while online. Wait for **Ready offline** on Drive before switching networks.
2. Bookmark the complete address ending in `/torque/`. Use that same address and browser profile offline.
3. Use **Setup → Save file** to keep an independent copy of a robot project. **Open file** loads it again.
   In browsers that support local file permissions, Torque can update a selected file. Otherwise
   it downloads a copy or a ZIP for a group of files.

There is no account. Saved robots, settings, imported fonts, models and local project data
stay in the browser or the files you choose. Private browsing, storage eviction, a school
profile reset or clearing site data can remove the browser copy. Another computer or
another address, including localhost, starts with separate storage.

**App updates** in the three-dot menu checks for a new offline copy. Close all Torque tabs
and reopen the bookmark to use a pending update. A failed download leaves the current
offline version active. The cache covers the app, including the physics and CAD workers.
It excludes robot traffic, projects, external pages and update packages for the Hub.

## What works locally

| View | Browser workflow |
| --- | --- |
| Drive | Save robot addresses, reopen recent pages, check Hub versions and open the robot console. The five recent entries track pages opened. Chrome prevents Torque from reading another site's connection status. |
| Setup | Edit robot geometry, wiring, mechanisms and configurations. Import models including STEP, load or save FTC XML, and edit a local MotionModule `hardware.py` file. The public build uses drawings and simplified geometry where vendor CAD cannot be redistributed. |
| Calibrate | Practice with the simulated robot and inspect controller input. A live Hub and its readings are unavailable for robot tests. |
| Simulate | Plan and run routes, practice with a keyboard or gamepad, review results and edit run videos. The worker runs DSIM, Rapier and Torque's built-in route follower. You can edit and export team code. This build has no runtime for arbitrary Java or Python. |
| Export | Save paths, robot configurations, code and logs locally. Use the robot's own tools to deploy files. |
| Settings | Manage robots, controller preferences, colours, themes and fonts. Bug reports download as local files. |

## Connecting a Control Hub

**USB.** Use **Drive → Check USB** or **Setup → Hubs → Check USB** and select the
Control Hub. [Chrome WebUSB](https://developer.chrome.com/docs/capabilities/usb)
requires a user gesture and permission. Reconnecting a previously allowed device can
change the button label. Opening Torque alone never runs the version query.

Torque checks the device description and Android Debug Bridge interface, requests only
the model, product, Hub OS, Android and Robot Controller versions, then releases USB.
It sends no authorization keys, installs no relay and has no command entry field.
A busy interface, an authorization challenge or a blocked USB policy can prevent the read.
On a busy connection Torque retries the interface claim briefly. **Release the Hub from ADB**
explains how to release the selected device from a computer running libusb ADB. **Try again**
rechecks a single previously allowed Hub. **Choose another Hub** opens Chrome's chooser.
See [the USB troubleshooting notes](WEB-PORT-ISSUES.md#when-the-hub-is-busy).

Windows may need WinUSB and Linux may need
device access rules. See [Chrome's platform notes](https://developer.chrome.com/docs/capabilities/build-for-webusb).

**Wi-Fi.** Join the robot's network in the computer's Wi-Fi settings. A tab has no
network picker for nearby SSIDs. The [Network Information API](https://developer.mozilla.org/en-US/docs/Web/API/NetworkInformation/type)
reports connection types. **Drive → Program & Manage** opens the
[REV Robot Controller Console](https://docs.revrobotics.com/duo-control/menu/control-hub-gs/connect-to-the-control-hub-robot-control-console)
at `http://192.168.43.1:8080/` in a separate tab. Other robot websites open in their own tabs too.
[Local Network Access](https://developer.chrome.com/blog/local-network-access) and the target's
cross-origin permissions can restrict camera or other requests from an HTTPS site.

**Live control.** FTC Robocol needs raw UDP on port 20884. Chrome reserves
[Direct Sockets](https://developer.chrome.com/docs/iwa/direct-sockets) for installed
Isolated Web Apps. WebRTC and WebTransport use different protocols. Electron's USB drive
path also copies and runs a relay on the Hub. Both routes fall outside this browser-only,
read-only preview. Live FTC driving, hardware calibration, on-robot debugging, configuration
writes and automatic deployment remain unavailable. Use a Driver Station for live FTC control.

## Updates, backup and recovery

Drive includes links under **Hub updates and backups**. FIRST documents the Hub console's
Manage workflow for [Control Hub OS](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/controlhub_os/Updating-the-Control-Hub-OS.html),
[Hub firmware](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/hub_firmware/Updating-Hub-Firmware.html)
and the [Robot Controller app](https://ftc-docs.firstinspires.org/en/latest/ftc_sdk/updating/rc_app/Updating-the-RC-App.html).
Download the correct package while online. Any update runs in the Hub's console and can
restart it. Torque never starts an update on the Hub.

The [REV backup and restore workflow](https://docs.revrobotics.com/rev-hardware-client/duo/control-hub/restore)
includes files from the Hub such as robot code and configuration. A Torque project or
exported XML file cannot restore that entire collection. Full Hub backup, restore and
recovery of a Hub that cannot boot are unavailable in this preview.

## Other hardware

The Axon and SWYFT screens use [WebHID](https://developer.chrome.com/docs/capabilities/hid)
and [Web Serial](https://developer.chrome.com/docs/capabilities/serial) respectively.
Connection requires an explicit selection. These paths have been exercised with simulated
devices only. A browser can suspend or close a tab, so a software stop cannot be guaranteed.
Axon firmware changes and recovery are unavailable. The Hub-based Servo Test cannot move hardware.
Field camera tools support a local webcam with permission, a manually entered local Pi
address with CORS, and downloads for printable tags and the Pi camera software.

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

`npm run build:web` generates `dist/web/torque/`. The public URL is
`https://aloeveraz.github.io/torque/`. Serve the directory there with its trailing slash
so it opens Torque directly. Building locally never publishes anything. For
[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site),
preserve the generated bytes and relative paths, including `sw.js` and the WebAssembly files.
The build also produces a root `.nojekyll` file for standalone hosting. The portfolio needs only the `torque/` directory. The worker verifies SHA-256 hashes before
activating an offline copy. Its scope is limited to `/torque/`. Other pages on the same
origin still share origin-level storage and permissions, so that origin must be trusted.

## Checks

Run `node --test tests/web-*.test.cjs` and, after building, `node tests/web-ui.cjs`.
Run `node tests/web-offline-ui.cjs` to close the test browser, stop its local server
and reopen the saved bookmark offline.
The UI checks use Chrome and Playwright Core (`DECK_PLAYWRIGHT` or the local Playwright
cache), an isolated profile, `tests/no-robot.cjs`, simulated device APIs and local requests.
They cover the unsupported page using a Safari browser identifier, offline reload, local
files, simulation, exports and USB denial. Set
`TORQUE_WEB_ORIGIN=pages` for either UI command to run against GitHub
Pages with a fresh profile. The permission denial, busy interface and retry in these
tests use simulated devices. The physical Hub's software versions were also read with
Chrome on macOS at the local origin. [Web port issues](WEB-PORT-ISSUES.md) records the
remaining restrictions, device coverage and desktop test incident.
