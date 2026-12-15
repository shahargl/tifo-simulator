"""A hand-flag seat map for a display seen in footage of ANOTHER stadium: the pattern is read from the footage
as a flat grid (video_field.py), then laid over a block of seats here by relative position.

    tools/.venv/bin/python tools/tifo/rect_field.py <tifo-dir> [element …]   # default: all analysis.rectFields[]

The footage can't be solved against this stadium's model (a different bowl), so nothing is measured in
metres: the block seen in the video is taken as a rectangle bounded by an aisle or fence on each side, its
front rail along the bottom and the back of the tier at the top, and the pattern is stretched over the
chosen blocks the same way (u: left to right as seen from the pitch; v: the block's first row to its last).
The result is an ESTIMATE of which flag is where, and says so in its "source".

tifo.json → analysis.rectFields[]:
    { "element": "flags-acab", "grid": "analysis/<stem>/field.json", "seatMap": "design/seats.json",
      "stand": "north", "blocks": ["314", "315", "316"], "rows": [7, null],   # null: each block up to its own last row
      "redBelow": 0.5,           # v below this is the banner zone: plain red (the sheet hides it, a side view doesn't)
      "bannerZone": {"centreM": -1.1, "halfM": 20},   # ...only within this width of the banners; beside them the pattern shows
      "edge": true,              # the seat at each end of every row, and the whole top row (each block's own last row), hold flares, not flags
      "flareSeats": "design/flare-seats.json",
      "hand": {"count": 16, "rows": [13, 31], "seed": 3},       # a few scattered coloured hand flares inside the field
      "flash": {"rowStep": 3, "seatStep": 3, "rows": [9, 32], "seed": 5} }   # flashes: rows of strobing white lights

Writes the seat map {"seats": {id: "red"|"white"}} and, for `flareSeats`, {left, right, top, hand, flash}: seat ids in
order (bottom to top for the sides, left to right along the top; hand and flash in a shuffled order, so they
light at random) for pyro `placement.seats`. `flash` takes every `seatStep`-th seat of every `rowStep`-th row.

An already fitted field may instead use layout "ticket-rows": each native
block-row names its first ticket number and a string of r/w/d labels. This
also represents single-row blocks and tickets with identical lateral positions.
"""
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from extract_banner import OUTWARD  # noqa: E402


