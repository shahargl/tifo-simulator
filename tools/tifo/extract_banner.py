"""Rebuild a tifo's banners in 3D from a solved video frame: geometry, and artwork as real cloth.

    tools/.venv/bin/python tools/tifo/extract_banner.py <tifo-dir> [element …]   # default: all banners

Drop banners (tifo.json → analysis.banners[]), for example
    { "element": "figure", "pose": "analysis/<stem>/poses/t0182.00.json",
      "box": [500, 60, 1560, 700],          # region the banner is inside (px of the pose's frame)
      "sure": [[800, 450, 1000, 650], …],   # rectangles certainly on the banner ("surePolys": polygons)
      "notBanner": [[[u, v], …], …],         # polygons certainly not (sky/wall seen through gaps)
      "wallSample": [380, 250, 480, 320],   # a patch of bare wall/roof the banner may overlap
      "redBelow": 600,                      # below this row, saturated red is front-banner lettering
      "heldAt": 2.25,                       # m above the treads where the fans hold it
      "hangM": 2.5,                         # how far the bottom edge may hang down in front of the first row
      "texFrames": [[224, 266], [272, 306]],# video seconds to read the artwork from (one camera, same shot)
      "surface": {"pairs": "analysis/<stem>/triangulated/figure-pairs.json"}   # optional, see 2b
    }
      "outline": [[[u, v], …]],              # optional: hand-traced outline seeds GrabCut instead of the
                                            #   colour rule (box/sure/wallSample/redBelow then unused)
      "lattice": [{"poly": [[u, v], …], "minL": 150}],  # optional: open-work cells (see apply_lattice)
      "surface": {"plane": {"inFrontM": 0.3, "leanDeg": 0, "bottomY": 2.0}}  # optional: one view only, a
                                            #   flat sheet; bottomY lifts it so the held edge is at that height
Front banners (analysis.occluders[] whose element is a frontBanner): a polygon in the pose's frame,
and optionally "planeD", the measured depth of the plane it hangs in (else: row 7 minus inFrontM, or
"row" minus inFrontM), and "texEvery" (default 2): use every n-th extracted frame of texFrames; 1 for a
short shot where people stand in front of the cloth.
Manuelas (the same occluder entries, for a manuela element) hang on the front edge of the stand
instead of in one plane: at each point along the stand, on the pitch side of whatever is frontmost
there, a supporter fence (stadium.json structures.supporterFences, "fenceGapM" in front of its top
tube, default 0.15), the first row of seats ("inFrontM" in front of it, default 0.45), or the walls
of a stair down from a raised portal where they rise above the cloth's bottom. Where the
stand front steps (a fence in front of one block, a raised first row next to it) the cloth is pulled
taut across: straight in front of whatever stands furthest out, never folded back into a recess.
Its top edge is held ("heldM", default 0.3 of cloth): the fans behind it hold it up. "planeD" or
"row" still hang it in that plane.

1. Segmentation (drop banners): GrabCut seeded by "the banner is greyscale, the crowd is red",
   sure-foreground rectangles, and the smooth bare wall as sure background.
2. Geometry. A drop banner is one smooth sheet: carried over the fans' heads along the rake (the
   stand's median tread height per depth, smoothed, plus heldAt), lifted over anything in the stand it
   has to clear (the capo stage, from seats3d.json obstacles), bent round onto the rear wall, and
   hoisted up it on ropes. The sheet is ruled across the stand, so a camera ray meets it in one 2D
   intersection with the profile curve. A front banner hangs flat on the front of the tier.
2b. Measured geometry (preferred). With "surface", the sheet's shape comes from points on it
   triangulated in two solved frames (hand-matched features, see triangulate.py / joint_solve.py):
   a smooth depth field d(y, s) = quadratic in height and across, fitted robustly. The texture
   coordinates are then (s, y): across and height, exact for a near-vertical sheet. This is what the
   Gate 4–5 figure needed — it hangs nearly vertically at the front of the stand, not over the rake.
3. Artwork, rectified. The texture lives in the sheet's own coordinates (across x along, 2.5 cm
   per texel), so it is undistorted from any viewpoint. Each texel is projected into the reference
   frame, and through the shot's homographies into every frame in texFrames. Zoomed frames win
   where they cover; the rest is the median of the normal frames. The result is levelled (the night
   floodlight taken out, so the app's lighting lights it) and sharpened.

Writes:
  analysis/<stem>/masks/<frame>-<element>.png  mask in the reference frame (sample_seats.py uses it)
  design/<element>.png                         rectified RGBA artwork
  design/<element>.mesh.json                   { kind, texture, size, positions, uvs, indices,
                                                 support, st, ropes }
"""
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from sample_seats import camera, homography, project  # noqa: E402

OUTWARD = {"north": (0, 1), "south": (0, -1), "east": (2, 1), "west": (2, -1)}  # (world axis, sign)


