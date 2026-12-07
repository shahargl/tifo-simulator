import * as THREE from 'three';

/**
 * Where the camera may go.
 *
 * The stadium is measured once from above (and the overhangs also from below) into height maps.
 * Every frame, the camera is kept clear of solid structure, and its line of sight to the orbit
 * point is kept clear too: dolly out from a low seat in the Gate 4–5 end and the camera climbs the
 * rake and rises over the top of the stand. Without this it would pass straight through the stand
 * and out of the back of the building's shell.
 *
 * Objects take part through their `userData`:
 *   cameraSolid: false: ignored (see-through trusses, light heads)
 *   cameraOverhang: true: an overhang the camera may pass under (the roof canopy)
 * Everything else under the given roots is solid from its top down to the ground.
 */
export interface CameraBounds {
  /** Height of the top of solid structure at (x, z). */
  ground(x: number, z: number): number;
  /** Bottom and top of an overhang above (x, z), or null where there is none. */
  overhang(x: number, z: number): [number, number] | null;
  /** Move `target` and `camera` (in place) so that the camera is clear and can see the target. True if anything moved. */
  constrain(camera: THREE.Vector3, target: THREE.Vector3): boolean;
  /**
   * Inside the stadium, as a spectator could be: within the bowl's footprint (the rim, `margin` m
   * in), no higher than the rim's crown there, and not up on top of an overhang. Stand views keep
   * the camera here (render/scene.ts, interior navigation).
   */
  interior(p: THREE.Vector3, margin?: number): boolean;
  /** In solid structure, or too close to it to show anything but its inside. */
  solid(p: THREE.Vector3): boolean;
}

const CAM_CLEAR = 1.6; // camera above seat backs / roofs: over a standing fan's head
const CAM_CLEAR_BELOW = 0.8; // camera below an overhang's underside
const LINE_CLEAR = 0.4; // the line of sight passes this far above structure
const TARGET_CLEAR = 0.5; // the orbit point rests at least this far above structure
const NEAR_SKIP = 3; // structure this close to the orbit point does not block the view of it
const STEP = 0.5; // sight-line sample spacing, m
/**
 * Seeing the orbit point is not enough: from just outside a stand's rim it sits on the wall's edge
 * with the frame below it all wall. When the camera is outside the rim and the orbit point is in the
 * bowl, a line this far below the line of sight must clear the building too, until it is over the bowl.
 */
const RIM_RAY_FAR = (6 * Math.PI) / 180; // seen from afar the building is part of the picture
const RIM_RAY_NEAR = (16 * Math.PI) / 180; // right behind it, it would fill the frame
const RIM_RAY_RANGE = 150; // m from the rim over which the angle eases from near to far

interface Grid {
  w: number;
  h: number;
  /** pixel = ax*x + bx*z + cx (columns), ay*x + by*z + cy (rows) */
  map: [number, number, number, number, number, number];
  val: Float32Array;
  hit: Uint8Array;
}

const VERT = /* glsl */ `
varying float vY;
void main() {
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
  p = instanceMatrix * p;
  #endif
  vec4 w = modelMatrix * p;
  vY = w.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = /* glsl */ `
