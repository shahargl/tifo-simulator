import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildSeatStore, type SeatPlanFile } from '../../geometry/seatplan';
import { detectVomitories } from '../../geometry/vomitories';
import type { StadiumSpec } from '../../spec/types';
import { isAllowedTextureUrl } from './asset-policy';
import { buildProceduralBannerMesh } from './banner-mesh';
import { compileBlueprint } from './compiler';
import { stadiumGeometryVersion } from './geometry-version';
import { applyHandPaintedTifoFilter, cutoutSubjectRgba, stripLetterboxBounds, tightOpaqueBounds } from './manuela-artwork';
import {
  createPyroPreset,
  createSmokePreset,
  STUDIO_CAPS,
  type TifoBlueprint,
  tifoBlueprintSchema,
} from './schema';
import { buildProceduralSeatDesign, decodeRleMosaicGrid, detectSeatTierBands, quantizePixelsToRleGrid, splitSeatTextLines } from './seat-pattern';
import { extractStadiumAIContext, resolveSpanQuery, resolveWhereSeats, samplePyroSeats } from './stand-address';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function loadRealStadium(id: string) {
  const dir = path.join(ROOT, 'stadiums', id);
  const spec = JSON.parse(fs.readFileSync(path.join(dir, 'stadium.json'), 'utf8')) as StadiumSpec;
  const plan = JSON.parse(fs.readFileSync(path.join(dir, spec.seatPlan.file), 'utf8')) as SeatPlanFile;
  const store = buildSeatStore(spec, plan);
  const vomitories = detectVomitories(spec, store);
  return { spec, store, vomitories };
}

test('stadiumGeometryVersion is deterministic across runs', () => {
  const { spec, store } = loadRealStadium('bloomfield');
  const v1 = stadiumGeometryVersion(spec, store);
  const v2 = stadiumGeometryVersion(spec, store);
  assert.equal(v1, v2);
  assert.match(v1, /^bloomfield@[\w-]+#[0-9a-f]{8}$/);
});

test('resolveSpanQuery resolves left-half, right-half, center and all across real stadiums', () => {
  for (const id of ['bloomfield', 'teddy', 'sammy-ofer']) {
    const { spec, store, vomitories } = loadRealStadium(id);
    const all = resolveSpanQuery(store, vomitories, 'north', 'all');
    const left = resolveSpanQuery(store, vomitories, 'north', 'left-half');
    const right = resolveSpanQuery(store, vomitories, 'north', 'right-half');
    const center = resolveSpanQuery(store, vomitories, 'north', 'center');

    assert.ok(all.seatCount > 500, `${id} north stand should have >500 seats`);
    assert.ok(left.seatCount > 100 && left.seatCount < all.seatCount, `${id} left-half should be a proper subset`);
    assert.ok(right.seatCount > 100 && right.seatCount < all.seatCount, `${id} right-half should be a proper subset`);
    assert.ok(center.seatCount > 50, `${id} center should have seats`);
    assert.ok((left.where.blocks?.length ?? 0) > 0, `${id} left-half resolves to concrete block names`);

    const aiCtx = extractStadiumAIContext(spec, store, vomitories, stadiumGeometryVersion(spec, store), ['red-shirt', 'white-shirt']);
    assert.equal(aiCtx.stadiumId, id);
    assert.equal(aiCtx.stands.length, 4);
  }
});

test('procedural frontBanner and dropBanner on half of Bloomfield Gates 4-5 have valid pitch-facing geometry', () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const half45 = resolveSpanQuery(store, vomitories, 'north', 'left-half');

  const front = buildProceduralBannerMesh(spec, store, vomitories, 'half-front', 'frontBanner', {
    stand: 'north',
    where: half45.where,
    heightM: 2.8,
    artwork: { source: 'text', text: 'הפועל תל אביב', textColor: '#ffffff', backgroundColor: '#c8102e', fontWeight: 'black' },
  });
  const drop = buildProceduralBannerMesh(spec, store, vomitories, 'half-drop', 'dropBanner', {
    stand: 'north',
    where: half45.where,
    rows: [1, 18],
    artwork: { source: 'stripes', colors: ['#c8102e', '#ffffff'], orientation: 'vertical', stripes: 5 },
  });

  for (const [label, res] of [
    ['frontBanner', front],
    ['dropBanner', drop],
  ] as const) {
    assert.ok(res.mesh, `${label} mesh should compile`);
    const m = res.mesh!;
    assert.ok(m.positions.length >= 48 && m.indices.length >= 18, `${label} should have real subdivided grid`);
    assert.ok(m.positions.every(Number.isFinite), `${label} vertices must be finite`);
    assert.ok(m.uvs.every((v) => v >= -1e-6 && v <= 1 + 1e-6), `${label} UVs must stay in [0,1]`);
    assert.ok((m.support ?? []).some((s) => s > 0.8), `${label} should mark held edge support > 0.8`);

    // Every single triangle normal must face the viewer on the pitch (and for sloped dropBanners,
    // face UP & pitchward toward the broadcast camera rather than downward into the concrete seats).
    const viewY = label === 'dropBanner' ? 35 : 0;
    for (let t = 0; t < m.indices.length; t += 3) {
      const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2];
      const ax = m.positions[a * 3], ay = m.positions[a * 3 + 1], az = m.positions[a * 3 + 2];
      const abx = m.positions[b * 3] - ax, aby = m.positions[b * 3 + 1] - ay, abz = m.positions[b * 3 + 2] - az;
      const acx = m.positions[c * 3] - ax, acy = m.positions[c * 3 + 1] - ay, acz = m.positions[c * 3 + 2] - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const dot = nx * -ax + ny * (viewY - ay) + nz * -az;
      assert.ok(dot >= -1e-4, `${label} triangle ${t / 3} normal should face pitch/viewer (dot=${dot})`);
      if (label === 'dropBanner') {
        assert.ok(ny >= -1e-4, `dropBanner triangle ${t / 3} normal must not point downward (ny=${ny})`);
      }
    }
  }
});

