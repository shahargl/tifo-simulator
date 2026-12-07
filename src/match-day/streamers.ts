import * as T from 'three';
import type { SeatStore } from '../geometry/seatplan';
import type { Fan } from '../crowd/types';
import type { TifoView } from '../tifo/render';
import { createHeroRow, loadCharacters } from '../../labs/fan-engine/hero-row';
import { photoCast } from '../../labs/fan-engine/photo-cast';
import { dressPhotoHats, placePhotoActors } from '../../labs/fan-engine/photo-hats';
import { photoHair } from '../../labs/fan-engine/photo-hair';
import { photoPhones } from '../../labs/fan-engine/photo-phones';
import { referenceCamera, referenceRay } from '../../labs/fan-engine/reference-camera';
import { createStreamerDecor } from '../../labs/fan-engine/reference-scene';
import { streamerMark } from './streamer-mark';

// Keep the lab's filename order: haircut and summer-costume assignments depend on it.
const models = ['supporter-02', 'supporter-03', 'supporter-04', 'supporter-05', 'supporter-06', 'supporter']
  .map(name => new URL(`../../labs/fan-engine/assets/${name}.glb`, import.meta.url).href);
const summer = new URL('../../labs/fan-engine/assets/summer/supporter.glb', import.meta.url).href;

/** Reconstructed match-day dressing on the supplied seat store. No world,
 * renderer, camera, crowd layer or clock of its own. Optional signal lets a
 * host discard a selection while GLBs are in flight, before cloning any rigs. */
export async function createStreamerDisplay(store: SeatStore, signal?: AbortSignal): Promise<TifoView> {
  signal?.throwIfAborted();
  const group = new T.Group();
  group.name = 'tifo:gate-4-5-streamers';
  const cleanup: (() => void)[] = [];
  const actors = new Map<number, T.Object3D>();
  const reserved = new Set<number>();
  let pose: ((seconds: number) => void) | undefined;
  let people: T.Group | undefined;
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    pose = undefined;
    people = undefined;
    actors.clear(); reserved.clear();
    for (const free of cleanup.reverse()) free();
    cleanup.length = 0;
    group.clear();
  }
  try {
    const mark = streamerMark(store);
    if (mark) {
      const cast = photoCast(store, mark.position, mark.target, 5, { ray: referenceRay });
      const library = await loadCharacters([...models, summer]);
      cleanup.push(library.dispose);
      signal?.throwIfAborted(); // even a late successful load has an owner
      const warm = new Set(cast.blocking.filter(b => b.mark.summer).map(b => b.key));
      const heroes = createHeroRow({ ...library, templates: library.templates.slice(0, -1),
        templateFor: f => warm.has(f.key) ? library.templates.at(-1) : undefined }, cast.fans, 32);
      cleanup.push(heroes.dispose);
      cleanup.push(dressPhotoHats(heroes.group, cast.hats));
      cleanup.push(photoHair(heroes.group, cast.fans));
      heroes.update(7, 'watch');

      // Fit the posed heads once in the photo solver's frame, then plant each
      // pair of feet on its real tread. Nothing follows the viewer on orbit.
      const frame = new T.Vector3(...referenceCamera.position).sub(new T.Vector3(...mark.position));
      for (const body of heroes.group.children) body.position.add(frame);
      placePhotoActors(heroes.group, cast.blocking);
      heroes.group.children.forEach((body, k) => {
        const seat = cast.indices[k], p = 3 * seat;
        const fx = store.facing[2 * seat], fz = store.facing[2 * seat + 1];
        body.position.sub(frame);
        const dx = body.position.x - store.position[p], dz = body.position.z - store.position[p + 2];
        const along = T.MathUtils.clamp(dx * fx + dz * fz, -.26, .21);
        const across = T.MathUtils.clamp(dx * fz - dz * fx, -.22, .22);
        body.position.set(store.position[p] + along * fx + across * fz, store.position[p + 1],
          store.position[p + 2] + along * fz - across * fx);
        body.userData.seat = seat;
        actors.set(seat, body);
      });
      const phones = photoPhones(heroes.group, cast.blocking);
      cleanup.push(phones.dispose);
      pose = seconds => { heroes.update(seconds, 'watch'); phones.update(); };
      pose(7);
      heroes.group.traverse(o => {
        if (!(o instanceof T.Mesh)) return;
        o.raycast = () => {}; // the underlying native seat remains pickable
        if (o instanceof T.SkinnedMesh) {
          // The lab always looks at the actors; other stadium cameras needn't
          // submit them. Allow ample room for bent arms and leaning heads.
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          o.boundingSphere = o.geometry.boundingSphere!.clone();
          o.boundingSphere.radius += .8;
          o.frustumCulled = true;
        }
      });
      // Keep only the photographer's standing space and the hero seats clear.
      // The next rows continue to be actual roster members in the native LOD.
      for (const seat of cast.excluded) reserved.add(seat);
      for (const { i } of cast.middle) reserved.delete(i);
      people = heroes.group;
      people.visible = false;
      group.add(people);
    }

    const decor = createStreamerDecor(store);
    cleanup.push(decor.dispose);
    group.add(decor.group);
    let lastTime = NaN;
    return {
      group, aoStandIns: [],
      casting(fans: Fan[]) {
        const row = people;
        if (disposed || !row) return fans;
        for (const body of actors.values()) body.visible = false;
        row.visible = false;
        lastTime = NaN;
        return fans.map(f => {
          if (!f.present || !reserved.has(f.seat)) return f;
          const body = actors.get(f.seat);
          if (body) { body.visible = true; row.visible = true; }
          // Suppress both native body and prop by seat, not array index. Keep
          // the full roster/order and never mutate the original profile.
          return { ...f, present: false, prop: 'none' };
        });
      },
      update(t: number) {
        if (disposed || !Number.isFinite(t) || t === lastTime) return;
        lastTime = t;
        if (people?.visible) pose?.(t);
        decor.update(t);
      },
      setNight(night: boolean) { if (!disposed) decor.setNight(night); },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
