/**
 * Vomitories (the tunnels that bring fans up into a tier), detected from the
 * seat plan itself: where neighbouring seats in the same row are much further
 * apart than a stair (≥ minGap) for several rows starting at the front of a
 * tier, there is a tunnel mouth. Pure TS: shared by renderer and spec checker.
 */
import type { StadiumSpec } from '../spec/types';
import type { SeatStore } from './seatplan';

export interface Vomitory {
  id: string;
  /** Entrance number(s) of the seats either side (what is painted above the mouth). */
  entrance: string;
  stand: string;
  rows: [number, number];
  /** Centre of the mouth at floor level, and the centre of the back end, pitch frame. */
  mouth: [number, number, number];
  back: [number, number, number];
  /** Unit plan direction toward the pitch. */
  facing: [number, number];
  /** Clear width between the seats either side. */
  width: number;
  floorY: number;
  roofY: number;
}

interface Gap {
  row: number;
  a: number; // seat index, lower angle side
  b: number;
  mx: number;
  mz: number;
  d: number;
}

export function detectVomitories(spec: StadiumSpec, store: SeatStore): Vomitory[] {
  const cfg = { minGap: 3.8, maxGap: 8.5, minRows: 3, tierStartRows: [7], ...spec.seatPlan.vomitories };
  const minTier = Math.min(...cfg.tierStartRows);
  const P = store.position;

  // seats per numeric row, sorted by angle about the centre spot
  const byRow = new Map<number, number[]>();
  for (let i = 0; i < store.count; i++) {
    const r = Number.parseInt(store.row[i], 10);
    if (!Number.isFinite(r) || r < minTier) continue;
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r)!.push(i);
  }
  const gapsByRow = new Map<number, Gap[]>();
  for (const [r, idx] of byRow) {
    const ang = new Map(idx.map((i) => [i, Math.atan2(P[i * 3 + 2], P[i * 3])]));
    idx.sort((u, v) => ang.get(u)! - ang.get(v)!);
    const gaps: Gap[] = [];
    const n = idx.length;
    for (let k = 0; k < n; k++) {
      const a = idx[k];
      // next seat round the bowl on the same row line (same height: skips e.g. a tier stacked above)
      let b = -1;
      for (let s = 1; s < Math.min(n, 80); s++) {
        const c = idx[(k + s) % n];
        if (Math.abs(P[c * 3 + 1] - P[a * 3 + 1]) < 0.3) {
          b = c;
          break;
        }
      }
      if (b < 0) continue;
      const d = Math.hypot(P[b * 3] - P[a * 3], P[b * 3 + 2] - P[a * 3 + 2]);
      if (d >= cfg.minGap && d <= cfg.maxGap)
        gaps.push({ row: r, a, b, d, mx: (P[a * 3] + P[b * 3]) / 2, mz: (P[a * 3 + 2] + P[b * 3 + 2]) / 2 });
    }
    gapsByRow.set(r, gaps);
  }

  // chain gaps across consecutive rows
  const used = new Set<Gap>();
  const out: Vomitory[] = [];
  const rowsSorted = [...gapsByRow.keys()].sort((x, y) => x - y);
  for (const r0 of rowsSorted) {
    if (!cfg.tierStartRows.includes(r0)) continue;
    for (const g0 of gapsByRow.get(r0)!) {
      if (used.has(g0)) continue;
      const chain = [g0];
      for (let r = r0 + 1; ; r++) {
        const prev = chain[chain.length - 1];
        const next = (gapsByRow.get(r) ?? []).find((g) => !used.has(g) && Math.hypot(g.mx - prev.mx, g.mz - prev.mz) < 2.2);
        if (!next) break;
        chain.push(next);
      }
      if (chain.length < cfg.minRows) continue;
      chain.forEach((g) => used.add(g));
      out.push(toVomitory(store, chain, out.length));
    }
  }
  return out;
}

function toVomitory(store: SeatStore, chain: Gap[], n: number): Vomitory {
  const P = store.position;
  const F = store.facing;
  const first = chain[0];
  const last = chain[chain.length - 1];
  let fx = F[first.a * 2] + F[first.b * 2];
  let fz = F[first.a * 2 + 1] + F[first.b * 2 + 1];
  const fl = Math.hypot(fx, fz) || 1;
  fx /= fl;
  fz /= fl;
  const y0 = (P[first.a * 3 + 1] + P[first.b * 3 + 1]) / 2;
  const y1 = (P[last.a * 3 + 1] + P[last.b * 3 + 1]) / 2;
  const riser = chain.length > 1 ? (y1 - y0) / (chain.length - 1) : 0.45;
  const width = Math.min(...chain.map((g) => g.d)) - 0.44 - 0.2;
  const ea = store.group[first.a];
  const eb = store.group[first.b];
  // Entrance numbers run with the seat order round the bowl, and a vomitory carries the number of
  // the seats on its lower side (north end: 314|315 → 44, 315|316 → 45, 316|317 → 46).
  const num = (g: string) => /^\d/.test(g);
  const entrance = ea === eb ? ea : num(ea) ? ea : num(eb) ? eb : ea;
  return {
    id: `vom-${n + 1}`,
    entrance,
    stand: store.stand[first.a],
    rows: [first.row, last.row],
    // front edge of the first row's tread, back edge of the last row's tread
    mouth: [first.mx + fx * 0.45, y0 - riser, first.mz + fz * 0.45],
    back: [last.mx - fx * 0.4, y1, last.mz - fz * 0.4],
    facing: [fx, fz],
    width,
    floorY: y0 - riser - 0.45,
    roofY: y1 + riser,
  };
}
