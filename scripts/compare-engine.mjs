import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

export function percentile(values, p) {
  if (!values.length) return 0;
  return +values.toSorted((a, b) => a - b)[Math.ceil(p * values.length) - 1].toFixed(2);
}

async function imageDelta(root, name) {
  const [a, b] = await Promise.all(['before', 'after'].map((dir) => loadImage(join(root, dir, `${name}.png`))));
  const { width: w, height: h } = a;
  assert.equal(b.width, w);
  assert.equal(b.height, h);
  const canvas = createCanvas(w, h),
    ctx = canvas.getContext('2d');
  const pixels = (image) => {
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, w, h);
  };
  const first = pixels(a).data,
    diff = pixels(b);
  let total = 0,
    changed = 0;
  for (let i = 0; i < first.length; i += 4) {
    let peak = 0;
    for (let c = i; c < i + 3; c++) {
      const d = Math.abs(diff.data[c] - first[c]);
      peak = Math.max(peak, d);
      total += d;
      diff.data[c] = 4 * d;
    }
    if (peak > 32) changed++;
  }
  ctx.putImageData(diff, 0, 0);
  await writeFile(join(root, `${name}-diff.png`), canvas.toBuffer('image/png'));
  return { mean: total / (w * h * 3), changed: changed / (w * h) };
}

export function regressions(before, after, image) {
  const errors = [];
  if (!isDeepStrictEqual(before.scene, after.scene)) errors.push('camera or cast changed');
  if (image.mean > 5 || image.changed > 0.08) errors.push('pixel drift');
  const a = before.metrics,
    b = after.metrics;
  // Allow for compositor/vsync jitter. Do not average away a single expensive view.
  if (b.boot > a.boot * 1.25 + 100) errors.push('startup');
  if (b.bytes > a.bytes * 1.05 + 32768) errors.push('download size');
  if (b.triangles > a.triangles * 1.05) errors.push('geometry');
  if (b.p50 > a.p50 * 1.2 + 3 || b.p95 > a.p95 * 1.3 + 8) errors.push('frame time');
  return errors;
}

export async function compare(root, before, after) {
  assert.equal(after.version, before.version, 'Chrome version changed');
  assert.equal(after.trials, before.trials, 'Trial count changed');
  assert.deepEqual(Object.keys(after.scenes), Object.keys(before.scenes), 'Benchmark matrix changed');
  const report = {},
    failures = [];
  for (const [name, current] of Object.entries(after.scenes)) {
    const reference = before.scenes[name];
    assert.equal(current.route, reference.route);
    assert.equal(current.gpu, reference.gpu);
    const image = await imageDelta(root, name);
    const errors = regressions(reference, current, image);
    report[name] = { before: reference.metrics, after: current.metrics, image, errors };
    console.log(`${name}: ΔRGB ${image.mean.toFixed(2)}, ${(100 * image.changed).toFixed(2)}% changed`, errors);
    for (const error of errors) failures.push(`${name}: ${error}`);
  }
  await writeFile(join(root, 'comparison.json'), JSON.stringify(report, null, 2));
  assert.deepEqual(failures, [], 'Review failures in comparison.json');
}
