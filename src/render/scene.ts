import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { CameraBounds } from './camera-bounds';

/** How the orbit camera may move: see setNavMode in createStage. */
export type NavMode = 'interior' | 'free';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { StageAO } from './quality-ao';
import { pitchLights } from './quality-lights';
import { stageShadowUpdates } from './quality-shadows';
import { qualitySettings, readQuality } from './quality';
export type { Quality } from './quality';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { StadiumSpec } from '../spec/types';
import type { Floodlights } from './structures';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { FX_LAYER, fxLayer, fxUniforms } from './fx-layer';

export type LightMode = 'day' | 'golden' | 'night';

/** Sun direction in the pitch frame from compass azimuth/elevation (degrees). */
export function sunVector(spec: StadiumSpec, azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const A = (azimuthDeg * Math.PI) / 180;
  const e = (elevationDeg * Math.PI) / 180;
  const b = (spec.frame.plusXBearingDeg * Math.PI) / 180;
  const east = Math.sin(A) * Math.cos(e);
  const north = Math.cos(A) * Math.cos(e);
  const up = Math.sin(e);
  // +X has bearing b, +Z has bearing b + 90°
  const x = east * Math.sin(b) + north * Math.cos(b);
  const z = east * Math.cos(b) - north * Math.sin(b);
  return new THREE.Vector3(x, up, z).normalize();
}

