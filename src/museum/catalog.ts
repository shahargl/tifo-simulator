import { withBase } from '../base-path';
import type { StadiumIndexEntry, TifoIndexEntry } from '../tifo/types';

export type ExhibitSort = 'newest' | 'oldest' | 'title';

export type MuseumRoute =
  | { view: 'stadiums' }
  | { view: 'teams' }
  | { view: 'stadium'; id: string; sort: ExhibitSort; club?: string }
  | { view: 'team'; id: string; sort: ExhibitSort };

export interface ClubInfo {
  id: string;
  nameEn: string;
  nameHe: string;
  surface: string;
  accent: string;
  ink: string;
}

export interface TeamSummary {
  club: ClubInfo;
  count: number;
  exhibits: TifoIndexEntry[];
}

const CLUB_TABLE: Record<string, ClubInfo> = {
  'Hapoel Tel Aviv': {
    id: 'hapoel-tel-aviv',
    nameEn: 'Hapoel Tel Aviv',
    nameHe: 'הפועל תל אביב',
    surface: '#FFBEBC',
    accent: '#D91E2A',
    ink: '#161614',
  },
  'Maccabi Tel Aviv': {
    id: 'maccabi-tel-aviv',
    nameEn: 'Maccabi Tel Aviv',
    nameHe: 'מכבי תל אביב',
    surface: '#FFE04B',
    accent: '#0B3B8C',
    ink: '#161614',
  },
  'Maccabi Haifa': {
    id: 'maccabi-haifa',
    nameEn: 'Maccabi Haifa',
    nameHe: 'מכבי חיפה',
    surface: '#BCE7CC',
    accent: '#007A3D',
    ink: '#161614',
  },
  'Beitar Jerusalem': {
    id: 'beitar-jerusalem',
    nameEn: 'Beitar Jerusalem',
    nameHe: 'בית״ר ירושלים',
    surface: '#F6E27F',
    accent: '#E0B200',
    ink: '#161614',
  },
  'Hapoel Jerusalem': {
    id: 'hapoel-jerusalem',
    nameEn: 'Hapoel Jerusalem',
    nameHe: 'הפועל ירושלים',
    surface: '#F9C4BE',
    accent: '#C8102E',
    ink: '#161614',
  },
  'Hapoel Haifa': {
    id: 'hapoel-haifa',
    nameEn: 'Hapoel Haifa',
    nameHe: 'הפועל חיפה',
    surface: '#F9C4BE',
    accent: '#C8102E',
    ink: '#161614',
  },
  "Hapoel Be'er Sheva": {
    id: 'hapoel-beer-sheva',
    nameEn: "Hapoel Be'er Sheva",
    nameHe: 'הפועל באר שבע',
    surface: '#F9C4BE',
    accent: '#C8102E',
    ink: '#161614',
  },
  'Maccabi Netanya': {
    id: 'maccabi-netanya',
    nameEn: 'Maccabi Netanya',
    nameHe: 'מכבי נתניה',
    surface: '#F6E27F',
    accent: '#E0B200',
    ink: '#161614',
  },
};

export interface ComingSoonStadium {
  id: string;
  nameHe: string;
  nameEn: string;
  city: string;
  seats: number;
  poster: string;
  homeClubs: string[];
}

export const COMING_SOON_STADIUMS: ComingSoonStadium[] = [
  {
    id: 'turner',
    nameHe: 'אצטדיון טוטו טרנר',
    nameEn: 'Toto Turner Stadium',
    city: "Be'er Sheva",
    seats: 16126,
    poster: '/coming-soon/turner.webp',
    homeClubs: ["Hapoel Be'er Sheva"],
  },
  {
    id: 'hamoshava',
    nameHe: 'אצטדיון המושבה',
    nameEn: 'HaMoshava Stadium',
    city: 'Petah Tikva',
    seats: 11500,
    poster: '/coming-soon/hamoshava.webp',
    homeClubs: [],
  },
  {
    id: 'netanya',
    nameHe: 'אצטדיון נתניה',
    nameEn: 'Netanya Stadium',
    city: 'Netanya',
    seats: 13610,
    poster: '/coming-soon/netanya.webp',
    homeClubs: ['Maccabi Netanya'],
  },
];

const TEAM_NAMES_HE: Record<string, string> = {
  'Hapoel Tel Aviv': 'הפועל תל אביב',
  'Maccabi Tel Aviv': 'מכבי תל אביב',
  'Maccabi Haifa': 'מכבי חיפה',
  'Beitar Jerusalem': 'בית״ר ירושלים',
  'Hapoel Jerusalem': 'הפועל ירושלים',
  'Ironi Kiryat Shmona': 'עירוני קריית שמונה',
  'Hapoel Haifa': 'הפועל חיפה',
  'Hapoel Be\'er Sheva': 'הפועל באר שבע',
  'Maccabi Netanya': 'מכבי נתניה',
};

