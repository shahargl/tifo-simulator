import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as T from 'three';
import { buildSeatStore } from '../geometry/seatplan';
import { createFanData, EXTENDED_NECK_SCARVES } from './fan-data';
import { generateCrowd } from './generate';
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_SLOTS, CLUB_OUTFITS } from './outfits';
import type { CrowdProfile, Fan } from './types';

const readJson = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

test('baked wardrobe contains all multi-club kits and fits within the expanded atlas', () => {
  const layout = readJson('./generated/wardrobe.json');
  assert.equal(layout.cols, ATLAS_COLS);
  assert.equal(layout.rows, ATLAS_ROWS);
  assert.equal(layout.sleeves.length, ATLAS_SLOTS * 4);
  for (const kit of CLUB_OUTFITS) {
    const slot = layout.tiles[kit.id];
    assert.ok(slot, `missing baked slot for ${kit.id}`);
    assert.ok(slot.first >= 0 && slot.first + slot.count <= ATLAS_SLOTS);
    assert.equal(layout.names[kit.id], kit.name);
  }
});

test('all multi-club crowd profiles reference valid wardrobe outfits with normalized weights', () => {
  const layout = readJson('./generated/wardrobe.json');
  const profiles = [
    '../../stadiums/sammy-ofer/crowds/maccabi-home.json',
    '../../stadiums/bloomfield/crowds/maccabi-home.json',
    '../../stadiums/teddy/crowds/hapoel-away.json',
  ];
  for (const p of profiles) {
    const profile: CrowdProfile = readJson(p);
    const sets: Record<string, number>[] = [profile.base.outfits];
    for (const z of profile.zones) if (z.outfits) sets.push(z.outfits);
    if (profile.away?.outfits) sets.push(profile.away.outfits);
    if (profile.away?.clubs) {
      for (const c of Object.values(profile.away.clubs)) sets.push(c.outfits);
    }
    for (const weights of sets) {
      const sum = Object.values(weights).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) < 1e-6, `${p}: outfit weights sum to ${sum}, expected 1`);
      for (const id of Object.keys(weights)) {
        assert.ok(layout.tiles[id], `${p}: unknown outfit id "${id}"`);
      }
    }
  }
});

test('multi-club profiles assign club-authentic knitted scarves and keep guests clean', () => {
  // Sammy Ofer — Maccabi Haifa home
  const sammyStore = buildSeatStore(
    readJson('../../stadiums/sammy-ofer/stadium.json'),
    readJson('../../stadiums/sammy-ofer/derived/seatplan.json'),
  );
  const haifaFans = generateCrowd(sammyStore, readJson('../../stadiums/sammy-ofer/crowds/maccabi-home.json'));
  const haifaPresent = haifaFans.filter((f) => f.present);
  assert.ok(haifaPresent.filter((f) => f.neckScarf === 'haifa-bars').length > 300);
  assert.ok(haifaPresent.filter((f) => f.neckScarf === 'haifa-ultras').length > 200);
  assert.ok(haifaPresent.some((f) => f.outfit === 'maccabi-haifa-hoodie'));
  assert.ok(haifaPresent.some((f) => f.outfit === 'maccabi-haifa-stripes'));

  // Bloomfield — Maccabi Tel Aviv home
  const bloomStore = buildSeatStore(
    readJson('../../stadiums/bloomfield/stadium.json'),
    readJson('../../stadiums/bloomfield/derived/seatplan.json'),
  );
  const mtaProfile: CrowdProfile = readJson('../../stadiums/bloomfield/crowds/maccabi-home.json');
  const mtaFans = generateCrowd(bloomStore, mtaProfile);
  const mtaPresent = mtaFans.filter((f) => f.present);
  assert.ok(mtaPresent.filter((f) => f.neckScarf === 'mta-bars').length > 300);
  assert.ok(mtaPresent.filter((f) => f.neckScarf === 'mta-ultras').length > 200);
  assert.ok(mtaPresent.some((f) => f.outfit === 'maccabi-ta-hoodie'));
  assert.ok(mtaPresent.some((f) => f.outfit === 'maccabi-ta-home'));

  // Teddy — Beitar home, Hapoel visiting
  const teddyStore = buildSeatStore(
    readJson('../../stadiums/teddy/stadium.json'),
    readJson('../../stadiums/teddy/derived/seatplan.json'),
  );
  const teddyProfile: CrowdProfile = readJson('../../stadiums/teddy/crowds/hapoel-away.json');
  const teddyFans = generateCrowd(teddyStore, teddyProfile);
  const teddyPresent = teddyFans.filter((f) => f.present);
  assert.ok(teddyPresent.filter((f) => f.neckScarf === 'beitar-bars').length > 300);
  assert.ok(teddyPresent.filter((f) => f.neckScarf === 'beitar-ultras').length > 200);
  // Visiting Hapoel section (block 3, south) must never get Beitar scarves
  const visiting = teddyPresent.filter(
    (f) => teddyStore.stand[f.seat] === 'south' && teddyStore.sections[teddyStore.section[f.seat]].name === '3',
  );
  assert.ok(visiting.length > 0 && visiting.every((f) => !f.neckScarf));
});

test('fan-data packs extended club scarves cleanly without colliding with legacy wear/flagPrint bits', () => {
  const atlas = {
    texture: new T.Texture(),
    cols: ATLAS_COLS,
    rows: ATLAS_ROWS,
    sleeves: new Float32Array(ATLAS_SLOTS * 4),
    tiles: new Map([['red-tee', { first: 0, count: 1 }]]),
  };
  const fd = createFanData(4, atlas);
  const baseFan: Fan = {
    seat: 0,
    present: true,
    outfit: 'red-tee',
    skin: 0.3,
    hair: 'short',
    hairColor: 'brown',
    beard: true,
    hat: 'red',
    beanie: 'uhta',
    glossyShirt: true,
    flagPrint: { sheet: 's.png', panel: 1 },
    pants: 'jeans',
    height: 1.75,
    build: 1,
    stance: 'stand',
    pose: 'rest',
    motion: 'sway',
    energy: 0.7,
    prop: 'flag',
    propColor: '#ffffff',
  };

  fd.write(0, { ...baseFan, neckScarf: 'graffiti' }, false);
  fd.write(1, { ...baseFan, neckScarf: 'haifa-ultras' }, false);
  fd.write(2, { ...baseFan, neckScarf: 'beitar-bars' }, false);

  // Slot 0 (legacy graffiti): extScarf = 0 → bits 8..11 are 0
  const legacyWord = fd.data[0 * 16 + 6];
  assert.equal(Math.floor(legacyWord / 256), 0);
  assert.equal(legacyWord & 1, 1); // beard
  assert.equal((legacyWord >> 1) & 1, 1); // uhta beanie
  assert.equal((legacyWord >> 4) & 1, 1); // glossyShirt
  assert.equal((legacyWord >> 5) & 7, 2); // flagPrint panel 1 → (1 + 1)

  // Slot 1 (haifa-ultras): extScarf index preserved cleanly alongside all lower bits
  const haifaWord = fd.data[1 * 16 + 6];
  assert.equal(Math.floor(haifaWord / 256), EXTENDED_NECK_SCARVES.indexOf('haifa-ultras') + 1);
  assert.equal(haifaWord % 256, 1 + 2 + 16 + 64);

  // Slot 2 (beitar-bars)
  const beitarWord = fd.data[2 * 16 + 6];
  assert.equal(Math.floor(beitarWord / 256), EXTENDED_NECK_SCARVES.indexOf('beitar-bars') + 1);
});
