import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { buildPitch } from './pitch.ts';

test('the shipped grass tile matches the offline bake', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/bake-pitch.mjs', import.meta.url)), '--check']);
});

for (const id of ['bloomfield', 'teddy']) {
  test(`${id}: repeat the grain under full-resolution pitch markings with no canvas readback`, (t) => {
    const spec = JSON.parse(readFileSync(new URL(`../../stadiums/${id}/stadium.json`, import.meta.url), 'utf8'));
    const canvases = [];
    globalThis.document = {
      createElement() {
        const canvas = createCanvas(1, 1);
        canvases.push(canvas);
        t.mock.method(canvas.getContext('2d'), 'getImageData', () => assert.fail('pitch readback'));
        return canvas;
      },
    };
    t.after(() => { delete globalThis.document; });
    const group = buildPitch(spec, { capabilities: { getMaxAnisotropy: () => 4 } });
    t.mock.restoreAll();
    const canvas = group.children[0].material.map.image;
    const { grass, length, width, mowing } = spec.pitch;
    assert.equal(canvas.width, Math.round(grass.length * 40));
    assert.equal(canvas.height, Math.round(grass.width * 40));
    assert.ok(canvases.slice(1).every((c) => c.width <= 128 && c.height <= 128));
    const ctx = canvas.getContext('2d');
    const pixel = (x, z) => ctx.getImageData(Math.round(canvas.width / 2 + x * 40), Math.round(canvas.height / 2 + z * 40), 1, 1).data;
    const L = length / 2;
    for (const [x, z] of [[0, 21], [22, -width / 2], [9.15, 0], [-L + 11, 0], [L - 16.5, 8], [L - 5.5, 0]]) {
      assert.ok(pixel(x, z)[0] > 220, `expected white line or spot at ${x}, ${z}`);
      assert.ok(pixel(x + 0.2, z + 0.2)[0] < 90, 'adjacent grass is unpainted');
    }
    const stripe = length / mowing.stripes;
    for (const [i, green] of [[0, 119], [1, 108]]) {
      const x = -L + (i + 0.5) * stripe;
      const samples = Array.from({ length: 128 }, (_, j) => pixel(x, 23 + j / 40)[1]);
      assert.ok(new Set(samples).size > 10);
      assert.ok(Math.abs(samples.reduce((a, b) => a + b) / samples.length - green) < 2);
      assert.deepEqual(pixel(x, 23), pixel(x, 23 + 128 / 40));
    }
  });
}
