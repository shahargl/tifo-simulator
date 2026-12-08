# Sammy Ofer Stadium (אצטדיון סמי עופר), Haifa

The stadium as built in 2014 (KSS with Mansfeld-Kehat), with the seat plan as sold by Hapoel
Haifa for the 2026/27 season. Home of Maccabi Haifa and Hapoel Haifa, and of selected Israel
national-team matches.

Run `npm run spec:check -- sammy-ofer` for the live version of everything below.

## What is exact

| | value | source |
|---|---|---|
| Seats | **30,920** individual seats in 125 blocks (published capacity 30,955) | Official seat map: vivenu, sold via tickets.leaan.net |
| Seat identity | block, entrance, row and seat number for every seat, as printed on tickets | same |
| Seat plan positions | each seat's plan position, calibrated on the pitch lines. The map is drawn to scale: rows are 0.80 m deep in the lower tiers and ≈0.89 m in the upper | same + `seatPlan.calibration` |
| Pitch | 105 × 68 m, grass 110.8 × 72.3 m, long axis due north (bearing 359.95°) | he.wikipedia, OSM |
| Gates | which entrances serve which blocks | en/he.wikipedia, the Israel Football League |
| Catwalk | ≈200 floodlights on a ≈400 m catwalk under the roof | he.wikipedia |
| Screens | two, ≈72 m² each, in the south-east and north-west corners | he.wikipedia, Mansfeld-Kehat |
| Surroundings | 64 nearby buildings | OSM |

Stands are named as the clubs name them (`stands` in the spec):

| Side | Name | |
|---|---|---|
| North (+X) | **Avi Ran stand** (יציע אבי רן) | Behind the goal: Maccabi Haifa's active-support end, Green Apes in the lower tier |
| East (+Z) | **East stand** | Across the field, lower and upper tiers; family blocks at both ends |
| South | **South stand** | Behind the goal; away fans in the south-west corner (gate K) |
| West | **Main stand** | Six floors: Silver (3xx), press, Gold and Diamond (4xx), 36 sky boxes (5xx), TV gantry |

The four sides add up as published: the main stand has 5,350 seats in the plan (5,000 published)
and the other three 25,570 (25,800 published).

How the gates reconcile. No seat counts are published per gate, so there is no Δ column:

| Gate (published) | Blocks (published) | Plan gates | Seats in plan |
|---|---|---|---|
| A/B · Silver | 301–305, 307, 309–312 | A, B | 3,193 |
| A/B · Press | 306, 308 | תקשורת | 184 |
| VIP · Gold, Diamond, sky boxes | 401–410, 501–536 | VIP | 1,793 |
| C/D · North | 101–109, 201–212 | D | 7,992 |
| E/G · Families | 110–113, 119–122, 213–217, 223–227 | E, G | 5,031 |
| F · East | 114–118, 218–222 | F | 3,673 |
| H/J · South | 123–128, 228–234 | H, J | 5,288 |
| K · Away | 129–132, 235–240 | K | 3,574 |

The seat plan's own gate labels don't follow the published blocks exactly. Plan gate G, for
example, also sells 116–118, which are published as East. The table maps each published gate to the plan gates
that serve the same entrances.

Seat-map quirks the build handles:

- **Block 222** is sold with no gate. It sits in the east upper tier between F and G, so
  `seatPlan.standOfSection` puts it in the east stand.
- **Block 312** is sold through gate K (the away gate) but sits at the north end of the main
  stand. It is published as Silver. `standOfSection` keeps it in the west stand.
- **No gate C** in the plan: the north stand is sold through D only.
- **305 and 307 don't exist.** The centre of the main stand's lower tier has no seats in rows
  1–10 (the tunnel and dugout area), and press blocks 306/308 start at row 11.
- The press blocks name two rows **"דשא"** and **"רדיו"**. They have no number, so they take
  their neighbours' heights.
- Some sky boxes are sold as pairs: `507-506`, `518-517`, `519-520`, `531-530`.
- **601** is the president's box (נשיא), in the 4xx tier on the halfway line.

## What is estimated, and what would make it exact

These values were read off the photos in `reference/` (Commons, CC-licensed), satellite imagery
and terrain heights. Only the roof heights inside and the east wall sign were measured, in one
photo whose camera was solved from the pitch markings. In order of visual impact:

1. **The roof** (`envelope.roof`). The whole building is one gold aluminium-shingle shell that
   comes down to a glazed podium, so it is drawn by its own renderer (`src/render/roof.ts`).
   The opening (≈121 × 83 m) and the ≈11 m translucent inner band were measured off satellite
   imagery. The heights inside were measured in SammyOfer21, a photo from the west upper tier
   whose camera was solved from the pitch markings (2.2 px RMS). On the north, east and south
   the inner edge is level at ≈29 m above the pitch. The translucent band rises from it to the
   lamp girder at ≈32 m (a lattice ≈2.4 m deep). Behind it the grey underside is nearly level:
   it falls only ≈3 m to the rear wall, ≈5.5 m above the east's last row. On the west, the rear
   wall is the main building's front (`roof.rearWall`), ≈11 m tall: a glazed floor under the
   roof, a light panel band and the glazed box floor. Only the west arches: the edge reaches ≈37 m mid-west,
   read off SammyOferSTD with its perspective allowed for. The published highest points
   (≈53 m west, ≈46 m east above sea level) then put the pitch ≈13.5 m above sea level, so the
   crests are ≈39.5 m and ≈32.5 m. Radial trusses ≈16 m apart deepen toward the rear wall, and
   two ring trusses tie them into the grid seen in SammyOfer19. Outside, the shell bulges out and curls under itself
   (`roof.belly`) to a soffit ≈15 m above the plaza (≈11.5 m on the west). The glazed concourse
   stands ≈5.5 m back under it, and 31 V-shaped columns (the count is from he.wikipedia) carry
   the shell. The columns are spaced evenly here. The shingles are a diamond lattice of
   ≈2.4 × 1 m tiles. The fork angle, the soffit height and the tile size are read off photos.
   *Would fix it:* a section drawing through the roof (KSS or Mansfeld-Kehat), or the
   municipality's building-permit file.
