"""Derive a lowered copy of a measured drop banner: the same sheet let down in front of the stand.

    tools/.venv/bin/python tools/tifo/lower_banner.py <tifo-dir>

For each tifo.json → analysis.lowered[] entry
    { "element": "devil-lowered", "from": "devil",
      "dropM": 9.6,             # how far the sheet comes down, at "aboutZ"
      "dropPerM": -0.09,        # change of the drop per metre along +z (a sheet let down unevenly)
      "aboutZ": -2.0,
      "clipY": 1.4 }            # the front rail: cloth below it is bunched behind the fence, not seen
writes design/<element>.mesh.json from design/<from>.mesh.json (same texture). Vertices that would go
below clipY are held on that line (the cloth gathered there: zero-area strips, so the artwork stops at
the rail instead of being squashed), are marked as held (support 1), and triangles wholly under the
rail are dropped.
"""
import json
import os
import sys

import numpy as np


def lower(src, cfg):
    P = np.array(src["positions"], float).reshape(-1, 3)
    drop = cfg["dropM"] + cfg.get("dropPerM", 0.0) * (P[:, 2] - cfg.get("aboutZ", 0.0))
    y = P[:, 1] - drop
    clip = cfg.get("clipY", 1.4)
    under = y < clip
    P[:, 1] = np.maximum(y, clip)
    sup = np.array(src.get("support") or np.zeros(len(P)), float)
    sup[under] = 1.0
    tri = np.array(src["indices"], int).reshape(-1, 3)
    keep = ~under[tri].all(1)
    tri = tri[keep]
    out = dict(src)
    out.update(
        element=cfg["element"],
        positions=[round(float(v), 3) for v in P.ravel()],
        support=[round(float(v), 2) for v in sup],
        indices=[int(i) for i in tri.ravel()],
        ropes=[],
        size={**src.get("size", {}), "bottomY": round(clip, 1), "topY": round(float(P[:, 1].max()), 1)},
        source={"loweredFrom": cfg["from"], **{k: cfg[k] for k in ("dropM", "dropPerM", "aboutZ", "clipY") if k in cfg}},
    )
    return out


def main():
    d = sys.argv[1]
    spec = json.load(open(os.path.join(d, "tifo.json")))
    for cfg in spec.get("analysis", {}).get("lowered", []):
        src = json.load(open(os.path.join(d, "design", f"{cfg['from']}.mesh.json")))
        out = lower(src, cfg)
        path = os.path.join(d, "design", f"{cfg['element']}.mesh.json")
        json.dump(out, open(path, "w"))
        print(f"{cfg['element']}: from {cfg['from']}, top {out['size']['topY']} m, {len(out['indices']) // 3} triangles → {path}")


if __name__ == "__main__":
    main()
