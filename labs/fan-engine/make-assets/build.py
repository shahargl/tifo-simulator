# /// script
# requires-python = "==3.12.*"
# dependencies = ["numpy==2.2.6", "Pillow==11.3.0"]
# ///
"""Generate self-contained GLB files. Run `uv run make-assets/build.py`."""
import collections
import argparse
import io
import json
import struct
import subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from lettering import print_mesh
from model import BONES, NAMES, Human, sparsify, split_components
from sources import HERE, LOCK, USED, source

OUT = HERE.parent/"assets"
# slug, adult shape, haircut, clothes, number, height, width, depth, shirt, bottoms, fade
VARIANTS = [
    ("supporter","caucasian-male-young","short01","male_casualsuit04","7",1.77,1.00,1.00,"c22c35","394657","362a24"),
    ("supporter-02","african-male-young","afro01","male_casualsuit06","10",1.84,1.07,1.04,"f0ece4","343c48","332c2c"),
    ("supporter-03","asian-female-young","ponytail01","female_casualsuit01","12",1.63,.98,1.00,"a71e2b","364355","302b2a"),
    ("supporter-04","caucasian-male-old","short04","male_casualsuit02","4",1.73,1.09,1.12,"252729","566077","786f64"),
    ("supporter-05","african-female-young","bob01","female_casualsuit02","21",1.69,1.01,1.03,"edebe1","546076","422f28"),
    ("supporter-06","asian-male-young","short03","male_casualsuit06","8",1.80,.96,.96,"b41e2b","353942","43322b"),
]


def lin(a):
    a=np.asarray(a)
    return np.where(a<.04045,a/12.92,((a+.055)/1.055)**2.4)


def srgb(a):
    a=np.maximum(a,0)
    return np.where(a<.0031308,12.92*a,1.055*a**(1/2.4)-.055)


def rgb(s):
    return [int(s[i:i+2],16)/255 for i in (0,2,4)]


def normalize(v):
    return v/np.maximum(np.linalg.norm(v,axis=1)[:,None],1e-14)


def surface(p,w,uv,faces,budget,features=None):
    """Split only real UV seams, preserve smooth source normals across them."""
    refs={}; verts=[]; tex=[]; tris=[]; raw=[]
    for _,corners in faces:
        idx=[]
        for i,k in corners:
            if (i,k) not in refs:
                refs[i,k]=len(verts); verts.append(i);tex.append(k)
            idx.append(refs[i,k])
        for j in range(1,len(idx)-1):
            tris.append([idx[0],idx[j],idx[j+1]])
            raw.append([corners[0][0],corners[j][0],corners[j+1][0]])
    tris=np.array(tris); raw=np.array(raw); vi=np.array(verts); u=uv[tex]
    ns=np.zeros_like(p)
    n=np.cross(p[raw[:,1]]-p[raw[:,0]],p[raw[:,2]]-p[raw[:,0]])
    for i in range(3):
        np.add.at(ns,raw[:,i],n)
    ns=normalize(ns)
    if len(tris)>budget:
        job={"p":p[vi].flatten().tolist(),"uv":u.flatten().tolist(),"f":tris.flatten().tolist(),"budget":budget}
        if features is not None:
            job.update(locked=features[vi].astype(int).tolist(),normal=ns[vi].flatten().tolist())
        out=subprocess.check_output(["node",str(HERE/"simplify.mjs")],input=json.dumps(job).encode())
        tris=np.array(json.loads(out)).reshape(-1,3)
    used,new=np.unique(tris,return_inverse=True)
    return p[vi[used]],ns[vi[used]],w[vi[used]],u[used],new.reshape(-1,3)


