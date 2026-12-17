import type { SeatStore } from '../../geometry/seatplan';
import type { Vomitory } from '../../geometry/vomitories';
import type { StadiumSpec, StandSide } from '../../spec/types';
import type { TifoBannerMesh } from '../types';
import type { ProceduralBannerSpec } from './schema';
import { depthOf, latOf, resolveWhereSeats, standFrame, toWorld, viewerLeftIsMinS } from './stand-address';

const median = (arr: number[]): number => {
  if (!arr.length) return Number.NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[s.length >> 1];
};

function smooth1d(values: number[], radiusCells: number): number[] {
  const n = values.length;
  const r = Math.max(1, Math.round(radiusCells));
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let wSum = 0;
    const lo = Math.max(0, i - r * 2);
    const hi = Math.min(n - 1, i + r * 2);
    for (let j = lo; j <= hi; j++) {
      const z = (j - i) / radiusCells;
      const w = Math.exp(-0.5 * z * z);
      sum += values[j] * w;
      wSum += w;
    }
    out[i] = wSum > 0 ? sum / wSum : values[i];
  }
  return out;
}

function interp1d(xs: number[], ys: number[], x: number): number {
  if (!xs.length) return 0;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  const dx = xs[hi] - xs[lo];
  const t = dx > 1e-9 ? (x - xs[lo]) / dx : 0;
  return ys[lo] + (ys[hi] - ys[lo]) * t;
}

