import type { StadiumSpec, StandSide } from '../spec/types';
import {
  createFireworksPreset,
  createPyroPreset,
  createSmokePreset,
  type BlueprintElement,
  type TifoBlueprint,
} from '../tifo/primitives/schema';
import type { ResolvedSpanAdvice, SpanRegionQuery } from '../tifo/primitives/stand-address';
import { buildSammyMadMickeyBlueprint } from './sammy-mickey-preset';

export interface ClubPalettePreset {
  id: string;
  labelHe: string;
  primary: string;
  secondary: string;
  accent: string;
  bannerTextHe: string;
  shortTextHe: string;
  yearText: string;
}

export const CLUB_PALETTES: Record<string, ClubPalettePreset> = {
  hapoel: {
    id: 'hapoel',
    labelHe: 'הפועל תל אביב',
    primary: '#d3121f',
    secondary: '#f2efe9',
    accent: '#1c1a1d',
    bannerTextHe: 'הפועל תל אביב',
    shortTextHe: 'שער 5',
    yearText: '1923',
  },
  maccabi: {
    id: 'maccabi',
    labelHe: 'מכבי תל אביב',
    primary: '#f5c400',
    secondary: '#0038a8',
    accent: '#f2efe9',
    bannerTextHe: 'מכבי תל אביב',
    shortTextHe: 'שער 11',
    yearText: '1906',
  },
  beitar: {
    id: 'beitar',
    labelHe: 'בית״ר ירושלים',
    primary: '#ffd100',
    secondary: '#111111',
    accent: '#f2efe9',
    bannerTextHe: 'בית״ר ירושלים',
    shortTextHe: 'המזרחי',
    yearText: '1936',
  },
  'maccabi-haifa': {
    id: 'maccabi-haifa',
    labelHe: 'מכבי חיפה',
    primary: '#008c3c',
    secondary: '#f2efe9',
    accent: '#101810',
    bannerTextHe: 'מכבי חיפה',
    shortTextHe: 'אבי רן',
    yearText: '1913',
  },
};

export function clubPaletteFor(stadium: string, tenantId?: string): ClubPalettePreset {
  if (tenantId && CLUB_PALETTES[tenantId]) return CLUB_PALETTES[tenantId];
  if (stadium === 'teddy') return CLUB_PALETTES.beitar;
  if (stadium === 'sammy-ofer') return CLUB_PALETTES['maccabi-haifa'];
  return CLUB_PALETTES.hapoel;
}

export function primaryStandFor(stadium: string, tenantId?: string, available?: readonly StandSide[]): StandSide {
  const has = (s: StandSide) => !available || available.includes(s);
  if (stadium === 'bloomfield' && tenantId === 'maccabi' && has('south')) return 'south';
  if (stadium === 'teddy' && has('east')) return 'east';
  if (has('north')) return 'north';
  return available?.[0] ?? 'north';
}

export const STAND_LABELS_HE: Record<StandSide, string> = {
  north: 'צפוני',
  east: 'מזרחי',
  south: 'דרומי',
  west: 'מערבי',
};

/**
 * Stadium-specific authentic Hebrew stand names pulled from stadium.json
 * (e.g. Bloomfield: שער 4-5 / שער 7-8 / שער 10-11 / שער 2-13; Sammy Ofer: יציע אבי רן).
 */
export function standLabelsFromSpec(spec?: StadiumSpec | null): Record<StandSide, string> {
  const out: Record<StandSide, string> = { ...STAND_LABELS_HE };
  if (!spec?.stands) return out;
  for (const side of ['north', 'east', 'south', 'west'] as const) {
    const he = spec.stands[side]?.name?.he?.trim();
    if (he) out[side] = he;
  }
  return out;
}

