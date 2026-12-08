// Native replay regression. Use the same Chrome/GPU for both captures:
//   node scripts/check-builder-replays.mjs capture http://127.0.0.1:5197 /tmp/replays/base
//   node scripts/check-builder-replays.mjs capture http://127.0.0.1:5196 /tmp/replays/branch
//   node scripts/check-builder-replays.mjs compare /tmp/replays/base /tmp/replays/branch
//   node scripts/check-builder-replays.mjs isolation http://127.0.0.1:5196 /tmp/replays/base
// The first server must serve an independent, pristine checkout of the historical renderer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import puppeteer from 'puppeteer-core';

const wing = '2025-26-r03-vs-beitar', haifa = '2026-27-r09-vs-maccabi-haifa', sons = '2026-27-r01-vs-beitar';
const cases = [
  ['2025-26-r01-baim-litrof', 182, 0],
  [wing, 8, 0], [wing, 40, 0], // wing partially lowered at 40s
  ['2025-26-tfarku-otam', 14, 0], // pitch pots and fireworks
  [`${sons}__devil`, 9, 0], [`${sons}__1999`, 160, 1], // includes hidden, linked second phase
  [haifa, 13, 0], [haifa, 22, 1], [haifa, 49, 2], // each cast, sheet and chapter camera
];
const W = 768, H = 432, name = (id, t) => `${id}-t${t}`;
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
function bitmap(rgba) {
  const c = createCanvas(W, H), ctx = c.getContext('2d'), data = ctx.createImageData(W, H);
  data.data.set(rgba); ctx.putImageData(data, 0, 0);
  return c.toBuffer('image/png');
}
async function pixels(png) {
  const image = await loadImage(png);
  assert.deepEqual([image.width, image.height], [W, H]);
  const ctx = createCanvas(W, H).getContext('2d');
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, W, H).data;
}
function diff(a, b) {
  const mask = new Uint8ClampedArray(a.length);
  let changed = 0, above3 = 0, sum = 0, max = 0;
  for (let i = 0; i < a.length; i += 4) {
    const r = Math.abs(a[i] - b[i]), g = Math.abs(a[i+1] - b[i+1]), bl = Math.abs(a[i+2] - b[i+2]);
    const d = Math.max(r, g, bl);
    if (d) changed++;
    if (d > 3) above3++;
    sum += r + g + bl; max = Math.max(d, max);
    mask[i] = mask[i+1] = mask[i+2] = d > 3 ? 255 : 0; mask[i+3] = 255;
  }
  return { mask, stats: { changed, above3, max, rgbMAE: sum / (W * H * 3) } };
}
function launch() {
  return puppeteer.launch({
    executablePath: process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
    args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
  });
}
async function capture(origin, dir) {
  await mkdir(dir, { recursive: true });
  const fetchJson = async p => {
    const res = await fetch(new URL(p, origin)); assert.ok(res.ok, `${p}: ${res.status}`); return res.json();
  };
  const index = await fetchJson('/tifos/index.json');
  const browser = await launch();
  try {
    for (const [id, t, poseIndex] of cases) {
      const { dir: folder } = index.find(x => x.id === id) ?? {};
      assert.ok(folder, `missing historical route ${id}`);
      const spec = await fetchJson(`/tifos/${folder}/tifo.json`);
      const pose = await fetchJson(`/tifos/${folder}/${spec.analysis.poses[poseIndex]}`);
      const page = await browser.newPage();
      try {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        // The native show clock seeks with ?t; cloth/fans/FX also read a THREE.Timer
        // initialized at boot. Freeze its wall clock before any modules run. Keep rAF,
        // networking, scene callbacks, GPU passes and event delivery completely real.
        await page.evaluateOnNewDocument(() => {
          Object.defineProperty(performance, 'now', { value: () => 1000 });
          let s = 0x54f0;
          Math.random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
        });
        const url = `/s/bloomfield/tifos/${id}?ui=0&light=night&t=${t}`;
        await page.goto(new URL(url, origin).href, { waitUntil: 'domcontentloaded', timeout: 120000 });
        await page.waitForFunction(() => window.__ready === true, { timeout: 120000 });
        await page.waitForNetworkIdle({ idleTime: 300, timeout: 45000 });
        const state = await page.evaluate(async ({ sol, folder }) => {
          const { setPose, stage: { camera, controls, scene, renderer, composer }, crowd } = window.stadium;
          const groups = scene.children.filter(g => g.name.startsWith('tifo:'));
          if (groups.length !== 1 || groups[0].name !== `tifo:${folder}`) throw Error(`wrong active display: ${groups.map(g=>g.name)}`);
          const group = groups[0], cameraState = () => ({
            eye: camera.position.toArray(), orientation: camera.quaternion.toArray(), fov: camera.fov,
            near: camera.near, aspect: camera.aspect, zoom: camera.zoom,
          });
          const loadedCamera = { ...cameraState(), target: controls.target.toArray() };
          setPose(sol);
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          renderer.setAnimationLoop(null);
          const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), b => b.toString(16).padStart(2, '0')).join('');
          const objects = [];
          group.traverse(o => objects.push(o));
          const geometry = await Promise.all(objects.map(async o => {
            const g = o.geometry, attrs = {};
            if (g) for (const [k,v] of Object.entries({ ...g.attributes, ...(g.index ? { index: g.index } : {}) })) {
              const a = v.array ?? v.data.array;
              attrs[k] = [v.count, v.itemSize, await digest(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))];
            }
            return { name:o.name, type:o.type, visible:o.visible, matrix:o.matrixWorld.toArray(), attrs,
              ...(o.isLight ? { intensity:o.intensity, color:o.color.getHex() } : {}) };
          }));
          const fans = crowd.fans(), cast = await digest(new TextEncoder().encode(JSON.stringify(fans)));
          if (!fans.length || !geometry.some(n => Object.keys(n.attrs).length)) throw Error('empty cast or tifo geometry');
          const roles = {};
          for (const f of fans) if (f.present) roles[f.pose] = (roles[f.pose] ?? 0) + 1;
          // Read the native composer's colour buffer, not the DOM (menus/loading/clock).
          const snapshot = () => { composer.render(0); return renderer.domElement.toDataURL('image/png').split(',')[1]; };
          const image = snapshot();
          // Same cast, camera and clock, excluding only the mounted tifo geometry
          // and lights: a spatial mask of the display in its actual stadium context.
          group.visible = false;
          const background = snapshot();
          return { image, background, geometry, cast, roles, loadedCamera, pinnedCamera:cameraState() };
        }, { sol:pose.solution, folder });
        const { image, background, ...scene } = state;
        assert.deepEqual(errors, [], url);
        const png = Buffer.from(image, 'base64'), frame = await pixels(png);
        const { mask, stats } = diff(frame, await pixels(Buffer.from(background, 'base64')));
        assert.ok(stats.above3 > 100, 'tifo contributed too few pixels');
        const stem = path.join(dir, name(id,t));
        await Promise.all([
          writeFile(`${stem}.png`, png), writeFile(`${stem}-mask.png`, bitmap(mask)),
          writeFile(`${stem}.json`, JSON.stringify({ url, pose:spec.analysis.poses[poseIndex], scene, pixels:sha(frame), maskPixels:stats.above3 },null,2)),
        ]);
        console.log(`${name(id,t)}: ${stats.above3} foreground pixels · RGB ${sha(frame).slice(0,12)} · cast ${scene.cast.slice(0,12)}`);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}
