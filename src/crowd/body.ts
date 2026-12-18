/**
 * The fan body: one merged geometry, rigid-skinned to a tiny skeleton the crowd shader poses per
 * instance. Every vertex carries
 *   aBone  which joint chain moves it (BONE.*)
 *   aPart  what it is made of, so the shader can colour it (PART.*)
 *   aVar   which variant it belongs to (VAR.*): optional pieces are collapsed when a fan lacks them
 *   aArmT  position along the arm, 0 shoulder → 1 elbow → 2 wrist (sleeve length test)
 * Rest pose: standing, feet at y = 0, facing +z, 1.75 m tall; the person's left is +x.
 *
 * To use a different body (a sculpted or scanned mesh), build a geometry with the same four
 * attributes and the same joint positions; nothing else in the crowd system changes.
 */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const BONE = { body: 0, head: 1, lUpper: 2, lFore: 3, rUpper: 4, rFore: 5, lThigh: 6, lShin: 7, rThigh: 8, rShin: 9 } as const;
export const PART = { skin: 0, shirt: 1, arm: 2, pants: 3, shoes: 4, hair: 5, hat: 6, pole: 7, flag: 8, card: 9, scarf: 10, face: 11 } as const;
export const VAR = { always: 0, hairShort: 1, hairLong: 2, hat: 3, flag: 10, card: 11, scarf: 12 } as const;

/** Joint positions in the rest pose (metres). The shader has the same numbers (crowd/shader.ts). */
export const JOINT = {
  hip: [0.095, 0.92, 0],
  knee: [0.1, 0.5, 0.015],
  ankle: [0.1, 0.08, 0],
  shoulder: [0.205, 1.42, 0],
  elbow: [0.235, 1.14, 0],
  wrist: [0.255, 0.9, 0.02],
  head: [0, 1.62, 0.005],
  torsoTop: 1.5,
  torsoBottom: 0.86,
} as const;

type V3 = readonly [number, number, number];

function tag(g: THREE.BufferGeometry, bone: number, part: number, variant = 0, armT?: (p: THREE.Vector3) => number): THREE.BufferGeometry {
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  const p = new THREE.Vector3();
  const pos = g.getAttribute('position');
  const at = new Float32Array(n);
  if (armT) for (let i = 0; i < n; i++) at[i] = armT(p.fromBufferAttribute(pos, i));
  g.setAttribute('aBone', new THREE.Float32BufferAttribute(new Float32Array(n).fill(bone), 1));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
  g.setAttribute('aVar', new THREE.Float32BufferAttribute(new Float32Array(n).fill(variant), 1));
  g.setAttribute('aArmT', new THREE.Float32BufferAttribute(at, 1));
  // shirt print coordinates: cylindrical around the torso, front centre at u = 0.5
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    uv[i * 2] = 0.5 + Math.atan2(p.x, p.z) / (2 * Math.PI);
    uv[i * 2 + 1] = (p.y - JOINT.torsoBottom) / (JOINT.torsoTop - JOINT.torsoBottom);
  }
  // The buffer is triangle soup here. At the rear seam interpolate e.g.
  // .94 → 1.02, not .94 → .02 across the chest print. The shader wraps u.
  if (part === PART.shirt) for (let i = 0; i < uv.length; i += 6) {
    const a = uv[i], b = uv[i + 2], c = uv[i + 4];
    if (Math.max(a, b, c) - Math.min(a, b, c) > .5)
      for (let k = i; k < i + 6; k += 2) if (uv[k] < .5) uv[k] += 1;
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Duplicate triangles with reversed winding and inverted normals so a thin open shell
 * (long hair) stays visible from both sides while the solid body uses FrontSide culling. */
function doubleSided(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const front = g.index ? g.toNonIndexed() : g;
  const back = front.clone();
  const pos = back.getAttribute('position');
  const nrm = back.getAttribute('normal');
  const uv = back.getAttribute('uv');
  for (let i = 0; i < pos.count; i += 3) {
    for (const attr of [pos, nrm, uv]) {
      if (!attr) continue;
      for (let k = 0; k < attr.itemSize; k++) {
        const a = attr.array[(i + 1) * attr.itemSize + k];
        attr.array[(i + 1) * attr.itemSize + k] = attr.array[(i + 2) * attr.itemSize + k];
        attr.array[(i + 2) * attr.itemSize + k] = a;
      }
    }
  }
  if (nrm) for (let i = 0; i < nrm.array.length; i++) nrm.array[i] = -nrm.array[i];
  const merged = mergeGeometries([front, back])!;
  back.dispose();
  return merged;
}

/** Tapered tube from a to b (radii ra → rb), with a cap at each end. */
function limb(a: V3, b: V3, ra: number, rb: number, seg: number, caps = true): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const g = new THREE.CylinderGeometry(rb, ra, len, seg, caps ? 2 : 1, !caps);
  const pieces = [g.toNonIndexed()];
  if (caps) {
    const cap1 = new THREE.SphereGeometry(ra, seg, 3);
    cap1.translate(0, -len / 2, 0);
    const cap2 = new THREE.SphereGeometry(rb, seg, 3);
    cap2.translate(0, len / 2, 0);
    pieces.push(cap1.toNonIndexed(), cap2.toNonIndexed());
  }
  const m = mergeGeometries(pieces)!;
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  m.applyQuaternion(q);
  m.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return m;
}

