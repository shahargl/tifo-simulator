import type { Outfit } from './outfits';

const ROOT = '/supporter-wear/shirts/';
const fallbackColors: Record<string, string> = {
  'uh-against-the-scum-red': '#cf2437',
  'uh-ten-years-black': '#222828',
  'uh-red-army-star': '#dc3234',
  'club-fc-home-2021-22': '#ad2236',
  'uh-shop-ultras-99-striped': '#c52c40',
  'uh-archive-2008-2009-gray-skull': '#a5a4a4',
  'uh-archive-2009-2010-love-hapoel': '#242b2c',
  'uh-archive-2005-2006-gate-five': '#b9aaa1',
  'uh-shop-fight-for-red-white': '#ba142a',
  'uh-shop-graffiti-red': '#b30c2b',
  'uh-archive-2007-2008-antifa-figure': '#222323',
  'uh-archive-2006-2007-eighty-years': '#c41e30',
  'uh-archive-2006-2007-usishkin': '#d72b38',
  'uh-archive-2006-2007-che-red': '#da3b3d',
  'ga-archive-ga02-green': '#017556',
  'ga-archive-decade-polo': '#2a6748',
  'ga-archive-decade-tee': '#126b35',
  'ga-archive-maccabi-box': '#0fbb92',
  'ga-archive-ultras-haifa-dark': '#19423b',
  'ga-archive-mazor-farm-green': '#016658',
  'ga-archive-jungle-hell-green': '#3c995d',
  'ga-archive-ultras-black': '#222222',
};

interface Shirt { id: string; name: string; sleeveColor: string; texture: string }

function isShirt(row: unknown): row is Shirt {
  if (!row || typeof row !== 'object') return false;
  const s = row as Partial<Shirt>;
  return typeof s.id === 'string' && /^[a-z0-9-]+$/.test(s.id) && typeof s.name === 'string'
    && typeof s.sleeveColor === 'string' && /^#[a-f0-9]{6}$/i.test(s.sleeveColor)
    && typeof s.texture === 'string' && s.texture.startsWith(ROOT)
    && !s.texture.includes('..') && /^[a-z0-9_./-]+\.png$/i.test(s.texture);
}

function outfit(id: string, name: string, color: string, image?: HTMLImageElement): Outfit {
  return {
    id, name, sleeves: 'short', sleeveColor: color,
    draw(ctx, w, h) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      if (image) ctx.drawImage(image, 0, 0, w, h);
    },
  };
}

/** The close-up native body uses the same outfit atlas as the rest of the crowd.
 * The separate gesture actor uses a generic kit and must not mask authored clothing. */
export function isSupporterShirt(id: string) { return Object.hasOwn(fallbackColors, id); }

/** Fetch completed UV wraps, not the source-photo bank. The gallery and the
 * crowd have independent lifecycles. Missing art leaves a shirt of the right colour. */
export async function loadSupporterShirts(): Promise<Outfit[]> {
  let rows: Shirt[] = [];
  try {
    const response = await fetch(ROOT + 'manifest.json');
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const manifest = await response.json();
    if (manifest.version !== 1 || !Array.isArray(manifest.shirts)) throw Error('Invalid shirt manifest');
    rows = manifest.shirts.filter(isShirt);
  } catch (error) {
    console.warn('Supporter shirt catalogue unavailable; using solid fabric.', error);
  }
  return Promise.all(Object.entries(fallbackColors).map(async ([id, fallback]) => {
    const shirt = rows.find(row => row.id === id);
    if (!shirt) return outfit(id, id, fallback);
    const image = new Image();
    image.src = shirt.texture;
    try { await image.decode(); return outfit(id, shirt.name, shirt.sleeveColor, image); }
    catch { console.warn(`Supporter print unavailable: ${id}`); return outfit(id, shirt.name, shirt.sleeveColor); }
  }));
}
