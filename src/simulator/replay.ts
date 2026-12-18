import * as THREE from 'three';
import type { StadiumSpec } from '../spec/types';
import type { LoadedTifo, TifoPlayer } from '../tifo/render';
import type { TifoChapter, TifoPose } from '../tifo/types';
import type { CameraPreset, Venue } from '../venues';
import type { ViewLink } from '../view-link';

/** Running or finished shows replay from the start. Paused links keep the exact chapter. */
export function replayLink(player: Pick<TifoPlayer, 'show' | 'time' | 'playing'>) {
  const t = player.time();
  const playing = player.playing() || t >= player.show.end;
  return { playing, time: !playing && t !== player.show.rest ? Math.round(t * 10) / 10 : undefined };
}

export function chapterAt(parts: TifoChapter[], time: number) {
  for (let k = parts.length - 1; k >= 0; k--) if (time >= parts[k].t - 1e-3) return k;
  return -1;
}

export function exposureAt(cues: [number, number][], time: number) {
  for (let i = 1; i < cues.length; i++) {
    const [end, value] = cues[i];
    if (time < end) {
      const [start, previous] = cues[i-1];
      return THREE.MathUtils.lerp(previous, value, THREE.MathUtils.smoothstep(time, start, end));
    }
  }
  return cues[cues.length-1][1];
}

interface ReplayOptions {
  canvas: HTMLCanvasElement;
  pick: THREE.InstancedMesh;
  terraces: THREE.Group;
  venue: Venue;
  spec: StadiumSpec;
  initial: ViewLink;
  clean(): boolean;
  canDissolve(): boolean;
  watchingVideo(): boolean;
  flyTo(preset: CameraPreset, instant?: boolean): void;
  queueLink(): void;
  setExposure(base: number, night?: number): void;
}

