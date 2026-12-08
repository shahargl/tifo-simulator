import { physicalKey, type SeatStore } from '../geometry/seatplan';
export { physicalKey } from '../geometry/seatplan';

export type Material = { kind: 'flag' | 'card'; color: string };
export type Patch = Map<number, Material | null>;
export type Scope = 'brush' | 'row' | 'block';
export const COLORS = [
  { name: 'Red', color: '#e23b49' }, { name: 'White', color: '#f5f2eb' },
  { name: 'Black', color: '#161519' }, { name: 'Gold', color: '#edb94e' },
] as const;
export const colorName = (color: string) => COLORS.find(c => c.color === color)?.name ?? color;
export const DRAFT_KEY = 'bloomfield:gate45:original:v1';
export const DEFAULT_CUES = {
  flag: 'Wave on the capo’s signal; lower on the second signal.',
  card: 'Raise towards the pitch on the capo’s signal; lower on the second signal.',
};
export const CUE_LIMIT = 180;
const order = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

export interface Ticket {
  i: number; key: string; row: string; number: string; label: string; x: number; y: number;
}
export interface Block {
  id: number; name: string; gate: string; rows: Map<string, Ticket[]>;
  tickets: Ticket[]; width: number; height: number;
}
export interface Plan {
  blocks: Block[]; byIndex: Map<number, Ticket>; byKey: Map<string, Ticket>; blockOf: Map<number, Block>;
}

/** Unfold each block along its measured within-row axis. This also handles the
 * accessible strip where ticket positions run perpendicular to adjacent rows.
 * The minimum pitch separates seats in turned banks without inventing sites. */
export function seatPlan(store: SeatStore): Plan {
  const plan: Plan = { blocks: [], byIndex: new Map(), byKey: new Map(), blockOf: new Map() };
  const sections = new Map<number, Block>();
  const world = (t: Ticket, axis: 0 | 2) => store.position[t.i * 3 + axis];
  for (let i = 0; i < store.count; i++) {
    const id = store.section[i], section = store.sections[id];
    if (section.gate !== '4' && section.gate !== '5') continue;
    let b = sections.get(id);
    if (!b) {
      b = { id, name: section.name, gate: section.gate, rows: new Map(), tickets: [], width: 0, height: 0 };
      sections.set(id, b);
    }
    const key = physicalKey(store, i);
    if (plan.byKey.has(key)) throw new Error('Two tickets have the same surveyed position and label.');
    const row = store.row[i], number = store.seat[i];
    const t = { i, key, row, number, label: number, x: 0, y: 0 };
    if (!b.rows.has(row)) b.rows.set(row, []);
    b.rows.get(row)!.push(t);
    b.tickets.push(t);
    plan.byIndex.set(i, t); plan.byKey.set(key, t); plan.blockOf.set(i, b);
  }
  for (const b of sections.values()) {
    b.rows = new Map([...b.rows].sort(([a], [c]) => order(a, c)));
    let xx = 0, zz = 0, xz = 0;
    for (const row of b.rows.values()) {
      const mx = row.reduce((sum, t) => sum + world(t, 0), 0) / row.length;
      const mz = row.reduce((sum, t) => sum + world(t, 2), 0) / row.length;
      for (const t of row) {
        const x = world(t, 0) - mx, z = world(t, 2) - mz;
        xx += x*x; zz += z*z; xz += x*z;
      }
    }
    const theta = Math.atan2(2*xz, xx-zz) / 2;
    const sign = theta < 0 ? -1 : 1;
    const along = (t: Ticket) => sign * (Math.cos(theta)*world(t, 0) + Math.sin(theta)*world(t, 2));
    const steps: number[] = [];
    for (const row of b.rows.values()) {
      row.sort((a, c) => along(a)-along(c) || world(a, 0)-world(c, 0) || a.key.localeCompare(c.key));
      for (let j = 1; j < row.length; j++) {
        const dx = along(row[j])-along(row[j-1]);
        if (dx > .05) steps.push(dx);
      }
    }
    const step = steps.sort((a, c) => a-c)[Math.floor(steps.length / 2)] ?? .45;
    const min = Math.min(...b.tickets.map(along));
    const names = [...b.rows.keys()];
    const numeric = names.every(n => /^\d+$/.test(n));
    const levels = names.map((n, j) => numeric ? Number(n)-Number(names[0]) : j);
    const last = levels.at(-1)!;
    names.forEach((name, j) => {
      const row = b.rows.get(name)!;
      const counts = new Map<string, number>();
      for (const t of row) counts.set(t.number, (counts.get(t.number) ?? 0) + 1);
      let prev = -1;
      row.forEach((t, k) => {
        t.x = Math.max(prev + .92, (along(t)-min) / step);
        prev = t.x;
        t.y = last-levels[j];
        if (counts.get(t.number)! > 1) t.label = `${t.number} (position ${k+1} from left)`;
        b.width = Math.max(b.width, t.x + 1);
      });
    });
    b.height = last + 1;
  }
  plan.blocks = [...sections.values()].sort((a, b) => order(a.name, b.name));
  return plan;
}

type Cues = typeof DEFAULT_CUES;
type Action = { before: Patch; after: Patch } | { kind: keyof Cues; beforeCue: string; afterCue: string };
const equal = (a: Material | null, b: Material | null) => a?.kind === b?.kind && a?.color === b?.color;
const validCue = (c: unknown): c is string => typeof c === 'string' && c.trim().length > 0 && c.length <= CUE_LIMIT;
const validMaterial = (m: unknown): m is Material => typeof m === 'object' && m !== null &&
  'kind' in m && (m.kind === 'card' || m.kind === 'flag') && 'color' in m && typeof m.color === 'string' && /^#[\da-f]{6}$/i.test(m.color);

