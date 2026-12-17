import { inBlocks } from '../../crowd/generate';
import type { SeatStore } from '../../geometry/seatplan';
import type { Vomitory } from '../../geometry/vomitories';
import type { StadiumSpec, StandSide } from '../../spec/types';
import type { TifoWhere } from '../types';

export interface StandFrame {
  axis: 0 | 2;
  lat: 0 | 2;
  sign: 1 | -1;
}

const OUTWARD: Record<StandSide, { axis: 0 | 2; sign: 1 | -1 }> = {
  north: { axis: 0, sign: 1 },
  south: { axis: 0, sign: -1 },
  east: { axis: 2, sign: 1 },
  west: { axis: 2, sign: -1 },
};

export function standFrame(stand: StandSide): StandFrame {
  const o = OUTWARD[stand];
  return { axis: o.axis, lat: o.axis === 0 ? 2 : 0, sign: o.sign };
}

export function depthOf(f: StandFrame, p: ArrayLike<number>, offset = 0): number {
  return f.sign * p[offset + f.axis];
}

export function latOf(f: StandFrame, p: ArrayLike<number>, offset = 0): number {
  return p[offset + f.lat];
}

export function toWorld(f: StandFrame, d: number, y: number, s: number): [number, number, number] {
  const out: [number, number, number] = [0, y, 0];
  out[f.axis] = f.sign * d;
  out[f.lat] = s;
  return out;
}

/**
 * Facing the stand from the pitch center:
 * - north (+x) and west (-z): viewer's left is -s, viewer's right is +s
 * - south (-x) and east (+z): viewer's left is +s, viewer's right is -s
 */
export function viewerLeftIsMinS(stand: StandSide): boolean {
  return stand === 'north' || stand === 'west';
}

export function lateralBoundsForEntrances(
  where: TifoWhere | undefined,
  voms: readonly Vomitory[],
  stand: StandSide,
): [number, number] | null {
  if (!where?.fromEntrance || !where?.toEntrance) return null;
  const f = standFrame(stand);
  const at = (e: string) => voms.filter((v) => v.stand === stand && v.entrance === e).map((v) => v.mouth[f.lat]);
  const a = at(where.fromEntrance);
  const b = at(where.toEntrance);
  if (!a.length || !b.length) return null;
  const all = [...a, ...b];
  return [Math.min(...all), Math.max(...all)];
}

export interface ResolvedSeatSelection {
  stand: StandSide;
  seats: number[];
  blocks: string[];
  minRow: number;
  maxRow: number;
  s0: number;
  s1: number;
  minY: number;
  maxY: number;
  warnings: string[];
}

/**
 * Resolve native TifoWhere addressing (stand + optional blocks with `name@lo-hi` + optional entrance span + optional rows)
 * into concrete seat indices and geometric bounds.
 */
