import type { Fan } from '../crowd/types';
import { seatId, type SeatStore } from '../geometry/seatplan';
import type { TifoSeatDesign } from './types';

export type FlagRole = { kind: 'flag' | 'card'; color: string; id: string };
export type FlagStroke = ReadonlyMap<string, string | null>;

/** One address book per venue. Never address stair extras or renderer draw slots. */
const addresses = new WeakMap<SeatStore, Map<string, number>>();
function tickets(store: SeatStore) {
  let ids = addresses.get(store);
  if (!ids) {
    ids = new Map();
    for (let i = 0; i < store.count; i++) ids.set(seatId(store, i), i);
    addresses.set(store, ids);
  }
  return ids;
}

/** The builder and replay use the same seat map. A stroke returns an inverse
 * stroke for undo; snapshots can be saved as ordinary TifoSeatDesign JSON. */
export function flagDesign(
  store: SeatStore,
  design: TifoSeatDesign,
  colors: readonly string[] | undefined,
  fallback: string,
  roleKind: 'flag' | 'card' = 'flag',
) {
  const ids = tickets(store);
  const roles = new Map<number, FlagRole>();
  const seats = new Map(Object.entries(design.seats));
  const isCloth = (id: string) => (colors?.length ? colors.includes(id) : id !== fallback);
  function sync(ticket: string, id: string | null) {
    const i = ids.get(ticket);
    if (i === undefined) return; // older designs can include retired tickets
    if (id !== null && isCloth(id) && Object.hasOwn(design.palette, id) && design.palette[id]) {
      roles.set(i, { kind: roleKind, color: design.palette[id], id });
    } else roles.delete(i);
  }
  for (const [ticket, id] of seats) sync(ticket, id);
  let revision = 0;
  function paint(stroke: FlagStroke): FlagStroke {
    const undo = new Map<string, string | null>();
    for (const [ticket, id] of stroke) {
      if (!ids.has(ticket)) throw Error(`Unknown ticket: ${ticket}`);
      if (id !== null && !Object.hasOwn(design.palette, id)) throw Error(`Unknown palette entry: ${id}`);
      const previous = seats.get(ticket) ?? null;
      if (previous !== id) undo.set(ticket, previous);
    }
    // Apply only after validating the entire stroke.
    for (const ticket of undo.keys()) {
      const id = stroke.get(ticket)!;
      if (id === null) seats.delete(ticket);
      else seats.set(ticket, id);
      sync(ticket, id);
    }
    if (undo.size) revision++;
    return undo;
  }
  return {
    roles: roles as ReadonlyMap<number, FlagRole>,
    get revision() {
      return revision;
    },
    paint,
    snapshot: (): TifoSeatDesign => structuredClone({ ...design, seats: Object.fromEntries(seats) }),
  };
}

export function armsUp(fan: Fan): Fan {
  return { ...fan, prop: 'none', pose: 'armsUp', motion: 'hold' };
}

/** The percentage is deterministic per ticket, including on seek and undo. */
export function waveOrHold(
  fan: Fan,
  color: string,
  share: number | undefined,
  terrace?: boolean,
  srgbFlag?: boolean,
): Fan {
  if (share !== undefined && ((((fan.seat * 40503 + 17) >>> 0) % 997) / 997) * 100 >= share) return armsUp(fan);
  return {
    ...fan,
    prop: 'flag',
    propColor: color,
    srgbFlag,
    pose: 'flag',
    motion: terrace ? 'terraceWave' : 'wave',
    energy: 0.55 + (fan.energy % 0.45),
  };
}

/** Flat overhead stadium tifo placard (פלקט) held still so adjacent seats form a crisp pixel mosaic. */
export function holdCard(fan: Fan, color: string): Fan {
  return {
    ...fan,
    prop: 'card',
    propColor: color,
    srgbFlag: true,
    pose: 'card',
    motion: 'hold',
    energy: 0.12 + (fan.energy % 0.12),
  };
}
