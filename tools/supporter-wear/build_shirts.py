#!/usr/bin/env python3
"""Rebuild the private simulator's wearable torso wraps from pinned local print insets."""
import argparse
import hashlib
import json
from pathlib import Path

import cv2 as cv
import numpy as np


ROOT = Path(__file__).resolve().parents[2]
RECIPE = Path(__file__).with_name("shirts.json")
OUT = ROOT / "public/supporter-wear/shirts"
SIZE = 512
DEPTH = 0.62  # front-to-back / side-to-side radius of the simulator torso


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read_sources(recipe):
    catalogs = {}
    sources = {}
    for key, spec in recipe["sources"].items():
        provenance = ROOT / spec.get("provenance", recipe["provenance"])
        if provenance not in catalogs:
            catalog = json.loads(provenance.read_text())
            catalogs[provenance] = {img["file"]: img for item in catalog["items"] for img in item["images"]}
        refs = catalogs[provenance]
        file = spec["file"]
        data = (provenance.parent / file).read_bytes()
        if not (sha(data) == spec["sha256"] == refs[file]["sha256"]):
            raise ValueError(f"{file}: source hash differs from pinned recipe or attribution")
        src = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR)
        if src.shape[:2] != (refs[file]["height"], refs[file]["width"]):
            raise ValueError(f"{file}: unexpected source dimensions")
        sources[key] = src[:, :, ::-1]  # work in sRGB channel order
    return sources


def ramp(x, low, high):
    return np.clip((x - low) / (high - low), 0, 1)


def extract(src, spec):
    """Return premultiplied print RGB + coverage; unprinted cloth becomes transparent."""
    x0, y0, x1, y1 = spec["rect"]
    crop = src[y0:y1, x0:x1].astype(np.float32)
    if crop.shape[:2] != (y1 - y0, x1 - x0):
        raise ValueError(f"Invalid source rectangle: {spec['rect']}")
    r, g, b = crop.transpose(2, 0, 1)
    mode = spec["ink"]
    if mode == "shop-three-discs":
        # Preserve *all* source colour inside the three circles. Outside them only the white
        # lettering and its black drop shadow are ink; the irregular red cloth is not a decal.
        yy, xx = np.mgrid[y0:y1, x0:x1]
        discs = np.maximum.reduce([
            1 - ramp(np.hypot(xx - cx, yy - cy), spec["radius"] - 0.8, spec["radius"] + 0.8)
            for cx, cy in spec["discs"]
        ])
        white = ramp(np.minimum(g, b), 54, 241)
        black = 1 - ramp(r, 18, 163)
        a = np.maximum(white, black)
        premul = white[:, :, None] * np.array([249, 246, 239]) + black[:, :, None] * 8
        premul = premul * (1 - discs[:, :, None]) + crop * discs[:, :, None]
        a += (1 - a) * discs
    elif mode == "white-on-red":
        # White is neutral even in a shaded fold; red fibres retain a large chroma difference.
        a = ramp((g + b) / (2 * np.maximum(1, r)), 0.32, 0.94)
        premul = a[:, :, None] * np.array([242, 238, 230])
    elif mode in ("black-on-red", "white-black-on-red"):
        # Red cloth and black ink can both be dark in green/blue. Isolate black
        # by the drop in red-channel reflectance, calibrated for each source.
        # Only bright, low-chroma pigment can also contribute to the white pass.
        dark = 1 - ramp(r, *spec["darkRed"])
        white = (ramp((g + b) / (2 * np.maximum(1, r)), .33, .85) * ramp(np.minimum(g, b), 55, 165)
                 if mode == "white-black-on-red" else np.zeros_like(dark))
        dark *= 1 - white
        a = white + dark
        premul = white[:, :, None] * np.array([244, 238, 230]) + dark[:, :, None] * np.array([37, 32, 34])
    elif mode in ("red-white-on-black", "white-on-black"):
        # Lift the archival paper-white while preserving the photographed halftones in the skull.
        white = ramp(np.minimum(g, b), 64, 224)
        red = ramp(r - np.maximum(g, b), 20, 134) if mode == "red-white-on-black" else 0
        a = np.maximum(white, red)
        premul = white[:, :, None] * np.array([243, 240, 233])
        if mode == "red-white-on-black":
            premul = premul * (1 - red[:, :, None]) + red[:, :, None] * np.array([211, 47, 42])
    elif mode in ("red-black-on-grey", "red-on-neutral", "red-from-keyline"):
        # Grey heather and aged beige fabric must not survive as a rectangular patch.
        # The Gate Five rear detail is a black keyline proof; the whole garment next
        # to it establishes the red ink. Do not copy the white archive page around it.
        red = (1 - ramp(r, 48, 239) if mode == "red-from-keyline"
               else ramp(r - (g + b) / 2, spec["chroma"][0], spec["chroma"][1]))
        black = 1 - ramp(r, 38, 98) if mode == "red-black-on-grey" else 0
        a = red + black * (1 - red)
        red_rgb = np.frombuffer(bytes.fromhex(spec["inkColor"][1:]), dtype=np.uint8)
        premul = red[:, :, None] * red_rgb + (a - red)[:, :, None] * np.array([30, 30, 31])
    else:
        raise ValueError(f"Unknown ink mode: {mode}")
    if a.max() < 0.9 or a.mean() < 0.03:
        raise ValueError(f"{mode}: no usable print at {spec['rect']}")
    return np.dstack((premul, a)).astype(np.float32)