export function resolveWhereSeats(
  store: SeatStore,
  voms: readonly Vomitory[],
  stand: StandSide,
  where?: TifoWhere & { rows?: [number, number]; spanU?: [number, number] },
): ResolvedSeatSelection {
  const f = standFrame(stand);
  const warnings: string[] = [];
  let latRange: [number, number] | null = null;
  if (where?.spanU) {
    // Compute full stand lateral range so normalized viewer left->right [u0, u1] maps 1:1 to world lateral coords
    let fullS0 = Infinity;
    let fullS1 = -Infinity;
    for (let i = 0; i < store.count; i++) {
      if (store.stand[i] !== stand) continue;
      const s = store.position[i * 3 + f.lat];
      if (s < fullS0) fullS0 = s;
      if (s > fullS1) fullS1 = s;
    }
    if (Number.isFinite(fullS0) && fullS1 > fullS0) {
      const u0 = Math.max(0, Math.min(0.98, where.spanU[0]));
      const u1 = Math.max(u0 + 0.02, Math.min(1, where.spanU[1]));
      const leftIsMinS = viewerLeftIsMinS(stand);
      const a = leftIsMinS ? fullS0 + u0 * (fullS1 - fullS0) : fullS1 - u1 * (fullS1 - fullS0);
      const b = leftIsMinS ? fullS0 + u1 * (fullS1 - fullS0) : fullS1 - u0 * (fullS1 - fullS0);
      latRange = [Math.min(a, b), Math.max(a, b)];
    }
  } else if (where?.fromEntrance || where?.toEntrance) {
    latRange = lateralBoundsForEntrances(where, voms, stand);
    if (!latRange) {
      warnings.push(
        `Entrance span ${where.fromEntrance ?? '?'}–${where.toEntrance ?? '?'} not found on ${stand} stand; falling back to full stand width`,
      );
    }
  }
  const hasBlocks = !!where?.blocks?.length;
  const rows = where?.rows;
  const seats: number[] = [];
  const blockSet = new Set<string>();
  let minRow = Infinity;
  let maxRow = -Infinity;
  let s0 = Infinity;
  let s1 = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < store.count; i++) {
    if (store.stand[i] !== stand) continue;
    if (hasBlocks && !inBlocks(where!.blocks!, store, i)) continue;
    const r = Number.parseInt(store.row[i], 10);
    if (rows && (!Number.isFinite(r) || r < rows[0] || r > rows[1])) continue;
    const s = store.position[i * 3 + f.lat];
    if (latRange && (s < latRange[0] || s > latRange[1])) continue;
    seats.push(i);
    blockSet.add(store.sections[store.section[i]].name);
    if (Number.isFinite(r)) {
      if (r < minRow) minRow = r;
      if (r > maxRow) maxRow = r;
    }
    if (s < s0) s0 = s;
    if (s > s1) s1 = s;
    const y = store.position[i * 3 + 1];
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  if (!seats.length) {
    warnings.push(`Selection on ${stand} stand matched 0 seats`);
  }

  return {
    stand,
    seats,
    blocks: [...blockSet].sort(),
    minRow: Number.isFinite(minRow) ? minRow : 1,
    maxRow: Number.isFinite(maxRow) ? maxRow : 1,
    s0: Number.isFinite(s0) ? s0 : 0,
    s1: Number.isFinite(s1) ? s1 : 0,
    minY: Number.isFinite(minY) ? minY : 0,
    maxY: Number.isFinite(maxY) ? maxY : 0,
    warnings,
  };
}

export type SpanRegionQuery = 'all' | 'left-half' | 'right-half' | 'center' | 'lower-tier' | 'upper-tier';

export interface ResolvedSpanAdvice {
  stand: StandSide;
  where: TifoWhere & { rows?: [number, number] };
  seatCount: number;
  rowRange: [number, number];
  entrancesInStand: string[];
  warnings: string[];
}

/**
 * Resolve a high-level human span query (used by the AI's `resolve_span` tool and Studio quick controls)
 * into concrete native `blocks` (optionally with `name@lo-hi`) so saved blueprints never store brittle fractions.
 */
export function resolveSpanQuery(
  store: SeatStore,
  voms: readonly Vomitory[],
  stand: StandSide,
  region: SpanRegionQuery = 'all',
  explicitBlocks?: string[],
): ResolvedSpanAdvice {
  const f = standFrame(stand);
  const warnings: string[] = [];
  const entrancesInStand = [...new Set(voms.filter((v) => v.stand === stand).map((v) => v.entrance))].sort();

  // Compute each section's lateral centroid & vertical median within the stand
  const secStats = new Map<string, { sSum: number; tSum: number; n: number; minRow: number; maxRow: number }>();
  for (let i = 0; i < store.count; i++) {
    if (store.stand[i] !== stand) continue;
    const name = store.sections[store.section[i]].name;
    if (explicitBlocks?.length && !inBlocks(explicitBlocks, store, i)) continue;
    const st = secStats.get(name) ?? { sSum: 0, tSum: 0, n: 0, minRow: Infinity, maxRow: -Infinity };
    st.sSum += store.position[i * 3 + f.lat];
    st.tSum += store.t[i];
    st.n += 1;
    const r = Number.parseInt(store.row[i], 10);
    if (Number.isFinite(r)) {
      st.minRow = Math.min(st.minRow, r);
      st.maxRow = Math.max(st.maxRow, r);
    }
    secStats.set(name, st);
  }

  const ordered = [...secStats.entries()]
    .map(([name, st]) => ({
      name,
      sMean: st.sSum / st.n,
      tMean: st.tSum / st.n,
      n: st.n,
      minRow: Number.isFinite(st.minRow) ? st.minRow : 1,
      maxRow: Number.isFinite(st.maxRow) ? st.maxRow : 1,
    }))
    // Order left -> right as seen by the viewer facing the stand from the pitch
    .sort((a, b) => (viewerLeftIsMinS(stand) ? a.sMean - b.sMean : b.sMean - a.sMean));

  if (!ordered.length) {
    return {
      stand,
      where: { blocks: explicitBlocks ?? [] },
      seatCount: 0,
      rowRange: [1, 1],
      entrancesInStand,
      warnings: [`No blocks found on ${stand} stand`],
    };
  }

  const sMin = Math.min(...ordered.map((b) => b.sMean));
  const sMax = Math.max(...ordered.map((b) => b.sMean));
  const sMid = (sMin + sMax) / 2;
  const sSpan = Math.max(1, sMax - sMin);
  const leftMinS = viewerLeftIsMinS(stand);

  let picked = ordered;
  if (region === 'left-half') {
    picked = ordered.filter((b) => (leftMinS ? b.sMean <= sMid : b.sMean >= sMid));
  } else if (region === 'right-half') {
    picked = ordered.filter((b) => (leftMinS ? b.sMean >= sMid : b.sMean <= sMid));
  } else if (region === 'center') {
    picked = ordered.filter((b) => Math.abs(b.sMean - sMid) <= sSpan * 0.28);
    if (!picked.length) picked = [ordered[Math.floor(ordered.length / 2)]];
  } else if (region === 'lower-tier') {
    picked = ordered.filter((b) => b.tMean <= 0.52);
  } else if (region === 'upper-tier') {
    picked = ordered.filter((b) => b.tMean >= 0.48);
  }

  if (!picked.length) {
    warnings.push(`Region "${region}" matched 0 blocks on ${stand}; returning all stand blocks`);
    picked = ordered;
  }

  const blocks = picked.map((b) => b.name);
  const resolved = resolveWhereSeats(store, voms, stand, { blocks });
  return {
    stand,
    where: { blocks },
    seatCount: resolved.seats.length,
    rowRange: [resolved.minRow, resolved.maxRow],
    entrancesInStand,
    warnings: [...warnings, ...resolved.warnings],
  };
}

