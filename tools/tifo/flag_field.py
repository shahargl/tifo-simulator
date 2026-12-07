"""Measure a hand-flag display: the colour of every seat's flag across the whole end, from every shot.

    tools/.venv/bin/python tools/tifo/flag_field.py <tifo-dir> [--design] [--refit] [--field <element>]

Why not sample_seats.py: that tool reads one colour per seat and leaves a seat flagless when the
footage is unsure. A flag display is the opposite case: every seat in the end holds a flag (they are
laid on the seats before the match), and the design is zones of colour (a white band through red, …).
What has to be measured is which colour each zone is, and where its edges run. So this tool

  1. projects every seat of the tifo's stands into each shot's solved reference frame, at the height
     the flags are waved (`height`, m above the tread), and skips, per view, seats hidden behind a
     measured sheet (the design/*.mesh.json banners, projected) or a screen;
  2. carries the seats through every frame of the shot (read from the video at `fps`; SIFT homography
     to the reference frame, cached), and classifies the colour above each seat by the palette rules
     in tifo.json. Only flag colours vote; dark samples (heads, gaps, clothes) say nothing;
  3. pools the votes over `smoothM` metres of stand (wider where the camera saw nothing) into the
     share of each flag colour at each seat, and
  4. gives every seat a flag: per block, row by row, by error diffusion of those shares, so each
     patch of stand holds the measured mix and zone edges stay where they were.

Colour: by default the palette rules in tifo.json; a shot with `"train": {"t": s, "boxes": {paletteId:
[[x0,y0,x1,y1], …]}}` gets its own colour model from patches of that frame that clearly show one flag colour (two
cameras, two white balances): each sample is unmixed into shares of the flag colours and the dark
crowd (class Unmix), which stays fair when distant flags are only a few blurred pixels.

A shot whose camera is known to be biased in depth (a telephoto shot solved from landmarks bunched
at one end) can set `"depthFit": true`: a vertical image correction growing with depth, v += k·(D − D0),
is chosen to make that shot's colour field agree best with the other shots'.

Seats behind a sheet (as seen from the pitch) are listed as covered: nobody waves a flag into a sheet.

Config, tifo.json analysis.flagField:
  {"element": "flags", "height": 1.3, "smoothM": 1.4,
   "shots": [{"pose": "analysis/<stem>/poses/<frame>.json", "from": s, "to": s, "fps": 5, "weight": 1},
             {"pose": …, "from": …, "to": …, "fps": 1, "depthFit": true,
              "notFlags": [[[u, v], …]]}],   # optional: frame polygons not to sample (a lit wall behind the top rows)
   "sheets": ["figure"],                     # optional: the sheets up during these shots (default: every mesh)
   "coveredBy": ["figure-lowered"],          # optional: the sheets that cover seats in the seat map (default: sheets)
   "darkFlag": {"id": "black", "gap": 0.5},  # optional
   "coverUnder": true}                       # optional: also cover seats under a sheet laid over the rake
A sheet's moveTo mesh (a curtain let down during the show) counts as a sheet too, named after its file
(design/devil-lowered.mesh.json → devil-lowered). "coveredBy" names the sheets that cover seats in the
seat map: a show that ends with the curtain down covers only by the lowered one, so the seats it
uncovers hold flags.
"darkFlag": black flags can't be told from the dark crowd between flags by colour. In a display where
every seat holds a flag, the dark share beyond `gap` (what the gaps between flags read as) is taken
as that palette colour's flags: black = max(0, dark − gap) / (1 − gap) of a seat's samples. The run
prints the dark share by height band, to set `gap` from the rows that clearly hold coloured flags.

A tifo with several flag displays (one after another in a show) lists one config per display in
analysis.flagFields instead; each is measured on its own and written to its element's seatMap, its
analysis files under flagfield/<element>/. --field measures only that element's.

Writes analysis/<stem>/flagfield/field.json (per seat: shares, support), check images (the result
drawn on each reference frame, and a map of the end), and with --design design/seats.json (or the
element's seatMap).
"""
import argparse
import itertools
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from sample_seats import camera, project, screen_masks  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def classify(bgr, palette):
    """Palette index per sample (the entry without "match" is the fallback)."""
    lab = cv2.cvtColor(bgr.reshape(-1, 1, 3).astype(np.uint8), cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32)
    L = lab[:, 0] * 100 / 255
    A = lab[:, 1] - 128
    B = lab[:, 2] - 128
    C = np.hypot(A, B)
    hue = np.degrees(np.arctan2(B, A))
    fallback = next(k for k, p in enumerate(palette) if "match" not in p)
    cls = np.full(len(L), fallback)
    for k, p in enumerate(palette):
        mt = p.get("match")
        if not mt:
            continue
        hit = np.ones(len(L), bool)
        if "hue" in mt:
            h0, h1 = mt["hue"]
            hit &= (hue >= h0) & (hue <= h1)
        hit &= (C >= mt.get("minChroma", -1)) & (C <= mt.get("maxChroma", 1e9))
        hit &= (L >= mt.get("minL", -1)) & (L <= mt.get("maxL", 1e9))
        if "minLAboveMedian" in mt:
            # exposure differs between shots and frames: "white" is brighter than the crowd around it
            hit &= L >= np.median(L) + mt["minLAboveMedian"]
        cls[hit & (cls == fallback)] = k
    return cls


