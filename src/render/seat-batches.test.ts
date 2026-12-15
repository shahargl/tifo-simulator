import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as T from 'three';
import { buildSeatStore } from '../geometry/seatplan';
import { buildSeats } from './stands';

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../stadiums/bloomfield/${file}`, import.meta.url), 'utf8'));
const spec = read('stadium.json');
const store = buildSeatStore(spec, read('derived/seatplan.json'));

test('the full bowl is present for the camera survey, but a stand view culls distant batches', t => {
  const { mesh, pick } = buildSeats(spec, store);
  assert.ok(mesh.isGroup && !pick.visible && !pick.parent);
  const camera = new T.PerspectiveCamera(32, 16 / 9, 0.1, 300);
  camera.position.set(15.5, 9.63, 38.62);
  camera.lookAt(59, 4.5, 15.2);
  camera.updateMatrixWorld();
  const frustum = new T.Frustum().setFromProjectionMatrix(
    new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  let total = 0, inView = 0;
  for (const draw of mesh.children) {
    assert.ok(draw instanceof T.InstancedMesh && draw.visible && draw.frustumCulled);
    assert.ok(draw.castShadow && draw.receiveShadow && draw.userData.cameraSolid !== false);
    assert.equal(draw.geometry, pick.geometry);
    assert.equal(draw.material, pick.material);
    total += draw.count;
    if (frustum.intersectsObject(draw)) inView += draw.count;
  }
  assert.equal(total, store.count);
  assert.ok(inView > 0 && inView < total / 2);
  assert.ok(new T.Box3().setFromObject(mesh).equals(new T.Box3().setFromObject(pick)));
  t.diagnostic(`${mesh.children.length} batches; ${inView} of ${total} chairs submitted for the stand view.`);
});

test('tiny distant chairs simplify, but zoom restores detail and picking always uses the full chair', () => {
  const seats = buildSeats(spec, store);
  const camera = new T.PerspectiveCamera(45, 16 / 9, 0.1, 1000);
  camera.position.set(-175, 125, 195);
  const draws = seats.mesh.children as T.InstancedMesh[];
  const full = seats.pick.geometry;
  seats.updateDetail(camera, 720, 4);
  assert(draws.some(d => d.geometry.index!.count < full.index!.count));
  assert.equal(seats.pick.geometry, full);
  camera.zoom = 10;
  camera.updateProjectionMatrix();
  seats.updateDetail(camera, 720, 4);
  assert(draws.every(d => d.geometry === full));
});

test('hidden tickets stay pickable and retain their own colours across compaction and restoration', () => {
  // Interleave two cells in ticket order so a local draw slot is not a ticket ID.
  const xs = [1, -60, 2, -61, 3];
  const seats = buildSeats(spec, {
    ...store, count: xs.length,
    position: Float32Array.from(xs.flatMap(x => [x, 0, 1])),
    facing: Float32Array.from(xs.flatMap(() => [0, 1])),
  });
  const { mesh, pick } = seats;
  const draws = mesh.children as T.InstancedMesh[];
  assert.equal(draws.length, 2);
  const original = pick.instanceMatrix.array.slice();
  const colors = [0xff0000, 0x00ff00, 0x0000ff, 0xffffff, 0xffff00];
  const scratch = new T.Color();
  colors.forEach((hex, i) => seats.setColor(i, scratch.setHex(hex)));
  seats.commit();

  function check(expected: number[]) {
    const ids: number[] = [];
    for (const draw of draws) {
      assert.equal(draw.visible, draw.count > 0);
      for (let j = 0; j < draw.count; j++) {
        const matrix = draw.getMatrixAt(j, new T.Matrix4());
        const id = xs.indexOf(matrix.elements[12]);
        assert.ok(id >= 0);
        assert.ok(matrix.equals(pick.getMatrixAt(id, new T.Matrix4())));
        assert.equal(draw.getColorAt(j, scratch).getHex(), colors[id]);
        assert.ok(draw.boundingSphere!.containsPoint(new T.Vector3().setFromMatrixPosition(matrix)));
        ids.push(id);
      }
    }
    assert.deepEqual(ids.sort(), expected);
    assert.deepEqual(pick.instanceMatrix.array, original);
    xs.forEach((x, i) => {
      const ray = new T.Raycaster(new T.Vector3(x, 0.5, 2), new T.Vector3(0, 0, -1));
      assert.equal(ray.intersectObject(pick, false)[0]?.instanceId, i);
      assert.equal(mesh.getColorAt(i, scratch).getHex(), colors[i]);
    });
  }
  check([0, 1, 2, 3, 4]);
  seats.setHidden(i => i < 2);
  check([2, 3, 4]);
  const versions = () => draws.map(d => [d.instanceMatrix.version, d.instanceColor!.version]);
  const before = versions();
  seats.setHidden(i => i < 2);
  seats.commit();
  assert.deepEqual(versions(), before);
  for (const i of [0, 4]) {
    colors[i] = i ? 0x00ffff : 0xff00ff;
    seats.setColor(i, scratch.setHex(colors[i]));
  }
  seats.commit();
  check([2, 3, 4]);
  assert.deepEqual(versions().map(([v]) => v), before.map(([v]) => v));
  seats.setHidden(() => true);
  check([]);
  seats.setHidden(i => i % 2 === 1);
  check([0, 2, 4]);
  seats.setHidden(() => false);
  check([0, 1, 2, 3, 4]);
});
