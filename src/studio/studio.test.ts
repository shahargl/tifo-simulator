import assert from 'node:assert/strict';
import test from 'node:test';
import type { TifoBlueprint } from '../tifo/primitives/schema';
import { applyStudioOps } from './apply-ops';
import { extractSvgHexColors, sanitizeVectorGraphicSvg, sliceSvgViewBox } from './svg-mosaic';
import { clubPaletteFor, makeStarterPresets, type ResolveSpanFn } from './presets';
import { decodeBlueprintFromHash, encodeBlueprintForHash, parseBlueprintJson } from './share-link';

const stubResolveSpan: ResolveSpanFn = (stand, region) => ({
  stand,
  region: region ?? 'all',
  where: { blocks: region === 'left-half' ? ['A1', 'A2'] : region === 'right-half' ? ['A3', 'A4'] : ['A1', 'A2', 'A3', 'A4'] },
  seatCount: 1200,
  rowRange: [1, 30],
  entrancesInStand: ['E1', 'E2', 'E3', 'E4'],
  warnings: [],
});

function sampleBlueprint(): TifoBlueprint {
  return {
    schemaVersion: 1,
    stadium: 'sammy-ofer',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'תפאורת מכבי חיפה', en: 'Maccabi Haifa Tifo' },
    lighting: 'night',
    stands: ['north'],
    palette: [
      { id: 'primary', color: '#008c3c' },
      { id: 'secondary', color: '#f2efe9' },
      { id: 'accent', color: '#101810' },
    ],
    elements: [
      {
        id: 'manuela-1',
        kind: 'manuela',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          where: { spanU: [0.22, 0.78] },
          mount: 'vertical',
          heightM: 18,
          artwork: {
            source: 'text',
            text: 'אבי רן',
            textColor: '#f2efe9',
            backgroundColor: '#008c3c',
            borderColor: '#f2efe9',
            fontWeight: 'black',
          },
        },
      },
      {
        id: 'blob-banner',
        kind: 'dropBanner',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          where: { spanU: [0.1, 0.9] },
          artwork: {
            source: 'image',
            url: 'blob:http://localhost:5173/ephemeral-upload-id',
            fit: 'contain',
          },
        },
      },
    ],
  };
}

test('share-link compresses, strips ephemeral blob: URLs, and round-trips TifoBlueprint cleanly', async () => {
  const bp = sampleBlueprint();
  const { hash, strippedBlobCount } = await encodeBlueprintForHash(bp);
  assert.equal(strippedBlobCount, 1);
  assert.ok(hash.startsWith('#bp='), `expected #bp= prefix, got ${hash.slice(0, 12)}`);

  const decoded = await decodeBlueprintFromHash(hash);
  assert.ok(decoded, 'decoded blueprint must not be null');
  assert.equal(decoded.stadium, 'sammy-ofer');
  assert.equal(decoded.title.he, 'תפאורת מכבי חיפה');
  assert.equal(decoded.elements.length, 2);
  assert.equal(decoded.elements[0].proceduralBanner?.mount, 'vertical');
  assert.equal(decoded.elements[1].proceduralBanner?.artwork.source, 'text');
});

test('parseBlueprintJson rejects invalid JSON and bad schemas, accepts valid sanitized JSON', () => {
  assert.equal(parseBlueprintJson('').ok, false);
  assert.equal(parseBlueprintJson('{not json').ok, false);
  assert.equal(parseBlueprintJson('{"schemaVersion":99}').ok, false);

  const ok = parseBlueprintJson(JSON.stringify(sampleBlueprint()));
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.blueprint.elements[1].proceduralBanner?.artwork.source, 'text');
  }
});

test('makeStarterPresets enforces strict club isolation and club palettes per stadium', () => {
  const haifaPresets = makeStarterPresets('sammy-ofer', undefined);
  assert.ok(!haifaPresets.some((p) => p.id.startsWith('museum-')), 'Haifa must not show Bloomfield museum presets');
  assert.equal(clubPaletteFor('sammy-ofer').primary, '#008c3c');

  const teddyPresets = makeStarterPresets('teddy', undefined);
  assert.ok(!teddyPresets.some((p) => p.id.startsWith('museum-')), 'Teddy must not show Bloomfield museum presets');
  assert.equal(clubPaletteFor('teddy').primary, '#ffd100');

  const hapoelPresets = makeStarterPresets('bloomfield', 'hapoel');
  assert.ok(hapoelPresets.some((p) => p.id === 'museum-ultras-1999'));
  assert.ok(!hapoelPresets.some((p) => p.id === 'museum-maccabi-1906'));
  assert.equal(clubPaletteFor('bloomfield', 'hapoel').primary, '#d3121f');

  const maccabiPresets = makeStarterPresets('bloomfield', 'maccabi');
  assert.ok(maccabiPresets.some((p) => p.id === 'museum-maccabi-1906'));
  assert.ok(!maccabiPresets.some((p) => p.id === 'museum-ultras-1999'));
  assert.equal(clubPaletteFor('bloomfield', 'maccabi').primary, '#f5c400');
});