def lab_of(bgr):
    lab = cv2.cvtColor(bgr.reshape(-1, 1, 3).astype(np.uint8), cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float64)
    return np.stack([lab[:, 0] * 100 / 255, lab[:, 1] - 128, lab[:, 2] - 128], 1)


def linear(bgr):
    c = bgr.reshape(-1, 3).astype(np.float64)[:, ::-1] / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


LUM = np.array([0.2126, 0.7152, 0.0722])


def normalised(img, sigma, cell=24):
    """Linear RGB, blurred by sigma px (blur mixes linearly, unlike a median, which erases the
    minority colour of a small flag), divided by the local white level: the 90th percentile of
    luminance in cells of the frame, smoothed. The upper tier under the roof is lit far less than
    the front rows; a white flag there is grey, a red one maroon. Divided out, both read the same
    as at the front."""
    H, W = img.shape[:2]
    lin = linear(img).reshape(H, W, 3).astype(np.float32)
    if sigma > 0.3:
        lin = cv2.GaussianBlur(lin, (0, 0), sigma)
    lum = lin @ LUM.astype(np.float32)
    gh, gw = H // cell, W // cell
    cells = lum[:gh * cell, :gw * cell].reshape(gh, cell, gw, cell).transpose(0, 2, 1, 3).reshape(gh, gw, -1)
    ref = cv2.GaussianBlur(np.percentile(cells, 90, axis=2).astype(np.float32), (0, 0), 1.5)
    ref = cv2.resize(ref, (W, H), interpolation=cv2.INTER_LINEAR)
    return lin / np.maximum(ref, 1e-3)[..., None]


class Unmix:
    """Per-shot colour model from marked patches of one frame. A flag far away is a few blurred
    pixels, mixed with the crowd around it, and blur mixes colours linearly: so instead of labelling
    each sample, its linear RGB is split into shares of three endmembers — the pure flag colours
    (the reddest pixels of the red patches, the brightest of the white ones) and the dark crowd
    between flags (the darkest pixels of all patches). Sum-to-one, non-negative. Colours are first
normalised by the local white level (see normalised())."""

    def __init__(self, img, boxes, palette, fallback, top=0.15):
        N = normalised(img, 1.0)
        ids = [p["id"] for p in palette]
        ends, self.k, dark = [], [], []
        for pid, bl in boxes.items():
            X = np.vstack([N[y0:y1, x0:x1].reshape(-1, 3) for x0, y0, x1, y1 in bl])
            lum = X @ LUM
            # red: the most saturated, relative to brightness (a dim red flag is still red)
            sat = (X[:, 0] - X[:, 1:].max(1)) / np.maximum(X.max(1), 1e-6)
            key = lum if pid != "red" else sat
            ends.append(X[key >= np.quantile(key, 1 - top)].mean(0))
            self.k.append(ids.index(pid))
            dark.append(X[lum <= np.quantile(lum, 0.2)])
        # the gaps between flags, as neutral grey: taken from the patches as they are, the shadowed
        # red shirts tint it, and a dull red flag in the upper tier is then read as crowd
        ends.append(np.full(3, float(np.vstack(dark).mean(0) @ LUM)))
        self.k.append(fallback)
        self.E = np.array(ends).T  # 3 × m

    def shares(self, X):
        """X: n × 3 normalised linear RGB → n × m non-negative shares summing to one (exact NNLS
        over the endmember simplex: the full solve, else the best feasible pair, else one)."""
        E = self.E
        m = E.shape[1]
        w = 4.0  # weight of the sum-to-one row
        best_a = np.zeros((len(X), m))
        best_e = np.full(len(X), np.inf)
        subsets = [tuple(c) for r in range(m, 0, -1) for c in itertools.combinations(range(m), r)]
        b = np.hstack([X, np.full((len(X), 1), w)])
        for c in subsets:
            A = np.vstack([E[:, c], np.full((1, len(c)), w)])
            a = b @ np.linalg.pinv(A).T
            feas = (a >= -1e-9).all(1)
            err = ((a @ A.T - b) ** 2).sum(1)
            take = feas & (err < best_e - 1e-12)
            if take.any():
                full = np.zeros((take.sum(), m))
                full[:, c] = np.clip(a[take], 0, None)
                best_a[take] = full
                best_e[take] = err[take]
        return best_a / np.maximum(best_a.sum(1, keepdims=True), 1e-9)

    def describe(self):
        return [(k, np.round(self.E[:, j], 2).tolist()) for j, k in enumerate(self.k)]


