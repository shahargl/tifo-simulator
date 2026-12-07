"""Reproduce the numeric report, independent-feature checks, and optional overlay."""
import argparse, hashlib, json
from pathlib import Path
import numpy as np
from scipy.optimize import least_squares
from PIL import Image, ImageDraw
from fit import (
    HERE, L, WIDTH, HEIGHT, axes, anchors, distances, fit_lines, lines, project,
)

SOURCE_HASH="56af13b826b870550dc4c4b283ca69d0a9d54dfe36034c3c9c2f1c3977d7fce8"

# Held out by FEATURE, not by random samples on the same fitted line.
heldpoints=[
    ("north-penalty-spot",[L-11,.01,0],[1232.5,532.9]),
    ("south-box-east-back",[-L,.01,20.16],[843.3,399.7]),
    ("south-box-east-front",[-L+16.5,.01,20.16],[848.4,410.1]),
]
def rms(a): return float(np.sqrt(np.mean(np.square(a))))

def held_arc():
    phi=np.arccos(5.5/9.15)
    a=np.linspace(np.pi-phi,np.pi+phi,301)
    return np.column_stack([L-11+9.15*np.cos(a),np.full(len(a),.01),9.15*np.sin(a)])

def metrics(p,mode,data):
    pe=[float(np.linalg.norm(project(p,xyz,mode)-uv)) for _,xyz,uv in anchors]
    le=np.concatenate([distances(project(p,lines[k],mode),np.array(uv)) for k,uv in data["lines"].items()])
    he={k:(project(p,xyz,mode)-uv) for k,xyz,uv in heldpoints}
    ar=distances(project(p,held_arc(),mode),np.array(data["holdoutArc"]))
    return dict(paintRms=rms(le),paintMax=float(max(abs(le))),anchorRms=rms(pe),
                anchorMax=max(pe),heldPointDelta={k:v.round(2).tolist() for k,v in he.items()},
                heldPointRms=rms([np.linalg.norm(v) for v in he.values()]),
                heldArcRms=rms(ar),heldArcMax=float(max(abs(ar))))

def solve_same_eye(eye, data):
    def fun(p):
        pp=np.r_[eye,p]
        a=[distances(project(pp,lines[k],"pinhole"),np.array(uv)) for k,uv in data["lines"].items()]
        b=[project(pp,xyz,"pinhole")-uv for _,xyz,uv in anchors]
        return np.concatenate(a+b)
    return np.r_[eye,least_squares(fun,[17,-12,-1,740]).x]

def show(p,mode,data):
    print(mode, "parameters",np.array(p).round(5).tolist())
    print(json.dumps(metrics(p,mode,data),indent=2))

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--photo",type=Path,help="Verify original, repeat paint sampling and draw QA overlay (local scratch only).")
    parser.add_argument("--compare",action="store_true")
    args=parser.parse_args()
    data=json.loads((HERE/"observations.json").read_text())
    if args.photo:
        from pick import measure
        assert hashlib.sha256(args.photo.read_bytes()).hexdigest()==SOURCE_HASH
        im=Image.open(args.photo)
        assert im.size==(WIDTH,HEIGHT)
        samples={}
        for k,pos,_,_ in measure(im): samples.setdefault(k,[]).append(pos)
        assert samples==dict(data["lines"],holdoutArc=data["holdoutArc"])
    else:
        im=None
    mode="mercator"
    p,_=fit_lines(data["lines"],mode,True)
    per=solve_same_eye(p[:3],data)
    show(p,mode,data); show(per,"pinhole",data)
    print("perspective target (50m)",(per[:3]+50*axes(*per[3:6])[2]).round(6))
    print("perspective vfov",np.degrees(2*np.arctan(HEIGHT/2/per[6])))
    if args.compare:
        for model in ["pinhole","cylinder","mercator","sphere","equidistant","stereographic"]:
            q,_=fit_lines(data["lines"],model, model!="pinhole",False)
            print(model,"square scale",metrics(q,model,data))
        for end in ("north","south"):
            train=[a for a in anchors if f"{end}-crossbar" not in a[0]]
            q,_=fit_lines(data["lines"],mode,True,pts=train)
            withheld=[np.linalg.norm(project(q,xyz,mode)-uv) for k,xyz,uv in anchors if f"{end}-crossbar" in k]
            print(f"leave {end} goal out",np.round(withheld,3).tolist(),"eye",q[:3].round(3))
    if im:
        overlay=im.convert("RGB")
        d=ImageDraw.Draw(overlay)
        for xyz in lines.values():
            uv=project(p,xyz,mode)
            d.line([tuple(a) for a in uv],fill="cyan",width=1)
        d.line([tuple(a) for a in project(p,held_arc(),mode)],fill="yellow",width=1)
        for x,y in data["holdoutArc"]:
            d.ellipse((x-2,y-2,x+2,y+2),outline="magenta")
        for _,xyz,uv in anchors+heldpoints:
            x,y=project(p,xyz,mode); d.ellipse((x-3,y-3,x+3,y+3),outline="yellow")
            x,y=uv; d.line((x-2,y,x+2,y),fill="magenta"); d.line((x,y-2,x,y+2),fill="magenta")
        (HERE/"scratch").mkdir(exist_ok=True)
        overlay.save(HERE/"scratch"/"fit-overlay.jpg",quality=95)