def segment_outline(img, cfg):
    """GrabCut seeded by a hand-traced outline instead of a colour rule: certain inside a band
    "outlineBandPx" in from the trace, certain outside the same band out from it, and left for GrabCut
    in between. For banners the colour rule can't separate (a red figure over red streamers)."""
    band = cfg.get("outlineBandPx", 10)
    k = np.ones((2 * band + 1, 2 * band + 1), np.uint8)
    poly = np.zeros(img.shape[:2], np.uint8)
    for o in cfg["outline"]:
        cv2.fillPoly(poly, [np.array(o, np.int32)], 255)
    mask = np.full(img.shape[:2], cv2.GC_BGD, np.uint8)
    mask[cv2.dilate(poly, k) > 0] = cv2.GC_PR_BGD
    mask[poly > 0] = cv2.GC_PR_FGD
    mask[cv2.erode(poly, k) > 0] = cv2.GC_FGD
    for p in cfg.get("notBanner", []):
        cv2.fillPoly(mask, [np.array(p, np.int32)], int(cv2.GC_BGD))
    bg, fg = np.zeros((1, 65)), np.zeros((1, 65))
    cv2.grabCut(img, mask, None, bg, fg, 6, cv2.GC_INIT_WITH_MASK)
    m = ((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(m)
    m = (lab == 1 + np.argmax(st[1:, cv2.CC_STAT_AREA])).astype(np.uint8) * 255
    inv = 255 - m
    n, lab, st, _ = cv2.connectedComponentsWithStats(inv)
    for j in range(1, n):
        if st[j, cv2.CC_STAT_AREA] < cfg.get("fillHolesPx", 20000):
            m[lab == j] = 255
    return m


def apply_lattice(img, m, cfg):
    """"lattice": [{"poly": [[u, v], …], "minL": 150}] — open-work parts of a sheet (a grill, a
    window frame): inside poly only the light bars (grown by "barPadPx" to take in their ink outline) are cloth, the dark cells are holes you see the
    stand (and the flares lit behind) through."""
    L = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)[:, :, 0]
    for lat in cfg.get("lattice", []):
        inside = np.zeros_like(m)
        cv2.fillPoly(inside, [np.array(lat["poly"], np.int32)], 255)
        bars = (L >= lat.get("minL", 150)).astype(np.uint8) * 255
        bars = cv2.morphologyEx(bars, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
        pad = lat.get("barPadPx", 0)  # the dark ink outline drawn round each bar is cloth too
        if pad:
            bars = cv2.dilate(bars, np.ones((2 * pad + 1, 2 * pad + 1), np.uint8))
        m = np.where(inside > 0, np.minimum(m, bars), m).astype(np.uint8)
    return m


def segment(img, cfg):
    if "outline" in cfg:
        m = apply_lattice(img, segment_outline(img, cfg), cfg)
        for poly in cfg.get("notBanner", []):  # last, so hole filling can't close them again
            cv2.fillPoly(m, [np.array(poly, np.int32)], 0)
        return m
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    mu = cv2.blur(g, (9, 9))
    sd = np.sqrt(np.maximum(cv2.blur(g * g, (9, 9)) - mu * mu, 0))
    x0, y0, x1, y1 = cfg["box"]
    box = np.zeros(img.shape[:2], bool)
    box[y0:y1, x0:x1] = True
    mask = np.full(img.shape[:2], cv2.GC_BGD, np.uint8)
    mask[box] = cv2.GC_PR_BGD
    mask[box & (hsv[:, :, 1] < 60)] = cv2.GC_PR_FGD
    if "wallSample" in cfg:
        a, b, c, d = cfg["wallSample"]
        wall = np.median(img[b:d, a:c].reshape(-1, 3), 0)
        dist = np.linalg.norm(img.astype(float) - wall, axis=2)
        mask[box & (dist < 14) & (sd < 3)] = cv2.GC_BGD
    if "redBelow" in cfg:
        rb = cfg["redBelow"]
        red = np.zeros_like(box)
        red[rb:] = hsv[rb:, :, 1] > 90
        mask[box & red] = cv2.GC_BGD
    for a, b, c, d in cfg.get("sure", []):
        mask[b:d, a:c] = cv2.GC_FGD
    for poly in cfg.get("surePolys", []):
        cv2.fillPoly(mask, [np.array(poly, np.int32)], int(cv2.GC_FGD))
    for poly in cfg.get("notBanner", []):  # gaps the colour model can't tell from cloth (grey wall seen between the arms)
        cv2.fillPoly(mask, [np.array(poly, np.int32)], int(cv2.GC_BGD))
    bg, fg = np.zeros((1, 65)), np.zeros((1, 65))
    cv2.grabCut(img, mask, None, bg, fg, 6, cv2.GC_INIT_WITH_MASK)
    m = ((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(m)
    m = (lab == 1 + np.argmax(st[1:, cv2.CC_STAT_AREA])).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((21, 21), np.uint8))
    for poly in cfg.get("notBanner", []):
        cv2.fillPoly(m, [np.array(poly, np.int32)], 0)
    # fill holes smaller than a few square metres (dark folds misread as wall)
    inv = 255 - m
    n, lab, st, _ = cv2.connectedComponentsWithStats(inv)
    for k in range(1, n):
        if st[k, cv2.CC_STAT_AREA] < cfg.get("fillHolesPx", 20000):
            m[lab == k] = 255
    for poly in cfg.get("surePolys", []):
        cv2.fillPoly(m, [np.array(poly, np.int32)], 255)
    for poly in cfg.get("notBanner", []):
        cv2.fillPoly(m, [np.array(poly, np.int32)], 0)
    return apply_lattice(img, m, cfg)


class Frame:
    """The stand seen from one solved camera: world <-> (d, y, s) and projection."""

    def __init__(self, stand, cam):
        self.axis, self.sign = OUTWARD[stand]
        self.lat = 2 if self.axis == 0 else 0
        self.cam = cam

    def world(self, d, y, s):
        P = np.zeros(np.broadcast(d, y, s).shape + (3,))
        P[..., self.axis] = self.sign * d
        P[..., self.lat] = s
        P[..., 1] = y
        return P

    def dys(self, P):
        return self.sign * P[..., self.axis], P[..., 1], P[..., self.lat]

    def rays(self, u, v):
        f, w, h, R, C = self.cam
        d = np.stack([(u - w / 2) / f, (v - h / 2) / f, np.ones_like(u)], -1) @ R
        return C, d / np.linalg.norm(d, axis=-1, keepdims=True)


def smooth1d(y, sigma_cells):
    k = int(sigma_cells * 3) * 2 + 1
    x = np.arange(k) - k // 2
    w = np.exp(-0.5 * (x / sigma_cells) ** 2)
    w /= w.sum()
    yp = np.pad(y, k // 2, mode="edge")
    return np.convolve(yp, w, mode="valid")


def chaikin(pts, n=4):
    for _ in range(n):
        a, b = pts[:-1], pts[1:]
        q = 0.75 * a + 0.25 * b
        r = 0.25 * a + 0.75 * b
        pts = np.vstack([pts[:1], np.column_stack([q, r]).reshape(-1, 2), pts[-1:]])
    return pts


def sheet_profile(fr, seats, stand, s_range, held, hang, obstacles, step=0.05):
    """Profile curve (d, y) of a drop banner across [s_range], resampled by arc length."""
    P = np.array(seats["position"], float).reshape(-1, 3)
    sel = np.array([st == stand for st in seats["stand"]])
    d, y, s = fr.dys(P[sel])
    near = (s > s_range[0] - 3) & (s < s_range[1] + 3)
    d, y = d[near], y[near]
    cell = 0.25
    d0, d1 = np.percentile(d, 1), np.percentile(d, 99.7)
    bins = np.arange(d0, d1 + cell, cell)
    med = np.array([np.median(y[(d >= b) & (d < b + cell)]) if ((d >= b) & (d < b + cell)).any() else np.nan for b in bins])
    ok = ~np.isnan(med)
    med = np.interp(bins, bins[ok], med[ok])
    need = np.maximum.accumulate(med) + held
    # clear obstacles the banner passes over (their whole depth, if they overlap the banner across)
    for ob in obstacles:
        fp = np.array(ob["footprint"])
        W = fr.world(np.zeros(len(fp)), np.zeros(len(fp)), np.zeros(len(fp)))
        W[:, 0], W[:, 2] = fp[:, 0], fp[:, 1]
        od, _, os_ = fr.dys(W)
        if os_.max() < s_range[0] or os_.min() > s_range[1]:
            continue
        inside = (bins >= od.min() - 0.3) & (bins <= od.max() + 0.3)
        top = max(ob["top"]) if isinstance(ob["top"], (list, tuple)) else ob["top"]  # a stair: [high end, low end]
        need[inside] = np.maximum(need[inside], top + 0.35)
    prof = need.copy()
    for _ in range(12):  # smooth upper envelope: never below what it must clear
        prof = np.maximum(smooth1d(prof, 1.2 / cell), need)
    prof = smooth1d(prof, 0.5 / cell)
    prof = np.maximum(prof, need - 0.02)
    d_wall = d1 + 0.4
    front = prof[0]
    pts = [[d0 - 0.3, front - hang], [d0 - 0.3, front]]
    pts += [[b, yv] for b, yv in zip(bins, prof)]
    pts += [[d_wall, prof[-1] + 0.4], [d_wall, prof[-1] + 1.5], [d_wall, 45.0]]
    curve = chaikin(np.array(pts, float), 4)
    seg = np.linalg.norm(np.diff(curve, axis=0), axis=1)
    t = np.concatenate([[0], np.cumsum(seg)])
    tt = np.arange(0, t[-1], step)
    cd = np.interp(tt, t, curve[:, 0])
    cy = np.interp(tt, t, curve[:, 1])
    rake = (tt >= np.interp(d0, curve[:, 0], t)) & (cd < d_wall - 0.5)
    return {"t": tt, "d": cd, "y": cy, "rake": rake, "dWall": d_wall, "dFront": d0}


def intersect_profile(fr, prof, C, D):
    """First hit of rays (C, D[N,3]) with the ruled sheet: returns t (arc length) and s, NaN on miss."""
    Cd, Cy, Cs = fr.dys(C[None])
    Cd, Cy, Cs = float(Cd[0]), float(Cy[0]), float(Cs[0])
    Dd, Dy, Ds = fr.dys(D)
    A = np.stack([prof["d"][:-1], prof["y"][:-1]], 1)
    B = np.stack([prof["d"][1:], prof["y"][1:]], 1)
    E = B - A  # segments
    # C + lam*D = A + mu*E  →  2x2 solve per (ray, segment)
    den = Dd[:, None] * E[None, :, 1] - Dy[:, None] * E[None, :, 0]
    wx = A[None, :, 0] - Cd
    wy = A[None, :, 1] - Cy
    with np.errstate(divide="ignore", invalid="ignore"):
        lam = (wx * E[None, :, 1] - wy * E[None, :, 0]) / den
        mu = (wx * Dy[:, None] - wy * Dd[:, None]) / den
    ok = (lam > 0.5) & (mu >= 0) & (mu <= 1)
    lam = np.where(ok, lam, np.inf)
    k = np.argmin(lam, axis=1)
    lk = lam[np.arange(len(k)), k]
    hit = np.isfinite(lk)
    t = np.full(len(k), np.nan)
    s = np.full(len(k), np.nan)
    seglen = np.linalg.norm(E, axis=1)
    t[hit] = prof["t"][k[hit]] + mu[np.arange(len(k)), k][hit] * seglen[k[hit]]
    s[hit] = Cs + lk[hit] * Ds[hit]
    return t, s


def frame_stack(tifo_dir, adir, pose, ranges, ref_img, overlay_boxes, every=2):
    """Reference frame plus frames from the given time ranges (every `every`th extracted frame), each
    with its homography from the reference."""
    H_, W_ = ref_img.shape[:2]
    fmask = np.full((H_, W_), 255, np.uint8)
    for x0, y0, x1, y1 in overlay_boxes:
        fmask[int(y0 * H_):int(y1 * H_), int(x0 * W_):int(x1 * W_)] = 0
    sift = cv2.SIFT_create(4000)
    matcher = cv2.BFMatcher()
    ref_kp, ref_des = sift.detectAndCompute(cv2.cvtColor(ref_img, cv2.COLOR_BGR2GRAY), fmask)
    out = [(ref_img, np.eye(3), 1.0)]
    names = sorted(f for f in os.listdir(os.path.join(adir, "frames")) if f.endswith(".jpg"))
    for a, b in ranges:
        pick = [f for f in names if a <= float(f[1:-4]) <= b and f != pose["frame"]][::every]
        for f in pick:
            img = cv2.imread(os.path.join(adir, "frames", f))
            H, inl = homography(ref_kp, ref_des, cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), sift, matcher, fmask)
            if H is None or inl < 150:
                continue
            out.append((img, H, float(np.sqrt(abs(np.linalg.det(H[:2, :2]))))))
    return out, fmask


def align_to_reference(samples, valid):
    """Warp every frame's rectified sample onto the reference's (samples[0]) with dense optical flow.

    The homographies register the camera, not the cloth: over a minute the sheet sways and the arms
    swing, and a plain median of the frames smears whatever moved. Flow on contrast-normalised luma
    (DIS) takes the residual cloth motion out first, so the median only removes noise and players.
    """
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    luma = lambda im: clahe.apply(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY))
    ref = luma(samples[0])
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    h, w = ref.shape
    gx, gy = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    out_s, out_v = [samples[0]], [valid[0]]
    for im, ok in zip(samples[1:], valid[1:]):
        im2 = im.copy()
        im2[~ok] = samples[0][~ok]  # outside this frame: don't let the border drive the flow
        flow = dis.calc(ref, luma(im2), None)
        mx, my = gx + flow[..., 0], gy + flow[..., 1]
        out_s.append(cv2.remap(im, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE))
        out_v.append(cv2.remap(ok.astype(np.uint8), mx, my, cv2.INTER_NEAREST, borderValue=0) > 0)
    return out_s, out_v


def rectify(P, fr, stack, fmask, align=True):
    """Sample the artwork at world points P[h,w,3] from every frame; zoomed frames win where they cover."""
    h, w = P.shape[:2]
    uv, z = project(P.reshape(-1, 3), fr.cam)
    uv = uv.reshape(h, w, 2).astype(np.float32)
    zooms = np.array([zm for _, _, zm in stack])
    samples, valid = [], []
    for img, H, zm in stack:
        m = cv2.perspectiveTransform(uv.reshape(-1, 1, 2), H).reshape(h, w, 2)
        mx, my = m[..., 0].astype(np.float32), m[..., 1].astype(np.float32)
        ih, iw = img.shape[:2]
        ok = (mx > 2) & (my > 2) & (mx < iw - 3) & (my < ih - 3)
        okl = ok.copy()
        okl[ok] = fmask[my[ok].astype(int), mx[ok].astype(int)] > 0
        samples.append(cv2.remap(img, mx, my, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE))
        valid.append(okl)
    if align and len(samples) > 1:
        samples, valid = align_to_reference(samples, valid)
    S = np.stack(samples).astype(np.float32)
    V = np.stack(valid)
    zoomed = zooms > 1.15
    out = np.zeros((h, w, 3), np.float32)
    for group in (~zoomed, zoomed):  # normal frames first, zoomed ones overwrite where they have >= 3 views
        if not group.any():
            continue
        Sg = np.where(V[group][..., None], S[group], np.nan)
        cnt = V[group].sum(0)
        med = np.nanmedian(Sg, axis=0)
        use = cnt >= (3 if group is zoomed else 1)
        out[use] = med[use]
    return out, uv


def finish_artwork(rgb, alpha, black=48, white=232, gamma=0.88):
    """Level the night-lit artwork to reflectance, lift the washed-out colour a little, sharpen.

    The texture is albedo, so it is levelled to what paint on cloth reflects, not to the full range:
    the darkest paint to sRGB `black` (48 ≈ 3% reflectance — black paint on fabric is 3–5%; mapping
    it to near 0 made the hair and jacket a hole once the renderer's tone curve crushed the toe),
    the white cloth to `white` (≈80%), with a slight mid-tone lift (`gamma`) for the same reason."""
    m = alpha > 0.5
    Y = rgb[..., 0] * 0.114 + rgb[..., 1] * 0.587 + rgb[..., 2] * 0.299
    lo, hi = np.percentile(Y[m], 1), np.percentile(Y[m], 99.5)
    n = np.clip((rgb - lo) / max(hi - lo, 1), 0, 1) ** gamma
    out = n * (white - black) + black
    hsv = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[..., 1] = np.clip(hsv[..., 1] * 1.25, 0, 255)
    out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)
    out = cv2.bilateralFilter(out, 5, 18, 3)
    blur = cv2.GaussianBlur(out, (0, 0), 1.4)
    out = np.clip(out + 0.8 * (out - blur), 0, 255).astype(np.uint8)
    return out


def grid_mesh(fr, Pfun, s0, s1, t0, t1, alpha, step, flip_u, support_fun, C):
    ns = int(np.ceil((s1 - s0) / step)) + 1
    nt = int(np.ceil((t1 - t0) / step)) + 1
    S, T = np.meshgrid(np.linspace(s0, s1, ns), np.linspace(t0, t1, nt))
    P = Pfun(S, T)
    U = (S - s0) / (s1 - s0)
    if flip_u:
        U = 1 - U
    V = (T - t0) / (t1 - t0)
    # keep cells that touch the artwork
    ah, aw = alpha.shape
    cell = np.zeros((nt - 1, ns - 1), bool)
    for i in range(nt - 1):
        r0 = int((1 - V[i + 1, 0]) * (ah - 1))
        r1 = int((1 - V[i, 0]) * (ah - 1)) + 1
        band = alpha[max(r0 - 2, 0):min(r1 + 2, ah)]
        if not band.size:
            continue
        colmax = band.max(0)
        for j in range(ns - 1):
            c0 = int(min(U[0, j], U[0, j + 1]) * (aw - 1))
            c1 = int(max(U[0, j], U[0, j + 1]) * (aw - 1)) + 1
            cell[i, j] = colmax[max(c0 - 2, 0):min(c1 + 2, aw)].max() > 8
    vid = -np.ones((nt, ns), int)
    pos, uvs, sts, sup, idx = [], [], [], [], []
    for i in range(nt - 1):
        for j in range(ns - 1):
            if not cell[i, j]:
                continue
            q = []
            for a, b in ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)):
                if vid[a, b] < 0:
                    vid[a, b] = len(pos)
                    pos.append(P[a, b])
                    uvs.append([U[a, b], V[a, b]])
                    sts.append([S[a, b] - s0, T[a, b] - t0])
                    sup.append(support_fun(T[a, b]))
                q.append(int(vid[a, b]))
            idx.append(q)
    pos = np.array(pos)
    idx = np.array(idx)
    # wind every quad so its normal faces the camera side (the pitch)
    tri = []
    for q in idx:
        a, b, c, d = q
        n = np.cross(pos[b] - pos[a], pos[d] - pos[a])
        front = np.dot(n, C - pos[a]) > 0
        tri += [a, b, c, a, c, d] if front else [a, c, b, a, d, c]
    return pos, np.array(uvs), np.array(sts), np.array(sup), tri


