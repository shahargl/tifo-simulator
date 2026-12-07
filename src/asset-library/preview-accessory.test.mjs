// Real viewer, native geometry and checked-in atlas. Run from the repository root:
// node --test src/asset-library/preview-accessory.test.mjs
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import puppeteer from 'puppeteer-core';
import {createServer} from 'vite';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('native gallery renders the UHTA shield and two distinct draped prints', {skip: !existsSync(chrome)}, async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'accessory-preview-'));
  t.after(() => rm(cacheDir, {recursive: true, force: true}));
  const panel = (await readFile('index.html', 'utf8')).match(/<section id="asset-model"[^>]*>[\s\S]*?<\/section>/)[0];
  const server = await createServer({configFile: false, cacheDir, logLevel: 'error',
    server: {host: '127.0.0.1', port: 0}, plugins: [{name: 'isolated-gallery', configureServer(s) {
      s.middlewares.use('/wear-test', (_, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<link rel="icon" href="data:,"><style>#asset-stage{width:320px;height:320px}</style>' + panel);
      });
    }}]});
  t.after(() => server.close());
  await server.listen();
  const browser = await puppeteer.launch({executablePath: chrome, pipe: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0] + 'wear-test');
  const result = await page.evaluate(async () => {
    const {createAssetViewer} = await import('/src/asset-library/preview.ts');
    const panel = document.querySelector('#asset-model'); panel.hidden = false;
    const viewer = createAssetViewer(panel), canvas = panel.querySelector('canvas');
    const size = 160, copy = document.createElement('canvas');
    copy.width = copy.height = size;
    const ctx = copy.getContext('2d', {willReadFrequently: true});
    async function frame(face) {
      panel.querySelector(`[data-move="${face}"]`).click();
      // Copy in the same frame the viewer draws (without preserveDrawingBuffer).
      return new Promise(resolve => requestAnimationFrame(() => {
        ctx.clearRect(0, 0, size, size); ctx.drawImage(canvas, 0, 0, size, size);
        resolve(ctx.getImageData(0, 0, size, size).data);
      }));
    }
    async function show(id, wearable) {
      await viewer.show({id, name: id, kind: wearable === 'beanie' ? 'hat' : 'scarf', wearable}, '0,1.57,1,1');
      if (canvas.dataset.asset !== id || !panel.querySelector('#asset-wind-label').hidden ||
          Number(viewer.snapshot().split(',')[3]) !== 0) throw Error(`Missing or wind-driven preview: ${id}`);
      return frame('front');
    }
    const hat = await show('uh-archive-2007-2008-uhta-beanie', 'beanie'), back = await frame('back');
    const graffiti = await show('uh-shop-graffiti', 'scarf'), lyric = await show('uh-shop-no-money', 'scarf');
    let shield = 0, backWhite = 0, knit = 0, pixels = 0, distinct = 0, centerGap = 0, redGraffiti = 0, redLyric = 0;
    const white = (p, i) => p[i+3] > 240 && p[i+1] > 100 && p[i+2] > 100 && p[i+1] > .6*p[i];
    for (let i = 0; i < hat.length; i += 4) {
      const x = (i / 4) % size, y = Math.floor(i / 4 / size);
      if (Math.abs(x - size / 2) < size / 4 && white(hat, i)) shield++;
      if (white(back, i)) backWhite++;
      if (back[i+3] > 240 && back[i] > 1.8*back[i+1]) knit++;
      if (lyric[i+3] > 240 && graffiti[i+3] > 240) {
        pixels++;
        if (graffiti[i] > 1.8*graffiti[i+1]) redGraffiti++;
        if (lyric[i] > 1.8*lyric[i+1]) redLyric++;
        if ([0,1,2].reduce((sum, k) => sum + Math.abs(lyric[i+k] - graffiti[i+k]), 0) > 60) distinct++;
      }
      if (Math.abs(x - size / 2) < size / 30 && y > size / 2 && y < size*.8 && !lyric[i+3]) centerGap++;
    }
    await viewer.show({id: 'archive-only', name: 'Unknown scarf', kind: 'scarf', wearable: 'scarf'}, null);
    const rejected = !canvas.dataset.asset && viewer.snapshot() === null;
    viewer.dispose();
    return {shield, backWhite, knit, pixels, distinct, centerGap, redGraffiti, redLyric, rejected};
  });
  t.diagnostic(JSON.stringify(result));
  assert.ok(result.shield > 80 && result.shield > 4 * result.backWhite && result.knit > 1000, 'front embroidery/back knit');
  assert.ok(result.pixels > 1500 && result.distinct > result.pixels / 3 && result.centerGap > 300, 'printed scarf tails');
  assert.ok(result.redGraffiti > 1.5 * result.redLyric, 'red brick graffiti and black/white lyric atlas bands must not be swapped');
  assert.ok(result.rejected, 'an item without a prepared atlas region must not get a substitute');
});
