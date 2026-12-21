import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { withBuild } from './browser.mjs';

const checks = {
  museum: ['scripts/check-museum.mjs'],
  links: ['scripts/check-view-links.mjs'],
  flags: ['scripts/check-matchday-flags.mjs'],
  teddy: ['tifos/2026-27-teddy-hapoel-away/analysis/check-browser.mjs'],
  quality: ['scripts/check-quality.mjs'],
  frame: ['scripts/check-gate5-frame.mjs', '.engine-check/frame'],
  smoke: ['scripts/check-gate5-smoke.mjs', '.engine-check/smoke'],
};
await withBuild(process.env.BENCH_DIR || 'dist', async (url) => {
  const failures = [];
  const selected = process.argv.slice(2);
  for (const name of selected.length ? selected : Object.keys(checks)) {
    if (!Object.hasOwn(checks, name)) throw Error(`Unknown check: ${name}`);
    console.log(`Checking ${name}…`);
    const child = spawn(process.execPath, checks[name], {
      stdio: 'inherit',
      env: { ...process.env, VERIFY: '1', BASE: new URL(url).origin },
    });
    const [code] = await once(child, 'exit');
    if (code !== 0) failures.push(name);
  }
  if (failures.length) throw Error(`Browser checks failed: ${failures.join(', ')}`);
});
