# Five Bloomfield tifo recipes

The Winged Devil lowers one painted curtain; Baim Litrof pairs a figure with a separate, two-piece slogan. They look similar from across the pitch but need different simulator parts. This catalogue identifies those parts in all five tracked `tifo.json` manifests on published `main` (`4965f2c`): **5 + 9 + 14 + 9 + 14 = 51 elements**. IDs are local to each manifest. A phase, chapter, alternative mesh or camera does not add an element.

## What the first builder version supports

| Task | First-version scope |
|---|---|
| Learn from a replay | Inspect five recipe lists, including both phases of the 2026/27 Beitar match. A listed part is not necessarily rendered, let alone editable. |
| Edit an existing curtain move | Change the start and end of an existing `moveTo` in a draft. The Winged Devil's **35–44 s** descent is the example; both meshes and the artwork already exist. |
| Make an original design | Assign flag or card colours to real stadium seats and keep the maker's own design as a local draft. The five historical manifests contain flags but no `cards` elements. The originals remain historical records. |
| Prepare a matchday output | Seat assignments and quantities for **flags and cards only**, from the maker's design. Historical visual effects, banners, drapes and streamers are not matchday outputs. |

Everything else below describes a historical replay or its source, not a builder control. In particular there is no promise of new curtain geometry, a general show editor, editable effect parameters or online publishing.

