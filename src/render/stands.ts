import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StadiumSpec } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import { surveyedRake, surveyedTreads } from '../geometry/terrace-survey';
import { stairMarkCollector, type StairMark } from '../geometry/stair-marks';
import type { Vomitory } from '../geometry/vomitories';

type V2 = [number, number];

// ─── helpers ───────────────────────────────────────────────────────────────

function signedArea(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i];
    const [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

/** Miter offset of a simple polygon by `d` metres outward (clamped miters). */
function dilate(poly: V2[], d: number): V2[] {
  const n = poly.length;
  const ccw = signedArea(poly) > 0;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = poly[(i - 1 + n) % n];
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    const e1 = norm([p1[0] - p0[0], p1[1] - p0[1]]);
    const e2 = norm([p2[0] - p1[0], p2[1] - p1[1]]);
    // outward normals (for CCW in x→z plane the outward normal is (e.z, -e.x))
    const n1: V2 = ccw ? [e1[1], -e1[0]] : [-e1[1], e1[0]];
    const n2: V2 = ccw ? [e2[1], -e2[0]] : [-e2[1], e2[0]];
    let m: V2 = [n1[0] + n2[0], n1[1] + n2[1]];
    const ml = Math.hypot(m[0], m[1]);
    if (ml < 1e-6) m = n1;
    else m = [m[0] / ml, m[1] / ml];
    const cos = Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]);
    out.push([p1[0] + (m[0] * d) / cos, p1[1] + (m[1] * d) / cos]);
  }
  return out;
}

function norm(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

class GeoBuilder {
  pos: number[] = [];
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
    // a-b-c-d counter-clockwise when seen from the side the face points to
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  }
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    return g;
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A tread end guarantees floor under the shoes, but a skew neighbouring row
 * or a block's sloping base can protrude *above* it. Reject intersections
 * with the actual built triangles. Only cells with a proposed body are tested. */
function blockedStandingRoom(marks: StairMark[], builders: GeoBuilder[]) {
  const blocked = new Set<StairMark>();
  const cells = new Map<string, {mark: StairMark; feet: THREE.Box3; body: THREE.Box3}[]>();
  const cell = (v: number) => Math.floor(v / 3);
  const radius = .32;
  for (const mark of marks) {
    const [x,y,z] = mark.position;
    const [fx,fz] = mark.facing;
    // Both soles: .22 either side, heel .12 back and toe .22 forward.
    const cx=x+.05*fx, cz=z+.05*fz;
    const hx=.17*Math.abs(fx)+.22*Math.abs(fz), hz=.17*Math.abs(fz)+.22*Math.abs(fx);
    const feet = new THREE.Box3(V(cx-hx,y+.005,cz-hz), V(cx+hx,y+.3,cz+hz));
    const body = new THREE.Box3(V(x-.28,y+.3,z-.28), V(x+.28,y+1.9,z+.28));
    const key = `${cell(x)},${cell(z)}`;
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key)!.push({mark,feet,body});
  }
  const tri = new THREE.Triangle(), bounds = new THREE.Box3();
  for (const {pos} of builders) for (let i=0;i<pos.length;i+=9) {
    tri.a.fromArray(pos,i); tri.b.fromArray(pos,i+3); tri.c.fromArray(pos,i+6);
    bounds.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
    for (let a=cell(bounds.min.x-radius);a<=cell(bounds.max.x+radius);a++)
      for (let b=cell(bounds.min.z-radius);b<=cell(bounds.max.z+radius);b++)
        for (const {mark,feet,body} of cells.get(`${a},${b}`) ?? []) {
          if (blocked.has(mark)) continue;
          if ((feet.intersectsBox(bounds) && feet.intersectsTriangle(tri)) ||
              (body.intersectsBox(bounds) && body.intersectsTriangle(tri))) blocked.add(mark);
        }
  }
  return blocked;
}

