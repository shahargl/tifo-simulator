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
  | 'text'
  | 'points';

/**
 * Single-stroke geometric vector font in normalized glyph coords [0..1] × [0..1] (y=0 bottom, y=1 top).
 * Each character is a list of straight polyline segments [x0, y0, x1, y1] designed specifically for
 * stadium pyro/light formations: crisp athletic block shapes with wide-open loops so letters like
 * U, H, 9, 9, 1923, הפועל read unmistakably across real curved seating bowls from the pitch camera.
 */
type StrokeSeg = readonly [number, number, number, number];
const VECTOR_STROKES: Record<string, readonly StrokeSeg[]> = {
  '0': [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  '1': [[0.2, 0.8, 0.55, 1], [0.55, 1, 0.55, 0], [0.15, 0, 0.95, 0]],
  '2': [[0, 1, 1, 1], [1, 1, 1, 0.52], [1, 0.52, 0, 0.52], [0, 0.52, 0, 0], [0, 0, 1, 0]],
  '3': [[0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0], [0.15, 0.52, 1, 0.52]],
  '4': [[0, 1, 0, 0.45], [0, 0.45, 1, 0.45], [0.85, 1, 0.85, 0]],
  '5': [[1, 1, 0, 1], [0, 1, 0, 0.52], [0, 0.52, 1, 0.52], [1, 0.52, 1, 0], [1, 0, 0, 0]],
  '6': [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.5], [1, 0.5, 0, 0.5]],
  '7': [[0, 1, 1, 1], [1, 1, 0.35, 0]],
  '8': [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0, 0.5, 1, 0.5]],
  '9': [[0, 1, 1, 1], [0, 1, 0, 0.52], [0, 0.52, 1, 0.52], [1, 1, 1, 0], [1, 0, 0, 0]],
  A: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.18, 0.38, 0.82, 0.38]],
  B: [[0, 0, 0, 1], [0, 1, 0.85, 1], [0.85, 1, 0.85, 0.52], [0, 0.52, 1, 0.52], [1, 0.52, 1, 0], [1, 0, 0, 0]],
  C: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0]],
  D: [[0, 0, 0, 1], [0, 1, 0.72, 1], [0.72, 1, 1, 0.72], [1, 0.72, 1, 0.28], [1, 0.28, 0.72, 0], [0.72, 0, 0, 0]],
  E: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0.5, 0.8, 0.5]],
  F: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0.52, 0.8, 0.52]],
  G: [[1, 1, 0, 1], [0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 0.48], [1, 0.48, 0.48, 0.48]],
  H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]],
  I: [[0.15, 1, 0.85, 1], [0.5, 1, 0.5, 0], [0.15, 0, 0.85, 0]],
  J: [[0.2, 1, 1, 1], [0.85, 1, 0.85, 0], [0.85, 0, 0, 0], [0, 0, 0, 0.35]],
  K: [[0, 0, 0, 1], [1, 1, 0, 0.5], [0, 0.5, 1, 0]],
  L: [[0, 1, 0, 0], [0, 0, 1, 0]],
  M: [[0, 0, 0, 1], [0, 1, 0.5, 0.42], [0.5, 0.42, 1, 1], [1, 1, 1, 0]],
  N: [[0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 1]],
  O: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  P: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.52], [1, 0.52, 0, 0.52]],
  Q: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0.6, 0.35, 1.08, -0.08]],
  R: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0.52], [1, 0.52, 0, 0.52], [0.45, 0.52, 1, 0]],
  S: [[1, 1, 0, 1], [0, 1, 0, 0.52], [0, 0.52, 1, 0.52], [1, 0.52, 1, 0], [1, 0, 0, 0]],
  T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]],
  U: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 1]],
  V: [[0, 1, 0.5, 0], [0.5, 0, 1, 1]],
  W: [[0, 1, 0.22, 0], [0.22, 0, 0.5, 0.58], [0.5, 0.58, 0.78, 0], [0.78, 0, 1, 1]],
  X: [[0, 1, 1, 0], [0, 0, 1, 1]],
  Y: [[0, 1, 0.5, 0.48], [1, 1, 0.5, 0.48], [0.5, 0.48, 0.5, 0]],
  Z: [[0, 1, 1, 1], [1, 1, 0, 0], [0, 0, 1, 0]],
  '-': [[0.1, 0.5, 0.9, 0.5]],
  '+': [[0.1, 0.5, 0.9, 0.5], [0.5, 0.1, 0.5, 0.9]],
  '!': [[0.5, 1, 0.5, 0.28], [0.5, 0.1, 0.5, 0]],
  ' ': [],
  // Clean geometric Hebrew block letters (RTL handled in layout)
  א: [[0, 1, 1, 0], [0.95, 1, 0.6, 0.55], [0.4, 0.45, 0.05, 0]],
  ב: [[0.05, 1, 0.85, 1], [0.85, 1, 0.85, 0], [0, 0, 1, 0]],
  ג: [[0.1, 1, 0.85, 1], [0.85, 1, 0.85, 0], [0.85, 0.35, 0.1, 0]],
  ד: [[0, 1, 1, 1], [0.8, 1, 0.8, 0]],
  ה: [[0, 1, 1, 1], [1, 1, 1, 0], [0, 0.62, 0, 0]],
  ו: [[0.3, 1, 0.65, 1], [0.65, 1, 0.65, 0]],
  ז: [[0.1, 1, 0.9, 1], [0.5, 1, 0.5, 0]],
  ח: [[0, 0, 0, 1], [0, 1, 1, 1], [1, 1, 1, 0]],
  ט: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0.55, 1], [0.55, 1, 0.55, 0.65]],
  י: [[0.35, 1, 0.7, 1], [0.7, 1, 0.7, 0.55]],
  כ: [[0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0]],
  ך: [[0, 1, 1, 1], [1, 1, 1, -0.15]],
  ל: [[0.2, 1.15, 0.2, 0.72], [0.2, 0.72, 1, 0.72], [1, 0.72, 0.25, 0]],
  מ: [[0.2, 1, 1, 1], [1, 1, 1, 0], [0.2, 1, 0, 0], [0.3, 0, 1, 0]],
  ם: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]],
  נ: [[0.25, 1, 0.85, 1], [0.85, 1, 0.85, 0], [0.85, 0, 0.1, 0]],
  ן: [[0.45, 1, 0.65, 1], [0.65, 1, 0.65, -0.15]],
  ס: [[0, 1, 1, 1], [1, 1, 1, 0.2], [1, 0.2, 0.5, 0], [0.5, 0, 0, 0.2], [0, 0.2, 0, 1]],
  ע: [[0, 1, 0.25, 0.15], [1, 1, 0.75, 0], [0, 0, 1, 0]],
  פ: [[0, 1, 1, 1], [1, 1, 1, 0], [1, 0, 0, 0], [0, 1, 0, 0.5], [0, 0.5, 0.45, 0.5]],
  ף: [[0, 1, 1, 1], [1, 1, 1, -0.15], [0, 1, 0, 0.55], [0, 0.55, 0.45, 0.55]],
  צ: [[0, 1, 0.85, 0.3], [1, 1, 0.7, 0.5], [0.85, 0.3, 0.85, 0], [0, 0, 0.95, 0]],
  ץ: [[0.1, 1, 0.6, 0.45], [0.95, 1, 0.6, 0.45], [0.6, 0.45, 0.6, -0.15]],
  ק: [[0, 1, 1, 1], [1, 1, 1, 0.3], [0, 0.68, 0, -0.15]],
  ר: [[0, 1, 1, 1], [1, 1, 1, 0]],
  ש: [[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 1, 1], [0.5, 1, 0.5, 0]],
  ת: [[0.1, 1, 1, 1], [1, 1, 1, 0], [0.1, 1, 0.1, 0], [0.1, 0, -0.05, 0]],
};