def save(tifo_dir, element, kind, rgba, pos, uvs, sts, sup, tri, extra):
    os.makedirs(os.path.join(tifo_dir, "design"), exist_ok=True)
    cv2.imwrite(os.path.join(tifo_dir, "design", f"{element}.png"), rgba)
    r = lambda a, k: [round(float(v), k) for v in np.asarray(a).ravel()]
    mesh = {
        "element": element,
        "kind": kind,
        "texture": f"{element}.png",
        "positions": r(pos, 3),
        "uvs": r(uvs, 5),
        "st": r(sts, 3),
        "support": r(sup, 2),
        "indices": [int(i) for i in tri],
        **extra,
    }
    json.dump(mesh, open(os.path.join(tifo_dir, "design", f"{element}.mesh.json"), "w"))


def triangulated_points(tifo_dir, pairs_rel, fr):
    """Triangulate a pairs file (two solved frames) into (d, y, s) of the stand frame, with weights."""
    from triangulate import camera as cv_camera, proj_matrix  # OpenCV-convention cameras

    pj = json.load(open(os.path.join(tifo_dir, pairs_rel)))
    vdir = os.path.dirname(os.path.dirname(os.path.join(tifo_dir, pairs_rel)))
    mats = []
    for f in pj["frames"]:
        pose = json.load(open(os.path.join(vdir, "poses", f"{f}.json")))
        mats.append(proj_matrix(*cv_camera(pose["solution"], pose["size"])))
    a = np.array([q["a"] for q in pj["pairs"]], float)
    b = np.array([q["b"] for q in pj["pairs"]], float)
    X = cv2.triangulatePoints(mats[0], mats[1], a.T, b.T)
    X = (X[:3] / X[3]).T
    w = np.array([q.get("weight", 1.0) for q in pj["pairs"]])
    d, y, s = fr.dys(X)
    return d, y, s, w, [q["id"] for q in pj["pairs"]]


