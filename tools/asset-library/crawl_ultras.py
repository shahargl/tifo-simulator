#!/usr/bin/env python3
"""Verify the curated UH references offline. --restore-missing refetches only missing originals.

Run with the existing tools/.venv/bin/python (OpenCV + NumPy). The manifests
are the reviewed crawl list: new storefront products are never silently admitted.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlsplit

import cv2
import numpy as np


ROOT = Path(__file__).resolve().parents[2] / "asset-sources/web/ultras"
IMAGE_HOSTS = {"static.wixstatic.com", "www.ultrashapoel.com", "images.wcdn.co.il"}
FIELDS = ("file", "sourcePage", "imageUrl", "credit", "rights", "width", "height",
          "sha256", "view", "quality")


def check(ok, message):
    if not ok:
        raise ValueError(message)


def verify(raw, photo, path):
    check(hashlib.sha256(raw).hexdigest() == photo["sha256"], f"Different image bytes: {path}")
    flags = cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), flags)
    check(image is not None, f"Cannot decode: {path}")
    check(image.shape[:2] == (photo["height"], photo["width"]), f"Wrong dimensions: {path}")


def restore(url, dest, photo):
    # Keep errors, changed upstream files and partial transfers out of the library.
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as f:
        tmp = Path(f.name)
    try:
        subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                        "--proto", "=https", "--proto-redir", "=https", "--max-time", "50",
                        "--retry", "1", "--output", str(tmp), url], check=True)
        verify(tmp.read_bytes(), photo, dest)
        tmp.chmod(0o644)
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--restore-missing", action="store_true")
    args = parser.parse_args()
    ids, hashes, expected, sources = set(), set(), set(), Counter()
    manifests = sorted(ROOT.glob("*/manifest.json"))
    check(bool(manifests), "No UH manifests found.")
    for manifest in manifests:
        data = json.loads(manifest.read_bytes())
        check(data["version"] == 1 and data["items"], f"Invalid or empty manifest: {manifest}")
        for item in data["items"]:
            key = item["id"]
            check(re.fullmatch(r"uh-[a-z0-9]+(?:-[a-z0-9]+)*", key) and key not in ids,
                  f"Invalid or duplicate ID: {key}")
            ids.add(key)
            check(all(item.get(f) for f in ("kind", "name", "affiliation", "sport", "notes", "images")),
                  f"Incomplete item: {key}")
            for photo in item["images"]:
                check(all(photo.get(f) for f in FIELDS), f"Incomplete image metadata: {key}")
                rel = Path(photo["file"])
                check(rel.parts[:-1] == (key,), f"Unexpected image path: {rel}")
                dest = (manifest.parent / rel).resolve()
                check(dest.is_relative_to(manifest.parent.resolve()), f"Path escapes category: {dest}")
                check(dest not in expected and photo["sha256"] not in hashes,
                      f"Duplicate file or bytes: {dest}")
                expected.add(dest)
                hashes.add(photo["sha256"])
                url = urlsplit(photo["imageUrl"])
                check(url.scheme == "https" and url.netloc in IMAGE_HOSTS, f"Unexpected source: {url}")
                sources[urlsplit(photo["sourcePage"]).netloc] += 1
                if not dest.is_file() and args.restore_missing:
                    restore(photo["imageUrl"], dest, photo)
                verify(dest.read_bytes(), photo, dest)
    found = {f.resolve() for f in ROOT.glob("*/*/*") if f.is_file()}
    check(found == expected, f"Files not in manifests: {sorted(map(str, found - expected))}")
    print(f"Verified {len(ids)} items / {len(expected)} original images / {len(manifests)} manifests.")
    for host, count in sorted(sources.items()):
        print(f"  {host}: {count} images")


if __name__ == "__main__":
    main()
