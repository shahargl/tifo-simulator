# Rebuilding a tifo from video

The goal is to read a real display back off footage precisely enough to re-simulate it: which
seat held which colour, and where each banner hung. The method rests on one fact: **the stadium
model is metric and exact in plan**. Once a frame's camera is solved against it, every seat has a
known pixel, and every pixel of a banner has a known ray.

Setup (once): `python3 -m venv tools/.venv && tools/.venv/bin/pip install yt-dlp opencv-python-headless numpy`,
then `npx tsx scripts/export-seats.ts` (writes `stadiums/<id>/derived/seats3d.json`).

## 1. Footage → frames and shots

```bash
tools/.venv/bin/yt-dlp -f 'bv*[height<=1080]+ba/b' -o 'tifos/<id>/media/video/youtube-%(id)s.%(ext)s' --write-info-json <url>
tools/.venv/bin/python tools/tifo/frames.py tifos/<id> tifos/<id>/media/video/<file>.mp4 --start 70 --end 313 --fps 1
```

Writes `shots.json` (hard cuts, by histogram distance), full-resolution frames and labelled 4×4
contact sheets. Read the sheets first: they show which shots are static wide views (the useful
ones), where the camera zooms, and when each element appears (→ `timeline`).

## 2. Solve one frame per camera

Pick a sharp frame from each camera position and write `poses/<frame>.json` by hand:

- `points`: pixel ↔ 3D pairs, for landmarks known exactly. Goal-post corners are the best: posts at
  z = ±3.66 m and crossbar 2.44 m, using centreline values (±3.72, 2.50) to match the pixel centre.
- `lines`: pixel polylines ↔ 3D lines, for landmarks that are lines (halfway line, touchlines, box
  edges), or vertical lines through things whose plan position is known but height is not (the
  vomitory number plates).
- `curves`: picked pixels on an arc of a pitch circle (`circle: {centre, radius, deg}`), e.g. the
  centre circle or a penalty arc. Every picked pixel must lie on the projected arc.

**Telephoto caveat.** With a long lens, the camera's distance trades against focal length: a frame
whose landmarks are bunched together (t0182: the goal, three plates and the halfway line) solves to
1 px and can still be metres out along its line of sight. Spread landmarks across the frame and in
depth, or pin it with a second view (§4).

Read pixel positions off a 4–8× zoomed crop with a pixel grid, never off the full frame.

```bash
tools/.venv/bin/python tools/tifo/solve_camera.py tifos/<id>/analysis/<stem>/poses/<frame>.json
node scripts/render-pose.mjs <pose.json> <frame.jpg> <out-prefix> night   # model over the frame
```

The solver initialises with IPPE (planar points) or SQPnP, searches the focal length globally, then
refines position, rotation and focal length with Levenberg–Marquardt over points and lines. Accept a
solve only below ~1.5 px RMS **and** when the overlay lines up away from the landmarks too: boards,
penalty spot, centre circle.

A solved frame is also a measuring instrument for the stadium. Frame t0182 placed the north
screen (rays through its corners), settled where the vomitory plates are (front mouths, 1.1 px,
against a back-wall hypothesis at 3.5 px), and showed that the north stand's top rows are too high
in the model.

## 3. One solve covers a whole shot

A broadcast camera pans, tilts and zooms but does not move during a shot, so every frame of the
shot is the solved frame under a **homography**. `sample_seats.py` finds it with SIFT + RANSAC on the
whole image: the stadium dominates the matches, and the moving crowd falls out as outliers. On this
video's shot 3 that gives 165–1100 inliers per frame, through 1.37× zooms. Zoomed frames read the
stand at higher resolution, so they count for more. Broadcaster overlays (logos) are masked out of
matching via `analysis.overlayBoxes`.

## 4. Banners: measure the sheet in two views, then rectify the artwork onto it

```bash
tools/.venv/bin/python tools/tifo/joint_solve.py tifos/<id> analysis/<stem>/triangulated/<el>-pairs.json   # check both cameras agree
tools/.venv/bin/python tools/tifo/extract_banner.py tifos/<id> [element …]
```

**Why two views.** One camera cannot tell where along its rays the cloth is. The first version of
this tool assumed the figure lay over the fans along the rake, and its artwork came out smeared
vertically. Seen from shot 2, the figure kept the same proportions as from shot 3. Shot 3 looks up
at it about 7° and shot 2 looks down about 7°, so equal foreshortening means a **near-vertical** sheet.
A sheet on a 33° rake would look about 1.5× taller from above. Its head also shows against the sky above the 19 m crown wall from
the pitch-level camera, which a sheet on the stand can never do.