varying float vY;
void main() { gl_FragColor = vec4(vY, 0.0, 0.0, 1.0); }`;

function render(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  roots: THREE.Object3D[],
  include: (o: THREE.Object3D) => boolean,
  half: number,
  cell: number,
  fromBelow: boolean,
): Grid {
  const n = Math.round((2 * half) / cell);
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 3000);
  if (fromBelow) {
    cam.position.set(0, -200, 0);
    cam.up.set(0, 0, 1);
  } else {
    cam.position.set(0, 1500, 0);
    cam.up.set(0, 0, -1);
  }
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();

  // affine (x, z) → pixel, read off the camera itself so both orientations share one code path
  const px = (x: number, z: number) => {
    const v = new THREE.Vector3(x, 0, z).project(cam);
    return [((v.x + 1) / 2) * n - 0.5, ((v.y + 1) / 2) * n - 0.5];
  };
  const o = px(0, 0);
  const ex = px(1, 0);
  const ez = px(0, 1);
  const map: Grid['map'] = [ex[0] - o[0], ez[0] - o[0], o[0], ex[1] - o[1], ez[1] - o[1], o[1]];

  // show only what takes part
  const vis = new Map<THREE.Object3D, boolean>();
  scene.traverse((ob) => {
    vis.set(ob, ob.visible);
    if (ob !== scene) ob.visible = false;
  });
  const show = (ob: THREE.Object3D) => {
    ob.visible = vis.get(ob) !== false && ob.userData.cameraSolid !== false && include(ob);
    if (ob.visible) for (const c of ob.children) show(c);
  };
  for (const r of roots) {
    for (let a = r.parent; a && a !== scene; a = a.parent) a.visible = true;
    show(r);
  }

  const rt = new THREE.WebGLRenderTarget(n, n, { type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
  const prev = { target: renderer.getRenderTarget(), override: scene.overrideMaterial, bg: scene.background, color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), shadow: renderer.shadowMap.autoUpdate };
  scene.overrideMaterial = mat;
  scene.background = null;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(scene, cam);
  const buf = new Float32Array(n * n * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, n, n, buf);
  renderer.setRenderTarget(prev.target);
  renderer.setClearColor(prev.color, prev.alpha);
  scene.overrideMaterial = prev.override;
  scene.background = prev.bg;
  renderer.shadowMap.autoUpdate = prev.shadow;
  rt.dispose();
  mat.dispose();
  for (const [ob, v] of vis) ob.visible = v;

  const val = new Float32Array(n * n);
  const hit = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    hit[i] = buf[i * 4 + 3] > 0.5 ? 1 : 0;
    val[i] = hit[i] ? buf[i * 4] : 0;
  }
  return { w: n, h: n, map, val, hit };
}

/** Morphological max (or min) over a (2r+1)² window, restricted to hit cells. */
function filter(g: Grid, r: number, max: boolean): Grid {
  const { w, h, val, hit } = g;
  const out = new Float32Array(val.length);
  const oh = new Uint8Array(hit.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = max ? -Infinity : Infinity;
      let any = 0;
      for (let dy = -r; dy <= r; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const k = yy * w + xx;
          if (!hit[k]) continue;
          any = 1;
          v = max ? Math.max(v, val[k]) : Math.min(v, val[k]);
        }
      }
      oh[y * w + x] = any;
      out[y * w + x] = any ? v : 0;
    }
  return { ...g, val: out, hit: oh };
}

function pixel(g: Grid, x: number, z: number): [number, number] {
  const m = g.map;
  return [m[0] * x + m[1] * z + m[2], m[3] * x + m[4] * z + m[5]];
}
function inside(g: Grid, u: number, v: number) {
  return u >= 0 && v >= 0 && u <= g.w - 1 && v <= g.h - 1;
}
function bilinear(g: Grid, u: number, v: number) {
  const x0 = Math.min(g.w - 2, Math.floor(u));
  const y0 = Math.min(g.h - 2, Math.floor(v));
  const fx = u - x0;
  const fy = v - y0;
  const k = y0 * g.w + x0;
  const a = g.val[k] + (g.val[k + 1] - g.val[k]) * fx;
  const b = g.val[k + g.w] + (g.val[k + g.w + 1] - g.val[k + g.w]) * fx;
  return a + (b - a) * fy;
}

/**
 * Measure the stadium. `roots` are the solid parts of the scene (stands, shell, pitch, buildings…);
 * the crowd, tifo and sky are left out. `bowl` are the stadium's own parts, whose highest ring is
 * the rim. `half` is the half-size of the detailed map around the stadium (centred on the pitch);
 * a coarse map covers the city out to `farHalf`.
 */
export function buildCameraBounds(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  roots: THREE.Object3D[],
  { half = 130, cell = 0.5, farHalf = 700, farCell = 2, bowl }: { half?: number; cell?: number; farHalf?: number; farCell?: number; bowl?: THREE.Object3D[] } = {},
): CameraBounds {
  const solid = (o: THREE.Object3D) => !o.userData.cameraOverhang;
  const overhangOnly = (o: THREE.Object3D) => {
    // an overhang, or a group holding one (its parents must render for it to render)
    let has = false;
    o.traverse((c) => (has ||= !!c.userData.cameraOverhang));
    for (let a: THREE.Object3D | null = o; a; a = a.parent) if (a.userData.cameraOverhang) return true;
    return has;
  };
  // seat backs and tread edges are finer than a cell: take the highest point around each cell
  const near = filter(render(renderer, scene, roots, solid, half, cell, false), 1, true);
  const far = filter(render(renderer, scene, roots, solid, farHalf, farCell, false), 1, true);
  const ohTop = filter(render(renderer, scene, roots, overhangOnly, half, cell, false), 2, true);
  const ohBot = filter(render(renderer, scene, roots, overhangOnly, half, cell, true), 2, false);
  const hasOverhang = ohTop.hit.some((v) => v);

  // The rim: in each direction from the pitch centre, where the bowl's own structure is highest.
  const RIM_N = 720;
  let rimR: Float32Array | null = null;
  let rimH: Float32Array | null = null;
  if (bowl?.length) {
    const g = render(renderer, scene, bowl, solid, half, cell, false);
    rimR = new Float32Array(RIM_N);
    rimH = new Float32Array(RIM_N);
    for (let i = 0; i < RIM_N; i++) {
      const a = (i / RIM_N) * Math.PI * 2;
      let best = 0;
      let bestR = 0;
      for (let r = 0; r < half; r += cell) {
        const [u, v] = pixel(g, r * Math.cos(a), r * Math.sin(a));
        if (!inside(g, u, v)) break;
        const h = bilinear(g, u, v);
        if (h > best) {
          best = h;
          bestR = r;
        }
      }
      rimR[i] = bestR;
      rimH[i] = best;
    }
  }
  const rimIndex = (x: number, z: number) => {
    const a = Math.atan2(z, x);
    return Math.round(((a < 0 ? a + Math.PI * 2 : a) / (Math.PI * 2)) * RIM_N) % RIM_N;
  };
  function inBowl(x: number, z: number, margin = 0.5) {
    if (!rimR) return false;
    return Math.hypot(x, z) < rimR[rimIndex(x, z)] - margin;
  }
  const CROWN_ALLOW = 2.5; // a camera may stand at the top of the back row, eyes a little over the crown
  function interior(p: THREE.Vector3, margin = 1.0) {
    if (!rimR || !rimH) return true;
    const i = rimIndex(p.x, p.z);
    if (Math.hypot(p.x, p.z) >= rimR[i] - margin || p.y > rimH[i] + CROWN_ALLOW) return false;
    const oh = overhang(p.x, p.z);
    return !(oh && p.y > oh[0] - CAM_CLEAR_BELOW * 0.5);
  }
  function solidAt(p: THREE.Vector3) {
    if (p.y < ground(p.x, p.z) + 0.3) return true;
    const oh = overhang(p.x, p.z);
    return !!oh && p.y > oh[0] - 0.2 && p.y < oh[1] + 0.2;
  }

  function ground(x: number, z: number) {
    let [u, v] = pixel(near, x, z);
    if (inside(near, u, v)) return bilinear(near, u, v);
    [u, v] = pixel(far, x, z);
    if (inside(far, u, v)) return bilinear(far, u, v);
    return 0;
  }
  function overhang(x: number, z: number): [number, number] | null {
    if (!hasOverhang) return null;
    const [u, v] = pixel(ohTop, x, z);
    if (!inside(ohTop, u, v)) return null;
    const k = Math.round(v) * ohTop.w + Math.round(u);
    if (!ohTop.hit[k]) return null;
    const [ub, vb] = pixel(ohBot, x, z);
    const kb = Math.round(vb) * ohBot.w + Math.round(ub);
    const lo = ohBot.hit[kb] ? ohBot.val[kb] : ohTop.val[k];
    return [Math.min(lo, ohTop.val[k]), ohTop.val[k]];
  }

  // a target's lowest allowed height: above everything within NEAR_SKIP of it
  function targetFloor(x: number, z: number) {
    let g = ground(x, z);
    for (let a = 0; a < 8; a++) {
      const r = NEAR_SKIP;
      g = Math.max(g, ground(x + r * Math.cos((a * Math.PI) / 4), z + r * Math.sin((a * Math.PI) / 4)));
    }
    return g + TARGET_CLEAR;
  }

  const bans: [number, number][] = [];
  function constrain(P: THREE.Vector3, T: THREE.Vector3): boolean {
    let moved = false;
    // the orbit point never sinks into a stand
    const tf = targetFloor(T.x, T.z);
    const oh0 = overhang(T.x, T.z);
    if (T.y < tf && !(oh0 && T.y < oh0[0])) {
      const dy = tf - T.y;
      T.y += dy;
      P.y += dy;
      moved = true;
    }

    const dx = P.x - T.x;
    const dz = P.z - T.z;
    const L = Math.hypot(dx, dz);
    bans.length = 0;
    let lo = ground(P.x, P.z) + CAM_CLEAR;
    const ohP = overhang(P.x, P.z);
    if (ohP) bans.push([ohP[0] - CAM_CLEAR_BELOW, ohP[1] + CAM_CLEAR]);
    const n = Math.ceil(L / STEP);
    for (let i = 1; i < n; i++) {
      const s = i / n;
      if (s * L < NEAR_SKIP) continue;
      const qx = T.x + dx * s;
      const qz = T.z + dz * s;
      // h(s) = T.y + s·(y − T.y) must clear what stands at q
      lo = Math.max(lo, T.y + (ground(qx, qz) + LINE_CLEAR - T.y) / s);
      const oh = overhang(qx, qz);
      if (oh) bans.push([T.y + (oh[0] - LINE_CLEAR - T.y) / s, T.y + (oh[1] + LINE_CLEAR - T.y) / s]);
    }
    let y = Math.max(P.y, lo);
    const merged: [number, number][] = [];
    if (bans.length) {
      bans.sort((a, b) => a[0] - b[0]);
      for (const b of bans) {
        const last = merged[merged.length - 1];
        if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
        else merged.push([b[0], b[1]]);
      }
      for (const [a, b] of merged)
        if (y > a && y < b) {
          // nearest way out: over the overhang, or back under it if there is room
          y = a >= lo && P.y - a < b - P.y ? a : b;
          break;
        }
    }
    const rim = overRim(P.x, P.z, T, L);
    if (rim > y) {
      y = rim;
      for (const [a0, b0] of merged) if (y > a0 && y < b0) y = b0;
    }
    if (y !== P.y) {
      P.y = y;
      moved = true;
    }
    return moved;
  }

  /** Lowest camera height (at cx, cz) from which the rim line clears the building; -Infinity if it does not apply. */
  function overRim(cx: number, cz: number, T: THREE.Vector3, L: number) {
    if (!rimR || L < NEAR_SKIP || !inBowl(T.x, T.z) || inBowl(cx, cz)) return -Infinity;
    const ux = (T.x - cx) / L;
    const uz = (T.z - cz) / L;
    let dIn = STEP;
    while (dIn < L && !inBowl(cx + ux * dIn, cz + uz * dIn)) dIn += STEP;
    const k = Math.min(1, dIn / RIM_RAY_RANGE);
    const low = T.y - L * Math.tan(RIM_RAY_NEAR + (RIM_RAY_FAR - RIM_RAY_NEAR) * k); // where the rim line meets the orbit point's vertical
    let need = -Infinity;
    for (let d = STEP; d < dIn; d += STEP) {
      // h(d) = y + (low − y)·d/L ≥ ground + clearance
      const f = d / L;
      need = Math.max(need, (ground(cx + ux * d, cz + uz * d) + LINE_CLEAR - low * f) / (1 - f));
    }
    return need;
  }

  return { ground, overhang, constrain, interior, solid: solidAt };
}
