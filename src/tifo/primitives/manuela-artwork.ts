import * as THREE from 'three';

export type ManuelaArtStyle = 'handPainted' | 'printed';

export interface ProcessedBannerImageOptions {
  url: string;
  fit: 'cover' | 'contain' | 'stretch';
  style?: ManuelaArtStyle;
  cutout?: boolean;
  backgroundColor?: string;
}

const IMAGE_CACHE_MAX = 24;
const imageCanvasCache = new Map<string, HTMLCanvasElement>();

function getCachedCanvas(key: string): HTMLCanvasElement | undefined {
  const hit = imageCanvasCache.get(key);
  if (!hit) return undefined;
  imageCanvasCache.delete(key);
  imageCanvasCache.set(key, hit);
  return hit;
}

function putCachedCanvas(key: string, cv: HTMLCanvasElement): void {
  if (imageCanvasCache.has(key)) imageCanvasCache.delete(key);
  imageCanvasCache.set(key, cv);
  while (imageCanvasCache.size > IMAGE_CACHE_MAX) {
    const oldest = imageCanvasCache.keys().next().value;
    if (oldest === undefined) break;
    imageCanvasCache.delete(oldest);
  }
}

/** Perceptual weighted RGB distance (fast Lab approximation). */
function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db) / 9);
}

/** Illumination-invariant chromaticity distance: wall shadows change brightness but NOT hue/warmth, while skin/clothing jumps sharply. */
function chromaDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const rg1 = r1 - g1;
  const rb1 = r1 - b1;
  const rg2 = r2 - g2;
  const rb2 = r2 - b2;
  return Math.hypot(rg1 - rg2, rb1 - rb2);
}

/**
 * Automatic border-seeded foreground cutout for user-uploaded photos (portraits, mascots, crests).
 * - If the image already carries meaningful alpha transparency (>6% transparent border), preserves it.
 * - Otherwise estimates up to 3 background color clusters from the top/left/right margins (handling
 *   walls with light/shadow gradients) and runs edge-aware BFS flood-fill from the outer border so
 *   only the background is removed while keeping the largest subject component + filling interior holes.
 * - Adds a subtle hand-painted cloth silhouette outline when `addClothBorder` is true.
 */
