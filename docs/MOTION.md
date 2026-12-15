# Motion and Reduce motion

Torque has one Reduce motion switch. It is a tick box in the three-dot menu, and the same box sits in Simulate → Video
editor → Cameras. It starts as the computer's own setting (Reduce motion on macOS, "Show animations" off on Windows, the
desktop's setting on Linux) and follows it until you tick or untick the box. After that your choice is kept on this
computer, and it wins over the computer's setting in both directions.

## What other apps and games do

- **Video editors.** We found no sign that DaVinci Resolve, Premiere Pro or Final Cut Pro follow the system's reduce
  motion setting in their preview, and none that change the exported video for it. Final Cut Pro's accessibility report
  ([VPAT](https://support.apple.com/content/dam/edam/applecare/images/en_US/otherassets/accessibility/vpat_fcp_10_6.pdf))
  covers VoiceOver and warns that effects may flash, but says nothing on motion. Canva is reported to steady playback
  only, never the export (from a search result: its own page would not open). We could not check CapCut or iMovie.
- **Games give the most control.** Halo Infinite has separate sliders for screen shake, blur and full-screen effects
  ([Xbox guideline 117](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/117)). The
  Last of Us Part II has camera shake, motion blur, dolly zoom and camera distance
  ([PlayStation](https://www.playstation.com/en-us/games/the-last-of-us-part-ii/accessibility/)). Sea of Thieves lets
  you turn off the camera re-centring by itself.
- **The guidelines agree on what to change.**
  - The [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/avoid-or-provide-option-to-disable-any-difference-between-controller-movement-and-camera-movement/)
    name shake, bob, blur and a camera that turns without the player as the usual causes of sickness.
  - Xbox guideline 117 asks for a way to turn off automatic camera movement and moving backgrounds. Its example is a
    menu's "Animate background" toggle.
  - Apple's [Reduced Motion criteria](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria)
    say to stop decorative motion and spinning, and to replace meaningful motion with a dissolve or a colour change,
    not remove it. A setting inside the app is fine.
  - [WCAG 2.3.3](https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions.html) does not count changes
    of opacity or colour as motion.
- **What players say.**
  - A camera that sways, drifts or smooths after the player is what makes people ill
    ([No Rest for the Wicked forum](https://forum.norestforthewicked.com/t/linked-camera-motion-smoothing-triggers-motion-sickness/21431)).
    Players there ask for one "reduce camera motion" switch.
  - A toggle that leaves out cutscenes is a common complaint
    ([Steam](https://steamcommunity.com/app/680420/discussions/0/3075370188231695784)).
  - A still camera can hide what the motion was showing
    ([Can I Play That on Clair Obscur](https://caniplaythat.com/2025/12/04/clair-obscur-expedition-33-accessibility-review/)).
  - Resident Evil Requiem sets its motion options from one preset before the title screen
    ([Can I Play That](https://caniplaythat.com/2026/05/11/resident-evil-requiem-accessibility-review/)).

## What Torque copied

- **One switch, offered in two places, with the system's setting as the start.** It works at once, with no restart, and
  covers every window, the Driver Station too.
- **Steady cameras in the video editor's preview.**
  - Every moving camera (Main, Rear chase, Front corner, Scoring, Pick-up, Follow the action, Orbit, Field side) stands
    still.
  - It turns only slowly to keep the robot in view.
  - When the robot has moved on (a turn of more than 30°, or 3 seconds in one place), the picture cuts to the camera's
    next spot.
  - So the camera never sways or glides, and the robot stays in the picture.
  - Contact replays cut to the close-up instead of zooming in, and their red ring does not pulse.
- **The saved video is unchanged.** No editor we found changes its export for this, and a team sharing a video wants
  the camera they picked. The box's own line says so.
- **Fades stay.** Cross dissolves, dips to black, title fades and the end card are opacity, which Apple and WCAG name as
  the safe replacement for motion.
- **State still shows.** Under Reduce motion the app's CSS animations and transitions stop. Each change of state is
  shown at once instead:
  - a page or dialog appears without fading in;
  - the joining Wi-Fi icon holds its first arc lit;
  - a waiting ring stands still with its lit quarter;
  - a live dot stays green;
  - the IMU turn film shows its still with an arrow.
- **Backgrounds slow down.** DEV, FIRST and NYC FIRST keep turning their text-character background at a fifth of its
  speed, with no scan line.

## What moves, and what Reduce motion does to it

| What | Where | Can cause motion sickness | Under Reduce motion |
| --- | --- | --- | --- |
| Video editor cameras: Orbit, Follow the action, Rear chase, Main and the rest | Simulate → Video editor | Yes: camera travel, turns, sway | Still shots that cut; the export is unchanged |
| Contact replay zoom and pulsing ring | Simulate → Video editor | Yes: push-in zoom | Cuts to the close-up; the ring holds still |
| Moving text background | Settings → App theme: DEV, FIRST, NYC FIRST; the Driver Station's theme | Yes: full-screen motion behind everything | Keeps turning at a fifth of its speed, with no scan line |
| View cube turns on the robot's 3D model | Setup → Mechanisms | Yes: the whole view turns | Jumps to the new view |
| IMU turn film | Calibrate → Electronics, IMU | Some: a looping turn | Still picture with an arrow |
| Smooth scrolling to a row | Setup → Mechanisms, Joints, the menu's Saved robots | Mild | Jumps |
| A page fading in, rows rising in, dialogs and menus opening | Every screen | No: small, short | Shown at once |
| Button presses, hovers, tick boxes | Every screen | No | Change at once |
| Live dot ring, update dot, DEV caret, Mechanisms' Add nudge, a Debug step pulsing, the recording dot | The bar, Setup → Debug, Simulate | No: small, but looping | Hold still, still showing the state |
| Waiting rings, the Wi-Fi refresh and update icon turning | Buttons that wait, the bar | No: small | Hold still |
| The robot driving on the field, a route preview | Simulate | No: it is the content, in a still view | Unchanged |
