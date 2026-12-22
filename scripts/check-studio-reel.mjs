import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { launchBrowser, watchErrors, withBuild } from './browser.mjs';

await withBuild(process.argv[2] ?? 'dist', async (base) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(base + 'studio?tenant=hapoel&preset=derby-night');
    const size = () => page.$eval('.st-canvas', (el) => [el.width, el.height]);
    const click = async (selector) => {
      await page.waitForSelector(selector, { visible: true, timeout: 90000 });
      await page.click(selector);
    };
    await click('.st-header .st-btn-primary:enabled');
    const original = await size();
    await click('.st-reel-entry:enabled');
    await page.type('.st-reel-label input', 'Fast, start with flags, finish with flares');
    const list = await page.$$eval('.st-reel-list li', (nodes) => nodes.map((n) => n.textContent));
    console.log(list);
    await page.waitForSelector('.st-modal-btns .st-btn-primary:enabled');
    if (process.argv[4]) await page.screenshot({ path: process.argv[4] });
    assert.equal(list.length, 7);
    await click('.reel-play');
    await page.waitForSelector('.st-reel-list li:nth-child(2) button[aria-pressed=true]');
    await click('.reel-play');
    await page.waitForSelector('.reel-tools:enabled');
    assert.deepEqual(await size(), original);
    await click('.st-modal-btns .st-btn-primary:enabled');
    await page.waitForSelector('.st-reel-progress[value]:not([value="0"]), .st-modal-err');
    await click('.st-reel-heading button');
    await page.waitForSelector('.st-reel-label');
    assert.deepEqual(await size(), original);
    await click('.st-modal-btns .st-btn-primary:enabled');
    await page.waitForFunction(
      () => document.querySelector('.st-modal-err') || document.querySelector('.st-modal video')?.readyState >= 2,
      { timeout: 180000 },
    );
    assert.equal(await page.$eval('.st-modal', (el) => el.querySelector('.st-modal-err')?.textContent), undefined);
    const info = await page.$eval('.st-modal video', (v) => [v.videoWidth, v.videoHeight, v.duration]);
    console.log(info);
    assert.deepEqual(info.slice(0, 2), [1080, 1920]);
    assert.ok(Math.abs(info[2] - 7) < 0.1);
    assert.deepEqual(await size(), original);
    if (process.argv[3]) {
      const data = await page.$eval('.st-modal a[download]', async (a) => {
        const blob = await (await fetch(a.href)).blob();
        const reader = new FileReader();
        const encoded = new Promise((resolve) => {
          reader.onload = () => resolve(reader.result);
        });
        reader.readAsDataURL(blob);
        return await encoded;
      });
      await writeFile(process.argv[3], Buffer.from(data.split(',')[1], 'base64'));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