test('applyStudioOps executes scene, vertical manuela, seat pattern, pyro, and remove_elements deterministically', async () => {
  const club = clubPaletteFor('sammy-ofer');
  const start: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'sammy-ofer',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'נקי', en: 'Clean' },
    lighting: 'day',
    stands: ['north'],
    palette: [
      { id: 'primary', color: club.primary },
      { id: 'secondary', color: club.secondary },
      { id: 'accent', color: club.accent },
    ],
    elements: [],
  };

  const res = await applyStudioOps({
    current: start,
    club,
    resolveSpan: stubResolveSpan,
    ops: [
      { name: 'set_scene', args: { lighting: 'night', titleHe: 'לילה ירוק בסמי עופר' } },
      {
        name: 'upsert_banner',
        args: {
          id: 'hoist-1',
          kind: 'manuela',
          stand: 'north',
          region: 'center',
          mount: 'vertical',
          heightM: 20,
          text: 'מכבי חיפה',
        },
      },
      {
        name: 'upsert_seat_pattern',
        args: {
          id: 'cards-east',
          kind: 'cards',
          stand: 'east',
          region: 'all',
          mode: 'text',
          text: '1913',
        },
      },
      {
        name: 'upsert_pyro',
        args: {
          id: 'strobes-north',
          preset: 'strobes',
          stand: 'north',
          region: 'all',
          pattern: 'edges',
          count: 36,
          colorId: 'white',
        },
      },
    ],
  });

  assert.equal(res.blueprint.lighting, 'night');
  assert.equal(res.blueprint.title.he, 'לילה ירוק בסמי עופר');
  assert.equal(res.blueprint.elements.length, 3);
  assert.equal(res.blueprint.elements[0].proceduralBanner?.mount, 'vertical');
  assert.equal(res.blueprint.elements[0].proceduralBanner?.heightM, 20);
  assert.ok(res.blueprint.stands.includes('east'));
  assert.ok(res.summariesHe.length >= 4);

  const cleared = await applyStudioOps({
    current: res.blueprint,
    club,
    resolveSpan: stubResolveSpan,
    ops: [{ name: 'remove_elements', args: { stand: 'north' } }],
  });
  assert.equal(cleared.blueprint.elements.length, 1);
  assert.equal(cleared.blueprint.elements[0].id, 'cards-east');
});

