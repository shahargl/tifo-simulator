/**
 * The loading screen's percentage. main.ts reports each boot stage as it finishes (`stage(at,
 * next, label)`: done up to `at`%, working toward `next`%). Between reports the number creeps
 * toward `next` and slows as it nears it, so a long stage never looks stuck yet never claims
 * more than has been done. The figure only goes up.
 */
const root = document.getElementById('loading');
const pct = document.getElementById('loading-pct');
const fill = document.getElementById('loading-fill') as HTMLElement | null;
const text = document.getElementById('loading-text');

/**
 * Which club's view the link opens decides the picture behind the progress: Hapoel's Baim Litrof render is
 * the default, the Maccabi tenant (`?tenant=maccabi`, stadium.json `tenants`) shows its own render and a blue
 * bar. A link written before tenants existed names a Maccabi tifo instead (`/s/<stadium>/tifos/<id>`, id
 * naming Maccabi); that still gets the Maccabi look. The page is not booted yet, so this reads the address,
 * not the data.
 */
const LOOKS: { tenant: string; legacyId: RegExp; image: string; accent: string }[] = [
  { tenant: 'maccabi', legacyId: /maccabi/i, image: '/loading-maccabi.jpg', accent: '#3d7ae0' },
];
{
  const base = import.meta.env.BASE_URL;
  const path = location.pathname.startsWith(base) ? '/' + location.pathname.slice(base.length) : location.pathname;
  const tenant = new URLSearchParams(location.search).get('tenant');
  const id = /^\/s\/[\w-]+\/tifos\/([\w-]+)\/?$/.exec(path)?.[1];
  const look = tenant ? LOOKS.find((l) => l.tenant === tenant) : id ? LOOKS.find((l) => l.legacyId.test(id)) : undefined;
  if (look && root) {
    root.style.setProperty('--loading-image', `url('${base === '/' ? '' : base.replace(/\/$/, '')}${look.image}')`);
    root.style.setProperty('--loading-accent', look.accent);
  }
}

let shown = 0;
let floor = 0;
let ceiling = 4;
let timer: ReturnType<typeof setInterval> | undefined;

function paint() {
  const v = Math.floor(shown);
  if (pct) pct.textContent = `${v}%`;
  if (fill) fill.style.transform = `scaleX(${shown / 100})`;
  root?.setAttribute('aria-valuenow', String(v));
}

function tick() {
  // ease toward the stage's end, never reaching it: 1% short until the stage reports done
  const goal = Math.max(floor, ceiling - 1);
  if (shown < floor) shown = floor;
  else if (shown < goal) shown += Math.max(0.05, (goal - shown) * 0.035);
  shown = Math.min(shown, goal);
  paint();
}

export function stage(at: number, next: number, label?: string) {
  floor = Math.max(floor, at);
  ceiling = Math.max(ceiling, next, floor);
  if (label && text) text.textContent = label;
  timer ??= setInterval(tick, 80);
  tick();
}

export function loaded() {
  floor = ceiling = shown = 100;
  paint();
  if (timer) clearInterval(timer);
  root?.classList.add('done');
}

export function failed(message: string) {
  if (timer) clearInterval(timer);
  if (text) text.textContent = `Failed: ${message}`;
  root?.classList.add('failed');
}

stage(0, 12, 'Loading the seat plan…');
