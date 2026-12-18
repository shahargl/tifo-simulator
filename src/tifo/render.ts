/**
 * Re-simulate a tifo from its directory: hand flags on the seats that held them, the crowd on the
 * rest of the stand, and the banners (drop and front) as the measured meshes
 * tools/tifo/extract_banner.py built, in cloth (cloth.ts).
 */
import * as THREE from 'three';
import type { SeatStore } from '../geometry/seatplan';
import { armsUp, flagDesign, holdCard, waveOrHold } from './flag-design';
import { splitTifoId, type TifoBannerMesh, type TifoFlashTrack, type TifoPose, type TifoSeatDesign, type TifoShow, type TifoSpec } from './types';
import { buildEffects, SHOW_ALL } from './effects';
import { bindLightBearers, carrying, castLightBearers } from './replay-bearers';
import type { Fan } from '../crowd/types';
import { inBlocks } from '../crowd/generate';
import { dressCast } from './supporter-dress';
import { makeCloth, sheetAxes, type Cloth } from './cloth';
import type { Vomitory } from '../geometry/vomitories';
import type { Quality } from '../render/quality';

/** When an element is there during a show (its from / to); either end may be open. */
export interface ShowWindow {
  from?: number;
  to?: number;
}

export interface HoistAnimSpec {
  durationS: number;
  baseY: number;
  heightM: number;
}

export interface LoadedTifo {
  dir: string;
  spec: TifoSpec;
  /** The first seat map (seats: what most tifos have, one flag display). */
  seats: TifoSeatDesign | null;
  /** Every seat map, with when it is held up: a show of several displays changes flags between them. */
  seatMaps: { element: string; window: ShowWindow; seats: TifoSeatDesign }[];
  /** target: where the sheet moves to during the show (element moveTo), same vertices; window: when
   * the sheet is up during the show; hoist: pulley raise animation from front rail to full height */
  banners: {
    mesh: TifoBannerMesh;
    texture: THREE.Texture;
    target?: TifoBannerMesh;
    move?: { from: number; to: number };
    hoist?: HoistAnimSpec;
    window: ShowWindow;
  }[];
  pose: TifoPose | null;
  /** show.chapters[k].pose, loaded (null where a part names none) */
  chapterPoses: (TifoPose | null)[];
  flashTracks?: ReadonlyMap<string, TifoFlashTrack>;
}

const within = (w: ShowWindow, t: number) => (w.from === undefined || t >= w.from) && (w.to === undefined || t < w.to);

