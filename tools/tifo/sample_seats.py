"""Read the colour above every seat out of a tifo video, so the display can be re-simulated.

    tools/.venv/bin/python tools/tifo/sample_seats.py <tifo-dir> <video-stem> <pose.json> \
        [--from 140 --to 306] [--stands north] [--height 1.4] [--label shot3]

How it works
  1. The pose file is a frame whose camera was solved with solve_camera.py (pitch frame, metres).
     Every seat is projected into it at --height above its tread (where a card or flag is held).
  2. A broadcast camera pans, tilts and zooms but does not move during a shot, so every other frame
     of the shot is the reference frame under a homography. It is found with SIFT + RANSAC on the
     whole image (the stadium structure dominates; the moving crowd falls out as outliers), and the
     projected seats are carried through it. Zoomed frames sample the stand at higher resolution.
  3. Each frame is median-filtered at about one seat pitch and sampled at every visible seat.
     A seat is visible when it is in front of the camera, inside the frame, facing the camera, and
     not behind a screen.
  4. Every sample (seat x frame) is classified by the palette's colour rules in tifo.json, and each
     seat takes the colour it showed most (weighted by resolution), if it showed it often enough.
     Voting, not averaging: a waving flag covers its holder only part of the time. The result is
     lighting-independent: "seat 314-12-7 held red", not "seat 314-12-7 looked #7a1d22 at night".

Seats inside a banner mask (extract_banner.py, same reference frame) are marked covered, not read.

Writes <tifo-dir>/analysis/<video-stem>/seatcolors/<label>.json (index-aligned with
stadiums/<id>/derived/seats3d.json) and <label>-check.jpg (the classes drawn back on the reference
frame: the visual check that projection and homographies are right), and with --design,
<tifo-dir>/design/seats.json: { palette: {id: colour}, seats: {seatId: paletteId}, covered: {element: [seatId]} }.
"""
import argparse
import json
import os
import sys

import cv2
import numpy as np


def camera(sol, size):
    f = sol["focalPx"]
    w, h = size
    fwd = np.array(sol["forward"], float)
    up = np.array(sol["up"], float)
    fwd /= np.linalg.norm(fwd)
    right = np.cross(fwd, up)
    right /= np.linalg.norm(right)
    down = np.cross(fwd, right)
    R = np.stack([right, down, fwd])
    return f, w, h, R, np.array(sol["position"], float)


def project(X, cam):
    f, w, h, R, C = cam
    Xc = (X - C) @ R.T
    z = Xc[:, 2]
    with np.errstate(divide="ignore", invalid="ignore"):
        uv = np.stack([f * Xc[:, 0] / z + w / 2, f * Xc[:, 1] / z + h / 2], 1)
    return uv, z


def screen_masks(spec, cam):
    """Polygons (reference-frame pixels) of things standing in front of seats."""
    polys = []
    for sc in spec["structures"].get("screens", []):
        if not sc["at"][1]:
            continue
        cx, cy, cz = sc["at"]
        fx, fz = sc["facing"]
        tx, tz = fz, -fx  # along the face
        hw, hh = sc["width"] / 2 + 0.4, sc["height"] / 2 + 0.4
        corners = np.array([[cx + tx * a, cy + b, cz + tz * a] for a, b in ((-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh))])
        uv, z = project(corners, cam)
        if (z > 0).all():
            polys.append(uv.astype(np.float32))
    return polys


