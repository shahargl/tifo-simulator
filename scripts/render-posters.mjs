// Capture crisp 16:9 3D posters for the Museum gallery (tifos + stadiums).
// Usage:
//   npm run build:pages && npm run posters
//   npm run posters -- --missing         (only render missing posters — fast for weekend additions)
//   npm run posters -- --only=<id>       (render one tifo or stadium id)
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, withBuild } from './browser.mjs';

const args = process.argv.slice(2);
const onlyMissing = args.includes('--missing');
const onlyArg = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);

// Peak visual timestamps for animated shows so each card captures its most iconic moment.
const PEAK_TIME = {
  '2025-26-r03-vs-beitar': 16,
  '2025-26-tfarku-otam': 28,
  '2026-27-gate5-acab-rebuild': 12,
  '2026-27-r09-vs-maccabi-haifa': 8,
  '2026-27-teddy-hapoel-away': 4.4,
};

const STADIUM_VIEWS = {
  bloomfield: 's/bloomfield/views/aerial?light=golden&crowd=hapoel-home&ui=0&quality=auto',
  teddy: 's/teddy/views/aerial?light=golden&crowd=none&ui=0&quality=auto',
};

function loadTargets() {
  const targets = [];
  const tifoIndex = JSON.parse(fs.readFileSync(path.resolve('dist/tifos/index.json'), 'utf8'));
  for (const t of tifoIndex) {
    if (t.hidden) continue;
    const [dir, phase] = t.id.split('__');
    const out = path.resolve('tifos', dir, 'design', phase ? `poster-${phase}.webp` : 'poster.webp');
    const light = t.match?.kickoffLight ?? 'night';
    const peak = PEAK_TIME[t.id];
    const params = new URLSearchParams({ light, ui: '0', quality: 'auto' });
    if (peak !== undefined) params.set('t', String(peak));
    targets.push({
      id: t.id,
      route: `s/${t.stadium}/tifos/${t.id}?${params.toString()}`,
      out,
    });
  }
  const stadiumIndex = JSON.parse(fs.readFileSync(path.resolve('dist/stadiums/index.json'), 'utf8'));
  for (const s of stadiumIndex) {
    const out = path.resolve('stadiums', s.id, 'derived', 'poster.webp');
    targets.push({
      id: s.id,
      route: STADIUM_VIEWS[s.id] ?? `s/${s.id}/views/aerial?light=golden&ui=0&quality=auto`,
      out,
    });
  }
  return targets.filter((t) => {
    if (onlyArg && t.id !== onlyArg) return false;
    if (onlyMissing && fs.existsSync(t.out)) return false;
    return true;
  });
}

const targets = loadTargets();
if (!targets.length) {
  console.log('All requested posters already exist.');
  process.exit(0);
}

await withBuild('dist', async (base) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
    for (const target of targets) {
      await page.goto(`${base}${target.route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, { timeout: 90000 });
      await page.waitForFunction(
        () => Number(getComputedStyle(document.querySelector('#loading')).opacity) === 0,
        { timeout: 30000 },
      );
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          ),
      );
      fs.mkdirSync(path.dirname(target.out), { recursive: true });
      await page.screenshot({ path: target.out, type: 'webp', quality: 84 });
      const kb = (fs.statSync(target.out).size / 1024).toFixed(1);
      console.log(`✓ ${target.id} → ${path.relative(process.cwd(), target.out)} (${kb} kB)`);
    }
  } finally {
    await browser.close();
  }
});
