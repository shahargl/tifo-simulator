import { Matrix4, Quaternion, Vector3 } from 'three';
import type { SeatStore } from '../geometry/seatplan';
import type { Fan, StairSupporter } from './types';

/** Keep the last rendered values separate from editable tickets. In particular
 * a caller can reuse and mutate a Fan, or the raise interval inside its print. */
export function snapshot(fan: Fan): Fan {
  const copy = { ...fan };
  const print = fan.flagPrint;
  if (print) copy.flagPrint = { ...print, raise: print.raise && [...print.raise] };
  return copy;
}

/** Seat, presence and ticket vs stair were checked when matching slots.
 * Replay casting creates fresh objects even for unchanged fans in the stand. */
export function samePersona(a: Fan, b: Fan) {
  return a.pose === b.pose && a.motion === b.motion && a.prop === b.prop &&
    a.energy === b.energy && a.stance === b.stance && a.height === b.height && a.build === b.build &&
    a.propColor === b.propColor && a.srgbFlag === b.srgbFlag && a.flagAsset === b.flagAsset &&
    a.outfit === b.outfit && a.skin === b.skin && a.hair === b.hair && a.hairColor === b.hairColor &&
    a.pants === b.pants && a.beard === b.beard && a.hat === b.hat && a.beanie === b.beanie &&
    a.bucketHat === b.bucketHat && a.neckScarf === b.neckScarf &&
    a.glossyShirt === b.glossyShirt && a.looseStance === b.looseStance &&
    a.flagPrint?.panel === b.flagPrint?.panel && a.flagPrint?.sheet === b.flagPrint?.sheet &&
    a.flagPrint?.raise?.[0] === b.flagPrint?.raise?.[0] && a.flagPrint?.raise?.[1] === b.flagPrint?.raise?.[1];
}

/** Occupied tickets in list order, followed by occupied stair marks. A slot
 * indexes the same matrix, persona texels and aFan attributes at every LOD. */
export class FanSlots {
  readonly fans: Fan[] = [];
  private readonly directions: Float64Array;
  private ticketCount = 0;
  slotOf = new Int32Array(0);
  matrices = new Float32Array(0);

  constructor(private store: SeatStore, capacity: number) {
    this.directions = new Float64Array(2 * capacity);
  }

  matches(tickets: Fan[], stairs: readonly StairSupporter[]) {
    if (this.ticketCount !== tickets.length || this.slotOf.length !== tickets.length + stairs.length) return false;
    const { position, facing } = this.store;
    const { matrices, directions } = this;
    for (let i = 0; i < this.slotOf.length; i++) {
      const stair = i < tickets.length ? undefined : stairs[i - tickets.length];
      const f = stair ? stair.fan : tickets[i], slot = this.slotOf[i];
      if (f.present !== (slot >= 0)) return false;
      if (slot < 0) continue;
      if (this.fans[slot].seat !== f.seat) return false;
      // Positions are already in the matrix. Compare raw headings separately
      // so checking a replay never needs atan2, a quaternion or a new matrix.
      const p = slot * 16 + 12, d = slot * 2;
      if (stair) {
        const mark = stair.mark;
        if (matrices[p] !== Math.fround(mark.position[0]) || matrices[p+1] !== Math.fround(mark.position[1]) ||
            matrices[p+2] !== Math.fround(mark.position[2]) || directions[d] !== mark.facing[0] ||
            directions[d+1] !== mark.facing[1]) return false;
      } else {
        const j = f.seat * 3, k = f.seat * 2;
        if (matrices[p] !== position[j] || matrices[p+1] !== position[j+1] || matrices[p+2] !== position[j+2] ||
            directions[d] !== facing[k] || directions[d+1] !== facing[k+1]) return false;
      }
    }
    return true;
  }

  reset(tickets: Fan[], stairs: readonly StairSupporter[]) {
    this.ticketCount = tickets.length;
    this.slotOf = new Int32Array(tickets.length + stairs.length).fill(-1);
    this.fans.length = 0;
    for (let i = 0; i < this.slotOf.length; i++) {
      const f = i < tickets.length ? tickets[i] : stairs[i - tickets.length].fan;
      if (!f.present) continue;
      this.slotOf[i] = this.fans.length;
      this.fans.push(snapshot(f));
    }
    const m = new Matrix4(), q = new Quaternion(), pos = new Vector3();
    const up = new Vector3(0, 1, 0), one = new Vector3(1, 1, 1);
    const { position, facing } = this.store;
    this.matrices = new Float32Array(this.fans.length * 16);
    for (let i = 0; i < this.slotOf.length; i++) {
      const slot = this.slotOf[i];
      if (slot < 0) continue;
      const mark = i < tickets.length ? undefined : stairs[i - tickets.length].mark;
      const seat = this.fans[slot].seat;
      const x = mark ? mark.facing[0] : facing[seat * 2];
      const z = mark ? mark.facing[1] : facing[seat * 2 + 1];
      this.directions[slot * 2] = x;
      this.directions[slot * 2 + 1] = z;
      if (mark) pos.fromArray(mark.position);
      else pos.fromArray(position, seat * 3);
      q.setFromAxisAngle(up, Math.atan2(x, z));
      m.compose(pos, q, one).toArray(this.matrices, slot * 16);
    }
  }
}
