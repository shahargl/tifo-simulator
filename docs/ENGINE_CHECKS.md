# Simulator checks

Use Node 22.12+ and `npm ci`. `npm run check` checks both TypeScript projects, runs
Biome lint, the offline test suites, stadium specs and Teddy geometry verification.
Three isolated gallery tests also run when local Chrome is available and skip otherwise.
The PR workflow runs this and the Pages build. `npm run format -- <files>` formats
selected files. `npm run bake:pitch` regenerates the committed grass tile; the test
suite checks it against its generator.

## Test the real app

Run `npm run build:pages` then `npm run check:browser`. Set `CHROME` to a local
Chrome executable if it isn't installed in the standard macOS or Linux location.
The harness starts its own loopback preview of `dist`, with no dev server required.
`build:pages` uses the same committed artwork as deployment. `npm run build` also
re-bakes the wardrobe and supporter models.

To isolate a failure, pass names, e.g. `npm run check:browser -- links teddy quality`.
The six checks cover clean links and camera restoration, `flags` (including a switch
from historical to ordinary), `teddy` (both chapters), `quality` (idle/wake and every
preset), `frame` (Gate 5 edge visibility) and `smoke` (playback across eight times).
The last two use the live renderer with controlled A/B changes to the display data.

## Compare two builds

Build a known-good revision in another worktree. Use the **same harness** for both
builds. For example, from this checkout:

```sh
git worktree add --detach ../tifo-before pre-engine-cleanup-20261215
(cd ../tifo-before && npm ci && npx vite build)
BENCH_DIR=../tifo-before/dist npm run bench:baseline
BENCH_DIR=../tifo-before/dist npm run bench:baseline -- --archive
npm run build:pages
npm run bench:compare
npm run bench:compare -- --archive
```

Leave the machine otherwise idle. Reference folders are write-once. To start a new pair
set `BENCH_OUT=.engine-check/experiment-name` on **both** runs. Each comparison writes
`before/` and `after/` screenshots and raw metrics, amplified difference PNGs and
`comparison.json` under `.engine-check/` (or its `archive/` subdirectory). Keep captures local.

- The default suite runs three cold-cache trials for six views, 60 animation callbacks
  each. The archive adds one trial per historical display, the Maccabi pennant and a
  drumline close-up. Set `TRIALS` on both runs for more samples.
- Timing uses real animation frames, not a synthetic clock. The six views are fixed
  presets or paused points, not continuous playback. The main crowd clock alone is
  pinned for the subsequent screenshot. Mobile is a landscape touch viewport on the
  same GPU, not physical phone performance.
- `boot` is milliseconds to app readiness. `bytes` counts encoded resource bodies,
  not headers. `renders` counts sampled callbacks with draw work; zero means idle,
  not zero-cost frames. Calls and triangles include all passes. Times are p50/p95
  in milliseconds and include compositor/vsync effects, not isolated GPU time.
- A comparison fails on changed cameras, seat/supporter/flag counts, visual drift
  (mean channel delta over 5, or over 8% of pixels changing by more than 32 in any
  channel), or startup, geometry, download or frame-time regressions beyond the
  documented tolerances in `scripts/compare-engine.mjs`. Chrome version, GPU, routes
  and trial counts must match. Compare PNGs directly for subtle differences.

## Where to change things

Venue-specific hooks live under `src/venues/`; a standard stadium can supply data
and views without an adapter. `src/simulator/match.ts` owns match selection and
casting; `replay.ts` owns chapter timing, camera and exposure cues. Navigation is
in `src/render/navigation.ts`. Draw slots are not seat IDs: use the picking mesh
or the ticket store for edits.

For mapped flags, `TifoView.flagDesigns.get(elementId)` exposes an in-memory draft.
`paint()` accepts a map from ticket IDs to palette IDs (or `null` to erase), validates
the entire stroke, and returns the inverse stroke for undo. `snapshot()` exports a
`TifoSeatDesign`, not a second file format. Replay casting still gives existing
reserved roles priority. The draft is not persisted or embedded in shared links.
