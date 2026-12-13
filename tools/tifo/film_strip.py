"""Assemble the film-strip portrait banner of 2026-27-maccabi-stitched-into-memory from cropped panels.

    tools/.venv/bin/python -I tools/tifo/film_strip.py <panels-dir> <out.png> [--panels N]

<panels-dir> holds panel0.png … (each a crop of one portrait of the banner, aspect about 1.25, cut from
a broadcast still: not committed, they are third-party pictures). The real banner is a long film strip:
a dark band, a row of white sprocket holes along its top and bottom edges, grey portraits side by side
between thin dark dividers. Only ten distinct portraits could be read from the footage (two close shots
showed 4 and 6 of them); the banner holds about 20 (26 in the first version of this tool), so the ten are repeated in a fixed order, never twice
next to each other. That is an estimate, not the banner's order, and tifo.json says so.
Each panel is white-balanced to a neutral grey (the stills carry a blue cast from the night light) and
contrast-stretched a little; the real banner is black and white with some yellow and blue shirts.
Output: the strip as RGBA, left to right as the pitch sees it; width/height in metres are printed.
"""
import glob
import os
import sys

import cv2
import numpy as np

PPM = 60                    # px per metre in the output
# Sized from a wide fan photo of the east stand: 20 portraits side by side from the north end to near the
# south end (~124 m between x +57 and -67), each about 6 m wide and 5 m high, so the strip is ~6.3 m with its edges.
# (A first version, 26 portraits of 4.4 x 3.5 m over 117 m, was far too small against the tiers.)
PIC_W, PIC_H = 6.05, 5.05     # a portrait, metres
DIV = 0.15                  # divider between portraits
EDGE = 0.6                  # the sprocket row at the top and at the bottom
ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 3, 7, 1, 8, 5, 2, 9, 4, 6, 0, 8, 2, 6, 1, 9, 5]
PANELS = 20


def balance(tile):
    t = tile.astype(np.float32)
    m = t.reshape(-1, 3).mean(0)
    t *= m.mean() / np.maximum(m, 1)                     # gray-world: remove the night-light cast
    lo, hi = np.percentile(t, 1), np.percentile(t, 99)
    t = np.clip((t - lo) / max(hi - lo, 1) * 255, 0, 255)
    return t.astype(np.uint8)


def main():
    d, out = sys.argv[1], sys.argv[2]
    n = PANELS
    if "--panels" in sys.argv:
        n = int(sys.argv[sys.argv.index("--panels") + 1])
    tiles = [balance(cv2.imread(f)) for f in sorted(glob.glob(os.path.join(d, "panel*.png")))]
    pw, ph = int(PIC_W * PPM), int(PIC_H * PPM)
    dv, ed = int(DIV * PPM), int(EDGE * PPM)
    W = n * (pw + dv)
    H = ph + 2 * ed
    img = np.full((H, W, 3), 22, np.uint8)
    for i in range(n):
        t = cv2.resize(tiles[ORDER[i % len(ORDER)] % len(tiles)], (pw, ph), interpolation=cv2.INTER_AREA)
        x = i * (pw + dv)
        img[ed:ed + ph, x:x + pw] = t
    # sprocket holes: a pale rounded square every 0.5 m along both edges
    step, hw, hh = int(0.7 * PPM), int(0.42 * PPM), int(0.3 * PPM)
    for x in range(int(0.1 * PPM), W - hw, step):
        for y0 in (int((ed - hh) / 2), H - ed + int((ed - hh) / 2)):
            cv2.rectangle(img, (x, y0), (x + hw, y0 + hh), (214, 214, 210), -1, cv2.LINE_AA)
    cv2.imwrite(out, np.dstack([img, np.full((H, W), 255, np.uint8)]))
    print({"widthM": round(W / PPM, 2), "heightM": round(H / PPM, 2), "px": [W, H]})


if __name__ == "__main__":
    main()
