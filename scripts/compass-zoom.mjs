// Capture the dial for PR review, or check its interaction in a browser.
// BASE=http://127.0.0.1:5173 CHROME=/usr/bin/google-chrome node scripts/compass-zoom.mjs shot before.png
import puppeteer from 'puppeteer-core';

const [mode, file] = process.argv.slice(2);
if (mode !== 'shot' && mode !== 'check') throw new Error('Expected shot <file> or check');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await page.goto(`${process.env.BASE ?? 'http://127.0.0.1:5173'}/?cam=north&crowd=none`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true && !document.querySelector('#view-dial').hidden, { timeout: 180000 });
  if (mode === 'shot') {
    await page.click('.vd-in');
    await page.click('.vd-in');
    await page.click('.vd-in');
    await page.waitForFunction(() => document.querySelector('.vd-level').textContent === '195%');
    await (await page.$('#view-dial')).screenshot({ path: file });
  } else {
    await page.click('.vd-in');
    await page.waitForFunction(() => document.querySelector('.vd-level').textContent === '125%');
    const accessible = await page.$eval('.vd-level', (el) => el.getAttribute('aria-label'));
    if (accessible !== 'Zoom 125%. Reset to 100%') throw new Error(`Zoom readout: ${accessible}`);
    await page.click('.vd-level');
    await page.waitForFunction(() => document.querySelector('.vd-level').textContent === '100%');
    const ratio = await page.evaluate(() => {
      const { stage } = window.stadium;
      const before = stage.look.tan;
      const original = [window.setTimeout, window.setInterval];
      let start, repeat;
      window.setTimeout = (fn) => { start = fn; return 1; };
      window.setInterval = (fn) => { repeat = fn; return 2; };
      try {
        const button = document.querySelector('.vd-in');
        button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
        start();
        repeat();
        repeat();
        repeat();
        button.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true }));
      } finally {
        [window.setTimeout, window.setInterval] = original;
      }
      return before / stage.look.tan;
    });
    const expected = 1.25 * 1.05 ** 3;
    if (Math.abs(ratio - expected) > 0.01) throw new Error(`Held zoom factor ${ratio}, expected ${expected}`);
  }
} finally {
  await browser.close();
}
