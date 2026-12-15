// Offline UI regression: node --test src/asset-library/gallery.test.mjs
// Uses local Chrome (override CHROME); all requests are fulfilled from memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {build} from 'vite';
import puppeteer from 'puppeteer-core';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('native gallery over a nested view', {skip: !existsSync(chrome)}, async () => {
  const [bundle] = await build({configFile: false, publicDir: false, logLevel: 'silent', build: {
    rolldownOptions:{output:{codeSplitting:false}},
    lib: {entry: 'src/asset-library/index.ts', name: 'Gallery', formats: ['iife']}, write: false,
  }});
  const script = bundle.output.find(o => o.type === 'chunk').code;
  const css = bundle.output.find(o => o.fileName.endsWith('.css')).source;
  const html = (await readFile('index.html', 'utf8'))
    .replace('<script type="module" src="/src/main.ts"></script>', '<script src="/test.js"></script>')
    .replace('<aside id="panel" hidden>', '<aside id="panel">')
    // The fixture replaces main.ts, so the real loading controller never runs.
    .replace('id="loading"', 'id="loading" class="done"');
  const styles = await readFile('src/style.css', 'utf8');
  const id = 'uh-against-the-scum-red';
  const shirt = {id, name: 'Archive shirt', kind: 'shirt', side: 'home', baseColor: '#aa0000',
    width: 90, height: 60, notes: 'Front only.', artwork: '/asset-library/art.svg',
    reference: '/asset-library/ref.svg', texture: '/asset-library/template.svg'};
  const ticket = {...shirt, id: 'ticket', kind: 'ticket', name: 'Archive ticket'};
  const flag = {...shirt,id:'flag',kind:'flag',name:'Archive flag'};
  const path = '/s/bloomfield/views/north?light=night';
  const origin = 'https://stadium.invalid';
  const browser = await puppeteer.launch({executablePath: chrome, pipe: true, args: [
    '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND',
  ]});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setOfflineMode(true);
    await page.setRequestInterception(true);
    let catalog = {version: 1, assets: [shirt, ticket, flag]};
    let requests = 0, templateRequests = 0, fail = false;
    page.on('request', async r => {
      const {pathname} = new URL(r.url());
      let body, contentType, status = 200;
      if (pathname.startsWith('/s/')) { body = html; contentType = 'text/html'; }
      else if (pathname === '/src/style.css') { body = styles + css; contentType = 'text/css'; }
      else if (pathname === '/test.js') { body = script + '\nGallery.initAssetLibrary(rows => ({assets:rows,aliases:new Map()}));'; contentType = 'text/javascript'; }
      else if (pathname === '/asset-library/catalog.json') {
        requests++; status = fail ? 503 : 200; body = JSON.stringify(catalog); contentType = 'application/json';
      } else if (pathname.endsWith('.svg')) {
        if (pathname.endsWith('/template.svg')) templateRequests++;
        const w = pathname.endsWith('/ref.svg') ? 180 : 90;
        body = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="60"></svg>`; contentType = 'image/svg+xml';
      } else { await r.abort(); return; }
      await r.respond({status, contentType, body});
    });
    const visible = selector => page.waitForSelector(selector, {visible: true});
    const message = text => page.waitForFunction(t => document.querySelector('#asset-status').textContent.includes(t), {}, text);
    await page.goto(origin + path);
    assert.equal(requests, 0);
    await page.click('#open-assets');
    await visible('#asset-detail');
    await visible('#asset-wear-link a');
    assert.equal(await page.$eval('#asset-wear-link a', el => el.pathname), '/s/bloomfield/views/supporters');
    assert.equal(page.url(), origin + path + '&asset=' + id);
    await page.click('#asset-view-source');
    await visible('#asset-reference-panel');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {value: undefined}));
    await page.click('#asset-copy'); await visible('#asset-link');
    assert.equal(await page.$eval('#asset-link', el => el.value), page.url());
    assert.equal(templateRequests, 0);
    await page.select('#asset-zoom', '2');
    await page.waitForFunction(() => document.querySelector('#asset-comparison img').clientWidth === 360);
    assert.equal(await page.$eval('#asset-comparison figure:nth-child(2) img', e => e.style.backgroundColor), 'rgb(170, 0, 0)');
    await page.click('#asset-texture summary');
    await visible('#asset-template img');
    assert.equal(templateRequests, 1);
    assert.deepEqual(await page.$$eval('#asset-kind option',opts=>opts.map(o=>o.value)),['','flag','shirt']);
    await page.type('#asset-search','ticket');
    assert.deepEqual(await page.$$eval('#asset-list button',b=>b.map(e=>e.dataset.asset)),[]);
    await message('Showing Archive shirt');
    await page.$eval('#asset-search',el=>{el.value='';el.dispatchEvent(new Event('input'));});
    await page.select('#asset-kind', 'flag'); await message('Showing Archive flag');
    assert.equal(await page.$eval('#asset-wear-link', el => el.hidden), true);
    assert.equal(await page.evaluate(() => Gallery.assetViewURL(location.origin,
      {stadium: 'bloomfield', cam: 'north', tifo: '', light: 'night', mode: 'real', clean: false, playing: false}).href),
    origin + path + '&asset=flag');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('dialog').open && !location.search.includes('asset'));
    assert.equal(page.url(), origin + path);
    await page.click('#open-assets'); await message('Showing Archive flag');
    assert.equal(requests, 1);
    await page.setViewport({width: 350, height: 640});
    await page.goto(origin + path + '&asset=' + id); await visible('#asset-detail');
    assert.equal(await page.$eval('dialog', e => e.scrollWidth === e.clientWidth && e.offsetWidth <= innerWidth), true);
    await page.goto(origin+path+'&asset=ticket&assetView=source');await message('no 3D model yet');
    assert.equal(await page.$eval('#asset-detail',el=>el.hidden),true);
    await page.goto(origin + path + '&asset=missing'); await message('was not found');
    await page.click('#asset-list button'); await message('Showing Archive shirt');
    // This fixture intentionally has no wearable PNG or runtime rig. A missing
    // model (or no WebGL support) cannot take away the original archive views.
    await visible('#asset-preview-retry');
    await page.click('#asset-view-source');
    await visible('#asset-comparison img');
    catalog = {version: 1, assets: []}; fail = true;
    await page.goto(origin + path + '&asset='); await visible('#asset-retry');
    fail = false;
    await page.click('#asset-retry'); await message('No 3D models have been prepared');
  } finally { await browser.close(); }
});