/** Torso: a lathe of the body's silhouette, squashed front-to-back. */
function torso(seg: number, low = false): THREE.BufferGeometry {
  const full: [number, number][] = [
    [0.0, 0.84],
    [0.165, 0.86],
    [0.17, 0.95],
    [0.155, 1.08],
    [0.165, 1.22],
    [0.185, 1.33],
    [0.2, 1.4],
    [0.17, 1.46],
    [0.09, 1.5],
    [0.0, 1.505],
  ];
  const prof = low ? [full[0], full[2], full[3], full[6], full[8], full[9]] : full;
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  g.scale(1, 1, 0.62);
  return g;
}

/**
 * The body, without props. detail 1: close-up quality (~1.5k vertices indexed). detail 0: the
 * distant fan (~150 vertices): same joints, attributes and colours, far fewer facets.
 */
export function buildFanGeometry(detail: 0 | 1 = 1): THREE.BufferGeometry {
  const s = detail ? 8 : 4; // radial segments
  const caps = detail === 1;
  const parts: THREE.BufferGeometry[] = [];
  const [hx, hy] = JOINT.hip;
  const [kx, ky, kz] = JOINT.knee;
  const [ax, ay] = JOINT.ankle;
  const [sx, sy] = JOINT.shoulder;
  const [ex, ey] = JOINT.elbow;
  const [wx, wy, wz] = JOINT.wrist;
  const H = JOINT.head;

  parts.push(tag(torso(detail ? 12 : 6, !detail), BONE.body, PART.shirt));
  // neck
  parts.push(tag(limb([0, 1.47, 0], [0, 1.56, 0.005], 0.052, 0.048, s, false), BONE.head, PART.skin));
  // head (face drawn by the shader)
  const head = new THREE.SphereGeometry(0.1, detail ? 12 : 6, detail ? 9 : 4);
  head.scale(0.92, 1.12, 1.0);
  head.translate(H[0], H[1], H[2]);
  parts.push(tag(head, BONE.head, PART.face));
  // ears
  if (detail)
    for (const side of [-1, 1]) {
      const ear = new THREE.SphereGeometry(0.022, 5, 4);
      ear.scale(0.5, 1, 0.8);
      ear.translate(side * 0.09, H[1] + 0.005, H[2] - 0.005);
      parts.push(tag(ear, BONE.head, PART.skin));
    }
  // hair: a cap over the top and back of the head; long hair drops behind to the shoulders
  const cap = new THREE.SphereGeometry(0.106, detail ? 12 : 6, detail ? 6 : 3, 0, Math.PI * 2, 0, Math.PI * 0.55);
  cap.scale(0.95, 1.08, 1.04);
  cap.rotateX(-0.35);
  cap.translate(H[0], H[1] + 0.012, H[2] - 0.012);
  parts.push(tag(cap, BONE.head, PART.hair, VAR.hairShort));
  const long = new THREE.CylinderGeometry(0.1, 0.12, 0.26, detail ? 10 : 3, 1, true, Math.PI * 0.6, Math.PI * 0.8);
  long.translate(H[0], H[1] - 0.09, H[2] - 0.015);
  const longCap = cap.clone();
  parts.push(tag(mergeGeometries([doubleSided(long), longCap.toNonIndexed()])!, BONE.head, PART.hair, VAR.hairLong));
  // beanie
  const hat = new THREE.SphereGeometry(0.113, detail ? 12 : 6, detail ? 6 : 3, 0, Math.PI * 2, 0, Math.PI * 0.52);
  hat.scale(0.96, 1.15, 1.04);
  hat.translate(H[0], H[1] + 0.02, H[2] - 0.005);
  // Keep the sphere's hem-to-crown UVs for the knit and front embroidery.
  const knit = hat.toNonIndexed(), knitUV = knit.getAttribute('uv');
  parts.push(tag(knit, BONE.head, PART.hat, VAR.hat).setAttribute('uv',knitUV));

  // arms: upper arm and forearm are separate bones; hand rides on the forearm
  for (const [side, up, fore] of [
    [1, BONE.lUpper, BONE.lFore],
    [-1, BONE.rUpper, BONE.rFore],
  ] as const) {
    const sh: V3 = [side * sx, sy, 0];
    const el: V3 = [side * ex, ey, 0];
    const wr: V3 = [side * wx, wy, wz];
    const armT = (a: V3, b: V3, t0: number) => (p: THREE.Vector3) => {
      const A = new THREE.Vector3(...a);
      const d = new THREE.Vector3(...b).sub(A);
      return t0 + THREE.MathUtils.clamp(p.clone().sub(A).dot(d) / d.lengthSq(), 0, 1);
    };
    parts.push(tag(limb(sh, el, 0.052, 0.042, s, caps), up, PART.arm, 0, armT(sh, el, 0)));
    parts.push(tag(limb(el, wr, 0.04, 0.032, s, caps), fore, PART.arm, 0, armT(el, wr, 1)));
    const hand = new THREE.SphereGeometry(0.045, s, detail ? 4 : 2);
    hand.scale(0.62, 1.15, 0.42);
    hand.translate(side * (wx + 0.004), wy - 0.06, wz + 0.005);
    parts.push(tag(hand, fore, PART.skin));
  }
  // legs
  for (const [side, th, sh] of [
    [1, BONE.lThigh, BONE.lShin],
    [-1, BONE.rThigh, BONE.rShin],
  ] as const) {
    parts.push(tag(limb([side * hx, hy, 0], [side * kx, ky, kz], 0.082, 0.058, s, caps), th, PART.pants));
    parts.push(tag(limb([side * kx, ky, kz], [side * ax, ay + 0.02, 0], 0.056, 0.042, s, caps), sh, PART.pants));
    const shoe = new THREE.BoxGeometry(0.1, 0.075, 0.27, 1, 1, detail ? 2 : 1);
    shoe.translate(side * ax, 0.037, 0.05);
    parts.push(tag(shoe, sh, PART.shoes));
  }

  return finish(parts);
}

