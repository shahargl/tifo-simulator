// The only seat-data adapter. The engine itself doesn't import the production app.
import { buildSeatStore, type SeatPlanFile } from '../../src/geometry/seatplan';
import type { StadiumSpec } from '../../src/spec/types';
import type { Fan } from '../../src/crowd/types';
import { generateRow, type Placement, type Supporter } from './identity';

export function sampleGate(spec: StadiumSpec, plan: SeatPlanFile) {
  const store = buildSeatStore(spec, plan);
  const entries = new Map<string, number>();
  for (let i = 0; i < store.count; i++) {
    if (store.sections[store.section[i]].name !== '315' || store.group[i] !== '44') continue;
    const key = `${store.row[i]}/${store.seat[i]}`;
    if (entries.has(key)) throw new Error(`Ambiguous Gate 4–5 fixture: ${key}`);
    entries.set(key, i);
  }
  function seat(row: number, number: number) {
    const i = entries.get(`${row}/${number}`);
    if (i === undefined) throw new Error(`Missing Gate 4–5 fixture: ${row}/${number}`);
    const p = i * 3, d = i * 2;
    const place: Placement = {
      key: `315/44/${row}/${number}`,
      position: [store.position[p], store.position[p + 1], store.position[p + 2]],
      facing: [store.facing[d], store.facing[d + 1]],
      pocket: `315/44/${row}/${Math.floor((number - 135) / 2)}`,
      // Positive seat numbers run to world +Z here; the fan's local +X points that way.
      toward: (number - 135) % 2 === 0 ? 1 : -1,
    };
    return {i, place};
  }
  const patch = [14, 15, 16].flatMap(row => Array.from({length: 8}, (_, k) => seat(row, 135 + k)));
  return {
    store, indices: patch.map(p => p.i),
    row: (seed: number) => generateRow(patch.map(p => p.place), seed),
    spectator: seat(17, 138).place, neighbour: seat(17, 139).place,
  };
}

/** Comparable production-renderer fixtures; no global crowd or historical tifo edits. */
export function baselineFans(supporters: readonly Supporter[], indices: number[]): Fan[] {
  const channel=(hex:string,i:number)=>parseInt(hex.slice(1+i*2,3+i*2),16);
  const outfit=(hex:string)=>channel(hex,1)>155?'hapoel-away':
    channel(hex,0)-channel(hex,1)>45?'hapoel-home':'black-tee';
  return supporters.map((f, k) => ({
    seat: indices[k], present: true,
    outfit: outfit(f.shirt),
    skin: Math.max(0, Math.min(1,(234-channel(f.skin,0))/101)),
    hair: (['short', 'long', 'bald'] as const)[f.model % 3],
    hairColor: f.hair, beard: f.model % 5 === 0, hat: null,
    pants: f.pants, height: f.height, build: f.build, stance: 'stand', pose: 'rest',
    motion: 'sway', energy: f.energy, prop: 'none', propColor: '#ffffff',
  }));
}
