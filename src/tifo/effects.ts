/**
 * The parts of a tifo that aren't cloth on a measured mesh: streamers passed down the stand, hand
 * flares, smoke, and fireworks. Each is placed from the spec in stand terms (rows, entrances), so a new tifo
 * needs data, not code:
 *
 *   streamers  { rows: [front, back], span: {fromEntrance, toEntrance}, strip: {widthM, gapM, heldM, hangM}, colors }
 *   pyro       { placement: {row, fromEntrance, toEntrance, count, heldM}, colors: [flare] }
 *   smoke      { region: {rows, fromEntrance, toEntrance, blocks}, density, scale, riseM, litBy: [pyro ids], colors: [smoke] }
 *   fireworks  { fireworks: {shells: [{t, color, style}], heightM, radiusM, alongM, behindM}, colors }
 *
 * Each sits in `stand` (default the tifo's first); the side stands, with few entrances the seat plan
 * places, are addressed by block.
 *
 * Billboards (flares, smoke) live on FX_LAYER: drawn after the AO pass, depth-tested in their own
 * shaders with a soft fade (render/fx-layer.ts). The streamers are real geometry and take AO.
 */
import * as THREE from 'three';
import { seatId, type SeatStore } from '../geometry/seatplan';
import type { Vomitory } from '../geometry/vomitories';
import { mulberry32 } from '../random';
import type { StandSide } from '../spec/types';
import type { TifoElement, TifoFlashTrack, TifoSpec, TifoWhere } from './types';
import { FX_DEPTH_GLSL, FX_LAYER, fxLayer, fxUniforms } from '../render/fx-layer';
import type { Quality } from '../render/quality';
import { createTifoLightPool, tifoLightBudget, type LogicalPointLight } from './light-pool';
import { createSmokeVolume, type PuffSet, type VolumeLight } from './smoke-volume';
import { handheldGeometry, handheldHistory, HANDHELD_DECL, HANDHELD_POSITION, HANDHELD_FS } from './handheld-visual';

export interface TifoEffects {
  group: THREE.Group;
  /** t: the animation clock (flicker, drift); show: the show clock, which lights each element at
   * its `from` (a tifo without a show passes SHOW_ALL: everything lit, as deployed). */
  update(t: number, show?: number): void;
  setNight(night: boolean): void;
  dispose(): void;
}

/** "Everything has been lit": a show time past any element (finite: it goes to the GPU). */
export const SHOW_ALL = 1e9;
const IGNITE_S = 0.6; // a flare takes this long to flare up
/** A video's dissolve from one display to the next: what leaves (`to`) fades out over it, what was
 * already burning (`alreadyLit`) fades in. */
export const DISSOLVE_S = 0.9;
/** "Never goes out" (finite: it goes to the GPU, past SHOW_ALL). */
const NEVER_OUT = 2 * SHOW_ALL;

/** When an element lights on the show clock: its `from`, but nothing before Play starts — an element
 * already burning at `playFrom` lights as the show starts. Without a show, always lit. One already
 * lit when the footage reaches it has been burning since long before. */
/** A part boundary the whole picture dissolves across (show.chapters[].dissolveS): elements that
 * start or stop there switch at once, under the app's crossfade. */
function cutAt(spec: TifoSpec, t: number | undefined): boolean {
  return t !== undefined && !!spec.show?.chapters?.some((c) => c.dissolveS && Math.abs(c.t - t) < 1e-3);
}

function ignitionOf(spec: TifoSpec, el: TifoElement): number {
  if (!spec.show || el.from === undefined || el.alreadyLit) return -SHOW_ALL;
  return Math.max(el.from, spec.show.playFrom ?? spec.show.rest);
}

/** How much of an element is in the picture at show time `show`, 0–1: it fades in with the dissolve
 * at `from` if it was already burning (not when that is where the show starts), and out with the one
 * at `to`. Always 1 without a show. */
function presenceOf(spec: TifoSpec, el: TifoElement): (show: number) => number {
  const start = spec.show ? (spec.show.playFrom ?? spec.show.rest) : 0;
  const fadeIn = !!spec.show && !!el.alreadyLit && el.from !== undefined && el.from > start;
  const fadeOut = !!spec.show && el.to !== undefined;
  const cutIn = fadeIn && cutAt(spec, el.from);
  const cutOut = fadeOut && cutAt(spec, el.to);
  const h = DISSOLVE_S / 2;
  return (show) =>
    (fadeIn ? (cutIn ? Number(show >= el.from!) : THREE.MathUtils.smoothstep(show, el.from! - h, el.from! + h)) : 1) *
    (fadeOut ? (cutOut ? Number(show < el.to!) : 1 - THREE.MathUtils.smoothstep(show, el.to! - h, el.to! + h)) : 1);
}

// ── the stand's own frame: depth into the stand (away from the pitch) and lateral along it ──
const OUTWARD: Record<StandSide, { axis: 0 | 2; sign: 1 | -1 }> = {
  north: { axis: 0, sign: 1 },
  south: { axis: 0, sign: -1 },
  east: { axis: 2, sign: 1 },
  west: { axis: 2, sign: -1 },
};
interface StandFrame {
  axis: 0 | 2;
  lat: 0 | 2;
  sign: number;
}
const frameOf = (stand: StandSide): StandFrame => {
  const o = OUTWARD[stand];
  return { axis: o.axis, lat: o.axis === 0 ? 2 : 0, sign: o.sign };
};
const depthOf = (f: StandFrame, p: ArrayLike<number>, k = 0) => f.sign * p[k + f.axis];
const latOf = (f: StandFrame, p: ArrayLike<number>, k = 0) => p[k + f.lat];
function world(f: StandFrame, d: number, y: number, s: number, out: number[] | Float32Array, k: number) {
  out[k + f.axis] = f.sign * d;
  out[k + f.lat] = s;
  out[k + 1] = y;
}

/** Lateral range between two entrances (their vomitory mouths), or null if none is given or either
 * is unknown. */
function spanRange(span: TifoWhere | undefined, voms: Vomitory[], stand: StandSide, f: StandFrame): [number, number] | null {
  if (!span?.fromEntrance || !span.toEntrance) return null;
  const from = span.fromEntrance, to = span.toEntrance;
  const at = (e: string) => voms.filter((v) => v.stand === stand && v.entrance === e).map((v) => v.mouth[f.lat]);
  const s = [...at(from), ...at(to)];
  if (!at(from).length || !at(to).length) {
    console.warn(`tifo: entrance span ${from}–${to} not found in the ${stand} stand`);
    return null;
  }
  return [Math.min(...s), Math.max(...s)];
}

function seatsWhere(store: SeatStore, stand: StandSide, f: StandFrame, rows: [number, number] | null, range: [number, number] | null, blocks?: string[]) {
  const out: number[] = [];
  const inBlock = blocks?.length ? new Set(blocks) : null;
  for (let i = 0; i < store.count; i++) {
    if (store.stand[i] !== stand) continue;
    if (inBlock && !inBlock.has(store.sections[store.section[i]].name)) continue;
    const r = parseInt(store.row[i], 10);
    if (rows && !(r >= rows[0] && r <= rows[1])) continue;
    const s = store.position[3 * i + f.lat];
    if (range && (s < range[0] || s > range[1])) continue;
    out.push(i);
  }
  return out;
}

const median = (a: number[]) => {
  const b = [...a].sort((x, y) => x - y);
  return b.length ? b[b.length >> 1] : NaN;
};

// ── streamers ──
interface Strip {
  /** rest positions along the strip (n × across × 3), and per-vertex along-distance / across offset */
  rest: Float32Array;
  along: Float32Array;
  start: number; // first vertex in the merged geometry
  count: number;
  phase: number;
  tail: Float32Array; // 0 on the held part, rising to 1 down the loose front end
}

