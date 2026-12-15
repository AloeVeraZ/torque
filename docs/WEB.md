# Torque in a browser

Open the [local preview](http://127.0.0.1:8787/torque/) in desktop Chrome. The latest
robot folder workflow is local to this checkout. The [public site](https://aloeveraz.github.io/torque/)
still runs the earlier release. The browser targets Windows, macOS, Linux and ChromeOS.
Other desktop Chromium browsers such as Edge and Brave can load it. Available hardware
features depend on browser settings, drivers and school policy. Safari, Firefox and mobile
browsers get a page listing supported browsers before the app starts.

## First start and offline use

1. Open Torque while connected to its site. The browser begins downloading the app, including its physics and CAD workers, immediately. There is no installer or account.
2. Select **Choose robot folder**. Pick a dedicated folder on this computer and allow Chrome to read and write there. You can also open an existing Torque folder. If a school policy blocks folders, **Use browser storage** keeps a separate library in that profile.
3. Wait for **Ready offline**, then bookmark the full address ending in `/torque/`. Reopen it in the same browser profile when working on the robot's Wi-Fi. Chrome may need renewed permission. Select **Open** beside your folder name to grant it again.

On each launch Torque checks the list of cached files and requests missing ones with SHA-256 integrity checks. If offline setup fails, reconnect to the site and reopen Torque. Check **App updates** in the three-dot menu for a new offline copy. Close all Torque tabs before reopening an updated version. The old service worker stays active if a download fails.

## Robot folders

- **Torque.json** holds the saved robot list, Wi-Fi names, projects, routes, configurations, calibration and related settings. **Torque models** holds imported CAD by content hash. Copy the JSON and the models directory together. App code runs from the site or its offline cache. Torque never runs code from this folder.
- With folder storage, the browser remembers the chosen directory handle. Changes to the library and project are written to disk. The browser still keeps its own appearance, controller preferences, update package and file grants. A previously used browser library is left intact. Uncheck **Copy this browser’s robots into a new folder** to start empty. Existing folders take precedence over that option.
- On Drive, select the folder name for its location and **Change folder**. The same control is under **Settings → Saved robots → Robot folder**. Allow an in-progress save to finish before closing the tab. **Setup → Save file** makes a separate project file.
- A missing or invalid previously selected folder stops startup before the editor opens. Restore the missing files or select a different folder. If another editor or tab changes Torque.json, Torque stops saving. Use **Download changes** to preserve the pending JSON. To inspect it, save the downloaded file as `Torque.json` in a separate folder with a copy of **Torque models** if present, then open that folder. Keep the original until you have checked both copies.
- Clearing site data can remove browser-only robots, saved permissions and the offline cache. It leaves the chosen folder on disk. Reconnect to the site and choose that folder again. A cloud-synced folder may be copied by the computer's own sync service. Use a local folder to keep data on this device.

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

**Wi-Fi.** You can save an optional Wi-Fi name when editing a robot in Settings. Use the bar’s Wi-Fi menu to copy the name and open the matching robot page after joining that network in the computer’s settings. A tab has no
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

Open **Drive → Hub updates and backups**. **Back up team files** creates a ZIP of selected local files or a folder, with a limit of 1,000 entries and 32 MiB of uncompressed content. Use **Open ZIP** to verify checksums and download a selected file or ZIP copy. For large CAD, copy the robot folder using the system file manager.

**Prepare update** keeps one selected ZIP, APK, BIN or IMG file up to 512 MiB in private browser storage. You can compare it with a SHA-256 checksum from the publisher and download it when offline. Retain the original. This check cannot establish compatibility. No update is installed automatically.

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

**Settings → Saved robots → Device support** checks which features Chrome exposes to Torque, including policy restrictions when visible. The list does not request a device or verify its connection.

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
Run `node tests/web-offline-ui.cjs` to verify cache repair and reopen the bookmark offline in a new Chrome process. Use `node tests/web-folder-ui.cjs` for folder persistence and conflicts and `node tests/web-maintenance-ui.cjs` for team archives and update files.
The UI checks use Chrome and Playwright Core (`DECK_PLAYWRIGHT` or the local Playwright
cache), an isolated profile, `tests/no-robot.cjs`, simulated device APIs and local requests.
They cover the unsupported page using a Safari browser identifier, offline reload, local
files, simulation, exports and USB denial. The local tests use the loopback server and isolated browser storage. The permission denial, busy interface and retry in these
tests use simulated devices. In the earlier round, the physical Hub’s software versions were read with
Chrome on macOS at the local origin. [Web port issues](WEB-PORT-ISSUES.md) records the
remaining restrictions, device coverage and desktop test incident.