def h01(s):
    return int(hashlib.sha1(s.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def ticket_design(tifo, seats, cfg, grid):
    native = Counter(sid for sid, stand in zip(seats["ids"], seats["stand"]) if stand == cfg["stand"])
    out = {}
    first, last = cfg["rows"]
    for key, (start, labels) in grid["labels"].items():
        block, row = key.split("-")
        if block not in cfg["blocks"] or int(row) < first or (last is not None and int(row) > last):
            raise ValueError(f"Ticket row outside configured field: {key}")
        for n, label in enumerate(labels, start):
            if label == "d":
                continue
            sid = f"{key}-{n}"
            if native[sid] != 1:
                raise ValueError(f"Unknown or ambiguous flag ticket: {sid}")
            out[sid] = {"r": "red", "w": "white"}[label]
    return {
        "source": grid["source"],
        "element": cfg["element"],
        "palette": {p["id"]: p["color"] for p in tifo["palette"] if p["id"] in {"red", "white"}},
        "seats": dict(sorted(out.items())),
    }


def build(tifo_dir, tifo, seats, cfg):
    g = json.load(open(os.path.join(tifo_dir, cfg["grid"])))
    if g.get("layout") == "ticket-rows":
        result = ticket_design(tifo, seats, cfg, g)
        (Path(tifo_dir) / cfg["seatMap"]).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        print(f"{cfg['element']}: {len(result['seats'])} flags from native ticket rows")
        return
    lab = np.array([[c for c in r] for r in g["labels"]])
    NR, NC = lab.shape
    ids, stand = seats["ids"], seats["stand"]
    P = np.array(seats["position"], float).reshape(-1, 3)
    axis, sign = OUTWARD[cfg["stand"]]
    lat = 2 if axis == 0 else 0
    r0, r1 = cfg["rows"]  # r1 null: every block up to its own last row (the stand's top edge steps with its blocks)
    r1 = r1 if r1 is not None else 10**6
    blocks = set(cfg["blocks"])
    banner_zone = cfg.get("bannerZone")  # {centreM, halfM}: redBelow only where the banners hide the seats
    pick = []
    for i, sid in enumerate(ids):
        if stand[i] != cfg["stand"]:
            continue
        b, r, n = sid.split("-")
        if b in blocks and r.isdigit() and r0 <= int(r) <= r1:
            pick.append((i, b, int(r), int(n) if n.isdigit() else 0))
    last = {}  # each block's own last row: its top edge
    for i, b, r, n in pick:
        last[b] = max(last.get(b, 0), r)
    # the stand's left and right limits at each row (the outermost seats of the chosen blocks)
    lim = {}
    for i, b, r, n in pick:
        z = P[i, lat]
        lo, hi = lim.get(r, (1e9, -1e9))
        lim[r] = (min(lo, z), max(hi, z))
    outer = max(blocks, key=lambda b: max(P[i, lat] for i, bb, r, n in pick if bb == b))  # the stand's far end
    out, left, right, top, inside = {}, {}, {}, {}, []
    for i, b, r, n in pick:
        z = P[i, lat]
        lo, hi = lim[r]
        # seen from the pitch the stand's left is its low lateral end for the north stand (facing +x) and its
        # high end for the south stand: u runs left to right as the viewer sees it
        u = (z - lo) / (hi - lo)
        if sign < 0:
            u = 1 - u
        v = (r - r0) / (last[b] - r0)
        if cfg.get("edge"):
            # the side edges: the outermost seat of each row (not the step where a taller block rises over its
            # neighbour: the top edge there is that block's own last row)
            if z == lo or (z == hi and b == outer):
                (left if (z == lo) == (sign > 0) else right)[r] = ids[i]
                continue
            if r == last[b]:
                top[((z if sign > 0 else -z), ids[i])] = ids[i]  # along the stand, left to right as seen from the pitch
                continue
        j = min(NR - 1, int((1 - v) * NR))
        k = min(NC - 1, int(u * NC))
        c = lab[j, k]
        if v < cfg.get("redBelow", 0) and (not banner_zone or abs(z - banner_zone["centreM"]) < banner_zone["halfM"]):
            c = "r"
        if c == "d":
            continue  # nothing read here: the seat keeps its own fan
        out[ids[i]] = "red" if c == "r" else "white"
        inside.append((i, r, ids[i]))
    result = {
        "source": f"{cfg['grid']}: an ESTIMATE. The pattern read from another stadium's footage, laid over "
                  f"blocks {', '.join(cfg['blocks'])} rows {r0}-{r1} by relative position (see tools/tifo/rect_field.py)",
        "element": cfg["element"],
        "palette": {p["id"]: p["color"] for p in tifo["palette"]},
        "seats": out,
    }
    json.dump(result, open(os.path.join(tifo_dir, cfg["seatMap"]), "w"))
    n_red = sum(1 for c in out.values() if c == "red")
    print(f"{cfg['element']}: {len(out)} flags ({n_red} red, {len(out) - n_red} white); "
          f"edges {len(left)} + {len(right)}, top {len(top)}")
    if cfg.get("flareSeats"):
        hand = []
        hc = cfg.get("hand")
        if hc:
            pool = [sid for i, r, sid in inside if hc["rows"][0] <= r <= hc["rows"][1]]
            pool.sort(key=lambda s: h01(f"{hc.get('seed', 1)}:{s}"))
            hand = pool[:hc["count"]]
        flash = []
        fc = cfg.get("flash")
        if fc:
            rr = sorted({r for i, r, sid in inside if fc["rows"][0] <= r <= fc["rows"][1]})
            rows = rr[::fc.get("rowStep", 3)]
            for r in rows:
                line = sorted(((P[i, lat], sid) for i, rr_, sid in inside if rr_ == r))
                flash += [sid for _, sid in line[(r % fc.get("seatStep", 3))::fc.get("seatStep", 3)]]
            flash.sort(key=lambda s: h01(f"{fc.get('seed', 1)}:{s}"))
        flares = {
            "left": [left[r] for r in sorted(left)],
            "right": [right[r] for r in sorted(right)],
            "top": [v for _, v in sorted(top)],
            "hand": hand,
            "flash": flash,
        }
        json.dump(flares, open(os.path.join(tifo_dir, cfg["flareSeats"]), "w"))
        print("  flare seats:", {k: len(v) for k, v in flares.items()})


def main():
    tifo_dir = sys.argv[1]
    only = set(sys.argv[2:])
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    tifo = json.load(open(os.path.join(tifo_dir, "tifo.json")))
    seats = json.load(open(os.path.join(root, "stadiums", tifo["stadium"], "derived", "seats3d.json")))
    for cfg in tifo.get("analysis", {}).get("rectFields", []):
        if not only or cfg["element"] in only:
            build(tifo_dir, tifo, seats, cfg)


if __name__ == "__main__":
    main()
