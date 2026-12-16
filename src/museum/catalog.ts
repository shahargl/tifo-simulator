import { withBase } from '../base-path';
import type { StadiumIndexEntry, TifoElementKind, TifoIndexEntry } from '../tifo/types';

export type ExhibitTypeFilter = 'all' | 'show' | 'banner' | 'pyro' | 'flags' | 'full-bowl';
export type ExhibitSort = 'newest' | 'oldest' | 'stadium' | 'title';

export interface MuseumFilter {
  q: string;
  club: string;
  venue: string;
  season: string;
  type: ExhibitTypeFilter;
  sort: ExhibitSort;
}

export const DEFAULT_FILTER: MuseumFilter = {
  q: '',
  club: '',
  venue: '',
  season: '',
  type: 'all',
  sort: 'newest',
};

const CLUB_THEMES: Record<string, { accent: string; ink: string; short: string }> = {
  'Hapoel Tel Aviv': { accent: '#e0303a', ink: '#ffffff', short: 'HTA' },
  'Maccabi Tel Aviv': { accent: '#f2c922', ink: '#141418', short: 'MTA' },
  'Maccabi Haifa': { accent: '#1f9d55', ink: '#ffffff', short: 'MHA' },
  'Beitar Jerusalem': { accent: '#f4c524', ink: '#141418', short: 'BJR' },
  "Hapoel Be'er Sheva": { accent: '#d92836', ink: '#ffffff', short: 'HBS' },
  'Hapoel Jerusalem': { accent: '#d93232', ink: '#ffffff', short: 'HJR' },
};

export function clubTheme(club?: string) {
  if (club && CLUB_THEMES[club]) return CLUB_THEMES[club];
  return { accent: '#8b7bff', ink: '#ffffff', short: (club ?? 'IL').slice(0, 3).toUpperCase() };
}

const KIND_LABELS: Partial<Record<TifoElementKind, string>> = {
  dropBanner: 'Drop banner',
  handFlags: 'Hand flags',
  frontBanner: 'Front banner',
  manuela: 'Slogan cloth',
  drape: 'Portal drapes',
  cards: 'Card mosaic',
  streamers: 'Streamers',
  pyro: 'Pyro & flares',
  smoke: 'Smoke',
  fireworks: 'Fireworks',
  supporterDress: 'Dress code',
  seatCover: 'Seat cover',
};

export function formatKind(kind: TifoElementKind): string | null {
  return KIND_LABELS[kind] ?? null;
}

export function visibleExhibits(entries: readonly TifoIndexEntry[]): TifoIndexEntry[] {
  return entries.filter((e) => !e.hidden);
}

