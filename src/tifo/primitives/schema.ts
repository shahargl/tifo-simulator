import { z } from 'zod';
import type { StandSide } from '../../spec/types';
import type { TifoElement, TifoPaletteEntry, TifoSpec, TifoWhere } from '../types';

/** Hard resource caps so no AI prompt or malicious payload can freeze a viewer's browser. */
export const STUDIO_CAPS = {
  maxElements: 32,
  maxPaletteEntries: 24,
  maxBanners: 10,
  maxFlaresPerElement: 500,
  maxTotalFlares: 1500,
  maxSmokeEmittersPerElement: 40,
  maxFireworkShells: 24,
  maxRleGridWidth: 320,
  maxRleGridHeight: 96,
} as const;

export const CLUB_CREST_IDS = [
  'hapoel-tel-aviv',
  'maccabi-tel-aviv',
  'beitar-jerusalem',
  'hapoel-jerusalem',
  'maccabi-haifa',
  'hapoel-haifa',
  'hapoel-beer-sheva',
  'maccabi-netanya',
  'ironi-kiryat-shmona',
] as const;

export type ClubCrestId = (typeof CLUB_CREST_IDS)[number];
const clubCrestSchema = z.enum(CLUB_CREST_IDS);

export const pyroPatternSchema = z.enum([
  'front-line',
  'top-row',
  'edges',
  'left-edge',
  'right-edge',
  'perimeter',
  'scattered',
  'text',
  'points',
]);

const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, 'Expected 6-digit hex color');
const standSideSchema = z.enum(['north', 'east', 'south', 'west']);
const slugIdSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i);

export const whereSchema = z.object({
  fromEntrance: z.string().min(1).max(24).optional(),
  toEntrance: z.string().min(1).max(24).optional(),
  blocks: z.array(z.string().min(1).max(32)).max(128).optional(),
  /** Photoshop-grade continuous horizontal span [u0, u1] in viewer left→right normalized [0..1]. */
  spanU: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
});

export const paletteEntrySchema = z.object({
  id: slugIdSchema,
  color: hexColorSchema,
  note: z.string().max(160).optional(),
});

/** Deterministic RLE palette-index grid (for imageMosaic seat displays). */
export const rleMosaicGridSchema = z.object({
  width: z.number().int().min(4).max(STUDIO_CAPS.maxRleGridWidth),
  height: z.number().int().min(4).max(STUDIO_CAPS.maxRleGridHeight),
  /** Palette IDs indexed by run values (0..palette.length - 1). */
  palette: z.array(slugIdSchema).min(2).max(16),
  /** Run-length pairs: [paletteIndex, count]. Sum of counts must equal width * height. */
  runs: z.array(z.tuple([z.number().int().min(0).max(15), z.number().int().min(1).max(32768)])).min(1).max(24576),
});

export type RleMosaicGrid = z.infer<typeof rleMosaicGridSchema>;

/** Declarative artwork source for procedural banners (dropBanner / frontBanner / manuela). */
export const bannerArtworkSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('image'),
    /** Must pass asset-policy allowlist (Supabase bucket origin or local Studio blob:). */
    url: z.string().min(1).max(1024),
    fit: z.enum(['cover', 'contain', 'stretch']).default('cover'),
    backgroundColor: hexColorSchema.optional(),
    /** 'handPainted' renders realistic hand-painted ultras cloth (acrylic posterization + ink contours + sewn strips); 'printed' keeps crisp original print. */
    style: z.enum(['handPainted', 'printed']).optional(),
    /** Automatically remove flat/photo background around the main subject so vertical Manuelas hang as authentic cut-out cloth silhouettes. */
    cutout: z.boolean().optional(),
  }),
  z.object({
    source: z.literal('text'),
    text: z.string().min(1).max(120),
    subtitle: z.string().max(80).optional(),
    textColor: hexColorSchema.default('#ffffff'),
    backgroundColor: hexColorSchema.default('#c8102e'),
    secondaryColor: hexColorSchema.optional(),
    backgroundStyle: z.enum(['solid', 'gradient', 'stripes']).optional(),
    borderColor: hexColorSchema.optional(),
    fontWeight: z.enum(['bold', 'black']).default('black'),
    fontScale: z.number().min(0.4).max(1.6).optional(),
    crestLeft: clubCrestSchema.optional(),
    crestRight: clubCrestSchema.optional(),
  }),
  z.object({
    source: z.literal('stripes'),
    colors: z.array(hexColorSchema).min(1).max(4),
    orientation: z.enum(['vertical', 'horizontal']).default('vertical'),
    stripes: z.number().int().min(2).max(24).default(5),
  }),
  z.object({
    source: z.literal('svg'),
    /** Self-contained flat-color geometric SVG rendered as hand-painted ultras banner cloth (sanitized before rasterization). */
    svg: z.string().min(16).max(24000),
  }),
]);