test('RLE imageMosaic quantization & seat assignment is deterministic', () => {
  const { store, vomitories } = loadRealStadium('bloomfield');
  const palette = [
    { id: 'red', color: '#c8102e' },
    { id: 'white', color: '#ffffff' },
  ];
  const w = 16, h = 8;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const isRed = x < w / 2;
      rgba[o] = isRed ? 200 : 250;
      rgba[o + 1] = isRed ? 20 : 250;
      rgba[o + 2] = isRed ? 40 : 250;
      rgba[o + 3] = 255;
    }
  }
  const grid = quantizePixelsToRleGrid(rgba, w, h, palette);
  const decoded = decodeRleMosaicGrid(grid);
  assert.equal(decoded.length, w * h);
  assert.equal(decoded[0], 0);
  assert.equal(decoded[w - 1], 1);

  const half = resolveSpanQuery(store, vomitories, 'north', 'all');
  const r1 = buildProceduralSeatDesign(store, vomitories, palette, {
    mode: 'rleMosaic',
    stand: 'north',
    where: half.where,
    grid,
  });
  const r2 = buildProceduralSeatDesign(store, vomitories, palette, {
    mode: 'rleMosaic',
    stand: 'north',
    where: half.where,
    grid,
  });
  assert.ok(r1.design && r1.seatCount > 500);
  assert.deepEqual(r1.design, r2.design);
});

test('asset-policy blocks arbitrary external URLs and allows bucket origin + repo paths', () => {
  const opts = { assetOrigin: 'https://abc123.supabase.co', allowBlob: false };
  assert.equal(isAllowedTextureUrl('https://evil.example/tracker.png', opts), false);
  assert.equal(isAllowedTextureUrl('http://abc123.supabase.co/storage/v1/object/public/tifo-assets/a.webp', opts), false);
  assert.equal(isAllowedTextureUrl('https://abc123.supabase.co/storage/v1/object/public/tifo-assets/a.webp', opts), true);
  assert.equal(isAllowedTextureUrl('blob:https://tifo.shahar.blog/123', opts), false);
  assert.equal(isAllowedTextureUrl('blob:https://tifo.shahar.blog/123', { ...opts, allowBlob: true }), true);
  assert.equal(isAllowedTextureUrl('/tifos/2026-27-gate5/design/a.png', opts), true);
  assert.equal(isAllowedTextureUrl('/tifos/../etc/passwd', opts), false);
});

