import { Color, Group, Matrix4, Quaternion, Vector3, type Mesh, type MeshStandardMaterial, type PerspectiveCamera, type Scene } from 'three';
import type { CharacterLibrary, createHeroRow } from '../../labs/fan-engine/hero-row';
import { generateSupporter } from '../../labs/fan-engine/identity';
import { selectHeroes, type Candidate } from '../../labs/fan-engine/select-heroes';
import type { SeatStore } from '../geometry/seatplan';
import type { CrowdLayer } from './layer';
import { CLUB_OUTFITS, OUTFITS } from './outfits';
import { isSupporterShirt } from './supporter-shirts';
import { HAIR_COLORS, HAT_COLORS, PANTS_COLORS, SKIN_TONES } from './palette';
import type { Fan, StairSupporter } from './types';

// Vite fingerprints these in the stadium build. Constructing URLs doesn't fetch the GLBs.
// The bare-torso costume stays in CrowdLayer's instanced summer-body batch.
const templates = [
  new URL('../../labs/fan-engine/assets/supporter.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-02.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-03.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-04.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-05.glb', import.meta.url).href,
  new URL('../../labs/fan-engine/assets/supporter-06.glb', import.meta.url).href,
];
const CELL = 8, RADIUS = 16, BUDGET = 8, CACHE = 2 * BUDGET;
const kit = new Map([...OUTFITS, ...CLUB_OUTFITS].map(o => [o.id, o.sleeveColor]));
const printed = new Set(['hapoel-home', 'hapoel-away', 'hapoel-black', 'ultras-tee', 'retro-hapoel', 'maccabi-haifa-home']);
const tones = SKIN_TONES.map(hex => new Color(hex));
type Seat = Candidate & { index: number };
type Actor = ReturnType<typeof createHeroRow>;
type Engine = { library: CharacterLibrary; create: typeof createHeroRow };

function supporter(f: Fan, seat: Seat) {
  const t = Math.max(0, Math.min(1, f.skin)) * (tones.length - 1);
  const i = Math.min(Math.floor(t), tones.length - 2);
  const s = generateSupporter(seat, 5, {
    height: f.height, build: f.build,
    shirt: f.outfit === 'retro-hapoel' ? '#c8102e' : kit.get(f.outfit) ?? OUTFITS[0].sleeveColor,
    skin: '#' + tones[i].clone().lerp(tones[i + 1], t - i).getHexString(),
    pants: PANTS_COLORS[f.pants] ?? f.pants, hair: HAIR_COLORS[f.hairColor] ?? f.hairColor,
  });
  // These are generated crowd palette swatches, not explicitly painted skin.
  // Keep the complexion calibration of the photo texture on LOD promotion.
  s.automaticTints={skin:s.skin,hair:s.hair};
  // Match the source haircut family where a template exists. The six rigs
  // approximate outfits/faces; don't invent a scarf, hat or print on promotion.
  const cuts = f.hair === 'long' ? [2, 4] : [0, 1, 3, 5];
  s.model = s.model - s.model % templates.length + cuts[s.model % cuts.length];
  s.shirtPrint = printed.has(f.outfit);
  s.wearHat = !!f.hat;
  s.wearScarf = false;
  s.energy = f.energy;
  s.gesture=f.pose==='clap'||f.motion==='clap'?'clap':f.pose==='fist'||f.motion==='pump'?'fist':
    f.pose==='armsUp'?'both':'nod';
  return s;
}

/**
 * Optional, ordinary-stadium LOD. Pass the *final* cast (after tifo casting);
 * reserved values are SeatStore indices, not indices into the supplied array.
 * The host still calls CrowdLayer.update as usual. Height is the viewport height in CSS pixels.
 */