async function compare(base, candidate) {
  const rows = [], failures = [];
  const examples = new Map([
    [name(cases[0][0],182),'Baim Litrof'], [name(wing,40),'The Winged Devil'],
    [name(cases[3][0],14),'Tfarku Otam'], [name(`${sons}__devil`,9),'Ultras Hapoel and Sons'],
    [name(haifa,22),'Red, White, Yalla Balagan'],
  ]);
  const sheet = createCanvas(720, 32 + examples.size*(203+23)), ctx = sheet.getContext('2d');
  ctx.fillStyle = '#17191e'; ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.font = 'bold 15px sans-serif'; ctx.fillStyle = '#fff';
  ctx.fillText('Pristine historical replay',9,22); ctx.fillText('Candidate replay',369,22);
  let y = 32;
  for (const [id, t] of cases) {
    const key = name(id,t), left = path.join(base,key), right = path.join(candidate,key);
    const [a,b] = await Promise.all([json(`${left}.json`), json(`${right}.json`)]);
    const mismatches = [];
    for (const field of Object.keys(a.scene)) {
      // OrbitControls can normalize the untouched orbit an extra time during asynchronous boot
      // (1e-13 metres on the pristine self-control). Never round the pinned camera or pixels.
      const orbit = v => JSON.parse(JSON.stringify(v, (_,n) => typeof n === 'number' ? +n.toFixed(9) : n));
      const val = doc => field === 'loadedCamera' ? orbit(doc.scene[field]) : doc.scene[field];
      try { assert.deepEqual(val(b), val(a)); } catch { mismatches.push(field); }
    }
    const compareImages = async suffix => diff(...await Promise.all([left,right].map(p=>pixels(`${p}${suffix}.png`)))).stats;
    const rendered = await compareImages(''), mask = await compareImages('-mask');
    const row = { key, rendered, changedMaskPixels:mask.changed, mismatches };
    if (mismatches.length || rendered.changed || mask.changed) failures.push(key);
    rows.push(row); console.log(JSON.stringify(row));
    if (examples.has(key)) {
      ctx.font = '14px sans-serif'; ctx.fillStyle = '#eee';
      ctx.fillText(`${examples.get(key)}  ·  ${t}s  ·  ${rendered.changed.toLocaleString('en')} changed pixels`,9,y+16);
      y += 23;
      ctx.drawImage(await loadImage(`${left}.png`),0,y,360,203); ctx.drawImage(await loadImage(`${right}.png`),360,y,360,203);
      y += 203;
    }
  }
  await Promise.all([
    writeFile(path.join(candidate,'comparison.json'),JSON.stringify(rows,null,2)),
    writeFile(path.join(candidate,'comparison.png'),sheet.toBuffer('image/png')),
  ]);
  assert.deepEqual(failures, [], 'replay frames, tifo masks and native scene must match');
}
// Exercise the real routes in one browser profile, with simultaneous, deliberately
// conspicuous saved drafts. A new profile per route would hide accidental draft leakage.
async function isolation(origin, base) {
  const ref = (await json(path.join(base, `${name(wing,40)}.json`))).scene;
  const expectedMesh = ref.geometry.find(m => m.name === 'tifo-devil').attrs.position[2];
  const browser = await launch();
  try {
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const route = async p => {
      await page.goto(new URL(`/s/bloomfield/${p}`, origin).href, { waitUntil:'domcontentloaded' });
      await page.waitForFunction(() => window.__ready === true, { timeout:120000 });
    };
    const normal = `tifos/${wing}?t=40`, remix = `build/${wing}?t=40`;
    await route(normal);
    const seat = await page.evaluate(async wing => {
      const { store:s, crowd } = window.stadium;
      const f = crowd.fans().find(f => f.present && s.sections[s.section[f.seat]].gate === '5' && f.pose !== 'card');
      const i = f.seat, block = s.sections[s.section[i]];
      const ticket = JSON.stringify([block.gate, block.name, s.row[i], s.seat[i],
        Math.round(100*s.position[3*i]), Math.round(100*s.position[3*i+2])]);
      localStorage.setItem('bloomfield:gate45:original:v1', JSON.stringify({
        version:1, seats:[[ticket, {kind:'card',color:'#1274ab'}]],
      }));
      const spec = await (await fetch(`/tifos/${wing}/tifo.json`)).json();
      const key = `bloomfield/${wing}`, { id, moveTo:source } = spec.elements.find(el => el.moveTo);
      localStorage.setItem(`tifo-builder:move-cues:${key}`, JSON.stringify({
        version:1, key, template:spec.id, edits:[{ id, source, from:46, to:55 }],
      }));
      return i;
    }, wing);
    const read = () => page.evaluate(async i => {
      const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)), x=>x.toString(16).padStart(2,'0')).join('');
      const { stage:{scene}, crowd } = window.stadium;
      const sheets = scene.children.filter(g=>g.name.startsWith('tifo:'));
      const m = scene.getObjectByName('tifo-devil'), fans = crowd.fans();
      const f = fans[i];
      return {
        mode:document.body.dataset.builder ?? null, groups:sheets.map(g=>g.name), mesh:m ? await digest(m.geometry.attributes.position.array) : null,
        cast:await digest(new TextEncoder().encode(JSON.stringify(fans))), role:[f.prop,f.propColor,f.pose,f.motion],
        builderRequests:performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).filter(p=>p.startsWith('/src/builder/')),
      };
    }, seat);
    const historical = async (fresh = true) => {
      const s = await read();
      assert.equal(s.mode,null); assert.deepEqual(s.groups,[`tifo:${wing}`]);
      assert.equal(s.mesh,expectedMesh,'historical curtain inherited the saved remix');
      assert.equal(s.cast,ref.cast,'historical cast inherited paint');
      if (fresh) assert.deepEqual(s.builderRequests,[], 'opening a replay eagerly fetched editor modules');
    };
    const painted = async () => {
      const s = await read();
      assert.equal(s.mode,'paint'); assert.deepEqual(s.groups,[]); assert.deepEqual(s.role,['card','#1274ab','card','hold']);
    };
    await route(normal); await historical();
    await route('build'); await painted();
    await route(remix);
    const edited = await read();
    assert.equal(edited.mode,'remix'); assert.deepEqual(edited.groups,[`tifo:${wing}`]);
    assert.equal(edited.cast,ref.cast); assert.notEqual(edited.mesh,expectedMesh, 'valid saved cue did not alter the remix at 40s');
    await page.$eval('[data-remix="close"]', b=>b.click());
    await historical(false);
    await route('build'); await painted();
    await route(normal); await historical();
    assert.deepEqual(errors,[]);
    console.log('Isolated saved card and curtain drafts: blank → remix → exit → blank → normal. The original curtain and full native cast match the pristine baseline; cold historical routes load no editor modules.');
  } finally { await browser.close(); }
}
const [action, first, second] = process.argv.slice(2);
if (action === 'capture' && second) await capture(first, second);
else if (action === 'compare' && second) await compare(first, second);
else if (action === 'isolation' && second) await isolation(first, second);
else throw Error('Usage: capture <server-url> <output-dir> | compare <baseline-dir> <candidate-dir> | isolation <server-url> <baseline-dir>');
