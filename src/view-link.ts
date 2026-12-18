import { withBase, withoutBase } from './base-path';
/** A link describes the simulator, not a local photo, blob URL or rendered image. */
export type Orbit = [number, number, number, number, number, number, number]; // eye xyz, target xyz, vertical FOV
export const STREAMERS='gate-4-5-streamers';
export type ViewLink = {
  stadium: string; cam: string; tifo: string; light: 'day' | 'golden' | 'night';
  /** the club's view (stadium.json `tenants`); absent = the stadium's default tenant or, for a tifo link, the tifo's own */
  tenant?: string;
  mode: string; crowd?: string; pose?: Orbit; time?: number; playing: boolean; clean: boolean; railStudy?: boolean;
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

const SIM_QUERY_KEYS = ['stadium', 'cam', 'tifo', 'crowd', 'light', 'mode', 'pose', 'play', 't', 'tenant'];

/** True for the desktop Tifo Studio composer route (/studio). */
export function isStudioRoute(url: URL): boolean {
  const path = withoutBase(url.pathname).replace(/\/+$/, '') || '/';
  return path === '/studio' || path.startsWith('/studio/');
}

/** True for the Museum landing page (/). Legacy simulator query links (/?cam=..., /?tifo=...) and all /s/... routes open the 3D viewer directly. */
export function isMuseumRoute(url: URL): boolean {
  const path = withoutBase(url.pathname).replace(/\/+$/, '') || '/';
  if (path !== '/' && path !== '/index.html' && path !== '/museum') return false;
  return !SIM_QUERY_KEYS.some((k) => url.searchParams.has(k));
}

export function readView(url: URL): ViewLink {
  const q = url.searchParams;
  const route = /^\/s\/([\w-]+)\/(views|tifos)\/([\w-]+)\/?$/.exec(withoutBase(url.pathname));
  const view = route?.[2] === 'views', tifo = route?.[2] === 'tifos';
  const light = q.get('light'), mode = q.get('mode'), sec = q.get('t'), n = Number(sec);
  const stadium=slug(route?.[1] ?? q.get('stadium')) ?? 'bloomfield';
  const cam=slug(view ? route![3] : q.get('cam')) ?? (tifo ? route![3]===STREAMERS?'photo':'video' : 'aerial');
  // Old photo links meant the reconstructed display as well as the lens. New
  // empty-panorama links mark that choice explicitly; a tifo path always wins.
  let display= tifo ? route![3] : cam==='photo' && stadium==='bloomfield' && !q.has('tifo')
    ? STREAMERS : !view || cam==='photo' ? q.get('tifo') : null;
  // Preserve links shared before the two Teddy snapshots became one replay.
  let time = sec?.trim() && validTime(n) ? n : undefined;
  const teddy = '2026-27-teddy-hapoel-away';
  if (stadium==='teddy' && (display===`${teddy}__hats` || display===`${teddy}__flags`)) {
    if (display.endsWith('__flags')) time ??= 4.4;
    display = teddy;
  }
  return {
    stadium, cam, tifo: display==='none' ? '' : slug(display) ?? '',
    light: light === 'golden' || light === 'night' ? light : 'day',
    mode: mode && ['gate', 'tier', 'fans'].includes(mode) ? mode : 'real',
    ...(slug(q.get('tenant')) ? {tenant: slug(q.get('tenant'))} : {}),
    crowd: slug(q.get('crowd')), pose: readOrbit(q.get('pose')),
    time,
    playing: q.get('play') === '1', clean: q.get('ui') === '0',
    ...(q.get('railStudy') === '1' ? {railStudy:true} : {}),
  };
}

export function viewURL(origin: string, v: ViewLink): URL {
  const url = new URL(withBase(`/s/${encodeURIComponent(v.stadium)}/${v.tifo ? 'tifos' : 'views'}/${encodeURIComponent(v.tifo || v.cam)}`), origin);
  const q = url.searchParams;
  if (v.tifo && v.cam !== (v.tifo===STREAMERS?'photo':'video')) q.set('cam', v.cam);
  if (!v.tifo && v.cam === 'photo') q.set('tifo','none');
  if (v.tenant) q.set('tenant', v.tenant);
  if (v.light !== 'day') q.set('light', v.light);
  if (v.mode !== 'real') q.set('mode', v.mode);
  if (v.crowd) q.set('crowd', v.crowd);
  if (v.pose) q.set('pose', v.pose.map(n => Number(n.toFixed(5))).join(','));
  if (v.time !== undefined && validTime(v.time)) q.set('t', String(Number(v.time.toFixed(4))));
  // the photo's playback, or a tifo's show (src/tifo/render.ts player) running from the start
  if (v.playing && (v.cam === 'photo' || v.tifo)) q.set('play', '1');
  if (v.clean) q.set('ui', '0');
  if (v.railStudy) q.set('railStudy','1');
  return url;
}
