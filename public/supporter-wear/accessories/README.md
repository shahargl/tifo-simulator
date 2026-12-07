# Hapoel native crowd accessories

Select **Hapoel home match** and look at the occupied seats, particularly the north end. These are native crowd garments, not photo-mode overlays.

- The 2007–08 red UHTA beanie uses actual rib knit and the embroidered quartered shield from the archive close-up. The shield faces forward on all three native body LODs. A stable 72% sample of already-red hats receives it; the generator does not add more hats or change anyone's hat colour.
- Two shoulder-draped, fringed scarves use the Ultras Hapoel *Graffiti* and *Ein Li Grush* shop textiles. Their print follows the left tail, the neck, and the right tail continuously. The sample is 21% in the north stand and 10% elsewhere; those shares are scene variety, not measured historical attendance. The scarf follows the torso when seated or moving. No scarf occupies a hand or overrides a tifo assignment.
- To specify one fan explicitly, use `hat: 'red', beanie: 'uhta'` and/or `neckScarf: 'graffiti' | 'lyric'`. An absent garment field retains the old appearance. Hand-held `prop: 'scarf'` keeps its existing authored colour/white stripe pattern. A missing image leaves the persona's hat colour and a red/white neck scarf visible.

`sources.json` records each local original, checksum, credit, source URLs, rights notes and atlas rectangle (pixels from top left). The original photographers/designers did not provide an open redistribution licence. Only the derived atlas is loaded at runtime.

From the project root:

```sh
uv run --with pillow==12.2.0 tools/asset-library/build_accessory_wear.py
node --import tsx --test src/crowd/accessories.test.ts
node src/crowd/detailed-body.browser.mjs
```

Set `ACCESSORY_SHOT=/tmp/supporter-wear.png` on the last command to save the real WebGL close-up used for visual inspection.
