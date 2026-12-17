import { seatId, type SeatStore } from '../../geometry/seatplan';
import type { Vomitory } from '../../geometry/vomitories';
import type { TifoPaletteEntry, TifoSeatDesign } from '../types';
import type { ProceduralSeatPatternSpec, RleMosaicGrid } from './schema';
import { latOf, resolveWhereSeats, standFrame, viewerLeftIsMinS } from './stand-address';

export interface SeatPatternResult {
  design: TifoSeatDesign | null;
  seatCount: number;
  warnings: string[];
}

/** Expand an RLE grid into a flat array of palette indices (row-major, top row = 0). */
export function decodeRleMosaicGrid(grid: RleMosaicGrid): Uint8Array {
  const out = new Uint8Array(grid.width * grid.height);
  let offset = 0;
  for (const [idx, count] of grid.runs) {
    const end = Math.min(out.length, offset + count);
    out.fill(idx, offset, end);
    offset = end;
  }
  return out;
}

/** Perceptual redmean color distance squared (far better than raw RGB for skin tones vs grass/sky). */
export function redmeanDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const rm = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

export interface QuantizeRleOptions {
  /** Floyd-Steinberg error diffusion strength [0..1]. 0 = crisp graphic posterization, ~0.18 = subtle shading. */
  ditherStrength?: number;
  /** Optional photo sub-rect [x0, y0, x1, y1] (exclusive x1/y1) so flanking background wings stay pure flat club color. */
  ditherRect?: readonly [number, number, number, number];
  /** Remove isolated 1-seat speckle noise so real stadium cards form bold, readable clusters. */
  despeckle?: boolean;
  /** Pixels with alpha < 128 are forced directly to palette index 0 (club background). */
  transparentToSlot0?: boolean;
}

/**
 * Deterministic perceptual color quantizer + RLE encoder (runs on client at upload time so
 * creator and every viewer render the exact same seat mosaic).
 */
export function quantizePixelsToRleGrid(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  palette: { id: string; color: string }[],
  opts: QuantizeRleOptions = {},
): RleMosaicGrid {
  const rgb = palette.map((p) => {
    const n = Number.parseInt(p.color.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  });

  const dither = Math.max(0, Math.min(1, opts.ditherStrength ?? 0));
  const [dx0, dy0, dx1, dy1] = opts.ditherRect ?? [0, 0, width, height];

  // Work in float RGB buffer when error-diffusion dithering is enabled
  const buf = dither > 0 ? new Float32Array(width * height * 3) : null;
  if (buf) {
    for (let i = 0; i < width * height; i++) {
      buf[i * 3] = rgba[i * 4];
      buf[i * 3 + 1] = rgba[i * 4 + 1];
      buf[i * 3 + 2] = rgba[i * 4 + 2];
    }
  }

  const indices = new Uint8Array(width * height);
  const startK = opts.transparentToSlot0 && rgb.length > 1 ? 1 : 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (opts.transparentToSlot0 && rgba[i * 4 + 3] < 128) {
        indices[i] = 0;
        continue;
      }
      const r = buf ? Math.max(0, Math.min(255, buf[i * 3])) : rgba[i * 4];
      const g = buf ? Math.max(0, Math.min(255, buf[i * 3 + 1])) : rgba[i * 4 + 1];
      const b = buf ? Math.max(0, Math.min(255, buf[i * 3 + 2])) : rgba[i * 4 + 2];

      let best = startK;
      let bestDist = Infinity;
      for (let k = startK; k < rgb.length; k++) {
        const d = redmeanDistSq(r, g, b, rgb[k][0], rgb[k][1], rgb[k][2]);
        if (d < bestDist) {
          bestDist = d;
          best = k;
        }
      }
      indices[i] = best;

      if (buf && x >= dx0 && x < dx1 && y >= dy0 && y < dy1) {
        const er = (r - rgb[best][0]) * dither;
        const eg = (g - rgb[best][1]) * dither;
        const eb = (b - rgb[best][2]) * dither;
        const pushErr = (nx: number, ny: number, w: number) => {
          if (nx < dx0 || nx >= dx1 || ny < dy0 || ny >= dy1) return;
          if (opts.transparentToSlot0 && rgba[(ny * width + nx) * 4 + 3] < 128) return;
          const o = (ny * width + nx) * 3;
          buf[o] += er * w;
          buf[o + 1] += eg * w;
          buf[o + 2] += eb * w;
        };
        pushErr(x + 1, y, 7 / 16);
        pushErr(x - 1, y + 1, 3 / 16);
        pushErr(x, y + 1, 5 / 16);
        pushErr(x + 1, y + 1, 1 / 16);
      }
    }
  }

  // Optional morphological despeckle: eliminate isolated 1-seat noise dots that hurt stadium readability
  if (opts.despeckle) {
    const src = new Uint8Array(indices);
    const counts = new Uint8Array(16);
    for (let y = Math.max(1, dy0); y < Math.min(height - 1, dy1); y++) {
      for (let x = Math.max(1, dx0); x < Math.min(width - 1, dx1); x++) {
        const i = y * width + x;
        const cur = src[i];
        // Keep if any 4-connected neighbor matches (preserves 1-seat thin eyes/smiles/lines!)
        if (
          src[i - 1] === cur ||
          src[i + 1] === cur ||
          src[i - width] === cur ||
          src[i + width] === cur
        ) {
          continue;
        }
        counts.fill(0);
        let bestC = cur;
        let bestN = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nc = src[(y + dy) * width + (x + dx)];
            const n = ++counts[nc];
            if (n > bestN) {
              bestN = n;
              bestC = nc;
            }
          }
        }
        if (bestN >= 4) indices[i] = bestC;
      }
    }
  }

  const runs: [number, number][] = [];
  let prevIdx = -1;
  let runLen = 0;
  for (let i = 0; i < indices.length; i++) {
    const cur = indices[i];
    if (cur === prevIdx) {
      runLen++;
    } else {
      if (prevIdx >= 0) runs.push([prevIdx, runLen]);
      prevIdx = cur;
      runLen = 1;
    }
  }
  if (prevIdx >= 0) runs.push([prevIdx, runLen]);

  return {
    width,
    height,
    palette: palette.map((p) => p.id),
    runs,
  };
}

