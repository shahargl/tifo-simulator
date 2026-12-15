"""Rectify only the printed areas in the owner-supplied 30fps away-end pan.
Run with tools/.venv/bin/python stadiums/teddy/cloths.py <path-to-11-11-18.mp4>.
No people, broadcast footage or entire stadium photograph in the runtime.
"""
from pathlib import Path
import sys
import cv2
import numpy as np

out = Path(__file__).parent / "derived"
video = cv2.VideoCapture(sys.argv[1])
assert video.isOpened() and 320 <= video.get(cv2.CAP_PROP_FRAME_COUNT) <= 323

def extract(frame, name, points, size, dark=None, light=None, decal=False):
    video.set(cv2.CAP_PROP_POS_FRAMES, frame)
    ok, img = video.read()
    assert ok and img.shape[:2] == (1024,576)
    w,h = size
    matrix = cv2.getPerspectiveTransform(np.float32(points),np.float32([[0,0],[w,0],[w,h],[0,h]]))
    patch = cv2.warpPerspective(img,matrix,size,flags=cv2.INTER_CUBIC)
    if dark is not None:
        # Recover the letter strokes, not the shadows of the original stand.
        a=np.clip((patch[:,:,1].astype(float)-dark[0])/(light[0]-dark[0]),0,1)[:,:,None]
        patch=(np.array(dark[1])+a*(np.array(light[1])-dark[1])).astype('uint8')
    if name == 'hundred':
        # The leading 1 is partly hidden behind a red sleeve. Trace the tall,
        # narrow 100% from frames 44/65/76, retaining the unresolved right print.
        canvas=np.full_like(patch,[145,163,177])
        ink=(32,29,27)
        cv2.fillPoly(canvas,[np.int32([(23,26),(41,10),(56,10),(43,113),
                                      (25,113),(36,32),(21,43)])],ink,cv2.LINE_AA)
        for x in (90,151):
            cv2.ellipse(canvas,(x,62),(18,46),8,0,360,ink,10,cv2.LINE_AA)
        cv2.line(canvas,(227,11),(187,113),ink,5,cv2.LINE_AA)
        for x,y in ((196,30),(221,92)):
            cv2.ellipse(canvas,(x,y),(6,15),8,0,360,ink,3,cv2.LINE_AA)
        canvas[:,242:]=cv2.resize(patch[:,int(w*.72):],(w-242,h))
        patch=canvas
    if name in ('middle','right'):
        # Keep the actual markings. There isn't enough detail to transcribe
        # the small lines of text; don't replace them with invented words.
        patch=cv2.addWeighted(patch,2.2,cv2.GaussianBlur(patch,(0,0),2.4),-1.2,0)
        if name=='right':
            alpha=np.clip((patch[:,:,1].astype(float)-105)/78,0,1)[:,:,None]
            patch=([39,28,184]+alpha*np.array([171,196,56])).astype('uint8')
    if decal:
        # Remove the old sheet, so the cloth underneath supplies its own light and folds.
        alpha=np.clip((np.median(patch[:,:,1])-patch[:,:,1].astype(float)-6)*5,0,255)
        patch=np.dstack([patch,alpha.astype('uint8')])
    assert cv2.imwrite(str(out/f'teddy-{name}.webp'),patch,[cv2.IMWRITE_WEBP_QUALITY,96])

extract(109,'tunnel',[(139,826),(416,850),(410,931),(137,905)],(640,168),
        (62,[35,17,119]),(198,[222,235,248]))
extract(48,'rear',[(2,81),(228,75),(228,137),(2,144)],(512,136),
        (94,[129,64,21]),(168,[233,238,241]))
extract(48,'hundred',[(178,634),(334,632),(324,693),(164,682)],(368,124),
        (56,[23,22,21]),(155,[164,184,201]))
extract(137,'middle',[(336,380),(410,381),(398,440),(336,447)],(192,128))
extract(0,'right',[(461,694),(562,702),(548,754),(469,752)],(224,120))
extract(245,'jerusalem',[(226,37),(568,38),(497,133),(147,130)],(640,160),decal=True)
# The leftmost end of the lower print never enters the frame.
extract(313,'lower',[(0,471),(224,488),(284,560),(0,535)],(448,132),decal=True)
video.release()
