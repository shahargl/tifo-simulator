import { capoFrame } from '../geometry/capo-platform';
import type { SeatStore } from '../geometry/seatplan';
import type { Vomitory } from '../geometry/vomitories';
import type { CapoPlatformSpec } from '../spec/types';
import type { Fan } from './types';

/** Metres in capoFrame: positive `side` follows frame.right, positive `pitch`
 * follows frame.facing. These target an occupied ticket, not a floating XYZ.
 * The drum dimensions are in a 1.75 m player's local frame. */
export interface DrumStation {
  side: number;
  pitch: number;
  yaw?: number;
  snapRadius?: number;
  radius?: number;
  depth?: number;
  tilt?: number;
  headY?: number;
  headZ?: number;
  shell?: string;
  head?: string;
  /** Hardware below the rim isn't resolved; omit estimated portable spurs if tuning a particular match. */
  spurs?: boolean;
  /** Offset in beats and beats between successive strikes (alternating hands). */
  phase?: number;
  beatsPerHit?: number;
}

/**
 * Study placement, not a survey of this or any other fixture.
 * See stadiums/bloomfield/reference/gate45-capo/drummers.md. The home
 * Be'er Sheva shell crop resolves the dark finish, stickers, hardware and
 * black mallets. Petah Tikva and Maccabi Haifa resolve two separate drums
 * among the fans left of the raised leaders, toward 44; neither yields a
 * precise ticket, tempo, unoccluded support, or exhaustive personnel count.
 * Use two points on the lower tread, with ordinary fans in between.
 */
export const ESTIMATED_DRUM_STATIONS: readonly DrumStation[] = [
  { side: -1.95, pitch: .81, yaw: .06, radius: .29, depth: .54, shell: '#26242a', phase: .04 },
  { side: -4.31, pitch: .49, yaw: -.07, radius: .28, depth: .51, shell: '#302c2e', phase: 0 },
];

export interface DrumAssignment { seat: number; fan: Fan; station: DrumStation; stationIndex: number }
export interface DrumCast {
  /** Render copy ONLY. The original roster still describes occupied tickets for
   * seat hiding, picking, tifo, etc. Unclaimed entries retain object identity. */
  roster: Fan[];
  /** SeatStore indices, not indices into roster. Exclude from foreground LOD. */
  claimed: ReadonlySet<number>;
  assignments: DrumAssignment[];
}

/** Build the bounded candidate lists once; a camera update never searches the
 * stands. Recasting after a tifo/occupancy change can only use present fans
 * with free hands. Don't steal a choreographed role or a neighbouring block. */
export function drumSeatPicker(store: SeatStore, p: CapoPlatformSpec, portals: Vomitory[],
  stations: readonly DrumStation[] = ESTIMATED_DRUM_STATIONS) {
  const c = capoFrame(p, portals);
  const bins = stations.map(() => [] as { seat: number; error: number }[]);
  for (let seat = 0; seat < store.count; seat++) {
    if (store.stand[seat] !== p.stand) continue;
    const dx = store.position[seat*3] - c.front[0], dz = store.position[seat*3+2] - c.front[2];
    const side = dx*c.right[0] + dz*c.right[1], pitch = dx*c.facing[0] + dz*c.facing[1];
    // Leave room for the instrument as well as the player at the platform rear.
    if (Math.abs(side) < p.width/2+.34 && pitch > -p.depth-.78 && pitch < .25) continue;
    stations.forEach((s, i) => {
      const error = (s.side-side)**2 + (s.pitch-pitch)**2;
      if (error <= (s.snapRadius ?? .85)**2) bins[i].push({seat, error});
    });
  }
  const candidates = new Set<number>();
  for (const bin of bins) {
    bin.sort((a,b) => a.error-b.error || a.seat-b.seat);
    for (const {seat} of bin) candidates.add(seat);
  }
  return (fans: Fan[], enabled: boolean, reserved?: ReadonlySet<number>): DrumCast => {
    const claimed = new Set<number>(), assignments: DrumAssignment[] = [];
    if (!enabled || !fans.length) return { roster: fans, claimed, assignments };
    const valid = new Map<number, number>();
    for (let i=0; i<fans.length; i++) {
      const f=fans[i];
      if (candidates.has(f.seat) && !reserved?.has(f.seat) && f.present && f.height>0 &&
          f.stance==='stand' && f.prop==='none' && f.motion!=='hold' && f.pose!=='phone') valid.set(f.seat, i);
    }
    let roster = fans;
    bins.forEach((bin, stationIndex) => {
      const winner = bin.find(({seat}) => valid.has(seat) && !claimed.has(seat) &&
        assignments.every(a => Math.hypot(store.position[3*a.seat]-store.position[3*seat],
          store.position[3*a.seat+2]-store.position[3*seat+2]) >= .76));
      if (!winner) return;
      const {seat} = winner, i = valid.get(seat)!;
      if (roster===fans) roster=fans.slice();
      claimed.add(seat);
      assignments.push({seat, fan:fans[i], station:stations[stationIndex], stationIndex});
      roster[i]={...fans[i], present:false};
    });
    return {roster, claimed, assignments};
  };
}
