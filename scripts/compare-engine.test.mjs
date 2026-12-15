import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, regressions, compare } from './compare-engine.mjs';

test('render guard distinguishes idle savings and jitter from missing fans, drift or slower work', () => {
  const base = {
    scene: { supporters: 3000 },
    metrics: { boot: 1000, bytes: 1000000, p50: 30, p95: 50, triangles: 500000 },
  };
  const clean = { mean: 1, changed: 0.01 };
  assert.deepEqual(regressions(base, { ...base, metrics: { ...base.metrics, p50: 32 } }, clean), []);
  assert.deepEqual(
    regressions(base, { ...base, metrics: { ...base.metrics, p50: 0, p95: 0, triangles: 0 } }, clean),
    [],
  );
  assert.deepEqual(
    regressions(
      base,
      {
        scene: { supporters: 2900 },
        metrics: {
          boot: 1800,
          bytes: 2000000,
          p50: 30,
          p95: 100,
          triangles: 700000,
        },
      },
      { mean: 1, changed: 0.2 },
    ),
    ['camera or cast changed', 'pixel drift', 'startup', 'download size', 'geometry', 'frame time'],
  );
  assert.equal(percentile([3, 4, 1, 2, 5], 0.5), 3);
  assert.equal(percentile([], 0.5), 0);
});

test('incompatible comparisons fail before producing a report', async () => {
  const base = { version: 'Chrome', trials: 3, scenes: { match: {} } };
  await assert.rejects(compare('.', base, { ...base, trials: 1 }), /Trial count/);
  await assert.rejects(compare('.', base, { ...base, scenes: {} }), /matrix/);
});