/** Split multi-word tifo text into 1 or 2 visually balanced lines (respecting explicit newlines). */
export function splitSeatTextLines(raw: string, preferTwoLines: boolean): string[] {
  const cleaned = raw.trim().replace(/\r\n/g, '\n');
  if (!cleaned) return [];
  if (cleaned.includes('\n')) {
    return cleaned
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2);
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length < 2) return [cleaned];
  if (!preferTwoLines && cleaned.length < 8) return [cleaned];

  // Pick the word boundary that best balances both line widths
  let bestIdx = 1;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const score = Math.max(a.length, b.length) * 10 + Math.abs(a.length - b.length);
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return [words.slice(0, bestIdx).join(' '), words.slice(bestIdx).join(' ')];
}

interface TierBand {
  /** Normalized stand height [vLo, vHi] where 0 = front/bottom, 1 = back/top. */
  vLo: number;
  vHi: number;
  seatCount: number;
}

/**
 * Detect whether a stand span has an interior concrete concourse splitting it into distinct
 * lower & upper tiers (e.g. Sammy Ofer, Bloomfield East). Returns bands sorted top-to-bottom.
 */
export function detectSeatTierBands(
  store: SeatStore,
  seats: readonly number[],
  minY: number,
  ySpan: number,
): TierBand[] {
  if (seats.length < 40 || ySpan < 3) {
    return [{ vLo: 0, vHi: 1, seatCount: seats.length }];
  }
  const BINS = 48;
  const counts = new Int32Array(BINS);
  for (const i of seats) {
    const v = Math.max(0, Math.min(0.999999, (store.position[i * 3 + 1] - minY) / ySpan));
    counts[Math.floor(v * BINS)]++;
  }
  const avg = seats.length / BINS;
  const emptyThresh = Math.max(2, Math.floor(avg * 0.08));

  // Scan the middle 20%..80% of stand height for the widest interior concourse gap
  const scanLo = Math.floor(BINS * 0.2);
  const scanHi = Math.ceil(BINS * 0.8);
  let bestLo = -1;
  let bestHi = -1;
  let curLo = -1;
  for (let b = scanLo; b <= scanHi; b++) {
    const isEmpty = b < scanHi && counts[b] <= emptyThresh;
    if (isEmpty && curLo < 0) {
      curLo = b;
    } else if (!isEmpty && curLo >= 0) {
      if (b - curLo >= 2 && b - curLo > bestHi - bestLo) {
        bestLo = curLo;
        bestHi = b;
      }
      curLo = -1;
    }
  }

  if (bestLo < 0) {
    return [{ vLo: 0, vHi: 1, seatCount: seats.length }];
  }

  let lowerCount = 0;
  let upperCount = 0;
  for (let b = 0; b < bestLo; b++) lowerCount += counts[b];
  for (let b = bestHi; b < BINS; b++) upperCount += counts[b];
  if (lowerCount < seats.length * 0.15 || upperCount < seats.length * 0.15) {
    return [{ vLo: 0, vHi: 1, seatCount: seats.length }];
  }

  // Return top-to-bottom (upper tier first, lower tier second)
  return [
    { vLo: bestHi / BINS, vHi: 1, seatCount: upperCount },
    { vLo: 0, vHi: bestLo / BINS, seatCount: lowerCount },
  ];
}

