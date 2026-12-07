#!/usr/bin/env python3
"""Reproduce the curated historical UH product sheets from the links on its own archive."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import subprocess
from urllib.parse import urljoin

import cv2 as cv
import numpy as np

PAGE = 'https://www.ultrashapoel.com/store.html'
OUT = Path(__file__).resolve().parents[2] / 'asset-sources/web/archive'

# The filenames are case-sensitive. Notes describe the full-size sheet, not a search thumbnail.
# (category, archive filename, season, display name, usable area / limitation)
PICKS = [
    ('magnet','magnet','2007/08','UH graffiti monogram – fridge magnet','Bottom-left inset shows the block graphic; upper picture confirms how the sticker-shaped magnet looks in use.'),
    ('sticker','stickers2','2007/08','UH stickers – second archive assortment','Use the separate central product panels for artwork; refrigerator and window photographs show scale only.'),
    ('sticker','stikerslarge','2005/06','Ultras Hapoel and anti-derby horizontal stickers','Four horizontal panels photographed separately. Use the individual panels, not the catalogue borders.'),
    ('poster','posterderby','2005/06','Derby posters – devil and angel','Both character posters visible side by side. They are separate paper designs photographed at an angle.'),
]


class ArchiveLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = set()

    def handle_starttag(self, tag, attrs):
        if tag == 'a' and (href := dict(attrs).get('href')):
            self.urls.add(urljoin(PAGE, href))


def fetch(url):
    return subprocess.check_output(['curl','-fsSL','--max-time','35','--proto','=https',url])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cache',type=Path,help='Optional directory of byte-original archive downloads')
    args = cli.parse_args()
    links=ArchiveLinks()
    links.feed(fetch(PAGE).decode('cp1255','replace'))

    def one(spec):
        kind, filename, season, name, notes = spec
        url=urljoin(PAGE,f'images/store/{filename}.jpg')
        if url not in links.urls:
            raise ValueError(f'No original product link for {filename}')
        dest=OUT/kind/(filename+'.jpg')
        cached=args.cache/dest.name if args.cache else None
        data=dest.read_bytes() if dest.exists() else cached.read_bytes() if cached and cached.exists() else fetch(url)
        img=cv.imdecode(np.frombuffer(data,np.uint8),cv.IMREAD_COLOR | cv.IMREAD_IGNORE_ORIENTATION)
        if img is None or min(img.shape[:2])<400:
            raise ValueError(f'Unexpected thumbnail/corrupt product image: {url}')
        dest.parent.mkdir(parents=True,exist_ok=True)
        if not dest.exists(): dest.write_bytes(data)
        image={'file':dest.name,'sourcePage':PAGE,'imageUrl':url,'width':img.shape[1],'height':img.shape[0],
               'sha256':hashlib.sha256(data).hexdigest(),'credit':'Ultras Hapoel official product archive (photographer not identified).',
               'rights':'Archive reference only; no reuse licence identified.','view':'catalogue sheet','quality':notes}
        return {'id':'uh-'+filename.lower().replace('_','-')+'-'+season.replace('/','-'),'name':name,
                'kind':kind,'season':season,'affiliation':'Ultras Hapoel',
                'sport':'Hapoel Tel Aviv supporter culture',
                'notes':notes,'images':[image]}

    groups=defaultdict(list)
    with ThreadPoolExecutor(3) as pool:
        for item in pool.map(one,PICKS): groups[item['kind']].append(item)
    for kind,items in groups.items():
        (OUT/kind/'manifest.json').write_text(json.dumps({'version':1,'items':items},ensure_ascii=False,indent=2)+'\n')
    print(f'{len(PICKS)} reviewed historical catalogue sheets across {len(groups)} categories.')


if __name__=='__main__': main()
