import { teddyMatch, visitingStairs } from '../render/teddy-match';
import { buildTeddyTerrace } from '../render/teddy-terrace';
import type { Venue } from './index';

const visitingCrowd = 'hapoel-away';

export const teddy: Venue = {
  terraces: buildTeddyTerrace,
  collectStairs: true,
  signage() {
    const { group, cloths } = teddyMatch();
    return { group, setCrowd(id) { cloths.visible = id === visitingCrowd; } };
  },
  stairs({ crowd, marks, roster, firstId }) {
    if (crowd === visitingCrowd) return visitingStairs(marks, roster, firstId);
  },
  videoDistance(ray, pick, terraces) {
    // From the west bays a chair can be too close, or the ray can hit an aisle.
    ray.near = 5;
    return (ray.intersectObject(pick, false)[0] ?? ray.intersectObject(terraces, true)[0])?.distance;
  },
};
