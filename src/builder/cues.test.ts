import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import type { SeatStore } from '../geometry/seatplan';
import { buildTifo, type LoadedTifo } from '../tifo/render';
import type { TifoBannerMesh, TifoSpec } from '../tifo/types';
import { createCueDraft } from './cues';

const winged = '2025-26-r03-vs-beitar';
const template = (): TifoSpec => JSON.parse(readFileSync(new URL(`../../tifos/${winged}/tifo.json`, import.meta.url), 'utf8'));
const authored = { from: 35, to: 44 };
const edited = { from: 15, to: 25 };
function memory() {
  const items = new Map<string, string>();
  return {
    items, getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { items.set(k, v); }, removeItem: (k: string) => { items.delete(k); },
  };
}

test('real template: all parts named, only the measured curtain is editable, source fields untouched', () => {
  const spec = template(), before = structuredClone(spec), store = memory();
  const draft = createCueDraft(spec, winged, store);
  assert.deepEqual(draft.parts.map(p => p.id), spec.elements.map(e => e.id));
  assert.deepEqual(draft.parts.filter(p => p.cue).map(p => p.name), ['Winged devil curtain']);
  assert.equal(new Set(draft.parts.map(p => p.name)).size, spec.elements.length);
  assert.ok(draft.parts.every(p => p.description.length > 0));
  assert.equal(draft.parts.find(p => p.id === 'smoke-behind')?.name, 'Smoke behind the curtain');
  assert.equal(draft.read('flags'), undefined);
  assert.equal(draft.apply('flags', 1, 2), false);
  assert.equal(draft.apply('constructor', 1, 2), false);
  for (const [from, to] of [[35, 44], [-1, 2], [1, 1], [4, 1], [0, NaN], [Infinity, 2], [3, 59]]) {
    assert.equal(draft.apply('devil', from, to), false);
  }
  assert.equal(draft.undo(), false);
  assert.equal(draft.saved(), false);
  assert.ok(draft.apply('devil', edited.from, edited.to));
  assert.equal(draft.saved(), true);
  const leaked = draft.read('devil')!;
  leaked.from = 777;
  assert.deepEqual(draft.read('devil'), edited);
  assert.deepEqual(draft.parts.find(p => p.id === 'devil')?.cue, authored);
  assert.deepEqual(spec, before); // includes analysis and rigging fields outside the TS schema
  assert.equal(store.items.size, 1);
  assert.ok(![...store.items.values()][0].includes('analysis'));
});

test('history branches across parts and removes the local draft when edits return to source', () => {
  const spec = template();
  const other = { ...spec.elements[0], id: 'encore' };
  spec.elements.push(other);
  const store = memory(), draft = createCueDraft(spec, winged, store);
  assert.equal(draft.redo(), false);
  assert.ok(draft.apply('devil', 0, 58));
  assert.ok(draft.apply('encore', 4.5, 8.25));
  assert.ok(draft.undo());
  assert.deepEqual(draft.read('encore'), authored);
  assert.deepEqual(draft.read('devil'), { from: 0, to: 58 });
  assert.ok(draft.redo());
  assert.deepEqual(draft.read('encore'), { from: 4.5, to: 8.25 });
  assert.ok(draft.undo());
  assert.ok(draft.apply('devil', 1, 2));
  assert.equal(draft.canRedo(), false);
  assert.ok(draft.undo() && draft.undo());
  assert.equal(draft.canUndo(), false);
  assert.equal(draft.saved(), false);
  assert.equal(store.items.size, 0);
  assert.ok(draft.redo());
  assert.equal(draft.saved(), true);
});

