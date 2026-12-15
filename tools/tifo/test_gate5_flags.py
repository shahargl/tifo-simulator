"""tools/.venv/bin/python -B -m unittest discover -s tools/tifo -p test_gate5_flags.py"""
from collections import Counter
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from statistics import median

import cv2
import numpy as np

from gate5_flags import ROOT, TIFO, agreement, build, load, sample_mask


class WholeEndGate5Cast(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = load(TIFO / "tifo.json")
        cls.cfg = next(c for c in cls.spec["analysis"]["rectFields"] if c["element"] == "flags-acab")
        cls.trace = load(TIFO / cls.cfg["trace"])
        cls.evidence = load(TIFO / cls.cfg["evidence"])
        cls.cast = build(cls.spec, cls.cfg, cls.trace)
        cls.seats = cls.cast.design["seats"]
        cls.pts = list(cls.cast.points.values())
        cls.model = load(ROOT / f"stadiums/{cls.spec['stadium']}/derived/seats3d.json")

    def test_cast_and_grid_reproduce_with_all_original_anchor_seats_and_colours(self):
        anchors = self.cast.anchors
        self.assertEqual(self.cast.design, load(TIFO / self.cfg["seatMap"]))
        self.assertEqual(self.cast.field, load(TIFO / self.cfg["grid"]))
        self.assertEqual(len(anchors) + len(self.cast.missed),
                         sum(len(p)-1 for band in self.trace["bands"] for p in band["pockets"]))
        # Snapshot of all 209 pre-extension ID/color pairs, not of the infill.
        self.assertEqual(hashlib.sha256(json.dumps(anchors, sort_keys=True).encode()).hexdigest(),
                         "1b5145eea334dba7ef1e2589591706c8cb57c1ea82cd4d294365229886ac4b7c")
        self.assertEqual(anchors, {k: self.seats[k] for k in anchors})

    def test_whole_home_end_has_density_and_local_headroom_in_both_tiers(self):
        native = [k.split("-") for k, st in zip(self.model["ids"], self.model["stand"]) if st == "north"]
        per_block = Counter(b for b, r, n in native)
        assigned = Counter(k.split("-")[0] for k in self.seats)
        self.assertEqual(set(self.cfg["blocks"]), set(per_block))
        self.assertEqual(set(assigned), set(per_block))
        # Row two exists only behind the lower strip. Like the covered part
        # of row one it is deliberately reserved for the visible front hands.
        eligible_rows={str(s.row) for s in self.cast.tickets if not (
            s.block in ("214","215","216") and -20.1<s.z<17.9 and s.row<=2)}
        self.assertEqual({k.split("-")[1] for k in self.seats}, eligible_rows)
        self.assertFalse(any(s.sid in self.seats for s in self.cast.tickets if
            s.block in ("214","215","216") and -20.1<s.z<17.9 and s.row<=2))
        self.assertGreater(len(self.seats), len(self.cast.anchors)*4)
        for b, total in per_block.items():
            with self.subTest(block=b):
                self.assertGreater(assigned[b], total*.15)
                self.assertLess(assigned[b], total*.40)
        for tier in ("2", "3"):
            self.assertEqual({c for k, c in self.seats.items() if k.startswith(tier)}, {"red", "white"})
        # A globally sparse field can still crowd out the 300 separated
        # estimated hand lights near the middle once the outline has cast.
        interior = [s for s in self.cast.tickets if -35 <= s.z <= 33
                    and (19 if abs(s.z) < 21 else 13) <= s.row <= 29]
        self.assertGreater(sum(s.sid not in self.seats for s in interior), .8 * len(interior))

    def test_no_flags_on_stairs_or_ambiguous_tickets(self):
        counts = Counter(self.model["ids"])
        stairs = [cv2.convexHull(np.float32(o["footprint"])) for o in self.model["obstacles"]
                  if o.get("stand") == "north" and o["kind"] == "stair"]
        for i, sid in enumerate(self.model["ids"]):
            if sid in self.seats:
                self.assertEqual(counts[sid], 1, sid)
                x, _, z = self.model["position"][3*i:3*i+3]
                self.assertTrue(all(cv2.pointPolygonTest(p, (x,z), False) < 0 for p in stairs), sid)

    def test_tunnel_mouths_remain_open_with_cloth_above_and_below(self):
        for lo, hi in [(299,378), (650,750)]:
            column = [(y,c) for x,y,c in self.pts if lo < x < hi]
            self.assertFalse(any(172 < y < 224 for y,_ in column))
            self.assertGreaterEqual(sum(112 < y < 162 and c == "white" for y,c in column), 3)
            self.assertGreaterEqual(sum(226 < y < 272 for y,_ in column), 3)

    def test_independent_colour_measurement_discriminates_a_mirrored_field(self):
        red, white, gap = agreement(self.pts, self.evidence)
        wrong_red, wrong_white, _ = agreement([(1024-x, y, c) for x,y,c in self.pts], self.evidence)
        self.assertGreater(red, 0.65)
        self.assertGreater(white, 0.65)
        self.assertGreater(gap, 0.45)
        self.assertGreater(red - wrong_red, 0.35)
        self.assertGreater(white - wrong_white, 0.35)

    def test_new_holders_themselves_follow_the_source_and_descending_white_sweep(self):
        added = [p for k,p in self.cast.points.items() if k not in self.cast.anchors]
        red, white, _ = agreement(added, self.evidence)
        self.assertGreater(red, .65)
        self.assertGreater(white, .65)
        mask = sample_mask()
        def left_sweep(top, bottom):
            # Only the measured crowd, not the reflected flank on its left.
            return median(x for x,y,c in added if c == "white" and 150 < x < 515
                          and top <= y <= bottom and mask[round(y),round(x)])
        self.assertGreater(left_sweep(226,271) - left_sweep(94,132), 60)

    def test_generic_rectfield_rebuild_cannot_overwrite_flash_library(self):
        with tempfile.TemporaryDirectory() as d:
            tmp = Path(d)
            grid = tmp / self.cfg["grid"]
            grid.parent.mkdir(parents=True)
            grid.write_bytes((TIFO / self.cfg["grid"]).read_bytes())
            design = tmp / self.cfg["seatMap"]
            design.parent.mkdir(parents=True)
            manifest = tmp / "tifo.json"
            manifest.write_bytes((TIFO / "tifo.json").read_bytes())
            subprocess.run([sys.executable, "-B", ROOT / "tools/tifo/rect_field.py", tmp, self.cfg["element"]],
                           check=True, capture_output=True)
            self.assertEqual((TIFO / self.cfg["seatMap"]).read_bytes(), design.read_bytes())
            self.assertEqual({p for p in tmp.rglob("*") if p.is_file()}, {manifest, grid, design})
