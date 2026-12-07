// Render a list of camera views of the running app (npm run dev) to PNGs.
//   node scripts/shots.mjs <query> <out-prefix> <views.json> [width=1600] [height=900]
// views.json: [{ "name": "close", "pos": [x,y,z], "target": [x,y,z], "fov": 40 } |
//              { "name": "video", "pose": "tifos/<id>/analysis/<stem>/poses/<frame>.json" }, …]
// Pose views use that frame's size and solved camera, so the shot lines up with the frame.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const [query = '', out, viewsFile, W = '1600', H = '900'] = process.argv.slice(2);
const views = JSON.parse(fs.readFileSync(viewsFile, 'utf8'));
const BASE = process.env.BASE ?? 'http://127.0.0.1:5173';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('[console]', m.text()));
  await page.setViewport({ width: +W, height: +H, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/?ui=0&${query}`, { waitUntil: 'load' });
  await page.waitForFunction('window.__ready === true', { timeout: 180000 });
  for (const v of views) {
    let sol;
    if (v.pose) {
      const pose = JSON.parse(fs.readFileSync(v.pose, 'utf8'));
      await page.setViewport({ width: pose.size[0], height: pose.size[1], deviceScaleFactor: 1 });
      sol = pose.solution;
    } else {
      await page.setViewport({ width: +W, height: +H, deviceScaleFactor: 1 });
      const f = v.target.map((t, k) => t - v.pos[k]);
      const l = Math.hypot(...f);
      sol = { position: v.pos, forward: f.map((c) => c / l), up: [0, 1, 0], vfovDeg: v.fov ?? 45 };
    }
    await page.evaluate((s) => window.stadium.setPose(s), sol);
    await new Promise((r) => setTimeout(r, v.wait ?? 1200));
    const file = `${out}-${v.name}.png`;
    await page.screenshot({ path: file });
    console.log(file);
  }
} finally {
  await browser.close();
}