- **Pairs.** `triangulated/<element>-pairs.json`: hand-matched features of the banner in two solved
  frames (eyes, teeth, fingertips, elbow tips, the crest, the ends of painted lines), read off ruled
  crops of both (`a` = first frame, `b` = second). SIFT does not survive the change of scale and
  lighting between broadcast shots (26 epipolar-consistent matches out of 1000). `triangulate.py`
  keeps the automatic attempt for footage where it does.
- **Agreement check.** `joint_solve.py` bundle-adjusts both cameras and the points together and
  prints landmark and pair errors. Static things, such as front-banner letters, test the cameras.
  Moving things, such as a swinging arm, show the banner moved between the two frames.
- **Surface.** `analysis.banners[].surface.pairs` makes `extract_banner.py` triangulate the pairs and
  fit a smooth depth field d(y, s), quadratic in height and across, robustly (Huber). The sheet is
  kept in front of the fans: wherever it is lower than standing heads plus a margin, it cannot be
  deeper than the crowd. Without `surface`, the old draped-over-the-rake profile is used.
- **Segmentation.** GrabCut as before (box, `sure` rectangles, `surePolys`, a wall patch, red-below
  row). `notBanner` polygons mark gaps where sky or wall shows *through* the sheet: they are cut even
  after hole filling.
- **Artwork.** Texels live in sheet coordinates (across, height) at 2.5 cm. Each is projected into the
  reference frame and, through the shot's homographies, into every frame of `texFrames`. Every
  frame's sample is first **aligned to the reference by dense optical flow** (DIS): the homography
  registers the camera, not the cloth, which sways and swings over a minute. Then the frames are
  median-fused, with zoomed frames winning where they cover. Things in front of the cloth in every
  frame are repaired: `inpaint` polygons (the goal's posts and bar) and `seeThrough` polygons (its net, de-meshed
  with a min filter). The result is levelled to the reflectance of paint on cloth (black ≈ 3%,
  white ≈ 80%), not to the full 0–255.
- **Front banners** hang in a vertical plane, `planeD` (measured or reasoned), else row 7 − `inFrontM`.

The banner mask also tells the seat sampler which seats are covered.

## 5. Seats: sample, classify, vote

```bash
tools/.venv/bin/python tools/tifo/sample_seats.py tifos/<id> <stem> <pose.json> --from 139 --to 306 --label shot3 --design
tools/.venv/bin/python tools/tifo/sample_seats.py … --reclassify     # re-tune colour rules without re-reading frames
```

1. Every seat in the tifo's stands is projected 1.4 m above its tread (where a flag or card is
   held). A seat is used only if it is in front of the camera, faces it, is not behind a screen, and
   is not under a banner mask or an `occluders[]` polygon.
2. Each frame is median-filtered at about half a seat pitch and sampled at each seat's pixel. The
   raw samples are cached (`*-samples.npz`).
3. Each sample is classified by the palette's `match` rules (hue, chroma and lightness in CIELAB).
   Each seat then takes the non-fallback colour it showed most, weighted by resolution, provided it
   reached `minVoteShare` (0.3) of its views. This is voting, not averaging: a waving flag covers its
   holder only part of the time, so a mean drifts toward the crowd behind it.
4. Outputs: `seatcolors/<label>.json` (per seat: observed colour, class, vote shares, sample count),
   `<label>-check.jpg` (classes drawn back on the frame, the visual check) and `design/seats.json`.

### 5b. Hand-flag fields from several shots: `flag_field.py`

```bash
tools/.venv/bin/python tools/tifo/flag_field.py tifos/<id> [--refit] [--design]
```

`sample_seats.py` votes on a single shot. Hand flags wave, and at a distance they are only a few
blurred pixels. `flag_field.py` instead builds a *field* of flag colours over the end from every shot
listed in `tifo.json → analysis.flagField`:

1. **Colour by unmixing, not labels.** Each shot has a colour model from patches of one frame that
   clearly show one colour (`train.boxes`). Pixels are first converted to linear RGB and divided by
   the local white level (the 90th percentile of luminance in 24 px cells). Under the roof the upper
   tier is lit far less than the front rows. Each sample is then split, by non-negative least
   squares, into shares of the pure flag colours and a *neutral* dark (the gaps between flags).
   The dark must be neutral: taken from the patches as they are, it picks up the red shirts and
   swallows the dull red of distant flags.
