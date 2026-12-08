---
name: add-a-stadium
description: Add a second (or any new) stadium to the tifo simulator. Covers the research, the official seat map, OpenStreetMap, calibration, stand heights, the facade and structures, provenance, and the places where Bloomfield is still hard-coded. Use when someone asks to add, model, or build a new stadium, venue, ground or seat map in this repo.
---

# Add a stadium

This repo models **Bloomfield Stadium, Tel Aviv** in Three.js. Every one of its 29,820
seats comes from the official ticketing seat map and carries its real block, entrance, row
and number. The job is to bring a second stadium up to the same standard. Bloomfield is
the worked example. Its spec, sources and open questions are in `stadiums/bloomfield/`.

Read these before starting. They are short:

- `docs/STADIUM_SPEC.md`: the pitch frame, the seat-map pipeline and the provenance rules.
- `src/spec/types.ts`: the contract. `stadium.json` must satisfy `StadiumSpec`.
- `stadiums/bloomfield/stadium.json` and `stadiums/bloomfield/README.md`: a finished
  spec, and how its README separates exact facts from estimates.

## The quality bar

The quality bar is the point of the project:

- **Seats are real, not modelled.** Never invent, interpolate or "fill in" seats. If the
  seat map has something impossible, keep it and report it, or exclude it with a note that
  says why (Bloomfield excludes `-313-`, a hidden designer section drawn on the goal line).
- **Every number says where it came from.** It goes in `provenance` as `verified`,
  `derived`, `estimated` or `assumed`. A guess labelled `estimated` is fine. A guess
  presented as a fact is not.
- **Don't fix geometry by eye.** When something looks off, find out which input is wrong
  (calibration, a row height, the frame) and fix that input. Don't nudge positions until a
  screenshot looks right.
- **Leave Bloomfield exactly as it is.** Any code you add for the new stadium must be
  optional and spec-driven. Bloomfield must render the same as before (see Verify).

## Ask the human first

These answers change the work. Ask them in one go, before fetching anything:

1. **Which stadium**, and which state of it? Stadiums get rebuilt; Bloomfield is "as
   rebuilt 2016–2019".
2. **What fans call the stands.** Bloomfield's are named by gate ("Gate 4–5"), not by
   compass point, and that naming appears throughout the UI. Also ask which end the home
   ultras use.
3. **Where tickets are sold.** Give a link to an event page that shows the whole stadium.
   A season-ticket event is best, because a single match may hide the away end.
4. **Local knowledge.** Ask the human, or someone who goes to matches there, about
   anything that photos can't settle: where the ultras stand, what is behind a gap in
   the seat map, or which stretch has standing room only.

## Setup

```bash
npm install
npm run dev                 # http://127.0.0.1:5173
npm run spec:check          # every stadium's consistency report
```

Headless screenshots (`scripts/shots.mjs` and friends) need Google Chrome installed and
the dev server running. The Python tools in `tools/tifo/` are only for solving video
frames, step 9.

## What a stadium is

```
stadiums/<id>/
  stadium.json      the spec (served to the app)
  derived/          generated from reference/ by scripts; committed; served to the app
    seatplan.json   every seat: section, row, number, plan position, facing
    osm-frame.json  pitch rectangle, facade outline and nearby buildings, in the pitch frame
    seats3d.json    seats in 3D for the Python tools (scripts/export-seats.ts)
  crowds/           optional crowd profiles (docs/CROWD.md)
  reference/        raw evidence: seat-map capture, OSM extract, photos and their licences
  README.md         what is exact, what is estimated, what would make it exact
```

The build (`vite.config.ts`) copies `stadium.json`, `derived/` and `crowds/` for every
folder under `stadiums/`. Nothing in `reference/` is published.

**The repo is public**, so check what you commit:

- **Photos.** `reference/**/*.jpg|png` are gitignored. Commit their list instead:
  `reference/_meta.json` and `commons-titles.txt`, with author, licence and URL. Prefer
  Wikimedia Commons, and download with `scripts/fetch-commons-photos.py`.
- **Captured web pages.** Raw captures of a ticketing site (their HTML and JS) are not
  committed. The seat-map JSON and SVGs the fetch script writes are.
- **OpenStreetMap data** is ODbL. Keep the attribution that `osm-to-frame.mjs` writes.

## The pitch frame

All geometry is in metres. The origin is the centre spot at grass level:

- **+X** runs along the pitch to the end you name in `frame.plusX`.
- **+Z** runs across it to `frame.plusZ`.
- **+Y** is up.

