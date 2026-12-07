#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["beautifulsoup4","Pillow"]
# ///
"""Review public Ultras Hapoel gallery links without modifying source photographs.

uv run tools/asset-library/crawl_tifos.py list URL
uv run tools/asset-library/crawl_tifos.py sheet URL STAGING_DIR KEY [indices ...]
uv run tools/asset-library/crawl_tifos.py original-url PHOTO_DETAIL_URL
uv run tools/asset-library/crawl_tifos.py verify
uv run tools/asset-library/crawl_tifos.py proofs OUTPUT_DIR

The sheet index is only an inspection aid; gallery photo detail links point at the
originals. The two curated manifests, not crawler results, define the collection.
"""
import argparse
import hashlib
import io
import json
import math
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[2] / "asset-sources/web"


def fetch(url):
    p = urlsplit(url)
    if p.scheme != 'https' or p.hostname not in {'www.ultrashapoel.com', 'ultrashapoel.com'}:
        raise ValueError(f'Unsupported source: {url}')
    # Public resources only: no logins, challenge handling or retries on blocks.
    return subprocess.check_output(['curl', '--fail', '--silent', '--show-error',
                                    '--max-time', '35', '--proto', '=https', url])


def gallery(url):
    dom = BeautifulSoup(fetch(url), 'html.parser')
    output = []
    for a in dom.select('#g-album-grid li a:has(img)'):
        output.append(dict(sourcePage=urljoin(url, a['href']),
                           preview=urljoin(url, a.img['src']),
                           title=a.img.get('alt', '')))
    if output:
        return output
    for a in dom.select('a[href],area[href]'):
        target = urljoin(url, a['href'])
        if ('/images/' in target or '/gallery/albums/' in target) and urlsplit(target).path.lower().endswith('.jpg'):
            if not any(row['preview'] == target for row in output):
                output.append(dict(sourcePage=url, preview=target,
                                   title=a.get_text(' ', strip=True)))
    return output


def original(page):
    # The detail page exposes the full-size file behind the displayed resize.
    dom = BeautifulSoup(fetch(page), 'html.parser')
    anchor = dom.select_one('a[href*="/gallery/var/albums/"]')
    if not anchor:
        raise ValueError(f'No public full-size link on {page}')
    return urljoin(page, anchor['href'])


def contact(rows, destination, columns=4):
    w, h = 280, 190
    sheet = Image.new("RGB", (w*columns, (h+23)*math.ceil(len(rows)/columns)), "#232323")
    draw = ImageDraw.Draw(sheet)
    for i, (path, label) in enumerate(rows):
        x, y = i%columns*w, i//columns*(h+23)
        with Image.open(path) as raw:
            im = ImageOps.exif_transpose(raw).convert('RGB')
            im.thumbnail((w-3, h))
            sheet.paste(im, (x+(w-im.width)//2, y+(h-im.height)//2))
        draw.text((x+3, y+h+3), label, fill='white')
    sheet.save(destination, quality=89)


def sheet(url, dest, key, indices):
    if not key.isalnum():
        raise ValueError("Use a short alphanumeric sheet key")
    dest.mkdir(exist_ok=True, parents=True)
    rows = gallery(url)
    if not rows:
        raise ValueError(f'No public image links found on {url}')
    index = dest/f'{key}.json'
    if index.exists() and json.loads(index.read_text()) != rows:
        raise ValueError(f'{key} belongs to a different gallery listing; choose a fresh key')
    if any(i < 0 or i >= len(rows) for i in indices):
        raise ValueError(f'Photo index must be between 0 and {len(rows)-1}')

    def one(i):
        row = rows[i]
        path = dest/f"{key}-{i:02}.jpg"
        if not path.exists():
            blob = fetch(row['preview'])
            with Image.open(io.BytesIO(blob)) as im:
                im.load()
            path.write_bytes(blob)
        return path, f"{key}-{i:02}  {urlsplit(row['preview']).path.split('/')[-1]}"

    index.write_text(json.dumps(rows, ensure_ascii=False, indent=2))
    with ThreadPoolExecutor(2) as pool:
        files = list(pool.map(one, indices or range(len(rows))))
    for off in range(0,len(files),20):
        contact(files[off:off+20], dest/f'{key}-sheet-{off//20}.jpg')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(proofs_dir=None):
    """Validate metadata and bytes offline; optionally make contact sheets of originals."""
    for kind in ('banner', 'flag'):
        base = ROOT / kind
        data = json.loads((base/'manifest.json').read_text())
        require(data.get('version') == 1, f'{kind}: unsupported manifest')
        ids, files = set(), set()
        proofs = []
        for item in data['items']:
            require(all(item.get(k) for k in ('id', 'kind', 'name', 'affiliation', 'sport', 'notes', 'images')),
                    f'{kind}: incomplete item')
            require(item['kind'] == kind and item['id'] not in ids, f'{kind}: invalid ID {item["id"]}')
            ids.add(item['id'])
            for n, im in enumerate(item['images'], 1):
                require(all(im.get(k) for k in ('file','sourcePage','imageUrl','credit','rights','width',
                                                'height','sha256','view','quality')), f'{item["id"]}: incomplete view')
                rel = Path(im['file'])
                path = (base/rel).resolve()
                require(not rel.is_absolute() and path.is_relative_to(base.resolve()) and path not in files,
                        f'{path}: duplicate or external path')
                files.add(path)
                require(hashlib.sha256(path.read_bytes()).hexdigest() == im['sha256'], f'{path}: wrong SHA-256')
                with Image.open(path) as pic:
                    pic.load()
                    require(pic.size == (im['width'], im['height']), f'{path}: wrong dimensions')
                proofs.append((path, f'{item["id"]} ({n})'))
        if proofs_dir:
            proofs_dir.mkdir(parents=True, exist_ok=True)
            for offset in range(0, len(proofs), 12):
                contact(proofs[offset:offset+12], proofs_dir/f'{kind}-{1+offset//12:02}.jpg')
        print(f'{kind}: {len(ids)} verified items, {len(files)} verified photos')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest='command', required=True)
    subs.add_parser('verify')
    subs.add_parser('proofs').add_argument('dest', type=Path)
    subs.add_parser('list').add_argument('url')
    subs.add_parser('original-url').add_argument('url')
    sh = subs.add_parser('sheet')
    sh.add_argument('url')
    sh.add_argument('dest', type=Path)
    sh.add_argument('key')
    sh.add_argument('indices', nargs='*', type=int)
    args = parser.parse_args()
    if args.command == 'list':
        for i, row in enumerate(gallery(args.url)):
            print(i, urlsplit(row['preview']).path.split('/')[-1], row['title'])
    elif args.command == 'sheet':
        sheet(args.url, args.dest, args.key, args.indices)
    elif args.command == 'original-url':
        print(original(args.url))
    else:
        verify(getattr(args, 'dest', None))
