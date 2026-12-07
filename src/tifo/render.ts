/**
 * Re-simulate a tifo from its directory: hand flags on the seats that held them, the crowd on the
 * rest of the stand, and the banners (drop and front) as the measured meshes
 * tools/tifo/extract_banner.py built, in cloth (cloth.ts).
 */
import * as THREE from 'three';
import { seatId, type SeatStore } from '../geometry/seatplan';
import { splitTifoId, type TifoBannerMesh, type TifoPose, type TifoSeatDesign, type TifoSpec } from './types';
import { buildEffects } from './effects';
import type { Fan } from '../crowd/types';
import { makeCloth, sheetAxes, type Cloth } from './cloth';
import type { Vomitory } from '../geometry/vomitories';

export interface LoadedTifo {
  dir: string;
  spec: TifoSpec;
  seats: TifoSeatDesign | null;
  banners: { mesh: TifoBannerMesh; texture: THREE.Texture }[];
  pose: TifoPose | null;
}

async function json<T>(url: string): Promise<T | null> {
  const r = await fetch(url);
  if (!r.ok) return null;
  return r.json() as Promise<T>;
}

export async function loadTifo(id: string): Promise<LoadedTifo> {
  const [dirId, phaseId] = splitTifoId(id);
  const dir = `/tifos/${dirId}`;
  const full = await json<TifoSpec>(`${dir}/tifo.json`);
  if (!full) throw new Error(`no tifo ${dirId}`);
  // A phase shows only its own elements, under its own title.
  const phase = phaseId ? full.phases?.find((p) => p.id === phaseId) : full.phases?.[0];
  if (phaseId && !phase) throw new Error(`no phase ${phaseId} in tifo ${dirId}`);
  const spec: TifoSpec = phase
    ? { ...full, title: phase.title, elements: full.elements.filter((e) => phase.elements.includes(e.id)) }
    : full;
  const poseFile = (phase && full.analysis?.phasePoses?.[phase.id]) ?? full.analysis?.poses?.[0];
  const seatMap = spec.elements.find((e) => e.seatMap)?.seatMap;
  const [seats, pose, ...meshes] = await Promise.all([
    seatMap ? json<TifoSeatDesign>(`${dir}/${seatMap}`) : null,
    poseFile ? json<TifoPose>(`${dir}/${poseFile}`) : null,
    ...spec.elements
      .filter((e) => e.kind === 'dropBanner' || e.kind === 'frontBanner')
      .map((e) => json<TifoBannerMesh>(`${dir}/design/${e.id}.mesh.json`)),
  ]);
  const loader = new THREE.TextureLoader();
  const banners = await Promise.all(
    meshes
      .filter((m): m is TifoBannerMesh => !!m)
      .map(async (mesh) => {
        const texture = await loader.loadAsync(`${dir}/design/${mesh.texture}`);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 16;
        return { mesh, texture };
      }),
  );
  return { dir, spec, seats, banners, pose };
}

export interface TifoView {
  group: THREE.Group;
  /** Meshes and the material that draws them into the AO pass (render/scene.ts setAOStandIn). */
  aoStandIns: [THREE.Mesh, THREE.Material][];
  /** The crowd during the display: the given fans with the tifo's roles (flags, banner holders) applied. */
  casting(fans: Fan[]): Fan[];
  update(t: number): void;
  setNight(night: boolean): void;
  dispose(): void;
}

/** A capo stage covers one vomitory (stadium.json structures.stages): its portal face sits deeper. */
export interface StageRef {
  entrance: string;
  near: [number, number];
}