def split_trim(faces, p, w):
    """Follow the actual open neck and sleeve edges of each individual top."""
    edge_hits=collections.Counter()
    for _,c in faces:
        for a,b in zip(c,c[1:]+c[:1]):
            edge_hits[tuple(sorted([a[0],b[0]]))]+=1
    boundary={v for edge,n in edge_hits.items() if n==1 for v in edge}
    xy=p[sorted({i for _,f in faces for i,t in f})]
    high=xy[:,1].max()
    arms=[NAMES.index(side+part) for side in ("Left","Right") for part in ("UpperArm","LowerArm","Hand")]
    selected={v for v in boundary if (abs(p[v,0])<.13 and p[v,1]>high-.14) or w[v,arms].sum()>.44}
    trim=[];cloth=[]
    for group,f in faces:
        (trim if sum(i in selected for i,t in f)>=2 else cloth).append((group,f))
    return cloth,trim


def resized_image(path, size, mode="RGB"):
    im=Image.open(io.BytesIO(source(path))).convert(mode)
    im.thumbnail((size,size),Image.Resampling.LANCZOS)
    return im


def encoded(im, alpha=False):
    buf=io.BytesIO()
    if alpha:
        # A small quantized strand-and-alpha texture; NO blend sorting in crowds.
        im.quantize(colors=128,method=Image.Quantize.FASTOCTREE).save(buf,"PNG",optimize=True)
    else:
        im.save(buf,"JPEG",quality=82,optimize=True)
    return buf.getvalue(), "image/png" if alpha else "image/jpeg"


def mono_image(path,size=256, floor=.25, alpha=False):
    im=resized_image(path,size,"RGBA")
    gray=np.array(im.convert("L"),dtype=float)
    mask=np.array(im.getchannel("A"))>110
    sample=gray[mask & (gray>8)]
    value=np.clip(gray/max(20,np.percentile(sample,90)),0,1)
    gray=np.uint8(255*(floor+(1-floor)*value))
    if alpha:
        g=Image.fromarray(gray)
        return Image.merge("RGBA",(g,g,g,im.getchannel("A")))
    return Image.fromarray(gray)


def mono_texture(path,size=256,floor=.25):
    return encoded(mono_image(path,size,floor))


def hair_brow_atlas(hair,brows,hfile,bfile):
    # Keep several texels across a strand at the forehead and the brow arch.
    size=512
    atlas=Image.new("RGBA",(size,size*2),(190,190,190,0))
    result=[]
    for i,(mesh,file) in enumerate(((hair,hfile),(brows,bfile))):
        tile=mono_image(file,size,.25,True).resize((size,size),Image.Resampling.LANCZOS)
        atlas.paste(tile,(0,i*size))
        p,n,w,uv,f=mesh
        uv=uv.copy();uv[:,1]=(.5*uv[:,1]+i*.5).clip(i*.5+.0001,i*.5+.4999)
        result.append((p,n,w,uv,f+(len(hair[0]) if i else 0)))
    return tuple(np.concatenate(cols) for cols in zip(*result)),encoded(atlas,True)


def fit_brows(b,skin):
    """Conform the textured brow cards to the *decimated* forehead.

    The proxy can intersect the final forehead by 4 mm or hover 13 mm off
    the other end. This cuts their arches into dashes as the head turns.
    """
    tri=skin[0][skin[-1]]
    a=tri[:,0]; ab=tri[:,1]-a; ac=tri[:,2]-a
    den=ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0]
    keep=np.abs(den)>1e-10
    a,ab,ac,den=a[keep],ab[keep],ac[keep],den[keep]
    for point in b:
        x,y=point[0]-a[:,0],point[1]-a[:,1]
        u=(x*ac[:,1]-y*ac[:,0])/den; v=(y*ab[:,0]-x*ab[:,1])/den
        inside=(u>=0)&(v>=0)&(u+v<=1)
        if np.any(inside):
            point[2]=(a[:,2]+u*ab[:,2]+v*ac[:,2])[inside].max()+.0014


