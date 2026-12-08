import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const dist = new URL('../dist/', import.meta.url);
const entries = JSON.parse(fs.readFileSync(new URL('tifos/index.json', dist), 'utf8'));
const origin = process.env.OG_ORIGIN ?? 'https://tifo.shahar.blog';
const basePath = process.env.BASE_PATH ?? '/';

test('every tifo share route has a crawlable, opaque stadium card and title', async () => {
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
    assert.equal(imageURL.pathname, `${basePath}og/${entry.id}.png`, route);
    const imagePath = new URL(imageURL.pathname.slice(basePath.length), dist);
    assert.ok(fs.existsSync(imagePath), route);
    const card = await loadImage(fs.readFileSync(imagePath));
    assert.equal(card.width, 1200, route);
    assert.equal(card.height, 630, route);
    const canvas = createCanvas(1200, 630);
    const context = canvas.getContext('2d');
    context.drawImage(card, 0, 0);
    assert.equal(context.getImageData(5, 5, 1, 1).data[3], 255, route);
    const stand = context.getImageData(90, 130, 1020, 360).data;
    const colors = new Set();
    for (let pixel = 0; pixel < stand.length; pixel += 400) colors.add(`${stand[pixel]},${stand[pixel + 1]},${stand[pixel + 2]}`);
    assert.ok(colors.size > 4, `stadium and artwork should be visible: ${route}`);
    assert.ok(html.includes(`${basePath}assets/`), route);
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), route);
  }
});

test('reported blank and banner-only cards get distinct generated images', () => {
  const devil = fs.readFileSync(new URL('s/bloomfield/tifos/2026-27-r01-vs-beitar__devil/index.html', dist), 'utf8');
  const banner = fs.readFileSync(new URL('s/bloomfield/tifos/2026-27-r01-vs-beitar__1999/index.html', dist), 'utf8');
  const apart = fs.readFileSync(new URL('s/bloomfield/tifos/2025-26-tfarku-otam/index.html', dist), 'utf8');
  const balagan = fs.readFileSync(new URL('s/bloomfield/tifos/2026-27-r09-vs-maccabi-haifa/index.html', dist), 'utf8');
  for (const [html, id] of [[devil, '2026-27-r01-vs-beitar__devil'], [banner, '2026-27-r01-vs-beitar__1999'], [apart, '2025-26-tfarku-otam'], [balagan, '2026-27-r09-vs-maccabi-haifa']])
    assert.ok(html.includes(`${basePath}og/${id}.png`), id);
  assert.notEqual(devil.match(/og:image" content="([^"]+)/)[1], banner.match(/og:image" content="([^"]+)/)[1]);
  assert.equal(fs.readFileSync(new URL('404.html', dist), 'utf8'), fs.readFileSync(new URL('index.html', dist), 'utf8'));
});