2. **Blur, not median.** Frames are blurred by a third of a seat. A median erases the minority colour
   of a small flag; a blur mixes it in, which unmixing can then read.
3. **Depth fit** for a shot whose solve is biased in depth (`depthFit`): v += k·(D − D0), with k
   chosen by agreement with the other shots (stored in `flagfield/depthfit.json`).
4. Gaussian pooling over seats (σ doubles where support is thin). Then every uncovered seat gets a
   flag, by error diffusion of the red/white shares block by block, row by row. Seats under a sheet
   (seen from the pitch) are `covered`.
5. Outputs: `flagfield/field.json` (per seat: shares, support, σ, and `perShot`, each shot on its own,
   to check that they agree), `<frame>-check.jpg`, `map.png`, and with `--design`, `design/seats.json`.

For Baim Litrof the field shows the designed gradient: white and grey flags across the upper half and
solid red across the lower half (see t0250, zoomed in with the flags fully up). By height band the red
share runs from ~0.5–0.6 at the front to ~0.1–0.25 at the top, and the two shots correlate at 0.6–0.86
per band. Known limit: duplicate seat labels (22 in Gate 4–5) still collapse in `design/seats.json`
(see docs/CLAUDE_BACKLOG.md #2).

## Status of the first tifo (2025-26-r01-baim-litrof)

Working end to end: video → shots → camera solve → banner cut-out and 3D mesh → per-seat colours →
re-simulation in the app (`?tifo=2025-26-r01-baim-litrof&light=night&cam=video`).

What the two-view measurement settled (December 2026):

- The figure is a near-vertical curtain, 33.7 × 21 m, standing at the front of Gate 4–5: its bottom
  edge is held at about 2 m by the front rows (x ≈ 59), its head reaches 21.8 m (x ≈ 61.5). It rises
  above the 19 m crown wall. The footage does not show how the top is held up: no ropes are visible
  at its top edge. The long lines in both frames run off the top of the image and look like skycam cables.
- Shot 2's camera (t0133) is about 110 m behind the south goal and 46 m up, a long telephoto from outside the
  bowl. Its overlay lines up with the north stand's top rows. **The "north stand too high" reading
  from t0182 is therefore most likely t0182's camera, not the stand:** front-banner letters, which
  are static, show t0182 disagreeing with t0133 by up to 43 px toward the right of the frame, the
  signature of a camera off along its line of sight.

Not yet good enough, in order:

1. **t0182's camera.** Pin its distance with landmarks spread in depth, for example the penalty-arc end,
   board joints and seat-row ends. A centre-circle arc was tried and misread. Then re-run
   `sample_seats.py` and `extract_banner.py`, and drop the reasoned `planeD` of the front banners
   for the measured one.
2. **The figure's lowest metre behind the goal** is repaired, not observed: its brush texture is
   smoothed out.
3. **Night colours / seat map.** Median L\* is 23 and white flags read as mid-grey. Shot 2 is brighter
   and steeper: read it too and combine the votes.

## 7. Stress test: a second tifo from one video (2026-27-r01-vs-beitar)

The second tifo was added to find where the pipeline assumed the first one. Source: one 172 s
Ultras Hapoel video, Hapoel – Beitar, 3 September 2026. It holds two displays, a pre-match devil
cut-out with streamers, flares and smoke, and an in-match "הידועים לשמצה מאז 1999" banner with a row
of flares behind it.

**What worked unchanged:** `frames.py`, `solve_camera.py` (points + lines), `render-pose.mjs`
overlays, `extract_banner.py`'s rectification, multi-frame median, levelling and front-banner path
(the 1999 banner needed only a polygon), the build/serve plugin, `buildTifo()`'s cloth for both banners.

**What had to change:**

| Gap | Fix |
|---|---|
| One display per directory. The video has two, at different times, with different cameras. | `phases[]` in tifo.json; the index lists `<dir>__<phase>`; `loadTifo()` filters elements and picks `analysis.phasePoses[phase]`. No `main.ts` change. |
| No element kinds for streamers, flares or smoke. | `streamers`, `pyro`, `smoke` kinds, placed by rows and entrances (`src/tifo/effects.ts`). Billboards are kept out of the GTAO normal pass with an invisible AO stand-in. |
| Segmentation assumed a grey banner over a red crowd. This one is red-on-white over red/white streamers. | `outline`: a hand-traced polygon seeds GrabCut, sure inside and outside a band (`outlineBandPx`). |
| Open-work sheets: the grill's cells are holes (the stand, plates 44/45 and the flares behind show through). | `lattice[]`: inside a polygon only the light bars are cloth. Hole filling no longer closes deliberate `notBanner` cut-outs. |
| A banner seen front-on from one camera only: no second view to triangulate. | `surface.plane {inFrontM, leanDeg, bottomY}`: a flat, plumb sheet in front of the first row; `bottomY` sets the held height. The tilt is assumed, not measured. |
| A telephoto frame with landmarks in a shallow depth band: distance trades against focal length along a line of camera positions at nearly equal error (t0009: f 4000 → x −49.6, f 4500 → x −62.0, both < 0.7 px). | `focalFrom` in a pose borrows the focal length from another solved frame of the same camera and zoom (t0160, pinned by plate bearings at several depths). |
| `frames.py` missed a cut at 1:26 (smoke-filled wide shot to the in-match wide shot, similar colour). | Not fixed; noted in the timeline. |

**Smoke and the grill, matched against the footage.** `render-pose.mjs` takes `TIFO=` and `T=` and
writes `-compare.png` (render over the real frame), and the effects were tuned against t0040 (devil)
and t0150 (1999) from the solved cameras. What made the difference:

- *Draw translucent effects after the AO.* GTAO darkens the finished image, so smoke drawn before
  it carried the AO creases of the streamers behind it as dark stripes. Effects live on `FX_LAYER`,
  drawn by an after-AO pass, and depth-test in their own shader against GTAO's depth pre-pass with a
  soft fade (`render/fx-layer.ts`). The fade also removes the hard lines where puffs cut the treads.
- *Plumes, not a carpet.* Smoke comes from sources (every flare in `litBy`, plus smoke pots) and
  rises fast, slows, spreads and drifts. It is a pure function of the show clock, sorted far to near.
- *Puffs with depth.* A noise-shaped thickness field with normals, lit with wrapped key light and a
  strong ambient (smoke scatters), and red from below by distance to the flares. Where the flare
  light dominates it replaces the white instead of tinting it, which is what turns the 1999 cloud red.
  Light levels follow the scene's (sun 6.0 at exposure 0.5 vs floodlights at 0.9).
- *Where the sources are matters more than the shader.* The white columns rise in front of the
  devil's face on camera, so their pots stand in front of the sheet (`forwardM`). The grill's cells
  glow because thick smoke lit by flares sits right behind them (`smoke-grill`): they stay holes.

**Open, and important: this video's camera disagrees with the stand by ~3.5 m in height.** Both
solved frames fit the goal and the painted box line within about 1 px, and the overlays line up on
the pitch. But everything in the stand appears lower than the model predicts, by more the deeper it
is. The LED boards are 20–40 px low and the numbered signs 43–46 about 110 px low (≈ 3.5 m at that
range). Projected, the devil's grill bottom lands below the pitch at the first row. Adding the
model's plates as points (y ≈ 4.9 m) makes the goal fit fall apart (19–34 px rms). The 2025/26
video's 13-landmark solve (t0133) lines up with the same plates and drapes. So either the numbers in
this footage are not the portal plates (new signage at the front this season?), or this camera's
vertical angle is off in a way the goal plus one line can't show. Until a frame with more
landmarks (the far box corners, the centre circle, the halfway line) or a second camera is solved,
the devil is lifted so its bottom edge is held at 1.9 m (`bottomY`), and the 1999 flares' row is
fitted to the picture. Both are marked in tifo.json.

**Also seen:** the other agent's Gate 4–5 streamer display (`src/match-day/streamers.ts`) is a
hard-coded special case outside tifo.json. Now that `streamers` is a data kind, the two should
converge (backlog #17).

## 8. A third tifo from a fan's camera (2025-26-r03-vs-beitar)

Source: a 73 s Ultras Hapoel video, Hapoel – Beitar, 15 September 2025: a cut-out curtain of a winged
devil over the front of Gate 4–5, hand flags on every other seat, then the curtain let down while the
whole end lights flares. One display that plays (`show`): it rests at 0:12 with the curtain up, and
Play runs 0:30–0:58: the flares behind light at the start, the curtain comes down 0:35–0:44 and the
front rows' flares and smoke follow.

**The camera was the hard part.** Shot 0's first 12 s are from low down at the front of the east
stand, not from behind the goal. The goal (4 points), the LED boards' top edge, the north screen's
corners and plate 46 fit well together, but only with the camera inside the east stand's concrete
(z ≈ 48, y ≈ 1.4). A centred camera can't fit them at all: the screen sits too far in and plate 46
too far out for any camera south of the goal. A pose can now carry `"bounds"`
(`solve_camera.py`): a box the camera centre must stay in, as a penalty. With z ≤ 40 (the east
stand's first row) the fit rests on that face at 2.8 px rms. The overlay lines up across the whole
end: screen, roof lines both sides, plates 42 and 46 with the small Israeli flag, boards. The goal is
the worst fit (8–12 px). Either the screen spec, which was itself triangulated from t0182 along rays
at an assumed x = 80.5, or the plates are off by a metre or two. Solving the closer camera of
0:13–0:59 would settle it (backlog #19).

**New in the tools:**

| Need | Change |
|---|---|
| The video is `.webm` | `flag_field.py` finds `<stem>.mp4/.webm/.mkv` |
| Black flags read as "no flag" | `flagField.darkFlag`: dark share beyond the gaps between flags (`gap`) becomes black flags. The run prints the dark share by height band (here 0.34 in the red rows, 0.5 above), to set `gap` |
| The lit rear wall reads as white flags behind the top rows | per-shot `notFlags` polygons |
| A curtain let down mid-display | `tools/tifo/lower_banner.py` (`analysis.lowered`): the measured sheet moved down (unevenly), same vertices, plus `clipY` (the front rail). The element's `moveTo` plays the move; the app clips at the rail every frame, so the lettering slides behind it |
| Playing it | `show {rest, playFrom, end}` and per-element `from`: the app's show clock and Play button (src/tifo/render.ts `player`, effects.ts ignition) |
| Seats a lowered sheet uncovers | `flagField.sheets` (which sheets are up during the shots) and `coveredBy` (which sheets mark seats covered: the lowered one, so the seats it still hides keep no flag and the rest have theirs when it comes down) |
| A hole in a cut-out (between the left horn and wing) | `notBanner` inside the outline, as before |

**The sheet:** 36.5 × 17.4 m, foot 0.9 m, top 18.3 m. Its depth is set (`plane.d` = 57.7) just in
front of the front fence and the capo platform, because in the footage the foot hangs over the fence
banners. From this low camera a metre of depth changes the size by about 1%. The crossbar crosses the
lettering and is left in: painting it out smeared the white letters.

## 9. Three displays in one video (2026-27-r09-vs-maccabi-haifa)

Source: a 72 s Ultras Hapoel video, Hapoel – Maccabi Haifa, 2 November 2026 (round 9). Three moments
of the evening, each a static shot from the south end, joined by dissolves:

| Part | Video | Display |
|---|---|---|
| אדום (red) | 0:00–0:15.1 | a red hand flag on every seat, red smoke pots through rows 8–16, one flare by entrance 43, a red banner reading אדום |
| לבן (white) | 0:16.0–0:29.65 | a white hand flag on every seat, three grey smoke columns between 43 and 45, a white banner reading לבן |
| יאללה בלאגן! | 0:30.55–1:06.4 | about 30 flares across rows 7–24, a red-lit smoke cloud, a red banner reading יאללה בלאגן! |

It plays as one `show` on the video's clock, with a part button for each (`show.chapters`). Each part
starts where the video's dissolve into it starts (15.1, 29.65) and the app dissolves the same way
(`dissolveS` 0.9): the last frame of the part that ends fades out over the next part, which is
already complete underneath: its flags cast, its banner up, its pyro and smoke burning (`alreadyLit`),
the old part's gone at its `to`. Watching from the video camera, the view cuts to the part's camera
(`chapters[].pose`) under the dissolve, so the third part opens wider, as in the footage.

**Reading the banners.** The second banner first read as "127": its letters are a stylised ל־ב־ן,
read right to left. The three slogans make the show's theme: red, white, then "let's have chaos!".

**Cameras.** Parts 1 and 2 share a position (t0022 solved from the goal, the screen's corners, the
halfway line and the boards, 0.56 px rms; t0013 solved for rotation and focal length only at that
position, 1.32 px). Part 3 is a second, wider camera beside it (t0049, 0.91 px). The bright line rising
right of x ≈ 1300 in t0022 is unexplained (not the centre circle); plates 42, 43 and 47 read 16–43 px
wider than the solve and carry no weight.

**Where the pyro is.** The flare cores (V ≥ 250, low saturation, 6–600 px blobs, masked off the banner,
boards, screen and floodlights) were matched to the nearest seat projected 1.9 m up, in every frame
of each part. Part 1: one flare, z −20.7 (entrance 43), row 15–16, from 0:07. Part 2: none. Part 3:
25–37 cores a frame, about a quarter in rows 7–9, half in 10–15, a quarter in 16–24, from just west of
42 to 47; modelled as rows 8, 13 and 21 with 9, 14 and 8 flares. Smoke pots hide in their own smoke:
their regions are read off the shots with the stand's rows drawn on (status `observed`).

**Flags.** `flag_field.py` takes a list now (`analysis.flagFields`, one per display, written to each
element's `seatMap`). Both displays come out uniform: every seat not behind the banner holds red, then
white. Part 2's red is not flags: the shot holds no saturated red anywhere on the stand (99th percentile
of R − max(G, B) is 29, against 111 in part 1), and a red endmember trained there was dim maroon,
which turned the dark gaps between white flags into "red flags" (36% of seats, even at the white east
end). The lit rear wall above the top row read as white too: masked by `notFlags` in both shots.

**Banners.** Front banners on a plane in front of row 1 (`planeD` 58.5). Row 1 is not straight
(x 59.1 at the west end of block 214, 60.8 in block 216), so the default (row median less 0.6 m) put
block 214's fans in front of the cloth. The goal stands in front of all three: posts and crossbar,
projected from the solved cameras, are painted out. Stewards (part 1) and players (part 2) stand in
front of the banners' foot through most of their short shots: `texEvery: 1` uses every extracted
frame for the median, and the ones who stay are painted out too.

**Not modelled.** Small aerial shells over the stand at 0:33, 0:40 and 0:58 (`fireworks`, kind
`other`). The smoke is the effect system's plume model, tuned by eye against the three shots
(colour, density, `riseM`): an estimate of the look, not a measurement.

## 10. Smoke from three stands, fireworks, a drone (2025-26-tfarku-otam)

Source: the first 27.7 s of "ULTRAS HAPOEL 2025/2026", a fan's drone compilation (LOCA NUNEZ, no
description: the match isn't named; the opponent drawn on the sheet wears blue and white). The rest of
the video is other matches. The drone hangs over and behind the south roof, moving through each clip;
the clips are joined by short dips to black (0:07.4, 0:10.7, 0:12.6), which the show plays through.

| Video | What happens |
|---|---|
| 0:00–0:04 | The sheet up (two footballers, תפרקו אותם!), red and white flags; 0:02.4 a red flare under the sheet; 0:02.55–0:04.3 the first volley of shells |
| 0:03.4 | A flare and a smoke pot on the pitch at the north-east |
| 0:06–0:11.5 | Two more volleys (and a green shell at 0:08.5) |
| 0:10.5–0:15 | White flares light along the front; at 0:13–0:15 the front is blown out white |
| 0:14–0:15.5 | Smoke bombs: along the whole north front, in front of Gate 2 (the north end of the west stand, red) and Gate 7 (the north half of the east stand) |
| 0:18–0:27.7 | The end of the bowl is one pink-white cloud, rising past the roof trusses |

**Camera.** Solved at 0:04 from the north screen's LED corners, the north goal, both touchlines and the
halfway line (3.4 px rms; the goal's posts carry most of it). The drone moves, so the solve holds for
the frames around 0:04 only; it is the tifo's video camera. The other clips (the close shot of the
smoke at 0:15.5–0:17.5, the high views at 0:13 and 0:18–0:24) have no solved camera.

**The sheet.** Carried over the rake from the front rows and hoisted up the rear wall (the extractor's
default sheet; 40 × 35 m, covering 1876 seats). From 0:02.4 a flare burns under it where the shirt
tears and its light shows through the cloth in every frame of the clip, so it was in the median
artwork. The clip before (0:00–0:02.3) is farther and overexposed, too far from the reference for the
whole-frame homography (31–49 inliers against 1100+ within the clip). New tool
`tools/tifo/patch_texture.py` (`analysis.banners[].patch`) takes the lit patch from it instead: the
early frames' median, reached through the reference frame (artwork → reference from the sheet's own
mesh projected through the solved camera, 1.2 px; reference → early clip by features round the patch;
refined at the artwork's scale), colour-fitted on a ring round the patch and blended in. The patch is
a little softer than the rest. The flare itself is drawn just above the cloth: the app hides a flare
under a sheet instead of shining it through (backlog #30).

**Flags.** `flag_field.py`'s cover test assumed a hanging sheet (one plane, flags pushed through it
toward the pitch): this sheet lies over the rake and bends up the wall, the plane fit fell on the wrong
side and covered nothing. It now also covers seats with the sheet straight above their flag
(`covered_under`, opt-in: `coverUnder`). The default colour rules read the white flags as red (they look pale lavender
under the floodlights): trained on single flags at 6× zoom (`train`). The east end of the stand reads
almost all white under the fireworks smoke, which the east floodlights turn blue-white; from 0:09,
through thinner smoke, it is a red and white mix like the rest, so that patch is masked (`notFlags`) and
its seats take the mix around them. Result: about three in four red, more white toward the east.

**Fireworks.** A new effect kind (`fireworks`): small shells rising from behind the stand and bursting
into streaking stars or crackle, on the show clock. 24 bursts read off the footage at 4 frames a
second (times, colours, peony or crackle). Cast from the solved camera onto a plane at the stand's back
or 12 m behind it, the bursts lie 28–45 m up over z −20…20 either way, about 6.5 m in radius. Where
each one bursts inside that range is seeded, not measured (one camera; the shells change between
clips).

**Smoke from the side stands.** Pyro and smoke can now sit in any stand (`stand`), placed by block where
the seat plan has no entrances to name (`blocks`): Gate 2 is blocks 207–209 and 307–310, Gate 7 blocks
221–224, 319–324 and 419–424 (`stadium.json` gates). Smoke bombs needed three more controls: pots on
the ground in front of the seats (`region.ground`), a share of the smoke that rolls out low over the
pitch instead of rising (`hug`), and puffs several times a flare's (`scale`). Pot counts, regions and
winds are estimates tuned by eye against the high views at 0:16–0:24 (status `observed`): the pots
are never seen through their own smoke, and the close shot that shows the Gate 2 columns has no
solved camera.

## 11. A tifo from stills only (2026-27-maccabi-stitched-into-memory)

Source: nine photographs and one video-preview frame the owner supplied (the link given returned a 960×1707 preview image), then five more photographs and, found afterwards, a Sport5 broadcast-highlights video of the match (Maccabi Tel Aviv – Hapoel Jerusalem, 12 December 2026, 0–0) whose first minute shows the flag wave, the film strip and the pennant sharply, and which shows the sewing sheet in play at about 54 minutes. The match report pages give opponent, date and attendance. Maccabi Tel Aviv's 120th-anniversary display in the south end
(Gate 10–11): a hand-drawn sheet of a grandmother, grandson and grandfather sewing a checkered flag
(`sewing`), and twelve photo cards either side of a pennant over a manuela reading STITCHED INTO
MEMORY (`pennant`, `manuela`, `flags-pennant`). The stills are named `t<n>.00.jpg` in
`analysis/stills/frames/` so the video tools read them as frames (the number is the still, not a time);
they are git-ignored like all frames.

| Element | How |
|---|---|
| `sewing` | `solve_camera.py` on the aerial still from the south goal (posts, the six-yard box's corners, the penalty box's sides: 0.48 px rms, a drone about 137 m up over the north end). The model's south screen and rear wall line up with the photo away from the landmarks. `extract_banner.py` with a hand-traced `outline`, an `inpaint` polygon for the scoreboard in front of the sheet's corner and no `texFrames`: the artwork comes from the one still (about 8 px per metre) on the extractor's default draped sheet, 72 × 32 m. |
| `pennant` | (Second version: the same `flat_sheet.py` run on a sharp broadcast still of kickoff, 1280 × 720, `pxPerM` 37.9 across and `pxPerMY` 32.6 upright because the still looks down on the sheet. The first version, from a 1080 × 712 photo, is described next.) Only a near-frontal still with no pitch markings, so no camera. New `tools/tifo/flat_sheet.py` (`analysis.flatSheets[]`): the still is read as an orthographic view at a stated scale (24.5 px/m, reasoned from the manuela's 2.3 m lettering against the goal in the preview frame), the cut-outs are GrabCut from hand-traced polygons with the dark sky (connected to the top of the still) removed, and the sheet is hung plumb 0.5 m in front of the first row, lowest edge 4.6 m, centred on the goal. Size, depth, height and centre are estimates; the element is `provisional`. |
| `manuela` | Redrawn (`scripts/draw-manuela.mjs`, then `flat_sheet.py` with `artwork`): every photo cuts the cloth at "MEMO". |
| `portraits` | `tools/tifo/film_strip.py` + `flat_sheet.py` (`artwork`, `depthFromRow`). The film strip of black-and-white portraits between the east stand's tiers: 20 panels of about 6 × 5 m, 124 × 6.3 m, from x +57 to −67 (`centreS` −5.3), y 10.6–16.9. Extent and size are read from a wide fan photo of the whole stand; the sheet follows the curve of lower-tier row 25, 1.5 m in front of it (`depthFromRow`: depth 48 m at the ends, 59.5 m in the middle), because a flat plane at the middle's depth is hidden behind the bowl's ends. Earlier versions (117 × 4.2 m with 26 panels, then 130–137 m) were far off. Ten real panels cropped from two zoomed broadcast shots, white-balanced, repeated in a fixed order (only ten could be read; the order is not the banner's). The panel crops are third-party pictures and are not kept. |
| `banner-1906` | `scripts/draw-maccabi-details.mjs`: the vertical yellow MACCABI 1906 cloth beside the south end (1.4 × 3.6 m at s +23), redrawn; size and position estimated. |
| `pennant` ropes | `ropes` on the element: the net of long ropes with spiked ties that rises from the cards into the sky. Their number, spacing and runs are estimated from the look of the stills; no solved camera sees them. |
| `flags-pennant` | `tools/tifo/hand_flags.py` (`pattern: "blocks"`): the whole bowl, all four stands, in a yellow/blue checkerboard of whole seat-plan blocks (alternating along a tier and tier against tier, as the aerial stills show), seats behind the pennant covered. Which block takes which colour is not read. The flags themselves are checkered hand flags of small squares (about 5–7 across, 4–5 along, as in the broadcast), mixed with striped, diagonal and plain ones (`render.flagPattern`, drawn in the crowd shader from the cloth UV; the seat's colour sets the corner square), and each block's fans mostly wear its colour (`flagPattern.shirts`). The first version drew a seeded 50/50 mix in the south end only, which was wrong twice: the display is across the whole stadium and in squares. The Hapoel-only stand cloths are taken down (`absentStandCloths`). The `sewing` phase keeps `stands: ["south"]`: its aerial still doesn't show squares at the wings. |

**Visitors.** Hapoel Jerusalem's fans sat on part of Gate 5 with an empty security gap between them and Gate 7; Maccabi's own fans held Gate 4. Placed by a camera solve, not by eye: `poses/t0004.00.json` solves the broadcast camera of the 81:50 frame (the north goal, penalty-area lines, corner flag; rms 3.5 px, camera at x 2, y 19, z −74 in the west stand), and every north-end seat projected into it shows the red crowd on block 316, the front rows (216, 217) and seats 190–194 of 317. The crowd's edge is a seat column running up the stand, not a row: a first version cut 317 by rows (7–10) and was wrong against the frame. Beside the crowd lies a black strip (317 seats 195–200) and a white one (201–211) of tarpaulin over the empty seats, rows 7 to 33, modelled as the `tarp-317` `seatCover` element; seats 212 up and all of 318 are bare. Check by rendering the same camera with its near plane pushed past the press gallery that it sits in (`stage.camera.near = 14`) and comparing with the frame. Rows above about 20 of 316 are out of frame and assumed red; the tarpaulin's lift and wrinkles are estimated. The entrance plates (`45`, `48`…) are lit white numerals on a dark panel, as in that frame.

**Tool changes.** `solve_camera.py` skips a focal guess that makes OpenCV's SQPnP assert (a
near-planar landmark set) instead of failing. `extract_banner.py` reads the stairs in seats3d.json's
`obstacles` as `[high, low]` heights. Both only matter for new inputs; the other tifos are unchanged.

**Open.** Which end the wide photos show is settled by the aerial (south), but the orange-lit alcove in
the far stand does not match the model's players' tunnel (west). The upper tiers read yellow with blue patches in the stills; the 80 % shirt share is an estimate. A second wide view with pitch
markings would triangulate the pennant sheet; the video would give everything.