export type BannerArtwork = z.infer<typeof bannerArtworkSchema>;

/** Procedural geometry descriptor attached to a banner element inside a Studio blueprint. */
export const proceduralBannerSchema = z.object({
  stand: standSideSchema,
  where: whereSchema.optional(),
  rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
  /** Mounting geometry: 'rake' (overhead drop banner on crowd), 'vertical' (hoisted pulley Manuela), 'rail' (front fence banner). */
  mount: z.enum(['rake', 'vertical', 'rail']).optional(),
  /** For vertical Manuela (8-26 m) or frontBanner/rail (1-5 m): height in metres and bottom offset above tread. */
  heightM: z.number().min(0.6).max(28).optional(),
  bottomOffsetM: z.number().min(-3.5).max(8).optional(),
  inFrontM: z.number().min(0.1).max(2.5).optional(),
  /** For dropBanner: clearance above treads (m) and front hang drop (m). */
  heldM: z.number().min(1.4).max(4.5).optional(),
  hangM: z.number().min(0).max(5).optional(),
  /** For vertical hoisted Manuelas: pulley rise animation duration in seconds (0 disables). */
  hoistDurationS: z.number().min(0).max(12).optional(),
  artwork: bannerArtworkSchema,
});

export type ProceduralBannerSpec = z.infer<typeof proceduralBannerSchema>;

/** Procedural seat pattern descriptor for handFlags / cards elements inside a Studio blueprint. */
export const proceduralSeatPatternSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('solid'),
    stand: standSideSchema,
    where: whereSchema.optional(),
    rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
    colorId: slugIdSchema,
  }),
  z.object({
    mode: z.literal('stripes'),
    stand: standSideSchema,
    where: whereSchema.optional(),
    rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
    colorIds: z.array(slugIdSchema).min(2).max(4),
    orientation: z.enum(['vertical', 'horizontal']).default('vertical'),
    stripes: z.number().int().min(2).max(20).default(5),
  }),
  z.object({
    mode: z.literal('checkerboard'),
    stand: standSideSchema,
    where: whereSchema.optional(),
    rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
    colorIds: z.tuple([slugIdSchema, slugIdSchema]),
    cols: z.number().int().min(2).max(24).default(8),
    rowsCount: z.number().int().min(2).max(16).default(4),
  }),
  z.object({
    mode: z.literal('text'),
    stand: standSideSchema,
    where: whereSchema.optional(),
    rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
    text: z.string().min(1).max(24),
    fgColorId: slugIdSchema,
    bgColorId: slugIdSchema,
  }),
  z.object({
    mode: z.literal('rleMosaic'),
    stand: standSideSchema,
    where: whereSchema.optional(),
    rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
    grid: rleMosaicGridSchema,
  }),
]);

export type ProceduralSeatPatternSpec = z.infer<typeof proceduralSeatPatternSchema>;

/**
 * Validated subset of TifoElement using ONLY real TifoElementKind values from src/tifo/types.ts.
 * Procedural banner / seat-pattern helpers compile down to standard TifoBannerMesh & TifoSeatDesign.
 */