const CITY_HE: Record<string, string> = {
  'Tel Aviv-Yafo': 'תל אביב–יפו',
  'Tel Aviv–Yafo': 'תל אביב–יפו',
  Jerusalem: 'ירושלים',
  Haifa: 'חיפה',
  "Be'er Sheva": 'באר שבע',
  'Petah Tikva': 'פתח תקווה',
  Netanya: 'נתניה',
};

const STADIUM_SHORT_HE: Record<string, string> = {
  bloomfield: 'בלומפילד',
  teddy: 'טדי',
  'sammy-ofer': 'סמי עופר',
};

const STADIUM_ORDER: Record<string, number> = {
  bloomfield: 0,
  teddy: 1,
  'sammy-ofer': 2,
};

const STADIUM_PASTELS: Record<string, string> = {
  bloomfield: '#F7B49D',
  teddy: '#B0CCF2',
  'sammy-ofer': '#EBD883',
};

const FALLBACK_PASTELS = ['#C4E3CB', '#E6C6EE', '#F7CFA0', '#BFE3EA'];

const FALLBACK_CROWD: Record<string, string> = {
  bloomfield: 'hapoel-home',
  teddy: 'hapoel-away',
  'sammy-ofer': 'maccabi-home',
};

const STADIUM_HOME_CLUBS: Record<string, string[]> = {
  bloomfield: ['Hapoel Tel Aviv', 'Maccabi Tel Aviv'],
  teddy: ['Beitar Jerusalem', 'Hapoel Jerusalem'],
  'sammy-ofer': ['Maccabi Haifa', 'Hapoel Haifa'],
};

export function stadiumHomeClubs(id: string): string[] {
  return STADIUM_HOME_CLUBS[id] ?? [];
}

export function clubSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function clubInfo(club?: string): ClubInfo {
  if (club && CLUB_TABLE[club]) return CLUB_TABLE[club];
  const name = club || 'מועדון';
  return {
    id: clubSlug(name) || 'club',
    nameEn: name,
    nameHe: TEAM_NAMES_HE[name] ?? name,
    surface: '#E6E4DC',
    accent: '#161614',
    ink: '#161614',
  };
}

export function teamNameHe(name?: string): string {
  if (!name) return '';
  return TEAM_NAMES_HE[name] ?? name;
}

export function cityHe(city: string): string {
  return CITY_HE[city] ?? city;
}

export function stadiumShortHe(s: StadiumIndexEntry): string {
  return STADIUM_SHORT_HE[s.id] ?? (s.name.he ?? s.name.en).replace(/^אצטדיון\s+/, '');
}

export function stadiumPastel(id: string, index: number): string {
  return STADIUM_PASTELS[id] ?? FALLBACK_PASTELS[index % FALLBACK_PASTELS.length];
}

export function stadiumDefaultCrowd(s: StadiumIndexEntry): string | undefined {
  return s.defaultCrowd ?? FALLBACK_CROWD[s.id];
}

export function orderStadiums(stadiums: StadiumIndexEntry[]): StadiumIndexEntry[] {
  return [...stadiums].sort((a, b) => {
    const oa = STADIUM_ORDER[a.id] ?? 99;
    const ob = STADIUM_ORDER[b.id] ?? 99;
    if (oa !== ob) return oa - ob;
    return (a.name.he ?? a.name.en).localeCompare(b.name.he ?? b.name.en, 'he');
  });
}

export function visibleExhibits(entries: TifoIndexEntry[]): TifoIndexEntry[] {
  return entries.filter((e) => !e.hidden);
}

export function formatTifoCountHe(n: number): string {
  return n === 1 ? 'תפאורה 1' : `${n} תפאורות`;
}

export function formatHeaderCountHe(n: number): string {
  return `${String(n).padStart(2, '0')} תפאורות`;
}

export function formatIndexBadge(index: number): string {
  return `№ ${String(index + 1).padStart(2, '0')}`;
}

export function sortKeyDate(entry: TifoIndexEntry): string {
  if (entry.match?.date) return entry.match.date;
  const m = /^(\d{4})\/(\d{2})$/.exec(entry.season ?? '');
  if (m) return `${m[1]}-08-00`;
  return '0000-00-00';
}

export function sortExhibits(entries: TifoIndexEntry[], sort: ExhibitSort): TifoIndexEntry[] {
  const out = [...entries];
  if (sort === 'title') {
    out.sort((a, b) => (a.title.he || a.title.en).localeCompare(b.title.he || b.title.en, 'he'));
  } else if (sort === 'oldest') {
    out.sort((a, b) => sortKeyDate(a).localeCompare(sortKeyDate(b)) || a.id.localeCompare(b.id));
  } else {
    out.sort((a, b) => sortKeyDate(b).localeCompare(sortKeyDate(a)) || b.id.localeCompare(a.id));
  }
  return out;
}

