import { launchBrowser, watchErrors } from './browser.mjs';

const base = (process.env.BASE || 'http://127.0.0.1:4173').replace(/\/$/, '');

const browser = await launchBrowser();
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const errors = watchErrors(page);
const loadedScripts = [];
const loadedImages = [];
page.on('response', (res) => {
  const url = res.url();
  if (url.endsWith('.js')) loadedScripts.push(url.split('/').pop());
  if (/\.(?:jpe?g|png|webp|svg)(?:\?|$)/i.test(url)) loadedImages.push(url);
});

try {
  // 1. Stadiums landing view (Hebrew RTL editorial)
  await page.goto(`${base}/`, { waitUntil: 'networkidle0', timeout: 30_000 });
  await page.waitForSelector('.ms-stadium-item', { timeout: 10_000 });

  const stadiumsState = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#museum img')];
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
      dir: document.querySelector('#museum')?.getAttribute('dir'),
      heading: document.querySelector('.ms-display')?.textContent?.trim() || '',
      stadiums: document.querySelectorAll('.ms-stadium-item').length,
      comingSoon: document.querySelectorAll('.ms-stadium-soon .ms-soon-badge').length,
      orbitHints: document.querySelectorAll('.ms-orbit-hint').length,
      brokenImages: imgs.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
      hasScene: !!window.__ready,
      visibleCanvases: [...document.querySelectorAll('canvas')].filter((c) => c.offsetParent !== null).length,
    };
  });

  if (stadiumsState.dir !== 'rtl') throw Error(`Expected RTL museum, got ${stadiumsState.dir}`);
  if (stadiumsState.stadiums < 6) throw Error(`Expected >= 6 stadium cards (3 live + 3 coming soon), got ${stadiumsState.stadiums}`);
  if (stadiumsState.comingSoon < 3) throw Error(`Expected >= 3 coming-soon stadium badges, got ${stadiumsState.comingSoon}`);
  if (stadiumsState.orbitHints < 3) throw Error(`Expected 360° interactive turntable on all 3 stadiums, got ${stadiumsState.orbitHints}`);
  if (stadiumsState.brokenImages.length) {
    throw Error(`Broken museum posters: ${stadiumsState.brokenImages.join(', ')}`);
  }
  if (stadiumsState.hasScene || stadiumsState.visibleCanvases > 0) {
    throw Error(`Museum landing route should keep 3D unmounted: ${JSON.stringify(stadiumsState)}`);
  }
  const threeChunks = loadedScripts.filter((s) => /three|simulator-entry/i.test(s));
  if (threeChunks.length) {
    throw Error(`Museum landing route eagerly loaded 3D chunks: ${threeChunks.join(', ')}`);
  }
  const loadingSplash = loadedImages.filter((u) => /\/loading(?:-maccabi)?\.jpg/i.test(u));
  if (loadingSplash.length) {
    throw Error(`Museum route should never load simulator splash background: ${loadingSplash.join(', ')}`);
  }

  // Verify Asset Library UI is completely absent from the website
  const hasAssetUi = await page.evaluate(
    () =>
      !!document.querySelector('#open-assets, #asset-library, .ms-footer-btn') ||
      (document.body.textContent ?? '').includes('ספריית נכסים'),
  );
  if (hasAssetUi) throw Error('Asset library UI should be removed from website');

  // Test hover + interactive 360° drag on the first stadium card:
  // 1) Hover preloads sprite silently without swapping/changing the preview image
  // 2) Dragging activates the 16:9 sprite and rotates without navigating
  const firstStage = await page.$('.ms-stage');
  const box = await firstStage.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('.ms-stage-sprite[data-loaded="1"]', { timeout: 10_000 });
  const afterHover = await page.evaluate(() => {
    const s = document.querySelector('.ms-stage-sprite');
    return { active: s?.classList.contains('active') ?? false, opacity: s ? getComputedStyle(s).opacity : '' };
  });
  if (afterHover.active || afterHover.opacity !== '0') {
    throw Error(`Hover unexpectedly swapped preview image: ${JSON.stringify(afterHover)}`);
  }
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const afterDrag = await page.evaluate(() => {
    const s = document.querySelector('.ms-stage-sprite');
    return {
      search: location.search,
      active: s?.classList.contains('active') ?? false,
      pos: s?.style.backgroundPosition || '',
    };
  });
  if (afterDrag.search !== '' || !afterDrag.active || afterDrag.pos === '0% 0%') {
    throw Error(`Interactive 360° turntable drag failed: ${JSON.stringify(afterDrag)}`);
  }

  if (process.env.CAPTURE_DIR) {
    await page.goto(`${base}/`, { waitUntil: 'networkidle0', timeout: 30_000 });
    await page.waitForSelector('.ms-stadium-item', { timeout: 10_000 });
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-stadiums.png`, fullPage: true });
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-mobile.png` });
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  }

  // 2. Teams view
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.ms-switch button')].find((b) => b.textContent?.includes('קבוצות'));
    if (!btn) throw Error('Missing Teams toggle button');
    btn.click();
  });
  await page.waitForSelector('.ms-team-card', { timeout: 5_000 });
  const teamsState = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('#museum .ms-crest-img')];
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
      search: location.search,
      teams: document.querySelectorAll('.ms-team-card').length,
      crests: imgs.filter((img) => img.complete && img.naturalWidth > 0).length,
    };
  });
  if (!teamsState.search.includes('tab=teams') || teamsState.teams < 2 || teamsState.crests < 2) {
    throw Error(`Teams view check failed: ${JSON.stringify(teamsState)}`);
  }
  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-teams.png` });
  }

  // 3. Bloomfield club filter -> Hapoel & Maccabi never mixed, switching tabs updates cards & 3D enter link
  await page.goto(`${base}/?venue=bloomfield`, { waitUntil: 'networkidle0', timeout: 30_000 });
  await page.waitForSelector('.ms-club-tab', { timeout: 10_000 });
  const bloomfieldHapoel = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.ms-club-tab')].map((b) => b.dataset.club),
    active: document.querySelector('.ms-club-tab.active')?.dataset.club,
    cards: document.querySelectorAll('.ms-exhibit-card').length,
    launchIcons: document.querySelectorAll('.ms-exhibit-card .ms-exhibit-launch svg').length,
    legacyShowPills: document.querySelectorAll('.ms-show-pill').length,
    hasMaccabi: [...document.querySelectorAll('.ms-exhibit-club')].some((el) => el.textContent?.includes('מכבי')),
  }));
  if (
    bloomfieldHapoel.active !== 'hapoel-tel-aviv' ||
    bloomfieldHapoel.hasMaccabi ||
    bloomfieldHapoel.cards < 1 ||
    bloomfieldHapoel.launchIcons !== bloomfieldHapoel.cards ||
    bloomfieldHapoel.legacyShowPills !== 0
  ) {
    throw Error(`Bloomfield should default to Hapoel only with launch icons and no 3D show pill: ${JSON.stringify(bloomfieldHapoel)}`);
  }
  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-bloomfield-hapoel.png` });
  }
  await page.click('.ms-club-tab[data-club="maccabi-tel-aviv"]');
  await page.waitForSelector('.ms-club-tab.active[data-club="maccabi-tel-aviv"]', { timeout: 5_000 });
  const bloomfieldMaccabi = await page.evaluate(() => ({
    search: location.search,
    cards: document.querySelectorAll('.ms-exhibit-card').length,
    enterHref: document.querySelector('.ms-enter-3d')?.getAttribute('href') || '',
    hasHapoel: [...document.querySelectorAll('.ms-exhibit-club')].some((el) => el.textContent?.includes('הפועל')),
  }));
  if (
    !bloomfieldMaccabi.search.includes('club=maccabi-tel-aviv') ||
    bloomfieldMaccabi.cards !== 2 ||
    bloomfieldMaccabi.hasHapoel ||
    !bloomfieldMaccabi.enterHref.includes('tenant=maccabi')
  ) {
    throw Error(`Bloomfield Maccabi filter check failed: ${JSON.stringify(bloomfieldMaccabi)}`);
  }
  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-bloomfield-maccabi.png` });
  }

  // 4. Teddy Stadium detail view -> verify looping video preview plays -> click into 3D simulator
  await page.goto(`${base}/?venue=teddy`, { waitUntil: 'networkidle0', timeout: 30_000 });
  await page.waitForSelector('.ms-exhibit-card video.ms-exhibit-video', { timeout: 10_000 });
  await page.waitForFunction(
    () => {
      const v = document.querySelector('.ms-exhibit-card video.ms-exhibit-video');
      return !!v && v.readyState >= 2 && v.videoWidth > 0 && !v.paused;
    },
    { timeout: 15_000 },
  );
  if (process.env.CAPTURE_DIR) {
    await page.screenshot({ path: `${process.env.CAPTURE_DIR}/museum-teddy.png` });
  }

  const targetHref = await page.evaluate(() => document.querySelector('.ms-exhibit-card')?.getAttribute('href'));
  if (!targetHref) throw Error('Missing exhibit link on Teddy page');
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

  if (errors.length) throw Error(`Browser errors:\n${errors.join('\n')}`);

  console.log(
    `Museum OK: ${stadiumsState.stadiums} interactive crowded stadiums, ${teamsState.teams} teams, 0 broken posters, 0 Three.js chunks on /, 360° drag OK (${afterDrag.pos}), viewer enter OK`,
  );
} finally {
  await browser.close();
}
