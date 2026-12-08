/**
 * Seat model: the official seat plan (derived/seatplan.json) lifted into 3D
 * with the spec's row-height profiles. Pure TS — shared by the renderer and
 * scripts/check-spec.ts.
 *
 * This is the foundation the tifo engine builds on: every seat has a stable
 * index, an id ("<block>-<row>-<seat>"), a world position and a facing.
 */
import type { RowRun, StadiumSpec, StandSide } from '../spec/types';

export interface SeatPlanFile {
  totalSeats: number;
  sections: { name: string; gate: string | null; category: string | null; polygon: [number, number][] }[];
  seats: { section: number[]; group: string[]; row: string[]; seat: string[]; x: number[]; z: number[]; fx: number[]; fz: number[] };
  respacing: Record<string, unknown>;
}

export interface SeatStore {
  count: number;
  /** xyz per seat (tread height; the seat model sits on it). */
  position: Float32Array;
  /** plan facing (toward the pitch), xz per seat */
  facing: Float32Array;
  /** normalised height within the seat's stand, 0..1 */
  t: Float32Array;
  section: Uint16Array;
  stand: StandSide[];
  row: string[];
  seat: string[];
  group: string[];
  sections: SeatPlanFile['sections'];
  /** sections index → stand */
  sectionStand: StandSide[];
  warnings: string[];
}

export function standOfSection(spec: StadiumSpec, gate: string | null): StandSide {
  return (gate && spec.seatPlan.standOfGate[gate]) || 'west';
}

function runFor(runs: RowRun[], row: number): RowRun | undefined {
  // exact range first, else the nearest run (handles e.g. row 4 in 3xx corners)
  const hit = runs.find((r) => row >= r.rows[0] && row <= r.rows[1]);
  if (hit) return hit;
  let best: RowRun | undefined;
  let bestD = Infinity;
  for (const r of runs) {
    const d = row < r.rows[0] ? r.rows[0] - row : row - r.rows[1];
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

export function rowHeight(spec: StadiumSpec, sectionName: string, stand: StandSide, rowName: string): number | null {
  const row = Number.parseInt(rowName, 10);
  if (!Number.isFinite(row)) return null;
  // an override applies to its listed sections, and only to the rows in its range
  const ov = spec.profiles.sectionOverrides.find((o) => o.sections.includes(sectionName) && row >= o.rows[0] && row <= o.rows[1]);
  const run = ov ?? runFor(spec.profiles.stands[stand], row);
  if (!run) return null;
  return run.y0 + (row - run.rows[0]) * run.riser;
}

export function buildSeatStore(spec: StadiumSpec, plan: SeatPlanFile): SeatStore {
  const n = plan.seats.x.length;
  const position = new Float32Array(n * 3);
  const facing = new Float32Array(n * 2);
  const t = new Float32Array(n);
  const section = new Uint16Array(n);
  const stand: StandSide[] = new Array(n);
  const warnings: string[] = [];
  const sectionStand = plan.sections.map((s) => standOfSection(spec, s.gate));

  // Rows without a numeric name (e.g. one in the accessible areas) take the
  // height of the nearest numbered seat in the same section.
  for (let i = 0; i < n; i++) {
    const si = plan.seats.section[i];
    const sec = plan.sections[si];
    const st = sectionStand[si];
    const y = rowHeight(spec, sec.name, st, plan.seats.row[i]);
    position[i * 3] = plan.seats.x[i];
    position[i * 3 + 1] = y ?? Number.NaN;
    position[i * 3 + 2] = plan.seats.z[i];
    facing[i * 2] = plan.seats.fx[i];
    facing[i * 2 + 1] = plan.seats.fz[i];
    section[i] = si;
    stand[i] = st;
  }
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(position[i * 3 + 1])) continue;
    let best = 0;
    let bd = Infinity;
    for (let j = 0; j < n; j++) {
      if (section[j] !== section[i] || Number.isNaN(position[j * 3 + 1])) continue;
      const d = (position[j * 3] - position[i * 3]) ** 2 + (position[j * 3 + 2] - position[i * 3 + 2]) ** 2;
      if (d < bd) {
        bd = d;
        best = position[j * 3 + 1];
      }
    }
    position[i * 3 + 1] = bd < Infinity ? best : 1;
    warnings.push(`seat ${plan.sections[section[i]].name} row "${plan.seats.row[i]}" has no row number; height borrowed from a neighbour`);
  }

  const lo: Record<string, number> = {};
  const hi: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const y = position[i * 3 + 1];
    lo[stand[i]] = Math.min(lo[stand[i]] ?? Infinity, y);
    hi[stand[i]] = Math.max(hi[stand[i]] ?? -Infinity, y);
  }
  for (let i = 0; i < n; i++) {
    const a = lo[stand[i]];
    const b = hi[stand[i]];
    t[i] = b > a ? (position[i * 3 + 1] - a) / (b - a) : 0;
  }
  return {
    count: n,
    position,
    facing,
    t,
    section,
    stand,
    row: plan.seats.row,
    seat: plan.seats.seat,
    group: plan.seats.group,
    sections: plan.sections,
    sectionStand,
    warnings: [...new Set(warnings)],
  };
}

export function seatId(store: SeatStore, i: number): string {
  return `${store.sections[store.section[i]].name}-${store.row[i]}-${store.seat[i]}`;
}

/** Design-address fallback for colliding ticket labels; coordinates are surveyed centimetres.
 * Historical replays deliberately keep using seatId() and its original lookup semantics. */
export function physicalKey(s: SeatStore, i: number): string {
  const section = s.sections[s.section[i]];
  return JSON.stringify([section.gate, section.name, s.row[i], s.seat[i],
    Math.round(100 * s.position[i * 3]), Math.round(100 * s.position[i * 3 + 2])]);
}

/** Deterministic 32-bit hash → [0,1). Stable seat colours across reloads. */
export function hash01(str: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Palette id for seat i under the spec's stochastic gradient. */
export function seatPaletteId(spec: StadiumSpec, store: SeatStore, i: number): string {
  const { stops, seed } = spec.seating.pattern;
  const tt = store.t[i];
  let k = 0;
  while (k < stops.length - 2 && tt > stops[k + 1].t) k++;
  const a = stops[k];
  const b = stops[Math.min(k + 1, stops.length - 1)];
  const f = b.t > a.t ? Math.min(1, Math.max(0, (tt - a.t) / (b.t - a.t))) : 0;
  const ids = [...new Set([...Object.keys(a.weights), ...Object.keys(b.weights)])];
  const w = ids.map((id) => (a.weights[id] ?? 0) * (1 - f) + (b.weights[id] ?? 0) * f);
  const total = w.reduce((s, v) => s + v, 0);
  let r = hash01(seatId(store, i), seed) * total;
  for (let j = 0; j < ids.length; j++) if ((r -= w[j]) < 0) return ids[j];
  return ids[ids.length - 1];
}