/** Direct deep link into the 3D simulator for an exhibit. */
export function exhibitHref(entry: TifoIndexEntry): string {
  const path = withBase(`/s/${encodeURIComponent(entry.stadium)}/tifos/${encodeURIComponent(entry.id)}`);
  const params = new URLSearchParams();
  const light = entry.match?.kickoffLight ?? 'night';
  if (light !== 'day') params.set('light', light);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function stadiumHref(stadiumId: string, view = 'aerial', crowd?: string): string {
  const path = withBase(`/s/${encodeURIComponent(stadiumId)}/views/${encodeURIComponent(view)}`);
  return crowd ? `${path}?crowd=${encodeURIComponent(crowd)}` : path;
}

/** Sort key for chronological ordering: real ISO date when known, else season/dir heuristic. */
export function exhibitDateKey(entry: TifoIndexEntry): string {
  if (entry.match?.date) return entry.match.date;
  const id = entry.dir ?? entry.id;
  const m = /^(\d{4})-(\d{2})-r(\d{2})/.exec(id);
  if (m) return `${m[1]}-08-${m[3]}`;
  const y = /^(\d{4})-(\d{2})-/.exec(id);
  if (y) return `${y[1]}-10-01`;
  return '0000-00-00';
}

export function formatMatchDate(entry: TifoIndexEntry): string {
  const raw = entry.match?.date;
  if (!raw) return entry.season ? `Season ${entry.season}` : '';
  const [y, m, d] = raw.split('-').map(Number);
  if (!y || !m || !d) return raw;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function formatFixture(entry: TifoIndexEntry): string {
  const m = entry.match;
  if (!m) return '';
  if (entry.hypothetical) return 'Stadium reconstruction study';
  const parts: string[] = [];
  if (m.home && m.away) parts.push(`${m.home} vs ${m.away}`);
  else if (m.home) parts.push(m.home);
  if (m.score) parts.push(m.score);
  return parts.join(' · ');
}

function matchesType(entry: TifoIndexEntry, type: ExhibitTypeFilter): boolean {
  if (type === 'all') return true;
  const kinds = new Set(entry.kinds ?? []);
  if (type === 'show') return !!entry.hasShow;
  if (type === 'banner') return kinds.has('dropBanner') || kinds.has('manuela') || kinds.has('frontBanner');
  if (type === 'pyro') return kinds.has('pyro') || kinds.has('smoke') || kinds.has('fireworks');
  if (type === 'flags') return kinds.has('handFlags') || kinds.has('cards');
  if (type === 'full-bowl') return (entry.stands?.length ?? 0) >= 3;
  return true;
}

export function filterExhibits(
  exhibits: readonly TifoIndexEntry[],
  filter: MuseumFilter,
  stadiums: readonly StadiumIndexEntry[] = [],
): TifoIndexEntry[] {
  const stadiumNames = new Map(stadiums.map((s) => [s.id, `${s.name.en} ${s.name.he} ${s.city}`.toLowerCase()]));
  const needle = filter.q.trim().toLowerCase();
  const matched = exhibits.filter((e) => {
    if (filter.club && (e.club ?? '') !== filter.club) return false;
    if (filter.venue && e.stadium !== filter.venue) return false;
    if (filter.season && (e.season ?? '') !== filter.season) return false;
    if (!matchesType(e, filter.type)) return false;
    if (needle) {
      const hay = [
        e.id,
        e.title.en,
        e.title.he,
        e.club ?? '',
        e.by ?? '',
        e.stadium,
        stadiumNames.get(e.stadium) ?? '',
        e.match?.home ?? '',
        e.match?.away ?? '',
        e.match?.competition ?? '',
        e.season ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  return matched.sort((a, b) => {
    if (filter.sort === 'title') return a.title.en.localeCompare(b.title.en);
    if (filter.sort === 'stadium') {
      return a.stadium.localeCompare(b.stadium) || exhibitDateKey(b).localeCompare(exhibitDateKey(a));
    }
    const cmp = exhibitDateKey(b).localeCompare(exhibitDateKey(a));
    if (filter.sort === 'oldest') return -cmp || a.id.localeCompare(b.id);
    return cmp || a.id.localeCompare(b.id);
  });
}

export function pickFeatured(exhibits: readonly TifoIndexEntry[]): TifoIndexEntry | undefined {
  if (!exhibits.length) return undefined;
  const real = exhibits.filter((e) => !e.hypothetical);
  const pool = real.length ? real : exhibits;
  // Prefer the newest real exhibit that has a poster and dramatic multi-element choreography.
  const scored = [...pool].sort((a, b) => {
    const score = (e: TifoIndexEntry) =>
      (e.poster ? 4 : 0) +
      (e.hasShow ? 3 : 0) +
      ((e.kinds?.includes('fireworks') || e.kinds?.includes('smoke')) ? 2 : 0) +
      ((e.stands?.length ?? 0) >= 3 ? 2 : 0);
    return score(b) - score(a) || exhibitDateKey(b).localeCompare(exhibitDateKey(a));
  });
  return scored[0];
}

export function readMuseumFilter(url: URL): MuseumFilter {
  const q = url.searchParams;
  const rawType = q.get('type') as ExhibitTypeFilter | null;
  const type: ExhibitTypeFilter =
    rawType && ['all', 'show', 'banner', 'pyro', 'flags', 'full-bowl'].includes(rawType) ? rawType : 'all';
  const rawSort = q.get('sort') as ExhibitSort | null;
  const sort: ExhibitSort =
    rawSort && ['newest', 'oldest', 'stadium', 'title'].includes(rawSort) ? rawSort : 'newest';
  return {
    q: q.get('q') ?? '',
    club: q.get('club') ?? '',
    venue: q.get('venue') ?? '',
    season: q.get('season') ?? '',
    type,
    sort,
  };
}

export function writeMuseumFilter(url: URL, filter: MuseumFilter): URL {
  const next = new URL(url);
  const setOrDel = (key: string, val: string, def = '') => {
    if (val && val !== def) next.searchParams.set(key, val);
    else next.searchParams.delete(key);
  };
  setOrDel('q', filter.q.trim());
  setOrDel('club', filter.club);
  setOrDel('venue', filter.venue);
  setOrDel('season', filter.season);
  setOrDel('type', filter.type, 'all');
  setOrDel('sort', filter.sort, 'newest');
  return next;
}
