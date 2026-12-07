"""Use the original, uncropped photo; print repeatable diagnostics and make a labelled sheet.

python compare-frames.py /path/to/Foot_32_2324.jpg artifacts/comparison/candidate.png
Needs numpy + OpenCV; writes only next to the supplied render.
"""
import sys
from pathlib import Path
from shutil import copyfile
import cv2 as cv
import numpy as np

def original(path):
    a = cv.imread(str(path))
    if a is None or a.shape[:2] != (932, 2048):
        raise ValueError(f"{path}: expected the full 2048 × 932 frame")
    return a

def label(img, text):
    h, w = img.shape[:2]
    strip = np.full((48, w, 3), (29, 28, 27), np.uint8)
    cv.putText(strip, text, (16, 32), cv.FONT_HERSHEY_SIMPLEX, .83,
               (239, 239, 240), 1, cv.LINE_AA)
    return np.vstack([strip, img])

if __name__ == "__main__":
    src, dst = map(Path, sys.argv[1:3])
    ref, render = original(src), original(dst)
    # Manually marked on the original. Fixed positions, not regions chosen from the render.
    for name, (x, y, w, h) in {
        "open sky": (852, 56, 95, 55),
        "far grass": (774, 412, 77, 47),
        "sunlit grass": (958, 574, 70, 38),
        "upper east crowd": (130, 212, 90, 74),
        "local supporters": (570, 760, 340, 172),
    }.items():
        med = lambda a: np.rint(np.median(a[y:y+h, x:x+w, ::-1],axis=(0,1))).astype(int)
        print(f"{name:18s}median sRGB: photo {med(ref)}  render {med(render)}")
    sheet = np.vstack([label(ref, "01   PHOTOGRAPH   /   2048 x 932"),
                       label(render, "02   THREE.JS RENDER   /   same frame, no photo overlay")])
    path = dst.with_name(dst.stem + "-vs-photo.jpg")
    if not cv.imwrite(str(path), sheet, [cv.IMWRITE_JPEG_QUALITY, 93]):
        raise OSError(path)
    print(path)
    if "--local-copy" in sys.argv[3:]:
        # Optional local-dev wipe in the existing simulator; never part of dist.
        if src.resolve()!=dst.with_name("reference.jpg").resolve():
            copyfile(src,dst.with_name("reference.jpg"))
    if "--crops" in sys.argv[3:]:
        for name,(x1,y1,x2,y2) in {
            "left":(0,456,670,932),"middle":(650,600,1420,932),"right":(1390,380,2048,932)
        }.items():
            crop=np.vstack([label(a[y1:y2,x1:x2],s) for a,s in
                            [(ref,"Photograph"),(render,"Render")]])
            cv.imwrite(str(dst.with_name(dst.stem+"-"+name+".jpg")),crop)