export function buildTifo(store: SeatStore, tifo: LoadedTifo, vomitories: Vomitory[] = [], stages: StageRef[] = []): TifoView {
  const group = new THREE.Group();
  group.name = `tifo:${tifo.spec.id}`;
  const fallback = tifo.spec.palette.find((p) => !p.match) ?? tifo.spec.palette[0];
  const stands = new Set(tifo.spec.stands);

  // ── casting: which fan does what during the display ──
  const role = new Map<number, { kind: 'flag'; color: string } | { kind: 'hold' }>();
  if (tifo.seats) {
    const ids = new Map<string, number>();
    for (let i = 0; i < store.count; i++) ids.set(seatId(store, i), i);
    for (const [sid, p] of Object.entries(tifo.seats.seats)) {
      const i = ids.get(sid);
      if (i !== undefined && p !== fallback.id && tifo.seats.palette[p]) role.set(i, { kind: 'flag', color: tifo.seats.palette[p] });
    }
  }
  // Fans holding a sheet: the seats right behind the edge it is held by (mesh support), arms up.
  // Everyone else under or behind a sheet just stands — a hung sheet isn't carried by the crowd.
  for (const { mesh } of tifo.banners) {
    if (!mesh.support) continue;
    const held: [number, number][] = [];
    for (let v = 0; v < mesh.support.length; v++)
      if (mesh.support[v] > 0.8) held.push([mesh.positions[3 * v], mesh.positions[3 * v + 2]]);
    if (!held.length) continue;
    for (let i = 0; i < store.count; i++) {
      if (!stands.has(store.stand[i])) continue;
      const x = store.position[3 * i], z = store.position[3 * i + 2];
      for (const [hx, hz] of held) {
        if ((x - hx) ** 2 + (z - hz) ** 2 < 2.6 ** 2) {
          role.set(i, { kind: 'hold' });
          break;
        }
      }
    }
  }
  function casting(fans: Fan[]): Fan[] {
    return fans.map((f) => {
      if (!stands.has(store.stand[f.seat])) return f;
      // a tifo end is full and on its feet
      const g: Fan = { ...f, present: true, stance: 'stand' };
      const r = role.get(f.seat);
      if (r?.kind === 'flag') return { ...g, prop: 'flag', propColor: r.color, pose: 'flag', motion: 'wave', energy: 0.55 + (f.energy % 0.45) };
      if (r?.kind === 'hold') return { ...g, prop: 'none', pose: 'armsUp', motion: 'hold' };
      return g;
    });
  }

  // ── banners: the measured sheets, in cloth ──
  const cloths: Cloth[] = [];
  const aoStandIns: [THREE.Mesh, THREE.Material][] = [];
  for (const { mesh, texture } of tifo.banners) {
    const g = new THREE.BufferGeometry();
    const n = mesh.positions.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(mesh.uvs, 2));
    const st = mesh.st ?? mesh.uvs;
    g.setAttribute('uv1', new THREE.Float32BufferAttribute(st, 2));
    g.setAttribute('aSt', new THREE.Float32BufferAttribute(st, 2));
    g.setAttribute('aSupport', new THREE.Float32BufferAttribute(mesh.support ?? new Array(n).fill(0), 1));
    g.setIndex(mesh.indices);
    g.computeVertexNormals();
    const front = mesh.kind === 'frontBanner';
    // a front banner is tied along the railing: barely moves, no hanging folds
    const cloth = makeCloth(texture, sheetAxes(mesh.positions, st), front ? { folds: 0.03, billow: 0.04, stripM: 1.5 } : {});
    cloths.push(cloth);
    const b = new THREE.Mesh(g, cloth.material);
    b.name = `tifo-${mesh.element}`;
    b.customDepthMaterial = cloth.depth;
    b.castShadow = true;
    b.receiveShadow = true;
    b.frustumCulled = false; // displaced in the shader
    aoStandIns.push([b, cloth.ao]);
    group.add(b);
  }

  // ── drapes: plain cloths hung over the front of vomitory portals, below the number plate ──
  // Portal geometry as render/podiums.ts builds it: an ordinary portal opens 2.6 m high at the mouth
  // with the plate on the head above; a stage-covered one has its face 0.4 m back, plate under the deck.
  const stageVom = new Set<Vomitory>();
  for (const st of stages) {
    const best = vomitories
      .filter((v) => v.entrance === st.entrance)
      .sort((a, b) => Math.hypot(a.mouth[0] - st.near[0], a.mouth[2] - st.near[1]) - Math.hypot(b.mouth[0] - st.near[0], b.mouth[2] - st.near[1]))[0];
    if (best) stageVom.add(best);
  }
  for (const el of tifo.spec.elements) {
    if (el.kind !== 'drape' || !el.entrances?.length) continue;
    const pid = el.colors?.[0];
    const hex = tifo.spec.palette.find((p) => p.id === pid)?.color ?? pid ?? '#c8102e';
    const W = el.size?.widthM ?? 3;
    const Hh = el.size?.heightM ?? 1.2;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 8;
    const c2 = cv.getContext('2d')!;
    c2.fillStyle = hex;
    c2.fillRect(0, 0, 8, 8);
    const art = new THREE.CanvasTexture(cv);
    art.colorSpace = THREE.SRGBColorSpace;
    for (const v of vomitories) {
      if (!el.entrances.includes(v.entrance) || !stands.has(v.stand as (typeof tifo.spec.stands)[number])) continue;
      const staged = stageVom.has(v);
      const yTop = staged ? v.roofY - 0.32 - 0.38 - 0.25 : v.floorY + 2.6;
      const back = staged ? 0.36 : 0;
      const [fx, fz] = v.facing;
      const cx = v.mouth[0] + fx * (0.05 - back);
      const cz = v.mouth[2] + fz * (0.05 - back);
      const w = Math.min(W, v.width - 0.2);
      const NX = 16;
      const NY = 8;
      const pos: number[] = [];
      const uv: number[] = [];
      const st: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= NY; j++)
        for (let i = 0; i <= NX; i++) {
          const sx = (i / NX - 0.5) * w; // across, along the portal (left to right as seen from the pitch)
          const ty = (j / NY) * Hh; // up the cloth
          // s × t = facing: the front of the cloth faces the pitch (its back draws as bare white fabric)
          pos.push(cx + fz * sx, yTop - Hh + ty, cz - fx * sx);
          uv.push(i / NX, j / NY);
          st.push(sx + w / 2, ty);
        }
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const a = j * (NX + 1) + i;
          idx.push(a, a + 1, a + NX + 2, a, a + NX + 2, a + NX + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('uv1', new THREE.Float32BufferAttribute(st, 2));
      g.setAttribute('aSt', new THREE.Float32BufferAttribute(st, 2));
      g.setAttribute('aSupport', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(0), 1));
      g.setIndex(idx);
      g.computeVertexNormals();
      // tied along the top: shallow folds, barely a breath of wind
      const cloth = makeCloth(art, sheetAxes(pos, st), { folds: 0.04, billow: 0.015, stripM: 0 });
      cloths.push(cloth);
      const m = new THREE.Mesh(g, cloth.material);
      m.name = `tifo-${el.id}-${v.entrance}`;
      m.customDepthMaterial = cloth.depth;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      aoStandIns.push([m, cloth.ao]);
      group.add(m);
    }
  }

  // ── streamers, flares, smoke ──
  const effects = buildEffects(store, tifo.spec, vomitories);
  group.add(effects.group);

  return {
    group,
    aoStandIns,
    casting,
    update: (t) => {
      cloths.forEach((c) => c.setTime(t));
      effects.update(t);
    },
    setNight: (night) => {
      cloths.forEach((c) => c.setNight(night));
      effects.setNight(night);
    },
    dispose: () => {
      effects.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
          o.customDepthMaterial?.dispose();
          aoStandIns.forEach(([, m]) => m.dispose());
        }
      });
      tifo.banners.forEach((b) => b.texture.dispose());
    },
  };
}
