# Foot_32_2324: camera calibration

The estimated eye is **(84.77, 15.26, 27.69) metres** in the production pitch frame
(+X north, +Y up, +Z east). From there the view looks southwest, along the east
side of the north/home end, with the west main grandstand on the right. The pitch
is symmetric: the grandstand identity disambiguates which end is north. This is
an upper-stand spectator viewpoint, not 15 m above a spectator's tread.

The nearest modeled tread in plan is **317-33-197**, at (82.63, 14.70, 27.28):
2.18 m away horizontally. The viewpoint is slightly behind the last modeled row.
This identifies a *vicinity*, not a ticket, a verified camera height above a real
tread, or proof that the stand geometry needs changing. Do not snap the camera
to that seat. No stadium dimensions or seat positions were changed for this fit.

## Render

`../reference-camera.ts` exports two views with the **same eye**:

- **Reference still / wipe:** `const p = createReferencePanorama(1536);`
  then `p.capture(renderer, scene); p.present(renderer);`. Call `capture` again
  when the scene changes; `present` can be repeated after resizing without
  recapturing. `dispose()` releases the cube and fullscreen resources. The cube
  capture costs six scene draws and is not required for ordinary interactive
  viewing. It renders actual geometry, never the source JPEG. Use a 2048:932
  viewport for a wipe; other aspects keep vertical framing and crop/extend
  horizontally. If using a subviewport or output target, pass its aspect to
  `present(renderer, aspect)`. The default near/far are 0.045/700 m.
- **Orbit / one-draw fallback:** `applyReferenceCamera(camera, width/height)`.
  This sets `position`, `target` via `lookAt`, roll and `vfov` (62.9434°).
  `referenceCamera.target` is (37.942, 5.057, 13.435). Copy this into an orbit
  target on transition. Calling a world-up `lookAt` or `OrbitControls.update()`
  after applying the fixed shot can remove its fitted roll. Peripheral framing
  of the single rectilinear camera does **not** match the original.
- `projectReferencePoint(worldVector)` and `referenceRay(u,v)` expose the
  actual panorama mapping for markers, picking or integration with other passes.

The chosen projection is a vertically shifted **Mercator** panorama, a member
of the cylindrical family. Its horizontal image span is 155.09°, and its
vertical span in the optical basis runs from +22.30° to −42.98°. The center of
the panoramic coordinate system is **(1024, 302.187)** rather than the center of
the crop. Its scale is 756.610 px/radian at the equator. For camera-space right,
up and forward coordinates `(r,u,d)`, the equations are:

```
x = 1024    + f atan2(r,d)
y = 302.187 - f asinh(u / hypot(r,d))
```

Allowing a vertical shift materially improved line agreement. A conventional
shifted cylinder (`u / hypot(r,d)` instead of `asinh(...)`) also fits reasonably:
0.95 px training paint RMS vs 0.86 px with Mercator. Independent horizontal
and vertical scales barely improved the Mercator paint fit (0.857 vs 0.864 px),
but made the estimated height sensitive to omitting the near crossbar; we use
one scale. None of this identifies the original phone or stitching software.

## What was measured

Original: `Foot_32_2324.jpg`, **2048×932**, SHA-256
`56af13b826b870550dc4c4b283ca69d0a9d54dfe36034c3c9c2f1c3977d7fce8`.
All pixels below and in `observations.json` are in that original resolution,
with origin at top left; no screenshot, preview, or EXIF focal estimate was used.

Exact **model** inputs: the 105×68 m playing rectangle, paint plane `y=0.01`,
16.5/5.5 m penalty/goal-area depths, half-widths 20.16/9.16 m, the 11 m
spot and 9.15 m arc from `src/render/pitch.ts`; 7.32×2.44 m goal centerlines
from `src/render/structures.ts` and `stadiums/bloomfield/stadium.json`.
They are not independent survey measurements of the field on match day.

`pick.py` starts from manually identified paint segments on native-resolution
crops, not predicted model pixels. It samples along a fixed image column or row,
searches a small local window for a positive difference-of-Gaussians ridge on
the average RGB signal, and refines the peak with a 3-sample parabola. The 48
training pixels span nine lines: both touchlines, halfway line, north goal
line, three north penalty-box edges, and two north goal-area edges. Every
original `(u,v)` is frozen in `observations.json`. Examples:
east touchline `(696.94,565)`, west touchline `(1500,452.05)`, north goal line
`(737,664.36)` and `(1115,631.94)`, north box front `(1250,505.08)`.
Subpixel notation records the algorithm output, not subpixel ground truth.

