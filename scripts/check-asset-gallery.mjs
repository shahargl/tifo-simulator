// Verify native gallery integration on a running simulator; optionally capture the comparison.
// BASE=http://127.0.0.1:5173 node scripts/check-asset-gallery.mjs [output.png]
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const base = process.env.BASE ?? 'http://127.0.0.1:5173';
const id = 'uh-against-the-scum-red';
const deep = new URL('/s/bloomfield/tifos/gate-4-5-streamers?light=night', base);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({width: 1280, height: 900});
  const errors = [], req = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => req.push(new URL(r.url()).pathname));
  const ready = () => page.waitForFunction(() => window.__ready === true, {timeout: 120000});
  const loaded = () => page.waitForFunction(() =>
    document.querySelector('#asset-library').open &&
    document.querySelectorAll('#asset-comparison img').length === 2 &&
    Array.from(document.querySelectorAll('#asset-comparison img')).every(i => i.naturalWidth));
  await page.goto(deep.href);
  await ready();
  assert.ok(!req.includes('/asset-library/catalog.json'), 'Normal simulator should not load assets eagerly');
  await page.click('#open-assets');
  await loaded();
  await page.click(`[data-asset="${id}"]`);
  await loaded();
  assert.equal(new URL(page.url()).searchParams.get('asset'), id);
  assert.equal(new URL(page.url()).pathname, deep.pathname);
  assert.equal(new URL(page.url()).searchParams.get('light'), 'night');
  assert.match(await page.$eval('#asset-size', el => el.textContent), /116 × 74/);
  await page.select('#asset-zoom', '1');
  assert.deepEqual(await page.$$eval('#asset-comparison img', els => els.map(el => el.getBoundingClientRect().width)), [217, 116]);
  await page.click('#asset-texture summary');
  await page.waitForFunction(() => document.querySelector('#asset-template img')?.naturalWidth === 512);
  await page.click('#asset-texture summary');
  await page.select('#asset-zoom', '0');
  const shared = page.url();
  if (process.argv[2]) await (await page.$('#asset-library')).screenshot({path: process.argv[2]});
  await page.select('#asset-kind', 'hat');
  if (!await page.$('#asset-list button')) assert.match(await page.$eval('#asset-status', el => el.textContent), /No assets/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#asset-library').open && !new URL(location.href).searchParams.has('asset'));
  assert.equal(new URL(page.url()).pathname, deep.pathname);
  await page.setViewport({width: 390, height: 844});
  await page.goto(shared);
  await loaded();
  await ready();
  assert.ok(await page.$eval('#asset-library', el => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(errors, []);
  console.log('Passed: native deep link, lazy loading, source/artwork/template, native zoom, filters, close and mobile reopen.');
} finally {
  await browser.close();
}
