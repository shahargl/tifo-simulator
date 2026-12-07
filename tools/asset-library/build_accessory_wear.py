"""Rebuild the native crowd's accessory atlas from the checked-in photos.

uv run --with pillow==12.2.0 tools/asset-library/build_accessory_wear.py
"""
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "asset-sources/web/ultras"
OUT = ROOT / "public/supporter-wear/accessories"
OUT.mkdir(parents=True, exist_ok=True)
items = []


def source(kind, item_id, rect, usage):
    manifest = json.loads((SRC / kind / "manifest.json").read_text())
    item = next(i for i in manifest["items"] if i["id"] == item_id)
    ref = item["images"][0]
    path = SRC / kind / ref["file"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == ref["sha256"]
    items.append(dict(id=item_id, source=str(path.relative_to(ROOT)), atlasRect=rect,
                      usage=usage, **{k: ref[k] for k in ("sourcePage", "imageUrl", "credit", "rights", "sha256")}))
    return Image.open(path).convert("RGB")


atlas = Image.new("RGB", (1024, 512))
hat = source("hat", "uh-archive-2007-2008-uhta-beanie", [0, 0, 1024, 256],
             "Actual enlarged shield and red rib knit; full cylindrical hat wrap, front at U=.5.")
knit = hat.crop((151, 247, 215, 375)).resize((64, 256), Image.Resampling.LANCZOS)
for i in range(16):
    atlas.paste(knit if i % 2 == 0 else ImageOps.mirror(knit), (i * 64, 0))
# Isolate the embroidered shield from the archive inset (not its poster).
mask = Image.new("L", hat.size)
ImageDraw.Draw(mask).polygon([(799,89),(883,62),(974,85),(977,230),(966,247),(944,267),
                             (895,301),(849,280),(821,261),(801,237)], fill=255)
badge = hat.convert("RGBA")
badge.putalpha(mask)
badge = badge.crop(mask.getbbox()).resize((91, 112), Image.Resampling.LANCZOS)
atlas.paste(badge, (467, 123), badge)


def strip(photo, box, y):
    # Both photos have continuous dark textile hems against white studio paper.
    # Rectify each column between those hems: a four-corner crop cuts letters
    # off wavy fabrics and puts white wedges on the finished scarf.
    left, top, right, bottom = box
    panel = Image.new("RGB", (right-left, 128))
    for x in range(left, right):
        edges = [i for i in range(top, bottom) if min(photo.getpixel((x,i))) < 200]
        assert edges and max(edges)-min(edges) > 85
        col = photo.crop((x, min(edges)+1, x+1, max(edges))).resize((1,128), Image.Resampling.LANCZOS)
        panel.paste(col, (x-left, 0))
    atlas.paste(panel.resize((1024,128), Image.Resampling.LANCZOS), (0,y))


graffiti = source("scarf", "uh-shop-graffiti", [0, 256, 1024, 128],
                  "Lower ULTRAS HAPOEL brick-and-graffiti face; wrapped continuously over neck and tails.")
strip(graffiti, (59,352,1164,518), 256)
lyric = source("scarf", "uh-shop-no-money", [0, 384, 1024, 128],
               "Upper Hebrew lyric and illustrated supporter face; fringe represented by mesh tassels.")
strip(lyric, (124,105,1053,285), 384)
atlas.save(OUT / "wear.jpg", quality=94, subsampling=0, optimize=True)
(OUT / "sources.json").write_text(json.dumps({"texture": "wear.jpg", "size": list(atlas.size),
    "generator": "tools/asset-library/build_accessory_wear.py", "items": items},
    ensure_ascii=False, indent=2) + "\n")