export type PyroPattern =
  | 'front-line'
  | 'top-row'
  | 'edges'
  | 'left-edge'
  | 'right-edge'
  | 'perimeter'
  | 'scattered'
  | 'text';

const BITMAP_FONT_5X7: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

/**
 * Rasterize a short word/code (e.g. "UH99", "1923", "הפועל") onto a crisp W×H boolean mask
 * spanning generously across the stand with sleek strokes and wide letter spacing so glowing
 * flares read unmistakably from the pitch camera without bleeding into one blob.
 */
function rasterizePyroTextMask(rawText: string, W: number, H: number): Uint8Array {
  const text = rawText.trim().slice(0, 18);
  const mask = new Uint8Array(W * H);
  if (!text) return mask;

  // Browser path: crisp Canvas 2D typography supporting Hebrew RTL + Latin + digits
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    if (ctx) {
      const hasHebrew = /[\u0590-\u05ff]/.test(text);
      const maxW = W * 0.88;
      const maxH = H * 0.92;
      let fontSize = Math.round(maxH);
      // Use clean 400 regular weight so flares align tightly along each letter's exact centerline stroke
      const fontSpec = (sz: number) => `400 ${sz}px "Heebo", "Arial", sans-serif`;

      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      // Visual left-to-right array of characters (reverse Hebrew so we can add explicit wide tracking!)
      const visualChars = hasHebrew ? [...text].reverse() : [...text];
      const baseGapRatio = hasHebrew ? 0.18 : 0.24;

      const measureChars = (sz: number, gapRatio: number) => {
        ctx.font = fontSpec(sz);
        const gap = sz * gapRatio;
        let w = 0;
        for (let i = 0; i < visualChars.length; i++) {
          w += ctx.measureText(visualChars[i]).width + (i > 0 ? gap : 0);
        }
        return w;
      };

      while (fontSize > 16 && measureChars(fontSize, baseGapRatio) > maxW) fontSize -= 2;
      ctx.font = fontSpec(fontSize);

      // Expand inter-character tracking on wide stands so short codes like "UH99" or "1923"
      // breathe across ~72% of the stand width with generous dark crowd between every letter!
      let gap = fontSize * baseGapRatio;
      if (visualChars.length > 1) {
        let rawCharW = 0;
        for (const ch of visualChars) rawCharW += ctx.measureText(ch).width;
        const desiredW = Math.min(maxW, Math.max(rawCharW + gap * (visualChars.length - 1), W * 0.72));
        const maxGap = fontSize * 0.72;
        gap = Math.min(maxGap, Math.max(gap, (desiredW - rawCharW) / (visualChars.length - 1)));
      }

      let totalW = 0;
      for (let i = 0; i < visualChars.length; i++) {
        totalW += ctx.measureText(visualChars[i]).width + (i > 0 ? gap : 0);
      }

      ctx.direction = 'ltr';
      ctx.textAlign = 'left';
      let x = (W - totalW) / 2;
      for (const ch of visualChars) {
        ctx.fillText(ch, x, H * 0.5);
        x += ctx.measureText(ch).width + gap;
      }

      const data = ctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < W * H; i++) {
        if (data[i * 4 + 3] > 160) mask[i] = 1;
      }
      return mask;
    }
  }

  // Headless Node fallback: deterministic 5×7 pixel font for Latin/digits (e.g. "UH99", "1923")
  const chars = [...text.toUpperCase()].map((c) => BITMAP_FONT_5X7[c] ?? BITMAP_FONT_5X7[' ']);
  const glyphW = 5;
  const glyphH = 7;
  const gap = 3;
  const totalCols = chars.length * glyphW + Math.max(0, chars.length - 1) * gap;
  const scale = Math.max(1, Math.min((W * 0.8) / Math.max(1, totalCols), (H * 0.82) / glyphH));
  const drawW = totalCols * scale;
  const drawH = glyphH * scale;
  const ox = (W - drawW) / 2;
  const oy = (H - drawH) / 2;

  for (let ci = 0; ci < chars.length; ci++) {
    const g = chars[ci];
    const colBase = ci * (glyphW + gap);
    for (let r = 0; r < glyphH; r++) {
      for (let c = 0; c < glyphW; c++) {
        if (g[r][c] !== '1') continue;
        const x0 = Math.max(0, Math.floor(ox + (colBase + c) * scale));
        const x1 = Math.min(W, Math.ceil(ox + (colBase + c + 1) * scale));
        const y0 = Math.max(0, Math.floor(oy + r * scale));
        const y1 = Math.min(H, Math.ceil(oy + (r + 1) * scale));
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) mask[y * W + x] = 1;
        }
      }
    }
  }
  return mask;
}

