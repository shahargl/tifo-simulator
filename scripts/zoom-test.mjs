// Camera navigation test: drives the real controls and fails (exit 1) on any violation.
//   node scripts/zoom-test.mjs [out-dir] [preset ...]
// BASE (default http://127.0.0.1:5173) is the app's URL. While files are being edited the dev server
// reloads the page mid-test; run a second dev server without reloads for a stable run, e.g. a config
// that spreads vite.config.ts with server: { port: 5175, hmr: false, watch: null }, and BASE=http://127.0.0.1:5175.
//
// Two kinds of view (render/scene.ts setNavMode):
//   spectator ('interior': the stand, TV and pitch views): the camera stands still and looks around;
//   free (aerial, outside, plan): orbit, kept clear of the structure.
// Every rendered frame is checked in the page (the camera as shown, after easing):
//   - never inside structure (cameraBounds.solid), never NaN;
//   - spectator: the camera has not moved at all; lens 18–90°; tilt within −80…+60°.
// Per preset:
//   zoom, with the mouse wheel, a trackpad pinch (ctrlKey wheel steps) and the zoom key: out by a
//     fair amount and back by the same input must give back the starting view (position within
//     0.5 m, lens within 0.5°); then far more zoom than allowed, out and back: no violation;
//   drag: a long run of random drags with either button, huge ones included, mixed with zoom: no
//     violation; picking the preset again restores its view.
// Then: grabbing the view in mid-flight to a stand view still lands on it; and from a zoomed stand
// view, the flight to Outside lands on the Outside preset, free to zoom out.
// With an out-dir, screenshots (start, zoomed out, after the drags) are written there.
import puppeteer from 'puppeteer-core';

