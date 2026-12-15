/**
 * Smoke as a lit volume, not as billboards.
 *
 * In footage a smoke bomb's cloud is luminous: it is lit from inside by the floodlights, the flares
 * burning in it and the LED boards under it, it has no hard edges, and many plumes merge into one
 * mass that can fill the bowl. Billboard puffs lit from outside read as cotton (backlog #28).
 *
 * The puffs keep their motion (src/tifo/effects.ts buildSmoke: a function of the show clock, so
 * seeking and shared links give the same frame). Each frame:
 *
 * 1. **Density.** Every puff is splatted as a Gaussian into a 3D texture over the bowl
 *    (RGBA16F: premultiplied colour × extinction, and extinction), one draw per horizontal slice.
 * 2. **Light.** A coarser 3D texture holds the light arriving at each cell: the floodlight rigs,
 *    the LED boards round the pitch, and every burning flare. Its cost doesn't grow with the
 *    number of flares in view, unlike real lights (backlog B-L2.4).
 * 3. **Raymarch.** A box on FX_LAYER marches each pixel's ray through the density, up to the scene
 *    depth, scattering the light in the grid (single scattering, no self-shadow: the footage's
 *    clouds glow throughout), with tiling noise eroding the edges into billows.
 *
 * Opt in per tifo with `render.smoke: "volume"` (src/tifo/types.ts).
 */
import * as THREE from 'three';
import { FX_DEPTH_GLSL, FX_LAYER, fxStage, fxUniforms } from '../render/fx-layer';

/** A smoke element's puffs, refreshed by `refresh` for a moment of the show. */
export interface PuffSet {
  n: number;
  /** xyz per puff */
  P: Float32Array;
  /** per puff: size (m, the billboard's width), opacity 0–1, flare glow, rotation */
  D: Float32Array;
  color: THREE.Color;
  /** Returns true when P/D were recomputed for this (t, show). */
  refresh(t: number, show: number): boolean;
}

/** A light inside the volume: a flare, a firework's flash. `radius`: how far it carries (m). */
export interface VolumeLight {
  pos: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  radius: number;
}

const DENSITY_CELL = 2.5; // m
const LIGHT_CELL = 5; // m
const MAX_LIGHTS = 64;
const MAX_RIGS = 32;

const SPLAT_VS = /* glsl */ `
  attribute vec4 aPuff;   // centre xyz, Gaussian sd (m)
  attribute vec4 aCol;    // colour rgb, peak extinction (1/m)
  uniform float uSliceY;
  uniform vec3 uMin;
  uniform vec3 uSize;
  varying vec2 vRho;
  varying float vDy;
  varying float vS;
  varying vec4 vC;
  void main() {
    float dy = uSliceY - aPuff.y;
    float s = aPuff.w;
    float ext = 2.6 * s;
    if (abs(dy) > ext || aCol.a <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 off = position.xy * 2.0 * ext;
    vec2 uv = (aPuff.xz + off - uMin.xz) / uSize.xz;
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
    vRho = off; vDy = dy; vS = s; vC = aCol;
  }`;
const SPLAT_FS = /* glsl */ `
  varying vec2 vRho;
  varying float vDy;
  varying float vS;
  varying vec4 vC;
  void main() {
    float sig = vC.a * exp(-(dot(vRho, vRho) + vDy * vDy) / (2.0 * vS * vS));
    gl_FragColor = vec4(vC.rgb * sig, sig);
  }`;