2. **The deck and stairs** (`envelope.plinth`). The stadium stands on a deck ≈8.5 m above the
   plaza. That height comes from its shadow widths on satellite imagery (≈10 m north, ≈5 m
   west) and from SRTM, where the ground rises to meet the deck on the east (drawn as a grass
   bank). The deck outline, the two grand stairs (north-west, 5 flights, and south-west), the
   west shopfronts and the north-west pavilion were traced off satellite imagery and photos. Flight
   counts and lane widths are estimates. *Would fix it:* a site plan with levels.
3. **Name, windows and night lighting** (`roof.signs`, `roof.wallSigns`, `roof.ribbons`, `roof.lighting`). The name
   in Hebrew and English sits over the north-west stair as in the photos, and a window strip runs
   along the west shell. Inside, it is on a navy panel on the east rear wall (measured in
   SammyOfer21) and in dark letters on the west building's panel band (centred by symmetry).
   At night the facade is uplit gold, the roof top stays dark, the translucent band glows white
   over the ring of lamps, and the underside stays grey with the trusses picked out. That matches
   the night aerial (107.5 FM), the club's photos and most match photos; a few show a green wash
   on the underside, which isn't modelled. Letter sizes and light colours are estimates.
4. **The outline** (`envelope.outline`). It was traced off satellite imagery on a 10 m grid and
   shifted 5 m along +X for parallax. The ring drawn on the seat map matches it within ≈3 m at
   the north, east and south. On the west it stops 25–30 m short, because the roof covers the
   main building too. At the south-west and north-west corners the sky-box rooms come within
   ≈3 m of the traced edge. The roof rises there to cover them (all seats are covered,
   per Mansfeld-Kehat), which suggests the trace is a little tight at those corners.
   *Would fix it:* a site plan, or an OSM building outline for the roof.
5. **Row heights / rake** (`profiles`). Row depths are measured on the seat map. The risers follow a
   sightline rake (C ≈ 6 cm, eye 1.2 m above the tread) that tops the lower tier out at 8.4 m.
   The tier wall between rows 24 and 25 (≈3 m, with the vomitories) is read off photos. The
   main stand's 4xx tier and 5xx balconies sit at 11.6 m and 21.5 m.
   *Would fix it:* a dimensioned section through one end stand and the main stand.
6. **Seat colours.** A seeded random mix of azure #2179dd, navy #1c4799 and sky #6da5d3 with
   about 2% white, sampled from photos. It matches statistically but not seat by seat.
   *Would fix it:* a high-resolution, straight-on photo of each stand while empty.
7. **Screens.** They hang from the roof in the SE and NW corners at about 21 m. The size
   (12 × 6 m) follows the published ≈72 m². *Would fix it:* a solved video frame that shows a
   corner.
8. **Dugouts** on the west touchline, ±11 m from halfway, placed from photos.
9. **Vomitories.** The seat map draws its lower-tier gangways as narrow aisles, so the detector
   finds only 2 of them. The tier wall is there; most portal frames are not.

### Fans: Maccabi Haifa only

The model supports Maccabi Haifa's fans only. Hapoel Haifa and away fans are deliberately not
modelled: the guest stand (gate K) fills with Maccabi fans like any other block.

- **Green Apes**: lower Avi Ran stand, blocks 101–109. The club designates it its active-support
  stand: standing and flags all match.
- **Maccabi families**: south upper tier, blocks 228–234, unreserved, from 2026/27.
- **Crowd** `crowds/maccabi-home.json` (`?crowd=maccabi-home`): a full house in green. The Green
  Apes all stand and move, the families' stand and the rest mostly sit, and the west building's
  clubs, boxes and press are seated in fewer shirts. It wears the `maccabi-haifa-home` and
  `green-tee` outfits from `CLUB_OUTFITS` in `src/crowd/outfits.ts`, which are drawn shirts, not
  photographed kits. The shares are first estimates.

## Reference material

- `reference/vivenu/` — raw seat map (git-ignored: it is the ticketing site's own capture).
  Re-fetch with
  `node scripts/fetch-vivenu-seatmap.mjs 6adf2f6fa2db0c6696aaedfd stadiums/sammy-ofer/reference/vivenu`.
- `reference/osm_sammy-ofer.json` — the OSM extract, © OpenStreetMap contributors, ODbL. The
  Overpass servers were unavailable, so it is fetched from the main OSM API with
  `node scripts/fetch-osm.mjs stadiums/sammy-ofer 32.7830422 34.9652811`, then turned into
  the pitch frame with `node scripts/osm-to-frame.mjs stadiums/sammy-ofer 744310762 1162457988 0`.
  The OSM stadium way (1162457988) is the whole site, so it only feeds `derived/osm-frame.json`;
  the facade outline in the spec comes from the satellite trace.
- `reference/*.jpg` — 55 Commons photos, listed with author and licence in `_meta.json`.
  Re-download with
  `python3 scripts/fetch-commons-photos.py stadiums/sammy-ofer/reference 1920 stadiums/sammy-ofer/reference/commons-titles.txt`.
  `Sammy_Ofer_Stadium17_April2013.JPG` downloads corrupt, and the April and June 2013 photos
  show the stadium under construction.
