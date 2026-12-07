"""Extract subpixel paint-ridge centres on hand-identified lines, locally and
independently of any camera fit. Output is reviewed before inclusion."""
from pathlib import Path
import sys, json
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter1d

HERE=Path(__file__).parent
# All coordinates are original top-left pixels. Y-first traces fix the row;
# X-first traces fix the column. The local search is +/- the last value (px).
# These are paint ONLY, not contrasting ad boards/grass boundaries.
scans = [
    ("eastTouch", "y", [(430,756),(460,744),(495,731),(530,714),(565,701),(595,689)], 6),
    ("westTouch","x", [(1320,429),(1380,438),(1440,445),(1500,452),(1550,458)], 3),
    ("half","x", [(769,454),(828,453),(914,449),(1160,434),(1210,426),(1250,421)], 6),
    ("northGoal","x", [(737,665),(797,665),(868,661),(940,657),(995,650),(1052,642),(1115,632)], 6),
    ("northBoxFront","x", [(938,543),(978,540),(1031,535),(1085,529),(1160,521),(1210,513),(1250,505),(1290,497),(1338,487)], 4),
    ("northBoxEast","y", [(558,926),(580,938),(605,953),(632,971),(646,978)], 6),
    ("northBoxWest","x", [(1412,479),(1468,489),(1500,494)], 5),
    ("northSixFront","x", [(1168,578),(1205,570),(1242,561),(1270,556)], 6),
    ("northSixEast","y", [(589,1161),(596,1172),(601,1181)], 6),
    ("holdoutArc","x", [(1110,521),(1125,514),(1140,510),(1160,506),(1180,503),(1200,502),(1225,500),(1245,500)], 3),
]
def measure(image):
    a=np.asarray(image.convert("RGB"),dtype=float).mean(axis=-1)
    rows = []
    for name,axis,picks,win in scans:
        for fixed, start in picks:
            s=a[fixed,:] if axis=="y" else a[:,fixed]
            resp=gaussian_filter1d(s,.6)-gaussian_filter1d(s,3)
            center=start-win+np.argmax(resp[start-win:start+win+1])
            l,m,r=resp[center-1:center+2]
            d=.5*(l-r)/(l-2*m+r) if abs(l-2*m+r)>1e-8 else 0
            c=float(center+np.clip(d,-.5,.5))
            u,v=(c,fixed) if axis=="y" else (fixed,c)
            rows.append((name,[round(u,2),round(v,2)],round(m,1),round(c-start,2)))
    return rows
if __name__=="__main__":
    im=Image.open(sys.argv[1])
    rows=measure(im)
    from itertools import groupby
    for n,g in groupby(rows,key=lambda a:a[0]):
        print(n,list(t[1:] for t in g))
    out=HERE/"scratch"
    out.mkdir(exist_ok=True)
    for name,box in [("near",(640,464,1570,675)),("far",(740,368,1220,424)),("mid",(702,393,1590,480))]:
        cr=im.crop(box)
        cr=cr.resize((cr.width*2,cr.height*2),Image.Resampling.NEAREST)
        d=ImageDraw.Draw(cr)
        for n,(x,y),_,_ in rows:
            u,v=2*(x-box[0]),2*(y-box[1])
            d.ellipse((u-4,v-4,u+4,v+4),outline="#00fffe")
        for u in range(0,cr.width,40):
            d.text((u+2,1),str(box[0]+u//2),fill="yellow")
        for v in range(20,cr.height,20):
            d.text((1,v-5),str(box[1]+v//2),fill="yellow")
        cr.save(out/("picks-"+name+".png"))
