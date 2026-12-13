"""Solve a video frame's camera (pose + focal length) from landmark correspondences.

    tools/.venv/bin/python tools/tifo/solve_camera.py <poses/frame.json>

Input: {"size":[w,h], "points":[{"px":[u,v], "xyz":[x,y,z], "weight"?}],
        "lines":[{"px":[[u1,v1],[u2,v2]], "xyz":[[x1,y1,z1],[x2,y2,z2]], "weight"?}]}
xyz in the stadium's pitch frame. A line says "this 3D line projects onto this 2D line" — for pitch
markings whose individual points can't be identified (e.g. the halfway line crossing the frame).
"curves":[{"px":[[u,v],…], "circle":{"centre":[x,y,z], "radius":r, "deg":[a0,a1]}, "weight"?}] does the same for an
arc of a pitch circle (angles in the ground plane, 0° = +x, 90° = +z): every picked pixel must lie on the
projected arc — the centre circle and penalty arcs pin a telephoto camera's distance, which straight lines
and a few points leave loose. Assumes square pixels and the principal point at the image centre; searches the focal
length, then refines everything with OpenCV. "focalFrom": "<other pose>.json" fixes the focal length to that
solved frame's (same camera, same zoom) and solves only the pose. "bounds": {"min": [x,y,z], "max": [x,y,z]}
keeps the camera centre inside a box (a penalty, so it can rest on a face): for landmarks that, solved free,
put the camera somewhere it can't be, such as inside a stand's concrete. Writes "solution" back into the same JSON: camera
position, forward/up vectors, vertical FOV (what the three.js renderer needs) and per-point error.
"""
import json
import os
import sys

import cv2
import numpy as np


def solve(pts, size, f):
    w, h = size
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], float)
    obj = np.array([p["xyz"] for p in pts], float)
    img = np.array([p["px"] for p in pts], float)
    planar = np.linalg.matrix_rank(obj - obj.mean(0), tol=1e-6) < 3
    try:
        ok, rvec, tvec = cv2.solvePnP(obj, img, K, None, flags=cv2.SOLVEPNP_IPPE if planar else cv2.SOLVEPNP_SQPNP)
    except cv2.error:  # SQPnP asserts on some focal guesses of a near-planar set; the search moves on
        return None
    if not ok:
        return None
    rvec, tvec = cv2.solvePnPRefineLM(obj, img, K, None, rvec, tvec)
    proj, _ = cv2.projectPoints(obj, rvec, tvec, K, None)
    err = np.linalg.norm(proj.reshape(-1, 2) - img, axis=1)
    wts = np.array([p.get("weight", 1.0) for p in pts])
    return float(np.sqrt(np.sum(wts * err**2) / np.sum(wts))), K, rvec, tvec, err


def _project(X, rvec, tvec, f, w, h):
    R, _ = cv2.Rodrigues(np.asarray(rvec, float))
    Xc = X @ R.T + np.asarray(tvec, float).ravel()
    z = np.where(Xc[:, 2] > 1e-3, Xc[:, 2], 1e-3)  # behind the camera → huge residual
    return np.stack([f * Xc[:, 0] / z + w / 2, f * Xc[:, 1] / z + h / 2], 1)


def _prepare(d):
    """Flatten points and line samples once, so residuals() is a few numpy ops."""
    if "_prep" in d:
        return d["_prep"]
    P = np.array([p["xyz"] for p in d["points"]], float)
    Puv = np.array([p["px"] for p in d["points"]], float)
    Pw = np.sqrt(np.array([p.get("weight", 1.0) for p in d["points"]]))
    L, Ln, Lo, Lw = [], [], [], []
    for ln in d.get("lines", []):
        (u1, v1), (u2, v2) = ln["px"]
        n = np.array([v2 - v1, u1 - u2], float)
        n /= np.linalg.norm(n)
        a, b = (np.array(v, float) for v in ln["xyz"])
        # weight per line, spread over its samples so a line counts like ~2 points
        for t in np.linspace(0, 1, 9):
            L.append(a + (b - a) * t)
            Ln.append(n)
            Lo.append([u1, v1])
            Lw.append(np.sqrt(ln.get("weight", 1.0) * 4 / 9))
    curves = []
    for cv in d.get("curves", []):
        c = cv["circle"]
        a = np.radians(np.arange(c["deg"][0], c["deg"][1] + 0.25, 0.25))
        X = np.stack([c["centre"][0] + c["radius"] * np.cos(a), np.full_like(a, c["centre"][1]), c["centre"][2] + c["radius"] * np.sin(a)], 1)
        curves.append((X, np.array(cv["px"], float), np.sqrt(cv.get("weight", 1.0))))
    d["_prep"] = (P, Puv, Pw, np.array(L).reshape(-1, 3), np.array(Ln).reshape(-1, 2), np.array(Lo).reshape(-1, 2), np.array(Lw), curves)
    return d["_prep"]


