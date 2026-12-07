#!/usr/bin/env python3
"""Build/check the offline research handoff; never fetch or publish any imagery."""
import argparse
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import textwrap
from urllib.parse import quote, urlsplit

import cv2 as cv
import numpy as np

ROOT = Path(__file__).resolve().parents[2] / 'asset-sources/web'
CELL_W, CELL_H, COLS, PER_PAGE = 288, 228, 4, 16


def fail_if(condition, message):
    if condition:
        raise ValueError(message)


def read_image(path):
    b = path.read_bytes()
    im = cv.imdecode(np.frombuffer(b, np.uint8), cv.IMREAD_COLOR | cv.IMREAD_IGNORE_ORIENTATION)
    fail_if(im is None, f'Cannot decode {path}')
    return b, im


def collect():
    groups = defaultdict(list)
    for manifest in sorted(ROOT.rglob('manifest.json')):
        relative = manifest.relative_to(ROOT)
        if any(p.startswith('.') for p in relative.parts):
            continue
        data = json.loads(manifest.read_text())
        fail_if(data.get('version') != 1 or not data.get('items'), f'Bad manifest: {relative}')
        keys = set()
        for raw in data['items']:
            item = dict(raw)
            for k in ('id', 'kind', 'name', 'sport', 'affiliation', 'notes', 'images'):
                fail_if(not item.get(k), f'{relative}: missing {k} on {raw.get("id")}')
            kind = item['kind'].strip().lower().replace(' ','-')
            fail_if(not re.fullmatch(r'[a-z0-9][a-z0-9-]*', kind), f'Invalid category: {item["kind"]}')
            key = (kind,item['id'])
            fail_if(key in keys, f'Duplicate item in {relative}: {key}')
            keys.add(key)
            item['manifest'] = relative.as_posix()
            item['images'] = []
            for raw_image in raw['images']:
                image = dict(raw_image)
                for k in ('file','sourcePage','imageUrl','credit','rights','width','height','sha256','view','quality'):
                    fail_if(not image.get(k), f'{relative}: {item["id"]} image missing {k}')
                for k in ('sourcePage','imageUrl'):
                    url = urlsplit(image[k])
                    fail_if(url.scheme not in ('http','https') or not url.netloc, f'Bad {k}: {image[k]}')
                path = (manifest.parent / image['file']).resolve()
                fail_if(not path.is_relative_to(manifest.parent.resolve()), f'Photo escapes its collection: {path}')
                blob, im = read_image(path)
                fail_if(hashlib.sha256(blob).hexdigest() != image['sha256'], f'Changed bytes: {path}')
                w, h = image['width'], image['height']
                if im.shape[:2] != (h,w):  # Some catalogues record EXIF-oriented dimensions.
                    oriented = cv.imdecode(np.frombuffer(blob, np.uint8), cv.IMREAD_COLOR)
                    fail_if(oriented is None or oriented.shape[:2] != (h,w), f'Wrong dimensions: {path}')
                image['file'] = path.relative_to(ROOT.resolve()).as_posix()
                item['images'].append(image)
            groups[kind].append(item)
    fail_if(not groups, 'No reviewed collections found')
    # Explicit same-design evidence only. Similar names and artworks need not be the same object.
    for kind, entries in groups.items():
        primary = {e['id']:e for e in entries if not e.get('sameDesignAs')}
        for extra in (e for e in entries if e.get('sameDesignAs')):
            key = extra['sameDesignAs']
            fail_if(key not in primary, f'Unknown {kind} reference target: {key}')
            dst = primary[key]
            dst.setdefault('additionalSources',[]).append({'id':extra['id'],'manifest':extra['manifest'],'notes':extra['notes']})
            existing = {im['sha256'] for im in dst['images']}
            dst['images'].extend(im for im in extra['images'] if im['sha256'] not in existing)
        groups[kind] = [e for e in entries if not e.get('sameDesignAs')]
    return dict(sorted(groups.items()))


