import * as THREE from 'three';
import type { RoofLoop, RoofSpec, StadiumSpec, StandSide, Vec2 } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import { floodlightHeads, Members } from './structures';

/** Rays from the centre spot; every loop and every section of the roof is sampled along them. */
const N = 384;

/** Distance along the ray (cos a, sin a) to the far side of a closed polygon. */
function rayPoly(poly: Vec2[], c: number, s: number) {
  let best = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const ex = bx - ax;
    const ez = bz - az;
    const den = c * ez - s * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = (ax * ez - az * ex) / den;
    const w = (ax * s - az * c) / den;
    if (t > 0 && w >= 0 && w <= 1) best = Math.max(best, t);
  }
  return best;
}

function roundedRect(x: Vec2, z: Vec2, radius: number | number[]): Vec2[] {
  const r = typeof radius === 'number' ? [radius, radius, radius, radius] : radius;
  const centres: [number, number, number][] = [
    [x[1] - r[0], z[1] - r[0], 0],
    [x[0] + r[1], z[1] - r[1], 1],
    [x[0] + r[2], z[0] + r[2], 2],
    [x[1] - r[3], z[0] + r[3], 3],
  ];
  const pts: Vec2[] = [];
  for (const [cx, cz, k] of centres) {
    for (let i = 0; i <= 12; i++) {
      const a = ((k + i / 12) * Math.PI) / 2;
      pts.push([cx + r[k] * Math.cos(a), cz + r[k] * Math.sin(a)]);
    }
  }
  return pts;
}

/** Share of each stand at a point, from its direction within the loop's bounding box (sums to 1). */
function sideWeights(x: number, z: number, box: { cx: number; cz: number; hx: number; hz: number }) {
  const phi = Math.atan2((z - box.cz) / box.hz, (x - box.cx) / box.hx);
  const c = Math.cos(phi);
  const s = Math.sin(phi);
  return { north: Math.max(c, 0), south: Math.max(-c, 0), east: Math.max(s, 0), west: Math.max(-s, 0) } as Record<StandSide, number>;
}

const SIDES: StandSide[] = ['north', 'east', 'south', 'west'];
const blend = (w: Record<StandSide, number>, v: Record<StandSide, number>) => SIDES.reduce((a, k) => a + w[k] * w[k] * v[k], 0);

/** Radius and height of one loop along every ray. */
function sampleLoop(loop: RoofLoop, outline: Vec2[]) {
  const poly = loop.rect ? roundedRect(loop.rect.x, loop.rect.z, loop.rect.radius) : outline;
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  const box = {
    cx: (Math.max(...xs) + Math.min(...xs)) / 2,
    cz: (Math.max(...zs) + Math.min(...zs)) / 2,
    hx: (Math.max(...xs) - Math.min(...xs)) / 2,
    hz: (Math.max(...zs) - Math.min(...zs)) / 2,
  };
  const r = new Float64Array(N);
  const h = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r0 = rayPoly(poly, c, s);
    const w = sideWeights(r0 * c, r0 * s, box);
    const inset = loop.inset === undefined ? 0 : typeof loop.inset === 'number' ? loop.inset : blend(w, loop.inset);
    r[k] = r0 - inset;
    h[k] = blend(w, loop.height) + SIDES.reduce((acc, sd) => acc + (loop.arch?.[sd] ?? 0) * Math.pow(w[sd], 8), 0);
  }
  return { r, h };
}

/** Monotone cubic through (xs, ys) (Fritsch–Carlson): a smooth profile that never overshoots its loops. */
function monotone(xs: number[], ys: number[]) {
  const n = xs.length;
  const d = xs.slice(0, -1).map((x, i) => (ys[i + 1] - ys[i]) / (xs[i + 1] - x));
  const m = xs.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const q = a * a + b * b;
    if (q > 9) {
      const t = 3 / Math.sqrt(q);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const hgt = xs[i + 1] - xs[i];
    const t = Math.min(1, Math.max(0, (x - xs[i]) / hgt));
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hgt * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hgt * m[i + 1];
  };
}

