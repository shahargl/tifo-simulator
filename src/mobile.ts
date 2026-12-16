/**
 * Phones held sideways (styles in mobile.css) swap the desktop panel for a small dock along the
 * bottom edge: Tifo, View and Light, each opening a row of choices, plus Share. The dock owns no
 * state. Each choice is the desktop panel's own button (main.ts builds those and marks the active
 * one .on), so it clicks that button and mirrors its state. Full screen locks landscape where the
 * browser allows it (Android; iPhones get the same from "Add to Home Screen",
 * public/manifest.webmanifest).
 */
import { readView } from './view-link';

type Pick = { el: HTMLButtonElement; label: string; sub?: string; on: boolean };
type Group = { id: string; label: string; picks: () => Pick[]; empty: string };

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLButtonElement>(sel)];
const PHONE_VIEWS = ['aerial', 'tv', 'north', 'gate45-base', 'south', 'east', 'pitch'];

/** "אולטראס הפועל ובניו · Ultras Hapoel and sons" → the English as the label, the Hebrew beneath */
function titled(el: HTMLButtonElement): Pick {
  const [a, b] = (el.textContent ?? '').split(' · ');
  return { el, label: b ?? a, sub: b ? a : undefined, on: el.classList.contains('on') };
}
const plain = (el: HTMLButtonElement): Pick => ({ el, label: el.textContent ?? '', on: el.classList.contains('on') });

const groups: Group[] = [
  {
    id: 'tifo',
    label: 'Tifo',
    empty: 'None',
    picks: () => $$('#tifos button').map(titled),
  },
  {
    id: 'view',
    label: 'View',
    empty: 'Free look',
    picks: () => {
      const video = $<HTMLButtonElement>('#tifo-cam');
      const library = $<HTMLButtonElement>('#open-assets');
      const cams = PHONE_VIEWS.map((id) => $<HTMLButtonElement>(`#cams button[data-cam="${id}"]`)).filter((b) => !!b);
      const anyOn = $$('#cams button').some((b) => b.classList.contains('on'));
      // the video camera isn't a #cams preset; the address says when it's the active camera
      const onVideo = !anyOn && readView(new URL(location.href)).cam === 'video';
      const museum = $<HTMLAnchorElement>('#back-museum');
      const openMuseum = museum
        ? [{ el: Object.assign(document.createElement('button'), { onclick: () => location.assign(museum.href) }), label: '← Tifo Museum', on: false }]
        : [];
      return [...(video ? [{ el: video, label: 'Video camera', on: onVideo }] : []), ...cams.map(plain),
        ...(library&&!library.hidden ? [{el:library,label:'Asset library',on:false}] : []),
        ...openMuseum];
    },
  },
  { id: 'light', label: 'Display', empty: '', picks: () => [
    ...$$('#light button').map(plain),
    ...$$('#quality button').map(el => ({...plain(el), sub: 'Graphics · reloads'})),
  ] },
];

const dock = document.createElement('nav');
dock.id = 'dock';
dock.setAttribute('aria-label', 'Stadium controls');
dock.hidden = true;
const sheet = document.createElement('div');
sheet.id = 'dock-sheet';
sheet.hidden = true;
const title = document.createElement('div');
title.id = 'dock-title';
title.hidden = true;
document.body.append(title, sheet, dock);

let open = '';
const tabs = new Map<string, HTMLButtonElement>();
for (const g of groups) {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('aria-expanded', 'false');
  b.setAttribute('aria-controls', 'dock-sheet');
  b.innerHTML = `<small>${g.label}</small><b></b>`;
  b.onclick = () => setOpen(open === g.id ? '' : g.id);
  tabs.set(g.id, b);
  dock.append(b);
}
const share = document.createElement('button');
share.type = 'button';
share.className = 'dock-share';
share.innerHTML = '<small>Share</small><b>Link</b>';
share.onclick = async () => {
  setOpen('');
  const url = location.href; // main.ts keeps the address on the current view
  try {
    if (navigator.share) await navigator.share({ title: document.title, url });
    else {
      await navigator.clipboard.writeText(url);
      flash('Copied');
    }
  } catch {
    /* the share sheet was dismissed */
  }
};
dock.append(share);
function flash(text: string) {
  const b = share.querySelector('b')!;
  b.textContent = text;
  setTimeout(() => (b.textContent = 'Link'), 1600);
}