Seen from above, +Z is +X turned 90° clockwise. Pick +X as the home ultras' end if there is
one. Bloomfield's +X is north, Gate 4–5. `frame.plusXBearingDeg` comes from OSM and drives
the sun position.

## Steps

Work in this order. Each step has a check, so a mistake shows up before the next layer is
built on it.

### 1. Research dossier

Collect the facts first and enter each one in `references.sources` with a retrieved date:

- capacity
- opening and rebuild dates
- architects, owner, operator and tenants
- pitch size
- **the published seats per gate or stand**

Use Wikipedia in both English and the local language (the Hebrew article had facts the
English one lacked), plus club and operator sites.

Make `stadiums/<id>/stadium.json` by copying Bloomfield's. Change `id`, `name`, `status`,
`location`, `stands` and `facts`. Keep the other sections as placeholders to overwrite;
everything you have not replaced yet is `assumed` in `provenance`.

### 2. OpenStreetMap: the frame, the outline and the neighbourhood

Find the stadium's two OSM ways on openstreetmap.org:

- the pitch: `leisure=pitch`, the grass rectangle
- the stadium: `leisure=stadium`, the outer facade outline

Then fetch every way within ~400 m with geometry. The Overpass query wasn't recorded for
Bloomfield; this one returns what the script reads:

```bash
curl -s https://overpass-api.de/api/interpreter --data-urlencode 'data=
[out:json][timeout:60];
( way(around:400,LAT,LON)[building];
  way(around:400,LAT,LON)[leisure~"^(pitch|stadium)$"]; );
out geom;' > stadiums/<id>/reference/osm_<id>.json
```

If the Overpass servers refuse you (they ban busy IPs), fetch the same ways from the main OSM
API instead:

```bash
node scripts/fetch-osm.mjs stadiums/<id> <lat> <lon> [radius=400]
```

`scripts/osm-to-frame.mjs` reads `reference/osm_<folder name>.json`. Then run:

```bash
npm run osm -- stadiums/<id> <pitchWayId> <stadiumWayId> <roughBearingOfPlusX>
```

The bearing only picks which end is +X, so ±45° is enough.

Copy `plusXBearingDeg` into `frame`, `stadiumOutline` into `envelope.outline`, and the
grass size into `pitch.grass`.

**Check:** the grass should come out near 105–115 × 68–75 m. If it doesn't, you have the
wrong way, or OSM drew the whole surround.

The `leisure=stadium` way is sometimes the whole site, not the building (Sammy Ofer's is
432 × 402 m). Then trace the building's outer edge another way, for example off satellite
imagery or the ring drawn on the seat map. Mark it `estimated`, and say in the README
which one you used and why.

### 3. The seat map: every seat

This is the step that matters most.

**vivenu** (used by Leaan, tickets.leaan.net, which sells most Israeli clubs) is
supported:

1. Find the event's public id. It is in the event page's network calls
   (`vivenu.com/api/public/events/<id>`) or in its `__NEXT_DATA__`.
   `node scripts/capture-page.mjs <eventUrl> <scratchDir>` saves every response, so you can
   search them.
2. Fetch the map and write the command into `seatPlan.build`:
   `node scripts/fetch-vivenu-seatmap.mjs <id> stadiums/<id>/reference/vivenu`
3. Calibrate. `seatPlan.calibration` maps seat-map units to metres using the pitch drawn
   in `reference/vivenu/background.jpg`:
   - `unitsPerBackgroundPx` is `images[0].scaleX` in `reference/vivenu/resources.json`
     (Bloomfield's is 6).
   - `goalLinesPx` and `touchLinesPx` are the pixel columns and rows of the drawn goal
     lines and touchlines in `background.jpg`. Find them by scanning for the white
     lines, for example with numpy over a crop. Don't read them off by eye.
   - `flipX` and `flipZ` make +X and +Z point where `frame` says. Check against a stand you
     can name.
   - Keep Bloomfield's respacing defaults (`stairMargin`, `maxSeatPitch`,
     `squashedRowDepth`, `repairRowDepth`) to start with. Seat-map designers pack the dots
     tighter than real seats, and the build spreads each row back across its block
     outline.
4. Build: `node scripts/build-seatmap.mjs stadiums/<id>`. It prints the seat and section
   counts, the median seat pitch, and the **aspect error**:
   - The aspect error compares the X and Z scales. Above ~2%, the pitch lines you picked
     are wrong, or the drawing isn't to scale.
   - The median seat pitch should be about 0.45–0.55 m.

**Another platform** needs its own `scripts/fetch-<platform>.mjs`, plus a builder. The
builder can write `event_map.json` in vivenu's shape and reuse `build-seatmap.mjs`, or
write `derived/seatplan.json` itself. Either way, the output must match what
`src/geometry/seatplan.ts` reads:

- `sections[]`: `{name, gate, category, polygon}`
- `seats`: columns `section, group, row, seat, x, z, fx, fz`

Also make it a value of `SeatPlanSpec.source` in `src/spec/types.ts`. If no seat map is
public anywhere, stop and tell the human. Inventing seats is not an option.

**The seat map's quirks.** Handle each in `calibration` or `profiles`, and record it in
the README:

- hidden or designer sections → `excludeSections`
- squashed rows → `squashedRowDepth` and `repairRowDepth`
- rows lettered rather than numbered (boxes, press) → `profiles.sectionOverrides`
- sections with no `gate`

### 4. Stands and gates

- `seatPlan.standOfGate` maps each gate label in the seat map to `west`, `north`, `east` or
  `south`. A block sold with no gate, or through a gate on another side of the ground, goes in
  `seatPlan.standOfSection` (block name → side). spec:check fails on a gateless block that
  isn't listed there.
- Only four stands exist (`StandSide`). Give a corner block to the stand whose rows it
  continues.
- `gates[]` holds the published counts. `planGates` says which seat-map gate labels each
  published gate covers.
- `rowNumbering` and `seatNumbering` describe in words how this stadium counts rows and
  seats. The heights in step 6 depend on it.

**Check:** run `npm run spec:check -- <id>`. It should report no blocks without a stand
and no uncovered gates. The published counts and the seat map will disagree a little. The
seat map is the authority, so report the difference rather than forcing the counts to
agree.

### 5. The first render

The app has no stadium picker. A stadium is opened by URL:
`http://127.0.0.1:5173/s/<id>/views/top`, the Plan camera straight down.

**Check:** the seats should sit in four stands round the pitch, no seats on the grass, and
each stand's blocks facing the pitch. spec:check fails if seats fall outside
`envelope.outline`; that means a wrong flip or wrong calibration. Fix it before any
heights.

### 6. Stand heights (rake)

Seat maps give plan positions only. Heights come from `profiles`:

- `profiles.stands.<side>` is a list of row runs. A tread's height is
  `y0 + (row − rows[0]) × riser`.
- Rows count from the pitch per stand.
- A new run starts where a gangway or tier break adds a jump (Bloomfield: rows 1–6 at
  0.9 m + 0.32 m, then row 7 from 3.0 m + 0.45 m).
- `sectionOverrides` covers blocks that don't follow their stand: boxes, press, platforms.

Use a dimensioned section drawing if one exists (the architect, a building-permit file, an
engineering article) and mark it `verified`. Otherwise read the rake off photos and mark it
`estimated`:

- count the rows between two features
- compare with a person's height
- assume risers of about 0.35–0.45 m on main tiers

If rows restart at 1 in each block, or each tier has its own numbering, write an override
per tier. Don't guess which stand a row belongs to.

**Check:** look at the stadium from `/s/<id>/views/tv`, `…/north`, `…/south` and
`…/aerial`, next to photos taken from similar angles. spec:check fails on any block
and row with no height.

### 7. The facade, the structures and the seat colours

**Facade.** `envelope` drives `src/render/shell.ts`, which builds **Bloomfield's facade**:

- a white tiled skin with a zigzag top (girdle)
- a crown, a soffit and a colonnade

The fields are generic, but the shape isn't. A building whose roof covers the whole bowl and
comes down as the facade (Sammy Ofer) uses `envelope.roof` instead, drawn by
`src/render/roof.ts`. It is lofted through plan loops (rounded rectangles, or the outline
inset), from the opening out to the facade foot, and it keeps its underside above the last
row on its own. Its optional parts: a `belly` (the shell curling under to a glazed concourse),
`columns`, `shingles`, `signs`, window `ribbons` and night `lighting`. A roofed building can
stand on an `envelope.plinth`, a raised deck with stairs down to the plaza (only `roof.ts`
draws it so far). Read its height off shadow
widths on satellite imagery and check it against SRTM. If the new stadium looks like neither (a separate upper tier, a running
track, an open end), add **new optional fields** to `src/spec/types.ts` and a renderer for
them. Don't bend either set of fields to imitate another building.

**Structures.** Fill these in, or leave the arrays empty:

- floodlights: `pylons` and `arches`
- `canopies`, `screens`, `dugouts`, `goals` and `boards`
- optional: `lounges` and `tunnels`

The Bloomfield-only extras (`capoPlatforms`, `supporterFences`, `standBanners`, `stages`)
can stay out.

A dugout or tunnel that shows as a gap in the seat map is `derived`. Bloomfield found its
players' tunnel that way: block 205 skips seats 34–42 in every row.

