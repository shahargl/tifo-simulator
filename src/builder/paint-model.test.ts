import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSeatStore, seatId, type SeatPlanFile } from '../geometry/seatplan';
import { blockSheets, COLORS, DEFAULT_CUES, Painting, physicalKey, seatPlan, type Material } from './paint-model';

const json = (p: string) => JSON.parse(readFileSync(new URL(`../../stadiums/bloomfield/${p}`, import.meta.url), 'utf8'));
const spec = json('stadium.json'), survey: SeatPlanFile = json('derived/seatplan.json');
const store = buildSeatStore(spec, survey), plan = seatPlan(store);
const red: Material = { kind: 'card', color: COLORS[0].color }, white: Material = { kind: 'flag', color: COLORS[1].color };

test('all and only real Gate 4–5 tickets; physical keys are unique across the full survey', () => {
  const keys = new Set<string>(), oldLabels = new Set<string>();
  for (let i = 0; i < store.count; i++) {
    const b = store.sections[store.section[i]];
    keys.add(physicalKey(store, i));
    const home = b.gate === '4' || b.gate === '5';
    assert.equal(plan.byIndex.has(i), home);
    if (home) {
      oldLabels.add(seatId(store, i));
      assert.equal(seatId(store, i), `${b.name}-${store.row[i]}-${store.seat[i]}`);
    }
  }
  assert.equal(keys.size, store.count);
  assert.equal(plan.byKey.size, 5183);
  assert.equal(plan.byIndex.size-oldLabels.size, 22);
  assert.equal(plan.blocks.length, 12);
  for (const b of plan.blocks) for (const row of b.rows.values()) {
    assert.equal(new Set(row.map(t => t.label)).size, row.length, 'print labels disambiguate each physical position');
    for (let j = 0; j < row.length; j++) {
      assert.ok(row[j].x >= 0 && row[j].x < b.width && row[j].y >= 0 && row[j].y < b.height);
      if (j) assert.ok(row[j].x-row[j-1].x >= .91999, `distinct hittable positions in ${b.name}`);
    }
  }
  const b = plan.blocks.find(b => b.name === '311')!;
  assert.equal(b.rows.has('19'), false);
  assert.equal(b.rows.get('18')![0].y-b.rows.get('20')![0].y, 2, 'missing rows must remain visibly missing');
});

test('full mixed draft survives reordering of every chair and section, including all 22 collisions', () => {
  const model = new Painting(plan);
  // Give the members of each duplicate pair different roles, not just different keys.
  const seen = new Set<string>();
  for (const t of plan.byIndex.values()) {
    const label = seatId(store, t.i);
    model.paint(t.i, 'brush', seen.has(label) ? white : red);
    seen.add(label);
  }
  model.commit(); model.setCue('flag', 'Wave when the chorus starts.');
  const reversed = structuredClone(survey);
  reversed.sections.reverse();
  for (const a of Object.values(reversed.seats)) a.reverse();
  reversed.seats.section = reversed.seats.section.map(id => survey.sections.length-1-id);
  const reordered = buildSeatStore(spec, reversed);
  const restored = new Painting(seatPlan(reordered));
  assert.equal(restored.restore(model.serialize()), 0);
  assert.equal(restored.roles.size, 5183);
  for (const [i, role] of model.roles) {
    const j = store.count-1-i;
    assert.deepEqual(restored.roles.get(j), role);
    assert.equal(restored.plan.byKey.get(physicalKey(store, i))!.i, j);
    assert.equal(seatId(reordered, j), seatId(store, i));
  }
  assert.equal(restored.cues.flag, 'Wave when the chorus starts.');
  assert.equal(restored.canUndo, false);
});

