"""A hand-flag seat map for a display no footage reads seat by seat: every seat of the stand holds a flag
whose colour is drawn from stated shares by a seeded hash, with the seats behind a sheet marked covered.

    tools/.venv/bin/python tools/tifo/hand_flags.py <tifo-dir> [element …]

tifo.json → analysis.handFlags[]:
    { "element": "flags-pennant", "seatMap": "design/seats-pennant.json",
      "stands": ["south"], "shares": {"yellow": 0.5, "blue": 0.5}, "height": 1.4,
      "coveredBy": ["pennant"], "seed": 1 }
    "pattern": "blocks" instead of "shares" gives a checkerboard of whole seat-plan blocks: with "colors": [a, b],
    a block's colour is a when (its number's last two digits + its tier digit) is even, else b: neighbouring
    blocks along a tier alternate, and each tier alternates against the one below it. Blocks with a name
    instead of a number (VIP, boxes, media) hold no flag.
The colours are an ESTIMATE of the mix (a photograph shows checkered flags on every seat; which seat holds
which colour is not read), so the result says so in its "source". Seats are covered by a sheet when the
flag (tread + height) is behind the sheet's plane and inside its extent as seen square-on from the pitch.
"""
import hashlib
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from extract_banner import OUTWARD  # noqa: E402


def build(tifo_dir, tifo, seats, cfg):
    ids = seats["ids"]
    P = np.array(seats["position"], float).reshape(-1, 3)
    palette = {p["id"]: p["color"] for p in tifo["palette"]}
    blocks = cfg.get("pattern") == "blocks"
    if blocks:
        names = cfg["colors"]
    else:
        names, w = zip(*cfg["shares"].items())
        cum = np.cumsum(w) / sum(w)
    out, covered = {}, {}
    sheets = []
    for el in cfg.get("coveredBy", []):
        m = json.load(open(os.path.join(tifo_dir, "design", f"{el}.mesh.json")))
        V = np.array(m["positions"]).reshape(-1, 3)
        side = next(n for n, (ax, sg) in OUTWARD.items() if sg * float(np.median(V[:, ax])) > 30)  # the stand it hangs in front of
        sheets.append((el, V, side))
    for i, sid in enumerate(ids):
        if seats["stand"][i] not in cfg["stands"]:
            continue
        if blocks:
            blk = sid.split("-")[0]
            if not blk.isdigit():
                continue
            out[sid] = names[(int(blk[-2:]) + int(blk[0])) % 2]
        else:
            h = int(hashlib.sha1(f"{cfg.get('seed', 1)}:{sid}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
            out[sid] = names[int(np.searchsorted(cum, h))]
        axis, sign = OUTWARD[seats["stand"][i]]
        lat = 2 if axis == 0 else 0
        y = P[i, 1] + cfg.get("height", 1.4)
        for el, V, side in sheets:
            if seats["stand"][i] != side:
                continue
            d_sheet = float(np.median(sign * V[:, axis]))
            if (sign * P[i, axis] >= d_sheet and V[:, lat].min() <= P[i, lat] <= V[:, lat].max()
                    and V[:, 1].min() <= y <= V[:, 1].max()):
                covered.setdefault(el, []).append(sid)
    for sid in {s for v in covered.values() for s in v}:
        out.pop(sid, None)
    doc = {"source": ("estimated: a checkerboard of whole seat-plan blocks, which colour on which block not read (tools/tifo/hand_flags.py)"
                      if blocks else "estimated: colour per seat drawn from the stated shares by a seeded hash (tools/tifo/hand_flags.py)"),
           **({"colors": names} if blocks else {"shares": cfg["shares"]}),
           "palette": {**{n: palette[n] for n in names}, "dark": next((p["color"] for p in tifo["palette"] if "match" not in p), "#1c1a1d")},
           "seats": out, "covered": covered}
    json.dump(doc, open(os.path.join(tifo_dir, cfg["seatMap"]), "w"))
    print(f"{cfg['element']}: {len(out)} flags, covered {{{', '.join(f'{k}: {len(v)}' for k, v in covered.items())}}}")


def main():
    tifo_dir = sys.argv[1]
    only = set(sys.argv[2:])
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    tifo = json.load(open(os.path.join(tifo_dir, "tifo.json")))
    seats = json.load(open(os.path.join(root, "stadiums", tifo["stadium"], "derived", "seats3d.json")))
    for cfg in tifo.get("analysis", {}).get("handFlags", []):
        if not only or cfg["element"] in only:
            build(tifo_dir, tifo, seats, cfg)


if __name__ == "__main__":
    main()
