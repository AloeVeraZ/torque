# Repository workflow

- Work and commit on `testing`. Keep `main` at its approved baseline until the user explicitly requests promotion to main.
- Work in the `torque` folder. Its GitHub repository is [AloeVeraZ/torque](https://github.com/AloeVeraZ/torque) (`origin`): the website, the desktop app, releases and issues. `AloeVeraZ/Torque-RobotController` is archived: never push to it or link to it.
- Do not push code, tags, releases, or branches until the user authorizes a push. A push to `main` publishes the live website.
- "Push an update to testing" means a macOS (Apple Silicon) build only: set `testingReleaseTargets` in `package.json` to `["macos-arm64"]`, raise the version, and push. Add `"windows"` and `"steamdeck"` (Linux) only when the user explicitly asks for a Windows or Linux build in that request.
- The current 2.4.21 simulation release must work on Windows x64, Steam Deck/Linux and Apple Silicon, with responsive Steam Deck LCD/OLED layouts. Intel Mac and Android are unsupported.
- After publishing 2.4.21 to testing, future prompts default to local development on this laptop's Windows driver station. Hold GitHub pushes/releases and Apple/Linux work until the user requests them; this release's push authorization does not carry forward to future prompts.
- The robot supplies its own web controls. Drive offers connection actions and the five most recently connected robots (two on a phone, so Drive fits without scrolling). Manage saved robots in Settings. The Wi-Fi list lives under the bar's Wi-Fi button, and app updates stay in the three-dot menu.

# How a change gets made

Work has two parts. The first is quick and goes round as many times as the user needs. The second, the audit, is slow and happens once, when the user says so. Do not audit after every feature: that is what made a few UI changes take hours.

**1. Build it, test it, then let the user try it.**
- The user asks for a feature or a fix. Make it.
- Before handing it back, use the changed controls as a student would in a test copy of the app. Run the unit or UI checks nearest the change and look at the affected screen. If a click fails or the layout gets in the way, fix it and try the same steps again. Keep this loop focused on the requested behavior.
- Once those checks pass, start the latest app on this computer (`npm start` from the repository folder). Tell the user what passed, what still needs their judgment, and where to try it.
- No reviewer agents, no full test list and no audits (`design-audit`, `layout-audit`, `window-fit-ui`) in this part.

**2. Go round with the user.**
- The user tries it and says what is wrong, what they meant instead, or how it should look. Change that, start the app again on the latest code, and say so. Repeat until the user says that feature is right.
- Then the next feature, the same way. Several features can be settled before anything is audited.
- Commit each round on local `testing` as you go, so nothing is lost. Until the audit these commits are work in progress: do not call them finished, and never push them to GitHub.

**3. Ask before the audit.**
- When the user says everything looks good, or every feature they asked for seems settled, ask once: "Should I start the audit now?" Do not start it unasked.
- The user may also ask for it outright: "audit it" and "push it to testing" both mean run the audit first.

**4. The audit, once, over everything built since the last one.**
- First start the latest app on this computer, so the user can keep testing while the audit runs.
- Review all the changed code (fresh reviewer agents for a large change), run every check (`npm test`, the UI tests near the changes, and the audits under Design below), fix what they find, and go again until a round finds nothing.
- Then the work counts as on `testing`: start the app once more on the audited code, and report what the audit found and fixed and anything that could not be checked (for example, what only a real robot can show).

**Always, in either part.**
- Code that moves a real robot, or writes or deletes files on one, is read through before the user runs it on real hardware, however quick the round.
- A real Control Hub is often plugged into this computer. Every test that starts the app goes through `tests/no-robot.cjs`, so no test copy of Torque reaches it.
- When a change is big enough for sub-agents, the main session manages and checks the work. Worker agents run at Opus medium effort at most, and on a cheaper model when that is good enough.

# Design

- Torque has one view: every screen always shows all of its controls, tuning included. The Simple/Advanced switch and the "Advanced mode" label were removed at the user's request (2026-12-05); do not add a mode switch back.

- The rules of the UI's look are at the top of `ui/tokens.css`; read them before changing a screen. The colour's accent (Settings → App colour, `ui/themes.js`) marks the main action, where you are and what is picked; other colour means the robot's state or an alliance. Motion uses the shared keyframes and durations in `tokens.css` and stops under reduced motion.
- Colours and themes: a colour (Settings → App colour, Driver Station colour) sets the palette; a theme (Torque, DEV, or one imported from a folder) sets how the screens are drawn. Draw with the theme tokens (`--accent`, `--bg`, `--surface`, `--text`, `--muted`, `--line`), never a fixed colour, so every colour and theme and `docs/THEMES.md` keep working.
- `ui/base.css` draws every shared control (`.primary`, `.secondary`, `.text-button`, `.segmented`, `.tag`, `.notice`, fields, tick boxes, sliders). A screen's stylesheet sizes and places them; it never gives them a look of its own.
- Stylesheets are layered (`base`, `features`, `system`, declared in `ui/tokens.css`): a screen's own file goes in `features`; `ui/shell.css` and `ui/workspace.css` are `system` and win over it.
- A new part is a title and rows before it is a box: one level of boxes, no capsules, no tracked capitals, no arrows on buttons, no badge that is not a state, no helper line that repeats its label. Numbers that matter are set in the display face (`.reading`).
- The mark is τ (`MARK` in `ui/sim-video.js`); every icon and the installer's pictures are drawn from it by `npx electron tools/icons.cjs`. Never hand-edit `ui/icon.*` or `packaging/installer*`.
- A bar that sticks while its pane scrolls is clear where it starts and fills with the theme's ground once it sticks (`container-type: scroll-state` in `ui/workspace.css`), so nothing shows through its words.
- On-screen words read like a person wrote them: plain full sentences that say what to do, buttons and places named exactly as they appear (Setup → Mechanisms), "Torque" and never "Deck". Cut a line that only repeats its label. Words copied from the real FTC Driver Station stay as they are.
- Settings → Text can put OpenDyslexic or a user's own font on every screen, each drawn at Inter's size so no screen changes with the font. A label still wraps before it runs into its neighbour, and a place sized for Inter's words gives way under `:root[data-font-wide]` (a user's font that stays much wider).
- In the audit (see How a change gets made), when the UI changed, run `tests/design-audit.cjs` (it measures these rules on the real app in both themes) with `tests/layout-audit.cjs` and `tests/window-fit-ui.cjs`. Run `tests/layout-audit.cjs` again with `DECK_TEST_FONT=dyslexic`. These are not run while the user is still trying a feature.

