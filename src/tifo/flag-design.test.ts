import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildSeatStore, seatId } from '../geometry/seatplan';
import { generateCrowd } from '../crowd/generate';
import { buildTifo } from './render';
import { flagDesign, waveOrHold } from './flag-design';

const read = (file: string) =>
  JSON.parse(readFileSync(new URL(`../../stadiums/bloomfield/${file}`, import.meta.url), 'utf8'));
const store = buildSeatStore(read('stadium.json'), read('derived/seatplan.json'));
const index = store.stand.indexOf('north'),
  ticket = seatId(store, index);
const palette = { red: '#ee0000', white: '#ffffff' };
const design = { palette, seats: { [ticket]: 'white' } };

test('flag strokes validate atomically and undo without mutating the source', () => {
  const editor = flagDesign(store, design, ['red', 'white'], 'red');
  assert.throws(
    () =>
      editor.paint(
        new Map([
          [ticket, 'red'],
          ['unassigned', 'white'],
        ]),
      ),
    /Unknown ticket/,
  );
  assert.throws(() => editor.paint(new Map([[ticket, 'missing']])), /Unknown palette/);
  assert.equal(editor.revision, 0);
  const undo = editor.paint(new Map([[ticket, null]]));
  assert(!editor.roles.has(index));
  assert.equal(design.seats[ticket], 'white');
  editor.paint(undo);
  assert.deepEqual(editor.snapshot(), design);
  assert.equal(editor.roles.get(index)?.color, palette.white);
  assert.equal(editor.revision, 2);
});

test('painting a replay changes the active cast and waving is deterministic on undo', () => {
  const fans = generateCrowd(store, read('crowds/hapoel-home.json'));
  const view = buildTifo(store, {
    dir: '/',
    pose: null,
    chapterPoses: [],
    banners: [],
    seats: design,
    seatMaps: [{ element: 'flags', window: {}, seats: design }],
    spec: {
      specVersion: '0.1',
      id: 'test',
      title: { en: 'Test' },
      stadium: 'bloomfield',
      stands: ['north'],
      palette: Object.entries(palette).map(([id, color]) => ({ id, color })),
      elements: [{ kind: 'handFlags', id: 'flags', status: 'designed', colors: ['white', 'red'] }],
    },
  });
  const editor = view.flagDesigns!.get('flags')!;
  const original = view.casting(fans)[index],
    key = view.castKey!();
  const undo = editor.paint(new Map([[ticket, 'red']]));
  assert.notEqual(view.castKey!(), key);
  assert.equal(view.casting(fans)[index].propColor, palette.red);
  editor.paint(undo);
  assert.deepEqual(view.casting(fans)[index], original);
  assert.equal(waveOrHold(original, 'red', 0).prop, 'none');
  assert.equal(waveOrHold(original, 'red', 100, true).motion, 'terraceWave');
  view.dispose();
});
