import * as THREE from 'three';
import type { SeatStore } from '../../geometry/seatplan';
import type { Vomitory } from '../../geometry/vomitories';
import type { StadiumSpec } from '../../spec/types';
import { sanitizeVectorGraphicSvg } from '../../studio/svg-mosaic';
import type { LoadedTifo } from '../render';
import type { TifoBannerMesh } from '../types';
import { type AssetPolicyOptions, assertAllowedTextureUrl } from './asset-policy';
import { buildProceduralBannerMesh } from './banner-mesh';
import { stadiumGeometryVersion } from './geometry-version';
import { renderBannerImageTexture } from './manuela-artwork';
import { type BannerArtwork, blueprintToTifoSpec, type ClubCrestId, type TifoBlueprint, tifoBlueprintSchema } from './schema';
import { buildProceduralSeatDesign } from './seat-pattern';
import { samplePyroSeats } from './stand-address';

const crestImageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadClubCrestImage(crestId: ClubCrestId): Promise<HTMLImageElement | null> {
  const url = `${import.meta.env.BASE_URL}clubs/${crestId}.svg`;
  let pending = crestImageCache.get(url);
  if (!pending) {
    pending = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    crestImageCache.set(url, pending);
  }
  return pending;
}

export interface CompileContext {
  spec: StadiumSpec;
  store: SeatStore;
  vomitories: readonly Vomitory[];
}

export interface CompileOptions extends AssetPolicyOptions {
  /** Reuse decoded THREE.Textures across rapid Studio edits. */
  textureCache?: Map<string, Promise<THREE.Texture>>;
  /** Skip WebGL/DOM Canvas texture generation (useful in headless Node unit tests). */
  headless?: boolean;
  /** Override the resulting TifoSpec id. */
  tifoId?: string;
}

export interface CompileResult {
  loaded: LoadedTifo;
  warnings: string[];
  stats: {
    compileMs: number;
    bannerCount: number;
    seatMapCount: number;
    totalMappedSeats: number;
    elementCount: number;
  };
}

const MAX_ARTWORK_CACHE = 32;
const canvasArtworkCache = new Map<string, HTMLCanvasElement>();

function getCachedCanvasArtwork(key: string): HTMLCanvasElement | undefined {
  const hit = canvasArtworkCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency
  canvasArtworkCache.delete(key);
  canvasArtworkCache.set(key, hit);
  return hit;
}

function putCachedCanvasArtwork(key: string, cv: HTMLCanvasElement): void {
  if (canvasArtworkCache.size >= MAX_ARTWORK_CACHE) {
    const oldest = canvasArtworkCache.keys().next().value;
    if (oldest) canvasArtworkCache.delete(oldest);
  }
  canvasArtworkCache.set(key, cv);
}

