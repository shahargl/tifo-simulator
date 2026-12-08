// Standalone editor regression: node --test src/builder/paint-ui.test.mjs
// Set CHROME to use a different local Chromium installation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';

test('native editor: pointer/keyboard/touch, sparse 3D deltas, reload, cues, print and storage refusal', async () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const cacheDir = await mkdtemp(join(tmpdir(), 'bloomfield-paint-'));
  const server = await createServer({ root, configFile: false, cacheDir, logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 }, optimizeDeps: { noDiscovery: true },
    plugins: [{ name: 'paint-fixture', configureServer(s) {
      s.middlewares.use('/paint-fixture', (_, res) => {
        res.setHeader('content-type', 'text/html');
        res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/src/style.css"><link rel="stylesheet" href="/src/mobile.css"><body><div id="rotate"></div><canvas id="view"></canvas></body>');
      });
    } }] });
  let browser;
  try {
    await server.listen();
    browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewport({ width: 1180, height: 900 });
    const mount = async () => {
      await page.goto(`${server.resolvedUrls.local[0]}paint-fixture`);
      await page.evaluate(async () => {
        const [{ mountPaint }, { buildSeatStore }, { DRAFT_KEY }] = await Promise.all([
          import('/src/builder/paint.ts'), import('/src/geometry/seatplan.ts'), import('/src/builder/paint-model.ts')]);
        const json = async path => (await fetch(`/stadiums/bloomfield/${path}`)).json();
        const store = buildSeatStore(await json('stadium.json'), await json('derived/seatplan.json'));
        const paints = [], cameras = [];
        window.f = { paints, cameras, store, DRAFT_KEY, api: mountPaint({ store, repaint: p => paints.push([...p]),
          close: () => window.f.api.dispose(), preview: far => cameras.push(far) }) };
      });
    };
    const tapAction = a => page.click(`#paint-editor [data-action="${a}"]:not([hidden] *)`);
    const last = () => page.evaluate(() => window.f.paints.at(-1));
    const count = () => page.evaluate(() => window.f.paints.length);
    await mount();
    assert.equal(await count(), 0, 'blank open must not send a stadium-wide reset');
    assert.equal(await page.$$eval('#paint-map [data-seat-index]', a => a.length), 666);
    await page.click('.pe-ticket-picker summary');
    await page.select('#paint-row', '12');
    assert.ok(await page.$eval('#paint-ticket', el => el.options.length && [...el.options].every(opt => window.f.store.row[Number(opt.value)] === '12')));
    await page.click('.pe-ticket-picker summary');
    const indices = await page.$$eval('#paint-map [data-seat-index]', a => a.slice(0, 5).map(g => Number(g.dataset.seatIndex)));
    const at = async i => page.$eval(`#paint-map [data-seat-index="${i}"] rect`, r => {
      const b = r.getBoundingClientRect(); return { x: b.left+b.width/2, y: b.top+b.height/2 };
    });
    const start = await at(indices[0]), end = await at(indices[4]);
    await page.mouse.move(start.x, start.y); await page.mouse.down(); await page.mouse.move(end.x, end.y, { steps: 2 }); await page.mouse.up();
    const touched = await page.evaluate(() => window.f.paints.flat().map(p => p[0]));
    assert.deepEqual(touched, indices, 'interpolated drag touches real intervening tickets once');
    await tapAction('undo');
    assert.deepEqual(await last(), indices.map(i => [i, null]), 'one drag, one undo');
    await tapAction('redo');
    const n = await count();
    await page.evaluate(i => window.f.api.selectSeat(i), indices[0]);
    assert.equal(await count(), n, 'no repaint when tapping a matching ticket');
    await page.click('[data-material="flag"]'); await page.click('[data-color="#f5f2eb"]');
    await page.click('[data-scope="row"]'); await page.$eval('#paint-map', e => e.focus()); await page.keyboard.press('Enter');
    const row = await last();
    assert.ok(row.length > 10 && row.every(([, m]) => m.kind === 'flag' && m.color === '#f5f2eb'));
    await page.click('[data-scope="block"]'); await page.click('[data-material="erase"]');
    await page.evaluate(i => window.f.api.selectSeat(i), indices[1]);
    assert.equal((await last()).length, row.length, 'block erase only sends occupied seats');
    await tapAction('undo'); await page.click('[data-scope="brush"]'); await page.click('[data-material="card"]');
    await tapAction('opposite'); assert.deepEqual(await page.evaluate(() => window.f.cameras), [true]);
    await tapAction('switch-camera'); assert.deepEqual(await page.evaluate(() => window.f.cameras), [true, false]);
    const other = await page.evaluate(() => window.f.store.section.findIndex(si => window.f.store.sections[si].name === '217'));
    await page.evaluate(i => window.f.api.selectSeat(i), other);
    assert.deepEqual(await last(), [[other, { kind: 'card', color: '#f5f2eb' }]]);
    await tapAction('map'); assert.match(await page.$eval('#paint-location', e => e.textContent), /Block 217/);
    await tapAction('sheet');
    assert.match(await page.$eval('#paint-sheet-content', e => e.textContent), /גוש 217/);
    assert.equal(await page.$eval('#paint-print', e => e.dir), 'rtl');
    await page.select('#paint-language', 'en');
    assert.match(await page.$eval('#paint-sheet-content', e => e.textContent), /Materials to distribute/);
    assert.equal(await page.$eval('#paint-print', e => e.dir), 'ltr');
    await page.click('.pe-cues summary');
    await page.$eval('[data-cue="card"]', e => { e.value = 'Lift on the second chorus.'; e.dispatchEvent(new Event('change', { bubbles: true })); });
    assert.match(await page.$eval('[data-sheet-block="217"]', e => e.textContent), /Lift on the second chorus/);
    assert.equal(await page.$$eval('#paint-sheet-content [data-sheet-block]', a => a.length), 2);
    await page.pdf({ format: 'A4' });
    assert.equal(await page.$$eval('#paint-print [data-sheet-block]', a => a.length), 2);
    await page.emulateMediaType('print');
    assert.ok(await page.$eval('#paint-print', e => getComputedStyle(e).display !== 'none'));
    assert.ok(await page.$eval('#view', e => getComputedStyle(e).display === 'none'));
    await page.emulateMediaType('screen');
    await tapAction('close');
    assert.equal((await last()).length, row.length+1);
    assert.ok((await last()).every(([, m]) => m === null)); assert.equal(await page.$('#paint-editor'), null);

    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await mount();
    assert.equal(await count(), 1);
    assert.equal((await last()).length, row.length+1, 'one complete restore, no unrelated tickets');
    assert.equal(await page.$eval('#rotate', el => getComputedStyle(el).display), 'none');
    assert.ok(await page.$eval('#paint-editor', el => el.scrollWidth <= el.clientWidth));
    const t = await at(indices[0]);
    await page.touchscreen.tap(t.x, t.y);
    assert.deepEqual(await last(), [[indices[0], { kind: 'card', color: '#e23b49' }]]);
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }; });
    await page.evaluate(i => window.f.api.selectSeat(i), indices[1]);
    assert.equal(await page.$eval('#paint-save', e => e.textContent), 'Not saved');
    assert.match(await page.$eval('#paint-status', e => e.textContent), /could not save/);
    await page.evaluate(() => window.f.api.selectSeat(-1));
    assert.match(await page.$eval('#paint-status', e => e.textContent), /not part of this design/);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); }
});