export function cutoutSubjectRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  opts: { addClothBorder?: boolean; borderColor?: [number, number, number] } = {},
): Uint8ClampedArray {
  const n = w * h;
  const out = new Uint8ClampedArray(rgba);

  // 1. Check if image already has transparent border (PNG cutout)
  let borderTotal = 0;
  let borderTransparent = 0;
  for (let x = 0; x < w; x++) {
    borderTotal += 2;
    if (out[x * 4 + 3] < 128) borderTransparent++;
    if (out[((h - 1) * w + x) * 4 + 3] < 128) borderTransparent++;
  }
  for (let y = 0; y < h; y++) {
    borderTotal += 2;
    if (out[(y * w) * 4 + 3] < 128) borderTransparent++;
    if (out[(y * w + (w - 1)) * 4 + 3] < 128) borderTransparent++;
  }
  const alreadyCutout = borderTotal > 0 && borderTransparent / borderTotal > 0.08;

  if (!alreadyCutout) {
    // 2. Sample background colors strictly from the top strip + upper left/right corners (above shoulders/cast-shadows!)
    const samples: [number, number, number][] = [];
    const strip = Math.max(2, Math.round(Math.min(w, h) * 0.025));
    const step = Math.max(1, Math.round(Math.min(w, h) / 64));
    for (let x = 0; x < w; x += step) {
      for (let y = 0; y < strip; y += Math.max(1, strip >> 1)) {
        const o = (y * w + x) * 4;
        samples.push([out[o], out[o + 1], out[o + 2]]);
      }
    }
    const upperSideH = Math.floor(h * 0.42);
    for (let y = 0; y < upperSideH; y += step) {
      for (const x of [0, strip - 1, w - 1, Math.max(0, w - strip)]) {
        const o = (y * w + x) * 4;
        samples.push([out[o], out[o + 1], out[o + 2]]);
      }
    }

    // Greedy clustering of upper-border background colors
    const bgCenters: [number, number, number][] = [];
    const counts: number[] = [];
    for (const s of samples) {
      let bestIdx = -1;
      let bestD = 30;
      for (let c = 0; c < bgCenters.length; c++) {
        const d = colorDist(s[0], s[1], s[2], bgCenters[c][0], bgCenters[c][1], bgCenters[c][2]);
        if (d < bestD) {
          bestD = d;
          bestIdx = c;
        }
      }
      if (bestIdx >= 0) {
        const k = counts[bestIdx];
        bgCenters[bestIdx] = [
          (bgCenters[bestIdx][0] * k + s[0]) / (k + 1),
          (bgCenters[bestIdx][1] * k + s[1]) / (k + 1),
          (bgCenters[bestIdx][2] * k + s[2]) / (k + 1),
        ];
        counts[bestIdx] = k + 1;
      } else if (bgCenters.length < 4) {
        bgCenters.push([...s]);
        counts.push(1);
      }
    }
    // Keep dominant background cluster + secondary clusters within 40 luminance (so dark wall cast-shadows never masquerade as hair/clothing!)
    const sorted = bgCenters.map((c, i) => ({ c, n: counts[i] })).sort((a, b) => b.n - a.n);
    const primaryLum = sorted.length
      ? sorted[0].c[0] * 0.299 + sorted[0].c[1] * 0.587 + sorted[0].c[2] * 0.114
      : 128;
    const ranked = sorted
      .filter(({ c }, idx) => {
        if (idx === 0) return true;
        const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
        return Math.abs(l - primaryLum) <= 44;
      })
      .slice(0, 3)
      .map((x) => x.c);

    // Compute background luminance floor so dark hair/beards/shirts are NEVER eaten as background
    const darkSubjectFloor = primaryLum > 105 ? Math.max(55, primaryLum - 46) : -1;

    const minBgDist = (o: number): { rgb: number; chroma: number; lum: number } => {
      const r = out[o];
      const g = out[o + 1];
      const b = out[o + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      let bestRgb = Infinity;
      let bestChroma = Infinity;
      for (const c of ranked) {
        const d = colorDist(r, g, b, c[0], c[1], c[2]);
        const cd = chromaDist(r, g, b, c[0], c[1], c[2]);
        if (d + cd * 0.5 < bestRgb + bestChroma * 0.5) {
          bestRgb = d;
          bestChroma = cd;
        }
      }
      return { rgb: bestRgb, chroma: bestChroma, lum };
    };

    // 3. Edge-aware, luminance-guarded BFS flood-fill from top, left, and right borders
    const isBg = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const BG_RGB_THRESH = 25;
    const BG_CHROMA_THRESH = 20;
    const EDGE_STEP_LIMIT = 14;

    const matchesBg = (o: number) => {
      const { rgb, chroma, lum } = minBgDist(o);
      if (darkSubjectFloor > 0 && lum < darkSubjectFloor) return false;
      return rgb <= BG_RGB_THRESH && chroma <= BG_CHROMA_THRESH;
    };

    const trySeed = (idx: number) => {
      if (isBg[idx]) return;
      if (matchesBg(idx * 4)) {
        isBg[idx] = 1;
        queue[tail++] = idx;
      }
    };

    for (let x = 0; x < w; x++) trySeed(x);
    // Only seed left/right margins down to 80% height so shoulders/dark shirts at bottom corners stay intact
    const sideMaxY = Math.floor(h * 0.82);
    for (let y = 0; y < sideMaxY; y++) {
      trySeed(y * w);
      trySeed(y * w + (w - 1));
    }

    const dirs = [-1, 1, -w, w];
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      const co = cur * 4;
      const cr = out[co];
      const cg = out[co + 1];
      const cb = out[co + 2];
      const cLum = cr * 0.299 + cg * 0.587 + cb * 0.114;

      for (const d of dirs) {
        const nb = cur + d;
        if (nb < 0 || nb >= n || isBg[nb]) continue;
        const nx = nb % w;
        const ny = (nb - nx) / w;
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
        const no = nb * 4;
        const { rgb, chroma, lum } = minBgDist(no);
        if (darkSubjectFloor > 0 && lum < darkSubjectFloor) continue;
        const stepD = colorDist(cr, cg, cb, out[no], out[no + 1], out[no + 2]);
        const stepC = chromaDist(cr, cg, cb, out[no], out[no + 1], out[no + 2]);
        const stepLum = Math.abs(cLum - lum);
        // Never cross sharp luminance/color edges (hairline, nose, jawline, shoulder!)
        if (stepLum > 16 || stepD > 20) continue;
        const strongMatch = rgb <= BG_RGB_THRESH && chroma <= BG_CHROMA_THRESH;
        const smoothWall = rgb <= BG_RGB_THRESH + 14 && chroma <= BG_CHROMA_THRESH && stepD <= EDGE_STEP_LIMIT && stepC <= 10;
        if (strongMatch || smoothWall) {
          isBg[nb] = 1;
          queue[tail++] = nb;
        }
      }
    }

    // Safety guard: if flood-fill ate >92% of the image (e.g. uniform-color subject), abort cutout
    if (tail / n < 0.92 && tail / n > 0.03) {
      // 4. Keep largest foreground connected component so floating wall specks vanish
      const comp = new Int32Array(n).fill(-1);
      let bestCompId = -1;
      let bestCompSize = 0;
      let nextCompId = 0;
      for (let i = 0; i < n; i++) {
        if (isBg[i] || comp[i] >= 0) continue;
        const cid = nextCompId++;
        let qh = 0;
        let qt = 0;
        comp[i] = cid;
        queue[qt++] = i;
        while (qh < qt) {
          const cur = queue[qh++];
          const cx = cur % w;
          const cy = (cur - cx) / w;
          for (const d of dirs) {
            const nb = cur + d;
            if (nb < 0 || nb >= n || isBg[nb] || comp[nb] >= 0) continue;
            const nx = nb % w;
            const ny = (nb - nx) / w;
            if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
            comp[nb] = cid;
            queue[qt++] = nb;
          }
        }
        if (qt > bestCompSize) {
          bestCompSize = qt;
          bestCompId = cid;
        }
      }

      // Build foreground mask from largest connected component
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (!isBg[i] && comp[i] === bestCompId) mask[i] = 255;
      }

      // 4b. Fill ANY interior holes inside the subject (eyes, highlights, white collars/teeth can never be punched out!)
      const outerReach = new Uint8Array(n);
      let oh = 0;
      let ot = 0;
      const seedOuter = (idx: number) => {
        if (mask[idx] === 0 && !outerReach[idx]) {
          outerReach[idx] = 1;
          queue[ot++] = idx;
        }
      };
      for (let x = 0; x < w; x++) {
        seedOuter(x);
        seedOuter((h - 1) * w + x);
      }
      for (let y = 0; y < h; y++) {
        seedOuter(y * w);
        seedOuter(y * w + (w - 1));
      }
      while (oh < ot) {
        const cur = queue[oh++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (const d of dirs) {
          const nb = cur + d;
          if (nb < 0 || nb >= n || outerReach[nb] || mask[nb] !== 0) continue;
          const nx = nb % w;
          const ny = (nb - nx) / w;
          if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
          outerReach[nb] = 1;
          queue[ot++] = nb;
        }
      }
      for (let i = 0; i < n; i++) {
        if (!outerReach[i]) mask[i] = 255;
      }

      // 2px box blur on mask to eliminate jagged stair-stepping along the cut-out silhouette
      const smooth = new Uint8Array(n);
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = y * w + x;
          const sum =
            mask[idx - w - 1] + mask[idx - w] + mask[idx - w + 1] +
            mask[idx - 1] + mask[idx] * 2 + mask[idx + 1] +
            mask[idx + w - 1] + mask[idx + w] + mask[idx + w + 1];
          smooth[idx] = sum >= 1275 ? 255 : 0;
        }
      }
      // Preserve bottom-row subject pixels touching the bottom rail so torso sits flush on the railing
      for (let x = 1; x < w - 1; x++) {
        if (mask[(h - 1) * w + x] && smooth[(h - 2) * w + x]) {
          smooth[(h - 1) * w + x] = 255;
        }
      }
      for (let i = 0; i < n; i++) {
        out[i * 4 + 3] = smooth[i];
      }
    }
  }

  // 5. Optional authentic hand-painted cloth silhouette rim (like real scissor-cut ultras Manuelas!)
  if (opts.addClothBorder) {
    const borderPx = Math.max(2, Math.round(Math.min(w, h) * 0.007));
    const [br, bg, bb] = opts.borderColor ?? [238, 234, 226];
    const origAlpha = new Uint8Array(n);
    for (let i = 0; i < n; i++) origAlpha[i] = out[i * 4 + 3];

    // Fast separable dilation of foreground mask by borderPx
    const dilH = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      let run = 0;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (origAlpha[row + x] > 128) run = borderPx + 1;
        if (run > 0) {
          dilH[row + x] = 255;
          run--;
        }
      }
      run = 0;
      for (let x = w - 1; x >= 0; x--) {
        if (origAlpha[row + x] > 128) run = borderPx + 1;
        if (run > 0) {
          dilH[row + x] = 255;
          run--;
        }
      }
    }
    const dilV = new Uint8Array(n);
    for (let x = 0; x < w; x++) {
      let run = 0;
      for (let y = 0; y < h; y++) {
        if (dilH[y * w + x] > 128) run = borderPx + 1;
        if (run > 0) {
          dilV[y * w + x] = 255;
          run--;
        }
      }
      run = 0;
      for (let y = h - 1; y >= 0; y--) {
        if (dilH[y * w + x] > 128) run = borderPx + 1;
        if (run > 0) {
          dilV[y * w + x] = 255;
          run--;
        }
      }
    }

    for (let i = 0; i < n; i++) {
      if (origAlpha[i] <= 128 && dilV[i] > 128) {
        const o = i * 4;
        out[o] = br;
        out[o + 1] = bg;
        out[o + 2] = bb;
        out[o + 3] = 255;
      }
    }
  }

  return out;
}