def load_mesh(path):
    """A design/*.mesh.json, with the cloth below its clipY (a let-down curtain gathered behind the
    front rail, lower_banner.py) held on that line, as the app draws it."""
    m = json.load(open(path))
    if "clipY" in m:
        V = np.array(m["positions"], float).reshape(-1, 3)
        V[:, 1] = np.maximum(V[:, 1], m["clipY"])
        m["positions"] = V.ravel().tolist()
    return m


def mesh_silhouette(mesh, cam, size, dilate=5):
    """Mask of a banner mesh as seen by a camera (all its triangles filled)."""
    w, h = size
    P = np.array(mesh["positions"], float).reshape(-1, 3)
    uv, z = project(P, cam)
    tri = np.array(mesh["indices"], int).reshape(-1, 3)
    ok = (z[tri] > 1).all(1)
    m = np.zeros((h, w), np.uint8)
    pts = np.round(uv[tri[ok]] * 4).astype(np.int32)  # 2 bits of sub-pixel precision
    cv2.fillPoly(m, list(pts), 255, lineType=cv2.LINE_8, shift=2)
    if dilate:
        m = cv2.dilate(m, np.ones((dilate, dilate), np.uint8))
    return m > 0


def covered_from_pitch(mesh, P, h, under=False):
    """Seats right behind a sheet: their flag (h above the tread), moved straight out through the
    sheet's plane toward the pitch, lands on the sheet (a sheet hung in front of the stand); with
    `under`, also seats under it (a sheet carried over the rake, whose plane fit can fall on either
    side of the fans): the sheet straight above their flag, within a few metres."""
    hit = covered_behind(mesh, P, h)
    return hit | covered_under(mesh, P, h) if under else hit


def covered_under(mesh, P, h, res=0.1):
    """Seats with the sheet straight above their flag: rasterised in plan (10 cm), its height kept."""
    V = np.array(mesh["positions"], float).reshape(-1, 3)
    tri = np.array(mesh["indices"], int).reshape(-1, 3)
    lo = V[:, [0, 2]].min(0) - 0.5
    W, H = (np.ceil((V[:, [0, 2]].max(0) + 0.5 - lo) / res)).astype(int) + 1
    top = np.full((H, W), -np.inf, np.float32)
    for t in tri:
        q = np.round((V[t][:, [0, 2]] - lo) / res * 4).astype(np.int32)
        m = np.zeros((H, W), np.uint8)
        x0, y0 = (q.min(0) >> 2) - 1
        x1, y1 = (q.max(0) >> 2) + 2
        x0, y0 = max(x0, 0), max(y0, 0)
        sub = np.zeros((y1 - y0, x1 - x0), np.uint8)
        cv2.fillPoly(sub, [q - [x0 * 4, y0 * 4]], 1, shift=2)
        if not sub.any():
            continue
        win = top[y0:y1, x0:x1]
        np.maximum(win, np.where(sub[: win.shape[0], : win.shape[1]] > 0, V[t][:, 1].mean(), -np.inf), out=win)
    ij = np.round((P[:, [0, 2]] - lo) / res).astype(int)
    ins = (ij[:, 0] >= 0) & (ij[:, 1] >= 0) & (ij[:, 0] < W) & (ij[:, 1] < H)
    y = np.full(len(P), -np.inf)
    y[ins] = top[ij[ins, 1], ij[ins, 0]]
    gap = y - (P[:, 1] + h)
    return (gap > -0.5) & (gap < 3.0)


