"""Patch a stretch of a banner's artwork from frames where it isn't lit or covered.

    tools/.venv/bin/python tools/tifo/patch_texture.py <tifo-dir> [element …]   # default: every banner with a patch

extract_banner.py reads the artwork from frames registered to one solved reference frame. Light
that sits on the cloth in every one of those frames (a flare burning under the sheet, shining through
it) is in the median too. Frames from before it was lit may be a different clip, too far from the
reference for the whole-frame homography, so they can't simply be added to texFrames. This takes them
straight to the finished artwork instead:

    analysis.banners[] → "patch": {
        "frames": [[0.25, 2.0]],           # video seconds, the clean frames (one clip)
        "region": [[u, v], …],              # artwork px (design/<element>.png) to replace
        "contextPx": 220,                   # how far round the region features are matched
        "featherPx": 18,                    # soft edge of the blend
        "note": "…"
    }

1. The clean frames are registered to the first of them (same clip: homographies) and their median taken.
2. That median is matched to the artwork by SIFT features within contextPx of the region only, and
   warped by the homography they give: locally the sheet is close to flat, which the whole sheet (bent
   over the rake and up the wall) is not.
3. Its colour is fitted to the artwork's on a ring round the region (a robust 3×4 colour transform:
   the clean clip is a different exposure), and the region blended in with a feathered edge.

Run it after extract_banner.py, which rewrites the artwork. Writes design/<element>.png in place, and
analysis/<stem>/patch/<element>-before.jpg / -after.jpg crops to check by eye.
"""
import json
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from sample_seats import camera, homography, project  # noqa: E402


def frames_in(adir, ranges):
    names = sorted(f for f in os.listdir(os.path.join(adir, "frames")) if f.endswith(".jpg"))
    return [f for f in names if any(a <= float(f[1:-4]) <= b for a, b in ranges)]


def clean_median(adir, names):
    sift = cv2.SIFT_create(4000)
    matcher = cv2.BFMatcher()
    gray = lambda im: cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    ref = cv2.imread(os.path.join(adir, "frames", names[0]))
    full = np.full(ref.shape[:2], 255, np.uint8)
    kp, des = sift.detectAndCompute(gray(ref), full)
    stack = [ref.astype(np.float32)]
    for f in names[1:]:
        img = cv2.imread(os.path.join(adir, "frames", f))
        H, inl = homography(kp, des, gray(img), sift, matcher, full)
        if H is None or inl < 150:
            print(f"  {f}: not registered ({inl} inliers), skipped")
            continue
        # H maps reference px → this frame's px; sample this frame at every reference pixel
        stack.append(cv2.warpPerspective(img, H, ref.shape[1::-1], flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP).astype(np.float32))
    print(f"  clean median of {len(stack)} frames")
    return np.median(np.stack(stack), 0).astype(np.uint8)


def match_h(a_img, b_img, a_mask=None, b_mask=None, ratio=0.78, what=""):
    """Homography taking a_img px to b_img px from SIFT features (contrast-normalised luma)."""
    sift = cv2.SIFT_create(8000)
    clahe = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8))
    g = lambda im: clahe.apply(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY))
    ka, da = sift.detectAndCompute(g(a_img), a_mask)
    kb, db = sift.detectAndCompute(g(b_img), b_mask)
    if da is None or db is None:
        raise SystemExit(f"patch: no features ({what})")
    pairs = cv2.BFMatcher().knnMatch(da, db, k=2)
    good = [m for m, n in (p for p in pairs if len(p) == 2) if m.distance < ratio * n.distance]
    if len(good) < 12:
        raise SystemExit(f"patch: only {len(good)} feature matches ({what})")
    a = np.float32([ka[m.queryIdx].pt for m in good])
    b = np.float32([kb[m.trainIdx].pt for m in good])
    H, inl = cv2.findHomography(a, b, cv2.RANSAC, 4.0)
    n = int(inl.sum()) if inl is not None else 0
    print(f"  {what}: {len(good)} matches, {n} inliers")
    if H is None or n < 12:
        raise SystemExit(f"patch: no consistent homography ({what})")
    return H


def mesh_h(tdir, el, pose, size, near):
    """Homography taking artwork px to reference-frame px, from the banner's own mesh: its vertices
    near the region (texture coordinates → projected through the solved camera). Exact where the
    extraction put the cloth; no matching across the artwork's upscale and levelling."""
    m = json.load(open(os.path.join(tdir, "design", f"{el}.mesh.json")))
    P = np.array(m["positions"], float).reshape(-1, 3)
    uv = np.array(m["uvs"], float).reshape(-1, 2)
    w, h = size
    tex = np.stack([uv[:, 0] * (w - 1), (1 - uv[:, 1]) * (h - 1)], 1)  # flipY: v = 0 is the bottom row
    ti = np.clip(tex.round().astype(int), 0, [w - 1, h - 1])
    sel = near[ti[:, 1], ti[:, 0]] > 0
    px, z = project(P[sel], camera(pose["solution"], pose["size"]))
    H, _ = cv2.findHomography(tex[sel].astype(np.float32), px.astype(np.float32), 0)
    err = np.linalg.norm(cv2.perspectiveTransform(tex[sel][None].astype(np.float32), H)[0] - px, axis=1)
    print(f"  artwork → reference: {sel.sum()} mesh vertices, homography error {np.median(err):.2f} px median, {err.max():.2f} max")
    return H


