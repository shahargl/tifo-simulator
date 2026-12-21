#!/usr/bin/env node
/**
 * 1-command photo-to-UV shirt ingestion CLI.
 *
 * Takes a front (and optional back) jersey/hoodie photo, strips uniform studio
 * backgrounds, tight-crops the torso, samples the real sleeve colour if omitted,
 * paints the 512×256 cylindrical torso UV wrap matching `src/crowd/outfits.ts`,
 * writes `public/supporter-wear/shirts/<id>.png`, updates `manifest.json`, and
 * optionally re-bakes `src/crowd/generated/wardrobe.{png,json}`.
 *
 * Usage:
 *   npm run ingest:shirt -- --in ./shirt.png --id haifa-25-home --name "Maccabi Haifa Home 25/26" --bake
 *   npm run ingest:shirt -- --in ./front.png --back ./back.png --id my-kit --sleeves long --sleeveColor "#141518"
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const SHIRTS_DIR = resolve(ROOT, 'public/supporter-wear/shirts');
const MANIFEST_PATH = resolve(SHIRTS_DIR, 'manifest.json');

export const WRAP_WIDTH = 512;
export const WRAP_HEIGHT = 256;

function colorDistSq(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Flood-fills pixels connected to the image border that match the sampled corner
 * studio background colour (e.g. white/light-grey/black ecommerce cutouts) and sets
 * their alpha to 0. Already-transparent PNGs pass through untouched.
 */
export function stripUniformBackground(rgba, width, height, tolerance = 34) {
  const out = new Uint8ClampedArray(rgba);
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  // If corners are already transparent, preserve existing alpha mask.
  const opaqueCorners = corners.filter((i) => out[i + 3] > 200);
  if (opaqueCorners.length === 0) return out;

  let br = 0;
  let bg = 0;
  let bb = 0;
  for (const idx of opaqueCorners) {
    br += out[idx];
    bg += out[idx + 1];
    bb += out[idx + 2];
  }
  br /= opaqueCorners.length;
  bg /= opaqueCorners.length;
  bb /= opaqueCorners.length;

  const tolSq = tolerance * tolerance * 3;
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const tryPush = (x, y) => {
    const p = y * width + x;
    if (visited[p]) return;
    const o = p * 4;
    if (out[o + 3] < 24 || colorDistSq(out[o], out[o + 1], out[o + 2], br, bg, bb) <= tolSq) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    tryPush(x, 0);
    tryPush(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryPush(0, y);
    tryPush(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    out[p * 4 + 3] = 0;
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) tryPush(x - 1, y);
    if (x + 1 < width) tryPush(x + 1, y);
    if (y > 0) tryPush(x, y - 1);
    if (y + 1 < height) tryPush(x, y + 1);
  }
  return out;
}

/** Returns the tight bounding box of non-transparent pixels. */
export function findContentBounds(rgba, width, height, alphaThreshold = 32) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] >= alphaThreshold) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { x: 0, y: 0, width, height };
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Estimates the garment's base / sleeve hex colour by taking the median RGB of
 * opaque pixels across the upper-outer shoulder bands of the cropped garment.
 */
