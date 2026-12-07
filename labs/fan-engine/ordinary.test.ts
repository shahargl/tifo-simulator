import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createForeground } from '../../src/crowd/foreground';
import { buildCrowd } from '../../src/crowd/layer';
import type { Fan } from '../../src/crowd/types';
import type { SeatStore } from '../../src/geometry/seatplan';

function fan(seat: number, patch: Partial<Fan> = {}): Fan {
  return {
    seat, present: true, height: 1.65, build: 1.13, outfit: 'white-tee', hair: 'short',
    hairColor: '#513625', skin: .2, beard: false, hat: null, pants: 'jeans',
    stance: 'stand', pose: 'rest', motion: 'sway', energy: .8, prop: 'none', propColor: '#fff', ...patch,
  };
}
function fixture(n = 40, homeMatchGestures = false) {
  const store: SeatStore = {
    count: n, position: new Float32Array(n * 3), facing: new Float32Array(n * 2), t: new Float32Array(n),
    section: new Uint16Array(n), sections: [{ name: '123', gate: 'A', polygon: [], category: null }],
    stand: Array(n).fill('west'), sectionStand: ['west'], row: Array(n).fill('1'), group: Array(n).fill('1'),
    seat: Array.from({ length: n }, (_, i) => String(i + 1)), warnings: [],
  };
  for (let i = 0; i < n; i++) {
    store.position.set([(i % 7 - 3) * .5, 0, -4 - Math.floor(i / 7) * .75], 3 * i);
    store.facing[2 * i + 1] = 1;
  }
  const crowd = buildCrowd(store, {
    texture: new T.CanvasTexture(), tiles: new Map([['white-tee', { first: 0, count: 1 }]]),
    sleeves: new Float32Array(128), cols: 8, rows: 4,
  });
  const scene = new T.Scene();
  scene.add(crowd.group);
  const front = createForeground(store, scene, crowd, homeMatchGestures);
  const group = scene.getObjectByName('ordinary-supporters')!;
  const camera = new T.PerspectiveCamera(60, 1.5, .1, 200);
  camera.position.y = 1.4;
  let time = 0;
  // Exercise this adapter's loader/rollback in isolation. The separate native
  // instanced-body loader uses the same GLTFLoader and has its own real-mesh tests.
  const update = () => { front.update(time += 1 / 60, camera, 900); };
  return { crowd, front, group, camera, update };
}

function makeTemplate() {
  const scene = new T.Group(), mat = new T.MeshStandardMaterial();
  mat.name = 'Shirt';
  scene.add(new T.Mesh(new T.BoxGeometry(.4, 1.75, .3).translate(0, .875, 0), mat));
  for (const name of ['Spine', 'Chest', 'Head', 'LeftUpperArm', 'RightUpperArm', 'LeftLowerArm', 'RightLowerArm']) {
    const b = new T.Bone(); b.name = name; scene.add(b);
  }
  return { scene };
}
async function until(predicate: () => boolean) {
  const deadline = performance.now() + 4000;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, 'timed out waiting for character load/promotion');
    await delay(5);
  }
}

test('ordinary seats use the real crowd until eligible, built and posed; camera cuts reuse and restore the same fans', async t => {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const loads = t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => { await gate; return makeTemplate(); });
  const { crowd, front, camera, group, update } = fixture();
  t.after(() => { front.dispose(); crowd.dispose(); });
  const recasts = t.mock.method(crowd, 'setFans');
  // The host can supply sparse, non-seat-indexed arrays. Include the historical
  // flag/card/scarf poses and the easily missed no-prop banner holder.
  const cast = [
    fan(18), fan(0, { stance: 'sit' }), fan(1, { present: false }), fan(2, { pose: 'phone' }),
    fan(3, { pose: 'armsUp', motion: 'hold' }), fan(4, { pose: 'flag', prop: 'flag' }),
    fan(6, { prop: 'card' }), fan(7, { prop: 'scarf' }), fan(8, { motion: 'jump' }),
    fan(9, { motion: 'still' }), fan(10), fan(11),
  ];
  front.setRoster(cast, new Set([10]));
  camera.position.z = 160;
  for (let i = 0; i < 10; i++) update();
  await delay(10);
  assert.equal(loads.mock.callCount(), 0, 'distant stadium cameras never fetch characters');
  camera.position.z = 0; update();
  await until(() => loads.mock.callCount() > 0);
  assert.deepEqual(crowd.fans(), cast);
  assert.equal(group.children.length, 0);
  release();
  await until(() => { update(); return group.children.length === 2; });
  const rigs = [...group.children];
  assert.ok(group.getObjectByName('seat:18'));
  assert.ok(group.getObjectByName('seat:11'));
  assert.equal((rigs[0].getObjectByProperty('isMesh', true) as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>).material.color.getHexString(), 'e9e6e0');
  const writes = t.mock.method(crowd, 'updateFan');
  for (let i = 0; i < 30; i++) update();
  assert.equal(writes.mock.callCount(), 0);
  assert.equal(recasts.mock.callCount(), 1);
  assert.equal(loads.mock.callCount(), 6);
  for (const [k, f] of cast.entries()) {
    if (f.seat !== 18 && f.seat !== 11) assert.equal(crowd.fans()[k], f);
    else assert.equal(crowd.fans()[k].height, 0);
    assert.equal(f.height, 1.65, 'canonical Fan must not be masked in place');
  }
  camera.rotateY(Math.PI); update();
  assert.deepEqual(crowd.fans(), cast);
  assert.equal(group.children.length, 0);
  camera.rotateY(Math.PI); update();
  assert.deepEqual(new Set(group.children), new Set(rigs), 'nearby cache retained the same rigs');
  front.suspend(true);
  assert.deepEqual(crowd.fans(), cast);
  assert.equal(group.children.length, 0);
  update();
  front.suspend(false); update();
  assert.equal(group.children.length, 2);
  const replacement = [fan(18, { motion: 'pump' })];
  front.setRoster(replacement); update();
  assert.equal(group.children.length, 0);
  assert.equal(crowd.fans()[0], replacement[0]);
});