function buildStreamers(store: SeatStore, spec: TifoSpec, el: TifoElement, voms: Vomitory[], stand: StandSide) {
  const f = frameOf(stand);
  const range = spanRange(el.span, voms, stand, f);
  const rows = el.rows ?? [1, 999];
  const seats = seatsWhere(store, stand, f, rows, range, el.span?.blocks);
  const W = el.strip?.widthM ?? 1.6;
  const gap = el.strip?.gapM ?? 0.35;
  const held = el.strip?.heldM ?? 2.1;
  const hang = el.strip?.hangM ?? 1.5;
  const crinkle = THREE.MathUtils.clamp(el.strip?.crinkle ?? 0, 0, 1);
  const resolveColor = (id: string) => new THREE.Color(spec.palette.find((p) => p.id === id)?.color ?? id);
  const colors = (el.colors?.length ? el.colors : ['red', 'white']).map(resolveColor);
  const rawBands = el.strip?.bands?.filter((b) => b.share > 0) ?? [];
  const bandTotal = rawBands.reduce((acc, b) => acc + b.share, 0);
  const bands: { end: number; color: THREE.Color }[] = [];
  if (bandTotal > 0) {
    let acc = 0;
    for (const b of rawBands) {
      acc += b.share / bandTotal;
      bands.push({ end: acc, color: resolveColor(b.color) });
    }
  }
  const colorForStrip = (k: number, nStrips: number) => {
    if (bands.length) {
      const u = (k + 0.5) / nStrips;
      for (const b of bands) if (u <= b.end + 1e-6) return b.color;
      return bands[bands.length - 1].color;
    }
    return colors[k % colors.length];
  };
  if (!seats.length) return null;
  const lats = seats.map((i) => store.position[3 * i + f.lat]);
  const s0 = range?.[0] ?? Math.min(...lats);
  const s1 = range?.[1] ?? Math.max(...lats);
  const pitch = W + gap;
  const nStrips = Math.max(1, Math.floor((s1 - s0 + gap) / pitch));
  const margin = (s1 - s0 - (nStrips * pitch - gap)) / 2;
  const ACROSS = crinkle > 0 ? 5 : 3;
  const STEP = crinkle > 0 ? 0.42 : 0.5;
  const strips: Strip[] = [];
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const rnd = mulberry32(7);
  for (let k = 0; k < nStrips; k++) {
    const sc = s0 + margin + k * pitch + W / 2;
    // Build the rake profile under this strip. Binning by depth (0.85 m) instead of raw integer row
    // handles multi-tier stands (e.g. Bloomfield lower 214–216 + upper 312–318) without row-number collisions.
    const byBin = new Map<number, { d: number[]; y: number[] }>();
    const BIN = 0.85;
    for (const i of seats) {
      if (Math.abs(store.position[3 * i + f.lat] - sc) > W / 2 + 0.65) continue;
      const d = depthOf(f, store.position, 3 * i);
      const bin = Math.round(d / BIN);
      const e = byBin.get(bin) ?? { d: [], y: [] };
      e.d.push(d);
      e.y.push(store.position[3 * i + 1]);
      byBin.set(bin, e);
    }
    const rawProf = [...byBin.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, e]) => [median(e.d), median(e.y) + held] as [number, number]);
    if (rawProf.length < 3) continue;
    // Keep height monotonically non-decreasing up the stand so front-tier transitions stay taut.
    const prof: [number, number][] = [rawProf[0]];
    for (let j = 1; j < rawProf.length; j++) {
      const prev = prof[prof.length - 1];
      const [dj, yj] = rawProf[j];
      if (dj <= prev[0] + 0.15) continue;
      prof.push([dj, Math.max(prev[1] + 0.04, yj)]);
    }
    if (prof.length < 3) continue;
    // the loose front end hangs down over the first row
    const [d0, y0] = prof[0];
    const pts = [[d0 - 0.45, y0 - hang], [d0 - 0.25, y0 - hang * 0.45], ...prof, [prof[prof.length - 1][0] + 0.4, prof[prof.length - 1][1]]];
    // resample by arc length
    const cum = [0];
    for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
    const L = cum[cum.length - 1];
    const n = Math.max(2, Math.ceil(L / STEP) + 1);
    const tailEnd = cum[2];
    const start = pos.length / 3;
    const rest = new Float32Array(n * ACROSS * 3);
    const along = new Float32Array(n * ACROSS);
    const tail = new Float32Array(n * ACROSS);
    let seg = 0;
    const c = colorForStrip(k, nStrips);
    // plastic: a little variation in shade per strip so adjacent strips in the same band read individually
    const shade = crinkle > 0 ? 0.92 + 0.08 * rnd() : 0.9 + 0.1 * rnd();
    const pMeander = rnd() * Math.PI * 2;
    const pPinch = rnd() * Math.PI * 2;
    const pCrease = rnd() * Math.PI * 2;
    for (let j = 0; j < n; j++) {
      const u = (j / (n - 1)) * L;
      while (seg < cum.length - 2 && cum[seg + 1] < u) seg++;
      const a = (u - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]);
      const d = pts[seg][0] + (pts[seg + 1][0] - pts[seg][0]) * a;
      const y = pts[seg][1] + (pts[seg + 1][1] - pts[seg][1]) * a;
      // Organic polyethylene bunching/meander when crinkle > 0
      const meander = crinkle * 0.18 * Math.sin(u * 0.34 + pMeander);
      const widthScale = 1 - crinkle * 0.24 * (0.5 + 0.5 * Math.sin(u * 0.62 + pPinch));
      for (let q = 0; q < ACROSS; q++) {
        const qn = q / (ACROSS - 1) - 0.5;
        const s = sc + meander + qn * W * widthScale;
        // Diagonal glossy plastic crease ridges + slight curled edges catch floodlight speculars
        const crease =
          crinkle *
          (0.11 * Math.sin(u * 2.4 + qn * 5.2 + pCrease) +
            0.06 * Math.cos(u * 4.7 - qn * 7.5 + pCrease * 1.7) -
            0.08 * qn * qn);
        const v = j * ACROSS + q;
        world(f, d, y + crease, s, rest, 3 * v);
        along[v] = u;
        tail[v] = u < tailEnd ? 1 - u / tailEnd : 0;
        pos.push(rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]);
        // Subtle fold-valley darkening on crinkled strips enhances individual strip legibility
        const vShade = shade * (1 + crease * 0.32);
        col.push(Math.min(1, c.r * vShade), Math.min(1, c.g * vShade), Math.min(1, c.b * vShade));
      }
    }
    for (let j = 0; j < n - 1; j++)
      for (let q = 0; q < ACROSS - 1; q++) {
        const a = start + j * ACROSS + q;
        const b = a + ACROSS;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    strips.push({ rest, along, start, count: n * ACROSS, phase: rnd() * Math.PI * 2, tail });
  }
  if (!strips.length) return null;
  const g = new THREE.BufferGeometry();
  const P = new THREE.Float32BufferAttribute(pos, 3);
  P.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position', P);
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: el.strip?.roughness ?? 0.32,
    metalness: el.strip?.metalness ?? 0.05,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = `tifo-${el.id}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const arr = P.array as Float32Array;
  const fz = frameOf(stand);
  let frame = 0;
  function update(t: number) {
    // shaken overhead: travelling ripples down each strip, a sideways flutter, the front end swinging
    for (const st of strips) {
      for (let v = 0; v < st.count; v++) {
        const k3 = 3 * (st.start + v);
        const u = st.along[v];
        const q = (v % ACROSS) / (ACROSS - 1) - 0.5;
        const w = Math.sin(u * 1.55 - t * 3.1 + st.phase) * 0.22 + Math.sin(u * 0.6 + t * 1.3 + st.phase * 2.1) * 0.12;
        const flutter = Math.sin(t * 5.3 + u * 2.2 + st.phase) * 0.12 * q;
        const swing = st.tail[v] * Math.sin(t * 1.7 + st.phase) * 0.35;
        arr[k3] = st.rest[3 * v];
        arr[k3 + 1] = st.rest[3 * v + 1] + w * (1 - st.tail[v]) + flutter;
        arr[k3 + 2] = st.rest[3 * v + 2];
        arr[k3 + fz.axis] += fz.sign * swing;
      }
    }
    P.needsUpdate = true;
    if ((frame++ & 1) === 0) g.computeVertexNormals();
  }
  return { mesh, update };
}

const flareVertex = (handheld: boolean) => /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uShow;
  attribute vec3 aOffset;
  attribute float aSeed;
  uniform float uFlareUp;
  uniform float uInS;
  uniform float uOutS;
  uniform vec2 uStrobe;     // x: 1 = strobing flashes, y: the share of each period it is lit
  attribute float aIgnite;
  attribute float aOut;
  attribute float aPeriod;  // strobe period (s)
  #ifdef VIDEO_FLASH_TRACK
  attribute float aFlashSample;
  uniform bool uTracked;
  #endif
  varying vec2 vUv;
  varying float vFlick;
  ${handheld ? HANDHELD_DECL : ''}
  void main() {
    // not lit yet: no quad. Lighting up: it flares, a little bigger than it will burn (uFlareUp; not
    // one the footage dissolves to already burning). Leaving with a dissolve: it fades
    float lit = clamp((uShow - aIgnite) / uInS, 0.0, 1.0);
    float out_ = clamp((aOut - uShow) / uOutS, 0.0, 1.0);
    float fl = 0.78 + 0.22 * sin(uTime * 23.0 + aSeed * 17.0) * sin(uTime * 13.7 + aSeed * 5.0);
    // Optical flashes have a fast attack, short tail and silence between them.
    // Vary the onset within each cycle instead of a row of regularly blinking lamps.
    if (uStrobe.x > 0.5) {
      float beat = uTime / aPeriod + aSeed * 0.137;
      float jitter = fract(sin(floor(beat) * 37.7 + aSeed * 11.93) * 4375.3);
      float age = (fract(beat) - jitter * (1.0 - uStrobe.y)) / max(uStrobe.y, 0.001);
      fl = step(0.0, age) * (1.0 - smoothstep(0.45, 1.0, age)) * (0.94 + 0.3 * jitter);
    }
    #ifdef VIDEO_FLASH_TRACK
    // Inside the measured excerpt the samples are the cue, including empty frames.
    // The ordinary element window still wins over the measured track.
    if (uTracked) { fl = aFlashSample; lit = 1.0; }
    #endif
    vFlick = fl * lit * out_;
    ${handheld ? HANDHELD_POSITION : `
    vec4 mv = modelViewMatrix * vec4(aOffset, 1.0);
    mv.xy += position.xy * uSize * (uStrobe.x > 0.5 ? 0.7 + 0.3 * fl : 0.85 + 0.3 * fl) * lit * out_ * (1.0 + uFlareUp * (1.0 - lit) * step(0.001, lit));
    gl_Position = projectionMatrix * mv;`}
    vUv = uv;
  }`;