def sheet(rows):
    canvas = np.full((math.ceil(len(rows)/COLS)*CELL_H, COLS*CELL_W, 3), 30, np.uint8)
    for i, item in enumerate(rows):
        x, y = (i % COLS)*CELL_W, (i // COLS)*CELL_H
        photo = cv.imread(str(ROOT/item['images'][0]['file']))
        h, w = photo.shape[:2]
        ratio = min((CELL_W-8)/w, 173/h)
        tile = cv.resize(photo, (max(1,round(w*ratio)),max(1,round(h*ratio))), interpolation=cv.INTER_AREA)
        h, w = tile.shape[:2]
        top, left = y+(177-h)//2, x+(CELL_W-w)//2
        canvas[top:top+h,left:left+w] = tile
        label = f"{item['key']} {item['id']}"
        for j, line in enumerate(textwrap.wrap(label, 39)[:2]):
            cv.putText(canvas, line, (x+5,y+197+17*j), cv.FONT_HERSHEY_SIMPLEX, .38, (238,238,238), 1, cv.LINE_AA)
    ok, encoded = cv.imencode('.jpg', canvas, [cv.IMWRITE_JPEG_QUALITY, 87])
    fail_if(not ok, 'Could not make a contact sheet')
    return encoded.tobytes()


def index():
    groups = collect()
    photos = {im['sha256'] for items in groups.values() for item in items for im in item['images']}
    total = sum(map(len,groups.values()))
    out = {}
    lines = ['# Hapoel Tel Aviv supporter reference bank', '',
             f'{total} catalog entries · {len(photos)} distinct source images · {len(groups)} categories. '
             'A set, a colourway or a documented stadium display may be one entry. Different views are not counted as different entries.',
             '', '**Start with the red “Against the Scum” shirt:** [official flat front](ultras/shirt/uh-shop-against-the-scum-red/front.jpg) · '
             '[official back](ultras/shirt/uh-shop-against-the-scum-red/back.png) · [held up at the match](ultras/shirt/uh-shop-against-the-scum-red/front-held-up.webp) · '
             '[three additional press close-ups](press/shirt/manifest.json). Use the flat pair for art, Ynet for ink detail, and match views for garment placement.',
             '', '**Browse offline:** click a category below for its contact sheets; each numbered entry links to its full-size local image(s) and the publisher. '
             '[index.json](index.json) contains every original path, page, image URL, credit, rights note, size, checksum and view note. Paths in it are relative to this folder.',
             '', '**For asset authors:** the [first five assets to make](AUTHORING.md) have direct source links, exact shirt print bounds and per-design guidance. '
             'Prefer straight-on catalogue or preparation views when rectifying artwork. '
             'Use worn or in-stand views for scale, folds and placement; unseen sides or obscured letters remain unknown. '
             'Club-shop and Ultras Hapoel items have separate attributions; basketball merchandise is not evidence that the item appeared at a football match. '
             'These are research originals, not cleared textures or crowd assignments. See [the offline authoring workflow](../../docs/ASSET_LIBRARY.md).',
             '', '## Categories']
    for kind, items in groups.items():
        lines.append(f'- [{kind}](#{kind}) ({len(items)} entries)')
    for kind, items in groups.items():
        items.sort(key=lambda i: (i['id']!='uh-shop-against-the-scum-red', i['manifest'], i['id']))
        lines.extend(['',f'## {kind}', ''])
        for i, item in enumerate(items,1):
            item['key'] = f'{kind}-{i:02d}'
        for i in range(0,len(items),PER_PAGE):
            rel = f'contact-sheets/{kind}-{i//PER_PAGE+1:02d}.jpg'
            out[rel] = sheet(items[i:i+PER_PAGE])
            lines.append(f'![{kind} entries {i+1}–{min(i+PER_PAGE,len(items))}]({rel})')
        lines.append('')
        for item in items:
            links = ' · '.join(f'[{j}: {im["width"]}×{im["height"]}]({quote(im["file"])})'
                               for j, im in enumerate(item['images'],1))
            label = str(item['name']).replace('\n',' ')
            lines.append(f'- **{item["key"]}** {label} — {links} · [source]({item["images"][0]["sourcePage"]})')
    preview_ids = [
        ('shirt','uh-shop-against-the-scum-red'),('scarf','uh-archive-2008-2009-working-class'),
        ('hat','uh-shop-reversible-embroidered-bucket'),('banner','ein-dibur-hooded-figure'),
    ]
    examples = [item for k,id_ in preview_ids for item in groups.get(k,[]) if item['id']==id_]
    if examples:
        out['contact-sheets/start-here.jpg'] = sheet(examples)
        lines[2:2] = ['![A shirt, scarf, hat and terrace banner from this collection](contact-sheets/start-here.jpg)','']
    lines.extend(['','## Refresh and verify', '',
                  'From the repository root, `tools/.venv/bin/python tools/asset-library/index_web_refs.py` '
                  'rebuilds the index and contact sheets. Append `--check` to verify category manifests, original image hashes, '
                  'dimensions and generated files without network access (use the same OpenCV environment).', ''])
    data = {'version':1, 'entryCount':total, 'uniqueImageCount':len(photos), 'categories':groups}
    out['index.json'] = (json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode()
    out['README.md'] = '\n'.join(lines).encode()
    return out, data


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--check',action='store_true')
    check = cli.parse_args().check
    files, data = index()
    for rel, content in files.items():
        dest = ROOT/rel
        if check:
            fail_if(not dest.is_file() or dest.read_bytes()!=content, f'Stale output: {rel}')
        else:
            dest.parent.mkdir(parents=True,exist_ok=True)
            if not dest.exists() or dest.read_bytes()!=content:
                dest.write_bytes(content)
    # Only the named generated directory is owned by this script.
    for old in (ROOT/'contact-sheets').glob('*.jpg'):
        if old.relative_to(ROOT).as_posix() not in files:
            fail_if(check,f'Obsolete contact sheet: {old}')
            old.unlink()
    print(f'{data["entryCount"]} entries; {data["uniqueImageCount"]} distinct photos. '
          + ', '.join(f'{k}: {len(v)}' for k,v in data['categories'].items()))


if __name__=='__main__': main()
