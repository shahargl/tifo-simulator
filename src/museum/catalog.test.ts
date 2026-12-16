import assert from 'node:assert/strict';
import test from 'node:test';
import { isMuseumRoute } from '../view-link';
import type { TifoIndexEntry } from '../tifo/types';
import {
  DEFAULT_FILTER,
  exhibitHref,
  filterExhibits,
  pickFeatured,
  readMuseumFilter,
  visibleExhibits,
  writeMuseumFilter,
} from './catalog';

const sample: TifoIndexEntry[] = [
  {
    id: '2025-26-r03-vs-beitar',
    dir: '2025-26-r03-vs-beitar',
    stadium: 'bloomfield',
    club: 'Hapoel Tel Aviv',
    season: '2025/26',
    title: { he: 'השטן של אולטראס הפועל', en: 'The winged devil' },
    by: 'Ultras Hapoel',
    stands: ['north'],
    kinds: ['dropBanner', 'handFlags', 'pyro', 'smoke'],
    hasShow: true,
    poster: '/tifos/2025-26-r03-vs-beitar/design/poster.webp',
    match: { home: 'Hapoel Tel Aviv', away: 'Beitar Jerusalem', score: '2:3', date: '2025-09-15', kickoffLight: 'night' },
  },
  {
    id: '2026-27-maccabi-stitched-into-memory__pennant',
    dir: '2026-27-maccabi-stitched-into-memory',
    stadium: 'bloomfield',
    tenant: 'maccabi',
    club: 'Maccabi Tel Aviv',
    season: '2026/27',
    title: { he: 'STITCHED INTO MEMORY', en: 'Stitched into memory — the 120 pennant' },
    stands: ['north', 'east', 'south', 'west'],
    kinds: ['dropBanner', 'handFlags', 'manuela'],
    poster: '/tifos/2026-27-maccabi-stitched-into-memory/design/poster-pennant.webp',
    match: { home: 'Maccabi Tel Aviv', away: 'Hapoel Jerusalem', score: '0-0', date: '2026-12-12', kickoffLight: 'night' },
  },
  {
    id: '2026-27-teddy-hapoel-away',
    dir: '2026-27-teddy-hapoel-away',
    stadium: 'teddy',
    club: 'Hapoel Tel Aviv',
    season: '2026/27',
    title: { he: 'הפועל בחוץ · כובעים לבנים ודגלים אדומים', en: 'Hapoel away · White hats & red flags' },
    stands: ['south'],
    kinds: ['supporterDress', 'handFlags'],
    hasShow: true,
    match: { home: 'Beitar Jerusalem', away: 'Hapoel Tel Aviv', date: '2026-12-14' },
  },
  {
    id: '2026-27-r01-vs-beitar__1999',
    dir: '2026-27-r01-vs-beitar',
    stadium: 'bloomfield',
    club: 'Hapoel Tel Aviv',
    season: '2026/27',
    title: { he: 'הידועים לשמצה מאז 1999', en: 'Notorious since 1999' },
    hidden: true,
  },
];

test('isMuseumRoute distinguishes museum home from simulator deep links and legacy query routes', () => {
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?club=Hapoel+Tel+Aviv&venue=teddy')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?asset=gate-five-plain-red')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/museum')), true);

  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?cam=photo&ui=0')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?stadium=teddy')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?tifo=2025-26-r03-vs-beitar')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/s/bloomfield/tifos/2025-26-r03-vs-beitar')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/s/teddy/views/aerial')), false);
});

test('filterExhibits filters by club, stadium, Hebrew search, display type, and sorts newest first', () => {
  const exhibits = visibleExhibits(sample);
  assert.equal(exhibits.length, 3);

  const newest = filterExhibits(exhibits, DEFAULT_FILTER);
  assert.deepEqual(
    newest.map((e) => e.id),
    ['2026-27-teddy-hapoel-away', '2026-27-maccabi-stitched-into-memory__pennant', '2025-26-r03-vs-beitar'],
  );

  assert.deepEqual(
    filterExhibits(exhibits, { ...DEFAULT_FILTER, club: 'Maccabi Tel Aviv' }).map((e) => e.id),
    ['2026-27-maccabi-stitched-into-memory__pennant'],
  );
  assert.deepEqual(
    filterExhibits(exhibits, { ...DEFAULT_FILTER, venue: 'teddy' }).map((e) => e.id),
    ['2026-27-teddy-hapoel-away'],
  );
  assert.deepEqual(
    filterExhibits(exhibits, { ...DEFAULT_FILTER, q: 'השטן' }).map((e) => e.id),
    ['2025-26-r03-vs-beitar'],
  );
  assert.deepEqual(
    filterExhibits(exhibits, { ...DEFAULT_FILTER, type: 'full-bowl' }).map((e) => e.id),
    ['2026-27-maccabi-stitched-into-memory__pennant'],
  );
  assert.deepEqual(
    filterExhibits(exhibits, { ...DEFAULT_FILTER, type: 'pyro' }).map((e) => e.id),
    ['2025-26-r03-vs-beitar'],
  );
});

test('museum filter URLs round-trip cleanly without touching unrelated query params', () => {
  const base = new URL('https://tifo.shahar.blog/?asset=gate-five-plain-red');
  const next = writeMuseumFilter(base, {
    q: 'derby',
    club: 'Hapoel Tel Aviv',
    venue: 'bloomfield',
    season: '2025/26',
    type: 'show',
    sort: 'title',
  });
  assert.equal(next.searchParams.get('asset'), 'gate-five-plain-red');
  assert.deepEqual(readMuseumFilter(next), {
    q: 'derby',
    club: 'Hapoel Tel Aviv',
    venue: 'bloomfield',
    season: '2025/26',
    type: 'show',
    sort: 'title',
  });
});

test('exhibitHref and pickFeatured link straight into the 3D simulator at night', () => {
  const exhibits = visibleExhibits(sample);
  assert.equal(pickFeatured(exhibits)?.id, '2025-26-r03-vs-beitar');
  assert.equal(exhibitHref(exhibits[0]), '/s/bloomfield/tifos/2025-26-r03-vs-beitar?light=night');
});
