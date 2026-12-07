import type { SeatStore } from '../geometry/seatplan';
import { referenceCamera } from '../../labs/fan-engine/reference-camera';

type XYZ = [number, number, number];

/** Source-photo blocking mark on the *native* tread, not the lab's reshaped
 * back row. A host may use this sightline, but no display owns a camera. */
export function streamerMark(store: SeatStore) {
  const i = store.seat.findIndex((ticket, i) => ticket === '198' && store.row[i] === '31' &&
    store.group[i] === '46' && store.sections[store.section[i]].name === '317');
  if (i < 0) return null;
  const p = i * 3;
  const position: XYZ = [store.position[p] + .28, store.position[p + 1] + 1.89, store.position[p + 2] - .15];
  const target: XYZ = [...position];
  for (let k = 0; k < 3; k++) target[k] += referenceCamera.target[k] - referenceCamera.position[k];
  return { position, target };
}
