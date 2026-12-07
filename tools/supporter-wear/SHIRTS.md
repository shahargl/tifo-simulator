# Private simulator: wearable shirts

The files in `public/supporter-wear/shirts/*.png` are opaque 512 × 512 sRGB torso wraps. Each is a single tile, with the chest at **u = 0.5**, the back spanning **u = 1 → 0** (left to right when looking at the back), and the neck at the **top of the PNG**. There is no built-in gutter. Sampling well inside the horizontal edges instead of up to the edge texels removes a strip from the middle of the rear design. The manifest supplies matching solid sleeve colours and short-sleeve geometry; the rig does not texture the sleeve badges or cuffs.

`shirts.json` pins the inputs by SHA-256 and records the placement of each photographed face. Print rectangles are original image pixels, `[left, top, right-exclusive, bottom-exclusive]`. `width` is a fraction of face-on chest width; `center` is the horizontal offset in chest half-widths; `top`/`bottom` are fractions of torso height down from the neck. The compiler extracts the ink, sets it on matching cloth, and projects each side onto the simulator's elliptical torso. It never outputs a photograph, a gallery thumbnail or an archive sheet.

The original Against the Scum, Ten Years and Red Army Star wraps are unchanged. Five additional recipes illustrate different source treatments:

- **2021/22 FC home kit:** Recover the dotted bands, Macron mark, club crest, sponsor and lower angled stripes together from the continuous worn textile. Both local official shop photographs show the front. `back: null` means *unknown*, not that the club shirt had a blank back: the simulator shows fabric there without inferring any design.
- **Ultras 99 supporter football shirt:** The shop composite shows two distinct garments, front and reverse. Extract pinstripes, off-centre chest art and small hem label from the left one; the photographed Gothic 99 and rear stripes come from the right one. This is a supporters’ shirt, not a second official club kit.
- **Grey skull, 2008/09:** Match red and charcoal ink separately, retain the small nape skull, and reuse a tiny unprinted fabric swatch for the grey marl, not the rectangular background of either enlargement.
- **Love Hapoel, 2009/10:** Use the small left-chest roundel on the front and the much larger white illustration on the reverse, as shown on the flat garments.
- **Gate Five, 2005/06:** Use the three red lines of Hebrew on the front. The full rear view establishes the red ink; the black-on-white detail inset supplies only its shape.

For the two football shirts, `rows` are measured collar-to-hem cross-sections; their coordinate system is the indicated `space`, scaled to the original photo on sampling. `neckDepth` follows the photographed collar. Red fibres, lighting, hands, model and background are excluded instead of stamping a rectangular crop onto the mesh. The back is always independently sourced or left unmarked.

With the same Python environment as [the offline asset library](../../docs/ASSET_LIBRARY.md):

```sh
tools/.venv/bin/python tools/supporter-wear/build_shirts.py
tools/.venv/bin/python tools/supporter-wear/build_shirts.py --check
# Optional, after packing the wardrobe: compare all baked cells with the final tiles.
tools/.venv/bin/python tools/supporter-wear/build_shirts.py --check-atlas
# Optional, local proof of the compiled pixels: chest and back for each shirt
tools/.venv/bin/python tools/supporter-wear/build_shirts.py --check --preview /tmp/shirt-faces.png
```

The check verifies input fingerprints against both the recipe and the source catalog, compares generated PNG and manifest bytes, and reprojects every face to compare its visible print with the corresponding source ink. An unknown face must contain only fabric. The original, user-supplied [Against the Scum gallery entry](../../asset-sources/uh-against-the-scum-red/recipe.json) is separate and is not an input or output of this compiler.

The shops and historical archive do not grant a redistribution licence. These are private simulator derivatives, not a cleared public apparel pack. The full image URLs, publisher credits and rights notes are in the [Ultras provenance manifest](../../asset-sources/web/ultras/shirt/manifest.json) and the [official club provenance manifest](../../asset-sources/web/club/shirt/manifest.json).