def residuals(d, x):
    w, h = d["size"]
    rvec, tvec, f = x[:3], x[3:6], np.exp(x[6])
    P, Puv, Pw, L, Ln, Lo, Lw, curves = _prepare(d)
    r = [((_project(P, rvec, tvec, f, w, h) - Puv) * Pw[:, None]).ravel()]
    if len(L):
        q = _project(L, rvec, tvec, f, w, h)
        r.append(np.sum((q - Lo) * Ln, 1) * Lw)
    for X, uv, cw in curves:
        q = _project(X, rvec, tvec, f, w, h)
        # distance from each picked pixel to the projected arc (polyline, point-to-segment)
        a, b = q[:-1], q[1:]
        ab = b - a
        t = np.clip(np.einsum("pij,ij->pi", uv[:, None, :] - a[None], ab) / np.maximum(np.sum(ab * ab, 1), 1e-9), 0, 1)
        dist = np.linalg.norm(a[None] + t[..., None] * ab[None] - uv[:, None, :], axis=2).min(1)
        r.append(dist * cw)
    if "bounds" in d:
        R, _ = cv2.Rodrigues(np.asarray(rvec, float))
        C = -R.T @ np.asarray(tvec, float).ravel()
        lo, hi = np.array(d["bounds"].get("min", [-1e9] * 3)), np.array(d["bounds"].get("max", [1e9] * 3))
        r.append(20.0 * (np.clip(lo - C, 0, None) + np.clip(C - hi, 0, None)))
    return np.concatenate(r)


def refine_with_lines(d, rvec, tvec, f, fixed_focal=False):
    """Levenberg–Marquardt over (rotation, translation, log focal) on points + lines.
    fixed_focal keeps f as given (only pose is refined)."""
    x = np.concatenate([rvec.ravel(), tvec.ravel(), [np.log(f)]])
    n = 6 if fixed_focal else 7
    lam = 1e-3
    r = residuals(d, x)
    for _ in range(80):
        J = np.empty((len(r), n))
        for j in range(n):
            dx = np.zeros_like(x)
            dx[j] = 1e-6 * max(1.0, abs(x[j]))
            J[:, j] = (residuals(d, x + dx) - r) / dx[j]
        A = J.T @ J
        g = J.T @ r
        step = np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-9), -g)
        step = np.concatenate([step, np.zeros(len(x) - n)])
        r2 = residuals(d, x + step)
        if r2 @ r2 < r @ r:
            x, r, lam = x + step, r2, lam / 3
            if np.linalg.norm(step) < 1e-9:
                break
        else:
            lam *= 4
    f = float(np.exp(x[6]))
    rvec, tvec = x[:3].reshape(3, 1), x[3:6].reshape(3, 1)
    w, h = d["size"]
    K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]], float)
    obj = np.array([p["xyz"] for p in d["points"]], float)
    img = np.array([p["px"] for p in d["points"]], float)
    proj, _ = cv2.projectPoints(obj, rvec, tvec, K, None)
    err = np.linalg.norm(proj.reshape(-1, 2) - img, axis=1)
    return rvec, tvec, f, float(np.sqrt(np.mean(r**2))), err


def main():
    path = sys.argv[1]
    d = json.load(open(path))
    pts, size = d["points"], d["size"]
    # "focalFrom": another solved pose of the same camera at the same zoom. A telephoto frame whose
    # landmarks lie in a shallow depth band can't separate distance from focal length (the fit slides
    # along a line of camera positions at almost the same error); borrowing the focal pins it.
    fixed = None
    if d.get("focalFrom"):
        other = json.load(open(os.path.join(os.path.dirname(path), d["focalFrom"])))
        fixed = other["solution"]["focalPx"]
    # Global search: initialise from many focal lengths, refine each on points (+ lines), keep the best.
    best = None
    for f0 in ([fixed] if fixed else np.geomspace(800, 40000, 60)):
        r = solve(pts, size, f0)
        if not r:
            continue
        _, K, rvec, tvec, err = r
        if d.get("lines") or d.get("bounds"):
            rvec, tvec, f, rms, err = refine_with_lines(d, rvec, tvec, f0, fixed_focal=bool(fixed))
        else:
            f, rms = f0, r[0]
        # reject solutions behind the landmarks or under the ground
        R, _ = cv2.Rodrigues(rvec)
        C = (-R.T @ tvec).ravel()
        if C[1] < 0.5:
            continue
        if best is None or rms < best[0]:
            best = (rms, f, rvec, tvec, err)
    rms, f, rvec, tvec, err = best
    K = np.array([[f, 0, size[0] / 2], [0, f, size[1] / 2], [0, 0, 1]], float)
    R, _ = cv2.Rodrigues(rvec)
    C = (-R.T @ tvec).ravel()
    # OpenCV camera: +x right, +y down, +z forward  →  three.js forward = R^T z, up = -R^T y
    fwd = R.T @ np.array([0, 0, 1.0])
    up = -(R.T @ np.array([0, 1.0, 0]))
    vfov = float(np.degrees(2 * np.arctan(size[1] / 2 / f)))
    d["solution"] = {
        "rmsPx": round(rms, 2),
        "focalPx": round(f, 1),
        "vfovDeg": round(vfov, 3),
        "position": [round(v, 2) for v in C],
        "forward": [round(v, 5) for v in fwd],
        "up": [round(v, 5) for v in up],
        "errorsPx": {p["id"]: round(float(e), 1) for p, e in zip(pts, err)},
    }
    d.pop("_prep", None)
    json.dump(d, open(path, "w"), indent=1)
    print(json.dumps(d["solution"], indent=1))


if __name__ == "__main__":
    main()
