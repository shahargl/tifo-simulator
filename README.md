# Tifo Simulator

A 3D stadium simulator, built as the base for planning and previewing tifos (choreographed card
and flag displays). It starts with **Bloomfield Stadium, Tel Aviv**. All 29,820 sellable seats
are placed from the official seat map, each carrying its real block, entrance, row and number.

**Live at [tifo.shahar.blog](https://tifo.shahar.blog)**: try [Ultras Hapoel and sons](https://tifo.shahar.blog/s/bloomfield/tifos/2026-27-r01-vs-beitar__devil?light=night). On a phone, turn it sideways.

Choose **Teddy Stadium** in the stadium picker (on phones: **View → Switch to Teddy Stadium**). [Play the December 14 Beitar–Hapoel display](http://127.0.0.1:5173/s/teddy/tifos/2026-27-teddy-hapoel-away?light=night&play=1) from white bucket hats to red two-stick flags. [Venue sources and seat-map checks](stadiums/teddy/README.md) · [Display references and estimates](tifos/2026-27-teddy-hapoel-away/README.md).

![Aerial](docs/img/aerial-day.png)

| | |
|---|---|
| ![Hapoel end, golden hour](docs/img/north-golden.png) | ![Night match](docs/img/tv-night.png) |

## Run

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

**Graphics** (on phones: **Display**) offers Auto, Performance, High and Ultra. Auto keeps
the full crowd while reducing work on shadows, distant chairs and ambient shading. Performance
also limits resolution and paces stationary crowd animation at about 30 fps; playback and camera
movement remain uncapped. Ultra keeps the original lighting and sampling budgets. Changing the
setting reloads the current view. `?quality=performance` overrides the saved setting for a link.

[Run the engine checks and compare production renders](docs/ENGINE_CHECKS.md) before changing
the renderer, crowd, cameras or replays.

Things to try in the app:
- Choose **Tifo → None** with the **Hapoel home match** crowd for the [ordinary Gate 5 flags](http://127.0.0.1:5173/s/bloomfield/views/gate45-base?crowd=hapoel-home). Select a flag under None to inspect its artwork and source photograph. Historical tifos use their own props; the fixed fence banners stay in every display.
- Open [Gate 5 · Drummers](http://127.0.0.1:5173/s/bloomfield/views/drumline?crowd=hapoel-home) to see the percussionists at crowd level toward entrance 44, and the mix of bare torsos and shirts around the capo platform. Both are part of the home crowd, not just this camera.
- Open the [Gate 4–5 matchday fence](http://127.0.0.1:5173/s/bloomfield/views/gate45-base). Facing the stand, the long ULTRAS HAPOEL cloth, 100% ANTI MACCABI, אוסישקין and ילדי השטן hang behind the advertising. They are part of the stadium even without a tifo. The [capo platform between 44 and 45](http://127.0.0.1:5173/s/bloomfield/views/capo) carries a separate pair. [Sources and placement](stadiums/bloomfield/README.md).
- Open **Asset library** to compare the [first Ultras Hapoel shirt](http://127.0.0.1:5173/?asset=uh-against-the-scum-red) with its source photo. [Import another shirt, scarf, hat, flag or banner offline](docs/ASSET_LIBRARY.md).
- Click any seat to see its block, row, seat, entrance and gate.
- Use the camera presets and the day / golden-hour / night lighting.
- The [Gate 4–5 streamers](http://127.0.0.1:5173/s/bloomfield/tifos/gate-4-5-streamers) reconstruction is out of the menu while it's reworked. Its link still opens it.
- Colour the seats by their real colours, by gate, by tier, or by fan zone.

The dial in the top right corner shows where you face (its red needle points to Gate 4–5, the north stand; click it to turn back to the view's own direction) and zooms the lens: − and + step (hold to keep going), the percentage is the magnification against the view you picked, and clicking it goes back to that view's framing.

**Copy view link** saves the stadium, tifo, camera (including manual orbit, pan and zoom), light, seat colours, crowd and animation time. Select **Hide controls in link** for a screenshot-style view. [Baim Litrof at night](http://127.0.0.1:5173/s/bloomfield/tifos/2025-26-r01-baim-litrof?light=night) opens from its solved video camera. A local comparison photo is never included.

The address bar follows changes without adding a history entry for each click. Old query links (e.g. `?cam=tv&light=night&mode=gate&ui=0`) still work. Links use the origin where the app is running: use its hosted address to share across machines, not `127.0.0.1`. When hosting `dist`, serve `/s/*` from `/index.html` (Vite already does this; a `_redirects` rule is included for compatible static hosts).

| command | what it does |
|---|---|
| `npm run spec:check` | Checks each stadium spec for consistency and prints what is still estimated |
| `npm run shot -- <dir> aerial:day tv:night:gate …` | Renders views headlessly (needs the dev server and Chrome) |
| `npm run build` | Builds the static site into `dist/`, including the stadium data the app loads |

## How it's organised

- [`roadmap/`](roadmap/ROADMAP.md) — **what gets built next**, in three parallel tracks: more
  stadiums and tifos, performance and looks, and the tifo builder.

- [`docs/STADIUM_SPEC.md`](docs/STADIUM_SPEC.md) — the per-stadium spec: pitch frame,
  provenance rules, and how to add a stadium.
- [`.claude/skills/add-a-stadium/`](.claude/skills/add-a-stadium/SKILL.md) — adding a second
  stadium, step by step: research, the seat map, OSM, heights, structures, and what is still
  Bloomfield-only. Claude Code loads it as a skill (ask it to "add a stadium").
- [`stadiums/bloomfield/`](stadiums/bloomfield/) — Bloomfield's spec, derived data, sources,
  and [its open questions](stadiums/bloomfield/README.md).
- [`stadiums/sammy-ofer/`](stadiums/sammy-ofer/) — Sammy Ofer Stadium, Haifa (30,920 seats),
  opened at `/s/sammy-ofer/views/aerial`, and [its open questions](stadiums/sammy-ofer/README.md).
- `src/geometry/seatplan.ts` — turns the seat plan and the spec into a flat seat store
  (positions, facing, ids).
- `src/render/` — pitch, stands (seats are one `InstancedMesh` with per-seat colour), facade
  shell, structures, and the stage (lighting, sky, post-processing).

## Crowd

Every seat can hold a person in a real Hapoel shirt (or another outfit), standing or sitting,
posed, moving, and carrying flags, cards or scarves. Who is there is data: crowd profiles in
`stadiums/<id>/crowds/`, the outfit registry in `src/crowd/outfits.ts`, and one `Fan` object per
seat. [`docs/CROWD.md`](docs/CROWD.md) explains how to change any of it.

[See supporter wear in the front row](http://127.0.0.1:5173/s/bloomfield/views/supporters?crowd=hapoel-home). **View → Front row · Supporter wear** looks into the regular home crowd. Eight photo-sourced shirts, including the 2021–22 home kit, the striped UH 99 and archive Gate Five shirts, mix with plain clothing. The [offline Hapoel reference bank](asset-sources/web/README.md) contains originals and attribution; the stadium loads a prebuilt shirt sheet and reusable, fitted body models. See the [build steps](docs/CROWD.md#how-it-draws-and-what-a-new-body-must-keep) when adding artwork.

The native crowd draws up to 80 nearby visible supporters across the six clothed MakeHuman bodies and the separate summer sculpt, including seated fans, flag holders and sheet carriers. Their poses and props share the stadium shader. More distant seats use cheaper bodies. [Inspect historical flag holders in block 313](http://127.0.0.1:5173/s/bloomfield/tifos/2025-26-r01-baim-litrof?cam=north&pose=70.4,11,-21.6,74.9,10.45,-25.9,40&t=7). `node scripts/check-shared-crowd.mjs` checks detailed bodies and flags against the historical seat map and captures that view.

The streamer reconstruction adds cloth and a small foreground cast to those same terraces; it doesn't replace the stadium, pitch, crowd renderer or lighting. The panoramic camera uses the measured lens from the [calibration](labs/fan-engine/calibration/README.md), positioned over the native tread rather than the lab's estimated photo-only rake. Switching cameras never selects a different tifo. `node scripts/check-native-supporters.mjs` checks this and captures the full-resolution frame.

## Tenants

A stadium can have more than one club. `stadium.json → tenants` lists them (Bloomfield: Hapoel, the default, and
Maccabi), and each gets its own view: [`/s/bloomfield/views/aerial`](http://127.0.0.1:5173/s/bloomfield/views/aerial)
is Hapoel's, [`?tenant=maccabi`](http://127.0.0.1:5173/s/bloomfield/views/aerial?tenant=maccabi) is Maccabi's. A view lists
only its tenant's tifos (`tenant` in `tifo.json`, absent = the default), its crowd profile (`crowds[].tenant`)
and its own club cloths, capo platform, drums, matchday flags and supporter archive, and its screen, loading
picture and default crowd are the club's. The stands, seats and pitch are shared. A link to a tifo without
`?tenant=` opens in that tifo's tenant, so older links still work. The panel has a switch between the clubs.
Items tagged for a tenant appear in no other view; untagged items are shared. The logic is in `src/tenant.ts`,
tested in `scripts/tenant.test.ts`. Today Maccabi has one tifo, *Stitched into memory*.

## Tifos

Each real tifo is a directory under [`tifos/`](tifos/), with its source photos and videos, the
analysis, and the design files the app re-simulates. Pick one in the panel's **Tifo** section, or
open `?tifo=2025-26-r01-baim-litrof&light=night&cam=video`. The second, `2026-27-r01-vs-beitar`, has two displays (phases): [Ultras Hapoel and sons](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-r01-vs-beitar__devil?light=night) and [Notorious since 1999](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-r01-vs-beitar__1999?light=night), with streamers, flares and smoke. The 1999 display is out of the menu until it's ready (`hidden` in tifo.json). Its link still opens it. The third, `2025-26-r03-vs-beitar`, is [the winged devil](http://127.0.0.1:5173/s/bloomfield/tifos/2025-26-r03-vs-beitar?light=night), a curtain over black, white and red hand flags. It plays: it opens on the curtain held up, and **Play**, beside its name, lets it down behind the front rail while the whole end lights flares and smoke (`show` in tifo.json). Add `&play=1` to a link and [it plays by itself](http://127.0.0.1:5173/s/bloomfield/tifos/2025-26-r03-vs-beitar?light=night&play=1) for whoever opens it. The fourth, `2026-27-r09-vs-maccabi-haifa`, is [three displays in a row](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-r09-vs-maccabi-haifa?light=night&cam=video): red flags and red smoke behind אדום, white flags and grey smoke behind לבן, then a stand full of flares behind יאללה בלאגן!. Play runs all three, or pick a part with the numbered buttons beside it. The fifth, `2025-26-tfarku-otam`, is [take them apart!](http://127.0.0.1:5173/s/bloomfield/tifos/2025-26-tfarku-otam?light=night&cam=video), seen from a drone: a sheet of two footballers over red and white flags, a flare under the sheet, volleys of fireworks over the stand, white flares along the front, then smoke bombs along the north end and in front of Gates 2 and 7 until the end of the bowl disappears. The sixth, `2026-27-maccabi-stitched-into-memory`, is Maccabi Tel Aviv's 120th-anniversary display in the south end, rebuilt from stills only: [the grandparents sewing the flag](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-maccabi-stitched-into-memory__sewing?light=night&cam=video) and [the pennant and photo cards over STITCHED INTO MEMORY](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-maccabi-stitched-into-memory__pennant?light=night), with the Maccabi home crowd and a blue screen. Its geometry is partly estimated (see its tifo.json). The seventh is [ACAB on Gate 5](http://127.0.0.1:5173/s/bloomfield/tifos/2026-27-gate5-acab-rebuild?cam=video&light=night&t=12): the other venue’s red-and-white display adapted to Gate 4–5 (blocks 311–318), with Hapoel’s crest and ULTRAS HAPOEL. The video-camera preset matches the marked simulator view. The flags follow traced red and white groups. The crown and aisles have supporter-held lights; the front rail has no line of lights. Interior flashes follow detected video frames for 0–16 seconds and are procedural after that. See the [replay notes](tifos/2026-27-gate5-acab-rebuild/replay-notes.md) for what was measured and how to verify it.

- [`docs/TIFO_SPEC.md`](docs/TIFO_SPEC.md): the directory layout and `tifo.json`.
- [`docs/TIFO_ANALYSIS.md`](docs/TIFO_ANALYSIS.md): rebuilding a tifo from video. It covers camera
  solving against the stadium model, homographies through a shot, measuring a banner's shape in
  two views, rectifying its artwork, and per-seat colour voting. It also covers what is still provisional.
- `tools/tifo/`: the Python tools (`frames.py`, `solve_camera.py`, `triangulate.py`,
  `joint_solve.py`, `extract_banner.py`, `patch_texture.py`, `sample_seats.py`, `flag_field.py`). `scripts/export-seats.ts`
  gives them the seats in 3D, `scripts/render-pose.mjs` overlays the model on a solved frame, and
  `scripts/shots.mjs` renders a list of views (including the solved video cameras) for checking.
- `scripts/zoom-test.mjs`: the camera navigation test. It drives drags, wheel, pinch and zoom keys
  from every preset and checks every frame. It fails if the camera enters structure, a stand view's
  camera moves at all, or a zoom does not reverse. The stand, TV and pitch views are *spectator*
  views (`src/render/scene.ts`, `setNavMode('interior')`). You stand in one place: drag looks around,
  and the wheel, pinch or +/− zoom the lens (18–90°). Aerial, Outside and Plan orbit freely.
