#!/usr/bin/env node
// Start `npm run dev` in the simulator root, then run this script. No lab server or source photo needed.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const usage = `node scripts/check-native-supporters.mjs [--capture-only | --no-capture]
  Default: run the browser checks and save labs/fan-engine/artifacts/comparison/app.png.
  --capture-only  Verify the direct, UI-free photo view and write the 2048×932 PNG.
  --no-capture    Run all checks without writing a file.
  BASE            Main simulator URL (default: http://127.0.0.1:5173)
  CHROME          Chrome executable (default: macOS Google Chrome)`;
const args = process.argv.slice(2);
if (args.includes('--help')) { console.log(usage); process.exit(0); }
assert.ok(args.length <= 1 && args.every(a => ['--capture-only', '--no-capture'].includes(a)), usage);
const base = new URL(process.env.BASE ?? 'http://127.0.0.1:5173');
const output = resolve(import.meta.dirname, '../labs/fan-engine/artifacts/comparison/app.png');
const photo = '[data-cam="photo"]', north = '[data-cam="north"]', home = '[data-crowd="hapoel-home"]';
const tifo = '2025-26-r01-baim-litrof';
const desktop = { width: 1280, height: 800, deviceScaleFactor: 1 };
const full = { width: 2048, height: 932, deviceScaleFactor: 1 };
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});

// Use a fresh document for the direct-link test: the capture must work without first visiting a lab
// or selecting the preset. Inspect a real model response; Vite's ".glb?import&url" JS is not a GLB.
async function open(query, viewport) {
  const page = await browser.newPage();
  page.setDefaultTimeout(90_000);
  await page.setCacheEnabled(false);
  await page.setViewport(viewport);
  const errors = [], models = new Set(), reads = [];
  function error(message) { errors.push(message); console.error(`[browser] ${message}`); }
  const favicon = url => url && new URL(url, base).pathname === '/favicon.ico';
  page.on('pageerror', e => error(String(e)));
  page.on('console', m => {
    if ((m.type() === 'error' || /context lost/i.test(m.text())) && !favicon(m.location().url)) error(m.text());
  });
  page.on('requestfailed', r => error(`${r.failure()?.errorText}: ${r.url()}`));
  page.on('response', r => {
    const url = new URL(r.url());
    if (r.status() >= 400 && !favicon(r.url())) error(`HTTP ${r.status()}: ${url.pathname}`);
    if (!/\.glb$/i.test(url.pathname) || !['fetch', 'xhr'].includes(r.request().resourceType())) return;
    reads.push((async () => {
      const bytes = Buffer.from(await r.content());
      assert.equal(bytes.toString('ascii', 0, 4), 'glTF', url.pathname);
      assert.equal(bytes.readUInt32LE(4), 2, `GLB version: ${url.pathname}`);
      assert.equal(bytes.readUInt32LE(8), bytes.length, `Incomplete GLB: ${url.pathname}`);
      models.add(url.pathname);
    })().catch(e => error(String(e))));
  });
  const url = new URL(base); url.search = query; url.hash = '';
  console.log(`Checking ${url.href}`);
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  assert.ok(response?.ok(), `Could not load ${url}`);
  await page.waitForFunction(() => window.__ready || document.querySelector('#loading-text')?.textContent.startsWith('Failed:'));
  assert.ok(await page.evaluate(() => window.__ready && window.stadium?.stage?.renderer.domElement === document.querySelector('#view')),
    `Expected the main stadium renderer at ${url}, not a standalone preview`);
  return { page, async verify() {
    await Promise.all(reads);
    assert.deepEqual(errors, [], 'Browser/network diagnostics');
    assert.ok(models.size, 'No binary supporter GLBs reached the browser');
    console.log(`Verified ${models.size} binary GLB response(s).`);
  } };
}
const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
const ready = page => page.waitForSelector('#view[data-photo-ready="true"]');
const exited = page => page.waitForFunction(() => !document.querySelector('#view').hasAttribute('data-photo-ready'));
const selected = (page, selector) => page.waitForSelector(`${selector}.on`);
const riggedMeshes = () => {
  let count = 0;
  window.stadium.stage.scene.traverseVisible(obj => { if (obj.isSkinnedMesh) count++; });
  return count;
};

// Sample the composited view, not an internal state flag: this sees a DOM comparison overlay too.
// The crop is inside the panorama and clear of the desktop controls. Downsampling makes the
// checks insensitive to subpixel antialiasing and produces useful deltas rather than PNG hashes.
async function sample(page) {
  await frames(page);
  const { width, height } = page.viewport();
  const clip = { x: Math.floor(.63 * width), y: Math.floor(.42 * height), width: Math.floor(.20 * width), height: Math.floor(.24 * height) };
  const png = await page.screenshot({ clip, encoding: 'base64', type: 'png' });
  return page.evaluate(async data => {
    const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 32;
    const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0, 64, 32);
    return Array.from(ctx.getImageData(0, 0, 64, 32).data).filter((_, i) => i % 4 !== 3);
  }, png);
}
const difference = (a, b) => a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length;
const magenta = a => a.every((v, i) => Math.abs(v - [255, 0, 255][i % 3]) < 3);

async function checkComparison(page) {
  // Real image decoding, without checking in or uploading the historical photograph.
  await page.$eval('#photo-file', async input => {
    const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 932;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#ff00ff'; ctx.fillRect(0, 0, cv.width, cv.height);
    const file = new File([await new Promise(r => cv.toBlob(r, 'image/png'))], 'synthetic-reference.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file); input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => {
    const wipe = document.querySelector('#photo-wipe'); return !wipe.disabled && Number(wipe.value) > 0;
  });
  await page.click('#photo-compare');
  await page.waitForFunction(() => Number(document.querySelector('#photo-wipe').value) === 0);
  await page.click('#photo-compare');
  await page.waitForFunction(() => Number(document.querySelector('#photo-wipe').value) > 0);
  // Fully cover the sample on the left side of the wipe and then reveal it again.
  const wipe = value => page.$eval('#photo-wipe', (el, v) => {
    el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await wipe(100);
  assert.ok(magenta(await sample(page)), 'Full wipe did not display the local reference');
  await wipe(20);
  assert.ok(!magenta(await sample(page)), 'Changing the wipe did not reveal the renderer');
  await wipe(100);
  await page.mouse.move(840, 400); await page.mouse.down();
  try { await page.mouse.move(936, 416, { steps: 6 }); } finally { await page.mouse.up(); }
  assert.ok(!magenta(await sample(page)), 'Orbit left the reference on screen');
}

async function checkInspector(page) {
  // Project native seat backrests to actual CSS pixels; avoid hardcoding a coordinate that might
  // land in an aisle. Use the same public camera API that the existing simulator scripts use.
  await page.evaluate(() => window.stadium.cam('north'));
  await frames(page);
  const points = await page.evaluate(() => {
    const { seats, spec, stage } = window.stadium, points = [];
    const mat = seats.mesh.matrix.clone(), v = stage.camera.position.clone(), canvas = stage.renderer.domElement;
    for (let i = 0; i < seats.mesh.count; i += 13) {
      seats.mesh.getMatrixAt(i, mat);
      v.set(0, .31 + spec.seating.seatSize.backHeight / 2, -.15).applyMatrix4(mat);
      const dist = v.distanceTo(stage.camera.position); v.project(stage.camera);
      const x = (1 + v.x) * innerWidth / 2, y = (1 - v.y) * innerHeight / 2;
      if (Math.abs(v.z) < 1 && document.elementFromPoint(x, y) === canvas) points.push({ x, y, dist });
    }
    return points.sort((a, b) => a.dist - b.dist).slice(0, 10);
  });
  for (const { x, y } of points) {
    await page.mouse.click(x, y);
    if (await page.$eval('#inspector', el => !el.hidden && /Block .+/.test(el.innerText) && el.innerText.includes('Seat'))) return;
  }
  assert.fail('No projected seat opened the native inspector after leaving photo view');
}

async function interactive() {
  const { page, verify } = await open('', desktop);
  await selected(page, '[data-cam="aerial"]'); await exited(page);
  const original = await page.$('#view');
  await page.click('[data-tifo="gate-4-5-streamers"]');
  await page.waitForFunction(()=>window.stadium.stage.scene.getObjectByName('tifo:gate-4-5-streamers'));
  await page.click(photo); await ready(page); await selected(page, photo);
  assert.ok(await page.evaluate(canvas => canvas === document.querySelector('#view') &&
    window.stadium.stage.renderer.domElement === canvas && document.elementFromPoint(840, 400) === canvas, original),
    'Photo selection replaced the native canvas or navigated to a separate view');
  await page.waitForSelector('#photo-tools', { visible: true });
  for (const id of ['play', 'reset', 'compare', 'file', 'wipe']) assert.ok(await page.$(`#photo-${id}`), `Missing #photo-${id}`);

  await page.click('#photo-reset');
  // Exercise Play/Pause on the actual picture, then reset before the camera test.
  await page.click('#photo-play');
  const moving = await sample(page);
  assert.ok(difference(moving, await sample(page)) > .02, 'Play did not animate the supporters');
  await page.click('#photo-play');
  await page.click('#photo-reset');
  const baseline = await sample(page);
  const eye = () => page.evaluate(() => window.stadium.stage.camera.position.toArray());
  const fixed = await eye();
  await checkComparison(page);
  const displaced = difference(await sample(page), baseline);
  assert.ok(displaced > 2, `Drag did not change the rendered framing (mean RGB delta ${displaced})`);
  assert.ok(Math.hypot(...(await eye()).map((n, i) => n - fixed[i])) > .01, 'Drag only rotated an image; the native camera did not move');
  await page.click('#photo-reset');
  const restored = difference(await sample(page), baseline);
  assert.ok(restored < 1, `Reset did not restore the reference frame (mean RGB delta ${restored})`);
  console.log('Photo selection, local wipe, animation, parallax and reset passed.');

  await page.click('[data-crowd="none"]'); await selected(page, '[data-crowd="none"]');
  await ready(page);
  assert.equal(await page.evaluate(() => window.stadium.crowd.fans().length), 0);
  assert.equal(await page.evaluate(riggedMeshes), 0, 'Empty stand still contains visible rigged supporters');
  const empty = await sample(page);
  await page.click(home); await selected(page, home);
  await ready(page);
  assert.ok(await page.evaluate(riggedMeshes) > 0, 'Home supporters are not in the live photo scene');
  assert.ok(await page.evaluate(() => window.stadium.crowd.fans().length > 0));
  assert.ok(difference(empty, await sample(page)) > 1, 'Empty/home did not change the picture');

  await page.click(north); await exited(page); await selected(page, north);
  await selected(page, '[data-tifo="gate-4-5-streamers"]');
  await page.click('[data-tifo=""]');
  // Inspect a real occupied seat in ordinary stadium mode (no photo preset or historical tifo).
  // A camera pointed at a distant section is not guaranteed to have any nearby detailed actors.
  await page.evaluate(() => {
    const { crowd, store, setPose } = window.stadium;
    const fan = crowd.fans().find(f => f.present && f.stance === 'stand' && f.pose === 'rest' && f.motion === 'sway' && f.prop === 'none');
    if (!fan) throw Error('Home roster has no eligible standing supporter');
    const i = fan.seat, fx = store.facing[2 * i], fz = store.facing[2 * i + 1];
    setPose({ position: [store.position[3 * i] + fx * 4, store.position[3 * i + 1] + fan.height / 2, store.position[3 * i + 2] + fz * 4],
      forward: [-fx, 0, -fz], up: [0, 1, 0], vfovDeg: 55 });
  });
  await page.waitForFunction(riggedMeshes);
  await page.evaluate(() => { window.stadium.unfreeze(); window.stadium.cam('north'); });
  await page.click('[data-mode="gate"]'); await selected(page, '[data-mode="gate"]');
  await page.click('[data-light="golden"]'); await selected(page, '[data-light="golden"]');
  const pick = `[data-tifo="${tifo}"]`;
  await page.click(pick); await selected(page, pick); await page.waitForSelector('#tifo-info .tifo-title');
  const tifoState = () => page.evaluate(id => {
    const group = window.stadium.stage.scene.getObjectByName(`tifo:${id}`);
    const banners = []; group?.traverseVisible(obj => { if (obj.isMesh) banners.push(obj.name); });
    return { title: document.querySelector('#tifo-info').innerText, banners, fans: window.stadium.crowd.fans().length };
  }, tifo);
  const before = await tifoState();
  assert.ok(before.title.length && before.banners.length && before.fans, 'Historical tifo did not load its actual banner geometry');
  const nativeWorld=await page.evaluateHandle(()=>({
    seats:window.stadium.seats.mesh,crowd:window.stadium.crowd.group,pitch:window.stadium.stage.scene.getObjectByName('pitch'),
    flags:window.stadium.crowd.group.getObjectByName('crowd-flags'),shell:window.stadium.stage.scene.getObjectByName('envelope'),
  }));
  await page.click(photo); await ready(page); await selected(page,pick);
  assert.deepEqual(await tifoState(),before,'Camera selection changed the active display');
  assert.ok(await page.evaluate(ref=>{
    const seen=new Set();window.stadium.stage.scene.traverseVisible(o=>seen.add(o));
    return Object.values(ref).every(o=>seen.has(o)) && ref.flags.count>0 && !window.stadium.stage.scene.getObjectByName('tifo:gate-4-5-streamers');
  },nativeWorld),'Panorama replaced the actual stadium, people, flags or pitch');
  await page.click('[data-light="night"]');await selected(page,photo);await selected(page,pick);
  await page.click('[data-light="golden"]');await selected(page,photo);
  await nativeWorld.dispose();
  await page.click(north); await exited(page); await selected(page, pick);
  assert.deepEqual(await tifoState(), before, 'Historical tifo was not restored in the native scene');
  for (const selector of [north, home, '[data-mode="gate"]', '[data-light="golden"]']) await selected(page, selector);
  await checkInspector(page);
  assert.ok(await page.evaluate(canvas => {
    const stage=window.stadium.stage;
    return canvas===stage.renderer.domElement && stage.nav.mode==='interior' && stage.look.valid;
  },original),'Returning to the stand must restore its native spectator controls');
  console.log('Native empty/home crowd, lighting, seat modes, historical tifo, camera and inspector passed.');

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.click(photo); await ready(page);
  await page.click('#photo-reset');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Mobile page overflows horizontally');
  await page.click('[data-tifo=""]');await selected(page,photo);await ready(page);
  assert.ok(await page.evaluate(id=>!window.stadium.stage.scene.getObjectByName(`tifo:${id}`),tifo));
  await page.click(pick);await page.waitForSelector('#tifo-info .tifo-title');await selected(page,photo);
  await page.click(north); await exited(page); await selected(page, north);
  await verify(); await page.close();
}

async function directCapture() {
  const { page, verify } = await open('cam=photo&ui=0', full);
  await ready(page);
  await page.waitForFunction(() => ['#loading', '#panel', '#photo-tools', '#photo-overlay', '#inspector'].every(sel =>
    !document.querySelector(sel)?.checkVisibility({ opacityProperty: true })));
  assert.ok(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2) === document.querySelector('#view')),
    'UI-free link is obscured');
  const pixels = await sample(page);
  assert.ok(Math.max(...pixels) - Math.min(...pixels) > 50 && new Set(pixels).size > 32, 'Direct photo view is blank');
  const png = Buffer.from(await page.screenshot({ type: 'png' }));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2048, 932]);
  await verify();
  if (!args.includes('--no-capture')) {
    await mkdir(dirname(output), { recursive: true }); await writeFile(output, png);
    console.log(`Saved clean 2048×932 native frame: ${output}`);
  }
  await page.close();
}

try {
  if (!args.includes('--capture-only')) await interactive();
  await directCapture();
  console.log('Native supporter checks passed.');
} finally {
  await browser.close();
}
