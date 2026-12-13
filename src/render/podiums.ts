/**
 * Built elements inside the bowl that are not seats: vomitory heads (detected
 * from the seat plan), the ultras' stage on one of them, the players' tunnel,
 * and glazed hospitality levels.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { StadiumSpec } from '../spec/types';
import type { Vomitory } from '../geometry/vomitories';
import type { SeatStore } from '../geometry/seatplan';
import { buildStandBanners, type StageRail } from './stand-banners';
import { capoFrame } from '../geometry/capo-platform';
import { portalStair, STAIR_WALL } from '../geometry/portal-stair';

const concrete = () => new THREE.MeshStandardMaterial({ color: '#aeaba5', roughness: 0.85 });
const dark = () => new THREE.MeshStandardMaterial({ color: '#0e0e12', roughness: 0.95 });
const metal = () => new THREE.MeshStandardMaterial({ color: '#a4a9ae', roughness: 0.35, metalness: 0.7 });

/** Collects geometry per material in a local frame, then merges into one mesh each. */
class Kit {
  parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, g: THREE.BufferGeometry, m: THREE.Matrix4) {
    g.applyMatrix4(m);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(g.index ? g.toNonIndexed() : g);
  }
  build(group: THREE.Group) {
    for (const [mat, gs] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(gs)!, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}

/** Matrix for a local frame: origin `o`, local +Z along `facing` (toward the pitch). */
function frame(o: THREE.Vector3, facing: [number, number]) {
  return new THREE.Matrix4().compose(o, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(facing[0], facing[1])), new THREE.Vector3(1, 1, 1));
}
const at = (base: THREE.Matrix4, x: number, y: number, z: number) => base.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));

function labelTexture(text: string, w: number, h: number, fg: string, bg: string, font: string): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d')!;
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = fg;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = font;
  c.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A box from 8 corners (front face 0–3, back face 4–7), as non-indexed triangles with UVs. */