class DepthField:
    """d(y, s): the sheet's depth into the stand as a smooth quadratic of height and across."""

    def __init__(self, d, y, s, w):
        self.y0, self.s0 = float(np.median(y)), float(np.median(s))
        self.ys, self.ss = max(float(np.ptp(y)), 1.0), max(float(np.ptp(s)), 1.0)
        A = self._basis(y, s)
        wt = w.copy()
        for _ in range(8):  # iteratively reweighted least squares (Huber, 0.4 m)
            c, *_ = np.linalg.lstsq(A * wt[:, None], d * wt, rcond=None)
            r = d - A @ c
            wt = w * np.minimum(1.0, 0.4 / np.maximum(np.abs(r), 1e-6))
        self.c = c
        self.resid = r

    def _basis(self, y, s):
        Y = (np.asarray(y) - self.y0) / self.ys
        S = (np.asarray(s) - self.s0) / self.ss
        return np.stack([np.ones_like(Y), Y, S, Y * Y, S * S, Y * S], -1)

    limit = None  # optional dmax(y): the sheet may not go deeper than this (the crowd is there)

    def __call__(self, y, s):
        d = self._basis(y, s) @ self.c
        if self.limit is not None:
            m = self.limit(np.asarray(y, float))
            k = 0.25  # soft minimum over ~25 cm, so the sheet bends instead of creasing
            d = -k * np.logaddexp(-d / k, -m / k)
        return d

    def grad(self, y, s, e=0.02):
        y, s = np.asarray(y, float), np.asarray(s, float)
        return (self(y + e, s) - self(y - e, s)) / (2 * e), (self(y, s + e) - self(y, s - e)) / (2 * e)