export function createForeground(store: SeatStore, scene: Scene, crowd: CrowdLayer, homeMatchGestures=false) {
  const group = new Group();
  group.name = 'ordinary-supporters';
  scene.add(group);
  let cast: Fan[] = [];
  const cells = new Map<string, Seat[]>();
  let deferredReserved: ReadonlySet<number> | undefined;
  const cache = new Map<string, Actor>(); // insertion order is LRU; detached actors are not animated
  const active = new Map<string, Seat>();
  let pending: Seat[] = [];
  let engine: Engine | undefined;
  let loading = false, failed = false, suspended = false, disposed = false, dirty = true;
  const eye = new Vector3(), lastEye = new Vector3(), rotation = new Quaternion(), lastRotation = new Quaternion();
  const lastProjection = new Matrix4();
  let lastHeight = -1, lastCheck = -Infinity;

  function demote(seat: Seat) {
    crowd.updateFan(seat.index, cast[seat.index]);
    cache.get(seat.key)!.group.removeFromParent();
    active.delete(seat.key);
  }
  function restore() {
    pending = [];
    if (active.size) {
      for (const seat of active.values()) demote(seat);
      crowd.commit();
    }
  }
  function clearCache() {
    for (const row of cache.values()) row.dispose();
    cache.clear();
  }
  function fallback(error: unknown) {
    failed = true;
    restore();
    clearCache();
    console.warn('Ordinary supporter LOD unavailable; keeping the original crowd.', error);
  }
  async function load() {
    if (loading || engine) return;
    loading = true;
    try {
      const { loadCharacters, createHeroRow } = await import('../../labs/fan-engine/hero-row');
      if (disposed || suspended || !pending.length) return;
      const library = await loadCharacters(templates);
      if (disposed) { library.dispose(); return; }
      engine = { library, create: createHeroRow };
      // Never promote the selection that started the request here: the camera,
      // active tifo, roster or preset can all have changed during the fetch.
      dirty = true;
    } catch (error) {
      if (!disposed) fallback(error);
    } finally { loading = false; }
  }

  function setRoster(fullCast: Fan[], reserved?: ReadonlySet<number>,stairs?:readonly StairSupporter[]) {
    if (disposed) return;
    // updateFan replaces a list element. Copy references once per cast so masking a
    // render slot never changes the caller's Fan or roster. No second crowd renderer.
    crowd.setFans(fullCast.slice(),stairs);
    cast = fullCast;
    active.clear(); pending = []; clearCache(); cells.clear();
    dirty = true; failed = false;
    // During a replay only the native batches render. Don't rebuild thousands
    // of foreground candidates on every cue. A resume without a recast still
    // needs the latest roster and its original reserved-seat exclusions.
    deferredReserved = suspended ? new Set(reserved) : undefined;
    if (!suspended) indexCast(reserved);
  }

  function indexCast(reserved?: ReadonlySet<number>) {
    for (let index = 0; index < cast.length; index++) {
      const f = cast[index], id = f.seat;
      const compatible=f.pose==='rest' && f.motion==='sway' || homeMatchGestures &&
        ['rest','clap','fist','armsUp'].includes(f.pose) && ['jump','bounce','pump','clap','still'].includes(f.motion);
      // These seats already get the rigged, instanced close-up with the actual artwork.
      // The gesture actor's generic number/crest or plain hat would erase the match kit.
      if (!f.present || f.height <= 0 || f.stance !== 'stand' || !compatible || isSupporterShirt(f.outfit) || f.outfit==='bare-torso' ||
          f.beanie || f.neckScarf ||
          f.prop !== 'none' || reserved?.has(id)) continue;
      const p = id * 3, d = id * 2, x = store.position[p], z = store.position[p + 2];
      const cell = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      let bin = cells.get(cell);
      if (!bin) { bin = []; cells.set(cell, bin); }
      const ticket = Number.parseInt(store.seat[id], 10);
      const n = Number.isFinite(ticket) ? ticket : id;
      bin.push({
        index, key: `seat:${id}`, position: [x, store.position[p + 1], z],
        facing: [store.facing[d], store.facing[d + 1]],
        pocket: `${store.section[id]}/${store.group[id]}/${store.row[id]}/${Math.floor(n / 2)}`,
        toward: n % 2 ? 1 : -1,
        present: true, height: f.height, stance: 'stand', prop: 'none',
      });
    }
  }

  function select(camera: PerspectiveCamera, height: number) {
    const nearby: Seat[] = [];
    for (let x = Math.floor((eye.x - RADIUS) / CELL); x <= Math.floor((eye.x + RADIUS) / CELL); x++) {
      for (let z = Math.floor((eye.z - RADIUS) / CELL); z <= Math.floor((eye.z + RADIUS) / CELL); z++) {
        const bin = cells.get(`${x},${z}`);
        if (!bin) continue;
        for (const seat of bin) {
          const [sx, sy, sz] = seat.position;
          if ((sx - eye.x) ** 2 + (sy + seat.height / 2 - eye.y) ** 2 + (sz - eye.z) ** 2 <= RADIUS ** 2)
            nearby.push(seat);
        }
      }
    }
    const selected = new Set(selectHeroes(nearby, camera, height, new Set(active.keys()), BUDGET));
    const before = active.size;
    for (const seat of active.values()) if (!selected.has(seat.key)) demote(seat);
    if (active.size !== before) crowd.commit();
    pending = nearby.filter(seat => selected.has(seat.key) && !active.has(seat.key));
  }

  function pose(row:Actor,seat:Seat,time:number) {
    const f=cast[seat.index],chant=homeMatchGestures&&['jump','bounce','pump','clap'].includes(f.motion);
    row.update(time,chant?'chant':'watch');
    // Same physical rise as the native crowd shader. No sliding the feet of
    // an ordinary idle supporter and no replacing historical hold/flag poses.
    const cycle=Math.sin(f.seat*127.1+311.7)*43758.5453;
    const phase=(cycle-Math.floor(cycle))*Math.PI*2;
    row.group.position.y=f.motion==='jump'?Math.max(0,Math.sin(time*11+phase))*.20*f.energy:
      f.motion==='bounce'?(Math.sin(time*12.4+phase)*.5+.5)*.06*f.energy:0;
  }
  function promote(time: number) {
    if (!pending.length) return;
    if (!engine) { void load(); return; }
    // Building a rig includes fitting the hands/skin. Spread a camera cut over
    // several frames; until its replacement has been constructed AND posed each
    // seat continues to use its original body, including in the AO pass.
    let builds = 0, changed = false;
    while (pending.length) {
      const seat = pending[pending.length - 1], fan = cast[seat.index];
      let row = cache.get(seat.key);
      if (row) cache.delete(seat.key); // touch
      else {
        if (builds >= 1) break;
        builds++;
        row = engine.create(engine.library, [supporter(fan, seat)], 1);
      }
      cache.set(seat.key, row);
      pose(row,seat,time);
      if (fan.hat) {
        const hat = row.group.getObjectByName('Cotton bucket hat') as Mesh | undefined;
        if (hat) (hat.material as MeshStandardMaterial).color.set(HAT_COLORS[fan.hat] ?? fan.hat);
      }
      group.add(row.group);
      // Both native colour and AO shaders multiply the WHOLE posed body by
      // height. Zero area hides this no-prop slot without changing its identity,
      // repacking every instance, rebuilding a mesh or recompiling a shader.
      active.set(seat.key, seat);
      crowd.updateFan(seat.index, { ...fan, height: 0 });
      pending.pop(); changed = true;
    }
    if (changed) crowd.commit();
    if (cache.size > CACHE) for (const [key, row] of cache) {
      if (!active.has(key)) { row.dispose(); cache.delete(key); }
      if (cache.size <= CACHE) break;
    }
  }

  return {
    setRoster,
    update(time: number, camera: PerspectiveCamera, height: number) {
      if (disposed || suspended || failed) return;
      if (deferredReserved) {
        indexCast(deferredReserved);
        deferredReserved = undefined;
      }
      if (!cells.size) return;
      camera.getWorldPosition(eye); camera.getWorldQuaternion(rotation);
      const travel = eye.distanceToSquared(lastEye), turn = Math.abs(rotation.dot(lastRotation));
      const moved = travel > .35 ** 2 || turn < .9997 || !lastProjection.equals(camera.projectionMatrix);
      // A hard cut/resize is immediate. Damped orbiting doesn't re-query thousands
      // of seats each tick; an unchanged view only animates up to BUDGET actors.
      const now = performance.now();
      if (dirty || height !== lastHeight || travel > 4 ** 2 || turn < .98 || (moved && now - lastCheck >= 150)) {
        lastEye.copy(eye); lastRotation.copy(rotation); lastProjection.copy(camera.projectionMatrix);
        lastHeight = height; lastCheck = now; dirty = false;
        select(camera, height);
      }
      try {
        for (const [key,seat] of active) pose(cache.get(key)!,seat,time);
        promote(time);
      } catch (error) { fallback(error); }
    },
    suspend(on: boolean) {
      if (disposed || suspended === on) return;
      suspended = on;
      if (on) restore();
      else { dirty = true; failed = false; }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      restore(); clearCache(); engine?.library.dispose(); engine = undefined;
      group.removeFromParent(); cells.clear(); cast = []; deferredReserved = undefined;
    },
  };
}
