import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StadiumSpec } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import { surveyedRake, surveyedTreads } from '../geometry/terrace-survey';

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

export function buildTerraces(store: SeatStore): THREE.Group {
  const group = new THREE.Group();
  group.name = 'terraces';
  const slabs = new GeoBuilder();
  const treads = new GeoBuilder();
  const glass = new GeoBuilder();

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
    const hAt = surveyedRake(store, idx);

    const poly = dilate(outline, 0.65);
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
      if (ccw) slabs.quad(a0, b0, b, a);
      else slabs.quad(b0, a0, a, b);
    }
    if (elevated) {
      const bot = top.map((v) => V(v.x, v.y - 2.6, v.z));
      for (const [a, b, c] of tris) {
        if (ccw) slabs.tri(bot[a], bot[b], bot[c]);
        else slabs.tri(bot[a], bot[c], bot[b]);
      }
    }

    // glass balustrade along edges that face the pitch (front of raised blocks)
    if (ymin > 2.4) {
      const P = outline;
      const pccw = signedArea(P) > 0;
      for (let i = 0; i < P.length; i++) {
        const [x1, z1] = P[i];
        const [x2, z2] = P[(i + 1) % P.length];
        const e = norm([x2 - x1, z2 - z1]);
        const nOut: V2 = pccw ? [e[1], -e[0]] : [-e[1], e[0]];
        if (nOut[0] * -bx + nOut[1] * -bz < 0.75) continue; // not a front edge
        const h1 = hAt(x1, z1) + 0.16;
        const h2 = hAt(x2, z2) + 0.16;
        glass.quad(V(x1, h1, z1), V(x2, h2, z2), V(x2, h2 + 1.05, z2), V(x1, h1 + 1.05, z1));
      }
    }

    for (const {a,b,frontA,frontB,y} of surveyedTreads(store,idx)) {
      const A = (f: number,h: number) => V(a[0]+frontA[0]*f,h,a[1]+frontA[1]*f);
      const B = (f: number,h: number) => V(b[0]+frontB[0]*f,h,b[1]+frontB[1]*f);
      treads.quad(A(-.38,y),B(-.38,y),B(.42,y),A(.42,y));
      treads.quad(B(.42,y-.55),A(.42,y-.55),A(.42,y),B(.42,y));
    }
  }

  const slabMesh = new THREE.Mesh(slabs.build(), concreteMaterial('#a9a6a0', 0.43));
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  const treadMesh = new THREE.Mesh(treads.build(), concreteMaterial('#b4b0a9', 1000));
  treadMesh.receiveShadow = true;
  treadMesh.castShadow = true;
  const glassMesh = new THREE.Mesh(
    glass.build(),
    new THREE.MeshPhysicalMaterial({ color: '#cfe3ea', transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false }),
  );
  group.add(slabMesh, treadMesh, glassMesh);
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
  back.translate(0, 0.25 + bh / 2 + 0.06, -0.17);
  parts.push(colorize(back, 1));
  // folded seat pan
  const pan = new THREE.BoxGeometry(w * 0.94, 0.34, 0.05);
  pan.rotateX(0.12);
  pan.translate(0, 0.46, -0.08);
  parts.push(colorize(pan, 0.92));
  // pedestal / bracket (dark)
  const leg = new THREE.BoxGeometry(0.06, 0.42, 0.08);
  leg.translate(0, 0.21, -0.12);
  parts.push(colorize(leg, 0.12));
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

export interface SeatLayer {
  mesh: THREE.InstancedMesh;
  setColor(i: number, c: THREE.Color): void;
  commit(): void;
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
  return {
    mesh,
    setColor: (i, c) => mesh.setColorAt(i, c),
    commit: () => {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}
