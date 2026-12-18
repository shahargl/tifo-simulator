import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import {
  findContentBounds,
  renderShirtWrap,
  sampleSleeveColor,
  stripUniformBackground,
  WRAP_HEIGHT,
  WRAP_WIDTH,
} from './ingest-shirt.mjs';

test('ingest-shirt strips white studio background, samples true sleeve colour, and wraps 512×256 UV', () => {
  const src = createCanvas(120, 120);
  const ctx = src.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 120, 120);
  ctx.fillStyle = '#00753a';
  ctx.fillRect(16, 14, 88, 92);
  ctx.fillStyle = '#f2c318';
  ctx.fillRect(46, 42, 28, 16);

  const raw = ctx.getImageData(0, 0, 120, 120).data;
  const stripped = stripUniformBackground(raw, 120, 120, 30);
  assert.equal(stripped[3], 0, 'top-left white corner becomes transparent');

  const bounds = findContentBounds(stripped, 120, 120);
  assert.equal(bounds.x, 16);
  assert.equal(bounds.y, 14);
  assert.equal(bounds.width, 88);
  assert.equal(bounds.height, 92);

  const sleeve = sampleSleeveColor(stripped, 120, 120, bounds);
  assert.equal(sleeve, '#00753a');

  const { canvas, sleeveColor } = renderShirtWrap({ frontImg: src, backImg: src });
  assert.equal(canvas.width, WRAP_WIDTH);
  assert.equal(canvas.height, WRAP_HEIGHT);
  assert.equal(sleeveColor, '#00753a');
});
