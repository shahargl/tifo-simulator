"""Triangulate points on a tifo from two solved video frames.

    tools/.venv/bin/python tools/tifo/triangulate.py <tifo-dir> <element> <frameA> <frameB> [--ratio 0.82] [--epi 2.5]

Both frames need a solved pose (analysis/<video>/poses/<frame>.json, from solve_camera.py) and a box for
the element in analysis.banners[].boxes (falls back to `box` for the reference frame). Features are
matched with RootSIFT, kept only if they agree with the epipolar geometry the two cameras imply, then
triangulated (DLT, refined) and kept if they reproject within --epi px in both views.

Writes analysis/<video>/triangulated/<element>-<A>-<B>.json:
  {element, frames, points: [[x,y,z], …], px: [[[uA,vA],[uB,vB]], …], errPx: [...]} (pitch frame, m)
and a check image showing the matches coloured by height.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def camera(sol, size):
    """K, R, t (OpenCV, world → camera) from a solve_camera.py solution."""
    w, h = size
    f = sol["focalPx"]
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], float)
    z = np.array(sol["forward"], float)
    z /= np.linalg.norm(z)
    y = -np.array(sol["up"], float)
    y -= z * (y @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    R = np.stack([x, y, z])
    C = np.array(sol["position"], float)
    return K, R, -R @ C


def proj_matrix(K, R, t):
    return K @ np.hstack([R, t[:, None]])


def project(P, X):
    Xh = np.hstack([X, np.ones((len(X), 1))]) @ P.T
    return Xh[:, :2] / Xh[:, 2:3]


def fundamental(KA, RA, tA, KB, RB, tB):
    R = RB @ RA.T
    t = tB - R @ tA
    tx = np.array([[0, -t[2], t[1]], [t[2], 0, -t[0]], [-t[1], t[0], 0]])
    return np.linalg.inv(KB).T @ tx @ R @ np.linalg.inv(KA)


def epi_dist(F, a, b):
    """Symmetric distance (px) of matches a ↔ b to each other's epipolar lines."""
    ah = np.hstack([a, np.ones((len(a), 1))])
    bh = np.hstack([b, np.ones((len(b), 1))])
    lb = ah @ F.T  # lines in B
    la = bh @ F  # lines in A
    db = np.abs(np.sum(lb * bh, 1)) / np.hypot(lb[:, 0], lb[:, 1])
    da = np.abs(np.sum(la * ah, 1)) / np.hypot(la[:, 0], la[:, 1])
    return np.maximum(da, db)


def features(img, box):
    x0, y0, x1, y1 = box
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    g = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply(g)
    mask = np.zeros_like(g)
    mask[y0:y1, x0:x1] = 255
    sift = cv2.SIFT_create(nfeatures=20000, contrastThreshold=0.01)
    kp, des = sift.detectAndCompute(g, mask)
    des = des / (des.sum(1, keepdims=True) + 1e-7)
    des = np.sqrt(des).astype(np.float32)  # RootSIFT
    return np.array([k.pt for k in kp], float), des


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tifo")
    ap.add_argument("element")
    ap.add_argument("a")
    ap.add_argument("b")
    ap.add_argument("--ratio", type=float, default=0.82)
    ap.add_argument("--epi", type=float, default=2.5)
    args = ap.parse_args()

    root = Path(args.tifo)
    spec = json.loads((root / "tifo.json").read_text())
    an = spec["analysis"]
    vdir = root / "analysis" / an.get("video", next(p.name for p in (root / "analysis").iterdir() if p.is_dir()))
    bcfg = next(b for b in an["banners"] if b["element"] == args.element)
    boxes = bcfg.get("boxes", {})

    cams, imgs, kps = [], [], []
    for fr in (args.a, args.b):
        pose = json.loads((vdir / "poses" / f"{fr}.json").read_text())
        cams.append(camera(pose["solution"], pose["size"]))
        img = cv2.imread(str(vdir / "frames" / f"{fr}.jpg"))
        imgs.append(img)
        box = boxes.get(fr) or (bcfg["box"] if fr == an["poses"][0] else None)
        if box is None:
            raise SystemExit(f"no box for {args.element} in {fr}: add analysis.banners[].boxes.{fr}")
        kps.append(features(img, box))

    (pa, da), (pb, db) = kps
    F = fundamental(*cams[0], *cams[1])
    m = cv2.BFMatcher(cv2.NORM_L2).knnMatch(da, db, k=2)
    good = [x[0] for x in m if len(x) == 2 and x[0].distance < args.ratio * x[1].distance]
    ia = np.array([g.queryIdx for g in good])
    ib = np.array([g.trainIdx for g in good])
    a, b = pa[ia], pb[ib]
    ed = epi_dist(F, a, b)
    keep = ed < args.epi
    a, b = a[keep], b[keep]
    print(f"{len(pa)} / {len(pb)} features, {len(good)} ratio matches, {len(a)} epipolar-consistent")

    PA, PB = proj_matrix(*cams[0]), proj_matrix(*cams[1])
    Xh = cv2.triangulatePoints(PA, PB, a.T, b.T)
    X = (Xh[:3] / Xh[3]).T
    err = np.maximum(np.linalg.norm(project(PA, X) - a, axis=1), np.linalg.norm(project(PB, X) - b, axis=1))
    # in front of both cameras
    front = np.ones(len(X), bool)
    for K, R, t in cams:
        front &= (X @ R.T + t)[:, 2] > 0
    ok = (err < args.epi) & front
    X, a, b, err = X[ok], a[ok], b[ok], err[ok]
    print(f"{len(X)} triangulated within {args.epi}px")
    if len(X):
        q = np.percentile(X, [5, 50, 95], axis=0)
        print("x/y/z 5-50-95%:", np.round(q.T, 2).tolist())

    out = vdir / "triangulated"
    out.mkdir(exist_ok=True)
    name = f"{args.element}-{args.a}-{args.b}"
    (out / f"{name}.json").write_text(json.dumps({
        "element": args.element, "frames": [args.a, args.b],
        "points": np.round(X, 3).tolist(),
        "px": [[np.round(u, 1).tolist(), np.round(v, 1).tolist()] for u, v in zip(a, b)],
        "errPx": np.round(err, 2).tolist(),
    }))
    # check image: both frames side by side, points coloured by height
    H = max(i.shape[0] for i in imgs)
    canvas = np.hstack([cv2.copyMakeBorder(i, 0, H - i.shape[0], 0, 0, cv2.BORDER_CONSTANT) for i in imgs])
    canvas = (canvas * 0.6).astype(np.uint8)
    wA = imgs[0].shape[1]
    ymin, ymax = (np.percentile(X[:, 1], [2, 98]) if len(X) else (0, 1))
    for (u, v), (s, r), P in zip(a, b, X):
        k = float(np.clip((P[1] - ymin) / max(ymax - ymin, 1e-6), 0, 1))
        col = tuple(int(c) for c in cv2.applyColorMap(np.uint8([[k * 255]]), cv2.COLORMAP_TURBO)[0, 0])
        cv2.circle(canvas, (int(u), int(v)), 3, col, -1)
        cv2.circle(canvas, (int(s) + wA, int(r)), 3, col, -1)
    cv2.imwrite(str(out / f"{name}-check.jpg"), canvas)
    print(out / f"{name}.json")


if __name__ == "__main__":
    main()