def covered_behind(mesh, P, h):
    V = np.array(mesh["positions"], float).reshape(-1, 3)
    c = V.mean(0)
    _, _, vt = np.linalg.svd(V - c, full_matrices=False)
    a, b, n = vt[0], vt[1], vt[2]
    # rasterise the sheet in its own plane (5 cm)
    st = np.stack([(V - c) @ a, (V - c) @ b], 1)
    lo = st.min(0) - 0.5
    res = 0.05
    W, H = (np.ceil((st.max(0) + 0.5 - lo) / res)).astype(int) + 1
    mask = np.zeros((H, W), np.uint8)
    tri = np.array(mesh["indices"], int).reshape(-1, 3)
    pts = np.round((st[tri] - lo) / res * 4).astype(np.int32)
    cv2.fillPoly(mask, list(pts), 255, shift=2)
    O = P + [0, h, 0]
    if np.mean((c - O) @ n) < 0:
        n = -n  # from the seats toward the sheet
    t = (c - O) @ n
    X = O + n[None, :] * t[:, None]
    q = np.stack([(X - c) @ a, (X - c) @ b], 1)
    ij = np.round((q - lo) / res).astype(int)
    ins = (t > 0) & (t < 40) & (ij[:, 0] >= 0) & (ij[:, 1] >= 0) & (ij[:, 0] < W) & (ij[:, 1] < H)
    hit = np.zeros(len(P), bool)
    hit[ins] = mask[ij[ins, 1], ij[ins, 0]] > 0
    return hit


def homographies(video, times, ref_img, fmask, cache):
    """Frame → reference-frame homographies (SIFT + RANSAC), cached by time."""
    store = dict(np.load(cache, allow_pickle=True)) if os.path.exists(cache) else {}
    sift = cv2.SIFT_create(4000)
    matcher = cv2.BFMatcher()
    rk, rd = sift.detectAndCompute(cv2.cvtColor(ref_img, cv2.COLOR_BGR2GRAY), fmask)
    out = {}
    cap = cv2.VideoCapture(video)
    changed = False
    for t in times:
        key = f"{t:.2f}"
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, img = cap.read()
        if not ok:
            continue
        if key in store:
            H = store[key]
        else:
            kp, des = sift.detectAndCompute(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), fmask)
            H = np.zeros((3, 3))
            if des is not None and len(kp) >= 20:
                good = [m for m, n in matcher.knnMatch(rd, des, k=2) if m.distance < 0.75 * n.distance]
                if len(good) >= 40:
                    p0 = np.float32([rk[m.queryIdx].pt for m in good])
                    p1 = np.float32([kp[m.trainIdx].pt for m in good])
                    Hm, inl = cv2.findHomography(p0, p1, cv2.RANSAC, 3.0)
                    if Hm is not None and inl.sum() >= 120:
                        H = Hm
            store[key] = H
            changed = True
        if np.any(H):
            out[t] = (H, img)
    if changed:
        np.savez_compressed(cache, **store)
    return out


def sample_shot(frames, uv_ref, ok, r_ref, palette, shape, model=None):
    """Per seat: summed resolution weight of each palette class over the frames."""
    n = len(uv_ref)
    K = len(palette)
    votes = np.zeros((n, K))
    seen = np.zeros(n)
    Hh, Ww = shape
    idx = np.flatnonzero(ok)
    for t, (H, img) in frames.items():
        scale = float(np.sqrt(abs(np.linalg.det(H[:2, :2]))))
        uv = cv2.perspectiveTransform(uv_ref[idx].reshape(-1, 1, 2).astype(np.float32), H).reshape(-1, 2)
        r = r_ref[idx] * scale
        u = np.round(uv[:, 0]).astype(int)
        v = np.round(uv[:, 1]).astype(int)
        ins = (u >= 2) & (v >= 2) & (u < Ww - 2) & (v < Hh - 2)
        if model is not None:
            # a third of a seat of blur: averages the flag with its neighbours, as distance does
            N = normalised(img, max(1.0, float(np.median(r)) * 0.33))
            sh = model.shares(N[v[ins], u[ins]]) * r[ins, None]
            for j, k in enumerate(model.k):
                np.add.at(votes[:, k], idx[ins], sh[:, j])
        else:
            k = int(np.clip(2 * round(float(np.median(r)) * 0.66 / 2) + 1, 3, 11))
            px = cv2.medianBlur(img, k)[v[ins], u[ins]]
            np.add.at(votes, (idx[ins], classify(px, palette)), r[ins])
        np.add.at(seen, idx[ins], r[ins])
    return votes, seen