test('reload overlays edits per phase; source changes invalidate stale overrides', () => {
  const spec = template(), store = memory(), a = `${winged}__before`, b = `${winged}__after`;
  createCueDraft(spec, a, store).apply('devil', edited.from, edited.to);
  const reopened = createCueDraft(spec, a, store);
  assert.ok(reopened.saved() && reopened.canUndo());
  assert.deepEqual(reopened.read('devil'), edited);
  assert.deepEqual(createCueDraft(spec, b, store).read('devil'), authored);
  spec.elements[0].moveTo!.from = 32; // externally corrected historical source
  const revised = createCueDraft(spec, a, store);
  assert.deepEqual(revised.read('devil'), { from: 32, to: 44 });
  assert.equal(revised.saved(), false);
  assert.ok(reopened.undo() && reopened.redo()); // editing the old snapshot never writes the new source
  assert.equal(spec.elements[0].moveTo!.from, 32);
});

test('malformed, wrong-version and invalid storage never create history or a saved state', () => {
  const spec = template(), store = memory();
  createCueDraft(spec, winged, store).apply('devil', 3, 4);
  const [[k, json]] = store.items;
  const data = JSON.parse(json), e = data.edits[0];
  for (const raw of ['{', 'null', '[]', '{}', JSON.stringify({ ...data, version: 2 }),
    JSON.stringify({ ...data, key: 'another-phase' }), JSON.stringify({ ...data, template: 'another-template' }),
    JSON.stringify({ ...data, edits: [null, {}, { ...e, id: '__proto__' }, { ...e, id: 'flags' },
      { ...e, from: '3' }, { ...e, to: 333 }, { ...e, ...authored }] }),
  ]) {
    store.items.set(k, raw);
    const draft = createCueDraft(spec, winged, store);
    assert.equal(draft.saved(), false);
    assert.equal(draft.canUndo(), false);
    assert.deepEqual(draft.read('devil'), authored);
  }
  const fail = () => { throw Error('storage denied'); };
  const draft = createCueDraft(spec, winged, { getItem: fail, setItem: fail, removeItem: fail });
  assert.ok(draft.apply('devil', 3, 4));
  assert.deepEqual(draft.read('devil'), { from: 3, to: 4 });
  assert.equal(draft.saved(), false);
  assert.ok(draft.undo() && draft.redo());
});

test('inspect-only templates and future part kinds stay visible without invented cues', () => {
  const spec = template();
  // The replay loader reads external JSON; a newer schema may add a kind before this client updates.
  spec.elements.push(JSON.parse('{"id":"future-cloth","kind":"manuela","covers":["badge"],"status":"measured"}'));
  const noShow = createCueDraft({ ...spec, show: undefined }, winged, memory());
  assert.ok(noShow.parts.every(p => !p.cue));
  assert.equal(noShow.parts.at(-1)?.name, 'Future cloth');
  const m = spec.elements[0].moveTo!;
  m.to = m.from;
  assert.equal(createCueDraft(spec, winged, memory()).read('devil'), undefined);
});

function plane(element: string, x: number, z: number): TifoBannerMesh {
  return {
    element, texture: `${element}.png`,
    positions: [x, 0, z, x + 1, 0, z, x, 1, z, x + 1, 1, z],
    uvs: [0, 0, 1, 0, 0, 1, 1, 1], indices: [0, 1, 2, 1, 3, 2],
  };
}
const ray = (x: number) => new THREE.Raycaster(new THREE.Vector3(x, 0.3, 5), new THREE.Vector3(0, 0, -1));