def homography(ref_kp, ref_des, img, sift, matcher, mask):
    kp, des = sift.detectAndCompute(img, mask)
    if des is None or len(kp) < 20:
        return None, 0
    good = [a for a, b in matcher.knnMatch(ref_des, des, k=2) if a.distance < 0.75 * b.distance]
    if len(good) < 20:
        return None, 0
    p0 = np.float32([ref_kp[m.queryIdx].pt for m in good])
    p1 = np.float32([kp[m.trainIdx].pt for m in good])
    H, inl = cv2.findHomography(p0, p1, cv2.RANSAC, 3.0)
    return H, int(inl.sum()) if inl is not None else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tifo_dir")
    ap.add_argument("video_stem")
    ap.add_argument("pose")
    ap.add_argument("--from", dest="t0", type=float, default=None)
    ap.add_argument("--to", dest="t1", type=float, default=None)
    ap.add_argument("--stands", default=None, help="comma list; default: tifo.json stands")
    ap.add_argument("--height", type=float, default=1.4, help="m above the tread where the display is held")
    ap.add_argument("--min-inliers", type=int, default=120)
    ap.add_argument("--label", default=None)
    ap.add_argument("--reclassify", action="store_true", help="reuse the cached samples; only re-run classification")
    ap.add_argument("--design", action="store_true", help="also write design/seats.json (what the app re-simulates)")
    a = ap.parse_args()

    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    tifo = json.load(open(os.path.join(a.tifo_dir, "tifo.json")))
    stadium = tifo["stadium"]
    spec = json.load(open(os.path.join(root, "stadiums", stadium, "stadium.json")))
    seats = json.load(open(os.path.join(root, "stadiums", stadium, "derived", "seats3d.json")))
    adir = os.path.join(a.tifo_dir, "analysis", a.video_stem)
    pose = json.load(open(a.pose))
    sol = pose["solution"]
    cam = camera(sol, pose["size"])
    stands = (a.stands.split(",") if a.stands else tifo["stands"])
    palette = tifo["palette"]

    # ── 1. seats into the reference frame ──
    P = np.array(seats["position"], float).reshape(-1, 3)
    F = np.array(seats["facing"], float).reshape(-1, 2)
    n = len(P)
    want = np.array([s in stands for s in seats["stand"]])
    X = P + [0, a.height, 0]
    uv_ref, depth = project(X, cam)
    to_cam = cam[4][[0, 2]] - P[:, [0, 2]]
    faces = (F * to_cam).sum(1) / (np.linalg.norm(to_cam, axis=1) + 1e-9) > 0.15
    ok_ref = want & (depth > 1) & faces
    occl = screen_masks(spec, cam)
    for poly in occl:
        inside = np.array([cv2.pointPolygonTest(poly, (float(u), float(v)), False) >= 0 if ok_ref[i] else False
                           for i, (u, v) in enumerate(uv_ref)])
        ok_ref &= ~inside
    # seats under a banner (masks from extract_banner.py, drawn on this same reference frame)
    covered = np.zeros(n, bool)
    covered_by = {}
    covered_masks = {}
    for b in tifo.get("analysis", {}).get("banners", []):
        mfile = os.path.join(adir, "masks", f"{pose['frame'][:-4]}-{b['element']}.png")
        if os.path.normpath(os.path.join(a.tifo_dir, b["pose"])) != os.path.normpath(a.pose) or not os.path.exists(mfile):
            continue
        mk = cv2.dilate(cv2.imread(mfile, cv2.IMREAD_GRAYSCALE), np.ones((9, 9), np.uint8)) > 0
        u = np.round(uv_ref[:, 0]).astype(int)
        v = np.round(uv_ref[:, 1]).astype(int)
        inb = ok_ref & (u >= 0) & (v >= 0) & (u < mk.shape[1]) & (v < mk.shape[0])
        hit = np.zeros(n, bool)
        hit[inb] = mk[v[inb], u[inb]]
        covered |= hit
        covered_by[b["element"]] = int(hit.sum())
        covered_masks[b["element"]] = hit
    for oc in tifo.get("analysis", {}).get("occluders", []):
        if os.path.normpath(os.path.join(a.tifo_dir, oc["pose"])) != os.path.normpath(a.pose):
            continue
        poly = np.array(oc["polygon"], np.float32)
        hit = np.array([ok_ref[i] and cv2.pointPolygonTest(poly, (float(uv_ref[i, 0]), float(uv_ref[i, 1])), False) >= 0
                        for i in range(n)])
        covered |= hit
        covered_by[oc["element"]] = int(hit.sum())
        covered_masks[oc["element"]] = hit
    ok_ref &= ~covered
    # half a seat pitch (0.47 m rows, 0.5 m seats) in reference pixels
    r_ref = np.where(depth > 1, 0.25 * cam[0] / np.maximum(depth, 1), 0)

    # ── 2. frames of the shot ──
    frames = sorted(f for f in os.listdir(os.path.join(adir, "frames")) if f.endswith(".jpg"))
    tsec = lambda f: float(f[1:-4])
    t0 = a.t0 if a.t0 is not None else -1e9
    t1 = a.t1 if a.t1 is not None else 1e9
    frames = [f for f in frames if t0 <= tsec(f) <= t1]
    ref_img = cv2.imread(os.path.join(adir, "frames", pose["frame"]))
    H_, W_ = ref_img.shape[:2]
    # broadcaster overlays (logo, score bug) stay put while the camera moves: keep them out of matching
    fmask = np.full((H_, W_), 255, np.uint8)
    for x0, y0, x1, y1 in tifo.get("analysis", {}).get("overlayBoxes", []):
        fmask[int(y0 * H_):int(y1 * H_), int(x0 * W_):int(x1 * W_)] = 0
    sift = cv2.SIFT_create(4000)
    matcher = cv2.BFMatcher()
    ref_kp, ref_des = sift.detectAndCompute(cv2.cvtColor(ref_img, cv2.COLOR_BGR2GRAY), fmask)

    label_s = a.label or f"{pose['frame'][:-4]}"
    out_dir = os.path.join(adir, "seatcolors")
    os.makedirs(out_dir, exist_ok=True)
    cache = os.path.join(out_dir, f"{label_s}-samples.npz")
    if a.reclassify and os.path.exists(cache):
        z = np.load(cache, allow_pickle=True)
        S_idx, S_w, S_bgr, used = z["idx"], z["w"], z["bgr"], list(z["used"])
    else:
        S_idx, S_w, S_bgr, used = [], [], [], []
        for f in frames:
            img = cv2.imread(os.path.join(adir, "frames", f))
            if f == pose["frame"]:
                H, inl = np.eye(3), len(ref_kp)
            else:
                H, inl = homography(ref_kp, ref_des, cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), sift, matcher, fmask)
            if H is None or inl < a.min_inliers:
                print(f"  {f}: skipped ({inl} inliers)")
                continue
            scale = float(np.sqrt(abs(np.linalg.det(H[:2, :2]))))
            uv = cv2.perspectiveTransform(uv_ref[ok_ref].reshape(-1, 1, 2).astype(np.float32), H).reshape(-1, 2)
            r = r_ref[ok_ref] * scale
            # about half a seat pitch: big enough to reject pixel noise, small enough to keep a 0.6 m flag
            k = int(np.clip(2 * round(float(np.median(r)) / 2) + 1, 3, 15))
            med = cv2.medianBlur(img, k)
            idx = np.flatnonzero(ok_ref)
            u = np.round(uv[:, 0]).astype(int)
            v = np.round(uv[:, 1]).astype(int)
            inside = (u >= 2) & (v >= 2) & (u < W_ - 2) & (v < H_ - 2)
            S_idx.append(idx[inside])
            S_w.append(r[inside].astype(np.float32))
            S_bgr.append(med[v[inside], u[inside]])
            used.append({"frame": f, "inliers": inl, "zoom": round(scale, 3), "seatsSeen": int(inside.sum())})
            print(f"  {f}: {inl} inliers, zoom {scale:.2f}, {int(inside.sum())} seats")
        S_idx, S_w, S_bgr = np.concatenate(S_idx), np.concatenate(S_w), np.concatenate(S_bgr)
        np.savez_compressed(cache, idx=S_idx, w=S_w, bgr=S_bgr, used=np.array(used, dtype=object))

    # ── 3. classify every sample (seat x frame) by the palette's colour rules, then vote per seat ──
    # A waving flag is in front of its holder only part of the time, so a per-seat median drifts to the
    # crowd behind it; votes keep the flag. Rules live in tifo.json: palette[].match = {hue: [from, to]
    # (degrees in Lab a*b*), minChroma, maxChroma, minL, maxL}. The entry without "match" is the fallback.
    lab = cv2.cvtColor(S_bgr.reshape(-1, 1, 3), cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32)
    L = lab[:, 0] * 100 / 255
    A = lab[:, 1] - 128
    B = lab[:, 2] - 128
    Cc = np.hypot(A, B)
    hue = np.degrees(np.arctan2(B, A))
    K = len(palette)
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
        hit &= (Cc >= mt.get("minChroma", -1)) & (Cc <= mt.get("maxChroma", 1e9))
        hit &= (L >= mt.get("minL", -1)) & (L <= mt.get("maxL", 1e9))
        cls[hit & (cls == fallback)] = k
    votes = np.zeros((n, K))
    np.add.at(votes, (S_idx, cls), S_w)
    count = np.bincount(S_idx, minlength=n)
    seen = count > 0
    share = votes / np.maximum(votes.sum(1, keepdims=True), 1e-9)
    # a colour wins a seat when it is seen often enough; otherwise the seat shows the fallback
    min_share = tifo.get("analysis", {}).get("minVoteShare", 0.3)
    flag = share.copy()
    flag[:, fallback] = 0
    best_k = flag.argmax(1)
    label = np.where(flag.max(1) >= min_share, best_k, fallback)
    label[~seen] = -1  # -1 not seen, -2 under a banner
    label[covered] = -2
    # display colour: per-seat median of the samples
    bgr = np.full((n, 3), -1.0)
    order = np.argsort(S_idx, kind="stable")
    splits = np.split(S_bgr[order], np.cumsum(np.bincount(S_idx, minlength=n))[:-1])
    for i in np.flatnonzero(seen):
        bgr[i] = np.median(splits[i], 0)

    hexes = [None if not seen[i] else "#%02x%02x%02x" % (int(bgr[i, 2]), int(bgr[i, 1]), int(bgr[i, 0])) for i in range(n)]
    out = {
        "stadium": stadium,
        "seats": f"stadiums/{stadium}/derived/seats3d.json",
        "count": n,
        "stands": stands,
        "height": a.height,
        "referencePose": os.path.relpath(a.pose, a.tifo_dir),
        "frames": used,
        "palette": [p["id"] for p in palette],
        "share": [[round(float(x), 2) for x in share[i]] if seen[i] else None for i in range(n)],
        "observed": hexes,
        "label": label.tolist(),
        "samples": count.tolist(),
        "coveredBy": covered_by,
    }
    json.dump(out, open(os.path.join(out_dir, f"{label_s}.json"), "w"))

    # ── 5. visual check: classes drawn on the reference frame ──
    chk = (ref_img * 0.45).astype(np.uint8)
    for i in np.flatnonzero(seen):
        u, v = uv_ref[i]
        if 0 <= u < W_ and 0 <= v < H_:
            hexs = palette[label[i]]["color"].lstrip("#")
            c = (int(hexs[4:6], 16), int(hexs[2:4], 16), int(hexs[0:2], 16))
            cv2.circle(chk, (int(u), int(v)), max(1, int(r_ref[i] * 0.8)), c, -1, cv2.LINE_AA)
    cv2.imwrite(os.path.join(out_dir, f"{label_s}-check.jpg"), chk, [cv2.IMWRITE_JPEG_QUALITY, 88])
    if a.design:
        # the re-simulation input: palette class per seat id, for the seats that were read
        design = {
            "source": os.path.relpath(os.path.join(out_dir, f"{label_s}.json"), a.tifo_dir),
            "palette": {p["id"]: p["color"] for p in palette},
            "seats": {seats["ids"][i]: palette[label[i]]["id"] for i in range(n) if label[i] >= 0},
            "covered": {el: [seats["ids"][i] for i in np.flatnonzero(m)] for el, m in covered_masks.items()},
        }
        os.makedirs(os.path.join(a.tifo_dir, "design"), exist_ok=True)
        json.dump(design, open(os.path.join(a.tifo_dir, "design", "seats.json"), "w"), ensure_ascii=False)
    tally = {palette[k]["id"]: int((label == k).sum()) for k in range(K)}
    tally["covered"] = int(covered.sum())
    print(f"{int(seen.sum())} of {int(want.sum())} seats in {','.join(stands)} sampled from {len(used)} frames → {tally}")
    print(os.path.join(out_dir, f"{label_s}.json"))


if __name__ == "__main__":
    sys.exit(main())