test('upper-tier and lower-tier on Gate 7-8 coexist independently with distinct pyro types', async () => {
  const club = clubPaletteFor('bloomfield', 'hapoel');
  const tierResolveSpan: ResolveSpanFn = (stand, region) => ({
    stand,
    region: region ?? 'all',
    where: {
      blocks:
        region === 'upper-tier'
          ? ['419', '420', '421', '422']
          : region === 'lower-tier'
            ? ['319', '320', '321', '322']
            : ['319', '320', '321', '322', '419', '420', '421', '422'],
    },
    seatCount: 3000,
    rowRange: [1, 24],
    entrancesInStand: ['7', '8'],
    warnings: [],
  });

  const base: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    tenant: 'hapoel',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'שער 7-8 מפוצל', en: 'Split 7-8' },
    lighting: 'night',
    stands: ['east'],
    palette: [
      { id: 'primary', color: club.primary },
      { id: 'secondary', color: club.secondary },
      { id: 'accent', color: club.accent },
    ],
    elements: [],
  };

  const res = await applyStudioOps({
    current: base,
    club,
    resolveSpan: tierResolveSpan,
    ops: [
      {
        name: 'upsert_seat_pattern',
        args: { id: 'cards-78-lower', kind: 'cards', stand: 'east', region: 'lower-tier', mode: 'stripes' },
      },
      {
        name: 'upsert_seat_pattern',
        args: { id: 'cards-78-upper', kind: 'cards', stand: 'east', region: 'upper-tier', mode: 'checkerboard' },
      },
      {
        name: 'upsert_pyro',
        args: {
          id: 'flares-78-upper',
          stand: 'east',
          region: 'upper-tier',
          pattern: 'scattered',
          count: 100,
          preset: 'handFlares',
          colorId: 'primary',
        },
      },
      {
        name: 'upsert_smoke',
        args: {
          id: 'smoke-78-lower',
          stand: 'east',
          region: 'lower-tier',
          preset: 'smokeBombs',
          density: 0.8,
          emitters: 16,
          colorId: 'primary',
        },
      },
    ],
  });

  // Both Lower 7-8 and Upper 7-8 mosaics must coexist without deleting each other!
  const lowerCards = res.blueprint.elements.find((e) => e.id === 'cards-78-lower');
  const upperCards = res.blueprint.elements.find((e) => e.id === 'cards-78-upper');
  const upperFlares = res.blueprint.elements.find((e) => e.id === 'flares-78-upper');
  const lowerSmoke = res.blueprint.elements.find((e) => e.id === 'smoke-78-lower');

  assert.ok(lowerCards, 'Lower 7-8 cards must remain intact when Upper 7-8 cards are added');
  assert.ok(upperCards, 'Upper 7-8 cards must be added');
  assert.deepEqual(lowerCards.proceduralSeats?.where?.blocks, ['319', '320', '321', '322']);
  assert.deepEqual(upperCards.proceduralSeats?.where?.blocks, ['419', '420', '421', '422']);

  // Marine boat flares use FLARE_FS (handheld: false, colored flame) — NOT white strobes!
  assert.ok(upperFlares);
  assert.equal(upperFlares.placement?.handheld, false);
  assert.equal(upperFlares.placement?.strobe, undefined);
  assert.equal(upperFlares.colors?.[0], 'primary');
  assert.equal(upperFlares.placement?.count, 100);
  assert.deepEqual(upperFlares.placement?.blocks, ['419', '420', '421', '422']);

  // Smoke bombs stay on lower-tier with real emitters
  assert.ok(lowerSmoke);
  assert.equal(lowerSmoke.emitters, 16);
  assert.deepEqual(lowerSmoke.region?.blocks, ['319', '320', '321', '322']);
});

test('applyStudioOps supports pyro text formation (e.g. UH99 in center of Gate 4-5)', async () => {
  const club = clubPaletteFor('bloomfield', 'hapoel');
  const base: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    tenant: 'hapoel',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'UH99 באבוקות' },
    lighting: 'night',
    stands: ['north'],
    palette: [
      { id: 'primary', color: club.primary },
      { id: 'secondary', color: club.secondary },
      { id: 'accent', color: club.accent },
    ],
    elements: [],
  };
  const res = await applyStudioOps({
    current: base,
    club,
    resolveSpan: (stand) => ({
      stand,
      where: {},
      seatCount: 4000,
      rowRange: [1, 30],
      blocks: ['313', '314', '315', '316'],
      entrancesInStand: ['4', '5'],
      warnings: [],
    }),
    standLabels: { north: 'שער 4-5', east: 'שער 7-8', south: 'שער 10-11', west: 'שער 2-13' },
    ops: [
      {
        name: 'upsert_pyro',
        args: {
          id: 'flares-north',
          stand: 'north',
          region: 'all',
          pattern: 'text',
          shapeText: 'UH99',
          count: 100,
          preset: 'handFlares',
          colorId: 'primary',
        },
      },
    ],
  });

  const el = res.blueprint.elements.find((e) => e.id === 'flares-north');
  assert.ok(el);
  assert.equal(el.placement?.pattern, 'text');
  assert.equal(el.placement?.shapeText, 'UH99');
  assert.equal(el.placement?.count, 100);
  assert.ok(
    res.summariesHe[0]?.includes('בצורת "UH99"'),
    `Expected Hebrew badge to show text formation, got: ${res.summariesHe[0]}`,
  );
});

