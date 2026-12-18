import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraBounds } from './camera-bounds';

/** How the orbit camera may move: see setNavMode in createNavigation. */
export type NavMode = 'interior' | 'free';

export function createNavigation(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement) {
  const controls = new OrbitControls(camera, canvas);
  // Calm, bounded navigation: a trackpad fires dozens of wheel events per swipe, so keep the
  // per-event zoom small, damp hard, and never let the orbit point leave the stadium.
  controls.enableDamping = true;
  controls.dampingFactor = 0.14;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.45;
  controls.panSpeed = 0.6;
  controls.screenSpacePanning = false; // pan slides along the ground instead of flying up/down
  controls.maxPolarAngle = Math.PI * 0.6; // may look up at a stand from pitch level; camera-bounds keeps it off the ground
  // Zoom limits are kept on the remembered view (clampView), not by the controls: the bounds may
  // push the shown camera farther out than the view the user zoomed to.
  const MIN_DIST = 3;
  const MAX_DIST = 420;
  controls.minDistance = 0.5;
  controls.maxDistance = Infinity;
  controls.target.set(0, 4, 0);

  // Hard bounds, applied every frame after controls.update().
  const BOUND = { x: 100, z: 100, yMin: 0, yMax: 40, camYMin: 1.2 };
  const off = new THREE.Vector3();
  // The view the user asked for (orbit distance and tilt), kept apart from what the bounds allow:
  // when the structure pushes the camera up, zooming back in returns it to exactly where it was.
  const nav = { radius: 0, phi: 0, valid: false, shown: new THREE.Spherical(), mode: 'free' as NavMode };
  const navSph = new THREE.Spherical();

  /**
   * Spectator navigation ('interior': the stand, TV and pitch views). A spectator stands in one
   * place and looks around, so that is all this does: the camera's position never moves. Drag turns
   * the head (the scene follows the pointer, as in a street-level panorama), the wheel, a pinch or
   * +/− zoom the lens, the arrows look around. Nothing can carry the camera out of the stadium or
   * into a wall, because nothing moves it. To stand somewhere else, pick another view.
   */
  const look = {
    valid: false,
    pos: new THREE.Vector3(),
    yaw: 0, // turning left increases it
    pitch: 0,
    tan: 0.5, // tan(fov / 2), what the input asks for…
    yawS: 0, // …and what is shown, eased toward it
    pitchS: 0,
    tanS: 0.5,
  };
  const LOOK_DIST = 20; // the orbit target sits this far ahead of the eye (camera.near follows it)
  const PITCH_MIN = THREE.MathUtils.degToRad(-80);
  const PITCH_MAX = THREE.MathUtils.degToRad(60);
  // The tightest lens is set in screen pixels, not degrees: 18° across a 1080-px-tall view, and
  // tighter in proportion on a shorter one. At a fixed 18°, a phone (~390 px tall) showed a fan at a
  // third of the size a desktop could, too small for shirt prints. The crowd picks its detailed
  // bodies by on-screen size (crowd/layer.ts), so a closer lens brings the detail back.
  const tanMin = () => Math.tan(THREE.MathUtils.degToRad(18) / 2) * Math.min(1, Math.max(1, canvas.clientHeight) / 1080);
  const TAN_MAX = Math.tan(THREE.MathUtils.degToRad(90) / 2);
  const lookDir = (yaw: number, pitch: number, out: THREE.Vector3) =>
    out.set(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
  let flying = false; // a preset flight is under way (clampView(reset = true)): input waits for it

  // The compass and zoom dial (src/view-dial.ts). 100% and "straight ahead" are the view as a
  // preset or a link left it, taken when navigation starts from it; the dial zooms and turns from
  // there. Its zoom is the lens in every view, so 200% shows things twice as large: in an orbit
  // view, moving the camera toward the orbit point (a spot in the air over the pitch) made
  // "9000%" that looked no closer. Its turns there are eased goals, dropped as soon as the user
  // grabs the view.
  const home = { tan: 0.5, yaw: 0, pitch: 0, radius: 1, theta: 0, phi: 0 };
  const orbitLens = { tan: 0.5, tanS: 0.5 }; // orbit views: tan(fov / 2) asked by the dial, and shown
  const ORBIT_TAN_MIN = Math.tan(THREE.MathUtils.degToRad(4) / 2); // a long lens: 10× from Aerial's 42°
  let goal: { radius?: number; theta?: number; phi?: number } | null = null;
  controls.addEventListener('start', () => (goal = null));
  const wrapPi = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

  /** Forget the remembered view (after a preset flight or a pinned pose). */
  const resetNav = () => {
    nav.valid = false;
    look.valid = false;
  };
  const setNavMode = (m: NavMode) => {
    nav.mode = m;
    resetNav();
    controls.enabled = m === 'free';
  };
  const spectating = () => nav.mode === 'interior' && look.valid && !flying;

  // spectator input
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch0 = 0;
  const radPerPx = () => (2 * Math.atan(look.tanS)) / Math.max(1, canvas.clientHeight);
  canvas.addEventListener('pointerdown', (e) => {
    if (!spectating()) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    if (pointers.size === 2) {
      const [p, q] = [...pointers.values()];
      pinch0 = Math.hypot(p.x - q.x, p.y - q.y);
    }
    controls.dispatchEvent({ type: 'start' } as never); // as OrbitControls does: cancels a flight, hides overlays
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev || !spectating()) return;
    const k = radPerPx();
    if (pointers.size === 1) {
      look.yaw += (e.clientX - prev.x) * k;
      look.pitch = THREE.MathUtils.clamp(look.pitch + (e.clientY - prev.y) * k, PITCH_MIN, PITCH_MAX);
    }
    prev.x = e.clientX;
    prev.y = e.clientY;
    if (pointers.size === 2) {
      const [p, q] = [...pointers.values()];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (pinch0 > 0 && d > 0) look.tan = THREE.MathUtils.clamp(look.tan * (pinch0 / d), tanMin(), TAN_MAX);
      pinch0 = d;
    }
  });
  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    pinch0 = 0;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', (e) => nav.mode === 'interior' && e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (nav.mode !== 'interior') return;
      e.preventDefault();
      if (!spectating()) return;
      const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      // a mouse notch (~100 px) is ~7% of lens: ~25 notches from widest to tightest. A trackpad
      // pinch arrives as small ctrlKey wheel steps.
      look.tan = THREE.MathUtils.clamp(look.tan * Math.exp(px * (e.ctrlKey ? 0.004 : 0.0006)), tanMin(), TAN_MAX);
      controls.dispatchEvent({ type: 'start' } as never);
    },
    { passive: false },
  );

  const lastPos = new THREE.Vector3();
  const lv = new THREE.Vector3();
  let wasPushed = false;
  function clampView(reset = false, dt = 1 / 60) {
    flying = reset;
    const t = controls.target;
    if (nav.mode === 'interior' && !reset) {
      if (!look.valid) {
        // start from what is on screen
        look.pos.copy(camera.position);
        lv.copy(t).sub(camera.position).normalize();
        look.yaw = look.yawS = Math.atan2(lv.x, lv.z);
        look.pitch = look.pitchS = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(lv.y, -1, 1)), PITCH_MIN, PITCH_MAX);
        look.tan = look.tanS = THREE.MathUtils.clamp(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2), tanMin(), TAN_MAX);
        look.valid = true;
        home.tan = look.tan;
        home.yaw = look.yaw;
        home.pitch = look.pitch;
      }
      // ease what is shown toward what was asked: smooth, and fully caught up in a fraction of a second
      const e = 1 - Math.exp(-dt / 0.05);
      look.yawS += (look.yaw - look.yawS) * e;
      look.pitchS += (look.pitch - look.pitchS) * e;
      look.tanS *= Math.pow(look.tan / look.tanS, 1 - Math.exp(-dt / 0.07));
      camera.position.copy(look.pos);
      t.copy(look.pos).addScaledVector(lookDir(look.yawS, look.pitchS, lv), LOOK_DIST);
      camera.up.set(0, 1, 0);
      camera.lookAt(t);
      const fov = THREE.MathUtils.radToDeg(2 * Math.atan(look.tanS));
      if (Math.abs(camera.fov - fov) > 1e-4) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      lastPos.copy(camera.position);
      return;
    }

    // free orbit (aerial, outside, plan)
    const cx = THREE.MathUtils.clamp(t.x, -BOUND.x, BOUND.x);
    const cy = THREE.MathUtils.clamp(t.y, BOUND.yMin, BOUND.yMax);
    const cz = THREE.MathUtils.clamp(t.z, -BOUND.z, BOUND.z);
    if (cx !== t.x || cy !== t.y || cz !== t.z) {
      // move camera with the target so the view direction is kept
      off.set(cx - t.x, cy - t.y, cz - t.z);
      t.add(off);
      camera.position.add(off);
    }
    navSph.setFromVector3(off.copy(camera.position).sub(t));
    if (reset || !nav.valid) {
      nav.radius = navSph.radius;
      nav.phi = navSph.phi;
      nav.valid = !reset;
      goal = null;
      if (!reset) {
        home.radius = nav.radius;
        home.phi = nav.phi;
        home.theta = navSph.theta;
        home.tan = orbitLens.tan = orbitLens.tanS = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
      }
    } else {
      // what the controls changed since the last frame, applied to the remembered view
      nav.radius *= navSph.radius / Math.max(1e-6, nav.shown.radius);
      let dphi = navSph.phi - nav.shown.phi;
      if (Math.abs(dphi) < 1e-5) dphi = 0; // round-off, not a tilt
      // tilting up starts from what is on screen, so there is no dead zone after a push
      nav.phi = (dphi < 0 ? Math.min(nav.phi, nav.shown.phi) : nav.phi) + dphi;
      if (goal) {
        // the dial's zoom or turn, eased like the spectator lens
        const e = 1 - Math.exp(-dt / 0.09);
        let done = true;
        if (goal.radius !== undefined) {
          nav.radius *= Math.pow(goal.radius / nav.radius, e);
          done &&= Math.abs(Math.log(goal.radius / nav.radius)) < 1e-3;
        }
        if (goal.phi !== undefined) {
          nav.phi += (goal.phi - nav.phi) * e;
          done &&= Math.abs(goal.phi - nav.phi) < 1e-4;
        }
        if (goal.theta !== undefined) {
          navSph.theta += wrapPi(goal.theta - navSph.theta) * e;
          done &&= Math.abs(wrapPi(goal.theta - navSph.theta)) < 1e-4;
        }
        if (done) goal = null;
      }
      nav.radius = THREE.MathUtils.clamp(nav.radius, MIN_DIST, MAX_DIST);
      nav.phi = THREE.MathUtils.clamp(nav.phi, 0.01, controls.maxPolarAngle);
      navSph.radius = nav.radius;
      navSph.phi = nav.phi;
      camera.position.copy(t).add(off.setFromSpherical(navSph));
      // the dial's lens
      orbitLens.tanS *= Math.pow(orbitLens.tan / orbitLens.tanS, 1 - Math.exp(-dt / 0.07));
      const fov = THREE.MathUtils.radToDeg(2 * Math.atan(orbitLens.tanS));
      if (Math.abs(camera.fov - fov) > 1e-4) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      // a long lens turns slower, or a drag would swing the view far past the pointer
      controls.rotateSpeed = 0.55 * Math.min(1, orbitLens.tanS / home.tan);
    }
    if (camera.position.y < BOUND.camYMin) camera.position.y = BOUND.camYMin;
    // keep out of the structure and keep the orbit point in sight (render/camera-bounds.ts)
    const free = camera.position.y;
    bounds?.constrain(camera.position, t);
    const settled = camera.position.y;
    const pushed = camera.position.y - free > 0.01;
    // A bound can jump a long way at once (out from under the canopy the camera must clear its
    // front edge): glide there like a crane instead of cutting. Only jumps the bounds cause, and
    // only through open air: if the glide would show the inside of the structure, cut.
    const jump = camera.position.y - lastPos.y;
    if (!reset && (pushed || wasPushed) && Math.abs(jump) > 1.5) {
      camera.position.y = lastPos.y + jump * (1 - Math.exp(-dt / 0.12));
      if (bounds?.solid(camera.position)) camera.position.y = settled;
    }
    wasPushed = pushed;
    lastPos.copy(camera.position);
    nav.shown.setFromVector3(off.copy(camera.position).sub(t));
  }
  let bounds: CameraBounds | null = null;
  const setCameraBounds = (b: CameraBounds | null) => (bounds = b);

  // Keyboard: arrows orbit / tilt (look around, spectating), +/− zoom, smooth while held.
  // (OrbitControls' own key handling pans.)
  const held = new Set<string>();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '=', '+', '-', '_'].includes(e.key)) {
      held.add(e.key);
      e.preventDefault();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => { held.delete(e.key); };
  const onBlur = () => { held.clear(); };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  const disposeNavigation = () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    held.clear();
  };
  const sph = new THREE.Spherical();
  function keyNav(dt: number) {
    if (!held.size) return;
    const turn = 0.9 * dt; // rad/s
    // exponential, so zooming out and back in for the same time gives back the same view
    const zoom = held.has('=') || held.has('+') ? Math.exp(-0.9 * dt) : held.has('-') || held.has('_') ? Math.exp(0.9 * dt) : 1;
    if (nav.mode === 'interior') {
      if (!spectating()) return;
      const k = turn * Math.min(1, look.tanS / 0.5); // slower when zoomed in
      if (held.has('ArrowLeft')) look.yaw += k;
      if (held.has('ArrowRight')) look.yaw -= k;
      if (held.has('ArrowUp')) look.pitch = Math.min(PITCH_MAX, look.pitch + k * 0.6);
      if (held.has('ArrowDown')) look.pitch = Math.max(PITCH_MIN, look.pitch - k * 0.6);
      look.tan = THREE.MathUtils.clamp(look.tan * zoom, tanMin(), TAN_MAX);
      return;
    }
    off.copy(camera.position).sub(controls.target);
    sph.setFromVector3(off);
    if (held.has('ArrowLeft')) sph.theta -= turn;
    if (held.has('ArrowRight')) sph.theta += turn;
    if (held.has('ArrowUp')) sph.phi -= turn * 0.6;
    if (held.has('ArrowDown')) sph.phi += turn * 0.6;
    sph.radius *= zoom;
    sph.phi = THREE.MathUtils.clamp(sph.phi, 0.05, controls.maxPolarAngle);
    sph.radius = THREE.MathUtils.clamp(sph.radius, MIN_DIST, MAX_DIST * 2);
    camera.position.copy(controls.target).add(off.setFromSpherical(sph));
  }

  /** The view dial (src/view-dial.ts): zoom and direction relative to the view a preset or link set. */
  const dial = {
    /** the lens's magnification against 100% (2 = everything twice as large); 1 during a flight */
    zoom(): number {
      if (nav.mode === 'interior') return look.valid ? home.tan / look.tanS : 1;
      return nav.valid ? home.tan / orbitLens.tanS : 1;
    },
    /** whether the view's framing differs from the preset's: the lens, or an orbit view's distance */
    changed(): boolean {
      const z = dial.zoom();
      if (Math.abs(z - 1) > 0.005) return true;
      return nav.mode !== 'interior' && nav.valid && Math.abs(nav.radius / home.radius - 1) > 0.02;
    },
    /** zoom the lens in by `f` (below 1 zooms out) */
    zoomBy(f: number) {
      if (nav.mode === 'interior') {
        if (spectating()) look.tan = THREE.MathUtils.clamp(look.tan / f, tanMin(), TAN_MAX);
      } else if (nav.valid && !flying) {
        orbitLens.tan = THREE.MathUtils.clamp(orbitLens.tan / f, ORBIT_TAN_MIN, TAN_MAX);
      }
    },
    /** back to 100%: the lens, and in an orbit view the distance the wheel changed */
    zoomHome() {
      if (nav.mode === 'interior') {
        if (spectating()) look.tan = THREE.MathUtils.clamp(home.tan, tanMin(), TAN_MAX);
      } else if (nav.valid && !flying) {
        orbitLens.tan = home.tan;
        goal = { ...goal, radius: home.radius };
      }
    },
    /** turn back to the view's own direction, the shortest way round */
    faceHome() {
      if (nav.mode === 'interior') {
        if (!spectating()) return;
        look.yaw = home.yaw + 2 * Math.PI * Math.round((look.yaw - home.yaw) / (2 * Math.PI));
        look.pitch = home.pitch;
      } else if (nav.valid && !flying) goal = { ...goal, theta: home.theta, phi: home.phi };
    },
  };

  return { controls, clampView, resetNav, setNavMode, nav, look, keyNav, setCameraBounds, dial, disposeNavigation };
}
