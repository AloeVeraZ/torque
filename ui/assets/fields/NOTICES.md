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

What the robot collides with is a separate thing: Torque's own shapes, worked out from the same
sizes in `tools/simulation/physics/field.js`.

The field designs, the names of the games and the marks belong to FIRST (For Inspiration and Recognition of
Science and Technology) and their owners. Torque is not affiliated with or endorsed by FIRST or its sponsors.
