# Bloomfield Stadium (אצטדיון בלומפילד), Tel Aviv–Yafo

The stadium as rebuilt in 2016–2019 (Mansfeld-Kehat), with the seat plan as sold for the
2026/27 season. Home of Hapoel Tel Aviv, Maccabi Tel Aviv and Bnei Yehuda.

Run `npm run spec:check -- bloomfield` for the live version of everything below.

## What is exact

| | value | source |
|---|---|---|
| Seats | **29,820** individual seats in 93 blocks (published capacity 29,400) | Official seat map: vivenu, sold via tickets.leaan.net |
| Seat identity | block, entrance, row and seat number for every seat, as printed on tickets | same |
| Seat plan positions | each seat's plan position, accurate to the seat map drawing, calibrated on the pitch lines | same + `seatPlan.calibration` |
| Pitch | 105 × 68 m, grass 112.2 × 72.3 m, bearing 15.9° | he.wikipedia, OSM |
| Facade outline | 26-point footprint | OSM way 1019033128 |
| Gate 1/VIP split | Gold 470 + Platinum 458 + boxes 150 + press 238 = 1,316 | he.wikipedia |
| Surroundings | 81 nearby buildings | OSM |

Stands are named by their gates, as fans name them (`stands` in the spec):

| Side | Name | |
|---|---|---|
| North | **Gate 4–5** (שער 4-5) | Behind the goal: Ultras Hapoel |
| East | **Gate 7–8** (שער 7-8) | Across the field, two tiers |
| South | **Gate 10–11** (שער 10-11) | Behind the goal: Maccabi ultras |
| West | **Gate 2–13** (שער 2-13) | Main stand: VIP, press, TV camera |

How the gates reconcile:

| Gate | Published (Wikipedia) | Seat plan | Δ |
|---|---|---|---|
| 13 | 3,149 | 3,113 | −36 |
| 1/VIP | 1,316 | 1,439 | +123 |
| 2 | 3,130 | 3,078 | −52 |
| 4/5 | 4,842 | 5,183 | +341 |
| 7 | 5,338 | 5,403 | +65 |
| 7/8 | 1,130 | 1,099 | −31 |
| 8 | 5,342 | 5,411 | +69 |
| 10/11 | 4,861 | 5,094 | +233 |
| **Total** | **29,108** | **29,820** | **+712** |

The seat map is newer and is what gets sold, so it is the authority. The two ends seem to have
gained seats since the Wikipedia figures were written.

Seat-map quirks the build handles:

- `-313-` is 62 seats in a hidden designer section drawn on the goal line. It is excluded.
- Blocks 214–216 and MEDIA are drawn with rows squashed to 0.3–0.5 m deep. They are spread to 0.75 m.
- Seat dots are drawn packed at 0.37–0.46 m. Rows are spread back out across their block
  outline, giving a median pitch of 0.47 m.
- Accessible platforms 217 and 233 are drawn perpendicular to their stands. They are kept as drawn.
- Premium boxes and MEDIA have row letters, not numbers. Their heights come from `sectionOverrides`.
- Blocks 201, 214–217 and 233 have no outline in the map. Their concrete is built around their seats instead.
- **The players' tunnel** is read straight from the map. Gold block 205 skips seats 34–42 in
  every row, on the halfway line between the dugouts.
- **Vomitories** (19) are detected wherever the map leaves at least 3.8 m between neighbouring seats
  for 3 or more rows from the front of a tier. The ends come out as 42–47 (north) and 102–107
  (south). Each is built as a portal at the front of the tier: a mouth at the gangway with its
  entrance number above it, and a short landing with a handrail. A solved video frame settled
  this: the plates sit over the front mouths (1.1 px RMS), not on a back wall (3.5 px).
