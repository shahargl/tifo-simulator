"""Rebuild/check the *holders* of the Gate 5 adaptation. No effects or media outputs.

    tools/.venv/bin/python -B tools/tifo/gate5_flags.py
    tools/.venv/bin/python -B tools/tifo/gate5_flags.py --check
    tools/.venv/bin/python -B tools/tifo/gate5_flags.py --check --video /path/to/xt6nPXB1yB9K_DzD.mp4

The hand reading is in opening-crop pixels. The two landmarks in screenFit
transfer that reading to the fixed Bloomfield review view. The whole-end
adaptation reinforces the traced pockets and continues their colors across
the other native blocks. Neither the added holders nor the original trace
are a source headcount. No artwork or crowd is placed on aisles.
"""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import json
import math
from pathlib import Path

import cv2
import numpy as np

from gate5_outline import ROOT, TIFO, load, projector
from rect_field import h01, ticket_design


def interpolate(a, b, t):
    return a + (b - a) * t


def lateral_fit(trace, y):
    back, front = (trace["screenFit"][k] for k in ("back", "cornice"))
    t = (y - back["y"]) / (front["y"] - back["y"])
    fits = []
    for anchor in (back, front):
        x, dest = anchor["x"], anchor["viewX"]
        slope = (dest[1] - dest[0]) / (x[1] - x[0])
        fits.append((slope, dest[0] - slope * x[0]))
    return [interpolate(a, b, t) for a, b in zip(*fits)]


@dataclass(frozen=True)
class Ticket:
    sid: str
    block: str
    row: int
    number: int
    x: float
    z: float
    view_x: float


def native_tickets(model, cfg, project):
    duplicates = {sid for sid, n in Counter(model["ids"]).items() if n > 1}
    stairs = [cv2.convexHull(np.float32(o["footprint"])) for o in model["obstacles"]
              if o.get("stand") == cfg["stand"] and o["kind"] == "stair"]
    first, last = cfg["rows"]
    for i, (sid, stand) in enumerate(zip(model["ids"], model["stand"])):
        if stand != cfg["stand"] or sid in duplicates:
            continue
        block, r, n = sid.split("-")
        if block not in cfg["blocks"] or not (first <= int(r) and (last is None or int(r) <= last)):
            continue
        x, y, z = model["position"][3*i:3*i+3]
        if any(cv2.pointPolygonTest(p, (x, z), False) >= 0 for p in stairs):
            continue
        yield Ticket(sid, block, int(r), int(n), x, z, project((x, y+2, z))[0])


def source_position(trace, ticket):
    back, front = (trace["screenFit"][k] for k in ("back", "cornice"))
    y = interpolate(back["y"], front["y"], (ticket.row-back["row"]) / (front["row"]-back["row"]))
    slope, intercept = lateral_fit(trace, y)
    return (ticket.view_x-intercept) / slope, y


def traced_anchors(tickets, trace):
    # Preserve the original registration, including the omitted outer edge.
    # Lower blocks are an extension of the artwork, not new source anchors.
    upper = [s for s in tickets if s.block.startswith("3")]
    last, limits = {}, {}
    outer = max(upper, key=lambda s: s.z).block
    for s in upper:
        last[s.block] = max(last.get(s.block, s.row), s.row)
        lo, hi = limits.get(s.row, (s.z, s.z))
        limits[s.row] = min(lo, s.z), max(hi, s.z)
    by_row = defaultdict(list)
    for s in upper:
        lo, hi = limits[s.row]
        if s.row != last[s.block] and s.z != lo and (s.z != hi or s.block != outer):
            by_row[s.row].append((s.view_x, s.sid))
    back, front = (trace["screenFit"][k] for k in ("back", "cornice"))
    out, missed = {}, []
    for band in trace["bands"]:
        y = band["y"]
        t = (y - back["y"]) / (front["y"] - back["y"])
        row = round(interpolate(back["row"], front["row"], t))
        slope, intercept = lateral_fit(trace, y)
        candidates = []
        for colour, *xs in band["pockets"]:
            for x in xs:
                target = x*slope + intercept
                px, sid = min(by_row[row], key=lambda s: (abs(s[0]-target), s[1]))
                candidates.append((abs(px-target), px, sid, x, colour))
        kept = []
        for error, px, sid, x, colour in sorted(candidates):
            # More than ~half the typical 20–25 px distance between crests is
            # a different pocket/side of an aisle. Don't accumulate cloths at
            # block ends when the two stadiums have incompatible access gaps.
            if error > 11 or any(abs(px-other) < 10 for other in kept):
                missed.append((x, y))
                continue
            kept.append(px)
            out[sid] = colour
    return out, missed


