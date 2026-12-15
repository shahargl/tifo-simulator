import { SpotLight } from 'three';
import type { Floodlights } from './structures';
import type { Quality } from './quality';

/** Keep the four stand washes (including Teddy's asymmetric south light).
 * Reduce the forward-shading loop by combining overlapping pitch lights
 * instead. Neither the visible heads nor the smoke's light sources change. */
export function pitchLights(rigs: Floodlights['rigs'], quality: Quality, shadowSize: number) {
  const spots: SpotLight[] = [];
  const fast = quality === 'performance';
  const shadowBudget = fast ? 1 : quality === 'auto' ? 2 : Infinity;
  for (let i = 0; i < rigs.length; i += 2) {
    const group = rigs.slice(i, i + 2);
    // Preserve the original pair positions, aims and broad, fully soft cones.
    const s = new SpotLight('#fffaf3', 4200 * group.length, 320, Math.PI / 3.4, 1, 2);
    for (const r of group) {
      s.position.addScaledVector(r.pos, 1 / group.length);
      s.target.position.addScaledVector(r.target, 1 / group.length);
    }
    s.castShadow = spots.length % 3 === 0 && spots.length / 3 < shadowBudget;
    if (s.castShadow) {
      s.shadow.mapSize.set(shadowSize, shadowSize);
      s.shadow.bias = -0.0003;
    }
    spots.push(s);
  }

  // A canopy and an arch may sit together despite being far apart in the
  // rig list. Keep shadow anchors fixed and preserve the total light and
  // intensity-weighted centre of the other sources. Never merge across the bowl.
  const budget = fast ? 4 : quality === 'auto' ? 6 : Infinity;
  while (spots.length > budget) {
    let best = (fast ? 48 : 22) ** 2;
    let a = -1, b = -1;
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        if (spots[i].castShadow || spots[j].castShadow) continue;
        const distance = spots[i].position.distanceToSquared(spots[j].position);
        if (distance < best) {
          best = distance;
          a = i;
          b = j;
        }
      }
    }
    if (a < 0) break;
    const left = spots[a], [right] = spots.splice(b, 1);
    left.intensity += right.intensity;
    const weight = right.intensity / left.intensity;
    left.position.lerp(right.position, weight);
    left.target.position.lerp(right.target.position, weight);
  }
  return spots;
}
