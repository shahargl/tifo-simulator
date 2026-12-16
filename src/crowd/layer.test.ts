import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import type { SeatStore } from '../geometry/seatplan';
import { createForeground } from './foreground';
import { buildCrowd } from './layer';
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_SLOTS } from './outfits';
import type { Fan, StairSupporter } from './types';

function fan(seat: number, changes: Partial<Fan> = {}): Fan {
  return { seat, present: true, outfit: 'red-tee', skin: .3, hair: 'short', hairColor: 'brown',
    beard: false, hat: null, pants: 'jeans', height: 1.75, build: 1, stance: 'stand', pose: 'rest',
    motion: 'sway', energy: .7, prop: 'none', propColor: '#bc1030', ...changes };
}

// Run Three's material hooks on the installed shader templates, without a DOM.
function shader(material: T.Material, template = T.ShaderLib.standard) {
  const sh = { ...template, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(sh, {} as T.WebGLRenderer);
  return sh;
}

function fixture(t: TestContext, count = 6) {
  const position = new Float32Array(3 * count), facing = new Float32Array(2 * count);
  for (let i = 0; i < count; i++) {
    position[i * 3 + 2] = [-24, -65, -180, 25][i % 4];
    facing[i * 2 + 1] = 1;
  }
  const store = { count, position, facing } as SeatStore;
  const crowd = buildCrowd(store, {
    texture: new T.Texture(), cols: ATLAS_COLS, rows: ATLAS_ROWS, sleeves: new Float32Array(ATLAS_SLOTS * 4),
    tiles: new Map([['red-tee', { first: 0, count: 2 }], ['hoodie', { first: 2, count: 1 }]]),
  }, [{ asset: 'club', name: 'Club', width: 1, height: .7, pole: 2, hoist: 'left',
    texture: new T.Texture(), holders: new Set([1]), seats: ['1'] }], 1);
  t.after(() => crowd.dispose());
  const mesh = (name: string) => crowd.group.getObjectByName('crowd-' + name) as T.InstancedMesh;
  const slots = (name: string) => {
    const m = mesh(name);
    return Array.from(m.geometry.getAttribute('aFan').array.slice(0, m.count));
  };
  const versions = () => ['near', 'far', 'horizon'].map(name => mesh(name).instanceMatrix.version);
  const sh = shader(mesh('near').material as T.Material);
  const tex = sh.uniforms.uFanData.value as T.DataTexture;
  const data = tex.image.data as Float32Array;
  const uploaded = () => { tex.clearUpdateRanges(); tex.onUpdate?.(tex); };
  return { store, crowd, mesh, slots, versions, tex, data, uploaded, uniforms: sh.uniforms };
}

test('colour, AO and terrace depth all use the same native pose texture and replay clocks', t => {
  const { crowd, mesh, uniforms } = fixture(t);
  const passes = crowd.aoStandIns.flatMap(([m, ao]) => [
    shader(m.material as T.Material), shader(ao, T.ShaderLib.normal),
  ]);
  passes.push(shader(mesh('terrace-flags').customDepthMaterial!, T.ShaderLib.depth));
  for (const pass of passes) {
    for (const key of ['uFanData', 'uTime', 'uPrintTime', 'uPrintRaise']) {
      assert.ok(uniforms[key]);
      assert.equal(pass.uniforms[key], uniforms[key]);
    }
    assert.ok(!pass.vertexShader.includes('#include <begin_vertex>'));
  }
});

test('stable replay slots keep clipped LOD lists, offscreen edits and zero-height masks', t => {
  const { crowd, slots, versions, tex, data, uploaded } = fixture(t);
  const camera = new T.PerspectiveCamera(60, 1, .1, 400);
  const cast = [fan(0), fan(1), fan(2), fan(3)];
  crowd.setFans(cast.slice());
  crowd.update(0, camera, 800);
  uploaded();
  assert.deepEqual([slots('near'), slots('far'), slots('horizon')], [[0], [1], [2]]);
  const before = versions(), version = tex.version;
  const copy = cast.map(f => ({ ...f }));
  crowd.setFans(copy);
  assert.equal(crowd.fans(), copy);
  assert.equal(tex.version, version);
  crowd.updateFan(0, { ...cast[0], height: 0 });
  crowd.commit();
  assert.equal(data[12], 0);
  assert.deepEqual(tex.updateRanges, [{ start: 0, count: 16 }]);
  uploaded();
  crowd.setFans([...cast.slice(0, 3), fan(3, { pose: 'fist', motion: 'pump', energy: .5 })]);
  crowd.update(1, camera, 800);
  assert.deepEqual(versions(), before);
  assert.equal(data[12], 1);
  assert.deepEqual([data[56], data[57], data[59]], [6, 6, .5]);
  camera.lookAt(0, 0, 25);
  crowd.update(2, camera, 800);
  assert.deepEqual(slots('near'), [3]);
  crowd.update(3, camera); // panorama restores the entire roster
  assert.deepEqual(slots('near'), [0, 3]);
  assert.deepEqual(slots('far'), [1, 2]);
});

test('one prop pass per recast or commit; changes to print cues, ink and wear survive seeking', t => {
  t.mock.method(T.TextureLoader.prototype, 'load', () => new T.Texture());
  const { crowd, slots, mesh, data, uniforms, versions } = fixture(t);
  const eye = new T.Vector3();
  const cast = Array.from({ length: 6 }, (_, i) => fan(i, { prop: 'flag', motion: 'wave', pose: 'flag' }));
  crowd.setFans(cast);
  crowd.update(0, eye);
  const body = versions(), flags = mesh('flags').instanceMatrix;
  const version = flags.version;
  const next = cast.map(f => ({ ...f }));
  next[0].motion = 'terraceWave';
  next[1].flagAsset = 'club';
  next[2].motion = 'doublePole';
  next[2].flagPrint = { sheet: 'sheet.png', panel: 0, raise: [1, 4] };
  next[3] = fan(3, { prop: 'card', pose: 'card', motion: 'hold', neckScarf: 'lyric' });
  next[4] = fan(4, { prop: 'scarf', pose: 'scarf', motion: 'hold', bucketHat: true, hat: 'red' });
  crowd.setFans(next);
  assert.equal(flags.version, version + 1);
  assert.deepEqual(['terrace-flags', 'matchday-flag:club', 'double-poles', 'cards', 'scarves',
    'flags', 'neck-scarves', 'bucket-hats'].map(slots), [[0], [1], [2], [3], [4], [5], [3], [4]]);
  assert.ok(mesh('terrace-flags').visible);
  assert.deepEqual(uniforms.uPrintRaise.value.toArray(), [1, 4]);
  next[2].flagPrint.raise![0] = 2;
  next[2].flagPrint.panel = 1;
  crowd.setFans(next);
  assert.deepEqual(uniforms.uPrintRaise.value.toArray(), [2, 4]);
  assert.equal(data[2 * 16 + 6], 64);
  const afterRaise = flags.version;
  assert.equal(afterRaise, version + 1);
  next[5].srgbFlag = true;
  next[3].neckScarf = 'graffiti';
  crowd.setFans(next);
  assert.equal(data[5 * 16 + 15], 0xbc1030);
  assert.equal(data[3 * 16 + 6], 4);
  assert.equal(flags.version, afterRaise);
  for (let i = 0; i < cast.length; i++) crowd.updateFan(i, cast[i]);
  crowd.commit();
  crowd.update(1, eye);
  assert.equal(flags.version, afterRaise + 1);
  assert.deepEqual(versions(), body);
  assert.deepEqual(slots('flags'), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(uniforms.uPrintRaise.value.toArray(), [0, 0]);
  assert.equal(mesh('terrace-flags').visible, false);
});

test('same-index edits match a cold cast, including stairs; geometry and occupancy changes reset slots', t => {
  const { store, crowd, versions, slots, data, mesh } = fixture(t);
  const eye = new T.Vector3();
  const stairs: StairSupporter[] = [{ mark: { key: 'A', nearSeat: 0, facing: [0, 1], position: [1.3, 0, -28] },
    fan: fan(6, { neckScarf: 'lyric' }) }];
  const tickets = [fan(0), fan(1, { present: false }), fan(2)];
  crowd.setFans(tickets, stairs);
  crowd.update(0, eye);
  const before = versions();
  tickets[0] = fan(0, { outfit: 'bare-torso', hair: 'long', skin: .76, pants: 'khaki', hat: 'red',
    beanie: 'uhta', glossyShirt: true, looseStance: true, beard: true, build: .94, stance: 'sit' });
  stairs[0].fan.hairColor = 'blond';
  stairs[0].fan.pose = 'clap';
  crowd.setFans(tickets, stairs);
  crowd.update(1, eye);
  assert.deepEqual(versions(), before);
  const cold = fixture(t);
  cold.crowd.setFans(tickets, stairs);
  assert.deepEqual(data, cold.data);
  assert.equal(data[2 * 16 + 14], -1);
  assert.deepEqual(slots('neck-scarves'), [2]);
  stairs[0].mark.position[0] = 7;
  stairs[0].mark.facing = [1, 0];
  store.position[0] = 3;
  crowd.setFans(tickets, stairs);
  crowd.update(2, eye);
  assert.equal(mesh('near').instanceMatrix.array[12], 3);
  assert.equal(mesh('neck-scarves').instanceMatrix.array[12], 7);
  assert.equal(mesh('neck-scarves').instanceMatrix.array[8], 1);
  tickets[0].present = false;
  tickets[1].present = true;
  crowd.setFans(tickets, stairs);
  crowd.update(3, eye);
  assert.deepEqual(slots('near'), [2]);
  assert.deepEqual(slots('far'), [0, 1]);
  crowd.updateFan(1, fan(0));
  crowd.updateFan(2, fan(2, { present: false }));
  crowd.commit();
  assert.deepEqual(slots('neck-scarves'), [1]);
  assert.throws(() => crowd.setFans([], [...stairs, ...stairs]), /Stair cast/);
  assert.equal(crowd.stairFans(), stairs);
  crowd.setFans([]);
  crowd.update(4, eye);
  assert.ok(crowd.group.children.every(m => !(m as T.InstancedMesh).count));
  crowd.setFans([fan(0)]);
  crowd.update(5, eye);
  assert.deepEqual(slots('near'), [0]);
  assert.equal(data[14], 0);
});

test('sparse writes never cross texture rows, drop earlier commits, or narrow a queued full upload', t => {
  const { crowd, tex, uploaded } = fixture(t, 1026);
  const fans = Array.from({ length: 1026 }, (_, i) => fan(i));
  crowd.setFans(fans);
  crowd.updateFan(0, fan(0, { stance: 'sit' }));
  crowd.commit();
  assert.equal(tex.updateRanges.length, 0);
  uploaded();
  for (const i of [1024, 1023, 1021]) {
    crowd.updateFan(i, fan(i, { outfit: 'hoodie' }));
    crowd.commit();
  }
  assert.deepEqual([...tex.updateRanges].sort((a, b) => a.start - b.start),
    [{ start: 1021 * 16, count: 48 }, { start: 1024 * 16, count: 16 }]);
  crowd.setFans([]);
  assert.deepEqual(tex.updateRanges, []);
});

test('suspended foreground defers indexing until resume and protects the unmasked roster', t => {
  const { store, crowd } = fixture(t);
  const foreground = createForeground(store, new T.Scene(), crowd);
  let reads = 0;
  store.seat = new Proxy(['1', '2', '3'], { get(target, key) { reads++; return Reflect.get(target, key); } });
  store.section = new Uint16Array(3);
  store.row = store.group = ['1', '1', '1'];
  foreground.suspend(true);
  const cast = [fan(0), fan(1), fan(2, { height: 0 })];
  foreground.setRoster(cast, new Set([1]));
  assert.equal(reads, 0);
  crowd.updateFan(0, { ...cast[0], height: 0 });
  crowd.commit();
  assert.equal(cast[0].height, 1.75);
  foreground.setRoster(cast, new Set([1]));
  assert.equal(crowd.fans()[0].height, 1.75);
  foreground.suspend(false);
  foreground.update(0, new T.PerspectiveCamera(), 600);
  assert.equal(reads, 1);
  foreground.dispose();
});
