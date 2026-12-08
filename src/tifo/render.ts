/**
 * Re-simulate a tifo from its directory: hand flags on the seats that held them, the crowd on the
 * rest of the stand, and the banners (drop and front) as the measured meshes
 * tools/tifo/extract_banner.py built, in cloth (cloth.ts).
 */
import * as THREE from 'three';
import { physicalKey, seatId, type SeatStore } from '../geometry/seatplan';
import { splitTifoId, type TifoBannerMesh, type TifoPose, type TifoSeatDesign, type TifoShow, type TifoSpec } from './types';
import { buildEffects, SHOW_ALL } from './effects';
import type { Fan } from '../crowd/types';
import { makeCloth, sheetAxes, type Cloth } from './cloth';
import type { Vomitory } from '../geometry/vomitories';

/** When an element is there during a show (its from / to); either end may be open. */
export interface ShowWindow {
  from?: number;
  to?: number;
}

export interface LoadedTifo {
  dir: string;
  spec: TifoSpec;
  /** The first seat map (seats: what most tifos have, one flag display). */
  seats: TifoSeatDesign | null;
  /** Every seat map, with when it is held up: a show of several displays changes flags between them. */
  seatMaps: { element: string; window: ShowWindow; seats: TifoSeatDesign }[];
  /** target: where the sheet moves to during the show (element moveTo), same vertices; window: when
   * the sheet is up during the show */
  banners: { mesh: TifoBannerMesh; texture: THREE.Texture; target?: TifoBannerMesh; move?: { from: number; to: number }; window: ShowWindow }[];
  pose: TifoPose | null;
  /** show.chapters[k].pose, loaded (null where a part names none) */
  chapterPoses: (TifoPose | null)[];
}

const within = (w: ShowWindow, t: number) => (w.from === undefined || t >= w.from) && (w.to === undefined || t < w.to);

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
  const mapped = spec.elements.filter((e) => e.seatMap);
  const sheets = spec.elements.filter((e) => e.kind === 'dropBanner' || e.kind === 'frontBanner');
  const [maps, pose, ...meshes] = await Promise.all([
    Promise.all(mapped.map((e) => json<TifoSeatDesign>(`${dir}/${e.seatMap}`))),
    poseFile ? json<TifoPose>(`${dir}/${poseFile}`) : null,
    ...sheets.map((e) => json<TifoBannerMesh>(`${dir}/design/${e.id}.mesh.json`)),
    ...sheets.map((e) => (e.moveTo ? json<TifoBannerMesh>(`${dir}/${e.moveTo.mesh}`) : null)),
  ]);
  const loader = new THREE.TextureLoader();
  const banners = (
    await Promise.all(
      sheets.map(async (el, k) => {
        const mesh = meshes[k];
        if (!mesh) return null;
        let target = meshes[sheets.length + k] ?? undefined;
        if (target && target.positions.length !== mesh.positions.length) {
          console.warn(`tifo: ${el.moveTo?.mesh} has other vertices than ${el.id}'s mesh; the sheet stays put`);
          target = undefined;
        }
        const texture = await loader.loadAsync(`${dir}/design/${mesh.texture}`);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 16;
        return {
          mesh, texture, target, move: target && el.moveTo ? { from: el.moveTo.from, to: el.moveTo.to } : undefined,
          window: { from: el.from, to: el.to },
        };
      }),
    )
  ).filter((b) => !!b);
  const chapterPoses = await Promise.all((spec.show?.chapters ?? []).map((c) => (c.pose ? json<TifoPose>(`${dir}/${c.pose}`) : null)));
  const seatMaps = mapped.flatMap((e, k) => (maps[k] ? [{ element: e.id, window: { from: e.from, to: e.to }, seats: maps[k]! }] : []));
  return { dir, spec, seats: seatMaps[0]?.seats ?? null, seatMaps, banners, pose, chapterPoses };
}