test('compileBlueprint compiles a full multi-primitive blueprint and enforces safety caps', async () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const geomVersion = stadiumGeometryVersion(spec, store);
  const leftHalf = resolveSpanQuery(store, vomitories, 'north', 'left-half');
  const allNorth = resolveSpanQuery(store, vomitories, 'north', 'all');

  const bp: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    stadiumGeometryVersion: geomVersion,
    lighting: 'night',
    title: { he: 'בדיקת סטודיו · שער 4-5', en: 'Studio Test · Gate 4-5' },
    stands: ['north'],
    palette: [
      { id: 'red', color: '#c8102e' },
      { id: 'white', color: '#ffffff' },
    ],
    elements: [
      {
        id: 'front-left',
        kind: 'frontBanner',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          where: leftHalf.where,
          heightM: 2.8,
          artwork: { source: 'text', text: 'אולטראס הפועל', textColor: '#ffffff', backgroundColor: '#c8102e', fontWeight: 'black' },
        },
      },
      {
        id: 'flags-checker',
        kind: 'handFlags',
        stand: 'north',
        colors: ['red', 'white'],
        proceduralSeats: {
          mode: 'checkerboard',
          stand: 'north',
          where: allNorth.where,
          colorIds: ['red', 'white'],
          cols: 10,
          rowsCount: 4,
        },
      },
      createPyroPreset({ id: 'flares-row1', preset: 'handFlares', stand: 'north', where: allNorth.where, row: 1, count: 24, colorId: 'red' }),
      createSmokePreset({ id: 'smoke-row1', preset: 'flareSmoke', stand: 'north', where: allNorth.where, litBy: ['flares-row1'], colorId: 'white' }),
    ],
  };

  const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  assert.equal(compiled.stats.bannerCount, 1);
  assert.equal(compiled.stats.seatMapCount, 1);
  assert.ok(compiled.stats.totalMappedSeats > 1000);
  assert.equal(compiled.warnings.length, 0);
  assert.equal(compiled.loaded.spec.elements.length, 4);

  // Abusive flare count exceeds STUDIO_CAPS.maxTotalFlares and must fail schema validation
  const abusive: TifoBlueprint = {
    ...bp,
    elements: [
      createPyroPreset({ id: 'p1', preset: 'handFlares', stand: 'north', count: STUDIO_CAPS.maxFlaresPerElement }),
      createPyroPreset({ id: 'p2', preset: 'handFlares', stand: 'east', count: STUDIO_CAPS.maxFlaresPerElement }),
      createPyroPreset({ id: 'p3', preset: 'handFlares', stand: 'south', count: STUDIO_CAPS.maxFlaresPerElement }),
      createPyroPreset({ id: 'p4', preset: 'handFlares', stand: 'west', count: 10 }),
    ],
  };
  assert.equal(tifoBlueprintSchema.safeParse(abusive).success, false);
});

test('compiler separates marine boat flares (colored flame + auto lit smoke) from white strobes', async () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const upperEast = resolveSpanQuery(store, vomitories, 'east', 'upper-tier');
  const lowerEast = resolveSpanQuery(store, vomitories, 'east', 'lower-tier');
  assert.ok(upperEast.where.blocks?.length && lowerEast.where.blocks?.length);

  const bp: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    stadiumGeometryVersion: stadiumGeometryVersion(spec, store),
    title: { he: 'בדיקת 4 סוגי פירו', en: '4 Pyro Types Test' },
    lighting: 'night',
    stands: ['east'],
    palette: [
      { id: 'primary', color: '#d3121f' },
      { id: 'secondary', color: '#f2efe9' },
      { id: 'accent', color: '#1c1a1d' },
    ],
    elements: [
      createPyroPreset({
        id: 'marine-upper',
        preset: 'handFlares',
        stand: 'east',
        where: upperEast.where,
        pattern: 'scattered',
        count: 60,
        colorId: 'primary',
      }),
      createPyroPreset({
        id: 'strobes-lower',
        preset: 'strobes',
        stand: 'east',
        where: lowerEast.where,
        pattern: 'edges',
        count: 24,
        colorId: 'white',
      }),
    ],
  };

  const res = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  const marine = res.loaded.spec.elements.find((e) => e.id === 'marine-upper');
  const autoSmoke = res.loaded.spec.elements.find((e) => e.id === '__flare-smoke-marine-upper');
  const strobes = res.loaded.spec.elements.find((e) => e.id === 'strobes-lower');

  assert.ok(marine?.placement && marine.placement.handheld === true && !marine.placement.strobe, 'Marine flares must render via handheld flame tongue + sparks + wisps shader');
  assert.ok(autoSmoke && autoSmoke.kind === 'smoke' && autoSmoke.litBy?.includes('marine-upper') && autoSmoke.colors?.[0] === '__flare-smoke-pale', 'Marine flares must auto-pair pale smoke lit from beneath');
  assert.ok(strobes?.placement && strobes.placement.handheld === true && strobes.placement.strobe, 'Strobes must render via handheld blinking white flash');
});

