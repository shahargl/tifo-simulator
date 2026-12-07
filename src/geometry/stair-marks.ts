import { hash01, seatId, type SeatStore } from './seatplan';
import type { Vomitory } from './vomitories';

type Plan = [number, number];
type Point = [number, number, number];

export interface StairMark {
  key: string;
  /** Foot origin on the tread (not a chair origin: do not add a seat offset). */
  position: [number, number, number];
  facing: [number, number];
  /** Adjacent real ticket, for stand/section/row context only. */
  nearSeat: number;
}

type NearSeats = (x: number, z: number, r: number, visit: (i: number) => void) => void;

/** Place feet only on extensions that the concrete builder actually granted. A
 * half-flight belongs to the end seat that generated it; this also works where
 * the opposite row's normal differs and the two tread ends don't line up. */
export function stairMarkCollector(store: SeatStore, portals: Vomitory[], near: NearSeats) {
  const candidates: StairMark[] = [];
  const tubes: [Point, Point][] = [];
  const homeEnd = (i: number) => {
    const gate = store.sections[store.section[i]].gate;
    // The pitch frame has its north goal at +X. The map labels the turned
    // corner banks and the perpendicular accessible strip as Gate 4/5 too.
    return store.stand[i] === 'north' && (gate === '4' || gate === '5') && store.facing[2*i] < -.85 && /^\d+$/.test(store.group[i]);
  };
  const northPortals = portals.filter(v => v.stand === 'north');
  const blockedByPortal = (x: number, y: number, z: number) => northPortals.some(v => {
    const dx = x - v.mouth[0], dz = z - v.mouth[2];
    const back = -(dx*v.facing[0] + dz*v.facing[1]);
    const side = Math.abs(dx*v.facing[1] - dz*v.facing[0]);
    // Reserve the portal (including its covered landing) through its last
    // tunnel row, and its approach down to the gangway. The next row up is
    // an ordinary flight again. Run matches the access stair in buildPodiums.
    const approach = Math.ceil(Math.max(0,v.floorY)/.17)*.28;
    return side < v.width/2 + .6 && back >= -approach-.4
      && back <= Math.hypot(v.back[0]-v.mouth[0],v.back[2]-v.mouth[2]) + .4 && y < v.roofY - .01;
  });
  return {
    end(from: number, across: number, out: Plan, half: number) {
      if (from < 0 || !homeEnd(from) || !homeEnd(across) || store.row[from] !== store.row[across]) return;
      // Require two distinct flanking seating blocks. Two banks within one
      // block can instead surround a service/gantry cutout (315 at the rear).
      if (store.section[from] === store.section[across]) return;
      // Without a portal survey a broad discontinuity cannot be distinguished
      // from an open mouth. Fail closed; narrow surveyed stair flights remain.
      if (!northPortals.length && half > 1.7) return;
      const lo = .59, hi = half - .40; // end chair + shoulders; centre rail + shoulders
      if (hi < lo) return;
      const lanes = 1 + Math.floor((hi-lo)/.78);
      const p = 3*from, f = 2*from;
      const y = store.position[p+1];
      const faceLen = Math.hypot(store.facing[f], store.facing[f+1]);
      const facing: Plan = [store.facing[f]/faceLen, store.facing[f+1]/faceLen];
      const front: Plan = [out[1], -out[0]];
      if (front[0]*facing[0] + front[1]*facing[1] < 0) { front[0] *= -1; front[1] *= -1; }
      const slack = hi-lo - (lanes-1)*.78;
      for (let lane=0; lane<lanes; lane++) {
        const key = `stair:${seatId(store,from)}:${store.sections[store.section[across]].name}:${lane}`;
        const along = lo + lane*.78 + slack/2 + (hash01(key,1)-.5)*Math.min(slack,.13);
        // Stand a little forward on the tread, away from the riser behind.
        const fore = .10 + (hash01(key,2)-.5)*.09;
        const x = store.position[p] + along*out[0] + fore*front[0];
        const z = store.position[p+2] + along*out[1] + fore*front[1];
        if (blockedByPortal(x,y,z)) continue;
        let clear = true;
        near(x,z,1.1,i => {
          if (!clear || Math.abs(store.position[3*i+1]-y) > 1.8) return;
          const dx = x-store.position[3*i], dz = z-store.position[3*i+2];
          const fx = store.facing[2*i], fz = store.facing[2*i+1];
          // Allow for the folded chair *behind* its survey pin as well as a
          // supporter just ahead. Check other rows too, including angled ends.
          const forward = dx*fx + dz*fz, side = dx*fz - dz*fx;
          if (Math.hypot(dx,dz) < .57 || (Math.abs(side) < .53 && forward > -.70 && forward < .47)) clear = false;
        });
        if (clear) candidates.push({key,position:[x,y,z],facing,nearSeat:from});
      }
    },
    rail(a: Point, b: Point) { tubes.push([a,b]); },
    candidates,
    finish(output: StairMark[], blocked: Set<StairMark>) {
      const placed: StairMark[] = [];
      for (const mark of candidates) {
        if (blocked.has(mark)) continue;
        const [x,y,z] = mark.position;
        if (tubes.some(([a,b]) => {
          if (Math.max(a[1],b[1]) < y || Math.min(a[1],b[1]) > y+1.9) return false;
          const dx=b[0]-a[0], dz=b[2]-a[2];
          const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz || 1)));
          return Math.hypot(x-a[0]-t*dx,z-a[2]-t*dz) < .38;
        })) continue;
        if (placed.some(({position:p}) => Math.abs(p[1]-y)<1.9 && Math.hypot(x-p[0],z-p[2]) < .62)) continue;
        placed.push(mark);
      }
      output.push(...placed);
    },
  };
}
