import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { DataTexture } from 'three';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
import { generateCrowd } from '../crowd/generate';
import { buildSeatStore, seatId, type SeatPlanFile } from '../geometry/seatplan';
import { buildTifo, loadTifo, type LoadedTifo } from '../tifo/render';
import type { TifoSeatDesign, TifoSpec } from '../tifo/types';
import { DESIGN_ID, exportDesign } from './export-design';
import { physicalKey, type Material } from './paint-model';

const root = new URL('../../', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const stadium = json('stadiums/bloomfield/stadium.json');
const plan: SeatPlanFile = json('stadiums/bloomfield/derived/seatplan.json');
const store = buildSeatStore(stadium, plan);
const fans = generateCrowd(store, json('stadiums/bloomfield/crowds/hapoel-home.json'), 1);
const label = '316-24-175';
const twins = fans.filter(f => seatId(store, f.seat) === label).map(f => f.seat);
const unique = fans.find(f => seatId(store, f.seat) === '316-24-174')!.seat;
const cues = { card: 'להרים יחד — “עכשיו”', flag: 'Wave once; then lower.' };
const red = '#e23b49', black = '#161519';
const roles = new Map<number, Material>([
  [twins[0], { kind: 'card', color: black }], [twins[1], { kind: 'flag', color: red }],
  [unique, { kind: 'flag', color: black }],
]);
async function archive(assignments: ReadonlyMap<number, Material>) {
  const blob = exportDesign(store, assignments, cues);
  assert.equal(blob.type, 'application/zip');
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(Object.entries(files).map(([k, bytes]) => [k, new TextDecoder().decode(bytes)]));
}

test('portable native ZIP → loadTifo → mixed cast, including both copies of a repeated ticket', async t => {
  assert.equal(twins.length, 2);
  const files = await archive(roles);
  assert.deepEqual(Object.keys(files).sort(), ['design/cues.json', 'design/seats-cards.json', 'design/seats-flags.json', 'tifo.json']
    .map(p => `${DESIGN_ID}/${p}`));
  // Model exactly the installed URL layout, without writing into the user's tifos/ directory.
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const text = files[url.replace(/^\/tifos\//, '')];
    return new Response(text, { status: text === undefined ? 404 : 200 });
  });
  const replay = await loadTifo(DESIGN_ID);
  assert.equal(replay.spec.id, DESIGN_ID);
  assert.equal(replay.spec.stadium, 'bloomfield');
  assert.deepEqual(replay.spec.stands, ['north']);
  assert.match(replay.spec.title.en, /Original Gate 4–5/);
  assert.ok(replay.spec.title.he);
  assert.deepEqual(JSON.parse(files[`${DESIGN_ID}/design/cues.json`]), cues);
  assert.deepEqual(replay.spec.elements.map(e => [e.id, e.kind, e.status, e.description]), [
    ['cards', 'cards', 'designed', cues.card], ['flags', 'handFlags', 'designed', cues.flag],
  ]);
  const [cards, flags] = replay.seatMaps.map(m => m.seats);
  assert.deepEqual(Object.keys(cards.seats), [physicalKey(store, twins[0])]);
  assert.deepEqual(Object.keys(flags.seats).sort(), [physicalKey(store, twins[1]), seatId(store, unique)].sort());
  for (const [j, field] of [cards, flags].entries()) {
    assert.deepEqual(replay.spec.elements[j].colors, Object.keys(field.palette));
    for (const [id, color] of Object.entries(field.palette)) {
      assert.equal(replay.spec.palette.find(p => p.id === id)?.color, color);
      assert.notEqual(id, replay.spec.palette.find(p => !p.match)?.id);
    }
  }
  // Reverse the inventory to prove the ZIP has not persisted transient indices.
  const reversed = Object.fromEntries(Object.entries(plan.seats).map(([k, a]) => [k, [...a].reverse()])) as SeatPlanFile['seats'];
  const reordered = buildSeatStore(stadium, { ...plan, seats: reversed });
  const view = buildTifo(reordered, replay);
  try {
    const cast = view.casting(fans.map(f => ({ ...f, flagAsset: 'pre-existing-print' })));
    assert.equal(cast.filter(f => f.prop !== 'none').length, roles.size);
    for (const [i, role] of roles) {
      const f = cast[store.count - 1 - i];
      assert.deepEqual([f.prop, f.propColor, f.pose, f.motion, f.flagAsset, f.present, f.stance],
        [role.kind, role.color, role.kind, role.kind === 'flag' ? 'wave' : 'hold', undefined, true, 'stand']);
    }
  } finally { view.dispose(); }
});

test('sparse and empty designs preserve cues without inventing fields or assigning the other repeated ticket', async () => {
  for (const kind of ['card', 'flag'] as const) {
    const files = await archive(new Map([[twins[0], { kind, color: black }]]));
    const spec: TifoSpec = JSON.parse(files[`${DESIGN_ID}/tifo.json`]);
    assert.equal(spec.elements.length, 1);
    const field = JSON.parse(files[`${DESIGN_ID}/${spec.elements[0].seatMap}`]) as TifoSeatDesign;
    assert.deepEqual(Object.keys(field.seats), [physicalKey(store, twins[0])]);
    assert.deepEqual(JSON.parse(files[`${DESIGN_ID}/design/cues.json`]), cues);
  }
  const empty = await archive(new Map());
  assert.deepEqual(Object.keys(empty).sort(), [`${DESIGN_ID}/design/cues.json`, `${DESIGN_ID}/tifo.json`]);
  assert.deepEqual(JSON.parse(empty[`${DESIGN_ID}/tifo.json`]).elements, []);
  const bytes = (a: Map<number, Material>) => exportDesign(store, a, cues).arrayBuffer();
  assert.deepEqual(await bytes(roles), await bytes(new Map([...roles].reverse())));
  assert.throws(() => exportDesign(store, new Map([[store.count, { kind: 'card', color: red }]]), cues), /ticket/);
});

test('timed card and flag fields keep independent half-open windows and never override sheet holders', () => {
  const a = twins[0], b = unique;
  const x = store.position[a * 3], z = store.position[a * 3 + 2];
  const far = fans.find(f => store.stand[f.seat] === 'north' && Math.abs(store.position[f.seat * 3 + 2] - z) > 20)!.seat;
  const seats = (entries: [number, string][]): TifoSeatDesign => ({
    palette: { bare: '#222222', r: red }, seats: Object.fromEntries(entries.map(([i, c]) => [physicalKey(store, i), c])),
  });
  const spec: TifoSpec = {
    specVersion: '0.1', id: 'fixture', title: { en: 'Fixture' }, stadium: 'bloomfield', stands: ['north'],
    show: { rest: 0, end: 9 }, palette: [{ id: 'bare', color: '#222222' }, { id: 'r', color: red }],
    elements: [{ id: 'c', kind: 'cards', status: 'designed' }, { id: 'f', kind: 'handFlags', status: 'designed' }],
  };
  const tifo: LoadedTifo = { dir: '', spec, pose: null, chapterPoses: [], seats: null,
    seatMaps: [{ element: 'c', window: { from: 0, to: 5 }, seats: seats([[a, 'r'], [far, 'r']]) },
      { element: 'f', window: { from: 2, to: 8 }, seats: seats([[a, 'r'], [b, 'r'], [far, 'bare']]) }], banners: [] };
  function check(hold: boolean) {
    const view = buildTifo(store, tifo);
    try {
      const at = (time: number) => {
        view.player!.seek(time);
        const [holder, flag, card] = view.casting([fans[a], fans[b], fans[far]]);
        return { holder, flag, card, key: view.castKey!() };
      };
      const first = at(0), mixed = at(2), flags = at(5), none = at(8);
      assert.equal(new Set([first.key, mixed.key, flags.key, none.key]).size, 4);
      assert.deepEqual([first, mixed, flags, none].map(s => [s.flag.prop, s.card.prop]), [
        ['none', 'card'], [hold ? 'none' : 'flag', 'card'], [hold ? 'none' : 'flag', 'none'], ['none', 'none'],
      ]);
      if (hold) for (const s of [first, mixed, flags, none])
        assert.deepEqual([s.holder.prop, s.holder.pose, s.holder.motion], ['none', 'armsUp', 'hold']);
      else assert.deepEqual([first, mixed, flags, none].map(s => s.holder.prop), ['card', 'flag', 'flag', 'none']);
    } finally { view.dispose(); }
  }
  check(false);
  // b is the adjacent ticket, within the historical 2.6 m holding radius.
  assert.ok(Math.hypot(store.position[b * 3] - x, store.position[b * 3 + 2] - z) < 2.6);
  tifo.banners.push({ texture: new DataTexture(), window: {}, mesh: { element: 'cloth', texture: 'fabric.png',
    positions: [x, 1, z, x + 1, 1, z, x, 2, z], uvs: [0, 0, 1, 0, 0, 1], support: [1, 0, 0], indices: [0, 1, 2] } });
  check(true);
});

test('historical seat-map casts still match the old last-label / first-active-flag algorithm ticket for ticket', () => {
  const index = new Map(fans.map(f => [seatId(store, f.seat), f.seat]));
  assert.equal(index.get(label), twins[1]);
  let compared = 0;
  for (const dir of readdirSync(new URL('tifos/', root), { withFileTypes: true }).filter(d => d.isDirectory())) {
    const spec: TifoSpec = json(`tifos/${dir.name}/tifo.json`);
    // Isolate the unedited historical seat fields; the sheet/hand-prop interaction is covered above.
    spec.elements = spec.elements.filter(e => e.seatMap);
    if (!spec.elements.length) continue;
    const maps = spec.elements.map(e => ({ element: e.id, window: { from: e.from, to: e.to },
      seats: json(`tifos/${dir.name}/${e.seatMap}`) as TifoSeatDesign }));
    const view = buildTifo(store, { dir: '', spec, seatMaps: maps, seats: maps[0].seats, pose: null, chapterPoses: [], banners: [] });
    const fallback = (spec.palette.find(p => !p.match) ?? spec.palette[0]).id;
    try {
      for (const t of new Set([0, ...maps.flatMap(m => [m.window.from ?? 0, m.window.to ?? 0])])) {
        view.player?.seek(t);
        const active = !spec.show ? 0 : maps.findIndex(m => t >= (m.window.from ?? -Infinity) && t < (m.window.to ?? Infinity));
        const field = maps[active]?.seats, expected = new Map<number, string>();
        if (field) for (const [k, p] of Object.entries(field.seats)) {
          const i = index.get(k);
          if (i !== undefined && p !== fallback && field.palette[p]) expected.set(i, field.palette[p]);
        }
        assert.equal(view.castKey!(), String(active));
        const cast = view.casting(fans);
        for (const f of fans) {
          const standing = spec.stands.includes(store.stand[f.seat]);
          const color = standing && expected.get(f.seat);
          assert.deepEqual(cast[f.seat], !standing ? f : { ...f, present: true, stance: 'stand', ...(color ? {
            prop: 'flag', propColor: color, pose: 'flag', motion: 'wave', energy: 0.55 + (f.energy % 0.45),
          } : {}) });
        }
        compared++;
      }
    } finally { view.dispose(); }
  }
  assert.ok(compared >= 6);
});
