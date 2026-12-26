# Simulation field pictures

The fields and game pieces in Simulate, in 2D and 3D, are Torque's own work under Torque's MIT license.
They are drawn in code: no CAD file, mesh, drawing, photograph, logo or texture made by anybody else is
in them, and none was converted or traced to make them.

- `ui/field-biobuzz.js` holds the BIOBUZZ (2026-27) dimensions, each with its source: the Competition
  Manual TU15, the Event Field Setup Guide, the Initial Field Element Assembly Guide, the Field
  Acceptance Checklist and the AprilTag art, all published by FIRST. Values marked "est" were measured in
  those documents' pictures.
- `ui/field-last-season.js` holds the DECODE (2025-26) ones, from its Competition Manual.
- `ui/field-plan.js` draws them in 2D, `tools/simulation/field/` in 3D.

The AprilTags are drawn from the 36h11 codes in `ui/field-camera-36h11.js` (BSD 2-Clause, The Regents of
The University of Michigan; the notice is kept in that file).

## What the robot collides with

The collision shapes are never drawn as the field, and they are not Torque's own work. The simulator's
physics come from DSIM, credited in `THIRD-PARTY-NOTICES.md`, and ship with every release
(`physics-worker.js` on the website, `sim-runtime/dsim-host.cjs` in the app). They hold DSIM's collision
shapes for BIOBUZZ's hive, trays and flowers, from DSIM's pinned commit
0df84143a52dde4c7c196fb21b94264a13da91b6. DSIM's notes say they were made from the official FIRST field
STEP assembly:

- Source: https://ftc-resources.firstinspires.org/ftc/archive/2027/field/field-cad-step
- Version: STEP v26-27.2, published 2026-09-15
- ZIP SHA-256: 5e768b731f1ec8dcd14debba53225c43718877923c351ce08504305f68f7fe00

The field design and CAD are the work of FIRST. DSIM's README records that FIRST's website terms grant the
content for personal, noncommercial use and forbid redistribution without written permission, and that
whether a derived mesh served from a site is covered is unresolved. No licence or redistribution permission
is asserted here.

The field designs, the names of the games and the marks belong to FIRST (For Inspiration and Recognition of
Science and Technology) and their owners. Torque is not affiliated with or endorsed by FIRST or its sponsors.
