/**
 * Outfit registry. An outfit is a shirt print (drawn on a 256 x 256 canvas tile that wraps the
 * torso: front centre at x = 128, back centre at the left/right edges, collar at the top) plus its
 * sleeves. `variants` draws several tiles (e.g. different shirt numbers on the back); each fan
 * picks one by its seat.
 *
 * To add a real kit, register an outfit whose `draw` paints an image onto the tile
 * (ctx.drawImage(img, 0, 0, w, h)) — or replace the drawing of an existing id. Ids are what the
 * crowd profiles refer to.
 */
import * as THREE from 'three';

export interface Outfit {
  id: string;
  name: string;
  sleeves: 'short' | 'long' | 'none';
  sleeveColor: string;
  variants?: number;
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number): void;
}

const RED = '#c8102e';
const RED_DARK = '#a50d26';
const WHITE = '#f4f2ee';
const BLACK = '#151517';

function base(ctx: CanvasRenderingContext2D, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  // fabric: faint vertical knit and a little shading toward the sides
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.10)');
  g.addColorStop(0.25, 'rgba(0,0,0,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.04)');
  g.addColorStop(0.75, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.10)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function vCollar(ctx: CanvasRenderingContext2D, w: number, color: string, depth = 26) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 22, 0);
  ctx.lineTo(w / 2, depth);
  ctx.lineTo(w / 2 + 22, 0);
  ctx.stroke();
}

/** Simplified club crest on the wearer's left chest (+x side → right of centre on the tile). */
function crest(ctx: CanvasRenderingContext2D, w: number, fg: string, bg: string) {
  const x = w / 2 + 26;
  const y = 52;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(x, y, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = fg;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x - 5, y + 5);
  ctx.lineTo(x + 5, y - 5);
  ctx.moveTo(x - 4, y - 4);
  ctx.lineTo(x + 1, y + 1);
  ctx.stroke();
}

function backNumber(ctx: CanvasRenderingContext2D, w: number, n: string, color: string) {
  ctx.fillStyle = color;
  ctx.font = 'bold 74px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // the back centre is the tile's left/right edge: draw on both so it wraps
  for (const x of [0, w]) ctx.fillText(n, x, 118);
}

function sideStripes(ctx: CanvasRenderingContext2D, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  for (const x of [w * 0.25, w * 0.75]) ctx.fillRect(x - 4, 0, 8, h);
}

