import { stripLetterboxBounds } from '../tifo/primitives/manuela-artwork';
import { type RleMosaicGrid, STUDIO_CAPS } from '../tifo/primitives/schema';
import { quantizePixelsToRleGrid, redmeanDistSq } from '../tifo/primitives/seat-pattern';
import { registerManagedBlobUrl, saveLocalImageBlob } from './drafts';

export interface UploadedLocalImage {
  id: string;
  name: string;
  blobUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);

/**
 * Validates a user-picked or dropped image file and returns a local blob URL + normalized dimensions.
 * Re-encodes through an offscreen canvas (stripping EXIF and capping at 2048px) before creating the blob URL.
 */
export async function prepareLocalImage(file: File): Promise<UploadedLocalImage> {
  if (!ALLOWED_MIME.has(file.type)) {
    throw new Error('נתמכים רק קבצי PNG, JPG או WebP.');
  }
  if (file.size > MAX_BYTES) {
    throw new Error('גודל התמונה המקסימלי הוא 8MB.');
  }
  const bmp = await createImageBitmap(file);
  try {
    const maxDim = 2048;
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    ctx.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob>((resolve, reject) => {
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to encode image'))), 'image/webp', 0.9);
    });
    const id = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const blobUrl = URL.createObjectURL(blob);
    registerManagedBlobUrl(blobUrl, id);
    void saveLocalImageBlob(id, blob);
    return {
      id,
      name: file.name,
      blobUrl,
      width: w,
      height: h,
      sizeBytes: blob.size,
    };
  } finally {
    bmp.close();
  }
}

function toHex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

/**
 * Mild luminance unsharp mask + gentle S-curve inside the photo sub-rect so eyes, smiles,
 * hairlines, and clothing edges stay crisp and unmistakable at stadium-card resolution.
 */