def geometry(size):
    u = (np.arange(size) + 0.5) / size
    theta = (u - 0.5) * 2 * np.pi
    # Both sides must read normally from their respective viewpoints; the reverse observer's
    # local right points toward model -X. Project onto an ellipse instead of horizontally
    # stretching a flat source across the cylinder (which pinches type at the armpits).
    face = np.cos(theta) >= 0
    x = DEPTH * np.sin(theta) / np.hypot(np.cos(theta), DEPTH * np.sin(theta))
    return np.where(face, x, -x)[None, :], u[:, None], face[None, :]


def knit(color, x, y, front):
    # New albedo, not a crop of a photographed torso. Lighting/folds are supplied by the mesh.
    # Same-colour neck binding is deeper on the chest; hem has two fine rows of stitching.
    base = np.frombuffer(bytes.fromhex(color[1:]), dtype=np.uint8)
    collar = np.where(front, 0.079, 0.036) * np.sqrt(np.maximum(0, 1 - (x / 0.46) ** 2))
    collar_area = np.abs(x) < 0.46
    d = y - collar
    band = collar_area * ramp(d, -0.024, -0.021) * (1 - ramp(d, 0, 0.002))
    rim = collar_area * np.exp(-((d - 0.004) / 0.002) ** 2)
    neck = collar_area * (1 - ramp(d, -0.025, -0.021))
    hem = sum(np.exp(-((y - line) / 0.0016) ** 2) for line in (0.959, 0.969))
    shade = 1 - 0.09 * band - 0.08 * rim - 0.15 * neck - 0.045 * hem
    return (base * shade[:, :, None]).astype(np.float32)