def warp_poly_mask(mask, H, size):
    """mask (a's px) carried into b's px by H (a → b)."""
    return cv2.warpPerspective(mask, H, size, flags=cv2.INTER_NEAREST)


def colour_fit(src, dst, mask):
    """3×4 colour transform taking src colours to dst's, fitted on mask pixels (iteratively reweighted)."""
    s = src[mask > 0].astype(np.float64)
    d = dst[mask > 0].astype(np.float64)
    X = np.hstack([s, np.ones((len(s), 1))])
    w = np.ones(len(s))
    for _ in range(6):
        W = w[:, None]
        M, *_ = np.linalg.lstsq(X * W, d * W, rcond=None)
        r = np.linalg.norm(X @ M - d, axis=1)
        c = 1.5 * np.median(r) + 1e-6
        w = 1 / np.maximum(1, r / c)
    print(f"  colour fit on {len(s)} px, median residual {np.median(r):.1f}")
    return M


def run(tdir, tifo, cfg):
    el = cfg["element"]
    p = cfg["patch"]
    pose = json.load(open(os.path.join(tdir, cfg["pose"])))
    adir = os.path.dirname(os.path.dirname(os.path.join(tdir, cfg["pose"])))
    art_file = os.path.join(tdir, "design", f"{el}.png")
    art = cv2.imread(art_file, cv2.IMREAD_UNCHANGED)
    rgb, alpha = art[..., :3].copy(), art[..., 3]
    names = frames_in(adir, p["frames"])
    if not names:
        raise SystemExit(f"patch {el}: no frames in {p['frames']}")
    print(f"{el}: patch from {len(names)} frames ({names[0]} … {names[-1]}), reference {pose['frame']}")
    clean = clean_median(adir, names)

    h, w = rgb.shape[:2]
    region = np.zeros((h, w), np.uint8)
    cv2.fillPoly(region, [np.array(p["region"], np.int32)], 255)
    ctx = p.get("contextPx", 220)
    near = cv2.dilate(region, np.ones((2 * ctx + 1, 2 * ctx + 1), np.uint8))
    near[alpha < 128] = 0
    # The clean clip shows the sheet several times smaller than the artwork and in another exposure,
    # so it is reached through the reference frame (same scale as the artwork's source): artwork →
    # reference, reference → clean, then refined at the artwork's scale. Each match uses features round
    # the region only (the sheet is near-flat there, not as a whole); the region itself is lit in the
    # artwork and not in the clean frames, so it is left out of the matching.
    near_ring = near.copy()
    near_ring[region > 0] = 0
    ref = cv2.imread(os.path.join(adir, "frames", pose["frame"]))
    rsize = ref.shape[1::-1]
    H1 = mesh_h(tdir, el, pose, (w, h), near)
    ref_near = cv2.dilate(warp_poly_mask(near, H1, rsize), np.ones((41, 41), np.uint8))
    H2 = match_h(ref, clean, ref_near, None, ratio=0.8, what="reference → clean")
    H12 = H2 @ H1
    coarse = cv2.warpPerspective(clean, H12, (w, h), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)
    H3 = match_h(rgb, coarse, near_ring, near_ring, what="refine at the artwork's scale")
    warped = cv2.warpPerspective(clean, H12 @ H3, (w, h), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)

    feather = p.get("featherPx", 18)
    ring = cv2.dilate(region, np.ones((2 * feather + 41, 2 * feather + 41), np.uint8))
    ring[cv2.dilate(region, np.ones((2 * feather + 1, 2 * feather + 1), np.uint8)) > 0] = 0
    ring[alpha < 128] = 0
    M = colour_fit(warped, rgb, ring)
    fixed = np.clip(np.hstack([warped.reshape(-1, 3).astype(np.float64), np.ones((h * w, 1))]) @ M, 0, 255)
    fixed = fixed.reshape(h, w, 3)

    soft = cv2.GaussianBlur(region.astype(np.float32) / 255, (0, 0), feather / 2)
    soft = np.minimum(soft * 2, 1)[..., None]  # full inside, easing to 0 over the feather outside
    out = (rgb * (1 - soft) + fixed * soft).astype(np.uint8)

    x, y, bw, bh = cv2.boundingRect(near)
    pdir = os.path.join(adir, "patch")
    os.makedirs(pdir, exist_ok=True)
    cv2.imwrite(os.path.join(pdir, f"{el}-before.jpg"), rgb[y:y + bh, x:x + bw], [cv2.IMWRITE_JPEG_QUALITY, 88])
    cv2.imwrite(os.path.join(pdir, f"{el}-after.jpg"), out[y:y + bh, x:x + bw], [cv2.IMWRITE_JPEG_QUALITY, 88])
    cv2.imwrite(art_file, np.dstack([out, alpha]))
    print(f"  wrote {os.path.relpath(art_file)}")


def main():
    tdir = sys.argv[1]
    only = set(sys.argv[2:])
    tifo = json.load(open(os.path.join(tdir, "tifo.json")))
    for cfg in tifo.get("analysis", {}).get("banners", []):
        if "patch" in cfg and (not only or cfg["element"] in only):
            run(tdir, tifo, cfg)


if __name__ == "__main__":
    main()