/** Stadium-aware starter chat examples using the venue's real gate/stand vocabulary. */
export function examplePromptsForStadium(
  stadium: string,
  tenantId: string | undefined,
  labels: Record<StandSide, string>,
): string[] {
  if (stadium === 'bloomfield') {
    if (tenantId === 'maccabi') {
      return [
        `עצב תפאורת 360° על כל בלומפילד: ${labels.south} עם דגל פריסה "שער 11" ו־36 אבוקות לכל האורך, ${labels.east} פסים צהוב־כחול, ${labels.north} כיתוב "1906"`,
        `שים את סמל מכבי תל אביב מימין ומשמאל לכיתוב על דגל הפריסה ב${labels.south} ותוסיף מלא פלאשים לבנים בקצוות`,
        `החלף את ${labels.south} לפסיפס פלקטים נקי עם הכיתוב "1906" בתאורת שקיעה`,
        `נקה את ${labels.north} ושים עליו דגל פריסה ענק במרכז`,
      ];
    }
    return [
      `תשנה את דגל הפריסה ב${labels.north} ל-"UH99" עם סמל הפועל מימין ומשמאל, אבוקות לכל האורך ופלאשים לבנים בקצוות`,
      `עצב תפאורת 360° על כל בלומפילד: ${labels.north} עם דגל פריסה "שער 5", ${labels.east} פסים אנכיים, ${labels.south} כיתוב "1923", ו${labels.west} שחמט`,
      `החלף את ${labels.north} לפסיפס פלקטים נקי עם הכיתוב "1923" בתאורת שקיעה`,
      `נקה את ${labels.south} ושים עליו דגל פריסה ענק במרכז`,
    ];
  }
  if (stadium === 'sammy-ofer') {
    return [
      `עצב תפאורה ב${labels.north}: דגל פריסה "אבי רן" עם סמל מכבי חיפה מימין ומשמאל, אבוקות לכל האורך ופלאשים לבנים בקצוות`,
      `עצב תפאורת 360° על כל סמי עופר: ${labels.north}, ${labels.east}, ${labels.south} ו${labels.west}`,
      `החלף את ${labels.north} לפסיפס פלקטים נקי עם הכיתוב "1913"`,
    ];
  }
  // Teddy
  return [
    `עצב תפאורה ב${labels.east}: דגל פריסה ענק עם סמל בית״ר ירושלים מימין ומשמאל, אבוקות לכל האורך ופלאשים בקצוות`,
    `עצב תפאורת 360° על כל אצטדיון טדי`,
    `החלף את ${labels.east} לפסיפס פלקטים עם הכיתוב "1936"`,
  ];
}

export const REGION_LABELS_HE: Record<SpanRegionQuery, string> = {
  all: 'כל היציע',
  'left-half': 'חצי שמאל',
  'right-half': 'חצי ימין',
  center: 'מרכז היציע',
  'lower-tier': 'יציע תחתון',
  'upper-tier': 'יציע עליון',
};

export type ResolveSpanFn = (stand: StandSide, region?: SpanRegionQuery) => ResolvedSpanAdvice;

export interface StarterPreset {
  id: string;
  nameHe: string;
  subtitleHe: string;
  initialCamera?: StandSide | 'aerial';
  /** Optional club/stadium scope so Bloomfield Hapoel museum presets never show up on Sammy Ofer or Teddy. */
  onlyStadium?: string;
  onlyTenant?: string;
  build: (args: {
    stadium: string;
    tenantId?: string;
    geometryVersion: string;
    stand: StandSide;
    availableStands: readonly StandSide[];
    resolveSpan: ResolveSpanFn;
  }) => TifoBlueprint;
}