export interface TifoView {
  group: THREE.Group;
  /** Meshes and the material that draws them into the AO pass (render/scene.ts setAOStandIn). */
  aoStandIns: [THREE.Mesh, THREE.Material][];
  /** The crowd during the display: the given fans with the tifo's roles (flags, banner holders) applied. */
  casting(fans: Fan[]): Fan[];
  /** Changes when the show moves on to other roles (another display's flags): cast the crowd again. */
  castKey?(): string;
  /** t: the animation clock. A tifo with a show also runs its own show clock off it. */
  update(t: number): void;
  /** Present when the tifo plays (tifo.json show). */
  player?: TifoPlayer;
  /** Retime an existing measured movement at the current show clock, in place. */
  setMoveCue?(id: string, from: number, to: number): boolean;
  /** Closest visible sheet hit by this world-space ray, as its authored element id. */
  pickPart?(ray: THREE.Raycaster): string | undefined;
  setNight(night: boolean): void;
  dispose(): void;
}

/** A tifo that plays rests at show.rest until play(); the show clock then runs at real speed. */
export interface TifoPlayer {
  show: TifoShow;
  /** The show clock: seconds of the source video. */
  time(): number;
  playing(): boolean;
  /** Spectator playback skips the prelude; the editor can preview its entire source clock. */
  play(fromPlayhead?: boolean): void;
  pause(): void;
  /** Back to where it rests. */
  reset(): void;
  seek(s: number): void;
  /** Called when the show starts, pauses, ends or is reset. */
  onChange?: () => void;
}

/** A capo stage covers one vomitory (stadium.json structures.stages): its portal face sits deeper. */
export interface StageRef {
  entrance: string;
  near: [number, number];
}

interface MovingSheet {
  g: THREE.BufferGeometry;
  a: Float32Array; b: Float32Array;
  sa: Float32Array; sb: Float32Array;
  clip: number; from: number; to: number; at: number;
}

function positionSheet(m: MovingSheet, showT: number) {
  const k = THREE.MathUtils.smootherstep(showT, m.from, m.to);
  if (k === m.at) return;
  m.at = k;
  const pos = m.g.getAttribute('position') as THREE.BufferAttribute;
  const sup = m.g.getAttribute('aSupport') as THREE.BufferAttribute;
  const P = pos.array as Float32Array, S = sup.array as Float32Array;
  for (let i = 0; i < P.length; i++) P[i] = m.a[i] + (m.b[i] - m.a[i]) * k;
  // The cloth slides down behind the rail: below the clip line it is gathered there, held.
  for (let v = 0; v < S.length; v++) {
    S[v] = m.sa[v] + (m.sb[v] - m.sa[v]) * k;
    const floor = Math.min(m.clip, m.a[3 * v + 1]);
    if (P[3 * v + 1] < floor) {
      P[3 * v + 1] = floor;
      S[v] = 1;
    }
  }
  pos.needsUpdate = sup.needsUpdate = true;
  m.g.computeVertexNormals();
  // Raycasting lazily builds the bounding sphere. It is stale after a seek or cue edit.
  m.g.boundingSphere = m.g.boundingBox = null;
}

// The measured triangles follow a cut-out's outline, but cells at its edges and
// holes can still be transparent. Sample just the clicked texel, not a full artwork copy.
let pickPixel: CanvasRenderingContext2D | null = null;
function hitsArtwork(art: THREE.Texture, uv?: THREE.Vector2): boolean {
  const image = art.image as HTMLImageElement | undefined;
  if (!uv || !image?.width || !image.height) return true;
  const p = art.transformUv(uv.clone());
  const x = Math.min(image.width - 1, Math.floor(p.x * image.width));
  const y = Math.min(image.height - 1, Math.floor(p.y * image.height));
  if (art instanceof THREE.DataTexture && art.format === THREE.RGBAFormat && art.type === THREE.UnsignedByteType) {
    const data = art.image.data;
    return !data || data[4 * (y * image.width + x) + 3] >= 128;
  }
  try {
    if (!pickPixel) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 1;
      pickPixel = cv.getContext('2d', { willReadFrequently: true });
    }
    if (pickPixel) {
      pickPixel.clearRect(0, 0, 1, 1);
      pickPixel.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
      return pickPixel.getImageData(0, 0, 1, 1).data[3] >= 128;
    }
  } catch { pickPixel = null; } // unreadable image: use the measured sheet outline
  return true;
}

