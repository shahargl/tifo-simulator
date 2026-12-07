# Terrace supporters

Six clothed, skinned characters for daylight crowd shots. These are fitted and
simplified **MakeHuman anatomical meshes**, not surfaces of revolution. The
front and rear views below are renders of the actual GLBs in Three.js, at their
relative heights. The bottom row is the view toward the pitch.

![Six supporters from front and rear](./supporters-preview.jpg)

- `supporter.glb` — 1.77 m, short dark hair, red ringer shirt, **7**, denim, light trainers. Default.
- `supporter-02.glb` — 1.84 m, textured crop, broad white T-shirt, **10**, dark jeans and trainers.
- `supporter-03.glb` — 1.63 m, ponytail, fitted red shirt, **12**, slim jeans and light trainers.
- `supporter-04.glb` — 1.73 m, greying short hair, black long sleeves, **4**, jeans and walking shoes.
- `supporter-05.glb` — 1.69 m, side-swept bob, off-white shirt, **21**, denim shorts, socks and trainers.
- `supporter-06.glb` — 1.80 m, parted fringe, loose red T-shirt, **8**, charcoal trousers and blue-grey trainers.
- `summer/supporter.glb` — optional shirtless adult variant, in jeans and trainers, for the photographed open terrace. It uses the same CC0 sources and skeleton as the default supporter, including the actual upper body rather than skin-coloured clothing. Rebuild with `uv run make-assets/build.py --summer`.

## Runtime contract

glTF 2.0 binary, metres, +Y up, facing +Z, soles at y=0. No correction rotation,
external image files, extensions, decoder, or animation clips. `Left` is the
character's anatomical left (+X). The rest pose is standing, arms relaxed, hands
beside the hips. Joint nodes have translation only in the rest pose: their
local XYZ rotation axes initially agree with the model axes. The hand pivot is
the wrist, not the center of the palm.

Each GLB has **one skin, 17 joints**:

```
Hips
├── Spine → Chest → Neck → Head
│            ├── LeftUpperArm → LeftLowerArm → LeftHand
│            └── RightUpperArm → RightLowerArm → RightHand
├── LeftUpperLeg → LeftLowerLeg → LeftFoot
└── RightUpperLeg → RightLowerLeg → RightFoot
```

The eight named materials are `Shirt`, `Trim` (cuffs/neck), `Print` (back number
and small front mark), `Pants`, `Shoes`, `Skin`, `Eyes`, and `Hair`. The lettering
is skinned geometry following the shirt, not a camera-facing label. `Hair` uses
an alpha-tested strand and eyebrow atlas. All textures are embedded; preserve
them when tinting. Changing `material.color` works for shirts and hair; set
`Print`/`Trim` to a contrasting color if switching between dark and light kits.
The images on `Skin` retain the detail of the underlying face and hands.

Import URLs through Vite's asset graph (paths here are relative to the lab root):

```js
import supporterURL from './assets/supporter.glb?url';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const { scene: template } = await new GLTFLoader().loadAsync(supporterURL);
const fan = clone(template);
// Clone materials before changing colors independently on this fan.
fan.traverse(part => {
  if (part.isSkinnedMesh && part.material.name === 'Shirt') {
    part.material = part.material.clone();
    part.material.color.set('#aa182a');
  }
});
fan.getObjectByName('LeftUpperArm').rotation.z = 0.6;
```

The dressed meshes are intended for nearby supporters, not individual rendering
of an entire stadium: one loaded instance uses eight material primitives.
Fingers, brows and faces are not independently animated. Garment drape is
authored into the geometry, not simulated; extreme poses may cause clipping.

## License and provenance

The six GLBs, their included texture derivatives, the original kit graphics and
the contact sheet are distributed under **[CC0 1.0 Universal](./CC0-1.0.md)**.
They depict generic generated supporters, not particular people or official
club uniforms.

- Base mesh `hm08`, macro targets, eye geometry, rig landmarks and original skin
  weights: [MakeHuman project, pinned revision](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data).
  [Upstream license, section C](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/LICENSE.md)
  explicitly names the base mesh, targets, textures, and clothes as CC0. No
  MakeHuman application source code is bundled in the generator or the GLBs.
- Outfits `male_casualsuit02/04/06`, `female_casualsuit01/02`, shoes `02/05/06`,
  hairstyles `short01/03/04`, `afro01`, `bob01`, `ponytail01`, brows `002/005`,
  skin maps and iris: official [MakeHuman system assets with per-asset CC0 listing](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)
  ([source manifest](https://github.com/makehumancommunity/makehuman-static-website/blob/master/content/Assets/AssetPacks/makehuman_system_assets.md),
  [CC0 archive](https://files2.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip)).
  Upstream source headers credit the MakeHuman Team, Data Collection AB, Joel
  Palmius and Jonas Hauquier; original macro targets also credit Manuel Bastioni.
- Local adaptation: adult morph combinations, relaxed-pose rebinding, compact
  skeleton and weights, shirt fitting and trim, original block numerals and
  chest marks, recolorable materials, cropped visible-skin textures and LODs.
  Upstream SHA-256 fingerprints are in `../make-assets/sources.lock.json`.

## Rebuild and verify

From `labs/fan-engine`, with `uv`, Node.js, `curl` and `gh` available. Check in
the GLBs; none of these authoring tools is a browser dependency. The generator
resolves `meshoptimizer@1.1.1` from this project or its ancestors. If not
already installed, install it locally under the **authoring** directory:

```sh
npm install --no-save --package-lock=false --prefix make-assets meshoptimizer@1.1.1
uv run make-assets/build.py                       # all six
# or: uv run make-assets/build.py supporter-03     # only one variant
```

Python 3.12, NumPy and Pillow versions are specified inline in `build.py`.
Sources are fetched on first run into ignored `make-assets/.source/`: the base
data from the pinned revision and only the required members of the CC0 archive
using HTTP range requests. The importer checks SHA-256 against the source lock.
Subsequent builds use that cache. The build re-fits MHCLO barycentric bindings
to the morphed human, reposes geometry and joints together, and removes only
covered skin. Eyelid and lip landmarks are protected during simplification;
the relaxed expressions, swept fringe, eyebrows and complexion come from the
mesh and its textures, not from decals added by a particular camera.
After rebuilding the ordinary GLBs, run `npm run bake:supporters` in the
simulator root to update the fitted stadium copies.

```sh
npm install --prefix make-assets/.source/tools --no-audit --no-fund --ignore-scripts \
  gltf-validator@2.0.0-dev.3.10 playwright-core@1.58.2
node make-assets/check.mjs
node make-assets/preview.mjs
```

`check.mjs` runs the Khronos validator and verifies materials, joints, all skin
weights, embedded images, ground contact and standing proportions. `preview.mjs`
loads each asset in **Three.js r187** in headless Chrome, checks that a rest-pose
hand vertex is unchanged and that raising its arm actually moves it, and renders
the contact sheet. It resolves `three` from the enclosing project; set `CHROME`
to a Chrome executable on non-macOS systems.

From the simulator root, `node --import tsx --test labs/fan-engine/characters.test.ts src/geometry/terrace-survey.test.ts`
also intersects the two legs of every fitted model at 1 cm intervals (including
the skin between the shorts and the socks) and checks the concrete under both
feet of all five rows in Bloomfield blocks 214 and 215.
