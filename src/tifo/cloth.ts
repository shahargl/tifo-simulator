/**
 * Cloth for tifo banners. A banner mesh (tools/tifo/extract_banner.py) is the measured shape of the
 * sheet; this material makes it read as fabric from any distance and any side:
 *
 *  - shape: on top of the measured surface, the vertical folds a hung sheet falls into, a slow
 *    billow in the wind, and a jiggle along the edge the fans hold (mesh `support` = 1 there).
 *    Displaced in the vertex shader, normals corrected analytically, so it costs nothing per frame.
 *  - surface: a fabric normal map in real metres (sheet coordinates `st`): crinkle, and the seams
 *    of the strips a tifo is sewn from. Sheen for the soft highlight of synthetic cloth.
 *  - back: painted cloth seen from behind is plain white with the paint bleeding through, faintly
 *    and mirrored — not the artwork again.
 *
 * The artwork texture is reflectance (the night light already levelled out by the extractor), so
 * the scene's own lights do all the lighting: no emission.
 */
import * as THREE from 'three';

export interface ClothOptions {
  /** Depth of the static hanging folds, m. */
  folds?: number;
  /** Amplitude of the wind billow, m. */
  billow?: number;
  /** Width of the sewn strips, m (0 = no seams). */
  stripM?: number;
  /** Seams run along s (horizontal strips) or along t (vertical strips). */
  seams?: 'horizontal' | 'vertical';
}

let fabricNormal: THREE.Texture | null = null;

/** Tileable fabric normal map, one tile = two sewn strips: crinkle (ridged value noise) and two seams. */
function fabricNormalMap(): THREE.Texture {
  if (fabricNormal) return fabricNormal;
  const N = 512;
  const h = new Float32Array(N * N);
  // tileable value noise, a few octaves
  const rnd = (x: number, y: number, p: number) => {
    x = ((x % p) + p) % p;
    y = ((y % p) + p) % p;
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(p, 2246822519);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (u: number, v: number, p: number) => {
    const x = u * p, y = v * p;
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = rnd(xi, yi, p), b = rnd(xi + 1, yi, p), c = rnd(xi, yi + 1, p), d = rnd(xi + 1, yi + 1, p);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const u = i / N, v = j / N;
      // crinkle: sharp-ish creases from ridged noise, mostly fine
      let c = 0;
      for (const [p, a] of [[6, 0.5], [13, 0.3], [29, 0.2], [61, 0.12]] as const) c += a * (1 - Math.abs(2 * noise(u, v, p) - 1));
      // two seams across the tile: a raised, double-stitched ridge (widths for 2 m strips)
      const sv = Math.min(Math.abs(v - 0.25), Math.abs(v - 0.75)) * 4; // ~metres from the seam
      const seam = Math.exp(-((sv / 0.012) ** 2)) * 0.9 + Math.exp(-(((sv - 0.02) / 0.006) ** 2)) * 0.35;
      h[j * N + i] = c * 0.6 + seam;
    }
  const data = new Uint8Array(N * N * 4);
  const k = 2.2; // height → slope
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const hx = h[j * N + ((i + 1) % N)] - h[j * N + ((i + N - 1) % N)];
      const hy = h[((j + 1) % N) * N + i] - h[((j + N - 1) % N) * N + i];
      const nx = -hx * k, ny = -hy * k, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const o = (j * N + i) * 4;
      data[o] = Math.round((nx / l * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny / l * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz / l * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  fabricNormal = t;
  return t;
}

export interface Cloth {
  material: THREE.MeshPhysicalMaterial;
  /** For the mesh's customDepthMaterial (spotlight shadow maps). */
  depth: THREE.MeshDepthMaterial;
  /** For the AO pass (render/scene.ts setAOStandIn). */
  ao: THREE.MeshNormalMaterial;
  setTime(t: number): void;
  setNight(night: boolean): void;
}

/** Displacement of the sheet along its normal at sheet point st (metres); held = 1 along the fans' edge.
 *  Needs attributes aSt (sheet coordinates, m) and aSupport. */
const CLOTH_GLSL = /* glsl */ `
uniform float uTime, uFolds, uBillow;
uniform vec3 uTs, uTt;
attribute vec2 aSt;
attribute float aSupport;
float clothD(vec2 st, float held) {
  float s = st.x, t = st.y;
  float free = 1.0 - held;
  // static vertical folds of a hung sheet, irregular spacing, deeper toward the free edge
  float f = sin(s * 2.3 + 1.4 * sin(s * 0.41)) * 0.6 + sin(s * 5.1 + 2.0) * 0.25 + sin(s * 0.9 + 0.5) * 0.4;
  float fold = uFolds * f * (0.55 + 0.45 * free);
  // slow billow: two travelling waves, mostly where the sheet hangs free
  float b = sin(uTime * 0.55 + s * 0.21 + t * 0.13) * sin(uTime * 0.37 + t * 0.29 - s * 0.07);
  b += 0.35 * sin(uTime * 1.1 + s * 0.6 - t * 0.4);
  float bil = uBillow * b * free;
  // the edge in the fans' hands: quick small jiggle
  float jig = held * 0.06 * sin(uTime * 6.0 + s * 1.9) * sin(uTime * 3.7 + s * 0.7);
  return fold + bil + jig;
}`;

/**
 * @param art  the banner's RGBA artwork (alpha = the sheet's outline)
 * @param ts   world direction of increasing s (across the sheet) and of increasing t (up the sheet),
 *             for the analytic normal of the displacement
 */
export function makeCloth(art: THREE.Texture, ts: { s: THREE.Vector3; t: THREE.Vector3 }, opts: ClothOptions = {}): Cloth {
  const folds = opts.folds ?? 0.12;
  const billow = opts.billow ?? 0.22;
  const strip = opts.stripM ?? 2;
  const normal = fabricNormalMap().clone();
  normal.channel = 1; // sheet coordinates in metres (attribute uv1 = st, same as aSt)
  // the tile carries two seams: one tile = two strips
  const rep = 1 / (2 * Math.max(strip, 0.01));
  normal.repeat.set(rep, rep);
  if (opts.seams === 'vertical') normal.rotation = Math.PI / 2;
  normal.needsUpdate = true;

  const material = new THREE.MeshPhysicalMaterial({
    map: art,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0,
    sheen: 0.55,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color('#ffffff'),
    normalMap: normal,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });
  const uniforms = {
    uTime: { value: 0 },
    uFolds: { value: folds },
    uBillow: { value: billow },
    uTs: { value: ts.s.clone().normalize() },
    uTt: { value: ts.t.clone().normalize() },
    uBackGlow: { value: 0.05 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CLOTH_GLSL}`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float cD = clothD(aSt, aSupport);
        float cDs = (clothD(aSt + vec2(0.05, 0.0), aSupport) - cD) / 0.05;
        float cDt = (clothD(aSt + vec2(0.0, 0.05), aSupport) - cD) / 0.05;
        vec3 cN0 = objectNormal;
        objectNormal = normalize(objectNormal - cDs * uTs - cDt * uTt);`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n        transformed += cN0 * cD;`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBackGlow;').replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      // The back of a painted sheet: white cloth, the paint bleeding through faintly — and glowing
      // with the floodlight that comes through the thin fabric, darker where the paint is.
      if (!gl_FrontFacing) {
        float paint = 1.0 - dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(vec3(0.82, 0.81, 0.79), diffuseColor.rgb, 0.16);
        totalEmissiveRadiance += uBackGlow * vec3(1.0, 0.96, 0.9) * (1.0 - 0.85 * paint);
      }`,
    );
  };
  // Shadow maps must see the same displaced, cut-out sheet, or it shadows itself in stripes.
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: art, alphaTest: 0.5, side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CLOTH_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n        transformed += normal * clothD(aSt, aSupport);`);
  };
  depth.customProgramCacheKey = () => 'tifo-cloth-depth-v1';
  // AO normal pass stand-in (render/scene.ts setAOStandIn): view normals of the same shaped, cut-out sheet
  const ao = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  ao.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uArt: { value: art } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CLOTH_GLSL}\nvarying vec2 vArtUv;`)
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        float cD = clothD(aSt, aSupport);
        float cDs = (clothD(aSt + vec2(0.05, 0.0), aSupport) - cD) / 0.05;
        float cDt = (clothD(aSt + vec2(0.0, 0.05), aSupport) - cD) / 0.05;
        vec3 cN0 = objectNormal;
        objectNormal = normalize(objectNormal - cDs * uTs - cDt * uTt);
        vArtUv = uv;`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n        transformed += cN0 * cD;`);
    shader.fragmentShader = shader.fragmentShader.replace(
      'void main() {',
      `uniform sampler2D uArt;\nvarying vec2 vArtUv;\nvoid main() {\n  if (texture2D(uArt, vArtUv).a < 0.5) discard;`,
    );
  };
  ao.customProgramCacheKey = () => 'tifo-cloth-ao-v1';
  material.customProgramCacheKey = () => 'tifo-cloth-v3';
  return {
    material,
    depth,
    ao,
    setTime: (t) => (uniforms.uTime.value = t),
    // light coming through from the front: strong under floodlights, a little in daylight
    setNight: (night) => (uniforms.uBackGlow.value = night ? 0.22 : 0.05),
  };
}