test('applyStudioOps converts an existing Manuela image into a photo card mosaic on Gate 7-8 even without re-attaching', async () => {
  const club = clubPaletteFor('bloomfield', 'hapoel');
  const base: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    tenant: 'hapoel',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'מנואלה לתמונה בפלקטים' },
    lighting: 'night',
    stands: ['north'],
    palette: [
      { id: 'primary', color: club.primary },
      { id: 'secondary', color: club.secondary },
      { id: 'accent', color: club.accent },
    ],
    elements: [
      {
        id: 'manuela-north',
        kind: 'manuela',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          mount: 'vertical',
          heightM: 18,
          artwork: { source: 'image', url: 'blob:http://localhost/manuela-photo', fit: 'contain', style: 'handPainted', cutout: true },
        },
      },
    ],
  };

  let capturedUrl = '';
  const res = await applyStudioOps({
    current: base,
    club,
    resolveSpan: (stand) => ({
      stand,
      region: 'all',
      where: {},
      seatCount: 6000,
      rowRange: [1, 32],
      entrancesInStand: ['7', '8'],
      warnings: [],
    }),
    standLabels: { north: 'שער 4-5', east: 'שער 7-8', south: 'שער 10-11', west: 'שער 2-13' },
    attachedImage: null,
    imageToMosaic: async (url, palette) => {
      capturedUrl = url;
      return {
        grid: {
          width: 4,
          height: 4,
          palette: ['primary', 'mosaic_0', 'mosaic_1'],
          runs: [[0, 4], [1, 6], [2, 6]],
        },
        mergedPalette: [
          ...palette,
          { id: 'mosaic_0', color: '#e5b899' },
          { id: 'mosaic_1', color: '#3b281c' },
        ],
      };
    },
    ops: [
      { name: 'remove_elements', args: { ids: ['manuela-north'] } },
      {
        name: 'upsert_seat_pattern',
        args: {
          id: 'cards-east',
          kind: 'cards',
          stand: 'east',
          region: 'all',
          mode: 'attachedImageMosaic',
        },
      },
    ],
  });

  assert.equal(capturedUrl, 'blob:http://localhost/manuela-photo', 'Must reuse Manuela image URL even after remove_elements runs first');
  assert.equal(res.blueprint.elements.some((e) => e.id === 'manuela-north'), false);
  const cards = res.blueprint.elements.find((e) => e.id === 'cards-east');
  assert.ok(cards?.proceduralSeats?.mode === 'rleMosaic', 'Must produce rleMosaic, NOT solid color fallback');
  assert.ok(res.blueprint.palette.some((p) => p.id === 'mosaic_0'), 'Must merge photo mosaic colors into blueprint palette');
  assert.ok(res.summariesHe.some((s) => s.includes('פסיפס תמונה')), `Expected פסיפס תמונה badge, got: ${res.summariesHe.join(', ')}`);
});

test('applyStudioOps forwards Vision cropRect/skipCutout and registers custom hex flare colors on Sammy Ofer', async () => {
  const haifa = clubPaletteFor('sammy-ofer', undefined);
  const start = makeStarterPresets('sammy-ofer', undefined)
    .find((p) => p.id === 'clean-canvas')!
    .build({
      stadium: 'sammy-ofer',
      geometryVersion: 'test-geo',
      stand: 'north',
      availableStands: ['north', 'east', 'south', 'west'],
      resolveSpan: (_st, reg) => ({
        stand: 'north',
        region: reg,
        where: { blocks: ['N1', 'N2'] },
        seatCount: 4000,
        rowRange: [1, 30] as [number, number],
        entrancesInStand: ['N1', 'N2'],
        warnings: [],
      }),
    });

  let receivedOpts: { cropRect?: readonly [number, number, number, number]; skipCutout?: boolean } | undefined;
  const res = await applyStudioOps({
    current: start,
    club: haifa,
    resolveSpan: (_st, reg) => ({
      stand: 'north',
      region: reg,
      where: { blocks: ['N1', 'N2'] },
      seatCount: 4000,
      rowRange: [1, 30] as [number, number],
      entrancesInStand: ['N1', 'N2'],
      warnings: [],
    }),
    attachedImage: {
      id: 'img-haifa',
      name: 'haifa-skull.png',
      blobUrl: 'blob:http://localhost/haifa-skull',
      width: 1024,
      height: 768,
      sizeBytes: 120_000,
    },
    imageToMosaic: async (_url, palette, _c, _r, _a, opts) => {
      receivedOpts = opts;
      return {
        grid: {
          width: 4,
          height: 4,
          palette: ['primary', 'mosaic_0'],
          runs: [[0, 8], [1, 8]],
        },
        mergedPalette: [...palette, { id: 'mosaic_0', color: '#1b1d1b' }],
      };
    },
    ops: [
      {
        name: 'upsert_seat_pattern',
        args: {
          id: 'cards-north',
          kind: 'cards',
          stand: 'north',
          region: 'all',
          mode: 'attachedImageMosaic',
          cropRect: [0.05, 0.24, 0.85, 0.72],
          skipCutout: true,
        },
      },
      {
        name: 'upsert_pyro',
        args: {
          id: 'flares-eyes',
          stand: 'north',
          region: 'center',
          pattern: 'scattered',
          count: 28,
          preset: 'handFlares',
          colorId: '#ff2e12',
        },
      },
    ],
  });

  assert.deepEqual(receivedOpts?.cropRect, [0.05, 0.24, 0.85, 0.72]);
  assert.equal(receivedOpts?.skipCutout, true);
  assert.equal(res.blueprint.palette[0].color, '#008c3c', 'Sammy Ofer primary must remain Maccabi Haifa green');
  assert.ok(res.blueprint.palette.some((p) => p.color === '#ff2e12'), 'Custom orange-red flare color must be registered in palette');
  const pyro = res.blueprint.elements.find((e) => e.id === 'flares-eyes');
  assert.equal(pyro?.colors?.[0], 'pyro_ff2e12');
});