/** Concrete with faint horizontal step lines, so aisles and slabs read as stairs. */
function concreteMaterial(color: string, stepEvery: number): THREE.MeshStandardMaterial {
  // DoubleSide: earcut output winding varies with polygon orientation; three flips
  // normals for back faces, so lighting stays right either way.
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.93, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uStep = { value: stepEvery };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform float uStep;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fy = fract(vWPos.y / uStep);
        float line = smoothstep(0.0, 0.06, fy) * (1.0 - smoothstep(0.88, 1.0, fy));
        diffuseColor.rgb *= mix(0.78, 1.0, line);
        float grain = fract(sin(dot(floor(vWPos.xz * 6.0), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb *= 0.96 + 0.06 * grain;`,
      );
  };
  return m;
}

// ─── terraces ──────────────────────────────────────────────────────────────

/** Convex hull of a block's seat footprints (each seat as its row-depth × seat-width rectangle). */
function seatHull(store: SeatStore, idx: number[]): V2[] {
  const pts: V2[] = [];
  for (const i of idx) {
    const x = store.position[i * 3];
    const z = store.position[i * 3 + 2];
    const fx = store.facing[i * 2];
    const fz = store.facing[i * 2 + 1];
    for (const [f, a] of [[0.45, 0.3], [0.45, -0.3], [-0.4, 0.3], [-0.4, -0.3]]) pts.push([x + fx * f - fz * a, z + fz * f + fx * a]);
  }
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: V2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: V2[] = [];
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Seats of every block in a coarse grid, to find the block across an aisle. */
function seatGrid(store: SeatStore) {
  const cell = 1;
  const grid = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  for (let i = 0; i < store.count; i++) {
    const k = key(store.position[i * 3], store.position[i * 3 + 2]);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(i);
  }
  return {
    near(x: number, z: number, r: number, f: (i: number) => void) {
      for (let gx = Math.floor((x - r) / cell); gx <= Math.floor((x + r) / cell); gx++)
        for (let gz = Math.floor((z - r) / cell); gz <= Math.floor((z + r) / cell); gz++) for (const i of grid.get(`${gx},${gz}`) ?? []) f(i);
    },
  };
}

/** A supporter fence as a plan polyline, with each point's signed distance to it (+ = pitch side). */
function fenceLine(top: [number, number, number][]) {
  const P = top.map(([x, , z]) => [x, z] as V2);
  return (x: number, z: number) => {
    let best: { s: number; d: number; n: V2 } | null = null;
    for (let k = 1; k < P.length; k++) {
      const [ax, az] = P[k - 1];
      const [bx, bz] = P[k];
      const len = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const t = (x - ax) * ux + (z - az) * uz;
      const lo = k === 1 ? -0.8 : 0;
      const hi = k === P.length - 1 ? len + 0.8 : len;
      if (t < lo || t > hi) continue;
      let n: V2 = [-uz, ux];
      if (n[0] * -ax + n[1] * -az < 0) n = [uz, -ux]; // toward the centre spot
      const s = (x - ax) * n[0] + (z - az) * n[1];
      if (!best || Math.abs(s) < Math.abs(best.s)) best = { s, d: Math.abs(s), n };
    }
    return best;
  };
}

export interface TerraceOptions {
  /** Low fences along the front of ground-level blocks: the terrace runs up to them, not past. */
  fences?: { top: [number, number, number][] }[];
  /** Vomitories: rows under a portal's landing stop at the seats, not across the tunnel mouth. */
  vomitories?: Vomitory[];
  /** Optional caller-owned output: standing sites on the internal Gate 4/5 stairs. */
  stairMarks?: StairMark[];
}

export function buildTerraces(store: SeatStore, opts: TerraceOptions = {}): THREE.Group {
  const group = new THREE.Group();
  group.name = 'terraces';
  const slabs = new GeoBuilder();
  const treads = new GeoBuilder();
  const walls = new GeoBuilder();
  const glass = new GeoBuilder();
  const rails: THREE.BufferGeometry[] = [];
  const fences = (opts.fences ?? []).map((f) => fenceLine(f.top));
  const grid = seatGrid(store);
  const marks = opts.stairMarks && stairMarkCollector(store, opts.vomitories ?? [], grid.near);

  // Aisles: a row's tread runs on past its end seat, half way to the same row of the block across
  // the aisle (or across a vomitory's covered stair), so aisles are steps rather than a smooth ramp.
  // Gaps wider than a vomitory (corners, gantries) keep the short lip.
  const aisleMids = new Map<string, { x: number; z: number; y: number; fx: number; fz: number }>();
  const reach = (seat: V2, out: V2, y: number) => {
    let best = Infinity;
    let bi = -1;
    let from = -1;
    grid.near(seat[0] + out[0] * 3.75, seat[1] + out[1] * 3.75, 4.2, (i) => {
      if (Math.abs(store.position[i * 3 + 1] - y) > 0.12) return;
      const vx = store.position[i * 3] - seat[0];
      const vz = store.position[i * 3 + 2] - seat[1];
      if (marks && vx === 0 && vz === 0 && store.position[i*3+1] === y) from = i;
      const t = vx * out[0] + vz * out[1];
      if (t < 0.3 || t > 7.5 || t >= best) return;
      if (Math.abs(vx * out[1] - vz * out[0]) > 0.9) return;
      best = t;
      bi = i;
    });
    if (bi < 0) return 0.32;
    if (best > 3.4) {
      // across a vomitory: only above its landing (the portal head), where the stair covers it
      const mx = seat[0] + out[0] * best * 0.5;
      const mz = seat[1] + out[1] * best * 0.5;
      for (const v of opts.vomitories ?? []) {
        const [fx, fz] = v.facing;
        const ox = mx - v.mouth[0];
        const oz = mz - v.mouth[2];
        const back = -(ox * fx + oz * fz);
        const L = Math.hypot(v.mouth[0] - v.back[0], v.mouth[2] - v.back[2]);
        if (Math.abs(ox * fz - oz * fx) < v.width / 2 + 0.5 && back > -0.6 && back < L + 0.6 && y < v.floorY + 3.05) return 0.32;
      }
    }
    if (best <= 3.4) {
      // an aisle: remember its centre on this row for the handrail
      const mx = seat[0] + out[0] * best * 0.5;
      const mz = seat[1] + out[1] * best * 0.5;
      const k = `${Math.round(mx * 4)},${Math.round(mz * 4)},${Math.round(y * 10)}`;
      if (!aisleMids.has(k)) aisleMids.set(k, { x: mx, z: mz, y, fx: store.facing[bi * 2], fz: store.facing[bi * 2 + 1] });
    }
    const extension = Math.max(0.32, best / 2);
    marks?.end(from, bi, out, extension);
    return extension;
  };

  const bySection = new Map<number, number[]>();
  for (let i = 0; i < store.count; i++) {
    const s = store.section[i];
    if (!bySection.has(s)) bySection.set(s, []);
    bySection.get(s)!.push(i);
  }

  for (const [si, idx] of bySection) {
    const sec = store.sections[si];
    if (idx.length < 2) continue;
    // Some blocks have no outline in the seat map (214–216, 201, 217, 233): wrap their seats instead.
    const outline: V2[] = sec.polygon.length >= 3 ? (sec.polygon as V2[]) : seatHull(store, idx);
    // Mean sightline identifies the edge facing the pitch for balustrades.
    let fx = 0;
    let fz = 0;
    for (const i of idx) {
      fx += store.facing[i * 2];
      fz += store.facing[i * 2 + 1];
    }
    const [bx, bz] = norm([-fx, -fz]);
    const ymin = Math.min(...idx.map(i=>store.position[i*3+1]));
    const ground = ymin < 2.4;
    const rake = surveyedRake(store, idx);
    // a ground-level block's front is a flat walkway one riser below its first row, not a ramp
    const hAt = ground ? (x: number, z: number) => Math.max(rake(x, z), ymin - 0.6) : rake;

    let poly = dilate(outline, 0.65);
    if (ground && fences.length) {
      // the walkway in front of the first row ends at the low fence (banners hang on its far side)
      let gap = Infinity;
      for (const i of idx) for (const f of fences) {
        const h = f(store.position[i * 3], store.position[i * 3 + 2]);
        if (h && h.d < 4) gap = Math.min(gap, -h.s);
      }
      if (gap < 4)
        poly = poly.map(([x, z]) => {
          for (const f of fences) {
            const h = f(x, z);
            if (h && h.s > -(gap + 1.0)) return [x - h.n[0] * (h.s + 0.06), z - h.n[1] * (h.s + 0.06)] as V2;
          }
          return [x, z] as V2;
        });
    }
    const ccw = signedArea(poly) > 0;
    const shapePts = poly.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
    const top = poly.map(([x, z]) => V(x, hAt(x, z), z));
    for (const [a, b, c] of tris) {
      // face up: in x→z plane, CCW seen from +Y means (a,c,b) when polygon is CCW in (x,z)
      if (ccw) slabs.tri(top[a], top[c], top[b]);
      else slabs.tri(top[a], top[b], top[c]);
    }
    // skirts: elevated decks get a fascia + soffit, ground-level blocks go to the floor
    const elevated = ymin > 6;
    const bottomOf = (v: THREE.Vector3) => (elevated ? v.y - 2.6 : 0);
    for (let i = 0; i < top.length; i++) {
      const a = top[i];
      const b = top[(i + 1) % top.length];
      const a0 = V(a.x, bottomOf(a), a.z);
      const b0 = V(b.x, bottomOf(b), b.z);
      if (ccw) walls.quad(a0, b0, b, a);
      else walls.quad(b0, a0, a, b);
    }
    if (elevated) {
      const bot = top.map((v) => V(v.x, v.y - 2.6, v.z));
      for (const [a, b, c] of tris) {
        if (ccw) slabs.tri(bot[a], bot[b], bot[c]);
        else slabs.tri(bot[a], bot[c], bot[b]);
      }
    }

    // Front edges. An elevated deck has a glass balustrade. A block that starts a few metres up
    // (the lower tier behind a low front section) has a solid concrete parapet where its front
    // drops to the ground (banners hang on it), and glass where it only overlooks the gangway
    // behind a lower block.
    if (ymin > 2.4) {
      const pccw = signedArea(poly) > 0;
      for (let i = 0; i < poly.length; i++) {
        const [x1, z1] = poly[i];
        const [x2, z2] = poly[(i + 1) % poly.length];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 0.05) continue;
        const e = norm([x2 - x1, z2 - z1]);
        const nOut: V2 = pccw ? [e[1], -e[0]] : [-e[1], e[0]];
        if (nOut[0] * -bx + nOut[1] * -bz < 0.75) continue; // not a front edge
        // classify the edge in short pieces: one edge can run on from behind a low block into the open
        const n = Math.max(1, Math.ceil(len / 0.6));
        for (let k = 0; k < n; k++) {
          const pa: V2 = [x1 + ((x2 - x1) * k) / n, z1 + ((z2 - z1) * k) / n];
          const pb: V2 = [x1 + ((x2 - x1) * (k + 1)) / n, z1 + ((z2 - z1) * (k + 1)) / n];
          const cx = (pa[0] + pb[0]) / 2;
          const cz = (pa[1] + pb[1]) / 2;
          let exposed = !elevated;
          if (exposed)
            // anything lower within a few metres in front of this piece? then it overlooks a gangway
            grid.near(cx + nOut[0] * 2.8, cz + nOut[1] * 2.8, 3.2, (j) => {
              if (!exposed || store.position[j * 3 + 1] > ymin - 0.4) return;
              const vx = store.position[j * 3] - cx;
              const vz = store.position[j * 3 + 2] - cz;
              const ahead = vx * nOut[0] + vz * nOut[1];
              if (ahead > 0 && ahead < 5.5 && Math.abs(vx * e[0] + vz * e[1]) < 1.6) exposed = false;
            });
          if (exposed) {
            // parapet: outer face flush with the wall below, chest high above the front gangway
            const t = 0.22;
            const lo = (p: V2, d: number) => V(p[0] - nOut[0] * d, hAt(p[0], p[1]), p[1] - nOut[1] * d);
            const hi = (p: V2, d: number) => V(p[0] - nOut[0] * d, hAt(p[0], p[1]) + 1.1, p[1] - nOut[1] * d);
            walls.quad(lo(pa, 0), lo(pb, 0), hi(pb, 0), hi(pa, 0)); // outer face (the wall below continues it)
            walls.quad(lo(pb, t), lo(pa, t), hi(pa, t), hi(pb, t)); // inner face
            walls.quad(hi(pa, 0), hi(pb, 0), hi(pb, t), hi(pa, t)); // coping
            continue;
          }
          // glass sits on the seat outline, a little behind the slab edge
          const g1: V2 = [pa[0] - nOut[0] * 0.65, pa[1] - nOut[1] * 0.65];
          const g2: V2 = [pb[0] - nOut[0] * 0.65, pb[1] - nOut[1] * 0.65];
          const h1 = hAt(g1[0], g1[1]) + 0.16;
          const h2 = hAt(g2[0], g2[1]) + 0.16;
          glass.quad(V(g1[0], h1, g1[1]), V(g2[0], h2, g2[1]), V(g2[0], h2 + 1.05, g2[1]), V(g1[0], h1 + 1.05, g1[1]));
        }
      }
    }

    for (const {a,b,frontA,frontB,y} of surveyedTreads(store,idx,reach)) {
      const A = (f: number,h: number) => V(a[0]+frontA[0]*f,h,a[1]+frontA[1]*f);
      const B = (f: number,h: number) => V(b[0]+frontB[0]*f,h,b[1]+frontB[1]*f);
      treads.quad(A(-.38,y),B(-.38,y),B(.42,y),A(.42,y));
      treads.quad(B(.42,y-.55),A(.42,y-.55),A(.42,y),B(.42,y));
    }
  }

  // Aisle handrails: a galvanised tube down the middle of each stair, posts every few rows.
  const mids = [...aisleMids.values()].sort((p, q) => p.y - q.y);
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    marks?.rail([a.x,a.y,a.z], [b.x,b.y,b.z]);
    const d = b.clone().sub(a);
    const g = new THREE.CylinderGeometry(r, r, d.length(), 6, 1, true);
    g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()), V(1, 1, 1)));
    rails.push(g);
  };
  const H = 0.95;
  for (const p of mids) {
    // the same aisle on the row behind: a step up, a row back, not off to the side
    let q: (typeof mids)[number] | null = null;
    let qd = Infinity;
    for (const c of mids) {
      const dy = c.y - p.y;
      if (dy < 0.2 || dy > 0.95) continue;
      const vx = c.x - p.x;
      const vz = c.z - p.z;
      const back = -(vx * p.fx + vz * p.fz);
      const side = Math.abs(vx * p.fz - vz * p.fx);
      if (back < 0.4 || back > 1.6 || side > 0.6) continue;
      const d = Math.hypot(vx, vz);
      if (d < qd) {
        qd = d;
        q = c;
      }
    }
    if (!q) continue;
    tube(V(p.x, p.y + H, p.z), V(q.x, q.y + H, q.z), 0.024);
    // a post on every third row
    if (Math.round(p.y / 0.45) % 3 === 0) tube(V(p.x, p.y, p.z), V(p.x, p.y + H, p.z), 0.022);
  }

  const slabMesh = new THREE.Mesh(slabs.build(), concreteMaterial('#a9a6a0', 0.43));
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  const treadMesh = new THREE.Mesh(treads.build(), concreteMaterial('#b4b0a9', 1000));
  treadMesh.receiveShadow = true;
  treadMesh.castShadow = true;
  const wallMesh = new THREE.Mesh(walls.build(), concreteMaterial('#b3afa8', 1000));
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  const glassMesh = new THREE.Mesh(
    glass.build(),
    new THREE.MeshPhysicalMaterial({ color: '#cfe3ea', transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false }),
  );
  group.add(slabMesh, treadMesh, wallMesh, glassMesh);
  if (rails.length) {
    const railMesh = new THREE.Mesh(mergeGeometries(rails)!, new THREE.MeshStandardMaterial({ color: '#a7acaf', roughness: 0.4, metalness: 0.65 }));
    railMesh.castShadow = true;
    railMesh.userData.cameraSolid = false;
    group.add(railMesh);
  }
  if (marks && opts.stairMarks) marks.finish(opts.stairMarks, blockedStandingRoom(marks.candidates, [slabs,treads,walls,glass]));
  return group;
}

// ─── seats ─────────────────────────────────────────────────────────────────

/** Tip-up stadium seat (folded, as on a non-match day). Local +Z faces the pitch. */
function seatGeometry(spec: StadiumSpec): THREE.BufferGeometry {
  const { width: w, backHeight: bh } = spec.seating.seatSize;
  const parts: THREE.BufferGeometry[] = [];
  const colorize = (g: THREE.BufferGeometry, c: number) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(c), 3));
    return g;
  };
  // backrest: slightly curved via 3 segments, tilted back
  const back = new THREE.BoxGeometry(w, bh, 0.045, 3, 2, 1);
  const bp = back.getAttribute('position');
  for (let i = 0; i < bp.count; i++) {
    const x = bp.getX(i);
    bp.setZ(i, bp.getZ(i) - (x * x) * 0.35);
  }
  back.rotateX(-0.17);
  back.translate(0, 0.25 + bh / 2 + 0.06, -0.31);
  parts.push(colorize(back, 1));
  // folded seat pan
  const pan = new THREE.BoxGeometry(w * 0.94, 0.34, 0.05);
  pan.rotateX(0.12);
  pan.translate(0, 0.46, -0.22);
  parts.push(colorize(pan, 0.92));
  // pedestal / bracket (dark)
  const leg = new THREE.BoxGeometry(0.06, 0.42, 0.08);
  leg.translate(0, 0.21, -0.27);
  parts.push(colorize(leg, 0.12));
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

export interface SeatLayer {
  mesh: THREE.InstancedMesh;
  /** Undrawn copy with every seat in place, for picking a seat or the fan on it. */
  pick: THREE.InstancedMesh;
  setColor(i: number, c: THREE.Color): void;
  commit(): void;
  /** Leave seats out of the picture: a folded seat behind a standing fan reads as clutter. */
  setHidden(hide: (i: number) => boolean): void;
}

export function buildSeats(spec: StadiumSpec, store: SeatStore): SeatLayer {
  const geo = seatGeometry(spec);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.0 });
  const mesh = new THREE.InstancedMesh(geo, mat, store.count);
  mesh.name = 'seats';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  for (let i = 0; i < store.count; i++) {
    const fx = store.facing[i * 2];
    const fz = store.facing[i * 2 + 1];
    q.setFromAxisAngle(up, Math.atan2(fx, fz));
    p.set(store.position[i * 3], store.position[i * 3 + 1], store.position[i * 3 + 2]);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  // Every seat, always, for clicking: a hidden seat (behind a standing fan) still picks its fan.
  // Never drawn; raycasting doesn't look at `visible`.
  const pick = new THREE.InstancedMesh(geo, mat, store.count);
  pick.name = 'seat-picking';
  pick.visible = false;
  pick.instanceMatrix.array.set(mesh.instanceMatrix.array);
  pick.computeBoundingSphere();
  const full = Float32Array.from(mesh.instanceMatrix.array);
  const hidden = new Uint8Array(store.count);
  return {
    mesh,
    pick,
    setColor: (i, c) => mesh.setColorAt(i, c),
    commit: () => {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    setHidden(hide) {
      const a = mesh.instanceMatrix.array as Float32Array;
      let changed = false;
      for (let i = 0; i < store.count; i++) {
        const h = hide(i) ? 1 : 0;
        if (h === hidden[i]) continue;
        hidden[i] = h;
        changed = true;
        if (h) a.fill(0, i * 16, i * 16 + 16);
        else a.set(full.subarray(i * 16, i * 16 + 16), i * 16);
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