export function makeStarterPresets(stadium?: string, tenantId?: string): StarterPreset[] {
  const all: StarterPreset[] = [
    {
      id: 'full-bowl-360',
      nameHe: 'כל האצטדיון · 360°',
      subtitleHe: 'תפאורה מלאה על כל 4 היציעים במקביל — צפוני, מזרחי, דרומי ומערבי',
      initialCamera: 'aerial',
      build({ stadium, tenantId, geometryVersion, stand, availableStands, resolveSpan }) {
        const club = clubPaletteFor(stadium, tenantId);
        const stands = availableStands.length ? [...availableStands] : ([stand] as StandSide[]);
        const elements: BlueprintElement[] = [];

        for (const s of stands) {
          const all = resolveSpan(s, 'all');
          if (s === stand) {
            const left = resolveSpan(s, 'left-half');
            const right = resolveSpan(s, 'right-half');
            const pyro = createPyroPreset({
              id: `flares-${s}`,
              preset: 'handFlares',
              stand: s,
              where: all.where,
              colorId: 'primary',
              count: 20,
              row: 1,
            });
            elements.push(
              {
                id: `flags-${s}`,
                kind: 'handFlags',
                stand: s,
                colors: ['primary', 'secondary'],
                proceduralSeats: {
                  mode: 'checkerboard',
                  stand: s,
                  where: all.where,
                  colorIds: ['primary', 'secondary'],
                  cols: 12,
                  rowsCount: 4,
                },
              },
              {
                id: `front-${s}`,
                kind: 'frontBanner',
                stand: s,
                proceduralBanner: {
                  stand: s,
                  where: left.where,
                  heightM: 2.8,
                  artwork: {
                    source: 'text',
                    text: club.bannerTextHe,
                    textColor: club.secondary,
                    backgroundColor: club.primary,
                    borderColor: club.secondary,
                    fontWeight: 'black',
                  },
                },
              },
              {
                id: `drop-${s}`,
                kind: 'dropBanner',
                stand: s,
                proceduralBanner: {
                  stand: s,
                  where: right.where,
                  rows: [2, 16],
                  artwork: {
                    source: 'text',
                    text: club.shortTextHe,
                    textColor: club.primary,
                    backgroundColor: club.secondary,
                    borderColor: club.primary,
                    fontWeight: 'black',
                  },
                },
              },
              pyro,
            );
          } else if (s === 'east' || s === 'west') {
            elements.push({
              id: `cards-${s}`,
              kind: 'cards',
              stand: s,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'stripes',
                stand: s,
                where: all.where,
                colorIds: ['primary', 'secondary'],
                orientation: s === 'east' ? 'vertical' : 'horizontal',
                stripes: s === 'east' ? 11 : 5,
              },
            });
          } else {
            elements.push({
              id: `cards-${s}`,
              kind: 'cards',
              stand: s,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'text',
                stand: s,
                where: all.where,
                text: club.yearText,
                fgColorId: 'secondary',
                bgColorId: 'primary',
              },
            });
          }
        }

        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: `תפאורת 360° · ${club.labelHe}`, en: `360° Full Bowl · ${stadium}` },
          stands,
          palette: [
            { id: 'primary', color: club.primary },
            { id: 'secondary', color: club.secondary },
            { id: 'accent', color: club.accent },
          ],
          elements,
        };
      },
    },
    {
      id: 'derby-night',
      nameHe: 'ליל דרבי · יציע מרכזי',
      subtitleHe: 'שלט חזית, דגל פריסה, שחמט דגלונים ו־20 אבוקות זוהרות',
      build({ stadium, tenantId, geometryVersion, stand, resolveSpan }) {
        const club = clubPaletteFor(stadium, tenantId);
        const left = resolveSpan(stand, 'left-half');
        const right = resolveSpan(stand, 'right-half');
        const all = resolveSpan(stand, 'all');
        const pyro = createPyroPreset({
          id: 'flares-row1',
          preset: 'handFlares',
          stand,
          where: all.where,
          colorId: 'primary',
          count: 20,
          row: 1,
        });
        const smoke = {
          ...createSmokePreset({
            id: 'smoke-row1',
            preset: 'flareSmoke',
            stand,
            where: all.where,
            colorId: 'secondary',
            litBy: [pyro.id],
          }),
          density: 0.22,
          scale: 0.82,
          riseM: 7.0,
        };
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: `ליל דרבי · ${club.labelHe}`, en: `Derby Night · ${stadium}` },
          stands: [stand],
          palette: [
            { id: 'primary', color: club.primary },
            { id: 'secondary', color: club.secondary },
            { id: 'accent', color: club.accent },
          ],
          elements: [
            {
              id: 'front-banner-1',
              kind: 'frontBanner',
              stand,
              proceduralBanner: {
                stand,
                where: left.where,
                heightM: 2.8,
                artwork: {
                  source: 'text',
                  text: club.bannerTextHe,
                  textColor: club.secondary,
                  backgroundColor: club.primary,
                  borderColor: club.secondary,
                  fontWeight: 'black',
                },
              },
            },
            {
              id: 'drop-banner-1',
              kind: 'dropBanner',
              stand,
              proceduralBanner: {
                stand,
                where: right.where,
                rows: [6, 28],
                artwork: {
                  source: 'text',
                  text: club.shortTextHe,
                  textColor: club.primary,
                  backgroundColor: club.secondary,
                  borderColor: club.primary,
                  fontWeight: 'black',
                },
              },
            },
            {
              id: 'flags-checker',
              kind: 'handFlags',
              stand,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'checkerboard',
                stand,
                where: all.where,
                colorIds: ['primary', 'secondary'],
                cols: 12,
                rowsCount: 4,
              },
            },
            pyro,
            smoke,
          ],
        };
      },
    },
    {
      id: 'museum-baim-litrof',
      onlyStadium: 'bloomfield',
      onlyTenant: 'hapoel',
      nameHe: 'שחזור מוזיאון · באים לטרוף!',
      subtitleHe: 'איור המפלצת המקורי, 2 מנואלות חזית ("באים" / "לטרוף!") ודגלונים אדום־לבן',
      initialCamera: 'north',
      build({ stadium, geometryVersion, stand, resolveSpan }) {
        const s: StandSide = stadium === 'bloomfield' ? 'north' : stand;
        const all = resolveSpan(s, 'all');
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: 'באים לטרוף! · שער 4-5', en: 'Coming to Devour! · Studio Remix' },
          stands: [s],
          palette: [
            { id: 'primary', color: '#d3121f' },
            { id: 'secondary', color: '#f2efe9' },
            { id: 'accent', color: '#1c1a1d' },
          ],
          elements: [
            {
              id: 'flags-baim',
              kind: 'handFlags',
              stand: s,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'checkerboard',
                stand: s,
                where: all.where,
                colorIds: ['primary', 'secondary'],
                cols: 14,
                rowsCount: 5,
              },
            },
            {
              id: 'drop-figure',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.22, 0.78] },
                mount: 'vertical',
                heightM: 21.0,
                artwork: {
                  source: 'image',
                  url: '/tifos/2025-26-r01-baim-litrof/design/figure.png',
                  fit: 'contain',
                },
              },
            },
            {
              id: 'manuela-baim',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.06, 0.44] },
                heightM: 1.9,
                artwork: {
                  source: 'image',
                  url: '/tifos/2025-26-r01-baim-litrof/design/banner-baim.png',
                  fit: 'cover',
                },
              },
            },
            {
              id: 'manuela-litrof',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.56, 0.94] },
                heightM: 1.9,
                artwork: {
                  source: 'image',
                  url: '/tifos/2025-26-r01-baim-litrof/design/banner-litrof.png',
                  fit: 'cover',
                },
              },
            },
          ],
        };
      },
    },
    {
      id: 'museum-tfarku-otam',
      onlyStadium: 'bloomfield',
      onlyTenant: 'hapoel',
      nameHe: 'שחזור מוזיאון · תפרקו אותם! (360° + זיקוקים)',
      subtitleHe: 'איור הדרבי המקורי, אבוקות ידניות, פלאשים בקצוות, עשן נפחי וזיקוקים באוויר',
      initialCamera: 'north',
      build({ stadium, geometryVersion, stand, availableStands, resolveSpan }) {
        const s: StandSide = stadium === 'bloomfield' ? 'north' : stand;
        const hasEast = availableStands.includes('east');
        const all = resolveSpan(s, 'all');
        const elements: BlueprintElement[] = [
          {
            id: 'flags-tfarku',
            kind: 'handFlags',
            stand: s,
            colors: ['primary', 'secondary'],
            proceduralSeats: {
              mode: 'stripes',
              stand: s,
              where: all.where,
              colorIds: ['primary', 'secondary'],
              orientation: 'vertical',
              stripes: 11,
            },
          },
          {
            id: 'drop-tfarku',
            kind: 'manuela',
            stand: s,
            proceduralBanner: {
              stand: s,
              where: { spanU: [0.2, 0.8] },
              mount: 'vertical',
              heightM: 18.0,
              artwork: {
                source: 'image',
                url: '/tifos/2025-26-tfarku-otam/design/figures.png',
                fit: 'contain',
              },
            },
          },
          createPyroPreset({ id: 'flares-front-tfarku', preset: 'handFlares', stand: s, pattern: 'front-line', count: 32, colorId: 'primary' }),
          createPyroPreset({ id: 'strobes-edges-tfarku', preset: 'strobes', stand: s, pattern: 'edges', count: 36, colorId: 'white' }),
          createSmokePreset({ id: 'smoke-tfarku', preset: 'flareSmoke', stand: s, where: all.where, litBy: ['flares-front-tfarku'], colorId: 'secondary' }),
          createFireworksPreset({ id: 'fireworks-tfarku', stand: s, shellCount: 16, colorIds: ['primary', 'secondary'] }),
        ];
        if (hasEast) {
          elements.push(
            createPyroPreset({ id: 'pitch-flares-east', preset: 'pitchFlares', stand: 'east', pattern: 'front-line', count: 20, colorId: 'primary' }),
          );
        }
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: 'תפרקו אותם! · מופע פירו וזיקוקים', en: 'Take Them Apart! · Studio Remix' },
          stands: hasEast ? [s, 'east'] : [s],
          palette: [
            { id: 'primary', color: '#d3121f' },
            { id: 'secondary', color: '#f2efe9' },
            { id: 'accent', color: '#1c1a1d' },
          ],
          elements,
        };
      },
    },
    {
      id: 'museum-ultras-1999',
      onlyStadium: 'bloomfield',
      onlyTenant: 'hapoel',
      nameHe: 'שחזור מוזיאון · אולטראס הפועל ובניו (סרטים + 1999)',
      subtitleHe: 'השטן המצויר, סרטי נייר, מנואלה 1999 המקורית, אבוקות ידניות, פלאשים ועשן נפחי',
      initialCamera: 'north',
      build({ stadium, geometryVersion, stand, resolveSpan }) {
        const s: StandSide = stadium === 'bloomfield' ? 'north' : stand;
        const all = resolveSpan(s, 'all');
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: 'אולטראס הפועל ובניו · 1999', en: 'Ultras Hapoel & Sons · Studio Remix' },
          stands: [s],
          palette: [
            { id: 'primary', color: '#d3121f' },
            { id: 'secondary', color: '#f2efe9' },
            { id: 'accent', color: '#1c1a1d' },
          ],
          elements: [
            {
              id: 'streamers-main',
              kind: 'streamers',
              stand: s,
              colors: ['primary', 'secondary'],
              rows: [7, 34],
              region: all.where,
            },
            {
              id: 'drop-devil',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.18, 0.82] },
                mount: 'vertical',
                heightM: 18.5,
                artwork: {
                  source: 'image',
                  url: '/tifos/2026-27-r01-vs-beitar/design/devil.png',
                  fit: 'contain',
                },
              },
            },
            {
              id: 'manuela-1999',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.15, 0.85] },
                heightM: 1.85,
                artwork: {
                  source: 'image',
                  url: '/tifos/2026-27-r01-vs-beitar/design/banner-1999.png',
                  fit: 'cover',
                },
              },
            },
            createPyroPreset({ id: 'flares-1999', preset: 'handFlares', stand: s, pattern: 'front-line', count: 28, colorId: 'primary' }),
            createPyroPreset({ id: 'strobes-1999', preset: 'strobes', stand: s, pattern: 'edges', count: 36, colorId: 'white' }),
            createSmokePreset({ id: 'smoke-1999', preset: 'flareSmoke', stand: s, where: all.where, litBy: ['flares-1999'], colorId: 'secondary' }),
          ],
        };
      },
    },
    {
      id: 'museum-maccabi-1906',
      onlyStadium: 'bloomfield',
      onlyTenant: 'maccabi',
      nameHe: 'שחזור מוזיאון · מכבי שער 10-11 (3 דגלים + 1906)',
      subtitleHe: 'שלושה דגלי פריסה זה לצד זה, דגלונים צהוב־כחול, מנואלה חזית ופלאשים בקצוות',
      initialCamera: 'south',
      build({ stadium, geometryVersion, stand, resolveSpan }) {
        const s: StandSide = stadium === 'bloomfield' ? 'south' : stand;
        const all = resolveSpan(s, 'all');
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: 'שער 10-11 · 1906 · מכבי תל אביב', en: 'Gate 10-11 Triptych · Studio Recreation' },
          stands: [s],
          palette: [
            { id: 'primary', color: '#f5c400' },
            { id: 'secondary', color: '#0038a8' },
            { id: 'accent', color: '#ffffff' },
          ],
          elements: [
            {
              id: 'flags-maccabi',
              kind: 'handFlags',
              stand: s,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'checkerboard',
                stand: s,
                where: all.where,
                colorIds: ['primary', 'secondary'],
                cols: 14,
                rowsCount: 5,
              },
            },
            {
              id: 'drop-left-mta',
              kind: 'dropBanner',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.05, 0.32] },
                rows: [4, 22],
                artwork: {
                  source: 'text',
                  text: 'GATE 11',
                  textColor: '#f5c400',
                  backgroundColor: '#0038a8',
                  backgroundStyle: 'solid',
                  borderColor: '#f5c400',
                  fontWeight: 'black',
                  fontScale: 1,
                },
              },
            },
            {
              id: 'drop-center-1906',
              kind: 'dropBanner',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.35, 0.65] },
                rows: [4, 26],
                artwork: {
                  source: 'text',
                  text: '1906',
                  subtitle: 'MACCABI FANATICS',
                  textColor: '#0038a8',
                  backgroundColor: '#f5c400',
                  backgroundStyle: 'solid',
                  borderColor: '#0038a8',
                  fontWeight: 'black',
                  fontScale: 1.05,
                  crestLeft: 'maccabi-tel-aviv',
                  crestRight: 'maccabi-tel-aviv',
                },
              },
            },
            {
              id: 'drop-right-mta',
              kind: 'dropBanner',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.68, 0.95] },
                rows: [4, 22],
                artwork: {
                  source: 'text',
                  text: 'שער 11',
                  textColor: '#f5c400',
                  backgroundColor: '#0038a8',
                  backgroundStyle: 'solid',
                  borderColor: '#f5c400',
                  fontWeight: 'black',
                  fontScale: 1,
                },
              },
            },
            {
              id: 'manuela-mta',
              kind: 'manuela',
              stand: s,
              proceduralBanner: {
                stand: s,
                where: { spanU: [0.1, 0.9] },
                heightM: 2.9,
                artwork: {
                  source: 'text',
                  text: 'מכבי תל אביב',
                  textColor: '#0038a8',
                  backgroundColor: '#f5c400',
                  backgroundStyle: 'solid',
                  borderColor: '#0038a8',
                  fontWeight: 'black',
                  fontScale: 1,
                  crestLeft: 'maccabi-tel-aviv',
                  crestRight: 'maccabi-tel-aviv',
                },
              },
            },
            createPyroPreset({ id: 'strobes-mta', preset: 'strobes', stand: s, pattern: 'edges', count: 44, colorId: 'white' }),
          ],
        };
      },
    },
    {
      id: 'sammy-mad-mickey',
      nameHe: 'מיקי מאוס משוגע · רצועה ← אבוקות',
      subtitleHe: 'שחזור יציע אבי רן: פסיפס + רצועת מרפסת עם עיני X כועסות ← הדלקת אבוקות אש בעיניים',
      initialCamera: 'north',
      onlyStadium: 'sammy-ofer',
      build({ tenantId, geometryVersion }) {
        return buildSammyMadMickeyBlueprint(geometryVersion, tenantId);
      },
    },
    {
      id: 'giant-mosaic-text',
      nameHe: 'פסיפס כיתוב ענק',
      subtitleHe: 'אלפי פלקטים יוצרים כיתוב ענק ונקי לאורך כל היציע',
      build({ stadium, tenantId, geometryVersion, stand, resolveSpan }) {
        const club = clubPaletteFor(stadium, tenantId);
        const all = resolveSpan(stand, 'all');
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'golden',
          title: { he: `פסיפס ${club.yearText} · ${club.labelHe}`, en: `${club.yearText} Card Mosaic` },
          stands: [stand],
          palette: [
            { id: 'primary', color: club.primary },
            { id: 'secondary', color: club.secondary },
            { id: 'accent', color: club.accent },
          ],
          elements: [
            {
              id: 'cards-text-1',
              kind: 'cards',
              stand,
              colors: ['primary', 'secondary'],
              proceduralSeats: {
                mode: 'text',
                stand,
                where: all.where,
                text: club.yearText,
                fgColorId: 'secondary',
                bgColorId: 'primary',
              },
            },
            {
              id: 'front-banner-1',
              kind: 'frontBanner',
              stand,
              proceduralBanner: {
                stand,
                where: all.where,
                heightM: 2.5,
                artwork: {
                  source: 'text',
                  text: club.bannerTextHe,
                  textColor: club.primary,
                  backgroundColor: club.secondary,
                  borderColor: club.primary,
                  fontWeight: 'black',
                },
              },
            },
          ],
        };
      },
    },
    {
      id: 'clean-canvas',
      nameHe: 'לוח נקי',
      subtitleHe: 'התחל מאפס ועצב כל יציע בנפרד או את כל האצטדיון יחד',
      build({ stadium, tenantId, geometryVersion, stand }) {
        const club = clubPaletteFor(stadium, tenantId);
        return {
          schemaVersion: 1,
          stadium,
          stadiumGeometryVersion: geometryVersion,
          lighting: 'night',
          title: { he: `תפאורה חדשה · ${club.labelHe}`, en: 'New Tifo' },
          stands: [stand],
          palette: [
            { id: 'primary', color: club.primary },
            { id: 'secondary', color: club.secondary },
            { id: 'accent', color: club.accent },
          ],
          elements: [],
        };
      },
    },
  ];
  if (!stadium) return all;
  return all.filter((p) => {
    if (p.onlyStadium && p.onlyStadium !== stadium) return false;
    if (p.onlyTenant && p.onlyTenant !== (tenantId ?? 'hapoel')) return false;
    return true;
  });
}