export const blueprintElementSchema = z.object({
  id: slugIdSchema,
  kind: z.enum([
    'dropBanner',
    'frontBanner',
    'manuela',
    'drape',
    'seatCover',
    'handFlags',
    'cards',
    'streamers',
    'pyro',
    'smoke',
    'fireworks',
    'supporterDress',
  ]),
  label: z.string().max(80).optional(),
  hidden: z.boolean().optional(),
  stand: standSideSchema.optional(),
  colors: z.array(z.string().min(1).max(32)).max(16).optional(),
  text: z.string().max(120).optional(),
  slogan: z.string().max(120).optional(),
  with: slugIdSchema.optional(),
  entrances: z.array(z.string().min(1).max(24)).max(24).optional(),
  size: z
    .object({
      widthM: z.number().min(0.5).max(80).optional(),
      heightM: z.number().min(0.3).max(25).optional(),
    })
    .optional(),
  rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
  span: z.object({ fromEntrance: z.string(), toEntrance: z.string() }).optional(),
  strip: z
    .object({
      widthM: z.number().min(0.4).max(4),
      gapM: z.number().min(0.1).max(2).optional(),
      heldM: z.number().min(1.2).max(3.5).optional(),
      hangM: z.number().min(0.3).max(4).optional(),
    })
    .optional(),
  cover: z
    .object({
      blocks: z.array(z.string().min(1)).min(1).max(24),
      liftM: z.number().min(0.2).max(1.5).optional(),
      strips: z
        .array(
          z.object({
            seats: z.tuple([z.number().int().min(1).max(200), z.number().int().min(1).max(200)]),
            color: hexColorSchema,
            roughness: z.number().min(0.1).max(1).optional(),
          }),
        )
        .min(1)
        .max(16),
    })
    .optional(),
  placement: whereSchema
    .extend({
      row: z.number().int().min(1).max(80).optional(),
      count: z.number().int().min(1).max(STUDIO_CAPS.maxFlaresPerElement).optional(),
      seats: z.array(z.string().min(3).max(40)).max(STUDIO_CAPS.maxFlaresPerElement).optional(),
      pattern: pyroPatternSchema.optional(),
      shapeText: z.string().max(18).optional(),
      points: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).max(24).optional(),
      heldM: z.number().min(0.2).max(4.5).optional(),
      forwardM: z.number().min(0).max(12).optional(),
      sizeM: z.number().min(0.4).max(5.0).optional(),
      spreadS: z.number().min(0).max(30).optional(),
      strobe: z
        .object({
          periodS: z.tuple([z.number().min(0.1).max(4), z.number().min(0.1).max(6)]),
          duty: z.number().min(0.05).max(0.95),
        })
        .optional(),
      bloom: z.number().min(0).max(1).optional(),
      light: z.number().min(0).max(2).optional(),
      burnS: z.number().min(1).max(120).optional(),
      handheld: z.boolean().optional(),
    })
    .optional(),
  region: whereSchema
    .extend({
      rows: z.tuple([z.number().int().min(1).max(80), z.number().int().min(1).max(80)]).optional(),
      forwardM: z.number().min(0).max(12).optional(),
      ground: z.boolean().optional(),
    })
    .optional(),
  hug: z.number().min(0).max(1).optional(),
  density: z.number().min(0.1).max(1.5).optional(),
  scale: z.number().min(0.4).max(4).optional(),
  rollMps: z.number().min(0).max(6).optional(),
  rollS: z.number().min(0.5).max(15).optional(),
  riseMps: z.number().min(0.2).max(6).optional(),
  riseM: z.number().min(2).max(30).optional(),
  litBy: z.array(slugIdSchema).max(8).optional(),
  emitters: z.number().int().min(1).max(STUDIO_CAPS.maxSmokeEmittersPerElement).optional(),
  glowRadiusM: z.number().min(1).max(12).optional(),
  wind: z.tuple([z.number().min(-6).max(6), z.number().min(-2).max(2), z.number().min(-6).max(6)]).optional(),
  fireworks: z
    .object({
      shells: z
        .array(
          z.object({
            t: z.number().min(0).max(120),
            color: slugIdSchema.optional(),
            style: z.enum(['peony', 'crackle']).optional(),
          }),
        )
        .min(1)
        .max(STUDIO_CAPS.maxFireworkShells),
      heightM: z.tuple([z.number().min(15).max(90), z.number().min(15).max(110)]),
      radiusM: z.tuple([z.number().min(4).max(25), z.number().min(4).max(35)]),
      alongM: z.tuple([z.number().min(-60).max(60), z.number().min(-60).max(60)]),
      behindM: z.number().min(0).max(40).optional(),
    })
    .optional(),
  dress: z
    .object({
      area: z.object({
        stand: standSideSchema.optional(),
        blocks: z.array(z.string().min(1)).max(48).optional(),
      }),
      bucket: z.object({
        color: hexColorSchema,
        share: z.number().min(0).max(1),
      }),
      shirts: z
        .array(
          z.object({
            outfit: z.string().min(1).max(64),
            weight: z.number().min(0.05).max(100),
            glossy: z.boolean().optional(),
            dark: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(8),
    })
    .optional(),
  handPrint: z
    .object({
      sheet: z.string().min(1).max(1024),
      share: z.number().min(0.05).max(0.8),
      raise: z.tuple([z.number().min(0).max(120), z.number().min(0).max(120)]).optional(),
    })
    .optional(),
  from: z.number().min(0).max(120).optional(),
  to: z.number().min(0).max(120).optional(),
  alreadyLit: z.boolean().optional(),
  /** Procedural compiler extensions (stripped when exporting to TifoSpec). */
  proceduralBanner: proceduralBannerSchema.optional(),
  proceduralSeats: proceduralSeatPatternSchema.optional(),
});

export type BlueprintElement = z.infer<typeof blueprintElementSchema>;

export const tifoBlueprintSchema = z
  .object({
    schemaVersion: z.literal(1),
    stadium: slugIdSchema,
    stadiumGeometryVersion: z.string().min(3).max(96),
    tenant: slugIdSchema.optional(),
    crowd: slugIdSchema.optional(),
    lighting: z.enum(['day', 'golden', 'night']).default('night'),
    camera: slugIdSchema.optional(),
    title: z.object({
      he: z.string().min(1).max(100),
      en: z.string().max(100).optional(),
    }),
    summary: z.string().max(400).optional(),
    stands: z.array(standSideSchema).min(1).max(4),
    palette: z.array(paletteEntrySchema).min(1).max(STUDIO_CAPS.maxPaletteEntries),
    render: z
      .object({
        smoke: z.enum(['puffs', 'volume']).optional(),
        srgbFlags: z.boolean().optional(),
        terraceFlags: z.boolean().optional(),
      })
      .optional(),
    show: z
      .object({
        rest: z.number().min(0).max(120),
        playFrom: z.number().min(0).max(120).optional(),
        end: z.number().min(1).max(120),
        chapters: z
          .array(
            z.object({
              t: z.number().min(0).max(120),
              title: z.object({
                he: z.string().min(1).max(60),
                en: z.string().min(1).max(60),
              }),
            }),
          )
          .max(8)
          .optional(),
      })
      .optional(),
    elements: z.array(blueprintElementSchema).max(STUDIO_CAPS.maxElements),
  })
  .superRefine((bp, ctx) => {
    const ids = new Set<string>();
    let banners = 0;
    let totalFlares = 0;
    for (let i = 0; i < bp.elements.length; i++) {
      const el = bp.elements[i];
      if (ids.has(el.id)) {
        ctx.addIssue({ code: 'custom', path: ['elements', i, 'id'], message: `Duplicate element id "${el.id}"` });
      }
      ids.add(el.id);
      if (el.kind === 'dropBanner' || el.kind === 'frontBanner' || el.kind === 'manuela') banners++;
      if (el.kind === 'pyro' && !el.hidden) totalFlares += el.placement?.seats?.length ?? el.placement?.count ?? 12;
      if (el.proceduralSeats?.mode === 'rleMosaic') {
        const g = el.proceduralSeats.grid;
        const total = g.runs.reduce((s, [, c]) => s + c, 0);
        if (total !== g.width * g.height) {
          ctx.addIssue({
            code: 'custom',
            path: ['elements', i, 'proceduralSeats', 'grid', 'runs'],
            message: `RLE grid runs sum (${total}) must equal width*height (${g.width * g.height})`,
          });
        }
      }
    }
    if (banners > STUDIO_CAPS.maxBanners) {
      ctx.addIssue({ code: 'custom', path: ['elements'], message: `At most ${STUDIO_CAPS.maxBanners} banner sheets allowed` });
    }
    if (totalFlares > STUDIO_CAPS.maxTotalFlares) {
      ctx.addIssue({ code: 'custom', path: ['elements'], message: `Total flare count (${totalFlares}) exceeds cap (${STUDIO_CAPS.maxTotalFlares})` });
    }
  });

export type TifoBlueprint = z.infer<typeof tifoBlueprintSchema>;

/** Convert a validated BlueprintElement into a standard TifoElement for buildTifo() / buildEffects(). */
export function toTifoElement(el: BlueprintElement): TifoElement {
  return {
    id: el.id,
    kind: el.kind,
    status: 'designed',
    ...(el.stand ? { stand: el.stand } : {}),
    ...(el.colors ? { colors: el.colors } : {}),
    ...(el.text ? { text: el.text } : {}),
    ...(el.slogan ? { slogan: el.slogan } : {}),
    ...(el.with ? { with: el.with } : {}),
    ...(el.entrances ? { entrances: el.entrances } : {}),
    ...(el.size ? { size: el.size } : {}),
    ...(el.rows ? { rows: el.rows } : {}),
    ...(el.span ? { span: el.span } : {}),
    ...(el.strip ? { strip: el.strip } : {}),
    ...(el.cover ? { cover: el.cover } : {}),
    ...(el.placement ? { placement: (() => { const { pattern: _p, spanU: _u, shapeText: _t, points: _pts, ...rest } = el.placement; return rest; })() } : {}),
    ...(el.region ? { region: (() => { const { spanU: _u, ...rest } = el.region; return rest; })() } : {}),
    ...(el.hug !== undefined ? { hug: el.hug } : {}),
    ...(el.density !== undefined ? { density: el.density } : {}),
    ...(el.scale !== undefined ? { scale: el.scale } : {}),
    ...(el.rollMps !== undefined ? { rollMps: el.rollMps } : {}),
    ...(el.rollS !== undefined ? { rollS: el.rollS } : {}),
    ...(el.riseMps !== undefined ? { riseMps: el.riseMps } : {}),
    ...(el.riseM !== undefined ? { riseM: el.riseM } : {}),
    ...(el.litBy ? { litBy: el.litBy } : {}),
    ...(el.emitters !== undefined ? { emitters: el.emitters } : {}),
    ...(el.glowRadiusM !== undefined ? { glowRadiusM: el.glowRadiusM } : {}),
    ...(el.wind ? { wind: el.wind } : {}),
    ...(el.fireworks ? { fireworks: el.fireworks } : {}),
    ...(el.dress ? { dress: el.dress } : {}),
    ...(el.handPrint ? { handPrint: el.handPrint } : {}),
    ...(el.from !== undefined ? { from: el.from } : {}),
    ...(el.to !== undefined ? { to: el.to } : {}),
    ...(el.alreadyLit !== undefined ? { alreadyLit: el.alreadyLit } : {}),
  };
}

/** Convert a validated TifoBlueprint into the engine's standard TifoSpec. */
export function blueprintToTifoSpec(bp: TifoBlueprint, id = 'studio-draft'): TifoSpec {
  const palette: TifoPaletteEntry[] = [
    // First unclassified entry is the engine's no-flag fallback
    { id: '_none', color: '#1c1a1d', note: 'Unassigned fallback' },
    ...bp.palette.map((p) => ({ id: p.id, color: p.color, ...(p.note ? { note: p.note } : {}) })),
  ];
  const active = bp.elements.filter((e) => !e.hidden);
  const hasPyroOrSmoke = active.some((e) => e.kind === 'pyro' || e.kind === 'smoke' || e.kind === 'fireworks');
  return {
    specVersion: '0.2',
    id,
    title: { he: bp.title.he, en: bp.title.en || bp.title.he },
    stadium: bp.stadium,
    ...(bp.tenant ? { tenant: bp.tenant } : {}),
    ...(bp.crowd ? { crowd: bp.crowd } : {}),
    stands: bp.stands,
    match: { kickoffLight: bp.lighting },
    ...(bp.summary ? { summary: bp.summary } : {}),
    palette,
    elements: active.map(toTifoElement),
    render: {
      srgbFlags: true,
      smoke: 'volume',
      night: { exposure: hasPyroOrSmoke ? 0.72 : 0.92 },
      ...(bp.render ?? {}),
    },
    ...(bp.show ? { show: bp.show } : {}),
  };
}

// ── Reusable Preset Factories (expand directly into real TifoElement shapes) ──

export type PyroPresetStyle = 'handFlares' | 'magnesiumFlares' | 'strobes' | 'pitchFlares' | 'waveFlares';

export type PyroPatternId = z.infer<typeof pyroPatternSchema>;

export function createPyroPreset(opts: {
  id: string;
  preset: PyroPresetStyle;
  stand: StandSide;
  where?: TifoWhere;
  row?: number;
  count?: number;
  seats?: string[];
  pattern?: PyroPatternId;
  shapeText?: string;
  points?: [number, number][];
  colorId?: string;
  from?: number;
  to?: number;
}): BlueprintElement {
  const count = opts.seats?.length
    ? Math.min(STUDIO_CAPS.maxFlaresPerElement, opts.seats.length)
    : Math.min(STUDIO_CAPS.maxFlaresPerElement, Math.max(1, opts.count ?? 24));
  const row = opts.row ?? 1;
  const baseWhere = opts.where ?? {};
  const shapeText = opts.shapeText?.trim() ? opts.shapeText.trim().slice(0, 18) : undefined;
  const points = opts.points?.length ? opts.points.slice(0, 24) : undefined;
  const seatPlacement = opts.seats?.length
    ? { seats: opts.seats.slice(0, STUDIO_CAPS.maxFlaresPerElement) }
    : opts.pattern
      ? { pattern: opts.pattern, count, ...(shapeText ? { shapeText } : {}), ...(points ? { points } : {}) }
      : { row, count };
  const timing = { ...(opts.from !== undefined ? { from: opts.from } : {}), ...(opts.to !== undefined ? { to: opts.to } : {}) };

  switch (opts.preset) {
    case 'magnesiumFlares':
      return {
        id: opts.id,
        kind: 'pyro',
        label: 'אבוקות מגנזיום',
        stand: opts.stand,
        colors: [opts.colorId ?? 'white'],
        placement: { ...baseWhere, ...seatPlacement, handheld: true, heldM: 2.35, sizeM: 2.8, bloom: 0.85, light: 1.35 },
        ...timing,
      };
    case 'strobes':
      return {
        id: opts.id,
        kind: 'pyro',
        label: 'פלאשים / סטרובים',
        stand: opts.stand,
        colors: [opts.colorId ?? 'white'],
        placement: {
          ...baseWhere,
          ...seatPlacement,
          handheld: true,
          heldM: 2.35,
          sizeM: 3.1,
          strobe: { periodS: [0.3, 0.82], duty: 0.26 },
          bloom: 0.55,
          light: 0.45,
        },
        ...timing,
      };
    case 'pitchFlares':
      return {
        id: opts.id,
        kind: 'pyro',
        label: 'אבוקות לקו המגרש',
        stand: opts.stand,
        colors: [opts.colorId ?? 'primary'],
        placement: { ...baseWhere, ...(opts.seats?.length ? { seats: opts.seats } : { pattern: opts.pattern ?? 'front-line', count }), heldM: 0.45, forwardM: 3.5, sizeM: 2.3, bloom: 0.5, light: 1.25 },
        ...timing,
      };
    case 'waveFlares':
      return {
        id: opts.id,
        kind: 'pyro',
        label: 'גל אבוקות ימיות',
        stand: opts.stand,
        colors: [opts.colorId ?? 'primary'],
        placement: { ...baseWhere, ...seatPlacement, handheld: false, heldM: 2.15, sizeM: 2.55, bloom: 0.42, spreadS: 3.5, light: 1.4 },
        ...timing,
      };
    default:
      return {
        id: opts.id,
        kind: 'pyro',
        label: 'אבוקות ימיות',
        stand: opts.stand,
        colors: [opts.colorId ?? 'primary'],
        placement: { ...baseWhere, ...seatPlacement, handheld: false, heldM: 2.15, sizeM: 2.55, bloom: 0.42, light: 1.45 },
        ...timing,
      };
  }
}

export function createFireworksPreset(opts: {
  id: string;
  stand: StandSide;
  colorIds?: string[];
  shellCount?: number;
}): BlueprintElement {
  const colors = opts.colorIds?.length ? opts.colorIds : ['primary', 'secondary'];
  const n = Math.max(4, Math.min(24, opts.shellCount ?? 12));
  const styles = ['peony', 'crackle'] as const;
  const shells = Array.from({ length: n }, (_, k) => ({
    t: Math.round((0.4 + k * 0.75) * 10) / 10,
    color: colors[k % colors.length],
    style: styles[k % styles.length],
  }));
  return {
    id: opts.id,
    kind: 'fireworks',
    label: 'זיקוקים',
    stand: opts.stand,
    colors,
    fireworks: {
      shells,
      heightM: [28, 46],
      radiusM: [8, 15],
      alongM: [-28, 28],
      behindM: 14,
    },
  };
}

export type SmokePresetStyle = 'flareSmoke' | 'smokeBombs';

export function createSmokePreset(opts: {
  id: string;
  preset: SmokePresetStyle;
  stand: StandSide;
  where?: TifoWhere;
  rows?: [number, number];
  colorId?: string;
  litBy?: string[];
  emitters?: number;
  from?: number;
  to?: number;
}): BlueprintElement {
  const timing = { ...(opts.from !== undefined ? { from: opts.from } : {}), ...(opts.to !== undefined ? { to: opts.to } : {}) };
  if (opts.preset === 'smokeBombs') {
    return {
      id: opts.id,
      kind: 'smoke',
      label: 'רימוני עשן',
      stand: opts.stand,
      colors: [opts.colorId ?? 'primary'],
      region: { ...(opts.where ?? {}), ...(opts.rows ? { rows: opts.rows } : {}) },
      hug: 0.55,
      density: 0.82,
      scale: 2.2,
      rollMps: 2.2,
      rollS: 4.5,
      riseM: 12,
      glowRadiusM: 5.0,
      emitters: Math.min(STUDIO_CAPS.maxSmokeEmittersPerElement, opts.emitters ?? 16),
      ...(opts.litBy?.length ? { litBy: opts.litBy } : {}),
      ...timing,
    };
  }
  return {
    id: opts.id,
    kind: 'smoke',
    label: 'עשן אבוקות',
    stand: opts.stand,
    colors: [opts.colorId ?? 'white'],
    region: { ...(opts.where ?? {}), rows: opts.rows ?? [1, 6] },
    density: 0.24,
    scale: 0.85,
    riseM: 7.5,
    glowRadiusM: 4.5,
    ...(opts.litBy?.length ? { litBy: opts.litBy } : {}),
    ...timing,
  };
}
