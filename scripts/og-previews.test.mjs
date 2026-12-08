import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
const entries = JSON.parse(fs.readFileSync(new URL('tifos/index.json', dist), 'utf8'));
const origin = process.env.OG_ORIGIN ?? 'https://tifo.shahar.blog';
const basePath = process.env.BASE_PATH ?? '/';

test('every tifo share route has its own crawlable artwork and title', () => {
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    const route = `s/${entry.stadium}/tifos/${entry.id}/index.html`;
    const html = fs.readFileSync(new URL(route, dist), 'utf8');
    const title = entry.title.en;
    assert.ok(html.includes(`property="og:title" content="${title} — Tifo Simulator"`), route);
    assert.ok(html.includes(`property="og:url" content="${origin}${basePath}${route.replace(/index\.html$/, '')}"`), route);
    const image = html.match(/property="og:image" content="([^\"]+)"/);
    assert.ok(image, route);
    const imageURL = new URL(image[1]);
    assert.equal(imageURL.origin, origin, route);
    assert.ok(imageURL.pathname.startsWith(`${basePath}tifos/`), route);
    assert.ok(fs.existsSync(new URL(imageURL.pathname.slice(basePath.length), dist)), route);
    assert.ok(html.includes(`${basePath}assets/`), route);
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), route);
  }
});

test('phase routes use their own artwork and leave the SPA fallback intact', () => {
  const devil = fs.readFileSync(new URL('s/bloomfield/tifos/2026-27-r01-vs-beitar__devil/index.html', dist), 'utf8');
  const banner = fs.readFileSync(new URL('s/bloomfield/tifos/2026-27-r01-vs-beitar__1999/index.html', dist), 'utf8');
  assert.match(devil, /og:image" content="[^"]*\/design\/devil\.png"/);
  assert.match(banner, /og:image" content="[^"]*\/design\/banner-1999\.png"/);
  assert.equal(fs.readFileSync(new URL('404.html', dist), 'utf8'), fs.readFileSync(new URL('index.html', dist), 'utf8'));
});