def skin_tex(path,skin):
    # Keep only exposed skin UVs, not an unused full-body sheet. Preserve lip,
    # brow and ear tones; factor out the diffuse base so Skin stays tintable.
    im=resized_image(path,1536)
    m=Image.new("L",im.size,0);draw=ImageDraw.Draw(m)
    for tri in skin[-1]:
        draw.polygon([tuple(pt) for pt in skin[3][tri]*im.size],fill=255)
    keep=np.asarray(m.filter(ImageFilter.MaxFilter(9)))>0
    pixels=np.array(im).astype(float)/255
    # Bright areas of these photographic sheets include the source lighting;
    # bring them back towards warm diffuse skin before lighting them again.
    linear=lin(pixels)
    luma=.2126*linear[:,:,0]+.7152*linear[:,:,1]+.0722*linear[:,:,2]
    lit=np.clip((luma-.15)/.4,0,1)
    linear*=1-(lit*lit*(3-2*lit))[:,:,None]*np.array([.15,.28,.36])
    pixels=srgb(linear)
    valid=pixels[(np.asarray(m)>0) & (pixels.sum(axis=2)>.4)]
    # Leave headroom for lips, lids and cheeks. Clipping the lightest 9% of
    # *each* channel separately erased much of the lip colour on darker skins.
    col=np.percentile(valid,99.5,axis=0).clip(.1,1)
    ratio=srgb(linear/lin(col)).clip(0,1)
    ratio[~keep]=.87
    return col,encoded(Image.fromarray(np.uint8(ratio*255)))


class GLB:
    def __init__(self,joints,slug):
        self.data=bytearray();self.views=[];self.access=[];self.prims=[];self.mats=[]
        self.images=[];self.textures=[];self.joints=joints;self.slug=slug

    def view(self,data,target=None):
        self.data.extend(b"\0"*((-len(self.data))%4))
        v={"buffer":0,"byteOffset":len(self.data),"byteLength":len(data)}
        if target:v["target"]=target
        self.views.append(v);self.data.extend(data);return len(self.views)-1

    def accessor(self,a,dtype,kind,gltype,target=None,normalized=False,bounds=False):
        a=np.asarray(a).astype(dtype)
        result={"bufferView": self.view(a.tobytes(),target),"componentType":gltype,"count":len(a),"type":kind}
        if normalized:result["normalized"]=True
        if bounds:
            result.update(min=a.min(axis=0).tolist(),max=a.max(axis=0).tolist())
        self.access.append(result);return len(self.access)-1

    def add(self,name,mesh,color,texture=None,cutout=False):
        p,n,w,uv,f=mesh
        if len(p)>=65536:raise ValueError("Primitive exceeds ushort index capacity")
        # Drop zero-area slivers from clipping and upsampled seams.
        area=np.linalg.norm(np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]]),axis=1)
        f=f[area>1e-10]
        used,new=np.unique(f,return_inverse=True)
        p,n,w,uv,f=p[used],normalize(n[used]),w[used],uv[used],new.reshape(-1,3)
        n[np.linalg.norm(n,axis=1)<.01]=[0,1,0]
        ids,a=sparsify(w)
        quant=np.floor(a*255).astype(int); diff=255-quant.sum(axis=1)
        order=np.argsort(-(a*255-quant),axis=1,kind="stable")
        for i in range(4):quant[np.arange(len(w)),order[:,i]]+=(diff>i)
        ids[quant==0]=0
        att={"POSITION":self.accessor(p,"<f4","VEC3",5126,34962,bounds=True),
             "NORMAL":self.accessor(n,"<f4","VEC3",5126,34962),
             "JOINTS_0":self.accessor(ids,"u1","VEC4",5121,34962),
             "WEIGHTS_0":self.accessor(quant,"u1","VEC4",5121,34962,True)}
        params={"baseColorFactor":[*lin(color).tolist(),1],"metallicFactor":0,"roughnessFactor":.91}
        if texture:
            # Use two normalized ushorts for UV; fully supported in glTF 2.0.
            if uv.min()>=0 and uv.max()<=1:
                att["TEXCOORD_0"]=self.accessor(np.rint(uv*65535),"<u2","VEC2",5123,34962,True)
            else:
                att["TEXCOORD_0"]=self.accessor(uv,"<f4","VEC2",5126,34962)
            data,mime=texture
            self.images.append({"name":name+" albedo","bufferView":self.view(data),"mimeType":mime})
            self.textures.append({"source":len(self.images)-1})
            params["baseColorTexture"]={"index":len(self.textures)-1}
        mat={"name":name,"pbrMetallicRoughness":params,"doubleSided":name in ("Hair","Trim","Shirt","Print")}
        if cutout:mat.update(alphaMode="MASK",alphaCutoff=.39)
        self.mats.append(mat)
        self.prims.append({"attributes":att,"indices":self.accessor(f.ravel(),"<u2","SCALAR",5123,34963),
                           "material":len(self.mats)-1})

    def save(self):
        ib=np.repeat(np.eye(4)[None],len(BONES),axis=0)
        ib[:,3,:3]=-self.joints  # glTF stores matrices in column-major order
        ibid=self.accessor(ib,"<f4","MAT4",5126)
        nodes=[]
        for i,(name,parent,_) in enumerate(BONES):
            pos=self.joints[i]-(self.joints[NAMES.index(parent)] if parent else 0)
            node={"name":name,"translation":pos.tolist()}
            children=[j for j,(_,p,_) in enumerate(BONES) if p==name]
            if children:node["children"]=children
            nodes.append(node)
        mesh_id=len(nodes)
        nodes.append({"name":"Supporter","mesh":0,"skin":0})
        doc={"asset":{"version":"2.0","generator":"Terrace crowd / MakeHuman CC0 fitter",
                      "copyright":"CC0-1.0; MakeHuman Team and original terrace kit. See assets/README.md."},
             "scene":0,"scenes":[{"nodes":[0,mesh_id]}],"nodes":nodes,
             "meshes":[{"name":self.slug,"primitives":self.prims}],
             "skins":[{"name":"SupporterRig","joints":list(range(len(BONES))),"skeleton":0,"inverseBindMatrices":ibid}],
             "materials":self.mats,"images":self.images,"textures":self.textures,
             "bufferViews":self.views,"accessors":self.access,"buffers":[{"byteLength":len(self.data)}]}
        js=json.dumps(doc,separators=(",",":"),allow_nan=False).encode()
        js+=b" "*((-len(js))%4);self.data.extend(b"\0"*((-len(self.data))%4))
        path=OUT/(self.slug+".glb")
        data=struct.pack("<4sII",b"glTF",2,28+len(js)+len(self.data))
        data+=struct.pack("<I4s",len(js),b"JSON")+js+struct.pack("<I4s",len(self.data),b"BIN\0")+self.data
        path.write_bytes(data)
        print(f"{path.name}: {len(data):,} bytes; {sum(self.access[p['indices']]['count']//3 for p in self.prims):,} triangles",flush=True)


