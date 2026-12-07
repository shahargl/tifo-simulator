// Render views of the stadium headlessly for visual verification.
// Usage: node scripts/screenshot.mjs <outDir> [cam:light[:mode] ...]
//   e.g. node scripts/screenshot.mjs shots aerial:day tv:night north:day:fans
// Needs `npm run dev` running (default http://127.0.0.1:5173; override with BASE=...).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const [outDir = 'shots', ...views] = process.argv.slice(2);
const list = views.length ? views : ['aerial:day', 'tv:day', 'north:day', 'east:day', 'outside:day', 'aerial:night'];
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173';
const W = Number(process.env.W ?? 1600);
const H = Number(process.env.H ?? 900);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(outDir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal', `--window-size=${W},${H}`],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log(`[page ${m.type()}]`, m.text().slice(0, 400)));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  for (const v of list) {
    const [cam, light = 'day', mode = 'real'] = v.split(':');
    const url = `${BASE}/?cam=${cam}&light=${light}&mode=${mode}&ui=0`;
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction('window.__ready === true', { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 600));
    const file = path.join(outDir, `${cam}-${light}${mode === 'real' ? '' : '-' + mode}.png`);
    await page.screenshot({ path: file });
    console.log(`${file}  ${Date.now() - t0} ms`);
  }
} finally {
  await browser.close();
}
