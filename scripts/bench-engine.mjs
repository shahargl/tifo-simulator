import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launchBrowser, watchErrors, withBuild } from './browser.mjs';
import { compare, percentile } from './compare-engine.mjs';

const archive = process.argv.includes('--archive');
const root = join(process.env.BENCH_OUT || '.engine-check', archive ? 'archive' : '');
const baseline = process.argv[2] === 'baseline';
const dir = join(root, baseline ? 'before' : 'after');
const read = async (folder) => JSON.parse(await readFile(join(folder, 'metrics.json'), 'utf8'));
const before = baseline ? null : await read(join(root, 'before'));
const trials = Number(process.env.TRIALS || (archive ? 1 : 3));
assert(Number.isInteger(trials) && trials >= 1);
await mkdir(root, { recursive: true });
// Don't silently replace a known-good reference with a newly built candidate.
await mkdir(dir, { recursive: !baseline });
const gate = 'bloomfield/tifos/2026-27-gate5-acab-rebuild?cam=video&light=night&t=';
const teddy = 'teddy/tifos/2026-27-teddy-hapoel-away?cam=video&light=night&t=';
const scenarios = archive
  ? [
      ['baim', 'bloomfield/tifos/2025-26-r01-baim-litrof?light=night'],
      ['winged', 'bloomfield/tifos/2025-26-r03-vs-beitar?light=night'],
      ['tfarku', 'bloomfield/tifos/2025-26-tfarku-otam?light=night'],
      ['devil', 'bloomfield/tifos/2026-27-r01-vs-beitar__devil?light=night'],
      ['haifa', 'bloomfield/tifos/2026-27-r09-vs-maccabi-haifa?light=night'],
      ['pennant', 'bloomfield/tifos/2026-27-maccabi-stitched-into-memory__pennant?light=night&tenant=maccabi'],
      ['drummers', 'bloomfield/views/drumline?crowd=hapoel-home'],
    ]
  : [
      ['empty', 'bloomfield/views/aerial?crowd=none'],
      ['matchday', 'bloomfield/views/gate45-base?crowd=hapoel-home'],
      ['frame', gate + '4'],
      ['smoke', gate + '12'],
      ['teddy', teddy + '0'],
      ['mobile', teddy + '5', true],
    ];

async function measure(browser, base, [name, route, mobile], capture) {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  try {
    await page.setCacheEnabled(false);
    await page.setViewport(
      mobile
        ? { width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
        : { width: 1280, height: 720, deviceScaleFactor: 1 },
    );
    await page.evaluateOnNewDocument(() => {
      let ready = false;
      Object.defineProperty(window, '__ready', {
        get: () => ready,
        set(v) {
          ready = v;
          window.boot = performance.now();
        },
      });
    });
    await page.goto(`${base}s/${route}&ui=0&quality=auto`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => window.__ready && !document.querySelector('#loading')?.checkVisibility({ opacityProperty: true }),
      { timeout: 90000 },
    );
    await page.waitForNetworkIdle({ idleTime: 300 });
    const sample = await page.evaluate(async () => {
      const { stage, crowd, store } = window.stadium;
      const { renderer, camera, controls } = stage;
      const gl = renderer.getContext(),
        debug = gl.getExtension('WEBGL_debug_renderer_info');
      const info = renderer.info;
      const next = () => new Promise(requestAnimationFrame);
      info.autoReset = false;
      let last = await next();
      const times = [],
        triangles = [],
        calls = [];
      for (let i = 0; i < 60; i++) {
        info.reset();
        const now = await next();
        if (info.render.calls) {
          times.push(now - last);
          triangles.push(info.render.triangles);
          calls.push(info.render.calls);
        }
        last = now;
      }
      info.autoReset = true;
      const roster = crowd.fans().filter((f) => f.present);
      return {
        boot: window.boot,
        times,
        triangles,
        calls,
        gpu: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
        bytes: performance.getEntriesByType('resource').reduce((n, e) => n + e.encodedBodySize, 0),
        scene: {
          seats: store.count,
          supporters: roster.length,
          flags: roster.filter((f) => f.prop === 'flag').length,
          eye: [...camera.position.toArray(), ...controls.target.toArray(), camera.fov].map((x) => +x.toFixed(3)),
        },
      };
    });
    if (capture) {
      // Pin only the crowd clock for the visual sample, never while timing the engine.
      await page.evaluate(async () => {
        const { crowd } = window.stadium,
          update = crowd.update.bind(crowd);
        crowd.update = (_, ...args) => update(4, ...args);
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      await page.screenshot({ path: join(dir, `${name}.png`) });
    }
    assert.deepEqual(errors, []);
    if (name !== 'empty') {
      assert(sample.scene.supporters > 0, `${name}: missing crowd`);
      assert.equal(sample.times.length, 60, `${name}: animation stopped`);
    }
    return sample;
  } finally {
    await page.close();
  }
}

await withBuild(process.env.BENCH_DIR || 'dist', async (base) => {
  const browser = await launchBrowser();
  const result = { version: await browser.version(), trials, scenes: {} };
  try {
    for (const scenario of scenarios) {
      const [name, route] = scenario,
        samples = [];
      for (let i = 0; i < trials; i++) samples.push(await measure(browser, base, scenario, i === 0));
      const { scene, gpu } = samples[0];
      for (const sample of samples) assert.deepEqual(sample.scene, scene);
      const median = (key) =>
        percentile(
          samples.flatMap((s) => s[key]),
          0.5,
        );
      const metrics = {
        boot: median('boot'),
        bytes: median('bytes'),
        renders: percentile(
          samples.map((s) => s.times.length),
          0.5,
        ),
        p50: median('times'),
        p95: percentile(
          samples.flatMap((s) => s.times),
          0.95,
        ),
        triangles: median('triangles'),
        calls: median('calls'),
      };
      result.scenes[name] = { route, scene, gpu, metrics, samples };
      console.log(name, metrics, scene.supporters, 'supporters');
    }
    await writeFile(join(dir, 'metrics.json'), JSON.stringify(result, null, 2));
    if (before) await compare(root, before, result);
  } finally {
    await browser.close();
  }
});