/**
 * Transform a crisp digital photograph into authentic hand-painted ultras tifo cloth:
 * - Edge-preserving paint-roller smoothing + 6-level bold acrylic color posterization
 * - Hand-inked charcoal-black spray/brush contour lines along facial/subject features
 * - Matte fabric paint tonal curve (lifted matte shadows, slightly reduced digital gloss) + roller grain
 */
export function applyHandPaintedTifoFilter(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const n = w * h;
  const out = new Uint8ClampedArray(rgba);

  // 1. Fast edge-preserving bilateral-like 3×3 smoothing (2 passes) so photo noise turns into flat brush strokes
  let src = new Uint8ClampedArray(rgba);
  let dst = new Uint8ClampedArray(rgba);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const o = idx * 4;
        if (src[o + 3] < 128) continue;
        const cr = src[o];
        const cg = src[o + 1];
        const cb = src[o + 2];
        let sr = cr * 2;
        let sg = cg * 2;
        let sb = cb * 2;
        let sw = 2;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const no = ((y + dy) * w + (x + dx)) * 4;
            if (src[no + 3] < 128) continue;
            const dr = src[no] - cr;
            const dg = src[no + 1] - cg;
            const db = src[no + 2] - cb;
            const d2 = dr * dr + dg * dg + db * db;
            // Preserve strong edges while flattening smooth skin/fabric tones
            if (d2 < 2600) {
              const wt = 1 / (1 + d2 / 700);
              sr += src[no] * wt;
              sg += src[no + 1] * wt;
              sb += src[no + 2] * wt;
              sw += wt;
            }
          }
        }
        dst[o] = sr / sw;
        dst[o + 1] = sg / sw;
        dst[o + 2] = sb / sw;
        dst[o + 3] = src[o + 3];
      }
    }
    const tmp = src;
    src = dst;
    dst = tmp;
  }

  // 2. Luminance map for Sobel hand-painted contour lines
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    lum[i] = src[o] * 0.299 + src[o + 1] * 0.587 + src[o + 2] * 0.114;
  }

  // 3. Posterize into bold acrylic paint steps + boost paint saturation + paint charcoal contour lines + roller grain
  const LEVELS = 6;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const o = idx * 4;
      const a = src[o + 3];
      if (a < 128) {
        out[o + 3] = 0;
        continue;
      }

      // Hue-preserving luminance posterization (real hand-painted acrylic shading — NEVER turns skin green/magenta!)
      const r0 = src[o];
      const g0 = src[o + 1];
      const b0 = src[o + 2];
      const lum0 = Math.max(1, r0 * 0.299 + g0 * 0.587 + b0 * 0.114);
      const qLum = Math.round((lum0 / 255) * (LEVELS - 1)) * (255 / (LEVELS - 1));
      const targetLum = qLum * 0.68 + lum0 * 0.32;
      const lumScale = targetLum / lum0;
      let r = Math.min(255, r0 * lumScale);
      let g = Math.min(255, g0 * lumScale);
      let b = Math.min(255, b0 * lumScale);

      // Bold hand-painted acrylic saturation boost (+16%) + subtle warm poster tonal curve
      const mean = r * 0.299 + g * 0.587 + b * 0.114;
      r = mean + (r - mean) * 1.16;
      g = mean + (g - mean) * 1.16;
      b = mean + (b - mean) * 1.16;

      // Subtle hand-roller weave / brush grain (deterministic hash)
      const grain = (((Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 16) & 255) / 255 - 0.5;
      const roller = grain * 12 + Math.sin(y * 0.26 + x * 0.04) * 3.0;

      // Matte cloth lift (keeps blacks at ~#1c181a and whites at ~#eae4da like real painted cotton/poly)
      r = Math.max(22, Math.min(238, r * 0.91 + 14 + roller));
      g = Math.max(20, Math.min(235, g * 0.91 + 13 + roller));
      b = Math.max(20, Math.min(230, b * 0.90 + 12 + roller));

      // Sobel edge detection → hand-brushed dark charcoal ink outlines around features
      const gx =
        -lum[idx - w - 1] + lum[idx - w + 1] -
        2 * lum[idx - 1] + 2 * lum[idx + 1] -
        lum[idx + w - 1] + lum[idx + w + 1];
      const gy =
        -lum[idx - w - 1] - 2 * lum[idx - w] - lum[idx - w + 1] +
        lum[idx + w - 1] + 2 * lum[idx + w] + lum[idx + w + 1];
      const edge = Math.hypot(gx, gy);
      if (edge > 58) {
        const ink = Math.min(0.82, (edge - 58) / 145);
        r = r * (1 - ink) + 22 * ink;
        g = g * (1 - ink) + 18 * ink;
        b = b * (1 - ink) + 20 * ink;
      }

      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }

  return out;
}