export const OUTFITS: Outfit[] = [
  {
    id: 'hapoel-home',
    name: 'Hapoel home shirt (red)',
    sleeves: 'short',
    sleeveColor: RED,
    variants: 4,
    draw(ctx, w, h, v) {
      base(ctx, w, h, RED);
      sideStripes(ctx, w, h, WHITE);
      vCollar(ctx, w, WHITE);
      crest(ctx, w, RED, WHITE);
      if (v) backNumber(ctx, w, ['', '10', '7', '23'][v], WHITE);
    },
  },
  {
    id: 'hapoel-away',
    name: 'Hapoel away shirt (white)',
    sleeves: 'short',
    sleeveColor: WHITE,
    variants: 2,
    draw(ctx, w, h, v) {
      base(ctx, w, h, WHITE);
      sideStripes(ctx, w, h, RED);
      vCollar(ctx, w, RED);
      crest(ctx, w, WHITE, RED);
      if (v) backNumber(ctx, w, '9', RED);
    },
  },
  {
    id: 'hapoel-black',
    name: 'Hapoel third shirt (black)',
    sleeves: 'short',
    sleeveColor: BLACK,
    draw(ctx, w, h) {
      base(ctx, w, h, BLACK);
      sideStripes(ctx, w, h, RED);
      vCollar(ctx, w, RED);
      crest(ctx, w, BLACK, RED);
    },
  },
  {
    id: 'ultras-tee',
    name: 'Black Ultras Hapoel T-shirt',
    sleeves: 'short',
    sleeveColor: BLACK,
    draw(ctx, w, h) {
      base(ctx, w, h, BLACK);
      ctx.fillStyle = RED;
      ctx.textAlign = 'center';
      ctx.font = 'bold 22px Arial, sans-serif';
      ctx.fillText('ULTRAS', w / 2, 80);
      ctx.fillText('HAPOEL', w / 2, 104);
      ctx.strokeStyle = '#2a2a2e';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(w / 2, -6, 22, 0, Math.PI);
      ctx.stroke();
    },
  },
  {
    id: 'red-tee',
    name: 'Plain red T-shirt',
    sleeves: 'short',
    sleeveColor: RED_DARK,
    draw(ctx, w, h) {
      base(ctx, w, h, RED_DARK);
      ctx.strokeStyle = '#8c0b20';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(w / 2, -6, 22, 0, Math.PI);
      ctx.stroke();
    },
  },
  {
    id: 'red-hoodie',
    name: 'Red hoodie',
    sleeves: 'long',
    sleeveColor: '#b30f29',
    draw(ctx, w, h) {
      base(ctx, w, h, '#b30f29');
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(w / 2 - 34, 150, 68, 46); // pocket
      for (const x of [0, w]) {
        ctx.beginPath();
        ctx.ellipse(x, 18, 46, 30, 0, 0, Math.PI * 2); // hood, on the back
        ctx.fill();
      }
      ctx.strokeStyle = WHITE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w / 2 - 8, 10);
      ctx.lineTo(w / 2 - 10, 60);
      ctx.moveTo(w / 2 + 8, 10);
      ctx.lineTo(w / 2 + 10, 60);
      ctx.stroke();
    },
  },
  {
    id: 'retro-hapoel',
    name: 'Retro Hapoel shirt (red, white sleeves)',
    sleeves: 'long',
    sleeveColor: WHITE,
    draw(ctx, w, h) {
      base(ctx, w, h, RED);
      ctx.fillStyle = WHITE;
      ctx.fillRect(w / 2 - 26, 0, 52, 12);
      crest(ctx, w, RED, WHITE);
    },
  },
  {
    id: 'white-tee',
    name: 'Plain white T-shirt',
    sleeves: 'short',
    sleeveColor: '#e9e6e0',
    draw(ctx, w, h) {
      base(ctx, w, h, '#e9e6e0');
    },
  },
  {
    id: 'black-tee',
    name: 'Plain black T-shirt',
    sleeves: 'short',
    sleeveColor: '#1d1d20',
    draw(ctx, w, h) {
      base(ctx, w, h, '#1d1d20');
    },
  },
  {
    id: 'casual-jacket',
    name: 'Dark casual jacket',
    sleeves: 'long',
    sleeveColor: '#2c3038',
    variants: 2,
    draw(ctx, w, h, v) {
      base(ctx, w, h, v ? '#3b3f47' : '#2c3038');
      ctx.strokeStyle = 'rgba(200,200,200,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();
    },
  },
  // Plain tees in visiting clubs' colours (crowd profiles' `away.clubs`): yellow for Beitar and
  // Maccabi Tel Aviv, green for Maccabi Haifa, blue for Maccabi Tel Aviv and Kiryat Shmona. With the
  // authentic supporter shirts after them they fill the 8 × 4 atlas exactly.
  ...([['yellow-tee', 'yellow', '#f2c318'], ['green-tee', 'green', '#11753f'], ['blue-tee', 'blue', '#1f4c9e']] as const).map(
    ([id, colour, hex]): Outfit => ({ id, name: `Plain ${colour} T-shirt`, sleeves: 'short', sleeveColor: hex, draw: (ctx, w, h) => base(ctx, w, h, hex) }),
  ),
];

const GREEN = '#00753a';
const GREEN_BRIGHT = '#0a8a46';
const YELLOW_MTA = '#f2c318';
const BLUE_MTA = '#13449e';
const NAVY_MTA = '#0d1e46';
const YELLOW_BEITAR = '#f6bf0e';
const CHARCOAL = '#1a1c22';
const HEATHER_GREY = '#7a808a';