def smooth(P, num, den, sigma, min_support):
    """Gaussian pooling over seats; σ doubles where the support is too thin."""
    n = len(P)
    out_num = np.zeros_like(num)
    out_den = np.zeros(n)
    used = np.full(n, np.nan)
    todo = np.arange(n)
    s = sigma
    while len(todo) and s <= 64:
        for c0 in range(0, len(todo), 512):
            ii = todo[c0:c0 + 512]
            d2 = ((P[ii, None, :] - P[None, :, :]) ** 2).sum(-1)
            K = np.exp(-d2 / (2 * s * s))
            out_num[ii] = K @ num
            out_den[ii] = K @ den
        used[todo] = s
        todo = todo[out_den[todo] < min_support]
        s *= 2
    return out_num / np.maximum(out_den[:, None], 1e-9), out_den, used


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tifo_dir")
    ap.add_argument("--design", action="store_true", help="write design/seats.json")
    ap.add_argument("--refit", action="store_true", help="redo the depth fit (else reuse the stored k)")
    ap.add_argument("--field", help="analysis.flagFields: measure only this element's")
    a = ap.parse_args()
    tdir = a.tifo_dir
    tifo = json.load(open(os.path.join(tdir, "tifo.json")))
    multi = "flagFields" in tifo["analysis"]
    fields = tifo["analysis"]["flagFields"] if multi else [tifo["analysis"]["flagField"]]
    if a.field:
        fields = [f for f in fields if f.get("element") == a.field]
        if not fields:
            sys.exit(f"no flag field for element {a.field}")
    for cfg in fields:
        run(a, tdir, tifo, cfg, multi)


