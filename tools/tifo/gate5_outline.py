"""Rebuild the three casting paths of the ACAB Gate 4–5 adaptation.

    python3 tools/tifo/gate5_outline.py          # update only those elements
    python3 tools/tifo/gate5_outline.py --check  # read-only reproducibility check

The blue marks on lk-outline-overlay.png describe a silhouette, not surveyed
positions. Work in Bloomfield's existing seat/banner coordinate system. Use
the locked camera only for sampling the path. Only selected marks are assigned
to real fans, and the final visible light originates at their moving hands.
"""
import argparse
from bisect import bisect_left
from itertools import accumulate, pairwise
import json
import math
import os
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TIFO = ROOT / "tifos/2026-27-gate5-acab-rebuild"
SIDES = ("left", "right", "top")
DESCRIPTIONS = {
    "left": "A line of raised hands follows the left diagonal down the aisle. Initially only a few groups are lit; by the rest view overlapping spill and smoke define the edge.",
    "right": "A line of handheld lights rounds the right bend. Individual white tips stay distinct inside the warm smoke along the edge.",
    "top": "A close-spaced run of handheld lights crowns the flag field. There are small gaps between groups, but the smoke from neighboring hands overlaps across the back row.",
}


def load(path):
    return json.loads(path.read_text())


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def projector(pose):
    # 1024-wide units of the 1888 x 602 review crop, centred on a 16:9 image.
    # No zoom-to-fit: this is the preset's vertical FOV at its full 16:9 size.
    pos, fw, up = (pose[k] for k in ("position", "forward", "up"))
    right = (fw[1]*up[2]-fw[2]*up[1], fw[2]*up[0]-fw[0]*up[2], fw[0]*up[1]-fw[1]*up[0])
    right = tuple(c / math.hypot(*right) for c in right)
    focal = (1024 * 9/16 / 2) / math.tan(math.radians(pose["vfovDeg"]) / 2)

    def project(p):
        v = tuple(x - y for x, y in zip(p, pos))
        depth = sum(a*b for a, b in zip(v, fw))
        return (512 + focal * sum(a*b for a, b in zip(v, right)) / depth,
                512 * 602/1888 - focal * sum(a*b for a, b in zip(v, up)) / depth, depth)
    return project


def dots(polyline, project, start, spread, corners):
    # Equal image-space intervals leave a visible dark gap between cores even
    # on the foreshortened aisles. Perspective-correct interpolation along the
    # *3D* segments; a small odd/even cue offset retains the dotted reveal.
    image = [project(p) for p in polyline]
    cum = list(accumulate((math.dist(a[:2], b[:2]) for a, b in pairwise(image)), initial=0))
    count = max(2, round(cum[-1] / 11))
    out = []
    for k in range(0 if corners else 1, count + (1 if corners else 0)):
        d = cum[-1] * k / count
        i = max(0, min(len(cum)-2, bisect_left(cum, d) - 1))
        t = (d - cum[i]) / (cum[i+1] - cum[i])
        a, b = image[i][2], image[i+1][2]
        xyz = mix(polyline[i], polyline[i+1], t * a / ((1-t)*b + t*a))
        out.append(dict(zip("xyz", (round(c, 3) for c in xyz)),
                        **{"from": round(start + spread * k/count + (k % 2)*0.07, 3)}))
    return out


