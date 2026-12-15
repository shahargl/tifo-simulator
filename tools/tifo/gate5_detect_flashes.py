"""Register the first 16 s of the supplied Gate 5 reference and detect compact transient peaks.

Requires NumPy and OpenCV. Write camera diagnostics and extracted images outside the repo.
Only the numerically derived flash-observations.json is an input to gate5_flash_track.py.
"""
import csv, json, sys
from pathlib import Path
import cv2 as cv
import numpy as np

if len(sys.argv) != 3:
    raise SystemExit('usage: gate5_detect_flashes.py <1276x718-source.mp4> <output-directory>')
VIDEO = sys.argv[1]
OUT = Path(sys.argv[2]); OUT.mkdir(parents=True, exist_ok=True)
cv.setNumThreads(2); cv.setRNGSeed(123)
X,Y,W,H = 80,118,850,285
quad = np.float32([[18,12],[831,29],[731,270],[366,261]])  # TL,TR,BR,BL relative to crop
to_uv = cv.getPerspectiveTransform(quad, np.float32([[0,0],[1,0],[1,1],[0,1]]))
mask = np.zeros((H,W),np.uint8); cv.fillPoly(mask,[quad.astype('int32')],1)
inside = cv.distanceTransform(mask,cv.DIST_L2,5)>22
yy,xx = np.indices(mask.shape)
inside &= yy>12+(xx-18)*17/813+35  # top actually sags; rim glows with billowing smoke
cap = cv.VideoCapture(VIDEO); fps=cap.get(cv.CAP_PROP_FPS); n=round(16*fps)
ok, first=cap.read(); assert ok and first.shape[:2]==(718,1276)
roi = np.zeros(first.shape[:2],np.uint8); roi[120:493]=255
cv.fillPoly(roi,[(quad+[X,Y]).astype('int32')],0)
ref = cv.cvtColor(first,cv.COLOR_BGR2GRAY); orb=cv.ORB_create(6000,fastThreshold=12)
kp0,desc0=orb.detectAndCompute(ref,roi); p0=np.float32([k.pt for k in kp0])
bf=cv.BFMatcher(cv.NORM_HAMMING); prev=None
lum, quality, scale=[],[],[]; rim_series=[]; images={}
translation=np.float64([[1,0,-X],[0,1,-Y],[0,0,1]])
# A center point on each diagonal, avoiding the top line, center and bottom banners.
rim_regions=[]
for a,b in [(quad[0],quad[3]),(quad[1],quad[2])]:
    for frac in np.arange(.16,.92,.06):
        x,y=np.int32(a+(b-a)*frac)
        region=(slice(max(0,y-13),y+14),slice(max(0,x-13),x+14))
        rim_regions.append(region)
for i in range(n):
    if i: ok, frame=cap.read(); assert ok
    else: frame=first
    gray=cv.cvtColor(frame,cv.COLOR_BGR2GRAY)
    if i%10==0:
        kp,d=orb.detectAndCompute(gray,None); pairs=[a for a,b in bf.knnMatch(desc0,d,k=2) if a.distance<.74*b.distance]
        aa=np.float32([p0[m.queryIdx] for m in pairs]); bb=np.float32([kp[m.trainIdx].pt for m in pairs])
        initial,m=cv.findHomography(aa,bb,cv.RANSAC,2.2); keep=m.ravel().astype(bool)
        anchor, pts=aa[keep],bb[keep]
    else:
        tracked,good,err=cv.calcOpticalFlowPyrLK(prev,gray,pts,None,winSize=(19,19),maxLevel=2)
        keep=good.ravel().astype(bool)&(err.ravel()<24)
        anchor,pts=anchor[keep],tracked[keep]
    M,m=cv.findHomography(anchor,pts,cv.RANSAC,2.0)
    projected=cv.perspectiveTransform(anchor[:,None,:],M)[:,0]
    errors=np.linalg.norm(projected-pts,axis=1)[m.ravel().astype(bool)]
    quality.append([int(len(errors)),float(np.median(errors))])
    samples=cv.perspectiveTransform(np.float32([[[530,245],[540,245],[530,255]]]),M)[0]
    scale.append(float(np.sqrt(abs(np.linalg.det(samples[1:]-samples[0])))/10))
    src=cv.warpPerspective(frame,translation@np.linalg.inv(M),(W,H))
    L=cv.cvtColor(src,cv.COLOR_BGR2GRAY)
    # Keep linear-in-code-value luma: this measures video appearance, not emitted light.
    lum.append(cv.GaussianBlur(L,(0,0),.7)); prev=gray
    rim_series.append([float(np.percentile(L[r],98)) for r in rim_regions])
    if i in (0,45,120,240,286,360,375,450): images[i]=src
