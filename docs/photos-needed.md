# Photos still to find

Every item in Setup → Mechanisms shows a real photo, except Preloads and Moving parts, which keep their drawings.
Where no exact photo could be found that its owner lets an open-source project use, Torque shows the closest real
photo there is. This is the list of those, so a better photo can be found or taken.

A photo can be used when it is a store's own product photo, has an open licence (Creative Commons, Wikimedia Commons,
Game Manual 0's CC BY-NC 2.0), or belongs to you. Photos from Reddit, Chief Delphi or a team's site need that team's
permission first. Torque loads each photo from its web address when it is needed and never ships it, so a photo you
take yourself only has to be in one of your public GitHub repos (for example AloeVeraZ.github.io/assets).

To use a new photo, change its entry (the key is in brackets below). A `mech:drive:…` or `mech:kind:…` key is in
`ui/ftc/mech-photos.js`: the page it comes from, a caption that says what it shows and whose it is, and
`{"image": "<direct link to the picture>", "kind": "mechanism-photo"}`. A `mech:lib:<id>` key is the `"image"` of the
record with that id in `ui/sim-mech-library-data.js` (`page`, `src`, `credit`).

## Drivetrains (Setup → Mechanisms → Chassis → Drivetrain)

| What Torque needs | Shown now | The ideal photo |
|---|---|---|
| Differential swerve, 4 modules (`mech:drive:diffSwerve-4`) | Your two-module Simple Swerve | A robot with four differential pods, two motors on each pod. A photo of the diffy-swerve chassis with four pods fitted would do. |
| Differential swerve, 3 modules (`mech:drive:diffSwerve-3`) | Your two-module Simple Swerve | The same with three pods. |
| Swerve, 2 modules (`mech:drive:swerve-2`) | Your two-module Simple Swerve (a differential swerve) | Two servo-steered coaxial pods across the middle, with casters at the front and back. |
| X-drive (`mech:drive:xdrive`) | The FTC demo robot on mecanum wheels | Four omni wheels at the corners, turned 45°, seen from above or at an angle. |
| Tank, 4 motors (`mech:drive:tank-4`) | Your PushBot (six wheels, four motors) | An FTC-size robot with four powered wheels, from the side. |
| Swerve, 4 and 3 modules (`swerve-4`, `swerve-3`) | Your coaxial swerve and Dorito-Swerve, from above | These are exact, but the wheels are hidden under the pod plates. A low side view would show them. |

## Wheels and modules (each wheel or module under Chassis)

| What Torque needs | Shown now | The ideal photo |
|---|---|---|
| One swerve module (`mech:kind:swerve-module`) | Your A301 pods (several pods together) | One coaxial module alone on a plain surface: wheel, steering servo and gears visible. |
| One differential swerve module (`mech:kind:diff-swerve-module`) | Your diffy-swerve prototype in your hand (418 px wide, small) | One pod with both motors, its gears and wheel, at least 600 px wide. |

## Mechanisms (Setup → Mechanisms → Your robot)

| What Torque needs | Shown now | The ideal photo |
|---|---|---|
| Flywheel shooter (`mech:lib:flywheel-shooter`, both Shooter items) | A flywheel part on its own | One or two flywheels with the hood and the path a piece takes, from the side. |
| Deployable ramp intake (`mech:kind:deploy-intake`) | Your 2024 robot's printed chute | A ramp that folds down to the floor, with its rollers. |
| Kicker (`mech:kind:kicker`) | Its drawing | A kicker arm that pushes a piece. |
| Turret (`mech:lib:biobuzz-turret-shooter`) | FTC 18219's turret plate held up, no shooter on it (gm0) | A turret with its shooter on top, on a robot. |
| Feeder, belt conveyor | FTC 11115's transfer (gm0, a little blurred) | A sharper photo of a belt or roller feeder carrying a piece. |
| Four-bar (`mech:lib:four-bar`) | FTC 7244's virtual four-bar (gm0) | A plain four-bar arm on a robot. |
| Wrist, hood, spindexer, gate | Their drawings | A servo wrist on a claw, an adjustable hood on a flywheel, a rotating spindexer, a gate servo. |
| Differential wrist (`mech:lib:diffy-wrist`) | A CAD render | A real two-servo differential wrist. |
| Catapult (`mech:lib:catapult`) | A drawing | A real FTC catapult arm. |
| Winch, lead screw (`mech:lib:winch`, `mech:lib:lead-screw`) | Part photos | A spool and string on a robot's hang, and a lead screw lift on a robot. |

Already searched: Wikimedia Commons, Game Manual 0, Chief Delphi, the FTC forum, RoboFTC, Seattle Solvers, Printables,
MakerWorld, store listings (goBILDA, REV, SWYFT, AndyMark, Studica), Bing images, and your own GitHub repos.
Reddit does not let automated searches in.