test('samplePyroSeats covers full width (front-line) and both wings vertically (edges) on Bloomfield North', async () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const allNorth = resolveSpanQuery(store, vomitories, 'north', 'all');

  const frontLine = samplePyroSeats(store, vomitories, 'north', allNorth.where, 'front-line', 36);
  const edges = samplePyroSeats(store, vomitories, 'north', allNorth.where, 'edges', 48);
  const topRow = samplePyroSeats(store, vomitories, 'north', allNorth.where, 'top-row', 28);
  const perimeter = samplePyroSeats(store, vomitories, 'north', allNorth.where, 'perimeter', 48);

  assert.ok(frontLine.length >= 24, `front-line should span across the stand, got ${frontLine.length}`);
  assert.ok(edges.length >= 36, `edges should populate both left and right wings, got ${edges.length}`);
  assert.ok(topRow.length >= 20, `top-row should span top rows, got ${topRow.length}`);
  assert.ok(perimeter.length >= 32, `perimeter should frame the stand, got ${perimeter.length}`);

  // Verify front-line includes outer upper wing blocks (e.g. 311/312/318) rather than only lower center row 1
  const frontBlocks = new Set(frontLine.map((s) => s.split('-')[0]));
  assert.ok(frontBlocks.size >= 6, `expected front-line across >=6 blocks, got ${[...frontBlocks].join(',')}`);

  // Verify compileBlueprint resolves placement.pattern into concrete placement.seats
  const bp: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    stadiumGeometryVersion: stadiumGeometryVersion(spec, store),
    lighting: 'night',
    title: { he: 'בדיקת פלאשים בקצוות' },
    stands: ['north'],
    palette: [
      { id: 'primary', color: '#c8102e' },
      { id: 'secondary', color: '#ffffff' },
    ],
    elements: [
      createPyroPreset({ id: 'strobes-edges', preset: 'strobes', stand: 'north', pattern: 'edges', count: 48, colorId: 'white' }),
    ],
  };
  const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  const strobesEl = compiled.loaded.spec.elements.find((e) => e.id === 'strobes-edges');
  assert.ok(strobesEl?.placement?.seats && strobesEl.placement.seats.length >= 36);
  assert.ok(compiled.loaded.spec.palette.some((p) => p.id === 'white' && p.color === '#ffffff'));
});

test('seat text layout splits multi-word Hebrew phrases into 2 balanced lines and detects two-tier concourses', () => {
  assert.deepEqual(splitSeatTextLines('הפועל תל אביב', false), ['הפועל', 'תל אביב']);
  assert.deepEqual(splitSeatTextLines('מכבי חיפה', true), ['מכבי', 'חיפה']);
  assert.deepEqual(splitSeatTextLines('1923', true), ['1923']);

  // Sammy Ofer North (Avi Ran) is a real two-tier stand — detectSeatTierBands must separate upper & lower tiers
  const sammy = loadRealStadium('sammy-ofer');
  const sel = resolveWhereSeats(sammy.store, sammy.vomitories, 'north');
  const tiers = detectSeatTierBands(sammy.store, sel.seats, sel.minY, sel.maxY - sel.minY);
  assert.equal(tiers.length, 2, `Expected 2 tier bands on Sammy Ofer North, got ${tiers.length}`);
  assert.ok(tiers[0].vLo > tiers[1].vHi, 'Upper tier must sit cleanly above the concourse gap');
});

