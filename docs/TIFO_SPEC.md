# Tifo spec

A tifo is one directory under `tifos/`. It holds everything needed to re-simulate a display that
really happened, plus the evidence it was rebuilt from:

```
tifos/<season>-<round>-<slug>/          e.g. 2025-26-r01-baim-litrof
  tifo.json             the spec (below)
  media/
    photos/             stills, any source; credited in tifo.json → sources.photos
    video/              source videos (git-ignored: re-download from the URL in tifo.json)
  analysis/<video-stem>/   working material from tools/tifo (see TIFO_ANALYSIS.md)
    shots.json          shot boundaries
    frames/, sheets/    extracted frames and contact sheets (git-ignored, re-creatable)
    poses/<frame>.json  hand-picked landmarks + solved camera for a frame
    masks/              banner masks in a pose's frame
    triangulated/       hand-matched banner features in two solved frames (<element>-pairs.json)
    seatcolors/         per-seat readings
  design/               what the app loads
    seats.json          palette class per seat (flags/cards)
    <element>.png       banner artwork (RGBA)
    <element>.mesh.json banner geometry in the pitch frame
```

The app lists every directory that has a `tifo.json` (the dev server and the build both generate
`tifos/index.json`) and loads `?tifo=<id>`. A build ships `tifo.json`, `design/` and the solved
poses only, never `media/` or `analysis/`.

## tifo.json

