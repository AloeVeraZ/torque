# Simulation field visuals

Torque draws its fields with DSIM's field rendering. DSIM is PolyForm Noncommercial 1.0.0,
not open source. Its full LICENSE and NOTICE are supplied in vendor/licenses/DSIM-LICENSE
and DSIM-NOTICE.

Required Notice: Copyright 2026 Dohun Kim (https://github.com/genius0412)

## BIOBUZZ field (shipped with the Torque website)

At the owner's decision, the Torque website, its offline cache and the Torque-Local download
include the BIOBUZZ field mesh (vendor/models/biobuzz/field.glb) and scoring-element mesh
(vendor/models/biobuzz/elements.glb). Desktop releases built with --public leave them out.

They are copied unchanged from DSIM's pinned commit
0df84143a52dde4c7c196fb21b94264a13da91b6, public/models/biobuzz. DSIM's asset README says
they were generated from the official FIRST field STEP assembly:

- Source: https://ftc-resources.firstinspires.org/ftc/archive/2027/field/field-cad-step
- Version: STEP v26-27.2, published 2026-09-15
- ZIP SHA-256: 5e768b731f1ec8dcd14debba53225c43718877923c351ce08504305f68f7fe00

field.glb SHA-256: 3d00a1132fdf93984158cee7c7cc7066706a765b7bad790111da4df88fb4c9be
elements.glb SHA-256: dc363d25cfab7d9fb8bfc125a9d62adcb0e7da983aa48700036dd22af7b846e0

The field design and CAD are the work of FIRST (For Inspiration and Recognition of Science and
Technology). DSIM's README records that FIRST's website terms grant the content for personal,
noncommercial use and forbid redistribution without written permission, and that whether a
derived mesh served from a site is covered is unresolved. No licence or redistribution
permission is asserted here. If FIRST objects, the two files can be removed: the view then
falls back to the field DSIM builds from constants and plain spheres for the pieces.

## DECODE field (personal local builds only, never shipped)

DECODE's full field CAD comes from FIRST:
https://ftc-resources.firstinspires.org/ftc/archive/2026/field/field-cad-step
ZIP SHA-256: 79b5a747a5189427dde74f50611b0f5af7341209ca5367d1d88a822ebea9b493.
The STEP is DECODE presented by RTX Full Field - am-5700_Full. It is locally meshed
with Open CASCADE and simplified with meshoptimizer; the 24 loose artifacts are
removed from the static mesh because the simulation renders dynamic bodies instead.
The prepared GLB uses centered inches and Z up; the view fits its nominal field
interior to the engine's 144-inch DECODE frame.
The CAD source terms permit personal, noncommercial use and restrict redistribution.
No redistribution permission is asserted; it is not published.

Prepared DECODE GLB gzip SHA-256:
7fd6aac73fead31e75f9e654a6437a45ca1916f5b481c0a7ca8cdeeb475370e9.
Rebuild locally with prepare-robot.py <STEP> decode-field, then prepare-decode-field.mjs.

FIRST's field designs, CAD, artwork, and marks remain the property of their owners.
Neither Torque nor DSIM is affiliated with or endorsed by FIRST or RTX.
