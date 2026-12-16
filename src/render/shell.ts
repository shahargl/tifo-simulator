import * as THREE from 'three';
import type { EnvelopeSpec, StadiumSpec } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** White skin with the tile joints seen on the real facade. */
function skinMaterial(color: string): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.0, side: THREE.DoubleSide, flatShading: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float u = (vWPos.x * 0.8 + vWPos.z * 0.6);
        float jx = abs(fract(u / 2.4) - 0.5);
        float jy = abs(fract(vWPos.y / 1.2) - 0.5);
        float joint = smoothstep(0.47, 0.5, max(jx, jy));
        diffuseColor.rgb *= 1.0 - 0.07 * joint;`,
      );
  };
  return m;
}

export function buildShell(spec: StadiumSpec, store: SeatStore) {
  const env = spec.envelope as Required<Omit<EnvelopeSpec, 'roof'>>;
  const group = new THREE.Group();
  group.name = 'envelope';
  const G = env.outline;
  const n = G.length;

  // For each outline vertex: how far out and how high the seats reach in its direction.
  const reach = G.map(([gx, gz]) => {
    const a0 = Math.atan2(gz, gx);
    let r = 0;
    let y = 0;
    for (let i = 0; i < store.count; i += 3) {
      const x = store.position[i * 3];
      const z = store.position[i * 3 + 2];
      let da = Math.atan2(z, x) - a0;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) > 0.11) continue;
      r = Math.max(r, Math.hypot(x, z));
      y = Math.max(y, store.position[i * 3 + 1]);
    }
    return { r, y };
  });
  // fill gaps and smooth once
  for (let i = 0; i < n; i++) if (reach[i].r === 0) reach[i] = { ...reach[(i + n - 1) % n] };
  const sm = reach.map((v, i) => {
    const a = reach[(i + n - 1) % n];
    const b = reach[(i + 1) % n];
    return { r: (a.r + 2 * v.r + b.r) / 4, y: Math.max(v.y, (a.y + b.y) / 2) };
  });

  const sideW = (x: number, z: number) => smooth(0.45, 0.82, Math.abs(z) / Math.hypot(x, z));
  const ring = (inset: (i: number) => number, height: (i: number) => number) =>
    G.map(([x, z], i) => {
      const r = Math.hypot(x, z);
      const k = (r - inset(i)) / r;
      return new THREE.Vector3(x * k, height(i), z * k);
    });

  const soffit = ring(() => env.soffitInset, () => env.soffitHeight);
  const girdle = ring(
    () => 0,
    (i) => {
      const [x, z] = G[i];
      const w = sideW(x, z);
      return env.girdleHeight.ends + (env.girdleHeight.sides - env.girdleHeight.ends) * w + (i % 2 ? env.girdleHeight.zigzag : -env.girdleHeight.zigzag);
    },
  );
  const crown = G.map(([x, z], i) => {
    const r = Math.hypot(x, z);
    const rc = Math.min(r - 2.5, sm[i].r + 1.3);
    const w = sideW(x, z);
    const base = env.crownHeight.ends + (env.crownHeight.sides - env.crownHeight.ends) * w;
    const h = Math.max(base, sm[i].y + 1.0 + env.crownClearance);
    return new THREE.Vector3((x * rc) / r, h, (z * rc) / r);
  });
  // Containment pass: the crown is a coarse polygon, so its straight edges can cut through the
  // rake between vertices. Push every edge out until no seat lies outside it, and lift both ends
  // above the highest seat in that sector.
  const ang = crown.map((v) => Math.atan2(v.z, v.x));
  const margin = 1.2;
  for (let pass = 0; pass < 4; pass++) {
    const scale = new Array(n).fill(1);
    const lift = crown.map((v) => v.y);
    for (let i = 0; i < store.count; i += 2) {
      const x = store.position[i * 3];
      const z = store.position[i * 3 + 2];
      const a = Math.atan2(z, x);
      let k = -1;
      for (let j = 0; j < n; j++) {
        const a0 = ang[j];
        let span = ang[(j + 1) % n] - a0;
        span = Math.atan2(Math.sin(span), Math.cos(span));
        let d = a - a0;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if ((span >= 0 && d >= 0 && d <= span) || (span < 0 && d <= 0 && d >= span)) {
          k = j;
          break;
        }
      }
      if (k < 0) continue;
      const A = crown[k];
      const B = crown[(k + 1) % n];
      // ray from origin along (x,z) hits edge AB at distance t
      const r = Math.hypot(x, z);
      const ux = x / r;
      const uz = z / r;
      const ex = B.x - A.x;
      const ez = B.z - A.z;
      const den = ux * ez - uz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = (A.x * ez - A.z * ex) / den;
      if (t > 0 && r + margin > t) {
        const f = (r + margin) / t;
        scale[k] = Math.max(scale[k], f);
        scale[(k + 1) % n] = Math.max(scale[(k + 1) % n], f);
      }
      const yTop = store.position[i * 3 + 1] + 1.0 + env.crownClearance;
      lift[k] = Math.max(lift[k], yTop);
      lift[(k + 1) % n] = Math.max(lift[(k + 1) % n], yTop);
    }
    let moved = false;
    crown.forEach((v, j) => {
      const [gx, gz] = G[j];
      const rMax = Math.hypot(gx, gz) - 0.3;
      const rNew = Math.min(rMax, Math.hypot(v.x, v.z) * scale[j]);
      const k = rNew / Math.hypot(v.x, v.z);
      if (k > 1.0001 || lift[j] > v.y + 0.01) moved = true;
      v.set(v.x * k, lift[j], v.z * k);
    });
    if (!moved) break;
  }
  const ceilingIn = ring(() => env.groundFloorInset, () => env.soffitHeight);

  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const band = (lo: THREE.Vector3[], hi: THREE.Vector3[], alt: boolean) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (alt && i % 2) {
        tri(lo[i], lo[j], hi[i]);
        tri(lo[j], hi[j], hi[i]);
      } else {
        tri(lo[i], lo[j], hi[j]);
        tri(lo[i], hi[j], hi[i]);
      }
    }
  };
  band(soffit, girdle, true); // lower facets flare out
  band(girdle, crown, false); // upper facets lean in
  const skin = new THREE.BufferGeometry();
  skin.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  skin.computeVertexNormals();
  const skinMesh = new THREE.Mesh(skin, skinMaterial(env.colors.skin));
  skinMesh.castShadow = true;
  skinMesh.receiveShadow = true;
  group.add(skinMesh);

  // inner wall: crown down to the ground, behind the last rows (the white wave seen from inside)
  const ipos: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = crown[i];
    const b = crown[(i + 1) % n];
    ipos.push(a.x, 0, a.z, b.x, 0, b.z, b.x, b.y, b.z, a.x, 0, a.z, b.x, b.y, b.z, a.x, a.y, a.z);
  }
  const inner = new THREE.BufferGeometry();
  inner.setAttribute('position', new THREE.Float32BufferAttribute(ipos, 3));
  inner.computeVertexNormals();
  const innerMesh = new THREE.Mesh(inner, new THREE.MeshStandardMaterial({ color: env.colors.interior ?? '#efeeea', roughness: 0.7, side: THREE.DoubleSide }));
  innerMesh.receiveShadow = true;
  innerMesh.castShadow = true;
  group.add(innerMesh);

  // soffit ceiling under the overhang
  const cpos: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cpos.push(soffit[i].x, soffit[i].y, soffit[i].z, ceilingIn[i].x, ceilingIn[i].y, ceilingIn[i].z, ceilingIn[j].x, ceilingIn[j].y, ceilingIn[j].z);
    cpos.push(soffit[i].x, soffit[i].y, soffit[i].z, ceilingIn[j].x, ceilingIn[j].y, ceilingIn[j].z, soffit[j].x, soffit[j].y, soffit[j].z);
  }
  const ceil = new THREE.BufferGeometry();
  ceil.setAttribute('position', new THREE.Float32BufferAttribute(cpos, 3));
  ceil.computeVertexNormals();
  group.add(new THREE.Mesh(ceil, new THREE.MeshStandardMaterial({ color: env.colors.soffit, roughness: 0.8, side: THREE.DoubleSide })));

  // ground floor: dark glazing / grating wall
  const ground = ring(() => env.groundFloorInset, () => 0);
  const gpos: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = ground[i];
    const b = ground[(i + 1) % n];
    gpos.push(a.x, 0, a.z, b.x, 0, b.z, b.x, env.soffitHeight, b.z, a.x, 0, a.z, b.x, env.soffitHeight, b.z, a.x, env.soffitHeight, a.z);
  }
  const gf = new THREE.BufferGeometry();
  gf.setAttribute('position', new THREE.Float32BufferAttribute(gpos, 3));
  gf.computeVertexNormals();
  group.add(new THREE.Mesh(gf, new THREE.MeshStandardMaterial({ color: env.colors.glazing, roughness: 0.25, metalness: 0.4, side: THREE.DoubleSide })));

  // balcony slab + rail running round the first floor
  const balIn = ring(() => env.groundFloorInset, () => env.balcony.height);
  const balOut = ring(() => env.groundFloorInset - env.balcony.depth, () => env.balcony.height);
  const bpos: number[] = [];
  const rpos: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    for (const dy of [0, -0.4]) {
      const a = balIn[i].clone().setY(balIn[i].y + dy);
      const b = balOut[i].clone().setY(balOut[i].y + dy);
      const c = balOut[j].clone().setY(balOut[j].y + dy);
      const d = balIn[j].clone().setY(balIn[j].y + dy);
      bpos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    }
    const a = balOut[i];
    const b = balOut[j];
    bpos.push(a.x, a.y - 0.4, a.z, b.x, b.y - 0.4, b.z, b.x, b.y, b.z, a.x, a.y - 0.4, a.z, b.x, b.y, b.z, a.x, a.y, a.z);
    rpos.push(a.x, a.y, a.z, b.x, b.y, b.z, b.x, b.y + 1.1, b.z, a.x, a.y, a.z, b.x, b.y + 1.1, b.z, a.x, a.y + 1.1, a.z);
  }
  const bal = new THREE.BufferGeometry();
  bal.setAttribute('position', new THREE.Float32BufferAttribute(bpos, 3));
  bal.computeVertexNormals();
  const balMesh = new THREE.Mesh(bal, new THREE.MeshStandardMaterial({ color: env.colors.columns, roughness: 0.6, side: THREE.DoubleSide }));
  balMesh.castShadow = true;
  group.add(balMesh);
  const rail = new THREE.BufferGeometry();
  rail.setAttribute('position', new THREE.Float32BufferAttribute(rpos, 3));
  rail.computeVertexNormals();
  group.add(new THREE.Mesh(rail, new THREE.MeshStandardMaterial({ color: '#d8dde0', transparent: true, opacity: 0.35, metalness: 0.6, roughness: 0.3, side: THREE.DoubleSide, depthWrite: false })));

  // colonnade: white round columns under the soffit
  const colRing = ring(() => env.colonnade.inset, () => 0);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = colRing[i];
    const b = colRing[(i + 1) % n];
    const len = a.distanceTo(b);
    const k = Math.max(1, Math.round(len / env.colonnade.spacing));
    for (let s = 0; s < k; s++) pts.push(a.clone().lerp(b, s / k));
  }
  const colGeo = new THREE.CylinderGeometry(env.colonnade.diameter / 2, env.colonnade.diameter / 2, env.soffitHeight, 20);
  colGeo.translate(0, env.soffitHeight / 2, 0);
  const cols = new THREE.InstancedMesh(colGeo, new THREE.MeshStandardMaterial({ color: env.colors.columns, roughness: 0.45 }), pts.length);
  const m = new THREE.Matrix4();
  pts.forEach((p, i) => cols.setMatrixAt(i, m.makeTranslation(p.x, 0, p.z)));
  cols.castShadow = true;
  cols.receiveShadow = true;
  group.add(cols);
  return Object.assign(group, {crown});
}
