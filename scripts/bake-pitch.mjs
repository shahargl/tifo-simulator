// Run `node scripts/bake-pitch.mjs` after changing the grass. Keep the tiny tile
// in source control: dev and direct Vite builds import it without a bake hook.
import { readFileSync, writeFileSync } from 'node:fs';

const size = 128;
const indices = Buffer.alloc(size * size);
const colors = new Map();
const base = [], light = [], dark = [];
let seed = 7;
for (let i = 0; i < indices.length; i++) {
  // Original pitch grain, including the rounding of the canvas's clamped bytes.
  seed = (seed * 16807) % 2147483647;
  const k = (seed / 2147483647 - 0.5) * 16;
  const tint = (r, g, b) => Array.from(new Uint8ClampedArray([r + k * 0.6, g + k, b + k * 0.4, 255]));
  const color = tint(0x3d, 0x6f, 0x31);
  const key = color.join(',');
  if (!colors.has(key)) {
    colors.set(key, colors.size);
    base.push(color);
    light.push(tint(0x43, 0x77, 0x3a));
    dark.push(tint(0x3a, 0x6c, 0x31));
  }
  indices[i] = colors.get(key);
}

// Share the same grain across mowing stripes: one index per pixel, three palettes.
const tile = JSON.stringify({ size, indices: indices.toString('base64'), base, light, dark }) + '\n';
const output = new URL('../src/render/pitch-grass.json', import.meta.url);
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== tile) throw new Error('Run node scripts/bake-pitch.mjs to refresh the grass tile');
} else {
  writeFileSync(output, tile);
}