class PlaneField:
    """d(y, s) = d0 + (y − y0)·tan(lean): a flat sheet, for a banner seen from one camera only. Same
    interface as DepthField. "surface": {"plane": {"d": …}} gives the depth; {"plane": {"inFrontM": 0.3}}
    puts it that far in front of the stand's first row (where the fans hold the bottom edge); "leanDeg"
    tilts the top back into the stand (0 = vertical, the default: a hoisted sheet hangs plumb)."""

    limit = None

    def __init__(self, d0, lean_deg=0.0, y0=0.0):
        self.d0, self.k, self.y0 = d0, np.tan(np.radians(lean_deg)), y0
        self.resid = np.zeros(1)

    def __call__(self, y, s):
        y, s = np.asarray(y, float), np.asarray(s, float)
        return self.d0 + (y - self.y0) * self.k + 0 * s

    def grad(self, y, s, e=0.02):
        y = np.asarray(y, float)
        return np.full_like(y, self.k), np.zeros_like(y)


def crowd_limit(fr, seats, stand, s_range, head=2.1, margin=0.35):
    """dmax(y): how deep into the stand a sheet at height y can be without passing through the fans
    (standing heads at tread + head). In front of the first row anything goes."""
    P = np.array(seats["position"], float).reshape(-1, 3)
    sel = np.array([st == stand for st in seats["stand"]])
    d, y, s = fr.dys(P[sel])
    near = (s > s_range[0] - 2) & (s < s_range[1] + 2)
    d, y = d[near], y[near]
    cell = 0.25
    d0 = np.percentile(d, 0.5)
    bins = np.arange(d0, np.percentile(d, 99.5) + cell, cell)
    low = np.array([np.min(y[(d >= b) & (d < b + cell)]) if ((d >= b) & (d < b + cell)).any() else np.nan for b in bins])
    ok = ~np.isnan(low)
    low = np.maximum.accumulate(np.interp(bins, bins[ok], low[ok]))
    heads = low + head  # lowest head height reached at each depth (monotonic)

    def dmax(yq):
        # deepest depth whose heads are still below yq; before the first row's heads: the front
        return np.interp(yq, heads, bins, left=d0, right=bins[-1] + 50) - margin

    return dmax


def intersect_field(fr, field, C, D, d_init):
    """Rays (C, D[N,3]) against the sheet d = field(y, s): Newton on the ray parameter. Returns (y, s)."""
    Cd, Cy, Cs = (float(v[0]) for v in fr.dys(C[None]))
    Dd, Dy, Ds = fr.dys(D)
    lam = (d_init - Cd) / Dd
    for _ in range(12):
        y, s = Cy + lam * Dy, Cs + lam * Ds
        g = Cd + lam * Dd - field(y, s)
        gy, gs = field.grad(y, s)
        lam = lam - g / (Dd - gy * Dy - gs * Ds)
    y, s = Cy + lam * Dy, Cs + lam * Ds
    bad = np.abs(Cd + lam * Dd - field(y, s)) > 0.01
    y[bad], s[bad] = np.nan, np.nan
    return y, s


def _ref_poly_mask(uv, polys):
    """Texels whose reference-frame pixel falls inside any of the polygons."""
    W = int(np.nanmax(uv[..., 0])) + 2
    H = int(np.nanmax(uv[..., 1])) + 2
    m = np.zeros((H, W), np.uint8)
    for p in polys:
        cv2.fillPoly(m, [np.array(p, np.int32)], 255)
    ui = np.clip(np.nan_to_num(uv[..., 0]).astype(int), 0, W - 1)
    vi = np.clip(np.nan_to_num(uv[..., 1]).astype(int), 0, H - 1)
    return m[vi, ui] > 0


def repair_occluders(rgb, uv, alpha, cfg):
    """Things standing in front of the cloth in every frame (the goal): "inpaint" polygons (solid bars)
    are filled from around them; "seeThrough" polygons (a net) are de-meshed with a min filter (bright
    strands over darker cloth), which also leaves the cloth at its own brightness."""
    if cfg.get("seeThrough"):
        net = _ref_poly_mask(uv, cfg["seeThrough"])
        if net.any():
            # the strands are bright and the cloth behind is dark: a min filter drops them, a median tidies up
            u8 = np.clip(rgb, 0, 255).astype(np.uint8)
            med = cv2.medianBlur(cv2.erode(u8, np.ones((7, 7), np.uint8)), 5).astype(np.float32)
            rgb = np.where(net[..., None], med, rgb)
    if cfg.get("inpaint"):
        bars = _ref_poly_mask(uv, cfg["inpaint"])
        if bars.any():
            m = cv2.dilate(bars.astype(np.uint8) * 255, np.ones((5, 5), np.uint8))
            rgb = cv2.inpaint(np.clip(rgb, 0, 255).astype(np.uint8), m, 9, cv2.INPAINT_TELEA).astype(np.float32)
    return rgb


