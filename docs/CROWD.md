# The crowd

Every seat can hold a person: a body with a real shirt, skin, hair, a beard, a cap and trousers. Each
person stands or sits, holds their arms in a pose, moves, and may carry a flag, a card or a scarf.
The crowd is **data**, so you change who is in the stadium without touching the renderer.

```
CrowdProfile (JSON) ──generateCrowd()──▶ Fan[] (one per seat) ──tifo casting──▶ crowd.setFans()
   stadiums/<id>/crowds/*.json            src/crowd/generate.ts                src/crowd/layer.ts
```

## Change who is there: a crowd profile

`stadiums/<id>/crowds/<profile>.json`, listed in `stadium.json → crowds`. Pick it in the panel's
**Crowd** section, or open `?crowd=<id>`.

- `people`: who the people are, stadium-wide. This covers the skin-tone range and the share of darker skin,
  hair styles and colours, beard and hat shares, hat colours, trousers, and height (mean, sd).
- `base`: the default for every seat. It sets `occupancy`, `stance` (sit/stand shares), `outfits`
  (outfit id → share), `motion`, `pose` and `energy` (range, 0–1).
- `zones`: rules that override `base` for the seats they `match`, by `stands`, `blocks`, `gates`
  or a `rows` range. Later zones win. A zone sets only what it changes.

Generation is deterministic per seat: the same profile and seed always seat the same people in the
same places. That's why per-seat hand edits can be stored as a short list of overrides.

The shipped `hapoel-home` profile is a full house for a Hapoel home match. Gate 4–5 (Ultras Hapoel)
is all standing and moving, with the organised core in blocks 216 and 316–318 jumping hardest. The
hospitality and press seats are seated and quieter. The shares are first estimates, to be tuned
against match footage. The away section is not modelled yet.

## Add or change a shirt: the outfit registry

`src/crowd/outfits.ts`. An outfit is a 256 × 256 canvas tile wrapped around the torso, plus its
sleeves:

```ts
{ id: 'hapoel-home', name: 'Hapoel home shirt (red)', sleeves: 'short', sleeveColor: '#c8102e',
  variants: 4,                       // several tiles, e.g. different numbers on the back
  draw(ctx, w, h, variant) { … } }   // front centre at x = w/2, back centre at the edges, collar at the top
```

- To use a real kit image, `ctx.drawImage(img, 0, 0, w, h)` inside `draw` (load the image first).
- Profiles refer to outfits by `id`. A new id is usable as soon as it's in `OUTFITS`.
- The atlas holds 32 tiles (8 × 4). Variants count as tiles.

For the Hapoel home profile, `npm run bake:wardrobe` packs the prepared wraps from `public/supporter-wear/shirts/manifest.json` into the shared shirt sheet and writes its tile index. The stadium normally loads one ready-made texture, not the individual wraps or reference photographs. If that sheet is unavailable, the individual garments and their solid-colour fallbacks still work. Shirt IDs remain attached to their seats through animation and LOD changes. Profiles weight Gate 4–5, other stands and hospitality differently; these are illustrative weights, not historical attendance data.

The [documented accessories](../public/supporter-wear/accessories/README.md) include a red UHTA beanie and the Graffiti and Ein Li Grush neck scarves. A worn scarf is independent of `prop`, so a wearer can hold an assigned flag or card in the same scene.

Open [Front row · Supporter wear](http://127.0.0.1:5173/s/bloomfield/views/supporters?crowd=hapoel-home). This is a regular camera preset, so switching light, changing the tifo and copying the view still work. Click a seat to see its **Wearing** line. `npm run test:wear` checks the distribution and assets; with a simulator running, `npm run check:wear:browser` verifies the visible seats and checks that removing only the print changes actual rendered pixels.

The same browser check hides the left and right footwear separately and measures the visible difference in the lower half of the front-row frame. Merely having feet in a model won't pass if a wall or a camera crop hides them. For performance comparisons, run `BENCH_DIR=dist PAN=1 node scripts/bench-native-crowd.mjs` against each production build. It uses identical front/overhead poses, measured RAF intervals and all render passes, rather than comparing FPS from screenshots taken at different zoom levels.

Hair, hat and trouser colours are named in `src/crowd/palette.ts`.

## Change one person: the Fan

`src/crowd/types.ts`. One plain object per seat:

| field | values |
|---|---|
| `present` | whether someone sits there |
| `outfit` | outfit id |
| `skin` | 0 (lightest) … 1 (darkest) |
| `hair`, `hairColor`, `beard`, `hat` | `bald`/`short`/`long`, colour id, boolean, hat colour id or `null` |
| `pants` | colour id |
| `height`, `build` | metres (the mesh is 1.75), width ×0.9…1.15 |
| `stance` | `stand` / `sit` |
| `pose` | `rest`, `armsUp`, `flag`, `card`, `scarf`, `clap`, `fist`, `phone` |
| `motion`, `energy` | `still`, `sway`, `jump`, `bounce`, `clap`, `wave`, `pump`, `hold`; 0–1 |
| `prop`, `propColor` | `none`, `flag`, `card`, `scarf`; CSS colour |

From code (or the console: `window.stadium.crowd`):

```ts
const fans = crowd.fans().slice();
fans[k] = { ...fans[k], outfit: 'ultras-tee', prop: 'flag', propColor: '#c8102e', pose: 'flag', motion: 'wave' };
crowd.setFans(fans);                      // or crowd.updateFan(k, fan) + crowd.commit() for a few
```

A tifo is just another such edit. `buildTifo().casting(fans)` puts its end on its feet, hands the
flag holders their flags in the tifo's colours, and puts the fans at a banner's held edge into
`armsUp` / `hold`.

## How it draws, and what a new body must keep

`npm run build` automatically runs the wardrobe and supporter bakers. For a live dev server, rerun `npm run bake:wardrobe` after editing shirts, or `npm run bake:supporters` after editing the body/garment fitting or source GLBs. Keep the results in `src/crowd/generated/` with the changes so a fresh dev checkout works without preparing art. Neither step requires Chrome or network access.

- Close-up stadium fans share six ready-fitted rigs: native joint weights, articulated hands/feet, accessory fits and original albedo images in compressed glTF (`.rigpack`). These assets are requested when seats enter close-up range. Animation and per-seat clothing selection still run live; the stadium no longer raycasts hats/scarves against six meshes on each visit. The original source rigs are a fallback if a pack cannot load.
- In the regular camera, the renderer rejects groups of bodies outside the lens. It never removes seats from the roster or edits their tifo assignment. The panorama uses the full set because it renders several camera directions from one eye. At roughly twelve pixels tall or less, a fan can use a lighter 3D body with the same shirt and two articulated legs.

- One `InstancedMesh` per body level/model and
  one per prop. The instance matrix places a person on their seat. Everything else about them is
  4 RGBA texels per fan in a float data texture (`layer.ts` documents the layout).
- The vertex shader poses rigid parts: body, head, upper and lower arms, thighs and shins. It
  applies the motion, sits or stands the person, and hides optional parts (hair styles, hat, props)
  they don't have. The fragment shader colours each part and draws the face.
- The AO pass gets the same posed shapes (`setAOStandIn`), so fans aren't darkened by the seats
  behind them.

To replace the body (`src/crowd/body.ts`) with a better one, keep the contract:

- every vertex carries `aBone` (`BONE`), `aPart` (`PART`), `aVar` (`VAR`) and `aArmT`;
- the joints in `JOINT` are where the shader rotates the limbs;
- the torso's `uv` maps the outfit tile (u around the body, v from waist to collar).
