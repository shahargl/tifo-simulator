import type { TifoSpec } from '../tifo/types';

export interface MoveCue { from: number; to: number }
export interface CuePart {
  id: string;
  name: string;
  kind: string;
  description: string;
  /** The authored cue, not the current edit. Use read(id) for the draft. */
  cue?: MoveCue;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Source = MoveCue & { mesh: string };
type Change = { id: string; before: MoveCue; after: MoveCue };

// Display names for the reconstructed parts. The same kind can occur several times
// in one stand; e.g. each row of flares in the winged devil has its own identity.
const names = new Map(Object.entries({
  'flags': 'Hand flags',
  'flags-red': 'Red hand flags',
  'flags-white': 'White hand flags',
  'figure': 'Monster curtain',
  'figures': 'Footballers curtain',
  'portal-drapes': 'Entrance drapes',
  'banner-baim': 'Baim slogan cloth',
  'banner-litrof': 'Litrof slogan cloth',
  'banner-1999': 'Notorious since 1999 banner',
  'banner-adom': 'Red slogan banner',
  'banner-lavan': 'White slogan banner',
  'banner-balagan': 'Yalla Balagan banner',
  'streamers': 'Red and white streamers',
  'grill-flares': 'Flares behind the grill',
  'front-flares': 'Flares beside the devil',
  'flare-adom': 'Single red flare',
  'flare-rip': 'Flare beneath the torn shirt',
  'flare-pitch': 'Pitch flare',
  'flare-pitch-west': 'West goal-line flare',
  'flares-1999': 'Flares behind the slogan',
  'flares-behind': 'Flares behind the curtain',
  'flares-front': 'Front-row flares',
  'flares-middle': 'Middle-row flares',
  'flares-upper': 'Upper-row flares',
  'flares-low': 'Lower flare band',
  'flares-mid': 'Middle flare band',
  'flares-high': 'Upper flare band',
  'flares-white': 'White front-row flares',
  'flares-white-west': 'West corner white flares',
  'smoke-behind': 'Smoke behind the curtain',
  'smoke-red': 'Red-lit smoke',
  'smoke-white': 'White smoke',
  'smoke-grill': 'Grill smoke',
  'smoke-adom': 'Red smoke pots',
  'smoke-lavan': 'Grey smoke columns',
  'smoke-balagan': 'Smoke above the flares',
  'smoke-pitch': 'Pitch smoke',
  'smoke-pitch-red': 'Red pitch smoke',
  'smoke-haze': 'Firework haze',
  'smoke-gate2': 'Gate 2 smoke pots',
  'smoke-north': 'North stand smoke bombs',
  'fireworks': 'Aerial fireworks',
}));

function partName(spec: TifoSpec, id: string) {
  if (id === 'devil') return spec.id === '2026-27-r01-vs-beitar' ? 'Devil over the grill' : 'Winged devil curtain';
  return names.get(id) ?? id.replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());
}

function valid(from: unknown, to: unknown, end: number): boolean {
  return typeof from === 'number' && typeof to === 'number' && Number.isFinite(from) && Number.isFinite(to)
    && Number.isFinite(end) && from >= 0 && from < to && to <= end;
}
const same = (a: MoveCue, b: MoveCue) => a.from === b.from && a.to === b.to;
const copy = ({ from, to }: MoveCue): MoveCue => ({ from, to });
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

function browserStore(): Store | undefined {
  try { return typeof window === 'undefined' ? undefined : window.localStorage; }
  catch { return undefined; } // storage can be disabled even when the property exists
}

/** An overlay of moveTo intervals. Neither history nor localStorage contains a
 * replacement spec: unrecognised parts, analysis, rigging and artwork stay at source. */
export function createCueDraft(spec: TifoSpec, key: string, storage: Store | undefined = browserStore()) {
  const end = spec.show?.end ?? NaN;
  const sources = new Map<string, Source>();
  const parts: CuePart[] = spec.elements.map(el => {
    const part: CuePart = { id: el.id, name: partName(spec, el.id), kind: el.kind, description: el.description ?? '' };
    const m = el.moveTo;
    if (el.kind === 'dropBanner' && m && typeof m.mesh === 'string' && m.mesh.trim() && valid(m.from, m.to, end)) {
      sources.set(el.id, { ...copy(m), mesh: m.mesh });
      part.cue = copy(m);
    }
    return part;
  });
  const edits = new Map<string, MoveCue>();
  const past: Change[] = [], future: Change[] = [];
  const storageKey = `tifo-builder:move-cues:${key}`;
  let saved = false;
  // Persist the source interval alongside each override, so a changed historical
  // reconstruction never silently inherits edits made against a different curtain.
  try {
    const raw = storage?.getItem(storageKey);
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (record(data) && data.version === 1 && data.template === spec.id && data.key === key && Array.isArray(data.edits)) {
      for (const edit of data.edits) {
        if (!record(edit) || typeof edit.id !== 'string' || !record(edit.source)) continue;
        const source = sources.get(edit.id);
        if (!source || edit.source.mesh !== source.mesh || edit.source.from !== source.from || edit.source.to !== source.to
            || typeof edit.from !== 'number' || typeof edit.to !== 'number' || !valid(edit.from, edit.to, end) || edits.has(edit.id)) continue;
        const cue = { from: edit.from, to: edit.to };
        if (same(source, cue)) continue;
        edits.set(edit.id, cue);
        past.push({ id: edit.id, before: source, after: cue });
      }
      saved = edits.size > 0;
    }
  } catch { /* malformed or inaccessible storage: start with the authored cues */ }

  function write(id: string, cue: MoveCue) {
    if (same(sources.get(id)!, cue)) edits.delete(id);
    else edits.set(id, cue);
    saved = false;
    if (!storage) return;
    try {
      if (!edits.size) storage.removeItem(storageKey);
      else {
        storage.setItem(storageKey, JSON.stringify({
          version: 1, template: spec.id, key,
          edits: Array.from(edits, ([id, cue]) => ({ id, source: sources.get(id), ...cue })),
        }));
        saved = true;
      }
    } catch { /* the edit and its history still work in memory */ }
  }
  return {
    parts,
    read(id: string) {
      const cue = edits.get(id) ?? sources.get(id);
      return cue && copy(cue);
    },
    apply(id: string, from: number, to: number) {
      const before = edits.get(id) ?? sources.get(id);
      const after = { from, to };
      if (!before || !valid(from, to, end) || same(before, after)) return false;
      past.push({ id, before, after });
      future.length = 0;
      write(id, after);
      return true;
    },
    undo() {
      const change = past.pop();
      if (!change) return false;
      future.push(change);
      write(change.id, change.before);
      return true;
    },
    redo() {
      const change = future.pop();
      if (!change) return false;
      past.push(change);
      write(change.id, change.after);
      return true;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    saved: () => saved,
  };
}
