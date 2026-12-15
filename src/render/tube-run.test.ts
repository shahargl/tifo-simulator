import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { TubeRun } from './tube-run';

test('merged and instanced rails preserve endpoints, radius and cap profiles', () => {
  const points = [new T.Vector3(1, 0, 2), new T.Vector3(1, 1, 2), new T.Vector3(4, 3, 6), new T.Vector3(4, 0, 6)];
  for (const [segments, open] of [[6, true], [6, false], [7, false], [8, false]] as const) {
    const run = new TubeRun(segments, open);
    for (let i = 0; i < 3; i++) run.add(points[i], points[i + 1], 0.02 + i * 0.01);
    const merged = run.merged();
    const mesh = run.instanced(new T.MeshStandardMaterial());
    assert.equal(mesh.count, 3);
    assert.equal(merged.index!.count, 3 * segments * (open ? 6 : 12));
    const unit = mesh.geometry.attributes.position;
    for (let i = 0; i < mesh.count; i++) {
      const transform = mesh.getMatrixAt(i, new T.Matrix4());
      for (const end of [0, 1]) {
        const center = new T.Vector3(0, end - 0.5, 0).applyMatrix4(transform);
        assert.ok(center.distanceTo(points[i + end]) < 1e-6);
      }
      const radius = new T.Vector3().setFromMatrixColumn(transform, 0).length();
      assert.ok(Math.abs(radius - (0.02 + i * 0.01)) < 1e-6);
      for (let j = 0; j < unit.count; j++) {
        const instance = new T.Vector3().fromBufferAttribute(unit, j).applyMatrix4(transform);
        const actual = new T.Vector3().fromBufferAttribute(merged.attributes.position, i * unit.count + j);
        assert.ok(instance.distanceTo(actual) < 1e-6);
      }
    }
  }
});
