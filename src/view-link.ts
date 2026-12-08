import { withBase, withoutBase } from './base-path';
/** A link describes the simulator, not a local photo, blob URL or rendered image. */
export type Orbit = [number, number, number, number, number, number, number]; // eye xyz, target xyz, vertical FOV
export const STREAMERS='gate-4-5-streamers';
export type ViewLink = {
  stadium: string; cam: string; tifo: string; light: 'day' | 'golden' | 'night';
  mode: string; crowd?: string; pose?: Orbit; time?: number; playing: boolean; clean: boolean; railStudy?: boolean;
  /** Local authoring workspace. Its URL identifies the source, not a published copy of the draft. */
  builder?: boolean;
};

const slug = (s: string | null) => s && /^[a-z0-9][a-z0-9_-]*$/i.test(s) ? s : undefined;
const validTime = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1e9;
function readOrbit(raw: string | null): Orbit | undefined {
  if (!raw) return;
  const fields = raw.split(',');
  if (fields.length !== 7 || fields.some(s => s.trim() === '')) return;
  const p = fields.map(Number) as Orbit;
  if (p.every(n => Number.isFinite(n) && Math.abs(n) <= 1e5) && p[6] >= 1 && p[6] <= 175 &&
      Math.hypot(p[0]-p[3], p[1]-p[4], p[2]-p[5]) > .01) return p;
}

export function readView(url: URL): ViewLink {
  const q = url.searchParams;
  const path = withoutBase(url.pathname);
  const build = /^\/s\/([\w-]+)\/build(?:\/([\w-]+))?\/?$/.exec(path);
  const route = /^\/s\/([\w-]+)\/(views|tifos)\/([\w-]+)\/?$/.exec(path);
  const view = route?.[2] === 'views', tifo = route?.[2] === 'tifos';
  const light = q.get('light'), mode = q.get('mode'), sec = q.get('t'), n = Number(sec);
  const stadium=slug(build?.[1] ?? route?.[1] ?? q.get('stadium')) ?? 'bloomfield';
  const cam=slug(view ? route![3] : q.get('cam')) ?? (build ? build[2]?'video':'pitch' : tifo ? route![3]===STREAMERS?'photo':'video' : 'aerial');
  // Old photo links meant the reconstructed display as well as the lens. New
  // empty-panorama links mark that choice explicitly; a tifo path always wins.
  const display= build ? build[2] ?? null : tifo ? route![3] : cam==='photo' && stadium==='bloomfield' && !q.has('tifo')
    ? STREAMERS : !view || cam==='photo' ? q.get('tifo') : null;
  return {
    stadium, cam, tifo: display==='none' ? '' : slug(display) ?? '',
    light: light === 'golden' || light === 'night' ? light : 'day',
    mode: mode && ['gate', 'tier', 'fans'].includes(mode) ? mode : 'real',
    crowd: slug(q.get('crowd')), pose: readOrbit(q.get('pose')),
    time: sec?.trim() && validTime(n) ? n : undefined,
    playing: !build && q.get('play') === '1', clean: !build && q.get('ui') === '0',
    ...(build ? {builder:true} : {}),
    ...(q.get('railStudy') === '1' ? {railStudy:true} : {}),
  };
}

export function viewURL(origin: string, v: ViewLink): URL {
  const route = v.builder ? `build${v.tifo ? `/${encodeURIComponent(v.tifo)}` : ''}` :
    `${v.tifo ? 'tifos' : 'views'}/${encodeURIComponent(v.tifo || v.cam)}`;
  const url = new URL(withBase(`/s/${encodeURIComponent(v.stadium)}/${route}`), origin);
  const q = url.searchParams;
  if (v.builder ? v.cam !== (v.tifo?'video':'pitch') : v.tifo && v.cam !== (v.tifo===STREAMERS?'photo':'video')) q.set('cam', v.cam);
  if (!v.tifo && v.cam === 'photo') q.set('tifo','none');
  if (v.light !== 'day') q.set('light', v.light);
  if (v.mode !== 'real') q.set('mode', v.mode);
  if (v.crowd) q.set('crowd', v.crowd);
  if (v.pose) q.set('pose', v.pose.map(n => Number(n.toFixed(5))).join(','));
  if (v.time !== undefined && validTime(v.time)) q.set('t', String(Number(v.time.toFixed(4))));
  // the photo's playback, or a tifo's show (src/tifo/render.ts player) running from the start
  if (!v.builder && v.playing && (v.cam === 'photo' || v.tifo)) q.set('play', '1');
  if (!v.builder && v.clean) q.set('ui', '0');
  if (v.railStudy) q.set('railStudy','1');
  return url;
}