async function json<T>(url: string): Promise<T | null> {
  const r = await fetch(url, { cache: 'no-cache' }); // revalidated, so a cached copy never meets a newer build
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
    ? { ...full, title: phase.title, stands: phase.stands ?? full.stands, elements: full.elements.filter((e) => phase.elements.includes(e.id)) }
    : full;
  const poseFile = (phase && full.analysis?.phasePoses?.[phase.id]) ?? full.analysis?.poses?.[0];
  const mapped = spec.elements.filter((e) => e.seatMap);
  const sheets = spec.elements.filter((e) => e.kind === 'dropBanner' || e.kind === 'frontBanner' || e.kind === 'manuela');
  const [maps, tracks, pose, ...meshes] = await Promise.all([
    Promise.all(mapped.map((e) => json<TifoSeatDesign>(`${dir}/${e.seatMap}`))),
    Promise.all(spec.elements.filter(e => e.placement?.strobe?.track).map(async e => {
      const path = e.placement!.strobe!.track!;
      const data = await json<TifoFlashTrack>(`${dir}/${path}`);
      if (!data || !(data.fps > 0) || !Array.isArray(data.frames) || !Array.isArray(data.seats))
        throw new Error(`Missing or invalid flash track: ${dir}/${path}`);
      return [e.id, data] as const;
    })),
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
  return { dir, spec, seats: seatMaps[0]?.seats ?? null, seatMaps, banners, pose, chapterPoses, flashTracks: new Map(tracks) };
}

export interface TifoView {
  group: THREE.Group;
  /** Meshes and the material that draws them into the AO pass (render/scene.ts setAOStandIn). */
  aoStandIns: [THREE.Mesh, THREE.Material][];
  /** The crowd during the display: the given fans with the tifo's roles (flags, banner holders) applied. */
  casting(fans: Fan[]): Fan[];
  /** Changes when the show moves on to other roles (another display's flags): cast the crowd again. */
  castKey?(): string;
  /** Editable maps keyed by tifo element ID. Changes recast on the next frame. */
  flagDesigns?: ReadonlyMap<string, ReturnType<typeof flagDesign>>;
  /** Replays whose hand props follow the source clock need their bodies on that clock as well. */
  crowdTime?(): number;
  reservedSeats?(): ReadonlySet<number>;
  /** Club cloths fixed to the stand (standBanners ids) hidden behind a manuela up now. */
  covered?(): string[];
  /** t: the animation clock. A tifo with a show also runs its own show clock off it. */
  update(t: number): void;
  /** Re-trigger vertical Manuela hoist-up pulley animations from the bottom rail. */
  replayHoist?(): void;
  /** True while any vertical Manuela is mid-hoist so the renderer stays at full 60fps. */
  isHoisting?(): boolean;
  /** Present when the tifo plays (tifo.json show). */
  player?: TifoPlayer;
  setNight(night: boolean): void;
  dispose(): void;
}

/** A tifo that plays rests at show.rest until play(); the show clock then runs at real speed. */
export interface TifoPlayer {
  show: TifoShow;
  /** The show clock: seconds of the source video. */
  time(): number;
  playing(): boolean;
  /** Run the show from its start (again, once it has ended). */
  play(): void;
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

export function buildTifo(store: SeatStore, tifo: LoadedTifo, vomitories: Vomitory[] = [], stages: StageRef[] = [], quality: Quality = 'auto'): TifoView {
  const group = new THREE.Group();
  group.name = `tifo:${tifo.spec.id}`;
  const fallback = tifo.spec.palette.find((p) => !p.match) ?? tifo.spec.palette[0];
  const stands = new Set(tifo.spec.stands);

  const show = tifo.spec.show ?? null;
  let showT = show ? show.rest : SHOW_ALL;

  // ── casting: which fan does what during the display ──
  // Flags & cards: one seat map per display; a show of several holds up each in its own window.
  const flagRoles = tifo.seatMaps.map(({element, window, seats}) => {
    const el = tifo.spec.elements.find(e => e.id === element);
    const roleKind = el?.kind === 'cards' ? 'card' : 'flag';
    return {element, window, design: flagDesign(store, seats, el?.colors, fallback?.id, roleKind)};
  });
  const holders = new Map<number, {kind: 'hold'}>();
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
  // Active flag/card displays at the show's time (without a show: all untimed seat maps coexist across stands)
  const activeFlagIndices = () =>
    show
      ? flagRoles.reduce<number[]>((acc, m, idx) => (within(m.window, showT) ? (acc.push(idx), acc) : acc), [])
      : flagRoles.map((_, idx) => idx);
  // blocks that keep their own crowd through the display (render.keepBlocks: the visiting fans)
  const keepList = tifo.spec.render?.keepBlocks ?? [];
  const emptyList = tifo.spec.render?.emptyBlocks ?? [];
  const srgbFlag = tifo.spec.render?.srgbFlags;
  const dress=tifo.spec.elements.find(e=>e.kind==='supporterDress')?.dress;
  const print=tifo.spec.elements.find(e=>e.handPrint)?.handPrint;
  const costumes=new WeakMap<Fan[],ReturnType<typeof dressCast>>();
  // Change the cast just once at lift-off. Individual hands animate against
  // the replay clock in the crowd shader, without rebuilding the stadium per frame.
  const printsUp=()=>!!print && (!show || !print.raise || showT>=print.raise[0]);
  function casting(fans: Fan[]): Fan[] {
    let costume=costumes.get(fans);
    if(dress && fans.length && !costume){
      costume=dressCast(store,dress,print,tifo.dir,fans);
      costumes.set(fans,costume);
    }
    const activeMaps = activeFlagIndices().map((idx) => flagRoles[idx].design.roles);
    const lookupRole = (seat: number) => {
      for (const map of activeMaps) {
        const hit = map.get(seat);
        if (hit) return hit;
      }
      return undefined;
    };
    const activeBearers = bearers.active(showT);
    const result = fans.map((f): Fan => {
      if (emptyList.length && inBlocks(emptyList, store, f.seat)) {
        return f.present ? { ...f, present: false, prop: 'none' } : f;
      }
      if (!stands.has(store.stand[f.seat])) return f;
      if (keepList.length && inBlocks(keepList, store, f.seat)) return f;
      // Clothing displays describe only their occupied sector, not a fully standing end.
      const g: Fan = costume ? costume(f,printsUp()) : { ...f, present: true, stance: 'stand' };
      if(g===f)return f; // vacant seat or outside this clothing display
      if (activeBearers.has(f.seat)) return carrying(g);
      const r = holders.get(f.seat) ?? lookupRole(f.seat);
      const fp = tifo.spec.render?.flagPattern;
      // Block stands (render.flagPattern.blockStands): each seat-plan block is one colour, worn by
      // nearly everyone in it, so the stand reads as a checkerboard of squares; few hold a flag.
      // blockColors names the colour of a block where it was read; elsewhere the seat map's own.
      if (fp?.blockStands?.includes(store.stand[f.seat]) && r?.kind !== 'hold') {
        let cid = fp.blockColors?.[store.sections[store.section[f.seat]].name] ?? (r?.kind === 'flag' ? r.id : undefined);
        // a tier split into row bands: the listed rows wear the other colour (the east upper tier is two rows of squares)
        if (cid && fp.blockInvert?.length && inBlocks(fp.blockInvert, store, f.seat)) cid = cid === fp.colors[0] ? fp.colors[1] : cid === fp.colors[1] ? fp.colors[0] : cid;
        const col = cid ? tifo.spec.palette.find((q) => q.id === cid)?.color : undefined;
        const shirt = cid ? fp.shirts?.[cid] : undefined;
        if (cid && col && shirt) {
          const share = fp.blockShirtShare ?? 92;
          if ((f.seat * 2654435761 >>> 0) % 100 < share) g.outfit = shirt;
          const hold = store.t[f.seat] > (fp.upperT ?? 2) ? fp.blockHoldShareUpper ?? fp.blockHoldShare ?? 15 : fp.blockHoldShare ?? 25;
          return waveOrHold(g, col, hold, tifo.spec.render?.terraceFlags, srgbFlag);
        }
      }
      if (r?.kind === 'card') {
        return holdCard(g, r.color);
      }
      if (r?.kind === 'flag') {
        // a block that holds one colour mostly wears it too (render.flagPattern.shirts), so the blocks read from afar
        const shirts = fp?.shirts, shirt = shirts?.[r.id];
        if (shirt && (f.seat * 2654435761 >>> 0) % 100 < (fp?.shirtShare ?? 80)) g.outfit = shirt;
        const hold = fp?.upperT !== undefined && store.t[f.seat] > fp.upperT ? fp.holdShareUpper ?? fp.holdShare : fp?.holdShare;
        // not every fan has a flag: some clap or just stand with arms up
        return waveOrHold(g, r.color, hold, tifo.spec.render?.terraceFlags, srgbFlag);
      }
      if (r?.kind === 'hold') return armsUp(g);
      return g;
    });
    bearers.sync(result);
    if(show && cast.parts.length) bearers.update(showT,showT);
    return result;
  }

  // ── banners: the measured sheets, in cloth ──
  const cloths: Cloth[] = [];
  const nightBannerGain = tifo.spec.render?.night?.bannerGain;
  const aoStandIns: [THREE.Mesh, THREE.Material][] = [];
  const moving: { g: THREE.BufferGeometry; a: Float32Array; b: Float32Array; sa: Float32Array; sb: Float32Array; clip: number; from: number; to: number; at: number }[] = [];
  const hoisting: {
    element: string;
    g: THREE.BufferGeometry;
    fullPos: Float32Array;
    fullSup: Float32Array;
    baseY: number;
    heightM: number;
    durationS: number;
    elapsed: number;
    done: boolean;
    ropes?: { g: THREE.BufferGeometry; full: Float32Array };
  }[] = [];
  const applyHoistAt = (h: (typeof hoisting)[number], p: number) => {
    const pos = h.g.getAttribute('position') as THREE.BufferAttribute;
    const sup = h.g.getAttribute('aSupport') as THREE.BufferAttribute;
    const P = pos.array as Float32Array;
    const S = sup.array as Float32Array;
    const drop = h.heightM * (1 - p);
    const sway = Math.sin(p * Math.PI) * 0.14;
    for (let v = 0; v < S.length; v++) {
      const x = h.fullPos[3 * v];
      const yFull = h.fullPos[3 * v + 1];
      const z = h.fullPos[3 * v + 2];
      const yCur = yFull - drop;
      if (yCur <= h.baseY) {
        P[3 * v] = x;
        P[3 * v + 1] = h.baseY;
        P[3 * v + 2] = z;
        S[v] = 1;
      } else {
        const riseFrac = Math.min(1, (yCur - h.baseY) / Math.max(0.5, h.heightM));
        P[3 * v] = x + sway * riseFrac;
        P[3 * v + 1] = yCur;
        P[3 * v + 2] = z;
        // Bottom edge entering from rail stays slightly pinched until it clears the rail
        S[v] = yCur < h.baseY + 0.65 ? Math.max(h.fullSup[v], 0.85) : h.fullSup[v];
      }
    }
    pos.needsUpdate = true;
    sup.needsUpdate = true;
    h.g.computeVertexNormals();

    if (h.ropes) {
      const rPos = h.ropes.g.getAttribute('position') as THREE.BufferAttribute;
      const R = rPos.array as Float32Array;
      const segs = R.length / 6;
      const railY = h.baseY + 0.35;
      for (let s = 0; s < segs; s++) {
        const i = s * 6;
        // Start endpoint (attached to rising top bar of Manuela)
        R[i] = h.ropes.full[i];
        R[i + 1] = Math.max(railY, h.ropes.full[i + 1] - drop);
        R[i + 2] = h.ropes.full[i + 2];
        // End endpoint: for the last segment (horizontal top suspension bar) BOTH ends rise;
        // for diagonal pulley cables, the far anchor stays fixed on the upper stand!
        R[i + 3] = h.ropes.full[i + 3];
        R[i + 4] = s === segs - 1 ? Math.max(railY, h.ropes.full[i + 4] - drop) : h.ropes.full[i + 4];
        R[i + 5] = h.ropes.full[i + 5];
      }
      rPos.needsUpdate = true;
    }
  };
  const timed: { mesh: THREE.Mesh; window: ShowWindow }[] = []; // sheets up for part of a show
  const timedRopes: { obj: THREE.Object3D; window: ShowWindow }[] = [];
  for (const { mesh, texture, target, move, hoist, window } of tifo.banners) {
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
      moving.push({
        g, a: Float32Array.from(mesh.positions), b: Float32Array.from(target.positions),
        sa: Float32Array.from(mesh.support ?? new Array(n0).fill(0)), sb: Float32Array.from(target.support ?? new Array(n0).fill(0)),
        clip: target.clipY ?? -Infinity, from: move.from, to: move.to, at: 0,
      });
    }
    const isHoistedManuela = Boolean(hoist && hoist.durationS > 0 && hoist.heightM > 0.5);
    if (isHoistedManuela && hoist) {
      const entry: (typeof hoisting)[number] = {
        element: mesh.element,
        g,
        fullPos: Float32Array.from(mesh.positions),
        fullSup: Float32Array.from(mesh.support ?? new Array(n).fill(0)),
        baseY: hoist.baseY,
        heightM: hoist.heightM,
        durationS: hoist.durationS,
        elapsed: 0,
        done: false,
      };
      hoisting.push(entry);
    }
    const front = mesh.kind === 'frontBanner' || (mesh.kind === 'manuela' && !isHoistedManuela);
    // Rail banners are tied taut along the railing; tall vertical hoisted Manuelas carry soft floodlit fabric folds & breeze billow
    const clothOpts = isHoistedManuela
      ? { folds: 0.14, billow: 0.16, stripM: 1.6 }
      : front
        ? { folds: 0.03, billow: 0.04, stripM: 1.5 }
        : {};
    const cloth = makeCloth(texture, sheetAxes(mesh.positions, st), clothOpts);
    cloths.push(cloth);
    const b = new THREE.Mesh(g, cloth.material);
    b.name = `tifo-${mesh.element}`;
    b.customDepthMaterial = cloth.depth;
    b.castShadow = true;
    b.receiveShadow = true;
    b.frustumCulled = false; // displaced in the shader
    aoStandIns.push([b, cloth.ao]);
    group.add(b);
    if (window.from !== undefined || window.to !== undefined) timed.push({ mesh: b, window });
  }

  // ── rigging: the ropes a sheet hangs from, as measured (element.ropes). The extractor's mesh.ropes
  // are a rule (sheet top to the rear wall), not seen in footage, so they aren't drawn. ──
  // Thin lines: a rope is a few millimetres across, under a pixel from any seat, and floodlit it
  // reads as a fine pale line against the night sky.
  const ropeMat = new THREE.LineBasicMaterial({ color: '#d9d6cc', transparent: true, opacity: 0.75 });
  for (const el of tifo.spec.elements) {
    const segs = (el.ropes ?? []).filter((r) => r.length === 6);
    if (!segs.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(segs.flat(), 3));
    const lines = new THREE.LineSegments(g, ropeMat);
    lines.name = `tifo-${el.id}-ropes`;
    lines.frustumCulled = false;
    lines.userData.cameraSolid = false;
    group.add(lines);
    const linkedHoist = hoisting.find((h) => h.element === el.id);
    if (linkedHoist) {
      linkedHoist.ropes = { g, full: Float32Array.from(segs.flat()) };
    }
    if (el.from !== undefined || el.to !== undefined) timedRopes.push({ obj: lines, window: { from: el.from, to: el.to } });
  }
  // Start hoisting Manuelas gathered at the bottom rail so there is no full-height flash on frame 0
  for (const h of hoisting) applyHoistAt(h, 0);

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

  // ── seat covers: a tarpaulin laid over empty seats, in strips along seat columns ──
  // Each strip follows the rake: per row, the seat tops from the strip's first seat number to its
  // last (an aisle is bridged), joined row to row. A few centimetres of wrinkle, deterministic.
  for (const el of tifo.spec.elements) {
    if (el.kind !== 'seatCover' || !el.cover) continue;
    const lift = el.cover.liftM ?? 0.5;
    el.cover.strips.forEach((strip, k) => {
      const [lo, hi] = strip.seats;
      const rows = new Map<number, [number, number][]>(); // row → [seat number, seat index]
      for (let i = 0; i < store.count; i++) {
        if (!inBlocks(el.cover!.blocks, store, i)) continue;
        const r = Number.parseInt(store.row[i], 10);
        const n = Number.parseInt(store.seat[i], 10);
        if (!Number.isFinite(r) || !Number.isFinite(n) || n < lo || n > hi) continue;
        if (!rows.has(r)) rows.set(r, []);
        rows.get(r)!.push([n, i]);
      }
      const rowKeys = [...rows.keys()].sort((a, b) => a - b).filter((r) => rows.get(r)!.length >= 2);
      if (rowKeys.length < 2) return;
      const NS = Math.max(2, Math.round((hi - lo + 1) * 1.5)); // columns across the strip
      const at = (r: number, s: number): THREE.Vector3 => {
        const row = rows.get(r)!.sort((a, b) => a[0] - b[0]);
        let a = row[0], b = row[row.length - 1];
        for (let j = 0; j + 1 < row.length; j++) if (row[j][0] <= s && row[j + 1][0] >= s) { a = row[j]; b = row[j + 1]; break; }
        const t = b[0] === a[0] ? 0 : THREE.MathUtils.clamp((s - a[0]) / (b[0] - a[0]), 0, 1);
        const P = store.position;
        return new THREE.Vector3(
          P[a[1] * 3] + (P[b[1] * 3] - P[a[1] * 3]) * t,
          P[a[1] * 3 + 1] + (P[b[1] * 3 + 1] - P[a[1] * 3 + 1]) * t,
          P[a[1] * 3 + 2] + (P[b[1] * 3 + 2] - P[a[1] * 3 + 2]) * t,
        );
      };
      const pos: number[] = [];
      const idx: number[] = [];
      rowKeys.forEach((r, jr) => {
        for (let c = 0; c <= NS; c++) {
          const s = lo - 0.5 + ((hi - lo + 1) * c) / NS;
          const p = at(r, s);
          const wrinkle = 0.045 * Math.sin(s * 1.9 + r * 0.8 + k * 2) * Math.cos(r * 0.37 - s * 0.6);
          pos.push(p.x, p.y + lift + wrinkle, p.z);
        }
        if (jr > 0) {
          const a = (jr - 1) * (NS + 1);
          const b = jr * (NS + 1);
          for (let c = 0; c < NS; c++) idx.push(a + c, b + c, b + c + 1, a + c, b + c + 1, a + c + 1);
        }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(
        g,
        new THREE.MeshStandardMaterial({ color: strip.color, roughness: strip.roughness ?? 0.6, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
      );
      m.name = `tifo-${el.id}-${k}`;
      m.receiveShadow = true;
      m.frustumCulled = false;
      group.add(m);
    });
  }

  // ── streamers, flares, smoke ──
  const occupied = new Set(holders.keys());
  if(tifo.spec.elements.some(e=>e.placement?.handheld))
    for (const map of flagRoles) for (const seat of map.design.roles.keys()) occupied.add(seat);
  const cast = castLightBearers(store,tifo.spec,tifo.flashTracks,occupied);
  const effects = buildEffects(store, cast.spec, vomitories, cast.tracks, quality);
  const bearers = bindLightBearers(store,cast.parts,effects.group);
  group.add(effects.group,bearers.group);

  // ── the show clock: rests at show.rest; play() runs it from playFrom to end at real speed ──
  let running = false;
  let lastT: number | null = null;
  const player: TifoPlayer | undefined = show
    ? {
        show,
        time: () => showT,
        playing: () => running,
        play() {
          const start = show.playFrom ?? show.rest;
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
    group,
    aoStandIns,
    casting,
    flagDesigns: new Map(flagRoles.map(m => [m.element, m.design])),
    castKey: () => {
      const indices = activeFlagIndices();
      const idxKey = indices.length ? indices.map((i) => `${i}:${flagRoles[i].design.revision}`).join(',') : '-1';
      return `${idxKey}:${bearers.key(showT)}${printsUp()?':prints':''}`;
    },
    // Only tracked bearers need the whole pose frozen to the show clock.
    // A two-stick display cues the lift separately from ongoing cheering.
    crowdTime: show && cast.parts.length ? () => showT : undefined,
    reservedSeats: cast.parts.length ? () => bearers.active(showT) : undefined,
    covered: () => tifo.spec.elements.flatMap((e) => (e.kind === 'manuela' && e.covers && (!show || within({ from: e.from, to: e.to }, showT)) ? e.covers : [])),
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
      for (const m of moving) {
        const k = THREE.MathUtils.smootherstep(showT, m.from, m.to);
        if (k === m.at) continue;
        m.at = k;
        const pos = m.g.getAttribute('position') as THREE.BufferAttribute;
        const sup = m.g.getAttribute('aSupport') as THREE.BufferAttribute;
        const P = pos.array as Float32Array, S = sup.array as Float32Array;
        for (let i = 0; i < P.length; i++) P[i] = m.a[i] + (m.b[i] - m.a[i]) * k;
        // the cloth slides down behind the rail: below the clip line it is gathered there, held
        for (let v = 0; v < S.length; v++) {
          S[v] = m.sa[v] + (m.sb[v] - m.sa[v]) * k;
          const floor = Math.min(m.clip, m.a[3 * v + 1]); // nothing rises: the foot already hangs lower
          if (P[3 * v + 1] < floor) {
            P[3 * v + 1] = floor;
            S[v] = 1;
          }
        }
        pos.needsUpdate = sup.needsUpdate = true;
        m.g.computeVertexNormals();
      }
      // Vertical Manuela pulley hoist-up animation (rises top-edge first from front rail to full height;
      // capped dt step keeps the lift silky smooth even if frame 0 compiles shaders!)
      for (const h of hoisting) {
        if (h.done) continue;
        h.elapsed += Math.min(0.05, dt);
        const p = THREE.MathUtils.smootherstep(h.elapsed, 0, h.durationS);
        applyHoistAt(h, p);
        if (h.elapsed >= h.durationS) {
          applyHoistAt(h, 1);
          h.done = true;
        }
      }
      if (show) for (const { mesh, window } of timed) mesh.visible = within(window, showT);
      if (show) for (const { obj, window } of timedRopes) obj.visible = within(window, showT);
      const animationTime = show && cast.parts.length ? showT : t;
      cloths.forEach((c) => c.setTime(animationTime));
      bearers.update(animationTime,showT);
      effects.update(animationTime, showT);
    },
    replayHoist: () => {
      for (const h of hoisting) {
        h.elapsed = 0;
        h.done = false;
        applyHoistAt(h, 0);
      }
    },
    isHoisting: () => hoisting.some((h) => !h.done),
    setNight: (night) => {
      for (const c of cloths) {
        c.setNight(night);
        if (nightBannerGain !== undefined) c.material.color.setScalar(night ? nightBannerGain : 1);
      }
      effects.setNight(night);
    },
    dispose: () => {
      bearers.dispose();
      effects.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.LineSegments) o.geometry.dispose();
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
          o.customDepthMaterial?.dispose();
          aoStandIns.forEach(([, m]) => m.dispose());
        }
      });
      tifo.banners.forEach((b) => b.texture.dispose());
      ropeMat.dispose();
    },
  };
  return view;
}
