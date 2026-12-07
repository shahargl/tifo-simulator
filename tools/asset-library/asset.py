#!/usr/bin/env python3
"""Rebuild photo-derived supporter assets locally. No network, fonts or inference."""
import argparse
import contextlib
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
KINDS = ('shirt', 'hat', 'scarf', 'flag', 'banner')
SLUG = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def encoded(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + '\n').encode()


def load_json(p):
    return json.loads(p.read_bytes())


def decode(blob):
    # Pixel coordinates always refer to the stored raster, not its EXIF display rotation.
    im = cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_COLOR | cv2.IMREAD_IGNORE_ORIENTATION)
    require(im is not None, 'Not a decodable colour image')
    return im


def png(im):
    ok, buf = cv2.imencode('.png', im, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    require(ok, 'PNG encoding failed')
    return buf.tobytes()


def atomic_file(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
    try:
        tmp.write_bytes(data)
        tmp.chmod(0o644)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


@contextlib.contextmanager
def locked(sources):
    sources.mkdir(parents=True, exist_ok=True)
    with (sources / '.lock').open('a') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def numbers(text, n):
    nums = [float(t) for t in text.split(',')]
    require(len(nums) == n and all(math.isfinite(x) for x in nums), f'Expected {n} finite coordinates: {text}')
    return nums


def panel_size(points):
    q = np.asarray(points, dtype=np.float32)
    edges = np.linalg.norm(np.roll(q, -1, axis=0) - q, axis=1)
    return tuple(round(float((edges[i] + edges[i+2])/2)) + 1 for i in (0, 1))


def make_recipe(args, blob):
    im = decode(blob)
    h, w = im.shape[:2]
    points = [numbers(s, 2) for s in args.quad.split(';')]
    require(len(points) == 4, 'Pick four corners: TL, TR, BR, BL')
    ow, oh = panel_size(points)
    ref = numbers(args.reference, 4) if args.reference else None
    require(not ref or all(x.is_integer() for x in ref), 'Reference crop uses whole pixel edges')
    # Keep the front crop by default, not the entire source photograph.
    if not ref:
        p = np.array(points)
        ref = [math.floor(min(p[:, 0])), math.floor(min(p[:, 1])),
               min(w, math.ceil(max(p[:, 0])) + 1), min(h, math.ceil(max(p[:, 1])) + 1)]
    placement = {}
    if args.kind == 'shirt' and args.side in ('front', 'back'):
        width = min(.29, .64 * ow / oh / (.98 / .64))
        placement = {'placement': {'center': [.5 if args.side == 'front' else 0., .36], 'width': width}}
    feather = min(3, (min(ow, oh) - 1) // 2) if args.kind in ('shirt', 'hat') else 0
    return {
        'version': 1, 'id': args.id, 'name': args.name, 'kind': args.kind, 'side': args.side,
        'notes': args.notes, 'provenance': args.provenance, 'rights': args.rights,
        'source': {'file': 'original' + args.image.suffix.lower(), 'sha256': digest(blob), 'width': w, 'height': h},
        'quad': points, 'swatch': numbers(args.swatch, 2), 'reference': [int(i) for i in ref],
        **({'hoist': args.hoist} if args.hoist else {}),
        **({'seams': [numbers(s, 4) for s in args.seams.split(';')]} if args.seams else {}),
        'extraction': args.extract, 'edgeFeatherPx': args.feather if args.feather is not None else feather,
        **placement,
    }


def render(r, blob):
    require(r['version'] == 1 and SLUG.fullmatch(r['id']) and r['kind'] in KINDS, 'Invalid recipe id, kind or version')
    for k in ('name','side','notes','provenance','rights'):
        require(isinstance(r[k], str) and (bool(r[k].strip()) or k == 'notes'), f'Invalid {k}')
    require(digest(blob) == r['source']['sha256'], f"{r['id']}: source SHA-256 mismatch")
    im = decode(blob)
    h, w = im.shape[:2]
    require([w, h] == [r['source']['width'], r['source']['height']], 'Source dimensions changed')
    if r.get('method') == 'standard-artwork':
        # Already-flat national flag plates: no perspective correction or invented fabric.
        require(r['kind'] == 'flag' and blob.startswith(b'\x89PNG\r\n\x1a\n'), 'Expected a PNG flag plate')
        return {**{k:r[k] for k in ('id','kind','name','side','notes','provenance','rights','method')},
                'width':w, 'height':h, 'baseColor':'#ffffff',
                'sourceSize':[w,h], 'sourceSha256':digest(blob)}, {'artwork':blob}
    q = np.array(r['quad'], np.float32)
    require(q.shape == (4, 2) and np.isfinite(q).all() and (q >= 0).all() and
            (q <= [w-1, h-1]).all(), 'Quad must contain four in-image pixel centres')
    # Clockwise in image space, starting top-left. No flipped/concave/self-intersecting prints.
    require(cv2.isContourConvex(q) and cv2.contourArea(q, oriented=True) >= 9, 'Invalid quad: use TL, TR, BR, BL')
    ow, oh = panel_size(q)
    require(min(ow, oh) >= 3, 'Artwork too small')
    l,t,right,bottom = r['reference']
    require(all(type(x) is int for x in (l,t,right,bottom)) and 0 <= l < right <= w and 0 <= t < bottom <= h,
            'Invalid reference rectangle (right/bottom are exclusive)')
    require((q >= [l,t]).all() and (q < [right,bottom]).all(), 'Reference crop must include the complete quad')
    require(len(r['swatch']) == 2 and np.isfinite(r['swatch']).all(), 'Invalid swatch')
    x,y = (int(round(a)) for a in r['swatch'])
    require(0 <= x < w and 0 <= y < h, 'Swatch lies outside photo')
    bgr = np.median(im[max(0,y-2):y+3,max(0,x-2):x+3], axis=(0,1)).astype(np.uint8)
    dst = np.float32([[0,0],[ow-1,0],[ow-1,oh-1],[0,oh-1]])
    transform = cv2.getPerspectiveTransform(q, dst)
    panel = cv2.warpPerspective(im, transform, (ow, oh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    if r.get('seams'):
        # A long hanging banner is often curved, not one plane. Rectify the
        # observed strips separately so grass, fingers and rail don't become art.
        seams = np.asarray(r['seams'], np.float32)
        require(seams.ndim == 2 and seams.shape[1] == 4 and np.isfinite(seams).all(), 'Invalid cloth seams')
        pairs = [q[[0,3]], *seams.reshape(-1,2,2), q[[1,2]]]
        strips = []
        for a,b in zip(pairs,pairs[1:]):
            src = np.float32([a[0], b[0], b[1], a[1]])
            require(cv2.isContourConvex(src) and cv2.contourArea(src,oriented=True)>1
                    and (src >= [l,t]).all() and (src < [right,bottom]).all(), 'Out-of-order or out-of-reference cloth seam')
            sw = max(2, panel_size(src)[0])
            # Neighbouring homographies agree at the ends of a seam but can
            # sample different points along it. Linear ruling makes every
            # pixel on the shared edge identical, including letters and hems.
            u=np.linspace(0,1,sw,dtype=np.float32)[None,:,None]
            v=np.linspace(0,1,oh,dtype=np.float32)[:,None,None]
            xy=(1-v)*((1-u)*a[0]+u*b[0])+v*((1-u)*a[1]+u*b[1])
            strip=cv2.remap(im,xy[:,:,0],xy[:,:,1],cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
            strips.append(strip if not strips else strip[:,1:])
        panel = np.concatenate(strips,axis=1)
        ow = panel.shape[1]
    feather = r['edgeFeatherPx']
    require(math.isfinite(feather) and 0 <= feather < min(ow, oh)/2, 'Invalid border feather')
    yy,xx=np.indices((oh,ow))
    edge=np.minimum(np.minimum(xx,ow-1-xx),np.minimum(yy,oh-1-yy))
    alpha = np.rint(255*np.minimum(1,edge/feather)).astype(np.uint8) if feather else np.full((oh,ow),255,np.uint8)
    extraction = r.get('extraction','panel')
    require(extraction in ('panel','ink'), 'Extraction must be panel or ink')
    if extraction=='ink':
        # Key away exposed fabric, not dark/light pixel values. A fold changes
        # brightness much more than chromaticity. Retain the original RGB inside
        # closed printed outlines (including red crossed bars on a red shirt).
        rgb=panel.astype(float)
        chroma=rgb/np.maximum(1,rgb.sum(axis=2,keepdims=True))
        delta=np.linalg.norm(chroma-bgr/max(1.,float(bgr.sum())),axis=2)
        opacity=np.clip((delta-.17)/.14,0,1)
        mask=(opacity>.60).astype(np.uint8)
        contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(mask,contours,-1,1,cv2.FILLED)
        alpha=np.rint(alpha*np.maximum(opacity,mask)).astype(np.uint8)
    art = cv2.merge((*cv2.split(panel), alpha))
    files = {'artwork':png(art), 'reference':png(im[t:bottom,l:right])}
    meta = {k:r[k] for k in ('id','kind','name','side','notes','provenance','rights')}
    if 'hoist' in r:
        require(r['kind']=='flag' and r['hoist'] in ('left','right'), 'Hoist is the visible pole edge of a flag')
        meta['hoist']=r['hoist']
    meta.update(baseColor='#'+bytes(bgr[::-1]).hex(), width=ow, height=oh,
                sourceSize=[w,h], sourceSha256=r['source']['sha256'], method='photo-rectified',extraction=extraction)
    if 'placement' in r:
        require(r['kind']=='shirt' and r['side'] in ('front','back'), 'Torso template needs a front or back print')
        # Native atlas: front at U=.5; local V=0 is the hem. Metadata below is
        # expressed in canvas coordinates, from the top of the tile.
        center = np.asarray(r['placement']['center'])
        width = r['placement']['width']
        require(center.shape==(2,) and np.isfinite(center).all() and 0 < width < .5, 'Invalid placement')
        n=512
        tw = max(1,round(n*width))
        # Horizontal UV spans the circumference, vertical UV the torso height.
        th = max(1,round(tw*(oh/ow)*(.98/.64)))
        x0,y0 = np.rint(center*n-[tw/2,th/2]).astype(int)
        require((center>=0).all() and (center<=1).all() and 0<=y0 and y0+th<=n,'Print exceeds torso template')
        tile=np.full((n,n,3),bgr,np.uint8)
        # Interpolate premultiplied colours so the transparent margin never makes a dark edge.
        blended = (panel*alpha[:,:,None].astype(float) + bgr*(255.-alpha[:,:,None]))/255.
        tile[y0:y0+th,(np.arange(tw)+x0)%n]=cv2.resize(blended.round().astype(np.uint8),(tw,th),interpolation=cv2.INTER_LINEAR)
        files['texture']=png(tile)
        meta['placement']=r['placement']
    return meta,files


def export(root, check=False, incoming=None):
    sources, public = root/'asset-sources',root/'public/asset-library'
    # web/ holds unprocessed reference photography; it is deliberately not a runtime asset.
    folders=sorted((p for p in sources.iterdir() if p.is_dir() and not p.name.startswith('.') and p.name!='web'),key=lambda p:p.name)
    if incoming is not None:
        folders.append(incoming)
    entries=[]
    for folder in folders:
        r=load_json(folder/'recipe.json')
        require(folder==incoming or r['id']==folder.name, f'{folder}: id must match directory')
        name=r['source']['file']
        require(Path(name).name==name and name.startswith('original.'), 'Invalid source filename')
        meta,files=render(r,(folder/name).read_bytes())
        for field,data in files.items():
            path=Path(r['id'])/f'{field}-{digest(data)[:16]}.png'
            dest=public/path
            if not dest.is_file() or dest.read_bytes()!=data:
                require(not check, f'Missing/stale {dest}')
                atomic_file(dest,data)
            meta[field]='/asset-library/'+path.as_posix()
        if meta['method'] == 'standard-artwork':
            meta['reference'] = meta['artwork']  # unchanged original; no duplicate download
        if r['kind'] in ('banner','flag'):
            # The stadium can load one mounted or hand-held print by stable ID without
            # loading the gallery catalog, source crop, or historical filename.
            mount = public/r['id']/'mount.json'
            fields=('id','artwork','width','height') + (('name',) if r['kind']=='flag' else ())
            desc = encoded({k:meta[k] for k in (*fields,'hoist') if k in meta})
            if not mount.is_file() or mount.read_bytes()!=desc:
                require(not check, f'Missing/stale {mount}')
                atomic_file(mount,desc)
        entries.append(meta)
    catalog=encoded({'version':1,'assets':sorted(entries,key=lambda m:m['id'])})
    path=public/'catalog.json'
    if check:
        require(path.is_file() and path.read_bytes()==catalog,'Published catalog differs from recipes; run build')
    else:
        # Publish one complete catalog only after all referenced immutable PNGs exist.
        dest = None
        if incoming is not None:
            dest = sources/load_json(incoming/'recipe.json')['id']
            incoming.rename(dest)
        try:
            if not path.is_file() or path.read_bytes()!=catalog:
                atomic_file(path,catalog)
        except OSError:
            if dest is not None:
                dest.rename(incoming)
            raise
    return len(entries)


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root',type=Path,default=ROOT,help=argparse.SUPPRESS)
    sub=p.add_subparsers(dest='cmd',required=True)
    add=sub.add_parser('import',help='Archive a source and recipe, rectify its visible surface, publish the catalog')
    add.add_argument('image',type=Path)
    for key in ('id','name','quad','swatch'):
        add.add_argument('--'+key,required=True)
    add.add_argument('--kind',choices=KINDS,required=True)
    add.add_argument('--side',default='front')
    add.add_argument('--hoist',choices=('left','right'),help='Pole edge as seen on the documented flag face')
    add.add_argument('--reference',help='left,top,right,bottom rectangle in the original')
    add.add_argument('--seams',help='Optional interior topX,topY,bottomX,bottomY pairs separated by semicolons, left to right')
    add.add_argument('--feather',type=float,help='soften only this many border pixels')
    add.add_argument('--extract',choices=('panel','ink'),default='panel',help='Panel preserves cloth; ink removes a single coloured fabric background')
    add.add_argument('--notes',default='Observed side only; other surfaces are undocumented.')
    add.add_argument('--provenance',default='User-supplied photograph')
    add.add_argument('--rights',default='Unspecified')
    sub.add_parser('build',help='Regenerate catalog and PNGs from every archived recipe')
    sub.add_parser('check',help='Verify original files, regenerated PNG bytes and catalog')
    a=p.parse_args(argv)
    root=a.root.resolve()
    sources=root/'asset-sources'
    with locked(sources):
        if a.cmd=='import':
            require(SLUG.fullmatch(a.id),'Use a lowercase, hyphen-separated asset ID')
            require(a.id!='web','web is reserved for reference-photo collections')
            require(not (sources/a.id).exists(),f'Asset {a.id} already exists. Edit its recipe and build, or use a new ID.')
            require(a.image.suffix.lower() in ('.png','.jpg','.jpeg','.webp','.tif','.tiff','.bmp'), 'Unsupported source extension')
            blob=a.image.read_bytes()
            recipe=make_recipe(a,blob)
            stage=Path(tempfile.mkdtemp(prefix='.import-',dir=sources))
            try:
                (stage/recipe['source']['file']).write_bytes(blob)
                (stage/'recipe.json').write_bytes(encoded(recipe))
                count=export(root,incoming=stage)
            finally:
                if stage.exists():shutil.rmtree(stage)
        else:
            count=export(root,check=a.cmd=='check')
    print(f'{a.cmd}: {count} catalog asset(s)')


if __name__=='__main__':
    try:main()
    except (ValueError,OSError,KeyError,TypeError,cv2.error) as error:
        sys.exit(f'asset-library: {error}')
