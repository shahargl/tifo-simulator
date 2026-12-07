#!/usr/bin/env node
// Run with the main simulator's `npm run dev` (or preview). Never loads the photo preset or lab.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const help = `node scripts/check-shared-crowd.mjs [--baseline] [--no-capture]
  Default: require visible detailed, instanced historical flag carriers; save shared-crowd-after.png.
  --baseline    On the OLD primitive renderer only, save the matching shared-crowd-before.png.
  --no-capture  Run all checks without writing the PNG. The clean share URL is always printed.
  BASE          Running main simulator (default http://127.0.0.1:5173)
  CHROME        Chrome executable (defaults to Google Chrome on macOS)`;
const args = process.argv.slice(2);
if (args.includes('--help')) { console.log(help); process.exit(0); }
assert.ok(args.every(a => ['--baseline', '--no-capture'].includes(a)), help);
const baseline = args.includes('--baseline');
const id = '2025-26-r01-baim-litrof';
const route = new URL(`/s/bloomfield/tifos/${id}?cam=north&light=day`, process.env.BASE ?? 'http://127.0.0.1:5173');
// Gate 4–5 aisle into actual block 313, centred on rows 21–22, not the staged photo characters.
// The spectator controls restore the eye, sightline and lens; they normalise target distance to 20 m.
const pose = [70.4, 11, -21.6, 74.9, 10.45, -25.9, 40];
const clean = new URL(`${route.href}&pose=${pose.join(',')}&ui=0&t=7`);
const viewport = { width: 1440, height: 900, deviceScaleFactor: 1 };
const out = resolve(import.meta.dirname, '../labs/fan-engine/artifacts/comparison');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const frames = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// Inspect the scene actually submitted by the historical route. Match flag props to body instances
// by world-space seat, not just by counts: otherwise a normal crowd across the pitch could pass.
async function sceneEvidence({ id, pose }) {
  const { stage, store, crowd, cameraBounds } = window.stadium;
  const { camera, renderer, scene } = stage, canvas = renderer.domElement;
  const designResponse = await fetch(`/tifos/${id}/design/seats.json`);
  if (!designResponse.ok) throw Error(`Missing historical seat map: ${designResponse.status}`);
  const { seats: paint, palette } = await designResponse.json();
  const batches = [], masks = {}, bodySlots = new Set(), selected = new Set(), flagSeats = new Set();
  const pos = camera.position.clone(), ndc = pos.clone();
  const key = p => [p.x, p.y, p.z].map(v => v.toFixed(3)).join(',');
  const projection = (v, dy) => {
    ndc.copy(v); ndc.y += dy; ndc.project(camera);
    return Math.abs(ndc.x) < .92 && Math.abs(ndc.y) < .93 && Math.abs(ndc.z) < 1;
  };
  const matches = [], colors = new Set();
  for (const f of crowd.fans()) {
    if (!f.present || f.prop !== 'flag' || f.pose !== 'flag' || f.motion !== 'wave') continue;
    const i = f.seat, block = store.sections[store.section[i]].name;
    pos.fromArray(store.position, i * 3);
    const k = key(pos); flagSeats.add(k);
    const delta = camera.position.clone().sub(pos); delta.y -= f.height / 2;
    const d = delta.length();
    const front = (delta.x * store.facing[i * 2] + delta.z * store.facing[i * 2 + 1]) / d;
    if (block === '313' && d >= 4 && d <= 9 && front > .42 &&
        projection(pos, 0) && projection(pos, f.height + .85)) {
      const seat = `${block}-${store.row[i]}-${store.seat[i]}`, color = paint[seat];
      if (!color || palette[color] !== f.propColor) throw Error(`Wrong historical flag assignment for ${seat}`);
      colors.add(color);
      selected.add(k);
      matches.push({ seat, m: +d.toFixed(2) });
    }
  }
  crowd.group.traverseVisible(mesh => {
    if (!mesh.isInstancedMesh || !mesh.count) return;
    const geo = mesh.geometry, matrix = mesh.matrix.clone(), indices = [];
    const prop = ['crowd-flags', 'crowd-cards', 'crowd-scarves', 'crowd-neck-scarves'].includes(mesh.name);
    let framedFlags = 0, authoredFlags = 0;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix); pos.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
      const k = key(pos);
      if (selected.has(k)) { framedFlags++; indices.push(i); }
      if (flagSeats.has(k)) authoredFlags++;
      if (!prop) bodySlots.add(Math.floor(geo.attributes.aFan.getX(i)));
    }
    const rigged = !!(geo.index && geo.attributes.aRig?.itemSize === 4 && geo.attributes.aWeight?.itemSize === 4 &&
      geo.attributes.uv?.count === geo.attributes.position.count && geo.attributes.aPart.array.includes(13)); // source eyes
    const batch = { name: mesh.name, prop, rigged, count: mesh.count, vertices: geo.attributes.position.count,
      triangles: (geo.index?.count ?? geo.attributes.position.count) / 3, framedFlags, authoredFlags };
    batches.push(batch);
    if (rigged || mesh.name === 'crowd-flags') masks[mesh.name] = indices;
  });
  const direction = camera.position.clone().fromArray(pose, 3).sub(camera.position).normalize();
  const tifoMeshes = [];
  scene.getObjectByName(`tifo:${id}`)?.traverseVisible(o => { if (o.isMesh) tifoMeshes.push(o.name); });
  let slot=0, missingOnScreen=0, onScreen=0;
  for(const f of crowd.fans())if(f.present){
    pos.fromArray(store.position,3*f.seat);
    if([0,f.height*.5,f.height].some(dy=>projection(pos,dy))){
      onScreen++;if(!bodySlots.has(slot))missingOnScreen++;
    }
    slot++;
  }
  return {
    main: canvas === document.querySelector('#view') && canvas === document.elementFromPoint(innerWidth / 2, innerHeight / 2),
    clean: !document.querySelector('#panel') && !canvas.hasAttribute('data-photo-ready') &&
      !document.querySelector('#photo-overlay')?.checkVisibility({ opacityProperty: true }),
    camera: { error: camera.position.distanceTo(pos.fromArray(pose)), aim: direction.dot(camera.getWorldDirection(ndc)),
      fov: camera.fov, solid: cameraBounds.solid(camera.position) },
    tifoMeshes, roster: slot, uniqueBodies: bodySlots.size, onScreen, missingOnScreen,
    authored: flagSeats.size, framed: matches.length, colors: [...colors],
    examples: matches.filter(m => m.m > 5 && m.m < 6).slice(0, 4),
    detailDeclared: crowd.group.children.some(m => m.name.startsWith('crowd-detailed-')), batches, masks,
  };
}

// Read the composited PNG, including possible overlays. Compare with the same (stationary) frame
// after hiding ONLY the framed flag carriers (and separately their flags). Other seats, camera,
// tifo and lighting stay untouched. Restore each instance to its exact recorded translation.
async function pixels(page, png) {
  return page.evaluate(async data => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const cv = document.createElement('canvas'); cv.width = 180; cv.height = 112;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, cv.width, cv.height);
    return Array.from(ctx.getImageData(0, 0, cv.width, cv.height).data).filter((_, i) => i % 4 !== 3);
  }, png.toString('base64'));
}
const delta = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
async function maskedFrame(page, masks, capture) {
  const restore = await page.evaluateHandle(masks => {
    const prev = [], { group } = window.stadium.crowd;
    for (const [name, indices] of Object.entries(masks)) {
      const attr = group.getObjectByName(name).instanceMatrix;
      for (const i of indices) {
        const x = 16 * i + 12;
        prev.push([attr, x, attr.array[x]]);
        attr.array[x] = 100000; attr.addUpdateRange(x, 1);
      }
      attr.needsUpdate = true;
    }
    return () => {
      for (const [attr, x, old] of prev) { attr.array[x] = old; attr.addUpdateRange(x, 1); attr.needsUpdate = true; }
    };
  }, masks);
  try { await frames(page); return await pixels(page, await capture()); }
  finally { await restore.evaluate(fn => fn()); await restore.dispose(); await frames(page); }
}

// Count all passes (the WebGLRenderer normally resets its counters at every sub-render). Report
// RAF intervals for the *moving* real scene. These are local observations, not a universal FPS gate.
async function performanceSample(page) {
  return page.evaluate(async () => {
    const info = window.stadium.stage.renderer.info, auto = info.autoReset;
    window.__resumeCrowdClock();
    const frame = () => new Promise(requestAnimationFrame);
    try {
      info.autoReset = false;
      for (let i = 0; i < 6; i++) await frame();
      const ms = [], calls = [], triangles = [];
      let prev = await frame(); info.reset();
      for (let i = 0; i < 24; i++) {
        const now = await frame();
        ms.push(now - prev); calls.push(info.render.calls); triangles.push(info.render.triangles);
        prev = now; info.reset();
      }
      const q = (a, p) => a.toSorted((x, y) => x - y)[Math.ceil(p * a.length) - 1];
      return { frames: ms.length, medianMs: +q(ms, .5).toFixed(1), p95Ms: +q(ms, .95).toFixed(1),
        medianCalls: q(calls, .5), medianTriangles: q(triangles, .5) };
    } finally { info.autoReset = auto; }
  });
}

try {
  const page = await browser.newPage(), errors = [];
  page.setDefaultTimeout(90_000);
  await page.setViewport(viewport);
  page.on('pageerror', e => errors.push(e.stack??String(e)));
  page.on('console', m => {
    if (m.type() === 'error' || /context lost|shader error|crowd.+fallback|supporter.+unavailable/i.test(m.text())) errors.push(m.text());
    if(m.type()==='error') for(const arg of m.args()) {
      void arg.evaluate(x=>x?.stack).then(stack=>{if(stack)console.error(stack);}).catch(()=>{});
    }
  });
  page.on('requestfailed', r => errors.push(`${r.failure()?.errorText}: ${r.url()}`));
  page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  async function open(url) {
    const res = await page.goto(url.href, { waitUntil: 'domcontentloaded' });
    assert.ok(res?.ok(), `Could not open ${url}`);
    await page.waitForFunction(() => window.__ready || document.querySelector('#loading-text')?.textContent.startsWith('Failed:'));
    assert.ok(await page.evaluate(() => window.__ready), errors.join('\n') || 'Simulator failed to initialise');
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#loading')).opacity) === 0);
  }
  await open(route);
  for (const [k, v] of [['tifo', id], ['cam', 'north'], ['light', 'day']]) await page.waitForSelector(`[data-${k}="${v}"].on`);
  await page.waitForNetworkIdle({ idleTime: 350 });

  // The stadium's t=7 normally starts its animation there and advances with wall time. Hold the
  // document's simulation clock still for the two proofs; no replacement camera, material or cast.
  // Native RAF/wall time keeps ticking, including async asset loads; release before timing frames.
  await page.evaluateOnNewDocument(() => {
    const real = performance.now.bind(performance);
    Object.defineProperty(performance, 'now', { configurable: true, value: () => 0 });
    window.__resumeCrowdClock = () => {
      const start = real();
      Object.defineProperty(performance, 'now', { configurable: true, value: () => real() - start });
    };
  });
  console.log(`Clean replay: ${clean.href}`);
  await open(clean);
  if (!baseline) {
    await page.waitForFunction(() => window.stadium.crowd.group.children.some(o =>
      o.visible && o.count && o.geometry?.attributes.aWeight), { timeout: 45_000 })
      .catch(() => assert.fail(`No native detailed instances loaded on ${clean.href}. ${errors.join('\n')}`));
  }
  const { masks, ...ev } = await page.evaluate(sceneEvidence, { id, pose });
  console.log(JSON.stringify(ev, null, 2));
  assert.ok(ev.main && ev.clean && !ev.camera.solid, 'Expected an unobstructed native stadium canvas, outside solid geometry');
  assert.ok(ev.tifoMeshes.includes('tifo-figure') && ev.tifoMeshes.includes('tifo-banner-baim'), 'Historical sheets missing');
  assert.ok(ev.camera.error < .01 && ev.camera.aim > .9999 && Math.abs(ev.camera.fov - pose[6]) < .01, 'Share URL did not restore the camera');
  assert.ok(ev.framed >= 3, 'Expected multiple front-facing, full-length block 313 flag carriers 4–9 m away');
  assert.deepEqual(ev.colors.sort(), ['red', 'white'], 'Expected both historically assigned flag colours');
  const flags = ev.batches.find(m => m.name === 'crowd-flags');
  assert.ok(flags && flags.framedFlags === ev.framed && flags.authoredFlags === ev.authored, 'Authored flag prop instances missing');
  const bodies = ev.batches.filter(m => !m.prop), detailed = bodies.filter(m => m.rigged);
  const detailedSeats = detailed.reduce((n, m) => n + m.framedFlags, 0);
  assert.equal(bodies.reduce((sum, m) => sum + m.count, 0), ev.uniqueBodies, 'Duplicate body LODs');
  assert.ok(ev.onScreen>0 && ev.missingOnScreen===0, 'Body culling lost a visible seat');
  assert.ok(baseline?ev.uniqueBodies===ev.roster:ev.uniqueBodies<ev.roster,'Unexpected single-lens body culling');
  if (baseline) {
    assert.ok(!ev.detailDeclared && !detailed.length && bodies.find(m => m.name === 'crowd-near')?.vertices === 1249,
      'Refusing to overwrite the primitive baseline with new geometry');
  }
  const capture = async () => Buffer.from(await page.screenshot({ type: 'png' }));
  const proof = await capture(), shown = await pixels(page, proof);
  assert.deepEqual([proof.readUInt32BE(16), proof.readUInt32BE(20)], [viewport.width, viewport.height]);
  assert.ok(new Set(shown).size > 64, 'Blank historical frame');
  const flagChange = delta(shown, await maskedFrame(page, { 'crowd-flags': masks['crowd-flags'] }, capture));
  assert.ok(flagChange > 1, `No visible flag cloth at the framed seats (RGB delta ${flagChange})`);
  let changed = 0, restored = 0;
  if (!baseline) {
    const bodyMasks = Object.fromEntries(detailed.map(m => [m.name, masks[m.name]]));
    changed = delta(shown, await maskedFrame(page, bodyMasks, capture));
    restored = delta(shown, await pixels(page, await capture()));
    console.log(`Mean RGB change: detailed flag holders hidden ${changed.toFixed(2)}; flags hidden ${flagChange.toFixed(2)}; restored ${restored.toFixed(2)}`);
  }
  const perf = await performanceSample(page);
  console.log('Animated full-frame timing/work:', JSON.stringify(perf));
  assert.ok(perf.medianMs > 0 && perf.medianCalls && perf.medianTriangles, 'No native frames measured');
  assert.deepEqual(errors, [], 'Browser/network/GPU errors');
  if (!baseline) {
    console.log(`Detailed visible batches: ${detailed.length}; detailed instances: ${detailed.reduce((n, m) => n + m.count, 0)}; framed flag seats promoted: ${detailedSeats}/${ev.framed}.`);
    assert.ok(detailedSeats >= Math.ceil(ev.framed / 2), 'Most framed, close flag seats still use the primitive LOD');
    assert.ok(changed > 2 && restored < 1, 'Detailed native instances did not measurably contribute to the visible frame');
  }
  if (!args.includes('--no-capture')) {
    const path = resolve(out, `shared-crowd-${baseline ? 'before' : 'after'}.png`);
    await mkdir(out, { recursive: true }); await writeFile(path, proof); console.log(`Saved ${path}`);
  }
} finally { await browser.close(); }