/** Indices are session-local; only physical keys cross the persistence boundary.
 * A drag can send many small live patches but creates one undoable action. */
export class Painting {
  readonly roles = new Map<number, Material>();
  readonly cues: Cues = { ...DEFAULT_CUES };
  private done: Action[] = [];
  private undone: Action[] = [];
  private before: Patch = new Map();
  constructor(readonly plan: Plan) {}
  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  paint(i: number, scope: Scope, m: Material | null): Patch {
    const patch: Patch = new Map(), b = this.plan.blockOf.get(i);
    if (!b) return patch;
    const t = this.plan.byIndex.get(i)!;
    const targets = scope === 'brush' ? [t] : scope === 'row' ? b.rows.get(t.row)! : b.tickets;
    for (const { i: j } of targets) {
      const old = this.roles.get(j) ?? null;
      if (equal(old, m)) continue;
      if (!this.before.has(j)) this.before.set(j, old);
      if (m) this.roles.set(j, m); else this.roles.delete(j);
      patch.set(j, m);
    }
    return patch;
  }
  commit(): number {
    const before = this.before, after: Patch = new Map();
    this.before = new Map();
    for (const [i, old] of before) {
      const m = this.roles.get(i) ?? null;
      if (equal(old, m)) before.delete(i); else after.set(i, m);
    }
    if (after.size) this.record({ before, after });
    return after.size;
  }
  private record(a: Action) {
    this.done.push(a);
    if (this.done.length > 100) this.done.shift();
    this.undone = [];
  }
  setCue(kind: keyof Cues, text: string) {
    const next = text.trim() || DEFAULT_CUES[kind];
    if (!validCue(next) || this.cues[kind] === next) return false;
    this.record({ kind, beforeCue: this.cues[kind], afterCue: next });
    this.cues[kind] = next; return true;
  }
  history(redo: boolean): Patch | null {
    const action = (redo ? this.undone : this.done).pop();
    if (!action) return null;
    (redo ? this.done : this.undone).push(action);
    if ('kind' in action) {
      this.cues[action.kind] = redo ? action.afterCue : action.beforeCue;
      return new Map();
    }
    const patch = redo ? action.after : action.before;
    for (const [i, m] of patch) { if (m) this.roles.set(i, m); else this.roles.delete(i); }
    return patch;
  }
  serialize() {
    return JSON.stringify({ version: 1, cues: this.cues,
      seats: [...this.roles].map(([i, m]) => [this.plan.byIndex.get(i)!.key, m]) });
  }
  /** Called on a fresh instance, before applying external roles. Fail visibly on
   * unknown versions; salvage well-formed current tickets from a partial draft. */
  restore(raw: string): number {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 1 ||
        !('seats' in data) || !Array.isArray(data.seats)) throw new Error('Unrecognised draft format');
    let skipped = 0;
    for (const entry of data.seats) {
      if (!Array.isArray(entry) || entry.length !== 2 || !validMaterial(entry[1])) { skipped++; continue; }
      const ticket = this.plan.byKey.get(entry[0]);
      if (!ticket) { skipped++; continue; }
      this.roles.set(ticket.i, { kind: entry[1].kind, color: entry[1].color.toLowerCase() });
    }
    if ('cues' in data && data.cues && typeof data.cues === 'object') {
      for (const k of ['card', 'flag'] as const) {
        const value = (data.cues as Record<string, unknown>)[k];
        if (validCue(value)) this.cues[k] = value; else skipped++;
      }
    }
    return skipped;
  }
  removalPatch(): Patch { return new Map([...this.roles.keys()].map(i => [i, null])); }
}

export interface BlockSheet {
  block: Block;
  materials: { kind: Material['kind']; color: string; count: number }[];
  rows: { row: string; material: Material; seats: string }[];
}
export function blockSheets(model: Painting): BlockSheet[] {
  const out: BlockSheet[] = [];
  for (const block of model.plan.blocks) {
    const materials = new Map<string, BlockSheet['materials'][number]>();
    const rows: BlockSheet['rows'] = [];
    for (const [row, tickets] of block.rows) {
      const runs = new Map<string, { material: Material; names: string[] }>();
      let run: Ticket[] = [], role: Material | null = null;
      function flush() {
        if (!role || !run.length) return;
        const key = `${role.kind}:${role.color}`;
        if (!runs.has(key)) runs.set(key, { material: role, names: [] });
        const start = run[0].label, end = run.at(-1)!.label;
        runs.get(key)!.names.push(run.length > 1 ? `${start}–${end}` : start);
      }
      for (const t of tickets) {
        const m = model.roles.get(t.i) ?? null, prev = run.at(-1);
        if (!(prev && equal(m, role) && /^\d+$/.test(prev.label) && /^\d+$/.test(t.label)
          && Number(t.label) === Number(prev.label)+1 && t.x-prev.x < 1.8)) {
          flush(); run = [];
        }
        role = m;
        if (!m) continue;
        run.push(t);
        const key = `${m.kind}:${m.color}`;
        const item = materials.get(key);
        if (item) item.count++; else materials.set(key, { ...m, count: 1 });
      }
      flush();
      for (const { material, names } of runs.values()) rows.push({ row, material, seats: names.join(', ') });
    }
    if (materials.size) out.push({ block, rows, materials: [...materials.values()] });
  }
  return out;
}
