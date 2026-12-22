import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNavigation } from './navigation';
export type { NavMode } from './navigation';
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
  const navigation = createNavigation(camera, canvas);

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
  const nightLighting = spec.nightLighting;
  (['north', 'south', 'east', 'west'] as const).forEach((side, i) => {
    const calibration = nightLighting?.wash?.[side];
    if (!calibration) return;
    wash[i].angle = THREE.MathUtils.degToRad(calibration.angleDeg);
    wash[i].penumbra = calibration.penumbra;
    wash[i].intensity = calibration.intensity;
  });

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
  let captureSize: { width: number; height: number } | undefined;
  const resize = () => {
    const w = captureSize?.width ?? (canvas.clientWidth || window.innerWidth);
    const h = captureSize?.height ?? (canvas.clientHeight || window.innerHeight);
    if (`${w}x${h}` === size) return;
    size = `${w}x${h}`;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.zoom = Math.max(1, camera.aspect / WIDEST);
    camera.updateProjectionMatrix();
  };
  // Keep export dimensions exact even on HiDPI screens and during rotation.
  function setCaptureSize(next?: { width: number; height: number }) {
    if (captureSize?.width === next?.width && captureSize?.height === next?.height) return;
    captureSize = next;
    const ratio = next ? 1 : settings.pixelRatio;
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    size = '';
    resize();
  }
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);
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
      hemi.intensity = nightLighting?.hemisphere ?? .22;
      hemi.color.set('#f4f1ec');
      scene.background = nightSky;
      envRT?.dispose();
      envRT = null;
      scene.environment = nightEnvironment().texture;
      scene.environmentIntensity = 2.0;
      scene.fog = nightLighting?.haze
        ? new THREE.FogExp2(nightLighting.haze.color, nightLighting.haze.density)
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
    for (const m of emissives) m.userData.setLight?.(mode);
  }

  function attachFloodlights(f: Floodlights) {
    floodlights = f;
    for (const s of pitchLights(f.rigs, quality, settings.spotSize)) {
      s.visible = false;
      scene.add(s, s.target);
      spots.push(s);
    }
  }

  function registerEmissive(m: THREE.MeshStandardMaterial, day: number, night: number, golden = day) {
    m.userData.setLight = (mode: LightMode) => {
      m.emissiveIntensity = mode === 'night' ? night : mode === 'golden' ? golden : day;
      // the night environment is the lit bowl seen from inside; outside it, surfaces opt to take less
      // (scene.environment ignores envMapIntensity, so these carry their own envMap at night)
      if (m.userData.nightEnv != null) {
        m.envMap = mode === 'night' ? nightEnvironment().texture : null;
        m.envMapIntensity = mode === 'night' ? m.userData.nightEnv : 1;
        m.needsUpdate = true;
      }
    };
    emissives.push(m);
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

  function disposeStage() {
    window.removeEventListener('resize', resize);
    window.visualViewport?.removeEventListener('resize', resize);
    resizeObserver.disconnect();
    navigation.disposeNavigation();
    envRT?.dispose();
    envRT = null;
    nightEnvRT?.dispose();
    nightEnvRT = null;
    nightSky.dispose();
    pmrem.dispose();
    gtao.dispose();
    bloom.dispose();
  }

  return { quality, renderer, scene, camera, composer, setCaptureSize, setLight, setExposureScale, attachFloodlights,
    registerEmissive, excludeFromAO, setAOStandIn, disposeStage, ...navigation };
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
  if (geos.length) {
    const merged = mergeGeometries(geos, false);
    for (const geo of geos) geo.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
    }
  }
  return g;
}
