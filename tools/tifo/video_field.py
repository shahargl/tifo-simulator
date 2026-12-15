"""Read a flag pattern off footage of a display in ANOTHER stadium: register frames, rectify the block, classify.

    ffmpeg -i video.mp4 -vf fps=10 frames/f%04d.jpg        # frames stay OUT of the repo (third-party footage)
    tools/.venv/bin/python tools/tifo/video_field.py <frames-dir> <out field.json> \
        --corners "TL=108,140 TR=915,146 BR=826,402 BL=468,410" [--frames 25] [--source "…"]

1. Every frame is registered to frame 0 (SIFT, chained, refined direct to frame 0 whenever it still matches),
   so a panning camera doesn't smear the pattern.
2. The four corners of the block, as read by eye in frame 0 (pixels), define a homography onto a flat canvas.
3. The first `--frames` registered frames are rectified, classified red / white / dark per pixel (red: R>40,
   R>=1.45 G, R>=1.2 B; white: not red, max channel >85, saturation <95) and voted per cell of a 140 x 64 grid.

Writes field.json: the label grid (row 0 = the top of the block; u left to right as seen from the front) and
the corners, which rect_field.py lays over seats by relative position. Only the pattern is kept; no frame is
written anywhere. The corners are a hand reading, so the result is an estimate and says so.
"""
import argparse
import glob
import json
import os

import cv2
import numpy as np

CANVAS = (900, 765)
CELLS = (140, 64)  # columns, rows


def register(files):
    """Homographies frame k -> frame 0."""
    sift = cv2.SIFT_create(4000)
    bf = cv2.BFMatcher()
    feats = []
    for p in files:
        feats.append(sift.detectAndCompute(cv2.cvtColor(cv2.imread(p), cv2.COLOR_BGR2GRAY), None))

    def between(a, b):
        (ka, da), (kb, db) = a, b
        good = [m[0] for m in bf.knnMatch(da, db, k=2) if len(m) == 2 and m[0].distance < 0.75 * m[1].distance]
        if len(good) < 12:
            return None, 0
        A = np.float32([ka[g.queryIdx].pt for g in good])
        B = np.float32([kb[g.trainIdx].pt for g in good])
        H, mask = cv2.findHomography(A, B, cv2.RANSAC, 3.0)
        return H, int(mask.sum()) if mask is not None else 0

    Hs, chain = [np.eye(3)], np.eye(3)
    for k in range(1, len(feats)):
        H, _ = between(feats[k], feats[k - 1])
        chain = chain @ (H if H is not None else np.eye(3))
        chain = chain / chain[2, 2]
        Hd, nd = between(feats[k], feats[0])
        if Hd is not None and nd >= 60:
            chain = Hd
        Hs.append(chain.copy())
    return Hs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("out")
    ap.add_argument("--corners", required=True, help='"TL=x,y TR=x,y BR=x,y BL=x,y" in frame-0 pixels')
    ap.add_argument("--frames", type=int, default=25, help="how many frames to vote over")
    ap.add_argument("--fps", type=float, default=10)
    ap.add_argument("--source", default="")
    a = ap.parse_args()

    files = sorted(glob.glob(os.path.join(a.dir, "*.jpg")))[: a.frames]
    corners = {k: [float(v) for v in xy.split(",")] for k, xy in (c.split("=") for c in a.corners.split())}
    im0 = cv2.imread(files[0])
    size = (im0.shape[1], im0.shape[0])
    W, Hh = CANVAS
    R = cv2.getPerspectiveTransform(
        np.float32([corners["TL"], corners["TR"], corners["BR"], corners["BL"]]),
        np.float32([[0, 0], [W, 0], [W, Hh], [0, Hh]]),
    )
    Hs = register(files)
    nc, nr = CELLS
    votes = np.zeros((nr, nc, 3))
    for p, H in zip(files, Hs):
        r = cv2.warpPerspective(cv2.warpPerspective(cv2.imread(p), H, size), R, CANVAS, flags=cv2.INTER_AREA)
        sat = cv2.cvtColor(cv2.GaussianBlur(r, (0, 0), 2), cv2.COLOR_BGR2HSV)[..., 1].astype(int)
        B, G, Rr = [r[..., i].astype(int) for i in range(3)]
        red = (Rr > 40) & (Rr >= 1.45 * G) & (Rr >= 1.2 * B)
        white = (~red) & (np.maximum(np.maximum(Rr, G), B) > 85) & (sat < 95)
        dark = ~(red | white)
        for j in range(nr):
            for i in range(nc):
                sl = (slice(int(j * Hh / nr), int((j + 1) * Hh / nr)), slice(int(i * W / nc), int((i + 1) * W / nc)))
                votes[j, i] += [red[sl].mean(), white[sl].mean(), dark[sl].mean()]
    # Dark cells are flags in shade or the gaps between them, not a different thing: a stand of flags has no
    # holes, so each cell is red or white by the larger vote (the pattern reads as a field, not a mosaic with gaps)
    lab = (votes[..., 1] > votes[..., 0]).astype(int)
    rows = ["".join("rw"[v] for v in row) for row in lab]
    json.dump({
        "source": a.source or f"{len(files)} frames at {a.fps:g} fps, registered to frame 0 and rectified",
        "method": "tools/tifo/video_field.py",
        "corners": {**corners, "frame": f"frame 0 of the video, {size[0]}x{size[1]} px"},
        "cells": {"cols": nc, "rows": nr, "note": "row 0 is the top of the block (v=1); u runs left to right as seen from the front"},
        "legend": {"r": "red flag", "w": "white flag (cells too dark to read are given to the larger of the two votes)"},
        "labels": rows,
    }, open(a.out, "w"), indent=1)
    print("wrote", a.out, np.bincount(lab.ravel(), minlength=2) / lab.size)


if __name__ == "__main__":
    main()
