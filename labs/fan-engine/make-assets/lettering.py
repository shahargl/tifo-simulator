"""Original block type for screen-printed shirts, projected onto real triangles.

Each ink cell lies on exactly one garment face. Barycentric skin interpolation
makes the print move with the cloth instead of floating as an upright card.
"""
import numpy as np

# Solid orthogonal strokes with clipped corners, drawn on a 6 x 10 unit grid.
# Use convex disjoint-ish shapes so polygon clipping is simple and deterministic.
DIGITS = {
    "0": [[(1,0),(5,0),(6,1),(4.5,1.6),(1.5,1.6),(0,1)],
          [(0,1),(1.5,1.6),(1.5,8.4),(0,9)],[(4.5,1.6),(6,1),(6,9),(4.5,8.4)],
          [(0,9),(1.5,8.4),(4.5,8.4),(6,9),(5,10),(1,10)]],
    "1": [[(.8,2),(2.8,0),(4,0),(4,8.5),(2.4,8.5),(2.4,2.1),(.8,3.3)],
          [(1,8.5),(5.4,8.5),(5.4,10),(1,10)]],
    "2": [[(0,1),(1,0),(5,0),(6,1),(4.4,1.6),(1.6,1.6),(0,2.9)],
          [(4.4,1.6),(6,1),(6,4.4),(4.4,3.7)],[(4.4,3.7),(6,4.4),(1.6,8),(0,7.3)],
          [(0,7.3),(1.6,8),(1.6,8.5),(0,10)],[(0,10),(1.6,8.5),(6,8.5),(6,10)]],
    "4": [[(3.2,0),(5,0),(1.65,5.6),(0,5.6)],[(0,5.6),(6,5.6),(6,7.1),(0,7.1)],
          [(3.5,2.7),(5.1,.2),(5.1,5.6),(3.5,5.6)],[(3.5,7.1),(5.1,7.1),(5.1,10),(3.5,10)]],
    "7": [[(0,0),(6,0),(6,1.5),(0,1.5)],[(4.1,1.5),(6,1.5),(2.45,10),(.55,10)]],
    "8": [[(1,0),(5,0),(6,1),(4.4,1.55),(1.6,1.55),(0,1)],
          [(0,1),(1.6,1.55),(1.6,4.1),(0,4.9)],[(4.4,1.55),(6,1),(6,4.9),(4.4,4.1)],
          [(0,4.9),(1.6,4.1),(4.4,4.1),(6,4.9),(4.4,5.65),(1.6,5.65)],
          [(0,4.9),(1.6,5.65),(1.6,8.45),(0,9)],[(4.4,5.65),(6,4.9),(6,9),(4.4,8.45)],
          [(0,9),(1.6,8.45),(4.4,8.45),(6,9),(5,10),(1,10)]],
}


def cross(a,b):
    return a[0]*b[1]-a[1]*b[0]


def clip(poly, tri):
    sign = np.sign(cross(tri[1]-tri[0],tri[2]-tri[0]))
    for a,b in zip(tri,np.roll(tri,-1,axis=0)):
        if not len(poly):
            break
        out=[]
        last=poly[-1]; dl=sign*cross(b-a,last-a)
        for cur in poly:
            dc=sign*cross(b-a,cur-a)
            if (dc>0)!=(dl>0):
                out.append(last+(cur-last)*(dl/(dl-dc)))
            if dc>=0:
                out.append(cur)
            last,dl=cur,dc
        poly=out
    return poly


def print_mesh(shirt, number, neck_y):
    p,n,w,uv,f = shirt
    dest, normals, weights, faces = [],[],[],[]
    top = neck_y-.058
    height = .156
    scale = height/10
    span = (7*len(number)-1)*scale
    stamps = []
    for i,d in enumerate(number):
        for polygon in DIGITS[d]:
            xy=np.asarray(polygon,dtype=float)*scale
            xy[:,0] = span/2-(xy[:,0]+7*i*scale)  # reads correctly from behind
            xy[:,1] = top-xy[:,1]
            stamps.append((xy,-1))
    # Two simple bars over the heart, a made-up supporter mark (not a club crest).
    for dy,width in ((0,.027),(.006,.019)):
        x,y=.069,neck_y-.077-dy
        stamps.append((np.array([[x,y],[x+width,y],[x+width-.003,y-.004],[x-.003,y-.004]]),1))
    for poly,side in stamps:
        lo,hi=poly.min(axis=0),poly.max(axis=0)
        for tri in f:
            points=p[tri]
            xy=points[:,:2]
            if np.any(xy.max(axis=0)<lo) or np.any(xy.min(axis=0)>hi):
                continue
            normal=np.cross(points[1]-points[0],points[2]-points[0])
            if normal[2]*side <= np.linalg.norm(normal)*.2:
                continue
            cut=clip(poly,xy)
            if len(cut)<3:
                continue
            A=np.array([xy[1]-xy[0],xy[2]-xy[0]]).T
            bary=np.linalg.solve(A,(np.asarray(cut)-xy[0]).T).T
            bary=np.column_stack([1-bary.sum(axis=1),bary])
            surf=bary@n[tri]
            surf/=np.maximum(np.linalg.norm(surf,axis=1)[:,None],1e-8)
            pts=bary@points+surf*.0009
            start=len(dest)
            dest.extend(pts); normals.extend(surf); weights.extend(bary@w[tri])
            for j in range(1,len(cut)-1):
                orient=np.cross(pts[j]-pts[0],pts[j+1]-pts[0])
                if np.linalg.norm(orient)>1e-10:
                    seq=[start,start+j,start+j+1]
                    faces.append(seq if orient[2]*side>0 else seq[::-1])
    assert len(faces)>3, "Missing projected printing"
    return np.array(dest),np.array(normals),np.array(weights),np.zeros((len(dest),2)),np.array(faces)
