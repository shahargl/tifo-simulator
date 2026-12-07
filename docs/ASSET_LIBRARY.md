# Supporter asset library

Open **Asset library** in the stadium, or open the [HAPO HELL banner](http://127.0.0.1:5173/?asset=hapo-hell-2019) or [Ultras Hapoel shirt](http://127.0.0.1:5173/?asset=uh-against-the-scum-red) directly. **Simulated asset · 3D** lets you drag to turn, scroll or pinch to zoom, and inspect either side. Use **Wind** on cloth to move its free edge while the rail ties or flagpole stay fixed. The display rail is for inspection; it does not place the banner in the stadium.

The picker lists only prepared 3D models. Search by name, kind or ID, then click a result or press Enter to inspect it. Typing does not replace the model you are looking at. The [supporter reference bank](../asset-sources/web/README.md) keeps the unconverted photographs for authoring; they are not listed as models. When a design is converted it appears automatically, once, and its source comparison remains accessible. A link to an unconverted item explains why it cannot be shown.

![Six fitted supporter shirts, front and back as rendered in the gallery](img/fitted-supporter-shirts.jpg)

**Source & artwork** compares the photographed crop and rectified artwork for curated studies. **Source photos** shows the documented views, credit, rights and links to the original publisher. Photographs are loaded on demand, from the offline bank in development or the publisher in a built app; the originals aren’t redistributed with the simulator. **Copy link** keeps the selected item, view and (in 3D) angle, zoom and wind strength over the current stadium view. Use the hosted simulator origin to share across machines.

The collection stores *observed surfaces*, not invented garments. The first entry is the photographed front of a red “Ultras Hapoel / Against the Scum” shirt. Its 420 × 280 source yields a 116 × 74 print. Its three emblems and lettering come from those pixels. Rectification straightens the viewing angle; it cannot undo every fold, infer dye colour under neutral lighting or recover obscured detail. The 512 × 512 shirt template illustrates estimated placement over a sampled red base; it is not a higher-resolution scan. The [live front-row crowd](http://127.0.0.1:5173/s/bloomfield/views/supporters?crowd=hapoel-home) wears a separately prepared two-sided version based on the shop views. The source-photo study in the gallery remains unchanged.

![Source shirt alongside the reusable front print in the simulator](img/uh-shirt-library.png)

## Import a photograph

Looking for an actual garment or terrace flag to start from? Browse the [offline supporter reference bank](../asset-sources/web/README.md). Its contact sheets link to original files sorted by type; the [machine-readable index](../asset-sources/web/index.json) contains attribution and notes on which surfaces are visible. For the starter shirt, use the [official product front](../asset-sources/web/ultras/shirt/uh-shop-against-the-scum-red/front.jpg) and [reverse](../asset-sources/web/ultras/shirt/uh-shop-against-the-scum-red/back.png) for the artwork, and [press close-ups](../asset-sources/web/press/shirt/manifest.json) for placement and ink detail.

The picker, importer and rebuild run locally (macOS/Linux). From the repository root, use the existing `tools/.venv`, or set up once with Python 3.14:

```sh
python3.14 -m venv tools/.venv
tools/.venv/bin/python -m pip install -r tools/asset-library/requirements.txt
```

Once installed, no accounts, network, or image-generation services are involved:

```sh
tools/.venv/bin/python tools/asset-library/pick.py "/path/to/next-photo.jpg"
```

1. Select the kind: **shirt, hat, scarf, flag or banner**. Enter a stable ID such as `uh-scarf-red-white`, the display name and the observed side.
2. Click the artwork corners as the design should read: top left, top right, bottom right, bottom left. Zoom and pan for precision. Leave a small margin around the print.
3. Click plain fabric for the base-colour swatch. Optionally select a wider reference rectangle to show the design in context. Record the source, credit, rights and any details hidden by folds.
4. Choose **Whole panel** for stripes, multicoloured fabric, scarves, flags and banners. For a print on single-colour fabric try **Print on plain fabric**: it keys out the sampled background, preserving the original RGB for the remaining design. Choose whole panel if the ink and fabric colours are too similar to separate.
5. Click **Import asset**. Open or reload the stadium’s library and select the asset. Close the picker with Ctrl+C. A second import using an existing ID is rejected.

The picker is an authoring tool only. The gallery is built into the stadium; users browsing the collection do not need Python.

## Repeat an import without the picker

Example coordinates from the supplied photo (use a new ID to experiment):

```sh
tools/.venv/bin/python tools/asset-library/asset.py import "/path/to/original.png" \
  --id example-uh-front --name "Ultras Hapoel · Against the Scum" --kind shirt --side front \
  --quad '151,106;267,113;259,188;145,177' --swatch 211,187 \
  --reference 113,89,330,209 --extract ink
```

Coordinates refer to the unrotated file raster. Quad and swatch points are pixel centres; the optional reference rectangle is left, top, right, bottom, with exclusive right/bottom. See `asset.py import --help` for feathering and provenance options.

For sagging rail cloths, add `--seams 'topX,topY,bottomX,bottomY;…'` between the four outside corners, from left to right. Each pair follows a visible cross-section. The strips share their exact edge samples, so a curved hem can be flattened without importing the grass below it or breaking a letter at a join. Both `banner` and `flag` emit a small `mount.json` pointing to their current artwork. The stadium loads the same prepared image as the library, without downloading source photos or opening the gallery.

For a flag, record the pole edge on the observed face with `--hoist left` or `--hoist right` when visible. Both the model inspector and the stadium pin this edge without mirroring the lettering. An eligible hand flag is not automatically part of the home crowd. `matchdayFlags` in the stadium spec lists the confirmed prints, representative tickets, pole lengths and cloth dimensions. **Tifo → None** and the home crowd enable them; the buttons under **None** open each design and its source. A historical display uses its own cast. **Crowd → Empty** removes handheld props but leaves the rail cloths in place.

[Open this matchday view](http://127.0.0.1:5173/s/bloomfield/views/gate45-base?pose=18,10,26,65,6.4,11,26&crowd=hapoel-home&ui=0) · [red-field flag sources](../stadiums/bloomfield/reference/gate45-flags/red-flags.md) · [other recurring designs](../stadiums/bloomfield/reference/gate45-flags/ultras-flags.md).

![Ordinary Gate 5: photo-derived hand flags and the permanent pitch-facing banners](img/gate45-matchday-flags.png)

At Bloomfield, the four low cloths are visible by default in the [matchday view](http://127.0.0.1:5173/s/bloomfield/views/gate45-base). A fence mount's `span` is a pair of distances in metres along its named `supporterFences` top tube, measured from the pitch-viewer's left. `drop` gives physical height; an oblique photo crop is not a ruler for cloth height. The tube and infill continue through uncovered bays. A separate stage mount uses a lateral `offset` from centre: crossed arms on the left and roundels on the right. Source notes and photo credits are visible in the library.

- `asset-sources/<id>/` holds the byte-original photograph and the editable `recipe.json` with source checksum, dimensions, corners, extraction and placement. To refine the crop, change the recipe and rebuild. For a new source or another side, import under a separate ID to preserve the original evidence.
- `public/asset-library/catalog.json` indexes the curated studies, not the entire gallery. Each entry points to its lossless reference crop and full-colour rectified PNG with alpha. A shirt front or back also gets a torso texture. `src/asset-library/inventory.ts` joins these studies to the wardrobe and reference metadata when the library opens. Consumers should look up **IDs**, not hard-code hashed filenames.
- The production build includes the catalog and its public images, not the original photographs, recipes or raw web-reference collection.

```sh
tools/.venv/bin/python tools/asset-library/asset.py build   # regenerate
tools/.venv/bin/python tools/asset-library/asset.py check   # verify source SHA, PNGs and index
tools/.venv/bin/python tools/asset-library/test_asset.py   # isolated importer tests
node tools/asset-library/test-pick.mjs                    # picker + real import, requires local Chrome
node scripts/check-asset-gallery.mjs                       # desktop/mobile integration on the running simulator
```

For a print-quality entry, start with a flat, straight-on scan or an original design file. A larger photo of the crowd only helps if the print itself occupies more pixels.
