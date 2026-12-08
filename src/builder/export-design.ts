import { zipSync } from 'three/addons/libs/fflate.module.js';
import { seatId, type SeatStore } from '../geometry/seatplan';
import type { TifoSeatDesign, TifoSpec } from '../tifo/types';
import { physicalKey, type Material } from './paint-model';

/** Unzip inside tifos/: both the Vite dev index and the build discover this directory. */
export const DESIGN_ID = 'original-gate-45';
type Cues = { flag: string; card: string };

export function exportDesign(store: SeatStore, roles: ReadonlyMap<number, Material>, cues: Cues): Blob {
  // Count across the entire inventory, not just the painted seats: the other
  // occurrence of an ambiguous ticket label might be unpainted.
  const labels = new Set<string>(), repeated = new Set<string>();
  for (let i = 0; i < store.count; i++) {
    const id = seatId(store, i);
    if (labels.has(id)) repeated.add(id);
    labels.add(id);
  }
  const fields: Record<Material['kind'], TifoSeatDesign> = {
    card: { palette: {}, seats: Object.create(null) },
    flag: { palette: {}, seats: Object.create(null) },
  };
  const stands = new Set<SeatStore['stand'][number]>();
  for (const [i, role] of [...roles].sort(([a], [b]) => a - b)) {
    if (!Number.isInteger(i) || i < 0 || i >= store.count) throw new RangeError(`Unknown ticket index: ${i}`);
    if ((role.kind !== 'flag' && role.kind !== 'card') || !/^#[\da-f]{6}$/i.test(role.color))
      throw new Error(`Invalid material for ticket ${seatId(store, i)}`);
    const id = seatId(store, i);
    const address = repeated.has(id) ? physicalKey(store, i) : id;
    const field = fields[role.kind], colorId = `ink-${role.color.slice(1).toLowerCase()}`;
    field.seats[address] = colorId;
    field.palette[colorId] = role.color;
    stands.add(store.stand[i]);
  }

  const spec: TifoSpec = {
    specVersion: '0.1', id: DESIGN_ID, stadium: 'bloomfield',
    title: { en: 'Original Gate 4–5 design', he: 'עיצוב מקורי לשערים 4–5' },
    stands: stands.size ? [...stands] : ['north'],
    summary: 'An original supporter design. Tickets not listed in a field receive no material.',
    // Historical rendering treats the first unclassified colour as the bare
    // crowd. Never use a real ink for that sentinel (including black ink).
    palette: [{ id: 'unassigned', color: '#202020', note: 'No display material.' }],
    elements: [],
  };
  const files: Record<string, Uint8Array<ArrayBuffer>> = {};
  const write = (path: string, value: unknown) => {
    files[`${DESIGN_ID}/${path}`] = new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n');
  };
  const inks = new Map<string, string>();
  for (const kind of ['card', 'flag'] as const) {
    const field = fields[kind], colors = Object.keys(field.palette);
    if (!colors.length) continue;
    const id = kind === 'card' ? 'cards' : 'flags', seatMap = `design/seats-${id}.json`;
    spec.elements.push({ id, kind: kind === 'card' ? 'cards' : 'handFlags', status: 'designed',
      description: cues[kind], colors, seatMap });
    write(seatMap, field);
    for (const color of colors) inks.set(color, field.palette[color]);
  }
  for (const [id, color] of inks) spec.palette.push({ id, color });
  write('tifo.json', spec);
  // Keep both instructions even when a design currently uses only one material.
  write('design/cues.json', { flag: cues.flag, card: cues.card });
  // Three ships fflate. Store the small UTF-8 files with a fixed local DOS
  // date so the same design has the same bytes independent of the clock.
  const zip = zipSync(files, { level: 0, mtime: new Date(1980, 0, 1) });
  return new Blob([new Uint8Array(zip)], { type: 'application/zip' });
}

export function downloadDesign(store: SeatStore, roles: ReadonlyMap<number, Material>, cues: Cues): void {
  const url = URL.createObjectURL(exportDesign(store, roles, cues));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${DESIGN_ID}.zip`;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    // Give the browser time to consume the URL after the click dispatch.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