async function renderCanvasArtwork(
  artwork: Extract<BannerArtwork, { source: 'text' | 'stripes' | 'svg' }>,
  aspect: number,
): Promise<THREE.Texture> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  const W = artwork.source === 'svg' ? 2048 : 1536;
  const maxAspect = artwork.source === 'svg' ? 16 : 8;
  const rawH = Math.max(192, Math.min(1536, Math.round(W / Math.max(0.5, Math.min(maxAspect, aspect)))));
  const H = Math.max(192, Math.round(rawH / 16) * 16);
  const cacheKey = `${W}x${H}:${JSON.stringify(artwork)}`;
  const cached = getCachedCanvasArtwork(cacheKey);
  if (cached) {
    const tex = new THREE.CanvasTexture(cached);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.needsUpdate = true;
    return tex;
  }

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;

  // Deterministic pseudo-random helper so painted fabric grain is reproducible
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  if (artwork.source === 'svg') {
    const safeSvg = sanitizeVectorGraphicSvg(artwork.svg).replace(
      /<svg\b([^>]*)>/i,
      (full, attrs: string) =>
        /\bpreserveAspectRatio\s*=/i.test(attrs) ? full : `<svg${attrs} preserveAspectRatio="none">`,
    );
    const blob = new Blob([safeSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to rasterize SVG banner artwork'));
        el.src = url;
      });
      ctx.drawImage(img, 0, 0, W, H);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else if (artwork.source === 'stripes') {
    const n = artwork.stripes;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = artwork.colors[i % artwork.colors.length];
      if (artwork.orientation === 'vertical') {
        ctx.fillRect((i * W) / n, 0, Math.ceil(W / n) + 1, H);
      } else {
        ctx.fillRect(0, (i * H) / n, W, Math.ceil(H / n) + 1);
      }
    }
  } else {
    // Base painted cloth fill
    const bgStyle = artwork.backgroundStyle ?? 'solid';
    if (bgStyle === 'gradient') {
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, artwork.backgroundColor);
      grad.addColorStop(1, artwork.secondaryColor ?? '#141214');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    } else if (bgStyle === 'stripes') {
      const n = 9;
      const c2 = artwork.secondaryColor ?? '#f2efe9';
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 === 0 ? artwork.backgroundColor : c2;
        ctx.fillRect((i * W) / n, 0, Math.ceil(W / n) + 1, H);
      }
    } else {
      ctx.fillStyle = artwork.backgroundColor;
      ctx.fillRect(0, 0, W, H);
    }

    // Subtle hand-painted acrylic roller/brush mottling across the cloth base
    ctx.save();
    for (let i = 0; i < 42; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const rw = (0.08 + rand() * 0.2) * W;
      const rh = (0.06 + rand() * 0.16) * H;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.045)';
      ctx.fillRect(x - rw / 2, y - rh / 2, rw, rh);
    }
    ctx.restore();

    // Sewn stadium banner border / double-hem trim
    if (artwork.borderColor) {
      const bw = Math.max(10, Math.round(Math.min(W, H) * 0.045));
      ctx.strokeStyle = artwork.borderColor;
      ctx.lineWidth = bw;
      ctx.strokeRect(bw * 0.7, bw * 0.7, W - bw * 1.4, H - bw * 1.4);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = Math.max(3, Math.round(bw * 0.18));
      ctx.strokeRect(bw * 1.5, bw * 1.5, W - bw * 3.0, H - bw * 3.0);
    }

    // Optional built-in club crests on left and/or right of banner text
    const [leftImg, rightImg] = await Promise.all([
      artwork.crestLeft ? loadClubCrestImage(artwork.crestLeft) : Promise.resolve(null),
      artwork.crestRight ? loadClubCrestImage(artwork.crestRight) : Promise.resolve(null),
    ]);
    const crestSize = Math.min(H * 0.68, W * 0.18);
    const padX = Math.max(36, W * 0.05);
    const drawCrest = (img: HTMLImageElement, cx: number) => {
      const iw = img.naturalWidth || 100;
      const ih = img.naturalHeight || 100;
      const scale = Math.min(crestSize / iw, crestSize / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = Math.max(8, Math.round(H * 0.03));
      ctx.drawImage(img, cx - dw / 2, (H - dh) / 2, dw, dh);
      ctx.restore();
    };
    if (leftImg) drawCrest(leftImg, padX + crestSize / 2);
    if (rightImg) drawCrest(rightImg, W - padX - crestSize / 2);

    const leftReserve = leftImg ? padX + crestSize + 36 : padX;
    const rightReserve = rightImg ? padX + crestSize + 36 : padX;
    const textCenterX = (leftReserve + (W - rightReserve)) / 2;
    const maxW = Math.max(160, W - leftReserve - rightReserve);

    const isRtl = /[\u0590-\u05FF]/.test(artwork.text);
    ctx.direction = isRtl ? 'rtl' : 'ltr';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const weight = artwork.fontWeight === 'bold' ? 800 : 900;
    const hasSub = Boolean(artwork.subtitle?.trim());
    let px = Math.round(H * (hasSub ? 0.44 : 0.62) * (artwork.fontScale ?? 1));
    ctx.font = `${weight} ${px}px Heebo, Arial, sans-serif`;
    const measured = ctx.measureText(artwork.text).width;
    if (measured > maxW) {
      px = Math.max(28, Math.floor((px * maxW) / measured));
      ctx.font = `${weight} ${px}px Heebo, Arial, sans-serif`;
    }

    const ty = hasSub ? H * 0.4 : H * 0.51;
    // Bold ultras painted outline + hard offset drop shadow (looks like hand-painted terrace cloth!)
    const outlineW = Math.max(6, Math.round(px * 0.095));
    const isLightText = /^#?[efcd]/i.test(artwork.textColor);
    const strokeCol = isLightText ? 'rgba(12,10,12,0.88)' : 'rgba(244,240,234,0.92)';

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = Math.max(4, Math.round(H * 0.02));
    ctx.shadowOffsetX = Math.max(3, Math.round(px * 0.025));
    ctx.shadowOffsetY = Math.max(4, Math.round(px * 0.035));
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = outlineW;
    ctx.strokeText(artwork.text, textCenterX, ty);
    ctx.restore();

    ctx.fillStyle = artwork.textColor;
    ctx.fillText(artwork.text, textCenterX, ty);

    if (hasSub && artwork.subtitle) {
      let spx = Math.max(22, Math.round(px * 0.42));
      ctx.font = `800 ${spx}px Heebo, Arial, sans-serif`;
      const sm = ctx.measureText(artwork.subtitle).width;
      if (sm > maxW) {
        spx = Math.max(20, Math.floor((spx * maxW) / sm));
        ctx.font = `800 ${spx}px Heebo, Arial, sans-serif`;
      }
      ctx.lineWidth = Math.max(4, Math.round(spx * 0.1));
      ctx.strokeStyle = strokeCol;
      ctx.strokeText(artwork.subtitle, textCenterX, H * 0.77);
      ctx.fillStyle = artwork.textColor;
      ctx.fillText(artwork.subtitle, textCenterX, H * 0.77);
    }
  }

  // Authentic painted-cloth finish drawn OVER text & crests so ink lives inside the fabric weave
  const panels = Math.max(2, Math.min(8, Math.round(H / 160)));
  for (let p = 1; p < panels; p++) {
    const sy = Math.round((p * H) / panels);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, sy, W, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, sy + 3, W, 2);
  }
  for (let y = 0; y < H; y += 6) {
    ctx.fillStyle = y % 12 === 0 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.018)';
    ctx.fillRect(0, y, W, 2);
  }
  for (let x = 0; x < W; x += 28) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.028)' : 'rgba(255,255,255,0.016)';
    ctx.fillRect(x, 0, 6 + Math.round(rand() * 14), H);
  }
  const vig = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.25, W / 2, H / 2, Math.max(W, H) * 0.72);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  putCachedCanvasArtwork(cacheKey, cv);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

