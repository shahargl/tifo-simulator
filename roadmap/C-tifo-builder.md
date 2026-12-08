# Track C · The tifo builder

Owner rules and invariants: [ROADMAP.md](ROADMAP.md). **This is the priority track.**

## The vision

Anyone can build a tifo: an ultras group planning Saturday's display, a fan with an idea, a
capo checking whether a slogan reads from the other end. They paint the stand, choose the
flags and how they're held, hang the banner, place the flares and smoke, and time the
fireworks. They watch it from any seat, by day or at night, while it plays. Then they share
a link, or print a sheet for each block saying who holds what.

It should be the best tool of its kind anywhere: quick to start, deep when you want it, and
beautiful the whole time.

**Every real tifo is a recipe.** The five rebuilt tifos, and every one Track A adds, open
in the builder as templates: "Remix the winged devil". A user learns by taking a real
display apart. If a real tifo can't be rebuilt from builder parts, the builder is
incomplete.

## Principles

1. **One format.** A builder tifo *is* a `tifo.json` (`docs/TIFO_SPEC.md`), plus its seat
   maps and artwork. The builder writes what the replays read, so anything built plays in
   the existing app, and every historical tifo opens in the builder. Extend the schema
   additively and record it in ROADMAP.md's schema log; never fork it.
2. **Direct manipulation.** Paint on the stand itself in 3D, and on an unfolded 2D map of
   the stand: blocks, rows and seats, as on a ticket. The two are views of the same thing.
3. **See it from where it's watched.** One tap jumps to the view from the opposite stand,
   the TV camera, or any seat. A design that doesn't read from across the pitch is a bad
   design, so the builder says so (C-2.4).
4. **Instant.** Every edit shows within a frame. This depends on B-P5.
5. **Undo everything.** Every action can be undone and redone. A design saves itself.
6. **Real seats only.** A design addresses real seats by id (A-T1). Aisles, stairs and
   vomitories are where they really are, so the plan works on match day.
7. **Phones too.** People plan on their phones in the stand. The phone layout is designed,
   not shrunk.

## The parts

Each row is a builder tool over an existing element kind. Building the tool means a UI for
every field the kind has, sensible defaults, and a preview in the scene.

| Part | Element kind | What the user does |
|---|---|---|
| Colour the stand | `cards`, `handFlags` (seat map) | Brush, fill a block, row bands, gradients, a stencil (text or an uploaded image, rasterised to the seats), symmetry, and leaving aisles out. |
| Flags | `handFlags` | Choose the design per colour (plain, two-tone, or an image from the asset library), the size, the pole, and how it's held: waved, held still, or raised on a cue. The share of fans holding. |
| Cards | `cards` | Card colour per seat, both sides (a flip reveals a second picture), and when they're raised. |
| Drop banner | `dropBanner` | Upload artwork, place it over a stretch of stand, and set its size, the rows that hold it, and its rigging. Animate it rising, lowering (`moveTo`) or being pulled up. |
| Front banner | `frontBanner` | Text or artwork, between two entrances, on the rail. |
| Drapes | `drape` | Cloth over the vomitory portals: which entrances, and the colour. |
| Streamers | `streamers` | The rows, the span, the colours in order, and the strip width and gap. |
| Flares | `pyro` | Brush along a row or tap seats. Colour, count, size, held high or thrown in front, and when they light. |
| Smoke | `smoke` | Where the pots stand (seats or ground), colour, density, how high it rises, how much rolls out low, the wind, and the flares that light it. |
| Fireworks | `fireworks` | Shells on the timeline: colour, peony or crackle, the height and width range, and the launch point. |
| The crowd | crowd profile | Who stands, how they move (jump, sway, clap), the energy, and the shirt mix. |
| The show | `show`, `from`/`to`, `chapters` | A timeline with a track per part: drag to set when each part starts and ends, add parts as chapters, and scrub and play. |

New kinds the builder will need, in addition to the existing ones: a two-sided card flip,
choreographed waves (a colour or a flag rippling along a stand), a giant flag passed over
the crowd, and inflatables. Track A adds others as real tifos reveal them (A-T2).

## Milestones

### C-0 · Foundations

- [ ] **C-0.1. Unique seat ids** (A-T1). Permanent vendor IDs are still needed to survive
  changes to survey coordinates. The first release handles all 22 printed-label collisions
  with surveyed coordinates, without changing historical IDs.
- [x] **C-0.2. Several seat maps, of different kinds.** A downloaded design plays cards
  and flags at the same time. Legacy flag chapters retain their original selection order.