export type QuickElementKind =
  | 'frontBanner'
  | 'dropBanner'
  | 'manuela'
  | 'cards'
  | 'handFlags'
  | 'pyro'
  | 'strobes'
  | 'smoke'
  | 'fireworks'
  | 'streamers';

export function createQuickElement(
  kind: QuickElementKind,
  args: {
    stand: StandSide;
    region: SpanRegionQuery;
    resolveSpan: ResolveSpanFn;
    club: ClubPalettePreset;
    existingIds: ReadonlySet<string>;
    imageBlobUrl?: string;
  },
): BlueprintElement {
  const { stand, region, resolveSpan, club, existingIds, imageBlobUrl } = args;
  const span = resolveSpan(stand, region);
  let seq = 1;
  while (existingIds.has(`${kind}-${seq}`)) seq++;
  const id = `${kind}-${seq}`;

  switch (kind) {
    case 'manuela':
      return {
        id,
        kind: 'manuela',
        stand,
        proceduralBanner: {
          stand,
          where: { spanU: [0.22, 0.78] },
          mount: 'vertical',
          heightM: 18.0,
          artwork: imageBlobUrl
            ? { source: 'image', url: imageBlobUrl, fit: 'contain' }
            : {
                source: 'text',
                text: club.shortTextHe,
                subtitle: club.bannerTextHe,
                textColor: club.secondary,
                backgroundColor: club.primary,
                borderColor: club.secondary,
                fontWeight: 'black',
              },
        },
      };
    case 'frontBanner':
      return {
        id,
        kind: 'frontBanner',
        stand,
        proceduralBanner: {
          stand,
          where: span.where,
          mount: 'rail',
          heightM: 1.9,
          artwork: imageBlobUrl
            ? { source: 'image', url: imageBlobUrl, fit: 'cover' }
            : {
                source: 'text',
                text: club.bannerTextHe,
                textColor: club.secondary,
                backgroundColor: club.primary,
                borderColor: club.secondary,
                fontWeight: 'black',
              },
        },
      };
    case 'dropBanner':
      return {
        id,
        kind: 'dropBanner',
        stand,
        proceduralBanner: {
          stand,
          where: span.where,
          rows: [2, 18],
          artwork: imageBlobUrl
            ? { source: 'image', url: imageBlobUrl, fit: 'cover' }
            : {
                source: 'text',
                text: club.shortTextHe,
                textColor: club.primary,
                backgroundColor: club.secondary,
                borderColor: club.primary,
                fontWeight: 'black',
              },
        },
      };
    case 'cards':
      return {
        id,
        kind: 'cards',
        stand,
        colors: ['primary', 'secondary'],
        proceduralSeats: {
          mode: 'stripes',
          stand,
          where: span.where,
          colorIds: ['primary', 'secondary'],
          orientation: 'vertical',
          stripes: 8,
        },
      };
    case 'handFlags':
      return {
        id,
        kind: 'handFlags',
        stand,
        colors: ['primary', 'secondary'],
        proceduralSeats: {
          mode: 'checkerboard',
          stand,
          where: span.where,
          colorIds: ['primary', 'secondary'],
          cols: 12,
          rowsCount: 4,
        },
      };
    case 'pyro':
      return createPyroPreset({
        id,
        preset: 'handFlares',
        stand,
        where: span.where,
        pattern: 'front-line',
        colorId: 'primary',
        count: 32,
      });
    case 'strobes':
      return createPyroPreset({
        id,
        preset: 'strobes',
        stand,
        where: span.where,
        pattern: 'edges',
        colorId: 'white',
        count: 44,
      });
    case 'smoke':
      return createSmokePreset({
        id,
        preset: 'smokeBombs',
        stand,
        where: span.where,
        colorId: 'primary',
        emitters: 16,
      });
    case 'fireworks':
      return createFireworksPreset({
        id,
        stand,
        shellCount: 14,
        colorIds: ['primary', 'secondary'],
      });
    case 'streamers':
      return {
        id,
        kind: 'streamers',
        stand,
        colors: ['primary', 'secondary'],
        region: span.where,
      };
  }
}