function buildQuadGridMesh(opts: {
  elementId: string;
  kind: 'dropBanner' | 'frontBanner' | 'manuela';
  stand: StandSide;
  s0: number;
  s1: number;
  t0: number;
  t1: number;
  stepM: number;
  pointAt: (s: number, t: number) => [number, number, number];
  supportAt: (s: number, t: number) => number;
}): TifoBannerMesh {
  const { elementId, kind, stand, s0, s1, t0, t1, stepM, pointAt, supportAt } = opts;
  const width = Math.max(0.5, s1 - s0);
  const length = Math.max(0.5, t1 - t0);
  const ns = Math.max(4, Math.min(96, Math.ceil(width / stepM) + 1));
  const nt = Math.max(4, Math.min(64, Math.ceil(length / stepM) + 1));

  const leftIsMinS = viewerLeftIsMinS(stand);
  const positions: number[] = [];
  const uvs: number[] = [];
  const st: number[] = [];
  const support: number[] = [];

  let minY = Infinity;
  let maxY = -Infinity;

  for (let j = 0; j < nt; j++) {
    const vf = j / (nt - 1);
    const t = t0 + vf * (t1 - t0);
    for (let i = 0; i < ns; i++) {
      const sf = i / (ns - 1);
      const s = s0 + sf * (s1 - s0);
      const [x, y, z] = pointAt(s, t);
      positions.push(x, y, z);
      // U runs 0..1 left->right as seen from the pitch center so uploaded artwork and Hebrew text never mirror.
      const u = leftIsMinS ? sf : 1 - sf;
      uvs.push(u, vf);
      st.push(s - s0, t - t0);
      support.push(supportAt(s, t));
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  // Wind every quad so its normal faces the viewer on the pitch (cloth.ts draws artwork on the front face).
  // For sloped overhead dropBanners, bias the viewer vector upward (+35 m) so shallow rakes always face UP & pitchward
  // rather than flipping downward into the seats.
  const viewY = kind === 'dropBanner' ? 35 : 0;
  const indices: number[] = [];
  for (let j = 0; j < nt - 1; j++) {
    for (let i = 0; i < ns - 1; i++) {
      const a = j * ns + i;
      const b = a + 1;
      const d = (j + 1) * ns + i;
      const c = d + 1;

      const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
      const bx = positions[b * 3] - ax, by = positions[b * 3 + 1] - ay, bz = positions[b * 3 + 2] - az;
      const dx = positions[d * 3] - ax, dy = positions[d * 3 + 1] - ay, dz = positions[d * 3 + 2] - az;
      const nx = by * dz - bz * dy;
      const ny = bz * dx - bx * dz;
      const nz = bx * dy - by * dx;
      const dot = nx * -ax + ny * (viewY - ay) + nz * -az;
      if (dot >= 0) {
        indices.push(a, b, c, a, c, d);
      } else {
        indices.push(a, c, b, a, d, c);
      }
    }
  }

  return {
    element: elementId,
    kind,
    texture: '',
    size: {
      widthM: Math.round(width * 10) / 10,
      lengthM: Math.round(length * 10) / 10,
      bottomY: Math.round(minY * 10) / 10,
      topY: Math.round(maxY * 10) / 10,
    },
    positions,
    uvs,
    st,
    support,
    indices,
  };
}

export interface ProceduralBannerResult {
  mesh: TifoBannerMesh | null;
  ropes?: [number, number, number, number, number, number][];
  warnings: string[];
}

/**
 * Synthesize a procedural TifoBannerMesh directly from SeatStore + StadiumSpec.
 * - `dropBanner`: smoothed monotone rake-conforming sheet over the selected seats, clearing capo platforms.
 * - `frontBanner` / `manuela`: vertical rail/fence-following sheet along the front edge of the selected span.
 */
export function buildProceduralBannerMesh(
  spec: StadiumSpec,
  store: SeatStore,
  voms: readonly Vomitory[],
  elementId: string,
  kind: 'dropBanner' | 'frontBanner' | 'manuela',
  cfg: ProceduralBannerSpec,
): ProceduralBannerResult {
  const f = standFrame(cfg.stand);
  const sel = resolveWhereSeats(store, voms, cfg.stand, {
    ...(cfg.where ?? {}),
    ...(cfg.rows ? { rows: cfg.rows } : {}),
  });

  if (sel.seats.length < 4) {
    return {
      mesh: null,
      warnings: [...sel.warnings, `Banner "${elementId}" needs at least 4 seats in its span (matched ${sel.seats.length})`],
    };
  }

  const s0 = sel.s0;
  const s1 = sel.s1;
  if (s1 - s0 < 1.0) {
    return {
      mesh: null,
      warnings: [...sel.warnings, `Banner "${elementId}" lateral span is too narrow (${(s1 - s0).toFixed(2)} m)`],
    };
  }

  const mount = cfg.mount ?? (kind === 'dropBanner' ? 'rake' : kind === 'manuela' && (cfg.heightM ?? 0) >= 6 ? 'vertical' : 'rail');
  if (mount === 'vertical') {
    return buildVerticalHoistedSheet(store, f, elementId, cfg, sel.seats, s0, s1, sel.warnings);
  }
  if (mount === 'rail') {
    return buildFrontSheet(spec, store, f, elementId, kind === 'dropBanner' ? 'frontBanner' : kind, cfg, sel.seats, s0, s1, sel.warnings);
  }
  return buildDropSheet(spec, store, voms, f, elementId, cfg, sel.seats, s0, s1, sel.warnings);
}

/**
 * Vertical hoisted pulley banner (Israeli ultras "Manuela" — e.g. "אולטראס הפועל ובניו", "באים לטרוף!", "תפרקו אותם!").
 * Stands plumb vertical just in front of row 1, rising 10–24 m straight up on hoist ropes anchored back into the upper tier.
 */
function buildVerticalHoistedSheet(
  store: SeatStore,
  f: ReturnType<typeof standFrame>,
  elementId: string,
  cfg: ProceduralBannerSpec,
  seats: number[],
  s0: number,
  s1: number,
  warnings: string[],
): ProceduralBannerResult {
  // Measure the true pitch-facing frontmost depth across ALL seats in the span (using minDepth, NOT
  // median of row<=3 — upper tiers also number rows from 1, which previously pushed the Manuela 3m back
  // behind the lower front rows so fans stood in front of the cloth!).
  let minDepth = Infinity;
  let maxDepth = -Infinity;
  let maxSeatY = -Infinity;
  const allYs: number[] = [];
  for (const i of seats) {
    const d = depthOf(f, store.position, i * 3);
    const y = store.position[i * 3 + 1];
    if (d < minDepth) minDepth = d;
    if (d > maxDepth) maxDepth = d;
    if (y > maxSeatY) maxSeatY = y;
    allYs.push(y);
  }
  allYs.sort((a, b) => a - b);
  // 2nd-percentile lowest seat height anchors to the true front parapet rail (even when curved/overhanging
  // upper wings sit slightly closer in depth than the lower front row).
  const frontY = allYs.length ? allYs[Math.min(allYs.length - 1, Math.floor(allYs.length * 0.02))] : 1.0;
  // Hang cleanly in front of the frontmost seat row (+ raised fan arms & wind billow) right above the front fence rail
  const planeD = minDepth - (cfg.inFrontM ?? 0.95);
  const baseY = Math.max(1.45, frontY + (cfg.bottomOffsetM ?? 0.45));
  const heightM = cfg.heightM ?? 18.0;
  const t0 = baseY;
  const t1 = baseY + heightM;

  // Center full-stand vertical Manuelas symmetrically over the pitch centerline / goalposts (s = 0)
  // so asymmetric corner blocks never push the Manuela off-center to the left or right!
  let effS0 = s0;
  let effS1 = s1;
  if (!cfg.where?.spanU && s0 < 0 && s1 > 0) {
    let standTotal = 0;
    for (let i = 0; i < store.count; i++) if (store.stand[i] === cfg.stand) standTotal++;
    if (seats.length >= standTotal * 0.8) {
      const symHalf = Math.min(Math.abs(s0), Math.abs(s1));
      if (symHalf >= 12) {
        effS0 = -symHalf;
        effS1 = symHalf;
      }
    }
  }

  // Use kind: 'dropBanner' on the emitted mesh so render.ts applies natural hanging-cloth folds & wind sway
  const mesh = buildQuadGridMesh({
    elementId,
    kind: 'dropBanner',
    stand: cfg.stand,
    s0: effS0,
    s1: effS1,
    t0,
    t1,
    stepM: 0.45,
    pointAt: (s, t) => toWorld(f, planeD, t, s),
    // Top edge hangs from hoist cable, bottom edge held by front-row hands; middle billows softly in the wind
    supportAt: (_s, t) => {
      const topDist = t1 - t;
      const botDist = t - t0;
      const topPin = Math.max(0, 1 - topDist / 1.4);
      const botPin = Math.max(0, 1 - botDist / 1.2) * 0.85;
      return Math.max(topPin, botPin);
    },
  });

  // Authentic floodlit hoist cables running from the top cable bar back into the upper tier
  const ropes: [number, number, number, number, number, number][] = [];
  const ropeCount = Math.max(5, Math.min(10, Math.round((effS1 - effS0) / 4.2)));
  const anchorD = Math.max(planeD + 10, maxDepth - 2);
  const anchorY = Math.max(baseY + 6, Math.min(t1 - 4, maxSeatY * 0.72));
  for (let k = 0; k < ropeCount; k++) {
    const frac = ropeCount === 1 ? 0.5 : k / (ropeCount - 1);
    const s = effS0 + frac * (effS1 - effS0);
    // Slight catenary cable sag across the top bar
    const sag = 0.55 * (1 - (2 * frac - 1) ** 2);
    const [x0, y0, z0] = toWorld(f, planeD, t1 - sag, s);
    const [x1, y1, z1] = toWorld(f, anchorD, anchorY, s);
    ropes.push([x0, y0, z0, x1, y1, z1]);
  }
  // Horizontal top suspension cable spanning slightly past both ends
  const [lx, ly, lz] = toWorld(f, planeD, t1 + 0.3, effS0 - 2.5);
  const [rx, ry, rz] = toWorld(f, planeD, t1 + 0.3, effS1 + 2.5);
  ropes.push([lx, ly, lz, rx, ry, rz]);

  return { mesh, ropes, warnings };
}

function buildFrontSheet(
  spec: StadiumSpec,
  store: SeatStore,
  f: ReturnType<typeof standFrame>,
  elementId: string,
  kind: 'frontBanner' | 'manuela',
  cfg: ProceduralBannerSpec,
  seats: number[],
  s0: number,
  s1: number,
  warnings: string[],
): ProceduralBannerResult {
  // Find the front-most seat depth & height per lateral bin across [s0, s1]
  const binCount = Math.max(8, Math.min(48, Math.ceil((s1 - s0) / 1.0)));
  const binW = (s1 - s0) / binCount;
  const rawBinS: number[] = [];
  const rawBinD: number[] = [];
  const rawBinY: number[] = [];

  for (let b = 0; b < binCount; b++) {
    const lo = s0 + b * binW - binW * 0.5;
    const hi = s0 + (b + 1) * binW + binW * 0.5;
    const ds: number[] = [];
    const ys: number[] = [];
    for (const i of seats) {
      const s = latOf(f, store.position, i * 3);
      if (s < lo || s > hi) continue;
      ds.push(depthOf(f, store.position, i * 3));
      ys.push(store.position[i * 3 + 1]);
    }
    if (!ds.length) continue;
    ds.sort((a, b2) => a - b2);
    ys.sort((a, b2) => a - b2);
    // 5th percentile picks the true front row cleanly without stray outliers
    const k = Math.min(ds.length - 1, Math.floor(ds.length * 0.05));
    rawBinS.push(s0 + (b + 0.5) * binW);
    rawBinD.push(ds[k]);
    rawBinY.push(ys[k]);
  }

  if (rawBinS.length < 2) {
    return { mesh: null, warnings: [...warnings, `Banner "${elementId}" could not sample front row curve`] };
  }

  // Prevent zig-zagging across a lower-tier / upper-tier cliff (e.g. Bloomfield north blocks 311-312 vs 214):
  // split into contiguous runs where adjacent bins stay within 2.5m depth and 1.8m height, and pick the front-most
  // (lowest depth) substantial run (or longest run if depths are similar).
  const runs: number[][] = [[0]];
  for (let i = 1; i < rawBinS.length; i++) {
    const jumpD = Math.abs(rawBinD[i] - rawBinD[i - 1]);
    const jumpY = Math.abs(rawBinY[i] - rawBinY[i - 1]);
    if (jumpD > 2.5 || jumpY > 1.8) runs.push([i]);
    else runs[runs.length - 1].push(i);
  }
  const substantial = runs.filter((r) => r.length >= 4);
  const chosenRun = (substantial.length ? substantial : runs).sort((a, b) => {
    const meanYa = a.reduce((acc, idx) => acc + rawBinY[idx], 0) / a.length;
    const meanYb = b.reduce((acc, idx) => acc + rawBinY[idx], 0) / b.length;
    const meanDa = a.reduce((acc, idx) => acc + rawBinD[idx], 0) / a.length;
    const meanDb = b.reduce((acc, idx) => acc + rawBinD[idx], 0) / b.length;
    // Across a true vertical tier cliff (e.g. lower vs upper tier), prefer the front-most lower rail;
    // along a curved single-tier bowl (e.g. Sammy Ofer upper balcony), prefer the longest continuous span.
    if (Math.abs(meanYa - meanYb) > 2.5 && Math.abs(meanDa - meanDb) > 2.0) return meanDa - meanDb;
    return b.length - a.length;
  })[0];

  const binS = chosenRun.map((i) => rawBinS[i]);
  const binD = chosenRun.map((i) => rawBinD[i]);
  const binY = chosenRun.map((i) => rawBinY[i]);
  const clampedS0 = Math.max(s0, binS[0] - binW * 0.5);
  const clampedS1 = Math.min(s1, binS[binS.length - 1] + binW * 0.5);

  const smoothD = smooth1d(binD, 1.5);
  const smoothY = smooth1d(binY, 1.5);
  const inFrontM = cfg.inFrontM ?? (kind === 'manuela' ? 0.55 : 0.45);
  const heightM = cfg.heightM ?? (kind === 'manuela' ? 1.5 : 2.6);
  const bottomOffsetM = cfg.bottomOffsetM ?? (kind === 'manuela' ? -0.35 : -0.4);
  const baseY = Math.max(0.35, median(smoothY) + bottomOffsetM);

  // Check if a supporter fence runs along this stand & overlaps our lateral span; only clamp lower-tier
  // banners against pitch-level fences so upper-tier balcony banners stay flush on their own parapet.
  const fences =
    baseY < 6.0
      ? (spec.structures.supporterFences ?? [])
          .filter((fn) => fn.top?.length >= 2 && depthOf(f, fn.top[0], 0) > 10)
          .map((fn) => {
            const pts = fn.top
              .map((p) => ({ s: latOf(f, p, 0), d: depthOf(f, p, 0) }))
              .sort((a, b) => a.s - b.s);
            return {
              sMin: pts[0].s,
              sMax: pts[pts.length - 1].s,
              xs: pts.map((p) => p.s),
              ds: pts.map((p) => p.d),
            };
          })
      : [];

  const depthAt = (s: number): number => {
    let d = interp1d(binS, smoothD, s) - inFrontM;
    for (const fn of fences) {
      if (s >= fn.sMin - 0.5 && s <= fn.sMax + 0.5) {
        const fd = interp1d(fn.xs, fn.ds, s) - 0.18;
        if (fd < d) d = fd;
      }
    }
    return d;
  };

  const t0 = baseY;
  const t1 = baseY + heightM;
  const heldTopM = kind === 'manuela' ? 0.35 : 0.4;

  const mesh = buildQuadGridMesh({
    elementId,
    kind,
    stand: cfg.stand,
    s0: clampedS0,
    s1: clampedS1,
    t0,
    t1,
    stepM: 0.4,
    pointAt: (s, t) => toWorld(f, depthAt(s), t, s),
    supportAt: (_s, t) => Math.max(0, Math.min(1, 1 - (t1 - t) / heldTopM)),
  });

  return { mesh, warnings };
}

function buildDropSheet(
  spec: StadiumSpec,
  store: SeatStore,
  voms: readonly Vomitory[],
  f: ReturnType<typeof standFrame>,
  elementId: string,
  cfg: ProceduralBannerSpec,
  seats: number[],
  s0: number,
  s1: number,
  warnings: string[],
): ProceduralBannerResult {
  // Standing fans hold an overhead pull-up banner cleanly above raised hands & waving flags (~2.55 m above treads).
  const heldM = cfg.heldM ?? 2.55;
  const hangM = cfg.hangM ?? 0.65;

  // If the selection mixes a small lower-tier sliver (e.g. Bloomfield front boxes 214-216 behind the goal)
  // with the main upper terrace (311-318), drape over the main contiguous tier so the bottom hem forms
  // one clean curved arc instead of dipping down in the center.
  let activeSeats = seats;
  const blockCounts = new Map<string, { seats: number[]; maxY: number; minY: number }>();
  for (const i of seats) {
    const bName = store.sections[store.section[i]].name;
    const y = store.position[i * 3 + 1];
    let entry = blockCounts.get(bName);
    if (!entry) {
      entry = { seats: [], maxY: -Infinity, minY: Infinity };
      blockCounts.set(bName, entry);
    }
    entry.seats.push(i);
    if (y > entry.maxY) entry.maxY = y;
    if (y < entry.minY) entry.minY = y;
  }
  if (blockCounts.size >= 3) {
    const allMaxY = Math.max(...[...blockCounts.values()].map((b) => b.maxY));
    const lowTier: number[] = [];
    const mainTier: number[] = [];
    for (const b of blockCounts.values()) {
      if (b.maxY < allMaxY - 3.2) lowTier.push(...b.seats);
      else mainTier.push(...b.seats);
    }
    if (lowTier.length > 0 && mainTier.length >= seats.length * 0.65) {
      activeSeats = mainTier;
    }
  }

  // Sample per lateral column so curved bowls (Bloomfield north/south, Sammy Ofer, Teddy) follow the TRUE
  // sloped 3D stand rake instead of collapsing corner depth onto center depth into a flat horizontal ceiling!
  const colCount = Math.max(8, Math.min(48, Math.ceil((s1 - s0) / 1.8)));
  const colW = (s1 - s0) / colCount;
  const nR = 10; // normalized depth samples per column from front (0) to back (1)

  const colS: number[] = [];
  const colD: number[][] = [];
  const colY: number[][] = [];
  const colLen: number[] = [];

  // Precompute capo platform clearance boxes in (s, d, topY)
  const capoBoxes: { sMin: number; sMax: number; dMin: number; dMax: number; topY: number }[] = [];
  for (const plat of spec.structures.capoPlatforms ?? []) {
    if (plat.stand !== cfg.stand) continue;
    const ends = voms.filter((v) => v.stand === cfg.stand && plat.between.includes(v.entrance));
    if (ends.length < 2) continue;
    const ps = (latOf(f, ends[0].mouth, 0) + latOf(f, ends[1].mouth, 0)) / 2;
    const halfW = plat.width / 2 + 0.6;
    if (ps + halfW < s0 || ps - halfW > s1) continue;
    const pd = (depthOf(f, ends[0].mouth, 0) + depthOf(f, ends[1].mouth, 0)) / 2 - plat.frontOffset;
    const topY = Math.max(ends[0].floorY, ends[1].floorY) + plat.deckAboveGangway + plat.railHeight + 0.35;
    capoBoxes.push({ sMin: ps - halfW, sMax: ps + halfW, dMin: pd - plat.depth - 0.8, dMax: pd + plat.depth + 0.8, topY });
  }

  for (let c = 0; c < colCount; c++) {
    const sc = s0 + (c + 0.5) * colW;
    const lo = sc - colW * 0.75;
    const hi = sc + colW * 0.75;
    const pts: { d: number; y: number }[] = [];
    for (const i of activeSeats) {
      const sv = latOf(f, store.position, i * 3);
      if (sv < lo || sv > hi) continue;
      pts.push({ d: depthOf(f, store.position, i * 3), y: store.position[i * 3 + 1] });
    }
    if (pts.length < 3) continue;
    pts.sort((a, b) => a.d - b.d);
    const d0 = pts[Math.floor(pts.length * 0.02)].d;
    const d1 = pts[Math.min(pts.length - 1, Math.floor(pts.length * 0.98))].d;
    if (d1 - d0 < 1.0) continue;

    // Sample nR monotone heights along this column's actual depth [d0, d1]
    const ds: number[] = [];
    const ys: number[] = [];
    const stepD = (d1 - d0) / (nR - 1);
    let runY = -Infinity;
    for (let r = 0; r < nR; r++) {
      const dr = d0 + r * stepD;
      const bandLo = dr - Math.max(0.6, stepD * 0.65);
      const bandHi = dr + Math.max(0.6, stepD * 0.65);
      const localYs: number[] = [];
      for (const p of pts) {
        if (p.d >= bandLo && p.d <= bandHi) localYs.push(p.y);
      }
      let yBase: number;
      if (localYs.length) {
        localYs.sort((a, b) => a - b);
        // 80th percentile clears fans' heads cleanly without being skewed by adjacent upper-tier overhangs
        yBase = localYs[Math.min(localYs.length - 1, Math.floor(localYs.length * 0.8))];
      } else {
        // Interpolate linearly from nearest known seat depth
        const frac = r / (nR - 1);
        yBase = pts[0].y + (pts[pts.length - 1].y - pts[0].y) * frac;
      }
      let yNeed = yBase + heldM;
      for (const box of capoBoxes) {
        if (sc >= box.sMin && sc <= box.sMax && dr >= box.dMin && dr <= box.dMax) {
          yNeed = Math.max(yNeed, box.topY);
        }
      }
      runY = Math.max(runY, yNeed);
      ds.push(dr);
      ys.push(runY);
    }

    // Smooth column profile while respecting upper-envelope clearance
    let smY = [...ys];
    for (let it = 0; it < 4; it++) {
      const next = smooth1d(smY, 1.2);
      smY = next.map((v, idx) => Math.max(v, ys[idx]));
    }
    let arcLen = 0;
    for (let r = 1; r < nR; r++) {
      arcLen += Math.hypot(ds[r] - ds[r - 1], smY[r] - smY[r - 1]);
    }
    colS.push(sc);
    colD.push(ds);
    colY.push(smY);
    colLen.push(arcLen);
  }

  if (colS.length < 2) {
    return {
      mesh: null,
      warnings: [...warnings, `Drop banner "${elementId}" needs multiple rows of depth across the stand`],
    };
  }

  // Smooth d(s, r) and y(s, r) laterally across columns so the sheet drapes as one continuous taut cloth over curved stands
  const smoothDGrid: number[][] = Array.from({ length: nR }, (_, r) =>
    smooth1d(colD.map((col) => col[r]), 2.2),
  );
  const smoothYGrid: number[][] = Array.from({ length: nR }, (_, r) => {
    const rawRow = colY.map((col) => col[r]);
    const sm = smooth1d(rawRow, 2.2);
    return sm.map((v, idx) => Math.max(v, rawRow[idx] - 0.1));
  });

  const medianLen = median(colLen);
  const hangFrac = hangM > 0.05 ? Math.min(0.14, hangM / Math.max(1.5, medianLen + hangM)) : 0;
  const totalLen = Math.max(1.2, medianLen + (hangM > 0.05 ? hangM : 0));
  const clampedS0 = Math.max(s0, colS[0] - colW * 0.5);
  const clampedS1 = Math.min(s1, colS[colS.length - 1] + colW * 0.5);

  const sampleCol = (s: number, rIdx: number): [number, number] => [
    interp1d(colS, smoothDGrid[rIdx], s),
    interp1d(colS, smoothYGrid[rIdx], s),
  ];

  const mesh = buildQuadGridMesh({
    elementId,
    kind: 'dropBanner',
    stand: cfg.stand,
    s0: clampedS0,
    s1: clampedS1,
    t0: 0,
    t1: totalLen,
    stepM: 0.45,
    pointAt: (s, t) => {
      const tf = t / totalLen;
      if (hangFrac > 0 && tf < hangFrac) {
        const hf = tf / hangFrac; // 0 = bottom lip, 1 = front rake edge
        const [dFront, yFront] = sampleCol(s, 0);
        const d = dFront - 0.25 * (1 - hf);
        const y = Math.max(0.4, yFront - hangM * (1 - hf));
        return toWorld(f, d, y, s);
      }
      const rf = hangFrac > 0 ? (tf - hangFrac) / (1 - hangFrac) : tf;
      const rPos = Math.max(0, Math.min(1, rf)) * (nR - 1);
      const r0 = Math.min(nR - 2, Math.floor(rPos));
      const frac = rPos - r0;
      const [dA, yA] = sampleCol(s, r0);
      const [dB, yB] = sampleCol(s, r0 + 1);
      return toWorld(f, dA + (dB - dA) * frac, yA + (yB - yA) * frac, s);
    },
    // Fans hold the sheet across the rake (with soft front lip & slight ripple)
    supportAt: (_s, t) => {
      const tf = t / totalLen;
      if (hangFrac > 0 && tf <= hangFrac) return 0;
      return tf >= 0.94 ? 0.95 : 0.85;
    },
  });

  return { mesh, warnings };
}
