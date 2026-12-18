// Capture crisp 640x360 looping H.264 MP4 video previews for every visible Museum tifo card.
// Usage:
//   npm run build:pages && npm run videos
//   npm run videos -- --missing
//   npm run videos -- --only=<tifo-id>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser, withBuild } from './browser.mjs';

const args = process.argv.slice(2);
const onlyMissing = args.includes('--missing');
const onlyArg = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);

const WIDTH = 640;
const HEIGHT = 360;
const FPS = 24;

/**
 * Per-tifo clip plan:
 * - Animated shows (`play: true`) seek to `startT` and record `durationMs` of live show playback
 *   (optionally speeding up slightly via `speed` in ffmpeg so a longer dramatic beat like a curtain
 *   drop fits crisply into a ~5s gallery loop).
 * - Static / cheering displays (`swayDeg`) record live crowd cheering, waving flags, streamers, and
 *   pyro/smoke while gliding the camera smoothly ±swayDeg around the stand target.
 */
const CLIP_PLANS = {
  '2025-26-r01-baim-litrof': { durationMs: 4800, swayDeg: 5.5 },
  '2025-26-r03-vs-beitar': { play: true, startT: 34.5, durationMs: 8500, speed: 1.55 },
  '2025-26-tfarku-otam': { play: true, startT: 1.5, durationMs: 6500, speed: 1.2 },
  '2026-27-gate5-acab-rebuild': { play: true, startT: 0.5, durationMs: 6800, speed: 1.25 },
  '2026-27-maccabi-stitched-into-memory__sewing': { durationMs: 4800, swayDeg: 5.5 },
  '2026-27-maccabi-stitched-into-memory__pennant': { durationMs: 4800, swayDeg: 6.0 },
  '2026-27-r01-vs-beitar__devil': { durationMs: 5000, swayDeg: 4.5 },
  '2026-27-r09-vs-maccabi-haifa': { play: true, startT: 28.8, durationMs: 6400, speed: 1.15 },
  '2026-27-teddy-hapoel-away': { play: true, startT: 2.2, durationMs: 5600, speed: 1.05 },
};

function loadTargets() {
  const tifoIndex = JSON.parse(fs.readFileSync(path.resolve('dist/tifos/index.json'), 'utf8'));
  const targets = [];
  for (const t of tifoIndex) {
    if (t.hidden) continue;
    const [dir, phase] = t.id.split('__');
    const out = path.resolve('tifos', dir, 'design', phase ? `preview-${phase}.mp4` : 'preview.mp4');
    if (onlyArg && t.id !== onlyArg) continue;
    if (onlyMissing && fs.existsSync(out)) continue;

    const plan = CLIP_PLANS[t.id] ?? (t.hasShow ? { play: true, startT: 0, durationMs: 5500 } : { durationMs: 4800, swayDeg: 5 });
    const light = t.match?.kickoffLight ?? 'night';
    const params = new URLSearchParams({ light, ui: '0', quality: 'auto' });
    if (t.tenant) params.set('tenant', t.tenant);
    if (plan.startT !== undefined) params.set('t', String(plan.startT));

    targets.push({
      id: t.id,
      route: `s/${t.stadium}/tifos/${t.id}?${params.toString()}`,
      out,
      plan,
    });
  }
  return targets;
}