/** Sub-12-pixel spectators in wide views: keep the actual shirt UV, headwear,
 * two separately bending arms/legs and shoes. No camera-facing billboards. */
export function buildHorizonFan():THREE.BufferGeometry {
  const parts:THREE.BufferGeometry[]=[];
  const trunk=new THREE.LatheGeometry([[.16,.85],[.16,1.08],[.20,1.39],[.065,1.51]]
    .map(([r,y])=>new THREE.Vector2(r,y)),5);
  parts.push(tag(trunk.scale(1,1,.65),BONE.body,PART.shirt));
  const dome=(radius:number,y:number,part:number,variant=0,arc=Math.PI)=>{
    const g=new THREE.SphereGeometry(radius,5,arc===Math.PI?3:2,0,Math.PI*2,0,arc);
    g.scale(.94,1.13,1);g.translate(0,y,.005);
    const soup=g.toNonIndexed(),uv=soup.getAttribute('uv');
    const piece=tag(soup,BONE.head,part,variant);if(part===PART.hat)piece.setAttribute('uv',uv);
    parts.push(piece);
  };
  dome(.112,1.612,PART.face);
  dome(.117,1.62,PART.hair,VAR.hairShort,Math.PI*.56);
  dome(.123,1.632,PART.hat,VAR.hat,Math.PI*.52);
  const hair=new THREE.CylinderGeometry(.104,.12,.23,4,1,true,Math.PI*.55,Math.PI*.90);
  parts.push(tag(doubleSided(hair.translate(0,1.54,-.015)),BONE.head,PART.hair,VAR.hairLong));
  for(const s of [-1,1]){
    const point=(v:V3):V3=>[s*v[0],v[1],v[2]];
    const arm=s===1?BONE.lUpper:BONE.rUpper,leg=s===1?BONE.lThigh:BONE.rThigh;
    const armT=(p:THREE.Vector3)=>THREE.MathUtils.clamp((JOINT.shoulder[1]-p.y)/.28,0,2);
    parts.push(tag(limb(point(JOINT.shoulder),point(JOINT.elbow),.058,.047,3,false),arm,PART.arm,0,armT),
      tag(limb(point(JOINT.elbow),point([.257,.80,.028]),.048,.035,3,false),arm+1,PART.arm,0,armT),
      tag(limb(point(JOINT.hip),point(JOINT.knee),.085,.06,3,false),leg,PART.pants),
      tag(limb(point(JOINT.knee),point(JOINT.ankle),.06,.044,3,false),leg+1,PART.pants),
      tag(new THREE.BoxGeometry(.106,.09,.24).translate(s*.10,.045,.045),leg+1,PART.shoes));
  }
  return finish(parts);
}

