import { stripLetterboxBounds } from '../tifo/primitives/manuela-artwork';
import { type RleMosaicGrid, STUDIO_CAPS } from '../tifo/primitives/schema';
import { quantizePixelsToRleGrid } from '../tifo/primitives/seat-pattern';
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
 * Deterministic k-means++ style 7-color card palette extractor from an image's pixels.
 * Gives stadium card mosaics genuine skin tones, hair, clothing, and sky/background colors
 * instead of collapsing every real-world photo into solid red/white/black.
 */
export function extractPhotoCardColors(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  k = 7,
): string[] {
  const samples: [number, number, number][] = [];
  const step = Math.max(1, Math.floor((w * h) / 1400));
  for (let i = 0; i < w * h; i += step) {
    const o = i * 4;
    if (rgba[o + 3] < 128) continue;
    samples.push([rgba[o], rgba[o + 1], rgba[o + 2]]);
  }
  if (!samples.length) return ['#f2efe9', '#1c1a1d'];

  // Seed first centroid as average color, then greedily pick farthest color (deterministic k-means++)
  const centers: [number, number, number][] = [];
  let ar = 0;
  let ag = 0;
  let ab = 0;
  for (const s of samples) {
    ar += s[0];
    ag += s[1];
    ab += s[2];
  }
  centers.push([ar / samples.length, ag / samples.length, ab / samples.length]);

  while (centers.length < k && centers.length < samples.length) {
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let minD = Infinity;
      for (const c of centers) {
        const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2;
        if (d < minD) minD = d;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    if (bestDist < 120) break;
    centers.push([...samples[bestIdx]]);
  }

  // 6 Lloyd refinement iterations
  for (let iter = 0; iter < 6; iter++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const s of samples) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = (s[0] - centers[c][0]) ** 2 + (s[1] - centers[c][1]) ** 2 + (s[2] - centers[c][2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      sum[best][0] += s[0];
      sum[best][1] += s[1];
      sum[best][2] += s[2];
      sum[best][3] += 1;
    }
    for (let c = 0; c < centers.length; c++) {
      if (sum[c][3] > 0) {
        centers[c] = [sum[c][0] / sum[c][3], sum[c][1] / sum[c][3], sum[c][2] / sum[c][3]];
      }
    }
  }

  // Slightly boost card saturation/contrast so stadium cards pop cleanly under floodlights
  return centers.map(([r, g, b]) => {
    const m = r * 0.299 + g * 0.587 + b * 0.114;
    const sr = m + (r - m) * 1.15;
    const sg = m + (g - m) * 1.15;
    const sb = m + (b - m) * 1.15;
    return `#${toHex2(sr)}${toHex2(sg)}${toHex2(sb)}`;
  });
}

/**
 * Quantizes an uploaded photo into a crisp multi-color stadium card mosaic (up to 8 colors)
 * after auto-stripping phone letterbox bars, returning both the RLE grid and updated blueprint palette.
 */
export async function imageUrlToPhotoMosaic(
  blobUrl: string,
  existingPalette: readonly { id: string; color: string; note?: string }[],
  cols = 96,
  rows = 44,
): Promise<{ grid: RleMosaicGrid; mergedPalette: { id: string; color: string; note?: string }[] }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('לא ניתן לקרוא את התמונה לפסיפס'));
    el.src = blobUrl;
  });

  // 1. Auto-strip black/white phone screenshot letterbox bars first
  const rawW = Math.min(480, Math.max(32, img.naturalWidth || img.width));
  const rawH = Math.min(480, Math.max(32, Math.round(rawW * ((img.naturalHeight || img.height) / Math.max(1, img.naturalWidth || img.width)))));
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

  // 2. Render letterbox-free photo onto crisp mosaic grid (fill flanking margins with club primary color)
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

  // Fit photo tall & centered inside the stand (on wide touchline stands, stretch slightly max 1.18x to maximize readability without distortion)
  const photoAspect = cropW / cropH;
  const gridAspect = w / h;
  let dw = w;
  let dh = h;
  if (gridAspect > photoAspect) {
    dh = h;
    dw = Math.min(w, dh * photoAspect * 1.15);
  } else {
    dw = w;
    dh = dw / photoAspect;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(rawCv, lx0, ly0, cropW, cropH, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const pixels = ctx.getImageData(0, 0, w, h).data;

  // 3. Extract 7 photo card colors + keep club primary background as slot 0 (total 8 mosaic colors!)
  const photoHexes = extractPhotoCardColors(pixels, w, h, 7);
  const baseKeep = existingPalette.filter((p) => !p.id.startsWith('mosaic_'));
  const maxNew = Math.max(2, Math.min(7, STUDIO_CAPS.maxPaletteEntries - baseKeep.length));
  const mosaicEntries = photoHexes.slice(0, maxNew).map((color, idx) => ({
    id: `mosaic_${idx}`,
    color,
    note: 'צבע פסיפס תמונה',
  }));
  const primaryEntry = baseKeep[0] ?? { id: 'primary', color: clubBg };
  const mosaicPalette = [primaryEntry, ...mosaicEntries];
  const mergedPalette = [...baseKeep, ...mosaicEntries];
  const grid = quantizePixelsToRleGrid(pixels, w, h, mosaicPalette);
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