const LIGHT_VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }`;
const LIGHT_FS = /* glsl */ `
  #define MAX_LIGHTS ${MAX_LIGHTS}
  #define MAX_RIGS ${MAX_RIGS}
  uniform float uSliceY;
  uniform vec3 uMin;
  uniform vec3 uSize;
  uniform vec4 uLight[MAX_LIGHTS];     // xyz, radius
  uniform vec3 uLightColor[MAX_LIGHTS]; // colour × intensity
  uniform int uLights;
  uniform vec4 uRig[MAX_RIGS];          // xyz, unused
  uniform int uRigs;
  uniform vec3 uFlood;                  // the floodlights' colour × intensity, per rig
  uniform float uFloodReach;
  uniform vec3 uFloodNear;              // the glare round each rig: smoke in front of the lamps burns white
  uniform vec4 uBoards;                 // half length, half width, height, reach
  uniform vec3 uBoardColor;
  uniform vec3 uBowl;                   // light bounced off the floodlit pitch, low in the bowl
  uniform int uFlares;                  // 1: the flares only (per frame); 0: the fixed lights (once)
  varying vec2 vUv;
  void main() {
    vec3 p = vec3(uMin.x + vUv.x * uSize.x, uSliceY, uMin.z + vUv.y * uSize.z);
    vec3 c = vec3(0.0);
    if (uFlares == 1) {
      for (int i = 0; i < MAX_LIGHTS; i++) {
        if (i >= uLights) break;
        vec3 v = p - uLight[i].xyz;
        float r = uLight[i].w;
        c += uLightColor[i] / (1.0 + dot(v, v) / (r * r));
      }
      gl_FragColor = vec4(c, 1.0);
      return;
    }
    for (int i = 0; i < MAX_RIGS; i++) {
      if (i >= uRigs) break;
      vec3 v = p - uRig[i].xyz;
      c += uFlood / (1.0 + dot(v, v) / (uFloodReach * uFloodReach)) + uFloodNear / (1.0 + dot(v, v) / 64.0);
    }
    // the boards: a loop round the pitch at their height
    vec2 q = abs(p.xz) - uBoards.xy;
    float edge = abs(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0));
    float db = length(vec2(edge, p.y - uBoards.z));
    c += uBoardColor / (1.0 + db * db / (uBoards.w * uBoards.w));
    // the bright pitch lights the bowl from below, fading with height
    float inBowl = 1.0 - smoothstep(0.0, 1.0, length(max(abs(p.xz) - uBoards.xy, 0.0)) / 30.0);
    c += uBowl * inBowl * exp(-max(p.y, 0.0) / 28.0);
    gl_FragColor = vec4(c, 1.0);
  }`;

const MARCH_VS = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const MARCH_FS = /* glsl */ `
  precision highp sampler3D;
  ${FX_DEPTH_GLSL}
  uniform sampler3D uDensity;
  uniform sampler3D uLightGrid;
  uniform sampler3D uFlareGrid;
  uniform sampler3D uNoise;
  uniform vec3 uMin;
  uniform vec3 uSize;
  uniform float uTime;
  uniform vec3 uWind;
  uniform vec3 uAmbient;
  uniform float uEdge;
  uniform float uExt;
  uniform float uShadow;
  uniform float uDeep;
  varying vec3 vWorld;
  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorld - ro);
    vec3 inv = 1.0 / rd;
    vec3 ta = (uMin - ro) * inv, tb = (uMin + uSize - ro) * inv;
    vec3 tmin = min(ta, tb), tmax = max(ta, tb);
    float tn = max(max(max(tmin.x, tmin.y), tmin.z), 0.0);
    float tf = min(min(tmax.x, tmax.y), tmax.z);
    // stop at whatever the scene has in front: the stands, the crowd, the sheet
    vec3 fwd = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    float zs = fxLinear(texture2D(uSceneDepth, gl_FragCoord.xy / uTargetSize).r);
    tf = min(tf, zs / max(dot(rd, fwd), 1e-3));
    if (tf <= tn) discard;
    const int N = 96;
    float dt = max((tf - tn) / float(N), 1.0);
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 L = vec3(0.0);
    float T = 1.0;
    vec3 drift = uWind * uTime;
    float t = tn + j * dt;
    for (int i = 0; i < N; i++) {
      if (t > tf) break;
      vec3 p = ro + rd * t;
      vec3 u = (p - uMin) / uSize;
      vec4 d = texture(uDensity, u.xzy);
      if (d.a < 2e-4) { t += dt * 2.0; continue; }
      t += dt;
      // billows: tiling noise drifting with the wind erodes the smooth splatted field. Coverage c
      // (0–1) is eroded by (1 − n)·uEdge and renormalised, so dense cores stay whole and the thin
      // edges break up into lumps and wisps.
      // (the noise tile is 32 cells blurred to features of ~3 cells: one tile per 1/f metres)
      float n1 = texture(uNoise, (p - drift) * 0.0055).r;
      float n2 = texture(uNoise, (p - drift * 1.4) * 0.014).r;
      float n3 = texture(uNoise, (p - drift * 2.0) * 0.036).r;
      float n4 = texture(uNoise, (p - drift * 2.6) * 0.085).r;
      float n = n1 * 0.45 + n2 * 0.28 + n3 * 0.17 + n4 * 0.10;
      float c = 1.0 - exp(-d.a * 4.0);
      float shape = smoothstep(0.0, 1.0, (n - 0.5) * uEdge + c * 0.95);
      if (shape <= 0.0) continue;
      float sig = d.a * uExt * shape;
      vec3 col = d.rgb / d.a;
      // self-shadow: the smoke above a point hides it from the floodlights and the sky, so lumps
      // get bright crowns and dark valleys (two taps up the column). The flares burn inside the
      // cloud: their light is not shadowed.
      float above = texture(uDensity, (p + vec3(0.0, 4.0, 0.0) - uMin).xzy / uSize.xzy).a * 4.0
                  + texture(uDensity, (p + vec3(0.0, 11.0, 0.0) - uMin).xzy / uSize.xzy).a * 7.0;
      float occ = exp(-above * uExt * uShadow);
      // Coloured smoke absorbs the colours it isn't (1 − albedo): light that has come down through
      // it is tinted, so the shadowed depths of a red cloud and the foot of each column go crimson
      // while the floodlit crown stays pale pink, as in the derby footage. Relative to the
      // brightest channel, so a white cloud's shadow stays grey and its light white.
      vec3 alb = col / max(max(col.r, col.g), max(col.b, 1e-4));
      vec3 tint = exp(-above * uExt * uDeep * (1.0 - alb));
      // the small lumps shade too: where the fine noise is high the smoke bulges toward the light
      float lump = mix(0.55, 1.2, clamp(n3 * 0.6 + n4 * 0.4, 0.0, 1.0));
      vec3 li = (texture(uLightGrid, u.xzy).rgb * mix(0.4, 1.0, occ) + uAmbient * mix(0.5, 1.0, occ)) * tint * lump + texture(uFlareGrid, u.xzy).rgb;
      float a = 1.0 - exp(-sig * dt);
      L += T * a * col * li;
      T *= 1.0 - a;
      if (T < 0.01) break;
    }
    if (T > 0.999) discard;
    gl_FragColor = vec4(L, 1.0 - T);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** A 32³ tiling noise: random values blurred with wraparound, stretched to 0–1. */