**Try it in the simulator:** [remix the Winged Devil at 40 s](http://127.0.0.1:5173/s/bloomfield/build/2025-26-r03-vs-beitar?light=night&t=40) or [paint an original display](http://127.0.0.1:5173/s/bloomfield/build).
The following captures are from the native app, not concept mockups:
[curtain timeline](img/native-builder-remix.jpg) · [painting block 315](img/native-builder-compose.jpg) · [Hebrew match-day sheet on a phone](img/native-builder-match-day.jpg).

## How to read the lists

- **Seat field** (`handFlags`, or `cards` for an original): a palette and a map from real seat to colour. Historical maps reconstruct a colour *field* from footage; a colour assigned behind an obstruction may be inferred from its neighbours. A covered seat, an unpainted seat and a person holding a sheet edge are different things. Counts in legacy maps are ticket-label entries, not verified people; some printed labels collide.
- **Picture, front slogan, portal cloth, ribbons** (`dropBanner`, `frontBanner`, `drape`, `streamers`): the picture and front slogan use artwork on separate meshes when they really are separate cloths. The newer term *manuela* means a front slogan that accompanies the picture or flag field; it does **not** mean the hoisted curtain. The six relevant IDs are listed under their published `frontBanner` kind here. A slogan printed on the picture is part of that artwork. Portal cloths hang below entrance plates; ribbons run down the rake.
- **Virtual appearance only:** `pyro` is a patch of animated light, `smoke` a coloured cloud, `fireworks` an aerial animation. A cloud's `litBy` IDs name the light layers it uses in the image. `other` records an observation with no native rendering for that element. These are replay descriptions, not physical equipment, placement or operating instructions.
- **Time and evidence:** all times are seconds of the named source video. For cloth and seat maps `from` is inclusive, `to` exclusive. Effect times are visual cues, not necessarily hard cuts. A chapter can crossfade the *picture* even though its elements change at the boundary. A phase selects a subset of IDs, not a chapter on a running clock. **M** = manifest status `measured` from evidence, **O** = `observed`, **E** = `estimated`. A measured outline need not have measured depth; observed smoke need not have measured motion. None of the 51 entries claims the organisers' original design file.

## 1. Baim Litrof · Coming to devour! (5)

[Manifest](../tifos/2025-26-r01-baim-litrof/tifo.json) · [replay](https://tifo.shahar.blog/s/bloomfield/tifos/2025-26-r01-baim-litrof?light=night). Gate 4–5 against Ironi Kiryat Shmona. The [video](https://www.youtube.com/watch?v=8vND3kSn0Wk) spans 75–306 s for this display: lift begins at 78, figure fully up at 102, flags visible at 106, slogan in place by 115. **No `show` or `moveTo`:** the replay opens fully deployed; the recorded lift is not an editable motion cue.

| Element ID | Native part · evidence | What makes the picture |
|---|---|---|
| `figure` | `dropBanner` · M | Long-haired cut-out at entrance 44, foot held by the front rows of blocks 315–316. The two-view [mesh](../tifos/2025-26-r01-baim-litrof/design/figure.mesh.json) measures 33.7 × 21.0 m and stands nearly vertical. The older 39.5 × 45.3 m manifest fit assumed cloth along the rake. |
| `flags` | `handFlags` · M | Waved red and white hand flags (about 0.75 × 0.5 m); red concentrated low, white high, mixed areas between. Two camera views were pooled and dithered into [the seat map](../tifos/2025-26-r01-baim-litrof/design/seats.json); `covered.figure` excludes the cut-out. |
| `portal-drapes` | `drape` · O | Red rectangles about 3 × 1.2 m below plates 43–47. Four are visible; 44 is inferred behind the figure. |
| `banner-baim` | `frontBanner` · O | באים, the eastern piece of the manuela, 45–46; dark ground, red outline, crest. |
| `banner-litrof` | `frontBanner` · O | לטרוף!, the western piece, 42–43; the two cloths read באים לטרוף! across `figure`. Neither moves with it. |

The published figure mesh has no rope lines. The original video analysis did not establish its upper support; later two-photo work distinguishes a cable with supporting lines from the early roof-rope description. That later evidence is not an extra published element. The two front pieces have tracked artwork and meshes even though their manifest entries omit the paths: the replay loads them by ID.

## 2. The Winged Devil · 2025/26 Beitar (9)

[Manifest](../tifos/2025-26-r03-vs-beitar/tifo.json) · [play the reveal](https://tifo.shahar.blog/s/bloomfield/tifos/2025-26-r03-vs-beitar?light=night&play=1) · [source video](https://www.youtube.com/watch?v=leLL1AJTOU8). **Rest 12 s → Play 30–58 s.** The curtain is up at rest. The visible descent lasts **35–44 s (9 seconds)**, not the whole playback interval. Before 35 the raised mesh holds; after 44 only the upper outline shows above the rail.

| Element ID | Native part · evidence | What makes the picture |
|---|---|---|
| `devil` | `dropBanner` · M | Between entrances 43–46. One 36.5 × 17.4 m cut-out carries both the wings and the “Ultras Hapoel” lettering at its foot. **No separate manuela.** `moveTo.from=35`, `moveTo.to=44` links the [raised mesh](../tifos/2025-26-r03-vs-beitar/design/devil.mesh.json) to the [lowered mesh](../tifos/2025-26-r03-vs-beitar/design/devil-lowered.mesh.json). |
| `flags` | `handFlags` · M | Black high, white through the middle, red low; waved on uncovered seats. The [map](../tifos/2025-26-r03-vs-beitar/design/seats.json) uses `covered.devil-lowered`, not the whole raised silhouette. Lowering the curtain reveals flags whose colours were pooled from either side. |
| `flares-behind` | `pyro` · O | Early red glow around the sheet. |
| `smoke-behind` | `smoke` · O | Haze rising above its edge; `litBy` → `flares-behind`. Both early layers have a 17 s source cue, already due when Play starts at 30. |
| `flares-front` | `pyro` · O | From 35 s: lower band of red light as the descent begins. |
| `flares-middle` | `pyro` · O | From 36 s: middle band joins the image. |
| `flares-upper` | `pyro` · O | From 38 s: upper band completes the spread of colour. |
| `smoke-red` | `smoke` · O | From 35 s: red-lit cloud across the end; `litBy` → `flares-front`, `flares-middle`, `flares-upper`. |
| `smoke-white` | `smoke` · O | From 36 s: separate white drift at the edge, with no `litBy` link. |

**What the cue edit changes:** the two endpoints on the show clock, not the sheet or the flag assignments. The renderer eases between the same 8,799 vertices and gathers the lettering behind the target's 1.4 m rail clip. The uneven lowered shape was estimated from the closer, unsolved camera; the timing comes from watching the descent. The footage does not establish a rope layout.

## 3. Tfarku Otam · Take them apart! (14)

[Manifest](../tifos/2025-26-tfarku-otam/tifo.json) · [replay](https://tifo.shahar.blog/s/bloomfield/tifos/2025-26-tfarku-otam?light=night). The owner identifies the Tel Aviv derby against Maccabi Tel Aviv; no exact match date is set. Rest at 4 s; Play covers only **0–27.7 s** of the [drone compilation](https://www.youtube.com/watch?v=7xrRFZNhBSo), across its cuts; the rest shows other matches. A [phone view](https://www.youtube.com/watch?v=C0AbEZ4okAc) supplies another camera solve; the [news edit](https://www.youtube.com/watch?v=L2vDlu7S2qE) is reference only.

| Element ID | Native part · evidence | What makes the picture |
|---|---|---|
| `figures` | `dropBanner` · M | Two footballers and תפרקו אותם! on **one sheet**, across 43–46. The [mesh](../tifos/2025-26-tfarku-otam/design/figures.mesh.json) is 40.4 × 34.7 m along the surface. The outline is traced; the sheet over the rake and up the back wall is a model, not a triangulated rope layout. No `moveTo`. |
| `flags` | `handFlags` · M | About three quarters red, more white towards the east. The [map](../tifos/2025-26-tfarku-otam/design/seats.json) excludes seats under `figures` (`coverUnder`); the floodlit, obscured patch borrows the surrounding mix. |
| `flare-rip` | `pyro` · M | From 2.4 s: red glow at the tear in the painted shirt. The renderer draws it just above the sheet because cloth does not transmit this light; the artwork was patched from earlier frames. |
| `flare-pitch` | `pyro` · M | From 3.4 s: a small red highlight separate from the figure. |
| `smoke-pitch` | `smoke` · M | From 3.4 s: local white cloud; `litBy` → `flare-pitch`. |
| `smoke-haze` | `smoke` · O | From 2.6 s: blue-white haze in the floodlights, associated visually with the aerial display; no `litBy` link. |
| `flares-white` | `pyro` · O | From 10.5 s: a band of white highlights as the image brightens. |
| `flares-white-west` | `pyro` · O | From 12.9 s: a brighter white patch at the western edge. |
| `flare-pitch-west` | `pyro` · M | From 7.4 s: separate low white highlight in the picture. |
| `smoke-white` | `smoke` · O | From 10.5 s: white cloud sharing three light layers; `litBy` → `flares-white`, `flares-white-west`, `flare-pitch-west`. |
| `smoke-gate2` | `smoke` · O | From 15 s: deep red at the western edge of the wide view. |
| `smoke-north` | `smoke` · O | From 14 s: broad pink-white cloud that obscures the north end. |
| `smoke-pitch-red` | `smoke` · M | From 7.4 s: crimson fading to pink in the east-side view. The phone evidence replaces the older inferred Gate 7 cloud; synchronisation to the drone edit is approximate. No separate `smoke-gate7` element. |
| `fireworks` | `fireworks` · O | Rendered aerial streaks and twinkles, 24 animation events over 2.55–15 s in the video. Colours and moments are read from frames; the individual screen patterns use seeded variation. |

The north stand supplies the seat design; the wider scene also includes east and west visual layers. `render.smoke: "volume"` combines them in a lit volume. The drone solve describes the camera around 4 s, not its entire flight. Cloud shape and movement are visual estimates, even when a bright point in the frame could be measured.

## 4. Ultras Hapoel and sons / Notorious since 1999 · 2026/27 Beitar (9)

[Manifest](../tifos/2026-27-r01-vs-beitar/tifo.json) · [source video](https://www.youtube.com/watch?v=skSDTCFyBaU). **Two phases, not two manifests.** The cut to in-match footage is at 86 s; the outro starts at 167. Each phase has its own video pose. Neither has a `show`: the replay displays the chosen phase fully deployed, not the sequence implied by timestamps in the source.

### `devil` · surfaced pre-match phase (6)

[Open `__devil`](https://tifo.shahar.blog/s/bloomfield/tifos/2026-27-r01-vs-beitar__devil?light=night) · footage 0–86 s · pose `t0009.00`.

| Element ID | Native part · evidence | What makes the picture |
|---|---|---|
| `devil` | `dropBanner` · M | Devil, placard and open grill on one cut-out between 43–46. The face and lattice holes come from footage; the single frontal view does not measure tilt. The plumb sheet and held height are fitted. No animated lift. |
| `streamers` | `streamers` · E | Alternating red and white ribbons covering rows 7–34, entrances 42–47. Side footage shows the overhead ripple and hanging ends. Strip widths look about 1.3–2.2 m; the regular spacing and sequence are modelled, not a count of individual strips. |
| `grill-flares` | `pyro` · O | 9 s in the footage: glowing red seen through the openings. |
| `smoke-grill` | `smoke` · O | 9 s source cue: red-lit haze behind the grill; `litBy` → `grill-flares`. The grill cells are transparent holes, not red paint. |
| `front-flares` | `pyro` · O | 20 s source cue: red highlights on either side of the picture. |
| `smoke-white` | `smoke` · O | 13 s source cue: pale foreground cloud veiling the face; `litBy` → `grill-flares`, `front-flares`. |

### `1999` · hidden in-match phase (3)

[Open `__1999` directly](https://tifo.shahar.blog/s/bloomfield/tifos/2026-27-r01-vs-beitar__1999?light=night) · footage 86–167 s · pose `t0160.00`. `hidden: true` removes the menu entry, not its elements. The slogan is associated with this match's picture but the phase filter never displays the two together.

| Element ID | Native part · evidence | What makes the picture |
|---|---|---|
| `banner-1999` | `frontBanner` · M | The manuela הידועים לשמצה מאז 1999, held along the main-tier front from 43 to past 46. Some red glow was already in the frame used for its artwork. |
| `flares-1999` | `pyro` · O | Red line of light behind the slogan. |
| `smoke-red` | `smoke` · O | Dense red-lit cloud; `litBy` → `flares-1999`. |

There is **no seat map** in either phase. The pre-match colour field comes from wide ribbons, not individual flags. The goal fits the solved camera much better than the signage in the stand; a good pitch overlay is not independent proof of banner depth.

## 5. Red, white, yalla balagan! · 2026/27 Maccabi Haifa (14)

[Manifest](../tifos/2026-27-r09-vs-maccabi-haifa/tifo.json) · [replay](https://tifo.shahar.blog/s/bloomfield/tifos/2026-27-r09-vs-maccabi-haifa?light=night) · [source video](https://www.youtube.com/watch?v=t8VSZHUR5lA). **One show, three chapters**: red 0–15.1 s (`t0013.00`), white 15.1–29.65 s (`t0022.00`), balagan 29.65–66.4 s (`t0049.00`, wider). Rest and Play both start at 0. The latter two open under 0.9 s dissolves with the next picture already composed; these are not three separate menu phases.

| Element ID | Native part · evidence | Chapter and role |
|---|---|---|
| `banner-adom` | `frontBanner` · M | Red chapter: אדום in white on a red front slogan, between 43–46. |
| `flags-red` | `handFlags` · M | Red chapter: [red seat map](../tifos/2026-27-r09-vs-maccabi-haifa/design/seats-adom.json) around `banner-adom`. |
| `flare-adom` | `pyro` · M | Red chapter: a single red highlight from 7 s to the boundary. |
| `smoke-adom` | `smoke` · O | Red chapter: red haze already visible; `litBy` → `flare-adom`. |
| `banner-lavan` | `frontBanner` · M | White chapter: לבן in red on white, in the same part of the stand; the stylised letters are not “127”. |
| `flags-white` | `handFlags` · M | White chapter: [white seat map](../tifos/2026-27-r09-vs-maccabi-haifa/design/seats-lavan.json) around `banner-lavan`. Red seen between flags is clothing, not a second flag colour. |
| `smoke-lavan` | `smoke` · O | White chapter: grey columns; no linked light layer. |
| `banner-balagan` | `frontBanner` · M | Final chapter: יאללה בלאגן! in white on red. A third front slogan, **no third seat map**. |
| `flares-low` | `pyro` · M | Final chapter: low band of red highlights in the image. |
| `flares-mid` | `pyro` · M | Final chapter: the densest middle band. |
| `flares-high` | `pyro` · M | Final chapter: higher, sparser highlights. |
| `smoke-balagan` | `smoke` · O | Final chapter: red-lit cloud; `litBy` → `flares-low`, `flares-mid`, `flares-high`. |
| `smoke-white` | `smoke` · O | Final chapter: separate pale drift with no `litBy` link. |
| `fireworks` | `other` · O | Final chapter: small bursts seen at about 33, 40 and 58 s. **Not drawn.** The ID is the same as the derby's aerial animation, but the kind is different. |

The three banners are successive manuelas. The first two accompany their matching flag fields. Each has a rectified texture; the goal and some foreground obstructions were painted out, and seats obscured by the white chapter's grey columns were inferred. The cloud opacity and colour are visual matches, not measurements.

## What sits outside the recipes

- **Legacy streamer study:** [`gate-4-5-streamers`](https://tifo.shahar.blog/s/bloomfield/tifos/gate-4-5-streamers) is a direct-link, off-menu reconstruction from a photograph. Its [dedicated scene code](../src/match-day/streamers.ts) dresses native seats with foreground people and streamer scenery. It is not a sixth `tifo.json` or the Beitar `streamers` element.
- **Stadium and footage context:** ordinary Gate 5 flags, club cloths on the front fence, the capo platform, seat rows, lighting and cameras belong to the stadium or replay. A front slogan can visually cover regular club cloths without making them design elements. Scoreboard/LED content, league or charity ceremonies, logo overlays, the beach cutaway and other matches in the compilation are not layers to reconstruct. See the manifests' `notOurs` lists and the [stadium notes](../stadiums/bloomfield/README.md).
- **Published renderer limits:** [the loader and player](../src/tifo/render.ts) use the first active historical seat map and cast its non-fallback colours as waved flags; historical chapter swaps are not evidence of arbitrary overlapping maps or a card choreography. The original-design flags/cards scope above is separate. Cloth sway is not a recorded lift; `moveTo` needs the matching target mesh. Static phases do not play their source timestamps. A recorded observation of kind `other` has no drawing path in [the effect renderer](../src/tifo/effects.ts).

For the file format see [TIFO_SPEC.md](TIFO_SPEC.md); for camera solves, masks, texture repairs and known uncertainties see [TIFO_ANALYSIS.md](TIFO_ANALYSIS.md). The manifests, not headings in the analysis notes or the number of menu entries, define the 51 IDs above.