/**
 * Find the tight non-transparent bounding box [minX, minY, maxX, maxY] after cutout so the subject
 * fills the Manuela cleanly without wasted empty margin above or beside it!
 */
export function tightOpaqueBounds(rgba: Uint8ClampedArray, w: number, h: number): [number, number, number, number] {
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return [0, 0, w - 1, h - 1];
  return [minX, minY, maxX, maxY];
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load banner image: ${url}`));
    img.src = url;
  });
}

/**
 * Render an uploaded banner/Manuela image into an aspect-correct, optionally background-cutout &
 * hand-painted ultras cloth THREE.CanvasTexture — NEVER pancake-stretching portraits across wide stands!
 */
export async function renderBannerImageTexture(
  opts: ProcessedBannerImageOptions,
  meshAspect: number,
  isVerticalManuela: boolean,
): Promise<THREE.Texture> {
  const style: ManuelaArtStyle = opts.style ?? (isVerticalManuela ? 'handPainted' : 'printed');
  const cutout = opts.cutout ?? isVerticalManuela;
  const fit = isVerticalManuela ? 'contain' : opts.fit;
  const safeAspect = Math.max(0.5, Math.min(8, meshAspect));
  const cacheKey = JSON.stringify({ url: opts.url, fit, style, cutout, bg: opts.backgroundColor, a: Math.round(safeAspect * 20) });

  const cached = getCachedCanvas(cacheKey);
  if (cached) {
    const tex = new THREE.CanvasTexture(cached);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    tex.needsUpdate = true;
    return tex;
  }

  const img = await loadHtmlImage(opts.url);
  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);

  // Process image at crisp working resolution (max 512px) for fast (<40ms) cutout + painterly filter
  const maxWork = 480;
  const workScale = Math.min(1, maxWork / Math.max(srcW, srcH));
  const ww = Math.max(32, Math.round(srcW * workScale));
  const wh = Math.max(32, Math.round(srcH * workScale));
  const workCv = document.createElement('canvas');
  workCv.width = ww;
  workCv.height = wh;
  const wCtx = workCv.getContext('2d')!;
  wCtx.drawImage(img, 0, 0, ww, wh);
  const imgData = wCtx.getImageData(0, 0, ww, wh);
  let px: Uint8ClampedArray = imgData.data;

  // 1. Cut out background FIRST on the clean original photo so border gradients & subject edges are crisp
  if (cutout) {
    px = cutoutSubjectRgba(px, ww, wh, { addClothBorder: false });
  }
  // 2. Apply hand-painted ultras cloth filter ONLY to the opaque foreground
  if (style === 'handPainted') {
    px = applyHandPaintedTifoFilter(px, ww, wh);
  }
  // 3. Add authentic scissor-cut painted cloth outline rim around the cut-out silhouette
  if (cutout && style === 'handPainted') {
    px = cutoutSubjectRgba(px, ww, wh, {
      addClothBorder: true,
      borderColor: [238, 234, 226],
    });
  }

  // Write processed pixels back to workCv
  const outImgData = new ImageData(new Uint8ClampedArray(px), ww, wh);
  wCtx.putImageData(outImgData, 0, 0);

  // Tightly crop around the opaque subject when cut out so the Manuela stands tall & prominent!
  const [bx0, by0, bx1, by1] = cutout ? tightOpaqueBounds(px, ww, wh) : [0, 0, ww - 1, wh - 1];
  const cropW = Math.max(1, bx1 - bx0 + 1);
  const cropH = Math.max(1, by1 - by0 + 1);

  // Target canvas matching the real 3D mesh aspect ratio (zero stretching!)
  const W = 1536;
  const H = Math.max(256, Math.min(1536, Math.round(W / safeAspect)));
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  // If NOT cut out and background color is set, fill cloth backing
  if (!cutout && opts.backgroundColor) {
    ctx.fillStyle = opts.backgroundColor;
    ctx.fillRect(0, 0, W, H);
  }

  const subjectAspect = cropW / cropH;
  let drawW = W;
  let drawH = H;
  let dx = 0;
  let dy = 0;

  if (fit === 'stretch') {
    drawW = W;
    drawH = H;
  } else if (fit === 'cover' && !cutout) {
    const scale = Math.max(W / cropW, H / cropH);
    drawW = cropW * scale;
    drawH = cropH * scale;
    dx = (W - drawW) / 2;
    dy = (H - drawH) / 2;
  } else {
    // Aspect-preserving contain: anchor bottom of Manuela cleanly to the front fence (dy = H - drawH),
    // with 3% top breathing room so hoist cables attach cleanly to the upper edge!
    const availH = H * 0.96;
    const availW = W * 0.92;
    if (availW / availH > subjectAspect) {
      drawH = availH;
      drawW = drawH * subjectAspect;
    } else {
      drawW = availW;
      drawH = drawW / subjectAspect;
    }
    dx = (W - drawW) / 2;
    dy = isVerticalManuela ? H - drawH : (H - drawH) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(workCv, bx0, by0, cropW, cropH, dx, dy, drawW, drawH);

  // Overlay subtle sewn horizontal cloth strip seams ONLY inside opaque painted cloth (`source-atop`)!
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const strips = Math.max(3, Math.min(9, Math.round(H / 120)));
  for (let s = 1; s < strips; s++) {
    const sy = Math.round((s * H) / strips);
    ctx.fillStyle = style === 'handPainted' ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.10)';
    ctx.fillRect(0, sy, W, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, sy + 3, W, 2);
  }
  if (style === 'handPainted') {
    // Subtle vertical cloth fold shading & paint-roller unevenness inside the cutout
    for (let y = 0; y < H; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? 'rgba(0,0,0,0.032)' : 'rgba(255,255,255,0.018)';
      ctx.fillRect(0, y, W, 2);
    }
  }
  ctx.restore();

  putCachedCanvas(cacheKey, cv);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}
