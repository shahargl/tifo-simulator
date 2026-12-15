"""A flat, plumb sheet from one near-frontal still, for a display whose camera cannot be solved.

    tools/.venv/bin/python tools/tifo/flat_sheet.py <tifo-dir> [element …]   # default: all analysis.flatSheets[]

extract_banner.py rectifies artwork through a solved camera. Some displays are only known from a
photograph taken square-on, with no pitch markings in it (nothing to solve a camera from). This tool
rectifies such a still the simple way: the still is read as an orthographic, frontal view at a stated
scale (pxPerM), and the sheet is hung as a plumb plane at a stated depth, height and lateral centre.
Nothing here is measured from the stadium: scale, depth, height and centre are the caller's estimates
(say how they were reasoned in tifo.json) and the result is `provisional` until a camera solves it.

tifo.json → analysis.flatSheets[]:
    { "element": "pennant",
      "image": "analysis/stills/frames/t0002.00.jpg",
      "groups": [[[u, v], …], …],     # rough outline of every cut-out (a card, the pennant), px of the still
      "skyBelow": 36,                 # pixels darker than this and connected to the still's top rows are
                                      #   sky, never cloth (the gaps between cards, above and beside them)
      "bandPx": 6,                    # GrabCut re-decides this far in and out from each outline
      "pxPerM": 24.5,                 # scale of the still at the sheet
      "pxPerMY": 21.0,                # optional: px per metre upright, if the still is foreshortened (default pxPerM)
      "stand": "south", "centreS": 0.0, # lateral centre of the sheet (the stand's lateral axis, metres)
      "bottomY": 4.6, "inFrontM": 0.5,  # height of the lowest edge; depth in front of the first row
      "texelM": 0.03,
      "depthFromRow": {"row": 25, "inFrontM": 1.5} }   # optional: follow a row's curve instead of one plane
For a pitch-side rail cloth, use "depthFromFence": {"id": "<supporterFence id>", "inFrontM": 0.4}
instead of depthFromRow. The rail's posts set its plan path; bottomY and heightM still set the hems.
A sheet that is drawn rather than photographed (a redrawn manuela): "artwork" (an RGBA png, left to
right as the viewer reads it from the pitch, whichever stand it hangs in), "widthM" and "heightM" in place of image/groups/skyBelow/pxPerM, and
"kind": "manuela" with "heldTopM" (the top edge this far down is held by the fans behind it).
"""
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from extract_banner import OUTWARD, finish_artwork, grid_mesh, save  # noqa: E402


def sky_mask(img, thresh, rows=40):
    v = cv2.GaussianBlur(img, (0, 0), 1.2).max(2)
    dark = (v < thresh).astype(np.uint8)
    _, lab = cv2.connectedComponents(dark)
    seeds = np.unique(lab[:rows][dark[:rows] > 0])
    return np.isin(lab, seeds[seeds > 0])


def cutout_mask(img, cfg):
    band = cfg.get("bandPx", 6)
    k = np.ones((2 * band + 1, 2 * band + 1), np.uint8)
    poly = np.zeros(img.shape[:2], np.uint8)
    for g in cfg["groups"]:
        cv2.fillPoly(poly, [np.array(g, np.int32)], 255)
    mask = np.full(img.shape[:2], cv2.GC_BGD, np.uint8)
    mask[cv2.dilate(poly, k) > 0] = cv2.GC_PR_BGD
    mask[poly > 0] = cv2.GC_PR_FGD
    mask[cv2.erode(poly, k) > 0] = cv2.GC_FGD
    if cfg.get("skyBelow"):
        mask[sky_mask(img, cfg["skyBelow"])] = cv2.GC_BGD
    bg, fg = np.zeros((1, 65)), np.zeros((1, 65))
    cv2.grabCut(img, mask, None, bg, fg, 6, cv2.GC_INIT_WITH_MASK)
    m = ((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)).astype(np.uint8) * 255
    return cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))