- **The Gate 4–5 capo platform** is independent of the portals. Two home-match videos and the
  [frontal photo](https://www.ultrashapoel.com/gallery/index.php/football/regel-26-27-m5-hapoel-petah-tikva-home-3-0/DDF222)
  place its front between **44 and 45**, not on the roof of 44. Facing it from the pitch, **איתנו!**
  is left and the **twin crests** are right. The [side view](https://www.ultrashapoel.com/gallery/index.php/football/regel-25-26-cup-eighth-final-maccabi-tel-aviv-home-1-1-P-4-5/IMG_9949-24)
  shows a tubular top rail, side uprights and a deck edge. The deck height, depth and underside
  are estimated. [Six archival originals and exact crop bounds](reference/gate45-capo/manifest.json);
  [dated rail sightings](reference/gate45-rail/photographic-evidence.md).
- **The drummers are below the capos on the portal 44 side** (left from the pitch). Two dark shells
  can be distinguished at once in the home galleries; the exact ticket positions and total crew size
  are unknown. [Equipment details and video checks](reference/gate45-capo/drummers.md).
  The surrounding shirtless crowd is a [fixture-dependent concentration](reference/gate45-capo/shirtless-density.md),
  modelled by distance from this same stage rather than the administrative block labels.
  [View the pocket in the simulator](http://127.0.0.1:5173/s/bloomfield/views/drumline?crowd=hapoel-home).
- The [normal Gate 4–5 matchday fence](http://127.0.0.1:5173/s/bloomfield/views/gate45-base)
  carries **ULTRAS HAPOEL → 100% ANTI MACCABI → אוסישקין → a bare bay → ילדי השטן**, read from
  the pitch. The white advertising is in front; the elevated capo platform is behind. The shared
  arrangement is visible in the supplied match still and [August 2019 original](https://commons.wikimedia.org/wiki/File:Hapoel_Bloomfield_2019_a.jpg).
  [Goal- and pitch-registered estimates](reference/gate45-rail/matchday-anchors.md) put the long cloth
  across goal centre and the black cloth around Z +24 m. The order is observed; fence depth, tie
  points and hems are approximate. **HAPO HELL** is on a different, higher rail in the 2019 photo.
- **The West centre (Gate 1)** follows the January 2022 photos taken square-on from the east
  touchline (`reference/Bloomfield_Stadium_January_2022_-_33/34/43`). From the pitch up:
  - the **dugouts**, built into the stand front either side of the tunnel, where blocks 204–206 have
    no rows 1–3. They are glazed benches under a dark fascia, not shells on the touchline;
  - Gold rows 4–11;
  - the **glazed lounge** with a walkway rail and a white fascia. The map leaves a 9.5 m gap there,
    which blocks 303 and 307 fill with rows 12–22 on either side. Its roof is the VIP deck, seen in
    the 2019 balcony photo;
  - Premium rows 1–9;
  - the **glazed Premium boxes**, behind their balcony rows;
  - the **press desks** in front of every MEDIA row;
  - a white **TV gallery** with a window band, on four columns under the canopy.

  The levels' heights follow the seat rows. The façade lines, fascias, the dugouts' depth and the
  gallery's size are estimated from the photos.

## What is estimated, and what would make it exact

These values were read off the photos in `reference/` (Commons, CC-licensed). They look right
from every angle the photos cover, but none of them is measured. In order of visual impact:

1. **Row heights / rake** (`profiles`). Nothing published. Current values: front strip ≈17°,
   main tiers 28–30°, east upper tier ≈34°, highest tread 31 m.
   *Would fix it:* a section drawing through each stand, from the architect (Mansfeld-Kehat),
   the municipality building-permit file (תיק בניין) or a structural-engineering article. Even
   one dimensioned section per stand would do.
2. **Floodlight arches and corner pylons** (`structures.arches`, `pylons`). Positions come from
   the panorama and plan views. Heights (pylons 27 m, arch crown 38 m) and the truss depth
   (8 m) are judgement.
   *Would fix it:* an elevation drawing, or a published height for the arches or pylons. A
   drone photo taken square-on from the side would also work.
3. **West canopy** over the VIP and press area: currently 54 × 38 m at 27.5–29.5 m.
   *Would fix it:* a photo from directly below, or a drawing.
4. **Envelope heights** (soffit 9.5 m, girdle 15–18 m, crown 19–29 m, colonnade spacing 8.5 m).
   *Would fix it:* an exterior elevation, or a dimensioned street-level photo with a known
   reference such as a door or a person.
5. **Seat colours.** The palette is sampled from photos: violet #4e3f97, ivory #e4dccd,
   graphite #3c3c46, silver #9a99a0. The *layout* is a seeded random "pixel" mix that gets
   lighter toward the top, which matches the photos statistically but not seat by seat.
   *Would fix it:* a high-resolution, straight-on photo of each stand while empty. The
   colour of every seat can then be read off and stored per seat. This matters for tifo
   work, because the seat colour is the background of every card display.
6. **Screens.** Two LED screens, about 12 × 6.75 m. They show the match being viewed in the screens'
   pre-match layout, measured in 18 frames of the Haifa video (t0017–t0034): a red field with faint
   bands and thin white strokes, the score in tall narrow white digits with the home side on the
   right, the crests between them, the clock under the crests and a sponsor line along the bottom.
   The crests are white badges with the clubs' initials, and the sponsor line has generic words.
   With no match selected they show **יאללה הפועל!** in heavy white letters on red, as in the owner's
   photo of a home match at the line-up. The **north** screen's position is
   *measured*: face centre (80.5, 19.4, −44.6), from rays through its corners in a solved video
   frame (tifo 2025-26-r01-baim-litrof, t0182). The south screen is placed by symmetry.
   At a **Maccabi Tel Aviv home match** (`match.home` Maccabi Tel Aviv) the screens use a blue theme
   instead: a dark blue field (about #0f3fa8, with a darker panel edge), white digits and badges, the same
   layout as above. **The blue theme is an estimate from one small, low-resolution aerial photo** of the
   south screen at a Maccabi home game (the owner's): its hues, the darker edge and the two round crests
   are read from it, but the finer detail (a ring round each 0, a dash between the scores, small text
   above them) is too small to read and is not reproduced, and the red screen's white strokes are left
   out. Every other home club, and no match, keeps the red screen.
   *Would fix it:* a solved frame that shows the south end; the screen size from the manufacturer or the club; a sharper photo of the screen at a Maccabi home game.
7. **Fan zones** (`fanZones`). Ultras Hapoel at Gate 5 (blocks 216, 316–318). Maccabi Fanatics
   at Gate 11 (236, 336–339). Family zone in 419–422.
   *Would fix it:* confirmation from someone who stands there, or from the clubs' season-ticket maps.

### Measured problem: Gate 4–5 is too high at the back

In the solved video frame, the model's top rows of Gate 4–5 land 1.3 m (west end) to 3.3 m (east
end) above the real crowd line, and at the front the vomitory plates are 0.5–1.3 m lower than the
model's. The ad boards across the whole frame line up with no tilt, so the camera is right. The
stand's height (`profiles.stands.north`) or its depth (the drawn row spacing) is off, and one view
can't separate the two. *Would fix it:* a second solved view. Shot 2 of the same video (high, west
side) is the next step; see `docs/TIFO_ANALYSIS.md`. A full-resolution copy of the Gate 7–8 photo
in `tifos/2025-26-r01-baim-litrof/media/photos/` would help too.

### Open question: block 216 rows 6–9

The map draws 100 seats (entrance 45, rows 6–9) squeezed into the 1.8 m between the front
strip and block 316's row 7. That is four rows at 0.3 m, which is physically impossible. They are
kept where drawn, on low steps. *Would fix it:* anyone who has stood in Gate 5 can say what is
actually there, whether a deeper front section, a standing area, or something else.

## Reference material

- Gate 4–5 hand flags: [red shield, roundel and portrait identifications](reference/gate45-flags/red-flags.md), [devil, circled A and checkerboard identifications](reference/gate45-flags/ultras-flags.md), and [plain red cloth from the 2019 home photograph](../../asset-sources/gate-five-plain-red/recipe.json). These support the designs, not fixed bearer positions. The [fence and capo mounts](reference/gate45-rail/matchday-anchors.md) are separate stadium fixtures.
- `reference/vivenu/` — raw seat map. Re-fetch with
  `node scripts/fetch-vivenu-seatmap.mjs 6a1fcae68a44aa41bad134c1 stadiums/bloomfield/reference/vivenu`.
- `reference/osm_bloomfield.json` — the Overpass extract.
- `reference/*.jpg` — 83 Commons photos, listed with author and licence in `_meta.json`.
  Re-download with
  `python3 scripts/fetch-commons-photos.py stadiums/bloomfield/reference 1920 stadiums/bloomfield/reference/commons-titles.txt`.
  Two of them show the **old** stadium and are flagged in `_meta.json`: `Bloomfield_Stadium_Outside.jpg`
  (2008) and the 2013 aerial.
- `reference/leaan/` — the ticketing page as captured. It is git-ignored because it contains
  the site's own scripts.