/** Rasterize Hebrew/English text onto an offscreen bitmap (browser only) for seat-level lettering. */
function rasterizeSeatTextMask(
  text: string,
  cols: number,
  rows: number,
  tiers: readonly TierBand[],
): Uint8Array | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cols;
  cv.height = rows;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, cols, rows);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'round';
  ctx.direction = /[\u0590-\u05FF]/.test(text) ? 'rtl' : 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const isTwoTier = tiers.length >= 2;
  const lines = splitSeatTextLines(text, isTwoTier);
  if (!lines.length) return new Uint8Array(cols * rows);

  // Assign each line a safe vertical [yTop, yBot] canvas band (y=0 is top of stand, y=rows is bottom)
  type BandPx = { top: number; bot: number };
  let lineBands: BandPx[];
  if (isTwoTier) {
    const upperPx: BandPx = { top: (1 - tiers[0].vHi) * rows, bot: (1 - tiers[0].vLo) * rows };
    const lowerPx: BandPx = { top: (1 - tiers[1].vHi) * rows, bot: (1 - tiers[1].vLo) * rows };
    if (lines.length >= 2) {
      lineBands = [upperPx, lowerPx];
    } else {
      // Single word on a two-tier stand: place cleanly centered inside the larger/main tier (never split across concourse!)
      lineBands = [tiers[1].seatCount >= tiers[0].seatCount ? lowerPx : upperPx];
    }
  } else if (lines.length >= 2) {
    lineBands = [
      { top: rows * 0.06, bot: rows * 0.48 },
      { top: rows * 0.52, bot: rows * 0.94 },
    ];
  } else {
    lineBands = [{ top: rows * 0.08, bot: rows * 0.92 }];
  }

  const targetW = cols * 0.86;
  for (let idx = 0; idx < lines.length && idx < lineBands.length; idx++) {
    const line = lines[idx];
    const band = lineBands[idx];
    const bandH = Math.max(10, band.bot - band.top);
    const centerY = (band.top + band.bot) / 2;

    let fontSize = Math.floor(bandH * 0.84);
    ctx.font = `900 ${fontSize}px Heebo, Arial, sans-serif`;
    const measured = ctx.measureText(line).width;
    let scaleX = 1;
    if (measured > targetW) {
      fontSize = Math.max(10, Math.floor((fontSize * targetW) / measured));
      ctx.font = `900 ${fontSize}px Heebo, Arial, sans-serif`;
    } else {
      // Gentle horizontal boost so short words ("1923", "מכבי") fill the stand cleanly without distortion
      scaleX = Math.min(1.45, targetW / Math.max(1, measured));
    }

    // Slightly thicken strokes so narrow Hebrew glyphs (ו, י, ר) stay solid across discrete seats
    ctx.lineWidth = Math.max(1.2, fontSize * 0.06);
    ctx.save();
    ctx.translate(cols / 2, centerY);
    ctx.scale(scaleX, 1);
    ctx.strokeText(line, 0, 0);
    ctx.fillText(line, 0, 0);
    ctx.restore();
  }

  const data = ctx.getImageData(0, 0, cols, rows).data;
  const mask = new Uint8Array(cols * rows);
  for (let i = 0; i < cols * rows; i++) mask[i] = data[i * 4] > 100 ? 1 : 0;
  return mask;
}

/**
 * Compile a ProceduralSeatPatternSpec into a deterministic TifoSeatDesign over SeatStore.
 */
