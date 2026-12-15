# Roadmap

**This directory is the source of truth for what gets built next.** Read this page before
starting work, then read the track file you're working on. If this page disagrees with older
notes, such as `docs/CLAUDE_BACKLOG.md`, this page wins.

## Where we are

There are two stadiums: Bloomfield in Tel Aviv (29,820 seats) and Teddy in Jerusalem
(31,441 seats), both based on official ticket maps. Historical displays include drop
banners, hand flags, cards, streamers, flares, smoke and fireworks. The crowd is a person in
every seat, wearing real shirts. The site is live at tifo.shahar.blog.

Two problems are showing:

- **It is getting heavy.** In the tfarku-otam tifo, the drone view of the whole bowl renders
  at about 20 fps in headless Chrome on the owner's Mac, compared with 31–37 for the Haifa
  tifo's view.
- **Only we can make a tifo.** A tifo is made by hand-editing JSON and running Python.

## Three tracks, run in parallel

| Track | File | Goal |
|---|---|---|
| **A · Data** | [`A-data.md`](A-data.md) | More stadiums and more real tifos, each rebuilt to the quality bar. Every rebuilt tifo is also broken down into the parts the builder offers. |
| **B · Improvements** | [`B-improvements.md`](B-improvements.md) | Performance first: measure, then cut cost. Then go deep on how things look, one area at a time (pyro, faces, crowd motion, cloth). |
| **C · Tifo builder** | [`C-tifo-builder.md`](C-tifo-builder.md) | **The priority.** The place where anyone builds a tifo from every part a real one has, sees it from any seat, and shares it. |

**C is the priority.** When A or B has a choice between two items, they pick the one that
unblocks C. The dependencies between the tracks:

- **A depends on C:** every tifo A rebuilds should break down into builder parts. If a part
  is missing, A adds it to C's file instead of special-casing it.
- **B depends on C:** the builder needs fast incremental updates. Repainting 500 flags must
  not recast 29,820 fans. B owns that work (B-P5).
- **C depends on A and B:** C needs a unique id for every seat (A-T1) before anyone can save
  a design, and it relies on B's performance budget for scenes with many effects.

## How agents work here

**Pick an item.** Each item in a track file has an id (`A-S2`, `B-P3`, `C-1.4`) and a status:

| Status | Meaning |
|---|---|
| `[ ]` | open |
| `[~]` | in progress: add the branch name, e.g. `[~] (branch: b-p1-bench)` |
| `[x]` | done: add the PR or commit |
| `[?]` | blocked on the owner's decision; the item says what is needed |

**Claim it.** Set the item to `[~]` in your first commit, on your branch. Change only your
own track's file, unless an item says otherwise. When you find new work, add an item at the
end of the right section; don't renumber existing items.

**Stay in your lane.** Each track owns these paths. Change another track's files only as
part of an item that names them, and say so in the PR.

| Track | Owns |
|---|---|
| A | `stadiums/`, `tifos/`, `tools/tifo/`, `scripts/` (data scripts), `docs/STADIUM_SPEC.md`, `docs/TIFO_ANALYSIS.md`, `.claude/skills/add-a-stadium/` |
| B | `src/render/`, `src/crowd/`, `src/tifo/effects.ts`, `src/tifo/cloth.ts`, `src/tifo/render.ts`, the bench and check scripts, `docs/CROWD.md` |
| C | `src/builder/` (new), the builder UI and its styles, builder docs |
| Shared | `src/tifo/types.ts`, `docs/TIFO_SPEC.md`, `src/main.ts`, `index.html`, `src/style.css`. Changes must be additive and recorded in the schema log below. `src/main.ts` is the main conflict risk, so new code goes in a module and is called from there. |

**Respect the invariants.** Every track keeps all of these:

1. **The five historical tifos replay as they do now.** Render them before and after your
   change; an unintended difference is a bug.
2. **Seats are real.** They come from official seat maps. Nothing invents, interpolates or
   moves seats.
3. **Every number says where it came from**: `verified`, `derived`, `measured`, `observed` or
   `estimated`. Estimates are fine; unlabelled ones are not.
