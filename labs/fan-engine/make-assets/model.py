"""Fit CC0 MakeHuman surfaces, collapse the anatomical skeleton and rebind.

Work in source decimeters until everything is fitted, then normalize the whole
assembly (including joint centers) once in build.py. Matrices here act on
column vectors, OBJ is already Y-up / positive-Z forward.
"""
import collections
import functools
import json
import re
import numpy as np
from sources import source


@functools.cache
def obj(path, github=False):
    p, uv, faces = [], [], []
    group = ""
    for line in source(path, github=github).decode().splitlines():
        if line.startswith("v "):
            p.append([float(c) for c in line.split()[1:4]])
        elif line.startswith("vt "):
            u, v = map(float, line.split()[1:3])
            uv.append([u, 1-v])  # glTF texture origin: top left.
        elif line.startswith("g "):
            group = line[2:].strip()
        elif line.startswith("f "):
            corners = [tuple(int(i)-1 for i in v.split("/")[:2]) for v in line.split()[1:]]
            faces.append((group, corners))
    return np.array(p), np.array(uv), faces


# Exported name, parent, source bone head. Nodes have identity local rotations.
BONES = [("Hips", None, "spine05"), ("Spine", "Hips", "spine03"),
         ("Chest", "Spine", "spine02"), ("Neck", "Chest", "neck01"),
         ("Head", "Neck", "neck03")]
for side, s in (("Left", "L"), ("Right", "R")):
    for name, parent, src in (("UpperArm","Chest","upperarm01"),("LowerArm",side+"UpperArm","lowerarm01"),
                               ("Hand",side+"LowerArm","wrist"),("UpperLeg","Hips","upperleg01"),
                               ("LowerLeg",side+"UpperLeg","lowerleg01"),("Foot",side+"LowerLeg","foot")):
        BONES.append((side+name, parent, src+"."+s))
NAMES = [b[0] for b in BONES]


def compact_bone(name):
    side = "Left" if name.endswith(".L") else "Right"
    stem = name.split(".")[0]
    for prefix, part in (("upperarm","UpperArm"),("lowerarm","LowerArm"),("wrist","Hand"),
                         ("finger","Hand"),("metacarpal","Hand"),("upperleg","UpperLeg"),
                         ("lowerleg","LowerLeg"),("foot","Foot"),("toe","Foot")):
        if stem.startswith(prefix):
            return side+part
    if stem in ("root", "pelvis", "spine05", "spine04"):
        return "Hips"
    if stem == "spine03":
        return "Spine"
    if stem in ("spine01", "spine02", "breast", "clavicle", "shoulder01"):
        return "Chest"
    return "Neck" if stem in ("neck01", "neck02") else "Head"


def unit(a):
    return a / max(1e-12, np.linalg.norm(a))


def rotation(a, b):
    """Shortest-arc rotation taking a into b, retaining source limb roll."""
    a,b = unit(a),unit(b)
    x,y,z = np.cross(a,b)
    k = np.array([[0,-z,y],[z,0,-x],[-y,x,0]])
    return np.eye(3) + k + k@k/(1+np.dot(a,b))


def sparsify(w):
    w = np.maximum(0, w)
    ids = np.argsort(-w, axis=1, kind="stable")[:,:4]
    a = np.take_along_axis(w, ids, axis=1)
    if np.any(a.sum(axis=1) < 1e-8):
        raise ValueError("Unweighted vertex")
    return ids, a/a.sum(axis=1)[:,None]


