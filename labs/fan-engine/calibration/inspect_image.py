"""Generate labelled native-pixel crops to read faint paint without resizing the source."""
from pathlib import Path
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter

out = Path(__file__).parent / "scratch"
out.mkdir(exist_ok=True)
im = Image.open(sys.argv[1]).convert("RGB")
assert im.size == (2048, 932)
for name, box in {
    "near": (625, 500, 1435, 689),
    "middle": (690, 390, 1595, 520),
    "far": (725, 370, 1260, 435),
    "pitch": (575, 369, 1615, 691),
    "goal": (1255, 485, 1455, 615),
    "roofwest": (1130, 0, 2034, 328),
    "roofeast": (0, 0, 698, 344),
    "screen": (1860, 168, 2015, 324),
}.items():
    crop = im.crop(box)
    # Local contrast: useful for faint distant field paint; original alongside.
    hp = ImageChops.subtract(crop, crop.filter(ImageFilter.GaussianBlur(4)), scale=.25, offset=116)
    grid = Image.new("RGB", (crop.width + 50, 2 * (crop.height + 24)), "#222222")
    d = ImageDraw.Draw(grid)
    for row, image in enumerate((crop, hp)):
        y0 = row * (crop.height + 24) + 22
        grid.paste(image, (45, y0))
        for x in range((box[0]+24)//25*25, box[2], 25):
            u = 45+x-box[0]
            d.text((u-9, y0-16), str(x), fill="white")
            d.line((u, y0-3, u, y0), fill="yellow")
        for y in range((box[1]+24)//25*25, box[3], 25):
            v = y0+y-box[1]
            d.text((6, v-6), str(y), fill="white")
            d.line((41, v, 45, v), fill="yellow")
    grid.save(out / f"{name}.png")

for name,box in {
    "bar-near":(1273,512,1404,558),
    "bar-far":(917,371,986,404),
    "corner-far":(1090,378,1145,401),
    "east-far":(744,384,867,420),
    "west-far":(1020,380,1140,413),
    "farbox":(748,392,1060,419),
    "arc":(1090,487,1280,537),
}.items():
    crop=im.crop(box)
    scale=5 if name!="farbox" else 3
    hp=ImageChops.subtract(crop,crop.filter(ImageFilter.GaussianBlur(2)),scale=.33,offset=120)
    big=Image.new("RGB",(45+scale*crop.width,48+scale*crop.height*2),"#222222")
    d=ImageDraw.Draw(big)
    for row,image in enumerate((crop,hp)):
        y0=row*(scale*crop.height+24)+22
        big.paste(image.resize((scale*crop.width,scale*crop.height),Image.Resampling.NEAREST),(45,y0))
        for x in range((box[0]+9)//10*10,box[2],10):
            u=45+scale*(x-box[0])+(scale-1)/2
            d.text((u-10,y0-16),str(x),fill="white")
            d.line((u,y0-3,u,y0),fill="yellow")
        for y in range((box[1]+4)//5*5,box[3],5):
            v=y0+scale*(y-box[1])+(scale-1)/2
            d.text((8,v-5),str(y),fill="white")
            d.line((41,v,45,v),fill="yellow")
    big.save(out/f"{name}.png")