| Field | Meaning |
|---|---|
| `id`, `title{he,en}` | Directory name; the display's own slogan as the title. |
| `stadium` | Stadium id under `stadiums/`. Seat ids and the pitch frame come from there. |
| `tenant` | Optional: the club whose view of the stadium lists this tifo (a `tenants` id in `stadium.json`, e.g. `maccabi`). Absent = the stadium's default tenant (Hapoel at Bloomfield), so every older tifo stays where it was. The Tifo menu of a view lists only that tenant's tifos; a link naming another tenant's tifo opens the tenant's view without it. A tifo-only link with no `?tenant=` opens in the tifo's own tenant. See `src/tenant.ts`. |
| `stands` | Stands the display covers (`north`, `south`, `east`, `west`). Seats in them show the crowd colour while the tifo is on. |
| `absentStandCloths` | Optional: `stadium.json` standBanners ids taken down for this match (the Hapoel-only cloths at a Maccabi home match). |
| `render.exposure` | Optional multiplier on the light mode's exposure (default 1). Applies in every mode unless overridden for night. |
| `render.night` | Optional `{exposure?, bannerGain?}`. `exposure` replaces `render.exposure` at night only. `bannerGain` scales the lit fabric colour of this display's sheets (default 1), not the crowd, pitch or pyro. ACAB's 0.55 night exposure retains the floodlit grass and dark audience; 1.4 banner gain keeps the red print and white letters legible. |
| `render.srgbFlags` | Optional boolean. The native renderer interprets this display's mapped hand-flag inks as sRGB (like the banner artwork), decoding only once. Unspecified keeps historical crowd colours. Does not change the seat map or recolour spectators. |
| `render.keepBlocks` | Optional list of seat-map block names that keep the crowd's own fans through the display instead of joining it (not made present, not given flags): the visiting end. Maccabi's tifo keeps the Hapoel Jerusalem fans (316, 216, 217, 317) and the empty security gap (318 and the rest of 317). The crowd rule that places them (`crowds/maccabi-home.json`) cuts block 317 by seat number: an entry may carry `@lo-hi` (a block's numeric rows) and/or `#lo-hi` (its seat numbers), e.g. `317#1-194`. |
| `render.flagPattern` | Optional `{colors:[a,b], cols, rows, shirts?, shirtShare?, holdShare?, upperT?, holdShareUpper?}`: hand flags of the seat-map colour `a` or `b` are drawn as `cols × rows` checkered flags in those two colours (the seat's colour says which takes the corner square), as the Maccabi fans' hand flags are. `holdShare` (% of fans holding a flag, default all; above `upperT`, a height 0..1 within the stand, it is `holdShareUpper`: the upper tiers wave far fewer). Each flag is one of a few looks picked per fan (checkered in several sizes, striped, diagonal split, plain) with its own fade and wave strength. `shirts` maps a palette id to a wardrobe outfit (`{yellow:"yellow-tee", blue:"blue-tee"}`): that block's fans wear it `shirtShare` % of the time (default 80), so the blocks read from afar. Absent, flags are plain cloth. Set per tifo; cleared when the tifo closes. `blockStands` (stands), `blockColors` (block name → palette id), `blockShirtShare` (92), `blockHoldShare` (25) and `blockHoldShareUpper` (15) make those stands a checkerboard of solid blocks: each seat-plan block is one colour, worn by nearly everyone in it, with few flags, as the stands across the pitch look in the fan photos (squares, not a mix). A block without a `blockColors` entry takes its seat-map colour. `blockInvert` (`inBlocks` entries, e.g. `"420@27-40"`) makes those seats wear the other of `colors`: a tier split into two row bands, as the east upper tier is (Maccabi's tifo). |
| `by`, `match` | Who made it; competition, teams, score, date (null if unknown; say why in `dateNote`). |
| `crowd` | Optional: the crowd profile (an id from the stadium's `crowds` in `stadium.json`, e.g. `maccabi-home`) the display is shown with. Opening the tifo switches the crowd to it, for every phase. Only a crowd the app switched by itself is replaced: one picked with the Crowd buttons or `?crowd=` in the link is left alone. When the next tifo has no `crowd` (or the tifo is closed), an automatically switched crowd goes back to the tenant's crowd (`tenants[].crowd`). An id the stadium doesn't list is ignored. |
| `palette[]` | Colours in the display. `color` is what the cloth/card really is (used to render). `observed` is how it looked in the footage. `match` is the colour rule the analysis uses to classify video samples; exactly one entry has no `match` and is the fallback ("no display here": bare crowd, gaps). |
| `elements[]` | The parts of the display, below. |
| `notOurs[]` | Things in the footage that are not part of the tifo (league ceremony, screen content), so nobody models them by mistake. |
| `timeline[]` | `{video, t, event}`: what happens when, in source-video seconds. |
| `sources` | `videos[]` (url, channel, upload date, file, the seconds the tifo spans, camera position, shots file) and `photos[]` (file, viewpoint, credit). |
| `analysis` | Inputs for tools/tifo: `poses`, `banners[]` (segmentation seeds per drop banner), `occluders[]` (hand-drawn polygons of things in front of seats), `overlayBoxes` (broadcaster logos to keep out of matching), `minVoteShare`, `openIssues`. |
| `wanted[]` | Material that would make the rebuild better. Ask for it. |
| `phases[]` | Optional: several displays in one match (a pre-match choreo, an in-match pyro show). `{id, title{he,en}, when, hidden?, stands?, elements[]}` (`stands` overrides the tifo's when one display is in one end and another across the whole bowl). Each phase is listed in the app as its own entry, `<dir>__<phase>` (two underscores, so the id stays a URL slug), and shows only its elements under its own title. `analysis.phasePoses{phase: pose}` picks each phase's video camera; `timeline[].phase` says which display an event belongs to. |
| `show` | Optional: the display plays. `{rest, playFrom?, end, note?}` in source-video seconds. The app opens at `rest` with what is up by then; **Play** (beside the tifo's name: a bar over the stadium on desktop, the title chip on phones) runs from `playFrom` (default `rest`) to `end` at real speed and holds there. Elements with a `from` later than that wait for it; anything due earlier lights when Play starts. A link with `play=1` opens at rest and plays by itself after a moment; the address carries it while the show is playing or has played through, so a link copied then plays for whoever opens it. Paused partway, the address keeps the moment (`t=`). Without `show` everything is shown at once, as before. A show of several displays lists `chapters [{t, title{he,en}, dissolveS?, pose?}]`: a numbered button per part beside Play, each starting the show at its `t` (desktop; phones have Play only). With `dissolveS` the app crossfades the whole picture into the part as the video does: the last frame of the part that ends fades out over that many seconds while the next part, already in place, shows through; `pose` is the part's video camera, which the view cuts to under the dissolve when watching from the video camera. |
| `analysis.flatSheets[]` | Optional: a flat, plumb sheet rectified from one near-frontal still with no solvable camera, or a redrawn cloth (`tools/tifo/flat_sheet.py`; fields in its header). Scale, depth, height and centre are the caller's estimates; `depthFromRow` (`{row, inFrontM}`) makes the sheet follow the curve of one row's seats instead of hanging in one plane. First used by 2026-27-maccabi-stitched-into-memory. |
| `analysis.rectFields[]` | Optional: a hand-flag pattern read from a rectified video frame (a label grid of red/white/dark cells, `analysis/<video>/field.json`) laid over seat-plan blocks by relative position, with the outermost seat of every row and each block's own top row given to flares (`rows: [7, null]` runs every block to its own last row, so the field follows the stand's real outline), and a hashed share of hand flares and flashes (`tools/tifo/rect_field.py`; config fields in its header). An estimate: the footage is another stadium, so the pattern is carried over by proportion, not by seat. First used by 2026-27-gate5-acab-rebuild. |
| `analysis.handFlags[]` | Optional: a hand-flag seat map drawn from stated colour shares by a seeded hash, or (`pattern: "blocks"`) a checkerboard of whole seat-plan blocks across any stands; seats behind sheets covered (`tools/tifo/hand_flags.py`). An estimate, labelled so in the map's `source`. |
| `render` | Optional: how the app draws parts of the display. `{"smoke": "volume"}` draws all its smoke as one lit volume (`src/tifo/smoke-volume.ts`): splatted into a 3D density texture over the bowl, lit from inside by the floodlights, the LED boards and every burning flare, and raymarched against the scene. Without it smoke is billboard puffs, as before. First used by 2025-26-tfarku-otam. |
| `hidden` | Optional, on a phase or the whole tifo: left out of the app's menus while it isn't ready to show. A direct link still opens it, for work in progress. |

### Elements

Every element has `id`, `kind`, `description`, `colors` (palette ids) and a `status`: `designed`
(from the organisers' own file), `measured` (from footage, with a method), `observed` (seen, not
yet measured) or `estimated`. A `provisional: true` flag and a `note` say what is still wrong.

In a tifo with a `show`, any element can carry `from` (seconds: when it lights; pyro and smoke ignite
over a second or two around it), and a `dropBanner` can carry `moveTo {mesh, from, to}`: a second mesh
with the same vertices in the same order (`tools/tifo/lower_banner.py` writes one), which the sheet
moves to between those seconds.

A video that dissolves from one display to the next (2026-27-r09-vs-maccabi-haifa) also uses:

- `to` (seconds): the element leaves the picture. Flares and smoke fade out over 0.9 s centred on
  `to`, or switch off at once where `to` is a chapter's `t` with `dissolveS` (the picture's crossfade
  covers it); banners and seat maps are there only from `from` until `to`. Each flag
  display has its own `handFlags` element and seat map; the crowd is recast when the show moves from
  one to the next.
- `alreadyLit: true` (pyro, smoke): already burning when the footage reaches `from`, smoke fully risen,
  instead of lighting then. It fades in over 0.9 s, or is there at once under a chapter's dissolve.
- `riseM` (smoke): how high the plumes climb before spreading (default 8–14 m); a plume sent higher
  also spreads wider in proportion. `riseMps` is recorded but not read by the app.

A display that spills out of its end (2025-26-tfarku-otam) also uses:

- `stand` (pyro, smoke, streamers): the stand it is in, default the tifo's first. The side stands have
  few entrances the seat plan can place, so `placement` and `region` also take `blocks` (seat-plan
  section names, e.g. `["208", "209"]` for the front of Gate 2), alone or with an entrance span.
- `placement.forwardM` (pyro): the flare is thrown that far out in front of its row, burning `heldM`
  above the pitch (a flare on the grass, a flare held over the front wall); `placement.sizeM`: the
  glare's size, default 1.3 m (a white flare blows out several metres of the picture), its light
  scaled with it.
- `region.ground` (smoke): the pots stand on the ground at `forwardM`, not at the seats' height;
  `hug` 0–1: the share of the smoke that rolls out low instead of rising; `scale`: how large each
  puff grows and how wide a plume spreads (smoke bombs filling the end of the bowl: 2–4); `rollMps`:
  the low share (`hug`) rolls out toward the pitch at that speed, slowing over `rollS` seconds (default 3),
  since the stand behind the pots blocks the other way.
- `placement.seats` (pyro): explicit seat ids (`block-row-seat`), one flare per seat, in list order;
  `placement.spreadS` staggers their ignition along that list (a line of flares catching one after another).
  `placement.strobe` `{periodS:[min,max], duty}` makes them **flashes**, not flares: each lit for `duty`
  of a period of its own and dark between bursts. Optionally set `strobe.track` to a
  design JSON file `{fps, seats, frames}`. Each frame lists indices into that file's seat IDs. Empty
  frames stay dark. After the last measured frame the ordinary procedural strobe resumes. Seeking
  or pausing reads the same sample again. Gate 5 has 480 measured frames at 30 fps.
  `placement.light` (default 1) scales the light cast on the crowd, cloth and smoke without dimming the
  actual dot. `placement.points[].y` is a point's height above the pitch. `placement.bloom` (0–1)
  widens the glare; flashes default to 1 and continuous flares to 0.
- `placement.handheld` attaches the effect to a native spectator's posed hand. With an outline,
  `bearerMarks` selects indices into the traced points; unselected marks are guides only. With
  named source seats, the replay preserves the cue indices but reserves nearby free hands if
  a ticket already holds a flag. `render.terraceFlags` gives a seat map larger folded cloths
  whose waving motion is shared by neighboring pockets.
- `placement.points` (pyro), `region.points` (smoke): measured places on the ground in the pitch frame,
  `[{"x", "z", "from"?, "note"?}]` (metres, +x north, +z east), for flares and smoke bombs thrown onto
  the pitch and located from a solved camera. They replace the seat-based placement (`row`, `count`,
  `emitters` are then not used); each point lights at its own `from` (show clock), default the
  element's. A pot is drawn as a thick smoke bomb (three streams of puffs). First used by
  2025-26-tfarku-otam (`smoke-pitch-red`, `flare-pitch-west`).

| `kind` | What it is | Data |
|---|---|---|
| `handFlags` | Flags, one per person | `seatMap` → `design/seats.json` (several flag displays: one element and file each, e.g. `design/seats-adom.json`) |
| `cards` | Card display | `seatMap` → `design/seats.json` |
| `dropBanner` | A large banner or cut-out over the crowd | `artwork` (RGBA png), `mesh` (geometry), `anchor`, `rigging`, `size` |
| `frontBanner` | Banner hung on a balustrade | `text`, `span {fromEntrance, toEntrance}` |
| `manuela` | The slogan cloth along the front of the stand that goes with the picture: the caption under the drop banner or the flag mosaic | `text` (this piece), `slogan` (the whole line, when the picture splits it into pieces: one element per piece), `with` (the picture's element id), `covers[]` (club cloths on the stand, `stadium.json` standBanners ids, hanging behind it: down while it is up), `span`; artwork and mesh as a front banner |
| `drape` | Plain cloths over vomitory portals | `entrances[]`, `size`, one colour |
| `seatCover` | A tarpaulin lying over empty seats, following the rake over the seat backs | `cover: { blocks[], liftM?, strips: [{ seats: [lo, hi], color, roughness? }] }` — strips are runs of seat numbers; it needs no map or mesh. Maccabi's `tarp-317` is a black strip (seats 195–200) and a white one (201–211) in block 317. |
| `streamers` | Long plastic strips passed down the stand over the fans' heads | `rows [front, back]`, `span`, `strip {widthM, gapM, heldM, hangM}`; colours alternate in `colors` order |
| `pyro` | Hand flares | `placement {row, fromEntrance, toEntrance, blocks, count, heldM, forwardM, sizeM, points}`, `colors: [flare]`, optional `stand`, `from` (video seconds) |
| `smoke` | Smoke plumes | `region {rows, fromEntrance, toEntrance, forwardM, ground, points}` (where the smoke pots stand; `forwardM` sets them down in front of the seats; `points`, measured places on the ground), `emitters` (pot count), `density` 0–1, `litBy[]` (pyro ids: each flare sends up its own plume, and their light colours the smoke), `glowRadiusM` (how far that light carries, default 3.2), `riseM` (plume height), `wind` [x, y, z] m/s, `scale`, `hug`; the smoke's colour is its palette entry (coloured smoke pots: a red entry) |
| `fireworks` | Aerial shells fired from behind the stand | `fireworks {shells: [{t, color?, style?}], heightM: [lo, hi], radiusM: [lo, hi], alongM: [lo, hi], behindM}`: each shell bursts at `t` (show clock) somewhere in the height and lateral range (`alongM`: the stand's lateral coordinate, pitch frame), launched `behindM` behind its top row; `style` `peony` (streaking stars, default) or `crackle` (twinkling sparks); `color` a palette id, default the element's `colors` in turn. Without a show the volley repeats. |

**Manuela.** Ultras call the long slogan banner hung along the front of the stand a *manuela*. A
choreo is usually a picture and its manuela: the winged-devil tifo's figure stands between באים and
לטרוף!, and the manuela reads across it. `extract_banner.py` hangs a manuela on the stand's front edge
rather than in one plane: on the pitch side of whatever is frontmost, the supporter fence, the first
row of seats, or the walls of the stair down from a raised portal, pulled taut across (straight in
front of whatever stands furthest out, never folded back into a recess between). Its top
edge is held, so the fans behind it are cast as holders. A manuela measured in one plane (`planeD`, or
`row` in its `analysis.occluders` entry) stays in that plane. Used by 2025-26-r01-baim-litrof,
2026-27-r09-vs-maccabi-haifa (three in turn, each with its flag display) and 2026-27-r01-vs-beitar.

**Rigging.** `ropes` on any element: the ropes that hold it, measured from footage, as
`[x0,y0,z0, x1,y1,z1]` segments in the pitch frame. They're drawn as thin lines while the element is
up. 2025-26-r01-baim-litrof's figure hangs under a cable strung across above the front of the stand,
with ten lines running back from it into the upper tier (a net behind the figure) and two guys at its
west end, triangulated from two photos (its `rigging` says how). The extractor's `mesh.ropes` are a rule, not a measurement, and aren't drawn.

Streamers, pyro, smoke and fireworks are placed in stand terms (rows, entrance numbers, blocks), resolved against the
stadium's seats and vomitories at load time (`src/tifo/effects.ts`), so a new display of these kinds
needs data only. `from` is played only in a tifo with a `show`; otherwise the app shows the display
fully deployed (backlog #11).

### design/seats.json

```json
{ "source": "analysis/<stem>/seatcolors/shot3.json",
  "palette": { "red": "#d3121f", "white": "#f2efe9", "dark": "#1c1a1d" },
  "seats":   { "314-12-7": "red", "315-20-3": "white", … },
  "covered": { "figure": ["315-14-2", …], "banner-baim": [ … ] } }
```

Keys are seat ids as `seatId()` prints them (`<block>-<row>-<seat>`), so a map survives a rebuild
of the seat plan. Seats with no entry show the fallback. A hand-made design (for a tifo that has not
happened yet) is the same file without `source`.

### design/&lt;element&gt;.mesh.json

Written by `extract_banner.py`, for drop and front banners and manuelas alike:

| field | |
|---|---|
| `kind` | `dropBanner`, `frontBanner` or `manuela` |
| `positions`, `indices` | the measured sheet, pitch frame, metres; quads wound to face the pitch |
| `uvs` | into `texture` (RGBA: the artwork as paint reflectance, alpha = the sheet's outline) |
| `st` | sheet coordinates in metres (across, up): the cloth's folds, seams and weave are laid out in them |
| `support` | per vertex, 1 where the fans hold the sheet, 0 where it hangs free: the app casts the fans nearest the held edge as holders and makes the cloth jiggle there and billow elsewhere |
| `ropes` | rigging segments `[x0,y0,z0, x1,y1,z1]`; empty when the footage doesn't show any |
| `size` | `widthM` across, `lengthM` up the sheet, `bottomY`/`topY` |
| `source` | the pose, frames used and, if measured, the `surface` pairs file |
| `clipY` | optional: a rail height. Cloth below it is held on that line (gathered out of sight behind the fence), applied every frame as the sheet moves, so the artwork slides behind the rail instead of squashing |

The app renders it as cloth (`src/tifo/cloth.ts`): the measured shape plus hanging folds, a slow
billow and hand jiggle, all done in the vertex shader. A fabric normal map with strip seams is laid out in `st`, the back is
white cloth with the paint glowing through, and the shadow and AO passes see the same shape.

**Loading screen.** `src/loading.ts` picks the picture behind the progress bar from the link (`/s/<stadium>/tifos/<id>`), before the app boots: Hapoel's Baim Litrof render (`public/loading.jpg`) by default, a render of the Maccabi display (`public/loading-maccabi.jpg`, blue bar) when the id names Maccabi. To give another club its own, add a row to `LOOKS` in `src/loading.ts` and an image under `public/`.