export function buildProceduralSeatDesign(
  store: SeatStore,
  voms: readonly Vomitory[],
  paletteEntries: readonly TifoPaletteEntry[],
  pattern: ProceduralSeatPatternSpec,
): SeatPatternResult {
  const f = standFrame(pattern.stand);
  const sel = resolveWhereSeats(store, voms, pattern.stand, {
    ...(pattern.where ?? {}),
    ...(pattern.rows ? { rows: pattern.rows } : {}),
  });

  if (!sel.seats.length) {
    return { design: null, seatCount: 0, warnings: sel.warnings };
  }

  const palette: Record<string, string> = {};
  for (const p of paletteEntries) palette[p.id] = p.color;

  const leftIsMinS = viewerLeftIsMinS(pattern.stand);
  const sSpan = Math.max(1e-3, sel.s1 - sel.s0);
  const ySpan = Math.max(1e-3, sel.maxY - sel.minY);
  const seats: Record<string, string> = {};

  let rleDecoded: Uint8Array | null = null;
  let textMask: Uint8Array | null = null;
  // Match canvas aspect ratio to the real physical width-to-height ratio of the selected stand span
  // so lettering ("1923", "הפועל") is never stretched or squashed on wide touchline or narrow half-stands.
  const aspect = Math.max(1.2, Math.min(7.0, sSpan / Math.max(4, ySpan)));
  const textH = 64;
  const textW = Math.round(textH * aspect);

  if (pattern.mode === 'rleMosaic') {
    rleDecoded = decodeRleMosaicGrid(pattern.grid);
  } else if (pattern.mode === 'text') {
    const tiers = detectSeatTierBands(store, sel.seats, sel.minY, ySpan);
    textMask = rasterizeSeatTextMask(pattern.text, textW, textH, tiers);
    if (!textMask) {
      sel.warnings.push('Text seat pattern rasterization requires a browser Canvas2D context; falling back to bgColorId');
    }
  }

  // Authentic stadium crowd breathing room: ~8% of seats on organic flag fields (solid/stripes/checkerboard)
  // remain bare supporters without flags (skipped on crisp text & image mosaics) so stands look genuinely alive.
  const naturalGaps = pattern.mode === 'solid' || pattern.mode === 'stripes' || pattern.mode === 'checkerboard';
  for (const i of sel.seats) {
    if (naturalGaps) {
      const h = ((i * 2654435761) >>> 0) % 100;
      if (h < 8) continue;
    }
    const s = latOf(f, store.position, i * 3);
    const y = store.position[i * 3 + 1];
    const uRaw = (s - sel.s0) / sSpan;
    const u = Math.max(0, Math.min(0.999999, leftIsMinS ? uRaw : 1 - uRaw)); // 0 = left, 1 = right as viewed from pitch
    const v = Math.max(0, Math.min(0.999999, (y - sel.minY) / ySpan)); // 0 = front/bottom, 1 = back/top

    let colorId: string;
    switch (pattern.mode) {
      case 'solid':
        colorId = pattern.colorId;
        break;
      case 'stripes': {
        const coord = pattern.orientation === 'vertical' ? u : v;
        const stripeIdx = Math.floor(coord * pattern.stripes);
        colorId = pattern.colorIds[stripeIdx % pattern.colorIds.length];
        break;
      }
      case 'checkerboard': {
        const cx = Math.floor(u * pattern.cols);
        const cy = Math.floor(v * pattern.rowsCount);
        colorId = pattern.colorIds[(cx + cy) & 1];
        break;
      }
      case 'text': {
        if (!textMask) {
          colorId = pattern.bgColorId;
        } else {
          const px = Math.min(textW - 1, Math.floor(u * textW));
          const py = Math.min(textH - 1, Math.floor((1 - v) * textH));
          colorId = textMask[py * textW + px] ? pattern.fgColorId : pattern.bgColorId;
        }
        break;
      }
      case 'rleMosaic': {
        const g = pattern.grid;
        const px = Math.min(g.width - 1, Math.floor(u * g.width));
        const py = Math.min(g.height - 1, Math.floor((1 - v) * g.height));
        const pIdx = rleDecoded![py * g.width + px];
        // Authentic human crowd breathing room: ~6% bare supporters on background flanks,
        // ~2.5% subtle organic gaps inside the artwork so the stand reads as real fans holding paper sheets.
        const h = ((i * 2654435761) >>> 0) % 1000;
        if (h < (pIdx === 0 ? 60 : 25)) continue;
        colorId = g.palette[pIdx] ?? g.palette[0];
        break;
      }
    }
    seats[seatId(store, i)] = colorId;
  }

  return {
    design: { palette, seats },
    seatCount: sel.seats.length,
    warnings: sel.warnings,
  };
}