const targets = loadTargets();
if (!targets.length) {
  console.log('All requested video previews already exist.');
  process.exit(0);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tifo-videos-'));

await withBuild('dist', async (base) => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 1 });

    for (const target of targets) {
      await page.bringToFront();
      await page.goto(`${base}${target.route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, { timeout: 90_000 });
      await page.waitForFunction(
        () => Number(getComputedStyle(document.querySelector('#loading')).opacity) === 0,
        { timeout: 30_000 },
      );

      // Record live WebGL canvas (+ optional chapter #dissolve canvas) onto a 640x360 stream
      const webmBase64 = await page.evaluate(
        async ({ width, height, fps, plan }) => {
          const src = document.getElementById('view');
          const dissolve = document.getElementById('dissolve');
          const rec = document.createElement('canvas');
          rec.width = width;
          rec.height = height;
          const ctx = rec.getContext('2d');

          // Optional smooth looping camera sway for non-show tifos
          let baseOrbit = null;
          if (plan.swayDeg && window.stadium?.stage?.camera) {
            const cam = window.stadium.stage.camera;
            const tgt = window.stadium.stage.controls.target;
            const dx = cam.position.x - tgt.x;
            const dz = cam.position.z - tgt.z;
            baseOrbit = {
              tx: tgt.x,
              ty: tgt.y,
              tz: tgt.z,
              y: cam.position.y,
              r: Math.hypot(dx, dz),
              a0: Math.atan2(dz, dx),
              fov: cam.fov,
              amp: (plan.swayDeg * Math.PI) / 180,
            };
          }

          if (plan.play) {
            const playBtn = document.getElementById('tifo-play');
            if (playBtn && playBtn.dataset.state !== 'playing') playBtn.click();
          }

          const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : 'video/webm;codecs=vp8';
          const stream = rec.captureStream(fps);
          const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_500_000 });
          const chunks = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };

          const done = new Promise((resolve) => {
            recorder.onstop = async () => {
              const blob = new Blob(chunks, { type: mime });
              const reader = new FileReader();
              reader.onloadend = () => resolve(String(reader.result).split(',')[1]);
              reader.readAsDataURL(blob);
            };
          });

          const start = performance.now();
          let running = true;
          const draw = () => {
            if (!running) return;
            const elapsed = performance.now() - start;
            if (baseOrbit) {
              const phase = (elapsed / plan.durationMs) * Math.PI * 2;
              const angle = baseOrbit.a0 + Math.sin(phase) * baseOrbit.amp;
              const px = baseOrbit.tx + Math.cos(angle) * baseOrbit.r;
              const pz = baseOrbit.tz + Math.sin(angle) * baseOrbit.r;
              const fx = baseOrbit.tx - px;
              const fy = baseOrbit.ty - baseOrbit.y;
              const fz = baseOrbit.tz - pz;
              const fl = Math.hypot(fx, fy, fz) || 1;
              window.stadium.setPose({
                position: [px, baseOrbit.y, pz],
                forward: [fx / fl, fy / fl, fz / fl],
                up: [0, 1, 0],
                vfovDeg: baseOrbit.fov,
              });
            }
            ctx.drawImage(src, 0, 0, width, height);
            if (dissolve && !dissolve.hidden) {
              const alpha = Number(getComputedStyle(dissolve).opacity);
              if (alpha > 0.01) {
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.drawImage(dissolve, 0, 0, width, height);
                ctx.restore();
              }
            }
            if (elapsed < plan.durationMs) requestAnimationFrame(draw);
            else {
              running = false;
              recorder.stop();
            }
          };

          // Warm 2 frames so the recording starts clean
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          ctx.drawImage(src, 0, 0, width, height);
          recorder.start();
          requestAnimationFrame(draw);
          return done;
        },
        { width: WIDTH, height: HEIGHT, fps: FPS, plan: target.plan },
      );

      const rawWebm = path.join(tmpDir, `${target.id}.webm`);
      fs.writeFileSync(rawWebm, Buffer.from(webmBase64, 'base64'));
      fs.mkdirSync(path.dirname(target.out), { recursive: true });

      const vf = target.plan.speed && target.plan.speed !== 1
        ? `setpts=${(1 / target.plan.speed).toFixed(4)}*PTS,fps=${FPS},scale=in_range=full:out_range=tv,format=yuv420p`
        : `fps=${FPS},scale=in_range=full:out_range=tv,format=yuv420p`;

      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          rawWebm,
          '-vf',
          vf,
          '-an',
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level',
          '4.0',
          '-pix_fmt',
          'yuv420p',
          '-color_range',
          'tv',
          '-colorspace',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-crf',
          '26',
          '-preset',
          'slow',
          '-movflags',
          '+faststart',
          target.out,
        ],
        { stdio: 'inherit' },
      );

      const kb = (fs.statSync(target.out).size / 1024).toFixed(1);
      console.log(`✓ ${target.id} → ${path.relative(process.cwd(), target.out)} (${kb} kB)`);
    }
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