function noiseTexture(): THREE.Data3DTexture {
  const S = 32;
  let a = new Float32Array(S * S * S);
  let seed = 9001;
  for (let i = 0; i < a.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    a[i] = seed / 4294967296;
  }
  const idx = (x: number, y: number, z: number) => ((z + S) % S) * S * S + ((y + S) % S) * S + ((x + S) % S);
  for (let pass = 0; pass < 3; pass++) {
    const b = new Float32Array(a.length);
    for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let s = 0;
      for (let k = -1; k <= 1; k++) s += a[idx(x + k, y, z)] + a[idx(x, y + k, z)] + a[idx(x, y, z + k)];
      b[idx(x, y, z)] = s / 9;
    }
    a = b;
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Math.round((255 * (a[i] - lo)) / (hi - lo));
  const t = new THREE.Data3DTexture(out, S, S, S);
  t.format = THREE.RedFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

export function createSmokeVolume(sets: PuffSet[], lights: (t: number, show: number) => VolumeLight[], wind: THREE.Vector3) {
  const renderer = fxStage.renderer;
  const bounds = fxStage.bounds;
  if (!renderer || !bounds) return null;
  const size = bounds.getSize(new THREE.Vector3());
  const dims = (cell: number) => [Math.ceil(size.x / cell), Math.ceil(size.z / cell), Math.ceil(size.y / cell)] as const;
  const [dw, dh, dd] = dims(DENSITY_CELL);
  const [lw, lh, ld] = dims(LIGHT_CELL);
  const target = (w: number, h: number, d: number) => {
    const rt = new THREE.WebGL3DRenderTarget(w, h, d, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
    rt.texture.minFilter = rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.ClampToEdgeWrapping;
    return rt;
  };
  const densityRT = target(dw, dh, dd);
  const lightRT = target(lw, lh, ld);
  const flareRT = target(lw, lh, ld);
  const noise = noiseTexture();
  const cam = new THREE.Camera(); // the passes write clip space themselves

  // ── density splat ──
  const total = sets.reduce((a, s) => a + s.n, 0);
  const quad = new THREE.PlaneGeometry(1, 1);
  const splatGeo = new THREE.InstancedBufferGeometry();
  splatGeo.index = quad.index;
  splatGeo.setAttribute('position', quad.getAttribute('position'));
  const aPuff = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage);
  splatGeo.setAttribute('aPuff', aPuff);
  splatGeo.setAttribute('aCol', aCol);
  splatGeo.instanceCount = total;
  const volUniforms = { uMin: { value: bounds.min.clone() }, uSize: { value: size.clone() } };
  const splatUniforms = { ...volUniforms, uSliceY: { value: 0 } };
  const additive = {
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
  } as const;
  const splatMat = new THREE.ShaderMaterial({ uniforms: splatUniforms, vertexShader: SPLAT_VS, fragmentShader: SPLAT_FS, ...additive });
  const splatMesh = new THREE.Mesh(splatGeo, splatMat);
  splatMesh.frustumCulled = false;
  const splatScene = new THREE.Scene();
  splatScene.add(splatMesh);

  // ── light grid ──
  const lightUniforms = {
    ...volUniforms, uSliceY: { value: 0 },
    uLight: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
    uLightColor: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    uLights: { value: 0 },
    uRig: { value: Array.from({ length: MAX_RIGS }, (_, i) => { const p = fxStage.floodlights[i]; return p ? new THREE.Vector4(p.x, p.y, p.z, 0) : new THREE.Vector4(); }) },
    uRigs: { value: Math.min(MAX_RIGS, fxStage.floodlights.length) },
    uFlood: { value: new THREE.Vector3() }, uFloodReach: { value: 34 }, uFloodNear: { value: new THREE.Vector3() },
    uBoards: { value: new THREE.Vector4(fxStage.boards?.halfL ?? 56, fxStage.boards?.halfW ?? 38, fxStage.boards?.y ?? 0.5, 7) },
    uBoardColor: { value: new THREE.Vector3() },
    uBowl: { value: new THREE.Vector3() },
    uFlares: { value: 0 },
  };
  const lightMat = new THREE.ShaderMaterial({ uniforms: lightUniforms, vertexShader: LIGHT_VS, fragmentShader: LIGHT_FS, depthTest: false, depthWrite: false });
  const lightMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), lightMat);
  lightMesh.frustumCulled = false;
  const lightScene = new THREE.Scene();
  lightScene.add(lightMesh);

  // ── raymarch ──
  const marchUniforms = {
    ...fxUniforms, ...volUniforms,
    uDensity: { value: densityRT.texture }, uLightGrid: { value: lightRT.texture }, uFlareGrid: { value: flareRT.texture }, uNoise: { value: noise },
    uTime: { value: 0 }, uWind: { value: wind.clone() }, uAmbient: { value: new THREE.Vector3() }, uEdge: { value: 3.4 }, uExt: { value: 0.55 }, uShadow: { value: 1.2 }, uDeep: { value: 1.0 },
  };
  const marchMat = new THREE.ShaderMaterial({
    uniforms: marchUniforms, vertexShader: MARCH_VS, fragmentShader: MARCH_FS, side: THREE.BackSide,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), marchMat);
  mesh.position.copy(bounds.getCenter(new THREE.Vector3()));
  mesh.name = 'tifo-smoke-volume';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.layers.set(FX_LAYER);

  let night = true;
  let fixedLit = false; // the fixed lights' grid is rendered once per light setting
  let densityBuilt = false;
  let prevLoSlice = 0;
  let prevHiSlice = dd - 1;
  let prevFlareT = NaN;
  let prevFlareShow = NaN;
  let prevFlareNight = true;
  let prevFlareLights = -1; // -1 forces an initial clear/draw
  const prevClear = new THREE.Color();
  const minS = DENSITY_CELL * 0.55; // a puff narrower than a cell would flicker as it crosses cells

  function renderSlices(rt: THREE.WebGL3DRenderTarget, lo: number, hi: number, cell: number, scene: THREE.Scene, slice: { value: number }) {
    for (let k = lo; k <= hi; k++) {
      slice.value = bounds!.min.y + (k + 0.5) * cell;
      renderer!.setRenderTarget(rt, k);
      renderer!.clear(true, false, false);
      renderer!.render(scene, cam);
    }
  }

  function clearSlices(rt: THREE.WebGL3DRenderTarget, lo: number, hi: number) {
    for (let k = lo; k <= hi; k++) {
      renderer!.setRenderTarget(rt, k);
      renderer!.clear(true, false, false);
    }
  }

  function update(t: number, show: number) {
    marchUniforms.uTime.value = t;

    let densityDirty = !densityBuilt;
    for (const set of sets) {
      if (set.refresh(t, show)) densityDirty = true;
    }

    let loSlice = dd;
    let hiSlice = -1;
    if (densityDirty) {
      // puffs → instance data, and track the active vertical slice span
      const P = aPuff.array as Float32Array, C = aCol.array as Float32Array;
      let o = 0;
      const minY = bounds!.min.y;
      for (const set of sets) {
        for (let k = 0; k < set.n; k++, o++) {
          const width = set.D[4 * k], alpha = Math.min(0.97, set.D[4 * k + 1]);
          // the billboard's visible disc ≈ a Gaussian of sd 0.26 × its width; its opacity through the
          // centre, 1 − exp(−τ), sets the peak extinction: τ = σ0 · sd · √(2π)
          let s = 0.26 * width;
          let sig = alpha > 0 ? -Math.log(1 - alpha) / (s * 2.5066) : 0;
          if (s < minS) { sig *= (s / minS) ** 3; s = minS; }
          const py = set.P[3 * k + 1];
          P[4 * o] = set.P[3 * k]; P[4 * o + 1] = py; P[4 * o + 2] = set.P[3 * k + 2]; P[4 * o + 3] = s;
          C[4 * o] = set.color.r; C[4 * o + 1] = set.color.g; C[4 * o + 2] = set.color.b; C[4 * o + 3] = sig;
          if (sig > 0) {
            const ext = 2.6 * s;
            const lo = Math.max(0, Math.floor((py - ext - minY) / DENSITY_CELL));
            const hi = Math.min(dd - 1, Math.floor((py + ext - minY) / DENSITY_CELL));
            if (lo < loSlice) loSlice = lo;
            if (hi > hiSlice) hiSlice = hi;
          }
        }
      }
      aPuff.needsUpdate = aCol.needsUpdate = true;
    }

    const flareKeyChanged = prevFlareLights < 0 || t !== prevFlareT || show !== prevFlareShow || night !== prevFlareNight;
    let flareDirty = false;
    if (flareKeyChanged) {
      const ls = lights(t, show).filter((l) => l.intensity > 0.001).sort((a, b) => b.intensity - a.intensity).slice(0, MAX_LIGHTS);
      ls.forEach((l, i) => {
        lightUniforms.uLight.value[i].set(l.pos.x, l.pos.y, l.pos.z, l.radius);
        lightUniforms.uLightColor.value[i].set(l.color.r * l.intensity, l.color.g * l.intensity, l.color.b * l.intensity);
      });
      lightUniforms.uLights.value = ls.length;
      // If both previous and current frames have zero flare lights, the cleared flareRT is still valid.
      flareDirty = ls.length > 0 || prevFlareLights !== 0;
      prevFlareLights = ls.length;
      prevFlareT = t;
      prevFlareShow = show;
      prevFlareNight = night;
    }

    if (!densityDirty && fixedLit && !flareDirty) return;

    const prevTarget = renderer!.getRenderTarget();
    const prevAuto = renderer!.autoClear;
    renderer!.getClearColor(prevClear);
    const prevAlpha = renderer!.getClearAlpha();
    const prevShadow = renderer!.shadowMap.autoUpdate;
    renderer!.autoClear = false;
    renderer!.shadowMap.autoUpdate = false;
    renderer!.setClearColor(0x000000, 0);
    if (densityDirty) {
      if (!densityBuilt) {
        if (loSlice > 0) clearSlices(densityRT, 0, Math.min(dd - 1, loSlice - 1));
        if (hiSlice < dd - 1) clearSlices(densityRT, Math.max(0, hiSlice + 1), dd - 1);
      } else {
        if (prevLoSlice < loSlice) clearSlices(densityRT, prevLoSlice, Math.min(prevHiSlice, loSlice - 1));
        if (prevHiSlice > hiSlice) clearSlices(densityRT, Math.max(prevLoSlice, hiSlice + 1), prevHiSlice);
      }
      if (loSlice <= hiSlice) renderSlices(densityRT, loSlice, hiSlice, DENSITY_CELL, splatScene, splatUniforms.uSliceY);
      prevLoSlice = loSlice;
      prevHiSlice = hiSlice;
      densityBuilt = true;
    }
    if (!fixedLit) {
      lightUniforms.uFlares.value = 0;
      renderSlices(lightRT, 0, ld - 1, LIGHT_CELL, lightScene, lightUniforms.uSliceY);
      fixedLit = true;
    }
    if (flareDirty) {
      if (prevFlareLights === 0) {
        clearSlices(flareRT, 0, ld - 1);
      } else {
        lightUniforms.uFlares.value = 1;
        renderSlices(flareRT, 0, ld - 1, LIGHT_CELL, lightScene, lightUniforms.uSliceY);
      }
    }
    renderer!.setRenderTarget(prevTarget);
    renderer!.setClearColor(prevClear, prevAlpha);
    renderer!.autoClear = prevAuto;
    renderer!.shadowMap.autoUpdate = prevShadow;
  }

  function setNight(n: boolean) {
    night = n;
    fixedLit = false;
    // In the scene's units a white surface under the floodlights is about 0.6 at night, 1.9 in sun
    // (render/scene.ts setLight). The footage's clouds are brighter than the stand around them: they
    // scatter light from every rig at once, not only the ones aimed at them.
    const flood = night ? 0.075 : 0.05;
    lightUniforms.uFlood.value.set(flood, flood * 0.98, flood * 0.95);
    const near = night ? 1.6 : 0.3;
    lightUniforms.uFloodNear.value.set(near * 0.95, near * 0.97, near);
    lightUniforms.uBoardColor.value.set(night ? 1.1 : 0.2, night ? 0.12 : 0.02, night ? 0.3 : 0.05);
    lightUniforms.uBowl.value.set(night ? 0.24 : 0.4, night ? 0.24 : 0.42, night ? 0.25 : 0.4);
    marchUniforms.uAmbient.value.set(night ? 0.14 : 1.6, night ? 0.14 : 1.62, night ? 0.17 : 1.7);
  }
  setNight(true);

  return {
    mesh,
    update,
    setNight,
    dispose() {
      densityRT.dispose();
      lightRT.dispose();
      flareRT.dispose();
      noise.dispose();
      splatGeo.dispose();
      quad.dispose();
      splatMat.dispose();
      lightMat.dispose();
      lightMesh.geometry.dispose();
    },
  };
}
