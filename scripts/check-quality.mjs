import assert from 'node:assert/strict';
import { launchBrowser, watchErrors } from './browser.mjs';

const browser = await launchBrowser();
try {
  const page = await browser.newPage(),
    errors = watchErrors(page);
  const origin = process.env.BASE || 'http://127.0.0.1:5173';
  await page.setViewport({ width: 1152, height: 720 });
  const ready = () =>
    page.waitForFunction(
      () => window.__ready && !document.querySelector('#loading')?.checkVisibility({ opacityProperty: true }),
    );
  await page.goto(`${origin}/s/bloomfield/views/aerial?crowd=none`);
  await ready();
  const counter = () => page.evaluate(() => window.stadium.stage.renderer.info.render.frame);
  const waitFrames = (n) =>
    page.evaluate(async (n) => {
      while (n--) await new Promise(requestAnimationFrame);
    }, n);
  await page.waitForNetworkIdle();
  const settled = await counter();
  await waitFrames(15);
  assert.equal(await counter(), settled, 'empty scene continued to draw');
  await page.click('[data-light="golden"]');
  await waitFrames(2);
  assert((await counter()) > settled, 'light change did not wake the renderer');
  const replay = '/s/teddy/tifos/2026-27-teddy-hapoel-away';
  await page.goto(`${origin}${replay}__flags?light=night`);
  await ready();
  for (const quality of ['performance', 'high', 'ultra', 'auto']) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      page.click(`[data-quality="${quality}"]`),
    ]);
    await ready();
    assert.equal(await page.evaluate(() => window.stadium.stage.quality), quality);
    assert.equal(await page.$eval('#quality .on', (b) => b.dataset.quality), quality);
    assert.equal(await page.$eval('.show-part.on', (b) => b.dataset.part), '1');
    assert.equal(await page.$eval('#light .on', (b) => b.dataset.light), 'night');
    const url = new URL(page.url());
    assert.equal(url.pathname, replay);
    assert.equal(url.searchParams.get('quality'), quality);
    assert.equal(Number(url.searchParams.get('t')), 4.4);
    const start = await counter();
    await waitFrames(8);
    assert((await counter()) > start, 'paused crowd stopped cheering');
  }
  assert.deepEqual(errors, []);
  console.log('Verified static idle/wake, four graphics levels, cheering and legacy Teddy chapter links.');
} finally {
  await browser.close();
}
