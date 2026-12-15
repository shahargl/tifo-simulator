import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Group, PerspectiveCamera, Scene, Texture, TextureLoader } from 'three';
import { prepareMatchdayFlags } from '../crowd/matchday-flags';
import { buildSeatStore } from '../geometry/seatplan';
import type { StadiumSpec } from '../spec/types';
import type { TifoView } from '../tifo/render';
import { venueCameras, venueFor, type Venue } from '../venues';
import { createMatch } from './match';
import { chapterAt, exposureAt, replayLink } from './replay';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../stadiums/${path}`, import.meta.url), 'utf8'));
const spec: StadiumSpec = read('bloomfield/stadium.json');

test('an unregistered stadium uses its own camera data or neutral defaults, never club presets', async () => {
  const venue = await venueFor('another-stadium');
  const data: StadiumSpec = read('teddy/stadium.json');
  const views = venueCameras(venue, data, [], 1.5);
  assert.deepEqual(views, data.views);
  views.pop();
  assert.notEqual(views.length, data.views!.length);
  assert.deepEqual(venueCameras(venue, { ...data, views: [] }, [], 1.5).map(v => v.id), ['aerial', 'pitch', 'top']);
  assert.equal(venue.standalone, undefined);
});

test('chapter cuts, exposure ramps and links use source time, including a paused seek and a finished show', () => {
  const parts = [0, 4.4].map(t => ({ t, title: { en: String(t) } }));
  assert.equal(chapterAt(parts, 4.398), 0);
  assert.equal(chapterAt(parts, 4.3999), 1);
  assert.equal(chapterAt(parts, 0), 0);
  const cues: [number, number][] = [[2, 1], [6, 2]];
  assert.deepEqual([0, 3, 4, 7].map(t => exposureAt(cues, t)), [1, 1.15625, 1.5, 2]);
  const link = (t: number, playing = false) => replayLink({
    time: () => t, playing: () => playing, show: { rest: 0, end: 10 },
  });
  assert.deepEqual(link(0), { playing: false, time: undefined });
  assert.deepEqual(link(4.3999), { playing: false, time: 4.4 });
  assert.deepEqual(link(10), { playing: true, time: undefined });
  assert.deepEqual(link(4, true), link(10));
});

test('historical casts defer flag pixels, restore once on close and reject a stale standalone display', async t => {
  const store = buildSeatStore(spec, {
    totalSeats: 1, sections: [{ name: '314', gate: '5', category: null, polygon: [] }], respacing: {},
    seats: { section: [0], group: ['1'], row: ['15'], seat: ['115'], x: [70], z: [0], fx: [-1], fz: [0] },
  });
  const asset = 'home-flag';
  const artwork = `/asset-library/${asset}/artwork-abc.png`;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    id: asset, name: 'Home flag', hoist: 'right', artwork, width: 10, height: 10,
  }));
  const image = new Texture();
  const loader = t.mock.method(TextureLoader.prototype, 'loadAsync', async () => image);
  const prints = await prepareMatchdayFlags([{ asset, width: 1, height: 1, pole: 2, seats: ['314-15-115'] }], store, true);
  const binding = prints.flags[0].texture;
  assert.equal(prints.flags[0].hoist, 'right');
  const noop = () => {};
  const dispose = t.mock.fn(noop);
  const display: TifoView = {
    group: new Group(), aoStandIns: [], casting: fans => fans, setNight: noop, update: noop, dispose,
  };
  const standalone: NonNullable<Venue['standalone']> = {
    id: 'photo-display', loading: '', description: '', error: '', load: async () => display,
  };
  const profile = t.mock.fn(async () => read('bloomfield/crowds/hapoel-home.json'));
  const match = createMatch({
    spec, venue: { standalone }, store, initialDisplay: standalone.id, prints,
    stage: { scene: new Scene(), camera: new PerspectiveCamera(), setExposureScale: noop, setAOStandIn: noop },
    replay: { clear: noop, message: noop, attach: noop, update: noop },
    seats: { setHidden: noop }, stairMarks: [], leaders: [], anchors: [], vomitories: [],
    crowd: {
      group: new Group(), revision: 0, aoStandIns: [], setFans: noop, updateFan: noop, commit: noop,
      setFlagPattern: noop, update: noop, setNight: noop, dispose: noop, fans: () => [], stairFans: () => [],
    },
    atlas: { texture: image, tiles: new Map(), cols: 1, rows: 1, sleeves: new Float32Array(4) },
    loadProfile: profile, showScore: noop, setAbsent: noop, onTifo: noop, onCrowd: noop, queueLink: noop,
  });
  await Promise.all([match.getProfile('hapoel-home'), match.restoreCrowd()]);
  assert.equal(profile.mock.callCount(), 1);
  await match.applyTifo(standalone.id);
  assert.equal(match.finalCast[0].flagAsset, undefined);
  assert.equal(loader.mock.callCount(), 0);
  await match.applyTifo('');
  assert.equal(dispose.mock.callCount(), 1);
  assert.equal(loader.mock.callCount(), 1);
  assert.equal(prints.flags[0].texture, binding);
  assert.equal(binding.source, image.source);
  assert.equal(prints.flags[0].name, 'Home flag');
  assert.equal(match.finalCast[0].flagAsset, asset);

  let finish!: (value: TifoView) => void;
  const loading = new Promise<void>(started => {
    standalone.load = () => new Promise(resolve => { finish = resolve; started(); });
  });
  const pending = match.applyTifo(standalone.id);
  await loading;
  await match.applyTifo('');
  finish(display);
  await pending;
  assert.equal(dispose.mock.callCount(), 2);
  assert.equal(match.tifoView, undefined);
  assert.equal(match.currentTifo, '');
  assert.equal(loader.mock.callCount(), 1);
  assert.equal(match.finalCast[0].flagAsset, asset);
  await match.applyCrowd('none');
  standalone.load = async () => display;
  await match.applyTifo(standalone.id, false);
  assert.equal(match.crowdId, 'none');
  assert.equal(match.finalCast.length, 0);
});
