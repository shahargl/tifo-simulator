import { launchBrowser, watchErrors } from './browser.mjs';

const base = (process.env.BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');

const browser = await launchBrowser();
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const errors = watchErrors(page);
const loadedScripts = [];
page.on('response', (res) => {
  const url = res.url();
  if (url.endsWith('.js')) loadedScripts.push(url.split('/').pop());
});

try {
  await page.goto(`${base}/`, { waitUntil: 'networkidle0', timeout: 30_000 });
  await page.waitForSelector('.ms-card', { timeout: 10_000 });

  const museumState = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#museum img')];
    for (const img of imgs) img.loading = 'eager';
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise((resolve) => {
              img.addEventListener('load', resolve, { once: true });
              img.addEventListener('error', resolve, { once: true });
            }),
      ),
    );
    return {
      cards: document.querySelectorAll('.ms-card').length,
      stadiums: document.querySelectorAll('.ms-stadium-card').length,
      brokenImages: imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
      heroTitle: document.querySelector('.ms-hero h1')?.textContent || '',
      hasScene: !!window.__ready,
      visibleCanvases: [...document.querySelectorAll('canvas')].filter((c) => c.offsetParent !== null).length,
    };
  });

  if (museumState.cards < 8) throw Error(`Expected >= 8 exhibit cards, got ${museumState.cards}`);
  if (museumState.stadiums < 2) throw Error(`Expected >= 2 stadium cards, got ${museumState.stadiums}`);
  if (museumState.brokenImages.length) {
    throw Error(`Broken museum posters: ${museumState.brokenImages.join(', ')}`);
  }
  if (museumState.hasScene || museumState.visibleCanvases > 0) {
    throw Error(`Museum landing route should keep 3D unmounted: ${JSON.stringify(museumState)}`);
  }

  const threeChunks = loadedScripts.filter((s) => /three|simulator-entry/i.test(s));
  if (threeChunks.length) {
    throw Error(`Museum landing route eagerly loaded 3D chunks: ${threeChunks.join(', ')}`);
  }

  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-desktop.png`, fullPage: true });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-mobile.png` });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  }

  // Filter by Teddy stadium and verify URL + grid update.
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.ms-pill')].find((b) => b.textContent?.includes('Teddy'));
    if (!btn) throw Error('Missing Teddy filter pill');
    btn.click();
  });
  const filtered = await page.evaluate(() => ({
    url: location.search,
    cards: document.querySelectorAll('.ms-card').length,
  }));
  if (!filtered.url.includes('venue=teddy') || filtered.cards !== 1) {
    throw Error(`Expected venue=teddy with 1 card, got ${JSON.stringify(filtered)}`);
  }

  // Click into the Winged Devil exhibit (or Teddy exhibit) and verify the decluttered 3D viewer boots.
  const targetHref = await page.evaluate(() => document.querySelector('.ms-card')?.getAttribute('href'));
  if (!targetHref) throw Error('Missing exhibit link');
  await page.goto(new URL(targetHref, `${base}/`).href, { waitUntil: 'networkidle0', timeout: 45_000 });
  await page.waitForFunction(() => !!window.__ready, { timeout: 30_000 });
  await new Promise((r) => setTimeout(r, 800));

  const viewerState = await page.evaluate(() => ({
    hasBackMuseum: !!document.querySelector('#back-museum'),
    hasLegacyStadiums: !!document.querySelector('#stadiums'),
    hasLegacyTenants: !!document.querySelector('#tenants'),
    activeTifo: document.querySelector('#tifos button.on')?.textContent?.trim() || '',
    hasSwitchLink: !!document.querySelector('#tifos .museum-switch'),
    museumHidden: document.body.dataset.view !== 'museum',
  }));
  if (!viewerState.hasBackMuseum) throw Error('Missing #back-museum button in 3D viewer');
  if (viewerState.hasLegacyStadiums || viewerState.hasLegacyTenants) {
    throw Error(`Legacy switchers still present in viewer: ${JSON.stringify(viewerState)}`);
  }
  if (!viewerState.activeTifo || !viewerState.hasSwitchLink || !viewerState.museumHidden) {
    throw Error(`Unexpected viewer state: ${JSON.stringify(viewerState)}`);
  }

  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/viewer-decluttered.png` });
  }

  if (errors.length) throw Error(`Browser errors:\n${errors.join('\n')}`);

  console.log(
    `Museum OK: ${museumState.cards} exhibits, ${museumState.stadiums} stadiums, 0 broken posters, 0 Three.js chunks on /, viewer enter OK (${viewerState.activeTifo})`,
  );
} finally {
  await browser.close();
}