def pocket_sampler(trace):
    crests = [(x, b["y"], c) for b in trace["bands"] for c, *xs in b["pockets"] for x in xs]
    cx, cy = np.array([p[:2] for p in crests]).T
    mask = sample_mask()
    # These are the complete, unobstructed cross-sections *in this trace*.
    # The intervening bands stop at the two signs; the last three stop at cloth.
    full = [b for b in trace["bands"] if b["y"] in (94, 120, 149, 237, 263)]
    last_y = full[-1]["y"]

    def colour(x, y):
        # Approximately one inter-fold distance. Overlap consecutive bands,
        # without borrowing a flag across a dark source pocket.
        d = ((cx-x)/18)**2 + ((cy-y)/21)**2
        j = int(np.argmin(d))
        if 172 < y < 224 and (299 < x < 378 or 650 < x < 750):
            return None
        if d[j] <= 1:
            return crests[j][2]
        ix, iy = round(x), round(y)
        if 0 <= iy < mask.shape[0] and 0 <= ix < mask.shape[1] and mask[iy, ix]:
            return None
        # Off-camera flanks and the front behind the banners are adaptations:
        # carry an unobstructed cross-section around each bend (reflect at its
        # red shoulders) and keep the diagonal moving right toward the rail.
        band = min(full, key=lambda b: abs(y-b["y"]))
        xs = [(px, c) for c, *line in band["pockets"] for px in line]
        lo, hi = xs[0][0], xs[-1][0]
        width = hi-lo
        u = (x - lo - .55 * max(0, y-last_y)) % (2*width)
        target = lo + min(u, 2*width-u)
        px, c = min(xs, key=lambda p: abs(p[0]-target))
        return c if abs(px-target) <= 18 else None
    return colour


@dataclass
class Cast:
    field: dict
    design: dict
    anchors: dict
    missed: list
    points: dict
    tickets: list


