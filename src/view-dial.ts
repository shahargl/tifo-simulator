/**
 * The compass and zoom dial in the top right corner. The compass needle points to the north stand
 * (Gate 4–5, +X in the pitch frame) and turns as the view does; clicking it turns back to the view's
 * own direction. − and + zoom the lens (holding repeats); the percentage is its magnification
 * against the view a preset or a link set, and clicking it goes back to that view's framing. The dial owns no camera state: it reads and asks
 * render/scene.ts (stage.dial) once per frame.
 */
import * as THREE from 'three';

type Dial = {
  zoom(): number;
  changed(): boolean;
  zoomBy(f: number): void;
  zoomHome(): void;
  faceHome(): void;
};
type Stands = Partial<Record<'north' | 'east' | 'south' | 'west', { name: { en: string } }>>;

const STEP = 1.25; // one click: a quarter closer
const HOLD_STEP = 1.05;

export function createViewDial(dial: Dial, camera: THREE.Camera, stands: Stands) {
  const root = document.createElement('div');
  root.id = 'view-dial';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Direction and zoom');
  root.hidden = true;

  const compass = document.createElement('button');
  compass.type = 'button';
  compass.className = 'vd-compass';
  // a needle on a dial: red to the north stand, pale to the south, a dot every 45°
  const dots = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return i % 2 ? `<circle cx="${20 + 15.6 * Math.sin(a)}" cy="${20 - 15.6 * Math.cos(a)}" r=".9"/>` : '';
  }).join('');
  compass.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true">
    <circle class="vd-rim" cx="20" cy="20" r="18.4"/>
    <g class="vd-rose">
      <g class="vd-dots">${dots}</g>
      <text x="20" y="9.6">N</text>
      <path class="vd-s" d="M20 33 L23 20 L17 20 Z"/>
      <path class="vd-n" d="M20 12 L23 20 L17 20 Z"/>
      <circle class="vd-hub" cx="20" cy="20" r="1.7"/>
    </g>
  </svg>`;
  const rose = compass.querySelector<SVGGElement>('.vd-rose')!;
  compass.onclick = () => dial.faceHome();

  const zoom = document.createElement('div');
  zoom.className = 'vd-zoom';
  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'vd-label';
  zoomLabel.textContent = 'Zoom';
  const out = button('vd-out', '−', 'Zoom out');
  const level = button('vd-level', '100%', 'Back to 100%');
  const into = button('vd-in', '+', 'Zoom in');
  level.onclick = () => dial.zoomHome();
  hold(out, () => dial.zoomBy(1 / STEP), () => dial.zoomBy(1 / HOLD_STEP));
  hold(into, () => dial.zoomBy(STEP), () => dial.zoomBy(HOLD_STEP));
  zoom.append(zoomLabel, out, level, into);
  root.append(compass, zoom);
  document.body.append(root);

  const fwd = new THREE.Vector3();
  const up = new THREE.Vector3();
  let shownDeg = NaN;
  let shownPct = -1;
  let shownFacing = '';
  return {
    element: root,
    /** once per frame: show or hide, and follow the camera */
    update(visible: boolean) {
      if (root.hidden === visible) root.hidden = !visible;
      if (!visible) return;
      // where the view faces on the ground: the forward direction, or, looking straight down, the
      // top of the screen (both point away from the camera, so their sum never cancels)
      camera.getWorldDirection(fwd);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      const x = fwd.x + up.x, z = fwd.z + up.z; // +X north, +Z east
      const heading = THREE.MathUtils.radToDeg(Math.atan2(z, x)); // 0 facing north, 90 facing east
      const deg = Math.round(-heading * 2) / 2;
      if (deg !== shownDeg) {
        shownDeg = deg;
        rose.setAttribute('transform', `rotate(${deg} 20 20)`);
        const side = (['north', 'east', 'south', 'west'] as const)[((Math.round(heading / 90) % 4) + 4) % 4];
        const facing = stands[side]?.name.en ?? side;
        if (facing !== shownFacing) {
          shownFacing = facing;
          compass.title = `Facing ${facing} · click to turn back`;
          compass.setAttribute('aria-label', `Facing ${facing}. Turn back to the view's direction`);
        }
      }
      const pct = Math.round(dial.zoom() * 100);
      if (pct !== shownPct) {
        shownPct = pct;
        level.textContent = `${pct}%`;
        level.setAttribute('aria-label', `Zoom ${pct}%. Reset to 100%`);
      }
      const changed = dial.changed();
      if (level.classList.contains('changed') !== changed) level.classList.toggle('changed', changed);
    },
  };
}

function button(cls: string, text: string, label: string) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}

/** a step on press, then steady steps while held; the keyboard's Enter/Space gives one step */
function hold(b: HTMLButtonElement, step: () => void, repeat: () => void) {
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    clearInterval(timer);
  };
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    step();
    stop();
    timer = window.setTimeout(() => (timer = window.setInterval(repeat, 110)), 380);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel'] as const) b.addEventListener(ev, stop);
  b.addEventListener('click', (e) => {
    if (e.detail === 0) step(); // keyboard
  });
}