def fill_from_view(tifo_dir, fill, Pg, uv, rgb, alpha, element):
    """Replace texels hidden in the reference frame (inside fill["where"], e.g. the goal in front of the
    sheet) with the same points of the sheet seen from another solved camera, colour-matched to the
    reference around the patch. The other view also decides the sheet's outline there."""
    pose = json.load(open(os.path.join(tifo_dir, fill["pose"])))
    vdir = os.path.dirname(os.path.dirname(os.path.join(tifo_dir, fill["pose"])))
    img = cv2.imread(os.path.join(vdir, "frames", pose["frame"]))
    cam = camera(pose["solution"], pose["size"])
    h, w = uv.shape[:2]
    hole = np.zeros((int(np.nanmax(uv[..., 1])) + 2, int(np.nanmax(uv[..., 0])) + 2), np.uint8)
    cv2.fillPoly(hole, [np.array(fill["where"], np.int32)], 255)
    ui = np.clip(uv[..., 0].astype(int), 0, hole.shape[1] - 1)
    vi = np.clip(uv[..., 1].astype(int), 0, hole.shape[0] - 1)
    where = hole[vi, ui] > 0
    if not where.any():
        return rgb, alpha
    uvb, _ = project(Pg.reshape(-1, 3), cam)
    uvb = uvb.reshape(h, w, 2).astype(np.float32)
    samp = cv2.remap(img, uvb[..., 0], uvb[..., 1], cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    mb = segment(img, fill["segment"])
    cv2.imwrite(os.path.join(vdir, "masks", f"{pose['frame'][:-4]}-{element}.png"), mb)
    ab = cv2.remap(mb, uvb[..., 0], uvb[..., 1], cv2.INTER_LINEAR, borderValue=0)
    # colour transfer: match mean/std per channel on a ring of cloth just outside the patch
    ring = (cv2.dilate(where.astype(np.uint8), np.ones((61, 61), np.uint8)) > 0) & ~where & (alpha > 128) & (ab > 128)
    if ring.sum() > 200:
        for c in range(3):
            a_, b_ = rgb[..., c][ring], samp[..., c][ring]
            samp[..., c] = (samp[..., c] - b_.mean()) / max(b_.std(), 1) * a_.std() + a_.mean()
    soft = cv2.GaussianBlur(where.astype(np.float32), (0, 0), 4)
    rgb = rgb * (1 - soft[..., None]) + samp * soft[..., None]
    alpha = np.where(where, ab, alpha).astype(np.uint8)
    print(f"{element}: {int(where.sum())} texels filled from {pose['frame']}")
    return rgb, alpha


def drop_banner(ctx, cfg):
    tifo_dir, tifo, seats, pose, adir, img, fr = ctx["dir"], ctx["tifo"], ctx["seats"], ctx["pose"], ctx["adir"], ctx["img"], ctx["fr"]
    element = cfg["element"]
    m = segment(img, cfg)
    mask_file = os.path.join(adir, "masks", f"{pose['frame'][:-4]}-{element}.png")
    os.makedirs(os.path.dirname(mask_file), exist_ok=True)
    cv2.imwrite(mask_file, m)
    stand = tifo["stands"][0]
    C = fr.cam[4]
    # rough across-range: mask pixels cast onto a plane through the middle of the stand
    ys, xs = np.nonzero(m[::6, ::6])
    Cw, D = fr.rays(xs * 6.0, ys * 6.0)
    P = np.array(seats["position"], float).reshape(-1, 3)
    sd_, _, _ = fr.dys(P[np.array([st == stand for st in seats["stand"]])])
    dmid = np.median(sd_)
    Dd, _, Ds = fr.dys(D)
    Cd, _, Cs = fr.dys(Cw[None])
    lam = (dmid - Cd[0]) / Dd
    s_rough = Cs[0] + lam * Ds
    s_range = (np.percentile(s_rough, 0.5), np.percentile(s_rough, 99.5))
    cnt, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    edge = np.vstack([c.reshape(-1, 2) for c in cnt]).astype(float)
    Cw, D = fr.rays(edge[:, 0], edge[:, 1])
    field = None
    if "plane" in cfg.get("surface", {}):
        pl = cfg["surface"]["plane"]
        sel = np.array([st == stand for st in seats["stand"]])
        pdd, pyy, pss = fr.dys(P[sel])
        near = (pss > s_range[0]) & (pss < s_range[1])
        front = float(np.percentile(pdd[near], 0.5))
        d0 = pl["d"] if "d" in pl else front - pl.get("inFrontM", 0.3)
        y0 = float(np.percentile(pyy[near][pdd[near] < front + 1], 50))
        field = PlaneField(d0, pl.get("leanDeg", 0.0), y0)
        print(f"{element}: planar sheet at d={d0:.2f} (first row d={front:.2f}, tread y={y0:.2f}), lean {pl.get('leanDeg', 0.0)}°")
        t_e, s_e = intersect_field(fr, field, Cw, D, d0)
    elif "surface" in cfg:
        pd, py, ps, pw, pid = triangulated_points(tifo_dir, cfg["surface"]["pairs"], fr)
        field = DepthField(pd, py, ps, pw)
        field.limit = crowd_limit(fr, seats, stand, (float(ps.min()) - 8, float(ps.max()) + 8))
        worst = np.argsort(-np.abs(field.resid))[:3]
        print(f"{element}: depth field from {len(pd)} triangulated points, rms {np.sqrt(np.mean(field.resid**2)):.2f} m"
              f" (worst {', '.join(f'{pid[k]} {field.resid[k]:+.2f}' for k in worst)})")
        t_e, s_e = intersect_field(fr, field, Cw, D, float(np.median(pd)))
    else:
        prof = sheet_profile(fr, seats, stand, s_range, cfg.get("heldAt", 2.25), cfg.get("hangM", 2.5), seats.get("obstacles", []))
        t_e, s_e = intersect_profile(fr, prof, Cw, D)
    # sheet extent in (s, t) from the mask's outline
    good = ~np.isnan(t_e)
    pad = 0.3
    s0, s1 = s_e[good].min() - pad, s_e[good].max() + pad
    planar = "plane" in cfg.get("surface", {})
    t0, t1 = t_e[good].min() - pad, t_e[good].max() + pad
    if not planar:
        t0 = max(t0, 0)
    texM = cfg.get("texelM", 0.025)
    W = int((s1 - s0) / texM)
    Ht = int((t1 - t0) / texM)
    sg = np.linspace(s0, s1, W)
    tg = np.linspace(t1, t0, Ht)  # row 0 = top of the sheet
    Sg, Tg = np.meshgrid(sg, tg)

    def Pfun(S, T):
        if field is not None:  # T is height
            return fr.world(field(T, S), T, S)
        return fr.world(np.interp(T, prof["t"], prof["d"]), np.interp(T, prof["t"], prof["y"]), S)

    Pg = Pfun(Sg, Tg)
    stack, fmask = frame_stack(tifo_dir, adir, pose, cfg.get("texFrames", []), img, tifo.get("analysis", {}).get("overlayBoxes", []))
    rgb, uv = rectify(Pg, fr, stack, fmask)
    alpha = cv2.remap(m, uv[..., 0], uv[..., 1], cv2.INTER_LINEAR, borderValue=0)
    rgb = repair_occluders(rgb, uv, alpha, cfg)
    for fill in cfg.get("fill", []):
        rgb, alpha = fill_from_view(tifo_dir, fill, Pg, uv, rgb, alpha, element)
    alpha = cv2.GaussianBlur(alpha, (3, 3), 0)
    # image left must be texture left: flip when +s runs right-to-left in the frame
    mid_t = (t0 + t1) / 2
    ul, _ = project(Pfun(np.array([s0, s1]), np.array([mid_t, mid_t])), fr.cam)
    flip = ul[1, 0] < ul[0, 0]
    art = finish_artwork(rgb, alpha)
    if flip:
        art, alpha = art[:, ::-1], alpha[:, ::-1]
    rgba = np.dstack([art, alpha])
    if field is not None:
        # hung sheet: the fans hold the bottom edge, the rest hangs free
        def support(t):
            return float(np.clip(1 - (t - t0 - 0.3) / 1.5, 0, 1))
    else:
        t_rake0 = prof["t"][prof["rake"]].min()
        t_rake1 = prof["t"][prof["rake"]].max()

        def support(t):
            # 1 where hands hold it up over the rake, fading to 0 where it hangs (front drop, wall)
            return float(np.clip(min(t - t_rake0, t_rake1 - t) / 0.8 + 0.5, 0, 1))

    pos, uvs, sts, sup, tri = grid_mesh(fr, Pfun, s0, s1, t0, t1, alpha, cfg.get("meshStepM", 0.25), flip, support, C)
    if planar and "bottomY" in cfg["surface"]["plane"]:
        # The fans hold the bottom edge at this height. Lifting the sheet to it absorbs a vertical bias
        # in a camera solved from few landmarks (the plane's depth sets the scale; this sets the height).
        lift = cfg["surface"]["plane"]["bottomY"] - float(pos[:, 1].min())
        pos[:, 1] += lift
        print(f"{element}: lifted {lift:+.2f} m so the bottom edge is held at {cfg['surface']['plane']['bottomY']} m")
    # ropes from the top edge up to the roof edge (draped sheets only: how a hung sheet is rigged is
    # not visible in the footage, so none are invented)
    ropes = []
    top_rows = [np.flatnonzero(alpha[:, c] > 128) for c in range(alpha.shape[1])]
    for frac in (np.linspace(0.08, 0.92, 7) if field is None else []):
        c = int(frac * (alpha.shape[1] - 1))
        if not len(top_rows[c]):
            continue
        r = top_rows[c].min()
        sc = sg[::-1][c] if flip else sg[c]
        a = Pfun(np.array(sc), np.array(tg[r]))
        top = fr.world(np.array(prof["dWall"] + 1.2), np.array(float(a[1]) + 4.5), np.array(sc))
        ropes.append([round(float(v), 3) for v in np.concatenate([a, top])])
    size = {"widthM": round(float(s1 - s0), 1), "lengthM": round(float(t1 - t0), 1),
            "bottomY": round(float(pos[:, 1].min()), 1), "topY": round(float(pos[:, 1].max()), 1)}
    source = {"pose": cfg["pose"], "frames": len(stack), "zoomedFrames": int(sum(z > 1.15 for _, _, z in stack))}
    if field is not None:
        source["surface"] = cfg["surface"].get("pairs") or {"plane": cfg["surface"]["plane"]}
    save(tifo_dir, element, "dropBanner", rgba, pos, uvs, sts, sup, tri,
         {"size": size, "ropes": ropes, "source": source, "texelM": texM})
    print(f"{element}: {W}x{Ht} texels from {len(stack)} frames; {len(pos)} vertices; size {size}; mask {mask_file}")


def front_banner(ctx, oc):
    tifo_dir, tifo, seats, pose, adir, img, fr = ctx["dir"], ctx["tifo"], ctx["seats"], ctx["pose"], ctx["adir"], ctx["img"], ctx["fr"]
    element = oc["element"]
    stand = tifo["stands"][0]
    poly = np.array(oc["polygon"], float)
    # the front of the tier: just in front of the first row of the main tier (row 7 at Bloomfield ends)
    P = np.array(seats["position"], float).reshape(-1, 3)
    rows = np.array([int(i.split("-")[-2]) if i.split("-")[-2].isdigit() else -1 for i in seats["ids"]])
    sel = np.array([st == stand for st in seats["stand"]]) & (rows == oc.get("row", 7))
    dd, yy, _ = fr.dys(P[sel])
    # a manuela measured in a plane (planeD) or on a row's front (row) stays there
    manuela = ctx["kind"] == "manuela" and "planeD" not in oc and "row" not in oc
    if manuela:
        # twice: the stairs it must clear depend on how low the cloth hangs, found in the first pass
        dfun = front_edge(ctx, oc)
        cs, cy = corners(fr, poly, dfun)
        dfun = front_edge(ctx, oc, cy.min())
        cs, cy = corners(fr, poly, dfun)
        dfun = front_edge(ctx, oc, cy.min(), (cs.min(), cs.max()))
    else:
        # a measured plane (triangulated letters, see triangulate.py) beats the row heuristic
        d_plane = oc["planeD"] if "planeD" in oc else np.median(dd) - oc.get("inFrontM", 0.6)
        dfun = lambda S: np.full_like(np.asarray(S, float), d_plane)
    cs, cy = corners(fr, poly, dfun)
    s0, s1, y0, y1 = cs.min(), cs.max(), cy.min(), cy.max()
    texM = 0.02
    W, Ht = int((s1 - s0) / texM), int((y1 - y0) / texM)
    Sg, Yg = np.meshgrid(np.linspace(s0, s1, W), np.linspace(y1, y0, Ht))
    Pfun = lambda S, T: fr.world(dfun(S), T, S)
    stack, fmask = frame_stack(tifo_dir, adir, pose, oc.get("texFrames", []), img, tifo.get("analysis", {}).get("overlayBoxes", []),
                               oc.get("texEvery", 2))
    rgb, uv = rectify(Pfun(Sg, Yg), fr, stack, fmask)
    m = np.zeros(img.shape[:2], np.uint8)
    cv2.fillConvexPoly(m, poly.astype(np.int32), 255)
    alpha = cv2.remap(m, uv[..., 0], uv[..., 1], cv2.INTER_LINEAR, borderValue=0)
    rgb = repair_occluders(rgb, uv, alpha, oc)
    ul, _ = project(Pfun(np.array([s0, s1]), np.array([y0, y0])), fr.cam)
    flip = ul[1, 0] < ul[0, 0]
    art = finish_artwork(rgb, alpha)
    if flip:
        art, alpha = art[:, ::-1], alpha[:, ::-1]
    held = oc.get("heldM", 0.3) if manuela else -1
    support = lambda t: 1.0 if t >= y1 - held else 0.0
    pos, uvs, sts, sup, tri = grid_mesh(fr, Pfun, s0, s1, y0, y1, alpha, 0.5, flip, support, fr.cam[4])
    size = {"widthM": round(float(s1 - s0), 1), "lengthM": round(float(y1 - y0), 1), "bottomY": round(float(y0), 1), "topY": round(float(y1), 1)}
    extra = {"size": size, "ropes": [], "texelM": texM}
    if manuela:
        extra["source"] = {"pose": oc["pose"], "frames": len(stack), "depth": "front edge of the stand (fence or first row)"}
    save(tifo_dir, element, ctx["kind"], np.dstack([art, alpha]), pos, uvs, sts, sup, tri, extra)
    dq = dfun(np.linspace(s0, s1, 5))
    print(f"{element}: {W}x{Ht} texels from {len(stack)} frames; depth {' '.join(f'{v:.2f}' for v in dq)} "
          f"(s {s0:.1f}..{s1:.1f}); size {size}")


def corners(fr, poly, dfun):
    """(s, y) where the rays through the polygon's corners meet the hanging surface d = dfun(s):
    a fixed point, converged in a few steps."""
    Cw, D = fr.rays(poly[:, 0], poly[:, 1])
    Cd, Cy, Cs = fr.dys(Cw[None])
    Dd, Dy, Ds = fr.dys(D)
    cs = Cs[0] + (dfun(Cs[0]) - Cd[0]) / Dd * Ds
    for _ in range(20):
        lam = (dfun(cs) - Cd[0]) / Dd
        cs = Cs[0] + lam * Ds
    return cs, Cy[0] + lam * Dy


def front_edge(ctx, oc, bottom=None, span=None):
    """d(s): the pitch side of the frontmost structure of the stand at each s, for a manuela. With
    `bottom` (the cloth's lowest height), also in front of the stairs down from raised portals
    (seats3d.json obstacles, kind stair) wherever their side walls rise above it. With `span` (the
    cloth's s range), the cloth is pulled taut across it: the convex minorant of the edge there, a
    rubber band in front of whatever stands furthest out, not folded back into the recesses between."""
    fr, seats, tifo = ctx["fr"], ctx["seats"], ctx["tifo"]
    stand = tifo["stands"][0]
    P = np.array(seats["position"], float).reshape(-1, 3)
    d, _, s = fr.dys(P[np.array([st == stand for st in seats["stand"]])])
    step = 0.25
    grid = np.arange(s.min() - 2, s.max() + 2 + step, step)
    edge = np.full(grid.shape, np.inf)
    # first row: the frontmost seat within half a seat pitch along
    k = np.round((s - grid[0]) / step).astype(int)
    for off in (-1, 0, 1):
        np.minimum.at(edge, np.clip(k + off, 0, len(grid) - 1), d - oc.get("inFrontM", 0.45))
    # supporter fences, where they run
    for fence in ctx["stadium"]["structures"].get("supporterFences", []):
        fd, _, fs = fr.dys(np.array(fence["top"], float))
        o = np.argsort(fs)
        inside = (grid >= fs[o][0]) & (grid <= fs[o][-1])
        edge[inside] = np.minimum(edge[inside], np.interp(grid[inside], fs[o], fd[o]) - oc.get("fenceGapM", 0.15))
    # stairs: the line across the flight where its walls' tops fall to the cloth's bottom
    for ob in seats.get("obstacles", []) if bottom is not None else []:
        if ob["kind"] != "stair" or ob.get("stand") != stand:
            continue
        top_m, top_f = ob["top"]
        f = float(np.clip((top_m - bottom) / (top_m - top_f), 0, 1))
        q = np.array(ob["footprint"], float)
        line = q[:2] + f * (q[2:] - q[:2])  # [x, z] at either side
        ld, _, ls = fr.dys(np.stack([line[:, 0], np.zeros(2), line[:, 1]], -1))
        o = np.argsort(ls)
        inside = (grid >= ls[o][0]) & (grid <= ls[o][-1])
        edge[inside] = np.minimum(edge[inside], np.interp(grid[inside], ls[o], ld[o]) - oc.get("fenceGapM", 0.15))
    ok = np.isfinite(edge)
    edge = np.interp(grid, grid[ok], edge[ok])
    # in front of everything within the smoothing width, then smoothed: never behind the edge by more
    # than the smoothing leaves, and no kinks a hung cloth couldn't make
    w = max(1, int(oc.get("edgeSmoothM", 1.5) / step))
    pad = np.pad(edge, w, mode="edge")
    low = np.array([pad[i:i + 2 * w + 1].min() for i in range(len(edge))])
    sm = smooth1d(low, w)
    if span is not None:
        inside = (grid >= span[0] - 0.5) & (grid <= span[1] + 0.5)
        sm = sm.copy()
        sm[inside] = convex_minorant(grid[inside], np.minimum(sm[inside], low[inside]))
    return lambda S: np.interp(np.asarray(S, float), grid, sm)


def convex_minorant(x, y):
    """The largest convex function under the points (x sorted): their lower hull, interpolated."""
    hull = []
    for i in range(len(x)):
        while len(hull) >= 2:
            a, b = hull[-2], hull[-1]
            if (y[b] - y[a]) * (x[i] - x[a]) >= (y[i] - y[a]) * (x[b] - x[a]):
                hull.pop()
            else:
                break
        hull.append(i)
    return np.interp(x, x[hull], y[hull])


def main():
    tifo_dir = sys.argv[1]
    only = set(sys.argv[2:])
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    tifo = json.load(open(os.path.join(tifo_dir, "tifo.json")))
    seats = json.load(open(os.path.join(root, "stadiums", tifo["stadium"], "derived", "seats3d.json")))
    kinds = {e["id"]: e["kind"] for e in tifo["elements"]}
    an = tifo.get("analysis", {})
    stadium = json.load(open(os.path.join(root, "stadiums", tifo["stadium"], "stadium.json")))
    jobs = [("drop", b) for b in an.get("banners", [])] + [("front", o) for o in an.get("occluders", [])
                                                         if kinds.get(o["element"]) in ("frontBanner", "manuela")]
    for kind, cfg in jobs:
        if only and cfg["element"] not in only:
            continue
        pose_path = os.path.join(tifo_dir, cfg["pose"])
        pose = json.load(open(pose_path))
        adir = os.path.dirname(os.path.dirname(pose_path))
        ctx = {"dir": tifo_dir, "tifo": tifo, "seats": seats, "pose": pose, "adir": adir, "stadium": stadium,
               "kind": kinds.get(cfg["element"]),
               "img": cv2.imread(os.path.join(adir, "frames", pose["frame"])),
               "fr": Frame(tifo["stands"][0], camera(pose["solution"], pose["size"]))}
        (drop_banner if kind == "drop" else front_banner)(ctx, cfg)


if __name__ == "__main__":
    main()