/** UI and camera tracks follow the player's source time, not the animation clock. */
export function createReplay(options: ReplayOptions) {
  const { canvas, pick, terraces, venue, spec, initial, flyTo, queueLink, setExposure } = options;
  const info = document.getElementById('tifo-info')!;
  const showBar = document.createElement('div');
  showBar.id = 'show-bar';
  showBar.hidden = true;
  document.body.append(showBar);
  const dissolve = document.createElement('canvas');
  dissolve.id = 'dissolve';
  dissolve.hidden = true;
  canvas.after(dissolve);
  let dissolveFrom = 0, dissolveMs = 0;
  let videoCam: CameraPreset | null = null;
  let tick: (() => void) | undefined;
  let current: TifoPlayer | undefined, autoPlay: TifoPlayer | undefined;
  let restored = false;

  function clear() {
    if (current) current.onChange = undefined;
    current = autoPlay = tick = undefined;
    videoCam = null;
    dissolve.hidden = showBar.hidden = true;
    info.replaceChildren();
    showBar.replaceChildren();
    setExposure(1);
  }

  function startDissolve(seconds: number) {
    if (!(seconds > 0) || !options.canDissolve()) return;
    // Fade the last frame of the previous chapter over the new one.
    dissolve.width = canvas.width;
    dissolve.height = canvas.height;
    dissolve.getContext('2d')!.drawImage(canvas, 0, 0);
    dissolveFrom = performance.now();
    dissolveMs = seconds * 1000;
    dissolve.style.opacity = '1';
    dissolve.hidden = false;
  }

  function poseCam(sol: NonNullable<TifoPose['solution']>): CameraPreset {
    const pos = sol.position as CameraPreset['pos'];
    // Pivot on the actual stand so bounds don't push a low pitch-side pose out of the bowl.
    const ray = new THREE.Raycaster(new THREE.Vector3(...pos), new THREE.Vector3().fromArray(sol.forward).normalize());
    const hit = venue.videoDistance ? venue.videoDistance(ray, pick, terraces) : ray.intersectObject(pick, false)[0]?.distance;
    const reach = hit && hit > 5 ? hit : 100;
    const target = pos.map((v, k) => v + sol.forward[k] * reach) as CameraPreset['target'];
    return { id: 'video', label: 'Video camera', pos, target, fov: sol.vfovDeg };
  }

  function attach(t: LoadedTifo, player?: TifoPlayer) {
    current = player;
    if (player && !restored) {
      if (initial.time !== undefined) player.seek(initial.time);
      if (initial.playing) autoPlay = player;
      restored = true;
    }
    const parts = player?.show.chapters ?? [];
    const partCams = t.chapterPoses.map(p => p?.solution ? poseCam(p.solution) : null);
    let shown = chapterAt(parts, player?.time() ?? 0);
    videoCam = partCams[shown] ?? (t.pose?.solution ? poseCam(t.pose.solution) : null);
    const m = t.spec.match;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const summaryText = t.spec.summary?.trim();
    info.innerHTML = `<div class="tifo-title">${esc(t.spec.title.he ?? '')} <span>${esc(t.spec.title.en)}</span></div>
      <div class="row"><span>By</span><b>${esc(t.spec.by ?? '—')}</b></div>
      ${m ? `<div class="row"><span>Match</span><b>${esc(`${m.home} – ${m.away} ${m.score ?? ''}`.trim())}</b></div>` : ''}
      <div class="row"><span>Stand</span><b>${esc(t.spec.stands.map(s => spec.stands[s].name.en).join(', '))}</b></div>
      ${summaryText ? `<p class="tifo-summary" dir="auto">${esc(summaryText.split(/\n\s*\n/)[0])}</p>` : ''}
      ${videoCam ? '<button id="tifo-cam">View from the video camera</button>' : ''}`;
    document.getElementById('tifo-cam')?.addEventListener('click', () => videoCam && flyTo(videoCam));
    if (!player) return;
    showBar.innerHTML = `<div class="show-name"><b dir="rtl">${t.spec.title.he ?? ''}</b><span>${t.spec.title.en}</span></div>
      ${parts.length ? `<div class="show-parts" role="group" aria-label="Parts">${parts.map((c, k) =>
        `<button class="show-part" type="button" data-part="${k}" title="${k + 1}. ${c.title.en} (from ${c.t.toFixed(0)} s)"><i>${k + 1}</i><b dir="rtl">${c.title.he ?? c.title.en}</b></button>`).join('')}</div>` : ''}
      <button id="tifo-play" class="tifo-play" type="button"></button>
      <button id="tifo-reset" class="tifo-reset" type="button" title="Back to the start" aria-label="Back to the start">↺</button>`;
    showBar.hidden = options.clean();
    const play = document.getElementById('tifo-play')!;
    const reset = document.getElementById('tifo-reset')!;
    const label = () => {
      const state = player.playing() ? 'playing' : player.time() >= player.show.end ? 'ended' : 'ready';
      play.dataset.state = state; // src/mobile.ts reads it
      play.textContent = state === 'playing' ? '❚❚ Pause' : state === 'ended' ? '↻ Play again' : '▶ Play';
      play.classList.toggle('on', state === 'playing');
      reset.hidden = player.time() === player.show.rest;
    };
    player.onChange = () => { label(); queueLink(); };
    play.onclick = () => (player.playing() ? player.pause() : player.play());
    reset.onclick = () => player.reset();
    label();
    const buttons = [...showBar.querySelectorAll<HTMLButtonElement>('.show-part')];
    buttons.forEach((b, k) => (b.onclick = () => { player.seek(parts[k].t); player.play(); }));
    const select = () => buttons.forEach((b, j) => {
      b.classList.toggle('on', j === shown);
      b.setAttribute('aria-pressed', String(j === shown));
    });
    select();
    const cues = t.spec.render?.night?.exposureCues;
    const fallback = Math.max(0, ...parts.map(c => c.dissolveS ?? 0));
    tick = () => {
      const time = player.time();
      if (cues?.length) setExposure(t.spec.render?.exposure ?? 1, exposureAt(cues, time));
      const k = chapterAt(parts, time);
      if (shown === k) return;
      startDissolve(parts[k]?.dissolveS ?? fallback);
      if (partCams[k]) {
        videoCam = partCams[k];
        if (options.watchingVideo()) flyTo(videoCam, true);
      }
      shown = k;
      select();
    };
  }

  return {
    clear, attach,
    get videoCam() { return videoCam; },
    message(text: string) { info.textContent = text; },
    reveal() { showBar.hidden = !current; },
    ready() {
      const p = autoPlay;
      autoPlay = undefined;
      if (p) setTimeout(() => { if (current === p && !p.playing()) p.play(); }, 1500);
    },
    update() {
      tick?.();
      if (dissolve.hidden) return;
      const k = 1 - (performance.now() - dissolveFrom) / dissolveMs;
      if (k <= 0) dissolve.hidden = true;
      else dissolve.style.opacity = k.toFixed(3);
    },
  };
}