/** World directions of increasing s and t on a banner mesh: least-squares fit of position ~ st. */
export function sheetAxes(positions: ArrayLike<number>, st: ArrayLike<number>): { s: THREE.Vector3; t: THREE.Vector3 } {
  // fit P = P0 + s*A + t*B (3 independent 3-variable regressions)
  const n = st.length / 2;
  let Ss = 0, St = 0, Sss = 0, Stt = 0, Sst = 0;
  const Sp = [0, 0, 0], Ssp = [0, 0, 0], Stp = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const s = st[2 * i], t = st[2 * i + 1];
    Ss += s; St += t; Sss += s * s; Stt += t * t; Sst += s * t;
    for (let k = 0; k < 3; k++) {
      const p = positions[3 * i + k];
      Sp[k] += p; Ssp[k] += s * p; Stp[k] += t * p;
    }
  }
  // normal equations for [P0, A, B]
  const M = new THREE.Matrix3().set(n, Ss, St, Ss, Sss, Sst, St, Sst, Stt).invert();
  const A = new THREE.Vector3(), B = new THREE.Vector3();
  const e = M.elements; // column-major
  for (let k = 0; k < 3; k++) {
    const r = [Sp[k], Ssp[k], Stp[k]];
    const row = (i: number) => e[i] * r[0] + e[i + 3] * r[1] + e[i + 6] * r[2];
    A.setComponent(k, row(1));
    B.setComponent(k, row(2));
  }
  return { s: A.normalize(), t: B.normalize() };
}