def panel_ink(src, spec, x, y):
    """Unwrap ONLY the garment between measured collar, armpit and hem landmarks.

    The garment boundaries are curved. Interpolate each transverse row first, then
    along the body. Removing the underlying red (not stamping this colour photo)
    drops background, skin, lighting and folds. The material shader adds its own light.
    """
    rows = np.array(spec["rows"])
    columns = np.linspace(-1, 1, rows.shape[1])
    coord = x.ravel()
    brim = np.interp(coord, columns, spec["neckDepth"])[None, :]
    stops = spec["heights"]
    k = np.clip(np.searchsorted(stops, y, side="right") - 1, 0, len(stops) - 2)
    # Only the collar is curved. Pin all subsequent transverse rows to their
    # actual height, or a V-neck will bend even the sponsor halfway down the chest.
    start = np.where(k == 0, brim, np.take(stops, k))
    t = np.clip((y - start) / (np.take(stops, k + 1) - start), 0, 1)
    maps = []
    for axis, scale in enumerate((src.shape[1]/spec["space"][0], src.shape[0]/spec["space"][1])):
        lines = np.array([np.interp(coord, columns, row[:, axis]) for row in rows])
        a, b = lines[k, np.arange(len(coord))], lines[k + 1, np.arange(len(coord))]
        maps.append(((a + (b - a) * t) * scale).astype(np.float32))
    crop = cv.remap(src, *maps, cv.INTER_LINEAR).astype(np.float32)
    r, g, b = crop.transpose(2, 0, 1)
    white = ramp((g + b) / (2 * np.maximum(1, r)), *spec["whiteChroma"]) * ramp(np.minimum(g, b), 28, 102)
    # The shop shirt has a small dark woven hem label. Its measured source
    # bounds isolate the black thread from shadows in the rest of the garment.
    black = 0
    if "label" in spec:
        x0, y0, x1, y1 = spec["label"]
        sx, sy = maps[0] * spec["space"][0]/src.shape[1], maps[1] * spec["space"][1]/src.shape[0]
        black = (1 - ramp(r, 37, 115)) * ramp(sx,x0,x0+2) * ramp(x1-sx,0,2) * ramp(sy,y0,y0+2) * ramp(y1-sy,0,2)
    a = white + black * (1 - white)
    # Feather only the extreme side seam. No straight photo/decal edge.
    mask = ramp(1 - np.abs(x), 0, .04) * (y >= brim)
    rgb = white[:, :, None] * np.array([243, 241, 238]) + (a-white)[:, :, None] * np.array([31, 27, 38])
    return np.dstack((rgb * mask[:, :, None], a * mask)).astype(np.float32)


def fabric(shirt, sources, x, y, front):
    cloth = knit(shirt["sleeveColor"], x, y, front)
    if "weave" in shirt:
        # Mirror-wrap one small, unprinted sample so the photographed grey marl
        # continues across both sides without a visible swatch boundary.
        p = shirt["weave"]
        x0, y0, x1, y1 = p["rect"]
        swatch = sources[p["source"]][y0:y1, x0:x1].astype(np.float32).mean(axis=2)
        detail = np.clip(swatch - cv.GaussianBlur(swatch, (0, 0), 3), -14, 14)
        yy, xx = np.indices(cloth.shape[:2], dtype=np.float32)
        scale = SIZE / cloth.shape[0]
        cloth += cv.remap(detail, xx * scale, yy * scale, cv.INTER_LINEAR,
                          borderMode=cv.BORDER_REFLECT)[:, :, None] * .64
    return cloth


def render(shirt, sources):
    # Supersample geometric projection and alpha together, then box-filter: no dark JPEG fringe.
    size = SIZE * 2
    x, y, front = geometry(size)
    cloth = fabric(shirt, sources, x, y, front)
    for side in ("front", "back"):
        p = shirt[side]
        if p is None:  # no photographed reverse: no number, text, badge or invented stripes
            continue
        if "rows" in p:
            ink = panel_ink(sources[p["source"]], p, x, y)
        else:
            print_rgba = extract(sources[p["source"]], p)
            h, w = print_rgba.shape[:2]
            mx = (((x - p.get("center", 0)) / p["width"] + 1) * 0.5 * w - 0.5).astype(np.float32)
            my = ((y - p["top"]) / (p["bottom"] - p["top"]) * h - 0.5).astype(np.float32)
            ink = cv.remap(print_rgba, *np.broadcast_arrays(mx, my), cv.INTER_LINEAR)
        ink *= (front if side == "front" else ~front)[:, :, None]
        cloth = cloth * (1 - ink[:, :, 3:]) + ink[:, :, :3]
    return np.clip(cv.resize(cloth, (SIZE, SIZE), interpolation=cv.INTER_AREA).round(), 0, 255).astype(np.uint8)