def build(spec, cfg, trace):
    model = load(ROOT / f"stadiums/{spec['stadium']}/derived/seats3d.json")
    project = projector(load(TIFO / spec["analysis"]["poses"][0])["solution"])
    tickets = list(native_tickets(model, cfg, project))
    anchors, missed = traced_anchors(tickets, trace)
    out = anchors.copy()
    colour = pocket_sampler(trace)
    occupied = defaultdict(list)
    for s in tickets:
        if s.sid in out:
            occupied[s.row].append(s)
    coords = {s.sid: source_position(trace, s) for s in tickets}
    # Stagger the neighboring ranks, with a one-seat variation in phase; never
    # dice-roll the color. Space poles a little wider in the interior flash
    # area: free *nearby* hands matter there, not just free people somewhere
    # else in the bowl. Keep this independent of any derived light-seat list.
    for s in sorted(tickets, key=lambda s: s.sid):
        interior = -35 <= s.z <= 33 and (19 if abs(s.z) < 21 else 13) <= s.row <= 29
        # The front rank between the two sheets carries the lower lights.
        # Poles there sweep across the printed letters. Stagger the extra
        # lower-tier flags behind the panels; uncovered wings keep row one.
        behind_letters = s.block in ("214", "215", "216") and -20.1 < s.z < 17.9
        if behind_letters and s.row <= 2:
            continue
        stride = 6 if interior else 2 if behind_letters else 4
        group, within = divmod(s.number + (stride//2)*s.row + int(s.block), stride)
        if within != int(h01(f"{s.block}/{s.row}/{group}") > .5):
            continue
        if any(math.hypot(s.x-other.x, s.z-other.z) < (0.95 if behind_letters else 1.15) for other in occupied[s.row]):
            continue
        c = colour(*coords[s.sid])
        if c:
            out[s.sid] = c
            occupied[s.row].append(s)

    # A relative (z,row/last) raster cannot distinguish block 217's sixteen
    # single-row tickets: they all have the same z. Bake the final cast in
    # native row/seat coordinates for a lossless, media-free rect_field decode.
    lines = defaultdict(list)
    for s in tickets:
        lines[f"{s.block}-{s.row}"].append(s)
    labels = {}
    for key, line in sorted(lines.items()):
        lo, hi = min(s.number for s in line), max(s.number for s in line)
        cells = ["d"] * (hi-lo+1)
        for s in line:
            cells[s.number-lo] = out.get(s.sid, "d")[0]
        labels[key] = [lo, "".join(cells)]
    field = {
        "source": f"{cfg['trace']}: native holders fitted to opening-frame pockets, with an estimated whole-end continuation by {cfg['builder']}. Not real supporter IDs.",
        "method": cfg["builder"],
        "layout": "ticket-rows",
        "note": "Each block-row maps to [first ticket number, consecutive labels]. Dark also covers missing or ambiguous tickets. Not a source image.",
        "legend": {"r": "estimated red holder", "w": "estimated white holder", "d": "unassigned"},
        "labels": labels,
    }
    design = ticket_design(spec, model, cfg, field)
    if design["seats"] != out:
        raise ValueError("Interchange field lost native assignments")
    return Cast(field, design, anchors, missed, {sid: (*coords[sid], c) for sid, c in out.items()}, tickets)


# Break the crop into 64 x 30 px windows. The guards exclude the brilliant
# edges, banner faces, smoke at the roof and the advertising at the tunnel
# mouths. The *dark crowd above* those signs is part of the comparison.
def sample_mask():
    mask = np.zeros((415, 1024), np.uint8)
    cv2.fillPoly(mask, [np.int32([(45,90),(985,90),(949,186),(892,337),
                                  (445,361),(260,252),(115,154)])], 1)
    for polygon in (
        [(453,295),(490,286),(503,291),(526,282),(563,272),(573,283),
         (667,268),(673,276),(758,257),(767,283),(790,272),(875,262),(879,375),(446,375)],
        [(304,204),(375,204),(394,226),(302,224)],
        [(647,203),(740,200),(753,229),(649,231)],
        [(538,76),(597,70),(601,105),(536,106)],
    ):
        cv2.fillPoly(mask, [np.int32(polygon)], 0)
    return mask.astype(bool)


def windows():
    mask = sample_mask()
    for y in range(80, 350, 30):
        for x in range(0, 1024, 64):
            ys, xs = slice(y, y+30), slice(x, x+64)
            guard = mask[ys, xs]
            if guard.sum() >= 640:  # no tiny slivers mostly outside the display
                yield x, y, ys, xs, guard


def measurements(video, trace):
    cap = cv2.VideoCapture(str(video))
    sift, matcher = cv2.SIFT_create(3500), cv2.BFMatcher()
    cv2.setRNGSeed(5)
    samples = []
    crop = trace["cropToFrame0"]
    crop_to_0 = np.diag([*crop["scale"], 1.0])
    crop_to_0[:2, 2] = crop["offset"]
    frames = [0, 12, 24]  # same opening before dense smoke; not repeated counts
    try:
        for n in frames:
            cap.set(cv2.CAP_PROP_POS_FRAMES, n)
            ok, im = cap.read()
            if not ok or im.shape[:2] != (718, 1276):
                raise ValueError(f"Expected 1276 × 718 opening footage, cannot read frame {n}")
            # Match only the static surroundings, not moving flags or smoke.
            static = np.full(im.shape[:2], 255, np.uint8)
            cv2.fillPoly(static, [np.int32([(30,75),(975,83),(901,450),(405,475)])], 0)
            kp, desc = sift.detectAndCompute(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY), static)
            if n == 0:
                ref_kp, ref_desc = kp, desc
                to_zero = np.eye(3)
            else:
                good = [ab[0] for ab in matcher.knnMatch(desc, ref_desc, k=2)
                        if len(ab) == 2 and ab[0].distance < 0.72*ab[1].distance]
                if len(good) < 50:
                    raise ValueError(f"Too few static matches in frame {n}")
                to_zero, inliers = cv2.findHomography(np.float32([kp[m.queryIdx].pt for m in good]),
                                                       np.float32([ref_kp[m.trainIdx].pt for m in good]), cv2.RANSAC, 2)
                if to_zero is None or inliers.sum() < 50:
                    raise ValueError(f"Cannot register frame {n}")
            im = cv2.warpPerspective(im, np.linalg.inv(crop_to_0) @ to_zero, tuple(trace["cropSize"]))
            b, g, r = im.astype(np.float32).transpose(2, 0, 1)
            red = (r > 43) & (r > 1.45*g) & (r > 1.2*b)
            white = (~red) & (np.maximum.reduce([r,g,b]) > 87) & (cv2.cvtColor(im, cv2.COLOR_BGR2HSV)[:,:,1] < 98)
            samples.append([(red[ys,xs][guard].mean(), white[ys,xs][guard].mean()) for _,_,ys,xs,guard in windows()])
    finally:
        cap.release()
    return {
        "source": "xt6nPXB1yB9K_DzD.mp4",
        "frames": frames,
        "measurement": "Static-feature registration; mean red/white pixel area by 64 x 30 px crop window, in percent. Other pixels are dark/unclassified. Only windows with >= 640 unmasked pixels. Not a segmentation of individual flags.",
        "columns": ["left", "top", "redPercent", "whitePercent"],
        "windows": [[x, y, *np.rint(a * 100).astype(int).tolist()] for (x,y,*_), a in zip(windows(), np.mean(samples, axis=0))],
    }


def agreement(projected, evidence):
    # A flag-sized footprint (~22 x 34 px between adjacent folds in the crop)
    # is only a counting kernel. This is not a render/shape/animation metric.
    proxies = np.zeros((415, 1024), np.uint8)
    for x, y, colour in projected:
        cv2.ellipse(proxies, (round(x),round(y)), (11,17), 0, 0, 360, 1 if colour == "red" else 2, -1)
    actual, predicted, weights = [], [], []
    records = {(x,y):(r/100,w/100) for x,y,r,w in evidence["windows"]}
    for x,y,ys,xs,guard in windows():
        flags = proxies[ys,xs][guard]
        actual.append(records[x,y])
        predicted.append([(flags == i).mean() for i in (1,2)])
        weights.append(len(flags))
    if len(records) != len(actual):
        raise ValueError("Stored source comparison windows differ")
    def corr(a, b):
        a = a - np.average(a, weights=weights)
        b = b - np.average(b, weights=weights)
        return np.sum(weights*a*b) / np.sqrt(np.sum(weights*a*a) * np.sum(weights*b*b))
    red, white = np.array(actual).T
    mapped_r, mapped_w = np.array(predicted).T
    return (corr(red, mapped_r), corr(white, mapped_w),
            corr(1-red-white, 1-mapped_r-mapped_w))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true", help="read-only check of the checked-in map/grid")
    ap.add_argument("--video", type=Path, help="decode opening frames and compare live source measurements")
    ap.add_argument("--save-evidence", action="store_true", help="save coarse window statistics; requires --video, not --check")
    a = ap.parse_args()
    if a.save_evidence and (not a.video or a.check):
        ap.error("--save-evidence requires --video and cannot be used with --check")
    spec = load(TIFO / "tifo.json")
    cfg = next(c for c in spec["analysis"]["rectFields"] if c["element"] == "flags-acab")
    trace = load(TIFO / cfg["trace"])
    cast = build(spec, cfg, trace)
    evidence_path = TIFO / cfg["evidence"]
    evidence = measurements(a.video, trace) if a.video else load(evidence_path)
    red, white, gap = agreement(cast.points.values(), evidence)
    if not (red > 0.65 and white > 0.65 and gap > 0.45):
        raise SystemExit(f"Source area distribution lost: red r={red:.3f}, white r={white:.3f}, dark r={gap:.3f}")
    if a.check and a.video:
        stored = np.array(load(evidence_path)["windows"])
        live = np.array(evidence["windows"])
        if stored.shape != live.shape or not np.array_equal(stored[:,:2], live[:,:2]) or np.abs(stored[:,2:] - live[:,2:]).max() > 2:
            raise SystemExit("Stored area evidence differs from the opening footage")
    results = [(TIFO / cfg["seatMap"], cast.design), (TIFO / cfg["grid"], cast.field)]
    if a.save_evidence:
        results.append((evidence_path, evidence))
    for path, obj in results:
        if a.check:
            if load(path) != obj:
                raise SystemExit(f"Stale {path.name}; regenerate with {cfg['builder']}")
        else:
            path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")
    seats = cast.design["seats"]
    counts = Counter(seats.values())
    print(f"{len(seats)} native holders ({counts['red']} red, {counts['white']} white) of {len(cast.tickets)} eligible tickets; "
          f"{len(cast.anchors)} source anchors retained ({len(cast.missed)} estimates skipped at gaps), "
          f"{len(seats)-len(cast.anchors)} added for Bloomfield.")
    for tier in ("2", "3"):
        blocks = sorted(b for b in cfg["blocks"] if b.startswith(tier))
        by_block = Counter(sid.split("-")[0] for sid in seats)
        print(f"  {tier}xx: {sum(by_block[b] for b in blocks)} flags; "
              + ", ".join(f"{b}: {by_block[b]}" for b in blocks))
    print(f"Source vs reprojected holder footprint area, weighted Pearson r over {len(evidence['windows'])} windows: "
          f"red {red:.3f}, white {white:.3f}, dark/unassigned {gap:.3f}.")


if __name__ == "__main__":
    main()
