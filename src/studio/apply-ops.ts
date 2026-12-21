import type { StandSide } from '../spec/types';
import {
  createFireworksPreset,
  createPyroPreset,
  createSmokePreset,
  type BlueprintElement,
  type TifoBlueprint,
} from '../tifo/primitives/schema';
import type { BalconyFasciaSpec } from '../tifo/primitives/stand-address';
import { imageUrlToPhotoMosaic, type UploadedLocalImage } from './image-tools';
import { sanitizeVectorGraphicSvg, sliceSvgViewBox, svgToCardMosaic } from './svg-mosaic';
import {
  STAND_LABELS_HE,
  type ClubPalettePreset,
  type ResolveSpanFn,
} from './presets';
import type { StudioOp } from './server/chat-handler';

function blocksOverlap(a?: readonly string[], b?: readonly string[]): boolean {
  if (!a?.length || !b?.length) return true;
  const setA = new Set(a);
  return b.some((x) => setA.has(x));
}

function standWithRegionHe(standLabel: string, region?: string): string {
  if (region === 'upper-tier') return `${standLabel} (עליון)`;
  if (region === 'lower-tier') return `${standLabel} (תחתון)`;
  return standLabel;
}

function upsertById(elements: BlueprintElement[], el: BlueprintElement): BlueprintElement[] {
  const idx = elements.findIndex((e) => e.id === el.id);
  if (idx >= 0) {
    const next = [...elements];
    next[idx] = el;
    return next;
  }
  return [...elements, el];
}

export interface AppliedOpsResult {
  blueprint: TifoBlueprint;
  summariesHe: string[];
  focusTarget?: StandSide | 'aerial';
}

/**
 * Deterministically executes structured AI StudioOps against the live stadium geometry,
 * returning the updated TifoBlueprint and clean human-readable Hebrew action badges (zero dev jargon).
 */