export function sharpenPhotoMosaicPixels(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  rect?: readonly [number, number, number, number],
  amount = 0.45,
): void {
  const [x0, y0, x1, y1] = rect ?? [0, 0, w, h];
  const src = new Uint8ClampedArray(rgba);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * w + x) * 4;
      let br = 0;
      let bg = 0;
      let bb = 0;
      let cnt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(y0, Math.min(y1 - 1, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(x0, Math.min(x1 - 1, x + dx));
          const no = (ny * w + nx) * 4;
          const wt = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          br += src[no] * wt;
          bg += src[no + 1] * wt;
          bb += src[no + 2] * wt;
          cnt += wt;
        }
      }
      br /= cnt;
      bg /= cnt;
      bb /= cnt;
      // Unsharp detail boost
      let r = src[o] + (src[o] - br) * amount;
      let g = src[o + 1] + (src[o + 1] - bg) * amount;
      let b = src[o + 2] + (src[o + 2] - bb) * amount;
      // Gentle stadium floodlight contrast S-curve (preserve highlights & shadows)
      r = 128 + (r - 128) * 1.08;
      g = 128 + (g - 128) * 1.08;
      b = 128 + (b - 128) * 1.08;
      rgba[o] = Math.max(0, Math.min(255, Math.round(r)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
}

/**
 * Deterministic perceptual k-means++ card palette extractor (default 14 photo card colors).
 * Samples ONLY inside the photo rect with 2x weight on the center subject region so faces,
 * eyes, hair, and clothing get lush card shading instead of being starved by background grass/sky.
 */
export function extractPhotoCardColors(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  k = 14,
  rect?: readonly [number, number, number, number],
): string[] {
  const [x0, y0, x1, y1] = rect ?? [0, 0, w, h];
  const rw = Math.max(1, x1 - x0);
  const rh = Math.max(1, y1 - y0);
  const samples: [number, number, number, number][] = []; // r, g, b, weight
  const area = rw * rh;
  const step = Math.max(1, Math.floor(area / 2400));
  let idx = 0;
  for (let y = y0; y < y1; y++) {
    const ny = (y - y0) / rh;
    for (let x = x0; x < x1; x++) {
      if (idx++ % step !== 0) continue;
      const o = (y * w + x) * 4;
      if (rgba[o + 3] < 128) continue;
      const nx = (x - x0) / rw;
      const inCenter = nx >= 0.16 && nx <= 0.84 && ny >= 0.16 && ny <= 0.86;
      samples.push([rgba[o], rgba[o + 1], rgba[o + 2], inCenter ? 2.2 : 1.0]);
    }
  }
  if (!samples.length) return ['#f2efe9', '#1c1a1d'];

  // Seed first centroid as weighted average, then greedily pick farthest perceptual color (redmean k-means++)
  const centers: [number, number, number][] = [];
  let ar = 0;
  let ag = 0;
  let ab = 0;
  let aw = 0;
  for (const s of samples) {
    ar += s[0] * s[3];
    ag += s[1] * s[3];
    ab += s[2] * s[3];
    aw += s[3];
  }
  centers.push([ar / aw, ag / aw, ab / aw]);

  while (centers.length < k && centers.length < samples.length) {
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let minD = Infinity;
      for (const c of centers) {
        const d = redmeanDistSq(s[0], s[1], s[2], c[0], c[1], c[2]);
        if (d < minD) minD = d;
      }
      const score = minD * s[3];
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestScore < 180) break;
    centers.push([samples[bestIdx][0], samples[bestIdx][1], samples[bestIdx][2]]);
  }

  // 8 Lloyd refinement iterations using perceptual redmean distance
  for (let iter = 0; iter < 8; iter++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = redmeanDistSq(s[0], s[1], s[2], centers[c][0], centers[c][1], centers[c][2]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sum[best][0] += s[0] * s[3];
      sum[best][1] += s[1] * s[3];
      sum[best][2] += s[2] * s[3];
      sum[best][3] += s[3];
    }
    for (let c = 0; c < centers.length; c++) {
      if (sum[c][3] > 0) {
        centers[c] = [sum[c][0] / sum[c][3], sum[c][1] / sum[c][3], sum[c][2] / sum[c][3]];
      }
    }
  }

  // Subtle card-stock vibrance boost so colors stay true and readable under floodlights without distorting skin tones
  return centers.map(([r, g, b]) => {
    const m = r * 0.299 + g * 0.587 + b * 0.114;
    const sr = m + (r - m) * 1.08;
    const sg = m + (g - m) * 1.08;
    const sb = m + (b - m) * 1.08;
    return `#${toHex2(sr)}${toHex2(sg)}${toHex2(sb)}`;
  });
}

/**
 * Quantizes an uploaded photo into a high-resolution, true-aspect 15-color stadium card mosaic
 * (14 extracted photo card colors + club primary flanking wings) with perceptual redmean matching,
 * unsharp detail enhancement, and subtle Floyd-Steinberg error-diffusion dithering.
 */
