// Render the stadium from a solved video camera and blend it over the real frame.
// Usage: node scripts/render-pose.mjs <poses/frame.json> <frame.jpg> <out-prefix> [light=night] [mode=real]
// Writes <out-prefix>-render.png (the model alone) and <out-prefix>-overlay.png (50/50 over the frame).
// Needs `npm run dev`. TIFO=<id> loads a tifo (phases: <dir>__<phase>) and T=<seconds> sets the show
// clock, so a display can be judged against the real frame; also writes <out-prefix>-compare.png
// (render above frame).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const [poseFile, frame, out, light = 'night', mode = 'real'] = process.argv.slice(2);
const pose = JSON.parse(fs.readFileSync(poseFile, 'utf8'));
if (!pose.solution) throw new Error('pose has no solution — run tools/tifo/solve_camera.py first');
const [W, H] = pose.size;
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  const tifo = process.env.TIFO, T = process.env.T;
  const path = tifo ? `/s/bloomfield/tifos/${tifo}` : '/';
  await page.goto(`${BASE}${path}?ui=0&light=${light}&mode=${mode}${T ? `&t=${T}` : ''}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', { timeout: 120000 });
  if (tifo) await new Promise((r) => setTimeout(r, 6000)); // banner textures, effects
  await page.evaluate((s) => window.stadium.setPose(s), pose.solution);
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: `${out}-render.png` });
} finally {
  await browser.close();
}
const py = new URL('../tools/.venv/bin/python', import.meta.url).pathname;
execFileSync(py, ['-c', `
import cv2, sys
a = cv2.imread(sys.argv[1]); b = cv2.imread(sys.argv[2])
b = cv2.resize(b, (a.shape[1], a.shape[0]))
cv2.imwrite(sys.argv[3], cv2.addWeighted(a, 0.5, b, 0.5, 0))
cv2.imwrite(sys.argv[4], cv2.vconcat([a, b]))
`, frame, `${out}-render.png`, `${out}-overlay.png`, `${out}-compare.png`]);
console.log(`${out}-overlay.png`);