export function createStage(canvas: HTMLCanvasElement, spec: StadiumSpec) {
  const quality = readQuality();
  const settings = qualitySettings(quality, window.devicePixelRatio, matchMedia('(pointer: coarse)').matches);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(settings.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.3, 4000);
  camera.position.set(-170, 120, 190);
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

  // sky + environment
  const sky = new Sky();
  sky.scale.setScalar(3000);
  const su = sky.material.uniforms;
  su.turbidity.value = 3.2;
  su.rayleigh.value = 1.1;
  su.mieCoefficient.value = 0.004;
  su.mieDirectionalG.value = 0.82;
  scene.add(sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;

  const hemi = new THREE.HemisphereLight('#cfe3ff', '#5e5a50', 0.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff4e2', 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(settings.sunSize, settings.sunSize);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -140;
  sc.right = 140;
  sc.top = 140;
  sc.bottom = -140;
  sc.near = 10;
  sc.far = 700;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // Night sky: near-black, as over a floodlit city stadium (no stars in the footage), lifting a
  // little toward the horizon where the bowl's light scatters.
  const nightSky = (() => {
    const cv = document.createElement('canvas');
    cv.width = 4;
    cv.height = 512;
    const c = cv.getContext('2d')!;
    const g = c.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#020205');
    g.addColorStop(0.6, '#05060b');
    g.addColorStop(0.85, '#0d0e15');
    g.addColorStop(1, '#1a1a22');
    c.fillStyle = g;
    c.fillRect(0, 0, 4, 512);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.mapping = THREE.EquirectangularReflectionMapping;
    return t;
  })();

  /**
   * Night environment: the floodlit bowl seen from inside it. Most of the light on a stand at night
   * isn't from the floodlights directly. It bounces off the lit pitch below and the lit stands
   * across the bowl. So: a bright pitch-green floor, a warm-grey band of stands around the horizon,
   * and black sky above. Without it, everything under a roof fell to a murky grey.
   */
  let nightEnvRT: THREE.WebGLRenderTarget | null = null;
  function nightEnvironment() {
    if (nightEnvRT) return nightEnvRT;
    const geo = new THREE.SphereGeometry(100, 64, 32);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const pitch = new THREE.Color('#5f7049'), stands = new THREE.Color('#7e7c7b'), sky = new THREE.Color('#000000'), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 100; // sine of the elevation
      if (y < -0.08) c.copy(pitch);
      else if (y < 0.02) c.lerpColors(pitch, stands, (y + 0.08) / 0.1);
      else c.lerpColors(stands, sky, THREE.MathUtils.smoothstep(y, 0.05, 0.42));
      c.toArray(col, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    nightEnvRT = pmrem.fromScene(env, 0.04);
    geo.dispose();
    return nightEnvRT;
  }

  // floodlight rigs (created on demand for night)
  const spots: THREE.SpotLight[] = [];
  if (quality !== 'ultra') {
    const updates = stageShadowUpdates(scene);
    canvas.addEventListener('webglcontextrestored', updates.invalidate);
    scene.onBeforeRender = (r, _scene, view) => {
      // Camera-bounds surveys, secondary panorama tiles, AO and FX opt out.
      if (!r.shadowMap.autoUpdate || scene.overrideMaterial) return;
      const refresh = updates.needed(view);
      sun.shadow.autoUpdate = refresh;
      for (const spot of spots) spot.shadow.autoUpdate = refresh;
    };
  }
  // Stand wash: floodlight spill and roof-edge lights that light the tiers at night. Each stand gets
  // a broad, shadowless spot from high over the opposite half of the pitch.
  const wash: THREE.SpotLight[] = [];
  for (const [from, to, angle] of [
    [[-25, 34, 0], [78, 12, 0], Math.PI / 4.2],
    [[25, 34, 0], [-78, 12, 0], Math.PI / 4.2],
    [[0, 34, -22], [0, 14, 56], Math.PI / 3.1],
    [[0, 34, 22], [0, 14, -56], Math.PI / 3.1],
  ] as [number[], number[], number][]) {
    const s = new THREE.SpotLight('#fff7ef', 3500, 260, angle, 0.85, 2);
    s.position.fromArray(from);
    s.target.position.fromArray(to);
    s.visible = false;
    scene.add(s, s.target);
    wash.push(s);
  }
  // Teddy's southwest rake extends far past the end of the central wash.
  // Re-aim the existing south light; no additional per-pixel light loop.
  if (spec.id === 'teddy') {
    wash[1].angle = Math.PI / 3.35;
    wash[1].penumbra = .55;
    wash[1].intensity = 6700;
  }

  // post-processing
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: settings.msaa });
  const composer = new EffectComposer(renderer, rt);
  // RenderPass draws into readBuffer. GTAO and OutputPass each swap once,
  // so writeBuffer only ever sees the resolved colour, FX and bloom.
  if (quality !== 'ultra') composer.writeBuffer.samples = 0;
  composer.addPass(new RenderPass(scene, camera));
  // Ambient occlusion: gives the rakes, seat rows and soffits their contact shadows.
  const gtao = new StageAO(scene, camera, 1, 1);
  gtao.scale = settings.aoScale;
  gtao.output = StageAO.OUTPUT.Default;
  // Many surfaces here are DoubleSide; the depth/normal pre-pass must not cull them or AO "sees through" walls.
  gtao.normalMaterial.side = THREE.DoubleSide;
  gtao.blendIntensity = 0.85;
  gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.4, thickness: 2.0, scale: 1.0, samples: settings.aoSamples });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6 * settings.aoScale, rings: 2, samples: settings.denoiseSamples });
  composer.addPass(gtao);
  // Smoke and flares, after the AO (see fx-layer.ts) and before bloom (the flares should bloom).
  class AfterAOPass extends Pass {
    constructor() {
      super();
      this.needsSwap = false;
    }
    render(r: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
      if (!fxLayer.users) return;
      fxUniforms.uSceneDepth.value = gtao.depthTexture;
      fxUniforms.uTargetSize.value.set(read.width, read.height);
      fxUniforms.uCamNear.value = camera.near;
      fxUniforms.uCamFar.value = camera.far;
      const mask = camera.layers.mask;
      const autoClear = r.autoClear;
      const bg = scene.background;
      const shadows = r.shadowMap.autoUpdate;
      camera.layers.set(FX_LAYER);
      scene.background = null;
      r.shadowMap.autoUpdate = false; // already drawn this frame
      r.autoClear = false;
      r.setRenderTarget(read);
      r.render(scene, camera);
      r.autoClear = autoClear;
      r.shadowMap.autoUpdate = shadows;
      scene.background = bg;
      camera.layers.mask = mask;
    }
  }
  composer.addPass(new AfterAOPass());
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.12, 0.6, 0.92);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // Size from the canvas's own box: right after a phone rotates, iOS still reports the old
  // innerWidth/innerHeight, which drew a portrait-shaped frame stretched across a landscape screen.
  // Wider than 16:9 (a phone held sideways is ~2.2:1), hold the horizontal field of view instead of
  // the vertical one: a fixed vertical fov there means a ~95° wide-angle that flattens the stands.
  // camera.zoom crops top and bottom; presets keep setting camera.fov as on any desktop.
  const WIDEST = 16 / 9;
  let size = '';
  const resize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    if (`${w}x${h}` === size) return;
    size = `${w}x${h}`;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.zoom = Math.max(1, camera.aspect / WIDEST);
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(canvas);
  resize();

  let floodlights: Floodlights | null = null;
  let emissives: THREE.MeshStandardMaterial[] = [];

  // a display that was filmed under a short exposure (the flares blown out against a dark stand) asks for its own
  // scale on the light mode's exposure; 1 = the scene as it is
  let baseExposure = renderer.toneMappingExposure;
  let exposureScale = 1, nightExposureScale = 1, nightMode = false;
  function setExposureScale(scale: number, atNight = scale) {
    exposureScale = scale;
    nightExposureScale = atNight;
    renderer.toneMappingExposure = baseExposure * (nightMode ? atNight : scale);
  }

  function setLight(mode: LightMode) {
    const night = mode === 'night';
    sky.visible = !night;
    if (!night) {
      const [az, el] = mode === 'day' ? [215, 52] : [287, 6.5];
      const dir = sunVector(spec, az, el);
      su.sunPosition.value.copy(dir);
      su.turbidity.value = mode === 'golden' ? 2.4 : 3.2;
      su.rayleigh.value = mode === 'golden' ? 1.6 : 1.1;
      su.mieCoefficient.value = mode === 'golden' ? 0.0025 : 0.004;
      su.mieDirectionalG.value = mode === 'golden' ? 0.7 : 0.82;
      sun.position.copy(dir).multiplyScalar(350);
      sun.target.position.set(0, 0, 0);
      sun.color.set(mode === 'golden' ? '#ffc58a' : '#fff4e2');
      sun.intensity = mode === 'golden' ? 4.2 : 6.0;
      sun.visible = true;
      hemi.intensity = mode === 'golden' ? 1.0 : 0.8;
      hemi.color.set(mode === 'golden' ? '#ffd9b8' : '#cfe3ff');
      // environment from the sky
      envRT?.dispose();
      const skyScene = new THREE.Scene();
      const s2 = new Sky();
      s2.scale.setScalar(3000);
      Object.entries(su).forEach(([k, v]) => ((s2.material.uniforms as Record<string, { value: unknown }>)[k].value = (v as { value: unknown }).value));
      skyScene.add(s2);
      envRT = pmrem.fromScene(skyScene, 0.02);
      scene.environment = envRT.texture;
      // The Sky shader's radiance is ~10x physical; scale its environment down to match the sun.
      scene.environmentIntensity = mode === 'golden' ? 0.35 : 0.22;
      scene.background = null;
      scene.fog = new THREE.Fog(mode === 'golden' ? '#e9c7a8' : '#c9d9ea', 600, 2600);
      renderer.toneMappingExposure = mode === 'golden' ? 0.75 : 0.5;
      bloom.enabled = false;
      bloom.strength = 0.12;
      bloom.radius = 0.3;
      bloom.threshold = 2.5;
    } else {
      sun.visible = false;
      hemi.intensity = spec.id === 'teddy' ? 1.05 : .22;
      hemi.color.set('#f4f1ec');
      scene.background = nightSky;
      envRT?.dispose();
      envRT = null;
      scene.environment = nightEnvironment().texture;
      scene.environmentIntensity = 2.0;
      scene.fog = spec.id === 'teddy'
        ? new THREE.FogExp2('#68636a', .007)
        : new THREE.Fog('#05060b', 500, 2200);
      renderer.toneMappingExposure = 0.85;
      // Tight and high: only what is really bright blooms (flares, the floodlight heads themselves).
      // A wide bloom over the heads laid a milky veil across the upper stands.
      bloom.enabled = true;
      bloom.strength = 0.2;
      bloom.radius = 0.15;
      bloom.threshold = 5.0;
    }
    baseExposure = renderer.toneMappingExposure;
    nightMode = night;
    renderer.toneMappingExposure = baseExposure * (night ? nightExposureScale : exposureScale);
    if (floodlights) (floodlights.heads.material as THREE.MeshStandardMaterial).emissiveIntensity = night ? 5 : 0;
    spots.forEach((s) => (s.visible = night));
    wash.forEach((s) => (s.visible = night));
    for (const m of emissives) m.userData.setNight?.(night);
  }

  function attachFloodlights(f: Floodlights) {
    floodlights = f;
    for (const s of pitchLights(f.rigs, quality, settings.spotSize)) {
      s.visible = false;
      scene.add(s, s.target);
      spots.push(s);
    }
  }

  function registerEmissive(m: THREE.MeshStandardMaterial, day: number, night: number) {
    m.userData.setNight = (n: boolean) => (m.emissiveIntensity = n ? night : day);
    emissives.push(m);
  }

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
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '=', '+', '-', '_'].includes(e.key)) {
      held.add(e.key);
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => held.delete(e.key));
  window.addEventListener('blur', () => held.clear());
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

  // Objects whose shape comes from a vertex shader (the posed crowd, waving cloth) would be drawn
  // at their rest shape by GTAO's override-material normal pass. Keep them out of it.
  // GTAO renders the scene's normals and depth with one override material, so anything shaped in
  // its vertex shader (crowd poses, cloth) or cut out by alpha would occlude as its raw mesh. Such
  // objects are hidden from that pass (excludeFromAO) — but then the AO of whatever stands behind
  // them is darkened onto them. Objects that can draw their own normals (a material with the same
  // vertex shaping, see tifo/cloth.ts) register it with setAOStandIn and are drawn into the pass.
  const noAO: THREE.Object3D[] = [];
  const aoStandIns = new Map<THREE.Mesh, THREE.Material>();
  const gtaoAny = gtao as unknown as { _renderOverride: (...a: unknown[]) => void };
  const renderOverride = gtaoAny._renderOverride.bind(gtao);
  gtaoAny._renderOverride = (...a: unknown[]) => {
    const r = a[0] as THREE.WebGLRenderer;
    const shadows = r.shadowMap.autoUpdate;
    const hidden = [...noAO, ...aoStandIns.keys()];
    const was = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    // The beauty pass already drew shadows. Rebuilding them with the AO
    // exclusions would also remove the animated casters from a reused map.
    if (quality !== 'ultra') r.shadowMap.autoUpdate = false;
    try {
      renderOverride(...a);
    } finally {
      r.shadowMap.autoUpdate = shadows;
      hidden.forEach((o, i) => (o.visible = was[i]));
    }
    if (a[1] !== gtao.normalMaterial || !aoStandIns.size) return;
    r.setRenderTarget(a[2] as THREE.WebGLRenderTarget);
    const autoClear = r.autoClear;
    r.autoClear = false;
    for (const [mesh, mat] of aoStandIns) {
      let shown = mesh.visible && !!mesh.parent;
      for (let o = mesh.parent; o && shown; o = o.parent) shown = o.visible;
      if (!shown) continue;
      const m0 = mesh.material;
      mesh.material = mat;
      r.render(mesh, camera);
      mesh.material = m0;
    }
    r.autoClear = autoClear;
  };
  function excludeFromAO(o: THREE.Object3D) {
    if (!noAO.includes(o)) noAO.push(o);
  }
  function setAOStandIn(mesh: THREE.Mesh, material: THREE.Material | null) {
    if (material) aoStandIns.set(mesh, material);
    else aoStandIns.delete(mesh);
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

  return { quality, renderer, scene, camera, controls, composer, setLight, setExposureScale, attachFloodlights, registerEmissive, clampView, resetNav, setNavMode, nav, look, keyNav, excludeFromAO, setAOStandIn, setCameraBounds, dial };
}

