import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PlinthSpec, Vec2 } from '../spec/types';
import { Members } from './structures';

type Emissive = { material: THREE.MeshStandardMaterial; day: number; night: number; golden: number };

const RISER = 0.165;
const LANDING = 2.4;
const RAIL = 1.0;

/** A quad from four corners, both faces drawn. */
function quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, a, c, d].flatMap((v) => [v.x, v.y, v.z]), 3));
  g.computeVertexNormals();
  return g;
}

function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

/**
 * The raised concourse deck round the stadium (envelope.plinth): its top with the building cut out
 * (`hole`, the glazed ground floor's line), walls where the plaza lies below, banks where the
 * ground rises to it, and straight stairs down to the plaza with lanes of handrails.
 */
export function buildPlinth(p: PlinthSpec, hole: THREE.Vector3[], emissives: Emissive[]) {
  const group = new THREE.Group();
  group.name = 'plinth';
  const H = p.height;
  const wall = new THREE.MeshStandardMaterial({ color: p.colors.wall, roughness: 0.9, side: THREE.DoubleSide });
  const deckMat = new THREE.MeshStandardMaterial({ color: p.colors.deck, roughness: 0.95 });
  const glass = new THREE.MeshStandardMaterial({ color: p.colors.glass, roughness: 0.1, metalness: 0.55, emissive: '#ffe2b8', emissiveIntensity: 0, side: THREE.DoubleSide });
  emissives.push({ material: glass, day: 0, night: 0.4, golden: 0.1 });
  for (const m of [wall, deckMat, glass]) {
    m.userData.nightEnv = 0.25;
    if (m !== glass) emissives.push({ material: m, day: 0, night: 0, golden: 0 });
  }
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const o = new THREE.Mesh(g, m);
    o.castShadow = o.receiveShadow = true;
    group.add(o);
    return o;
  };

  // deck: the plan with the building cut out (shape y = −z, then laid flat)
  const shape = new THREE.Shape(p.outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  shape.holes.push(new THREE.Path(hole.map((v) => new THREE.Vector2(v.x, -v.z))));
  const top = new THREE.ShapeGeometry(shape);
  top.rotateX(-Math.PI / 2);
  top.translate(0, H, 0);
  mesh(top, deckMat);

  const n = p.outline.length;
  const area = p.outline.reduce((s, [x, z], i) => {
    const [x1, z1] = p.outline[(i + 1) % n];
    return s + x * z1 - x1 * z;
  }, 0);
  /** Outward unit normal of edge i in plan. */
  const outward = (i: number): Vec2 => {
    const [ax, az] = p.outline[i];
    const [bx, bz] = p.outline[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az);
    const s = area > 0 ? 1 : -1;
    return [(s * (bz - az)) / len, (-s * (bx - ax)) / len];
  };
  const banked = new Set(p.banks?.edges ?? []);
  const shop = new Set(p.shopfronts?.edges ?? []);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const walls: THREE.BufferGeometry[] = [];
  const banks: THREE.BufferGeometry[] = [];
  const shopfronts: THREE.BufferGeometry[] = [];
  // where a bank meets the next bank its toe is mitred; where it meets a wall it stops square
  const toe = (i: number, end: 0 | 1): Vec2 => {
    const w = p.banks!.width;
    const [ox, oz] = outward(i);
    const j = end ? (i + 1) % n : (i - 1 + n) % n;
    const [x, z] = p.outline[end ? (i + 1) % n : i];
    if (!banked.has(j)) return [x + ox * w, z + oz * w];
    const [px, pz] = outward(j);
    const mx = ox + px;
    const mz = oz + pz;
    const s = w / (mx * ox + mz * oz);
    return [x + mx * s, z + mz * s];
  };
  for (let i = 0; i < n; i++) {
    const [ax, az] = p.outline[i];
    const [bx, bz] = p.outline[(i + 1) % n];
    if (banked.has(i)) {
      const [tax, taz] = toe(i, 0);
      const [tbx, tbz] = toe(i, 1);
      banks.push(quad(V(ax, H, az), V(bx, H, bz), V(tbx, 0, tbz), V(tax, 0, taz)));
      if (!banked.has((i - 1 + n) % n)) walls.push(quad(V(ax, H, az), V(tax, 0, taz), V(ax, 0, az), V(ax, H, az)));
      if (!banked.has((i + 1) % n)) walls.push(quad(V(bx, H, bz), V(bx, 0, bz), V(tbx, 0, tbz), V(bx, H, bz)));
      continue;
    }
    walls.push(quad(V(ax, 0, az), V(bx, 0, bz), V(bx, H, bz), V(ax, H, az)));
    // parapet
    const [ox, oz] = outward(i);
    walls.push(quad(V(ax - ox * 0.3, H, az - oz * 0.3), V(bx - ox * 0.3, H, bz - oz * 0.3), V(bx - ox * 0.3, H + 1.1, bz - oz * 0.3), V(ax - ox * 0.3, H + 1.1, az - oz * 0.3)));
    if (shop.has(i) && p.shopfronts) {
      const e = 0.06;
      const len = Math.hypot(bx - ax, bz - az);
      const dx = (bx - ax) / len;
      const dz = (bz - az) / len;
      // bays between piers
      for (let s = 1.5; s + 6 <= len - 1.5; s += 7.5) {
        const x0 = ax + dx * s + ox * e;
        const z0 = az + dz * s + oz * e;
        const x1 = x0 + dx * 6;
        const z1 = z0 + dz * 6;
        shopfronts.push(quad(V(x0, 0.2, z0), V(x1, 0.2, z1), V(x1, p.shopfronts.height, z1), V(x0, p.shopfronts.height, z0)));
      }
    }
  }
  if (walls.length) mesh(mergeGeometries(walls)!, wall);
  if (banks.length) mesh(mergeGeometries(banks)!, deckMat);
  if (shopfronts.length) mesh(mergeGeometries(shopfronts)!, glass);

  // stairs: flights of steps with landings between, cheek walls and a handrail between lanes
  const steps: THREE.BufferGeometry[] = [];
  const rails = new Members();
  for (const s of p.stairs) {
    const alongX = s.down[1] === 'x';
    const sign = s.down[0] === '+' ? 1 : -1;
    const [a0, a1] = alongX ? s.x : s.z;
    const [c0, c1] = alongX ? s.z : s.x;
    const run = a1 - a0;
    const start = sign > 0 ? a0 : a1; // the deck edge, where they leave from
    const flightRun = (run - (s.flights - 1) * LANDING) / s.flights;
    const perFlight = Math.max(1, Math.round(H / s.flights / RISER));
    const rise = H / (perFlight * s.flights);
    const tread = flightRun / perFlight;
    // the walking line: distance out from the deck edge → height of the step there
    const line: Vec2[] = [[0, H]];
    let d = 0;
    let y = H;
    const put = (a: number, b: number, h: number) => {
      const [u0, u1] = [start + sign * a, start + sign * b].sort((x, z) => x - z);
      steps.push(alongX ? box(u0, u1, 0, h, c0, c1) : box(c0, c1, 0, h, u0, u1));
    };
    for (let f = 0; f < s.flights; f++) {
      for (let i = 0; i < perFlight; i++) {
        y -= rise;
        put(d, d + tread, y);
        d += tread;
        line.push([d, y]);
      }
      if (f < s.flights - 1) {
        put(d, d + LANDING, y);
        d += LANDING;
        line.push([d, y]);
      }
    }
    const P = (dist: number, cross: number, h: number) => {
      const a = start + sign * dist;
      return alongX ? V(a, h, cross) : V(cross, h, a);
    };
    const handrail = (cross: number) => {
      for (let i = 1; i < line.length; i++) {
        const [d0, y0] = line[i - 1];
        const [d1, y1] = line[i];
        rails.add(P(d0, cross, y0 + RAIL), P(d1, cross, y1 + RAIL), 0.03);
      }
      for (let i = 0; i < line.length; i += 6) rails.add(P(line[i][0], cross, line[i][1]), P(line[i][0], cross, line[i][1] + RAIL), 0.025);
    };
    for (let l = 1; l < s.lanes; l++) handrail(c0 + ((c1 - c0) * l) / s.lanes);
    // cheek walls: solid, sloping with the flights
    for (const cross of [c0 - 0.35, c1]) {
      const prof = new THREE.Shape();
      prof.moveTo(0, 0);
      prof.lineTo(run, 0);
      for (let i = line.length - 1; i >= 0; i--) prof.lineTo(line[i][0], line[i][1] + RAIL);
      prof.lineTo(0, H + RAIL);
      const g = new THREE.ExtrudeGeometry(prof, { depth: 0.35, bevelEnabled: false });
      // shape (d, y) at depth w → plan: along = start + sign·d, cross = cross + w
      const m = new THREE.Matrix4();
      if (alongX) m.set(sign, 0, 0, start, 0, 1, 0, 0, 0, 0, 1, cross, 0, 0, 0, 1);
      else m.set(0, 0, 1, cross, 0, 1, 0, 0, sign, 0, 0, start, 0, 0, 0, 1);
      g.applyMatrix4(m);
      steps.push(g.toNonIndexed());
    }
  }
  if (steps.length) {
    const merged = mergeGeometries(steps.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
      g.deleteAttribute('uv');
      return g;
    }))!;
    mesh(merged, wall);
  }
  const railMesh = rails.build(new THREE.MeshStandardMaterial({ color: p.colors.rails, roughness: 0.35, metalness: 0.7 }));
  railMesh.userData.cameraSolid = false;
  group.add(railMesh);

  for (const pv of p.pavilions ?? []) {
    const [x, z] = pv.at;
    const [sx, sz] = pv.size;
    mesh(box(x - sx / 2, x + sx / 2, H, H + pv.height, z - sz / 2, z + sz / 2), glass);
    mesh(box(x - sx / 2 - 0.3, x + sx / 2 + 0.3, H + pv.height, H + pv.height + 0.45, z - sz / 2 - 0.3, z + sz / 2 + 0.3), wall);
  }
  return group;
}
