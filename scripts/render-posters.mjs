// Capture crisp 16:9 3D posters for the Museum gallery (tifos + stadiums), plus 16-angle
// interactive 360° orbit turntable sprite sheets (with matchday crowd!) for every stadium card.
// Usage:
//   npm run build:pages && npm run posters
//   npm run posters -- --missing         (only render missing posters/turntables)
//   npm run posters -- --stadiums        (re-render all stadium posters + 360° turntables)
//   npm run posters -- --only=<id>       (render one tifo or stadium id)
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser, withBuild } from './browser.mjs';

const args = process.argv.slice(2);
const onlyMissing = args.includes('--missing');
const onlyStadiums = args.includes('--stadiums');
const onlyArg = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);

const TURNTABLE_COLS = 4;
const TURNTABLE_ROWS = 4;
const TURNTABLE_FRAMES = TURNTABLE_COLS * TURNTABLE_ROWS;
const FRAME_W = 640;
const FRAME_H = 360;

// Peak visual timestamps for animated shows so each card captures its most iconic moment.
const PEAK_TIME = {
  '2025-26-r03-vs-beitar': 16,
  '2025-26-tfarku-otam': 28,
  '2026-27-gate5-acab-rebuild': 12,
  '2026-27-r04-away-maccabi-tel-aviv': 12.6,
  '2026-27-r09-vs-maccabi-haifa': 8,
  '2026-27-teddy-hapoel-away': 4.4,
};

// Every stadium preview is rendered WITH its matchday crowd in crisp daylight so crowds
// stay vivid and readable even under Teddy's and Sammy Ofer's full roofs.
const STADIUM_VIEWS = {
  bloomfield: 's/bloomfield/views/aerial?light=day&crowd=hapoel-home&ui=0&quality=auto',
  teddy: 's/teddy/views/aerial?light=day&crowd=hapoel-away&ui=0&quality=auto',
  'sammy-ofer': 's/sammy-ofer/views/aerial?light=day&crowd=maccabi-home&ui=0&quality=auto',
};

function loadTargets() {
  const targets = [];
  if (!onlyStadiums) {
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
        kind: 'tifo',
        id: t.id,
        route: `s/${t.stadium}/tifos/${t.id}?${params.toString()}`,
        out,
      });
    }
  }
  const stadiumIndex = JSON.parse(fs.readFileSync(path.resolve('dist/stadiums/index.json'), 'utf8'));
  for (const s of stadiumIndex) {
    const out = path.resolve('stadiums', s.id, 'derived', 'poster.webp');
    const turntableOut = path.resolve('stadiums', s.id, 'derived', 'turntable.webp');
    const crowdParam = s.defaultCrowd ? `&crowd=${encodeURIComponent(s.defaultCrowd)}` : '';
    targets.push({
      kind: 'stadium',
      id: s.id,
      route: STADIUM_VIEWS[s.id] ?? `s/${s.id}/views/aerial?light=golden${crowdParam}&ui=0&quality=auto`,
      out,
      turntableOut,
    });
  }
  return targets.filter((t) => {
    if (onlyArg && t.id !== onlyArg) return false;
    if (onlyMissing) {
      const hasPoster = fs.existsSync(t.out);
      const hasTurntable = t.kind !== 'stadium' || fs.existsSync(t.turntableOut);
      if (hasPoster && hasTurntable) return false;
    }
    return true;
  });
}

const targets = loadTargets();
if (!targets.length) {
  console.log('All requested posters already exist.');
  process.exit(0);
}

async function waitFrames(page, n = 3) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    n,
  );
}

await withBuild('dist', async (base) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });
    for (const target of targets) {
      await page.bringToFront();
      await page.goto(`${base}${target.route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, { timeout: 90000 });
      await page.waitForFunction(
        () => Number(getComputedStyle(document.querySelector('#loading')).opacity) === 0,
        { timeout: 30000 },
      );
      await waitFrames(page, 4);

      fs.mkdirSync(path.dirname(target.out), { recursive: true });
      await page.screenshot({ path: target.out, type: 'webp', quality: 84 });
      const kb = (fs.statSync(target.out).size / 1024).toFixed(1);
      console.log(`✓ ${target.id} → ${path.relative(process.cwd(), target.out)} (${kb} kB)`);

      if (target.kind === 'stadium') {
        const orbit = await page.evaluate(() => {
          const cam = window.stadium.stage.camera;
          const t = window.stadium.stage.controls.target;
          return {
            pos: [cam.position.x, cam.position.y, cam.position.z],
            target: [t.x, t.y, t.z],
            fov: cam.fov,
          };
        });
        const dx = orbit.pos[0] - orbit.target[0];
        const dz = orbit.pos[2] - orbit.target[2];
        const radius = Math.hypot(dx, dz);
        const startAngle = Math.atan2(dz, dx);

        const framesBase64 = [];
        for (let i = 0; i < TURNTABLE_FRAMES; i++) {
          const angle = startAngle + (i / TURNTABLE_FRAMES) * Math.PI * 2;
          const pos = [
            orbit.target[0] + Math.cos(angle) * radius,
            orbit.pos[1],
            orbit.target[2] + Math.sin(angle) * radius,
          ];
          const fx = orbit.target[0] - pos[0];
          const fy = orbit.target[1] - pos[1];
          const fz = orbit.target[2] - pos[2];
          const fl = Math.hypot(fx, fy, fz) || 1;
          await page.evaluate(
            (p) => {
              window.stadium.setPose(p);
            },
            { position: pos, forward: [fx / fl, fy / fl, fz / fl], up: [0, 1, 0], vfovDeg: orbit.fov },
          );
          await waitFrames(page, 3);
          const buf = await page.screenshot({ type: 'jpeg', quality: 88 });
          framesBase64.push(`data:image/jpeg;base64,${buf.toString('base64')}`);
        }

        const spritePage = await browser.newPage();
        const spriteDataUrl = await spritePage.evaluate(
          async ({ frames, cols, rows, fw, fh }) => {
            const cv = document.createElement('canvas');
            cv.width = cols * fw;
            cv.height = rows * fh;
            const ctx = cv.getContext('2d');
            for (let i = 0; i < frames.length; i++) {
              const img = new Image();
              img.src = frames[i];
              await img.decode();
              ctx.drawImage(img, (i % cols) * fw, Math.floor(i / cols) * fh, fw, fh);
            }
            return cv.toDataURL('image/webp', 0.8);
          },
          {
            frames: framesBase64,
            cols: TURNTABLE_COLS,
            rows: TURNTABLE_ROWS,
            fw: FRAME_W,
            fh: FRAME_H,
          },
        );
        await spritePage.close();
        const webpBuf = Buffer.from(spriteDataUrl.split(',')[1], 'base64');
        fs.writeFileSync(target.turntableOut, webpBuf);
        const tkb = (webpBuf.length / 1024).toFixed(1);
        console.log(
          `✓ ${target.id} 360° turntable → ${path.relative(process.cwd(), target.turntableOut)} (${tkb} kB)`,
        );
      }
    }
  } finally {
    await browser.close();
  }
});