/** Plaza, bowl floor and the surrounding city blocks from OSM footprints. */
export function buildSurroundings(spec: StadiumSpec, context: { footprint: [number, number][]; height: number | null }[]): THREE.Group {
  const g = new THREE.Group();
  g.name = 'surroundings';
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(1400, 96), new THREE.MeshStandardMaterial({ color: '#9d9890', roughness: 0.95 }));
  plaza.rotation.x = -Math.PI / 2;
  plaza.receiveShadow = true;
  g.add(plaza);
  // run-off / bowl floor inside the stands: dark artificial turf
  const inner = spec.envelope.outline.map(([x, z]) => new THREE.Vector2(x * 0.86, -z * 0.86));
  const floor = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(inner)), new THREE.MeshStandardMaterial({ color: '#2f5b37', roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.004;
  floor.receiveShadow = true;
  g.add(floor);

  const mat = new THREE.MeshStandardMaterial({ color: '#cfc6b8', roughness: 0.9 });
  const geos: THREE.BufferGeometry[] = [];
  for (const b of context) {
    if (b.footprint.length < 3) continue;
    const shape = new THREE.Shape(b.footprint.map(([x, z]) => new THREE.Vector2(x, -z)));
    const h = b.height ?? 11;
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    geos.push(geo);
  }
  for (const geo of geos) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  return g;
}