cap.release(); print('Registration complete',flush=True)
cv.imwrite(str(OUT/'center-first.png'),first[Y:Y+H,X:X+W])
lum=np.asarray(lum); neighbor=np.array([cv.dilate(L,cv.getStructuringElement(cv.MORPH_ELLIPSE,(7,7))) for L in lum])
events=[]; tracks={}; active={}; idseq=0
angles=np.arange(12)*np.pi/6; dy=np.rint(7*np.sin(angles)).astype(int); dx=np.rint(7*np.cos(angles)).astype(int)
for i,L in enumerate(lum):
    # Median of six neighboring samples rejects bright stationary cores but preserves
    # a bright multi-frame pulse. Endpoints use only valid one-sided samples.
    ids=[i+j for j in (-9,-6,-3,3,6,9) if 0<=i+j<n]
    # Compare against the brightest nearby background pixel, not just the same
    # pixel: even a 1px registration error can otherwise turn a fixed light into a flash.
    back=np.median(neighbor[ids],axis=0).astype(np.int16)
    diff=L.astype(np.int16)-back
    local=L.astype(np.float32)-cv.GaussianBlur(L.astype('float32'),(0,0),4.5)
    cand=(L>=185)&(diff>=36)&(local>=30)&inside
    peaks=((L==cv.dilate(L,np.ones((9,9),np.uint8)))&cand).astype('uint8')
    cnt,_,_,cent=cv.connectedComponentsWithStats(peaks)
    found=[]
    for x,y in np.int32(np.rint(cent[1:])):
        # A compact light falls off in nearly every direction; white waving fabric
        # and banner edges usually remain bright along at least one side.
        ry=y+dy; rx=x+dx
        if sum(L[y,x].astype(int)-L[ry,rx].astype(int)>=32)<10: continue
        if sum(diff[y,x]-diff[ry,rx]>=22)<9: continue
        # Half-prominence diameter: core region, current frame; ignore low-contrast halo.
        ys=slice(y-8,y+9); xs=slice(x-8,x+9)
        core=((local[ys,xs]>=.5*local[y,x])&(diff[ys,xs]>=.5*diff[y,x])).astype('uint8')
        _,lab,stats,_=cv.connectedComponentsWithStats(core)
        area=stats[lab[8,8],cv.CC_STAT_AREA]
        if not 3<=area<=120: continue
        diam=2*np.sqrt(area/np.pi)
        found.append((x,y,float(diam),int(L[y,x]),int(diff[y,x]),float(local[y,x])))
    # One-to-one links only across immediately consecutive video frames; never infer missing pulses.
    candidates=sorted((np.hypot(x-a,y-b),k,j) for j,(x,y,*_) in enumerate(found) for k,(a,b) in active.items() if abs(x-a)<=6 and abs(y-b)<=6)
    used=set(); ids={}
    for dist,k,j in candidates:
        if dist<=6 and k not in used and j not in ids: ids[j]=k; used.add(k)
    active={}
    for j,(x,y,d,peak,delta,contrast) in enumerate(found):
        k=ids.get(j)
        if k is None: k=idseq; idseq+=1
        active[k]=(x,y)
        u,v=cv.perspectiveTransform(np.float32([[[x,y]]]),to_uv)[0,0]
        row=(i,k,float(u),float(v),x,y,d,d*scale[i],peak,delta,contrast)
        events.append(row); tracks.setdefault(k,[]).append(row)
    if i in images:
        im=images[i].copy(); contours,_=cv.findContours(inside.astype('uint8'),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)
        cv.drawContours(im,contours,-1,(255,160,40),1)
        for x,y,*_ in found: cv.circle(im,(x,y),6,(60,240,50),1)
        cv.imwrite(str(OUT/f'check-{i:03}.jpg'),im)
def quant(a): return [round(float(x),2) for x in np.percentile(a,[10,50,90])]
with (OUT/'observations.csv').open('w') as f:
    w=csv.writer(f); w.writerow('frame,id,u,v,x_crop,y_crop,diam_ref_px,diam_source_px,peak,delta,contrast'.split(','))
    w.writerows([[round(float(x),4) if j not in [0,1,4,5,8,9] else x for j,x in enumerate(row)] for row in events])
counts=np.bincount([r[0] for r in events],minlength=n); lens=[len(a) for a in tracks.values()]
compact=[[round(a[0][0]/fps,3),round(float(np.median([r[2] for r in a])),4),round(float(np.median([r[3] for r in a])),4),len(a)] for a in tracks.values()]
(OUT/'candidates.json').write_text(json.dumps(compact,separators=(',',':')))
# More conservative replay: require a visibly bright core at least once in the
# trajectory. A duration is above-threshold visibility, not physical pulse length.
strong=[compact[j] for j,a in enumerate(tracks.values()) if len(a)<=9 and any(r[8]>=205 and r[9]>=60 and r[10]>=40 for r in a)]
observations = dict(source=Path(VIDEO).name + '; guarded display interior, frames 0–479. Registration, local temporal contrast and high-confidence filtering; not all flashes, not a physical position survey.', fps=round(fps), frames=n, quad=(quad+[X,Y]).astype(int).tolist(), columns=['onset_seconds','rectified_u','rectified_v_down','consecutive_visible_frames'], observations=strong)
(OUT/'flash-observations.json').write_text(json.dumps(observations,ensure_ascii=False,separators=(',',':'))+chr(10))
result=dict(fps=fps,frames=n,guarded_area_ref_px=int(inside.sum()),counts_mean=round(float(counts.mean()),2),counts_p10_med_p90=quant(counts),
    mean_by_2s=[round(float(counts[i:i+60].mean()),2) for i in range(0,n,60)],
    counts_by_2s_p10_med_p90=[quant(counts[i:i+60]) for i in range(0,n,60)],
    diameter_ref_p10_med_p90=quant([r[6] for r in events]),diameter_native_p10_med_p90=quant([r[7] for r in events]),
    events=len(tracks),bright_replay_events=len(strong),track_frame_hist=np.bincount(lens).tolist(),
    reg_min_inliers=min(a[0] for a in quality),reg_residual_median_px=quant([a[1] for a in quality]),scale_range=[min(scale),max(scale)],
    rim_cell_bright_fraction_by_2s=[round(float((np.array(rim_series[i:i+60])>=165).mean()),3) for i in range(0,n,60)])
(OUT/'metrics.json').write_text(json.dumps(result,indent=2)); print(json.dumps(result))
