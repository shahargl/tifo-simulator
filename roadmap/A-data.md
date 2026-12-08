# Track A · Data: more stadiums, more tifos

Owner rules and invariants: [ROADMAP.md](ROADMAP.md).

This track grows what the simulator knows: stadiums with every real seat, and real tifos
rebuilt from footage. It also has a second job, which matters as much as the first: **every
rebuilt tifo is broken down into the parts the builder (Track C) offers.** A real tifo that
can't be rebuilt from builder parts shows a gap in the builder. Report the gap; don't work
around it.

How-tos:

- **Stadiums:** [`.claude/skills/add-a-stadium/SKILL.md`](../.claude/skills/add-a-stadium/SKILL.md),
  the step-by-step guide, and [`docs/STADIUM_SPEC.md`](../docs/STADIUM_SPEC.md), the contract.
  `stadiums/bloomfield/` is the finished example.
- **Tifos:** [`docs/TIFO_SPEC.md`](../docs/TIFO_SPEC.md), the `tifo.json` format and element
  kinds, and [`docs/TIFO_ANALYSIS.md`](../docs/TIFO_ANALYSIS.md), rebuilding from video.
  §7–§10 there are worked examples, each with what went wrong. Tools are in `tools/tifo/`.

## Stadiums

- [?] **A-S1. Choose the second stadium.** *The owner decides.* What makes a good choice:
  - **Its seat map is public.** Leaan (tickets.leaan.net) runs on vivenu, which is
    supported. Check each candidate's ticketing site.
  - **It has tifo footage**, so there is something to rebuild there.
  - **It looks different from Bloomfield.** A full roof or a separate upper tier forces the
    renderer to become generic.

  Don't pick from a list in this file: check the candidates first.
- [ ] **A-S2. Build the second stadium** by following the skill end to end, including its
  "Where Bloomfield is still hard-coded" table. **Done:**
  - spec:check is clean.
  - Bloomfield renders the same before and after.
  - The new stadium's README states what is exact and what is estimated.
  - The PR has renders next to reference photos taken from similar angles.
- [ ] **A-S3. Make the stadium generic, in the spec.** This item may touch B's and the
  shared files; say so in the PR.
  - Camera presets move from `src/main.ts` `CAMERAS` into an optional `views` list in
    `stadium.json`.
  - The ad-board text becomes `structures.boards.text`.
  - The page title comes from `spec.name`.

  Each change falls back to today's values, so Bloomfield doesn't change. Do this with
  A-S2 or before it.
- [ ] **A-S4. Choose a stadium in the app.** Once there are two stadiums, a stadium needs a
  way in from the UI, not only `/s/<id>/`. Coordinate with C, which owns the shell, on
  where the choice lives.
- [ ] **A-S5. Bloomfield's open measurements.** These come from earlier work and need a
  second solved view or a photo to settle:
  - the Gate 4–5 height disagreement: backlog #4 and #15
  - the screen and plate positions: #19 and #24
  - block 216, rows 6–9: see `stadiums/bloomfield/README.md`
  - the east stand's height: a fan's phone in block 324, solved from the north goal and pitch lines
    (`tifos/2025-26-tfarku-otam/analysis/youtube-C0AbEZ4okAc/poses/t0032.00.json`, 1.8 px RMS), sits
    about 1.5 m below the modelled treads, and keeping it above them costs fit. Either the rake or the
    picks are off; a solve with high landmarks (the screen, the arch) would settle it.

  Each fix needs held-out landmarks, as the backlog describes.

## Tifos

- [ ] **A-T1. A unique id for every seat.** This blocks C.
  - Of 29,820 seats, only 29,798 have distinct `seatId()` strings. All 22 collisions are in
    Gate 4–5.
  - Carry vivenu's seat `_id` through the pipeline, as backlog #2 describes.

  **Done:** all 29,820 seats round-trip through export and import, and the five tifos'
  seat maps resolve exactly as before.
- [ ] **A-T2. Break the five tifos down for the builder.** For each one, write the list of
  builder parts it uses, in builder terms:
  - colour regions and how they were painted
  - flag designs and how they're held
  - banner rigging
  - the pyro and smoke recipe
  - the show's timing

  Keep the lists in a short table at the end of each tifo's section of
  `docs/TIFO_ANALYSIS.md`. A part the builder lacks becomes a C item. This list is C's spec
  for its first templates (C-5.1).
- [ ] **A-T3. A catalogue of tifo footage.** List candidate videos for Bloomfield and the
  second stadium in `roadmap/tifo-catalogue.md`:
  - the URL, the match, and the stands it covers
  - the camera: fixed, broadcast, fan or drone
  - which new parts it would teach

  Rank by what it teaches, not by how famous it is. Card mosaics and multi-stand displays
  rank first, because nothing rebuilt yet has them.
- [ ] **A-T4. Rebuild a card mosaic.** No real card display has been rebuilt yet. It is the
  builder's most important primitive (C-2.1), so it is the most valuable next tifo.
- [ ] **A-T5. Rebuild a display covering several stands**, or one where two ends answer
  each other. This tests stand-independent placement.
- [ ] **A-T6. Finish the open tifo measurements:**
  - flag reconstruction and coverage: backlog #3
  - the drone's other clips: #26
  - firework burst positions: #27
  - which match tfarku-otam is: #29 (the derby, on or just before 19 October 2025, from the upload
    dates of two more videos)
  - tfarku-otam's sheet stands nearly upright up the stand in the fan's side view
    (youtube-C0AbEZ4okAc); the mesh, fitted to the drone's head-on view, lies closer to the rake. Fit it
    to both views.
  - the crossbar in the devil's lettering: #21
  - baim-litrof's manuela, west end: from the solved camera t0182, two structures stand in front of the
    winged devil and the foot of ט/ר: the corner stair of the west stand's vomitory by entrance 30 (stair-vom-8 in
    seats3d.json obstacles) and a box near portal 42 that isn't a stair. In the footage nothing does. Either the
    corner geometry is off or the cloth hangs further out there; a second view of the corner would settle it.
- [ ] **A-T7. `frames.py` misses dissolves.** Three videos so far: backlog #18, #22 and #23.
  Add a slow-change detector that compares frames about a second apart. It saves time on
  every future tifo.
- [ ] **A-T8. Speed up the rebuild.** Measure how long the last tifo took per step (frames,
  solve, banner, seats, effects) and automate the slowest step. The goal is a new tifo in
  hours, not sessions.
