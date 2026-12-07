"""Fit the camera in the pitch frame, using original unscaled source pixels."""
import json
from pathlib import Path
import numpy as np
from scipy.optimize import least_squares

HERE = Path(__file__).parent
SPEC = json.loads((HERE / "../../../stadiums/bloomfield/stadium.json").resolve().read_text())
L = SPEC["pitch"]["length"] / 2
W = SPEC["pitch"]["width"] / 2
WIDTH, HEIGHT = 2048, 932

def axes(yaw,pitch,roll):
    a,b,c=np.radians([yaw,pitch,roll])
    f=np.array([-np.cos(a)*np.cos(b), np.sin(b), -np.sin(a)*np.cos(b)])
    r=np.array([np.sin(a),0,-np.cos(a)])
    u=np.cross(r,f)
    return np.array([r*np.cos(c)+u*np.sin(c), u*np.cos(c)-r*np.sin(c), f])

def project(par, world, mode):
    x,h,z,yaw,pitch,roll,f = par[:7]
    r,u,d = axes(yaw,pitch,roll) @ (np.array(world)-[x,h,z]).T
    if mode=="pinhole":
        i,j = r/d,u/d
    elif mode=="cylinder":
        i,j = np.arctan2(r,d),u/np.hypot(r,d)
    elif mode=="sphere":
        i,j = np.arctan2(r,d),np.arctan2(u,np.hypot(r,d))
    elif mode=="mercator":
        i,j = np.arctan2(r,d),np.arcsinh(u/np.hypot(r,d))
    else:
        v = np.maximum(1e-12,np.hypot(r,u))
        th=np.arctan2(v,d)
        R = th if mode=="equidistant" else 2*np.tan(th/2)
        i,j = R*r/v,R*u/v
    dy=par[7] if len(par)>7 else 0
    fy=par[8] if len(par)>8 else f
    return np.array([WIDTH/2+f*i, HEIGHT/2+dy-fy*j]).T

def line_xz(x1,z1,x2,z2):
    return np.linspace([x1,.01,z1],[x2,.01,z2],301)

lines = {
    "eastTouch":line_xz(-L,W,L,W), "westTouch":line_xz(-L,-W,L,-W),
    "half":line_xz(0,W,0,-W), "northGoal":line_xz(L,W,L,-W),
    "northBoxFront":line_xz(L-16.5,20.16,L-16.5,-20.16),
    "northBoxEast":line_xz(L-16.5,20.16,L,20.16),
    "northBoxWest":line_xz(L-16.5,-20.16,L,-20.16),
    "northSixFront":line_xz(L-5.5,9.16,L-5.5,-9.16),
    "northSixEast":line_xz(L-5.5,9.16,L,9.16),
}

def distances(xy,pts):
    diff=pts[:,None,:]-xy[:-1]
    ab=np.diff(xy,axis=0)
    frac=np.clip(np.sum(diff*ab,axis=-1)/np.sum(ab**2,axis=-1),0,1)
    rem=diff-frac[:,:,None]*ab
    ds=np.sum(rem**2,axis=-1)
    k=np.argmin(ds,axis=-1)
    cross = ab[k,0]*rem[np.arange(len(k)),k,1]-ab[k,1]*rem[np.arange(len(k)),k,0]
    return np.sqrt(np.min(ds,axis=-1))*np.where(cross<0,-1.,1.)

goalH=SPEC["structures"]["goals"]["height"]
goalZ=SPEC["structures"]["goals"]["width"]/2
anchors = [
    ("east-south-corner",[-L,.01,W],[765.7,403.3]),
    ("east-north-crossbar",[L,goalH,goalZ],[1287.65,546]),
    ("west-north-crossbar",[L,goalH,-goalZ],[1387.4,518.8]),
    ("east-south-crossbar",[-L,goalH,goalZ],[932,382.4]),
    ("west-south-crossbar",[-L,goalH,-goalZ],[970.5,380.4]),
]
def fit_lines(data, mode, shift=False, anis=False, pts=anchors):
    init=[80,14.55,26.6,17,-12.3,-1.25,725]
    lo=[54,3,0,-45,-55,-30,250]
    hi=[115,40,65,75,55,30,1800]
    if shift: init += [0]; lo += [-700]; hi += [700]
    if anis: init += [725]; lo += [250]; hi += [1800]
    def errors(p):
        e={key: distances(project(p,lines[key],mode),np.array(uv)) for key,uv in data.items()}
        for key,xyz,uv in pts:
            e[key]=project(p,xyz,mode)-uv
        return e
    opt=least_squares(lambda p:np.concatenate(list(errors(p).values())),init,bounds=(lo,hi),xtol=1e-10,ftol=1e-10)
    return opt.x,errors(opt.x)