test('ordinary home chants promote moving supporters without replacing a held pose or prop', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => makeTemplate());
  const { crowd, front, group, update } = fixture(12, true);
  t.after(() => { front.dispose(); crowd.dispose(); });
  const cast = [fan(1, { motion: 'jump' }), fan(2, { motion: 'bounce' }),
    fan(3, { pose: 'clap', motion: 'clap' }), fan(4, { pose: 'armsUp', motion: 'hold' }),
    fan(5, { pose: 'flag', prop: 'flag' }), fan(6, { motion: 'pump' })];
  front.setRoster(cast, new Set([6]));
  await until(() => { update(); return group.children.length === 3; });
  const bounced = group.children.find(r => r.getObjectByName('seat:2'))!;
  const y = bounced.position.y;
  update(); assert.notEqual(bounced.position.y, y);
  assert.deepEqual(crowd.fans().slice(3), cast.slice(3));
  front.suspend(true);
  assert.deepEqual(crowd.fans(), cast);
  assert.equal(group.children.length, 0);
});

test('a late library never resurrects the old cast; budget and disposal hold over cuts', async t => {
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  const loads = t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => { await wait; return makeTemplate(); });
  const { crowd, front, group, camera, update } = fixture();
  t.after(() => { front.dispose(); crowd.dispose(); });
  front.setRoster([fan(38)]); update();
  await until(() => !!loads.mock.callCount());
  const cast = Array.from({ length: 19 }, (_, k) => fan(k));
  front.setRoster(cast); front.suspend(true); release();
  await delay(10); update();
  assert.equal(group.children.length, 0);
  assert.deepEqual(crowd.fans(), cast);
  camera.position.z = 90; front.suspend(false); update();
  assert.equal(group.children.length, 0);
  camera.position.z = 0;
  for (let i = 0; i < 20; i++) {
    const before: number = group.children.length;
    update();
    assert.ok(group.children.length <= before + 1, 'rig builds are amortized');
    assert.equal(crowd.fans().filter(f => !f.height).length, group.children.length);
  }
  assert.equal(group.children.length, 8);
  assert.equal(group.getObjectByName('seat:38'), undefined);
  front.dispose(); update(); front.dispose();
  assert.deepEqual(crowd.fans(), cast);
  assert.equal(group.parent, null);
});

test('a promotion failure rolls back already promoted seats and never masks an uninstalled rig', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => makeTemplate());
  const { crowd, front, group, update } = fixture();
  t.after(() => { front.dispose(); crowd.dispose(); });
  const cast = [fan(1), fan(2)];
  front.setRoster(cast);
  await until(() => { update(); return group.children.length === 1; });
  assert.equal(crowd.fans().filter(f => f.height === 0).length, 1);
  t.mock.method(group, 'add', () => { throw Error('cannot attach next rig'); });
  update();
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(group.children.length, 0);
  assert.equal(crowd.fans()[0], cast[0]);
  assert.equal(crowd.fans()[1], cast[1]);
});

test('failed assets stay on the original renderer and a late success after disposal frees the library', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const loads = t.mock.method(GLTFLoader.prototype, 'loadAsync', async (): Promise<ReturnType<typeof makeTemplate>> => {
    throw Error('missing rig');
  });
  const { crowd, front, group, update } = fixture();
  t.after(() => { front.dispose(); crowd.dispose(); });
  const cast = [fan(3)]; front.setRoster(cast); update();
  await until(() => !!warning.mock.callCount());
  for (let i = 0; i < 5; i++) update();
  assert.equal(group.children.length, 0);
  assert.equal(crowd.fans()[0], cast[0]);
  assert.equal(loads.mock.callCount(), 6, 'no failed-load retry loop');

  let release!: () => void, freed = 0;
  const wait = new Promise<void>(r => { release = r; });
  loads.mock.mockImplementation(async () => {
    await wait;
    const template = makeTemplate();
    (template.scene.children[0] as T.Mesh).geometry.addEventListener('dispose', () => freed++);
    return template;
  });
  front.suspend(true); front.suspend(false); update();
  await until(() => loads.mock.callCount() === 12);
  front.dispose(); release();
  await until(() => freed === 6);
  assert.equal(crowd.fans()[0], cast[0]);
  assert.equal(group.children.length, 0);
});