/**
 * Sample exact uniform arc-length points along geometric vector letter strokes (e.g. "UH99", "1923", "הפועל")
 * in normalized [0..1] × [0..1] box coordinates so every bar of every letter forms a laser-straight,
 * unbroken chain of burning flares with wide open loops and clean inter-character dark gaps.
 */
function sampleVectorTextPoints(
  rawText: string,
  count: number,
  boxWidthM: number,
  boxHeightM: number,
): Array<{ nu: number; nv: number }> {
  const text = rawText.trim().slice(0, 18);
  if (!text || count <= 0) return [];
  const hasHebrew = /[\u0590-\u05ff]/.test(text);
  const chars = (hasHebrew ? [...text].reverse() : [...text.toUpperCase()]).map(
    (ch) => VECTOR_STROKES[ch] ?? VECTOR_STROKES[ch.toUpperCase()] ?? [],
  );
  const nChars = chars.length;
  if (!nChars) return [];

  // Keep true athletic letter proportions (~0.66 W:H) with generous 0.45 inter-letter spacing!
  const charGap = 0.45;
  const totalUnitW = nChars + Math.max(0, nChars - 1) * charGap;
  const desiredCharW = boxHeightM * 0.66;
  const maxCharW = boxWidthM / Math.max(1, totalUnitW);
  const charW = Math.min(desiredCharW, maxCharW);
  const charH = Math.min(boxHeightM, charW / 0.52);
  const drawW = totalUnitW * charW;
  const drawH = charH;
  const oxM = (boxWidthM - drawW) / 2;
  const oyM = (boxHeightM - drawH) / 2;

  // Collect all metric segments across all characters
  type MetricSeg = { x0: number; y0: number; x1: number; y1: number; len: number };
  const segs: MetricSeg[] = [];
  let totalLen = 0;
  for (let ci = 0; ci < nChars; ci++) {
    const baseX = oxM + ci * (1 + charGap) * charW;
    for (const [sx0, sy0, sx1, sy1] of chars[ci]) {
      const x0 = baseX + sx0 * charW;
      const y0 = oyM + sy0 * drawH;
      const x1 = baseX + sx1 * charW;
      const y1 = oyM + sy1 * drawH;
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 1e-4) continue;
      segs.push({ x0, y0, x1, y1, len });
      totalLen += len;
    }
  }
  if (!segs.length || totalLen <= 0) return [];

  // Allocate exact sample points along every stroke proportional to arc length
  const out: Array<{ nu: number; nv: number }> = [];
  const step = totalLen / count;
  let carry = step * 0.5;
  for (const s of segs) {
    let d = carry;
    while (d <= s.len + 1e-6 && out.length < count) {
      const t = Math.min(1, Math.max(0, d / s.len));
      const mx = s.x0 + (s.x1 - s.x0) * t;
      const my = s.y0 + (s.y1 - s.y0) * t;
      out.push({
        nu: Math.min(1, Math.max(0, mx / Math.max(1e-3, boxWidthM))),
        nv: Math.min(1, Math.max(0, my / Math.max(1e-3, boxHeightM))),
      });
      d += step;
    }
    carry = d - s.len;
  }
  return out;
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
  targetPoints?: readonly [number, number][],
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
      // Keep text dead-center on the flat front-facing main seating bowl (avoiding curved side corner
      // wings AND lower-tier vomitory tunnels!) using robust seat percentiles.
      const sortedU = pts.map((p) => p.u).sort((a, b) => a - b);
      const sortedV = pts.map((p) => p.v).sort((a, b) => a - b);
      const pct = (arr: number[], q: number) =>
        arr[Math.min(arr.length - 1, Math.max(0, Math.floor(q * (arr.length - 1))))];
      const uLo = pct(sortedU, 0.19);
      const uHi = pct(sortedU, 0.81);
      // Continuous unbroken main bowl above vomitory openings up to the top row
      const vLo = pct(sortedV, 0.25);
      const vHi = pct(sortedV, 0.93);
      const bandWidthM = sSpan * Math.max(0.1, uHi - uLo);
      const bandHeightM = ySpan * Math.max(0.1, vHi - vLo);

      const strokePts = sampleVectorTextPoints(label, count, bandWidthM, bandHeightM);
      if (!strokePts.length) {
        picked = pickScattered(pts, count);
        break;
      }

      // Snap every uniform arc-length stroke sample to the nearest unused real seat in true metric space!
      const used = new Set<number>();
      const chosen: Pt[] = [];
      for (const sp of strokePts) {
        const tu = uLo + sp.nu * (uHi - uLo);
        const tv = vLo + sp.nv * (vHi - vLo);
        let best: Pt | null = null;
        let bestD2 = Infinity;
        for (const p of pts) {
          if (used.has(p.idx)) continue;
          const dx = (p.u - tu) * sSpan;
          const dy = (p.v - tv) * ySpan;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = p;
          }
        }
        if (best) {
          used.add(best.idx);
          chosen.push(best);
        }
      }
      // Sort left-to-right so proxy point lights distribute evenly across the letters
      chosen.sort((a, b) => a.u - b.u || a.v - b.v);
      picked = chosen.map((p) => p.idx);
      break;
    }
    case 'points': {
      const anchors = targetPoints?.length ? targetPoints : [[0.5, 0.5] as [number, number]];
      const used = new Set<number>();
      const chosen: Pt[] = [];
      const perAnchor = Math.max(1, Math.round(count / anchors.length));
      for (const [tu, tv] of anchors) {
        const ranked = pts
          .filter((p) => !used.has(p.idx))
          .map((p) => {
            const dx = (p.u - tu) * sSpan;
            const dy = (p.v - tv) * ySpan;
            return { p, d2: dx * dx + dy * dy };
          })
          .sort((a, b) => a.d2 - b.d2);
        // Space flares by >= 0.95m around each hotspot so eye clusters blaze tightly without stacking on one fan
        let added = 0;
        for (const item of ranked) {
          if (added >= perAnchor) break;
          const tooClose = chosen.some((c) => {
            const dx = (c.u - item.p.u) * sSpan;
            const dy = (c.v - item.p.v) * ySpan;
            return dx * dx + dy * dy < 0.95 * 0.95;
          });
          if (tooClose) continue;
          used.add(item.p.idx);
          chosen.push(item.p);
          added++;
        }
      }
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

export interface BalconyFasciaSpec {
  blocks: string[];
  heightM: number;
  bottomOffsetM: number;
  inFrontM: number;
  /** Exact [x, y, w, h] sub-window in canonical 300×100 stand SVG coordinates matching this fascia strip. */
  viewBox: [number, number, number, number];
}

/**
 * Derives the exact geometry & canonical SVG sub-window for an elevated upper-tier concrete balcony
 * fascia banner on ANY two-tier stadium (e.g. Sammy Ofer, Teddy, Bloomfield East/West), returning null
 * on single-tier stands. Zero hardcoded stadium block IDs!
 */
export function computeBalconyFasciaSpec(
  store: SeatStore,
  voms: readonly Vomitory[],
  stand: StandSide,
): BalconyFasciaSpec | null {
  const all = resolveWhereSeats(store, voms, stand, {});
  const lower = resolveWhereSeats(store, voms, stand, resolveSpanQuery(store, voms, stand, 'lower-tier').where);
  const upper = resolveWhereSeats(store, voms, stand, resolveSpanQuery(store, voms, stand, 'upper-tier').where);
  if (all.seats.length < 20 || lower.seats.length < 10 || upper.seats.length < 10) return null;

  const f = standFrame(stand);
  let allMinY = Infinity;
  let allMaxY = -Infinity;
  let allMinS = Infinity;
  let allMaxS = -Infinity;
  for (const i of all.seats) {
    const y = store.position[i * 3 + 1];
    const s = latOf(f, store.position, i * 3);
    if (y < allMinY) allMinY = y;
    if (y > allMaxY) allMaxY = y;
    if (s < allMinS) allMinS = s;
    if (s > allMaxS) allMaxS = s;
  }

  let lowerMaxY = -Infinity;
  let lowerMinS = Infinity;
  let lowerMaxS = -Infinity;
  for (const i of lower.seats) {
    const y = store.position[i * 3 + 1];
    const s = latOf(f, store.position, i * 3);
    if (y > lowerMaxY) lowerMaxY = y;
    if (s < lowerMinS) lowerMinS = s;
    if (s > lowerMaxS) lowerMaxS = s;
  }

  // Group upper-tier seats by section name and pick the main fascia blocks aligned with the lower tier
  // (automatically excludes wrap-around bowl corners on curved stands like Sammy Ofer!)
  const bySec = new Map<string, { minS: number; maxS: number; minY: number }>();
  for (const i of upper.seats) {
    const sec = store.sections[store.section[i]].name;
    const s = latOf(f, store.position, i * 3);
    const y = store.position[i * 3 + 1];
    const cur = bySec.get(sec);
    if (!cur) bySec.set(sec, { minS: s, maxS: s, minY: y });
    else {
      if (s < cur.minS) cur.minS = s;
      if (s > cur.maxS) cur.maxS = s;
      if (y < cur.minY) cur.minY = y;
    }
  }

  const fasciaBlocks: string[] = [];
  let stripMinS = Infinity;
  let stripMaxS = -Infinity;
  let upperMinY = Infinity;
  for (const [sec, b] of bySec.entries()) {
    const midS = (b.minS + b.maxS) * 0.5;
    if (midS >= lowerMinS - 3.0 && midS <= lowerMaxS + 3.0) {
      fasciaBlocks.push(sec);
      if (b.minS < stripMinS) stripMinS = b.minS;
      if (b.maxS > stripMaxS) stripMaxS = b.maxS;
      if (b.minY < upperMinY) upperMinY = b.minY;
    }
  }
  if (!fasciaBlocks.length) return null;

  const gapM = upperMinY - lowerMaxY;
  // Require a genuine elevated balcony fascia wall (>= 1.5m vertical drop between tiers)
  if (gapM < 1.5) return null;

  const heightM = Math.max(1.8, Math.min(3.4, Math.round((gapM - 0.1) * 20) / 20));
  const bottomOffsetM = -Math.max(1.5, Math.min(3.3, Math.round((gapM - 0.3) * 20) / 20));
  const stripBotY = upperMinY + bottomOffsetM;
  const stripTopY = stripBotY + heightM;

  const sSpan = Math.max(1, allMaxS - allMinS);
  const ySpan = Math.max(1, allMaxY - allMinY);
  const leftIsMinS = viewerLeftIsMinS(stand);
  const uA = (stripMinS - allMinS) / sSpan;
  const uB = (stripMaxS - allMinS) / sSpan;
  const u0 = leftIsMinS ? uA : 1 - uB;
  const u1 = leftIsMinS ? uB : 1 - uA;
  const vBot = Math.max(0, Math.min(1, (stripBotY - allMinY) / ySpan));
  const vTop = Math.max(0, Math.min(1, (stripTopY - allMinY) / ySpan));

  const vbX = Math.round(u0 * 300 * 10) / 10;
  const vbW = Math.max(10, Math.round((u1 - u0) * 300 * 10) / 10);
  const vbY = Math.round((1 - vTop) * 100 * 10) / 10;
  const vbH = Math.max(4, Math.round((vTop - vBot) * 100 * 10) / 10);

  return {
    blocks: fasciaBlocks.sort(),
    heightM,
    bottomOffsetM,
    inFrontM: 2.15,
    viewBox: [vbX, vbY, vbW, vbH],
  };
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