test('samplePyroSeats pattern="text" spells UH99 in centered distinct seats and compiles crisply', async () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const allNorth = resolveSpanQuery(store, vomitories, 'north', 'all');

  const uh99Seats = samplePyroSeats(store, vomitories, 'north', allNorth.where, 'text', 100, 'UH99');
  assert.equal(uh99Seats.length, 100, `Expected 100 seats forming UH99, got ${uh99Seats.length}`);
  assert.equal(new Set(uh99Seats).size, 100, 'Every text-formation flare must land on a unique seat');

  // Verify flares stay inside the centered text band (not plastered onto the outer wings or very top/bottom edge)
  const seatIdToIdx = new Map<string, number>();
  for (let i = 0; i < store.count; i++) {
    seatIdToIdx.set(`${store.sections[store.section[i]].name}-${store.row[i]}-${store.seat[i]}`, i);
  }
  const sel = resolveWhereSeats(store, vomitories, 'north', allNorth.where);
  const ySpan = Math.max(1, sel.maxY - sel.minY);
  let minV = 1;
  let maxV = 0;
  for (const sid of uh99Seats) {
    const idx = seatIdToIdx.get(sid);
    assert.ok(idx !== undefined);
    const v = (store.position[idx * 3 + 1] - sel.minY) / ySpan;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  assert.ok(minV >= 0.04 && maxV <= 0.96, `Expected UH99 cleanly inside main bowl, got v=[${minV.toFixed(2)}, ${maxV.toFixed(2)}]`);

  // Verify compiler produces bold crisp marine flares + low proxy light spill + subtle smoke for text legibility
  const bp: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    stadiumGeometryVersion: stadiumGeometryVersion(spec, store),
    lighting: 'night',
    title: { he: 'UH99 באבוקות' },
    stands: ['north'],
    palette: [{ id: 'primary', color: '#d3121f' }],
    elements: [
      createPyroPreset({
        id: 'flares-uh99',
        preset: 'handFlares',
        stand: 'north',
        pattern: 'text',
        shapeText: 'UH99',
        count: 100,
        colorId: 'primary',
      }),
    ],
  };
  const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  const flaresEl = compiled.loaded.spec.elements.find((e) => e.id === 'flares-uh99');
  const smokeEl = compiled.loaded.spec.elements.find((e) => e.id === '__flare-smoke-flares-uh99');
  assert.equal(flaresEl?.placement?.seats?.length, 100);
  assert.equal(flaresEl?.placement?.handheld, true);
  assert.ok((flaresEl?.placement?.light ?? 9) <= 0.2, 'Text-formation flares must keep proxy light spill low so dark gaps between strokes stay razor sharp');
  assert.ok((smokeEl?.density ?? 1) <= 0.2, 'Text-formation auto smoke must stay light so UH99 stays razor sharp');
});

test('cutoutSubjectRgba removes flat wall + shadow background, keeps portrait foreground, and handPainted filter adds crisp ink contours', () => {
  const w = 64;
  const h = 64;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // Pale grey/beige studio wall with subtle shadow gradient on right half
      const wall = x > 40 ? 172 : 208;
      rgba[i] = wall;
      rgba[i + 1] = wall - 4;
      rgba[i + 2] = wall - 10;
      rgba[i + 3] = 255;

      // Dark-haired warm-skin portrait silhouette centered in frame
      const dx = (x - 32) / 15;
      const dy = (y - 34) / 22;
      if (dx * dx + dy * dy <= 1) {
        if (y < 24) {
          // Dark hair cap
          rgba[i] = 48;
          rgba[i + 1] = 34;
          rgba[i + 2] = 24;
        } else {
          // Skin tone
          rgba[i] = 195;
          rgba[i + 1] = 142;
          rgba[i + 2] = 112;
        }
      }
    }
  }

  const cut = cutoutSubjectRgba(rgba, w, h, { addClothBorder: false });
  // Four corners must be fully transparent (wall removed)
  assert.equal(cut[3], 0, 'top-left wall corner must be cut out');
  assert.equal(cut[(w - 1) * 4 + 3], 0, 'top-right shaded wall corner must be cut out');
  // Center of portrait must remain fully opaque
  const centerIdx = (34 * w + 32) * 4;
  assert.equal(cut[centerIdx + 3], 255, 'center of portrait must remain opaque');

  // Tight bounds must shrink cleanly around the subject
  const [minX, , maxX] = tightOpaqueBounds(cut, w, h);
  const bw = maxX - minX + 1;
  assert.ok(minX >= 10 && bw <= 38, `expected tight horizontal bounds, got minX=${minX}, maxX=${maxX}, bw=${bw}`);

  // Hand-painted filter preserves transparency & darkens edge contours
  const painted = applyHandPaintedTifoFilter(cut, w, h);
  assert.equal(painted[3], 0, 'transparent background stays transparent after handPainted filter');
  assert.equal(painted[centerIdx + 3], 255, 'opaque subject stays opaque after handPainted filter');

  // Optional hand-cut cloth border expands slightly with opaque cloth rim around silhouette
  const bordered = cutoutSubjectRgba(painted, w, h, { addClothBorder: true });
  let cutOpaque = 0;
  let borderedOpaque = 0;
  for (let p = 0; p < w * h; p++) {
    if (cut[p * 4 + 3] > 128) cutOpaque++;
    if (bordered[p * 4 + 3] > 128) borderedOpaque++;
  }
  assert.ok(borderedOpaque > cutOpaque, 'cloth border must add a thin opaque rim around the cut-out silhouette');

  // Verify phone-screenshot black letterbox bars are stripped cleanly
  const lw = 40;
  const lh = 80;
  const letterboxed = new Uint8ClampedArray(lw * lh * 4);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const o = (y * lw + x) * 4;
      const inPhoto = y >= 16 && y < 64;
      letterboxed[o] = inPhoto ? 140 : 0;
      letterboxed[o + 1] = inPhoto ? 100 : 0;
      letterboxed[o + 2] = inPhoto ? 90 : 0;
      letterboxed[o + 3] = 255;
    }
  }
  const [lx0, ly0, lx1, ly1] = stripLetterboxBounds(letterboxed, lw, lh);
  assert.equal(lx0, 0);
  assert.equal(lx1, lw - 1);
  assert.equal(ly0, 16, 'top black letterbox bar must be trimmed');
  assert.equal(ly1, 63, 'bottom black letterbox bar must be trimmed');
});