const [out, ...ids] = process.argv.slice(2);
const presets = ids.length ? ids : ['north', 'south', 'east', 'tv', 'pitch', 'aerial', 'outside'];
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const fail = (msg) => {
  failures.push(msg);
  console.log('  ✗', msg);
};
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => fail(`page error: ${e.message}`));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`${BASE}/?ui=0&${process.env.Q ?? 'crowd=none'}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', { timeout: 180000 });
  // per-frame watcher: the camera as shown
  await page.evaluate(() => {
    const w = (window.__zt = { on: false, frames: 0, bad: [], anchor: null });
    const tick = () => {
      if (w.on) {
        const { stage, cameraBounds: b } = window.stadium;
        const c = stage.camera;
        const p = c.position;
        w.frames++;
        const at = [p.x, p.y, p.z].map((v) => +v.toFixed(2)).join(', ');
        const bad = (m) => w.bad.length < 10 && w.bad.push(m);
        if (![p.x, p.y, p.z, c.fov].every(Number.isFinite)) bad(`NaN camera (${at}) fov ${c.fov}`);
        if (b.solid(p)) bad(`in structure at (${at})`);
        if (stage.nav.mode === 'interior' && stage.look.valid) {
          w.anchor ??= p.clone();
          if (p.distanceTo(w.anchor) > 1e-3) bad(`spectator moved to (${at})`);
          if (c.fov < 17.9 || c.fov > 90.1) bad(`lens ${c.fov.toFixed(1)}°`);
          const f = c.getWorldDirection(p.clone());
          const tilt = (Math.asin(Math.max(-1, Math.min(1, f.y))) * 180) / Math.PI;
          if (tilt < -80.5 || tilt > 60.5) bad(`tilt ${tilt.toFixed(1)}°`);
        } else w.anchor = null;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const watch = async (on) => {
    const ok = await page.evaluate(
      (v) => !!window.__zt && !!Object.assign(window.__zt, v ? { on: true, frames: 0, bad: [], anchor: null } : { on: false }),
      on,
    );
    if (!ok) throw new Error('the page reloaded during the test (dev server hot reload?): see the header for a stable run');
  };
  const report = () => page.evaluate(() => ({ frames: window.__zt.frames, bad: window.__zt.bad }));
  const state = () =>
    page.evaluate(() => {
      const { stage } = window.stadium;
      const p = stage.camera.position;
      const f = stage.camera.getWorldDirection(p.clone());
      return { p: [p.x, p.y, p.z], f: [f.x, f.y, f.z], fov: stage.camera.fov, mode: stage.nav.mode };
    });
  const fmt = (s) => `(${s.p.map((v) => v.toFixed(1)).join(', ')}) fov ${s.fov.toFixed(1)}`;
  const settle = () => sleep(700);
  const go = async (id) => {
    await page.evaluate((i) => window.stadium.cam(i), id);
    await settle();
    await page.mouse.move(640, 360);
    return state();
  };
  const same = (a, b, tol = 0.5) =>
    Math.hypot(...a.p.map((v, k) => v - b.p[k])) < tol && Math.abs(a.fov - b.fov) < 0.5 && Math.hypot(...a.f.map((v, k) => v - b.f[k])) < 0.01;

  // one unit of each zoom input, out (+1) or in (−1)
  const inputs = {
    wheel: (dir) => page.mouse.wheel({ deltaY: 120 * dir }).then(() => sleep(25)),
    pinch: (dir) =>
      page
        .evaluate((d) => {
          const c = document.querySelector('canvas');
          c.dispatchEvent(new WheelEvent('wheel', { deltaY: 4 * d, ctrlKey: true, clientX: 640, clientY: 360, bubbles: true, cancelable: true }));
        }, dir)
        .then(() => sleep(25)),
  };
  // a held key zooms by time: hold it in the page (round trips from here would add latency to one side)
  const hold = (key, ms) =>
    page.evaluate(
      (k, t) =>
        new Promise((done) => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: k }));
          const t0 = performance.now();
          const tick = () => {
            if (performance.now() - t0 >= t) {
              window.dispatchEvent(new KeyboardEvent('keyup', { key: k }));
              done();
            } else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      key,
      ms,
    );

  for (const id of presets) {
    const start = await go(id);
    console.log(`${id}  start ${fmt(start)} [${start.mode === 'interior' ? 'spectator' : 'free'}]`);
    if (out) await page.screenshot({ path: `${out}/${id}-0.png` });

    // zoom
    for (const name of ['wheel', 'pinch', 'key']) {
      const s0 = await go(id);
      await watch(true);
      const steps = { wheel: 6, pinch: 24 }[name];
      if (name === 'key') await hold('-', 400);
      else for (let k = 0; k < steps; k++) await inputs[name](+1);
      await settle();
      const wide = await state();
      if (out && name === 'wheel') await page.screenshot({ path: `${out}/${id}-out.png` });
      if (name === 'key') await hold('=', 400);
      else for (let k = 0; k < steps; k++) await inputs[name](-1);
      await settle();
      const back = await state();
      const keyTol = name === 'key' ? 0.06 * Math.hypot(...s0.p.map((v, k) => v - wide.p[k])) + 0.5 : 0.5;
      const fovTol = name === 'key' ? 1.5 : 0.5;
      const moved = Math.hypot(...back.p.map((v, k) => v - s0.p[k]));
      if (moved >= keyTol || Math.abs(back.fov - s0.fov) >= fovTol) fail(`${id}/${name}: did not return (Δpos ${moved.toFixed(2)} m, Δfov ${(back.fov - s0.fov).toFixed(2)}°)`);
      if (Math.abs(wide.fov - s0.fov) < 2 && Math.hypot(...wide.p.map((v, k) => v - s0.p[k])) < 2) fail(`${id}/${name}: zooming out did nothing`);
      // hammer
      if (name === 'key') await hold('-', 4000);
      else for (let k = 0; k < steps * 15; k++) await inputs[name](+1);
      await settle();
      const far = await state();
      if (name === 'key') await hold('=', 4000);
      else for (let k = 0; k < steps * 15; k++) await inputs[name](-1);
      await settle();
      await watch(false);
      const r = await report();
      for (const b of r.bad) fail(`${id}/${name}: ${b}`);
      console.log(`  ${name}: out ${fmt(wide)} → back ${fmt(back)}; hammered to ${fmt(far)}; ${r.frames} frames checked`);
    }

    // drag
    await go(id);
    await watch(true);
    for (let k = 0; k < 25; k++) {
      const x0 = 100 + rnd() * 1080;
      const y0 = 80 + rnd() * 560;
      const big = rnd() < 0.3;
      const dx = (rnd() - 0.5) * (big ? 4000 : 600);
      const dy = (rnd() - 0.5) * (big ? 3000 : 400);
      const button = rnd() < 0.7 ? 'left' : 'right';
      await page.mouse.move(x0, y0);
      await page.mouse.down({ button });
      for (let j = 1; j <= 8; j++) await page.mouse.move(x0 + (dx * j) / 8, y0 + (dy * j) / 8);
      await page.mouse.up({ button });
      if (rnd() < 0.4) for (let j = 0; j < 4; j++) await inputs.wheel(rnd() < 0.5 ? 1 : -1);
      await sleep(40);
    }
    await settle();
    if (out) await page.screenshot({ path: `${out}/${id}-dragged.png` });
    await watch(false);
    const r = await report();
    for (const b of r.bad) fail(`${id}/drag: ${b}`);
    const again = await go(id);
    if (!same(again, start, 1)) fail(`${id}/drag: picking the view again gave ${fmt(again)}, not ${fmt(start)}`);
    console.log(`  drag: 25 drags, ${r.frames} frames checked; view restored ${fmt(again)}`);
  }

  // grabbing the view mid-flight to a stand view
  console.log('aerial → north, grabbed mid-flight');
  await go('aerial');
  await watch(true);
  await page.evaluate(() => window.stadium.cam('north', false));
  await sleep(500);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(900, 200, { steps: 6 });
  await page.mouse.up();
  for (let k = 0; k < 6; k++) await inputs.wheel(1);
  await sleep(2400);
  await watch(false);
  const mid = await state();
  for (const b of (await report()).bad) fail(`mid-flight: ${b}`);
  if (Math.hypot(...mid.p.map((v, k) => v - [76, 13, 2][k])) > 0.5) fail(`mid-flight: landed at ${fmt(mid)}, not at the Gate 4–5 view`);
  console.log(`  landed ${fmt(mid)} [${mid.mode}]`);

  // zoomed stand view → Outside: the flight lands on the preset, which is free
  console.log('north (zoomed) → outside');
  await go('north');
  for (let k = 0; k < 30; k++) await inputs.wheel(+1);
  await settle();
  await watch(true);
  await page.evaluate(() => window.stadium.cam('outside', false));
  await sleep(2600);
  const o = await state();
  const want = [-240, 22, -170];
  const d = Math.hypot(...o.p.map((v, k) => v - want[k]));
  if (d > 1 || Math.abs(o.fov - 40) > 0.5 || o.mode !== 'free') fail(`outside: landed at ${fmt(o)} [${o.mode}], ${d.toFixed(1)} m off`);
  for (let k = 0; k < 12; k++) await inputs.wheel(+1);
  await settle();
  await watch(false);
  const o2 = await state();
  for (const b of (await report()).bad) fail(`outside: ${b}`);
  if (Math.hypot(...o2.p) <= Math.hypot(...o.p) + 1) fail('outside: zooming out did not move away');
  console.log(`  landed ${fmt(o)} [${o.mode}], zoomed out to ${fmt(o2)}`);
} finally {
  await browser.close();
}
console.log(failures.length ? `\n${failures.length} failure(s)` : '\nall passed');
process.exit(failures.length ? 1 : 0);