export function buildTifo(store: SeatStore, tifo: LoadedTifo, vomitories: Vomitory[] = [], stages: StageRef[] = []): TifoView {
  const group = new THREE.Group();
  group.name = `tifo:${tifo.spec.id}`;
  const fallback = tifo.spec.palette.find((p) => !p.match) ?? tifo.spec.palette[0];
  const stands = new Set(tifo.spec.stands);

  const show = tifo.spec.show ?? null;
  let showT = show ? show.rest : SHOW_ALL;

  // ── casting: which fan does what during the display ──
  type FieldKind = 'card' | 'flag';
  type Role = { kind: FieldKind; color: string; designed: boolean } | { kind: 'hold' };
  type Field = { window: ShowWindow; roles: Map<number, Role> };
  const fields: Record<FieldKind, Field[]> = { card: [], flag: [] };
  if (tifo.seatMaps.length) {
    const ids = new Map<string, number>();
    for (let i = 0; i < store.count; i++) ids.set(seatId(store, i), i);
    let surveyed: Map<string, number> | undefined;
    for (const m of tifo.seatMaps) {
      const el = tifo.spec.elements.find(e => e.id === m.element);
      const kind = el?.kind === 'cards' ? 'card' : 'flag', designed = el?.status === 'designed';
      const roles = new Map<number, Role>();
      for (const [sid, p] of Object.entries(m.seats.seats)) {
        // Historical ticket labels always keep their original last-match lookup.
        // Only a designed map can opt into a surveyed key for an ambiguous label.
        let i = ids.get(sid);
        if (i === undefined && designed && sid.startsWith('[')) {
          if (!surveyed) {
            surveyed = new Map();
            for (let j = 0; j < store.count; j++) surveyed.set(physicalKey(store, j), j);
          }
          i = surveyed.get(sid);
        }
        if (i !== undefined && p !== fallback?.id && m.seats.palette[p]) roles.set(i, { kind, color: m.seats.palette[p], designed });
      }
      fields[kind].push({ window: m.window, roles });
    }
  }
  const holders = new Map<number, Role>();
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
          holders.set(i, { kind: 'hold' });
          break;
        }
      }
    }
  }
  // Keep the first active field per material (as historically for flags); cards and
  // flags can be up simultaneously. The cast key changes at either field's boundary.
  const active = (maps: Field[]) => show ? maps.findIndex(m => within(m.window, showT)) : maps.length ? 0 : -1;
  const activeFlags = () => fields.card.length ? `${active(fields.flag)}:${active(fields.card)}` : active(fields.flag);
  function casting(fans: Fan[]): Fan[] {
    const flags = fields.flag[active(fields.flag)]?.roles, cards = fields.card[active(fields.card)]?.roles;
    return fans.map((f) => {
      if (!stands.has(store.stand[f.seat])) return f;
      // a tifo end is full and on its feet
      const g: Fan = { ...f, present: true, stance: 'stand' };
      const r = holders.get(f.seat) ?? flags?.get(f.seat) ?? cards?.get(f.seat);
      if (r?.kind === 'hold') return { ...g, prop: 'none', pose: 'armsUp', motion: 'hold' };
      if (r) {
        if (r.designed) delete g.flagAsset; // the author's ink, not a printed match-day flag
        if (r.kind === 'card') return { ...g, prop: 'card', propColor: r.color, pose: 'card', motion: 'hold' };
        return { ...g, prop: 'flag', propColor: r.color, pose: 'flag', motion: 'wave',
          energy: r.designed ? f.energy : 0.55 + (f.energy % 0.45) };
      }
      return g;
    });
  }

  // ── banners: the measured sheets, in cloth ──
  const cloths: Cloth[] = [];
  const aoStandIns: [THREE.Mesh, THREE.Material][] = [];
  type Sheet = THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  const sheets = new Map<Sheet, { id: string; art: THREE.Texture }>();
  const moving = new Map<string, MovingSheet>();
  const timed: { mesh: THREE.Mesh; window: ShowWindow }[] = []; // sheets up for part of a show
  for (const { mesh, texture, target, move, window } of tifo.banners) {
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
    if (target && move) {
      const n0 = mesh.positions.length / 3;
      moving.set(mesh.element, {
        g, a: Float32Array.from(mesh.positions), b: Float32Array.from(target.positions),
        sa: Float32Array.from(mesh.support ?? new Array(n0).fill(0)), sb: Float32Array.from(target.support ?? new Array(n0).fill(0)),
        clip: target.clipY ?? -Infinity, from: move.from, to: move.to, at: 0,
      });
    }
    const front = mesh.kind === 'frontBanner';
    // a front banner is tied along the railing: barely moves, no hanging folds
    const cloth = makeCloth(texture, sheetAxes(mesh.positions, st), front ? { folds: 0.03, billow: 0.04, stripM: 1.5 } : {});
    cloths.push(cloth);
    const b = new THREE.Mesh(g, cloth.material);
    sheets.set(b, { id: mesh.element, art: texture });
    b.name = `tifo-${mesh.element}`;
    b.customDepthMaterial = cloth.depth;
    b.castShadow = true;
    b.receiveShadow = true;
    b.frustumCulled = false; // displaced in the shader
    aoStandIns.push([b, cloth.ao]);
    group.add(b);
    if (window.from !== undefined || window.to !== undefined) timed.push({ mesh: b, window });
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
      sheets.set(m, { id: el.id, art });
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

  // ── the show clock: rests at show.rest; play() runs it from playFrom to end at real speed ──
  let running = false;
  let lastT: number | null = null;
  const player: TifoPlayer | undefined = show
    ? {
        show,
        time: () => showT,
        playing: () => running,
        play(fromPlayhead = false) {
          const start = fromPlayhead ? 0 : show.playFrom ?? show.rest;
          if (showT >= show.end || showT < start) showT = start;
          running = true;
          player!.onChange?.();
        },
        pause() {
          running = false;
          player!.onChange?.();
        },
        reset() {
          running = false;
          showT = show.rest;
          player!.onChange?.();
        },
        seek(s) {
          showT = THREE.MathUtils.clamp(s, 0, show.end);
          player!.onChange?.();
        },
      }
    : undefined;
  const view: TifoView = {
    setMoveCue(id, from, to) {
      const m = moving.get(id);
      if (!m || !show || !Number.isFinite(show.end) || !Number.isFinite(from) || !Number.isFinite(to)
          || from < 0 || from >= to || to > show.end) return false;
      m.from = from;
      m.to = to;
      positionSheet(m, showT);
      return true;
    },
    pickPart(ray) {
      for (let o: THREE.Object3D | null = group; o; o = o.parent) if (!o.visible) return undefined;
      group.updateWorldMatrix(true, false);
      const visible = Array.from(sheets.keys()).filter(m => m.visible && m.material.visible);
      for (const mesh of visible) mesh.updateWorldMatrix(false, false);
      for (const hit of ray.intersectObjects<Sheet>(visible, false)) {
        const sheet = sheets.get(hit.object)!;
        if (hitsArtwork(sheet.art, hit.uv)) return sheet.id;
      }
      return undefined;
    },
    group,
    aoStandIns,
    casting,
    castKey: () => String(activeFlags()),
    player,
    update: (t) => {
      const dt = lastT === null ? 0 : Math.min(0.25, Math.max(0, t - lastT));
      lastT = t;
      if (show && running) {
        showT += dt;
        if (showT >= show.end) {
          showT = show.end;
          running = false;
          player?.onChange?.();
        }
      }
      // sheets on the move: eased between their two meshes
      for (const m of moving.values()) positionSheet(m, showT);
      if (show) for (const { mesh, window } of timed) mesh.visible = within(window, showT);
      cloths.forEach((c) => c.setTime(t));
      effects.update(t, showT);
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
  return view;
}