function prism(P: number[][]) {
  const quads = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  const pos: number[] = [];
  for (const [a, b, c, d] of quads) for (const k of [a, b, c, a, c, d]) pos.push(...P[k]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
  g.computeVertexNormals();
  return g;
}

export function buildPodiums(spec: StadiumSpec, voms: Vomitory[], store?: SeatStore, crown?: readonly THREE.Vector3[]) {
  const group = new THREE.Group();
  group.name = 'podiums';
  const kit = new Kit();
  const mConcrete = concrete();
  const mDark = dark();
  const mMetal = metal();
  const S = spec.structures;
  const stageRails = new Map<string,StageRail>();
  const inTunnel = (x: number, z: number) =>
    (S.tunnels ?? []).some((t) => x >= Math.min(...t.x) - 1 && x <= Math.max(...t.x) + 1 && z >= Math.min(...t.z) - 1 && z <= Math.max(...t.z) + 1);

  // ── vomitory heads ──
  const stageFor = new Map<Vomitory, NonNullable<typeof S.stages>[number]>();
  for (const st of S.stages ?? []) {
    const cands = voms.filter((v) => v.entrance === st.entrance);
    const best = cands.sort((a, b) => Math.hypot(a.mouth[0] - st.near[0], a.mouth[2] - st.near[1]) - Math.hypot(b.mouth[0] - st.near[0], b.mouth[2] - st.near[1]))[0];
    if (best) stageFor.set(best, st);
    else console.warn(`stage ${st.id}: no vomitory with entrance ${st.entrance}`);
  }
  const plates = new Map<string, THREE.MeshStandardMaterial>();
  // one number per entrance: where two openings share one (a corner gap), the main portal has it
  const labelled = new Map<string, Vomitory>();
  for (const v of voms) {
    const cur = labelled.get(v.entrance);
    if (!cur || v.rows[1] - v.rows[0] > cur.rows[1] - cur.rows[0]) labelled.set(v.entrance, v);
  }
  for (const v of voms) {
    if (inTunnel(v.mouth[0], v.mouth[2])) continue; // the players' tunnel is modelled explicitly
    const L = Math.hypot(v.mouth[0] - v.back[0], v.mouth[2] - v.back[2]);
    const mid = new THREE.Vector3((v.mouth[0] + v.back[0]) / 2, 0, (v.mouth[2] + v.back[2]) / 2);
    const F = frame(mid, v.facing);
    const w = v.width;
    const half = w / 2 + 0.125;
    const stage = stageFor.get(v);
    const plate = () => {
      if (!/^\d/.test(v.entrance) || labelled.get(v.entrance) !== v) return null;
      if (!plates.has(v.entrance))
        // Lit white numerals on a dark panel, as the broadcast shows them (45, 48 over the north end's exits)
        {
          const map = labelTexture(v.entrance, 256, 128, '#f4f8ff', '#141c26', 'bold 104px Helvetica, Arial');
          plates.set(v.entrance, new THREE.MeshStandardMaterial({ map, roughness: 0.5, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.9 }));
        }
      return plates.get(v.entrance)!;
    };
    // tread height along the vomitory: front row → back row (local z from +L/2 to −L/2)
    const yFront = v.mouth[1] + (v.roofY - v.back[1]); // first row's tread
    const yBack = v.back[1];
    // trench floor at the gangway level
    kit.add(mConcrete, new THREE.BoxGeometry(w + 0.5, 0.12, L), at(F, 0, v.floorY - 0.06, 0));

    if (!stage) {
      // An ordinary vomitory is a portal at the front of the tier: the tunnel opens onto the gangway
      // with its entrance number above the opening; a short landing covers it until the rake rises
      // past the portal, and the stair aisle comes down onto that landing. (Front-facing plates are
      // confirmed by the camera solve on the 2025 tifo video — see tifos/…/poses.)
      const oh = 2.6;
      const top = v.floorY + oh + 0.45; // portal head
      // where the rake overtakes the portal head (local z), so the landing ends there
      const zEnd = yFront >= top ? L / 2 : Math.max(-L / 2, L / 2 - ((top - yFront) / Math.max(1e-3, yBack - yFront)) * L);
      const depth = Math.max(0.6, L / 2 - zEnd);
      const zc = L / 2 - depth / 2;
      // side walls of the tunnel under the landing; behind it the stair continues across (stands.ts)
      for (const sx of [-half, half])
        kit.add(mConcrete, new THREE.BoxGeometry(0.25, top - v.floorY, depth), at(F, sx, (top + v.floorY) / 2, zc));
      // landing slab over the tunnel, and the stair surface behind it down to the back
      kit.add(mConcrete, new THREE.BoxGeometry(w + 0.5, 0.35, depth), at(F, 0, top - 0.175, zc));
      // portal face: dark opening with the entrance number above it
      kit.add(mDark, new THREE.BoxGeometry(w - 0.3, oh, 0.06), at(F, 0, v.floorY + oh / 2, L / 2 - 0.25));
      kit.add(mConcrete, new THREE.BoxGeometry(w + 0.5, top - v.floorY - oh, 0.3), at(F, 0, v.floorY + oh + (top - v.floorY - oh) / 2, L / 2 - 0.15));
      const pm = plate();
      if (pm) kit.add(pm, new THREE.PlaneGeometry(0.9, 0.42), at(F, 0, v.floorY + oh + (top - v.floorY - oh) / 2, L / 2 + 0.01));
      // A portal at the step between a low front section and the raised tier opens a couple of
      // metres up with nothing in front of it: a stair comes down from it to the walkway, between
      // side walls whose tops fall with it (the sloping walls either side of 43 and 46).
      const stair = store ? portalStair(store, v) : null;
      if (stair) {
        const { nSteps, run, lane } = stair;
        const rise = v.floorY / nSteps;
        const sw = lane[1] - lane[0];
        const cx = (lane[0] + lane[1]) / 2;
        for (let k = 0; k < nSteps; k++) {
          const yTop = v.floorY - k * rise;
          kit.add(mConcrete, new THREE.BoxGeometry(sw, yTop, 0.28), at(F, cx, yTop / 2, L / 2 + 0.14 + k * 0.28));
        }
        for (const sx of [lane[0] - 0.11, lane[1] + 0.11]) {
          const z0 = L / 2 - 0.3;
          const z1 = L / 2 + run;
          const t = 0.11;
          const yA = v.floorY + STAIR_WALL;
          const yB = STAIR_WALL;
          const P = [
            [sx - t, 0, z0], [sx + t, 0, z0], [sx + t, yA, z0], [sx - t, yA, z0],
            [sx - t, 0, z1], [sx + t, 0, z1], [sx + t, yB, z1], [sx - t, yB, z1],
          ];
          kit.add(mConcrete, prism(P), new THREE.Matrix4().copy(F));
          // galvanised handrail just inside the wall
          const hx = sx + (sx < cx ? 0.2 : -0.2);
          const a = new THREE.Vector3(hx, v.floorY + 0.95, z0 + 0.3);
          const b = new THREE.Vector3(hx, 0.95, z1 - 0.1);
          const len = a.distanceTo(b);
          const m = at(F, hx, (a.y + b.y) / 2, (a.z + b.z) / 2).multiply(new THREE.Matrix4().makeRotationX(Math.atan2(a.y - b.y, b.z - a.z)));
          kit.add(mMetal, new THREE.BoxGeometry(0.045, 0.045, len), m);
        }
      }
      // handrail across the front edge of the landing (a drop to the gangway)
      for (const x of [-(w / 2 + 0.2), w / 2 + 0.2]) kit.add(mMetal, new THREE.BoxGeometry(0.05, 1.0, 0.05), at(F, x, top + 0.5, L / 2 - 0.1));
      kit.add(mMetal, new THREE.BoxGeometry(w + 0.45, 0.05, 0.05), at(F, 0, top + 1.0, L / 2 - 0.1));
      if(labelled.get(v.entrance)===v)stageRails.set(`portal:${v.entrance}`,{
        center:new THREE.Vector3(0,top+1.0,L/2-.055).applyMatrix4(F),
        right:new THREE.Vector3(1,0,0).transformDirection(F),width:w+.45
      });
      continue;
    }

    // The capo stage: this vomitory is covered over by a railed platform at the level of the
    // row behind it; the tunnel opens at the front, under the platform.
    const H = v.roofY - v.floorY;
    for (const sx of [-half, half]) kit.add(mConcrete, new THREE.BoxGeometry(0.25, H, L), at(F, sx, v.floorY + H / 2, 0));
    kit.add(mConcrete, new THREE.BoxGeometry(w + 0.5, 0.32, L), at(F, 0, v.roofY - 0.16, 0));
    kit.add(mDark, new THREE.BoxGeometry(w, H - 0.32, 0.06), at(F, 0, v.floorY + (H - 0.32) / 2, L / 2 - 0.4));
    const pm = plate();
    if (pm) kit.add(pm, new THREE.PlaneGeometry(1.0, 0.5), at(F, 0, v.roofY - 0.32 - 0.38, L / 2 - 0.36));
    const rh = stage.railHeight;
    const top = v.roofY;
    const bars = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(2, Math.round(len / 0.12));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        kit.add(mMetal, new THREE.BoxGeometry(0.025, rh, 0.025), at(F, x0 + (x1 - x0) * t, top + rh / 2, z0 + (z1 - z0) * t));
      }
      const ang = Math.atan2(x1 - x0, z1 - z0);
      for (const y of [top + 0.08, top + rh]) {
        const m = at(F, (x0 + x1) / 2, y, (z0 + z1) / 2).multiply(new THREE.Matrix4().makeRotationY(ang));
        kit.add(mMetal, new THREE.BoxGeometry(0.05, 0.05, len), m);
      }
    };
    const xe = w / 2 + 0.2;
    const zf = L / 2 - 0.05;
    bars(-xe, zf, xe, zf);
    bars(-xe, zf, -xe, zf - Math.min(L, 2.4));
    bars(xe, zf, xe, zf - Math.min(L, 2.4));
    stageRails.set(stage.id, {
      center: new THREE.Vector3(0, top + rh, zf + .07).applyMatrix4(F),
      right: new THREE.Vector3(1,0,0).transformDirection(F),
      width: 2 * xe,
    });
    if (stage.banner && !S.standBanners?.some(b => 'stage' in b.mount && b.mount.stage === stage.id)) {
      const bw = w + 0.4;
      const bh = rh + 0.55;
      const tex = labelTexture(stage.banner.text, 1024, Math.round((1024 * bh) / bw), stage.banner.color, stage.banner.background, 'bold 120px Helvetica, Arial');
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide });
      kit.add(mat, new THREE.PlaneGeometry(bw, bh), at(F, 0, top + rh - bh / 2, L / 2 + 0.04));
    }
  }

  for (const p of S.capoPlatforms ?? []) {
    const c=capoFrame(p,voms);
    const F=frame(new THREE.Vector3(...c.front),c.facing);
    const w=p.width/2,d=p.depth,h=p.railHeight;
    // Narrow independent deck across the gangway; open rear towards the stand.
    kit.add(mDark,new THREE.BoxGeometry(p.width,.12,d),at(F,0,-.06,-d/2));
    for (const x of [-w,w]) for (const z of [0,-d]) {
      kit.add(mMetal,new THREE.BoxGeometry(.045,h+p.deckAboveGangway,.045),at(F,x,(h-p.deckAboveGangway)/2,z));
    }
    for (const y of [.08,h]) {
      kit.add(mMetal,new THREE.BoxGeometry(p.width,.045,.045),at(F,0,y,0));
      for (const x of [-w,w]) kit.add(mMetal,new THREE.BoxGeometry(.045,.045,d),at(F,x,y,-d/2));
    }
    // Side-view photographs show vertical infill between the top tube and
    // lower rail. The deck underside is hidden: keep its supports simple.
    for (const x of [-w,w]) for (let k=1;k<6;k++)
      kit.add(mMetal,new THREE.BoxGeometry(.025,h,.025),at(F,x,h/2,-k*d/6));
    for (let k=1;k<16;k++)
      kit.add(mMetal,new THREE.BoxGeometry(.025,h,.025),at(F,-w+k*p.width/16,h/2,0));
    stageRails.set(p.id,{center:new THREE.Vector3(0,h,.04).applyMatrix4(F),
      right:new THREE.Vector3(c.right[0],0,c.right[1]),width:p.width});
  }

  // ── players' tunnel ──
  for (const t of S.tunnels ?? []) {
    const [x0, x1] = [Math.min(...t.x), Math.max(...t.x)];
    const zf = t.z[0];
    const zb = t.z[1];
    const dirZ = Math.sign(zf - zb); // toward the pitch
    const L = Math.abs(zf - zb);
    const F = frame(new THREE.Vector3((x0 + x1) / 2, 0, (zf + zb) / 2), [0, dirZ]);
    const W = x1 - x0;
    kit.add(mConcrete, new THREE.BoxGeometry(W, t.height, L), at(F, 0, t.height / 2, 0));
    kit.add(mDark, new THREE.BoxGeometry(t.opening.width, t.opening.height, 0.08), at(F, 0, t.opening.height / 2, L / 2 + 0.01));
    // rails along the top edges
    for (const sx of [-W / 2 + 0.05, W / 2 - 0.05]) kit.add(mMetal, new THREE.BoxGeometry(0.05, 0.05, L), at(F, sx, t.height + 1.0, 0));
    kit.add(mMetal, new THREE.BoxGeometry(W, 0.05, 0.05), at(F, 0, t.height + 1.0, L / 2 - 0.05));
  }

  // ── glazed hospitality levels ──
  // White fascias and glass balustrades, as the January 2022 photos of the West centre show
  // (stadiums/bloomfield/reference); the roof of a level is a paved deck people stand on.
  const glazing: THREE.MeshStandardMaterial[] = [];
  const mWhite = new THREE.MeshStandardMaterial({ color: '#e6e5e1', roughness: 0.7 });
  const mDeck = new THREE.MeshStandardMaterial({ color: '#c8c5be', roughness: 0.9 });
  const mRailGlass = new THREE.MeshStandardMaterial({ color: '#cfe0e6', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false });
  /** Window bays with mullions, the interior glowing at night; `bay` metres per pane. */
  const glass = (width: number, bay: number) => {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 256;
    const c = cv.getContext('2d')!;
    const ev = document.createElement('canvas');
    ev.width = 512;
    ev.height = 256;
    const e = ev.getContext('2d')!;
    e.fillStyle = '#000';
    e.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 8; i++) {
      const g = c.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, '#5b6a76');
      g.addColorStop(0.55, '#36424c');
      g.addColorStop(1, '#262e35');
      c.fillStyle = g;
      c.fillRect(i * 64, 0, 64, 256);
      const k = 0.55 + 0.45 * Math.abs(Math.sin(i * 2.3 + 1));
      e.fillStyle = `rgba(255, 214, 160, ${k})`;
      e.fillRect(i * 64 + 4, 24, 56, 228);
    }
    c.fillStyle = '#d4d6d6';
    for (let i = 0; i <= 8; i++) c.fillRect(i * 64 - 2, 0, 4, 256);
    c.fillRect(0, 0, 512, 8);
    c.fillRect(0, 248, 512, 8);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(width / (bay * 8), 1);
    const etex = new THREE.CanvasTexture(ev);
    etex.colorSpace = THREE.SRGBColorSpace;
    etex.wrapS = THREE.RepeatWrapping;
    etex.repeat.set(width / (bay * 8), 1);
    const gm = new THREE.MeshStandardMaterial({ map: tex, emissive: '#ffffff', emissiveMap: etex, emissiveIntensity: 0.05, roughness: 0.08, metalness: 0.5 });
    glazing.push(gm);
    return gm;
  };
  /** A glass balustrade with a steel top rail along local X, its foot at height y. */
  const balustrade = (F: THREE.Matrix4, width: number, y: number, z: number) => {
    kit.add(mRailGlass, new THREE.BoxGeometry(width, 1.0, 0.03), at(F, 0, y + 0.5, z));
    kit.add(mMetal, new THREE.BoxGeometry(width, 0.05, 0.06), at(F, 0, y + 1.05, z));
  };
  for (const lg of S.lounges ?? []) {
    const [x0, x1] = [Math.min(...lg.x), Math.max(...lg.x)];
    const zf = lg.z[0];
    const zb = lg.z[1];
    const dirZ = Math.sign(zf - zb);
    const L = Math.abs(zf - zb);
    const W = x1 - x0;
    const F = frame(new THREE.Vector3((x0 + x1) / 2, 0, (zf + zb) / 2), [0, dirZ]);
    const zGlass = L / 2 - lg.glazingSetback;
    const fascia = lg.fascia ?? 0.4;
    // walkway podium in front of the glass, and the body behind it
    kit.add(mConcrete, new THREE.BoxGeometry(W, lg.floor, lg.glazingSetback), at(F, 0, lg.floor / 2, L / 2 - lg.glazingSetback / 2));
    kit.add(mConcrete, new THREE.BoxGeometry(W, lg.top - 0.4, L - lg.glazingSetback), at(F, 0, (lg.top - 0.4) / 2, -lg.glazingSetback / 2 - 0.02));
    // the roof: a paved deck overhanging the walkway, with a white fascia over the walkway's edge
    kit.add(mDeck, new THREE.BoxGeometry(W + 0.2, 0.4, L + 0.2), at(F, 0, lg.top - 0.2, 0.1));
    kit.add(mWhite, new THREE.BoxGeometry(W + 0.2, fascia, 0.3), at(F, 0, lg.top - fascia / 2, L / 2 + 0.05));
    // the fascia's soffit back to the glass
    if (fascia > 0.4) kit.add(mWhite, new THREE.BoxGeometry(W, 0.12, lg.glazingSetback), at(F, 0, lg.top - fascia + 0.06, L / 2 - lg.glazingSetback / 2));
    const gh = lg.top - fascia - lg.floor;
    kit.add(glass(W, 1.5), new THREE.PlaneGeometry(W, gh), at(F, 0, lg.floor + gh / 2, zGlass + 0.03));
    // the glass above it is part of the same façade, up to the deck
    if (fascia > 0.4) kit.add(mWhite, new THREE.PlaneGeometry(W, fascia - 0.4), at(F, 0, lg.top - 0.4 - (fascia - 0.4) / 2, zGlass + 0.02));
    // balustrades: walkway front and deck front
    balustrade(F, W, lg.floor, L / 2 - 0.05);
    balustrade(F, W + 0.2, lg.top, L / 2 + 0.15);
  }

  // ── galleries over the back of a stand (TV and commentary) ──
  for (const gs of S.galleries ?? []) {
    const [x0, x1] = [Math.min(...gs.x), Math.max(...gs.x)];
    const zf = gs.z[0];
    const zb = gs.z[1];
    const dirZ = Math.sign(zf - zb);
    const L = Math.abs(zf - zb);
    const W = x1 - x0;
    const F = frame(new THREE.Vector3((x0 + x1) / 2, 0, (zf + zb) / 2), [0, dirZ]);
    const H = gs.top - gs.bottom;
    const [w0, w1] = gs.windows;
    const recess = 0.6;
    // solid below and above the window band, the band recessed under the upper fascia
    kit.add(mWhite, new THREE.BoxGeometry(W, w0, L), at(F, 0, gs.bottom + w0 / 2, 0));
    kit.add(mWhite, new THREE.BoxGeometry(W, H - w1, L), at(F, 0, gs.bottom + w1 + (H - w1) / 2, 0));
    kit.add(mConcrete, new THREE.BoxGeometry(W, w1 - w0, L - recess), at(F, 0, gs.bottom + (w0 + w1) / 2, -recess / 2));
    kit.add(glass(W, 2.2), new THREE.PlaneGeometry(W, w1 - w0), at(F, 0, gs.bottom + (w0 + w1) / 2, L / 2 - recess + 0.01));
    // a dark slot along the lower band, as in the photos
    kit.add(mDark, new THREE.BoxGeometry(W * 0.3, 0.18, 0.02), at(F, -W * 0.08, gs.bottom + w0 * 0.55, L / 2 + 0.01));
    const foot = gs.columnFoot ?? gs.bottom - 3;
    for (const cx of gs.columns ?? []) {
      const col = new THREE.CylinderGeometry(0.22, 0.22, gs.bottom - foot, 14);
      kit.add(mWhite, col, at(F, cx - (x0 + x1) / 2, foot + (gs.bottom - foot) / 2, L / 2 - 0.4));
    }
  }

  // ── press desks: one in front of every row of the press blocks, broken where the row is ──
  if (S.pressDesks && store) {
    const { blocks, height, depth } = S.pressDesks;
    const rows = new Map<string, number[]>();
    for (let i = 0; i < store.count; i++) {
      const sec = store.sections[store.section[i]];
      if (!blocks.includes(sec.name)) continue;
      const k = `${sec.name}|${store.row[i]}`;
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k)!.push(i);
    }
    for (const seats of rows.values()) {
      // along the row by the facing's left-hand direction
      const f0 = [store.facing[seats[0] * 2], store.facing[seats[0] * 2 + 1]];
      const along = (i: number) => store.position[i * 3] * f0[1] - store.position[i * 3 + 2] * f0[0];
      seats.sort((a, b) => along(a) - along(b));
      const runs: number[][] = [[seats[0]]];
      for (let k = 1; k < seats.length; k++) {
        if (along(seats[k]) - along(seats[k - 1]) > 1.2) runs.push([]);
        runs[runs.length - 1].push(seats[k]);
      }
      for (const run of runs) {
        const a = run[0], b = run[run.length - 1];
        const pa = new THREE.Vector3(store.position[a * 3], store.position[a * 3 + 1], store.position[a * 3 + 2]);
        const pb = new THREE.Vector3(store.position[b * 3], store.position[b * 3 + 1], store.position[b * 3 + 2]);
        const mid = pa.clone().add(pb).multiplyScalar(0.5);
        const len = pa.distanceTo(pb) + 0.6;
        // the desk's back edge 0.35 m in front of the seat
        const F = frame(new THREE.Vector3(mid.x + f0[0] * (0.35 + depth / 2), 0, mid.z + f0[1] * (0.35 + depth / 2)), [f0[0], f0[1]]);
        kit.add(mWhite, new THREE.BoxGeometry(len, height, depth), at(F, 0, mid.y + height / 2, 0));
      }
    }
  }

  // Behind the advertising boards at an end with a supporters' fence, the floor is a concrete
  // walkway (stewards, the fence, the stairs down from the step), not the run-off turf.
  for (const f of S.supporterFences ?? []) {
    const xs = f.top.map((p) => p[0]);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    if (Math.abs(mean) < spec.pitch.length / 2) continue; // only behind a goal line
    const sgn = Math.sign(mean);
    const x0 = spec.pitch.length / 2 + S.boards.offset + 0.12;
    const x1 = Math.max(...xs.map(Math.abs)) + 6;
    const W = spec.pitch.width / 2 + S.boards.offset;
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, 2 * W), new THREE.MeshStandardMaterial({ color: '#8f8c86', roughness: 0.95 }));
    walk.rotation.x = -Math.PI / 2;
    walk.position.set((sgn * (x0 + x1)) / 2, 0.012, 0);
    walk.receiveShadow = true;
    group.add(walk);
  }

  kit.build(group);
  const banners = buildStandBanners(S.standBanners ?? [], stageRails, S.supporterFences, crown);
  group.add(banners.group);
  return { group, glazing, banners };
}