const FLARE_FS = /* glsl */ `
  ${FX_DEPTH_GLSL}
  uniform vec3 uColor;
  uniform float uGain;
  uniform float uBloom;     // 0: a flare as on a phone (a pin-point and a faint halo); 1: blown out, a camera-flash burst
  uniform vec2 uStrobe;
  varying vec2 vUv;
  varying float vFlick;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float core = exp(-r * r * mix(90.0, 20.0, uBloom));
    float halo = exp(-r * r * mix(7.0, 5.0, uBloom)) * mix(0.32, 0.55, uBloom);
    vec3 c = mix(uColor, vec3(1.0, 0.95, 0.82), core) * (core * mix(3.5, 11.0, uBloom) + halo) * vFlick * uGain;
    if (uStrobe.x > 0.5) {
      // A tiny saturated white centre with a weaker blue-white skirt; no orange flame.
      c = (vec3(1.0) * core * 24.0 + uColor * halo * 0.65) * vFlick * uGain;
    }
    float soft = fxSoft(0.4);
    c *= soft;
    float a = clamp(core + halo, 0.0, 1.0) * soft;
    if (a < 0.004) discard;
    gl_FragColor = vec4(c, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// ── smoke: a puff atlas with depth, so a puff shades like a cloud and not like a disc ──
/** 2 × 2 atlas of puffs: RG = normal (xy, up = +y), B = thickness, A = coverage. Each puff is a
 * thickness field (domain-warped noise minus distance), its normals from the field's slope. */
function puffAtlas() {
  const T = 128;
  const N = 2 * T;
  const data = new Uint8Array(N * N * 4);
  const hash = (x: number, y: number, s: number) => {
    const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const vnoise = (x: number, y: number, s: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, y: number, s: number) => {
    let v = 0, amp = 0.5, f = 1;
    for (let o = 0; o < 4; o++, amp *= 0.5, f *= 2.03) v += amp * vnoise(x * f, y * f, s + o);
    return v;
  };
  for (let variant = 0; variant < 4; variant++) {
    // a soft, lumpy blob: domain-warped fBm minus distance from the centre, so the rim is ragged
    // and the inside billows; the top bulges more than the bottom (rising smoke)
    const H = new Float32Array(T * T);
    for (let j = 0; j < T; j++)
      for (let i = 0; i < T; i++) {
        const x = ((i + 0.5) / T) * 2 - 1, y = ((j + 0.5) / T) * 2 - 1;
        const wx = fbm(x * 1.6 + 3.1, y * 1.6, variant * 5.3) - 0.5;
        const wy = fbm(x * 1.6, y * 1.6 + 7.7, variant * 5.3 + 2) - 0.5;
        const n = fbm(x * 1.8 + wx * 1.2 + 11, y * 1.8 + wy * 1.2, variant * 9.1);
        const r = Math.hypot(x, y * (y < 0 ? 1.25 : 0.95));
        H[j * T + i] = Math.max(0, n * 1.25 + 0.42 - r * 1.2);
      }
    // normals from a blurred copy: broad billows, not a crumpled surface
    const B = new Float32Array(T * T);
    const R = 4;
    for (let j = 0; j < T; j++)
      for (let i = 0; i < T; i++) {
        let acc = 0, cnt = 0;
        for (let dj = -R; dj <= R; dj += 2)
          for (let di = -R; di <= R; di += 2) {
            const jj = Math.min(T - 1, Math.max(0, j + dj)), ii = Math.min(T - 1, Math.max(0, i + di));
            acc += H[jj * T + ii];
            cnt++;
          }
        B[j * T + i] = acc / cnt;
      }
    const ox = (variant % 2) * T, oy = Math.floor(variant / 2) * T;
    for (let j = 0; j < T; j++)
      for (let i = 0; i < T; i++) {
        const h = H[j * T + i];
        const hx = (B[j * T + Math.min(T - 1, i + 1)] - B[j * T + Math.max(0, i - 1)]) * T * 0.3;
        const hy = (B[Math.min(T - 1, j + 1) * T + i] - B[Math.max(0, j - 1) * T + i]) * T * 0.3;
        const l = Math.hypot(hx, hy, 1);
        // no hard edge at the tile border
        const edge = Math.min(i, j, T - 1 - i, T - 1 - j) / (T * 0.08);
        const cover = THREE.MathUtils.smoothstep(h, 0.02, 0.2) * Math.min(1, edge);
        const p = 4 * ((oy + j) * N + ox + i);
        data[p] = Math.round((-hx / l * 0.5 + 0.5) * 255);
        data[p + 1] = Math.round((-hy / l * 0.5 + 0.5) * 255);
        data[p + 2] = Math.round(Math.min(1, h / 0.6) * 255);
        data[p + 3] = Math.round(cover * 255);
      }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.colorSpace = THREE.NoColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const SMOKE_VS = /* glsl */ `
  attribute vec3 aPos;
  attribute vec4 aData;     // size (m), opacity, flare glow, rotation
  attribute float aVariant;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vGlow;
  varying vec2 vRot;
  void main() {
    vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
    float c = cos(aData.w), s = sin(aData.w);
    mv.xy += mat2(c, s, -s, c) * position.xy * aData.x;
    gl_Position = projectionMatrix * mv;
    vUv = (uv + vec2(mod(aVariant, 2.0), floor(aVariant / 2.0))) * 0.5;
    vAlpha = aData.y;
    vGlow = aData.z;
    vRot = vec2(c, s);
  }`;
const SMOKE_FS = /* glsl */ `
  ${FX_DEPTH_GLSL}
  uniform sampler2D uMap;
  uniform vec3 uLightDir;   // view space, toward the key light
  uniform vec3 uKey;
  uniform vec3 uAmbient;
  uniform vec3 uSmoke;
  uniform vec3 uGlowColor;
  uniform float uGlowGain;
  uniform float uGlowMix;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vGlow;
  varying vec2 vRot;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float a = t.a * vAlpha * fxSoft(2.5);
    if (a < 0.004) discard;
    vec2 nxy = mat2(vRot.x, vRot.y, -vRot.y, vRot.x) * (t.rg * 2.0 - 1.0);
    vec3 n = normalize(vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy)))));
    float thick = t.b;
    // smoke scatters: wrapped key light, and a strong ambient term for the light bounced inside it
    float wrap = clamp((dot(n, uLightDir) + 0.5) / 1.5, 0.0, 1.0);
    // where the flares' light dominates, it replaces the floodlit white rather than adding to it
    float lit = clamp(vGlow, 0.0, 1.0) * uGlowMix;
    vec3 c = uSmoke * (uAmbient * (0.7 + 0.3 * thick) + uKey * wrap) * (1.0 - 0.6 * lit);
    // the flares are underneath: they light the undersides and glow through the thin edges
    float under = clamp(0.55 - 0.55 * n.y, 0.0, 1.0);
    c += uGlowColor * vGlow * uGlowGain * (0.3 + 0.7 * under) * (1.25 - 0.6 * thick);
    gl_FragColor = vec4(c, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function quadGeometry(count: number) {
  const g = new THREE.InstancedBufferGeometry();
  const base = new THREE.PlaneGeometry(1, 1);
  g.index = base.index;
  g.setAttribute('position', base.getAttribute('position'));
  g.setAttribute('uv', base.getAttribute('uv'));
  g.instanceCount = count;
  return g;
}

interface Flare {
  pos: THREE.Vector3;
  /** show time it lights */
  ignite: number;
  /** show time it has gone (a dissolve away from this display), NEVER_OUT if it burns on */
  out: number;
  /** already burning when the footage reaches it (alreadyLit): its smoke has long risen */
  burning: boolean;
}

function buildPyro(store: SeatStore, spec: TifoSpec, el: TifoElement, voms: Vomitory[], stand: StandSide, track?: TifoFlashTrack) {
  const pl = el.placement;
  if (!pl) return null;
  const f = frameOf(stand);
  const range = spanRange(pl, voms, stand, f);
  const pts = pl.points ?? [];
  const row = pl.row ?? 1;
  // explicit seats (`placement.seats`, seat ids "block-row-seat"): one flare on each, in the given order, e.g.
  // the seats down an aisle. An id that isn't in the seat plan is skipped.
  let named: number[] = [];
  if (pl.seats?.length) {
    const at = new Map<string, number>();
    for (let i = 0; i < store.count; i++) if (store.stand[i] === stand) at.set(seatId(store, i), i);
    named = pl.seats.map((id) => at.get(id)).filter((i): i is number => i !== undefined);
    if (named.length < pl.seats.length) console.warn(`tifo: pyro ${el.id}: ${pl.seats.length - named.length} of ${pl.seats.length} seats are not in the ${stand} stand`);
  }
  const seats = pts.length ? [] : named.length ? named : seatsWhere(store, stand, f, [row, row], range, pl.blocks).sort(
    (a, b) => store.position[3 * a + f.lat] - store.position[3 * b + f.lat],
  );
  if (!seats.length && !pts.length) return null;
  const held = pl.heldM ?? 2.0;
  const flares: Flare[] = [];
  // a row lights up over about two seconds, not all at once
  const ign0 = ignitionOf(spec, el);
  // already burning when the footage dissolves to it: it fades in over the dissolve, all together
  const start = spec.show ? (spec.show.playFrom ?? spec.show.rest) : 0;
  const dissolveIn = !!spec.show && !!el.alreadyLit && el.from !== undefined && el.from > start;
  // at a part boundary the picture dissolves: switch at once there (CUT_S), under it
  const CUT_S = 1e-3;
  const cutIn = dissolveIn && cutAt(spec, el.from);
  const cutOut = !!spec.show && cutAt(spec, el.to);
  const inS = cutIn ? CUT_S : IGNITE_S;
  const outS = cutOut ? CUT_S : DISSOLVE_S;
  const out = spec.show && el.to !== undefined ? (cutOut ? el.to : el.to + DISSOLVE_S / 2) : NEVER_OUT;
  const rnd = mulberry32(71 + el.id.length * 13);
  // measured places on the ground (thrown onto the pitch): lit when each was first seen
  for (const q of pts) {
    flares.push({ pos: new THREE.Vector3(q.x, q.y ?? held, q.z), ignite: q.from ?? ign0, out, burning: !!el.alreadyLit });
  }
  const count = seats.length ? (named.length ? named.length : (pl.count ?? 1)) : 0;
  // `spreadS`: along explicit seats the flares light one after another over this many seconds (a line
  // of flares catching from one end), instead of at random within about two
  const spread = named.length ? pl.spreadS : undefined;
  for (let k = 0; k < count; k++) {
    const i = named.length ? named[k] : seats[Math.min(seats.length - 1, Math.floor(((k + 0.5) / count) * seats.length))];
    const fx = store.facing[2 * i];
    const fz = store.facing[2 * i + 1];
    // held up at arm's length, a little in front of the holder; or thrown out onto the pitch
    const out_ = pl.forwardM ?? 0.3;
    const ignite = cutIn ? el.from! : dissolveIn ? el.from! - IGNITE_S / 2 : el.alreadyLit ? -SHOW_ALL
      : spread !== undefined ? ign0 + spread * (count > 1 ? k / (count - 1) : 0) + 0.25 * rnd() : ign0 + 2 * rnd();
    flares.push({
      pos: new THREE.Vector3(store.position[3 * i] + fx * out_, pl.forwardM ? held : store.position[3 * i + 1] + held, store.position[3 * i + 2] + fz * out_),
      ignite, out: pl.burnS !== undefined && ignite >= 0 ? Math.min(out,ignite+pl.burnS) : out,
      burning: !!el.alreadyLit,
    });
  }
  const color = new THREE.Color(spec.palette.find((p) => p.id === el.colors?.[0])?.color ?? '#ff3b1c');
  const handheld = pl.handheld === true;
  const g = handheld ? handheldGeometry(flares.length) : quadGeometry(flares.length);
  g.setAttribute('aOffset', new THREE.InstancedBufferAttribute(new Float32Array(flares.flatMap((q) => q.pos.toArray())), 3));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(flares.map((_, k) => (k * 0.618) % 1 * 10)), 1));
  g.setAttribute('aIgnite', new THREE.InstancedBufferAttribute(new Float32Array(flares.map((q) => q.ignite)), 1));
  g.setAttribute('aOut', new THREE.InstancedBufferAttribute(new Float32Array(flares.map((q) => q.out)), 1));
  // `placement.strobe`: flashes, not flares: each lit for `duty` of a period of its own (periodS range)
  const strobe = pl.strobe;
  const sample = track && strobe && named.length && !pts.length
    ? new THREE.InstancedBufferAttribute(new Float32Array(flares.length), 1).setUsage(THREE.DynamicDrawUsage) : null;
  const instanceBySeat = new Map(sample ? seats.map((seat, k) => [seatId(store, seat), k] as const) : []);
  const instanceById = sample ? track!.seats.map(id => instanceBySeat.get(id) ?? -1) : [];
  if (sample) g.setAttribute('aFlashSample', sample);
  const history = handheld && sample && track
    ? handheldHistory(track, instanceById, flares.length, el.from ?? 0, el.to ?? NEVER_OUT) : null;
  if (history) g.setAttribute('aWispBirth', history.attr);
  let lastFrame = -1;
  const prnd = mulberry32(5 + el.id.length * 31);
  g.setAttribute('aPeriod', new THREE.InstancedBufferAttribute(new Float32Array(flares.map(() => strobe ? strobe.periodS[0] + (strobe.periodS[1] - strobe.periodS[0]) * prnd() : 1)), 1));
  const uniforms = {
    ...(history && { uTrackEnd: { value: history.end } }),
    uTracked: { value: false },
    uStrobe: { value: new THREE.Vector2(strobe ? 1 : 0, strobe?.duty ?? 0.25) },
    uBloom: { value: pl.bloom ?? (strobe && !handheld ? 1 : 0) },
    ...fxUniforms, uTime: { value: 0 }, uShow: { value: SHOW_ALL }, uSize: { value: pl.sizeM ?? 1.3 }, uColor: { value: color }, uGain: { value: 1 },
    uFlareUp: { value: el.alreadyLit ? 0 : 0.4 }, uInS: { value: inS }, uOutS: { value: outS },
  };
  const mat = new THREE.ShaderMaterial({
    defines: sample ? { VIDEO_FLASH_TRACK: 1 } : {},
    uniforms, vertexShader: flareVertex(handheld), fragmentShader: handheld ? HANDHELD_FS : FLARE_FS,
    transparent: true, depthWrite: false, depthTest: false,
    ...(handheld ? {
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    } : { blending: THREE.AdditiveBlending }),
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = `tifo-${el.id}`;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.layers.set(FX_LAYER);
  // Logical proxy lights (pooled across the whole tifo in buildEffects so forward
  // shaders stay small): one per group of about five flares, at the group's centre.
  const lights: (LogicalPointLight & { ignite: number[]; out: number[] })[] = [];
  const nl = strobe ? 0 : Math.min(4, Math.max(1, Math.round(flares.length / 5))); // flashes cast no light of their own
  for (let k = 0; k < nl; k++) {
    const grp = flares.slice(Math.floor((k / nl) * flares.length), Math.floor(((k + 1) / nl) * flares.length));
    const c = grp.reduce((a, q) => a.add(q.pos), new THREE.Vector3()).divideScalar(grp.length);
    lights.push({
      position: c.add(new THREE.Vector3(0, 0.4, 0)),
      color: color.clone(),
      intensity: 0,
      distance: 32,
      ignite: grp.map((q) => q.ignite),
      out: grp.map((q) => q.out),
    });
  }
  const glare = (pl.sizeM ?? 1.3) / 1.3;
  const lightK = pl.light ?? 1; // `placement.light`: how much of its light the flare puts on the crowd and smoke around it
  let night = true;
  /** Each flare as a light inside volumetric smoke: the same flare-up, flicker and fade as its glow. */
  const volumeLights = (t: number, show: number): VolumeLight[] => {
    if (strobe) return [];
    const contributions = flares.map((q, k) => {
      const lit = THREE.MathUtils.clamp((show - q.ignite) / inS, 0, 1) * THREE.MathUtils.clamp((q.out - show) / outS, 0, 1);
      const fl = 0.78 + 0.22 * Math.sin(t * 23 + k * 1.7) * Math.sin(t * 13.7 + k * 0.5);
      return { pos: q.pos, color, intensity: (night ? 1.1 : 0.25) * glare * lightK * lit * fl, radius: 3.5 * Math.sqrt(glare) };
    });
    if (!handheld || !pts.length) return contributions;
    // The smoke grid is 5 m wide per cell and has a finite light budget. Its old
    // "brightest 64" selection cut holes out of a long crown as the tips flickered.
    // Combine neighbouring hands within one cell for the grid ONLY: hand tips,
    // their cues, and the smoke they emit are still drawn individually.
    const grid: VolumeLight[] = [];
    for (let i=0; i<contributions.length; i++) {
      const a=contributions[i], b=contributions[i+1];
      if (b && a.pos.distanceToSquared(b.pos)<=25) {
        const intensity=a.intensity+b.intensity;
        grid.push({...a,intensity,pos:a.pos.clone().lerp(b.pos,intensity>0?b.intensity/intensity:0.5)});
        i++;
      } else grid.push(a);
    }
    return grid;
  };
  return {
    mesh,
    lights,
    flares,
    color,
    volumeLights,
    update(t: number, show = SHOW_ALL) {
      // Pausing, reopening a deep link or stepping the show must hold the same
      // flashes. Ambient continuous flame flicker retains its original wall clock.
      uniforms.uTime.value = strobe && spec.show ? show : t;
      uniforms.uShow.value = show;
      if (sample && track) {
        const frame = Math.floor(show * track.fps + 1e-6);
        history?.at(frame);
        uniforms.uTracked.value = frame >= 0 && frame < track.frames.length;
        if (uniforms.uTracked.value && frame !== lastFrame) {
          sample.array.fill(0);
          if (show >= (el.from ?? 0) && show < (el.to ?? NEVER_OUT)) {
            for (const id of track.frames[frame]) {
              const k = instanceById[id];
              if (k >= 0) sample.setX(k, 1);
            }
          }
          sample.needsUpdate = true;
        }
        lastFrame = frame;
      }
      lights.forEach((l, k) => {
        const fl = 0.8 + 0.2 * Math.sin(t * 19 + k * 2.3) * Math.sin(t * 11.3 + k);
        const outs = l.out;
        const lit = l.ignite.reduce(
          (a, g, j) => a + THREE.MathUtils.clamp((show - g) / inS, 0, 1) * THREE.MathUtils.clamp((outs[j] - show) / outS, 0, 1), 0);
        // A single proxy is not sixteen co-located lights. For long handheld
        // runs bound its direct spill, or four false floodlights appear on the
        // rear wall. The volume and optical emission still use every source.
        const direct = handheld && pts.length ? Math.min(1, 3 / outs.length) * lit : lit;
        l.intensity = (night ? 45 : 12) * glare * lightK * direct * fl;
      });
    },
    setNight(n: boolean) {
      night = n;
      uniforms.uGain.value = n ? 1 : 0.7;
    },
  };
}

/**
 * Smoke as plumes: every flare in `litBy` and `emitters` smoke pots in the region each send up a
 * stream of puffs that rise fast, slow down, spread and drift with the wind. A puff's state is a
 * function of the show clock alone, so seeking and shared links give the same frame. Puffs are
 * sorted far to near each frame (dense smoke blends wrongly otherwise) and lit: key light from
 * above, ambient, and the flares' red from below by distance.
 */
function buildSmoke(store: SeatStore, spec: TifoSpec, el: TifoElement, voms: Vomitory[], stand: StandSide, flares: Flare[], glowColor: THREE.Color | null) {
  const rg = el.region;
  const f = frameOf(stand);
  const range = spanRange(rg, voms, stand, f);
  const points = rg?.points ?? [];
  const seats = points.length ? [] : seatsWhere(store, stand, f, rg?.rows ?? null, range, rg?.blocks);
  if (!seats.length && !flares.length && !points.length) {
    console.warn(`tifo: smoke ${el.id} has no seats in the ${stand} stand and no flares`);
    return null;
  }
  const density = el.density ?? 0.6;
  const rnd = mulberry32(23 + el.id.length);
  // sources: the flares, plus smoke pots on random seats of the region
  const lat = seats.map((i) => latOf(f, store.position, 3 * i));
  const area = seats.length ? (Math.max(...lat) - Math.min(...lat)) * 12 : 0;
  const pots = el.emitters ?? Math.round((density * area) / 120);
  // each source smokes from when it is lit (show clock): a flare from its ignition, a pot a moment
  // after the element's `from`
  const ign = ignitionOf(spec, el);
  const presence = presenceOf(spec, el);
  const riseOf = (deflt: number) => (el.riseM ? el.riseM * (0.8 + 0.4 * rnd()) : deflt);
  // a plume widens as it climbs: one sent higher than the usual ~11 m spreads in proportion
  const scale = el.scale ?? 1;
  const widen = Math.max(1, (el.riseM ?? 11) / 11) * scale;
  const src: { p: THREE.Vector3; seed: number; h: number; strength: number; ignite: number; out?: number; face?: [number, number] }[] = flares.map((q) => ({
    p: q.pos.clone(), seed: rnd(), h: riseOf(8 + 5 * rnd()), strength: 0.32, ignite: q.burning ? -SHOW_ALL : Math.max(q.ignite, ign),
    out: q.out,
  }));
  // Volumetric smoke samples its own light grid; the per-puff glow channel is
  // only consumed by billboard smoke. Avoid O(puffs × hands) on a long outline.
  const billboardLights = spec.render?.smoke === 'volume' ? [] : flares;
  // measured pots on the ground, each from when it was first seen (after the flares, so the random
  // stream of the seat pots below is the same as without them). A smoke bomb pours out far more
  // than one stream of puffs: three per pot, so its column is as thick as in the derby footage.
  for (const q of points) {
    for (let j = 0; j < 3; j++) {
      src.push({ p: new THREE.Vector3(q.x, 0.5, q.z), seed: rnd(), h: riseOf(9 + 5 * rnd()), strength: 1, ignite: q.from ?? ign });
    }
  }
  for (let k = 0; k < pots && seats.length; k++) {
    const i = seats[Math.floor(rnd() * seats.length)];
    const fw = rg?.forwardM ?? 0; // pots set down in front of the seats (the walkway, the front wall)
    src.push({
      p: new THREE.Vector3(store.position[3 * i] + store.facing[2 * i] * fw, rg?.ground ? 0.5 : store.position[3 * i + 1] + 1.4, store.position[3 * i + 2] + store.facing[2 * i + 1] * fw),
      seed: rnd(), h: riseOf(9 + 5 * rnd()), strength: 1, ignite: el.alreadyLit ? ign : ign + 3 * rnd(),
      face: [store.facing[2 * i], store.facing[2 * i + 1]],
    });
  }
  const M = 26; // puffs alive per source
  const LIFE = 14; // s
  const TAU = 3.2; // s: how quickly the rise slows
  const n = src.length * M;
  const wind = new THREE.Vector3(...(el.wind ?? [0.15, 0, 0.35]));
  const glowR = el.glowRadiusM ?? 3.2; // how far a flare's light carries through the smoke
  const glowK = 1 / (2 * glowR * glowR);
  // per puff constants
  const heading = new Float32Array(n), spread = new Float32Array(n), rot0 = new Float32Array(n), spin = new Float32Array(n), variant = new Float32Array(n);
  // a share of a heavy cloud rolls out low (el.hug): those puffs barely rise and spread further
  const lift = new Float32Array(n).fill(1), roll = new Float32Array(n).fill(1);
  const hug = el.hug ?? 0;
  for (let k = 0; k < n; k++) {
    if (hug > 0 && rnd() < hug) {
      lift[k] = 0.05 + 0.25 * rnd();
      roll[k] = 1.6;
    }
    heading[k] = rnd() * Math.PI * 2;
    spread[k] = 0.2 + 0.35 * rnd();
    rot0[k] = rnd() * Math.PI * 2;
    spin[k] = (rnd() - 0.5) * 0.25;
    variant[k] = Math.floor(rnd() * 4);
  }
  // rolling out over the pitch (el.rollMps): a direction per low puff, within 55° of its pot's facing.
  // Its own random stream, so displays without it keep their puffs exactly.
  const rollV = el.rollMps ?? 0;
  const rollS = el.rollS ?? 3;
  const rollX = new Float32Array(n), rollZ = new Float32Array(n);
  if (rollV > 0) {
    const rr = mulberry32(911 + el.id.length * 7);
    for (let e = 0; e < src.length; e++) {
      const fc = src[e].face;
      for (let j = 0; j < M; j++) {
        const k = e * M + j;
        const a = (rr() - 0.5) * 2 * 0.96, v = rollV * (0.55 + 0.45 * rr());
        if (!fc || lift[k] >= 1) continue;
        const c = Math.cos(a), sn = Math.sin(a);
        rollX[k] = (fc[0] * c - fc[1] * sn) * v;
        rollZ[k] = (fc[0] * sn + fc[1] * c) * v;
      }
    }
  }
  const g = quadGeometry(n);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const aData = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
  const aVariant = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  for (const a of [aPos, aData, aVariant]) a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aPos', aPos);
  g.setAttribute('aData', aData);
  g.setAttribute('aVariant', aVariant);
  const map = puffAtlas();
  const smoke = new THREE.Color(spec.palette.find((p) => p.id === el.colors?.[0])?.color ?? '#e9e6e2');
  const uniforms = {
    ...fxUniforms,
    uMap: { value: map }, uLightDir: { value: new THREE.Vector3(0, 1, 0) },
    uKey: { value: new THREE.Color(0.55, 0.55, 0.58) }, uAmbient: { value: new THREE.Color(0.18, 0.18, 0.2) },
    uSmoke: { value: smoke }, uGlowColor: { value: glowColor ?? new THREE.Color(0) }, uGlowGain: { value: 1.6 }, uGlowMix: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: SMOKE_VS, fragmentShader: SMOKE_FS, transparent: true, depthWrite: false, depthTest: false });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = `tifo-${el.id}`;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.layers.set(FX_LAYER);
  const P = new Float32Array(n * 3), D = new Float32Array(n * 4), depth = new Float32Array(n);
  const order = new Uint32Array(n);
  const key = new THREE.Vector3(0.25, 1, -0.15).normalize(); // floodlights from the roof, toward the pitch
  const camPos = new THREE.Vector3(), camDir = new THREE.Vector3();
  let time = 0;
  let showTime = SHOW_ALL;
  let night = true;
  let simulated = NaN;
  let simulatedShow = NaN;
  function simulate(t: number, show: number) {
    const here = presence(show);
    for (let e = 0; e < src.length; e++) {
      const s = src[e];
      const burning = show - s.ignite; // a puff older than this was "born" before the source was lit
      for (let j = 0; j < M; j++) {
        const k = e * M + j;
        const age = (((t / LIFE + j / M + s.seed) % 1) + 1) % 1 * LIFE;
        const rise = s.h * lift[k] * (1 - Math.exp(-age / TAU));
        const r = spread[k] * Math.sqrt(age) * 1.4 * widen * roll[k];
        const out = rollV > 0 ? rollS * (1 - Math.exp(-age / rollS)) : 0;
        const x = s.p.x + Math.cos(heading[k]) * r + wind.x * age + rollX[k] * out;
        const y = s.p.y + rise + wind.y * age;
        const z = s.p.z + Math.sin(heading[k]) * r + wind.z * age + rollZ[k] * out;
        P[3 * k] = x; P[3 * k + 1] = y; P[3 * k + 2] = z;
        let glow = 0;
        for (const q of billboardLights) glow += Math.exp(-((q.pos.x - x) ** 2 + (q.pos.y - y) ** 2 + (q.pos.z - z) ** 2) * glowK);
        const fadeIn = THREE.MathUtils.smoothstep(age, 0, 0.7);
        const fadeOut = 1 - THREE.MathUtils.smoothstep(age, LIFE * 0.55, LIFE);
        D[4 * k] = (1.9 + 1.2 * Math.sqrt(age)) * scale; // size grows as it spreads
        // Test the birth time: existing smoke keeps drifting after the hand goes dark,
        // but the extinguished flare cannot keep producing new packets.
        D[4 * k + 1] = age > burning || show - age >= (s.out ?? Infinity) ? 0 : (Math.min(1, density * 0.95 * s.strength) * fadeIn * fadeOut * here) / (1 + 0.05 * age);
        D[4 * k + 2] = Math.min(1.5, glow);
        D[4 * k + 3] = rot0[k] + spin[k] * age;
      }
    }
  }
  mesh.onBeforeRender = (_r, _s, camera) => {
    if (time !== simulated || showTime !== simulatedShow) {
      simulate(time, showTime);
      simulated = time;
      simulatedShow = showTime;
    }
    camera.getWorldPosition(camPos);
    camera.getWorldDirection(camDir);
    for (let k = 0; k < n; k++) {
      depth[k] = (P[3 * k] - camPos.x) * camDir.x + (P[3 * k + 1] - camPos.y) * camDir.y + (P[3 * k + 2] - camPos.z) * camDir.z;
      order[k] = k;
    }
    order.sort((a, b) => depth[b] - depth[a]);
    const ap = aPos.array as Float32Array, ad = aData.array as Float32Array, av = aVariant.array as Float32Array;
    for (let o = 0; o < n; o++) {
      const k = order[o];
      ap[3 * o] = P[3 * k]; ap[3 * o + 1] = P[3 * k + 1]; ap[3 * o + 2] = P[3 * k + 2];
      ad[4 * o] = D[4 * k]; ad[4 * o + 1] = D[4 * k + 1]; ad[4 * o + 2] = D[4 * k + 2]; ad[4 * o + 3] = D[4 * k + 3];
      av[o] = variant[k];
    }
    aPos.needsUpdate = aData.needsUpdate = aVariant.needsUpdate = true;
    uniforms.uLightDir.value.copy(key).transformDirection(camera.matrixWorldInverse);
  };
  const puffs: PuffSet = {
    n, P, D, color: smoke,
    refresh(t: number, show: number) {
      if (t === simulated && show === simulatedShow) return false;
      simulate(t, show);
      simulated = t;
      simulatedShow = show;
      return true;
    },
  };
  return {
    mesh,
    map,
    puffs,
    wind,
    update(t: number, show = SHOW_ALL) {
      time = t;
      showTime = show;
    },
    setNight(nt: boolean) {
      night = nt;
      // in the scene's own units: the sun (6.0, exposure 0.5) lights a white surface to about 1.9;
      // the floodlights at night (exposure 0.9) to about 0.6 (render/scene.ts setLight)
      uniforms.uKey.value.setRGB(night ? 0.62 : 1.75, night ? 0.61 : 1.72, night ? 0.62 : 1.62);
      uniforms.uAmbient.value.setRGB(night ? 0.4 : 0.85, night ? 0.4 : 0.88, night ? 0.42 : 0.95);
      uniforms.uGlowGain.value = night ? 1.7 : 0.6;
      uniforms.uGlowMix.value = night ? 1 : 0.25;
    },
  };
}

