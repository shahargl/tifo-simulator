import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StadiumIndexEntry, TifoIndexEntry } from '../tifo/types';
import { isMuseumRoute } from '../view-link';
import {
  buildStadiumClubOptions,
  buildTeamSummaries,
  formatHeaderCountHe,
  formatTifoCountHe,
  orderStadiums,
  readMuseumRoute,
  sortExhibits,
  visibleExhibits,
  writeMuseumRoute,
} from './catalog';

const sample: TifoIndexEntry[] = [
  {
    id: '2026-27-teddy-hapoel-away',
    stadium: 'teddy',
    club: 'Hapoel Tel Aviv',
    season: '2026/27',
    title: { en: 'Hapoel away · White hats & red flags', he: 'הפועל בחוץ · כובעים לבנים ודגלים אדומים' },
    kinds: ['supporterDress', 'handFlags'],
    hasShow: true,
    match: { home: 'Beitar Jerusalem', away: 'Hapoel Tel Aviv', date: '2026-12-14', kickoffLight: 'night' },
  },
  {
    id: '2026-27-maccabi-stitched-into-memory__pennant',
    stadium: 'bloomfield',
    tenant: 'maccabi',
    club: 'Maccabi Tel Aviv',
    season: '2026/27',
    title: { en: 'Stitched into memory — the 120 pennant', he: 'STITCHED INTO MEMORY' },
    kinds: ['handFlags', 'dropBanner'],
    match: { home: 'Maccabi Tel Aviv', away: 'Hapoel Jerusalem', score: '0-0', date: '2026-12-12' },
  },
  {
    id: '2025-26-r03-vs-beitar',
    stadium: 'bloomfield',
    club: 'Hapoel Tel Aviv',
    season: '2025/26',
    title: { en: 'The winged devil', he: 'השטן של אולטראס הפועל' },
    kinds: ['dropBanner', 'handFlags', 'pyro'],
    hasShow: true,
    match: { home: 'Hapoel Tel Aviv', away: 'Beitar Jerusalem', score: '2-3', date: '2025-09-18' },
  },
  {
    id: 'hidden-draft',
    stadium: 'bloomfield',
    club: 'Hapoel Tel Aviv',
    title: { en: 'Hidden', he: 'מוסתר' },
    hidden: true,
  },
];

test('isMuseumRoute opens the gallery at / and preserves every simulator link', () => {
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?tab=teams')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?venue=teddy')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?team=hapoel-tel-aviv')), true);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/s/bloomfield/views/aerial')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/s/teddy/tifos/2026-27-teddy-hapoel-away')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?cam=photo&ui=0')), false);
  assert.equal(isMuseumRoute(new URL('https://tifo.shahar.blog/?tifo=2025-26-r03-vs-beitar')), false);
});

test('teams, stadiums ordering, sorting and Hebrew labels behave consistently', () => {
  const vis = visibleExhibits(sample);
  assert.equal(vis.length, 3);

  const teams = buildTeamSummaries(vis);
  assert.equal(teams.length, 2);
  assert.equal(teams[0].club.id, 'hapoel-tel-aviv');
  assert.equal(teams[0].count, 2);
  assert.equal(teams[1].club.id, 'maccabi-tel-aviv');
  assert.equal(teams[1].count, 1);

  assert.equal(sortExhibits(vis, 'newest')[0].id, '2026-27-teddy-hapoel-away');
  assert.equal(sortExhibits(vis, 'oldest')[0].id, '2025-26-r03-vs-beitar');

  const ordered = orderStadiums([
    { id: 'sammy-ofer', name: { en: 'Sammy Ofer Stadium', he: 'אצטדיון סמי עופר' }, city: 'Haifa', capacity: 30955 },
    { id: 'teddy', name: { en: 'Teddy Stadium', he: 'אצטדיון טדי' }, city: 'Jerusalem', capacity: 31733 },
    { id: 'bloomfield', name: { en: 'Bloomfield Stadium', he: 'אצטדיון בלומפילד' }, city: 'Tel Aviv-Yafo', capacity: 29108 },
  ] as StadiumIndexEntry[]);
  assert.deepEqual(
    ordered.map((s) => s.id),
    ['bloomfield', 'teddy', 'sammy-ofer'],
  );

  assert.equal(formatTifoCountHe(1), 'תפאורה 1');
  assert.equal(formatTifoCountHe(8), '8 תפאורות');
  assert.equal(formatHeaderCountHe(9), '09 תפאורות');
});

test('museum route state round-trips cleanly through query strings', () => {
  assert.deepEqual(readMuseumRoute(''), { view: 'stadiums' });
  assert.deepEqual(readMuseumRoute(writeMuseumRoute({ view: 'teams' })), { view: 'teams' });
  assert.deepEqual(readMuseumRoute(writeMuseumRoute({ view: 'stadium', id: 'teddy', sort: 'oldest' })), {
    view: 'stadium',
    id: 'teddy',
    sort: 'oldest',
  });
  assert.deepEqual(readMuseumRoute('?venue=bloomfield'), { view: 'stadium', id: 'bloomfield', sort: 'newest' });
  assert.deepEqual(
    readMuseumRoute(writeMuseumRoute({ view: 'stadium', id: 'bloomfield', sort: 'newest', club: 'maccabi-tel-aviv' })),
    { view: 'stadium', id: 'bloomfield', sort: 'newest', club: 'maccabi-tel-aviv' },
  );
  assert.deepEqual(readMuseumRoute(writeMuseumRoute({ view: 'team', id: 'hapoel-tel-aviv', sort: 'title' })), {
    view: 'team',
    id: 'hapoel-tel-aviv',
    sort: 'title',
  });

  const bloomfieldClubs = buildStadiumClubOptions(
    'bloomfield',
    visibleExhibits(sample).filter((e) => e.stadium === 'bloomfield'),
  );
  assert.deepEqual(
    bloomfieldClubs.map((c) => [c.club.id, c.count]),
    [
      ['hapoel-tel-aviv', 1],
      ['maccabi-tel-aviv', 1],
    ],
  );
});