test('brush undo groups a gesture, ignores no-ops, retains redo until a real change', () => {
  const m = new Painting(plan), [a, b, c] = plan.blocks[0].tickets.map(t => t.i);
  assert.deepEqual(m.paint(a, 'brush', red), new Map([[a, red]]));
  assert.equal(m.paint(a, 'brush', red).size, 0);
  m.paint(b, 'brush', white); m.paint(b, 'brush', null);
  assert.equal(m.commit(), 1);
  assert.deepEqual(m.history(false), new Map([[a, null]]));
  m.paint(c, 'brush', null); assert.equal(m.commit(), 0);
  assert.deepEqual(m.history(true), new Map([[a, red]]));
  m.history(false); m.paint(c, 'brush', white); m.commit();
  assert.equal(m.canRedo, false);
  assert.deepEqual(m.removalPatch(), new Map([[c, null]]));
  assert.equal(m.paint(-1, 'block', red).size, 0);
});

test('row and block fills send only changed tickets and undo keeps mixed preexisting materials', () => {
  const m = new Painting(plan), block = plan.blocks.find(b => b.name === '216')!;
  const row = block.rows.get('5')!, [a, b] = row.map(t => t.i);
  m.paint(a, 'brush', red); m.commit(); m.paint(b, 'brush', white); m.commit();
  const patch = m.paint(b, 'row', red); m.commit();
  assert.equal(patch.size, row.length-1); assert.ok(!patch.has(a));
  const undo = m.history(false)!;
  assert.equal(undo.size, row.length-1); assert.deepEqual(undo.get(b), white);
  const fill = m.paint(a, 'block', white); m.commit();
  assert.equal(fill.size, block.tickets.length-1); assert.ok(!fill.has(b));
  assert.equal(m.roles.size, block.tickets.length);
  const erase = m.paint(a, 'row', null); m.commit();
  assert.deepEqual([...erase.keys()].sort(), row.map(t => t.i).sort());
  assert.equal(m.roles.size, block.tickets.length-row.length);
  assert.ok([...m.roles.keys()].every(i => store.section[i] === block.id));
});

test('sheet lists actual adjacent tickets, both colliding labels, separate materials and per-block quantities', () => {
  const m = new Painting(plan), b = plan.blocks.find(b => b.name === '316')!, row = b.rows.get('24')!;
  const twinned = row.filter(t => t.number === '175');
  m.paint(twinned[0].i, 'brush', red); m.paint(twinned[1].i, 'brush', white);
  for (const t of row.filter(t => ['160', '161', '162', '164'].includes(t.number))) m.paint(t.i, 'brush', red);
  const b2 = plan.blocks.find(b => b.name === '217')!;
  m.paint(b2.tickets[0].i, 'block', white); m.commit();
  const sheets = blockSheets(m);
  assert.equal(sheets.length, 2);
  const upper = sheets.find(s => s.block === b)!, accessible = sheets.find(s => s.block === b2)!;
  assert.deepEqual(upper.materials, [{ ...red, count: 5 }, { ...white, count: 1 }]);
  assert.deepEqual(upper.rows.map(r => [r.row, r.seats]),
    [['24', `160–162, 164, ${twinned[0].label}`], ['24', twinned[1].label]]);
  assert.deepEqual(accessible.materials, [{ ...white, count: b2.tickets.length }]);
  assert.equal(accessible.rows[0].seats, '195–210');
  assert.equal(m.setCue('card', '  Lift on the whistle.  '), true);
  assert.deepEqual(m.history(false), new Map()); assert.equal(m.cues.card, DEFAULT_CUES.card);
  m.history(true); assert.equal(m.cues.card, 'Lift on the whistle.');
});

test('invalid saved data cannot inject material, address other stands or silently overwrite real assignments', () => {
  const m = new Painting(plan), t = plan.blocks[0].tickets[0];
  assert.throws(() => m.restore('{'));
  assert.throws(() => m.restore('{"version":2,"seats":[]}'));
  assert.equal(m.restore(JSON.stringify({ version: 1, seats: [[t.key, white], [t.i, red],
    [seatId(store, t.i), red], [t.key, { kind: 'flag', color: 'url(#bad)' }], null],
    cues: { card: false, flag: 'x'.repeat(181) } })), 6);
  assert.deepEqual(m.roles, new Map([[t.i, white]]));
  assert.deepEqual(m.cues, DEFAULT_CUES);
});
