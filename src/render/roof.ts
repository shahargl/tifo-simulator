import * as THREE from 'three';
import type { RoofLoop, RoofSpec, StadiumSpec, StandSide, Vec2 } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import { floodlightHeads, Members } from './structures';
import { buildPlinth } from './plinth';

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

/**
 * A closed band of N columns × K rows; point(k, j) gives [radius, height] on ray k, and shingle(k, j)
 * where that vertex lies on the cladding (metres round the facade, metres up the surface). The ring
 * closes on a duplicated first column so the shingle coordinate can wrap without a smeared seam.
 */
function ringGrid(K: number, point: (k: number, j: number) => [number, number], shingle?: (k: number, j: number) => [number, number], perimeter = 0) {
  const C = N + 1;
  const pos = new Float32Array(C * K * 3);
  const st = shingle ? new Float32Array(C * K * 2) : null;
  for (let c = 0; c < C; c++) {
    const k = c % N;
    const a = (k / N) * Math.PI * 2;
    for (let j = 0; j < K; j++) {
      const [r, y] = point(k, j);
      pos.set([r * Math.cos(a), y, r * Math.sin(a)], (c * K + j) * 3);
      if (st && shingle) {
        const [u, v] = shingle(k, j);
        st.set([c === N ? u + perimeter : u, v], (c * K + j) * 2);
      }
    }
  }
  const idx: number[] = [];
  for (let k = 0; k < N; k++) {
    for (let j = 0; j < K - 1; j++) {
      const a = k * K + j;
      const b = (k + 1) * K + j;
      idx.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (st) g.setAttribute('shingle', new THREE.BufferAttribute(st, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  for (let j = 0; j < K; j++) {
    const first = j;
    const last = N * K + j;
    n.fromBufferAttribute(nrm, first).add(new THREE.Vector3().fromBufferAttribute(nrm, last)).normalize();
    nrm.setXYZ(first, n.x, n.y, n.z);
    nrm.setXYZ(last, n.x, n.y, n.z);
  }
  return g;
}

/**
 * Overlapping aluminium shingles: a diamond lattice laid round the facade and up its surface, each
 * tile a slightly different tone. With `glow` set, the emissive colour lights only the steep facade
 * (an uplight), falling off with height; emissiveIntensity switches it on.
 */
function shingleMaterial(color: string, size: { width: number; height: number }, glow?: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.7, side: THREE.DoubleSide, emissive: glow ?? '#000000', emissiveIntensity: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 shingle;\nvarying vec2 vShingle;\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvShingle = shingle;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNormal = normalize(mat3(modelMatrix) * objectNormal);',
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vShingle;\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 s = vShingle / vec2(${size.width.toFixed(3)}, ${size.height.toFixed(3)});
        vec2 t = vec2(s.x + s.y, s.x - s.y);
        vec2 f = fract(t);
        vec2 e2 = min(f, 1.0 - f);
        float aa = fwidth(t.x) + fwidth(t.y);
        float joint = 1.0 - smoothstep(0.5 * aa, 1.5 * aa + 0.02, min(e2.x, e2.y));
        float fade = 1.0 - smoothstep(0.2, 0.7, aa);
        float tone = fract(sin(dot(floor(t), vec2(12.9898, 78.233))) * 43758.5453);
        float shade = (0.95 + 0.08 * tone) * (1.0 + 0.05 * (f.x - f.y)) * (1.0 - 0.28 * joint);
        diffuseColor.rgb *= mix(0.99, shade, fade);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float steep = 1.0 - smoothstep(0.4, 0.8, abs(vWNormal.y));
        totalEmissiveRadiance *= steep * (0.5 + 0.5 * (1.0 - smoothstep(14.0, 34.0, vWPos.y))) * mix(1.0, shade, 0.8);`,
      );
  };
  return m;
}

/** Lettering for a sign on the shell: lines centred one above the other, transparent around them. */
function signTexture(lines: { text: string; height: number }[], gap: number, color: string) {
  const PX = 64; // canvas pixels per metre of letter height
  const font = (h: number) => `600 ${Math.round((h / 0.72) * PX)}px "Arial Hebrew", Arial, Helvetica, sans-serif`;
  const probe = document.createElement('canvas').getContext('2d')!;
  const widths = lines.map((l) => {
    probe.font = font(l.height);
    return probe.measureText(l.text).width;
  });
  const margin = 0.4 * PX;
  const W = Math.ceil(Math.max(...widths) + 2 * margin);
  const height = lines.reduce((a, l) => a + l.height, 0) + gap * (lines.length - 1);
  const H = Math.ceil(height * PX + 2 * margin);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d')!;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  let y = margin;
  for (const l of lines) {
    y += l.height * PX;
    c.font = font(l.height);
    c.direction = /[\u0590-\u05ff]/.test(l.text) ? 'rtl' : 'ltr';
    c.fillText(l.text, W / 2, y);
    y += gap * PX;
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, width: W / PX, height: H / PX };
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
    // rise from the crest, not the inner edge, so the lift thickens the shell over the rear wall
    // without raising the skyline seen from the stands
    let crest = T;
    for (let i = T + 1; i < L && rs[i] < rBack; i++) if (loops[i].h[k] > loops[crest].h[k]) crest = i;
    const r0 = rs[crest];
    const top = (r: number) =>
      loft(r) + lift[k] * (r <= rBack ? ease((r - r0) / (rBack - r0)) : 1 - ease((r - rBack) / (rs[L - 1] - rBack)));
    const yFascia = top(rs[T]) - R.edgeDepth;
    const low = backY[k] + R.underside.clearance;
    const yBack = Math.min(R.underside.fall === undefined ? low : Math.max(low, yFascia - R.underside.fall), top(rBack) - 1);
    const under = (r: number) => {
      const f = (r - rs[T]) / (rBack - rs[T]);
      return Math.min(yFascia + (yBack - yFascia) * f, top(r) - 0.6);
    };
    return { rs, top, rBack, yBack, under };
  });
  const lerp = (a: number, b: number, j: number, K: number) => a + ((b - a) * j) / (K - 1);
  const at = (k: number, r: number, y: number) => {
    const a = (k / N) * Math.PI * 2;
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
  };

  // Where a point lies on the cladding: u round the facade's girth, v up the surface from it.
  const uK = new Float64Array(N + 1);
  for (let k = 0; k < N; k++) uK[k + 1] = uK[k] + at(k, profile[k].rs[L - 1], 0).distanceTo(at((k + 1) % N, profile[(k + 1) % N].rs[L - 1], 0));
  const perimeter = uK[N];
  const arcs = profile.map((p) => {
    const M = 160;
    const rr: number[] = [];
    const vv: number[] = [];
    for (let i = 0; i <= M; i++) {
      const r = p.rs[L - 1] - ((p.rs[L - 1] - p.rs[0]) * i) / M;
      vv.push(i ? vv[i - 1] + Math.hypot(rr[i - 1] - r, p.top(r) - p.top(rr[i - 1])) : 0);
      rr.push(r);
    }
    return { rr, vv };
  });
  const vOf = (k: number, r: number) => {
    const { rr, vv } = arcs[k];
    const t = ((rr[0] - r) / (rr[0] - rr[rr.length - 1])) * (rr.length - 1);
    const i = Math.min(rr.length - 2, Math.max(0, Math.floor(t)));
    return vv[i] + (vv[i + 1] - vv[i]) * (t - i);
  };
  const rOfV = (k: number, v: number) => {
    const { rr, vv } = arcs[k];
    let i = 0;
    while (i < vv.length - 2 && vv[i + 1] < v) i++;
    return rr[i] + ((rr[i + 1] - rr[i]) * (v - vv[i])) / (vv[i + 1] - vv[i]);
  };
  /** The ray pair either side of a place round the girth, and how far between them. */
  const rayOfU = (u: number) => {
    const w = ((u % perimeter) + perimeter) % perimeter;
    let k = 0;
    while (k < N - 1 && uK[k + 1] < w) k++;
    return { k, k1: (k + 1) % N, t: (w - uK[k]) / (uK[k + 1] - uK[k]) };
  };
  const uOfBearing = (deg: number) => {
    const f = ((((deg / 360) * N) % N) + N) % N;
    const k = Math.floor(f);
    return uK[k] + (uK[k + 1] - uK[k]) * (f - k);
  };
  const between = (u: number, f: (k: number) => THREE.Vector3) => {
    const { k, k1, t } = rayOfU(u);
    return f(k).lerp(f(k1), t);
  };
  /** On the shell's outer face, by girth and by height up the surface or by level. */
  const onShell = (u: number, v: number) => between(u, (k) => at(k, rOfV(k, v), profile[k].top(rOfV(k, v))));
  const rOfY = (k: number, y: number) => {
    const p = profile[k];
    let lo = Math.max(p.rBack, p.rs[Math.min(2, L - 1)]);
    let hi = p.rs[L - 1];
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (p.top(mid) > y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const onShellAtY = (u: number, y: number) => between(u, (k) => at(k, rOfY(k, y), y));
  const facadeShingle = (k: number, r: number): [number, number] => [uK[k], vOf(k, r)];

  const size = R.shingles ?? { width: 2.4, height: 1.0 };
  const cladding = shingleMaterial(R.colors.cladding, size);
  const facade = shingleMaterial(R.colors.cladding, size, R.lighting?.facade);
  const emissives: { material: THREE.MeshStandardMaterial; day: number; night: number; golden: number }[] = [];
  if (R.lighting) emissives.push({ material: facade, day: 0, night: 0.85, golden: 0.3 });
  const canopy = new THREE.Group();
  canopy.userData.cameraOverhang = true; // the camera may pass under it (render/camera-bounds.ts)
  const add = (to: THREE.Group, g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = mesh.receiveShadow = true;
    to.add(mesh);
    return mesh;
  };

  if (T > 0) {
    const bandGeometry = ringGrid(8, (k, j) => {
      const p = profile[k];
      const r = lerp(p.rs[0], p.rs[T], j, 8);
      return [r, p.top(r)];
    });
    const sheet = (side: THREE.Side, color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.35, transparent: true, opacity: 0.85, side, depthWrite: false, emissive: color, emissiveIntensity: 0 });
    const below = sheet(THREE.BackSide, R.colors.translucent);
    // daylight through the polycarbonate: bright from below even in the roof's own shadow
    emissives.push({ material: below, day: 0.55, night: 0.45, golden: 0.3 });
    for (const m of [sheet(THREE.FrontSide, R.colors.translucentTop ?? R.colors.translucent), below]) add(canopy, bandGeometry, m).castShadow = false;
    // the edge beam, seen from the stands
    add(canopy, ringGrid(2, (k, j) => [profile[k].rs[0], profile[k].top(profile[k].rs[0]) - 0.5 * j]), new THREE.MeshStandardMaterial({ color: R.colors.trusses, roughness: 0.5, side: THREE.DoubleSide }));
  }
  add(canopy, ringGrid(28, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rs[T], p.rBack, j, 28);
    return [r, p.top(r)];
  }, (k, j) => facadeShingle(k, lerp(profile[k].rs[T], profile[k].rBack, j, 28)), perimeter), cladding);
  const underside = new THREE.MeshStandardMaterial({ color: R.colors.underside, roughness: 0.8, side: THREE.DoubleSide, emissive: R.lighting?.underside ?? '#000000', emissiveIntensity: 0 });
  if (R.lighting?.underside) {
    // a dark panel under coloured uplights, not a pale one in the bowl's bounce
    underside.userData.nightEnv = 0.2;
    emissives.push({ material: underside, day: 0, night: 0.14, golden: 0 });
  }
  add(canopy, ringGrid(20, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rs[T], p.rBack, j, 20);
    return [r, p.under(r)];
  }), underside);
  add(canopy, ringGrid(2, (k, j) => [profile[k].rs[T], profile[k].top(profile[k].rs[T]) - R.edgeDepth * j]), underside);
  group.add(canopy);

  // Outside the rear wall: the shell down to the facade, the wall itself and the glazed ground
  // floor. Solid, so the camera stays out of the building.
  add(group, ringGrid(32, (k, j) => {
    const p = profile[k];
    const r = lerp(p.rBack, p.rs[L - 1], j, 32);
    return [r, p.top(r)];
  }, (k, j) => facadeShingle(k, lerp(profile[k].rBack, profile[k].rs[L - 1], j, 32)), perimeter), facade);
  add(group, ringGrid(2, (k, j) => [profile[k].rBack, profile[k].yBack * (1 - j)]), underside);
  const foot = (k: number) => profile[k].top(profile[k].rs[L - 1]);
  const glazing = new THREE.MeshStandardMaterial({ color: spec.envelope.colors.glazing, roughness: 0.25, metalness: 0.4, side: THREE.DoubleSide, emissive: '#ffd6a0', emissiveIntensity: 0 });
  glazing.userData.nightEnv = 0.3;
  emissives.push({ material: glazing, day: 0, night: 0.28, golden: 0.08 });
  const xs = spec.envelope.outline.map((p) => p[0]);
  const zs = spec.envelope.outline.map((p) => p[1]);
  const box = {
    cx: (Math.max(...xs) + Math.min(...xs)) / 2,
    cz: (Math.max(...zs) + Math.min(...zs)) / 2,
    hx: (Math.max(...xs) - Math.min(...xs)) / 2,
    hz: (Math.max(...zs) - Math.min(...zs)) / 2,
  };
  if (R.rearWall) {
    // A building front on the rear wall above the last row: panels with glazed floors.
    const W = R.rearWall;
    const on = profile.map((p, k) => {
      const g = at(k, p.rBack, 0);
      const w = sideWeights(g.x, g.z, box);
      return W.sides.reduce((s, side) => s + w[side], 0) > 0.5;
    });
    const strip = (inset: number, y0: (k: number) => number, y1: (k: number) => number) => {
      const pos: number[] = [];
      for (let k = 0; k < N; k++) {
        const k1 = (k + 1) % N;
        if (!on[k] || !on[k1] || y1(k) <= y0(k) || y1(k1) <= y0(k1)) continue;
        const v = (i: number, y: number) => at(i, profile[i].rBack - inset, y).toArray();
        pos.push(...v(k, y0(k)), ...v(k1, y0(k1)), ...v(k1, y1(k1)), ...v(k, y0(k)), ...v(k1, y1(k1)), ...v(k, y1(k)));
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      return g;
    };
    const panel = new THREE.MeshStandardMaterial({ color: W.color, roughness: 0.7, side: THREE.DoubleSide });
    add(group, strip(0.06, (k) => backY[k], (k) => profile[k].yBack), panel);
    for (const [a, b] of W.glazing) add(group, strip(0.12, (k) => Math.max(backY[k] + 0.5, profile[k].yBack - b), (k) => profile[k].yBack - a), glazing);
  }
  const deck = spec.envelope.plinth?.height ?? 0;
  /** Inner line of the glazed ground floor, per ray. */
  const glassR = profile.map((p) => p.rs[L - 1]);
  const members = new Members();
  if (R.belly) {
    // The shell curls under itself (a quarter ellipse from its girth in to the soffit), and the
    // glazed concourse stands back under it on the deck.
    const B = R.belly;
    const soffit = sampleLoop({ outline: true, height: B.soffit }, spec.envelope.outline).h;
    const K = 12;
    const curl = (k: number, j: number): [number, number] => {
      const p = profile[k];
      const th = ((j / (K - 1)) * Math.PI) / 2;
      const drop = Math.max(0.5, foot(k) - soffit[k]);
      return [p.rs[L - 1] - B.tuck * (1 - Math.cos(th)), foot(k) - drop * Math.sin(th)];
    };
    const curlV = profile.map((_, k) => {
      const v = [0];
      for (let j = 1; j < K; j++) {
        const [r0, y0] = curl(k, j - 1);
        const [r1, y1] = curl(k, j);
        v.push(v[j - 1] - Math.hypot(r1 - r0, y1 - y0));
      }
      return v;
    });
    add(group, ringGrid(K, curl, (k, j) => [uK[k], curlV[k][j]], perimeter), facade);
    profile.forEach((p, k) => (glassR[k] = Math.max(p.rBack + 0.5, p.rs[L - 1] - B.tuck - B.glazingSetback)));
    const soffitMat = new THREE.MeshStandardMaterial({ color: spec.envelope.colors.soffit, roughness: 0.7, side: THREE.DoubleSide });
    soffitMat.userData.nightEnv = 0.3;
    emissives.push({ material: soffitMat, day: 0, night: 0, golden: 0 });
    add(group, ringGrid(2, (k, j) => [j ? glassR[k] : profile[k].rs[L - 1] - B.tuck, soffit[k]]), soffitMat);
    add(group, ringGrid(2, (k, j) => [glassR[k], j ? deck : soffit[k]]), glazing);
    // the concourse floor out to the girth, where there is no plinth to stand on
    if (!spec.envelope.plinth) add(group, ringGrid(2, (k, j) => [j ? profile[k].rs[L - 1] : glassR[k], 0.02]), soffitMat);

    if (R.columns) {
      const Cn = R.columns;
      const legs = new Members();
      // the stretches of girth along the chosen sides, laid end to end
      const runs: [number, number][] = [];
      for (let k = 0; k < N; k++) {
        const g = at(k, profile[k].rs[L - 1], 0);
        const w = sideWeights(g.x, g.z, box);
        const side = SIDES.reduce((a, b) => (w[b] > w[a] ? b : a));
        if (Cn.sides && !Cn.sides.includes(side)) continue;
        const u1 = k + 1 < N ? uK[k + 1] : perimeter;
        const last = runs[runs.length - 1];
        if (last && last[1] === uK[k]) last[1] = u1;
        else runs.push([uK[k], u1]);
      }
      const span = runs.reduce((s, [a, b]) => s + b - a, 0);
      const uAlong = (s: number) => {
        for (const [a, b] of runs) {
          if (s <= b - a) return a + s;
          s -= b - a;
        }
        return runs[runs.length - 1][1];
      };
      for (let c = 0; c < Cn.count; c++) {
        const u = uAlong(((c + 0.5) * span) / Cn.count);
        const ray = (k: number) => ({ base: glassR[k] + B.glazingSetback * 0.45, arm: profile[k].rs[L - 1] - B.tuck - 0.4, top: soffit[k] - 0.05 });
        const { k, k1, t } = rayOfU(u);
        const q0 = ray(k);
        const q1 = ray(k1);
        const base = q0.base + (q1.base - q0.base) * t;
        const top = q0.top + (q1.top - q0.top) * t;
        const trunk = Math.min(Cn.trunk, 0.4 * (top - deck));
        const footAt = between(u, (kk) => at(kk, base, deck));
        const fork = between(u, (kk) => at(kk, base, deck + trunk));
        legs.add(footAt, fork, Cn.diameter / 2);
        for (const side of [-1, 1]) {
          const tip = between(u + (side * Cn.spread) / 2, (kk) => at(kk, ray(kk).arm, ray(kk).top));
          legs.add(fork, tip, Cn.diameter * 0.4);
        }
      }
      const colMat = new THREE.MeshStandardMaterial({ color: spec.envelope.colors.columns, roughness: 0.45, metalness: 0.2, emissive: R.lighting?.facade ?? '#000000', emissiveIntensity: 0 });
      if (R.lighting) emissives.push({ material: colMat, day: 0, night: 0.15, golden: 0.08 });
      const cols = legs.build(colMat);
      cols.userData.cameraSolid = false;
      group.add(cols);
    }
  } else {
    add(group, ringGrid(2, (k, j) => [profile[k].rs[L - 1], foot(k) * (1 - j)]), glazing);
  }

  // A patch of the shell's face, lifted clear of it: grid over girth u0..u1 and the rows from `row`.
  const patch = (u0: number, u1: number, cols: number, rows: number, row: (u: number, j: number) => THREE.Vector3) => {
    const pos: number[] = [];
    const uv: number[] = [];
    for (let i = 0; i <= cols; i++) {
      const u = u0 + ((u1 - u0) * i) / cols;
      for (let j = 0; j <= rows; j++) {
        const p = row(u, j);
        const out = new THREE.Vector3(p.x, 0, p.z).normalize().multiplyScalar(0.12).setY(0.05);
        pos.push(p.x + out.x, p.y + out.y, p.z + out.z);
        uv.push(1 - i / cols, j / rows);
      }
    }
    const idx: number[] = [];
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const a = i * (rows + 1) + j;
        const b = a + rows + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  for (const r of R.ribbons ?? []) {
    const [a, b] = [uOfBearing(r.from), uOfBearing(r.to)].sort((x, y) => x - y);
    const glass = new THREE.MeshStandardMaterial({ color: '#1d2a33', roughness: 0.12, metalness: 0.6, emissive: '#ffd6a0', emissiveIntensity: 0, side: THREE.DoubleSide });
    emissives.push({ material: glass, day: 0, night: 0.45, golden: 0.1 });
    group.add(new THREE.Mesh(patch(a, b, Math.ceil((b - a) / 2), 1, (u, j) => onShellAtY(u, r.y + (j - 0.5) * r.height)), glass));
  }
  for (const s of R.signs ?? []) {
    const { tex, width, height } = signTexture(s.lines, s.gap, s.color);
    const uc = uOfBearing(s.bearing);
    const { k, k1, t } = rayOfU(uc);
    const vc = vOf(k, rOfY(k, s.y)) * (1 - t) + vOf(k1, rOfY(k1, s.y)) * t;
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.35, roughness: 0.35, metalness: 0.5, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0, side: THREE.DoubleSide });
    emissives.push({ material: mat, day: 0, night: 1.6, golden: 0.9 });
    const sign = new THREE.Mesh(patch(uc - width / 2, uc + width / 2, 64, 12, (u, j) => onShell(u, vc + (j / 12 - 0.5) * height)), mat);
    sign.userData.cameraSolid = false;
    group.add(sign);
  }
  for (const s of R.wallSigns ?? []) {
    const k = Math.round((s.bearing / 360) * N) % N;
    const wall = (i: number) => at((i + N) % N, profile[(i + N) % N].rBack, 0);
    const tangent = wall(k + 1).sub(wall(k - 1)).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const inward = tangent.clone().cross(up);
    const basis = new THREE.Matrix4().makeBasis(up.clone().cross(inward), up, inward);
    const board = new THREE.Group();
    board.position.copy(at(k, profile[k].rBack, s.y)).addScaledVector(inward, 0.15);
    board.quaternion.setFromRotationMatrix(basis);
    board.add(new THREE.Mesh(new THREE.PlaneGeometry(s.panel.width, s.panel.height), new THREE.MeshStandardMaterial({ color: s.panel.color, roughness: 0.6 })));
    const { tex, width, height } = signTexture(s.lines, s.gap, s.color);
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.35, roughness: 0.5, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0 });
    emissives.push({ material: mat, day: 0, night: 1.2, golden: 0 });
    const text = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    text.position.z = 0.03;
    board.add(text);
    board.traverse((o) => (o.userData.cameraSolid = false));
    group.add(board);
  }

  // Radial trusses, one every `spacing` metres along the rear wall.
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
      // cantilevered from the rear wall: deepest there, shallow out to the edge
      const bot = at(k, r, yTop - R.trusses.depth * (0.15 + 0.85 * Math.pow(f, 0.8)));
      if (prevTop && prevBot) {
        members.add(prevTop, top, 0.22);
        members.add(prevBot, bot, 0.22);
        members.add(j % 2 ? prevTop : prevBot, j % 2 ? bot : top, 0.1);
      }
      if (j > 0) members.add(top, bot, j < K - 1 ? 0.07 : 0.16);
      prevTop = top;
      prevBot = bot;
    }
  }
  // Ring trusses between the catwalk and the rear wall, tying the radial ones into a grid.
  for (let i = 1; i <= (R.trusses.rings ?? 0); i++) {
    const f = i / ((R.trusses.rings ?? 0) + 1);
    const node = (k: number, dy: number) => {
      const p = profile[(k + N) % N];
      const r = p.rs[T] + (p.rBack - p.rs[T]) * f;
      return at(k, r, p.under(r) - 0.15 - dy);
    };
    const deep = 1.4;
    for (let k = 0; k < N; k += 2) {
      members.add(node(k, 0), node(k + 2, 0), 0.1);
      members.add(node(k, deep), node(k + 2, deep), 0.1);
      members.add(node(k, 0), node(k, deep), 0.05);
      members.add(node(k, (k / 2) % 2 ? 0 : deep), node(k + 2, (k / 2) % 2 ? deep : 0), 0.05);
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
  const girder = R.catwalk.depth;
  const chordTop = girder ? 0.6 : 0;
  for (let k = 0; k < N; k++) {
    const a = catwalk(k);
    const b = catwalk((k + 1) % N);
    if (girder) {
      const up = (v: THREE.Vector3, dy: number) => v.clone().setY(v.y + dy);
      members.add(up(a, chordTop), up(b, chordTop), 0.1);
      members.add(up(a, chordTop - girder), up(b, chordTop - girder), 0.1);
      if (k % 2 === 0) {
        members.add(up(a, chordTop), up(a, chordTop - girder), 0.05);
        members.add(up(a, chordTop), up(catwalk((k + 2) % N), chordTop - girder), 0.04);
      }
    } else {
      members.add(a, b, 0.12);
      members.add(a.clone().setY(a.y + 1.1), b.clone().setY(b.y + 1.1), 0.05);
    }
    const seg = a.distanceTo(b);
    while (next < walked + seg && lights.length < R.catwalk.lights) {
      const pos = a.clone().lerp(b, (next - walked) / seg).setY(girder ? a.y + chordTop + 0.35 : a.y - 0.45);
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

  if (spec.envelope.plinth) group.add(buildPlinth(spec.envelope.plinth, profile.map((_, k) => at(k, glassR[k], 0)), emissives));

  const crown = profile.filter((_, k) => k % 4 === 0).map((p, i) => at(i * 4, p.rBack, p.yBack));
  return Object.assign(group, { crown, floodlights, emissives });
}