class Human:
    def __init__(self, targets):
        self.base, self.uv, self.faces = obj("3dobjs/base.obj", True)
        self.p = self.base.copy()
        for key, amount in targets:
            data = source("targets/macrodetails/"+key+".target", github=True).decode()
            delta = np.loadtxt(data.splitlines())
            self.p[delta[:,0].astype(int)] += delta[:,1:4]*amount
        raw = json.loads(source("rigs/default_weights.mhw", github=True))
        assert raw["license"] == "CC0"
        self.w = np.zeros((len(self.p),len(BONES)))
        for name, pairs in raw["weights"].items():
            idx = NAMES.index(compact_bone(name))
            pairs = np.asarray(pairs)
            self.w[pairs[:,0].astype(int),idx] += pairs[:,1]
        self.w /= np.maximum(self.w.sum(axis=1)[:,None], 1e-12)
        skel = json.loads(source("rigs/default.mhskel", github=True))
        def point(bone, end="head"):
            return self.p[skel["joints"][skel["bones"][bone][end]]].mean(axis=0)
        self.old = np.array([point(src) for name,parent,src in BONES])
        self.joints = self.old.copy()
        self.rot = np.repeat(np.eye(3)[None],len(BONES),axis=0)
        for side, s, sign in (("Left", "L", 1),("Right", "R", -1)):
            # A little arm clearance at the hips and a slight forward bend.
            # Fingers remain in the authored, gently curled hand shape.
            chain = (("UpperArm", "LowerArm", [sign*.24,-1,-.04]),
                     ("LowerArm", "Hand", [-sign*.005,-1,.19]),
                     ("UpperLeg", "LowerLeg", [sign*.07,-1,.045]),
                     ("LowerLeg", "Foot", [sign*.045,-1,-.03]))
            for a,b,target in chain:
                i,j = NAMES.index(side+a), NAMES.index(side+b)
                original = self.old[j] - self.old[i]
                parent = NAMES.index(BONES[i][1])
                R = self.rot[parent]
                self.rot[i] = rotation(R@original, target)@R
                self.joints[j] = self.joints[i] + self.rot[i]@original
            i = NAMES.index(side+"Hand")
            forearm = self.rot[NAMES.index(side+"LowerArm")]
            fingers = point("finger3-3."+s,"tail")-self.old[i]
            self.rot[i] = rotation(forearm@fingers,[sign*.008,-1,.17])@forearm
            # Shoe soles stay horizontal even as the legs are narrowed.

    def posed(self, p, w):
        ids, weights = sparsify(w)
        result = np.zeros_like(p)
        for slot in range(4):
            j = ids[:,slot]
            result += weights[:,slot,None]*(np.einsum("nij,nj->ni",self.rot[j],p-self.old[j])+self.joints[j])
        return result

    def fitted(self, folder, name, github=False):
        base = f"{folder}/{name}/{name}"
        _, uv, faces = obj(base+".obj", github)
        lines = source(base+".mhclo", github=github).decode().splitlines()
        scales = np.ones(3)
        indices, blend, offsets, hidden = [], [], [], set()
        section = None
        for line in lines:
            l = line.strip()
            if not l or l.startswith("#"):
                continue
            bits = l.split()
            if bits[0] in ("x_scale","y_scale","z_scale"):
                dim = "xyz".index(l[0])
                i,j = map(int,bits[1:3])
                scales[dim] = abs(self.p[i,dim]-self.p[j,dim])/float(bits[3])
            if l.startswith("verts "):
                section = "binding"
            elif l.startswith("delete_verts"):
                section = "hidden"
            elif not l[0].isdigit():
                # Some upstream files put material/rig metadata after `verts`.
                continue
            elif section == "binding":
                if len(bits)==1:
                    indices.append([int(bits[0])]*3); blend.append([1,0,0]); offsets.append([0,0,0])
                else:
                    indices.append(list(map(int,bits[:3])))
                    blend.append(list(map(float,bits[3:6])))
                    offsets.append(list(map(float,bits[6:9])))
            elif section == "hidden":
                for start,end in re.findall(r"(\d+)(?:\s*-\s*(\d+))?", l):
                    hidden.update(range(int(start),int(end or start)+1))
        ix,b = np.array(indices),np.array(blend)
        p = (self.p[ix]*b[:,:,None]).sum(axis=1) + np.array(offsets)*scales
        w = (self.w[ix]*b[:,:,None]).sum(axis=1)
        if folder in ("eyes","hair","eyebrows"):
            w[:] = 0; w[:,NAMES.index("Head")] = 1
        return self.posed(p,w),w,uv,faces,hidden


def split_components(faces, n):
    parent = list(range(n))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for _,corners in faces:
        i = root(corners[0][0])
        for j,_ in corners[1:]:
            parent[root(j)] = i
    components = collections.defaultdict(list)
    for group,f in faces:
        components[root(f[0][0])].append((group,f))
    return list(components.values())