export async function applyStudioOps(args: {
  ops: readonly StudioOp[];
  current: TifoBlueprint;
  resolveSpan: ResolveSpanFn;
  resolveBalconyFascia?: (stand: StandSide) => BalconyFasciaSpec | null;
  club: ClubPalettePreset;
  standLabels?: Record<StandSide, string>;
  attachedImage?: UploadedLocalImage | null;
  imageToMosaic?: typeof imageUrlToPhotoMosaic;
  svgToMosaic?: typeof svgToCardMosaic;
}): Promise<AppliedOpsResult> {
  const { ops, resolveSpan, resolveBalconyFascia, club, attachedImage } = args;
  const toMosaic = args.imageToMosaic ?? imageUrlToPhotoMosaic;
  const toSvgMosaic = args.svgToMosaic ?? svgToCardMosaic;
  const standNames = args.standLabels ?? STAND_LABELS_HE;
  const bp: TifoBlueprint = structuredClone(args.current);
  const summariesHe: string[] = [];
  let focusTarget: StandSide | 'aerial' | undefined;

  // Snapshot any existing image banner/Manuela URL BEFORE ops execute so a follow-up prompt like
  // "תשנה את התמונה ממנואלה לפלקטים על שער 7" (which emits remove_elements + upsert_seat_pattern)
  // still has the exact image URL even when the user didn't re-attach the file!
  let fallbackImageUrl: string | null = null;
  for (let i = bp.elements.length - 1; i >= 0; i--) {
    const art = bp.elements[i].proceduralBanner?.artwork;
    if (art?.source === 'image' && art.url) {
      fallbackImageUrl = art.url;
      break;
    }
  }
  const activeImageUrl = attachedImage?.blobUrl ?? fallbackImageUrl;

  const ensureStand = (s: StandSide) => {
    if (!bp.stands.includes(s)) bp.stands.push(s);
  };

  for (const op of ops) {
    switch (op.name) {
      case 'set_scene': {
        if (op.args.lighting) {
          bp.lighting = op.args.lighting;
          summariesHe.push(
            op.args.lighting === 'night'
              ? 'תאורת משחק לילה'
              : op.args.lighting === 'golden'
                ? 'תאורת שקיעה'
                : 'תאורת יום',
          );
        }
        if (op.args.titleHe) {
          bp.title = { ...bp.title, he: op.args.titleHe };
        }
        if (op.args.palette?.length) {
          bp.palette = op.args.palette;
          summariesHe.push('עודכנה פלטת צבעים');
        }
        if (op.args.showChapters?.length) {
          const sorted = [...op.args.showChapters].sort((a, b) => a.t - b.t);
          const maxT = sorted[sorted.length - 1]?.t ?? 0;
          bp.show = {
            rest: 0,
            playFrom: 0,
            end: Math.max(op.args.showEndS ?? 30, maxT + 10),
            chapters: sorted.map((c) => ({ t: c.t, title: { he: c.titleHe, en: c.titleEn } })),
          };
          summariesHe.push(`ציר זמן (${sorted.length} שלבים)`);
        }
        break;
      }

      case 'remove_elements': {
        if (op.args.clearAll) {
          bp.elements = [];
          summariesHe.push('ניקוי כל האצטדיון');
          break;
        }
        const idSet = new Set(op.args.ids ?? []);
        bp.elements = bp.elements.filter((el) => {
          if (idSet.size && idSet.has(el.id)) return false;
          if (op.args.stand && op.args.kind) return !(el.stand === op.args.stand && el.kind === op.args.kind);
          if (op.args.stand && !op.args.kind && !idSet.size) return el.stand !== op.args.stand;
          if (op.args.kind && !op.args.stand && !idSet.size) return el.kind !== op.args.kind;
          return true;
        });
        if (op.args.stand) summariesHe.push(`נוקה ${standNames[op.args.stand]}`);
        break;
      }

      case 'upsert_banner': {
        const a = op.args;
        ensureStand(a.stand);
        const fascia = a.balconyFascia ? resolveBalconyFascia?.(a.stand) ?? null : null;
        const span = resolveSpan(a.stand, a.region);
        const where = fascia ? { blocks: fascia.blocks } : a.spanU ? { spanU: a.spanU } : span.where;
        const primary = bp.palette[0]?.color ?? club.primary;
        const secondary = bp.palette[1]?.color ?? club.secondary;
        const isFront = a.kind === 'frontBanner' || a.kind === 'manuela';
        const mount = fascia
          ? 'rail'
          : (a.mount ?? (a.kind === 'manuela' ? 'vertical' : a.kind === 'dropBanner' ? 'rake' : 'rail'));
        const isVertical = mount === 'vertical';
        const existingArt = bp.elements.find((e) => e.id === a.id)?.proceduralBanner?.artwork;
        const artwork = a.svg?.trim()
          ? ({
              source: 'svg',
              svg: fascia ? sliceSvgViewBox(a.svg, fascia.viewBox) : sanitizeVectorGraphicSvg(a.svg),
            } as const)
          : a.useAttachedImage && activeImageUrl
            ? ({
                source: 'image',
                url: activeImageUrl,
                fit: isVertical ? 'contain' : 'cover',
                style: a.artStyle ?? (isVertical ? 'handPainted' : 'printed'),
                cutout: a.cutout ?? isVertical,
              } as const)
            : existingArt?.source === 'image' && !a.text && (a.artStyle !== undefined || a.cutout !== undefined)
              ? ({
                  ...existingArt,
                  ...(a.artStyle !== undefined ? { style: a.artStyle } : {}),
                  ...(a.cutout !== undefined ? { cutout: a.cutout } : {}),
                } as const)
              : ({
                  source: 'text',
                  text: a.text || (isFront ? club.bannerTextHe : club.shortTextHe),
                  ...(a.subtitle ? { subtitle: a.subtitle } : {}),
                  textColor: a.textColor ?? (isFront ? secondary : primary),
                  backgroundColor: a.backgroundColor ?? (isFront ? primary : secondary),
                  ...(a.secondaryColor ? { secondaryColor: a.secondaryColor } : {}),
                  backgroundStyle: a.backgroundStyle ?? 'solid',
                  borderColor: a.borderColor ?? (isFront ? secondary : primary),
                  fontWeight: 'black',
                  fontScale: a.fontScale ?? 1,
                  ...(a.crestLeft ? { crestLeft: a.crestLeft } : {}),
                  ...(a.crestRight ? { crestRight: a.crestRight } : {}),
                } as const);

        bp.elements = upsertById(bp.elements, {
          id: a.id,
          kind: a.kind,
          stand: a.stand,
          ...(a.from !== undefined ? { from: a.from } : {}),
          ...(a.to !== undefined ? { to: a.to } : {}),
          proceduralBanner: {
            stand: a.stand,
            where,
            mount,
            ...(fascia
              ? {
                  heightM: a.heightM ?? fascia.heightM,
                  bottomOffsetM: fascia.bottomOffsetM,
                  inFrontM: fascia.inFrontM,
                }
              : mount === 'rake'
                ? { rows: a.rows ?? [3, 24] }
                : mount === 'vertical'
                  ? { heightM: a.heightM ?? 18.0 }
                  : { heightM: a.heightM ?? 1.9 }),
            artwork,
          },
        });
        const label = fascia
          ? 'רצועת מרפסת'
          : a.kind === 'manuela'
            ? 'מנואלה'
            : a.kind === 'frontBanner'
              ? 'שלט חזית'
              : 'דגל פריסה';
        summariesHe.push(
          `${standNames[a.stand]} · ${label}${a.text ? ` "${a.text}"` : ''}`,
        );
        break;
      }

      case 'upsert_seat_pattern': {
        const a = op.args;
        ensureStand(a.stand);
        const span = resolveSpan(a.stand, a.region);
        const colorIds = a.colorIds?.length ? a.colorIds : ['primary', 'secondary'];

        // Replace prior cards/handFlags on the same stand ONLY when their block regions overlap
        // so upper-tier (e.g. 7-8 עליון) and lower-tier (7-8 תחתון) can hold independent mosaics simultaneously!
        bp.elements = bp.elements.filter((e) => {
          if (e.id === a.id) return false;
          if (e.stand !== a.stand || (e.kind !== 'cards' && e.kind !== 'handFlags')) return true;
          return !blocksOverlap(e.proceduralSeats?.where?.blocks, span.where.blocks);
        });

        let proceduralSeats: NonNullable<BlueprintElement['proceduralSeats']>;
        let descHe: string;
        let finalColorIds = colorIds;
        if (a.mode === 'vectorGraphic' && a.svg?.trim()) {
          const isSingleTier = a.region === 'lower-tier' || a.region === 'upper-tier';
          const isHalf = a.region === 'left-half' || a.region === 'right-half' || a.region === 'center';
          const cols = isSingleTier ? 296 : isHalf ? 160 : 296;
          const rows = isSingleTier ? 40 : 72;
          const { grid, mergedPalette } = await toSvgMosaic(a.svg, bp.palette, cols, rows);
          bp.palette = mergedPalette;
          proceduralSeats = { mode: 'rleMosaic', stand: a.stand, where: span.where, grid };
          finalColorIds = grid.palette;
          descHe = 'פסיפס גרפי';

          // Automatically bridge any elevated two-tier concrete balcony gap with a millimeter-aligned
          // painted cloth strip sliced directly from the same vector SVG (zero hardcoded coordinates!).
          if (a.includeBalconyStrip && !isSingleTier) {
            const fascia = resolveBalconyFascia?.(a.stand) ?? null;
            if (fascia) {
              bp.elements = upsertById(bp.elements, {
                id: `${a.id}-balcony-strip`,
                kind: 'frontBanner',
                stand: a.stand,
                proceduralBanner: {
                  stand: a.stand,
                  where: { blocks: fascia.blocks },
                  mount: 'rail',
                  heightM: fascia.heightM,
                  bottomOffsetM: fascia.bottomOffsetM,
                  inFrontM: fascia.inFrontM,
                  artwork: { source: 'svg', svg: sliceSvgViewBox(a.svg, fascia.viewBox) },
                },
              });
              summariesHe.push(`${standNames[a.stand]} · רצועת מרפסת תואמת`);
            }
          }
        } else if (a.mode === 'attachedImageMosaic' && activeImageUrl) {
          const isSingleTier = a.region === 'lower-tier' || a.region === 'upper-tier';
          const isHalf = a.region === 'left-half' || a.region === 'right-half' || a.region === 'center';
          const cols = isSingleTier ? 296 : isHalf ? 160 : 296;
          const rows = isSingleTier ? 40 : 72;
          const aspect = isSingleTier ? 5.2 : isHalf ? 1.6 : 3.1;
          const { grid, mergedPalette } = await toMosaic(activeImageUrl, bp.palette, cols, rows, aspect, {
            cropRect: a.cropRect,
            skipCutout: a.skipCutout,
          });
          bp.palette = mergedPalette;
          proceduralSeats = { mode: 'rleMosaic', stand: a.stand, where: span.where, grid };
          finalColorIds = grid.palette;
          descHe = 'פסיפס תמונה';
        } else if (a.mode === 'text') {
          const txt = a.text || club.yearText;
          proceduralSeats = {
            mode: 'text',
            stand: a.stand,
            where: span.where,
            text: txt,
            fgColorId: a.fgColorId ?? 'secondary',
            bgColorId: a.bgColorId ?? 'primary',
          };
          descHe = `פסיפס "${txt}"`;
        } else if (a.mode === 'stripes') {
          proceduralSeats = {
            mode: 'stripes',
            stand: a.stand,
            where: span.where,
            colorIds,
            orientation: a.orientation ?? 'vertical',
            stripes: a.stripes ?? 9,
          };
          descHe = a.orientation === 'horizontal' ? 'פסים אופקיים' : 'פסים אנכיים';
        } else if (a.mode === 'checkerboard') {
          proceduralSeats = {
            mode: 'checkerboard',
            stand: a.stand,
            where: span.where,
            colorIds: [colorIds[0] ?? 'primary', colorIds[1] ?? 'secondary'],
            cols: a.cols ?? 12,
            rowsCount: a.rowsCount ?? 4,
          };
          descHe = 'שחמט';
        } else {
          proceduralSeats = {
            mode: 'solid',
            stand: a.stand,
            where: span.where,
            colorId: colorIds[0] ?? 'primary',
          };
          descHe = 'צבע אחיד';
        }

        bp.elements = upsertById(bp.elements, {
          id: a.id,
          kind: a.kind,
          stand: a.stand,
          colors: finalColorIds,
          proceduralSeats,
        });
        const kindHe = a.kind === 'handFlags' ? 'דגלונים' : 'פלקטים';
        summariesHe.push(`${standWithRegionHe(standNames[a.stand], a.region)} · ${kindHe} (${descHe})`);
        break;
      }

      case 'upsert_pyro': {
        const a = op.args;
        ensureStand(a.stand);
        const span = resolveSpan(a.stand, a.region);
        let colorId = a.preset === 'strobes' || a.preset === 'magnesiumFlares' ? 'white' : a.colorId;
        // Support custom hex flare colors (e.g. orange-red flares inside a green Maccabi Haifa tifo!)
        if (/^#[0-9a-f]{6}$/i.test(colorId)) {
          const hex = colorId.toLowerCase();
          const existing = bp.palette.find((p) => p.color.toLowerCase() === hex);
          if (existing) {
            colorId = existing.id;
          } else {
            const customId = `pyro_${hex.slice(1)}`;
            bp.palette = [...bp.palette.filter((p) => p.id !== customId), { id: customId, color: hex, note: 'צבע אבוקות' }];
            colorId = customId;
          }
        }
        bp.elements = upsertById(
          bp.elements,
          createPyroPreset({
            id: a.id,
            preset: a.preset,
            stand: a.stand,
            where: span.where,
            pattern: a.pattern,
            shapeText: a.shapeText,
            points: a.points,
            colorId,
            count: a.count,
            from: a.from,
            to: a.to,
          }),
        );
        // If timed pyro is added without explicit showChapters, auto-create a 2-stage timeline so the show plays!
        if (a.from !== undefined && a.from > 0 && !bp.show) {
          bp.show = {
            rest: 0,
            playFrom: 0,
            end: Math.max(a.to ?? 30, a.from + 15),
            chapters: [
              { t: 0, title: { he: '1. פסיפס + רצועת יציע', en: '1. Mosaic & Strip' } },
              { t: a.from, title: { he: '2. הדלקת פירו!', en: '2. Pyro Ignites!' } },
            ],
          };
        }
        const patternHe: Record<string, string> = {
          'front-line': 'לכל האורך',
          'top-row': 'שורה עליונה',
          edges: 'בקצוות',
          'left-edge': 'קצה שמאל',
          'right-edge': 'קצה ימין',
          perimeter: 'בהיקף',
          scattered: 'מפוזרים',
          text: a.shapeText?.trim() ? `בצורת "${a.shapeText.trim()}"` : 'בצורת כיתוב',
          points: 'במוקדים מדויקים',
        };
        const kindHe =
          a.preset === 'strobes'
            ? 'פלאשים לבנים'
            : a.preset === 'magnesiumFlares'
              ? 'אבוקות מגנזיום'
              : a.preset === 'pitchFlares'
                ? 'אבוקות לדשא'
                : 'אבוקות ימיות';
        summariesHe.push(
          `${standWithRegionHe(standNames[a.stand], a.region)} · ${a.count} ${kindHe} (${patternHe[a.pattern] ?? a.pattern})`,
        );
        break;
      }

      case 'upsert_fireworks': {
        const a = op.args;
        ensureStand(a.stand);
        bp.elements = upsertById(
          bp.elements,
          createFireworksPreset({
            id: a.id,
            stand: a.stand,
            shellCount: a.shellCount,
            colorIds: a.colorIds,
          }),
        );
        summariesHe.push(`${standNames[a.stand]} · ${a.shellCount} זיקוקים`);
        break;
      }

      case 'upsert_smoke': {
        const a = op.args;
        ensureStand(a.stand);
        const span = resolveSpan(a.stand, a.region);
        const preset = a.preset ?? 'smokeBombs';
        const existingPyro = bp.elements.filter((e) => e.kind === 'pyro' && e.stand === a.stand).map((e) => e.id);
        const base = createSmokePreset({
          id: a.id,
          preset,
          stand: a.stand,
          where: span.where,
          colorId: a.colorId,
          emitters: a.emitters ?? (preset === 'smokeBombs' ? 16 : 0),
          litBy: a.litBy?.length ? a.litBy : preset === 'flareSmoke' ? existingPyro : undefined,
        });
        bp.elements = upsertById(bp.elements, {
          ...base,
          density: a.density,
        });
        const smokeHe = preset === 'smokeBombs' ? 'רימוני עשן' : 'עשן אבוקות';
        summariesHe.push(`${standWithRegionHe(standNames[a.stand], a.region)} · ${smokeHe}`);
        break;
      }

      case 'upsert_streamers': {
        const a = op.args;
        ensureStand(a.stand);
        const span = resolveSpan(a.stand, a.region);
        bp.elements = upsertById(bp.elements, {
          id: a.id,
          kind: 'streamers',
          stand: a.stand,
          colors: a.colorIds ?? ['primary', 'secondary'],
          region: span.where,
        });
        summariesHe.push(`${standNames[a.stand]} · סרטים`);
        break;
      }

      case 'focus_camera': {
        focusTarget = op.args.target;
        break;
      }
    }
  }

  // Deduplicate badges cleanly
  const uniqueSummaries = [...new Set(summariesHe)].slice(0, 6);
  return { blueprint: bp, summariesHe: uniqueSummaries, focusTarget };
}