export function sampleSleeveColor(rgba, width, height, bounds) {
  const rs = [];
  const gs = [];
  const bs = [];
  const y0 = bounds.y + Math.floor(bounds.height * 0.14);
  const y1 = bounds.y + Math.floor(bounds.height * 0.42);
  for (let y = y0; y <= y1 && y < height; y++) {
    for (let x = bounds.x; x < bounds.x + bounds.width && x < width; x++) {
      const rx = (x - bounds.x) / Math.max(1, bounds.width);
      // Sample shoulder/sleeve flanks (outer 28% on each side) to avoid chest logos.
      if (rx > 0.28 && rx < 0.72) continue;
      const o = (y * width + x) * 4;
      if (rgba[o + 3] < 180) continue;
      rs.push(rgba[o]);
      gs.push(rgba[o + 1]);
      bs.push(rgba[o + 2]);
    }
  }
  if (rs.length === 0) return '#222428';
  const med = (arr) => {
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length / 2)];
  };
  const hex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${hex(med(rs))}${hex(med(gs))}${hex(med(bs))}`;
}

function cleanImageToCanvas(img, tolerance) {
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const frame = ctx.getImageData(0, 0, img.width, img.height);
  const stripped = stripUniformBackground(frame.data, img.width, img.height, tolerance);
  const bounds = findContentBounds(stripped, img.width, img.height);
  const out = createCanvas(bounds.width, bounds.height);
  const octx = out.getContext('2d');
  const next = ctx.createImageData(img.width, img.height);
  next.data.set(stripped);
  ctx.putImageData(next, 0, 0);
  octx.drawImage(c, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
  return { canvas: out, stripped, bounds };
}

/**
 * Composes a 512×256 cylindrical torso UV wrap:
 * - Front chest occupies the centre half [x = 128..384] (u = 0.25..0.75)
 * - Back occupies the outer quarters wrapping across u = 0 / u = 1
 */
export function renderShirtWrap({ frontImg, backImg = null, sleeveColor = null, tolerance = 34 }) {
  const front = cleanImageToCanvas(frontImg, tolerance);
  const resolvedSleeve =
    sleeveColor && /^#[0-9a-fA-F]{6}$/.test(sleeveColor)
      ? sleeveColor.toLowerCase()
      : sampleSleeveColor(front.stripped, frontImg.width, frontImg.height, front.bounds);

  const wrap = createCanvas(WRAP_WIDTH, WRAP_HEIGHT);
  const ctx = wrap.getContext('2d');
  ctx.fillStyle = resolvedSleeve;
  ctx.fillRect(0, 0, WRAP_WIDTH, WRAP_HEIGHT);

  // Subtle side-seam fabric shading matching outfits.ts
  const sideGrad = ctx.createLinearGradient(0, 0, WRAP_WIDTH, 0);
  sideGrad.addColorStop(0, 'rgba(0,0,0,0.08)');
  sideGrad.addColorStop(0.25, 'rgba(0,0,0,0)');
  sideGrad.addColorStop(0.5, 'rgba(255,255,255,0.03)');
  sideGrad.addColorStop(0.75, 'rgba(0,0,0,0)');
  sideGrad.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, WRAP_WIDTH, WRAP_HEIGHT);

  // Crop away flat-lay sleeves (~18% each side) so the chest panel maps cleanly to the front torso.
  const drawTorsoSlice = (srcCanvas, dstX, dstW) => {
    const sx = Math.round(srcCanvas.width * 0.18);
    const sw = Math.max(1, srcCanvas.width - sx * 2);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, sx, 0, sw, srcCanvas.height, dstX, 0, dstW, WRAP_HEIGHT);
  };

  drawTorsoSlice(front.canvas, WRAP_WIDTH * 0.25, WRAP_WIDTH * 0.5);

  if (backImg) {
    const back = cleanImageToCanvas(backImg, tolerance);
    const sx = Math.round(back.canvas.width * 0.18);
    const sw = Math.max(1, back.canvas.width - sx * 2);
    const halfSw = Math.max(1, Math.round(sw / 2));
    // Right half of back sits on [0..128], left half sits on [384..512] so seams meet cleanly at back centre.
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(back.canvas, sx + halfSw, 0, sw - halfSw, back.canvas.height, 0, 0, WRAP_WIDTH * 0.25, WRAP_HEIGHT);
    ctx.drawImage(back.canvas, sx, 0, halfSw, back.canvas.height, WRAP_WIDTH * 0.75, 0, WRAP_WIDTH * 0.25, WRAP_HEIGHT);
  }

  return { canvas: wrap, sleeveColor: resolvedSleeve };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok.startsWith('--')) continue;
    const key = tok.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.in || !args.id) {
    console.error(
      'Usage: node scripts/ingest-shirt.mjs --in <front.png> --id <slug> [--name "Display Name"] [--back <back.png>] [--sleeves short|long|none] [--sleeveColor #rrggbb] [--tolerance 34] [--bake]',
    );
    process.exit(1);
  }
  const id = String(args.id).trim();
  if (!/^[\w-]+$/.test(id)) {
    throw new Error(`Invalid --id "${id}": must match /^[\\w-]+$/`);
  }
  const sleeves = args.sleeves ? String(args.sleeves) : 'short';
  if (!['short', 'long', 'none'].includes(sleeves)) {
    throw new Error(`Invalid --sleeves "${sleeves}": expected short | long | none`);
  }
  const tolerance = args.tolerance !== undefined ? Number(args.tolerance) : 34;
  const frontImg = await loadImage(resolve(String(args.in)));
  const backImg = args.back ? await loadImage(resolve(String(args.back))) : null;

  const { canvas, sleeveColor } = renderShirtWrap({
    frontImg,
    backImg,
    sleeveColor: args.sleeveColor ? String(args.sleeveColor) : null,
    tolerance,
  });

  await mkdir(SHIRTS_DIR, { recursive: true });
  const pngPath = resolve(SHIRTS_DIR, `${id}.png`);
  await writeFile(pngPath, await canvas.encode('png'));

  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const entry = {
    id,
    name: args.name ? String(args.name) : id.replace(/[-_]+/g, ' '),
    texture: `/supporter-wear/shirts/${id}.png`,
    sleeves,
    sleeveColor,
  };
  const existingIdx = manifest.shirts.findIndex((s) => s.id === id);
  if (existingIdx >= 0) {
    manifest.shirts[existingIdx] = { ...manifest.shirts[existingIdx], ...entry };
  } else {
    manifest.shirts.push(entry);
  }
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Ingested "${id}" (${sleeves}, sleeve ${sleeveColor}) -> ${pngPath}`);

  if (args.bake) {
    execFileSync(process.execPath, ['--import', 'tsx', resolve(ROOT, 'scripts/bake-wardrobe.mjs')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