function loadAllowlistedTexture(
  url: string,
  opts: CompileOptions,
): Promise<THREE.Texture> {
  const safeUrl = assertAllowedTextureUrl(url, opts);
  const cache = opts.textureCache;
  let basePromise = cache?.get(safeUrl);
  if (!basePromise) {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    basePromise = loader.loadAsync(safeUrl).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 16;
      return tex;
    });
    cache?.set(safeUrl, basePromise);
  }
  // Clone so buildTifo().dispose() freeing a banner texture never invalidates the shared cache entry
  return basePromise.then((tex) => {
    const clone = tex.clone();
    clone.colorSpace = THREE.SRGBColorSpace;
    clone.anisotropy = 16;
    clone.needsUpdate = true;
    return clone;
  });
}

function dummyHeadlessTexture(): THREE.Texture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Compile a validated TifoBlueprint into a standard LoadedTifo ready for buildTifo().
 */
export async function compileBlueprint(
  input: TifoBlueprint,
  ctx: CompileContext,
  opts: CompileOptions = {},
): Promise<CompileResult> {
  const t0 = performance.now();
  const parsed = tifoBlueprintSchema.safeParse(input);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid TifoBlueprint: ${msg}`);
  }
  const bp = parsed.data;
  const warnings: string[] = [];

  const currentGeomVersion = stadiumGeometryVersion(ctx.spec, ctx.store);
  if (bp.stadiumGeometryVersion !== currentGeomVersion) {
    warnings.push(
      `Blueprint geometry version (${bp.stadiumGeometryVersion}) differs from live stadium (${currentGeomVersion})`,
    );
  }

  // Enforce asset-origin allowlist on any handPrint.sheet URLs before constructing TifoSpec
  for (const el of bp.elements) {
    if (el.hidden) continue;
    if (el.handPrint?.sheet) {
      assertAllowedTextureUrl(el.handPrint.sheet, opts);
    }
    if (el.proceduralBanner?.artwork.source === 'image') {
      assertAllowedTextureUrl(el.proceduralBanner.artwork.url, opts);
    }
  }

  const tifoSpec = blueprintToTifoSpec(bp, opts.tifoId ?? 'studio-draft');
  const activeElements = bp.elements.filter((e) => !e.hidden);
  // Ensure every stand referenced by an active element is included in tifoSpec.stands (multi-stand 360° support)
  const standSet = new Set(tifoSpec.stands);
  for (const el of activeElements) {
    if (el.stand) standSet.add(el.stand);
    if (el.proceduralBanner?.stand) standSet.add(el.proceduralBanner.stand);
    if (el.proceduralSeats?.stand) standSet.add(el.proceduralSeats.stand);
  }
  tifoSpec.stands = [...standSet];

  // Guarantee built-in 'white' and natural pale flare smoke palette entries exist
  if (!tifoSpec.palette.some((p) => p.id === 'white')) {
    tifoSpec.palette.push({ id: 'white', color: '#ffffff', note: 'לבן בוהק (פלאשים/מגנזיום)' });
  }
  if (!tifoSpec.palette.some((p) => p.id === '__flare-smoke-pale')) {
    tifoSpec.palette.push({ id: '__flare-smoke-pale', color: '#dfd2d4', note: 'עשן אבוקות בהיר מואר מלמטה' });
  }

  // Resolve 2D pyro spatial patterns (edges, front-line, top-row, perimeter, scattered) into exact seatIds
  // and enable real handheld torch/strobe bearers (`handheld: true`) for stand-held pyro so actual 3D fans
  // raise burning flares & strobes with rising smoke wisps instead of floating billboards.
  const pyroSeatIds = new Set<string>();
  for (const el of activeElements) {
    if (el.kind !== 'pyro' || !el.placement) continue;
    const specEl = tifoSpec.elements.find((e) => e.id === el.id);
    if (!specEl?.placement) continue;

    if (!el.placement.seats?.length) {
      const pattern = el.placement.pattern ?? (el.placement.strobe ? 'scattered' : 'front-line');
      const stand = el.stand ?? bp.stands[0];
      const seats = samplePyroSeats(
        ctx.store,
        ctx.vomitories,
        stand,
        {
          fromEntrance: el.placement.fromEntrance,
          toEntrance: el.placement.toEntrance,
          blocks: el.placement.blocks,
          ...(el.placement.spanU ? { spanU: el.placement.spanU } : {}),
        },
        pattern,
        el.placement.count ?? 24,
        el.placement.shapeText,
        el.placement.points,
      );
      if (seats.length > 0) {
        specEl.placement.seats = seats;
        delete specEl.placement.row;
        delete specEl.placement.count;
      }
    }

    if (!specEl.placement.forwardM && specEl.placement.seats?.length) {
      const isStrobe = Boolean(specEl.placement.strobe);
      const isTextShape = el.placement.pattern === 'text';
      const isMagnesium = !isStrobe && el.colors?.[0] === 'white';
      if (isStrobe) {
        // White camera/magnesium strobes: crisp blinking white handheld flashes, zero colored smoke blanket
        specEl.placement.handheld = true;
        specEl.placement.sizeM = isTextShape
          ? 2.25
          : Math.max(2.6, Math.min(3.4, specEl.placement.sizeM ?? 3.1));
        specEl.placement.bloom = isTextShape ? 0.42 : Math.min(0.75, specEl.placement.bloom ?? 0.55);
        if (isTextShape && specEl.placement.strobe) {
          // Higher duty cycle keeps text-formation strobes unmistakably readable at every instant
          specEl.placement.strobe = { ...specEl.placement.strobe, duty: 0.72 };
        }
        for (const sid of specEl.placement.seats) pyroSeatIds.add(sid);
      } else if (isMagnesium) {
        // Continuous white magnesium torches
        specEl.placement.handheld = true;
        specEl.placement.sizeM = isTextShape
          ? 1.95
          : Math.max(2.4, Math.min(3.2, specEl.placement.sizeM ?? 2.8));
        specEl.placement.bloom = isTextShape ? 0.45 : Math.max(0.72, specEl.placement.bloom ?? 0.85);
        for (const sid of specEl.placement.seats) pyroSeatIds.add(sid);
      } else {
        // Real marine / boat distress flares (bengalos): raised 3D fan hands holding flickering
        // jagged club-colored flame tongues + spitting sparks + individual rising under-lit smoke wisps!
        const nFlares = specEl.placement.seats.length;
        const denseK = nFlares > 120 ? Math.max(0.58, Math.sqrt(120 / nFlares)) : 1;
        specEl.placement.handheld = true;
        specEl.placement.sizeM = isTextShape
          ? 2.05
          : Math.max(1.85, Math.min(2.75, 2.35 * (0.4 + 0.6 * denseK)));
        specEl.placement.bloom = isTextShape
          ? 0.48
          : Math.max(0.36, Math.min(0.78, 0.68 * denseK));
        specEl.placement.light = isTextShape
          ? 0.14
          : Math.max(0.35, 0.78 * denseK);
        for (const sid of specEl.placement.seats) pyroSeatIds.add(sid);
      }
    }
  }

  // Auto-pair realistic billowing pale smoke lit intensely from below by each marine flare layer
  // (like real stadium bengalo smoke — fiery colored glow at the base fading into smoky haze above,
  // never a solid neon stripe in the sky).
  const coveredLitBy = new Set<string>();
  for (const se of tifoSpec.elements) {
    if (se.kind === 'smoke' && se.litBy) {
      for (const id of se.litBy) coveredLitBy.add(id);
    }
  }
  const autoSmokeEls: typeof tifoSpec.elements = [];
  for (const el of activeElements) {
    if (el.kind !== 'pyro' || !el.placement) continue;
    if (el.placement.strobe || el.colors?.[0] === 'white') continue;
    if (coveredLitBy.has(el.id)) continue;
    const isTextShape = el.placement.pattern === 'text';
    const isPointHotspot = el.placement.pattern === 'points';
    const stand = el.stand ?? bp.stands[0];
    autoSmokeEls.push({
      id: `__flare-smoke-${el.id}`,
      kind: 'smoke',
      status: 'designed',
      stand,
      colors: ['__flare-smoke-pale'],
      region: el.placement.blocks?.length ? { blocks: el.placement.blocks } : {},
      density: isTextShape ? 0.08 : isPointHotspot ? 0.14 : 0.30,
      scale: isTextShape ? 0.78 : isPointHotspot ? 0.95 : 1.25,
      riseM: isTextShape ? 3.8 : isPointHotspot ? 4.4 : 5.8,
      glowRadiusM: isTextShape ? 2.0 : isPointHotspot ? 2.6 : 3.4,
      wind: [0.05, 0.12, -0.32],
      emitters: 0,
      litBy: [el.id],
      ...(el.from !== undefined ? { from: el.from } : {}),
      ...(el.to !== undefined ? { to: el.to } : {}),
    });
  }
  if (autoSmokeEls.length) tifoSpec.elements.push(...autoSmokeEls);

  // Auto-cover stadium default stand rail cloths behind any Studio rail frontBanner / manuela so they never z-fight
  const standBanners = ctx.spec.structures.standBanners;
  if (standBanners?.length) {
    for (const el of activeElements) {
      if (el.kind !== 'frontBanner' && el.kind !== 'manuela') continue;
      if (el.proceduralBanner?.mount === 'vertical' || (el.kind === 'manuela' && (el.proceduralBanner?.heightM ?? 0) >= 6)) continue;
      const specEl = tifoSpec.elements.find((e) => e.id === el.id);
      if (!specEl || specEl.covers?.length) continue;
      const stand = el.stand ?? el.proceduralBanner?.stand ?? bp.stands[0];
      const covered = standBanners
        .filter((b) => b.id.startsWith(`${stand}-`) || ('fence' in b.mount && stand === 'north'))
        .map((b) => b.id);
      if (covered.length) specEl.covers = covered;
    }
  }

  // 1. Compile procedural banners
  const banners: LoadedTifo['banners'] = [];
  for (const el of activeElements) {
    if (
      (el.kind !== 'dropBanner' && el.kind !== 'frontBanner' && el.kind !== 'manuela') ||
      !el.proceduralBanner
    ) {
      continue;
    }
    const built = buildProceduralBannerMesh(
      ctx.spec,
      ctx.store,
      ctx.vomitories,
      el.id,
      el.kind,
      el.proceduralBanner,
    );
    warnings.push(...built.warnings);
    if (!built.mesh) continue;
    if (built.ropes?.length) {
      const specEl = tifoSpec.elements.find((e) => e.id === el.id);
      if (specEl) specEl.ropes = built.ropes;
    }

    const mesh: TifoBannerMesh = built.mesh;
    const isVerticalManuela =
      el.proceduralBanner.mount === 'vertical' ||
      (el.kind === 'manuela' && (el.proceduralBanner.heightM ?? 0) >= 6);
    const aspect = (mesh.size?.widthM ?? 20) / Math.max(0.5, mesh.size?.lengthM ?? 4);
    let texture: THREE.Texture;
    if (opts.headless) {
      texture = dummyHeadlessTexture();
    } else if (el.proceduralBanner.artwork.source === 'image') {
      const safeUrl = assertAllowedTextureUrl(el.proceduralBanner.artwork.url, opts);
      try {
        texture = await renderBannerImageTexture(
          {
            url: safeUrl,
            fit: el.proceduralBanner.artwork.fit ?? (isVerticalManuela ? 'contain' : 'cover'),
            backgroundColor: el.proceduralBanner.artwork.backgroundColor,
            style: el.proceduralBanner.artwork.style ?? (isVerticalManuela ? 'handPainted' : 'printed'),
            cutout: el.proceduralBanner.artwork.cutout ?? isVerticalManuela,
          },
          aspect,
          isVerticalManuela,
        );
      } catch {
        texture = await loadAllowlistedTexture(safeUrl, opts);
      }
    } else {
      texture = await renderCanvasArtwork(el.proceduralBanner.artwork, aspect);
    }

    const hoistDurationS = isVerticalManuela ? (el.proceduralBanner.hoistDurationS ?? 3.6) : 0;
    const hoist =
      isVerticalManuela && hoistDurationS > 0 && mesh.size
        ? {
            durationS: hoistDurationS,
            baseY: mesh.size.bottomY,
            heightM: mesh.size.lengthM,
          }
        : undefined;

    banners.push({
      mesh,
      texture,
      ...(hoist ? { hoist } : {}),
      window: { from: el.from, to: el.to },
    });
  }

  // 2. Compile procedural seat patterns (handFlags / cards).
  // Merge untimed cards separately from untimed handFlags so buildTifo() renders
  // flat overhead placards (cards) on card stands and waving flags (handFlags) on flag stands simultaneously!
  const timedSeatMaps: LoadedTifo['seatMaps'] = [];
  const mergedByKind: Record<'cards' | 'handFlags', { elementId: string | null; seats: Record<string, string>; palette: Record<string, string> }> = {
    cards: { elementId: null, seats: {}, palette: {} },
    handFlags: { elementId: null, seats: {}, palette: {} },
  };
  let totalMappedSeats = 0;

  for (const el of activeElements) {
    if ((el.kind !== 'handFlags' && el.kind !== 'cards') || !el.proceduralSeats) continue;
    const built = buildProceduralSeatDesign(ctx.store, ctx.vomitories, tifoSpec.palette, el.proceduralSeats);
    warnings.push(...built.warnings);
    if (!built.design) continue;
    totalMappedSeats += built.seatCount;

    if (el.from !== undefined || el.to !== undefined) {
      timedSeatMaps.push({
        element: el.id,
        window: { from: el.from, to: el.to },
        seats: built.design,
      });
    } else {
      const bucket = mergedByKind[el.kind];
      bucket.elementId ??= el.id;
      Object.assign(bucket.palette, built.design.palette);
      Object.assign(bucket.seats, built.design.seats);
    }
  }

  // Clear any flag/card seat reserved for a handheld pyro/strobe bearer so castLightBearers()
  // places the real 3D torch-holding supporter on that exact seat without colliding with a flag/card.
  const seatMaps: LoadedTifo['seatMaps'] = [];
  for (const kind of ['cards', 'handFlags'] as const) {
    const bucket = mergedByKind[kind];
    for (const sid of pyroSeatIds) {
      if (sid in bucket.seats) delete bucket.seats[sid];
    }
    if (bucket.elementId && Object.keys(bucket.seats).length > 0) {
      const anchorEl = tifoSpec.elements.find((e) => e.id === bucket.elementId);
      if (anchorEl) anchorEl.colors = Object.keys(bucket.palette);
      seatMaps.push({
        element: bucket.elementId,
        window: {},
        seats: { palette: bucket.palette, seats: bucket.seats },
      });
    }
  }
  seatMaps.push(...timedSeatMaps);

  const loaded: LoadedTifo = {
    dir: '',
    spec: tifoSpec,
    seats: seatMaps[0]?.seats ?? null,
    seatMaps,
    banners,
    pose: null,
    chapterPoses: [],
  };

  return {
    loaded,
    warnings,
    stats: {
      compileMs: Math.round((performance.now() - t0) * 10) / 10,
      bannerCount: banners.length,
      seatMapCount: seatMaps.length,
      totalMappedSeats,
      elementCount: activeElements.length,
    },
  };
}