export async function imageUrlToPhotoMosaic(
  blobUrl: string,
  existingPalette: readonly { id: string; color: string; note?: string }[],
  cols = 296,
  rows = 72,
  standVisualAspect?: number,
): Promise<{ grid: RleMosaicGrid; mergedPalette: { id: string; color: string; note?: string }[] }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('לא ניתן לקרוא את התמונה לפסיפס'));
    el.src = blobUrl;
  });

  // 1. Auto-strip black/white phone screenshot letterbox bars first
  const rawW = Math.min(640, Math.max(32, img.naturalWidth || img.width));
  const rawH = Math.min(
    640,
    Math.max(32, Math.round(rawW * ((img.naturalHeight || img.height) / Math.max(1, img.naturalWidth || img.width)))),
  );
  const rawCv = document.createElement('canvas');
  rawCv.width = rawW;
  rawCv.height = rawH;
  const rawCtx = rawCv.getContext('2d');
  if (!rawCtx) throw new Error('Canvas 2D unavailable');
  rawCtx.drawImage(img, 0, 0, rawW, rawH);
  const rawData = rawCtx.getImageData(0, 0, rawW, rawH).data;
  const [lx0, ly0, lx1, ly1] = stripLetterboxBounds(rawData, rawW, rawH);
  const cropW = Math.max(1, lx1 - lx0 + 1);
  const cropH = Math.max(1, ly1 - ly0 + 1);

  // 2. Render letterbox-free photo onto high-res mosaic grid respecting the stand's real physical aspect ratio
  const w = Math.min(STUDIO_CAPS.maxRleGridWidth, Math.max(16, cols));
  const h = Math.min(STUDIO_CAPS.maxRleGridHeight, Math.max(12, rows));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  const clubBg = existingPalette[0]?.color ?? '#1c1a1d';
  ctx.fillStyle = clubBg;
  ctx.fillRect(0, 0, w, h);

  // Physical stand visual aspect (~3.1 for full Bloomfield Gate 7-8) vs natural photo aspect
  const photoAspect = cropW / cropH;
  const physicalAspect = standVisualAspect ?? w / h;
  let dw = w;
  let dh = h;
  if (physicalAspect > photoAspect) {
    dh = h;
    // Allow at most 1.16x gentle horizontal widening so portraits never get fat-faced
    const widthFrac = Math.min(1, (photoAspect * 1.16) / physicalAspect);
    dw = Math.max(16, Math.round(w * widthFrac));
  } else {
    dw = w;
    const heightFrac = Math.min(1, physicalAspect / photoAspect);
    dh = Math.max(12, Math.round(h * heightFrac));
  }
  const ox = Math.floor((w - dw) / 2);
  const oy = Math.floor((h - dh) / 2);
  const photoRect: [number, number, number, number] = [ox, oy, ox + dw, oy + dh];

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rawCv, lx0, ly0, cropW, cropH, ox, oy, dw, dh);
  const pixels = ctx.getImageData(0, 0, w, h).data;

  // 3. Mild detail sharpening ONLY inside the photo rect (keep club flanking wings razor flat)
  sharpenPhotoMosaicPixels(pixels, w, h, photoRect, 0.25);

  // 4. Extract up to 14 photo card colors from the photo rect + keep club primary background as slot 0 (15 total!)
  const baseKeep = existingPalette.filter((p) => !p.id.startsWith('mosaic_'));
  const maxNew = Math.max(2, Math.min(14, STUDIO_CAPS.maxPaletteEntries - baseKeep.length));
  const photoHexes = extractPhotoCardColors(pixels, w, h, maxNew, photoRect);
  const mosaicEntries = photoHexes.slice(0, maxNew).map((color, idx) => ({
    id: `mosaic_${idx}`,
    color,
    note: 'צבע פסיפס תמונה',
  }));
  const primaryEntry = baseKeep[0] ?? { id: 'primary', color: clubBg };
  const mosaicPalette = [primaryEntry, ...mosaicEntries];
  const mergedPalette = [...baseKeep, ...mosaicEntries];

  // 5. Perceptual redmean quantization with gentle 18% Floyd-Steinberg dithering confined to the photo rect
  const grid = quantizePixelsToRleGrid(pixels, w, h, mosaicPalette, {
    ditherStrength: 0.18,
    ditherRect: photoRect,
  });
  return { grid, mergedPalette };
}

/**
 * Quantizes an uploaded image into a deterministic RLE seat-card mosaic grid mapped to the blueprint palette.
 */
export async function imageUrlToRleMosaic(
  blobUrl: string,
  palette: readonly { id: string; color: string }[],
  cols = 64,
  rows = 28,
): Promise<RleMosaicGrid> {
  const { grid } = await imageUrlToPhotoMosaic(blobUrl, palette, cols, rows);
  return grid;
}