Five additional training point observations, read from enlarged nearest-neighbor
and contrast-enhanced crops, are listed below: `(x,y,z) m → (u,v) px`.
- South-east far corner: `(-52.5,0.01,34) → (765.7,403.3)`; faint, ≈2–3 px uncertainty.
- North crossbar, east: `(52.5,2.44,3.66) → (1287.65,546.0)`.
- North crossbar, west: `(52.5,2.44,-3.66) → (1387.4,518.8)`.
- South crossbar, east: `(-52.5,2.44,3.66) → (932.0,382.4)`.
- South crossbar, west: `(-52.5,2.44,-3.66) → (970.5,380.4)`.

The two far goal junctions are only ~39 px apart; a blurred junction/real post
is not an exact match to the modeled tube center. Goal heights constrain the
vertical dimension in a way that features all on the same plane cannot.

## Residuals at source size

`fit.py` runs nonlinear least squares over position, orientation, a common
focal scale and a vertical projection offset. For paint pixels the residual is
the shortest signed distance to the projected model curve (301 vertices per
segment), **not** a fabricated along-line correspondence. For anchors both
pixel coordinates contribute independently. The following RMS values distinguish
perpendicular line distances from Euclidean point errors:

- **48 fitted paint samples:** 0.86 px RMS, 2.07 px max.
- **5 fitted 2D anchors:** 2.12 px RMS, 2.89 px max.
- **8 samples on the unused north penalty arc:** 0.81 px RMS, 1.21 px max.
- **3 unused point landmarks:** 1.69 px RMS. North penalty spot
  `(1232.5,532.9)` → prediction `(1234.88,531.74)` (2.65 px); south/east
  penalty-box back `(843.3,399.7)` → `(842.43,399.64)` (0.88 px);
  south/east box front `(848.4,410.1)` → `(848.21,410.94)` (0.86 px).
  Both ends of that far box edge, the spot and the entire arc were excluded
  from optimization. The far box is faint; these are estimated paint intersections,
  not survey targets.
- **Leave-one-goal-out:** refit after removing *both* north crossbar endpoints:
  unseen errors 2.42 and 2.08 px. Removing both south endpoints instead gives
  2.96 and 3.75 px. This is a separate check on height and depth.
- **Same-eye perspective fallback:** 6.77 px training paint RMS, 11.45 px
  anchor RMS, 6.88 px held-out point RMS and 5.39 px held-out arc RMS.
  Even letting a pinhole camera move its eye only gets training paint to
  5.82 px RMS and anchors to 9.85 px RMS.

The numbers describe the **pitch and goals**, not the outer roofs, flags or
faces: their surveyed 3D correspondences are unavailable. The eye, crop, lens
and gate-row assignment are estimates. Plausible square-scale cylindrical and
Mercator models differ by ~1 m along X and ~0.5 m in eye height. The projected
pitch is much better constrained than any precise seat attribution.

## Reproduce from `labs/fan-engine`

```
uv run --no-project --python 3.12 --with numpy --with scipy --with pillow \
  python calibration/benchmark.py --compare --photo "$HOME/Downloads/Foot_32_2324.jpg"
node calibration/check-render.mjs
```

Without `--photo`, the numerical benchmark runs from saved observations and the
actual stadium specification. With `--photo`, it verifies the source hash,
repeats the pixel measurements and generates `calibration/scratch/fit-overlay.jpg`:
cyan = projected fitted paint; yellow = independent arc / projected landmarks;
magenta = observed arc and point marks. `inspect_image.py PHOTO` regenerates
labelled original-pixel crops. No copy of the input image is needed at runtime.

The separate WebGL check renders three known 3D landmarks plus four peripheral
direction probes into a real cube and reads them back through the fullscreen
warp (Chrome path overridable via `CHROME`). This catches mirrored faces, image
origin or shader-vs-CPU disagreement independently of the photo error. All
seven rendered centroids were within 0.15 px of the analytic map at 2048×932.
