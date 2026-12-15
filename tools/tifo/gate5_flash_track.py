"""Reproject the opening clip's detected interior peaks onto this stadium's replay seats.

python3 tools/tifo/gate5_flash_track.py
Source coordinates are relative to the rectified display (left→right, top→bottom);
they are not surveyed 3-D points. Off-screen or smoke-hidden pulses are unknowable.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "tifos/2026-27-gate5-acab-rebuild"
def read(p):
    return json.loads(p.read_text())

def build():
    spec = read(DIR / "tifo.json")
    # This registration describes the observed upper stand, not the area
    # staged for hand flags. Expanding that design to the lower bank must
    # never shift the original 480 measured frames onto different tickets.
    field = {"stand": "north", "blocks": {str(i) for i in range(311, 319)}}
    ids = next(e["placement"]["seats"] for e in spec["elements"] if e["id"] == "flashes")
    model = read(ROOT / "stadiums/bloomfield/derived/seats3d.json")
    cfg = read(DIR / "analysis/video-xt6nPXB1yB9K_DzD/flash-observations.json")
    first = 7
    seats, limits, top = {}, {}, {}
    for i, sid in enumerate(model["ids"]):
        if model["stand"][i] != field["stand"]: continue
        block, row, _ = sid.split("-")
        if block not in field["blocks"] or not row.isdigit() or int(row) < first: continue
        row, z = int(row), model["position"][3*i+2]
        lo, hi = limits.get(row, (z, z))
        limits[row], top[block] = (min(lo,z), max(hi,z)), max(top.get(block, row), row)
        seats[sid] = (block, row, z)
    uv = []
    for sid in ids:
        block, row, z = seats[sid]; lo, hi = limits[row]
        uv.append(((z-lo)/(hi-lo), (top[block]-row)/(top[block]-first)))
    frames = [set() for _ in range(cfg["frames"])]
    for onset,u,v,length in cfg["observations"]:
        # Preserve timing, snap position to the closest available spectator in the flag field.
        index = min(range(len(uv)), key=lambda k: (2.4*(uv[k][0]-u))**2+(uv[k][1]-v)**2)
        start = round(onset * cfg["fps"])
        for frame in frames[start:start+length]:
            frame.add(index)
    return {"fps":cfg["fps"], "seats":ids, "frames":[sorted(f) for f in frames]}

if __name__ == "__main__":
    (DIR / "design/flash-track.json").write_text(json.dumps(build(),separators=(",",":"))+"\n")