export function buildTeamSummaries(entries: TifoIndexEntry[]): TeamSummary[] {
  const map = new Map<string, TeamSummary>();
  for (const e of entries) {
    const info = clubInfo(e.club);
    const existing = map.get(info.id);
    if (existing) {
      existing.count += 1;
      existing.exhibits.push(e);
    } else {
      map.set(info.id, { club: info, count: 1, exhibits: [e] });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.club.nameHe.localeCompare(b.club.nameHe, 'he'));
}

export function buildStadiumClubOptions(stadiumId: string, stadiumExhibits: TifoIndexEntry[]): TeamSummary[] {
  const map = new Map<string, TeamSummary>();
  const homeOrder = new Map<string, number>();
  stadiumHomeClubs(stadiumId).forEach((name, idx) => {
    const info = clubInfo(name);
    homeOrder.set(info.id, idx);
    map.set(info.id, { club: info, count: 0, exhibits: [] });
  });
  for (const e of stadiumExhibits) {
    const info = clubInfo(e.club);
    const existing = map.get(info.id);
    if (existing) {
      existing.count += 1;
      existing.exhibits.push(e);
    } else {
      map.set(info.id, { club: info, count: 1, exhibits: [e] });
    }
  }
  return [...map.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const ha = homeOrder.get(a.club.id) ?? 99;
    const hb = homeOrder.get(b.club.id) ?? 99;
    if (ha !== hb) return ha - hb;
    return a.club.nameHe.localeCompare(b.club.nameHe, 'he');
  });
}

export function stadiumClubViewParams(
  stadium: StadiumIndexEntry,
  selectedClubId?: string,
): { crowd?: string; tenant?: string } {
  if (selectedClubId && stadium.tenants?.length) {
    const matched = stadium.tenants.find((t) => t.club && clubInfo(t.club).id === selectedClubId);
    if (matched) {
      return {
        tenant: matched.id,
        crowd: matched.id === 'maccabi' ? 'maccabi-home' : stadiumDefaultCrowd(stadium),
      };
    }
  }
  return { crowd: stadiumDefaultCrowd(stadium) };
}

export function seasonSpan(entries: TifoIndexEntry[]): string {
  const seasons = Array.from(new Set(entries.map((e) => e.season).filter(Boolean) as string[])).sort();
  if (!seasons.length) return '2025/26 — 2026/27';
  if (seasons.length === 1) return seasons[0];
  return `${seasons[0]} — ${seasons[seasons.length - 1]}`;
}

export function formatMatchDateHe(entry: TifoIndexEntry): string {
  const raw = entry.match?.date;
  if (!raw) return entry.season ? `עונת ${entry.season}` : '';
  const d = new Date(`${raw}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return raw;
  return new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export function formatFixtureHe(entry: TifoIndexEntry): string {
  const m = entry.match;
  if (!m?.home || !m?.away) {
    return entry.hypothetical ? 'שחזור אצטדיון' : '';
  }
  const fixture = `${teamNameHe(m.home)} נגד ${teamNameHe(m.away)}`;
  return m.score ? `${fixture} · ${m.score}` : fixture;
}

export function exhibitHref(entry: TifoIndexEntry): string {
  const light = entry.match?.kickoffLight ?? 'night';
  const params = new URLSearchParams({ light });
  if (entry.tenant) params.set('tenant', entry.tenant);
  return withBase(`/s/${entry.stadium}/tifos/${entry.id}?${params.toString()}`);
}

export function stadiumHref(stadiumId: string, cam = 'aerial', crowd?: string, tenant?: string): string {
  const params = new URLSearchParams();
  if (tenant) params.set('tenant', tenant);
  if (crowd) params.set('crowd', crowd);
  const qs = params.toString();
  return withBase(`/s/${stadiumId}/views/${cam}${qs ? `?${qs}` : ''}`);
}

export function readMuseumRoute(search: string): MuseumRoute {
  const q = new URLSearchParams(search);
  const sortRaw = q.get('sort');
  const sort: ExhibitSort = sortRaw === 'oldest' || sortRaw === 'title' ? sortRaw : 'newest';
  const venueId = q.get('venue');
  if (venueId) {
    const club = q.get('club') || undefined;
    return club ? { view: 'stadium', id: venueId, sort, club } : { view: 'stadium', id: venueId, sort };
  }
  const teamId = q.get('team');
  if (teamId) return { view: 'team', id: teamId, sort };
  if (q.get('tab') === 'teams') return { view: 'teams' };
  return { view: 'stadiums' };
}

export function writeMuseumRoute(route: MuseumRoute): string {
  const q = new URLSearchParams();
  if (route.view === 'teams') {
    q.set('tab', 'teams');
  } else if (route.view === 'stadium') {
    q.set('venue', route.id);
    if (route.club) q.set('club', route.club);
    if (route.sort !== 'newest') q.set('sort', route.sort);
  } else if (route.view === 'team') {
    q.set('team', route.id);
    if (route.sort !== 'newest') q.set('sort', route.sort);
  }
  const qs = q.toString();
  return qs ? `?${qs}` : '';
}