function setOpen(id: string) {
  open = id;
  for (const [gid, b] of tabs) b.setAttribute('aria-expanded', String(gid === id));
  render();
}

function render() {
  const panel = $<HTMLElement>('#panel');
  // the panel stays hidden until the stadium is ready, and a clean view link (ui=0) removes it
  const ready = !!panel && !panel.hidden;
  dock.hidden = !ready;
  sheet.hidden = !ready || !open;
  for (const g of groups) tabs.get(g.id)!.querySelector('b')!.textContent = g.picks().find((p) => p.on)?.label ?? g.empty;
  const tifo = groups[0].picks().find((p) => p.on && p.el.dataset.tifo);
  title.hidden = !ready || !tifo;
  title.replaceChildren();
  if (tifo) {
    const b = document.createElement('b');
    b.textContent = tifo.sub ?? tifo.label;
    if (tifo.sub) b.dir = 'rtl';
    title.append(b);
    if (tifo.sub) {
      const s = document.createElement('span');
      s.textContent = tifo.label;
      title.append(s);
    }
    // a tifo that plays: main.ts's Play beside the name, its state mirrored
    const play = $<HTMLButtonElement>('#tifo-play');
    if (play) {
      const state = play.dataset.state ?? 'ready';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `dock-play ${state}`;
      b.textContent = state === 'playing' ? '❚❚' : state === 'ended' ? '↻' : '▶';
      b.setAttribute('aria-label', state === 'playing' ? 'Pause the show' : state === 'ended' ? 'Play the show again' : 'Play the show');
      b.onclick = () => play.click();
      title.prepend(b);
    }
  }
  const g = groups.find((x) => x.id === open);
  sheet.replaceChildren();
  if (!g) return;
  sheet.setAttribute('aria-label', g.label);
  for (const p of g.picks()) {
    const b = document.createElement('button');
    b.type = 'button';
    if (p.on) b.className = 'on';
    const l = document.createElement('b');
    l.textContent = p.label;
    b.append(l);
    if (p.sub) {
      const s = document.createElement('span');
      s.dir = 'rtl';
      s.textContent = p.sub;
      b.append(s);
    }
    b.onclick = () => {
      p.el.click();
      setOpen('');
    };
    sheet.append(b);
  }
}

// main.ts builds buttons, moves .on and rewrites the address as things load and change: mirror
// it, once per frame
let queued = false;
const later = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    render();
  });
};
const replaceState = history.replaceState.bind(history);
history.replaceState = (...a: Parameters<History['replaceState']>) => {
  replaceState(...a);
  later();
};
new MutationObserver((records) => {
  if (!records.every((r) => dock.contains(r.target) || sheet.contains(r.target) || title.contains(r.target))) later();
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
// a touch on the stadium closes an open row
document.getElementById('view')?.addEventListener('pointerdown', () => open && setOpen(''));
render();

const full = document.getElementById('fullscreen') as HTMLButtonElement;
const doc = document as Document & { webkitFullscreenEnabled?: boolean };
full.hidden = !(document.fullscreenEnabled || doc.webkitFullscreenEnabled);
full.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.('landscape').catch(() => {});
  } catch {
    /* the browser refused: stay as we are */
  }
});
document.addEventListener('fullscreenchange', () => {
  full.textContent = document.fullscreenElement ? '⤡' : '⤢';
  full.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen');
});

// tablets keep the desktop panel: give it touch wording
if (matchMedia('(pointer: coarse)').matches) {
  const foot = document.querySelector('#panel footer');
  if (foot) foot.textContent = 'Tap a seat to inspect it. Drag to look around or orbit, pinch to zoom, two fingers to pan.';
}
