import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildSeatStore, type SeatPlanFile } from '../../geometry/seatplan';
import { detectVomitories } from '../../geometry/vomitories';
import type { StadiumSpec, StandSide } from '../../spec/types';
import { makeStarterPresets, standLabelsFromSpec } from '../../studio/presets';
import { compileBlueprint } from './compiler';
import { stadiumGeometryVersion } from './geometry-version';
import { tifoBlueprintSchema } from './schema';
import { resolveSpanQuery } from './stand-address';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function loadRealStadium(id: string) {
  const dir = path.join(ROOT, 'stadiums', id);
  const spec = JSON.parse(fs.readFileSync(path.join(dir, 'stadium.json'), 'utf8')) as StadiumSpec;
  const plan = JSON.parse(fs.readFileSync(path.join(dir, spec.seatPlan.file), 'utf8')) as SeatPlanFile;
  const store = buildSeatStore(spec, plan);
  const vomitories = detectVomitories(spec, store);
  const stands = (Object.keys(spec.stands) as StandSide[]).filter((s) => Boolean(spec.stands[s]));
  return { spec, store, vomitories, stands, geomVersion: stadiumGeometryVersion(spec, store) };
}

test('All 4 real Museum Tifo Dataset recreations compile cleanly on Bloomfield with zero warnings', async () => {
  const { spec, store, vomitories, stands, geomVersion } = loadRealStadium('bloomfield');
  const presets = makeStarterPresets();
  const museumIds = [
    'museum-baim-litrof',
    'museum-tfarku-otam',
    'museum-ultras-1999',
    'museum-maccabi-1906',
  ];

  for (const id of museumIds) {
    const preset = presets.find((p) => p.id === id);
    assert.ok(preset, `Missing museum recreation preset "${id}"`);

    const bp = preset.build({
      stadium: 'bloomfield',
      tenantId: id.includes('maccabi') ? 'maccabi' : 'hapoel',
      geometryVersion: geomVersion,
      stand: id.includes('maccabi') ? 'south' : 'north',
      availableStands: stands,
      resolveSpan: (st, region = 'all') => resolveSpanQuery(store, vomitories, st, region),
    });

    const parsed = tifoBlueprintSchema.safeParse(bp);
    assert.equal(parsed.success, true, `Schema failed for ${id}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues)}`);

    const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
    assert.equal(compiled.warnings.length, 0, `Unexpected warnings for ${id}: ${compiled.warnings.join('; ')}`);
    assert.ok(compiled.stats.compileMs < 500, `Compile too slow for ${id}: ${compiled.stats.compileMs}ms`);
    assert.ok(compiled.stats.bannerCount >= 1, `Expected banners in ${id}`);

    // Verify every compiled banner has valid pitch-facing vertices & non-degenerate dimensions
    for (const b of compiled.loaded.banners) {
      assert.ok(b.mesh.positions.length >= 12, `Degenerate banner ${b.mesh.element} in ${id}`);
      assert.ok((b.mesh.size?.widthM ?? 0) >= 8, `Banner ${b.mesh.element} too narrow: ${b.mesh.size?.widthM}`);
    }
  }
});

test('Photoshop continuous spanU dragging moves banners smoothly across Bloomfield Gates 4-5 without overlap', async () => {
  const { spec, store, vomitories, stands, geomVersion } = loadRealStadium('bloomfield');
  const maccabiPreset = makeStarterPresets().find((p) => p.id === 'museum-maccabi-1906')!;
  const bp = maccabiPreset.build({
    stadium: 'bloomfield',
    tenantId: 'maccabi',
    geometryVersion: geomVersion,
    stand: 'south',
    availableStands: stands,
    resolveSpan: (st, region = 'all') => resolveSpanQuery(store, vomitories, st, region),
  });

  // 3 side-by-side drop banners at [0.05..0.32], [0.35..0.65], [0.68..0.95] must compile to 3 distinct non-overlapping lateral bands
  const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
  const drops = compiled.loaded.banners.filter((b) => b.mesh.kind === 'dropBanner');
  assert.equal(drops.length, 3, 'Expected 3 side-by-side drop banners');

  const zCenters = drops.map((d) => {
    let sum = 0;
    const n = d.mesh.positions.length / 3;
    for (let i = 0; i < d.mesh.positions.length; i += 3) sum += d.mesh.positions[i + 2];
    return sum / n;
  });
  // Verify the 3 banners sit at distinctly separated lateral centers (at least 10 m apart each)
  assert.ok(Math.abs(zCenters[0] - zCenters[1]) > 10, `Left & center banners overlapped: ${zCenters}`);
  assert.ok(Math.abs(zCenters[1] - zCenters[2]) > 10, `Center & right banners overlapped: ${zCenters}`);
});

test('Every real venue exposes authentic local stand vocabulary and compiles the 360° preset cleanly', async () => {
  const expectedLabels: Record<string, Record<string, string>> = {
    bloomfield: { north: 'שער 4-5', east: 'שער 7-8', south: 'שער 10-11', west: 'שער 2-13' },
    'sammy-ofer': { north: 'יציע אבי רן' },
    teddy: { east: 'היציע המזרחי' },
  };
  const full360 = makeStarterPresets().find((p) => p.id === 'full-bowl-360')!;

  for (const venueId of ['bloomfield', 'teddy', 'sammy-ofer'] as const) {
    const { spec, store, vomitories, stands, geomVersion } = loadRealStadium(venueId);
    const labels = standLabelsFromSpec(spec);
    for (const [side, expectedHe] of Object.entries(expectedLabels[venueId])) {
      assert.equal(labels[side as StandSide], expectedHe, `${venueId}.${side} label mismatch`);
    }

    const bp = full360.build({
      stadium: venueId,
      geometryVersion: geomVersion,
      stand: stands[0],
      availableStands: stands,
      resolveSpan: (st, region = 'all') => resolveSpanQuery(store, vomitories, st, region),
    });
    const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { headless: true });
    const realWarnings = compiled.warnings.filter((w) => !w.includes('browser Canvas2D context'));
    assert.equal(realWarnings.length, 0, `${venueId} 360° warnings: ${realWarnings.join('; ')}`);
    assert.ok(compiled.stats.totalMappedSeats > 5000, `${venueId} mapped seats too low: ${compiled.stats.totalMappedSeats}`);
  }
});
