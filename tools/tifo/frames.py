"""Turn a tifo video into analysable material.

    tools/.venv/bin/python tools/tifo/frames.py <tifo-dir> <video> --start 75 --end 313 [--fps 2]

Writes, under <tifo-dir>/analysis/<video-stem>/:
  shots.json        shot boundaries (hard cuts) with a representative frame per shot
  frames/t0075.50.jpg   full-resolution frames at --fps (git-ignored; re-create any time)
  sheets/sheet-NN.jpg   labelled contact sheets (4x4) for reading the video at a glance
"""
import argparse
import json
import os
import sys

import cv2
import numpy as np


def hist(frame):
    hsv = cv2.cvtColor(cv2.resize(frame, (160, 90)), cv2.COLOR_BGR2HSV)
    h = cv2.calcHist([hsv], [0, 1], None, [32, 16], [0, 180, 0, 256])
    return cv2.normalize(h, h).flatten()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("tifo_dir")
    ap.add_argument("video")
    ap.add_argument("--start", type=float, default=0)
    ap.add_argument("--end", type=float, default=None)
    ap.add_argument("--fps", type=float, default=2.0)
    ap.add_argument("--cut", type=float, default=0.45, help="histogram distance that counts as a hard cut")
    a = ap.parse_args()

    cap = cv2.VideoCapture(a.video)
    if not cap.isOpened():
        sys.exit(f"cannot open {a.video}")
    vfps = cap.get(cv2.CAP_PROP_FPS)
    total = cap.get(cv2.CAP_PROP_FRAME_COUNT) / vfps
    end = min(a.end or total, total)
    stem = os.path.splitext(os.path.basename(a.video))[0]
    out = os.path.join(a.tifo_dir, "analysis", stem)
    os.makedirs(os.path.join(out, "frames"), exist_ok=True)
    os.makedirs(os.path.join(out, "sheets"), exist_ok=True)

    cap.set(cv2.CAP_PROP_POS_MSEC, a.start * 1000)
    step = 1.0 / a.fps
    next_t = a.start
    prev_h = None
    shots = [{"start": a.start}]
    saved = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
        if t > end:
            break
        h = hist(frame)
        if prev_h is not None and cv2.compareHist(prev_h, h, cv2.HISTCMP_BHATTACHARYYA) > a.cut:
            shots[-1]["end"] = round(t, 2)
            shots.append({"start": round(t, 2)})
        prev_h = h
        if t + 1e-6 >= next_t:
            name = f"t{t:07.2f}.jpg"
            cv2.imwrite(os.path.join(out, "frames", name), frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
            saved.append((t, name, len(shots) - 1))
            next_t += step
    shots[-1]["end"] = round(min(end, t), 2)
    for i, s in enumerate(shots):
        mids = [f for f in saved if f[2] == i]
        s["frames"] = len(mids)
        s["representative"] = mids[len(mids) // 2][1] if mids else None

    # contact sheets: 4x4, each tile labelled with time and shot number
    tw, th = 480, 270
    for n in range(0, len(saved), 16):
        sheet = np.zeros((th * 4, tw * 4, 3), np.uint8)
        for k, (t, name, si) in enumerate(saved[n : n + 16]):
            img = cv2.resize(cv2.imread(os.path.join(out, "frames", name)), (tw, th))
            label = f"{int(t // 60)}:{t % 60:05.2f}  shot {si}"
            cv2.rectangle(img, (0, 0), (tw, 26), (0, 0, 0), -1)
            cv2.putText(img, label, (6, 19), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
            r, c = divmod(k, 4)
            sheet[r * th : (r + 1) * th, c * tw : (c + 1) * tw] = img
        cv2.imwrite(os.path.join(out, "sheets", f"sheet-{n // 16:02d}.jpg"), sheet, [cv2.IMWRITE_JPEG_QUALITY, 80])

    json.dump({"video": os.path.basename(a.video), "fps": vfps, "start": a.start, "end": end, "sampleFps": a.fps, "shots": shots},
              open(os.path.join(out, "shots.json"), "w"), indent=1)
    print(f"{len(saved)} frames, {len(shots)} shots, {len(range(0, len(saved), 16))} sheets → {out}")


if __name__ == "__main__":
    main()