/** Separate head-bound batch: the downturned brim remains a real silhouette
 * even in the horizon LOD, without extra vertices on non-participating fans. */
export function buildBucketHat(): THREE.BufferGeometry {
  const rings = [[.155,1.644],[.154,1.649],[.115,1.680],[.108,1.683],[.094,1.759],[.087,1.765],[0,1.766]];
  const shell = new THREE.LatheGeometry(rings.map(([r,y])=>new THREE.Vector2(r,y)),14);
  shell.scale(.97,1,1.05).translate(0,0,.005);
  return finish([tag(shell,BONE.head,PART.hat)]);
}

/** Merge, weld shared vertices (one vertex-shader run each), and size for posed extents. */
function finish(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeVertices(mergeGeometries(parts)!, 1e-5); // smooth normals come from the primitives
  g.computeBoundingSphere();
  // the posed body (arms up, flags) reaches well beyond the rest pose
  g.boundingSphere!.radius = 2.6;
  return g;
}

/** A two-stick print in grip coordinates. Pole y is the distance along the
 * support from the palm; cloth UVs run from the right hand to the left hand.
 * The shader places the complete assembly after both arms have been posed. */
export function buildDoublePoleFlag(): THREE.BufferGeometry {
  const cloth = new THREE.PlaneGeometry(1,1,12,8).toNonIndexed();
  const uv = cloth.getAttribute('uv');
  const parts = [tag(cloth,BONE.body,PART.flag,VAR.flag).setAttribute('uv',uv)];
  for (const side of [-1,1]) {
    const pole = new THREE.CylinderGeometry(.009,.012,1.1,6).translate(0,.45,0);
    parts.push(tag(pole,BONE.body,PART.pole,VAR.flag,()=>side));
  }
  return finish(parts);
}

export type PropGeometryKind = 'flag' | 'terraceFlag' | 'card' | 'scarf';

/** Hand flag cloth, m (across from the stick × along it). */
export const FLAG_W = 0.75;
export const FLAG_H = 0.5;
export const FLAG_POLE = 0.9;
/** Larger single-supporter cloth, sized against the five front sheets, not a screen-facing sprite.
 * The fly droops and gathers in the shader, so its projected width is less than the cut width. */