- [~] (branch: `c-native-tifo-builder`) **C-0.3. An editable tifo in memory.** A tifo document model in `src/builder/`, with
  operations such as "paint seats", "add element" and "set field", undo and redo, and
  apply-to-scene without a reload. It serialises to exactly the `tifo.json`, `seats.json`
  and artwork the replays use.
- [x] **C-0.4. Builder mode in the app.** A route, `/s/<stadium>/build` with
  `/s/<stadium>/build/<tifo>` to remix one, with its own panel layout. Loaded on demand
  (B-P6), so the replays don't carry its weight.

### C-1 · Paint the stand (the first version people can use)

- [~] **C-1.1. The unfolded stand map.** Gate 4–5 supports ticket, row and whole-block painting.
  Other stands and multi-row bands remain. The full goal is a 2D view of each stand from the seat plan:
  blocks, rows and seats at their real spacing, with aisles and vomitories visible. Brush,
  fill and row-band tools, with a palette.
- [~] **C-1.2. Paint in 3D.** Tapping a native seat applies the current tool and selects
  its real ticket on the map. Continuous 3D strokes and hover remain. Goal: hover showing
  block, row and seat.
- [x] **C-1.3. Flags or cards per region**, with C-0.2. The crowd updates live in sparse batches.
- [ ] **C-1.4. Image to mosaic.** Upload a picture or type a slogan. It's fitted to a
  stretch of stand, reduced to the palette, and dithered to real seats, with a preview of
  how it reads from across the pitch.

### C-2 · Every part

- [ ] **C-2.1. Cards, including two-sided flips.**
- [ ] **C-2.2. Banners**: drop banners (artwork, placement, holders, rise and lower),
  front banners and drapes.
- [ ] **C-2.3. Pyro, smoke, streamers and fireworks**, each a tool over its kind's fields
  as the parts table lists.
- [ ] **C-2.4. Does it read?** A legibility score from chosen views (the opposite stand,
  the TV camera). It's computed from the rendered contrast and size of the design, and
  shows which parts are lost.
- [ ] **C-2.5. Crowd settings** for the design's stands.

### C-3 · The show

- [ ] **C-3.1. A timeline editor** with a track per element, `from` and `to` handles, and
  chapters with dissolves. It plays, scrubs, and loops a section.
- [ ] **C-3.2. Cues.** "Flags up on the capo's signal", "flares light left to right": a cue
  fans out to many elements with seeded delays.
- [ ] **C-3.3. Cameras**: a camera path for the show, so the shared link plays like a
  broadcast.

### C-4 · Share and remix

- [?] **C-4.1. How a shared tifo is stored.** *The owner decides* (ROADMAP.md, decision 1).
  - **Without a backend:** the design is compressed into the URL (parameters plus a
    run-length-encoded seat map). This only works for small designs, and uploaded artwork
    can't be shared this way.
  - **With a backend:** the design and its artwork are saved, and the link is short. That
    means choosing a provider and accepting the cost, abuse handling and moderation.

  Prototype the URL encoding first, because it works today on the static site.
- [ ] **C-4.2. Share a link** that opens the design playing, from the chosen camera.
- [ ] **C-4.3. Remix**: open any tifo, historical or shared, as a new design, and keep where
  it came from ("remixed from the winged devil").
- [ ] **C-4.4. Export a video or GIF** of the show from the chosen camera.

### C-5 · Templates, and match day

- [~] **C-5.1. The five real tifos as templates.** All have [named parts](../docs/BUILDER-RECIPES.md).
  Existing measured curtain movement can be retimed. Other parts are inspect-only.
- [x] **C-5.2. Sheets for each painted block.** For each block, list each row's seats and what each
  holds. A sheet should read like "Block 316: rows 12–20, seats 401–440, red card, raised
  at the whistle". Print or export it as a PDF. This is what makes a design real on match
  day.
- [~] **C-5.3. Quantities**: card and flag counts per colour work today. Still to do: cloth area per banner, the number
  of flares and smoke pots, and the people needed.

### C-6 · Polish

- [ ] **C-6.1. A first-time experience.** Start from a template or a blank stand, and get
  a guided first design under a minute.
- [ ] **C-6.2. Feel.** Haptics and sound on phones, the crowd reacting when a part goes up,
  and transitions between views.
- [ ] **C-6.3. Hebrew and English with right-to-left support, accessibility, and keyboard
  shortcuts.**
