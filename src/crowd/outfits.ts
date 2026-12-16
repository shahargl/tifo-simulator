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

/** Packed after the authentic shirts, so those keep their atlas cells. */
export const CLUB_OUTFITS: Outfit[] = [
  {
    id: 'maccabi-haifa-home',
    name: 'Maccabi Haifa home shirt (green)',
    sleeves: 'short',
    sleeveColor: GREEN,
    variants: 2,
    draw(ctx, w, h, v) {
      base(ctx, w, h, GREEN);
      vCollar(ctx, w, WHITE);
      crest(ctx, w, GREEN, WHITE);
      if (v) backNumber(ctx, w, '10', WHITE);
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
export const ATLAS_ROWS = 6;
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