**Seat colours.** `seating.palette` is sampled from sunlit seats in photos.
`seating.pattern` is a seeded random mix over height in each stand, so mark it `estimated`
unless the real per-seat layout is known.

**Fan zones.** `fanZones` lists blocks per supporter group. Confirm them with the human
(see "Ask the human first").

### 8. Provenance, and the stadium's README

- Every section in `provenance`, by JSON pointer, with its status, sources and a note.
  spec:check fails on pointers that don't resolve and on unknown source ids. It prints
  the full ESTIMATED list.
- Write `stadiums/<id>/README.md` in the shape of Bloomfield's:
  - **What is exact**: a table with sources.
  - The stands' local names.
  - The published gate counts against the seat map's.
  - The seat-map quirks.
  - **What is estimated, and what would make it exact**, in order of visual impact.
  - The reference material, with re-fetch commands.

### 9. Optional: measure the geometry from a video frame

A solved broadcast or fan-video frame is the strongest test of the rakes and heights.
Bloomfield's top rows were found 1.3–3.3 m too high this way. The procedure is in
`docs/TIFO_ANALYSIS.md`, steps 1–3:

1. Pick frames, using `tools/tifo/frames.py`.
2. Solve the camera from pitch lines and goal posts, using `tools/tifo/solve_camera.py`.
3. Overlay the model on the frame with `scripts/render-pose.mjs`.

First run `npx tsx scripts/export-seats.ts <id>`. Note that `render-pose.mjs` hard-codes
`/s/bloomfield/`, so add a stadium argument. A tifo's `tifo.json` names its stadium, and
the menu lists only that stadium's tifos.

## Where Bloomfield is still hard-coded

The spec says a stadium is "a folder, not code". That isn't entirely true yet. Fix only
what the new stadium needs, keep Bloomfield's behaviour identical, and say in the PR what
you changed.

| Where | What | What to do |
|---|---|---|
| `src/main.ts` `CAMERAS` | presets are Bloomfield's coordinates and gate labels | give the new stadium a `views` list in its spec; without one it gets Bloomfield's |
| `src/main.ts` | `STADIUM==='bloomfield'` gates the stair marks, the streamers, the Panorama photo, and the Gate 4–5 fence/capo/drummer cameras | leave as is; these simply don't appear for the new stadium |
| `src/render/structures.ts` (`buildBoards`) | the boards' purple gradient | fine to keep; the text comes from `structures.boards.words` |
| `src/main.ts` `scoreboardTexture` | already uses `spec.name` and capacity; the purple is Bloomfield's | fine to keep |
| `index.html` | Bloomfield's titles and rotate-phone hint | replaced from `spec.name` at load time for any other stadium; the loading screen shows Bloomfield's for a moment first |
| `src/view-link.ts` | the default stadium is `bloomfield` | keep; the new stadium is reached at `/s/<id>/…` |
| `scripts/screenshot.mjs`, `render-pose.mjs`, the `check-*.mjs` scripts | URLs fixed to Bloomfield | `scripts/shots.mjs` already takes a query: use `stadium=<id>` |
| `src/render/shell.ts`, `src/render/roof.ts` | two facade types: Bloomfield's open bowl, Sammy Ofer's full roof | a new optional type if neither fits (step 7) |

If the human wants a stadium switcher in the UI, ask first. It's a product decision, not
part of adding the data.

## Verify

Run all of these before saying the stadium is done:

```bash
npm run spec:check            # no errors, for both stadiums
npx tsc --noEmit
npm run -s test:wear          # the Bloomfield regression tests
BASE_PATH=/ npm run -s build  # dist/stadiums/<id>/ must exist
```

Then compare **before and after for Bloomfield**:

1. Render the same views with `scripts/shots.mjs` (`stadium=bloomfield`) on the base
   commit and on your branch.
2. Diff the images.
3. Any change to Bloomfield that you didn't intend is a bug in your change.

Then **look at the new stadium**:

1. Render it from every preset, by day and by night (`light=night`).
2. Put the renders next to reference photos taken from similar angles.
3. Report what matches and what doesn't, in words. Don't just say that it renders.

## Hand-off

- Work on a branch and open a pull request against `shahargl/tifo-simulator`. **Pushing
  to `main` deploys** to tifo.shahar.blog, so leave that to the owner.
- In the PR:
  - the seat count against the published capacity
  - the calibration's aspect error
  - what is `verified` and what is `estimated`
  - the code you had to make stadium-generic
  - before/after Bloomfield renders and new-stadium renders
- Commit the derived files. Don't commit photos or captured web pages.