def build(tifo_dir, tifo, seats, cfg):
    element = cfg["element"]
    if "artwork" in cfg:
        rgba_in = cv2.imread(os.path.join(tifo_dir, cfg["artwork"]), cv2.IMREAD_UNCHANGED)
        if rgba_in.shape[2] == 3:
            rgba_in = np.dstack([rgba_in, np.full(rgba_in.shape[:2], 255, np.uint8)])
        width, height, ppm = cfg["widthM"], cfg["heightM"], None
        # the sheet's texture runs from the +s edge to the -s edge, and the viewer facing the stand from the pitch
        # has +s on the left for the south and east stands, on the right for the north and west: the artwork is
        # drawn as the viewer reads it, so flip it for the stands where +s is on the right
        if cfg["stand"] in ("north", "west"):
            rgba_in = rgba_in[:, ::-1].copy()
    else:
        img = cv2.imread(os.path.join(tifo_dir, cfg["image"]))
        m = cutout_mask(img, cfg)
        adir = os.path.dirname(os.path.dirname(os.path.join(tifo_dir, cfg["image"])))
        os.makedirs(os.path.join(adir, "masks"), exist_ok=True)
        cv2.imwrite(os.path.join(adir, "masks", f"{os.path.basename(cfg['image'])[:-4]}-{element}.png"), m)
        ys, xs = np.nonzero(m)
        x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
        ppm = cfg["pxPerM"]
        ppmy = cfg.get("pxPerMY", ppm)  # a still looked down on (foreshortened) has fewer px per metre upright
        width, height = (x1 - x0) / ppm, (y1 - y0) / ppmy
    axis, sign = OUTWARD[cfg["stand"]]
    lat = 2 if axis == 0 else 0
    # the plane stands just in front of the first row of the stand, across the sheet
    P = np.array(seats["position"], float).reshape(-1, 3)
    sel = np.array([s == cfg["stand"] for s in seats["stand"]])
    d_all, s_all = sign * P[sel][:, axis], P[sel][:, lat]
    s_mid = cfg.get("centreS", 0.0)
    near = np.abs(s_all - s_mid) < width / 2
    front = float(np.percentile(d_all[near], 0.5))
    d0 = cfg.get("d", front - cfg.get("inFrontM", 0.5))
    s0, s1 = s_mid - width / 2, s_mid + width / 2
    t0 = cfg["bottomY"]
    t1 = t0 + height
    texM = cfg.get("texelM", 0.03)
    W, H = int((s1 - s0) / texM), int((t1 - t0) / texM)
    Sg, Tg = np.meshgrid(np.linspace(s1, s0, W), np.linspace(t1, t0, H))  # column 0 is the east (+s) edge, image left
    # image left is +s (the viewer faces the stand from the pitch)
    if ppm is None:
        mx = ((s1 - Sg) / (s1 - s0) * (rgba_in.shape[1] - 1)).astype(np.float32)
        my = ((t1 - Tg) / (t1 - t0) * (rgba_in.shape[0] - 1)).astype(np.float32)
        samp = cv2.remap(rgba_in, mx, my, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)
        rgba = samp
        alpha = samp[..., 3]
    else:
        mx = ((x0 + x1) / 2 - (Sg - s_mid) * ppm).astype(np.float32)
        my = (y1 - (Tg - t0) * ppmy).astype(np.float32)
        rgb = cv2.remap(img, mx, my, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
        alpha = cv2.remap(m, mx, my, cv2.INTER_LINEAR, borderValue=0)
        alpha = cv2.GaussianBlur(alpha, (3, 3), 0)
        art = finish_artwork(rgb, alpha)
        rgba = np.dstack([art, alpha])

    # "depthFromRow": {"row": 25, "inFrontM": 1.5}: the sheet follows the stand's curve instead of one plane,
    # hung that far in front of the given row's seats along its length (a strip between two tiers of a
    # bowl whose ends come closer to the pitch than its middle)
    dfr = cfg.get("depthFromRow")
    fence = cfg.get("depthFromFence")
    if fence:
        if dfr:
            raise ValueError(f"{element}: choose either a fence or a row for the depth")
        root = os.path.join(os.path.dirname(__file__), "..", "..")
        with open(os.path.join(root, "stadiums", tifo["stadium"], "stadium.json")) as f:
            fences = json.load(f)["structures"]["supporterFences"]
        posts = np.array(next(f["top"] for f in fences if f["id"] == fence["id"]), float)
        if posts[-1, lat] < posts[0, lat]:
            posts = posts[::-1]
        if not np.all(np.diff(posts[:, lat]) > 0) or s0 < posts[0, lat] or s1 > posts[-1, lat]:
            raise ValueError(f"{element}: sheet must lie on a monotone run of the named fence")

        def depth(S):
            return np.interp(S, posts[:, lat], sign * posts[:, axis]) - fence["inFrontM"]
    elif dfr:
        ids = seats["ids"]
        pick = [i for i, sid in enumerate(ids) if seats["stand"][i] == cfg["stand"] and sid.split("-")[1] == str(dfr["row"])]
        sa = P[pick][:, lat]
        da = sign * P[pick][:, axis]
        o = np.argsort(sa)
        sa, da = sa[o], da[o]
        k = 9  # moving median over neighbouring seats: aisles and the odd seat don't kink the sheet
        dm = np.array([np.median(da[max(0, j - k):j + k + 1]) for j in range(len(da))])

        def depth(S):
            return np.interp(S, sa, dm) - dfr.get("inFrontM", 1.5)
    else:
        def depth(S):
            return d0 + 0 * np.asarray(S)

    def Pfun(S, T):
        out = np.zeros(np.broadcast(S, T).shape + (3,))
        out[..., axis] = sign * depth(S)
        out[..., lat] = S
        out[..., 1] = T
        return out

    held = cfg.get("heldTopM", 0.0)

    def support(t):  # 1 where the fans hold the top edge, 0 where the cloth hangs free
        return float(np.clip(1 - (t1 - t) / held, 0, 1)) if held else 0.0

    C = np.zeros(3)  # a point on the pitch: quads wind to face it
    pos, uvs, sts, sup, tri = grid_mesh(None, Pfun, s0, s1, t0, t1, alpha, cfg.get("meshStepM", 0.25), True, support, C)
    size = {"widthM": round(float(width), 1), "lengthM": round(float(height), 1),
            "bottomY": round(float(t0), 1), "topY": round(float(t1), 1)}
    save(tifo_dir, element, cfg.get("kind", "dropBanner"), rgba, pos, uvs, sts, sup, tri,
         {"size": size, "ropes": [], "source": {"flatSheet": {k: v for k, v in cfg.items() if k != "groups"}},
          "texelM": texM})
    print(f"{element}: {W}x{H} texels, sheet {width:.1f} x {height:.1f} m; "
          f"s {s0:.1f}..{s1:.1f}, y {t0:.1f}..{t1:.1f}; {len(pos)} vertices; "
          f"depth {depth(s0):.2f} / {depth(s_mid):.2f} / {depth(s1):.2f} at the ends and middle")


def main():
    tifo_dir = sys.argv[1]
    only = set(sys.argv[2:])
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    tifo = json.load(open(os.path.join(tifo_dir, "tifo.json")))
    seats = json.load(open(os.path.join(root, "stadiums", tifo["stadium"], "derived", "seats3d.json")))
    for cfg in tifo.get("analysis", {}).get("flatSheets", []):
        if not only or cfg["element"] in only:
            build(tifo_dir, tifo, seats, cfg)


if __name__ == "__main__":
    main()