def geometry(spec):
    assert spec["id"] == TIFO.name and spec["stadium"] == "bloomfield"
    seats = load(ROOT / "stadiums/bloomfield/derived/seats3d.json")
    xyz = dict(zip(seats["ids"], zip(*[iter(seats["position"])]*3)))
    project = projector(load(TIFO / spec["analysis"]["poses"][0])["solution"])

    def edge(seat, lateral=0):
        x, y, z = xyz[seat]
        return (x - 1.2, y + 2.45, z + lateral)

    # The rear audience line steps up at the left of the scoreboard; do not
    # continue out of the marked area to the very highest seat in block 311.
    # In the middle, follow every occupied back-row seat of the curved tier.
    middle = sorted((edge(s) for s in xyz if s.split("-")[0] in
                     {"313", "314", "315", "316", "317"} and s.split("-")[1] == "33"),
                    key=lambda p: p[2])
    top = [edge(s) for s in ("312-37-21", "312-36-23", "312-34-32", "312-34-55")]
    top += middle + [edge("318-33-220"), edge("318-34-228"), edge("318-34-235", 1.25)]

    # Feet of the diagonals only; no light run follows the front rail.
    x, _, z = xyz["312-7-25"]
    left_foot = (x - 4.5, 4.0, z - 0.17)
    x, _, z = xyz["318-7-232"]
    right_foot = (x - 4.3, 3.12, z - 0.69)

    # The annotations cross aisles, not just seats. Lateral offsets bridge
    # the truncated ends of rows at the left foot and the right-hand bend.
    left = [top[0], edge("312-34-22"), edge("312-30-21"), edge("312-26-21"),
            edge("312-22-20"), edge("312-18-20"), edge("312-14-20", -0.3),
            edge("312-10-24", -1.9), edge("312-7-25", -2.15), left_foot]
    right = [right_foot, edge("318-7-232", 2.25), edge("318-14-237", 2.45),
             edge("318-18-237", 2.6), edge("318-22-241", 2.4),
             edge("318-26-241", 1.5), edge("318-30-238", 0.9), top[-1]]
    # Only horizontal runs own their corner dots: no doubled corner sprites.
    paths = {s: dots(line, project, start, spread, s == "top")
            for s, line, start, spread in (("left", left, 0.05, 0.22), ("right", right, 0.09, 0.22),
                                           ("top", top, 0.04, 0.19))}
    # Frame zero already has several independent bright groups along the crown
    # and a spot on each diagonal. Negative times pre-roll the *visual* wisps;
    # nothing in the footage tells us when these lights actually began.
    for side, marks in (("top", [0,7,9,12,17,26,34,46,48,58,65,68,76,80,86]),
                        ("left", [0,3,6]), ("right", [4,11])):
        for j in marks:
            paths[side][j]["from"] = round(-1.6 - .4*(j%5), 2)
    # The rear is already much more developed than the descending edges at frame one.
    # Neighbours of the visible clusters build haze before the first bright frame;
    # keep the intervening dark pockets, rather than prelighting a uniform rectangle.
    for j in (1, 8, 11, 18, 27, 33, 47, 57, 66, 75, 79, 85):
        paths["top"][j]["from"] = round(-.65 - .28*(j%6), 2)
    return paths


def patch(raw):
    """Replace only the selected array members; leave all other bytes intact."""
    spec = json.loads(raw)
    points = geometry(spec)
    i = re.search(r'"elements"\s*:\s*\[', raw).end()
    decoder = json.JSONDecoder()
    changes, found = [], set()

    def encode(e):
        return json.dumps(e, ensure_ascii=False, indent=2).replace("\n", "\n    ")

    def update(e, side):
        e["description"] = DESCRIPTIONS[side]
        pl = e["placement"]
        for key in ("seats", "heldM", "spreadS"):
            pl.pop(key, None)
        pl["points"] = points[side]  # preserve renderer's style and independent edits
        if side in ("left", "right"):
            pl["bearerMarks"] = list(range(len(points[side])))
        elif side == "top":
            # A longer run than either diagonal, not an equal count stretched across the wall.
            pl["bearerMarks"] = [j for j, p in enumerate(points[side])
                                 if j % 8 in (0, 2, 3, 5, 7) or p["from"] < 0 or j == len(points[side])-1]
        return encode(e)

    for expected in spec["elements"]:
        i += len(raw[i:]) - len(raw[i:].lstrip(" \r\n\t,"))
        e, j = decoder.raw_decode(raw, i)
        assert e["id"] == expected["id"]
        side = e["id"].removeprefix("flares-")
        if e["id"] == "flares-" + side and side in SIDES:
            assert side not in found
            found.add(side)
            text = update(e, side)
            if e == expected:
                text = raw[i:j]
            changes.append((i, j, text))
        i = j
    assert found == set(SIDES)
    for i, j, text in reversed(changes):
        raw = raw[:i] + text + raw[j:]
    return raw, points


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="fail if checked-in geometry is stale")
    args = parser.parse_args()
    path = TIFO / "tifo.json"
    while True:
        raw = path.read_text()
        result, points = patch(raw)
        if raw == result:
            break
        if args.check:
            raise SystemExit("Stale Gate 4–5 outline; run this script without --check")
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
            tmp.write(result)
        temp = Path(tmp.name)
        try:
            temp.chmod(path.stat().st_mode)
            if path.read_text() != raw:
                continue  # another editor changed the file; merge against the fresh version
            os.replace(temp, path)
            break
        finally:
            temp.unlink(missing_ok=True)
    print("Gate 4–5 virtual outline:", ", ".join(f"{s} {len(points[s])}" for s in SIDES))


if __name__ == "__main__":
    main()