// ── fireworks: aerial shells, launched from behind the stand, bursting over it ──
const FW_VS = /* glsl */ `
  uniform float uShow;
  uniform float uGravity;
  attribute vec4 aShell;    // launch time, burst time, star life (s), style (0 peony, 1 crackle, 2 trail)
  attribute vec3 aLaunch;
  attribute vec3 aBurst;
  attribute vec4 aStar;     // where drag stops it, from the burst (m), seed
  attribute vec3 aColor;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vBright;
  varying float vStyle;
  // a star's position at age s after the burst: thrown out fast, slowed by drag, falling
  vec3 starAt(float age) {
    float tau = aShell.w > 0.5 ? 0.45 : 0.32;
    float out_ = 1.0 - exp(-age / tau);
    return aBurst + aStar.xyz * out_ - vec3(0.0, uGravity * (age - tau * out_) * 0.9, 0.0);
  }
  vec3 shellAt(float t) {
    // the shell climbs fast and slows toward its burst height
    float k = clamp((t - aShell.x) / max(0.05, aShell.y - aShell.x), 0.0, 1.0);
    float e = 1.0 - (1.0 - k) * (1.0 - k);
    return mix(aLaunch, aBurst, e);
  }
  void main() {
    float style = aShell.w;
    vStyle = style;
    vColor = aColor;
    vec3 a, b;
    float bright, width;
    if (style > 1.5) {
      // the rising shell: a short spark tail, from launch to burst
      float t = uShow;
      bright = step(aShell.x, t) * step(t, aShell.y);
      a = shellAt(t);
      b = shellAt(t - 0.09);
      width = 0.35;
    } else {
      float age = uShow - aShell.y;
      float life = aShell.z * (0.75 + 0.5 * fract(aStar.w * 7.31));
      float alive = step(0.0, age) * step(age, life);
      // bright at the burst, then burning down; crackle sparks twinkle and pop on late
      bright = alive * (1.0 - smoothstep(life * 0.45, life, age)) * (1.0 + 2.5 * exp(-age * 9.0));
      if (style > 0.5) {
        bright *= step(0.35 + 0.5 * fract(aStar.w * 3.7), age / life + 0.35) * (0.4 + 0.6 * step(0.5, fract(age * 14.0 + aStar.w * 9.0)));
      }
      a = starAt(age);
      // the camera's exposure draws a moving star as a streak behind it
      b = starAt(max(0.0, age - (style > 0.5 ? 0.02 : 0.07)));
      width = style > 0.5 ? 0.22 : 0.3;
    }
    vBright = bright;
    vec4 ma = modelViewMatrix * vec4(a, 1.0);
    vec4 mb = modelViewMatrix * vec4(b, 1.0);
    vec2 d = ma.xy - mb.xy;
    float len = length(d);
    vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    vec2 perp = vec2(-dir.y, dir.x);
    // position.x: -0.5 tail → 0.5 head (padded by the star's width), position.y: across
    vec4 mv = mix(mb, ma, position.x + 0.5);
    mv.xy += dir * position.x * width * 2.0 + perp * position.y * width * 2.0;
    gl_Position = bright > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
    vUv = uv;
  }`;
