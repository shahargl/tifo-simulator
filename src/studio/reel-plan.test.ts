import test from 'node:test';
import assert from 'node:assert/strict';
import { createFireworksPreset, type TifoBlueprint } from '../tifo/primitives/schema';
import { applyDirection, reelRequest } from './reel-director';
import { subjectScore } from './reel-frames';
import { planReel, shotTime } from './reel-plan';

const bp: TifoBlueprint = {
  schemaVersion: 1,
  stadium: 'bloomfield',
  stadiumGeometryVersion: 'test',
  lighting: 'night',
  title: { he: 'דרבי' },
  stands: ['north', 'east'],
  palette: [{ id: 'red', color: '#dd1122' }],
  elements: [
    { id: 'banner', kind: 'dropBanner', stand: 'north' },
    { id: 'flags', kind: 'handFlags', stand: 'east' },
    { id: 'flares', kind: 'pyro', stand: 'north', from: 11, to: 11.4 },
    { id: 'hidden', kind: 'fireworks', hidden: true },
  ],
};
test('static reel diversifies subjects, ignores hidden layers and works without a prompt', () => {
  const plan = planReel(bp);
  assert.equal(plan.duration, 9);
  assert.deepEqual(
    plan.shots.map((s) => s.id),
    ['banner', 'flags', 'flares', 'banner', 'flares', 'banner'],
  );
  assert.equal(planReel({ ...bp, elements: [] }).shots.length, 0);
  assert.equal(planReel({ ...bp, elements: [bp.elements[3]] }).shots.length, 0);
  assert.equal(planReel(bp, 'something else').understood, false);
});
test('Hebrew and English can direct the opening, finale and tempo', () => {
  for (const prompt of ['קצב מהיר, פתח בדגלים וסיים באבוקות', 'fast, start with flags, finish with flares']) {
    const plan = planReel(bp, prompt);
    assert.equal(plan.shots[0].id, 'flags');
    assert.equal(plan.shots.at(-1)?.id, 'flares');
    assert.equal(plan.duration, 7);
  }
  const slow = planReel(bp, 'cinematic east stand');
  assert.equal(slow.duration, 13);
  assert.equal(slow.shots[0].stand, 'east');
});
test('timed highlights stay inside their windows, including very short events', () => {
  const timed = { ...bp, show: { rest: 0, end: 12, chapters: [{ t: 7, title: { he: 'קהל', en: 'crowd' } }] } };
  const plan = planReel(timed);
  const flare = plan.shots[0];
  assert.equal(flare.id, 'flares');
  assert.equal(shotTime(flare, 0), 11);
  assert.ok(shotTime(flare, 1) < 11.4);
  assert.equal(plan.shots.find((s) => s.id === 'banner')?.peak, 8);
  assert.ok(!planReel({ ...timed, show: { rest: 0, end: 9 } }).shots.some((s) => s.id === 'flares'));
});
test('shell times match both the static loop clock and a timed show', () => {
  const fw = createFireworksPreset({ id: 'shells', stand: 'north' });
  fw.fireworks!.shells = [{ t: 19 }, { t: 20 }, { t: 21 }];
  const fire = { ...bp, elements: [fw] };
  assert.equal(planReel(fire).shots[0].peak, 3.35);
  assert.equal(planReel({ ...fire, show: { rest: 0, end: 25 } }).shots[0].peak, 20.35);
  assert.equal(planReel({ ...fire, show: { rest: 0, end: 18 } }).shots.length, 0);
});

test('a persistent banner peaks during the busier of two chapters on its stand', () => {
  const show = { rest: 0, end: 15, chapters: [2, 11].map((t) => ({ t, title: { he: 'יציע', en: 'Stand' } })) };
  const plan = planReel({ ...bp, show }, 'banner');
  assert.equal(plan.shots[0].peak, 11.2);
});

test('distinct edit rhythms, exclusions and beat boundaries', () => {
  for (const [style, seconds, n] of [
    ['rush', 7, 7],
    ['anthem', 9, 6],
    ['cinema', 13, 4],
  ] as const) {
    const plan = planReel(bp, 'no flares', style);
    assert.equal(plan.duration, seconds);
    assert.equal(plan.shots.length, n);
    assert.ok(plan.shots.every((s) => s.kind !== 'pyro' && Number.isInteger(s.seconds * 2)));
  }
  assert.equal(
    planReel(bp, 'בלי דגלים').options.some((o) => o.id === 'flags'),
    false,
  );
});
test('director rejects invented subjects, malformed camera names and invalid lengths', () => {
  const { options } = planReel(bp);
  const edit = {
    style: 'cinema',
    shots: ['rise', 'arc', 'track', 'wide'].map((camera, i) => ({ layer: i % 3, camera })),
  };
  const result = applyDirection(edit, options);
  assert.equal(result.shots[1].id, options[1].id);
  assert.equal(result.shots[3].seconds, 4);
  assert.throws(() => applyDirection({ ...edit, style: 'rush' }, options));
  assert.throws(() => applyDirection({ ...edit, shots: edit.shots.map((s) => ({ ...s, layer: 99 })) }, options));
  assert.throws(() =>
    applyDirection({ ...edit, shots: edit.shots.map((s) => ({ ...s, camera: 'nonsense' })) }, options),
  );
  const request = reelRequest.parse({ mode: 'reel', direction: 'shots', layers: options, blueprint: bp });
  assert.deepEqual(Object.keys(request.layers[0]).sort(), ['kind', 'label', 'peak', 'stand']);
  assert.ok(!('blueprint' in request));
});
test('camera scoring favors textured stands over featureless sky or pitch', () => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4);
  const empty = subjectScore(pixels, 16, false);
  for (let i = 0; i < pixels.length; i += 4) pixels[i + 1] = 132;
  const grass = subjectScore(pixels, 16, false);
  for (let i = 0; i < pixels.length; i += 8) pixels[i + 1] = 255;
  assert.ok(subjectScore(pixels, 16, false) > Math.max(empty, grass));
});
