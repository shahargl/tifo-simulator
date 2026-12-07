"""Refine two solved cameras together with hand-matched points on the tifo, then triangulate them.

    tools/.venv/bin/python tools/tifo/joint_solve.py <tifo-dir> <pairs.json> [--write]

Each camera alone is solved from pitch landmarks (solve_camera.py). Landmarks bunched in one part of the
frame leave a camera loose in the directions they don't pin down, and two loose cameras disagree about
where a point on the banner is (epipolar error). This bundle-adjusts both cameras (rotation, position,
focal) and the 3D points of the pairs at once: the landmarks keep each camera honest, the pairs make the
two agree. Prints landmark RMS before/after per camera and per-pair reprojection error. --write stores
the refined solutions back into both pose files ("solution.joint": true) and the triangulated points into
<pairs>-3d.json.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from solve_camera import residuals as landmark_residuals, _project
from triangulate import camera


def to_x(sol, size):
    K, R, t = camera(sol, size)
    rvec, _ = cv2.Rodrigues(R)
    return np.concatenate([rvec.ravel(), t, [np.log(sol["focalPx"])]])


def solution(x, size, old):
    rvec, tvec, f = x[:3], x[3:6], float(np.exp(x[6]))
    R, _ = cv2.Rodrigues(rvec)
    C = -R.T @ tvec
    fwd = R.T @ np.array([0, 0, 1.0])
    up = -(R.T @ np.array([0, 1.0, 0]))
    s = dict(old)
    s.update({
        "focalPx": round(f, 1),
        "vfovDeg": round(float(np.degrees(2 * np.arctan(size[1] / 2 / f))), 3),
        "position": [round(float(v), 2) for v in C],
        "forward": [round(float(v), 5) for v in fwd],
        "up": [round(float(v), 5) for v in up],
        "joint": True,
    })
    return s


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tifo")
    ap.add_argument("pairs")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--pair-weight", type=float, default=1.0)
    args = ap.parse_args()
    pairs_path = Path(args.pairs)
    pj = json.loads(pairs_path.read_text())
    vdir = pairs_path.parent.parent
    poses = [json.loads((vdir / "poses" / f"{fr}.json").read_text()) for fr in pj["frames"]]
    for p in poses:
        p.pop("_prep", None)
    sizes = [p["size"] for p in poses]
    a = np.array([q["a"] for q in pj["pairs"]], float)
    b = np.array([q["b"] for q in pj["pairs"]], float)
    pw = np.sqrt(np.array([q.get("weight", 1.0) for q in pj["pairs"]]) * args.pair_weight)
    N = len(a)

    xa, xb = to_x(poses[0]["solution"], sizes[0]), to_x(poses[1]["solution"], sizes[1])

    def proj_x(x):
        K, R, t = np.eye(3), *cv2.Rodrigues(x[:3])[:1], x[3:6]
        f = np.exp(x[6])
        return f, R, t

    def tri(xa, xb):
        mats = []
        for x, (w, h) in ((xa, sizes[0]), (xb, sizes[1])):
            f, R, t = proj_x(x)
            K = np.array([[f, 0, w / 2], [0, f, h / 2], [0, 0, 1]])
            mats.append(K @ np.hstack([R, t[:, None]]))
        X = cv2.triangulatePoints(mats[0], mats[1], a.T, b.T)
        return (X[:3] / X[3]).T

    X0 = tri(xa, xb)
    x0 = np.concatenate([xa, xb, X0.ravel()])

    def res(x):
        ca, cb, X = x[:7], x[7:14], x[14:].reshape(N, 3)
        r = [landmark_residuals(poses[0], ca), landmark_residuals(poses[1], cb)]
        for c, uv, (w, h) in ((ca, a, sizes[0]), (cb, b, sizes[1])):
            r.append(((_project(X, c[:3], c[3:6], np.exp(c[6]), w, h) - uv) * pw[:, None]).ravel())
        return np.concatenate(r)

    def report(x, tag):
        ca, cb, X = x[:7], x[7:14], x[14:].reshape(N, 3)
        la, lb = landmark_residuals(poses[0], ca), landmark_residuals(poses[1], cb)
        ea = np.linalg.norm(_project(X, ca[:3], ca[3:6], np.exp(ca[6]), *sizes[0]) - a, axis=1)
        eb = np.linalg.norm(_project(X, cb[:3], cb[3:6], np.exp(cb[6]), *sizes[1]) - b, axis=1)
        print(f"[{tag}] landmarks rms A {np.sqrt(np.mean(la**2)):.2f}px  B {np.sqrt(np.mean(lb**2)):.2f}px   "
              f"pairs rms A {np.sqrt(np.mean(ea**2)):.2f}px  B {np.sqrt(np.mean(eb**2)):.2f}px")
        return ea, eb

    report(x0, "before")
    # Levenberg–Marquardt with a numeric Jacobian (camera columns dense, point columns touch 4 rows each)
    x, lam = x0.copy(), 1e-3
    r = res(x)
    for it in range(60):
        J = np.empty((len(r), len(x)))
        for j in range(len(x)):
            dx = 1e-6 * max(1.0, abs(x[j]))
            xp = x.copy()
            xp[j] += dx
            J[:, j] = (res(xp) - r) / dx
        A = J.T @ J
        g = J.T @ r
        improved = False
        for _ in range(10):
            step = np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-9), -g)
            r2 = res(x + step)
            if r2 @ r2 < r @ r:
                x, r, lam, improved = x + step, r2, lam / 3, True
                break
            lam *= 4
        if not improved or np.linalg.norm(step) < 1e-8:
            break
    ea, eb = report(x, "after")
    X = x[14:].reshape(N, 3)
    for q, P, e1, e2 in zip(pj["pairs"], X, ea, eb):
        print(f"  {q['id']:20s} x{P[0]:7.2f} y{P[1]:6.2f} z{P[2]:7.2f}   err {e1:4.1f}/{e2:4.1f}")
    for k, (x7, p) in enumerate(((x[:7], poses[0]), (x[7:14], poses[1]))):
        s = solution(x7, sizes[k], p["solution"])
        print(pj["frames"][k], "pos", s["position"], "f", s["focalPx"])
    if args.write:
        for k, (x7, p, fr) in enumerate(((x[:7], poses[0], pj["frames"][0]), (x[7:14], poses[1], pj["frames"][1]))):
            p["solution"] = solution(x7, sizes[k], p["solution"])
            la = landmark_residuals(p, x7)
            p["solution"]["rmsPx"] = round(float(np.sqrt(np.mean(la**2))), 2)
            p["solution"]["jointWith"] = pairs_path.name
            p.pop("_prep", None)
            (vdir / "poses" / f"{fr}.json").write_text(json.dumps(p, indent=1))
        out = pairs_path.with_name(pairs_path.stem + "-3d.json")
        out.write_text(json.dumps({
            "element": pj["element"], "frames": pj["frames"],
            "points": [{"id": q["id"], "xyz": [round(float(v), 3) for v in P], "errPx": [round(float(e1), 2), round(float(e2), 2)]}
                       for q, P, e1, e2 in zip(pj["pairs"], X, ea, eb)],
        }, indent=1))
        print("wrote", out)


if __name__ == "__main__":
    main()