function verticalStripes(ctx: CanvasRenderingContext2D, w: number, h: number, colorA: string, colorB: string, count = 8) {
  base(ctx, w, h, colorA);
  const step = w / count;
  ctx.fillStyle = colorB;
  for (let i = 0; i < count; i += 2) {
    ctx.fillRect(i * step, 0, step * 0.5, h);
  }
  // Subtle fabric shading on top so stripes look woven, not flat bars
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.12)');
  g.addColorStop(0.25, 'rgba(0,0,0,0.02)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  g.addColorStop(0.75, 'rgba(0,0,0,0.02)');
  g.addColorStop(1, 'rgba(0,0,0,0.12)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function horizontalHoops(ctx: CanvasRenderingContext2D, w: number, h: number, colorA: string, colorB: string, bands = 6) {
  base(ctx, w, h, colorA);
  const bh = h / bands;
  ctx.fillStyle = colorB;
  for (let i = 1; i < bands; i += 2) ctx.fillRect(0, i * bh, w, bh);
  // Side seam shadow
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.11)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.04)');
  g.addColorStop(1, 'rgba(0,0,0,0.11)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function diagonalSash(ctx: CanvasRenderingContext2D, w: number, h: number, sashColor: string, width = 28) {
  ctx.save();
  ctx.fillStyle = sashColor;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 48, 0);
  ctx.lineTo(w / 2 - 48 + width, 0);
  ctx.lineTo(w / 2 + 58 + width, h);
  ctx.lineTo(w / 2 + 58, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function crewCollar(ctx: CanvasRenderingContext2D, w: number, color: string, width = 6) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(w / 2, -4, 24, 0.1 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();
}

function poloCollar(ctx: CanvasRenderingContext2D, w: number, color: string, placketColor: string) {
  ctx.fillStyle = color;
  ctx.fillRect(w / 2 - 28, 0, 56, 13);
  ctx.fillStyle = placketColor;
  ctx.fillRect(w / 2 - 5, 10, 10, 26);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(w / 2, 20, 2, 0, Math.PI * 2);
  ctx.arc(w / 2, 30, 2, 0, Math.PI * 2);
  ctx.fill();
}

function sponsorBar(ctx: CanvasRenderingContext2D, w: number, y: number, color: string, label?: string) {
  ctx.save();
  ctx.fillStyle = color;
  if (label) {
    ctx.font = 'bold 15px "Arial Narrow", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, y);
  } else {
    ctx.fillRect(w / 2 - 30, y - 5, 60, 10);
  }
  ctx.restore();
}

function shieldCrest(ctx: CanvasRenderingContext2D, w: number, primary: string, secondary: string) {
  const x = w / 2 + 25;
  const y = 52;
  ctx.save();
  ctx.fillStyle = secondary;
  ctx.beginPath();
  ctx.moveTo(x - 10, y - 10);
  ctx.lineTo(x + 10, y - 10);
  ctx.lineTo(x + 10, y + 2);
  ctx.quadraticCurveTo(x, y + 13, x, y + 13);
  ctx.quadraticCurveTo(x - 10, y + 2, x - 10, y + 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = primary;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = primary;
  ctx.fillRect(x - 2.5, y - 7, 5, 15);
  ctx.fillRect(x - 7, y - 2, 14, 4);
  ctx.restore();
}

function hoodieShell(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bodyColor: string,
  bandColor: string | null,
  stringColor: string,
  accentText?: string,
) {
  base(ctx, w, h, bodyColor);
  if (bandColor) {
    ctx.fillStyle = bandColor;
    ctx.fillRect(w / 2 - 58, 72, 116, 26);
    if (accentText) {
      ctx.fillStyle = bodyColor;
      ctx.font = 'bold 14px "Arial Narrow", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(accentText, w / 2, 86);
    }
  }
  // Kangaroo front pocket with subtle top seam highlight
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.moveTo(w / 2 - 36, 152);
  ctx.lineTo(w / 2 + 36, 152);
  ctx.lineTo(w / 2 + 42, 206);
  ctx.lineTo(w / 2 - 42, 206);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Ribbed bottom hem
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.fillRect(0, h - 18, w, 18);
  // Hood resting on the upper back (left/right edges of wrap)
  ctx.fillStyle = 'rgba(0,0,0,0.26)';
  for (const x of [0, w]) {
    ctx.beginPath();
    ctx.ellipse(x, 22, 48, 32, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Drawstrings
  ctx.strokeStyle = stringColor;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(w / 2 - 9, 8);
  ctx.lineTo(w / 2 - 11, 58);
  ctx.moveTo(w / 2 + 9, 8);
  ctx.lineTo(w / 2 + 11, 58);
  ctx.stroke();
}

function shoulderPiping(ctx: CanvasRenderingContext2D, w: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(w / 2 - 62, 0, 26, 10);
  ctx.fillRect(w / 2 + 36, 0, 26, 10);
}

/** Packed after the authentic shirts, so those keep their atlas cells. */
export const CLUB_OUTFITS: Outfit[] = [
  // ── Maccabi Haifa ──────────────────────────────────────────────────────────
  {
    id: 'maccabi-haifa-home',
    name: 'Maccabi Haifa home shirt (green)',
    sleeves: 'short',
    sleeveColor: GREEN,
    variants: 2,
    draw(ctx, w, h, v) {
      base(ctx, w, h, GREEN);
      // Subtle darker tonal pinstripes across front/back
      ctx.fillStyle = 'rgba(0,0,0,0.08)';
      for (let x = 8; x < w; x += 16) ctx.fillRect(x, 0, 3, h);
      sideStripes(ctx, w, h, WHITE);
      shoulderPiping(ctx, w, WHITE);
      vCollar(ctx, w, WHITE);
      shieldCrest(ctx, w, GREEN, WHITE);
      sponsorBar(ctx, w, 102, 'rgba(255,255,255,0.88)', 'HAIFA');
      if (v) backNumber(ctx, w, '10', WHITE);
    },
  },
  {
    id: 'maccabi-haifa-stripes',
    name: 'Maccabi Haifa striped home kit (green & white)',
    sleeves: 'short',
    sleeveColor: GREEN,
    variants: 2,
    draw(ctx, w, h, v) {
      verticalStripes(ctx, w, h, GREEN, WHITE, 8);
      vCollar(ctx, w, WHITE, 24);
      shieldCrest(ctx, w, GREEN, WHITE);
      if (v) backNumber(ctx, w, '7', BLACK);
    },
  },
  {
    id: 'maccabi-haifa-away',
    name: 'Maccabi Haifa away shirt (white & green sash)',
    sleeves: 'short',
    sleeveColor: WHITE,
    draw(ctx, w, h) {
      base(ctx, w, h, WHITE);
      diagonalSash(ctx, w, h, GREEN, 28);
      vCollar(ctx, w, GREEN, 24);
      shieldCrest(ctx, w, WHITE, GREEN);
    },
  },
  {
    id: 'maccabi-haifa-retro',
    name: 'Maccabi Haifa retro hooped kit',
    sleeves: 'short',
    sleeveColor: GREEN_BRIGHT,
    draw(ctx, w, h) {
      horizontalHoops(ctx, w, h, GREEN_BRIGHT, WHITE, 6);
      poloCollar(ctx, w, WHITE, GREEN_BRIGHT);
      shieldCrest(ctx, w, GREEN_BRIGHT, WHITE);
    },
  },
  {
    id: 'maccabi-haifa-hoodie',
    name: 'Green Apes ultras hoodie (black & green)',
    sleeves: 'long',
    sleeveColor: CHARCOAL,
    draw(ctx, w, h) {
      hoodieShell(ctx, w, h, CHARCOAL, GREEN_BRIGHT, WHITE, 'GREEN APES');
    },
  },

  // ── Maccabi Tel Aviv ───────────────────────────────────────────────────────
  {
    id: 'maccabi-ta-home',
    name: 'Maccabi Tel Aviv home shirt (yellow & blue)',
    sleeves: 'short',
    sleeveColor: YELLOW_MTA,
    variants: 3,
    draw(ctx, w, h, v) {
      base(ctx, w, h, YELLOW_MTA);
      sideStripes(ctx, w, h, BLUE_MTA);
      shoulderPiping(ctx, w, BLUE_MTA);
      vCollar(ctx, w, BLUE_MTA, 26);
      shieldCrest(ctx, w, BLUE_MTA, WHITE);
      sponsorBar(ctx, w, 102, BLUE_MTA, 'MACCABI');
      if (v) backNumber(ctx, w, ['', '7', '10'][v], BLUE_MTA);
    },
  },
  {
    id: 'maccabi-ta-stripes',
    name: 'Maccabi Tel Aviv striped kit (yellow & blue)',
    sleeves: 'short',
    sleeveColor: BLUE_MTA,
    variants: 2,
    draw(ctx, w, h, v) {
      verticalStripes(ctx, w, h, YELLOW_MTA, BLUE_MTA, 8);
      crewCollar(ctx, w, BLUE_MTA, 7);
      shieldCrest(ctx, w, BLUE_MTA, YELLOW_MTA);
      if (v) backNumber(ctx, w, '9', WHITE);
    },
  },
  {
    id: 'maccabi-ta-away',
    name: 'Maccabi Tel Aviv away shirt (royal blue)',
    sleeves: 'short',
    sleeveColor: BLUE_MTA,
    draw(ctx, w, h) {
      base(ctx, w, h, BLUE_MTA);
      sideStripes(ctx, w, h, YELLOW_MTA);
      shoulderPiping(ctx, w, YELLOW_MTA);
      vCollar(ctx, w, YELLOW_MTA, 24);
      shieldCrest(ctx, w, YELLOW_MTA, BLUE_MTA);
      sponsorBar(ctx, w, 102, YELLOW_MTA, 'MTA');
    },
  },
  {
    id: 'maccabi-ta-hoodie',
    name: 'Maccabi Fanatics ultras hoodie (navy & yellow)',
    sleeves: 'long',
    sleeveColor: NAVY_MTA,
    draw(ctx, w, h) {
      hoodieShell(ctx, w, h, NAVY_MTA, YELLOW_MTA, YELLOW_MTA, 'GATE 11');
    },
  },

  // ── Beitar Jerusalem ───────────────────────────────────────────────────────
  {
    id: 'beitar-home',
    name: 'Beitar Jerusalem home stripes (yellow & black)',
    sleeves: 'short',
    sleeveColor: BLACK,
    variants: 2,
    draw(ctx, w, h, v) {
      verticalStripes(ctx, w, h, YELLOW_BEITAR, BLACK, 8);
      vCollar(ctx, w, BLACK, 25);
      shieldCrest(ctx, w, BLACK, YELLOW_BEITAR);
      if (v) backNumber(ctx, w, '8', WHITE);
    },
  },
  {
    id: 'beitar-home-classic',
    name: 'Beitar Jerusalem classic yellow kit',
    sleeves: 'short',
    sleeveColor: YELLOW_BEITAR,
    draw(ctx, w, h) {
      base(ctx, w, h, YELLOW_BEITAR);
      sideStripes(ctx, w, h, BLACK);
      shoulderPiping(ctx, w, BLACK);
      vCollar(ctx, w, BLACK, 25);
      shieldCrest(ctx, w, BLACK, YELLOW_BEITAR);
      sponsorBar(ctx, w, 102, BLACK, 'BEITAR');
    },
  },
  {
    id: 'beitar-away-black',
    name: 'Beitar Jerusalem black kit (black & gold)',
    sleeves: 'short',
    sleeveColor: BLACK,
    draw(ctx, w, h) {
      base(ctx, w, h, BLACK);
      sideStripes(ctx, w, h, YELLOW_BEITAR);
      shoulderPiping(ctx, w, YELLOW_BEITAR);
      vCollar(ctx, w, YELLOW_BEITAR, 25);
      shieldCrest(ctx, w, YELLOW_BEITAR, BLACK);
    },
  },
  {
    id: 'beitar-hoodie',
    name: 'Beitar ultras hoodie (black & yellow)',
    sleeves: 'long',
    sleeveColor: BLACK,
    draw(ctx, w, h) {
      hoodieShell(ctx, w, h, BLACK, YELLOW_BEITAR, YELLOW_BEITAR, 'LA FAMILIA');
    },
  },

  // ── Hapoel extra terrace options ───────────────────────────────────────────
  {
    id: 'hapoel-away-sash',
    name: 'Hapoel away shirt (white with red sash)',
    sleeves: 'short',
    sleeveColor: WHITE,
    draw(ctx, w, h) {
      base(ctx, w, h, WHITE);
      diagonalSash(ctx, w, h, RED, 28);
      vCollar(ctx, w, RED, 24);
      crest(ctx, w, WHITE, RED);
    },
  },
  {
    id: 'hapoel-ultras-hoodie',
    name: 'Gate 5 black ultras hoodie',
    sleeves: 'long',
    sleeveColor: BLACK,
    draw(ctx, w, h) {
      hoodieShell(ctx, w, h, BLACK, RED, WHITE, 'ULTRAS');
    },
  },

  // ── Universal terrace streetwear ───────────────────────────────────────────
  {
    id: 'track-jacket-dark',
    name: 'Terrace zip track jacket',
    sleeves: 'long',
    sleeveColor: '#1f2633',
    variants: 2,
    draw(ctx, w, h, v) {
      const body = v ? '#1e2b24' : '#1f2633';
      base(ctx, w, h, body);
      // High zip collar
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(w / 2 - 28, 0, 56, 16);
      // Twin classic track stripes on shoulders
      ctx.fillStyle = 'rgba(240,240,240,0.82)';
      ctx.fillRect(w / 2 - 58, 0, 22, 5);
      ctx.fillRect(w / 2 - 58, 8, 22, 5);
      ctx.fillRect(w / 2 + 36, 0, 22, 5);
      ctx.fillRect(w / 2 + 36, 8, 22, 5);
      // Metallic centre zip + welt side pockets
      ctx.strokeStyle = 'rgba(225,228,235,0.7)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(0, h - 16, w, 16);
    },
  },
  {
    id: 'grey-hoodie',
    name: 'Heather grey terrace hoodie',
    sleeves: 'long',
    sleeveColor: HEATHER_GREY,
    draw(ctx, w, h) {
      hoodieShell(ctx, w, h, HEATHER_GREY, null, '#e8e6e2');
    },
  },
];

export interface OutfitAtlas {
  texture: THREE.Texture;
  /** outfit id → first tile index and number of variant tiles */
  tiles: Map<string, { first: number; count: number }>;
  /** per tile: sleeve rgb (linear) and sleeve length (0 none, 0.55 short, 2 long) */
  sleeves: Float32Array;
  cols: number;
  rows: number;
}

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 10;
export const ATLAS_SLOTS = ATLAS_COLS * ATLAS_ROWS;

/** Same layout for the offline packer and the art-missing browser fallback. */
export function paintOutfitSheet(outfits: Outfit[], detailedPrints: boolean, canvas: HTMLCanvasElement) {
  const T = 256;
  // Only ~1/4 of a wrap is visible across the chest. Give lettered prints
  // twice the horizontal texels without quadrupling the entire atlas.
  const tileWidth = detailedPrints ? 2 * T : T;
  canvas.width = tileWidth * ATLAS_COLS;
  canvas.height = T * ATLAS_ROWS;
  const ctx = canvas.getContext('2d')!;
  const tiles = new Map<string, { first: number; count: number }>();
  const sleeves = new Float32Array(ATLAS_COLS * ATLAS_ROWS * 4);
  const c = new THREE.Color();
  let k = 0;
  for (const o of outfits) {
    const count = o.variants ?? 1;
    if (k + count > ATLAS_COLS * ATLAS_ROWS) throw new Error('outfit atlas is full');
    tiles.set(o.id, { first: k, count });
    for (let v = 0; v < count; v++, k++) {
      ctx.save();
      ctx.translate((k % ATLAS_COLS) * tileWidth, Math.floor(k / ATLAS_COLS) * T);
      ctx.scale(tileWidth / T, 1);
      ctx.imageSmoothingQuality = 'high';
      ctx.beginPath();
      ctx.rect(0, 0, T, T);
      ctx.clip();
      o.draw(ctx, T, T, v);
      ctx.restore();
      c.set(o.sleeveColor); // THREE.Color converts sRGB → linear
      sleeves.set([c.r, c.g, c.b, o.sleeves === 'none' ? 0 : o.sleeves === 'short' ? 0.55 : 2.1], k * 4);
    }
  }
  return { tiles, sleeves, cols: ATLAS_COLS, rows: ATLAS_ROWS };
}

export function configureOutfitTexture(texture: THREE.Texture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  return texture;
}

export function buildOutfitAtlas(outfits: Outfit[] = OUTFITS, detailedPrints = false): OutfitAtlas {
  const canvas = document.createElement('canvas');
  const layout = paintOutfitSheet(outfits, detailedPrints, canvas);
  return { texture:configureOutfitTexture(new THREE.CanvasTexture(canvas)), ...layout };
}