const FW_FS = /* glsl */ `
  ${FX_DEPTH_GLSL}
  uniform float uGain;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vBright;
  varying float vStyle;
  void main() {
    float across = abs(vUv.y - 0.5) * 2.0;
    float along = vUv.x;                     // 0 tail, 1 head
    float core = exp(-across * across * 10.0);
    float tail = vStyle > 1.5 ? along : mix(0.25, 1.0, along);
    vec3 c = mix(vColor, vec3(1.0, 0.96, 0.88), core * 0.55) * core * tail * vBright * uGain * 2.2;
    c *= fxSoft(1.5);
    if (max(c.r, max(c.g, c.b)) < 0.004) discard;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/**
 * Aerial shells (kind `fireworks`): each listed shell rises from behind the stand and bursts at its
 * time on the show clock, somewhere in the measured height and lateral range (seeded, so the same
 * every time), into a sphere of streaking stars (peony) or a cloud of twinkling sparks (crackle).
 * Positions are a function of the show clock in the vertex shader. Without a show they repeat.
 * One light flashes at the latest burst, so the stand under it lights up with each.
 */
function buildFireworks(store: SeatStore, spec: TifoSpec, el: TifoElement, stand: StandSide) {
  const fw = el.fireworks;
  if (!fw?.shells.length) return null;
  const f = frameOf(stand);
  // the stand's back: its deepest seat
  let back = -Infinity;
  for (let i = 0; i < store.count; i++) if (store.stand[i] === stand) back = Math.max(back, depthOf(f, store.position, 3 * i));
  const behind = back + (fw.behindM ?? 6);
  const rnd = mulberry32(97 + el.id.length * 31);
  const colorOf = (id: string | undefined, k: number) => {
    const ids = el.colors?.length ? el.colors : ['flare'];
    const pid = id ?? ids[k % ids.length];
    return new THREE.Color(spec.palette.find((p) => p.id === pid)?.color ?? '#ffcf7a');
  };
  const STARS = 72, CRACKLE = 140;
  const rows: { shell: number[]; launch: number[]; burst: number[]; star: number[]; color: number[] }[] = [];
  const bursts: { t: number; pos: THREE.Vector3; color: THREE.Color }[] = [];
  fw.shells.forEach((sh, k) => {
    const style = sh.style === 'crackle' ? 1 : 0;
    const h = fw.heightM[0] + (fw.heightM[1] - fw.heightM[0]) * rnd();
    const s = fw.alongM[0] + (fw.alongM[1] - fw.alongM[0]) * rnd();
    const R = fw.radiusM[0] + (fw.radiusM[1] - fw.radiusM[0]) * rnd();
    const burst = [0, 0, 0], launch = [0, 0, 0];
    world(f, behind - 4 + 8 * rnd(), h, s, burst, 0);
    world(f, behind, 2, s + (rnd() - 0.5) * 6, launch, 0);
    const rise = 1.1 + 0.4 * rnd();
    const color = colorOf(sh.color, k);
    // small cake shells: the stars burn out within about a second (the footage: 0.5–1.2 s)
    const life = style ? 1.2 : 0.9 + 0.4 * rnd();
    bursts.push({ t: sh.t, pos: new THREE.Vector3(...burst), color });
    rows.push({ shell: [sh.t - rise, sh.t, life, 2], launch, burst, star: [0, 0, 0, rnd()], color: color.toArray() });
    const n = style ? CRACKLE : STARS;
    for (let j = 0; j < n; j++) {
      // even directions over the sphere (Fibonacci), each star's speed a little different
      const y = 1 - (2 * (j + 0.5)) / n;
      const r = Math.sqrt(1 - y * y);
      const phi = j * 2.399963 + rnd() * 0.3;
      const sp = R * (style ? 0.35 + 0.65 * rnd() : 0.85 + 0.3 * rnd());
      rows.push({ shell: [sh.t - rise, sh.t, life, style], launch, burst, star: [Math.cos(phi) * r * sp, y * sp, Math.sin(phi) * r * sp, rnd()], color: color.toArray() });
    }
  });
  const g = quadGeometry(rows.length);
  const attr = (name: string, size: number, pick: (r: (typeof rows)[number]) => number[]) =>
    g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(rows.flatMap(pick)), size));
  attr('aShell', 4, (r) => r.shell);
  attr('aLaunch', 3, (r) => r.launch);
  attr('aBurst', 3, (r) => r.burst);
  attr('aStar', 4, (r) => r.star);
  attr('aColor', 3, (r) => r.color);
  const uniforms = { ...fxUniforms, uShow: { value: 0 }, uGravity: { value: 1.4 }, uGain: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: FW_VS, fragmentShader: FW_FS,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = `tifo-${el.id}`;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.layers.set(FX_LAYER);
  const light: LogicalPointLight = {
    position: new THREE.Vector3(),
    color: new THREE.Color(0xffffff),
    intensity: 0,
    distance: 90,
  };
  let night = true;
  const first = Math.min(...fw.shells.map((q) => q.t)) - 2;
  const last = Math.max(...fw.shells.map((q) => q.t)) + 3;
  return {
    mesh,
    light,
    update(t: number, show = SHOW_ALL) {
      // without a show (or before Play), the volley repeats on the animation clock
      const clock = show >= SHOW_ALL ? first + (t % (last - first)) : show;
      uniforms.uShow.value = clock;
      let flash = 0;
      for (const b of bursts) {
        const age = clock - b.t;
        if (age < 0 || age > 1.5) continue;
        const k = Math.exp(-age * 3.2);
        if (k > flash) {
          flash = k;
          light.position.copy(b.pos);
          light.color.copy(b.color);
        }
      }
      light.intensity = (night ? 900 : 120) * flash;
    },
    setNight(n: boolean) {
      night = n;
      uniforms.uGain.value = n ? 1 : 0.45;
    },
  };
}

export function buildEffects(store: SeatStore, spec: TifoSpec, voms: Vomitory[], tracks?: ReadonlyMap<string, TifoFlashTrack>, quality: Quality = 'auto'): TifoEffects {
  const group = new THREE.Group();
  group.name = 'tifo-effects';
  const standOf = (el: TifoElement) => el.stand ?? spec.stands[0];
  const parts: { update(t: number, show?: number): void; setNight?(n: boolean): void }[] = [];
  const logicalLights: LogicalPointLight[] = [];
  const textures: THREE.Texture[] = [];
  const pyro = new Map<string, NonNullable<ReturnType<typeof buildPyro>>>();
  for (const el of spec.elements) {
    if (el.kind === 'streamers') {
      const s = buildStreamers(store, spec, el, voms, standOf(el));
      if (s) {
        group.add(s.mesh);
        parts.push(s);
      }
    } else if (el.kind === 'pyro') {
      const p = buildPyro(store, spec, el, voms, standOf(el), tracks?.get(el.id));
      if (p) {
        group.add(p.mesh);
        logicalLights.push(...p.lights);
        parts.push(p);
        pyro.set(el.id, p);
      }
    } else if (el.kind === 'fireworks') {
      const fw = buildFireworks(store, spec, el, standOf(el));
      if (fw) {
        group.add(fw.mesh);
        logicalLights.push(fw.light);
        parts.push(fw);
      }
    }
  }
  const lightPool = createTifoLightPool(logicalLights, tifoLightBudget(quality));
  if (lightPool.lights.length) group.add(...lightPool.lights);
  // smoke as a lit volume (render.smoke "volume", src/tifo/smoke-volume.ts), or as billboard puffs
  const volumeMode = spec.render?.smoke === 'volume';
  const puffSets: PuffSet[] = [];
  const winds: THREE.Vector3[] = [];
  for (const el of spec.elements) {
    if (el.kind !== 'smoke') continue;
    const lit = (el.litBy ?? []).map((id) => pyro.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
    const s = buildSmoke(store, spec, el, voms, standOf(el), lit.flatMap((p) => p.flares), lit[0]?.color ?? null);
    if (!s) continue;
    textures.push(s.map);
    if (volumeMode) {
      puffSets.push(s.puffs);
      winds.push(s.wind);
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
    } else {
      group.add(s.mesh);
      parts.push(s);
    }
  }
  let volume: ReturnType<typeof createSmokeVolume> = null;
  if (volumeMode && puffSets.length) {
    const flareSets = [...pyro.values()];
    const wind = winds.reduce((a, w) => a.add(w), new THREE.Vector3()).divideScalar(winds.length);
    volume = createSmokeVolume(puffSets, (t, show) => flareSets.flatMap((p) => p.volumeLights(t, show)), wind);
    if (volume) {
      group.add(volume.mesh);
      parts.push(volume);
    } else console.warn('tifo: no stage for volumetric smoke');
  }
  let fxCount = 0;
  group.traverse((o) => {
    if (o.layers.isEnabled(FX_LAYER)) fxCount++;
  });
  fxLayer.users += fxCount;
  return {
    group,
    update: (t, show = SHOW_ALL) => {
      parts.forEach((p) => p.update(t, show));
      lightPool.sync();
    },
    setNight: (n) => parts.forEach((p) => p.setNight?.(n)),
    dispose: () => {
      fxLayer.users -= fxCount;
      fxCount = 0;
      group.removeFromParent();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
        if (o instanceof THREE.PointLight) o.dispose();
      });
      textures.forEach((t) => t.dispose());
      volume?.dispose();
    },
  };
}
