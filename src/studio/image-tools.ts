import type { RleMosaicGrid } from '../tifo/primitives/schema';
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

/**
 * Quantizes an uploaded image into a deterministic RLE seat-card mosaic grid mapped to the blueprint palette.
 */
export async function imageUrlToRleMosaic(
  blobUrl: string,
  palette: readonly { id: string; color: string }[],
  cols = 64,
  rows = 28,
): Promise<RleMosaicGrid> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('לא ניתן לקרוא את התמונה לפסיפס'));
    el.src = blobUrl;
  });

  const cv = document.createElement('canvas');
  cv.width = cols;
  cv.height = rows;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  ctx.fillStyle = palette[0]?.color ?? '#111111';
  ctx.fillRect(0, 0, cols, rows);
  // Cover-fit image cleanly onto the stand aspect ratio
  const scale = Math.min(cols / img.naturalWidth, rows / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, (cols - dw) / 2, (rows - dh) / 2, dw, dh);
  const pixels = ctx.getImageData(0, 0, cols, rows).data;
  return quantizePixelsToRleGrid(pixels, cols, rows, [...palette]);
}
