# Teddy Stadium · אצטדיון טדי · Jerusalem

The four-stand ground at Malha after completion of the south roof, with the public Leaan/vivenu seat map for **Beitar Jerusalem v Hapoel Tel Aviv, 14 December 2026**. Open `/s/teddy/views/aerial` or `/s/teddy/views/south`. The geometry is shared by Beitar Jerusalem and Hapoel Jerusalem; supporter allocations are not.

## What is verified

- [Beitar's stadium guide](https://www.beitarfc.co.il/אצטדיון-טדי/) gives **31,733 seats**, January 1992 inauguration and four named stands. The [municipal operator, Ariel](https://www.ariel-jer.org.il/teddy), quotes **31,700**; both describe the same venue. The 2013 south end completed the bowl and the [south roof was in place by June 2020](https://stadiumdb.com/news/2020/06/jerusalem_teddy_stadiums_impressive_new_illumination).
- **31,441 individual ticket-map entries**, not 31,733 generated spectators. The [14 December fixture](https://tickets.leaan.net/event/--rj1f4h) contains 34 outlined section records with 29 distinct printed block names. No seats have been added to force agreement with capacity. No assumption is made that every map entry was offered for purchase.
- [105 × 68 m playing field](https://he.wikipedia.org/wiki/אצטדיון_טדי). The surrounding [OSM pitch polygon](https://www.openstreetmap.org/way/36273995) measures **115.1 × 75.4 m**. The centre is **31.7511418, 35.1908372**; +X is **12.09°** toward north, +Z toward east. The 20-point [OSM perimeter](https://www.openstreetmap.org/way/990706290) and 125 context footprints, including the neighbouring Pais Arena, are transformed into the same metric frame. Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0.

## Stand and block identity

Here “block” means `sections[].name` (the printed section label); it is not the entrance (`seats.group`). Counts are ticket-map entries, not estimates of attendance.

- `north` / צפוני — **7,775**, approximately 8,000 published. Blocks `11,12` northwest, `13,14,15` behind the goal and `16,17` northeast. Section **11** has the raw gate field `6`; **13** has `8`. Both conflict with real western gate labels. Only the derived routing field is normalized to `11`/`13`; `sourceGate`, section name, entrance and original capture remain intact.
- `east` / מזרחי — **7,580**, approximately 7,500 published. Blocks `18,19,20,21` run north to south; the Beitar singing stand and also the home side for Hapoel Jerusalem.
- `south` / דרומי — **9,749**, approximately 9,200 [published](https://he.wikipedia.org/wiki/אצטדיון_טדי); Beitar's older guide rounds to 10,000. Blocks `22,23,2,3` run from the southeast around to the southwest; `23` has two polygons. One continuous tier, principally rows 1–43, unlike the tier breaks on the older three sides.
- `west` / מערבי — **6,337**, approximately 7,000 published. Blocks `5,6,7,8,9`, `GOLD`, `עיתונאים` (press), `BOX1`, `BOX3` through `BOX8`. There is **no BOX2** in this revision. Silver/regular categories sometimes use separate polygons with the same block number. The physical entrance range is not identical to the published gate range at transitions between stands.

The seat map is short of Beitar's published capacity by **292**. The rounded stand counts sum to 31,700, or 259 above the map. Do not silently redistribute the differences.

## Who was away, and where?

- **Beitar hosting Hapoel Tel Aviv, 14 December 2026:** [match reporting](https://www.one.co.il/Article/541712.html) places the visitors in the **southwest**. The map labels block `3` as `דרומי אורחת` (south, visiting team). Its 2,562 entries are not attendance. For the [January 2026 meeting](https://tickets.leaan.net/event/--yo0od5) the allocation was instead **north**.

  Block 3 turns from south to west in the ticket map. `src/geometry/teddy-corner.ts` models a tangent and a quarter turn shared by the seat fit, steps, openings, railings and signage. All 43 rows follow the south rake (1.45–19.09 m, 0.744 m tread depth); the outside rows have longer runs, not a clipped back corner. The model preserves the original polygon in `sourceSections` and all 2,562 entries in source order. Block 3 **positions and row/seat numbers are estimates**, not directions to a ticket. The tunnel setbacks, mesh panels, dark return, landings, cover dimensions and widths of the joins to the neighbouring stands are inferred from the two December phone pans and the map, not a survey.
- **Hapoel Jerusalem hosting Hapoel Tel Aviv, 24 October 2026:** [the visitors' official sale](https://tickets.leaan.net/event/--cbxrhu) specified **unnumbered north**. There is no evidence there for a particular north block.
- The Jerusalem derby is different again: a [Beitar-hosted December 2021 derby](https://www.beitarfc.co.il/news/pre_game_2412/) assigned the visitors south. For the [Hapoel-hosted April 2026 derby](https://www.one.co.il/Article/519236.html), Hapoel kept the east and the other stands were allocated to visiting Beitar supporters. These examples are not venue-wide rules.

## Calibration and limits

1. The source [background artwork](https://s3.eu-central-1.amazonaws.com/yt-s3/4dbb0c96-850f-4355-966c-8504f195466b.jpg) is 1,600 × 1,600 px at 10 map units/px. Pixel scans through the white lines on grass give goals at x=475.5 and 1124, touchlines at y=554 and 993. North is image-left, east is image-top. The independent scales are 0.16191 and 0.15490 m/px (**4.53% aspect difference**): this is a schematic drawing, not a survey.
2. Seat coordinates compose both the **row and group rotations**. Before conversion to metres these matched all 31,441 centres in vivenu's rendered SVG (maximum error < 1e−8 map units). Rectangular blocks encode a single width/height pair; polygonal blocks encode vertices. Both are decoded. Printed chair labels, including accessible A/B row labels, are retained.
3. Naive pitch-only scaling sends some back rows/boxes beyond the real facade. The builder fixes the grass rectangle and uses one common scale **0.90039** on coordinate depth beyond its edges. This is the largest scale fitting **every** chair at least 1 m inside every OSM perimeter edge before cm-rounding. The 1 m clearance and conversion from a diagram to metres are **estimates**. Final median pitch between consecutive numbered neighbouring seats is ~0.43 m. No seat lies on the grass, and every seat faces into the bowl.
4. The source has **37 repeated block-row-seat strings at distinct positions** (blocks `20`: 5; `21`: 31; `13`: 1; block `3` was 8 before its re-lay). Do not use the short string as a unique physical key in these cases. `ambiguousTicketLabels` gives each affected native index and unique vivenu ID. The native index preserves every entry in source order. The runtime fits one terrace plane per section: a single plane through both tiers or a 90° bend would bury front rows. Therefore `sourceSections` retains **34 official outlines** and `sections` holds **72 render surfaces**, each retaining its official block name and `sourceSection` index. These are not 72 ticket blocks. Select by matching block **names**, not the first matching surface.
5. Real tier boundaries come from the row sequences; **riser heights, deck elevations and seat dimensions are estimates**. Accessible A/B rows borrow nearby numeric heights (one grouped spec-check warning). The north's fixed and other stands' folding blue seats use the same chair mesh. See [2022–23 photographs](https://stadiumdb.com/stadiums/isr/teddy_kollek_stadium) for the colour and roof.
6. Four-sided coverage, blue seating, the deep continuous south stand and the real outline distinguish Teddy from Bloomfield. **Roof panel extents, heights, frame members, shadows, screens, benches and facade elevations are illustrative**; rectangular canopy segments approximate curved end corners. Photovoltaic panels, detailed steelwork, exterior lighting and the exact VIP arrangement are not reconstructed. Construction sections or a registered aerial survey would improve this most.

## Reproduce

From the repo root, after installing dependencies:

```sh
node stadiums/teddy/build.mjs       # offline; pinned source files below
npm run spec:check -- teddy
npx tsx stadiums/teddy/verify.ts   # every seat against source, grass, OSM and rendered terrace slabs
```

`reference/event_map.json.gz` is the compressed public map (not an HTML capture, availability feed or customer data); `reference/osm_teddy.json` is filtered public OSM way geometry. `build.mjs` regenerates `derived/osm-frame.json`, `derived/seatplan.json` (runtime), and `derived/seats3d.json` (offline analysis). `stadium.json` is authored data, not generated.

If investigating a newer revision, `node stadiums/teddy/capture.mjs` refreshes the evidence. It uses [public event 6acb4288cc502c67bb4fca48](https://vivenu.com/api/public/events/6acb4288cc502c67bb4fca48), seat-map ID `661e3f0ba1c89cf35da22622`, revision `67ff8c1c4918248e2bcce78d`, and the [OSM bbox API](https://api.openstreetmap.org/api/0.6/map.json?bbox=35.186,31.7475,35.195,31.755). A saved bbox JSON can be passed as the script's first argument. Recheck section/gate conflicts, seat count, calibration, physical extent and provenance if the map or outline changes.