/** A closed band of N columns × K rows; point(k, j) gives [radius, height] on ray k. */
function ringGrid(K: number, point: (k: number, j: number) => [number, number]) {
  const pos = new Float32Array(N * K * 3);
  for (let k = 0; k < N; k++) {
    const a = (k / N) * Math.PI * 2;
    for (let j = 0; j < K; j++) {
      const [r, y] = point(k, j);
      pos.set([r * Math.cos(a), y, r * Math.sin(a)], (k * K + j) * 3);
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < N; k++) {
    const k1 = (k + 1) % N;
    for (let j = 0; j < K - 1; j++) {
      const a = k * K + j;
      const b = k1 * K + j;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Overlapping aluminium shingles: diamond joints laid along the ring, each tile a slightly different tone. */
function shingleMaterial(color: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.55, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float ring = atan(vWPos.z, vWPos.x) / 6.2831853 * 320.0;
        float slope = (length(vWPos.xz) + vWPos.y) / 1.9;
        vec2 t = vec2(ring + slope, ring - slope);
        vec2 f = abs(fract(t) - 0.5);
        float joint = smoothstep(0.45, 0.5, max(f.x, f.y));
        float tone = fract(sin(dot(floor(t), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb *= (0.9 + 0.16 * tone) * (1.0 - 0.22 * joint);`,
      );
  };
  return m;
}

/**
 * A roof over the whole bowl that comes down to the ground as the facade (e.g. Sammy Ofer): an
 * open ring lofted through `envelope.roof.loops`, with a translucent inner band, an underside
 * that clears the last row, radial trusses and a floodlight catwalk.
 */
export function buildRoof(spec: StadiumSpec, store: SeatStore) {
  const R = spec.envelope.roof as RoofSpec;
  const group = new THREE.Group();
  group.name = 'envelope';
  const loops = R.loops.map((l) => sampleLoop(l, spec.envelope.outline));
  const L = loops.length;
  const T = R.translucentTo;

  // How far out and how high the seats reach along each ray.
  const binR = new Float64Array(N);
  const binY = new Float64Array(N);
  const reach = (x: number, z: number, y: number) => {
    const b = ((Math.round((Math.atan2(z, x) / (Math.PI * 2)) * N) % N) + N) % N;
    binR[b] = Math.max(binR[b], Math.hypot(x, z));
    binY[b] = Math.max(binY[b], y);
  };
  const blockTop = new Float64Array(store.sections.length);
  for (let i = 0; i < store.count; i++) {
    const y = store.position[i * 3 + 1];
    reach(store.position[i * 3], store.position[i * 3 + 2], y);
    blockTop[store.section[i]] = Math.max(blockTop[store.section[i]], y);
  }
  // A block's outline can run past its seats (a sky box's room); the terraces fill it, so clear it too.
  store.sections.forEach((s, si) => {
    s.polygon.forEach(([ax, az], j) => {
      const [bx, bz] = s.polygon[(j + 1) % s.polygon.length];
      for (let t = 0; t < 1; t += 0.25) reach(ax + (bx - ax) * t, az + (bz - az) * t, blockTop[si]);
    });
  });
  const reachR = new Float64Array(N);
  const reachY = new Float64Array(N);
  for (let k = 0; k < N; k++) {
    for (let d = -3; d <= 3; d++) {
      const b = (k + d + N) % N;
      reachR[k] = Math.max(reachR[k], binR[b]);
      reachY[k] = Math.max(reachY[k], binY[b]);
    }
  }

  /** Never below any value within `w` rays, and smooth round the ring. */
  const envelope = (v: ArrayLike<number>, w: number) => {
    const win = (f: (k: number) => number, k: number) => Array.from({ length: 2 * w + 1 }, (_, d) => f((k + d - w + N) % N));
    const hi = Array.from({ length: N }, (_, k) => Math.max(...win((j) => v[j], k)));
    return hi.map((_, k) => win((j) => hi[j], k).reduce((a, b) => a + b) / (2 * w + 1));
  };
  const backR = envelope(reachR, 6);
  const backY = envelope(reachY, 6);
  const base = Array.from({ length: N }, (_, k) => {
    const rs: number[] = [];
    for (let i = 0; i < L; i++) rs.push(Math.max(loops[i].r[k], i ? rs[i - 1] + 0.5 : 0));
    const top = monotone(rs, loops.map((l) => l.h[k]));
    const rBack = Math.min(rs[L - 1] - 1.5, Math.max(rs[T] + 1, backR[k] + R.underside.behindLastRow));
    return { rs, top, rBack };
  });
  // Every seat is under the roof: where the loops pass too low over the last row, lift the shell
  // round the rear wall (spread over neighbouring rays so it rises as one smooth shoulder).
  const lift = envelope(base.map((b, k) => Math.max(0, backY[k] + R.underside.clearance + 1 - b.top(b.rBack))), 12);
  const ease = (t: number) => {
    const u = Math.min(1, Math.max(0, t));
    return u * u * (3 - 2 * u);
  };

  const profile = base.map(({ rs, top: loft, rBack }, k) => {
    const top = (r: number) =>
      loft(r) + lift[k] * (r <= rBack ? ease((r - rs[T]) / (rBack - rs[T])) : 1 - ease((r - rBack) / (rs[L - 1] - rBack)));
    const yBack = Math.min(backY[k] + R.underside.clearance, top(rBack) - 1);
    const yFascia = top(rs[T]) - R.edgeDepth;
    const under = (r: number) => {
      const f = (r - rs[T]) / (rBack - rs[T]);
      return Math.min(yFascia + (yBack - yFascia) * f, top(r) - 0.6);
    };
    return { rs, top, rBack, yBack, under };
  });
  const lerp = (a: number, b: number, j: number, K: number) => a + ((b - a) * j) / (K - 1);

  const cladding = shingleMaterial(R.colors.cladding);
  const canopy = new THREE.Group();
  canopy.userData.cameraOverhang = true; // the camera may pass under it (render/camera-bounds.ts)
  const add = (to: THREE.Group, g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = mesh.receiveShadow = true;
    to.add(mesh);
    return mesh;
  };

  if (T > 0) {
    const band = add(canopy, ringGrid(8, (k, j) => {
      const p = profile[k];
      const r = lerp(p.rs[0], p.rs[T], j, 8);
      return [r, p.top(r)];
    }), new THREE.MeshStandardMaterial({ color: R.colors.translucent, roughness: 0.35, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false }));
    band.castShadow = false;
    add(canopy, ringGrid(2, (k, j) => [profile[k].rs[0], profile[k].top(profile[k].rs[0]) - 0.5 * j]), cladding);
  }
  add(canopy, ringGrid(28, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rs[T], p.rBack, j, 28);
    return [r, p.top(r)];
  }), cladding);
  add(canopy, ringGrid(2, (k, j) => [profile[k].rs[T], profile[k].top(profile[k].rs[T]) - R.edgeDepth * j]), cladding);
  const underside = new THREE.MeshStandardMaterial({ color: R.colors.underside, roughness: 0.8, side: THREE.DoubleSide });
  add(canopy, ringGrid(20, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rs[T], p.rBack, j, 20);
    return [r, p.under(r)];
  }), underside);
  group.add(canopy);

  // Outside the rear wall: the shell down to the facade foot, the wall itself and the glazed
  // ground floor. Solid, so the camera stays out of the building.
  add(group, ringGrid(28, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rBack, p.rs[L - 1], j, 28);
    return [r, p.top(r)];
  }), cladding);
  add(group, ringGrid(2, (k, j) => [profile[k].rBack, profile[k].yBack * (1 - j)]), underside);
  const foot = (k: number) => profile[k].top(profile[k].rs[L - 1]);
  add(group, ringGrid(2, (k, j) => [profile[k].rs[L - 1], foot(k) * (1 - j)]),
    new THREE.MeshStandardMaterial({ color: spec.envelope.colors.glazing, roughness: 0.25, metalness: 0.4, side: THREE.DoubleSide }));

  const at = (k: number, r: number, y: number) => {
    const a = (k / N) * Math.PI * 2;
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
  };

  // Radial trusses, one every `spacing` metres along the rear wall.
  const members = new Members();
  let run = 0;
  for (let k = 0; k < N; k++) {
    const p = profile[k];
    run += at(k, p.rBack, 0).distanceTo(at((k + 1) % N, profile[(k + 1) % N].rBack, 0));
    if (run < R.trusses.spacing) continue;
    run = 0;
    const K = 14;
    let prevTop: THREE.Vector3 | null = null;
    let prevBot: THREE.Vector3 | null = null;
    for (let j = 0; j < K; j++) {
      const f = j / (K - 1);
      const r = p.rs[0] + (p.rBack - p.rs[0]) * f;
      const yTop = r < p.rs[T] ? p.top(r) - 0.3 : p.under(r) - 0.15;
      const top = at(k, r, yTop);
      const bot = at(k, r, yTop - R.trusses.depth * Math.pow(Math.sin(Math.PI * f), 0.6));
      if (prevTop && prevBot) {
        members.add(prevTop, top, 0.16);
        members.add(prevBot, bot, 0.16);
        members.add(j % 2 ? prevTop : prevBot, j % 2 ? bot : top, 0.07);
      }
      if (j > 0 && j < K - 1) members.add(top, bot, 0.07);
      prevTop = top;
      prevBot = bot;
    }
  }

  // Catwalk round the chosen loop, floodlights hung along its pitch side.
  const C = R.catwalk.loop;
  const catwalk = (k: number) => {
    const p = profile[k];
    const r = p.rs[C] - 0.4;
    return at(k, r, (C === T ? p.top(p.rs[T]) - R.edgeDepth : p.under(r)) - 0.5);
  };
  const lights: { pos: THREE.Vector3; aim: THREE.Vector3 }[] = [];
  let length = 0;
  for (let k = 0; k < N; k++) length += catwalk(k).distanceTo(catwalk((k + 1) % N));
  let next = 0;
  let walked = 0;
  for (let k = 0; k < N; k++) {
    const a = catwalk(k);
    const b = catwalk((k + 1) % N);
    members.add(a, b, 0.12);
    members.add(a.clone().setY(a.y + 1.1), b.clone().setY(b.y + 1.1), 0.05);
    const seg = a.distanceTo(b);
    while (next < walked + seg && lights.length < R.catwalk.lights) {
      const pos = a.clone().lerp(b, (next - walked) / seg).setY(a.y - 0.45);
      lights.push({ pos, aim: new THREE.Vector3(pos.x * 0.2, 0, pos.z * 0.2) });
      next += length / R.catwalk.lights;
    }
    walked += seg;
  }
  const trusses = members.build(new THREE.MeshStandardMaterial({ color: R.colors.trusses, roughness: 0.5, metalness: 0.2 }));
  trusses.userData.cameraSolid = false; // see-through: the camera may pass between the members
  group.add(trusses);
  const floodlights = floodlightHeads(lights);
  group.add(floodlights.heads);

  const crown = profile.filter((_, k) => k % 4 === 0).map((p, i) => at(i * 4, p.rBack, p.yBack));
  return Object.assign(group, { crown, floodlights });
}
