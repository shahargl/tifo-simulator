// node --import tsx --test src/asset-library/inventory.test.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {extendCatalog} from './inventory.ts';

const root = new URL('../../', import.meta.url);
const json = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const curated = json('public/asset-library/catalog.json').assets;
const bank = json('asset-sources/web/index.json');
const shirts = json('public/supporter-wear/shirts/manifest.json').shirts;
const accessories = json('public/supporter-wear/accessories/sources.json').items;
const ids = items => items.map(item => item.id);

test('all bank records and all source photos survive once, with exact attribution', () => {
  const {assets, aliases} = extendCatalog(curated);
  const byId = new Map(assets.map(a => [a.id, a]));
  const represented = new Set(), paths = new Set();
  for (const [kind, items] of Object.entries(bank.categories)) {
    for (const item of items) {
      const a = byId.get(aliases.get(item.id) ?? item.id);
      assert.equal(a?.kind, kind, item.id);
      assert.ok(!represented.has(a.id), `accidentally merged bank designs: ${item.id}`);
      represented.add(a.id);
      assert.deepEqual(a.photos, item.images.map(i => ({
        path: i.file, url: i.imageUrl, page: i.sourcePage, credit: i.credit, rights: i.rights,
        view: i.view, width: i.width, height: i.height,
      })));
      for (const p of a.photos) {
        assert.match(p.url, /^https?:\/\//);
        assert.match(p.page, /^https?:\/\//);
        paths.add(p.path);
      }
    }
  }
  const preparedIds=new Set([...curated,...shirts,...accessories].map(a=>aliases.get(a.id)??a.id));
  assert.equal(assets.length, new Set([...preparedIds,...represented]).size);
  assert.equal(byId.size, assets.length);
  assert.equal(represented.size, bank.entryCount);
  assert.equal(paths.size, bank.uniqueImageCount);
  assert.deepEqual(new Set(assets.map(a => a.kind)), new Set([...Object.keys(bank.categories),...curated.map(a=>a.kind)]));
  assert.deepEqual(ids(assets.filter(a=>a.collection==='reference')).sort(),[...represented].filter(id=>!preparedIds.has(id)).sort());
  assert.equal(assets.filter(a => a.artwork && a.reference).length, curated.length);
});

test('wearables use the active stadium IDs, without fabricating source crops or texture templates', () => {
  const {assets} = extendCatalog(curated);
  const worn = assets.filter(a => a.wearable);
  assert.deepEqual(new Set(ids(worn)), new Set(ids([...shirts, ...accessories])));
  assert.equal(worn.filter(a => a.wearable === 'shirt').length, shirts.length);
  assert.equal(worn.filter(a => a.wearable === 'beanie').length, 1);
  assert.equal(worn.filter(a => a.wearable === 'scarf').length, 2);
  for (const asset of assets.filter(a => !ids(curated).includes(a.id))) {
    for (const key of ['artwork', 'reference', 'texture']) assert.ok(!(key in asset), `${asset.id}.${key}`);
    assert.ok(asset.photos.length);
    if (asset.wearable) assert.equal(asset.collection, 'wearable');
  }
});

test('only proven aliases resolve, in one hop, without changing any curated comparison or URL', () => {
  const {assets, aliases} = extendCatalog(curated);
  assert.deepEqual(aliases, new Map([
    ['uh-shop-against-the-scum-red', 'uh-against-the-scum-red'],
    ['ultras-hapoel-devil-wordmark', 'uh-long-devil-wordmark'],
    ['uh-archive-2009-2010-ten-years-shirt', 'uh-ten-years-black'],
    ['uh-archive-2009-2010-red-army-star', 'uh-red-army-star'],
  ]));
  const canonical = new Set(ids(assets));
  for (const [from, to] of aliases) {
    assert.ok(!canonical.has(from) && canonical.has(to) && !aliases.has(to));
  }
  for (const [i, original] of curated.entries()) {
    for (const key of Object.keys(original)) assert.deepEqual(assets[i][key], original[key]);
  }
  assert.equal(assets.find(a => a.id === 'uh-against-the-scum-red').photos.length, 7);
  assert.equal(assets.find(a => a.id === 'uh-long-devil-wordmark').photos.length, 3);
  // Two cloths from the same portrait, two historically different twin crest
  // layouts, the short U–H banner, and two archive bucket hat colourways.
  for (const id of ['hapoel-red-athlete-flag', 'uh-twin-crest-capo', 'uh-twin-crest-home-rail',
    'uh-devil-travel-banner', 'uh-archive-2008-2009-embroidered-bucket-red', 'uh-archive-2008-2009-embroidered-bucket-black']) {
    assert.ok(canonical.has(id), id);
  }
});

test('runtime curation wins without guessing identities or mutating input', () => {
  const logo = 'ultras-hapoel-devil-wordmark', old = 'uh-long-devil-wordmark';
  const fixture = [
    {...curated.find(a => a.id === old), id: logo},
    {...curated.find(a => a.id === old), id: 'another-independent-banner'},
  ];
  const before = structuredClone(fixture);
  const first = extendCatalog(fixture);
  assert.deepEqual(first, extendCatalog(fixture));
  assert.deepEqual(fixture, before);
  assert.equal(first.aliases.get(old), logo);
  assert.equal(first.assets[0].photos.length, 3);
  assert.equal(first.assets[1].photos, undefined); // Identical name, provenance, source image hash: still not an ID match.
  const noCurated = extendCatalog([]);
  assert.equal(noCurated.assets.length, 125);
  assert.equal(noCurated.aliases.get(old), logo);
  assert.equal(noCurated.assets.find(a => a.id === logo).artwork, undefined);
  assert.throws(() => extendCatalog([fixture[0], fixture[0]]), /duplicate curated ID/);
  assert.throws(() => extendCatalog([fixture[0], {...fixture[0], id: old}]), /conflicting curated asset/);
});

function fixtureSources() {
  return {
    categories: {shirt: [structuredClone(bank.categories.shirt[0])]},
    shirts: [shirts[0]], recipes: json('tools/supporter-wear/shirts.json'),
    accessories: [], sameDesign: [],
  };
}
test('a stale checksum, wrong path, ambiguous ID or unsafe photo link cannot silently join records', () => {
  for (const [change, error] of [
    [s => s.recipes.sources['shop-front'].sha256 = '0'.repeat(64), /unverified source/],
    [s => s.recipes.sources['shop-back'].provenance = 'asset-sources/web/club/shirt/manifest.json', /unverified source/],
    [s => s.categories.shirt.push(s.categories.shirt[0]), /duplicate bank ID/],
    [s => s.categories.shirt.push({...s.categories.shirt[0], id: 'other'}), /ambiguous source ID/],
    [s => s.categories.shirt[0].images[0].file = '../outside.jpg', /unsafe bank-relative path/],
    [s => s.categories.shirt[0].images[0].imageUrl = 'data:image/jpeg;base64,abc', /invalid publisher URL/],
    [s => s.categories.shirt[0].images[0].sourcePage = 'file:///local', /invalid publisher URL/],
  ]) {
    const sources = fixtureSources();
    change(sources);
    assert.throws(() => extendCatalog([], sources), error);
  }
});

test('the gallery build defers bank metadata and imports no research images', async () => {
  const [result] = await build({root: fileURLToPath(root), configFile: false, publicDir: false, logLevel: 'silent',
    build: {write: false, lib: {entry: 'src/asset-library/index.ts', formats: ['es']}}});
  const chunks = result.output.filter(o => o.type === 'chunk');
  const metadataChunk = chunks.find(c => Object.keys(c.modules).some(m => m.endsWith('/asset-sources/web/index.json')));
  assert.ok(metadataChunk, 'missing inventory metadata');
  const byFile = new Map(chunks.map(c => [c.fileName, c]));
  const initial = new Set();
  function visit(chunk) {
    if (!chunk || initial.has(chunk.fileName)) return;
    initial.add(chunk.fileName);
    for (const id of chunk.imports) visit(byFile.get(id));
  }
  for (const chunk of chunks.filter(c => c.isEntry)) visit(chunk);
  assert.ok(!initial.has(metadataChunk.fileName), 'opening the stadium eagerly loaded the reference bank');
  for (const chunk of chunks) {
    for (const id of Object.keys(chunk.modules).filter(id => id.includes('/asset-sources/'))) {
      assert.match(id, /\.json$/, `bundled raw research: ${id}`);
    }
  }
});