export const TERRACE_FLAG = { width: 2.0, height: 1.65, pole: 2.20 } as const;
// In bind pose the pole continues the right forearm through the hand. The folded panel uses
// this same axis: even its edge vertices must stay on the shaft when the arm swings.
export const FLAG_POLE_DIR = new THREE.Vector3(
  JOINT.elbow[0] - JOINT.wrist[0], JOINT.wrist[1] - JOINT.elbow[1], JOINT.wrist[2] - JOINT.elbow[2]
).normalize();

/** Held items, drawn as separate instanced meshes for only the fans who hold them. */
export function buildPropGeometry(kind: PropGeometryKind, print?:{width:number;height:number;pole:number;hoist?:'left'|'right'}): THREE.BufferGeometry {
  if(kind==='card'){
    const card=new THREE.BoxGeometry(.49,.44,.006,4,1,1);
    card.rotateX(-.35);card.translate(0,2.04,.12);
    return finish([tag(card,BONE.body,PART.card,VAR.card)]);
  }
  if(kind==='scarf'){
    const scarf=new THREE.BoxGeometry(1.25,.2,.01,10,1,1);
    scarf.translate(0,2.02,.06);
    return finish([tag(scarf,BONE.body,PART.scarf,VAR.scarf,p=>p.x/1.25+.5)]);
  }
  const parts: THREE.BufferGeometry[] = [];
  const [wx, wy, wz] = JOINT.wrist;
  // flag: a hand flag on a short stick held at its end in the right hand, along the forearm (down in
  // the rest pose, up when raised). FLAG_W × FLAG_H and the stick length are measured from the 2025
  // tifo footage (about 0.75 × 0.5 m against the figure's known width).
  const handPt = new THREE.Vector3(-wx, wy - 0.06, wz + 0.005);
  const foreDir = FLAG_POLE_DIR;
  const terrace = kind === 'terraceFlag';
  const size = terrace ? TERRACE_FLAG : print;
  const poleLen = size?.pole ?? FLAG_POLE;
  const w=size?.width??FLAG_W,h=size?.height??FLAG_H;
  const poleA = handPt.clone().addScaledVector(foreDir, -0.06);
  const poleB = handPt.clone().addScaledVector(foreDir, poleLen);
  parts.push(tag(limb(poleA.toArray() as unknown as V3, poleB.toArray() as unknown as V3, 0.011, 0.009, 5, false), BONE.rFore, PART.pole, VAR.flag));
  // cloth: FLAG_W out from the pole (toward the person's right, -x) by FLAG_H along it, at the pole's top
  const cloth = new THREE.PlaneGeometry(w,h,terrace?12:print?24:8,terrace?6:print?10:3);
  // Place the documented pole edge against the shaft without mirroring the print.
  cloth.translate(print?.hoist==='left'?w/2:-w/2,0,0);
  // orient: the plane's +y runs along the pole; it flies out toward the person's right (-x)
  const basisY = foreDir.clone();
  const right = new THREE.Vector3(-1, 0, 0).addScaledVector(basisY, basisY.x).normalize();
  const bx = right.clone().negate(); // local -x (where the cloth is) maps to "right"
  cloth.applyMatrix4(new THREE.Matrix4().makeBasis(bx, basisY, new THREE.Vector3().crossVectors(bx, basisY).normalize()));
  cloth.translate(...poleB.clone().addScaledVector(foreDir, -h / 2 - 0.02).toArray());
  // cloth vertices remember their distance from the pole in aArmT (for the wave)
  // tag normally generates cylindrical torso UVs. The printed face needs
  // rectangular cloth coordinates, top up when the supporter raises the pole.
  const flat=cloth.toNonIndexed(), faceUV=flat.getAttribute('uv');
  const clothT = tag(flat, BONE.rFore, PART.flag, VAR.flag);
  clothT.setAttribute('uv',faceUV); // cloth coordinates: the print, or a tifo's checkered flag
  {
    const pos = clothT.getAttribute('position');
    const t = clothT.getAttribute('aArmT') as THREE.BufferAttribute;
    const p = new THREE.Vector3();
    const line = new THREE.Line3(poleA, poleB);
    const c = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      line.closestPointToPoint(p, false, c);
      t.setX(i, p.distanceTo(c));
    }
  }
  parts.push(clothT);
  return finish(parts);
}