4. **Don't fix geometry by eye.** Find which input is wrong and fix that.
5. **The repo is public.** Don't commit photos, video frames, or captured web pages from
   third parties. Commit the list of sources instead. The tifo artwork and check images
   already committed are the precedent for what may be.
6. **`main` deploys to tifo.shahar.blog on every push.** Work on a branch and open a PR. Only
   the owner merges or pushes to `main`.

**Verify before a PR:**

```bash
npx tsc --noEmit
npm run -s test:wear
npx tsx scripts/check-spec.ts
BASE_PATH=/ npm run -s build
```

Then check the change visually in the running app (`npm run dev`), from the views it
affects. Once B-P1 lands, also run its bench and report the before and after numbers.

**Write it down.** When an item is done:

- Mark it `[x]`.
- Add one line on what was learned, if anything.
- Update the user-facing doc it touched: `README.md`, `TIFO_SPEC.md`, `CROWD.md` or
  `STADIUM_SPEC.md`.

## Schema log

`tifo.json` and `stadium.json` are shared contracts: A writes them, B renders them, and C
edits them. Record every change to `src/tifo/types.ts` or `src/spec/types.ts` here, newest
first, with the PR. Changes must be additive (new optional fields with defaults), so that
existing files keep working.

| Date | Change | PR |
|---|---|---|
| 2026-12-15 | Optional stadium `nightLighting` holds estimated hemisphere, haze and stand wash calibration. Missing values retain the Bloomfield defaults. Teddy's previous renderer constants are now in its spec. | engine/cleanup-20261215 |
| 2026-12-13 | tifo `analysis.flatSheets[]` and `analysis.handFlags[]` (tools/tifo/flat_sheet.py, hand_flags.py): a sheet from one frontal still or a redrawn cloth, and an estimated flag map. First tifo built from stills only: 2026-27-maccabi-stitched-into-memory | (local) |
| 2026-12-13 | tifo `render.flagPattern` (checkered hand flags in the crowd shader, uniform `uCheck`, off by default so other tifos are unchanged; `shirts`/`shirtShare` dress a block in its flag's colour; `blockStands` make a stand a checkerboard of solid blocks) | (local) |
| 2026-12-13 | `crowd` on a tifo (a stadium.json `crowds` id: opening the tifo switches an automatically chosen crowd to it, and the next tifo without one, or none, goes back to `crowds[0]`; a hand-picked or `?crowd=` crowd is never replaced). New crowd profile `maccabi-home` (a Maccabi Tel Aviv home match, estimated shares), listed after `hapoel-home` in stadium.json `crowds`. The stadium screens take a theme per home club: blue for `match.home` Maccabi Tel Aviv (an estimate from one small aerial photo), red as before otherwise | (local) |
| 2026-12-08 | stadium.json `structures`: `lounges[].fascia`, `galleries`, `pressDesks`, `dugouts[].builtIn`. Crowd profiles: `away` (a last zone with per-club `clubs` outfits and turnout, chosen by the tifo's `match.away`) | (local) |
| 2026-12-08 | `ropes` on an element (measured rigging, drawn as lines) | (local) |
| 2026-12-08 | `manuela` kind (`slogan`, `with`, `covers`); `TifoBannerMesh.kind` `manuela`; `TifoView.covered()`; seats3d.json `obstacles` gain `kind: "stair"` (with `stand`, a sloping `top`) | (local) |
| 2026-12-08 | `placement.points`, `region.points` (measured ground places, `TifoGroundPoint`); `placement.row`/`count` optional with points | (local) |
| 2026-12-08 | `render.smoke: "volume"` on a tifo; `rollMps`, `rollS` on smoke | (local) |
| 2026-12-07 | `fireworks` kind; `stand`, `placement.blocks/forwardM/sizeM`, `region.blocks/ground`, `hug`, `scale` on pyro and smoke | 3faf520 |

## Decisions the owner has to make

These items are marked `[?]` in the tracks:

1. **Sharing builder tifos needs storage** (C-4). The site is static, so a shared tifo is
   either encoded in the URL, which only works for small designs, or saved to a backend.
   That means choosing a provider and accepting the cost and moderation that come with it.
2. **Which stadium is second** (A-S1).
3. **Which devices the performance budget targets** (B-P2), e.g. the owner's phone and a
   mid-range Android.
