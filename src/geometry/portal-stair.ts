/**
 * The stair down from a raised portal: a portal at the step between a low front section and the
 * raised tier opens a couple of metres up with nothing in front of it, so a flight comes down from
 * it to the walkway between side walls whose tops fall with it (render/podiums.ts draws it;
 * scripts/export-seats.ts hands its footprint to the tifo tools, so a manuela hangs in front of it).
 */
import type { Vomitory } from './vomitories';
import type { SeatStore } from './seatplan';

/** The widest clear lane (lateral offsets in the vomitory's frame, +x = right of its facing) in
 * front of a vomitory's mouth for `run` metres: no seat at any height. Null if under `min` wide. */
export function clearLane(store: SeatStore, v: Vomitory, run: number, half: number, min: number): [number, number] | null {
  const [fx, fz] = v.facing;
  const blocked: [number, number][] = [];
  for (let i = 0; i < store.count; i++) {
    const ox = store.position[i * 3] - v.mouth[0];
    const oz = store.position[i * 3 + 2] - v.mouth[2];
    const ahead = ox * fx + oz * fz;
    // local +x in frame(): rotation by atan2(fx, fz) about Y sends +x to (fz, -fx)
    const side = ox * fz - oz * fx;
    if (ahead > 0.2 && ahead < run + 0.4 && Math.abs(side) < half + 0.8) blocked.push([side - 0.55, side + 0.55]);
  }
  blocked.sort((p, q) => p[0] - q[0]);
  let best: [number, number] | null = null;
  let from = -half;
  const take = (lo: number, hi: number) => {
    if (hi - lo >= min && (!best || hi - lo > best[1] - best[0])) best = [lo, hi];
  };
  for (const [lo, hi] of blocked) {
    if (lo > from) take(from, Math.min(lo, half));
    from = Math.max(from, hi);
    if (from >= half) break;
  }
  if (from < half) take(from, half);
  return best;
}

const RISE = 0.17;
const TREAD = 0.28;
/** Side-wall tops over the steps, at the portal and at the foot (m above the steps' line). */
export const STAIR_WALL = 1.05;

/** The flight in front of a vomitory's mouth, or null where it opens at the walkway (floor under
 * 1.2 m) or no seat-free lane leads down. `lane`: lateral offsets in the vomitory's frame (+x right
 * of its facing); `run`: metres out from the mouth. */
export function portalStair(store: SeatStore, v: Vomitory) {
  if (v.floorY <= 1.2) return null;
  const nSteps = Math.ceil(v.floorY / RISE);
  const run = nSteps * TREAD;
  const lane = clearLane(store, v, run, v.width / 2 + 0.25, 1.4);
  return lane ? { nSteps, run, lane } : null;
}

/** The flight with its side walls in plan, pitch frame: corners [x, z] (mouth side, then foot side)
 * and the walls' top at the mouth and at the foot. */
export function stairFootprint(store: SeatStore, v: Vomitory) {
  const st = portalStair(store, v);
  if (!st) return null;
  const [fx, fz] = v.facing;
  const at = (side: number, ahead: number): [number, number] => [v.mouth[0] + fx * ahead + fz * side, v.mouth[2] + fz * ahead - fx * side];
  const lo = st.lane[0] - 0.22, hi = st.lane[1] + 0.22;
  return {
    footprint: [at(lo, -0.3), at(hi, -0.3), at(lo, st.run), at(hi, st.run)],
    top: [v.floorY + STAIR_WALL, STAIR_WALL] as [number, number],
  };
}