def build(variant,summer=False):
    slug,target,hair,outfit,number,height,width,depth,jersey,trousers,hair_col=variant
    print("Fitting",slug,flush=True)
    human=Human([(target,1)] if not target.endswith("old") else
                [(target,.65),(target.replace("-old","-young"),.35)])
    c,cw,cu,cf,hidden=human.fitted("clothes",outfit)
    shoe,shoe_color={
        "supporter":("shoes05","d6d2c8"),"supporter-02":("shoes06","515a64"),
        "supporter-03":("shoes05","c4c0b9"),"supporter-04":("shoes02","958a79"),
        "supporter-05":("shoes05","ddd8d0"),"supporter-06":("shoes06","65717f"),
    }[slug]
    s,sw,su,sf,hide_shoes=human.fitted("clothes",shoe)
    h,hw,hu,hf,_=human.fitted("hair",hair)
    e,ew,eu,ef,_=human.fitted("eyes","low-poly",True)
    brow="eyebrow005" if "-female-" in target else "eyebrow002"
    b,bw,bu,bfaces,_=human.fitted("eyebrows",brow)
    body=human.posed(human.p,human.w)
    hidden|=hide_shoes
    bf=[(group,f) for group,f in human.faces if group=="body" and not all(i in hidden for i,t in f)]
    foot_y=s[:,1].min()
    scale=np.array([width,1,depth])*(height/(max(h[:,1].max(),body[[i for _,f in bf for i,t in f],1].max())-foot_y))
    def norm(p):return (p-np.array([0,foot_y,0]))*scale
    c,s,h,e,b,body,joints=map(norm,(c,s,h,e,b,body,human.joints))
    glb=GLB(joints,slug)
    # Classify connected pieces, not individual triangles; waistband and shirt can overlap.
    parts=split_components(cf,len(c))
    sh=max(parts,key=lambda comp: max(c[i,1] for _,f in comp for i,t in f))
    pf=[face for group in parts if group is not sh for face in group]
    # Give the free hem a little physical clearance above the separate waistband.
    # Bring the hidden top of the jeans in, so its coarse LOD doesn't intersect.
    cv=np.array(sorted({i for _,f in sh for i,t in f}))
    pv=np.array(sorted({i for _,f in pf for i,t in f}))
    waist_y=c[pv,1].max()
    if summer:
        # Retain the actual anatomical upper body and hands. Keep the existing
        # jeans/shoe occlusion below the belt; no invisible shirt or bare legs.
        bf=[(group,f) for group,f in human.faces if group=="body" and
            (not all(i in hidden for i,t in f) or max(body[i,1] for i,t in f)>waist_y-.055)]
    def radial(vertices):
        v=c[vertices].copy()
        v[:,1]=0;v[:,2]-=joints[0,2]
        return normalize(v)
    clearance=np.clip((waist_y+.06-c[cv,1])/.10,0,1)
    c[cv]+=radial(cv)*clearance[:,None]*.009
    c[pv]-=radial(pv)*np.clip((c[pv,1]-waist_y+.09)/.09,0,1)[:,None]*.009
    sh,trim=split_trim(sh,c,cw)
    top=surface(c,cw,cu,sh,1150)
    kit="clothes/"+outfit+"/"+outfit
    ao=mono_texture(kit+"_ao.png",256,.70)
    if not summer: glb.add("Shirt",top,rgb(jersey),ao)
    contrast=rgb("653039" if jersey in ("edebe1","f0ece4") else "eee8dc")
    if trim and not summer:glb.add("Trim",surface(c,cw,cu,trim,370),contrast)
    neck_y=joints[NAMES.index("Neck"),1]
    if not summer:glb.add("Print",print_mesh(top,number,neck_y),contrast)
    glb.add("Pants",surface(c,cw,cu,pf,720),rgb(trousers),mono_texture(kit+"_diffuse.png",256,.35))
    if "female_casualsuit02"!=outfit:
        # These trainers ship with mid-calf socks. Hide the covered shafts and
        # retain a slim ankle cuff so there isn't a gap under the trouser hem.
        shoe_parts=split_components(sf,len(s))
        sf=[]
        for group in shoe_parts:
            ids=np.array(sorted({i for _,f in group for i,t in f}))
            if s[ids,1].min()>.035 and s[ids,1].max()>.17:
                for axis in (0,2):
                    mid=s[ids,axis].mean()
                    s[ids,axis]=mid+(s[ids,axis]-mid)*.86
                group=[(g,f) for g,f in group if min(s[i,1] for i,t in f)<.14]
            sf.extend(group)
    glb.add("Shoes",surface(s,sw,su,sf,480),rgb(shoe_color),mono_texture(f"clothes/{shoe}/{shoe}_diffuse.png",256,.12))
    # A millimetre of error on the eyelid changes the exposed iris, and on
    # the lip seam opens the mouth. Lock the actual source loops at these
    # landmarks, not a uniformly expensive tessellation of the entire body.
    eye=e[e[:,0]>0].mean(axis=0)
    if hair in ("bob01","short03"):
        # The unstyled bob hangs 8 cm below one iris and covers the opposite
        # one as well. Sweep the free fringe around the temple like tucked
        # hair; the roots, back and silhouette behind the ears stay intact.
        center_z=eye[2]-.079
        x,z=h[:,0].copy(),h[:,2]-center_z
        ease=lambda t:np.clip(t,0,1)**2*(3-2*np.clip(t,0,1))
        loose=ease((eye[1]+.077-h[:,1])/.087)*ease((h[:,2]-eye[2]+.025)/.039)
        angle=loose*(-.58 if hair=="bob01" else -.18)
        h[:,0]=np.cos(angle)*x+np.sin(angle)*z
        h[:,2]=center_z-np.sin(angle)*x+np.cos(angle)*z
        h[:,1]+=loose*(.025 if hair=="bob01" else .019)
    X,Y,Z=abs(body[:,0]),body[:,1]-eye[1],body[:,2]-eye[2]
    lids=((X-eye[0])/.020)**2+(Y/.012)**2<1
    lips=(X/.034)**2+((Y+.067)/.014)**2<1
    landmarks=(lids|lips)&(Z>-.004)
    # Relax the upper lids over the tops of the irises; no changes to the
    # eyeball, eyebrow, nose bridge or inner/outer corners of the eyes.
    fall=np.exp(-((X-eye[0])/.014)**4-(Y/.017)**4)*np.clip((Z+.003)/.011,0,1)
    # The six sculpts are not six copies of the same straight stare. Small,
    # asymmetric changes to the corners of a relaxed mouth also carry the
    # surrounding cheek and its albedo along, without painting an expression.
    squint,corner={
        "supporter":(.0015,.0022),"supporter-02":(.0018,.0010),"supporter-03":(.0007,.0034),
        "supporter-04":(.0012,.0014),"supporter-05":(.0015,.0031),"supporter-06":(.0010,.0020)
    }[slug]
    body[:,1]-=squint*fall*np.clip((Y+.001)/.004,0,1)
    body[:,1]+=corner*np.exp(-((X-.025)/.016)**2-((Y+.065)/.024)**2)*np.clip((Z+.015)/.026,0,1)*(1+.17*np.sign(body[:,0]))
    skin_budget=4400 if summer else (2700 if outfit=="female_casualsuit02" else 3100)
    head=surface(body,human.w,human.uv,bf,skin_budget,landmarks)
    fit_brows(b,head)
    ancestry,gender,age=target.split("-")
    folder=f"skins/{'middleage' if age=='old' else 'young'}_{ancestry}_{gender}"
    mat=source(f"{folder}/{folder.split('/')[-1]}.mhmat").decode()
    file=next(l.split()[1] for l in mat.splitlines() if l.startswith("diffuseTexture "))
    skin,t=skin_tex(folder+"/"+file,head)
    glb.add("Skin",head,skin,t)
    glb.add("Eyes",surface(e,ew,eu,ef,200),rgb("eae5d9"),encoded(resized_image("eyes/materials/brown_eye.png",256)))
    hmat=source(f"hair/{hair}/{hair}.mhmat").decode()
    file=next(l.split()[1] for l in hmat.splitlines() if l.startswith("diffuseTexture "))
    hair_mesh,hair_tex=hair_brow_atlas(surface(h,hw,hu,hf,1000),surface(b,bw,bu,bfaces,160),
                                     "hair/"+hair+"/"+file,f"eyebrows/{brow}/{brow}.png")
    glb.add("Hair",hair_mesh,rgb(hair_col),hair_tex,True)
    glb.save()


if __name__=="__main__":
    OUT.mkdir(exist_ok=True)
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("slugs",nargs="*",help="asset names without extension; default all")
    cli.add_argument("--write-source-lock",action="store_true",help="record fingerprints for a complete build")
    cli.add_argument("--summer",action="store_true",help="Generate the open-terrace shirtless adult variant")
    args=cli.parse_args()
    if args.summer:
        if args.write_source_lock or args.slugs:cli.error("--summer builds the default adult model only")
        OUT=OUT/"summer";OUT.mkdir(exist_ok=True)
        build(VARIANTS[0],True)
        raise SystemExit(0)
    if set(args.slugs)-{v[0] for v in VARIANTS}:cli.error("Unknown variant")
    if args.slugs and args.write_source_lock:cli.error("A complete build is required")
    for v in VARIANTS:
        if not args.slugs or v[0] in args.slugs:build(v)
    if args.write_source_lock:
        LOCK.write_text(json.dumps(USED,sort_keys=True,indent=2)+"\n")
