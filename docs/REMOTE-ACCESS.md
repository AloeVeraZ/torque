# Torque Local and invited drivers

Use [Torque in the browser](https://aloeveraz.github.io/torque/) for regular work. Only the computer beside the robot needs the optional local download to host a driver. The operator at that computer controls invitations in a terminal. Guests need a browser, a code and the operator’s approval.

## Start locally

1. Get **Torque Local** from **Settings → About** or the [website download](https://aloeveraz.github.io/torque/Torque-Local.zip). Extract the entire ZIP. Have Node.js 24 or newer available.
2. Open a terminal in the extracted `Torque-Local` folder and run `node start.cjs`. Leave the terminal open.
3. Open [localhost](http://127.0.0.1:8787/torque/) in desktop Chrome. Pick your existing robot folder or start a new one. The website and localhost each need their own folder permission. No router changes are needed for local use.

The public site follows the latest successful deployment from `main`. To opt in locally, start with `node start.cjs --updates`. This setting persists in `.torque-web` in your home directory. Checks run at startup and every 15 minutes while running. Torque stages the complete browser build, verifies each file against the SHA-256 manifest from the HTTPS site and switches only after verification. It keeps earlier versions on disk. If a download fails, it keeps serving the working version. Use `node start.cjs --no-updates` to turn checks off.

Automatic updates cover the website files. The host, launcher and driver code run outside the browser and stay as downloaded. Download a fresh ZIP for changes to those files. No automatic update can change the configured robot, open a router port or grant a guest access.

## Before you share

Use a simulator first. A real robot can move during INIT. Internet delay, a host crash or a lost packet can prevent a stop request from arriving. A local operator must have an independent way to stop the robot, keep the area clear and confirm the robot stops on lost input. Do not rely on the browser, terminal or network alone for a physical stop. Use the official Driver Station for competition. This feature is for supervised practice.

The computer must reach both the robot’s private network and the guest network. For example, a computer connected to a Hub’s Wi-Fi might need a separate Ethernet connection to the router. Do not bridge those networks.

Use a private network where possible. For a router forward, use a network you administer. Give the host a stable LAN address. Use a dedicated DNS hostname with an HTTPS certificate trusted by the guest and a matching PEM private key kept outside the checkout. The listener requires TLS 1.3. Do not share the key. See [OWASP’s guidance on TLS](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html).

## Share only Drive

Stop any previous copy of the launcher. In the examples, replace the host LAN address, public hostname, file paths, robot address and TeleOp name. Keep the command on one line. Set the public port in `--origin` and the host’s listening port in `--port`.

For an FTC Control Hub, choose one installed team TeleOp before starting. This exposes the driver page, two standard gamepads, INIT, START, STOP, battery and telemetry. It cannot select another program, run an autonomous, install code, reconfigure hardware, access USB or open the Hub’s management page.

```sh
node start.cjs --share --listen 192.168.1.15 --port 9443 --origin https://drive.example.org:9443 --cert /private/fullchain.pem --key /private/key.pem --ftc 192.168.43.1 --teleop "Team TeleOp"
```

For a different robot that supplies its **own dedicated driver website**, replace the FTC parameters with `--robot`. This shares the entire named HTTP service, including its API and same-port WebSocket. Use a driver-only service. Do not point it at a management console, file server, router, camera administration interface or the Hub’s Program & Manage port. Cookies and authorization headers are stripped. Pages that require sign-in, external resources, hard-coded addresses, other ports or a separate camera origin may fail. The robot’s own driver code is responsible for handling lost contact and stopping.

```sh
node start.cjs --share --listen 192.168.1.15 --port 9443 --origin https://drive.example.org:9443 --cert /private/fullchain.pem --key /private/key.pem --robot http://192.168.1.80:8000
```

1. If remote access is needed, allow the single chosen TCP port in the host firewall and forward that port on the router to the host’s LAN address and listening port. In these examples the mapping is TCP 9443 to 192.168.1.15 port 9443. Limit the source to the guest’s address where possible. Never forward the editor port 8787, raw UDP, ADB or a port on the robot itself. Torque does not configure your firewall or router. Some school and carrier networks prevent inbound connections.
2. Share the printed guest HTTPS address privately. Type `invite` in the host terminal and give the guest the one-time code. It expires after two minutes. The guest enters it and tells the operator the six-digit number shown. Verify their identity independently before approving.
3. At the host, type `approve` followed by the guest’s number, for example `approve 042718`. The guest can now select **Open robot controls**. Only one approved session is allowed. It expires after five minutes. Approving an FTC guest gives them permission to start that TeleOp.
4. For FTC, the guest selects **Connect** and centers a standard gamepad. Confirm that the area is safe before INIT and again before START. STOP ends the session. On loss of focus, a controller change while armed or interruption of the input stream, the driver attempts to stop. The host cuts off stale input after 500 ms. After a disconnect a fresh invitation is required. Never assume that a physical robot stopped without checking.
5. The operator can press Enter or type `revoke` at any time to end access. Type `quit` or press Ctrl+C to stop hosting, then remove the temporary firewall rule and router forward. For a web robot, revocation cuts the connection. It cannot generate a robot-specific stop command.

Invitations and browser sessions live in memory. The host checks the expected origin, session and guest address, and rejects unapproved WebSocket upgrades. These controls follow [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html). Use a hostname dedicated to this service. Keep other apps and the local Torque editor on separate origins.