def png(rgb):
    ok, encoded = cv.imencode(".png", rgb[:, :, ::-1], [cv.IMWRITE_PNG_COMPRESSION, 9])
    if not ok:
        raise RuntimeError("Could not encode shirt tile")
    return encoded.tobytes()


def face_view(tile, center):
    # Independent inverse projection: look straight at the chest or back, including the seam.
    h, w = 450, 257
    px = (np.arange(w) + 0.5) * 2 / w - 1
    theta = np.arctan2(px, DEPTH * np.sqrt(1 - px ** 2)) / (2 * np.pi)
    my = (np.arange(h, dtype=np.float32) + 0.5)[:, None] / h * SIZE - 0.5
    mx = ((center + theta) * SIZE - 0.5).astype(np.float32)[None, :]
    return cv.remap(tile, *np.broadcast_arrays(mx, my), cv.INTER_LINEAR, borderMode=cv.BORDER_WRAP)


def check_faces(tile, shirt, sources):
    # Compare both face-on prints with their original ink layers. Alignment and correlation,
    # not a pixel hash: mirroring the text or breaking the rear seam must fail independently.
    base = np.frombuffer(bytes.fromhex(shirt["sleeveColor"][1:]), dtype=np.uint8)
    for side, center in (("front", 0.5), ("back", 0)):
        view = face_view(tile, center)
        p = shirt[side]
        h, w = view.shape[:2]
        if p is None:
            if not np.all(view[h//8:h*7//8] == base):
                raise ValueError(f"{shirt['id']} {side}: artwork on an unwitnessed face")
            print(f"{shirt['id']} {side}: unmarked fabric (no source view)")
            continue
        if "rows" in p:
            # Compare the rectified source with an independently projected display view.
            ink = panel_ink(sources[p["source"]], p, ((np.arange(w)+.5)*2/w-1)[None,:],
                            ((np.arange(h)+.5)/h)[:,None])
            ref = ink[:, :, :3] + base * (1 - ink[:, :, 3:])
            actual = view.astype(np.float32)
        else:
            ink = extract(sources[p["source"]], p)
            ref = ink[:, :, :3] + base * (1 - ink[:, :, 3:])
            x0, x1 = (round(w * (1 + p.get("center", 0) + sign * p["width"]) / 2) for sign in (-1, 1))
            y0, y1 = round(h * p["top"]), round(h * p["bottom"])
            ref = cv.resize(ref, (x1 - x0, y1 - y0), interpolation=cv.INTER_AREA)
            actual = view[y0:y1, x0:x1].astype(np.float32)
            if p["width"] < .25:
                # Tiny nape/chest stamps occupy only a few dozen atlas texels. Compare
                # at their supported bandwidth, not the detail inset's native bandwidth.
                ref, actual = (cv.GaussianBlur(im, (5, 5), .85) for im in (ref, actual))
            if np.max(np.abs(np.median(view[3*h//4], axis=0) - base)) > 1:
                raise ValueError(f"{shirt['id']} {side}: fabric and sleeve colours differ")
        correlation = np.corrcoef((actual - base).ravel(), (ref - base).ravel())[0, 1]
        if not correlation > 0.94:
            raise ValueError(f"{shirt['id']} {side}: print alignment/colour mismatch ({correlation:.3f})")
        print(f"{shirt['id']} {side}: source correlation {correlation:.3f}")


def check_atlas(shirts, tiles):
    """Optional integration check after baking. Never rewrite another tool's atlas."""
    directory = ROOT / "src/crowd/generated"
    layout = json.loads((directory / "wardrobe.json").read_text())
    atlas = cv.imread(str(directory / "wardrobe.png"), cv.IMREAD_COLOR)[:, :, ::-1]
    h, w = atlas.shape[0] // layout["rows"], atlas.shape[1] // layout["cols"]

    def centered(a):
        return (a - a.mean(axis=(0, 1))).ravel()

    for garment, tile in zip(shirts, tiles):
        cell = layout["tiles"][garment["id"]]
        row, col = divmod(cell["first"], layout["cols"])
        ref = cv.resize(tile, (w, h), interpolation=cv.INTER_AREA).astype(np.float32)
        patch = atlas[h*row:h*(row+1), w*col:w*(col+1)].astype(np.float32)
        # Compare artwork rather than just the large areas of the same cloth colour.
        corr = np.corrcoef(centered(ref), centered(patch))[0, 1]
        if cell["count"] != 1 or not corr > .99 or np.abs(patch - ref).mean() > 2:
            raise SystemExit(f"{garment['id']}: baked wardrobe art is stale; rerun the wardrobe bake")
        print(f"{garment['id']}: baked wardrobe verified ({corr:.4f})")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare regenerated bytes to disk, without modifying runtime assets")
    parser.add_argument("--check-atlas", action="store_true", help="also check the packed wardrobe matches the finished shirt artwork (read-only)")
    parser.add_argument("--preview", type=Path, help="optional offline face-on proof, front then back per shirt")
    args = parser.parse_args()
    if args.check_atlas:
        args.check = True
    recipe = json.loads(RECIPE.read_text())
    sources = read_sources(recipe)
    files, entries, tiles = {}, [], []
    for shirt in recipe["shirts"]:
        tile = render(shirt, sources)
        tiles.append(tile)
        filename = shirt["id"] + ".png"
        files[filename] = png(tile)
        if args.check:
            check_faces(tile, shirt, sources)
        entries.append({**{k: shirt[k] for k in ("id", "name", "sleeveColor")},
                        "sleeves": "short", "texture": "/supporter-wear/shirts/" + filename})
    files["manifest.json"] = (json.dumps({"version": 1, "shirts": entries}, indent=2, ensure_ascii=False) + "\n").encode()
    if not args.check:
        OUT.mkdir(exist_ok=True, parents=True)
    for filename, data in files.items():
        path = OUT / filename
        if args.check:
            if not path.is_file() or path.read_bytes() != data:
                raise SystemExit(f"Missing or stale output: {filename}")
        else:
            path.write_bytes(data)
        print(f"{sha(data)}  {filename}  ({len(data):,} bytes)")
    unexpected = {p.name for p in OUT.iterdir()} - files.keys()
    if unexpected:
        raise SystemExit(f"Unexpected files in runtime shirt directory: {sorted(unexpected)}")
    if args.check_atlas:
        check_atlas(recipe["shirts"], tiles)
    if args.preview:
        # Wrap to a legible two-garment grid. Each pair is front then back.
        pairs = []
        for shirt, tile in zip(recipe["shirts"], tiles):
            faces = []
            for side, c in (("FRONT", .5), ("BACK", 0)):
                view = face_view(tile, c)
                frame = cv.copyMakeBorder(view, 50, 6, 4, 4, cv.BORDER_CONSTANT, value=(31, 32, 34))
                label = side if c or shirt["back"] is not None else "BACK - NO PHOTO"
                cv.putText(frame, label, (8,42), cv.FONT_HERSHEY_SIMPLEX, .43, (185,187,190), 1, cv.LINE_AA)
                faces.append(frame)
            pair = np.column_stack(faces)
            cv.putText(pair, shirt["id"], (8,21), cv.FONT_HERSHEY_SIMPLEX, .6, (244,245,246), 1, cv.LINE_AA)
            pairs.append(pair)
        if len(pairs) % 2:
            pairs.append(np.zeros_like(pairs[0]))
        args.preview.write_bytes(png(np.vstack([np.column_stack(pairs[i:i+2]) for i in range(0, len(pairs), 2)])))


if __name__ == "__main__":
    main()