test('sanitizeVectorGraphicSvg strips scripts/handlers and preserves pure geometric SVG card colors', () => {
  const dirty = '```svg\n<svg viewBox="0 0 300 100"><script>alert(1)</script><rect width="300" height="100" fill="#008c3c" onclick="evil()"/><circle cx="150" cy="50" r="30" fill="#111111"/><ellipse cx="150" cy="56" rx="22" ry="18" fill="#f3dfad"/><ellipse cx="150" cy="70" rx="10" ry="5" fill="#df6b9e"/></svg>\n```';
  const clean = sanitizeVectorGraphicSvg(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.ok(clean.includes('xmlns="http://www.w3.org/2000/svg"'));
  const hexes = extractSvgHexColors(clean);
  assert.deepEqual(hexes, ['#008c3c', '#111111', '#f3dfad', '#df6b9e']);
  const sliced = sliceSvgViewBox(clean, [30.4, 42.5, 234, 15]);
  assert.ok(sliced.includes('viewBox="30.4 42.5 234 15"'));
});

test('applyStudioOps dynamically generates balcony fascia strip & timed multi-stage show from any vectorGraphic SVG', async () => {
  const club = clubPaletteFor('sammy-ofer');
  const base: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'sammy-ofer',
    stadiumGeometryVersion: 'test-geom-v1',
    title: { he: 'תפאורה דינמית' },
    lighting: 'night',
    stands: ['north'],
    palette: [
      { id: 'primary', color: club.primary },
      { id: 'secondary', color: club.secondary },
      { id: 'accent', color: club.accent },
    ],
    elements: [],
  };
  const sampleSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><rect width="300" height="100" fill="#008c3c"/><circle cx="150" cy="50" r="35" fill="#111111"/></svg>';

  const res = await applyStudioOps({
    current: base,
    club,
    resolveSpan: () => ({
      stand: 'north',
      where: {},
      rowRange: [1, 40],
      entrancesInStand: [],
      warnings: [],
      descriptionHe: 'היציע',
      seatCount: 9000,
    }),
    resolveBalconyFascia: () => ({
      blocks: ['204', '205', '206', '207', '208', '209', '210', '211'],
      heightM: 2.85,
      bottomOffsetM: -2.65,
      inFrontM: 2.15,
      viewBox: [30.4, 42.5, 234, 15],
    }),
    svgToMosaic: async (_svg, palette) => ({
      grid: { width: 4, height: 4, palette: ['primary', 'mosaic_0'], runs: [[0, 8], [1, 8]] },
      mergedPalette: [...palette, { id: 'mosaic_0', color: '#111111' }],
    }),
    ops: [
      {
        name: 'upsert_seat_pattern',
        args: {
          id: 'cards-north',
          kind: 'cards',
          stand: 'north',
          region: 'all',
          mode: 'vectorGraphic',
          svg: sampleSvg,
          includeBalconyStrip: true,
        },
      },
      {
        name: 'upsert_pyro',
        args: {
          id: 'flares-eyes',
          stand: 'north',
          region: 'lower-tier',
          pattern: 'points',
          points: [[0.43, 0.96], [0.57, 0.96]],
          count: 10,
          preset: 'handFlares',
          colorId: '#ff2e00',
          from: 5,
          to: 30,
        },
      },
    ],
  });

  const strip = res.blueprint.elements.find((e) => e.id === 'cards-north-balcony-strip');
  assert.ok(strip, 'Should automatically synthesize matching upper-tier balcony strip from SVG');
  assert.equal(strip.proceduralBanner?.artwork.source, 'svg');
  if (strip.proceduralBanner?.artwork.source === 'svg') {
    assert.ok(strip.proceduralBanner.artwork.svg.includes('viewBox="30.4 42.5 234 15"'));
  }
  assert.ok(res.blueprint.show, 'Timed pyro (from: 5) should auto-create a 2-stage show timeline');
  assert.equal(res.blueprint.show?.chapters?.length, 2);
  const pyro = res.blueprint.elements.find((e) => e.id === 'flares-eyes');
  assert.equal(pyro?.from, 5);
  assert.deepEqual(pyro?.placement?.points, [[0.43, 0.96], [0.57, 0.96]]);
});