def run(a, tdir, tifo, cfg, multi):
    stadium = tifo["stadium"]
    spec = json.load(open(os.path.join(ROOT, "stadiums", stadium, "stadium.json")))
    seats = json.load(open(os.path.join(ROOT, "stadiums", stadium, "derived", "seats3d.json")))
    ids = seats["ids"]
    P_all = np.array(seats["position"], float).reshape(-1, 3)
    F_all = np.array(seats["facing"], float).reshape(-1, 2)
    inst = np.flatnonzero([s in tifo["stands"] for s in seats["stand"]])
    P, F = P_all[inst], F_all[inst]
    n = len(inst)
    palette = tifo["palette"]
    K = len(palette)
    fallback = next(k for k, p in enumerate(palette) if "match" not in p)
    flag_k = [k for k in range(K) if k != fallback]
    h = cfg.get("height", 2.0)

    # sheets: covered seats (from the pitch) and per-view silhouettes
    all_meshes = {}
    for el in tifo["elements"]:
        if el.get("mesh"):
            all_meshes[el["id"]] = load_mesh(os.path.join(tdir, el["mesh"]))
        if el.get("moveTo"):
            mt = el["moveTo"]["mesh"]
            all_meshes[os.path.basename(mt).removesuffix(".mesh.json")] = load_mesh(os.path.join(tdir, mt))
    meshes = {k: m for k, m in all_meshes.items() if k in cfg.get("sheets", all_meshes)}
    covered = {eid: covered_from_pitch(all_meshes[eid], P, h, cfg.get("coverUnder", False)) for eid in cfg.get("coveredBy", meshes)}
    cov_any = np.zeros(n, bool)
    for c in covered.values():
        cov_any |= c
    print("covered from the pitch:", {k: int(v.sum()) for k, v in covered.items()})

    out_dir = None
    shots = []
    for sh in cfg["shots"]:
        pose_path = os.path.join(tdir, sh["pose"])
        pose = json.load(open(pose_path))
        vdir = os.path.dirname(os.path.dirname(pose_path))
        out_dir = out_dir or os.path.join(vdir, "flagfield", *([cfg.get("element", "flags")] if multi else []))
        os.makedirs(out_dir, exist_ok=True)
        stem = os.path.basename(vdir)
        video = next((v for v in (os.path.join(tdir, "media", "video", f"{stem}.{x}") for x in ("mp4", "webm", "mkv")) if os.path.exists(v)),
                     os.path.join(tdir, "media", "video", f"{stem}.mp4"))
        cam = camera(pose["solution"], pose["size"])
        W, H = pose["size"]
        ref = cv2.imread(os.path.join(vdir, "frames", pose["frame"]))
        fmask = np.full((H, W), 255, np.uint8)
        for x0, y0, x1, y1 in tifo["analysis"].get("overlayBoxes", []):
            fmask[int(y0 * H):int(y1 * H), int(x0 * W):int(x1 * W)] = 0
        fps = sh.get("fps", 1)
        times = list(np.round(np.arange(sh["from"], sh["to"], 1 / fps), 2))
        cache = os.path.join(out_dir, f"{pose['frame'][:-4]}-H.npz")
        print(f"{pose['frame']}: {len(times)} frames", flush=True)
        frames = homographies(video, times, ref, fmask, cache)
        print(f"  {len(frames)} registered", flush=True)
        X = P + [0, h, 0]
        uv0, depth = project(X, cam)
        to_cam = cam[4][[0, 2]] - P[:, [0, 2]]
        faces = (F * to_cam).sum(1) / (np.linalg.norm(to_cam, axis=1) + 1e-9) > 0.1
        hidden = np.zeros(n, bool)
        for m in meshes.values():
            sil = mesh_silhouette(m, cam, (W, H))
            u = np.round(uv0[:, 0]).astype(int)
            v = np.round(uv0[:, 1]).astype(int)
            ins = (u >= 0) & (v >= 0) & (u < W) & (v < H)
            hidden[ins] |= sil[v[ins], u[ins]]
        for poly in screen_masks(spec, cam):
            hidden |= np.array([cv2.pointPolygonTest(poly, (float(x), float(y)), False) >= 0 for x, y in uv0])
        # "notFlags": polygons of the reference frame where a seat's sample would read something else
        # (the lit rear wall behind the top rows reads as white flags)
        for poly in sh.get("notFlags", []):
            pa = np.array(poly, np.float32)
            hidden |= np.array([cv2.pointPolygonTest(pa, (float(x), float(y)), False) >= 0 for x, y in uv0])
        ok = (depth > 1) & faces & ~hidden & ~cov_any
        r_ref = np.where(depth > 1, 0.25 * cam[0] / np.maximum(depth, 1), 0)
        model = None
        if sh.get("train"):
            cap = cv2.VideoCapture(video)
            cap.set(cv2.CAP_PROP_POS_MSEC, sh["train"]["t"] * 1000)
            okf, timg = cap.read()
            model = Unmix(timg, sh["train"]["boxes"], palette, fallback)
            print("  endmembers (normalised linear RGB):", [(palette[k]["id"], c) for k, c in model.describe()])
        shots.append(dict(cfg=sh, pose=pose, cam=cam, ref=ref, frames=frames, uv0=uv0, depth=depth, ok=ok, r=r_ref, size=(W, H), model=model))

    dark_cfg = cfg.get("darkFlag")
    dark_k = next(k for k, p in enumerate(palette) if p["id"] == dark_cfg["id"]) if dark_cfg else None

    def fold_dark(v):
        """Move the dark share beyond the gaps into the dark flag colour's votes (see darkFlag)."""
        if dark_k is None:
            return v
        tot = v.sum(1)
        d = v[:, fallback] / np.maximum(tot, 1e-9)
        g = dark_cfg.get("gap", 0.5)
        v = v.copy()
        v[:, dark_k] += np.clip(d - g, 0, None) / (1 - g) * tot
        return v

    def field(votes_list, weights):
        num = np.zeros((n, len(flag_k)))
        for v, w in zip(votes_list, weights):
            num += w * v[:, flag_k]
        return num

    # depth fit for biased shots, against the field of the others
    fit_path = os.path.join(out_dir, "depthfit.json")
    fits = json.load(open(fit_path)) if os.path.exists(fit_path) else {}
    base_votes = []
    for s in shots:
        if s["cfg"].get("depthFit"):
            continue
        s["votes"], _ = sample_shot(s["frames"], s["uv0"], s["ok"], s["r"], palette, s["ref"].shape[:2], s["model"])
        s["votes"] = fold_dark(s["votes"])
        base_votes.append((s["votes"], s["cfg"].get("weight", 1.0)))
    ref_num = field([v for v, _ in base_votes], [w for _, w in base_votes])
    ref_share, ref_sup, _ = smooth(P, ref_num, ref_num.sum(1), cfg.get("smoothM", 1.4), 1.0)
    for s in shots:
        if not s["cfg"].get("depthFit"):
            continue
        key = s["pose"]["frame"]
        D0 = np.percentile(s["depth"][s["ok"]], 2)

        def uv_k(k):
            uv = s["uv0"].copy()
            uv[:, 1] += k * (s["depth"] - D0)
            return uv

        if a.refit or key not in fits:
            sub = dict(list(s["frames"].items())[::4])
            best = None
            for k in np.arange(0.0, 3.01, 0.25):
                v, _ = sample_shot(sub, uv_k(k), s["ok"], s["r"], palette, s["ref"].shape[:2], s["model"])
                num = v[:, flag_k]
                sh_, sup, _ = smooth(P, num, num.sum(1), cfg.get("smoothM", 1.4), 0.5)
                both = (sup > 2) & (ref_sup > 2)
                wsh = sh_[both, 1] if sh_.shape[1] > 1 else sh_[both, 0]
                rsh = ref_share[both, 1] if ref_share.shape[1] > 1 else ref_share[both, 0]
                corr = float(np.corrcoef(wsh, rsh)[0, 1]) if both.sum() > 50 else -1
                print(f"  {key} k={k:.2f} px/m: agreement r={corr:.3f} over {int(both.sum())} seats", flush=True)
                if best is None or corr > best[1]:
                    best = (float(k), corr)
            fits[key] = {"k": best[0], "agreement": round(best[1], 3), "D0": round(float(D0), 2)}
            json.dump(fits, open(fit_path, "w"), indent=1)
        s["uv0"] = uv_k(fits[key]["k"])
        print(f"  {key}: depth correction {fits[key]['k']} px/m (agreement {fits[key]['agreement']})")
        s["votes"], _ = sample_shot(s["frames"], s["uv0"], s["ok"], s["r"], palette, s["ref"].shape[:2], s["model"])
        s["votes"] = fold_dark(s["votes"])

    if dark_k is not None:
        for s in shots:
            v = s["votes"]
            seen = v.sum(1) > 0
            d = v[:, fallback] / np.maximum(v.sum(1), 1e-9)
            bands = np.quantile(P[seen, 1], [0, 0.25, 0.5, 0.75, 1])
            print(f"  {s['pose']['frame']}: dark share by height band (low → high):",
                  [round(float(np.median(d[seen & (P[:, 1] >= a0) & (P[:, 1] <= a1)])), 2) for a0, a1 in zip(bands[:-1], bands[1:])])

    # each shot on its own (for checking that they agree), then all together
    per_shot = []
    for s in shots:
        v = s["votes"][:, flag_k]
        per_shot.append(smooth(P, v, v.sum(1), cfg.get("smoothM", 1.4), cfg.get("minSupport", 3.0))[0])
    num = field([s["votes"] for s in shots], [s["cfg"].get("weight", 1.0) for s in shots])
    raw_sup = num.sum(1)
    share, sup, sigma_used = smooth(P, num, raw_sup, cfg.get("smoothM", 1.4), cfg.get("minSupport", 3.0))

    # every uncovered seat holds a flag: error diffusion of the shares, block by block, row by row
    blk = np.array([ids[i].rsplit("-", 2)[0] for i in inst])
    row = np.array([int(ids[i].rsplit("-", 2)[1]) for i in inst])
    num_s = np.array([int(ids[i].rsplit("-", 2)[2]) for i in inst])

    def dither(cov):
        colour = np.full(n, -1)
        for b in np.unique(blk):
            sel = np.flatnonzero((blk == b) & ~cov)
            carry = np.zeros(len(flag_k))
            for j, r in enumerate(np.unique(row[sel])):
                rs = sel[row[sel] == r]
                rs = rs[np.argsort(num_s[rs])]
                if j % 2:
                    rs = rs[::-1]  # serpentine
                for i in rs:
                    want = share[i] + carry
                    c = int(np.argmax(want))
                    colour[i] = flag_k[c]
                    e = np.zeros(len(flag_k))
                    e[c] = 1
                    carry = 0.85 * (want - e)  # a little leak: no drift across a long block
        return colour

    colour = dither(cov_any)
    tally = {palette[k]["id"]: int((colour == k).sum()) for k in flag_k}
    print(f"{n} seats in {','.join(tifo['stands'])}: {int(cov_any.sum())} covered, flags {tally}; "
          f"σ used: {np.unique(sigma_used[~np.isnan(sigma_used)], return_counts=True)}")

    json.dump({
        "stadium": stadium,
        "stands": tifo["stands"],
        "height": h,
        "flagPalette": [palette[k]["id"] for k in flag_k],
        "shots": [{"pose": s["cfg"]["pose"], "frames": len(s["frames"]), "depthFit": fits.get(s["pose"]["frame"])} for s in shots],
        "seats": {ids[inst[i]]: {"share": [round(float(x), 3) for x in share[i]], "support": round(float(raw_sup[i]), 2),
                                  "sigma": float(sigma_used[i]),
                                  "perShot": [[round(float(x), 3) for x in ps[i]] for ps in per_shot]} for i in range(n)},
    }, open(os.path.join(out_dir, "field.json"), "w"))

    # checks: the result on each reference frame, and a map of the end
    for s in shots:
        chk = (s["ref"] * 0.4).astype(np.uint8)
        for i in np.flatnonzero((colour >= 0) & (s["depth"] > 1)):
            u, v = s["uv0"][i]
            if 0 <= u < s["size"][0] and 0 <= v < s["size"][1]:
                hx = palette[colour[i]]["color"].lstrip("#")
                cv2.circle(chk, (int(u), int(v)), max(1, int(s["r"][i] * 0.7)), (int(hx[4:6], 16), int(hx[2:4], 16), int(hx[0:2], 16)), -1, cv2.LINE_AA)
        cv2.imwrite(os.path.join(out_dir, f"{s['pose']['frame'][:-4]}-check.jpg"), chk, [cv2.IMWRITE_JPEG_QUALITY, 88])
    # map: the end unrolled (along the stand × up the rake), share of the second flag colour and the flags
    along = P[:, 2] if np.ptp(P[:, 2]) > np.ptp(P[:, 0]) else P[:, 0]
    up = P[:, 1]
    sc = 8
    u = ((along - along.min()) * sc).astype(int) + 10
    v = ((up.max() - up) * sc * 1.6).astype(int) + 10
    img = np.full((v.max() + 20, u.max() + 20, 3), 40, np.uint8)
    img2 = img.copy()
    for i in range(n):
        sw = share[i, -1]
        img[v[i] - 3:v[i] + 3, u[i] - 2:u[i] + 2] = (int(255 * sw), int(255 * sw), int(180 + 75 * sw)) if not cov_any[i] else (90, 60, 60)
        if colour[i] >= 0:
            hx = palette[colour[i]]["color"].lstrip("#")
            img2[v[i] - 3:v[i] + 3, u[i] - 2:u[i] + 2] = (int(hx[4:6], 16), int(hx[2:4], 16), int(hx[0:2], 16))
        else:
            img2[v[i] - 3:v[i] + 3, u[i] - 2:u[i] + 2] = (90, 60, 60)
    cv2.imwrite(os.path.join(out_dir, "map.png"), np.vstack([img, img2]))

    if a.design:
        el = cfg.get("element", "flags")
        design = {
            "source": os.path.relpath(os.path.join(out_dir, "field.json"), tdir),
            "element": el,
            "palette": {p["id"]: p["color"] for p in palette},
            "seats": {ids[inst[i]]: palette[colour[i]]["id"] for i in range(n) if colour[i] >= 0},
            "covered": {eid: [ids[inst[i]] for i in np.flatnonzero(c)] for eid, c in covered.items()},
        }
        seat_map = next((e.get("seatMap") for e in tifo["elements"] if e["id"] == el), None) or "design/seats.json"
        os.makedirs(os.path.dirname(os.path.join(tdir, seat_map)), exist_ok=True)
        json.dump(design, open(os.path.join(tdir, seat_map), "w"), ensure_ascii=False)
        print("wrote", os.path.join(tdir, seat_map))


if __name__ == "__main__":
    sys.exit(main())
