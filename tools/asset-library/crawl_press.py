#!/usr/bin/env python3
"""Re-fetch the visually reviewed editorial photos of the starter shirt and the stadium banner."""
import hashlib
import json
from pathlib import Path
import subprocess

import cv2 as cv
import numpy as np

OUT = Path(__file__).resolve().parents[2] / 'asset-sources/web/press'
ID = 'uh-against-the-scum-red'
SOURCES = [
    ('sport5-front.jpg', 'https://www.sport5.co.il/articles.aspx?FolderID=64&docID=527004',
     'https://www.sport5.co.il/Sip_Storage/FILES/8/size624x514/1640738.jpg',
     'Sport5; image caption “החולצה המדוברת”; no individual photo credit identified.',
     'Close, nearly frontal print. Best overall lettering/graphic reference; lower-left A and first circle follow a fold.',
     [0,0,532,341]),
    ('ynet-chest.jpg', 'https://www.ynet.co.il/sport/israelisoccer/article/otita6e5c',
     'https://ynet-pic1.yit.co.il/picserver6/crop_images/2025/12/06/BJuU9oZGWg/BJuU9oZGWg_0_117_961_540_0_x-large.jpg',
     'Nadav Zenziper / Ynet (נדב צנציפר), per photograph caption.',
     'Largest detail of the star/laurel, right-hand emblem and distressed ink. Left edge of bottom text folds away.',
     [198,47,780,479]),
    ('davar-seated.jpg', 'https://www.davar1.co.il/645296/',
     'https://static.davar1.co.il/www/uploads/2025/12/F251218YS508.jpg',
     'Yonatan Sindel / Flash90, as credited by Davar (יונתן זינדל/פלאש90).',
     'Independent seated angle confirms width and layout across the chest; lettering compressed by posture.',
     [457,77,795,275]),
]


def archive(item, sources, view):
    images=[]
    category=OUT/item['kind']
    for filename,page,url,credit,quality,roi in sources:
        dest=category/item['id']/filename
        # Preserve source bytes. No enlargement, de-watermarking or screenshot conversion.
        original=dest.read_bytes() if dest.exists() else subprocess.check_output(
            ['curl','--fail','--silent','--show-error','--location','--max-time','30',url])
        a=cv.imdecode(np.frombuffer(original,np.uint8),cv.IMREAD_COLOR)
        if a is None or a.shape[0]<roi[3] or a.shape[1]<roi[2]:
            raise ValueError(f'Unexpected image for {filename}; visually review before updating.')
        dest.parent.mkdir(parents=True,exist_ok=True)
        if not dest.exists(): dest.write_bytes(original)
        images.append({'file':dest.relative_to(category).as_posix(),'sourcePage':page,'imageUrl':url,'credit':credit,
                       'rights':'Editorial source; no redistribution licence established.',
                       'width':a.shape[1],'height':a.shape[0],'sha256':hashlib.sha256(original).hexdigest(),
                       'view':view,'quality':quality,'artworkBoundsPx':roi})
    item['images']=images
    (category/'manifest.json').write_text(json.dumps({'version':1,'items':[item]},ensure_ascii=False,indent=2)+'\n')
    print(f'{len(images)} references: {category}')


def main():
    archive({'id':ID,'kind':'shirt','sameDesignAs':'uh-shop-against-the-scum-red',
          'name':'Ultras Hapoel – Against the Scum (red shirt)',
          'affiliation':'Ultras Hapoel, Hapoel Tel Aviv','sport':'football',
          'notes':'Companion worn fronts to the official shop front and reverse. Bounds are source-pixel left/top/right/bottom rectangles, not dewarp quads.'},
          SOURCES, 'front, worn')
    archive({'id':'ein-dibur-hooded-figure','kind':'banner','name':'אין דיבור – hooded shushing figure and upper lettering',
          'affiliation':'Hapoel Tel Aviv supporters','sport':'football',
          'notes':'Separate upper lettering banner and main illustrated cloth. Use as a paired display, not lettering printed on the hood. Original article caption identifies the display.'},
          [('in-stand.webp','https://sports.walla.co.il/item/3801562','https://images.wcdn.co.il/3/9/8/6/3986230-46.jpg',
            'Udi Tsitiat / Walla Sport (אודי ציטיאט), per image caption.',
            'Near-frontal and highly legible face, hand and lettering. Cloth is draped and foreground figures interrupt the bottom edge.',
            [70,84,1126,770])], 'in-stand front')


if __name__=='__main__': main()