test('compileBlueprint emits pulley hoist metadata on vertical Manuelas and omits it on rail frontBanners', async () => {
  const { spec, store, vomitories } = loadRealStadium('bloomfield');
  const bp: TifoBlueprint = {
    schemaVersion: 1,
    stadium: 'bloomfield',
    stadiumGeometryVersion: stadiumGeometryVersion(spec, store),
    lighting: 'night',
    title: { he: 'מנואלה מורמת' },
    stands: ['north'],
    palette: [
      { id: 'primary', color: '#d3121f' },
      { id: 'secondary', color: '#f2efe9' },
    ],
    elements: [
      {
        id: 'manuela-vertical',
        kind: 'manuela',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          mount: 'vertical',
          heightM: 18,
          hoistDurationS: 3.6,
          artwork: {
            source: 'image',
            url: '/asset-library/test.png',
            fit: 'contain',
            style: 'handPainted',
            cutout: true,
          },
        },
      },
      {
        id: 'rail-front',
        kind: 'frontBanner',
        stand: 'north',
        proceduralBanner: {
          stand: 'north',
          mount: 'rail',
          heightM: 2,
          artwork: {
            source: 'text',
            text: 'UH99',
            textColor: '#ffffff',
            backgroundColor: '#d3121f',
            fontWeight: 'black',
          },
        },
      },
    ],
  };

  const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  const manuelaBanner = compiled.loaded.banners.find((b) => b.mesh.element === 'manuela-vertical');
  const railBanner = compiled.loaded.banners.find((b) => b.mesh.element === 'rail-front');
  assert.ok(manuelaBanner?.hoist, 'Vertical Manuela must carry hoist animation metadata');
  assert.equal(manuelaBanner?.hoist?.durationS, 3.6);
  assert.ok((manuelaBanner?.hoist?.heightM ?? 0) >= 16, 'Vertical Manuela hoist height must match mesh height');
  assert.ok((manuelaBanner?.mesh.size?.bottomY ?? 99) <= 2.2, 'Vertical Manuela must anchor right above the front fence rail');
  const meshX = manuelaBanner!.mesh.positions[0];
  let seatsInFront = 0;
  for (let i = 0; i < store.count; i++) {
    if (store.stand[i] === 'north' && store.position[i * 3] < meshX + 0.1) seatsInFront++;
  }
  assert.equal(seatsInFront, 0, 'Zero supporters may stand in front of a vertical hoisted Manuela');
  assert.equal(railBanner?.hoist, undefined, 'Rail frontBanner must NOT hoist vertically');
});
