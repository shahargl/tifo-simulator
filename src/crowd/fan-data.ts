/** The native crowd data texture: four RGBA texels per occupied slot. */
import * as THREE from 'three';
import type { OutfitAtlas } from './outfits';
import { HAIR_COLORS, HAT_COLORS, PANTS_COLORS, SKIN_TONES } from './palette';
import type { Fan, Motion, Pose, PropKind } from './types';

const POSES: Pose[] = ['rest', 'armsUp', 'flag', 'card', 'scarf', 'clap', 'fist', 'phone'];
export const MOTIONS: Motion[] = ['still', 'sway', 'jump', 'bounce', 'clap', 'wave', 'pump', 'hold','poleWave','terraceWave','doublePole'];
const PROPS: PropKind[] = ['none', 'flag', 'card', 'scarf'];
export const TEXELS = 4;
export const TEX_W = 4096;

const css = new THREE.Color();
const paletteCache=new Map<string,number>(),skinStops=SKIN_TONES.map(hex=>new THREE.Color(hex));
const flagInkCache = new Map<string, number>();
const byte=(v:number)=>Math.round(THREE.MathUtils.clamp(v,0,1)*255);
const packed=(c:THREE.Color)=>byte(c.r)*65536+byte(c.g)*256+byte(c.b);
/** Preserve the existing linear-channel quantization, without reparsing an
 * identical hair / trouser / flag colour for thousands of seats. */
function pack(color: string, srgb = false): number {
  const cache = srgb ? flagInkCache : paletteCache;
  const found=cache.get(color);if(found!==undefined)return found;
  css.setStyle(color, THREE.SRGBColorSpace);
  // Props use the native (non-detail) batch at every LOD. It decodes packed sRGB in the shader;
  // feeding it already-linear ink would decode the flag twice, crushing burgundy almost to black.
  const value = srgb ? css.getHex(THREE.SRGBColorSpace) : packed(css);
  if(cache.size<1024)cache.set(color,value);
  return value;
}
function skinColor(t:number) {
  const x=THREE.MathUtils.clamp(t,0,1)*(skinStops.length-1),i=Math.min(Math.floor(x),skinStops.length-2);
  return packed(css.setHex(css.lerpColors(skinStops[i],skinStops[i+1],x-i).getHex()));
}
export function hash01(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export const EXTENDED_NECK_SCARVES = [
  'haifa-bars',
  'haifa-ultras',
  'mta-bars',
  'mta-ultras',
  'beitar-bars',
  'beitar-ultras',
  'hapoel-bars',
] as const;

export function createFanData(capacity: number, atlas: OutfitAtlas) {
  const rows = Math.ceil((capacity * TEXELS) / TEX_W);
  const data = new Float32Array(TEX_W * rows * 4);
  const tex = new THREE.DataTexture(data, TEX_W, rows, THREE.RGBAFormat, THREE.FloatType);
  // Three uploads each DataTexture range as ONE row, in RGBA components.
  // Bound the number of GL calls for scattered flags. Several commits (e.g.
  // actor demotion + promotion) can run before the renderer consumes them.
  const spans = new Map<number, { start: number; end: number }>();
  let full = true, pending = false;
  tex.onUpdate = () => {
    full = false;
    spans.clear();
  };
  function reset() {
    full = pending = true;
    spans.clear();
  }
  function flush() {
    if (!pending) return false;
    tex.clearUpdateRanges();
    for (const { start, end } of spans.values()) tex.addUpdateRange(start, end - start);
    tex.needsUpdate = true;
    pending = false;
    return true;
  }

  function write(k: number, f: Fan, onStair: boolean, prev?: Fan) {
    // Unknown/custom ids must not silently acquire a fabricated club crest.
    const tile = atlas.tiles.get(f.outfit) ?? atlas.tiles.get('red-tee') ?? atlas.tiles.values().next().value!;
    const o = k * TEXELS * 4;
    // Skin is a material, not a kit tile. Keep all existing atlas slots and
    // four-texel persona layouts intact (including flags, hats and scarves).
    data[o + 0] = f.outfit==='bare-torso' ? -1 : tile.first + (f.seat % tile.count);
    if (!prev || prev.skin !== f.skin) data[o + 1] = skinColor(f.skin);
    data[o + 2] = pack(HAIR_COLORS[f.hairColor] ?? f.hairColor);
    data[o + 3] = pack(PANTS_COLORS[f.pants] ?? f.pants);
    data[o + 4] = (f.hair === 'bald' ? 0 : f.hair === 'short' ? 1 : 2)
      + (f.bucketHat ? 4 : 0) + (f.looseStance ? 8 : 0);
    data[o + 5] = f.hat ? pack(HAT_COLORS[f.hat] ?? f.hat) : -1;
    const extScarf = f.neckScarf
      ? EXTENDED_NECK_SCARVES.indexOf(f.neckScarf as (typeof EXTENDED_NECK_SCARVES)[number]) + 1
      : 0;
    data[o + 6] = Number(f.beard) + (f.hat==='red' && f.beanie==='uhta' ? 2 : 0)
      + (f.neckScarf==='graffiti' ? 4 : f.neckScarf==='lyric' ? 8 : 0)
      + (f.glossyShirt ? 16 : 0) + (f.flagPrint ? (1+f.flagPrint.panel)*32 : 0)
      + extScarf * 256;
    data[o + 7] = Math.max(0, PROPS.indexOf(f.prop));
    data[o + 8] = Math.max(0, POSES.indexOf(f.pose));
    data[o + 9] = Math.max(0, MOTIONS.indexOf(f.motion));
    if (!prev) data[o + 10] = hash01(f.seat);
    data[o + 11] = f.energy;
    data[o + 12] = f.height / 1.75;
    data[o + 13] = f.build;
    data[o + 14] = onStair ? -1 : f.stance === 'sit' ? 1 : 0;
    data[o + 15] = pack(f.propColor, (f.prop === 'flag' || f.prop === 'card') && f.srgbFlag);

    pending = true;
    if (full) return;
    const row = Math.floor(o / (TEX_W * 4)), end = o + TEXELS * 4;
    const span = spans.get(row);
    if (span) {
      span.start = Math.min(span.start, o);
      span.end = Math.max(span.end, end);
    } else spans.set(row, { start: o, end });
  }

  return { data, tex, write, reset, flush };
}