test('historical Winged Devil: compare restores the exact authored shape at the same instant', () => {
  const spec = template(), devil = spec.elements.find(el => el.id === 'devil')!;
  spec.elements = [devil];
  const meshFile = (name: string): TifoBannerMesh =>
    JSON.parse(readFileSync(new URL(`../../tifos/${winged}/${name}`, import.meta.url), 'utf8'));
  const mesh = meshFile('design/devil.mesh.json'), target = meshFile(devil.moveTo!.mesh);
  const view = buildTifo({ count: 0 } as SeatStore, {
    dir: '', spec, seats: null, seatMaps: [], pose: null, chapterPoses: [],
    banners: [{ mesh, target, move: devil.moveTo, texture: new THREE.Texture(), window: {} }],
  });
  try {
    const sheet = view.group.getObjectByName('tifo-devil') as THREE.Mesh;
    const pos = sheet.geometry.attributes.position.array;
    view.player!.seek(40);
    view.update(0);
    const original = Float32Array.from(pos);
    assert.ok(view.setMoveCue!('devil', 43, 53)); // forty seconds into the remix: still fully raised
    assert.deepEqual(pos, Float32Array.from(mesh.positions));
    assert.notDeepEqual(pos, original);
    assert.ok(view.setMoveCue!('devil', authored.from, authored.to));
    assert.deepEqual(pos, original);
    assert.equal(view.player!.time(), 40);
  } finally { view.dispose(); }
});

test('native cue changes, A/B and restored drafts reuse the mesh; picks follow geometry, time and alpha', () => {
  const spec = template();
  spec.elements = [spec.elements[0], { id: 'back', kind: 'frontBanner', status: 'designed' }];
  const art = new THREE.DataTexture(new Uint8Array([255, 0, 0, 0, 255, 0, 0, 255]), 2, 1);
  const tifo: LoadedTifo = { dir: '', spec, seats: null, seatMaps: [], pose: null, chapterPoses: [], banners: [
    { mesh: plane('devil', 0, 1), texture: art, target: plane('devil', 10, 1), move: { ...authored }, window: { to: 50 } },
    { mesh: plane('back', 0, 0), texture: new THREE.Texture(), window: {} },
  ] };
  const store = memory(), draft = createCueDraft(spec, winged, store);
  const view = buildTifo({ count: 0 } as SeatStore, tifo);
  const sheet = view.group.getObjectByName('tifo-devil') as THREE.Mesh;
  const pos = sheet.geometry.attributes.position;
  const before = structuredClone(tifo.banners[0].mesh);
  const pick = (x: number) => view.pickPart!(ray(x));
  try {
    view.player!.seek(20);
    view.update(0);
    assert.equal(pick(0.75), 'devil'); // builds the original geometry bounds
    assert.equal(pick(0.25), 'back'); // through the curtain's cutout
    assert.equal(pick(5.75), undefined);
    assert.equal(view.setMoveCue!('back', 1, 2), false);
    for (const [from, to] of [[-1, 2], [2, 2], [3, 2], [1, Infinity], [NaN, 2], [0, 59]]) {
      assert.equal(view.setMoveCue!('devil', from, to), false);
      assert.equal(pos.getX(0), 0);
    }

    draft.apply('devil', edited.from, edited.to);
    const sync = (cue: { from: number; to: number }) => assert.ok(view.setMoveCue!('devil', cue.from, cue.to));
    sync(draft.read('devil')!);
    assert.equal(pos.getX(0), 5); // smootherstep midpoint, no need to tick, seek or play
    assert.equal(pick(5.75), 'devil');
    assert.equal(pick(0.75), 'back');
    sync(draft.parts[0].cue!); // parent compares at the very same time
    assert.equal(pos.getX(0), 0);
    sync(createCueDraft(spec, winged, store).read('devil')!); // restore local edit
    assert.equal(pos.getX(0), 5);
    assert.equal(view.player!.time(), 20);
    assert.equal(view.group.getObjectByName('tifo-devil'), sheet);
    assert.equal(sheet.geometry.attributes.position, pos);
    assert.deepEqual(tifo.banners[0].move, authored);
    assert.deepEqual(tifo.banners[0].mesh, before);
    assert.deepEqual(spec.elements[0].moveTo, { mesh: 'design/devil-lowered.mesh.json', ...authored });

    view.player!.seek(50);
    view.update(1);
    assert.equal(pick(10.75), undefined); // after its visibility window
    view.group.visible = false;
    assert.equal(pick(0.75), undefined);
  } finally { view.dispose(); }
});
