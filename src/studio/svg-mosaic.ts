import { type RleMosaicGrid, STUDIO_CAPS } from '../tifo/primitives/schema';
import { quantizePixelsToRleGrid } from '../tifo/primitives/seat-pattern';
import { extractPhotoCardColors } from './image-tools';

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'rect',
  'circle',
  'ellipse',
  'path',
  'polygon',
  'polyline',
  'line',
  'text',
  'tspan',
]);

/**
 * Strictly sanitizes an AI-generated flat-color stadium card SVG before offscreen Canvas2D rasterization:
 * strips scripts, event handlers, foreignObject, images, stylesheets, and external URLs so only
 * pure geometric vector primitives with flat hex colors can be rasterized into an RleMosaicGrid.
 */
export function sanitizeVectorGraphicSvg(raw: string): string {
  let s = raw.trim();
  // Strip markdown code fences if a model accidentally wrapped the SVG
  s = s.replace(/^```(?:svg|xml)?\s*/i, '').replace(/\s*```$/i, '').trim();
  // Remove dangerous blocks completely
  s = s.replace(/<\s*(script|style|foreignObject|iframe|object|embed|image|use|a)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  s = s.replace(/<\s*(script|style|foreignObject|iframe|object|embed|image|use|a)\b[^>]*\/?>/gi, '');
  // Strip inline event handlers and external URLs
  s = s.replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/(?:href|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
  s = s.replace(/url\s*\([^)]*\)/gi, 'none');
  s = s.replace(/javascript:/gi, '');

  // Ensure root <svg> tag has xmlns & explicit viewBox
  const svgStart = s.search(/<svg\b/i);
  if (svgStart < 0) {
    s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100">${s}</svg>`;
  } else {
    s = s.slice(svgStart);
    const svgEnd = s.search(/<\/svg\s*>/i);
    if (svgEnd >= 0) s = s.slice(0, svgEnd + 6);
    if (!/\bxmlns=/.test(s.slice(0, 160))) {
      s = s.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/\bviewBox=/i.test(s.slice(0, 220))) {
      s = s.replace(/<svg\b/i, '<svg viewBox="0 0 300 100"');
    }
  }

  // Strip any unknown tag names while keeping safe geometric SVG tags
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*>/g, (match, tagName: string) => {
    return ALLOWED_TAGS.has(tagName.toLowerCase()) ? match : '';
  });

  return s;
}

/**
 * Produces a sanitized sub-window copy of a canonical 300×100 flat-color SVG cropped to an exact
 * [x, y, w, h] viewBox — used to drape a millimeter-aligned painted cloth strip across any two-tier
 * stadium's concrete upper-tier balcony parapet.
 */
export function sliceSvgViewBox(rawSvg: string, vb: [number, number, number, number]): string {
  const safe = sanitizeVectorGraphicSvg(rawSvg);
  const attr = `viewBox="${vb[0]} ${vb[1]} ${vb[2]} ${vb[3]}"`;
  if (/\bviewBox\s*=\s*(?:"[^"]*"|'[^']*')/i.test(safe)) {
    return safe.replace(/\bviewBox\s*=\s*(?:"[^"]*"|'[^']*')/i, attr);
  }
  return safe.replace(/<svg\b/i, `<svg ${attr}`);
}

/**
 * Extracts explicit 6-digit hex colors declared inside an SVG (fill/stroke) so flat-color
 * vector card mosaics keep their EXACT pure stadium card colors (jet black #111111, pure
 * club green #008c3c, crisp cream #f3dfad, pink #e06c9f) with zero muddy anti-alias drift!
 */
export function extractSvgHexColors(svg: string, maxColors = 10): string[] {
  const counts = new Map<string, number>();
  const re = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg)) !== null) {
    let hex = m[1].toLowerCase();
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const full = `#${hex}`;
    counts.set(full, (counts.get(full) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex]) => hex)
    .slice(0, maxColors);
}

/**
 * Rasterizes a sanitized flat-color SVG directly onto the native stadium card grid (296×72)
 * and quantizes into a crisp, haze-free deterministic RleMosaicGrid (zero SVG ever stored in blueprint).
 */
export async function svgToCardMosaic(
  rawSvg: string,
  existingPalette: readonly { id: string; color: string; note?: string }[],
  cols = 296,
  rows = 72,
): Promise<{ grid: RleMosaicGrid; mergedPalette: { id: string; color: string; note?: string }[] }> {
  const safeSvg = sanitizeVectorGraphicSvg(rawSvg);
  const w = Math.min(STUDIO_CAPS.maxRleGridWidth, Math.max(16, cols));
  const h = Math.min(STUDIO_CAPS.maxRleGridHeight, Math.max(12, rows));

  const blob = new Blob([safeSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  let pixels: Uint8ClampedArray;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('לא ניתן לעבד את הגרפיקה לפסיפס פלקטים'));
      el.src = url;
    });
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    const clubBg = existingPalette[0]?.color ?? '#1c1a1d';
    ctx.fillStyle = clubBg;
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    pixels = ctx.getImageData(0, 0, w, h).data;
  } finally {
    URL.revokeObjectURL(url);
  }

  const baseKeep = existingPalette.filter((p) => !p.id.startsWith('mosaic_'));
  const clubBg = baseKeep[0]?.color ?? '#1c1a1d';
  const maxNew = Math.max(2, Math.min(11, STUDIO_CAPS.maxPaletteEntries - baseKeep.length));

  // Prefer the exact pure hex colors declared in the SVG (zero anti-alias muddiness!); fall back to k-means if needed
  const declared = extractSvgHexColors(safeSvg, maxNew + 2).filter(
    (c) => c.toLowerCase() !== clubBg.toLowerCase(),
  );
  const chosenHexes =
    declared.length >= 2
      ? declared.slice(0, maxNew)
      : extractPhotoCardColors(pixels, w, h, Math.min(9, maxNew));

  const mosaicEntries = chosenHexes.map((color, idx) => ({
    id: `mosaic_${idx}`,
    color,
    note: 'צבע פסיפס גרפי',
  }));
  const primaryEntry = baseKeep[0] ?? { id: 'primary', color: clubBg };
  const mosaicPalette = [primaryEntry, ...mosaicEntries];
  const mergedPalette = [...baseKeep, ...mosaicEntries];

  const grid = quantizePixelsToRleGrid(pixels, w, h, mosaicPalette, {
    ditherStrength: 0,
    despeckle: true,
  });
  return { grid, mergedPalette };
}