/**
 * Deterministic 2D seat sampler for pyro flares and camera-flash strobes across any stand geometry.
 * Returns real seatIds ("block-row-seat") so effects.ts places every flare/strobe on an exact seat
 * across edges, top rows, full stand width (including corner blocks), perimeter, 2D scatter, or text shape.
 */
export function samplePyroSeats(
  store: SeatStore,
  voms: readonly Vomitory[],
  stand: StandSide,
  where: (TifoWhere & { spanU?: [number, number] }) | undefined,
  pattern: PyroPattern,
  count: number,
  shapeText?: string,
): string[] {
  const sel = resolveWhereSeats(store, voms, stand, where);
  if (!sel.seats.length || count <= 0) return [];

  const f = standFrame(stand);
  const leftIsMinS = viewerLeftIsMinS(stand);
  const sSpan = Math.max(1e-3, sel.s1 - sel.s0);
  const ySpan = Math.max(1e-3, sel.maxY - sel.minY);

  type Pt = { idx: number; u: number; v: number; d: number };
  const pts: Pt[] = sel.seats.map((idx) => {
    const s = latOf(f, store.position, idx * 3);
    const y = store.position[idx * 3 + 1];
    const d = depthOf(f, store.position, idx * 3);
    const uRaw = (s - sel.s0) / sSpan;
    const u = Math.max(0, Math.min(1, leftIsMinS ? uRaw : 1 - uRaw));
    const v = Math.max(0, Math.min(1, (y - sel.minY) / ySpan));
    return { idx, u, v, d };
  });

  const pickEvenly = (pool: Pt[], n: number, sortKey: (p: Pt) => number): number[] => {
    if (!pool.length || n <= 0) return [];
    const sorted = [...pool].sort((a, b) => sortKey(a) - sortKey(b));
    const k = Math.min(n, sorted.length);
    const out: number[] = [];
    for (let i = 0; i < k; i++) {
      const pos = k === 1 ? Math.floor(sorted.length / 2) : Math.floor(((i + 0.5) / k) * sorted.length);
      out.push(sorted[Math.min(sorted.length - 1, pos)].idx);
    }
    return out;
  };

  // Pick one front-most or top-most seat per lateral bin so corner/upper blocks are covered across 100% of stand width
  const pickBandByU = (n: number, which: 'front' | 'top'): number[] => {
    const bins = Math.max(1, n);
    const out: number[] = [];
    for (let b = 0; b < bins; b++) {
      const lo = b / bins;
      const hi = (b + 1) / bins;
      let best: Pt | null = null;
      for (const p of pts) {
        if (p.u < lo || p.u > hi) continue;
        if (!best) {
          best = p;
        } else if (which === 'front' ? p.d < best.d : p.v > best.v) {
          best = p;
        }
      }
      if (best) out.push(best.idx);
    }
    return out;
  };

  const pickScattered = (pool: Pt[], n: number): number[] => {
    if (!pool.length || n <= 0) return [];
    const cols = Math.max(2, Math.round(Math.sqrt(n * 2.2)));
    const rows = Math.max(2, Math.ceil(n / cols));
    const chosen = new Set<number>();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (chosen.size >= n) break;
        // Golden-ratio jitter inside each 2D cell for natural crowd look
        const jitterU = ((r * 0.6180339 + c * 0.381966) % 1) * 0.65 + 0.175;
        const jitterV = ((c * 0.6180339 + r * 0.754877) % 1) * 0.65 + 0.175;
        const tu = (c + jitterU) / cols;
        const tv = (r + jitterV) / rows;
        let best: Pt | null = null;
        let bestDist = Infinity;
        for (const p of pool) {
          if (chosen.has(p.idx)) continue;
          const dist = (p.u - tu) ** 2 + (p.v - tv) ** 2;
          if (dist < bestDist) {
            bestDist = dist;
            best = p;
          }
        }
        if (best) chosen.add(best.idx);
      }
    }
    return [...chosen];
  };

  let picked: number[] = [];
  switch (pattern) {
    case 'front-line':
      picked = pickBandByU(count, 'front');
      break;
    case 'top-row':
      picked = pickBandByU(count, 'top');
      break;
    case 'left-edge': {
      const leftPool = pts.filter((p) => p.u <= 0.18);
      picked = pickScattered(leftPool.length ? leftPool : pts, count);
      break;
    }
    case 'right-edge': {
      const rightPool = pts.filter((p) => p.u >= 0.82);
      picked = pickScattered(rightPool.length ? rightPool : pts, count);
      break;
    }
    case 'edges': {
      const half = Math.ceil(count / 2);
      const leftPool = pts.filter((p) => p.u <= 0.18);
      const rightPool = pts.filter((p) => p.u >= 0.82);
      picked = [
        ...pickScattered(leftPool.length ? leftPool : pts, half),
        ...pickScattered(rightPool.length ? rightPool : pts, count - half),
      ];
      break;
    }
    case 'perimeter': {
      const edgeN = Math.max(2, Math.floor(count * 0.2));
      const horizN = Math.max(2, Math.floor((count - edgeN * 2) / 2));
      const leftPool = pts.filter((p) => p.u <= 0.12);
      const rightPool = pts.filter((p) => p.u >= 0.88);
      picked = [
        ...pickBandByU(horizN, 'front'),
        ...pickBandByU(count - edgeN * 2 - horizN, 'top'),
        ...pickEvenly(leftPool, edgeN, (p) => p.v),
        ...pickEvenly(rightPool, edgeN, (p) => p.v),
      ];
      break;
    }
    case 'text': {
      const label = (shapeText ?? '').trim() || 'ULTRAS';
      // Use robust seat-distribution percentiles so corner wing outlier rows (e.g. Bloomfield's
      // 11-seat corner towers at y=18.75m when 95% of Gate 4-5 tops out at y=14.5m) NEVER push
      // the top half of the letters into empty air above the stand!
      const sortedU = pts.map((p) => p.u).sort((a, b) => a - b);
      const sortedV = pts.map((p) => p.v).sort((a, b) => a - b);
      const pct = (arr: number[], q: number) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))))];
      const uLo = pct(sortedU, 0.12);
      const uHi = pct(sortedU, 0.88);
      // Span nearly the full seating bowl height (p08..p95) so letters tower 10-12m tall across the stand!
      const vLo = pct(sortedV, 0.08);
      const vHi = pct(sortedV, 0.95);
      const bandWidthM = sSpan * Math.max(0.1, uHi - uLo);
      const bandHeightM = ySpan * Math.max(0.1, vHi - vLo);
      const aspect = Math.max(1.8, Math.min(4.8, bandWidthM / Math.max(1, bandHeightM)));
      const maskH = 96;
      const maskW = Math.round(maskH * aspect);
      const mask = rasterizePyroTextMask(label, maskW, maskH);
      const onGlyph = pts.filter((p) => {
        if (p.u < uLo || p.u > uHi || p.v < vLo || p.v > vHi) return false;
        const nu = (p.u - uLo) / Math.max(1e-4, uHi - uLo);
        const nv = (p.v - vLo) / Math.max(1e-4, vHi - vLo);
        const px = Math.min(maskW - 1, Math.max(0, Math.floor(nu * maskW)));
        const py = Math.min(maskH - 1, Math.max(0, Math.floor((1 - nv) * maskH)));
        return mask[py * maskW + px] === 1;
      });
      if (!onGlyph.length) {
        picked = pickScattered(pts, count);
        break;
      }
      // Greedy farthest-point sampling in true aspect-scaled 2D space distributes flares evenly
      // along EVERY stroke of every letter (zero clumps, zero gaps).
      const target = Math.min(count, onGlyph.length);
      const chosen: Pt[] = [onGlyph[0]];
      const minD2 = new Float32Array(onGlyph.length);
      for (let i = 0; i < onGlyph.length; i++) {
        const du = (onGlyph[i].u - chosen[0].u) * aspect;
        const dv = onGlyph[i].v - chosen[0].v;
        minD2[i] = du * du + dv * dv;
      }
      for (let k = 1; k < target; k++) {
        let bestIdx = 0;
        let bestDist = -1;
        for (let i = 0; i < onGlyph.length; i++) {
          if (minD2[i] > bestDist) {
            bestDist = minD2[i];
            bestIdx = i;
          }
        }
        const nextPt = onGlyph[bestIdx];
        chosen.push(nextPt);
        minD2[bestIdx] = -1;
        for (let i = 0; i < onGlyph.length; i++) {
          if (minD2[i] <= 0) continue;
          const du = (onGlyph[i].u - nextPt.u) * aspect;
          const dv = onGlyph[i].v - nextPt.v;
          const d2 = du * du + dv * dv;
          if (d2 < minD2[i]) minD2[i] = d2;
        }
      }
      // Sort left-to-right so effects.ts's proxy point lights spread evenly across the letters
      // instead of all 4 averaging onto the dead center of the stand!
      chosen.sort((a, b) => a.u - b.u || a.v - b.v);
      picked = chosen.map((p) => p.idx);
      break;
    }
    case 'scattered':
    default: {
      const sc = pickScattered(pts, count);
      const uByIdx = new Map(pts.map((p) => [p.idx, p.u]));
      picked = sc.sort((a, b) => (uByIdx.get(a) ?? 0) - (uByIdx.get(b) ?? 0));
      break;
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const idx of picked) {
    const id = `${store.sections[store.section[idx]].name}-${store.row[idx]}-${store.seat[idx]}`;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export interface StadiumAIContext {
  stadiumId: string;
  name: { en: string; he: string };
  geometryVersion: string;
  stands: {
    id: StandSide;
    nameEn: string;
    nameHe: string;
    short: string;
    seatCount: number;
    blocks: string[];
    entrances: string[];
  }[];
  crowds: { id: string; tenant?: string }[];
  outfits: string[];
}

export function extractStadiumAIContext(
  spec: StadiumSpec,
  store: SeatStore,
  voms: readonly Vomitory[],
  geometryVersion: string,
  outfitNames: Iterable<string>,
): StadiumAIContext {
  const standIds: StandSide[] = ['north', 'east', 'south', 'west'];
  const stands = standIds.map((id) => {
    const res = resolveWhereSeats(store, voms, id);
    const info = spec.stands[id];
    const entrances = [...new Set(voms.filter((v) => v.stand === id).map((v) => v.entrance))].sort();
    return {
      id,
      nameEn: info?.name?.en ?? id,
      nameHe: info?.name?.he ?? id,
      short: info?.short ?? id,
      seatCount: res.seats.length,
      blocks: res.blocks,
      entrances,
    };
  });

  return {
    stadiumId: spec.id,
    name: { en: spec.name.en, he: spec.name.he ?? spec.name.en },
    geometryVersion,
    stands,
    crowds: (spec.crowds ?? []).map((c) => ({ id: c.id, ...(c.tenant ? { tenant: c.tenant } : {}) })),
    outfits: [...outfitNames].sort(),
  };
}
