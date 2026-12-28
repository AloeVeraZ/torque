# Roosevelt Island overview

The distant 3D scene uses data from the City of New York. The NYC Department of City Planning provides [Borough Boundaries](https://data.nyc.gov/d/gthc-hcne). The Office of Technology and Innovation provides [Building Footprints](https://data.nyc.gov/d/5zhs-2jue), [Elevation Points](https://data.nyc.gov/d/9uxf-ng6q) and [Street Centerline](https://data.nyc.gov/d/inkn-q76z). The city's [2014 3D building model](https://www.nyc.gov/assets/planning/download/pdf/data-maps/open-data/nyc-3d-model-metadata.pdf) predates the Cornell Tech campus.

## How the model was made

- The local origin lies near 40.755104° N, 73.956232° W. The model uses metres. Positive Y follows the island toward Lighthouse Park, 34.84° east of true north. X points toward Queens.
- The source window for features covers 40.742–40.777° N and 73.969–73.929° W. The island boundary was simplified to 92 points. A triangulated surface uses nearby low elevation samples, weighted by distance, with faces clipped to the shoreline.
- The scene extrudes 67 simplified island building footprints using roof heights in feet converted to metres. The far banks include selected nearby buildings. Lite mode omits shorter buildings on the far banks and reduces trees and window bands.
- The streets and paths follow city centerlines. The bridges, landscape details, roof treatments, windows and park landmarks are stylized. The close view of the Tata Innovation Center is a separate hand-built scene.
- All coordinates are stored in the local script for offline rendering. The scene is a visual approximation, independent of field collision and robot physics.
